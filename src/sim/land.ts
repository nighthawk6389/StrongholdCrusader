import { Block, COURT, Door, GameMap, Layer, OUTSIDE, STOREY, Tile, TOP_STEP, type House, type TileType } from './map';
import { fbm, hash2, Rng } from './rng';

/**
 * Tools for laying out real country: hills and cliffs, wadis, rivers, roads that find their own way, houses with
 * roofs to climb, ruins to fight through, wrecks and walls to hide behind. `country.ts` puts them together into maps.
 */

export interface Spot {
  x: number;
  z: number;
}

/** Ground steeper than this from corner to corner of a tile can't be climbed. */
const CLIFF = 0.92;
/** What a tile is spoken for by. */
const Use = { Free: 0, Base: 1, Road: 2, Built: 3, Kept: 4 } as const;

/** Things put down whole: footprint (before turning), how far up they reach, and the height of a top you can stand on. */
export const PIECES: Record<string, { w: number; h: number; top: number; deck?: number }> = {
  car: { w: 2, h: 1, top: 0.6 },
  pickup: { w: 2, h: 1, top: 0.7 },
  truck: { w: 3, h: 1, top: 1.25 },
  bus: { w: 5, h: 1, top: 1.45 },
  hulk: { w: 3, h: 2, top: 1.05 },
  container: { w: 3, h: 1, top: 1.35 },
  crates: { w: 1, h: 1, top: 0.55 },
  stack: { w: 1, h: 1, top: 1.05 },
  barrels: { w: 1, h: 1, top: 0.45 },
  hay: { w: 1, h: 1, top: 0.55 },
  well: { w: 1, h: 1, top: 0.5 },
  stall: { w: 2, h: 1, top: 0.5 },
  skip: { w: 2, h: 1, top: 0.65 },
  planter: { w: 1, h: 1, top: 0.5 },
  rubble: { w: 1, h: 1, top: 0.5 },
  crag: { w: 2, h: 2, top: 1.7 },
  bigcrag: { w: 3, h: 3, top: 2.6 },
  silo: { w: 2, h: 2, top: 4.2 },
  stackpipe: { w: 1, h: 1, top: 6 },
  pumpjack: { w: 3, h: 1, top: 0.9 },
  mast: { w: 1, h: 1, top: 6 },
  digger: { w: 3, h: 2, top: 1.5 },
  hauler: { w: 3, h: 2, top: 1.4 },
  fuselage: { w: 6, h: 1, top: 1.15 },
  wing: { w: 3, h: 2, top: 0.45 },
  tail: { w: 2, h: 1, top: 1.5 },
  table: { w: 1, h: 1, top: 0.4 },
  bed: { w: 1, h: 1, top: 0.3 },
  shelf: { w: 1, h: 1, top: 1 },
};

/** Houses come in these sizes (tiles), one or two floors high. */
export const HOUSES: readonly [number, number][] = [
  [3, 3],
  [4, 3],
  [5, 3],
  [4, 4],
  [5, 4],
];
export const FLOOR_H = [0, 1.55, 2.75];
export const TANK_H = 2.4;
export const POST_H = 2.75;
export const BUNKER_H = 0.95;

/** Houses with rooms in them: how high a door and a window go, the sill, and how thick the roof is. */
export const ROOM = { door: 1.1, sill: 0.5, window: 1.15, roof: 0.1, parapet: 0.35, /** Upstairs the windows go nearly down to the floor: there's a street to look down into. */ low: 0.25 };
/** Furniture on the plan of a house, and how high it reaches. (Its walls and floors: see `missions/townHouses`.) */
export const FURNITURE: Record<string, number> = { t: 0.4, b: 0.3, s: 1, r: 1.05, u: 0.35, n: 0.5, x: 0.45, d: 0.4, g: 0.55, m: 0.5, l: 1, p: 0.45, f: 0.4 };
/** Things that stand about out of doors as well. */
const STACKED: Record<string, string> = { c: 'crates', o: 'barrels', k: 'stack' };
/** Steps up to the roof: which way they climb. */
const CLIMB: Record<string, [number, number]> = { '^': [0, -1], v: [0, 1], '<': [-1, 0], '>': [1, 0] };
const TURNED: Record<string, string> = { '^': '>', '>': 'v', v: '<', '<': '^' };
/** Walls and what's in them. */
const WALLS = '#wD+_';
/** Floor you can walk on. */
const FLOOR = '.:';
/** Beside a doorway: wall. */
const NOWHERE = -9;
/** Out of doors: beyond the walls, or in the courtyard. */
const OPEN = ' ,pf^v<>';
/** The same in a house with several floors, where the stairs are indoors; and a terrace with a low wall round it. */
const SKYWARD = ' ,pf=-';
/** How high the wall round a terrace is. */
const TERRACE = 0.45;

/** What people call a room, by what stands in it. */
export function roomName(letters: string): string {
  const has = (c: string): boolean => letters.includes(c);
  if (has('n')) return 'kitchen';
  if (has('g')) return has('u') ? 'lobby' : 'shop floor';
  if (has('m')) return 'workshop';
  if (has('b')) return 'bedroom';
  if (has('l')) return 'archive';
  if (has('d')) return letters.replace(/[^d]/g, '').length > 2 ? 'classroom' : 'office';
  if (has(':') || has('u')) return 'living room';
  if (has('x')) return 'washroom';
  if (has('t')) return 'dining room';
  if (has('c') || has('s') || has('k') || has('o')) return 'store';
  return 'hall';
}

/** A plan turned a quarter to the right, `turn` times. */
export function turned(plan: readonly string[], turn: number): string[] {
  let p = [...plan];
  for (let k = 0; k < (turn & 3); k++) p = [...p[0]].map((_, x) => p.map((row) => TURNED[row[x]] ?? row[x]).reverse().join(''));
  return p;
}

/** Things built in lines, a tile at a time: how far up they reach. */
export const LINES: Record<string, number> = {
  mud: 0.5,
  tall: 1.2,
  window: 0.55,
  broken: 0.45,
  barrier: 0.5,
  bags: 0.5,
  pipe: 0.45,
};
const FAMILY: Record<string, string> = { mud: 'wall', tall: 'wall', window: 'wall', broken: 'wall' };

const ease = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class Land {
  readonly map: GameMap;
  readonly rng: Rng;
  private readonly use: Uint8Array;
  private readonly lines = new Map<number, string>();
  private readonly crossings: number[] = [];
  private readonly homes: (Spot & { r: number })[] = [];
  private readonly w1: number;

  constructor(
    readonly w: number,
    readonly h: number,
    readonly seed: number,
  ) {
    this.map = new GameMap(w, h, seed);
    this.map.relief = true;
    this.rng = new Rng(seed ^ 0x51ed270b);
    this.use = new Uint8Array(w * h);
    this.w1 = w + 1;
  }

  // ------------------------------------------------------------------ chance

  chance(p: number): boolean {
    return this.rng.next() < p;
  }

  pick<T>(list: readonly T[]): T {
    return list[this.rng.int(list.length)];
  }

  range(a: number, b: number): number {
    return this.rng.range(a, b);
  }

  /** Whole number from a to b, both included. */
  whole(a: number, b: number): number {
    return a + this.rng.int(b - a + 1);
  }

  // ------------------------------------------------------------------ lie of the land

  /** Change the height of every corner within a box. */
  shape(x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number, h: number) => number): void {
    const { heights } = this.map;
    for (let z = Math.max(0, Math.floor(z0)); z <= Math.min(this.h, Math.ceil(z1)); z++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(this.w, Math.ceil(x1)); x++) {
        const i = z * this.w1 + x;
        heights[i] = f(x, z, heights[i]);
      }
    }
  }

  at(x: number, z: number): number {
    return this.map.heightAt(x, z);
  }

  /** Rolling ground everywhere: broad swells, bent out of shape so they don't look like noise, and small bumps. */
  roll(amp: number, size: number, small = 0.4): void {
    const s = this.seed;
    this.shape(0, 0, this.w, this.h, (x, z, h) => {
      const bx = x + (fbm(x / 40, z / 40, s + 61, 2) - 0.5) * 34;
      const bz = z + (fbm(x / 40, z / 40, s + 67, 2) - 0.5) * 34;
      return h + (fbm(bx / size, bz / size, s, 4) - 0.5) * 2 * amp + (fbm(x * 0.12, z * 0.12, s + 7, 2) - 0.5) * small;
    });
  }

  /** A rounded hill, gentle enough to walk up. */
  hill(x: number, z: number, r: number, high: number): void {
    this.shape(x - r * 1.3, z - r * 1.3, x + r * 1.3, z + r * 1.3, (vx, vz, h) => {
      const d = Math.hypot(vx - x, vz - z) / (r * (0.85 + 0.35 * fbm(vx * 0.09, vz * 0.09, this.seed + 71, 2)));
      return h + high * (1 - ease(0.15, 1, d));
    });
  }

  /** A flat-topped rock with sheer sides. Returns the height of its top. */
  mesa(x: number, z: number, rx: number, rz: number, turn: number, high: number): number {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const r = Math.max(rx, rz) + 3;
    const level = this.at(x, z);
    this.shape(x - r, z - r, x + r, z + r, (vx, vz, h) => {
      const u = ((vx - x) * c + (vz - z) * s) / rx;
      const v = ((vz - z) * c - (vx - x) * s) / rz;
      const wob = (fbm(vx * 0.16, vz * 0.16, this.seed + 83, 3) - 0.5) * 0.55;
      const out = (Math.hypot(u, v) + wob - 1) * Math.min(rx, rz);
      const k = 1 - ease(-1.1, 0.7, out);
      const top = level + high + (fbm(vx * 0.1, vz * 0.1, this.seed + 89, 2) - 0.5) * 0.5;
      // Fallen rock banks up against the foot of it.
      const scree = 0.45 * (1 - ease(0.4, 3.2, out));
      return h * (1 - k) + Math.max(h, top) * k + scree * (1 - k);
    });
    return level + high;
  }

  /** An even slope from one point to another, `half` wide each side. */
  ramp(a: Spot, b: Spot, half: number, ya = this.at(a.x, a.z), yb = this.at(b.x, b.z)): void {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1;
    const m = half + 1.5;
    this.shape(Math.min(a.x, b.x) - m, Math.min(a.z, b.z) - m, Math.max(a.x, b.x) + m, Math.max(a.z, b.z) + m, (x, z, h) => {
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
      const d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      const k = 1 - ease(half, half + 1.2, d);
      return h * (1 - k) + (ya + (yb - ya) * t) * k;
    });
  }

  /** A way up a mesa from outside, in this direction from its middle. */
  wayUp(x: number, z: number, r: number, angle: number, half = 2.2): void {
    const [cx, cz] = [Math.cos(angle), Math.sin(angle)];
    const top = { x: x + cx * r * 0.55, z: z + cz * r * 0.55 };
    const high = this.at(top.x, top.z);
    // Long enough not to be steep.
    for (let l = r * 0.6 + 4; l < r + 30; l += 2) {
      const foot = { x: x + cx * (r * 0.55 + l), z: z + cz * (r * 0.55 + l) };
      if (foot.x < 5 || foot.z < 5 || foot.x > this.w - 5 || foot.z > this.h - 5) return;
      if ((high - this.at(foot.x, foot.z)) / l > 0.42) continue;
      this.ramp(foot, top, half);
      return;
    }
  }

  /** Cut a channel along a line: flat bed, banks that are steep in places and easy in others. */
  channel(pts: Spot[], half: number, depth: number, floor?: number): void {
    const line = this.curve(pts, 1.5);
    const m = half + 6;
    this.near(line, m, (x, z, d, k) => {
      const h = this.map.heights[z * this.w1 + x];
      const bank = 1.4 + 4 * ease(0.42, 0.62, fbm(x * 0.05, z * 0.05, this.seed + 97, 2));
      const wide = half * (0.75 + 0.5 * fbm(k * 0.07, 3.5, this.seed + 101, 2));
      const cut = 1 - ease(wide, wide + bank, d);
      const bed = floor ?? h - depth;
      return h * (1 - cut) + Math.min(h, bed) * cut;
    });
  }

  /** A pit dug down in steps, with a way down from each to the next. */
  pit(x: number, z: number, r: number, depth: number, steps: number): void {
    const level = this.at(x, z);
    const each = depth / steps;
    const edge = (vx: number, vz: number): number => Math.hypot(vx - x, vz - z) / (r * (0.88 + 0.26 * fbm(vx * 0.06, vz * 0.06, this.seed + 103, 2)));
    this.shape(x - r * 1.35, z - r * 1.35, x + r * 1.35, z + r * 1.35, (vx, vz, h) => {
      const d = edge(vx, vz);
      let y = h * ease(1, 1.3, d) + level * (1 - ease(1, 1.3, d));
      for (let k = 0; k < steps; k++) {
        const at = 1 - (k * 0.62) / steps;
        y -= each * (1 - ease(at - 1.4 / r, at, d));
      }
      return y;
    });
    const first = this.rng.next() * Math.PI * 2;
    for (let k = 0; k < steps; k++) {
      for (const half of [0, Math.PI]) {
        const a = first + half + k * 1.1;
        const at = r * (1 - (k * 0.62) / steps);
        const run = each / 0.36;
        const from = { x: x + Math.cos(a) * (at + run * 0.55), z: z + Math.sin(a) * (at + run * 0.55) };
        const to = { x: x + Math.cos(a) * (at - run * 0.65), z: z + Math.sin(a) * (at - run * 0.65) };
        this.ramp(from, to, 2.2, level - each * k, level - each * (k + 1));
      }
    }
  }

  /** Level a box of ground, easing out over `m` tiles. */
  flat(x0: number, z0: number, w: number, h: number, m = 4, to?: number): number {
    let sum = 0;
    let n = 0;
    for (let z = z0; z <= z0 + h; z += 2) for (let x = x0; x <= x0 + w; x += 2, n++) sum += this.at(x, z);
    const level = to ?? sum / n;
    this.shape(x0 - m, z0 - m, x0 + w + m, z0 + h + m, (x, z, y) => {
      const d = Math.hypot(Math.max(x0 - x, 0, x - x0 - w), Math.max(z0 - z, 0, z - z0 - h));
      const k = 1 - ease(0, m, d);
      return y * (1 - k) + level * k;
    });
    return level;
  }

  disc(x: number, z: number, r: number, m: number): number {
    const level = this.at(x, z);
    this.shape(x - r - m, z - r - m, x + r + m, z + r + m, (vx, vz, y) => {
      const k = 1 - ease(r, r + m, Math.hypot(vx - x, vz - z));
      return y * (1 - k) + level * k;
    });
    return level;
  }

  /** Take the worst of the ups and downs out of a round of ground. */
  soften(x: number, z: number, r: number, m: number, k: number): void {
    let sum = 0;
    let n = 0;
    for (let dz = -r; dz <= r; dz += 3) for (let dx = -r; dx <= r; dx += 3) if (Math.hypot(dx, dz) <= r) (sum += this.at(x + dx, z + dz)), n++;
    const level = sum / n;
    this.shape(x - r - m, z - r - m, x + r + m, z + r + m, (vx, vz, y) => y + (level - y) * k * (1 - ease(r, r + m, Math.hypot(vx - x, vz - z))));
  }

  /** A shell hole: a lip to lie behind, all round. */
  crater(x: number, z: number, r: number): void {
    this.shape(x - r * 2, z - r * 2, x + r * 2, z + r * 2, (vx, vz, y) => {
      const d = Math.hypot(vx - x, vz - z) / r;
      return y - r * 0.3 * (1 - ease(0.1, 0.95, d)) + 0.16 * Math.exp(-(((d - 1.1) / 0.3) ** 2));
    });
  }

  // ------------------------------------------------------------------ lines through the land

  /** Points along a smooth curve through these, `step` apart. */
  curve(pts: Spot[], step: number): Spot[] {
    const out: Spot[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [p0, p1, p2, p3] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
      const n = Math.max(1, Math.round(Math.hypot(p2.x - p1.x, p2.z - p1.z) / step));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const f = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        out.push({ x: f(p0.x, p1.x, p2.x, p3.x), z: f(p0.z, p1.z, p2.z, p3.z) });
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  /** Set the height of every corner within `m` of a line, given its distance and the nearest point's number. */
  private near(line: Spot[], m: number, f: (x: number, z: number, d: number, k: number) => number): void {
    const best = new Map<number, [number, number]>();
    line.forEach((p, k) => {
      for (let z = Math.max(0, Math.floor(p.z - m)); z <= Math.min(this.h, Math.ceil(p.z + m)); z++) {
        for (let x = Math.max(0, Math.floor(p.x - m)); x <= Math.min(this.w, Math.ceil(p.x + m)); x++) {
          const d = Math.hypot(x - p.x, z - p.z);
          if (d > m) continue;
          const i = z * this.w1 + x;
          const b = best.get(i);
          if (!b || d < b[0]) best.set(i, [d, k]);
        }
      }
    });
    const out = [...best].map(([i, [d, k]]) => [i, f(i % this.w1, Math.floor(i / this.w1), d, k)] as const);
    for (const [i, h] of out) this.map.heights[i] = h;
  }

  /** The easiest way over the ground between two points: round the hills, not across them. */
  route(a: Spot, b: Spot): Spot[] {
    const C = 3;
    const nx = Math.ceil(this.w / C);
    const nz = Math.ceil(this.h / C);
    const cell = (p: Spot): number => clamp(Math.floor(p.z / C), 0, nz - 1) * nx + clamp(Math.floor(p.x / C), 0, nx - 1);
    const y = new Float32Array(nx * nz);
    const dear = new Float32Array(nx * nz);
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        const i = z * nx + x;
        const [cx, cz] = [Math.min(this.w - 1, x * C + 1.5), Math.min(this.h - 1, z * C + 1.5)];
        y[i] = this.at(cx, cz);
        const t = Math.floor(cz) * this.w + Math.floor(cx);
        if (this.use[t] === Use.Built || this.use[t] === Use.Kept) dear[i] = 9;
        else if (this.use[t] === Use.Road) dear[i] = -0.55;
        if (this.map.tiles[t] === Tile.Water) dear[i] += 14;
        if (x < 2 || z < 2 || x >= nx - 2 || z >= nz - 2) dear[i] += 4;
        dear[i] += fbm(x * 0.21, z * 0.21, this.seed + 131, 2) * 1.6;
      }
    }
    const dist = new Float32Array(nx * nz).fill(Infinity);
    const from = new Int32Array(nx * nz).fill(-1);
    const goal = cell(b);
    const start = cell(a);
    dist[start] = 0;
    // A few thousand cells: buckets by distance are plenty.
    const buckets: number[][] = [[start]];
    for (let q = 0; q < buckets.length; q++) {
      for (const i of buckets[q] ?? []) {
        if (Math.floor(dist[i]) !== q || i === goal) continue;
        const x = i % nx;
        const z = (i - x) / nx;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if ((!dx && !dz) || x + dx < 0 || z + dz < 0 || x + dx >= nx || z + dz >= nz) continue;
            const j = i + dz * nx + dx;
            const l = Math.hypot(dx, dz);
            const steep = Math.abs(y[j] - y[i]) / (l * C);
            const d = dist[i] + l * Math.max(0.3, 1 + dear[j] + steep * 12 + (steep > 0.35 ? 18 : 0));
            if (d >= dist[j]) continue;
            dist[j] = d;
            from[j] = i;
            (buckets[Math.floor(d)] ??= []).push(j);
          }
        }
      }
    }
    const cells: Spot[] = [];
    for (let i = goal; i >= 0; i = from[i]) cells.push({ x: (i % nx) * C + 1.5, z: Math.floor(i / nx) * C + 1.5 });
    cells.reverse();
    // Every third will do: the curve through them takes the corners.
    return [a, ...cells.filter((_, k) => k > 1 && k % 3 === 0 && k < cells.length - 2), b];
  }

  /** Lay a road along these points, graded so that it's nowhere steep. */
  road(pts: Spot[], half: number): Spot[] {
    const line = this.curve(pts, 0.8);
    let y = line.map((p) => this.at(p.x, p.z));
    for (let pass = 0; pass < 3; pass++) {
      y = y.map((_, k) => {
        let sum = 0;
        let n = 0;
        for (let j = Math.max(0, k - 7); j <= Math.min(y.length - 1, k + 7); j++, n++) sum += y[j];
        return sum / n;
      });
    }
    y = y.map((v, k) => Math.max(v, this.waterline(line[k]) + 0.35));
    this.near(line, half + 5, (x, z, d, k) => {
      const h = this.map.heights[z * this.w1 + x];
      const on = 1 - ease(half + 0.6, half + (h < y[k] - 0.9 ? 2.4 : 5), d);
      // Not where somebody is going to build.
      const off = Math.min(1, ...this.homes.map((b) => ease(b.r + 1, b.r + 5, Math.hypot(x - b.x, z - b.z))));
      return h + (y[k] - h) * on * off;
    });
    for (const p of line) {
      for (let tz = Math.floor(p.z - half); tz <= Math.floor(p.z + half); tz++) {
        for (let tx = Math.floor(p.x - half); tx <= Math.floor(p.x + half); tx++) {
          if (!this.map.inBounds(tx, tz) || Math.hypot(tx + 0.5 - p.x, tz + 0.5 - p.z) > half) continue;
          const i = tz * this.w + tx;
          if (this.use[i] === Use.Built) continue;
          if (this.use[i] !== Use.Base) this.use[i] = Use.Road;
          if (this.map.tiles[i] === Tile.Water) this.crossings.push(i);
          this.map.tiles[i] = Tile.Road;
        }
      }
    }
    return line;
  }

  /** The water's level here, if there is any about. */
  private waterline(p: Spot): number {
    let level = -Infinity;
    for (const r of this.map.rivers) if (dist(r.pts, p) < r.r) level = Math.max(level, r.level);
    for (const o of this.map.oases) if (Math.hypot(o.x - p.x, o.z - p.z) < o.r + 2) level = Math.max(level, o.level);
    return level;
  }

  /** Low concrete walls along both sides of every causeway over water. */
  parapets(): void {
    const { map, w } = this;
    for (const i of this.crossings) {
      for (const n of [i + 1, i - 1, i + w, i - w]) {
        if (map.tiles[n] !== Tile.Water || this.use[n] === Use.Built) continue;
        this.solid(n % w, Math.floor(n / w), LINES.barrier);
        this.lines.set(n, 'barrier');
      }
    }
    this.crossings.length = 0;
  }

  /** A street: road on the ground as it lies. */
  pave(x0: number, z0: number, w: number, h: number): void {
    this.box(x0, z0, w, h, (x, z) => {
      if (!this.map.inBounds(x, z)) return;
      const i = z * this.w + x;
      if (this.use[i] === Use.Built || this.use[i] === Use.Base || this.map.tiles[i] === Tile.Water) return;
      this.use[i] = Use.Road;
      this.map.tiles[i] = Tile.Road;
    });
  }

  /** Give one free tile another kind of ground. */
  paint(tx: number, tz: number, tile: TileType, keep = false): boolean {
    if (!this.map.inBounds(tx, tz)) return false;
    const i = tz * this.w + tx;
    if (this.use[i] !== Use.Free || this.map.tiles[i] === Tile.Water) return false;
    this.map.tiles[i] = tile;
    if (keep) this.use[i] = Use.Kept;
    return true;
  }

  isRoad(tx: number, tz: number): boolean {
    return this.map.inBounds(tx, tz) && this.use[tz * this.w + tx] === Use.Road;
  }

  isFree(tx: number, tz: number): boolean {
    return this.map.inBounds(tx, tz) && this.use[tz * this.w + tx] === Use.Free && this.map.tiles[tz * this.w + tx] !== Tile.Water;
  }

  /** Road by the easiest way. */
  track(a: Spot, b: Spot, half = 1.3): Spot[] {
    return this.road(this.route(a, b), half);
  }

  /** Water along a line, with banks; call before roads, which then cross it on causeways. */
  river(pts: Spot[], half: number): void {
    const line = this.curve(pts, 1.5);
    const level = Math.min(...line.map((p) => this.at(p.x, p.z))) - 0.3;
    this.channel(pts, half, 0, level - 0.75);
    this.map.rivers.push({ pts: line, r: half + 4, level });
    for (const p of line) {
      for (let tz = Math.floor(p.z - half - 9); tz <= p.z + half + 9; tz++) {
        for (let tx = Math.floor(p.x - half - 9); tx <= p.x + half + 9; tx++) {
          if (!this.map.inBounds(tx, tz)) continue;
          const i = tz * this.w + tx;
          const y = this.at(tx + 0.5, tz + 0.5);
          if (y < level - 0.12) this.map.tiles[i] = Tile.Water;
          else if (this.map.tiles[i] === Tile.Sand && Math.hypot(tx - p.x, tz - p.z) < half + 4 + 5 * hash2(tx >> 2, tz >> 2, this.seed + 5) && y < level + 1.6) this.map.tiles[i] = Tile.Fertile;
        }
      }
    }
  }

  /** Somewhere to cross the river on foot: a low bank of stones. */
  ford(p: Spot, r: number): void {
    const river = this.map.rivers.reduce((a, b) => (dist(a.pts, p) < dist(b.pts, p) ? a : b));
    this.shape(p.x - r - 2, p.z - r - 2, p.x + r + 2, p.z + r + 2, (x, z, h) => {
      const k = 1 - ease(r * 0.7, r + 1.5, Math.hypot(x - p.x, z - p.z));
      return h * (1 - k) + Math.max(h, river.level + 0.1) * k;
    });
    for (let tz = Math.floor(p.z - r); tz <= p.z + r; tz++) {
      for (let tx = Math.floor(p.x - r); tx <= p.x + r; tx++) {
        if (!this.map.inBounds(tx, tz) || Math.hypot(tx + 0.5 - p.x, tz + 0.5 - p.z) > r) continue;
        const i = tz * this.w + tx;
        if (this.map.tiles[i] === Tile.Water) this.map.tiles[i] = Tile.Road;
        this.use[i] = Use.Road;
      }
    }
  }

  // ------------------------------------------------------------------ who has what

  /** Level ground for a base, and nothing on it. */
  base(b: Spot, r: number): void {
    this.disc(b.x, b.z, r + 1, 8);
    this.mark(b.x, b.z, r + 3, Use.Base);
    this.homes.push({ ...b, r });
  }

  /** Keep the generator's scatter off this ground. */
  keep(x: number, z: number, r: number): void {
    this.mark(x, z, r, Use.Kept);
  }

  /** Nothing grows wild on what's left of this ground. */
  bare(x: number, z: number, r: number): void {
    for (let tz = Math.floor(z - r); tz <= z + r; tz++) {
      for (let tx = Math.floor(x - r); tx <= x + r; tx++) {
        if (this.isFree(tx, tz) && Math.hypot(tx + 0.5 - x, tz + 0.5 - z) <= r) this.use[tz * this.w + tx] = Use.Kept;
      }
    }
  }

  private mark(x: number, z: number, r: number, use: number): void {
    for (let tz = Math.floor(z - r); tz <= z + r; tz++) {
      for (let tx = Math.floor(x - r); tx <= x + r; tx++) {
        if (this.map.inBounds(tx, tz) && Math.hypot(tx + 0.5 - x, tz + 0.5 - z) <= r) this.use[tz * this.w + tx] = use;
      }
    }
  }

  /** Is a box of tiles unspoken for, dry, and no steeper than `steep`? */
  open(x0: number, z0: number, w: number, h: number, steep = CLIFF, roads = false): boolean {
    for (let z = z0; z < z0 + h; z++) {
      for (let x = x0; x < x0 + w; x++) {
        if (x < 4 || z < 4 || x >= this.w - 4 || z >= this.h - 4) return false;
        const i = z * this.w + x;
        if ((this.use[i] !== Use.Free && !(roads && this.use[i] === Use.Road)) || this.map.tiles[i] === Tile.Water || this.steep(x, z) > steep) return false;
      }
    }
    return true;
  }

  steep(tx: number, tz: number): number {
    const H = this.map.heights;
    const v = tz * this.w1 + tx;
    const [a, b, c, d] = [H[v], H[v + 1], H[v + this.w1], H[v + this.w1 + 1]];
    return Math.max(a, b, c, d) - Math.min(a, b, c, d);
  }

  /** Try places inside a box until `f` takes one. */
  somewhere(n: number, x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number) => boolean, tries = 40): number {
    let done = 0;
    for (let k = 0; k < n * tries && done < n; k++) if (f(Math.floor(this.rng.range(x0, x1)), Math.floor(this.rng.range(z0, z1)))) done++;
    return done;
  }

  // ------------------------------------------------------------------ building

  /** One tile of something solid, reaching `top` above the ground. */
  solid(tx: number, tz: number, top: number, tile?: TileType): void {
    const i = tz * this.w + tx;
    if (tile !== undefined) this.map.tiles[i] = tile;
    this.map.blocked[i] = Block.Terrain;
    this.map.top[i] = Math.round(top / TOP_STEP);
    this.use[i] = Use.Built;
  }

  private roof(tx: number, tz: number, high: number, parapet: number): void {
    const i = tz * this.w + tx;
    this.solid(tx, tz, high + parapet, Tile.Yard);
    this.map.deck[i] = 1;
    this.map.deckH[i] = high;
  }

  /** A flight of steps up to (tx, tz), coming from the side (dx, dz) points to. */
  private steps(tx: number, tz: number, dx: number, dz: number, high: number, n: number, kind = 'steps'): void {
    for (let k = 1; k <= n; k++) {
      const [x, z] = [tx + dx * k, tz + dz * k];
      this.roof(x, z, (high * (n + 1 - k)) / (n + 1), 0);
      const i = z * this.w + x;
      if (k < n) continue;
      this.map.blocked[i] = Block.Free;
      this.map.stairs[i] = 1;
      // Nothing gets built across the foot of them.
      const [fx, fz] = [x + dx, z + dz];
      const f = fz * this.w + fx;
      if (this.map.inBounds(fx, fz) && this.use[f] === Use.Free) this.use[f] = Use.Road;
    }
    this.map.props.push({ kind: `${kind}${n}`, x: tx + 0.5 + dx * ((n + 1) / 2), z: tz + 0.5 + dz * ((n + 1) / 2), turn: turnOf(dx, dz), v: 0 });
  }

  /** The tiles of a box, `f(x, z, atEdge)`. */
  private box(x0: number, z0: number, w: number, h: number, f: (x: number, z: number, edge: boolean) => void): void {
    for (let z = z0; z < z0 + h; z++) for (let x = x0; x < x0 + w; x++) f(x, z, x === x0 || z === z0 || x === x0 + w - 1 || z === z0 + h - 1);
  }

  /** Put down one of `PIECES` with its near corner at (tx, tz), if there's room. */
  piece(kind: string, tx: number, tz: number, turn: number, margin = 0, roads = false): boolean {
    const p = PIECES[kind];
    const [w, h] = turn & 1 ? [p.h, p.w] : [p.w, p.h];
    if (!this.open(tx - margin, tz - margin, w + margin * 2, h + margin * 2, 0.6, roads)) return false;
    if (p.w > 2 && kind !== 'bigcrag') this.flat(tx, tz, w, h, 1.9);
    this.box(tx, tz, w, h, (x, z) => this.solid(x, z, p.top));
    this.map.props.push({ kind, x: tx + w / 2, z: tz + h / 2, turn, v: this.rng.next() });
    return true;
  }

  /** A flat-roofed house, perhaps with steps up to the roof: to its tile (x, z), from the side (dx, dz) points to. */
  house(tx: number, tz: number, size: number, turn: number, floors: number, up: { x: number; z: number; dx: number; dz: number } | null): void {
    const [a, b] = HOUSES[size];
    const [w, h] = turn & 1 ? [b, a] : [a, b];
    const high = FLOOR_H[floors];
    const run = floors + 1;
    const level = this.flat(tx, tz, w, h, 1.9);
    if (up) this.flat(up.x + Math.min(up.dx, up.dx * run), up.z + Math.min(up.dz, up.dz * run), Math.max(1, Math.abs(up.dx) * run), Math.max(1, Math.abs(up.dz) * run), 1.2, level);
    this.box(tx, tz, w, h, (x, z, edge) => this.roof(x, z, high, edge ? 0.35 : 0));
    this.map.props.push({ kind: `house${size}s${floors}`, x: tx + w / 2, z: tz + h / 2, turn, v: this.rng.next() });
    if (!up) return;
    this.steps(up.x, up.z, up.dx, up.dz, high, run);
    this.map.lookouts.push({ x: tx + w / 2, z: tz + h / 2, layer: 1 });
  }

  /**
   * A house to go into, from a plan (see `missions/townHouses`), one letter a tile; its near corner at (tx, tz). `up`:
   * steps to the roof outside, from the wall on this side (0 = +z, 1 = +x, 2 = -z, 3 = -x), so many tiles along it.
   */
  hall(name: string, tx: number, tz: number, plan: readonly string[], up: [number, number] | null = null): House {
    const { map, w: W } = this;
    const layer = 0;
    const [w, h] = [plan[0].length, plan.length];
    const high = FLOOR_H[1];
    const run = 2;
    const level = this.flat(tx, tz, w, h, 1.9);
    const id = map.houses.length + 1;
    const house: House = { id, name, x0: tx, z0: tz, w, h, plan: [...plan], plans: [[...plan]], rooms: [], floor: [], ways: [], doors: [], windows: [], steps: null };
    const at = (x: number, z: number): string => plan[z - tz]?.[x - tx] ?? ' ';
    const step = (v: number): number => Math.round(v / TOP_STEP);
    const open = (c: string): boolean => !WALLS.includes(c) && !OPEN.includes(c);
    this.box(tx, tz, w, h, (x, z) => {
      const c = at(x, z);
      if (c === ' ') return;
      const i = z * W + x;
      map.tiles[i] = Tile.Yard;
      this.use[i] = Use.Built;
      map.house[i] = id;
      if (OPEN.includes(c)) {
        // Under the open sky.
        map.blocked[i] = FURNITURE[c] ? Block.Terrain : Block.Free;
        map.top[i] = step(FURNITURE[c] ?? 0);
        return;
      }
      map.deck[i] = 1;
      map.deckH[i] = high;
      let edge = false;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) edge ||= OPEN.includes(at(x + dx, z + dz));
      const cap = step(high + (edge ? ROOM.parapet : 0));
      if (c === '#') {
        map.blocked[i] = Block.Terrain;
        map.top[i] = cap;
        return;
      }
      map.blocked[i] = c === 'w' || FURNITURE[c] || STACKED[c] ? Block.Terrain : Block.Free;
      map.top[i] = step(c === 'w' ? ROOM.sill : c === 'D' || c === '+' ? ROOM.door : STACKED[c] ? PIECES[STACKED[c]].top : (FURNITURE[c] ?? 0));
      map.lid[i] = step(c === 'w' ? ROOM.window : c === 'D' || c === '+' || c === '_' ? ROOM.door : high - ROOM.roof);
      map.cap[i] = cap;
      if (c === 'D' || c === '+') map.door[i] = Door.Shut;
      if (STACKED[c]) map.props.push({ kind: STACKED[c], x: x + 0.5, z: z + 0.5, turn: this.rng.int(4), v: this.rng.next() });
      for (const [dx, dz] of SIDE) {
        if (at(x + dx, z + dz) !== ' ') continue;
        if (c === 'D' || c === '_') house.doors.push({ x: x + 0.5, z: z + 0.5, dx, dz });
        else if (c === 'w' && open(at(x - dx, z - dz))) house.windows.push({ x: x - dx + 0.5, z: z - dz + 0.5, dx, dz, layer });
      }
    });
    // Rooms: floor that hangs together without going through a door.
    const roomAt = new Map<number, number>();
    this.box(tx, tz, w, h, (x, z) => {
      if (!open(at(x, z)) || roomAt.has(z * W + x)) return;
      const room = [[x, z]];
      const n = house.rooms.length;
      roomAt.set(z * W + x, n);
      for (const [a, b] of room) {
        for (const [dx, dz] of SIDE) {
          const i = (b + dz) * W + a + dx;
          if (roomAt.has(i) || !open(at(a + dx, b + dz))) continue;
          roomAt.set(i, n);
          room.push([a + dx, b + dz]);
        }
      }
      const xs = room.map((r) => r[0]);
      const zs = room.map((r) => r[1]);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
      const floor = room.filter(([a, b]) => FLOOR.includes(at(a, b)));
      for (const [a, b] of floor) house.floor.push({ x: a + 0.5, z: b + 0.5, room: n, layer });
      const mid = [...floor].sort((p, q) => Math.hypot(p[0] - cx, p[1] - cz) - Math.hypot(q[0] - cx, q[1] - cz) || p[0] - q[0] || p[1] - q[1])[0];
      house.rooms.push({ x: mid[0] + 0.5, z: mid[1] + 0.5, w: x1 - x0 + 1, h: z1 - z0 + 1, name: roomName(room.map(([a, b]) => at(a, b)).join('')), layer });
    });
    // What each door leads from and to.
    this.box(tx, tz, w, h, (x, z) => {
      if (!'D+_'.includes(at(x, z))) return;
      const side = (dx: number, dz: number): number => roomAt.get((z + dz) * W + x + dx) ?? (at(x + dx, z + dz) === ' ' ? OUTSIDE : WALLS.includes(at(x + dx, z + dz)) ? NOWHERE : COURT);
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const [a, b] = [side(-dx, -dz), side(dx, dz)];
        if (a !== NOWHERE && b !== NOWHERE) house.ways.push({ x: x + 0.5, z: z + 0.5, dx, dz, a, b, layer });
      }
    });
    // Steps up to the roof inside, in a well of their own.
    this.box(tx, tz, w, h, (x, z) => {
      const way = CLIMB[at(x, z)];
      if (!way || at(x + way[0], z + way[1]) === at(x, z)) return;
      this.steps(x + way[0], z + way[1], -way[0], -way[1], high, run);
      house.steps = { x: x - way[0] * (run - 1) + 0.5, z: z - way[1] * (run - 1) + 0.5, layer };
    });
    map.houses.push(house);
    if (up) {
      const [dx, dz] = SIDE[up[0]];
      const [ux, uz] = [dx ? (dx > 0 ? tx + w - 1 : tx) : tx + up[1], dz ? (dz > 0 ? tz + h - 1 : tz) : tz + up[1]];
      this.flat(ux + Math.min(dx, dx * run), uz + Math.min(dz, dz * run), Math.max(1, Math.abs(dx) * run), Math.max(1, Math.abs(dz) * run), 1.2, level);
      this.steps(ux, uz, dx, dz, high, run);
      house.steps ??= { x: ux + dx * run + 0.5, z: uz + dz * run + 0.5, layer };
    }
    if (house.steps) map.lookouts.push({ x: tx + w / 2, z: tz + h / 2, layer: 1 });
    return house;
  }

  /**
   * A house with several floors, a plan for each from the ground up, all of the same size; its near corner at (tx, tz).
   * On top of what's in the plan of a `hall`: two tiles of `^ v < >` lead up to the next floor (or to the roof), and are
   * `~` on the plan of that floor; ` ` is where the house isn't that high; `=` is a terrace, and `-` the low wall round it.
   */
  tower(name: string, tx: number, tz: number, plans: readonly (readonly string[])[]): House {
    if (plans.length === 1) return this.hall(name, tx, tz, plans[0]);
    const { map, w: W } = this;
    const N = map.width * map.height;
    const [w, h] = [plans[0][0].length, plans[0].length];
    this.flat(tx, tz, w, h, 1.9);
    const id = map.houses.length + 1;
    const house: House = { id, name, x0: tx, z0: tz, w, h, plan: [...plans[0]], plans: plans.map((p) => [...p]), rooms: [], floor: [], ways: [], doors: [], windows: [], steps: null };
    const at = (k: number, x: number, z: number): string => plans[k]?.[z - tz]?.[x - tx] ?? ' ';
    const step = (v: number): number => Math.round(v / TOP_STEP);
    const layerOf = (k: number): number => (k ? Layer.Upper + k - 1 : Layer.Ground);
    /** How many floors there are here. */
    const high = (x: number, z: number): number => {
      let n = 0;
      while (n < plans.length && !SKYWARD.includes(at(n, x, z))) n++;
      return n;
    };
    /** Is this the foot of a flight of stairs? */
    const foot = (k: number, x: number, z: number): boolean => {
      const c = at(k, x, z);
      const way = CLIMB[c];
      return !!way && at(k, x - way[0], z - way[1]) !== c;
    };
    this.box(tx, tz, w, h, (x, z) => {
      const c0 = at(0, x, z);
      if (c0 === ' ') return;
      const i = z * W + x;
      map.tiles[i] = Tile.Yard;
      this.use[i] = Use.Built;
      map.house[i] = id;
      const n = high(x, z);
      if (!n) {
        map.blocked[i] = FURNITURE[c0] ? Block.Terrain : Block.Free;
        map.top[i] = step(FURNITURE[c0] ?? 0);
        return;
      }
      let edge = false;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) edge ||= high(x + dx, z + dz) < n;
      const open = at(n, x, z);
      map.tall[i] = n;
      map.deckH[i] = n * STOREY;
      map.cap[i] = step(n * STOREY + (edge && !'=-'.includes(open) ? ROOM.parapet : 0));
      if ('=-'.includes(open)) {
        const up = map.storeyOf(layerOf(n));
        up.floor[i] = n * STOREY;
        up.pass[i] = open === '=' ? 1 : 0;
        up.top[i] = open === '=' ? 0 : step(TERRACE);
      }
      for (let k = 0; k < n; k++) {
        const c = at(k, x, z);
        const ceiling = at(k + 1, x, z) === '~' || CLIMB[c] ? 0 : step(STOREY - ROOM.roof);
        const top = c === '#' ? STOREY : c === 'w' ? (k ? ROOM.low : ROOM.sill) : c === 'D' || c === '+' ? ROOM.door : CLIMB[c] ? (foot(k, x, z) ? 0 : (STOREY * 2) / 3) : STACKED[c] ? PIECES[STACKED[c]].top : (FURNITURE[c] ?? 0);
        const lid = c === '#' ? 0 : c === 'w' ? step(ROOM.window) : 'D+_'.includes(c) ? step(ROOM.door) : ceiling;
        const pass = !(c === '#' || c === 'w' || (CLIMB[c] && top > 0) || STACKED[c] || FURNITURE[c]);
        const door = c === 'D' || c === '+' ? Door.Shut : Door.None;
        if (k === 0) {
          map.blocked[i] = pass ? Block.Free : Block.Terrain;
          map.top[i] = step(top);
          map.lid[i] = lid;
          map.door[i] = door;
          if (STACKED[c]) map.props.push({ kind: STACKED[c], x: x + 0.5, z: z + 0.5, turn: this.rng.int(4), v: this.rng.next() });
        } else {
          const up = map.storeyOf(layerOf(k));
          up.pass[i] = pass ? 1 : 0;
          // (On the stairs coming up from below, so far short of this floor.)
          up.floor[i] = c === '~' ? (k - 1) * STOREY + (foot(k - 1, x, z) ? 1 : 2) * (STOREY / 3) : k * STOREY;
          up.top[i] = step(top);
          up.lid[i] = lid;
          up.door[i] = door;
        }
        for (const [dx, dz] of SIDE) {
          if (at(k, x + dx, z + dz) !== ' ') continue;
          if (k === 0 && (c === 'D' || c === '_')) house.doors.push({ x: x + 0.5, z: z + 0.5, dx, dz });
          else if (c === 'w' && FLOOR.includes(at(k, x - dx, z - dz))) house.windows.push({ x: x - dx + 0.5, z: z - dz + 0.5, dx, dz, layer: layerOf(k) });
        }
      }
      // A wall goes up as far as it goes up without a break.
      let solid = 0;
      while (solid < n && at(solid, x, z) === '#') solid++;
      if (solid) map.top[i] = solid === n ? map.cap[i] : step(solid * STOREY);
    });
    // Rooms, floor by floor.
    const roomAt = new Map<number, number>();
    const inside = (c: string): boolean => !WALLS.includes(c) && !' ,pf-~'.includes(c) && !CLIMB[c];
    const node = (k: number, x: number, z: number): number => layerOf(k) * N + z * W + x;
    for (let k = 0; k < plans.length; k++) {
      this.box(tx, tz, w, h, (x, z) => {
        if (!inside(at(k, x, z)) || roomAt.has(node(k, x, z))) return;
        const out = at(k, x, z) === '=';
        const room = [[x, z]];
        const n = house.rooms.length;
        roomAt.set(node(k, x, z), n);
        for (const [a, b] of room) {
          for (const [dx, dz] of SIDE) {
            const c = at(k, a + dx, b + dz);
            if (roomAt.has(node(k, a + dx, b + dz)) || !inside(c) || (c === '=') !== out) continue;
            roomAt.set(node(k, a + dx, b + dz), n);
            room.push([a + dx, b + dz]);
          }
        }
        const xs = room.map((r) => r[0]);
        const zs = room.map((r) => r[1]);
        const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
        const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
        const floor = room.filter(([a, b]) => '=.:'.includes(at(k, a, b)));
        const layer = layerOf(k);
        for (const [a, b] of floor) house.floor.push({ x: a + 0.5, z: b + 0.5, room: n, layer });
        const mid = [...floor].sort((p, q) => Math.hypot(p[0] - cx, p[1] - cz) - Math.hypot(q[0] - cx, q[1] - cz) || p[0] - q[0] || p[1] - q[1])[0];
        house.rooms.push({ x: mid[0] + 0.5, z: mid[1] + 0.5, w: x1 - x0 + 1, h: z1 - z0 + 1, name: out ? 'terrace' : roomName(room.map(([a, b]) => at(k, a, b)).join('')), layer });
      });
    }
    // What the doors and the stairs lead from and to.
    for (let k = 0; k < plans.length; k++) {
      const layer = layerOf(k);
      this.box(tx, tz, w, h, (x, z) => {
        const c = at(k, x, z);
        if ('D+_'.includes(c)) {
          const side = (dx: number, dz: number): number => roomAt.get(node(k, x + dx, z + dz)) ?? (at(k, x + dx, z + dz) === ' ' ? OUTSIDE : ',pf'.includes(at(k, x + dx, z + dz)) ? COURT : NOWHERE);
          for (const [dx, dz] of [[1, 0], [0, 1]]) {
            const [a, b] = [side(-dx, -dz), side(dx, dz)];
            if (a !== NOWHERE && b !== NOWHERE) house.ways.push({ x: x + 0.5, z: z + 0.5, dx, dz, a, b, layer });
          }
        }
        if (!foot(k, x, z)) return;
        const [dx, dz] = CLIMB[c];
        const i = z * W + x;
        const [lx, lz] = [x + dx * 2, z + dz * 2];
        map.flights.set((at(k + 1, x, z) === '~' ? layerOf(k + 1) : 1) * N + i + dz * W + dx, dx ? 1 : W);
        if (at(k + 1, x, z) === '~') {
          map.links.set(layer * N + i, layerOf(k + 1) * N + i);
          map.links.set(layerOf(k + 1) * N + i, layer * N + i);
          const from = [[-dx, -dz], ...SIDE].map(([ax, az]) => roomAt.get(node(k, x + ax, z + az))).find((r) => r !== undefined);
          const to = roomAt.get(node(k + 1, lx, lz));
          if (from !== undefined && to !== undefined) house.ways.push({ x: x + 0.5, z: z + 0.5, dx, dz, a: from, b: to, layer, up: { x: lx + 0.5, z: lz + 0.5, layer: layerOf(k + 1) } });
          return;
        }
        // Up to the roof, as much of it as is on that level.
        map.links.set(layer * N + i, N + i);
        map.links.set(N + i, layer * N + i);
        const n = high(x, z);
        for (const [s, up] of [[0, STOREY / 3], [1, (STOREY * 2) / 3]]) {
          const t = (z + dz * s) * W + x + dx * s;
          map.deck[t] = 1;
          map.deckH[t] = k * STOREY + up;
        }
        const roof = [[lx, lz]];
        map.deck[lz * W + lx] = 1;
        for (const [a, b] of roof) {
          for (const [ex, ez] of SIDE) {
            const t = (b + ez) * W + a + ex;
            if (map.house[t] !== id || map.deck[t] || high(a + ex, b + ez) !== n || SKYWARD.includes(at(0, a + ex, b + ez))) continue;
            map.deck[t] = 1;
            roof.push([a + ex, b + ez]);
          }
        }
        house.steps = { x: x + 0.5, z: z + 0.5, layer };
        const [cx, cz] = [tx + w / 2, tz + h / 2];
        const mid = roof.sort((p, q) => Math.hypot(p[0] + 0.5 - cx, p[1] + 0.5 - cz) - Math.hypot(q[0] + 0.5 - cx, q[1] + 0.5 - cz) || p[0] - q[0] || p[1] - q[1])[0];
        map.lookouts.push({ x: mid[0] + 0.5, z: mid[1] + 0.5, layer: 1 });
      });
    }
    map.houses.push(house);
    return house;
  }

  /** A stretch of wall (or barrier, or pipe) along a row or column of tiles; skips whatever is already built on. */
  line(style: string, x0: number, z0: number, x1: number, z1: number, gap = 0): void {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
    for (let k = 0; k <= n; k++) {
      const x = x0 + Math.sign(x1 - x0) * k;
      const z = z0 + Math.sign(z1 - z0) * k;
      if (!this.map.inBounds(x, z) || (gap && this.chance(gap))) continue;
      const i = z * this.w + x;
      if (this.use[i] === Use.Built || this.use[i] === Use.Road || this.use[i] === Use.Base || this.map.deck[i] || this.map.tiles[i] === Tile.Water) continue;
      this.solid(x, z, LINES[style]);
      this.lines.set(i, style);
    }
  }

  /** One tile of wall or barrier, road or not. */
  block(style: string, tx: number, tz: number): void {
    this.solid(tx, tz, LINES[style]);
    this.lines.set(tz * this.w + tx, style);
  }

  /** Take a wall down again to make a way in. */
  breach(tx: number, tz: number): void {
    const i = tz * this.w + tx;
    if (!this.lines.delete(i)) return;
    this.map.blocked[i] = Block.Free;
    this.map.top[i] = 0;
  }

  /** Walls round a box with ways in on the given sides (0 = +z, 1 = +x, 2 = -z, 3 = -x), two tiles wide. */
  yard(x0: number, z0: number, w: number, h: number, style: string, ways: number[], gap = 0): void {
    const [x1, z1] = [x0 + w - 1, z0 + h - 1];
    this.line(style, x0, z0, x1, z0, gap);
    this.line(style, x0, z1, x1, z1, gap);
    this.line(style, x0, z0 + 1, x0, z1 - 1, gap);
    this.line(style, x1, z0 + 1, x1, z1 - 1, gap);
    for (const s of ways) {
      const along = 1 + this.rng.int(Math.max(1, (s & 1 ? h : w) - 3));
      for (let k = 0; k < 2; k++) {
        if (s === 0) this.breach(x0 + along + k, z1);
        if (s === 2) this.breach(x0 + along + k, z0);
        if (s === 1) this.breach(x1, z0 + along + k);
        if (s === 3) this.breach(x0, z0 + along + k);
      }
    }
  }

  /** What's left of a house: walls with windows to shoot from, doorways, holes, and things to hide behind inside. */
  shell(x0: number, z0: number, w: number, h: number): void {
    this.flat(x0, z0, w, h, 1.9);
    const damage = this.rng.range(0.08, 0.3);
    const wall = (x: number, z: number, along: number): void => {
      const i = z * this.w + x;
      if (this.use[i] === Use.Built) return;
      const r = this.rng.next();
      const style = r < damage ? 'broken' : along % 3 === 1 ? 'window' : 'tall';
      this.solid(x, z, LINES[style], Tile.Yard);
      this.lines.set(i, style);
    };
    this.box(x0, z0, w, h, (x, z, edge) => {
      this.map.tiles[z * this.w + x] = Tile.Yard;
      if (edge) wall(x, z, x === x0 || x === x0 + w - 1 ? z - z0 : x - x0);
    });
    // A wall across the middle of the bigger ones, with a way through.
    if (w >= 8) for (let z = z0 + 1; z < z0 + h - 1; z++) wall(x0 + (w >> 1), z, 0);
    if (h >= 8) for (let x = x0 + 1; x < x0 + w - 1; x++) wall(x, z0 + (h >> 1), 0);
    if (w >= 8) this.breach(x0 + (w >> 1), z0 + 1 + this.rng.int(h - 2));
    if (h >= 8) for (const x of [x0 + 1 + this.rng.int(Math.max(1, (w >> 1) - 1)), x0 + w - 2 - this.rng.int(Math.max(1, (w >> 1) - 2))]) this.breach(x, z0 + (h >> 1));
    // Doors: always one each way out, so nobody is ever stuck in a corner.
    this.breach(x0 + 1 + this.rng.int(w - 2), z0);
    this.breach(x0 + 1 + this.rng.int(w - 2), z0 + h - 1);
    if (this.chance(0.7)) this.breach(x0, z0 + 1 + this.rng.int(h - 2));
    if (this.chance(0.7)) this.breach(x0 + w - 1, z0 + 1 + this.rng.int(h - 2));
    for (let k = 0; k < (w * h) / 22; k++) {
      const [x, z] = [x0 + 2 + this.rng.int(Math.max(1, w - 4)), z0 + 2 + this.rng.int(Math.max(1, h - 4))];
      if (this.use[z * this.w + x] !== Use.Built) this.bit(this.pick(['crates', 'barrels', 'crates', 'stack']), x, z);
    }
    this.box(x0, z0, w, h, (x, z) => (this.use[z * this.w + x] = Use.Built));
  }

  /** A small thing on one tile, whoever the ground belongs to. */
  bit(kind: string, tx: number, tz: number): void {
    if (!this.map.inBounds(tx, tz) || this.map.blocked[tz * this.w + tx] !== Block.Free) return;
    this.solid(tx, tz, PIECES[kind].top);
    this.map.props.push({ kind, x: tx + 0.5, z: tz + 0.5, turn: this.rng.int(4), v: this.rng.next() });
  }

  /** Fuel tank with steps up its side. */
  tank(tx: number, tz: number): boolean {
    if (!this.open(tx - 1, tz - 1, 6, 9, 0.7)) return false;
    this.flat(tx, tz, 4, 7, 1.9);
    this.box(tx, tz, 4, 4, (x, z, edge) => this.roof(x, z, TANK_H, edge ? 0.25 : 0));
    this.map.props.push({ kind: 'tank', x: tx + 2, z: tz + 2, turn: 0, v: this.rng.next() });
    this.steps(tx + 1 + this.rng.int(2), tz + 3, 0, 1, TANK_H, 3, 'gangway');
    this.map.lookouts.push({ x: tx + 2, z: tz + 2, layer: 1 });
    return true;
  }

  /** A lookout post on legs. `out`: which side the steps are on (0 = +z, 1 = +x, 2 = -z, 3 = -x). */
  post(tx: number, tz: number, out: number): boolean {
    const [dx, dz] = SIDE[out];
    if (!this.open(tx - 1 + Math.min(0, dx * 3), tz - 1 + Math.min(0, dz * 3), 4 + Math.abs(dx) * 3, 4 + Math.abs(dz) * 3, 0.8)) return false;
    this.flat(tx + Math.min(0, dx * 3), tz + Math.min(0, dz * 3), 2 + Math.abs(dx) * 3, 2 + Math.abs(dz) * 3, 1.9);
    this.box(tx, tz, 2, 2, (x, z) => this.roof(x, z, POST_H, 0.4));
    this.map.props.push({ kind: 'post', x: tx + 1, z: tz + 1, turn: out, v: this.rng.next() });
    this.steps(dx > 0 ? tx + 1 : tx, dz > 0 ? tz + 1 : tz, dx, dz, POST_H, 3, 'grating');
    this.map.lookouts.push({ x: tx + 1, z: tz + 1, layer: 1 });
    return true;
  }

  /** A squat concrete bunker, bags on its roof and a step up behind. */
  bunker(tx: number, tz: number, out: number): boolean {
    const [dx, dz] = SIDE[out];
    if (!this.open(tx - 1 + Math.min(0, dx), tz - 1 + Math.min(0, dz), 5 + Math.abs(dx), 5 + Math.abs(dz), 0.9)) return false;
    this.flat(tx + Math.min(0, dx), tz + Math.min(0, dz), 3 + Math.abs(dx), 3 + Math.abs(dz), 1.9);
    this.box(tx, tz, 3, 3, (x, z) => this.roof(x, z, BUNKER_H, 0.4));
    this.map.props.push({ kind: 'bunker', x: tx + 1.5, z: tz + 1.5, turn: out, v: this.rng.next() });
    this.steps(tx + 1 + dx, tz + 1 + dz, dx, dz, BUNKER_H, 1, 'steps');
    this.map.lookouts.push({ x: tx + 1.5, z: tz + 1.5, layer: 1 });
    return true;
  }

  /** Bags in a half circle, open at the back. */
  nest(tx: number, tz: number, face: number): boolean {
    if (!this.open(tx - 2, tz - 2, 5, 5, 0.7)) return false;
    const [dx, dz] = SIDE[face];
    for (let s = -1; s <= 1; s++) {
      this.line('bags', tx + dx * 2 + dz * s, tz + dz * 2 + dx * s, tx + dx * 2 + dz * s, tz + dz * 2 + dx * s);
    }
    for (const s of [-2, 2]) for (const f of [0, 1]) this.line('bags', tx + dx * f + dz * s, tz + dz * f + dx * s, tx + dx * f + dz * s, tz + dz * f + dx * s);
    this.keep(tx + 0.5, tz + 0.5, 1.6);
    return true;
  }

  /** A trench: deep enough to stand up in and not be seen. */
  trench(pts: Spot[]): void {
    this.near(this.curve(pts, 0.7), 2, (x, z, d) => this.map.heights[z * this.w1 + x] - 0.72 * (1 - ease(0.55, 1.35, d)) + 0.14 * Math.exp(-(((d - 1.8) / 0.35) ** 2)));
    for (const p of this.curve(pts, 0.7)) this.mark(p.x, p.z, 1.8, Use.Kept);
  }

  /** A bank of earth to hide behind, curved round a point: open where `from`..`to` (angles) leaves off. */
  berm(x: number, z: number, r: number, from: number, to: number, high = 0.95): void {
    this.shape(x - r - 3, z - r - 3, x + r + 3, z + r + 3, (vx, vz, h) => {
      const a = Math.atan2(vz - z, vx - x);
      const mid = (from + to) / 2;
      const off = Math.abs(Math.atan2(Math.sin(a - mid), Math.cos(a - mid)));
      const d = (Math.hypot(vx - x, vz - z) - r) / 1.25;
      return h + high * Math.exp(-d * d) * (1 - ease((to - from) / 2 - 0.15, (to - from) / 2 + 0.1, off));
    });
  }

  // ------------------------------------------------------------------ what grows and lies about

  pond(x: number, z: number, r: number): void {
    const level = this.disc(x, z, r + 4, 5);
    this.map.oases.push({ x, z, r, level });
    for (let tz = Math.floor(z - r - 6); tz <= z + r + 6; tz++) {
      for (let tx = Math.floor(x - r - 6); tx <= x + r + 6; tx++) {
        if (!this.map.inBounds(tx, tz)) continue;
        const i = tz * this.w + tx;
        const d = Math.hypot(tx + 0.5 - x, tz + 0.5 - z) + (fbm(tx * 0.3, tz * 0.3, this.seed + 11, 2) - 0.5) * 2.2;
        if (d < r) {
          this.map.tiles[i] = Tile.Water;
          for (const v of [i + tz, i + tz + 1, i + tz + this.w1, i + tz + this.w1 + 1]) this.map.heights[v] = Math.min(this.map.heights[v], level - 0.7);
        } else if (d < r + 4.5 && this.map.tiles[i] !== Tile.Water) {
          this.map.tiles[i] = Tile.Fertile;
          if (this.use[i] === Use.Free) this.use[i] = Use.Kept;
        }
      }
    }
  }

  /** Paint a patch of ground. */
  patch(x: number, z: number, r: number, tile: TileType, keep = true): void {
    for (let tz = Math.floor(z - r - 1); tz <= z + r + 1; tz++) {
      for (let tx = Math.floor(x - r - 1); tx <= x + r + 1; tx++) {
        if (!this.map.inBounds(tx, tz) || Math.hypot(tx + 0.5 - x, tz + 0.5 - z) + (hash2(tx, tz, this.seed + 5) - 0.5) * 1.3 > r) continue;
        const i = tz * this.w + tx;
        if (this.use[i] === Use.Built || this.use[i] === Use.Road || this.map.tiles[i] === Tile.Water) continue;
        this.map.tiles[i] = tile;
        if (keep) this.use[i] = Use.Kept;
      }
    }
  }

  tree(tx: number, tz: number, kind: 0 | 1): void {
    const i = tz * this.w + tx;
    if (!this.map.inBounds(tx, tz) || this.map.blocked[i] !== Block.Free || this.map.deck[i] || this.map.tiles[i] === Tile.Water || this.map.tiles[i] === Tile.Road || this.use[i] === Use.Base) return;
    this.map.addTree(tx, tz, kind, kind ? 2 : 3, hash2(tx, tz, this.seed + 17) * 5);
  }

  grove(x: number, z: number, r: number, kind: 0 | 1, thick = 0.5): void {
    for (let tz = Math.floor(z - r); tz <= z + r; tz++) {
      for (let tx = Math.floor(x - r); tx <= x + r; tx++) {
        if (Math.hypot(tx - x, tz - z) + (hash2(tx, tz, this.seed + 3) - 0.5) * 2 < r && hash2(tx, tz, this.seed + 19) < thick) this.tree(tx, tz, kind);
      }
    }
  }

  /** Tall grass, crops or scrub on one tile. */
  grass(tx: number, tz: number): void {
    const i = tz * this.w + tx;
    if (!this.map.inBounds(tx, tz) || this.map.blocked[i] !== Block.Free || this.map.deck[i]) return;
    const t = this.map.tiles[i];
    if (t === Tile.Water || t === Tile.Road || t === Tile.Oil || t === Tile.Yard || this.use[i] === Use.Base) return;
    this.map.brush[i] = 1;
  }

  // ------------------------------------------------------------------ finishing off

  /** Work out what can be walked on, wall off what can't be reached from `from`, and list what's to be drawn. */
  finish(from: Spot, roots: Spot[]): void {
    const { map, w, h } = this;
    this.beds();
    // Trees and grass clear of what was built after them.
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        const i = z * w + x;
        if (map.blocked[i] === Block.Free && map.deck[i] === 0) {
          const t = map.tiles[i];
          if (t === Tile.Water) map.blocked[i] = Block.Terrain;
          else if (t === Tile.Rock) {
            map.blocked[i] = Block.Terrain;
            map.top[i] = Math.round((1 + 0.6 * hash2(x, z, this.seed + 17)) / TOP_STEP);
          } else if (this.steep(x, z) > CLIFF && this.use[i] !== Use.Road) {
            map.blocked[i] = Block.Terrain;
            if (t !== Tile.Yard) map.tiles[i] = Tile.Cliff;
          }
        }
        if (map.blocked[i] !== Block.Free) map.brush[i] = 0;
      }
    }
    map.trees.forEach((t, k) => {
      const i = map.idx(Math.floor(t.x), Math.floor(t.z));
      if (map.blocked[i] === Block.Free && !map.deck[i]) return;
      t.wood = 0;
      map.treeAt[i] = map.treeAt[i] === k ? -1 : map.treeAt[i];
    });
    const alive = map.trees.filter((t) => t.wood > 0);
    map.trees.length = 0;
    map.treeAt.fill(-1);
    for (const t of alive) {
      map.treeAt[map.idx(Math.floor(t.x), Math.floor(t.z))] = map.trees.length;
      map.trees.push(t);
    }
    let seen = this.flood(from);
    this.openUp(seen);
    for (const root of roots) {
      const r = this.freeNear(root);
      if (!r || seen[map.idx(r.x, r.z)]) continue;
      this.cut(from, r);
      seen = this.flood(from);
      this.openUp(seen);
    }
    // Ledges nobody can get to are left to the rocks; anything bigger gets a way in. (Twice: making a way in can leave
    // a corner of its own behind.)
    for (const cutting of [true, false]) {
      for (let i = 0; i < w * h; i++) {
        if (map.blocked[i] !== Block.Free || seen[i]) continue;
        const here = { x: i % w, z: Math.floor(i / w) };
        const pocket = this.flood(here);
        let n = 0;
        for (const v of pocket) n += v;
        if (cutting && n > 40) {
          this.cut(from, here);
          seen = this.flood(from);
          if (seen[i]) continue;
        }
        for (let k = 0; k < w * h; k++) {
          if (!pocket[k] || seen[k]) continue;
          map.blocked[k] = Block.Terrain;
          map.brush[k] = 0;
          if (map.tiles[k] === Tile.Yard) continue;
          map.tiles[k] = Tile.Rock;
          map.top[k] = Math.round(1.2 / TOP_STEP);
        }
      }
    }
    for (const [i, style] of this.lines) {
      const x = i % w;
      const z = (i - x) / w;
      let join = 0;
      SIDE.forEach(([dx, dz], k) => {
        const n = (z + dz) * w + x + dx;
        const other = this.lines.get(n);
        if (map.inBounds(x + dx, z + dz) && ((other && (FAMILY[other] ?? other) === (FAMILY[style] ?? style)) || (FAMILY[style] && map.deck[n] && !map.stairs[n] && !map.lid[n] && map.deckH[n] > 1.2))) join |= 1 << k;
      });
      map.props.push({ kind: style, x: x + 0.5, z: z + 0.5, turn: 0, v: hash2(x, z, this.seed + 29), join });
    }
    // Roofs nobody can get to are no use as lookouts.
    const good = map.lookouts.filter((l) => l.layer === 0 ? seen[map.idx(Math.floor(l.x), Math.floor(l.z))] : true);
    map.lookouts.length = 0;
    map.lookouts.push(...good);
    map.version++;
  }

  /** Whatever has been shaped since, water still lies in its bed: deep in the middle, just wet at the edge. */
  private beds(): void {
    this.sink();
    // Ease the banks, which the tiles leave in steps.
    const { map, w, h, w1 } = this;
    const bank: number[] = [];
    for (let z = 3; z < h - 2; z++) {
      for (let x = 3; x < w - 2; x++) {
        let wet = false;
        let held = false;
        for (let dz = -3; dz < 3 && !held; dz++) {
          for (let dx = -3; dx < 3; dx++) {
            const i = (z + dz) * w + x + dx;
            if (map.tiles[i] === Tile.Water) wet = true;
            const at = dz >= -1 && dz < 1 && dx >= -1 && dx < 1;
            if (at && (this.use[i] === Use.Built || this.use[i] === Use.Road || this.use[i] === Use.Base)) held = true;
          }
        }
        if (wet && !held) bank.push(z * w1 + x);
      }
    }
    const H = map.heights;
    for (let k = 0; k < 4; k++) for (const v of bank) H[v] = H[v] * 0.4 + (H[v - 1] + H[v + 1] + H[v - w1] + H[v + w1]) * 0.15;
    this.sink();
  }

  private sink(): void {
    const { map, w, h } = this;
    for (let z = 1; z < h; z++) {
      for (let x = 1; x < w; x++) {
        const round = [z * w + x, z * w + x - 1, (z - 1) * w + x, (z - 1) * w + x - 1];
        const wet = round.filter((i) => map.tiles[i] === Tile.Water).length;
        if (!wet || round.some((i) => map.tiles[i] === Tile.Road || map.deck[i])) continue;
        const level = this.waterline({ x, z });
        if (level === -Infinity) continue;
        const v = z * this.w1 + x;
        map.heights[v] = Math.min(map.heights[v], level - (wet === 4 ? 0.62 : 0.24));
      }
    }
  }

  /** The nearest tile to a point that somebody can stand on. */
  private freeNear(p: Spot): Spot | null {
    const { map } = this;
    let best: Spot | null = null;
    let bestD = Infinity;
    for (let z = Math.floor(p.z) - 9; z <= p.z + 9; z++) {
      for (let x = Math.floor(p.x) - 9; x <= p.x + 9; x++) {
        const d = Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z);
        if (d >= bestD || !map.inBounds(x, z) || map.blocked[map.idx(x, z)] !== Block.Free || map.deck[map.idx(x, z)]) continue;
        bestD = d;
        best = { x, z };
      }
    }
    return best;
  }

  /** Every walled-in yard gets a way in: wherever a wall has open ground on one side and nobody's on the other. */
  private openUp(seen: Uint8Array): void {
    const { map, w } = this;
    for (let again = true; again; ) {
      again = false;
      for (const i of [...this.lines.keys()]) {
        const around = [i + 1, i - 1, i + w, i - w];
        if (!around.some((n) => seen[n]) || !around.some((n) => !seen[n] && map.blocked[n] === Block.Free && map.tiles[n] !== Tile.Water)) continue;
        this.lines.delete(i);
        map.blocked[i] = Block.Free;
        map.top[i] = 0;
        this.flood({ x: i % w, z: Math.floor(i / w) }, seen);
        again = true;
      }
    }
  }

  private flood(from: Spot, seen: Uint8Array = new Uint8Array(this.w * this.h)): Uint8Array {
    const { map, w, h } = this;
    const stack = [map.idx(Math.floor(from.x), Math.floor(from.z))];
    seen[stack[0]] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      for (const n of [i + 1, i - 1, i + w, i - w]) {
        if (n < 0 || n >= w * h || seen[n] || map.blocked[n] !== Block.Free || Math.abs((n % w) - x) > 1) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    return seen;
  }

  /** No way through: make one, along the easiest line. */
  private cut(a: Spot, b: Spot): void {
    const { map } = this;
    for (const p of this.road(this.route(a, b), 1.4)) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [x, z] = [Math.floor(p.x) + dx, Math.floor(p.z) + dz];
          if (!map.inBounds(x, z)) continue;
          const i = map.idx(x, z);
          if (map.deck[i] || (map.blocked[i] === Block.Free && map.tiles[i] !== Tile.Cliff)) continue;
          if (this.use[i] === Use.Built && !this.lines.delete(i)) continue;
          map.blocked[i] = Block.Free;
          map.top[i] = 0;
          map.tiles[i] = Tile.Road;
        }
      }
    }
  }
}

/** Outward steps by side: +z, +x, -z, -x (the order wall models are made in). */
export const SIDE: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

function turnOf(dx: number, dz: number): number {
  return SIDE.findIndex(([x, z]) => x === dx && z === dz);
}

function dist(line: Spot[], p: Spot): number {
  return Math.min(...line.map((q) => Math.hypot(q.x - p.x, q.z - p.z)));
}
