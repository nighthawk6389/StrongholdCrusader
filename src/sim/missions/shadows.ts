import { TICK_RATE } from '../clock';
import type { House } from '../map';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UNIT_TYPES } from '../unitTypes';
import type { Difficulty } from '../ai';
import { ENEMY, PLAYER, type Point } from './common';

/**
 * How their special forces fight in a town. They work in pairs and only know what they've seen or heard. They don't
 * hold houses: they lie in wait where somebody is about to come through, hit hard from two sides, and are gone before
 * anybody has sorted themselves out; they follow a team about and hit it from behind while it's lining up at a door;
 * and when nobody is looking they work their way towards the fort.
 */

/** One of yours, as they last knew them. */
export interface Sight {
  /** Which soldier (-1 = only heard). */
  i: number;
  x: number;
  z: number;
  /** Going this way (tiles a second), and when that was. */
  vx: number;
  vz: number;
  at: number;
}

/** Somewhere to be, and which way to look. */
export interface Stand extends Point {
  layer: number;
  face: number;
}

export interface Cell {
  /**
   * lurk: lying in wait. stalk: keeping close to a team of yours, out of sight. fight: a few seconds of everything
   * they've got. fade: away from there. slip: quietly on towards the fort. run: across the open to the wall.
   */
  now: 'lurk' | 'stalk' | 'fight' | 'fade' | 'slip' | 'run';
  /** What they'd rather be doing: lying in wait, following somebody about, or shooting from a long way off. */
  bent: 'lurk' | 'stalk' | 'shoot';
  /** Where each of them is to be. */
  stands: Stand[];
  /** Where they expect somebody to come through. */
  zone: Point;
  since: number;
  /** Tick by which they've had enough of this. */
  until: number;
  /** Not another attack before this tick. */
  rest: number;
  /** Strength at the last look, how many attacks they've made, and the way into the fort they've picked. */
  hp: number;
  hits: number;
  way: number;
  leg: number;
  /** Seen on the way there: no more creeping. */
  loud: boolean;
}

/** What sets one difficulty apart from another. */
export interface Nerve {
  /** Seconds they keep up an attack. */
  fight: [number, number];
  /** Seconds between two attacks by the same pair. */
  rest: number;
  /** Seconds they'll lie in wait in the same place. */
  wait: [number, number];
  /** Extra damage of a shot at somebody who had no idea. */
  sting: number;
  frags: number;
  flashes: number;
}

export const NERVE: Record<Difficulty, Nerve> = {
  easy: { fight: [2.5, 4], rest: 40, wait: [50, 80], sting: 1.4, frags: 0, flashes: 0 },
  normal: { fight: [3.5, 6], rest: 20, wait: [34, 62], sting: 2.4, frags: 1, flashes: 1 },
  hard: { fight: [4, 7], rest: 15, wait: [30, 56], sting: 2.8, frags: 2, flashes: 1 },
};

const sec = (n: number): number => Math.round(n * TICK_RATE);
const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
/** What they've seen is worth something for this long; what they've only heard, not so long. */
const KEEP = sec(24);
/** Somebody who was standing still is probably still there. */
const STAYS = sec(100);
const HEARD = sec(9);
/** Eyes and chest of somebody down on one knee. */
const EYE = 0.72;
const CHEST = 0.55;

export class Shadows {
  readonly intel: Sight[] = [];
  /** Where they last knew anybody of yours to be. */
  last: Point | null = null;

  /** `east`: from here on there's only open ground, and nobody lies about in that. */
  constructor(
    readonly nerve: Nerve,
    readonly east: number,
  ) {}

  // ------------------------------------------------------------------ what they know

  look(sim: Sim): void {
    const { units: u, tick, vision, ears } = sim;
    const seen = vision.seen[ENEMY];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== PLAYER || seen[i] !== 1 || UNIT_TYPES[u.kind[i]].fly) continue;
      let s = this.intel.find((q) => q.i === i);
      if (!s) this.intel.push((s = { i, x: 0, z: 0, vx: 0, vz: 0, at: 0 }));
      [s.x, s.z, s.at] = [u.x[i], u.z[i], tick];
      this.last = { x: s.x, z: s.z };
      s.vx = s.vx * 0.7 + (u.x[i] - u.px[i]) * TICK_RATE * 0.3;
      s.vz = s.vz * 0.7 + (u.z[i] - u.pz[i]) * TICK_RATE * 0.3;
    }
    for (const t of ears.traces) {
      if (t.owner !== ENEMY || t.at < tick - 5) continue;
      if (this.intel.some((s) => gap(s, t) < 4 && s.at > tick - sec(2))) continue;
      this.intel.push({ i: -1, x: t.x, z: t.z, vx: 0, vz: 0, at: t.at });
    }
    for (let k = this.intel.length - 1; k >= 0; k--) {
      const s = this.intel[k];
      const old = tick - s.at > (s.i < 0 ? HEARD : Math.hypot(s.vx, s.vz) < 0.4 ? STAYS : KEEP);
      if (old || (s.i >= 0 && !u.alive[s.i]) || (tick - s.at > sec(1) && this.gone(sim, s))) this.intel.splice(k, 1);
    }
    // Their own people keep out of sight of where they last knew somebody to be.
    if (tick % 15 === 0) sim.quiet.wary.set(ENEMY, this.groups(tick, STAYS).filter((g) => g.at < tick - 10 || g.n > 2).slice(0, 5).map((g) => ({ x: g.x, z: g.z, n: Math.min(0.45, 0.12 + 0.07 * g.n) })));
  }

  /** One of theirs is looking at the place, and there's nobody there. */
  private gone(sim: Sim, s: Sight): boolean {
    const { units: u, vision } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== ENEMY || UNIT_TYPES[u.kind[i]].stealth >= 1 || gap({ x: u.x[i], z: u.z[i] }, s) > 9) continue;
      if (vision.lookingAt(i, s.x, s.z) && this.line(sim, { x: u.x[i], z: u.z[i], layer: u.layer[i] }, s)) return true;
    }
    return false;
  }

  /** Those they know of now, in bunches. */
  groups(tick: number, fresh = KEEP): (Point & { n: number; vx: number; vz: number; at: number; ids: number[] })[] {
    const out: (Point & { n: number; vx: number; vz: number; at: number; ids: number[] })[] = [];
    for (const s of this.intel) {
      if (tick - s.at > fresh) continue;
      const g = out.find((q) => gap(q, s) < 7);
      if (!g) {
        out.push({ x: s.x, z: s.z, n: 1, vx: s.vx, vz: s.vz, at: s.at, ids: s.i >= 0 ? [s.i] : [] });
        continue;
      }
      g.x = (g.x * g.n + s.x) / (g.n + 1);
      g.z = (g.z * g.n + s.z) / (g.n + 1);
      g.vx = (g.vx * g.n + s.vx) / (g.n + 1);
      g.vz = (g.vz * g.n + s.vz) / (g.n + 1);
      g.at = Math.max(g.at, s.at);
      g.n++;
      if (s.i >= 0) g.ids.push(s.i);
    }
    return out;
  }

  // ------------------------------------------------------------------ places

  private height(sim: Sim, p: Point & { layer?: number }): number {
    const { map } = sim;
    return map.heightAt(p.x, p.z) + (p.layer ? map.deckH[map.idx(Math.floor(p.x), Math.floor(p.z))] : 0);
  }

  /** Is there a line from one to the other? */
  line(sim: Sim, a: Point & { layer?: number }, b: Point & { layer?: number }): boolean {
    return sim.map.clearLine(a.x, this.height(sim, a) + EYE, a.z, b.x, this.height(sim, b) + CHEST, b.z);
  }

  /** Can anybody they know of look at this place? */
  private watched(sim: Sim, p: Point & { layer?: number }): boolean {
    return this.intel.some((s) => s.i >= 0 && sim.tick - s.at < (Math.hypot(s.vx, s.vz) < 0.4 ? STAYS : sec(8)) && gap(s, p) < 20 && this.line(sim, s, p));
  }

  /** Something solid close by to be behind, out of doors. */
  private snug(sim: Sim, p: Point): number {
    const { map } = sim;
    let n = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [x, z] = [Math.floor(p.x) + dx, Math.floor(p.z) + dz];
      if (map.inBounds(x, z) && map.top[map.idx(x, z)] > 0) n++;
    }
    const tile = map.idx(Math.floor(p.x), Math.floor(p.z));
    return n + (map.brush[tile] ? 1.5 : 0);
  }

  /** Two of `spots` that both see the zone, from different sides. */
  private pick(sim: Sim, spots: (Stand & { score: number })[], zone: Point, n: number): { stands: Stand[]; score: number } | null {
    if (!spots.length) return null;
    spots.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);
    const a = spots[Math.min(spots.length - 1, sim.rng.int(3))];
    let b: (Stand & { score: number }) | null = null;
    let best = -Infinity;
    for (const s of spots) {
      const d = gap(s, a);
      if (d < 1.4 || d > 13) continue;
      const turn = Math.abs(Math.atan2(Math.sin(Math.atan2(s.x - zone.x, s.z - zone.z) - Math.atan2(a.x - zone.x, a.z - zone.z)), Math.cos(Math.atan2(s.x - zone.x, s.z - zone.z) - Math.atan2(a.x - zone.x, a.z - zone.z))));
      // (Not opposite each other: they'd be in each other's way.)
      const score = s.score + (turn > 0.5 && turn < 2.3 ? 1.6 : turn >= 2.3 ? -1.5 : 0);
      if (score > best) [b, best] = [s, score];
    }
    const strip = (s: Stand): Stand => ({ x: s.x, z: s.z, layer: s.layer, face: s.face });
    if (n < 2) return { stands: [strip(a)], score: a.score };
    return b ? { stands: [strip(a), strip(b)], score: (a.score + best) / 2 } : null;
  }

  /** Lying in wait indoors: out of sight of every window and of the door itself, with an eye on who comes through it. */
  private inside(sim: Sim, h: House, n: number): { stands: Stand[]; zone: Point; score: number } | null {
    const { map } = sim;
    let best: { stands: Stand[]; zone: Point; score: number } | null = null;
    const ways = h.ways.filter((w) => w.a !== w.b);
    for (let t = 0; t < 4; t++) {
      const w = ways[sim.rng.int(ways.length)];
      // Into which room? (From outside in, or from one room on into the next.)
      const k = w.a < 0 ? 1 : w.b < 0 ? -1 : sim.rng.next() < 0.5 ? 1 : -1;
      const room = k > 0 ? w.b : w.a;
      if (room < 0) continue;
      const [dx, dz] = [w.dx * k, w.dz * k];
      const zone = { x: w.x + dx * 1.2, z: w.z + dz * 1.2 };
      const mouth = { x: w.x - dx * 2.5, z: w.z - dz * 2.5 };
      const spots: (Stand & { score: number })[] = [];
      for (const f of h.floor) {
        const d = gap(f, zone);
        if (d < 2.4 || d > 9 || (f.room !== room && d > 7) || map.doorway(map.idx(Math.floor(f.x), Math.floor(f.z)))) continue;
        if (!this.line(sim, f, zone)) continue;
        let score = f.room === room ? 0.6 : 1.2;
        // From the doorway they can't be seen until somebody is through it.
        const deep = (f.x - w.x) * dx + (f.z - w.z) * dz;
        const side = Math.abs((f.x - w.x) * dz - (f.z - w.z) * dx);
        score += side > deep * 0.9 ? 1.6 : 0;
        for (const win of h.windows) if (gap(win, f) < 9 && this.line(sim, { x: win.x + win.dx * 2, z: win.z + win.dz * 2 }, f)) score -= 1.1;
        if (this.line(sim, mouth, f)) score -= 1;
        score += Math.min(1, this.snug(sim, f) * 0.5);
        // A way out that isn't through the people coming in.
        const out = Math.min(...h.ways.filter((q) => q !== w).map((q) => gap(q, f)), 9);
        score += out < 5 ? 0.7 : -0.6;
        spots.push({ x: f.x, z: f.z, layer: 0, face: Math.atan2(zone.x - f.x, zone.z - f.z), score });
      }
      const p = this.pick(sim, spots, zone, n);
      if (p && (!best || p.score > best.score)) best = { ...p, zone };
    }
    return best;
  }

  /** Lying in wait out of doors: from yards, corners and roofs, with an eye on a door or a bit of street. */
  private outside(sim: Sim, zone: Point, n: number, near = 5, far = 13, bold = false): { stands: Stand[]; zone: Point; score: number } | null {
    const { map } = sim;
    const spots: (Stand & { score: number })[] = [];
    for (let k = 0; k < 90; k++) {
      const a = k * 2.399 + sim.rng.next();
      const r = near + (far - near) * Math.sqrt(sim.rng.next());
      const [x, z] = [Math.floor(zone.x + Math.sin(a) * r) + 0.5, Math.floor(zone.z + Math.cos(a) * r) + 0.5];
      if (!map.inBounds(Math.floor(x), Math.floor(z)) || x > this.east) continue;
      const tile = map.idx(Math.floor(x), Math.floor(z));
      const h = map.house[tile];
      const up = h > 0 && map.houses[h - 1].steps !== null && map.walkable(Math.floor(x), Math.floor(z), 1, ENEMY);
      if (!up && (map.indoors(x, z) || !map.walkable(Math.floor(x), Math.floor(z), 0, ENEMY))) continue;
      const p: Stand = { x, z, layer: up ? 1 : 0, face: Math.atan2(zone.x - x, zone.z - z) };
      if (!this.line(sim, p, zone) || (!bold && this.watched(sim, p))) continue;
      const snug = this.snug(sim, p);
      if (!up && snug < 1) continue;
      spots.push({ ...p, score: Math.min(2.5, snug) * 0.7 + (up ? 0.8 : 0) + (roomy(sim, p) ? 0.5 : -0.8) - Math.abs(r - 8) * 0.06 + sim.rng.next() * 0.6 });
    }
    const p = this.pick(sim, spots, zone, n);
    return p ? { ...p, zone } : null;
  }

  /** Which house is a team of yours going to try next, as far as they can tell? */
  private likely(sim: Sim, at: Point, taken: (p: Point) => boolean): { house: House; score: number }[] {
    const { map, tick } = sim;
    const groups = this.groups(tick);
    const out: { house: House; score: number }[] = [];
    for (const h of map.houses) {
      const c = { x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 };
      if (taken(c) || gap(c, at) > 46) continue;
      // Somebody's there already.
      if (this.intel.some((s) => map.plot(s.x, s.z) === h.id || gap(s, c) < 7)) continue;
      let score = sim.rng.next() * 0.9 - gap(c, at) * 0.022;
      for (const g of groups) {
        const d = gap(g, c);
        const v = Math.hypot(g.vx, g.vz);
        const ahead = v > 0.3 ? ((c.x - g.x) * g.vx + (c.z - g.z) * g.vz) / (d * v || 1) : 0;
        score += Math.max(0, 1 - Math.abs(d - 18) / 26) * (1 + 0.6 * ahead);
      }
      if (sim.rooms.entered(PLAYER, h.id)) score -= 0.7;
      out.push({ house: h, score });
    }
    return out.sort((a, b) => b.score - a.score || a.house.id - b.house.id);
  }

  /** Somewhere to lie in wait for whoever is coming, or null. */
  lay(sim: Sim, at: Point, n: number, taken: (p: Point) => boolean): { stands: Stand[]; zone: Point } | null {
    for (const { house: h } of this.likely(sim, at, taken).slice(0, 4)) {
      // Half the time not in the house at all, but where people line up to go in.
      const door = h.doors[sim.rng.int(h.doors.length)];
      const spot = sim.rng.next() < 0.45 ? this.inside(sim, h, n) : this.outside(sim, { x: door.x + door.dx * 1.5, z: door.z + door.dz * 1.5 }, n);
      if (spot && !spot.stands.some((s) => this.watched(sim, s))) return spot;
    }
    return null;
  }

  /** A long clear line to where somebody is standing, from a roof or a corner. */
  perch(sim: Sim, g: Point, n: number): { stands: Stand[]; zone: Point } | null {
    return this.outside(sim, g, n, 14, 21, true);
  }

  /** Round to where a team that has stopped can be shot at from behind. */
  flank(sim: Sim, g: Point, n: number): { stands: Stand[]; zone: Point } | null {
    const u = sim.units;
    const spot = this.outside(sim, g, n, 5, 12, true);
    if (!spot) return null;
    // (Not in front of somebody who's looking.)
    const facing = this.intel.some((s) => s.i >= 0 && sim.tick - s.at < sec(3) && spot.stands.some((p) => gap(p, s) < 14 && Math.cos(Math.atan2(p.x - s.x, p.z - s.z) - u.heading[s.i]) > 0.3));
    return facing ? null : spot;
  }

  /** Somewhere out of everybody's sight, about so far off, and not where they think anybody is (`past`: at least so far east). */
  hide(sim: Sim, at: Point, n: number, near: number, far: number, towards?: Point, past = -Infinity): { stands: Stand[]; zone: Point } | null {
    const { map } = sim;
    let best: Stand | null = null;
    let top = -Infinity;
    for (let k = 0; k < 70; k++) {
      const a = sim.rng.next() * Math.PI * 2;
      const r = near + (far - near) * sim.rng.next();
      const [x, z] = [Math.floor(at.x + Math.sin(a) * r) + 0.5, Math.floor(at.z + Math.cos(a) * r) + 0.5];
      if (!map.inBounds(Math.floor(x), Math.floor(z)) || !map.walkable(Math.floor(x), Math.floor(z), 0, ENEMY) || map.doorway(map.idx(Math.floor(x), Math.floor(z))) || x < past || x > this.east) continue;
      const p = { x, z, layer: 0, face: 0 };
      const close = Math.min(20, ...this.intel.map((s) => gap(s, p)));
      if (close < 7 || this.watched(sim, p)) continue;
      const score = Math.min(2.5, this.snug(sim, p)) * 0.6 + (map.indoors(x, z) ? 0.5 : 0) + close * 0.05 - (towards ? gap(p, towards) * 0.09 : 0) + sim.rng.next() * 0.5;
      if (score > top) [best, top] = [p, score];
    }
    if (!best) return null;
    const b = best;
    const stands: Stand[] = [];
    for (let k = 0; k < n; k++) {
      const t = k === 0 ? -1 : this.beside(sim, b, stands);
      const s = t < 0 ? { ...b } : { x: (t % map.width) + 0.5, z: Math.floor(t / map.width) + 0.5, layer: 0, face: 0 };
      s.face = this.lookout(sim, s);
      stands.push(s);
    }
    return { stands, zone: { x: b.x + Math.sin(stands[0].face) * 4, z: b.z + Math.cos(stands[0].face) * 4 } };
  }

  private beside(sim: Sim, p: Point, taken: Point[]): number {
    const { map } = sim;
    const home = map.indoors(p.x, p.z);
    for (let r = 1; r <= 3; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          const [x, z] = [Math.floor(p.x) + dx, Math.floor(p.z) + dz];
          if (!map.inBounds(x, z) || !map.walkable(x, z, 0, ENEMY) || map.indoors(x + 0.5, z + 0.5) !== home || map.doorway(map.idx(x, z))) continue;
          if (!taken.some((t) => gap(t, { x: x + 0.5, z: z + 0.5 }) < 1.3)) return map.idx(x, z);
        }
      }
    }
    return -1;
  }

  /** The way with the most to see. */
  private lookout(sim: Sim, p: Stand): number {
    let best = 0;
    let top = -1;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      let d = 1;
      while (d < 9 && this.line(sim, p, { x: p.x + Math.sin(a) * d, z: p.z + Math.cos(a) * d })) d++;
      if (d > top) [best, top] = [a, d];
    }
    return best;
  }

  // ------------------------------------------------------------------ what they do

  /** To their places, one behind the other, keeping out of sight. `fast`: never mind the noise. */
  send(sim: Sim, ids: readonly number[], stands: readonly Stand[], fast = false): void {
    const u = sim.units;
    ids.forEach((i, k) => {
      const s = stands[k] ?? stands[0];
      sim.awareness.posts.delete(i);
      sim.tactics.hold[i] = 0;
      if (gap({ x: u.x[i], z: u.z[i] }, s) < 0.6 && u.layer[i] === s.layer) return;
      if (!sim.setDestination(i, s.x, s.z, s.layer)) return;
      u.order[i] = Order.Move;
      if (!fast) sim.quiet.go(i, s.x, s.z, s.layer);
    });
  }

  /** Down, still, and quiet. */
  settle(sim: Sim, ids: readonly number[], stands: readonly Stand[]): boolean {
    const u = sim.units;
    let all = true;
    ids.forEach((i, k) => {
      const s = stands[k] ?? stands[0];
      if (u.order[i] === Order.Move || sim.quiet.under(i)) {
        all = false;
        return;
      }
      if (gap({ x: u.x[i], z: u.z[i] }, s) > 1.3 || u.layer[i] !== s.layer) {
        all = false;
        if ((sim.tick + i) % 40 < 5) this.send(sim, [i], [s]);
        return;
      }
      if (!sim.awareness.posts.has(i)) sim.awareness.post(i, { x: s.x, z: s.z, layer: s.layer, face: s.face, scan: 0.25, strict: true });
      sim.tactics.hold[i] = 1;
      sim.tactics.crouch(i, true);
    });
    return all;
  }

  /** Yours whom the pair can see and hit from where they are. */
  marks(sim: Sim, ids: readonly number[], range = 13): number[] {
    const u = sim.units;
    const seen = sim.vision.seen[ENEMY];
    const out: number[] = [];
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] !== PLAYER || seen[j] !== 1 || UNIT_TYPES[u.kind[j]].fly) continue;
      const q = { x: u.x[j], z: u.z[j], layer: u.layer[j] };
      if (ids.some((i) => gap({ x: u.x[i], z: u.z[i] }, q) < range && this.line(sim, { x: u.x[i], z: u.z[i], layer: u.layer[i] }, q))) out.push(j);
    }
    return out;
  }

  /** Now? Two or more where they want them, somebody about to fall over them, or they've been noticed. */
  ripe(sim: Sim, c: Cell, ids: readonly number[], marks: readonly number[]): boolean {
    const u = sim.units;
    if (!marks.length) return false;
    if (c.bent === 'shoot' && c.now === 'stalk' && sim.tick >= c.rest && ids.some((i) => u.order[i] === Order.Idle)) return true;
    const near = (j: number): number => Math.min(...ids.map((i) => gap({ x: u.x[i], z: u.z[i] }, { x: u.x[j], z: u.z[j] })));
    if (marks.some((j) => near(j) < 3.6)) return true;
    if (ids.some((i) => sim.vision.suspicion(i) > 0.7)) return true;
    if (sim.tick < c.rest) return false;
    const inZone = marks.filter((j) => gap({ x: u.x[j], z: u.z[j] }, c.zone) < 3.6);
    if (inZone.length >= 2) return true;
    if (c.now === 'stalk') {
      // Lined up at a door with their backs turned, or on their own.
      const still = marks.filter((j) => Math.hypot(u.x[j] - u.px[j], u.z[j] - u.pz[j]) < 0.02);
      if (still.length >= 2 && gap({ x: u.x[still[0]], z: u.z[still[0]] }, { x: u.x[still[1]], z: u.z[still[1]] }) < 4) return true;
      return marks.length <= 2 && this.groups(sim.tick, sec(6)).every((g) => g.n <= 2 || gap(g, { x: u.x[marks[0]], z: u.z[marks[0]] }) > 11);
    }
    return inZone.length === 1 && marks.length === 1 && sim.tick - c.since > sec(4);
  }

  /** Everything they've got: a grenade where they stand thickest, and fire from both. */
  open(sim: Sim, c: Cell, ids: readonly number[], marks: readonly number[]): void {
    const u = sim.units;
    const crowd = (j: number): number => Math.min(9, ...marks.filter((q) => q !== j).map((q) => gap({ x: u.x[q], z: u.z[q] }, { x: u.x[j], z: u.z[j] })));
    c.now = 'fight';
    c.since = sim.tick;
    c.until = sim.tick + sec(sim.rng.range(...this.nerve.fight));
    c.hits++;
    // Both at the same one first: whoever is furthest from the others.
    const alone = [...marks].sort((a, b) => crowd(b) - crowd(a) || a - b)[0];
    for (const i of ids) {
      sim.awareness.loosen(ENEMY, u.x[i], u.z[i], 1);
      u.target[i] = alone;
    }
    this.lobAt(sim, ids, marks);
  }

  /**
   * One of the pair throws a grenade at the thick of them, if none of theirs is near: where `few` of them or more stand
   * close together, or were a moment ago, whether they can be seen now or are behind something.
   */
  lobAt(sim: Sim, ids: readonly number[], marks: readonly number[], few = 2): boolean {
    const u = sim.units;
    const { grenades } = sim;
    if (!ids.some((i) => grenades.frag[i] > 0)) return false;
    const at: Point[] = marks.filter((j) => u.layer[j] === 0).map((j) => ({ x: u.x[j], z: u.z[j] }));
    for (const s of this.intel) if (s.i >= 0 && !marks.includes(s.i) && u.layer[s.i] === 0 && sim.tick - s.at < sec(3)) at.push({ x: s.x, z: s.z });
    const spots = at.map((p) => ({ p, n: at.filter((q) => gap(p, q) < 2.8).length })).filter((q) => q.n >= few);
    for (const { p } of spots.sort((a, b) => b.n - a.n)) {
      if (ids.some((q) => gap({ x: u.x[q], z: u.z[q] }, p) < 4.2)) continue;
      const by = ids.find((i) => grenades.canThrow(i, p.x, p.z, 'frag'));
      // (Held on to for a moment, so that there's less time to run.)
      if (by !== undefined) return grenades.throwAt(by, p.x, p.z, 'frag', false, sec(0.5));
    }
    return false;
  }
}

/** Can they get away from here in more than one direction? */
function roomy(sim: Sim, p: Point): boolean {
  const { map } = sim;
  let n = 0;
  for (let k = 0; k < 8; k++) {
    const [x, z] = [p.x + Math.sin((k * Math.PI) / 4) * 2, p.z + Math.cos((k * Math.PI) / 4) * 2];
    if (map.walkableAt(x, z, 0, ENEMY)) n++;
  }
  return n >= 3;
}
