import { turned } from '../land';
import type { Rng } from '../rng';

/**
 * Houses nobody has seen before: each is worked out from a few wishes (how big, how many floors, what it is) and the
 * luck of the draw. What comes out are plans as in `townHouses`, one for each floor.
 */

/** A rectangle of floor, both ends included; the walls are round it. */
interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** What people do in a room. */
type Use = 'living' | 'kitchen' | 'dining' | 'bedroom' | 'bath' | 'store' | 'office' | 'archive' | 'class' | 'ward' | 'shop' | 'lobby' | 'workshop' | 'stairs' | 'passage' | 'empty';

interface Room extends Box {
  use: Use;
}

export interface Recipe {
  name: string;
  /** How many tiles it is across and deep (walls included), and how many floors it has: from, to. */
  w: readonly [number, number];
  h: readonly [number, number];
  floors: readonly [number, number];
  /** Rooms bigger than this get divided. */
  room: number;
  /** How often there's a passage with rooms on either side; a courtyard; a corner missing. (0..1) */
  passage: number;
  court?: number;
  corner?: number;
  /** What there has to be downstairs, the most important first, and what the rest of the rooms are. */
  ground: readonly Use[];
  above: readonly Use[];
}

export interface Design {
  name: string;
  /** Its floors from the ground up. */
  plans: string[][];
  /** Steps to the roof outside (see `Land.hall`), if there are none inside. */
  up: [number, number] | null;
}

/** Everything a town might have. */
export const RECIPES: readonly Recipe[] = [
  { name: 'Guest house', w: [15, 19], h: [11, 13], floors: [2, 2], room: 16, passage: 0.9, ground: ['lobby', 'dining', 'kitchen', 'office', 'bath'], above: ['bedroom', 'bedroom', 'bath'] },
  { name: 'School', w: [15, 18], h: [11, 13], floors: [1, 2], room: 30, passage: 0.8, corner: 0.4, ground: ['class', 'class', 'office', 'store'], above: ['class', 'office', 'archive'] },
  { name: 'Corner shop', w: [10, 13], h: [10, 13], floors: [1, 2], room: 24, passage: 0.2, corner: 0.3, ground: ['shop', 'store', 'kitchen'], above: ['bedroom', 'living', 'bath'] },
  { name: 'Tailor', w: [9, 12], h: [10, 13], floors: [2, 2], room: 18, passage: 0.3, ground: ['shop', 'workshop', 'store'], above: ['living', 'kitchen', 'bedroom', 'bath'] },
  { name: 'Merchant', w: [14, 18], h: [12, 14], floors: [1, 2], room: 20, passage: 0.4, court: 0.8, ground: ['living', 'kitchen', 'dining', 'office'], above: ['bedroom', 'bedroom', 'bath', 'living'] },
  { name: 'Post office', w: [13, 16], h: [10, 12], floors: [1, 2], room: 22, passage: 0.6, corner: 0.3, ground: ['lobby', 'archive', 'office', 'store'], above: ['office', 'archive', 'office'] },
  { name: 'Garage', w: [13, 16], h: [10, 13], floors: [1, 1], room: 48, passage: 0, corner: 0.5, ground: ['workshop', 'store', 'office', 'bath'], above: ['store', 'office'] },
  { name: 'Doctor', w: [12, 15], h: [10, 12], floors: [1, 2], room: 16, passage: 0.8, ground: ['lobby', 'ward', 'office', 'store'], above: ['ward', 'bedroom', 'bath'] },
  { name: 'Tea house', w: [13, 16], h: [11, 13], floors: [1, 2], room: 40, passage: 0, court: 0.6, corner: 0.3, ground: ['dining', 'kitchen', 'living', 'store'], above: ['living', 'bedroom'] },
  { name: 'Bakery', w: [10, 13], h: [10, 12], floors: [1, 2], room: 22, passage: 0.1, corner: 0.4, ground: ['shop', 'kitchen', 'store'], above: ['bedroom', 'living', 'bath'] },
  { name: 'Library', w: [12, 16], h: [10, 13], floors: [2, 2], room: 34, passage: 0.1, corner: 0.4, ground: ['archive', 'office', 'lobby'], above: ['archive', 'office', 'archive'] },
  { name: 'Town hall', w: [15, 18], h: [11, 13], floors: [2, 2], room: 26, passage: 0.6, corner: 0.5, ground: ['lobby', 'class', 'office', 'archive'], above: ['office', 'archive', 'office', 'class'] },
  { name: 'Weaver', w: [11, 15], h: [10, 13], floors: [1, 2], room: 30, passage: 0.1, corner: 0.5, ground: ['workshop', 'store', 'living', 'kitchen'], above: ['bedroom', 'bath', 'store'] },
  { name: 'Family house', w: [9, 13], h: [10, 13], floors: [1, 2], room: 16, passage: 0.5, corner: 0.4, ground: ['living', 'kitchen', 'dining', 'bath'], above: ['bedroom', 'bedroom', 'bath'] },
  { name: 'Printer', w: [12, 15], h: [10, 12], floors: [1, 2], room: 30, passage: 0.2, corner: 0.4, ground: ['workshop', 'office', 'store'], above: ['office', 'store', 'archive'] },
];
/** The one that looks down on all the others. */
export const TALL: readonly Recipe[] = [
  { name: 'Apartment block', w: [14, 17], h: [11, 13], floors: [3, 4], room: 18, passage: 0.8, ground: ['lobby', 'living', 'kitchen', 'store'], above: ['living', 'bedroom', 'kitchen', 'bath', 'bedroom'] },
  { name: 'Grand hotel', w: [15, 18], h: [11, 13], floors: [3, 4], room: 18, passage: 0.9, ground: ['lobby', 'dining', 'kitchen', 'office'], above: ['bedroom', 'bedroom', 'bath'] },
  { name: 'Customs house', w: [14, 17], h: [11, 13], floors: [3, 4], room: 24, passage: 0.5, ground: ['lobby', 'store', 'office'], above: ['office', 'archive', 'office', 'store'] },
];

const width = (b: Box): number => b.x1 - b.x0 + 1;
const depth = (b: Box): number => b.z1 - b.z0 + 1;
const area = (b: Box): number => width(b) * depth(b);
const touches = (a: Box, b: Box): boolean => a.x0 <= b.x1 && a.x1 >= b.x0 && a.z0 <= b.z1 && a.z1 >= b.z0;
const same = (a: Box, b: Box): boolean => a.x0 === b.x0 && a.x1 === b.x1 && a.z0 === b.z0 && a.z1 === b.z1;
const SIDES = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const;
/** The least a room can be across. */
const NARROW = 2;

/** The stairs: the first flight along the north side of their hall, the next one along the south side, and so on. */
const STAIRS = 4;

class Draft {
  readonly floors: string[][][] = [];
  readonly rooms: Room[][] = [];

  constructor(
    private readonly rng: Rng,
    readonly w: number,
    readonly h: number,
  ) {}

  chance(p: number): boolean {
    return this.rng.next() < p;
  }

  whole([a, b]: readonly [number, number]): number {
    return a + this.rng.int(b - a + 1);
  }

  pick<T>(list: readonly T[]): T {
    return list[this.rng.int(list.length)];
  }

  shuffled<T>(list: readonly T[]): T[] {
    const out = [...list];
    for (let k = out.length - 1; k > 0; k--) {
      const n = this.rng.int(k + 1);
      [out[k], out[n]] = [out[n], out[k]];
    }
    return out;
  }

  at(k: number, x: number, z: number): string {
    return this.floors[k]?.[z]?.[x] ?? ' ';
  }

  /** Cut a floor up into rooms. What's in `keep` stays as it is. */
  divide(b: Box, keep: readonly Box[], r: Recipe): Box[] | null {
    const inside = keep.filter((k) => touches(k, b));
    if (inside.some((k) => same(k, b))) return [b];
    const both = (p: Box, q: Box, mid: Box[] = []): Box[] | null => {
      const [a, c] = [this.divide(p, keep, r), this.divide(q, keep, r)];
      return a && c ? [...a, ...mid, ...c] : null;
    };
    const cutX = (x: number, wide = 1): [Box, Box] => [{ ...b, x1: x - 1 }, { ...b, x0: x + wide }];
    const cutZ = (z: number, wide = 1): [Box, Box] => [{ ...b, z1: z - 1 }, { ...b, z0: z + wide }];
    const fits = ([p, q]: [Box, Box]): boolean => [p, q].every((c) => width(c) >= NARROW && depth(c) >= NARROW);
    if (inside.length) {
      // Along one side of one of those.
      const ways: [Box, Box][] = [];
      for (const k of inside) {
        for (const x of [k.x0 - 1, k.x1 + 1]) if (x > b.x0 && x < b.x1 && !inside.some((o) => o.x0 <= x && o.x1 >= x)) ways.push(cutX(x));
        for (const z of [k.z0 - 1, k.z1 + 1]) if (z > b.z0 && z < b.z1 && !inside.some((o) => o.z0 <= z && o.z1 >= z)) ways.push(cutZ(z));
      }
      const good = ways.filter(fits);
      return good.length ? both(...this.pick(good)) : null;
    }
    const [w, d] = [width(b), depth(b)];
    const long = w >= d;
    if (Math.max(w, d) >= 9 && Math.min(w, d) >= 7 && this.chance(r.passage)) {
      const wide = this.chance(0.3) ? 2 : 1;
      const [from, size] = long ? [b.z0, d] : [b.x0, w];
      const line = from + 2 + this.rng.int(size - wide - 5);
      // (The wall, the passage, the wall.)
      const mid: Box = long ? { ...b, z0: line + 1, z1: line + wide } : { ...b, x0: line + 1, x1: line + wide };
      const [p, q] = long ? cutZ(line, wide + 2) : cutX(line, wide + 2);
      if (fits([p, q])) return both(p, q, [mid]);
    }
    if (area(b) <= r.room && (Math.max(w, d) < 9 || !this.chance(0.7)) && !(area(b) > r.room * 0.6 && this.chance(0.35))) return [b];
    const across = Math.abs(w - d) < 2 ? this.chance(0.5) : long;
    const size = across ? w : d;
    if (size < NARROW * 2 + 1) return [b];
    const least = size >= 7 && !this.chance(0.2) ? 3 : NARROW;
    const line = (across ? b.x0 : b.z0) + least + this.rng.int(size - least * 2);
    const [p, q] = across ? cutX(line) : cutZ(line);
    return both(p, q);
  }

  /** Which of the rooms on a floor a tile is in (-1 = none). */
  roomAt(k: number, x: number, z: number): number {
    return this.rooms[k].findIndex((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
  }

  /** Next to a door, or at either end of the stairs: that's kept clear. */
  private kept(k: number, x: number, z: number): boolean {
    for (const [dx, dz] of SIDES) if ('D+_^v<>~'.includes(this.at(k, x + dx, z + dz))) return true;
    return false;
  }

  /** Put something down in a room, unless it would be in the way. */
  put(k: number, r: Room, x: number, z: number, c: string): boolean {
    const g = this.floors[k];
    if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1 || !'.:'.includes(g[z][x]) || this.kept(k, x, z)) return false;
    const was = g[z][x];
    g[z][x] = c;
    // Everywhere else in here can still be got to.
    const free: [number, number][] = [];
    for (let b = r.z0; b <= r.z1; b++) for (let a = r.x0; a <= r.x1; a++) if ('.:'.includes(g[b][a])) free.push([a, b]);
    const seen = new Set<number>();
    const queue = free.slice(0, 1);
    for (const [a, b] of queue) {
      if (seen.has(b * 64 + a)) continue;
      seen.add(b * 64 + a);
      for (const [dx, dz] of SIDES) if (a + dx >= r.x0 && a + dx <= r.x1 && b + dz >= r.z0 && b + dz <= r.z1 && '.:'.includes(g[b + dz][a + dx])) queue.push([a + dx, b + dz]);
    }
    if (free.length > 1 && seen.size === free.length) return true;
    g[z][x] = was;
    return false;
  }

  /** Along the walls: so many of these. */
  walls(k: number, r: Room, c: string, n: number, together = false): void {
    let spots: [number, number][] = [];
    for (let z = r.z0; z <= r.z1; z++) for (let x = r.x0; x <= r.x1; x++) if (x === r.x0 || x === r.x1 || z === r.z0 || z === r.z1) spots.push([x, z]);
    spots = this.shuffled(spots);
    if (together && spots.length) {
      // Side by side along one of them.
      const along = this.chance(0.5) ? spots.filter(([, z]) => z === (this.chance(0.5) ? r.z0 : r.z1)) : spots.filter(([x]) => x === (this.chance(0.5) ? r.x0 : r.x1));
      const [ax, az] = along[0] ?? spots[0];
      spots.sort((p, q) => Math.hypot(p[0] - ax, p[1] - az) - Math.hypot(q[0] - ax, q[1] - az));
    }
    for (const [x, z] of spots) if (n > 0 && this.put(k, r, x, z, c)) n--;
  }

  /** Out in the room, in rows with room to walk between them. */
  rows(k: number, r: Room, c: string, dx: number, dz: number, most: number): void {
    const [ox, oz] = [r.x0 + (width(r) > 3 ? 1 : 0), r.z0 + (depth(r) > 3 ? 1 : 0)];
    for (let z = oz; z <= r.z1 - (depth(r) > 3 ? 1 : 0); z += dz) for (let x = ox; x <= r.x1 - (width(r) > 3 ? 1 : 0); x += dx) if (most > 0 && this.put(k, r, x, z, c)) most--;
  }

  furnish(k: number, r: Room): void {
    const n = area(r);
    const big = Math.min(width(r), depth(r));
    // Something to hold the ceiling up in a big one.
    if (width(r) >= 7 && depth(r) >= 6 && r.use !== 'stairs') for (const [x, z] of [[r.x0 + 2, r.z0 + 2], [r.x1 - 2, r.z0 + 2], [r.x0 + 2, r.z1 - 2], [r.x1 - 2, r.z1 - 2]]) this.put(k, r, x, z, '#');
    switch (r.use) {
      case 'living':
        if (big >= 3) for (let z = r.z0 + 1; z < r.z1; z++) for (let x = r.x0 + 1; x < r.x1; x++) if (this.at(k, x, z) === '.') this.floors[k][z][x] = ':';
        this.walls(k, r, 'u', n > 14 ? 3 : 2, true);
        if (big >= 4) this.rows(k, r, 't', 3, 3, 1 + this.rng.int(2));
        this.walls(k, r, 's', 1);
        if (n > 20) this.walls(k, r, 'u', 2);
        break;
      case 'kitchen':
        this.walls(k, r, 'n', Math.min(5, 2 + Math.floor(n / 6)), true);
        if (big >= 4) this.rows(k, r, 't', 2, 3, 1);
        this.walls(k, r, 's', 1);
        break;
      case 'dining':
        this.rows(k, r, 't', 3, 2, 6);
        this.walls(k, r, 'u', n > 20 ? 3 : 1);
        this.walls(k, r, 's', 1);
        break;
      case 'bedroom':
        this.walls(k, r, 'b', n > 11 ? 2 : 1);
        this.walls(k, r, 'r', 1);
        if (n > 14) this.walls(k, r, this.pick(['d', 'u', 'r']), 1);
        break;
      case 'bath':
        this.walls(k, r, 'x', n > 8 ? 3 : 2);
        break;
      case 'office':
        if (big >= 4) this.rows(k, r, 'd', 3, 2, 3);
        else this.walls(k, r, 'd', 1);
        this.walls(k, r, 's', n > 12 ? 2 : 1);
        this.walls(k, r, 'r', 1);
        break;
      case 'archive':
        if (big >= 4) this.rows(k, r, 'l', this.chance(0.5) ? 2 : 3, 2, 9);
        this.walls(k, r, 's', Math.floor(n / 6));
        this.walls(k, r, 'd', 1);
        break;
      case 'class':
        this.rows(k, r, 'd', 2, 2, 9);
        this.walls(k, r, 's', 1);
        break;
      case 'ward':
        this.walls(k, r, 'b', Math.min(4, Math.floor(n / 4)));
        this.walls(k, r, 's', 1);
        break;
      case 'shop':
        if (width(r) >= 4 && depth(r) >= 3) this.rows(k, r, 'g', 1, 9, 3 + this.rng.int(3));
        this.walls(k, r, 's', Math.floor(n / 6), true);
        if (n > 20) this.rows(k, r, 's', 3, 3, 3);
        if (k === 0) this.walls(k, r, 'c', 1);
        break;
      case 'lobby':
        this.walls(k, r, 'g', 3, true);
        this.walls(k, r, 'u', n > 14 ? 3 : 1);
        if (big >= 4) this.rows(k, r, 't', 3, 3, 1);
        break;
      case 'workshop':
        this.walls(k, r, 'm', Math.min(5, Math.floor(n / 6)), this.chance(0.5));
        if (big >= 4) this.rows(k, r, k ? 'm' : this.pick(['k', 'm', 'c']), 3, 3, 3);
        if (k === 0) this.walls(k, r, 'o', 2, true);
        this.walls(k, r, 's', 1);
        break;
      case 'store':
        this.walls(k, r, 's', Math.max(1, Math.floor(n / 6)));
        if (k === 0) {
          this.walls(k, r, 'c', n > 9 ? 2 : 1);
          if (n > 12) this.rows(k, r, this.pick(['k', 'o']), 2, 3, 2);
        } else this.walls(k, r, 'l', n > 9 ? 2 : 1);
        break;
      case 'passage':
        // (Now and then something to get behind.)
        if (big > 1 && n > 12) this.walls(k, r, this.pick(['s', 'u']), 2);
        break;
      case 'stairs':
      case 'empty':
    }
  }
}

/** What each room is for: the important ones first, the largest of them the largest. */
function assign(d: Draft, rooms: Room[], wants: readonly Use[], rest: readonly Use[]): void {
  const left = rooms.filter((r) => r.use === 'empty').sort((a, b) => area(b) - area(a) || a.z0 - b.z0 || a.x0 - b.x0);
  for (const use of wants) {
    if (!left.length) return;
    const small = use === 'bath' || use === 'store' || use === 'kitchen' || use === 'office';
    left.splice(small ? left.length - 1 - (left.length > 2 && d.chance(0.5) ? 1 : 0) : 0, 1)[0].use = use;
  }
  left.forEach((r, n) => (r.use = area(r) <= 5 ? (d.chance(0.5) ? 'bath' : 'store') : rest[n % rest.length]));
}

/** One try at a house; null if it didn't work out. */
function attempt(rng: Rng, r: Recipe, size: { w: number; h: number; floors: number }): string[][] | null {
  const { w, h, floors } = size;
  const d = new Draft(rng, w, h);
  const all: Box = { x0: 1, z0: 1, x1: w - 2, z1: h - 2 };
  // The stairs, somewhere along a wall or in the middle.
  const deep = floors > 1 ? 3 : 2;
  const spot = (from: number, to: number, len: number): number[] => {
    const out: number[] = [];
    for (let v = from; v + len - 1 <= to; v++) if ((v === from || v - from > NARROW) && (v + len - 1 === to || to - (v + len - 1) > NARROW)) out.push(v);
    return out;
  };
  const xs = spot(all.x0, all.x1, STAIRS);
  const zs = spot(all.z0, all.z1, deep);
  if (!xs.length || !zs.length) return null;
  const sx = d.pick(xs);
  const sz = d.pick(zs);
  const core: Box = { x0: sx, z0: sz, x1: sx + STAIRS - 1, z1: sz + deep - 1 };
  // A corner that isn't there, or a courtyard.
  const gone: Box[] = [];
  const clear = (b: Box): boolean => !touches({ x0: b.x0 - 1, z0: b.z0 - 1, x1: b.x1 + 1, z1: b.z1 + 1 }, core);
  let court: Box | null = null;
  if (r.court && w >= 13 && h >= 11 && d.chance(r.court)) {
    const [cw, ch] = [d.whole([4, 6]), d.whole([3, 5])];
    for (let n = 0; n < 12 && !court; n++) {
      const [x, z] = [d.pick(spot(all.x0, all.x1, cw)), d.pick(spot(all.z0, all.z1, ch))];
      const b = { x0: x, z0: z, x1: x + cw - 1, z1: z + ch - 1 };
      if (x !== undefined && z !== undefined && clear(b)) court = b;
    }
  }
  const corner = (cw: number, ch: number): Box => {
    const [east, south] = [d.chance(0.5), d.chance(0.35)];
    return { x0: east ? w - cw : 0, z0: south ? h - ch : 0, x1: east ? w - 1 : cw - 1, z1: south ? h - 1 : ch - 1 };
  };
  if (!court && d.chance(r.corner ?? 0.25)) {
    const b = corner(d.whole([4, Math.max(4, Math.floor(w * 0.42))]), d.whole([3, Math.max(3, Math.floor(h * 0.42))]));
    if (clear(b)) gone.push(b);
  }
  for (let k = 0; k < floors; k++) {
    // The top floor may be smaller than the rest: then there's a terrace beside it, or just the roof.
    if (k > 0 && k === floors - 1 && d.chance(floors > 2 ? 0.45 : 0.5)) {
      const wide = d.whole([4, Math.max(4, Math.floor(w * 0.4))]);
      const tall = d.whole([4, Math.max(4, Math.floor(h * 0.45))]);
      const b = d.pick([
        { x0: 0, z0: 0, x1: wide - 1, z1: h - 1 },
        { x0: w - wide, z0: 0, x1: w - 1, z1: h - 1 },
        { x0: 0, z0: 0, x1: w - 1, z1: tall - 1 },
        { x0: 0, z0: h - tall, x1: w - 1, z1: h - 1 },
        corner(Math.floor(w * 0.5), Math.floor(h * 0.5)),
      ]);
      if (clear(b)) gone.push(b);
    }
    // (Cut to the inside of the walls: a box that's missing keeps a wall between it and the rest.)
    const keep = [core, ...(court ? [court] : []), ...gone.map((b) => ({ x0: Math.max(b.x0, 1), z0: Math.max(b.z0, 1), x1: Math.min(b.x1, w - 2), z1: Math.min(b.z1, h - 2) }))];
    const boxes = d.divide(all, keep, r);
    if (!boxes) return null;
    const rooms: Room[] = [];
    for (const b of boxes) {
      if (same(b, core)) rooms.push({ ...b, use: 'stairs' });
      else if (!keep.some((o) => touches(o, b))) rooms.push({ ...b, use: Math.min(width(b), depth(b)) === 1 || (Math.min(width(b), depth(b)) === 2 && Math.max(width(b), depth(b)) >= 7) ? 'passage' : 'empty' });
    }
    if (rooms.length < 3) return null;
    d.rooms.push(rooms);
    const g = Array.from({ length: h }, () => Array.from({ length: w }, () => ' '));
    d.floors.push(g);
    for (const b of rooms) for (let z = b.z0 - 1; z <= b.z1 + 1; z++) for (let x = b.x0 - 1; x <= b.x1 + 1; x++) g[z][x] = '#';
    if (court && k === 0) for (let z = court.z0 - 1; z <= court.z1 + 1; z++) for (let x = court.x0 - 1; x <= court.x1 + 1; x++) g[z][x] = '#';
    for (const b of rooms) for (let z = b.z0; z <= b.z1; z++) for (let x = b.x0; x <= b.x1; x++) g[z][x] = '.';
    if (court && k === 0) for (let z = court.z0; z <= court.z1; z++) for (let x = court.x0; x <= court.x1; x++) g[z][x] = ',';
    // Stairs: up from here, and the well of the ones that come up.
    const flight = (n: number): { z: number; c: string } => (n % 2 ? { z: core.z1, c: '<' } : { z: core.z0, c: '>' });
    for (const x of [core.x0 + 1, core.x0 + 2]) {
      g[flight(k).z][x] = flight(k).c;
      if (k > 0) g[flight(k - 1).z][x] = '~';
    }
    // Outdoors up here?
    if (k > 0) {
      const below = d.floors[k - 1];
      for (let z = 0; z < h; z++) {
        for (let x = 0; x < w; x++) {
          if (g[z][x] !== ' ' || ' ,=-'.includes(below[z][x])) continue;
          let edge = false;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) edge ||= ' ,=-'.includes(d.at(k - 1, x + dx, z + dz));
          g[z][x] = edge ? '-' : '=';
        }
      }
    }
    if (!connect(d, k, rooms, r)) return null;
    assign(d, rooms, k === 0 ? r.ground : [], k === 0 && floors > 1 ? [...r.ground.slice(1), 'store'] : r.above);
    for (const b of rooms) d.furnish(k, b);
  }
  if (court) {
    const { floors: [g] } = d;
    const [cx, cz] = [(court.x0 + court.x1) >> 1, (court.z0 + court.z1) >> 1];
    if (area(court) >= 15) g[cz][cx] = 'f';
    for (const [x, z] of [[court.x0, court.z0], [court.x1, court.z1], [court.x0, court.z1]]) if (d.chance(0.6) && !SIDES.some(([dx, dz]) => '+_D'.includes(g[z + dz][x + dx]))) g[z][x] = 'p';
  }
  const plans = d.floors.map((g) => g.map((row) => row.join('')));
  return sound(plans) ? plans : null;
}

/** Doors between the rooms of a floor, out of doors, and windows. */
function connect(d: Draft, k: number, rooms: Room[], r: Recipe): boolean {
  const g = d.floors[k];
  const COURT = -2;
  const TERRACE = -3;
  const side = (x: number, z: number): number | null => {
    const c = d.at(k, x, z);
    if (c === ',') return COURT;
    if (c === '=') return TERRACE;
    return c === '.' ? d.roomAt(k, x, z) : null;
  };
  // Every bit of wall with somewhere on both sides of it.
  const gaps = new Map<string, { a: number; b: number; at: [number, number][] }>();
  for (let z = 1; z < d.h - 1; z++) {
    for (let x = 1; x < d.w - 1; x++) {
      if (g[z][x] !== '#') continue;
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const [a, b] = [side(x - dx, z - dz), side(x + dx, z + dz)];
        if (a === null || b === null || a === b) continue;
        const [p, q] = a < b ? [a, b] : [b, a];
        const key = `${p},${q}`;
        const gap = gaps.get(key) ?? { a: p, b: q, at: [] };
        gap.at.push([x, z]);
        gaps.set(key, gap);
      }
    }
  }
  const hub = (n: number): boolean => n >= 0 && (rooms[n].use === 'stairs' || rooms[n].use === 'passage');
  const joined = (x: number, z: number): boolean => SIDES.some(([dx, dz]) => 'D+_'.includes(d.at(k, x + dx, z + dz)));
  const open = (gap: { a: number; b: number; at: [number, number][] }): void => {
    const [x, z] = d.pick(gap.at.filter(([a, b]) => !joined(a, b)).length ? gap.at.filter(([a, b]) => !joined(a, b)) : gap.at);
    const wide = gap.a >= 0 && gap.b >= 0 && d.chance(0.25);
    g[z][x] = wide ? '_' : '+';
    // (Two tiles wide where there's room.)
    if (wide && d.chance(0.6)) {
      const next = gap.at.find(([a, b]) => Math.abs(a - x) + Math.abs(b - z) === 1);
      if (next) g[next[1]][next[0]] = '_';
    }
  };
  // All of them can be got to, by the stairs or a passage if possible, and some by two ways.
  const reached = new Set([rooms.findIndex((b) => b.use === 'stairs')]);
  const links = d.shuffled([...gaps.values()]);
  const need = rooms.length + (g.some((row) => row.includes(',')) ? 1 : 0);
  while (reached.size < need) {
    const ways = links.filter((l) => l.a !== TERRACE && reached.has(l.a) !== reached.has(l.b));
    const next = ways.find((l) => (hub(l.a) && reached.has(l.a)) || (hub(l.b) && reached.has(l.b))) ?? ways[0];
    if (!next) return false;
    open(next);
    reached.add(next.a).add(next.b);
    links.splice(links.indexOf(next), 1);
  }
  for (const l of links) {
    if (l.a === TERRACE) {
      if (!g.some((row) => row.includes('!')) && l.b >= 0) {
        const [x, z] = d.pick(l.at);
        g[z][x] = '!';
      }
    } else if (d.chance(l.a === COURT ? 0.35 : hub(l.a) || hub(l.b) ? 0.3 : 0.22)) open(l);
  }
  const terrace = g.some((row) => row.includes('!'));
  for (let z = 0; z < d.h; z++) for (let x = 0; x < d.w; x++) {
    if (g[z][x] === '!') g[z][x] = '+';
    // Nobody goes out there: then it's only a roof.
    else if (!terrace && '=-'.includes(g[z][x])) g[z][x] = ' ';
  }
  // Outside walls.
  const outer: { x: number; z: number; face: number; room: number }[] = [];
  for (let z = 0; z < d.h; z++) {
    for (let x = 0; x < d.w; x++) {
      if (g[z][x] !== '#') continue;
      SIDES.forEach(([dx, dz], face) => {
        const room = side(x - dx, z - dz);
        if (room !== null && room >= 0 && ' ,'.includes(d.at(k, x + dx, z + dz))) outer.push({ x, z, face, room });
      });
    }
  }
  if (k === 0) {
    // The front door is on the south side; the others anywhere else, where nobody would look for them.
    const street = (o: { x: number; z: number; face: number }): boolean => {
      const [dx, dz] = SIDES[o.face];
      for (let n = 1; n < 20; n++) {
        const [x, z] = [o.x + dx * n, o.z + dz * n];
        if (x < 0 || z < 0 || x >= d.w || z >= d.h) return true;
        if (d.at(0, x, z) !== ' ') return false;
      }
      return true;
    };
    const taken = new Set<number>();
    for (const faces of [[1], d.chance(0.5) ? [0] : [2, 3], ...(d.chance(area({ x0: 1, z0: 1, x1: d.w, z1: d.h }) > 150 ? 0.6 : 0.25) ? [[0, 2, 3]] : [])]) {
      const spots = outer.filter((o) => faces.includes(o.face) && street(o) && !joined(o.x, o.z) && !taken.has(o.room * 4 + o.face) && g[o.z][o.x] === '#');
      const best = spots.filter((o) => hub(o.room));
      const at = best.length && d.chance(0.6) ? d.pick(best) : spots.length ? d.pick(spots) : null;
      if (!at) return false;
      g[at.z][at.x] = 'D';
      taken.add(at.room * 4 + at.face);
    }
  }
  // Windows: every two or three tiles along the outside of each room.
  const last = new Map<number, number>();
  for (const o of outer) {
    if (g[o.z][o.x] !== '#' || joined(o.x, o.z)) continue;
    const key = o.room * 4 + o.face;
    const along = o.face < 2 ? o.x : o.z;
    const next = last.get(key) ?? along + d.pick([0, 0, 1]);
    if (along < next) {
      last.set(key, next);
      continue;
    }
    if (g[o.z][o.x - 1] === 'w' || g[o.z][o.x + 1] === 'w' || g[o.z - 1]?.[o.x] === 'w' || g[o.z + 1]?.[o.x] === 'w') continue;
    g[o.z][o.x] = 'w';
    last.set(key, along + d.pick(r.room > 25 ? [2, 3] : [2, 3, 3, 4]));
  }
  return true;
}

/** Can all of it be walked to from outside, stairs and terrace included, and is there more than one way in? */
export function sound(plans: readonly (readonly string[])[]): boolean {
  const [w, h] = [plans[0][0].length, plans[0].length];
  const at = (k: number, x: number, z: number): string => plans[k]?.[z]?.[x] ?? ' ';
  const walk = (c: string): boolean => '.:,=D+_'.includes(c);
  const seen = new Set<number>();
  const queue: [number, number, number][] = [];
  const add = (k: number, x: number, z: number): void => {
    const key = (k * h + z) * w + x;
    if (seen.has(key)) return;
    seen.add(key);
    queue.push([k, x, z]);
  };
  let doors = 0;
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (at(0, x, z) === 'D') {
    doors++;
    add(0, x, z);
  }
  if (doors < 2) return false;
  const STEPS: Record<string, readonly [number, number]> = { '^': [0, -1], v: [0, 1], '<': [-1, 0], '>': [1, 0] };
  let roof = false;
  for (const [k, x, z] of queue) {
    for (const [dx, dz] of SIDES) {
      const c = at(k, x + dx, z + dz);
      if (walk(c)) add(k, x + dx, z + dz);
      const way = STEPS[c];
      // (The foot of the stairs is the end of them that nobody comes out at.)
      if (!way || at(k, x + dx - way[0], z + dz - way[1]) === c) continue;
      if (k + 1 >= plans.length) roof = true;
      else if (walk(at(k + 1, x + dx + way[0] * 2, z + dz + way[1] * 2))) add(k + 1, x + dx + way[0] * 2, z + dz + way[1] * 2);
      else return false;
    }
  }
  if (!roof) return false;
  for (let k = 0; k < plans.length; k++) for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) if (walk(at(k, x, z)) && !seen.has((k * h + z) * w + x)) return false;
  return true;
}

/** The mirror image of a floor. */
const flipped = (plan: readonly string[]): string[] => plan.map((row) => [...row].reverse().map((c) => (c === '<' ? '>' : c === '>' ? '<' : c)).join(''));

/**
 * A house after a recipe, no larger than `most` tiles across and deep, with its front to `front` (0 = +z, 1 = -x,
 * 2 = -z, 3 = +x).
 */
export function design(rng: Rng, r: Recipe, front = 0, most: { w: number; h: number } = { w: 99, h: 99 }): Design | null {
  const [mw, mh] = front & 1 ? [most.h, most.w] : [most.w, most.h];
  if (mw < r.w[0] || mh < r.h[0]) return null;
  const size = (a: readonly [number, number], m: number): number => a[0] + rng.int(Math.min(a[1], m) - a[0] + 1);
  const floors = r.floors[0] + rng.int(r.floors[1] - r.floors[0] + 1);
  for (let n = 0; n < 60; n++) {
    const plans = attempt(rng, r, { w: size(r.w, mw), h: size(r.h, mh), floors });
    if (!plans) continue;
    const mirror = rng.next() < 0.5;
    return { name: r.name, plans: plans.map((p) => turned(mirror ? flipped(p) : p, front)), up: null };
  }
  return null;
}
