import type * as THREE from 'three';
import { FLOOR_H, ROOM, roomName } from '../../sim/land';
import { STOREY } from '../../sim/map';
import { Kit, PAINT as P } from './kit';
import { Surface as S } from './surfaces';

/**
 * Houses with rooms in them, built from their plan (see `Land.hall`): the lower part of the walls with the floor, and
 * the rest (upper walls, lintels, roof) as a model of its own, so that it can be taken off to look in from above.
 * One tile is one unit; models are centred on their footprint with the floor at 0. A house with several floors is a
 * pile of these, one pair for each floor (see `Land.tower`), with its stairs indoors.
 */

/** Where the walls are cut when the top is off. */
export const CUT = 0.95;
const HIGH = FLOOR_H[1];
/** How thick walls are, and how wide the holes in them. */
const T = 0.36;
const DOOR_W = 0.8;
const WINDOW_W = 0.66;

/** Plaster, the painted band along the bottom of the walls inside, woodwork, the rug. */
interface Look {
  plaster: number;
  warm: number;
  band: number;
  wood: number;
  rug: number;
  floor: number;
  /** The band in bedrooms. */
  soft: number;
}
const LOOKS: readonly Look[] = [
  { plaster: 0xcdb48a, warm: 0xc4a77a, band: 0x4f7f7a, wood: 0x3f6a73, rug: 0x7c2f28, floor: 0xa89878, soft: 0xb98f7c },
  { plaster: 0xd8c6a2, warm: 0xcdb78e, band: 0x7a8f5a, wood: 0x55683f, rug: 0x2f4668, floor: 0x9d8a6e, soft: 0x8fa3ad },
  { plaster: 0xc3a27a, warm: 0xb8956b, band: 0x9a6a45, wood: 0x7a4f35, rug: 0x86542c, floor: 0xaa9a80, soft: 0xa9a06e },
  { plaster: 0xdccfb4, warm: 0xcfc09f, band: 0x57789a, wood: 0x3a5a78, rug: 0x6d2b3c, floor: 0xb0a284, soft: 0xb5a0a6 },
];
export const HOUSE_LOOKS = LOOKS.length;

/** Name the model of one floor of a house goes by: all that's needed to build it. (A colon would end the name.) */
export function houseModel(part: 'base' | 'top', look: number, plans: readonly (readonly string[])[], n: number): string {
  const text = (k: number): string => (plans[k] ?? []).join('/').replaceAll(':', '*');
  return `${part}|${look}|${text(n)}${plans.length > 1 ? `|${n}|${text(n + 1)}|${text(n - 1)}` : ''}`;
}

const WALLS = '#wD+_';
/** Beyond the walls, in the courtyard, or in the well of the steps. */
const OPEN = ' ,pf^v<>';
/** The same where the stairs are indoors: these are out in the open, or on a terrace. */
const SKYWARD = ' ,pf=-';
const FLIGHT: Record<string, readonly [number, number]> = { '^': [0, -1], v: [0, 1], '<': [-1, 0], '>': [1, 0] };
/** How high the wall round a terrace is, and a banister. */
const TERRACE = 0.45;
const RAIL = 0.46;
const SIDE = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;

interface Room {
  name: string;
  tiles: [number, number][];
}

interface Plan {
  rows: string[];
  w: number;
  h: number;
  at: (x: number, z: number) => string;
  rooms: Room[];
  room: (x: number, z: number) => Room | undefined;
  /** Which floor this is (0 = ground), whether there are any more, and what's over and under each tile of it. */
  n: number;
  tall: boolean;
  over: (x: number, z: number) => string;
  under: (x: number, z: number) => string;
  open: (letter: string) => boolean;
  /** The house ends above this tile: there's nothing but its roof. */
  last: (x: number, z: number) => boolean;
}

/** A stretch of wall in a straight line, drawn along +x from the middle of its first tile. */
interface Run {
  letters: string;
  /** Which tile its nth one is, and what's on the side of it towards +z (1) or -z (-1). */
  beside: (n: number, s: 1 | -1) => { letter: string; room: Room | undefined };
  /** Whether it has the open air on either side anywhere, so that it's an outside wall. */
  outer: boolean;
  /** Whether a flight of steps inside comes up to its nth tile. */
  lands: (n: number) => boolean;
  /** Is this letter out of doors? */
  open: (letter: string) => boolean;
  /** Does the house end above its nth tile? */
  last: (n: number) => boolean;
}

function plan(text: string, n = '', above = '', below = ''): Plan {
  const grid = (t: string): string[] => t.replaceAll('*', ':').split('/');
  const [rows, next, prev] = [grid(text), grid(above), grid(below)];
  const [w, h] = [rows[0].length, rows.length];
  const tall = n !== '';
  const at = (x: number, z: number): string => rows[z]?.[x] ?? ' ';
  const over = (x: number, z: number): string => next[z]?.[x] ?? ' ';
  const under = (x: number, z: number): string => prev[z]?.[x] ?? ' ';
  const open = (c: string): boolean => (tall ? SKYWARD : OPEN).includes(c);
  const inside = (c: string): boolean => !WALLS.includes(c) && !OPEN.includes(c) && !'=-~'.includes(c);
  const rooms: Room[] = [];
  const of = new Map<number, Room>();
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      if (!inside(at(x, z)) || of.has(z * w + x)) continue;
      const room: Room = { name: '', tiles: [[x, z]] };
      of.set(z * w + x, room);
      for (const [a, b] of room.tiles) {
        for (const [dx, dz] of SIDE) {
          if (of.has((b + dz) * w + a + dx) || !inside(at(a + dx, b + dz))) continue;
          of.set((b + dz) * w + a + dx, room);
          room.tiles.push([a + dx, b + dz]);
        }
      }
      room.name = roomName(room.tiles.map(([a, b]) => at(a, b)).join(''));
      rooms.push(room);
    }
  }
  return { rows, w, h, at, rooms, room: (x, z) => of.get(z * w + x), n: Number(n), tall, over, under, open, last: (x, z) => !tall || over(x, z) === ' ' };
}

/** Every stretch of wall, placed so that it runs along +x from its first tile's middle at the origin. */
function walls(k: Kit, p: Plan, draw: (r: Run) => void): void {
  const isWall = (x: number, z: number): boolean => WALLS.includes(p.at(x, z));
  const ox = -p.w / 2 + 0.5;
  const oz = -p.h / 2 + 0.5;
  const along = (dx: number, dz: number, ry: number): void => {
    for (let b = 0; b < (dx ? p.h : p.w); b++) {
      for (let a = 0; a < (dx ? p.w : p.h); ) {
        const [x, z] = dx ? [a, b] : [b, a];
        let n = 0;
        while (isWall(x + dx * n, z + dz * n)) n++;
        if (n > 1) {
          const letters = Array.from({ length: n }, (_, i) => p.at(x + dx * i, z + dz * i)).join('');
          // (Turned so that +x runs along +z, +z points to -x.)
          const beside: Run['beside'] = (i, s) => {
            const [bx, bz] = dx ? [x + i, z + s] : [x - s, z + i];
            return { letter: p.at(bx, bz), room: p.room(bx, bz) };
          };
          let outer = false;
          for (let i = 0; i < n; i++) for (const s of [1, -1] as const) outer ||= p.open(beside(i, s).letter);
          const lands = (i: number): boolean => !p.tall && SIDE.some(([a1, b1]) => p.at(x + dx * i - a1, z + dz * i - b1) === (a1 ? (a1 > 0 ? '>' : '<') : b1 > 0 ? 'v' : '^'));
          k.at(ox + x, 0, oz + z, ry, () => draw({ letters, beside, outer, lands, open: p.open, last: (i) => p.last(x + dx * i, z + dz * i) }));
        }
        a += Math.max(1, n);
      }
    }
  };
  along(1, 0, 0);
  along(0, 1, -Math.PI / 2);
}

/** Pillars: a bit of wall that stands by itself. */
function pillars(p: Plan): [number, number][] {
  const out: [number, number][] = [];
  for (let z = 0; z < p.h; z++) for (let x = 0; x < p.w; x++) if (p.at(x, z) === '#' && SIDE.every(([dx, dz]) => !WALLS.includes(p.at(x + dx, z + dz)))) out.push([x - p.w / 2 + 0.5, z - p.h / 2 + 0.5]);
  return out;
}

/** Openings along a run that belong to it (a door at a crossing belongs to the wall it's in, not the one it ends). */
function openings(r: Run): { x: number; w: number; kind: 'door' | 'window' }[] {
  return [...r.letters].flatMap((c, i) => {
    if (i === 0 || i === r.letters.length - 1 || c === '#') return [];
    return [{ x: i, w: c === 'w' ? WINDOW_W : c === '_' ? 1 : DOOR_W, kind: c === 'w' ? ('window' as const) : ('door' as const) }];
  });
}

/** The solid pieces between openings, as [from, to]. */
function piers(r: Run): [number, number][] {
  const out: [number, number][] = [];
  const t = thick(r);
  let from = -t / 2;
  for (const o of openings(r)) {
    if (o.x - o.w / 2 > from + 0.01) out.push([from, o.x - o.w / 2]);
    from = o.x + o.w / 2;
  }
  out.push([from, r.letters.length - 1 + t / 2]);
  return out;
}

/** Outside walls are thick, the ones between rooms aren't. */
const thick = (r: Run): number => (r.outer ? T : 0.22);

/** What's on one side of the wall between a and b, cut up where that changes. */
function faces(r: Run, a: number, b: number, s: 1 | -1): { a: number; b: number; open: boolean; room: Room | undefined }[] {
  const out: { a: number; b: number; open: boolean; room: Room | undefined }[] = [];
  for (let i = 0; i < r.letters.length; i++) {
    const { letter, room } = r.beside(i, s);
    if (WALLS.includes(letter)) continue;
    const [x0, x1] = [Math.max(a, i - 0.5), Math.min(b, i + 0.5)];
    if (x1 - x0 < 0.01) continue;
    const open = r.open(letter);
    const last = out[out.length - 1];
    if (last && last.open === open && last.room === room && Math.abs(last.b - x0) < 0.01) last.b = x1;
    else out.push({ a: x0, b: x1, open, room });
  }
  return out;
}

/** Boxes that cover every tile `on` says yes to, as [x0, z0, x1, z1]; along the open air only as far as the face of the wall. */
function cover(p: Plan, on: (x: number, z: number) => boolean): [number, number, number, number][] {
  const spans: [number, number, number, number][] = [];
  const e = 0.5 - T / 2;
  const free = (x: number, z: number): boolean => p.open(p.at(x, z));
  for (let z = 0; z < p.h; z++) {
    let row: [number, number, number, number] | null = null;
    for (let x = 0; x < p.w; x++) {
      if (!on(x, z)) {
        row = null;
        continue;
      }
      const wall = WALLS.includes(p.at(x, z));
      const t: [number, number, number, number] = [x + (wall && free(x - 1, z) ? e : 0), z + (wall && free(x, z - 1) ? e : 0), x + 1 - (wall && free(x + 1, z) ? e : 0), z + 1 - (wall && free(x, z + 1) ? e : 0)];
      if (row && row[1] === t[1] && row[3] === t[3] && Math.abs(row[2] - t[0]) < 1e-6) row[2] = t[2];
      else spans.push((row = t));
    }
  }
  const out: [number, number, number, number][] = [];
  for (const s of spans) {
    const up = out.find((o) => o[0] === s[0] && o[2] === s[2] && Math.abs(o[3] - s[1]) < 1e-6);
    if (up) up[3] = s[3];
    else out.push([...s]);
  }
  return out.map(([a, b, c, d]) => [a - p.w / 2, b - p.h / 2, c - p.w / 2, d - p.h / 2]);
}

const TILED = new Set(['kitchen', 'washroom', 'shop floor', 'lobby', 'archive', 'hall']);
const WASHED = new Set(['washroom', 'kitchen']);

function floors(k: Kit, p: Plan, L: Look): void {
  const covered = (x: number, z: number): boolean => !p.open(p.at(x, z)) && p.at(x, z) !== '~';
  for (const [a, b, c, d] of cover(p, covered)) k.box(S.Block, L.floor, c - a, 0.06, d - b, (a + c) / 2, -0.012, (b + d) / 2, { r: 0.004, wear: 0.5 });
  const ox = -p.w / 2 + 0.5;
  const oz = -p.h / 2 + 0.5;
  // The courtyard, or a terrace: paving, a few tufts in the joints.
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; x++) {
      if (!p.open(p.at(x, z)) || ' -'.includes(p.at(x, z))) continue;
      // (Up to the face of the wall.)
      const [l, r, t, b] = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dz]) => (`${WALLS}-`.includes(p.at(x + dx, z + dz)) ? 0.5 - T / 2 : 0));
      k.box(S.Block, (x + z) % 2 ? 0xb39f7d : 0xa8946f, 1 + l + r, 0.05, 1 + t + b, ox + x + (r - l) / 2, -0.016, oz + z + (b - t) / 2, { r: 0.012, wear: 0.6 });
      if (!k.lod && k.rnd() < 0.3 && !p.n) k.leaves(ox + x + k.vary(-0.4, 0.4), 0.02, oz + z + k.vary(-0.4, 0.4), 0.05, 0.03, 0.05, 5, 0.04, 0x7a7d4a);
    }
  }
  for (const r of p.rooms) {
    if (TILED.has(r.name) && !k.lod) {
      // Tiles, two colours.
      const c = WASHED.has(r.name) ? [0xc9c4b2, 0x8fa39c] : [0xb5a485, 0x9a8667];
      for (const [x, z] of r.tiles) {
        for (const [a, b] of [[-0.25, -0.25], [0.25, 0.25]]) k.box(S.Block, c[0], 0.49, 0.008, 0.49, ox + x + a, 0.019, oz + z + b, { r: 0.002, wear: 0.4 });
        for (const [a, b] of [[0.25, -0.25], [-0.25, 0.25]]) k.box(S.Block, c[1], 0.49, 0.008, 0.49, ox + x + a, 0.019, oz + z + b, { r: 0.002, wear: 0.4 });
      }
    } else if (r.name === 'workshop' && !k.lod) {
      for (const [x, z] of r.tiles) if (k.rnd() < 0.14) k.cyl(S.Rubber, 0x2d2a26, k.vary(0.12, 0.26), 0.2, 0.004, ox + x + k.vary(-0.3, 0.3), 0.02, oz + z + k.vary(-0.3, 0.3), { seg: 14 });
    }
  }
}

/** The biggest box of plain floor in a room, for a rug: [x, z, w, h] in tiles. */
function clearFloor(p: Plan, r: Room, letters: string): [number, number, number, number] | null {
  let best: [number, number, number, number] | null = null;
  const ok = (x: number, z: number): boolean => p.room(x, z) === r && letters.includes(p.at(x, z));
  for (const [x, z] of r.tiles) {
    for (let w = 1, h = 99; ok(x + w - 1, z); w++) {
      let n = 0;
      while (n < h && ok(x + w - 1, z + n)) n++;
      h = Math.min(h, n);
      if (!best || w * h > best[2] * best[3]) best = [x, z, w, h];
    }
  }
  return best;
}

function rug(k: Kit, L: Look, cx: number, cz: number, rw: number, rh: number, color: number): void {
  k.box(S.Cloth, color, rw, 0.012, rh, cx, 0.027, cz, { r: 0.003, wear: 0.4 });
  if (k.lod) return;
  for (const s of [-1, 1]) {
    k.box(S.Cloth, 0xcbb487, rw - 0.16, 0.013, 0.05, cx, 0.029, cz + s * (rh / 2 - 0.11), { r: 0.002, wear: 0.4 });
    k.box(S.Cloth, 0xcbb487, 0.05, 0.013, rh - 0.17, cx + s * (rw / 2 - 0.1), 0.029, cz, { r: 0.002, wear: 0.4 });
    k.box(S.Cloth, 0xb9a98a, 0.05, 0.01, rh - 0.02, cx + s * (rw / 2 + 0.025), 0.025, cz, { r: 0.002 });
  }
  const long = Math.max(rw, rh);
  const n = Math.max(1, Math.round(long / 1.1));
  for (let i = 0; i < n; i++) {
    const t = ((i + 0.5) / n - 0.5) * (long - 0.4);
    k.box(S.Cloth, L.band, 0.34, 0.014, 0.34, cx + (rw >= rh ? t : 0), 0.03, cz + (rw >= rh ? 0 : t), { r: 0.002, wear: 0.4, ry: Math.PI / 4 });
    k.box(S.Cloth, 0xd8c79c, 0.14, 0.015, 0.14, cx + (rw >= rh ? t : 0), 0.031, cz + (rw >= rh ? 0 : t), { r: 0.002, wear: 0.4, ry: Math.PI / 4 });
  }
}

/** A flight of stairs up to the next floor, over two tiles (as `Land.tower` has it: a third, then two thirds of the way). */
function flight(k: Kit): void {
  const count = 10;
  const at = (t: number): number => STOREY * (t < 0.5 ? 0.06 + t * 0.547 : t < 1.5 ? 1 / 3 + (t - 0.5) / 3 : 2 / 3 + (t - 1.5) * 0.667);
  for (let i = 0; i < count; i++) {
    const y = at(((i + 1) * 2) / count);
    k.box(S.Block, 0xb09c7c, 0.94, y + 0.04, 2 / count + 0.006, 0, y / 2 - 0.02, 1 - (2 * (i + 0.5)) / count, { r: 0.008, wear: 0.4 });
  }
}

/** A banister along one side of a tile (from its middle out to where dx, dz points). */
function banister(k: Kit, x: number, y: number, z: number, dx: number, dz: number, color: number): void {
  k.at(x + dx * 0.5, y, z + dz * 0.5, dx ? Math.PI / 2 : 0, () => {
    k.box(S.Wood, color, 1.04, 0.045, 0.06, 0, RAIL, 0, { r: 0.008, wear: 0.6 });
    for (const e of [-0.5, 0.5]) k.box(S.Wood, color, 0.07, RAIL + 0.05, 0.07, e, (RAIL + 0.05) / 2, 0, { wear: 0.5 });
    if (!k.lod) for (const e of [-0.33, -0.165, 0, 0.165, 0.33]) k.box(S.Wood, color, 0.022, RAIL, 0.022, e, RAIL / 2, 0, { wear: 0.5 });
  });
}

/** The stairs of a tall house, what keeps people from falling down them, and the low walls round its terraces. */
function stairwells(k: Kit, p: Plan, L: Look): void {
  const ox = -p.w / 2 + 0.5;
  const oz = -p.h / 2 + 0.5;
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; x++) {
      const c = p.at(x, z);
      const way = FLIGHT[c];
      if (way && p.at(x - way[0], z - way[1]) !== c) k.at(ox + x + way[0] / 2, 0, oz + z + way[1] / 2, way[0] ? -way[0] * (Math.PI / 2) : way[1] > 0 ? Math.PI : 0, () => flight(k));
      if (c === '~') {
        const up = FLIGHT[p.under(x, z)];
        for (const [dx, dz] of SIDE) {
          const to = p.at(x + dx, z + dz);
          if (to !== '~' && !WALLS.includes(to) && !(up && up[0] === dx && up[1] === dz)) banister(k, ox + x, 0, oz + z, dx, dz, L.wood);
        }
      } else if (c === '-') {
        k.box(S.Plaster, L.plaster, 0.26, TERRACE, 0.26, ox + x, TERRACE / 2, oz + z, { r: 0.006, wear: 0.4 });
        for (const [dx, dz] of SIDE) {
          if (!`${WALLS}-`.includes(p.at(x + dx, z + dz))) continue;
          const [w, d] = dx ? [0.5, 0.24] : [0.24, 0.5];
          k.box(S.Plaster, L.plaster, w, TERRACE, d, ox + x + dx * 0.25, TERRACE / 2, oz + z + dz * 0.25, { r: 0.004, wear: 0.4 });
          k.box(S.Plaster, L.warm, w + (dx ? 0 : 0.06), 0.045, d + (dx ? 0.06 : 0), ox + x + dx * 0.25, TERRACE + 0.01, oz + z + dz * 0.25, { r: 0.01, wear: 0.5 });
        }
      }
    }
  }
}

function base(k: Kit, p: Plan, look: number): void {
  const L = LOOKS[look];
  const ox = -p.w / 2 + 0.5;
  const oz = -p.h / 2 + 0.5;
  const foot = p.n ? -0.1 : -0.25;
  const sill = p.n ? ROOM.low : ROOM.sill;
  floors(k, p, L);
  if (p.tall) stairwells(k, p, L);
  for (const r of p.rooms) {
    const soft = r.tiles.some(([x, z]) => p.at(x, z) === ':');
    if (!soft && (TILED.has(r.name) || r.name === 'workshop' || r.name === 'store')) continue;
    const c = clearFloor(p, r, soft ? ':' : '.');
    if (!c || (!soft && c[2] * c[3] < 3)) continue;
    const [x, z, w, h] = c;
    const [cx, cz] = [x + (w - p.w) / 2, z + (h - p.h) / 2];
    if (soft) rug(k, L, cx, cz, w - 0.06, h - 0.06, L.rug);
    else rug(k, L, cx, cz, Math.min(2.2, w - 0.15), Math.min(1.5, h - 0.2), [L.rug, 0x6e5a3c, 0x5a4a55][(k.rnd() * 3) | 0]);
  }
  walls(k, p, (r) => {
    const t = thick(r);
    const block = (a: number, b: number, y0: number, y1: number): void => {
      if (b - a < 0.01) return;
      k.box(S.Plaster, L.plaster, b - a, y1 - y0, t, (a + b) / 2, (y0 + y1) / 2, 0, { r: 0.006, wear: 0.4 });
      // Along the foot: a painted band indoors (tiles where it gets wet), stone outside.
      for (const s of [1, -1] as const) {
        for (const f of faces(r, a, b, s)) {
          const wet = f.room && WASHED.has(f.room.name);
          if (f.open && p.n) {
            // Upstairs: a line round the house where the floor is.
            k.box(S.Plaster, L.warm, f.b - f.a + 0.02, 0.08, 0.03, (f.a + f.b) / 2, -0.03, s * (t / 2 + 0.008), { r: 0.006, wear: 0.5 });
            continue;
          }
          const [high, surf, color] = f.open ? [Math.min(y1, 0.2), S.Block, 0xa08f74] : [Math.min(y1, wet ? 0.72 : 0.55), S.Paint, wet ? 0xb9c8c2 : f.room && f.room.name === 'bedroom' ? L.soft : L.band];
          k.box(surf, color, f.b - f.a, high, 0.02, (f.a + f.b) / 2, high / 2, s * (t / 2 + 0.003), { r: 0.003, wear: f.open ? 0.4 : 0.5 });
          if (!f.open && !k.lod && !wet) k.box(S.Wood, L.wood, f.b - f.a, 0.05, 0.03, (f.a + f.b) / 2, 0.04, s * (t / 2 + 0.006), { r: 0.003, wear: 0.5 });
        }
      }
    };
    for (const [a, b] of piers(r)) {
      block(a, b, foot, CUT);
      if (b - a > 0.01) k.box(S.Dirt, 0x75624b, b - a, 0.012, t + 0.012, (a + b) / 2, CUT, 0, { r: 0.002 });
    }
    for (const o of openings(r)) {
      if (o.kind === 'window') {
        block(o.x - o.w / 2, o.x + o.w / 2, foot, sill - 0.03);
        k.box(S.Wood, L.wood, o.w + 0.02, 0.045, t + 0.1, o.x, sill - 0.02, 0, { wear: 0.6 });
        for (const s of [-1, 1]) k.box(S.Wood, L.wood, 0.045, CUT - sill, 0.1, o.x + s * (o.w / 2 - 0.02), (CUT + sill) / 2, 0, { wear: 0.6 });
        if (k.lod) continue;
        // Curtains, drawn back, on the side that's indoors.
        for (const s of [1, -1] as const) {
          const { room } = r.beside(o.x, s);
          if (!room || WASHED.has(room.name) || room.name === 'workshop' || k.rnd() < 0.3) continue;
          for (const e of [-1, 1]) k.box(S.Cloth, L.rug, 0.13, CUT - 0.3, 0.05, o.x + e * (o.w / 2 + 0.05), (CUT + 0.3) / 2, s * (t / 2 + 0.05), { r: 0.02, wear: 0.3 });
        }
        if (!r.outer) continue;
        if (p.n) {
          // Upstairs they go nearly down to the floor: railings.
          const z = (p.open(r.beside(o.x, 1).letter) ? 1 : -1) * (t / 2 + 0.03);
          for (const y of [sill + 0.02, 0.52]) k.bar(S.Steel, 0x37352f, [o.x - o.w / 2 - 0.04, y, z], [o.x + o.w / 2 + 0.04, y, z], 0.012);
          for (let e = -0.3; e < 0.31; e += 0.1) k.bar(S.Steel, 0x37352f, [o.x + e, sill + 0.02, z], [o.x + e, 0.52, z], 0.007);
        }
        // A pot on the sill now and then.
        else if (k.rnd() < 0.3) {
          const s = p.open(r.beside(o.x, 1).letter) ? 1 : -1;
          k.cyl(S.Paint, 0x9a5a3c, 0.05, 0.035, 0.08, o.x + 0.18, sill + 0.04, s * 0.1, { seg: 10 });
          k.leaves(o.x + 0.18, sill + 0.13, s * 0.1, 0.06, 0.05, 0.06, 10, 0.05, 0x6f8a45);
        }
      } else {
        k.box(S.Block, 0x9c8a6c, o.w, 0.03, t + 0.04, o.x, 0.012, 0, { wear: 0.6 });
        for (const s of [-1, 1]) if (o.w < 1) k.box(S.Wood, L.wood, 0.06, CUT, t * 0.8, o.x + s * (o.w / 2 - 0.025), CUT / 2, 0, { wear: 0.6 });
        for (const s of [1, -1] as const) if (r.beside(o.x, s).letter === ' ' && !p.n) k.box(S.Block, 0xa08f74, 1, 0.07, 0.3, o.x, 0.02, s * (t / 2 + 0.16), { wear: 0.4 });
      }
    }
    if (!k.lod) hangings(k, r, L);
  });
  for (const [x, z] of pillars(p)) {
    k.cyl(S.Plaster, L.plaster, 0.17, 0.17, CUT, x, CUT / 2, z, { seg: 18, wear: 0.4 });
    k.cyl(S.Paint, L.band, 0.178, 0.178, 0.5, x, 0.25, z, { seg: 18, wear: 0.5 });
    k.cyl(S.Block, 0xa08f74, 0.21, 0.23, 0.08, x, 0.04, z, { seg: 18, wear: 0.4 });
  }
  // Furniture, everything that stands together as one piece.
  const done = new Set<number>();
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; x++) {
      const c = p.at(x, z);
      const build = PIECES[c];
      if (!build || done.has(z * p.w + x)) continue;
      const same = (a: number, b: number): boolean => p.at(a, b) === c && !done.has(b * p.w + a);
      let [w, h] = [1, 1];
      while (same(x + w, z)) w++;
      if (w === 1) while (same(x, z + h)) h++;
      for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) done.add((z + b) * p.w + x + a);
      // Its back to a wall if there's one along it, the long way along it.
      const wall = (i: number): number => {
        const [dx, dz] = SIDE[i];
        let n = 0;
        for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) if (WALLS.includes(p.at(x + a + dx, z + b + dz)) && p.at(x + a + dx, z + b + dz) !== '+' && p.at(x + a + dx, z + b + dz) !== 'D') n += p.at(x + a + dx, z + b + dz) === 'w' ? 0.8 : 1;
        return n;
      };
      const order = [2, 3, 1, 0].filter((i) => (w > 1 ? i % 2 === 0 : h > 1 ? i % 2 === 1 : true));
      const back = order.reduce((m, i) => (wall(i) > wall(m) ? i : m), order[0]);
      const room = p.room(x, z);
      const near = wall(back) > 0.5;
      // (Local -z points to the wall behind it.)
      const ry = [Math.PI, -Math.PI / 2, 0, Math.PI / 2][back];
      k.at(ox + x + (w - 1) / 2, 0.015, oz + z + (h - 1) / 2, ry, () => build(k, { n: Math.max(w, h), room: room?.name ?? 'courtyard', wall: near, L }));
    }
  }
  // Cushions along the walls of the rooms with rugs.
  for (const r of p.rooms) {
    for (const [x, z] of r.tiles) {
      if (p.at(x, z) !== ':') continue;
      for (const [dx, dz] of SIDE) {
        if (p.at(x + dx, z + dz) !== '#' && p.at(x + dx, z + dz) !== 'w') continue;
        k.at(ox + x + dx * 0.56, 0.03, oz + z + dz * 0.56, dx ? Math.PI / 2 : 0, () => {
          k.box(S.Cloth, L.rug, 0.94, 0.09, 0.3, 0, 0.045, 0, { r: 0.03, wear: 0.3 });
          if (!k.lod) for (const e of [-0.28, 0.12]) k.box(S.Cloth, [0xc9a85c, L.band, 0x8a3b32, 0xd2c4a0][(k.rnd() * 4) | 0], 0.24, 0.17, 0.09, e + k.vary(0, 0.1), 0.17, (dx ? dx : -dz) * (dx ? 0.09 : -0.09), { r: 0.035, rx: k.vary(-0.15, 0.15) });
        });
      }
    }
  }
}

/** What hangs on the walls indoors. */
function hangings(k: Kit, r: Run, L: Look): void {
  const t = thick(r);
  for (const s of [1, -1] as const) {
    let board = false;
    for (let i = 1; i < r.letters.length - 1; i++) {
      const { letter, room } = r.beside(i, s);
      if (!room || r.letters[i] !== '#' || WALLS.includes(letter)) continue;
      const z = s * (t / 2 + 0.022);
      if (room.name === 'classroom' && !board && r.beside(i + 1, s).room === room && r.beside(i + 2, s).room === room && r.letters.slice(i, i + 3) === '###') {
        // A blackboard with something still on it.
        board = true;
        k.box(S.Wood, L.wood, 2.1, 0.62, 0.025, i + 1, 0.62, z, { wear: 0.4 });
        k.box(S.Paint, 0x2c3a33, 2, 0.52, 0.03, i + 1, 0.62, z + s * 0.004, { r: 0.002, wear: 0.2 });
        for (let q = 0; q < 5; q++) k.box(S.Paint, 0xd8d8cc, k.vary(0.3, 1.1), 0.012, 0.004, i + 0.5 + k.vary(0, 0.6), 0.8 - q * 0.08, z + s * 0.021, { r: 0.001 });
        i += 2;
        continue;
      }
      const roll = k.rnd();
      if (room.name === 'washroom' || room.name === 'kitchen' || room.name === 'store') continue;
      if (roll < 0.22) {
        const [w, h] = [k.vary(0.22, 0.5), k.vary(0.2, 0.34)];
        k.box(S.Wood, 0x4b3524, w, h, 0.02, i, 0.72, z, { wear: 0.3 });
        k.box(S.Paint, [0x8a9a8c, 0xb58a4e, 0x7c8ea0, 0xa8705a][(k.rnd() * 4) | 0], w - 0.05, h - 0.05, 0.022, i, 0.72, z + s * 0.002, { r: 0.001, wear: 0.2 });
      } else if (roll < 0.3) {
        k.cyl(S.Paint, 0xe0dccc, 0.11, 0.11, 0.025, i, 0.8, z, { rx: Math.PI / 2, seg: 18 });
        k.box(S.Steel, 0x25221e, 0.012, 0.075, 0.006, i, 0.83, z + s * 0.016);
        k.box(S.Steel, 0x25221e, 0.055, 0.012, 0.006, i + 0.025, 0.8, z + s * 0.016);
      } else if (roll < 0.4 && (room.name === 'hall' || room.name === 'lobby')) {
        // Coats on pegs.
        k.box(S.Wood, L.wood, 0.6, 0.05, 0.02, i, 0.8, z, { wear: 0.5 });
        for (const e of [-0.2, 0.05]) k.box(S.Cloth, [0x4d5648, 0x7a5a3e, 0x39465a][(k.rnd() * 3) | 0], 0.17, 0.42, 0.07, i + e, 0.58, z + s * 0.035, { r: 0.03, wear: 0.3 });
      } else if (roll < 0.36) {
        // A rug on the wall.
        k.box(S.Cloth, L.rug, 0.7, 0.5, 0.012, i, 0.62, z, { r: 0.003, wear: 0.3 });
        k.box(S.Cloth, 0xcbb487, 0.5, 0.32, 0.014, i, 0.62, z + s * 0.001, { r: 0.003, wear: 0.3 });
        k.box(S.Cloth, L.band, 0.2, 0.2, 0.016, i, 0.62, z + s * 0.002, { r: 0.003, rz: Math.PI / 4 });
      }
    }
  }
}

interface Piece {
  /** How many tiles long it is (along x). */
  n: number;
  room: string;
  /** With its back (-z) to a wall. */
  wall: boolean;
  L: Look;
}

const CLOTHS = [0x5d6a58, 0x7a4b3a, 0x4f6076, 0x8a7a52, 0x6b5368];
/** Against the wall behind them, things may go right up to it. */
const BACK = -0.72;

function chair(k: Kit, x: number, z: number, ry: number, color: number): void {
  k.at(x, 0, z, ry, () => {
    k.box(S.Wood, color, 0.2, 0.022, 0.2, 0, 0.22, 0, { wear: 0.5 });
    k.box(S.Wood, color, 0.2, 0.13, 0.02, 0, 0.38, -0.095, { wear: 0.5 });
    if (k.lod) return;
    for (const a of [-0.085, 0.085]) {
      k.box(S.Wood, color, 0.022, 0.46, 0.022, a, 0.23, -0.09, { wear: 0.5 });
      k.box(S.Wood, color, 0.022, 0.21, 0.022, a, 0.105, 0.085, { wear: 0.5 });
    }
  });
}

/** Jars, tins, boxes and books along a board. */
function goods(k: Kit, x0: number, x1: number, y: number, z: number, high: number, books: boolean): void {
  if (k.lod) {
    k.box(S.Canvas, books ? 0x7a5a44 : 0xa8946a, x1 - x0, high * 0.7, 0.14, (x0 + x1) / 2, y + high * 0.35, z, { r: 0.01 });
    return;
  }
  const tints = [0x9a4b36, 0xc9b26a, 0x4c6b70, 0xb8b0a0, 0x5d6a48, 0x6b4a5a];
  for (let x = x0; x < x1 - 0.03; ) {
    const h = high * k.vary(0.55, 0.95);
    const tint = tints[(k.rnd() * tints.length) | 0];
    if (books) {
      const w = k.vary(0.02, 0.045);
      k.box(S.Paint, tint, w, h, 0.13, x + w / 2, y + h / 2, z, { r: 0.002, wear: 0.3, rz: k.rnd() < 0.1 ? 0.2 : 0 });
      x += w + 0.004 + (k.rnd() < 0.08 ? 0.1 : 0);
    } else {
      const w = k.vary(0.08, 0.17);
      if (k.rnd() < 0.5) k.cyl(S.Paint, tint, w / 2, w / 2, h, x + w / 2, y + h / 2, z, { seg: 10, wear: 0.4 });
      else k.box(S.Canvas, tint, w, h, 0.15, x + w / 2, y + h / 2, z, { r: 0.01 });
      x += w + k.vary(0.02, 0.08);
    }
  }
}

function lamp(k: Kit, x: number, y: number, z: number): void {
  if (k.lod) return;
  k.cyl(S.Paint, 0x7a5a3c, 0.03, 0.045, 0.1, x, y + 0.05, z, { seg: 10 });
  k.cyl(S.Lamp, 0xffe2b0, 0.05, 0.08, 0.1, x, y + 0.15, z, { seg: 12 });
}

/** Furniture by its letter on the plan. */
const PIECES: Record<string, (k: Kit, o: Piece) => void> = {
  t(k, { n, room, L }) {
    if (room === 'living room') {
      // A low table with a tea tray, and something to sit on round it.
      k.cyl(S.Wood, 0x7a5232, 0.36, 0.34, 0.035, 0, 0.2, 0, { seg: 20, wear: 0.5 });
      k.cyl(S.Wood, P.woodDark, 0.08, 0.2, 0.18, 0, 0.09, 0, { seg: 12, wear: 0.5 });
      if (k.lod) return;
      k.cyl(S.Sheet, 0xb8a060, 0.17, 0.16, 0.014, 0.03, 0.226, 0.02, { seg: 18 });
      k.ball(S.Sheet, 0xa89868, 0.055, 0.03, 0.28, 0.02, { seg: 12 });
      k.bar(S.Sheet, 0xa89868, [0.07, 0.27, 0.02], [0.14, 0.32, 0.02], 0.01);
      for (const [x, z] of [[-0.07, 0.07], [-0.06, -0.06], [0.1, -0.09]]) k.cyl(S.Paint, 0xe0d8c4, 0.02, 0.014, 0.035, x, 0.25, z, { seg: 8 });
      return;
    }
    const len = n - 0.36;
    k.box(S.Wood, 0x8a6240, len, 0.03, 0.52, 0, 0.37, 0, { wear: 0.6 });
    for (const x of [-len / 2 + 0.05, len / 2 - 0.05]) for (const z of [-0.21, 0.21]) k.box(S.Wood, P.woodDark, 0.045, 0.36, 0.045, x, 0.18, z, { wear: 0.5 });
    chair(k, k.vary(-0.1, 0.1), 0.38, Math.PI + k.vary(-0.3, 0.3), 0x6f4c30);
    chair(k, k.vary(-0.1, 0.1), -0.38, k.vary(-0.2, 0.2), 0x6f4c30);
    chair(k, -len / 2 - 0.12, k.vary(-0.05, 0.05), Math.PI / 2, 0x6f4c30);
    if (k.lod) return;
    k.box(S.Cloth, L.band, 0.2, 0.006, 0.54, 0, 0.388, 0, { wear: 0.4 });
    for (const [x, z] of [[-0.18, 0.13], [0.17, -0.12], [0.16, 0.14]]) {
      k.cyl(S.Paint, 0xdcd5c2, 0.065, 0.045, 0.014, x, 0.395, z, { seg: 14 });
      if (k.rnd() < 0.7) k.cyl(S.Glass, 0x8aa0a0, 0.02, 0.018, 0.06, x + 0.09, 0.415, z, { seg: 8 });
    }
    k.cyl(S.Paint, 0x7a8f9a, 0.05, 0.035, 0.12, 0.02, 0.45, 0, { seg: 12 });
  },
  b(k, { wall }) {
    const z0 = wall ? -0.68 : -0.5;
    const cloth = CLOTHS[(k.rnd() * CLOTHS.length) | 0];
    k.at(0, 0, z0, 0, () => {
      k.box(S.Wood, 0x6a4a30, 0.82, 0.5, 0.05, 0, 0.25, 0.03, { wear: 0.5 });
      k.box(S.Wood, 0x6a4a30, 0.8, 0.14, 1.04, 0, 0.12, 0.55, { wear: 0.5 });
      k.box(S.Canvas, 0xd9d1bd, 0.76, 0.1, 1.0, 0, 0.23, 0.55, { r: 0.04, wear: 0.2 });
      k.box(S.Cloth, cloth, 0.81, 0.05, 0.68, 0, 0.275, 0.73, { r: 0.02, wear: 0.3 });
      if (k.lod) return;
      k.box(S.Cloth, 0xe0d8c6, 0.81, 0.02, 0.1, 0, 0.305, 0.4, { r: 0.008 });
      for (const x of [-0.19, 0.19]) k.box(S.Canvas, 0xe6dfcd, 0.32, 0.08, 0.2, x, 0.31, 0.19, { r: 0.035, ry: k.vary(-0.12, 0.12) });
      // A bedside table with a lamp.
      k.box(S.Wood, 0x6a4a30, 0.17, 0.24, 0.2, 0.56, 0.12, 0.12, { wear: 0.5 });
      lamp(k, 0.56, 0.24, 0.12);
      k.box(S.Rubber, 0x3a322a, 0.09, 0.03, 0.16, -0.52, 0.02, 0.75, { r: 0.01, ry: 0.2 });
      k.box(S.Rubber, 0x3a322a, 0.09, 0.03, 0.16, -0.38, 0.02, 0.86, { r: 0.01, ry: -0.3 });
    });
  },
  r(k, { n, wall }) {
    const z = wall ? BACK + 0.2 : -0.2;
    const len = n - 0.12;
    k.box(S.Wood, 0x5e4029, len, 0.98, 0.34, 0, 0.51, z, { wear: 0.4 });
    k.box(S.Wood, 0x4b3322, len + 0.06, 0.04, 0.38, 0, 1.02, z, { wear: 0.4 });
    if (k.lod) return;
    for (const s of [-1, 1]) {
      k.box(S.Wood, 0x74523a, len / 2 - 0.04, 0.84, 0.02, (s * len) / 4, 0.52, z + 0.175, { wear: 0.5 });
      k.box(S.Wood, 0x5e4029, len / 2 - 0.14, 0.3, 0.012, (s * len) / 4, 0.72, z + 0.188, { wear: 0.4 });
      k.box(S.Wood, 0x5e4029, len / 2 - 0.14, 0.34, 0.012, (s * len) / 4, 0.33, z + 0.188, { wear: 0.4 });
      k.ball(S.Steel, 0xb09a5c, 0.014, s * 0.05, 0.52, z + 0.2, { seg: 8 });
    }
    if (k.rnd() < 0.6) k.box(S.Canvas, 0x8a7a5a, 0.42, 0.16, 0.26, k.vary(-0.15, 0.15), 1.12, z, { r: 0.02, ry: k.vary(-0.2, 0.2) });
  },
  s(k, { n, room, wall }) {
    const z = wall ? BACK + 0.19 : 0;
    const len = n - 0.1;
    const books = room === 'office' || room === 'living room' || room === 'classroom' || room === 'bedroom' || room === 'archive';
    for (const y of [0.05, 0.33, 0.61, 0.89]) k.box(S.Wood, P.wood, len, 0.028, 0.32, 0, y, z, { wear: 0.5 });
    for (let x = -len / 2; x <= len / 2 + 0.01; x += len / Math.max(1, Math.round(len))) k.box(S.Wood, P.woodDark, 0.035, 1.02, 0.33, x, 0.51, z, { wear: 0.5 });
    if (wall) k.box(S.Wood, P.woodDark, len, 0.98, 0.015, 0, 0.5, z - 0.155, { wear: 0.4 });
    for (const y of [0.065, 0.345, 0.625, ...(k.rnd() < 0.6 ? [0.905] : [])]) goods(k, -len / 2 + 0.05, len / 2 - 0.05, y, z, 0.2, books);
  },
  u(k, { n, wall, L }) {
    const len = n - 0.06;
    const c = [L.rug, L.band, 0x8a7550][(k.rnd() * 3) | 0];
    k.at(0, 0, wall ? -0.42 : 0, 0, () => {
      k.box(S.Cloth, c, len, 0.16, 0.44, 0, 0.12, 0, { r: 0.03, wear: 0.3 });
      k.box(S.Cloth, c, len, 0.3, 0.12, 0, 0.3, -0.18, { r: 0.045, rx: -0.12, wear: 0.3 });
      for (const s of [-1, 1]) k.box(S.Cloth, c, 0.1, 0.25, 0.44, s * (len / 2 - 0.04), 0.19, 0, { r: 0.04, wear: 0.3 });
      if (k.lod) return;
      const seats = Math.max(1, Math.round(len / 0.45));
      for (let i = 0; i < seats; i++) k.box(S.Cloth, c, (len - 0.2) / seats - 0.015, 0.08, 0.34, -len / 2 + 0.1 + ((i + 0.5) * (len - 0.2)) / seats, 0.23, 0.04, { r: 0.03, wear: 0.4 });
      k.box(S.Cloth, 0xc9a85c, 0.18, 0.17, 0.07, -len / 2 + 0.2, 0.34, -0.06, { r: 0.03, rx: -0.3, rz: 0.2 });
      for (const x of [-len / 2 + 0.06, len / 2 - 0.06]) for (const z of [-0.17, 0.17]) k.cyl(S.Wood, P.woodDark, 0.02, 0.015, 0.05, x, 0.02, z, { seg: 8 });
    });
  },
  n(k, { n, wall }) {
    const z = wall ? BACK + 0.21 : 0;
    const len = n - 0.02;
    // Cupboards under a worktop; a cooker and a sink in it; the fridge at the end if there's room.
    const fridge = n > 1;
    const from = -len / 2;
    const to = len / 2 - (fridge ? 0.44 : 0);
    k.box(S.Paint, 0xb7b9a2, to - from, 0.4, 0.36, (from + to) / 2, 0.21, z, { wear: 0.5 });
    k.box(S.Block, 0x6e665a, to - from + 0.02, 0.03, 0.4, (from + to) / 2, 0.43, z + 0.01, { r: 0.006, wear: 0.4 });
    if (fridge) {
      k.box(S.Paint, 0xd9d6c8, 0.4, 0.86, 0.38, len / 2 - 0.21, 0.44, z + 0.01, { r: 0.03, wear: 0.4 });
      k.box(S.Steel, 0x8a8d88, 0.02, 0.2, 0.03, len / 2 - 0.36, 0.62, z + 0.21);
      k.box(S.Rubber, 0x4a4a46, 0.4, 0.012, 0.004, len / 2 - 0.21, 0.42, z + 0.202);
    }
    const [hob, sink] = to - from > 1.3 ? [from + 0.3, from + 1.05] : [from + 0.27, to - 0.24];
    k.box(S.Steel, 0x3a3a38, 0.38, 0.42, 0.37, hob, 0.225, z + 0.012, { r: 0.01 });
    if (k.lod) return;
    for (let x = from + 0.55; x < to - 0.12; x += 0.36) {
      k.box(S.Paint, 0xc9cbb6, 0.32, 0.33, 0.015, x + 0.05, 0.21, z + 0.188, { wear: 0.5 });
      k.box(S.Steel, 0x8a8d88, 0.08, 0.012, 0.02, x + 0.05, 0.34, z + 0.202);
    }
    k.box(S.Glass, 0x1a1c1c, 0.26, 0.16, 0.006, hob, 0.2, z + 0.2);
    for (const [a, b] of [[-0.09, -0.08], [0.09, -0.08], [-0.09, 0.09], [0.09, 0.09]]) k.ring(S.Steel, 0x20201e, 0.05, 0.008, hob + a, 0.452, z + b, { rx: Math.PI / 2 });
    k.cyl(S.Sheet, 0x9c9a90, 0.075, 0.07, 0.1, hob - 0.08, 0.51, z - 0.07, { seg: 16, wear: 0.5 });
    k.bar(S.Rubber, 0x222222, [hob - 0.02, 0.54, z - 0.05], [hob + 0.1, 0.55, z + 0.02], 0.009);
    k.box(S.Sheet, 0xb4b6b0, 0.3, 0.02, 0.26, sink, 0.442, z + 0.01, { r: 0.005 });
    k.box(S.Steel, 0x55585a, 0.24, 0.012, 0.19, sink, 0.449, z + 0.02);
    k.pipe(S.Steel, 0xb8bab6, [[sink, 0.44, z - 0.13], [sink, 0.6, z - 0.13], [sink, 0.62, z - 0.06], [sink, 0.57, z - 0.02]], 0.01);
    // Things along the back, a shelf over it.
    goods(k, sink + 0.18, Math.max(sink + 0.2, to - 0.03), 0.445, z - 0.1, 0.14, false);
    if (!wall) return;
    k.box(S.Wood, P.wood, to - from - 0.1, 0.025, 0.17, (from + to) / 2, 0.74, BACK + 0.09, { wear: 0.5 });
    goods(k, from + 0.1, to - 0.1, 0.752, BACK + 0.09, 0.15, false);
  },
  x(k, { n, wall }) {
    const z = wall ? BACK : -0.3;
    const len = n - 0.06;
    if (n > 1) {
      // A bath.
      k.box(S.Paint, 0xd8d8cc, len * 0.62, 0.3, 0.42, -len * 0.17, 0.15, z + 0.24, { r: 0.05, wear: 0.3 });
      k.box(S.Paint, 0x9fb0ac, len * 0.62 - 0.1, 0.012, 0.32, -len * 0.17, 0.297, z + 0.24, { r: 0.004 });
    } else {
      // Or the other thing.
      k.cyl(S.Paint, 0xdcdcd0, 0.11, 0.08, 0.2, -0.24, 0.1, z + 0.28, { seg: 16 });
      k.box(S.Paint, 0xdcdcd0, 0.24, 0.17, 0.1, -0.24, 0.29, z + 0.09, { r: 0.02 });
      k.box(S.Paint, 0xc8c8ba, 0.23, 0.02, 0.27, -0.24, 0.212, z + 0.27, { r: 0.008 });
    }
    const bx = len / 2 - 0.2;
    k.cyl(S.Paint, 0xdcdcd0, 0.035, 0.05, 0.38, bx, 0.19, z + 0.13, { seg: 12 });
    k.box(S.Paint, 0xe0e0d4, 0.34, 0.08, 0.26, bx, 0.41, z + 0.14, { r: 0.03, wear: 0.2 });
    if (k.lod) return;
    k.box(S.Paint, 0xa9b8b4, 0.24, 0.006, 0.16, bx, 0.452, z + 0.15);
    k.pipe(S.Steel, 0xb8bab6, [[bx, 0.45, z + 0.04], [bx, 0.53, z + 0.04], [bx, 0.53, z + 0.12]], 0.009);
    k.box(S.Wood, 0x6a4a30, 0.3, 0.36, 0.015, bx, 0.74, z + 0.012, { wear: 0.4 });
    k.box(S.Glass, 0x9fb4b8, 0.25, 0.31, 0.017, bx, 0.74, z + 0.014);
    k.box(S.Cloth, 0xb98a6a, 0.2, 0.3, 0.03, bx - 0.42, 0.6, z + 0.03, { r: 0.01 });
  },
  d(k, { n, room, wall }) {
    if (room === 'classroom') {
      k.box(S.Wood, 0x9a7446, 0.6, 0.025, 0.36, 0, 0.35, -0.08, { wear: 0.6 });
      k.box(S.Wood, 0x7a5a38, 0.56, 0.1, 0.02, 0, 0.29, -0.24, { wear: 0.5 });
      for (const s of [-1, 1]) k.bar(S.Steel, 0x55524a, [s * 0.27, 0, -0.08], [s * 0.27, 0.34, -0.08], 0.014);
      chair(k, k.vary(-0.12, 0.12), 0.26, Math.PI + k.vary(-0.25, 0.25), 0x8a6a40);
      if (!k.lod && k.rnd() < 0.7) k.box(S.Paint, 0xd8d2c0, 0.15, 0.008, 0.11, k.vary(-0.15, 0.15), 0.367, -0.08, { r: 0.001, ry: k.vary(-0.4, 0.4) });
      return;
    }
    const z = wall ? -0.4 : 0;
    const len = n - 0.16;
    k.box(S.Wood, 0x6f4c30, len, 0.035, 0.44, 0, 0.375, z, { wear: 0.4 });
    for (const s of [-1, 1]) k.box(S.Wood, 0x5a3d26, 0.2, 0.36, 0.4, s * (len / 2 - 0.11), 0.18, z, { wear: 0.4 });
    chair(k, k.vary(-0.08, 0.08), z + 0.36, Math.PI + k.vary(-0.4, 0.4), 0x3c3a36);
    if (k.lod) return;
    k.box(S.Rubber, 0x2a2b2c, 0.25, 0.17, 0.03, -0.1, 0.51, z - 0.08, { r: 0.008, ry: 0.15 });
    k.box(S.Glass, 0x1e2a30, 0.22, 0.14, 0.032, -0.1, 0.512, z - 0.078, { r: 0.002, ry: 0.15 });
    k.box(S.Rubber, 0x2a2b2c, 0.06, 0.06, 0.04, -0.1, 0.41, z - 0.09);
    k.box(S.Rubber, 0x34342f, 0.2, 0.012, 0.08, -0.08, 0.4, z + 0.08, { ry: 0.1 });
    for (let q = 0; q < 4; q++) k.box(S.Paint, 0xd8d2c0, 0.13, 0.006, 0.17, 0.2 + k.vary(-0.05, 0.05), 0.396 + q * 0.006, z + k.vary(-0.04, 0.04), { r: 0.001, ry: k.vary(-0.4, 0.4) });
    lamp(k, len / 2 - 0.1, 0.39, z - 0.12);
  },
  g(k, { n }) {
    const len = n - 0.08;
    k.box(S.Wood, 0x6f4c30, len, 0.16, 0.42, 0, 0.08, 0, { wear: 0.5 });
    k.box(S.Glass, 0xa8c0bc, len - 0.02, 0.28, 0.4, 0, 0.3, 0, { r: 0.006 });
    k.box(S.Wood, 0x7a5636, len, 0.03, 0.44, 0, 0.455, 0, { wear: 0.4 });
    for (const s of [-1, 1]) k.box(S.Wood, 0x5a3d26, 0.04, 0.3, 0.42, s * (len / 2 - 0.02), 0.3, 0, { wear: 0.4 });
    if (k.lod) return;
    goods(k, -len / 2 + 0.08, len / 2 - 0.1, 0.17, 0.02, 0.18, false);
    // The till, and a pair of scales.
    k.box(S.Rubber, 0x3a3b3a, 0.26, 0.1, 0.24, len / 2 - 0.3, 0.52, 0, { r: 0.015 });
    k.box(S.Rubber, 0x2c2d2c, 0.22, 0.12, 0.05, len / 2 - 0.3, 0.61, 0.08, { r: 0.01, rx: 0.4 });
    k.box(S.Sheet, 0x8a9088, 0.16, 0.08, 0.16, -len / 2 + 0.3, 0.51, 0, { r: 0.015 });
    k.cyl(S.Sheet, 0xb4b6b0, 0.11, 0.09, 0.02, -len / 2 + 0.3, 0.57, 0, { seg: 16 });
  },
  m(k, { n, wall }) {
    const z = wall ? BACK + 0.24 : 0;
    const len = n - 0.1;
    if (n > 1 && !wall) {
      // An engine on a stand.
      k.box(S.Steel, 0x4a4842, 0.7, 0.05, 0.4, 0, 0.12, 0, { wear: 0.6 });
      for (const s of [-1, 1]) k.bar(S.Rust, P.rust, [s * 0.3, 0, 0], [s * 0.3, 0.32, 0], 0.025);
      k.box(S.Rust, 0x5a564c, 0.6, 0.26, 0.32, 0, 0.3, 0, { r: 0.03, wear: 0.8 });
      k.box(S.Steel, 0x6a6a64, 0.52, 0.07, 0.2, 0, 0.46, 0, { r: 0.02 });
      if (!k.lod) for (let x = -0.2; x < 0.25; x += 0.13) k.cyl(S.Steel, 0x77756c, 0.025, 0.03, 0.08, x, 0.53, 0, { seg: 8 });
      return;
    }
    k.box(S.Wood, 0x7a5f3e, len, 0.05, 0.44, 0, 0.42, z, { wear: 0.8 });
    k.box(S.Wood, P.woodDark, len - 0.1, 0.03, 0.36, 0, 0.14, z, { wear: 0.7 });
    for (const x of [-len / 2 + 0.05, len / 2 - 0.05]) for (const e of [-0.17, 0.17]) k.box(S.Wood, P.woodDark, 0.06, 0.4, 0.06, x, 0.2, z + e, { wear: 0.6 });
    if (k.lod) return;
    k.box(S.Steel, 0x4f5a60, 0.12, 0.09, 0.14, -len / 2 + 0.2, 0.49, z + 0.12, { wear: 0.5 });
    k.bar(S.Steel, 0x8a8d88, [-len / 2 + 0.12, 0.49, z + 0.24], [-len / 2 + 0.28, 0.49, z + 0.24], 0.008);
    k.box(S.Paint, 0x9a3a2a, 0.3, 0.13, 0.17, len / 2 - 0.25, 0.51, z, { r: 0.015, wear: 0.5 });
    k.box(S.Canvas, 0x8b7c5a, 0.3, 0.16, 0.26, 0, 0.235, z, { r: 0.02 });
    if (!wall) return;
    // Tools on a board.
    k.box(S.Wood, 0x9a7a50, len - 0.1, 0.36, 0.02, 0, 0.72, BACK + 0.02, { wear: 0.5 });
    for (let x = -len / 2 + 0.14; x < len / 2 - 0.1; x += 0.12) {
      const h = k.vary(0.12, 0.24);
      k.box(S.Steel, 0x77787a, 0.018, h, 0.012, x, 0.84 - h / 2, BACK + 0.04, { wear: 0.4 });
      k.box(k.rnd() < 0.5 ? S.Paint : S.Steel, k.rnd() < 0.5 ? 0xa8432e : 0x6a6c6c, 0.045, 0.05, 0.016, x, 0.84 - h * k.vary(0.1, 0.9), BACK + 0.042, { wear: 0.4 });
    }
  },
  l(k, { n, wall }) {
    const z = wall ? BACK + 0.2 : 0;
    const len = n - 0.06;
    const count = Math.max(1, Math.round(len / 0.32));
    for (let i = 0; i < count; i++) {
      const x = -len / 2 + ((i + 0.5) * len) / count;
      k.box(S.Paint, 0x6a7468, len / count - 0.01, 0.94, 0.36, x, 0.47, z, { r: 0.006, wear: 0.5 });
      if (k.lod) continue;
      for (const y of [0.16, 0.38, 0.6, 0.82]) {
        k.box(S.Paint, 0x7c867a, len / count - 0.05, 0.19, 0.012, x, y, z + 0.182, { r: 0.004, wear: 0.5 });
        k.box(S.Steel, 0xb0b2ac, 0.07, 0.012, 0.018, x, y + 0.02, z + 0.192);
        k.box(S.Paint, 0xd8d2c0, 0.06, 0.03, 0.004, x, y + 0.06, z + 0.19);
      }
    }
    if (!k.lod) goods(k, -len / 2 + 0.05, len / 2 - 0.05, 0.945, z, 0.12, true);
  },
  p(k) {
    // A young palm or an orange tree in a big pot.
    k.cyl(S.Paint, 0xa5623e, 0.24, 0.17, 0.3, 0, 0.15, 0, { seg: 18, wear: 0.5 });
    k.ring(S.Paint, 0xb06c46, 0.235, 0.025, 0, 0.3, 0, { rx: Math.PI / 2 });
    k.cyl(S.Dirt, 0x5a4632, 0.21, 0.21, 0.02, 0, 0.285, 0, { seg: 16 });
    k.bar(S.Bark, 0x6b523a, [0, 0.28, 0], [0.03, 0.95, 0.02], 0.028);
    k.leaves(0.03, 1.15, 0.02, 0.36, 0.3, 0.36, k.lod ? 40 : 120, 0.13, 0x5f7a3c);
    if (!k.lod) for (let q = 0; q < 6; q++) k.ball(S.Paint, 0xd9852c, 0.032, 0.03 + k.vary(-0.26, 0.26), 1.05 + k.vary(-0.1, 0.24), k.vary(-0.26, 0.26), { seg: 8 });
  },
  f(k, { L }) {
    k.cyl(S.Block, 0xb8a684, 0.46, 0.5, 0.24, 0, 0.12, 0, { seg: 8, wear: 0.4 });
    k.cyl(S.Paint, L.band, 0.4, 0.4, 0.02, 0, 0.232, 0, { seg: 8 });
    k.cyl(S.Glass, 0x3f6a70, 0.385, 0.385, 0.012, 0, 0.246, 0, { seg: 16 });
    k.cyl(S.Block, 0xb8a684, 0.06, 0.09, 0.34, 0, 0.3, 0, { seg: 12, wear: 0.4 });
    k.cyl(S.Block, 0xc4b290, 0.2, 0.08, 0.07, 0, 0.47, 0, { seg: 16, wear: 0.4 });
    if (!k.lod) k.cyl(S.Glass, 0x3f6a70, 0.17, 0.17, 0.01, 0, 0.503, 0, { seg: 14 });
  },
};

function top(k: Kit, p: Plan, look: number): void {
  const L = LOOKS[look];
  const ox = -p.w / 2 + 0.5;
  const oz = -p.h / 2 + 0.5;
  const sill = p.n ? ROOM.low : ROOM.sill;
  // (No ceiling over the stairs.)
  const roofed = (x: number, z: number): boolean => !p.open(p.at(x, z)) && !(p.tall && (FLIGHT[p.at(x, z)] || p.over(x, z) === '~'));
  for (const [a, b, c, d] of cover(p, roofed)) {
    k.box(S.Plaster, L.plaster, c - a, ROOM.roof - 0.02, d - b, (a + c) / 2, HIGH - ROOM.roof / 2 - 0.004, (b + d) / 2, { r: 0.004, wear: 0.3 });
    if (!p.tall) k.box(S.Dirt, 0xb49a70, c - a - 0.02, 0.02, d - b - 0.02, (a + c) / 2, HIGH - 0.004, (b + d) / 2);
  }
  if (p.tall) {
    for (const [a, b, c, d] of cover(p, (x, z) => roofed(x, z) && p.last(x, z))) k.box(S.Dirt, 0xb49a70, c - a - 0.02, 0.02, d - b - 0.02, (a + c) / 2, HIGH - 0.004, (b + d) / 2);
    // Where the stairs come out on the roof.
    for (let z = 0; z < p.h; z++) {
      for (let x = 0; x < p.w; x++) {
        const way = FLIGHT[p.at(x, z)];
        if (!way || !p.last(x, z)) continue;
        for (const [dx, dz] of SIDE) {
          const to = p.at(x + dx, z + dz);
          if (to !== p.at(x, z) && !(dx === way[0] && dz === way[1]) && !p.open(to)) banister(k, ox + x, HIGH, oz + z, dx, dz, L.wood);
        }
      }
    }
  }
  for (const [x, z] of pillars(p)) k.cyl(S.Plaster, L.plaster, 0.2, 0.17, HIGH - ROOM.roof - CUT, x, (HIGH - ROOM.roof + CUT) / 2, z, { seg: 18, wear: 0.4 });
  // Beams under it, the short way across each room.
  if (!k.lod) {
    for (const r of p.rooms) {
      for (const [a, b, c, d] of cover(p, (x, z) => p.room(x, z) === r)) {
        const across = c - a >= d - b;
        const [from, to] = across ? [a, c] : [b, d];
        for (let t = from + 0.25; t < to; t += 0.5) k.box(S.Wood, P.woodDark, across ? 0.085 : c - a + 0.7, 0.09, across ? d - b + 0.7 : 0.085, across ? t : (a + c) / 2, HIGH - ROOM.roof - 0.045, across ? (b + d) / 2 : t, { wear: 0.5 });
      }
    }
  }
  walls(k, p, (r) => {
    const t = thick(r);
    const ceiling = HIGH - ROOM.roof;
    /** Where the parapet runs along this wall: beside the open air, but not across the top of the steps. */
    const up = (a: number, b: number): number => {
      const i = Math.min(r.letters.length - 1, Math.max(0, Math.round((a + b) / 2)));
      return r.outer && r.last(i) && ([1, -1] as const).some((s) => r.open(r.beside(i, s).letter)) ? HIGH + ROOM.parapet : ceiling;
    };
    for (const [a, b] of piers(r)) {
      if (b - a < 0.01) continue;
      k.box(S.Plaster, L.plaster, b - a, ceiling - CUT, t, (a + b) / 2, (ceiling + CUT) / 2, 0, { r: 0.006, wear: 0.35 });
    }
    for (const o of openings(r)) {
      const lintel = o.kind === 'window' ? ROOM.window : ROOM.door;
      k.box(S.Plaster, L.plaster, o.w, ceiling - lintel, t, o.x, (ceiling + lintel) / 2, 0, { r: 0.004, wear: 0.35 });
      if (o.w < 1) k.box(S.Wood, L.wood, o.w + 0.2, 0.07, t + 0.02, o.x, lintel + 0.03, 0, { wear: 0.6 });
      for (const s of [-1, 1]) if (o.w < 1) k.box(S.Wood, L.wood, 0.05, lintel - CUT, o.kind === 'window' ? 0.1 : t * 0.8, o.x + s * (o.w / 2 - 0.022), (lintel + CUT) / 2, 0, { wear: 0.6 });
      if (k.lod) continue;
      for (const s of [1, -1] as const) {
        const { letter, room } = r.beside(o.x, s);
        if (o.kind === 'window' && room && !WASHED.has(room.name)) k.bar(S.Wood, L.wood, [o.x - o.w / 2 - 0.14, ROOM.window + 0.06, s * (t / 2 + 0.05)], [o.x + o.w / 2 + 0.14, ROOM.window + 0.06, s * (t / 2 + 0.05)], 0.012);
        if (letter !== ' ' && letter !== ',' && letter !== '=') continue;
        const z = s * (t / 2 + 0.02);
        if (o.kind === 'window' && k.rnd() < 0.6) {
          // Shutters, folded back.
          for (const e of [-1, 1]) k.box(S.Wood, L.wood, o.w / 2 - 0.02, ROOM.window - sill, 0.03, o.x + e * o.w * 0.78, (ROOM.window + sill) / 2, z, { wear: 0.7, ry: e * s * k.vary(0, 0.25) });
        } else if (o.kind === 'door' && letter === ' ') {
          // A bit of shade over the door.
          k.at(o.x, lintel + 0.16, z, s > 0 ? 0 : Math.PI, () => {
            k.box(S.Sheet, 0x9a8a70, 1.15, 0.02, 0.5, 0, 0, 0.22, { rx: 0.22, wear: 0.7 });
            for (const e of [-0.5, 0.5]) k.bar(S.Rust, P.rust, [e, 0.03, 0.03], [e, -0.05, 0.44], 0.012);
          });
        }
      }
    }
    if (!r.outer) return;
    // The parapet, tile by tile where there's an edge.
    const n = r.letters.length;
    let from = -1;
    for (let i = 0; i <= n; i++) {
      const edge = i < n && up(i, i) > ceiling && !landing(r, i);
      if (edge && from < 0) from = i;
      if (edge || from < 0) continue;
      const [a, b] = [from === 0 ? -t / 2 : from - 0.5, i === n ? n - 1 + t / 2 : i - 0.5];
      from = -1;
      k.box(S.Plaster, L.plaster, b - a, ROOM.parapet + ROOM.roof, t, (a + b) / 2, HIGH + (ROOM.parapet - ROOM.roof) / 2, 0, { r: 0.006, wear: 0.35 });
      k.box(S.Plaster, L.warm, b - a + 0.05, 0.05, t + 0.05, (a + b) / 2, HIGH + ROOM.parapet + 0.01, 0, { r: 0.012, wear: 0.5 });
      if (k.lod) continue;
      // Rain spouts, and now and then an air conditioner.
      for (const s of [1, -1] as const) {
        for (let x = Math.ceil(a) + 0.9; x < b - 1; x += 2.6) if (r.beside(Math.round(x), s).letter === ' ') k.box(S.Wood, P.woodDark, 0.08, 0.06, 0.34, x, HIGH + 0.02, s * (t / 2 + 0.14), { wear: 0.6 });
        if (b - a > 4 && r.beside(Math.round(b - 1.75), s).letter === ' ' && k.rnd() < 0.5) k.at(b - 1.75, HIGH - 0.33, s * (t / 2 + 0.01), s > 0 ? 0 : Math.PI, () => k.ac(0, 0, 0, 0.9));
      }
    }
  });
  // A bulb on a wire in every room, a fan where people sit.
  for (const r of p.rooms) {
    const cx = r.tiles.reduce((n, q) => n + q[0], 0) / r.tiles.length;
    const cz = r.tiles.reduce((n, q) => n + q[1], 0) / r.tiles.length;
    const [x, z] = [ox + cx, oz + cz];
    if (r.tiles.length < 4 || !p.room(Math.round(cx), Math.round(cz))) continue;
    if ((r.name === 'living room' || r.name === 'shop floor' || r.name === 'lobby' || r.name === 'classroom') && !k.lod) {
      k.bar(S.Steel, 0x8a7a58, [x, HIGH - 0.1, z], [x, HIGH - 0.27, z], 0.012);
      k.cyl(S.Paint, 0x8a7a58, 0.06, 0.05, 0.06, x, HIGH - 0.28, z, { seg: 12 });
      const turn = k.rnd() * 1.5;
      for (let q = 0; q < 4; q++) k.at(x, HIGH - 0.285, z, turn + (q * Math.PI) / 2, () => k.box(S.Wood, 0x7a5636, 0.5, 0.01, 0.11, 0.32, 0, 0, { rx: 0.18 }));
      if (k.rnd() < 0.6) k.ball(S.Lamp, 0xffd9a0, 0.05, x, HIGH - 0.34, z, { seg: 8 });
    } else if (k.rnd() < 0.55) {
      k.bar(S.Rubber, 0x1a1816, [x, HIGH - 0.1, z], [x, HIGH - 0.34, z], 0.006);
      k.ball(S.Lamp, 0xffd9a0, 0.045, x, HIGH - 0.37, z, { seg: 8 });
    }
  }
  const roof = flat(p, roofed);
  if (roof) k.at((roof[0] + roof[2] + 1 - p.w) / 2, 0, (roof[1] + roof[3] + 1 - p.h) / 2, 0, () => clutter(k, L, roof[2] - roof[0] + 1, roof[3] - roof[1] + 1));
}

/** The biggest rectangle of roof with nothing on top of it, walls and all, as [x0, z0, x1, z1]; the whole house if that will do. */
function flat(p: Plan, roofed: (x: number, z: number) => boolean): [number, number, number, number] | null {
  if (!p.tall && [[0, 0], [p.w - 1, 0], [0, p.h - 1], [p.w - 1, p.h - 1]].every(([x, z]) => p.at(x, z) !== ' ')) return [0, 0, p.w - 1, p.h - 1];
  let best: [number, number, number, number] | null = null;
  let most = 24;
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; x++) {
      for (let w = 0, h = 99; x + w < p.w && roofed(x + w, z) && p.last(x + w, z); w++) {
        let n = 0;
        while (n < h && z + n < p.h && roofed(x + w, z + n) && p.last(x + w, z + n)) n++;
        h = Math.min(h, n);
        if (w > 3 && h > 4 && (w + 1) * h > most) [best, most] = [[x, z, x + w, z + h - 1], (w + 1) * h];
      }
    }
  }
  return best;
}

/** What people keep on their roofs, in the corners, out of the way. */
function clutter(k: Kit, L: Look, w: number, h: number): void {
  const [ex, ez] = [w / 2 - 0.5 + T / 2 - 0.62, h / 2 - 0.5 + T / 2 - 0.62];
  k.at(-ex, HIGH, -ez, 0, () => k.waterTank(0, 0, 0, 0.24, 0.42, k.rnd() < 0.5 ? 0x3a3c3b : 0x8a3f2c));
  if (k.rnd() < 0.7) k.dish(ex, HIGH, -ez, 0.24, k.vary(-0.5, 0.9));
  if (k.rnd() < 0.6) k.antenna(ex - 0.3, HIGH, ez, 0.8);
  // Washing on a line, along one side.
  if (k.rnd() < 0.8) {
    const [a, b, y] = [-ex + 0.9, Math.min(ex - 0.7, -ex + 4.4), HIGH + 0.82];
    for (const x of [a, b]) k.bar(S.Wood, P.woodDark, [x, HIGH, -ez + 0.1], [x, y, -ez + 0.1], 0.025);
    k.bar(S.Cloth, 0xb8a888, [a, y - 0.03, -ez + 0.1], [b, y - 0.03, -ez + 0.1], 0.008);
    for (let x = a + 0.3; x < b - 0.3; x += k.vary(0.5, 0.8)) {
      const [cw, ch] = [k.vary(0.3, 0.5), k.vary(0.3, 0.55)];
      k.box(S.Cloth, [0xd8d0bc, 0x8f4a3c, 0x4c6b82, 0xc9b26a, 0x7d8f7a][(k.rnd() * 5) | 0], cw, ch, 0.015, x + cw / 2, y - 0.04 - ch / 2, -ez + 0.1, { r: 0.004, rx: k.vary(-0.08, 0.08) });
    }
  }
  // Rugs airing over the edge, and odds and ends.
  k.box(S.Wood, P.wood, 0.8, 0.09, 0.6, ex - 0.1, HIGH + 0.045, ez - 0.9, { wear: 0.6, ry: k.vary(-0.2, 0.2) });
  if (k.rnd() < 0.6) k.crate(ex - 0.1, HIGH + 0.09, ez - 0.9, 0.36, 0.3, 0.36);
  if (k.rnd() < 0.7) k.box(S.Cloth, L.rug, 0.7, 0.4, 0.02, k.vary(-ex * 0.4, ex * 0.4), HIGH + ROOM.parapet - 0.16, h / 2 - 0.5 + T / 2 + 0.03, { r: 0.004, wear: 0.4 });
}

/** Is the nth tile of this wall where the steps up to the roof come out? */
function landing(r: Run, n: number): boolean {
  return r.lands(n);
}

/** A door leaf, hung at the origin and shut along +x. */
export function buildLeaf(lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 3, 0.2);
  const w = DOOR_W - 0.08;
  const h = ROOM.door - 0.03;
  k.box(S.Wood, 0xffffff, w, h, 0.04, w / 2, h / 2 + 0.015, 0, { wear: 0.6 });
  if (!lod) {
    for (const s of [-1, 1]) {
      for (const y of [0.18, 0.55, 0.92]) k.box(S.Wood, 0xd8d0c0, w - 0.04, 0.06, 0.014, w / 2, y, s * 0.024, { wear: 0.5 });
      k.beam(S.Wood, 0xd8d0c0, [0.05, 0.2, s * 0.024], [w - 0.05, 0.53, s * 0.024], 0.045, { wear: 0.5 });
      k.box(S.Steel, 0x55524a, 0.02, 0.09, 0.05, w - 0.06, 0.52, s * 0.04, { wear: 0.3 });
    }
  }
  return k.done();
}

export function buildHouse(name: string, lod: 0 | 1): THREE.BufferGeometry {
  const [part, look, text, n, above, below] = name.split('|');
  const k = new Kit(lod, 3 + text.length * 7 + Number(look) * 13 + Number(n ?? 0) * 31, 0.2);
  (part === 'top' ? top : base)(k, plan(text, n, above, below), Number(look));
  return k.done();
}
