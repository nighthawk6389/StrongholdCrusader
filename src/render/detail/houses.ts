import type * as THREE from 'three';
import { FLOOR_H, ROOM } from '../../sim/land';
import { Kit, PAINT as P } from './kit';
import { Surface as S } from './surfaces';

/**
 * Houses with rooms in them, built from their plan (see `Land.hall`): the lower part of the walls with the floor, and
 * the rest (upper walls, lintels, roof) as a model of its own, so that it can be taken off to look in from above.
 * One tile is one unit; models are centred on their footprint with the floor at 0.
 */

/** Where the walls are cut when the top is off. */
export const CUT = 0.95;
const HIGH = FLOOR_H[1];
/** How thick walls are, and how wide the holes in them. */
const T = 0.36;
const DOOR_W = 0.8;
const WINDOW_W = 0.66;

/** Plaster, the painted band along the bottom of the walls inside, woodwork, the rug. */
const LOOKS: readonly { plaster: number; warm: number; band: number; wood: number; rug: number; floor: number }[] = [
  { plaster: 0xcdb48a, warm: 0xc4a77a, band: 0x4f7f7a, wood: 0x3f6a73, rug: 0x7c2f28, floor: 0xa89878 },
  { plaster: 0xd8c6a2, warm: 0xcdb78e, band: 0x7a8f5a, wood: 0x55683f, rug: 0x2f4668, floor: 0x9d8a6e },
  { plaster: 0xc3a27a, warm: 0xb8956b, band: 0x9a6a45, wood: 0x7a4f35, rug: 0x86542c, floor: 0xaa9a80 },
  { plaster: 0xdccfb4, warm: 0xcfc09f, band: 0x57789a, wood: 0x3a5a78, rug: 0x6d2b3c, floor: 0xb0a284 },
];
export const HOUSE_LOOKS = LOOKS.length;

/** Name a house's model goes by: all that's needed to build it. */
export const houseModel = (part: 'base' | 'top', look: number, plan: readonly string[]): string => `${part}|${look}|${plan.join('/')}`;

const SOLID = new Set(['#', 'w', 'D', '+', '_']);

interface Plan {
  rows: string[];
  w: number;
  h: number;
  at: (x: number, z: number) => string;
}

/** A stretch of wall in a straight line. `f(n)` gives the letter of its nth tile; everything is drawn along +x. */
interface Run {
  letters: string;
  /** Which side of it is out of doors, looking along it with +z to the right: 1 = +z, -1 = -z, 0 = neither. */
  out: 1 | -1 | 0;
  /** Whether its ends run on into another wall. */
}

function plan(text: string): Plan {
  const rows = text.split('/');
  return { rows, w: rows[0].length, h: rows.length, at: (x, z) => rows[z]?.[x] ?? ' ' };
}

/** Every stretch of wall, placed so that it runs along +x from its first tile's middle at the origin. */
function walls(k: Kit, p: Plan, draw: (r: Run) => void): void {
  const isWall = (x: number, z: number): boolean => SOLID.has(p.at(x, z));
  const ox = -p.w / 2 + 0.5;
  const oz = -p.h / 2 + 0.5;
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; ) {
      let n = 0;
      while (isWall(x + n, z)) n++;
      if (n > 1) {
        const letters = p.rows[z].slice(x, x + n);
        const out = z === 0 ? -1 : z === p.h - 1 ? 1 : 0;
        k.at(ox + x, 0, oz + z, 0, () => draw({ letters, out }));
      }
      x += Math.max(1, n);
    }
  }
  for (let x = 0; x < p.w; x++) {
    for (let z = 0; z < p.h; ) {
      let n = 0;
      while (isWall(x, z + n)) n++;
      if (n > 1) {
        const letters = p.rows.slice(z, z + n).map((r) => r[x]).join('');
        // Turned so that +x runs along +z: +z then points to -x.
        const out = x === 0 ? 1 : x === p.w - 1 ? -1 : 0;
        k.at(ox + x, 0, oz + z, -Math.PI / 2, () => draw({ letters, out }));
      }
      z += Math.max(1, n);
    }
  }
}

/** Openings along a run that belong to it (a door at a crossing belongs to the wall it's in, not the one it ends). */
function openings(r: Run): { x: number; w: number; kind: 'door' | 'window' }[] {
  return [...r.letters].flatMap((c, i) => {
    if (i === 0 || i === r.letters.length - 1 || c === '#') return [];
    return [{ x: i, w: c === 'w' ? WINDOW_W : DOOR_W, kind: c === 'w' ? ('window' as const) : ('door' as const) }];
  });
}

/** The solid pieces between openings, as [from, to]. */
function piers(r: Run): [number, number][] {
  const out: [number, number][] = [];
  let from = -T / 2;
  for (const o of openings(r)) {
    out.push([from, o.x - o.w / 2]);
    from = o.x + o.w / 2;
  }
  out.push([from, r.letters.length - 1 + T / 2]);
  return out;
}

function base(k: Kit, p: Plan, look: number): void {
  const L = LOOKS[look];
  // Floor, and a rug where there's room for one.
  k.box(S.Block, L.floor, p.w - 1, 0.06, p.h - 1, 0, -0.012, 0, { r: 0.004, wear: 0.5 });
  const seen = new Set<string>();
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; x++) {
      if (SOLID.has(p.at(x, z)) || p.at(x, z) === ' ' || seen.has(`${x},${z}`)) continue;
      let w = 0;
      while (!SOLID.has(p.at(x + w, z)) && p.at(x + w, z) !== ' ') w++;
      let h = 0;
      while (!SOLID.has(p.at(x, z + h)) && p.at(x, z + h) !== ' ') h++;
      for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) seen.add(`${x + a},${z + b}`);
      if (w < 2 || h < 2 || k.rnd() < 0.25) continue;
      const [cx, cz] = [x + (w - p.w) / 2, z + (h - p.h) / 2];
      const [rw, rh] = [Math.min(2.4, w - 0.9), Math.min(1.7, h - 0.7)];
      k.box(S.Cloth, L.rug, rw, 0.012, rh, cx, 0.024, cz, { r: 0.003, wear: 0.4 });
      if (k.lod) continue;
      for (const s of [-1, 1]) {
        k.box(S.Cloth, 0xcbb487, rw - 0.16, 0.013, 0.05, cx, 0.026, cz + s * (rh / 2 - 0.11), { r: 0.002, wear: 0.4 });
        k.box(S.Cloth, 0xcbb487, 0.05, 0.013, rh - 0.17, cx + s * (rw / 2 - 0.1), 0.026, cz, { r: 0.002, wear: 0.4 });
        k.box(S.Cloth, 0xb9a98a, 0.05, 0.01, rh - 0.02, cx + s * (rw / 2 + 0.025), 0.022, cz, { r: 0.002 });
      }
      k.box(S.Cloth, L.band, rw * 0.42, 0.014, rh * 0.36, cx, 0.027, cz, { r: 0.002, wear: 0.4, ry: Math.PI / 4 * (k.rnd() < 0.5 ? 1 : 0) });
    }
  }
  walls(k, p, (r) => {
    const side = (z: number): number => (r.out === 0 || r.out !== z ? 1 : 0);
    const block = (a: number, b: number, y0: number, y1: number): void => {
      if (b - a < 0.01) return;
      const [w, x] = [b - a, (a + b) / 2];
      k.box(S.Plaster, L.plaster, w, y1 - y0, T, x, (y0 + y1) / 2, 0, { r: 0.006, wear: 0.4 });
      // Along the foot: a painted band indoors, stone outside.
      for (const s of [1, -1]) {
        const [high, surf, color] = side(s) ? [Math.min(y1, 0.55), S.Paint, L.band] : [Math.min(y1, 0.2), S.Block, 0xa08f74];
        k.box(surf, color, w - (side(s) ? 0 : -0.02), high, 0.02, x, high / 2, s * (T / 2 + 0.003), { r: 0.003, wear: side(s) ? 0.55 : 0.4 });
      }
    };
    for (const [a, b] of piers(r)) {
      block(a, b, -0.25, CUT);
      if (b - a > 0.01) k.box(S.Dirt, 0x75624b, b - a, 0.012, T + 0.012, (a + b) / 2, CUT, 0, { r: 0.002 });
    }
    for (const o of openings(r)) {
      if (o.kind === 'window') {
        block(o.x - o.w / 2, o.x + o.w / 2, -0.25, ROOM.sill - 0.03);
        k.box(S.Wood, L.wood, o.w + 0.02, 0.045, T + 0.1, o.x, ROOM.sill - 0.02, 0, { wear: 0.6 });
        for (const s of [-1, 1]) k.box(S.Wood, L.wood, 0.045, CUT - ROOM.sill, 0.1, o.x + s * (o.w / 2 - 0.02), (CUT + ROOM.sill) / 2, 0, { wear: 0.6 });
      } else {
        k.box(S.Block, 0x9c8a6c, o.w, 0.03, T + 0.04, o.x, 0.012, 0, { wear: 0.6 });
        for (const s of [-1, 1]) k.box(S.Wood, L.wood, 0.06, CUT, T * 0.55, o.x + s * (o.w / 2 - 0.025), CUT / 2, 0, { wear: 0.6 });
        if (r.out) k.box(S.Block, 0xa08f74, 1, 0.07, 0.3, o.x, 0.02, r.out * (T / 2 + 0.16), { wear: 0.4 });
      }
    }
  });
}

function top(k: Kit, p: Plan, look: number): void {
  const L = LOOKS[look];
  const [W, D] = [p.w - 1 + T, p.h - 1 + T];
  k.box(S.Plaster, L.plaster, W - 0.02, ROOM.roof - 0.02, D - 0.02, 0, HIGH - ROOM.roof / 2 - 0.004, 0, { r: 0.004, wear: 0.3 });
  k.box(S.Dirt, 0xb49a70, W - 0.04, 0.02, D - 0.04, 0, HIGH - 0.004, 0);
  // Beams under it, the short way.
  if (!k.lod) {
    const along = W >= D;
    const run = along ? W : D;
    for (let x = -run / 2 + 0.4; x < run / 2 - 0.2; x += 0.5) k.box(S.Wood, P.woodDark, along ? 0.09 : W + 0.3, 0.09, along ? D + 0.3 : 0.09, along ? x : 0, HIGH - ROOM.roof - 0.045, along ? 0 : x, { wear: 0.5 });
  }
  walls(k, p, (r) => {
    const up = r.out ? HIGH + ROOM.parapet : HIGH - ROOM.roof;
    for (const [a, b] of piers(r)) if (b - a > 0.01) k.box(S.Plaster, L.plaster, b - a, up - CUT, T, (a + b) / 2, (up + CUT) / 2, 0, { r: 0.006, wear: 0.35 });
    for (const o of openings(r)) {
      const lintel = o.kind === 'window' ? ROOM.window : ROOM.door;
      k.box(S.Plaster, L.plaster, o.w, up - lintel, T, o.x, (up + lintel) / 2, 0, { r: 0.004, wear: 0.35 });
      k.box(S.Wood, L.wood, o.w + 0.2, 0.07, T + 0.02, o.x, lintel + 0.03, 0, { wear: 0.6 });
      for (const s of [-1, 1]) k.box(S.Wood, L.wood, 0.05, lintel - CUT, o.kind === 'window' ? 0.1 : T * 0.55, o.x + s * (o.w / 2 - 0.022), (lintel + CUT) / 2, 0, { wear: 0.6 });
      if (!r.out || k.lod) continue;
      const z = r.out * (T / 2 + 0.02);
      if (o.kind === 'window' && k.rnd() < 0.6) {
        // Shutters, folded back.
        for (const s of [-1, 1]) k.box(S.Wood, L.wood, o.w / 2 - 0.02, ROOM.window - ROOM.sill, 0.03, o.x + s * o.w * 0.78, (ROOM.window + ROOM.sill) / 2, z, { wear: 0.7, ry: s * r.out * k.vary(0, 0.25) });
      } else if (o.kind === 'door') {
        // A bit of shade over the door.
        k.at(o.x, lintel + 0.16, z, r.out > 0 ? 0 : Math.PI, () => {
          k.box(S.Sheet, 0x9a8a70, 1.15, 0.02, 0.5, 0, 0, 0.22, { rx: 0.22, wear: 0.7 });
          for (const s of [-0.5, 0.5]) k.bar(S.Rust, P.rust, [s, 0.03, 0.03], [s, -0.05, 0.44], 0.012);
        });
      }
    }
    if (!r.out) return;
    k.box(S.Plaster, L.warm, r.letters.length - 1 + T + 0.05, 0.05, T + 0.05, (r.letters.length - 1) / 2, up + 0.01, 0, { r: 0.012, wear: 0.5 });
    if (k.lod) return;
    // Rain spouts, and wires along the front.
    for (let x = 1.4; x < r.letters.length - 1.4; x += 2.6) k.box(S.Wood, P.woodDark, 0.08, 0.06, 0.34, x, HIGH + 0.02, r.out * (T / 2 + 0.14), { wear: 0.6 });
    if (k.rnd() < 0.5) k.at(r.letters.length - 1.75, HIGH - 0.33, r.out * (T / 2 + 0.01), r.out > 0 ? 0 : Math.PI, () => k.ac(0, 0, 0, 0.9));
  });
  // A bulb on a wire in every room.
  const seen = new Set<string>();
  for (let z = 0; z < p.h; z++) {
    for (let x = 0; x < p.w; x++) {
      if (SOLID.has(p.at(x, z)) || p.at(x, z) === ' ' || seen.has(`${x},${z}`)) continue;
      let w = 0;
      while (!SOLID.has(p.at(x + w, z)) && p.at(x + w, z) !== ' ') w++;
      let h = 0;
      while (!SOLID.has(p.at(x, z + h)) && p.at(x, z + h) !== ' ') h++;
      for (let a = 0; a < w; a++) for (let b = 0; b < h; b++) seen.add(`${x + a},${z + b}`);
      if (w < 2 || h < 2 || k.rnd() < 0.45) continue;
      const [cx, cz] = [x + (w - p.w) / 2, z + (h - p.h) / 2];
      k.bar(S.Rubber, 0x1a1816, [cx, HIGH - 0.1, cz], [cx, HIGH - 0.34, cz], 0.006);
      k.ball(S.Lamp, 0xffd9a0, 0.045, cx, HIGH - 0.37, cz, { seg: 8 });
    }
  }
  // What people keep on their roofs, in the corners, out of the way.
  const [ex, ez] = [W / 2 - 0.62, D / 2 - 0.62];
  k.at(-ex, HIGH, -ez, 0, () => k.waterTank(0, 0, 0, 0.24, 0.42, k.rnd() < 0.5 ? 0x3a3c3b : 0x8a3f2c));
  if (k.rnd() < 0.7) k.dish(ex, HIGH, -ez, 0.24, k.vary(-0.5, 0.9));
  if (k.rnd() < 0.6) k.antenna(ex - 0.3, HIGH, ez, 0.8);
  // Washing on a line, along one side.
  if (k.rnd() < 0.75) {
    const [a, b, y] = [-ex + 0.9, Math.min(ex - 0.7, -ex + 4.4), HIGH + 0.82];
    for (const x of [a, b]) k.bar(S.Wood, P.woodDark, [x, HIGH, -ez + 0.1], [x, y, -ez + 0.1], 0.025);
    k.bar(S.Cloth, 0xb8a888, [a, y - 0.03, -ez + 0.1], [b, y - 0.03, -ez + 0.1], 0.008);
    for (let x = a + 0.3; x < b - 0.3; x += k.vary(0.5, 0.8)) {
      const [w, h] = [k.vary(0.3, 0.5), k.vary(0.3, 0.55)];
      k.box(S.Cloth, [0xd8d0bc, 0x8f4a3c, 0x4c6b82, 0xc9b26a, 0x7d8f7a][(k.rnd() * 5) | 0], w, h, 0.015, x + w / 2, y - 0.04 - h / 2, -ez + 0.1, { r: 0.004, rx: k.vary(-0.08, 0.08) });
    }
  }
  // Rugs airing over the edge, and odds and ends.
  k.box(S.Wood, P.wood, 0.8, 0.09, 0.6, ex - 0.1, HIGH + 0.045, ez - 0.9, { wear: 0.6, ry: k.vary(-0.2, 0.2) });
  if (k.rnd() < 0.6) k.crate(ex - 0.1, HIGH + 0.09, ez - 0.9, 0.36, 0.3, 0.36);
  if (k.rnd() < 0.7) k.box(S.Cloth, L.rug, 0.7, 0.4, 0.02, k.vary(-ex * 0.4, ex * 0.4), HIGH + ROOM.parapet - 0.16, D / 2 + 0.03, { r: 0.004, wear: 0.4 });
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
  const [part, look, text] = name.split('|');
  const k = new Kit(lod, 3 + text.length * 7 + Number(look) * 13, 0.2);
  (part === 'top' ? top : base)(k, plan(text), Number(look));
  return k.done();
}
