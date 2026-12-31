import { TICK_RATE } from '../clock';
import { Layer, Tile, type House } from '../map';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UNIT_TYPES, UnitKind } from '../unitTypes';
import type { Difficulty } from '../ai';
import { ENEMY, PLAYER, type Point } from './common';

/**
 * How their special forces fight in a town. They work in pairs and only know what they've seen or heard. They lie in
 * wait where somebody is about to come through, or follow a team about and hit it from behind; and once it has begun
 * they stand and fight: from behind something solid, one shooting while the other finds a better place, others coming
 * round the side to help. Only when it goes badly do they give ground, and then no further than the next room, the next
 * floor or the next house, where they turn round and wait again. One or two of them with long rifles watch it all from
 * up high.
 */

/** One of yours, as they last knew them. */
export interface Sight {
  /** Which soldier (-1 = only heard). */
  i: number;
  x: number;
  z: number;
  layer: number;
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
   * lurk: lying in wait, or holding a place. stalk: keeping close to a team of yours, out of sight, or on the way to
   * help. fight: shooting it out. back: giving ground, one after the other. slip: quietly on towards the fort. run:
   * across the open to the wall.
   */
  now: 'lurk' | 'stalk' | 'fight' | 'back' | 'slip' | 'run';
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
  /** How many of them there were to begin with. */
  size: number;
  /** Tick they last had somebody to shoot at. */
  hot: number;
  /** None of them looks for a better place again before this. */
  shift: number;
  /** How often they've given ground. */
  falls: number;
  /** Until this tick they shoot at whoever shows themselves. */
  sharp: number;
  /** The fight of somebody else's that they've made up their minds about (the tick it began). */
  asked: number;
  /** Who is still to follow the other one back, and when. */
  follow: number;
}

/** A pair that has just been put somewhere. */
export const newCell = (bent: Cell['bent'], spot: { stands: Stand[]; zone: Point }, hp: number, until: number): Cell => ({
  now: 'lurk',
  bent,
  stands: spot.stands,
  zone: spot.zone,
  since: 0,
  until,
  rest: 0,
  hp,
  hits: 0,
  way: 0,
  leg: 0,
  loud: false,
  size: spot.stands.length,
  hot: 0,
  shift: 0,
  falls: 0,
  sharp: 0,
  asked: 0,
  follow: 0,
});

/** What sets one difficulty apart from another. */
export interface Nerve {
  /** With this much of their strength left they give ground (0..1), and how often before they stand to the last. */
  give: number;
  falls: number;
  /** Seconds they stay where they are after the last of yours has gone out of sight. */
  hold: [number, number];
  /** How many teams at a time come and help others who are fighting. */
  help: number;
  /** Seconds between looking for a better place in a fight. */
  shift: [number, number];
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
  easy: { give: 0.3, falls: 1, hold: [14, 24], help: 1, shift: [6, 10], rest: 16, wait: [60, 100], sting: 1.4, frags: 1, flashes: 0 },
  normal: { give: 0.42, falls: 2, hold: [18, 32], help: 1, shift: [3.5, 6.5], rest: 8, wait: [45, 85], sting: 2, frags: 1, flashes: 1 },
  hard: { give: 0.5, falls: 3, hold: [20, 36], help: 2, shift: [2.5, 5], rest: 5, wait: [40, 75], sting: 2.6, frags: 2, flashes: 1 },
};

const sec = (n: number): number => Math.round(n * TICK_RATE);
const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
/** What they've seen is worth something for this long; what they've only heard, not so long. */
const KEEP = sec(24);
/** Somebody who was standing still is probably still there. */
const STAYS = sec(100);
const HEARD = sec(9);
const SIDE = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Eyes and chest of somebody down on one knee. */
const EYE = 0.72;
const CHEST = 0.55;

export class Shadows {
  readonly intel: Sight[] = [];
  /** The best places to look out over the town from. */
  readonly nests: Stand[] = [];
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
      if (!s) this.intel.push((s = { i, x: 0, z: 0, layer: 0, vx: 0, vz: 0, at: 0 }));
      [s.x, s.z, s.layer, s.at] = [u.x[i], u.z[i], u.layer[i], tick];
      this.last = { x: s.x, z: s.z };
      s.vx = s.vx * 0.7 + (u.x[i] - u.px[i]) * TICK_RATE * 0.3;
      s.vz = s.vz * 0.7 + (u.z[i] - u.pz[i]) * TICK_RATE * 0.3;
    }
    for (const t of ears.traces) {
      if (t.owner !== ENEMY || t.at < tick - 5) continue;
      if (this.intel.some((s) => gap(s, t) < 4 && s.at > tick - sec(2))) continue;
      this.intel.push({ i: -1, x: t.x, z: t.z, layer: t.layer, vx: 0, vz: 0, at: t.at });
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
    return sim.map.footing(p.x, p.z, p.layer);
  }

  /** Is there a line from one to the other? */
  line(sim: Sim, a: Point & { layer?: number }, b: Point & { layer?: number }): boolean {
    return sim.map.clearLine(a.x, this.height(sim, a) + EYE, a.z, b.x, this.height(sim, b) + CHEST, b.z);
  }

  /** Can anybody they know of look at this place? */
  private watched(sim: Sim, p: Point & { layer?: number }): boolean {
    return this.intel.some((s) => s.i >= 0 && sim.tick - s.at < (Math.hypot(s.vx, s.vz) < 0.4 ? STAYS : sec(8)) && gap(s, p) < 20 && this.line(sim, s, p));
  }

  /** Something solid close by to be behind. */
  private snug(sim: Sim, p: Point & { layer?: number }): number {
    const { map } = sim;
    const up = p.layer && p.layer > 1 ? map.upper[p.layer - Layer.Upper] : null;
    let n = 0;
    for (const [dx, dz] of SIDE) {
      const [x, z] = [Math.floor(p.x) + dx, Math.floor(p.z) + dz];
      if (map.inBounds(x, z) && (up ? up.top : map.top)[map.idx(x, z)] > 0) n++;
    }
    return n + (!p.layer && map.brush[map.idx(Math.floor(p.x), Math.floor(p.z))] ? 1.5 : 0);
  }

  /** Two (or more) of `spots` that all see the zone, from different sides. */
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
    if (!b) return null;
    const stands = [strip(a), strip(b)];
    for (const s of spots) {
      if (stands.length >= n) break;
      if (stands.every((q) => gap(q, s) > 1.9) && gap(s, a) < 13) stands.push(strip(s));
    }
    return { stands, score: (a.score + best) / 2 };
  }

  /**
   * Lying in wait indoors: out of sight of every window and of the door itself, with an eye on who comes through it, or
   * up the stairs. `like`: how much a place is worth on top of that (-Infinity: not there).
   */
  private inside(sim: Sim, h: House, n: number, like: (s: Stand) => number = () => 0, tries = 4): { stands: Stand[]; zone: Point; score: number } | null {
    const { map } = sim;
    let best: { stands: Stand[]; zone: Point; score: number } | null = null;
    const ways = h.ways.filter((w) => w.a !== w.b);
    for (let t = 0; t < tries && ways.length; t++) {
      const w = ways[sim.rng.int(ways.length)];
      // Into which room? (From outside in, up the stairs, or from one room on into the next.)
      const k = w.up || w.a < 0 ? 1 : w.b < 0 ? -1 : sim.rng.next() < 0.5 ? 1 : -1;
      const room = k > 0 ? w.b : w.a;
      if (room < 0) continue;
      const [dx, dz] = [w.dx * k, w.dz * k];
      const layer = w.up?.layer ?? w.layer;
      const zone = w.up ? { x: w.up.x, z: w.up.z, layer } : { x: w.x + dx * 1.2, z: w.z + dz * 1.2, layer };
      const mouth = w.up ? { x: w.x, z: w.z, layer: w.layer } : { x: w.x - dx * 2.5, z: w.z - dz * 2.5, layer };
      const spots: (Stand & { score: number })[] = [];
      for (const f of h.floor) {
        if (f.layer !== layer) continue;
        const d = gap(f, zone);
        if (d < 2.4 || d > 9 || (f.room !== room && d > 7) || map.doorway(map.idx(Math.floor(f.x), Math.floor(f.z)), layer)) continue;
        const s: Stand = { x: f.x, z: f.z, layer, face: Math.atan2(zone.x - f.x, zone.z - f.z) };
        let score = (f.room === room ? 0.6 : 1.2) + like(s);
        if (score === -Infinity || !this.line(sim, f, zone)) continue;
        // From the doorway they can't be seen until somebody is through it.
        const deep = (f.x - w.x) * dx + (f.z - w.z) * dz;
        const side = Math.abs((f.x - w.x) * dz - (f.z - w.z) * dx);
        score += side > deep * 0.9 ? 1.6 : 0;
        for (const win of h.windows) {
          if (win.layer !== layer || gap(win, f) > 9) continue;
          // (Nobody looks far into a room upstairs from the street.)
          if (layer ? gap(win, f) < 1.5 : this.line(sim, { x: win.x + win.dx * 2, z: win.z + win.dz * 2 }, f)) score -= layer ? 0.5 : 1.1;
        }
        if (this.line(sim, mouth, f)) score -= 1;
        // Something between them and the door.
        score += sim.tactics.cover.from(f.x, f.z, zone.x, zone.z, layer) * 1.4 + Math.min(1, this.snug(sim, f) * 0.3);
        // A way out that isn't through the people coming in.
        const out = Math.min(...h.ways.filter((q) => q !== w && (q.layer === layer || q.up?.layer === layer)).map((q) => gap(q, f)), 9);
        score += out < 5 ? 0.5 : -0.4;
        spots.push({ ...s, score });
      }
      const p = this.pick(sim, spots, zone, n);
      if (p && (!best || p.score > best.score)) best = { ...p, zone };
    }
    return best;
  }

  /** Lying in wait out of doors: from yards, corners and roofs, with an eye on a door or a bit of street. (`bold`: from windows as well.) */
  private outside(sim: Sim, zone: Point & { layer?: number }, n: number, near = 5, far = 13, bold = false): { stands: Stand[]; zone: Point; score: number } | null {
    const { map } = sim;
    const spots: (Stand & { score: number })[] = [];
    const add = (x: number, z: number, layer: number, extra: number): void => {
      const p: Stand = { x, z, layer, face: Math.atan2(zone.x - x, zone.z - z) };
      if (!this.line(sim, p, zone) || (!bold && this.watched(sim, p))) return;
      const snug = this.snug(sim, p);
      const behind = sim.tactics.cover.from(x, z, zone.x, zone.z, layer);
      if (!layer && snug < 1) return;
      spots.push({ ...p, score: Math.min(2.5, snug) * 0.4 + behind * 1.6 + extra + (layer > 1 || roomy(sim, p) ? 0.5 : -0.8) - Math.abs(gap(p, zone) - 8) * 0.06 + sim.rng.next() * 0.6 });
    };
    for (let k = 0; k < 90; k++) {
      const a = k * 2.399 + sim.rng.next();
      const r = near + (far - near) * Math.sqrt(sim.rng.next());
      const [x, z] = [Math.floor(zone.x + Math.sin(a) * r) + 0.5, Math.floor(zone.z + Math.cos(a) * r) + 0.5];
      if (!map.inBounds(Math.floor(x), Math.floor(z)) || x > this.east) continue;
      const h = map.house[map.idx(Math.floor(x), Math.floor(z))];
      const up = h > 0 && map.houses[h - 1].steps !== null && map.walkable(Math.floor(x), Math.floor(z), 1, ENEMY);
      if (!up && (map.indoors(x, z) || !map.walkable(Math.floor(x), Math.floor(z), 0, ENEMY))) continue;
      add(x, z, up ? 1 : 0, up ? 0.8 : 0);
    }
    if (bold) for (const h of map.houses) for (const w of h.windows) if (gap(w, zone) > near && gap(w, zone) < far && w.dx * (zone.x - w.x) + w.dz * (zone.z - w.z) > 0) add(w.x, w.z, w.layer, w.layer ? 1.1 : 0.4);
    const p = this.pick(sim, spots, zone, n);
    return p ? { ...p, zone: { x: zone.x, z: zone.z } } : null;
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
      const spot = sim.rng.next() < 0.6 ? this.inside(sim, h, n) : this.outside(sim, { x: door.x + door.dx * 1.5, z: door.z + door.dz * 1.5 }, n);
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
    const spot = this.outside(sim, g, n, 6, 14, true);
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

  /** Whoever they know to be about, seen a moment ago: the nearest first. */
  about(sim: Sim, at: Point, r: number, fresh = 8): Sight[] {
    return this.intel.filter((s) => s.i >= 0 && sim.tick - s.at < sec(fresh) && gap(s, at) < r).sort((a, b) => gap(a, at) - gap(b, at));
  }

  /**
   * In a fight: the best place within a few steps to shoot from. Something solid between them and those they know of, a
   * line to one or two of them and not to all, and not where the other one is.
   */
  post(sim: Sim, i: number, foes: readonly Sight[], mates: readonly Point[], reach = 5): Stand | null {
    const { map, units: u } = sim;
    const layer = u.layer[i];
    const here = { x: u.x[i], z: u.z[i] };
    const near = foes.slice(0, 5);
    if (!near.length) return null;
    let best: Stand | null = null;
    let top = -Infinity;
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const [tx, tz] = [Math.floor(here.x) + dx, Math.floor(here.z) + dz];
        if (!map.inBounds(tx, tz) || !map.walkable(tx, tz, layer, ENEMY) || map.doorway(map.idx(tx, tz), layer)) continue;
        const p = { x: tx + 0.5, z: tz + 0.5, layer };
        if (p.x > this.east || mates.some((q) => gap(p, q) < 1.5)) continue;
        const close = Math.min(...near.map((f) => gap(f, p)));
        if (close < 3) continue;
        let [lines, cover] = [0, 0];
        let at: Sight | null = null;
        for (const f of near) {
          if (!this.line(sim, p, f)) continue;
          lines++;
          cover += sim.tactics.cover.from(p.x, p.z, f.x, f.z, layer);
          at ??= f;
        }
        if (!at) continue;
        const score = (cover / lines) * 3 - (lines - 1) * 0.4 - Math.hypot(dx, dz) * 0.14 - (close > 16 ? 0.8 : 0) + (map.indoors(p.x, p.z, layer) || layer ? 0.4 : 0) + sim.rng.next() * 0.3;
        if (score > top) [best, top] = [{ ...p, face: Math.atan2(at.x - p.x, at.z - p.z) }, score];
      }
    }
    return best;
  }

  /** Giving ground: the next room or the next floor, or the next house, with an eye on whoever comes after them. */
  refuge(sim: Sim, at: Stand, n: number): { stands: Stand[]; zone: Point } | null {
    const { map } = sim;
    const foes = this.about(sim, at, 30);
    const seen = (s: Stand): boolean => foes.some((f) => gap(f, s) < 24 && this.line(sim, f, s));
    const far = (p: Point): number => Math.min(30, ...foes.map((f) => gap(f, p)));
    const here = map.indoors(at.x, at.z, at.layer);
    if (here) {
      // (Not to where they'd have to go past them, and rather up than down.)
      const own = far(at);
      const spot = this.inside(sim, map.houses[here - 1], n, (s) => (gap(s, at) + Math.abs(s.layer - at.layer) * 3 < 3 || far(s) < Math.min(own, 5) || seen(s) ? -Infinity : (s.layer > Math.max(1, at.layer) ? 1.2 : 0) + Math.min(1, far(s) * 0.06)), 8);
      if (spot) return spot;
    }
    const others = map.houses
      .filter((h) => h.id !== here && !foes.some((f) => map.plot(f.x, f.z) === h.id))
      .map((h) => ({ h, c: { x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 } }))
      .filter(({ c }) => gap(c, at) < (here ? 17 : 24) && far(c) > 9)
      .sort((a, b) => gap(a.c, at) - far(a.c) * 0.5 - (gap(b.c, at) - far(b.c) * 0.5));
    for (const { h } of others.slice(0, 2)) {
      const spot = this.inside(sim, h, n, (s) => (seen(s) ? -Infinity : 0), 5);
      if (spot) return spot;
    }
    // (Better where they are than out in the street.)
    return here ? null : this.hide(sim, at, n, 5, 11);
  }

  /** Can anybody they know of with a long rifle see this place? */
  covered(sim: Sim, s: Point & { layer?: number }): boolean {
    return this.intel.some((q) => q.i >= 0 && sim.units.kind[q.i] === UnitKind.Marksman && gap(q, s) < 40 && this.line(sim, q, s));
  }

  /** Out of sight in a house: any room of it that nobody they know of can look into. */
  under(sim: Sim, house: number, n: number): { stands: Stand[]; zone: Point } | null {
    const foes = this.about(sim, { x: 0, z: 0 }, Infinity, 60);
    return this.inside(sim, sim.map.houses[house - 1], n, (s) => (foes.some((f) => this.line(sim, f, s)) ? -Infinity : 0), 8);
  }

  /** Look for the places from which most of the streets can be watched: on roofs, and at windows upstairs. (All of them, the best first.) */
  survey(sim: Sim): (Stand & { score: number })[] {
    const { map } = sim;
    const streets: (Point & { much: number })[] = [];
    let [x0, z0, x1, z1] = [Infinity, Infinity, 0, 0];
    for (const h of map.houses) [x0, z0, x1, z1] = [Math.min(x0, h.x0), Math.min(z0, h.z0), Math.max(x1, h.x0 + h.w), Math.max(z1, h.z0 + h.h)];
    for (let z = z0; z < z1; z += 4) {
      for (let x = x0; x < x1 + 6; x += 4) {
        const i = map.idx(x, z);
        // (Where there's a road it counts for more.)
        if (!map.house[i] && map.walkable(x, z, 0, ENEMY)) streets.push({ x: x + 0.5, z: z + 0.5, much: map.tiles[i] === Tile.Road ? 1.6 : 1 });
      }
    }
    const spots: (Stand & { score: number })[] = [];
    for (const h of map.houses) {
      const from: Stand[] = h.windows.filter((w) => w.layer > 1).map((w) => ({ x: w.x, z: w.z, layer: w.layer, face: Math.atan2(w.dx, w.dz) }));
      if (h.steps) {
        const [cx, cz] = [h.x0 + h.w / 2, h.z0 + h.h / 2];
        for (let z = h.z0; z < h.z0 + h.h; z++) {
          for (let x = h.x0; x < h.x0 + h.w; x++) {
            // (One step in from the edge.)
            const edge = Math.min(x - h.x0, z - h.z0, h.x0 + h.w - 1 - x, h.z0 + h.h - 1 - z);
            if (edge === 1 && (x + z) % 2 === 0 && map.walkable(x, z, 1, ENEMY)) from.push({ x: x + 0.5, z: z + 0.5, layer: 1, face: Math.atan2(x + 0.5 - cx, z + 0.5 - cz) });
          }
        }
      }
      for (const s of from) {
        // (The higher up, the harder they are to get at.)
        let score = (h.plans.length - 1) * 6;
        for (const p of streets) if (gap(p, s) > 5 && gap(p, s) < 30 && this.line(sim, s, p)) score += p.much;
        spots.push({ ...s, score });
      }
    }
    spots.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);
    this.nests.length = 0;
    for (const { score: _, ...s } of spots) {
      if (this.nests.length >= 24) break;
      if (this.nests.filter((q) => map.house[map.idx(Math.floor(q.x), Math.floor(q.z))] === map.house[map.idx(Math.floor(s.x), Math.floor(s.z))]).length >= 6) continue;
      if (this.nests.every((q) => gap(q, s) > 3 || q.layer !== s.layer)) this.nests.push(s);
    }
    return spots;
  }

  /** Next to a lookout: where the other one keeps an eye on the way up. */
  guard(sim: Sim, nest: Stand): Stand {
    const { map } = sim;
    const h = map.houses[map.house[map.idx(Math.floor(nest.x), Math.floor(nest.z))] - 1];
    const up = nest.layer === 1 ? h.steps : (h.ways.find((w) => w.up?.layer === nest.layer)?.up ?? h.steps);
    let best: Stand = { ...nest };
    let top = -Infinity;
    for (let dz = -6; dz <= 6; dz++) {
      for (let dx = -6; dx <= 6; dx++) {
        const p = { x: nest.x + dx, z: nest.z + dz, layer: nest.layer };
        const [tx, tz] = [Math.floor(p.x), Math.floor(p.z)];
        if (!map.inBounds(tx, tz) || map.house[map.idx(tx, tz)] !== h.id || gap(p, nest) < 1.4 || !map.walkable(tx, tz, nest.layer, ENEMY) || map.doorway(map.idx(tx, tz), nest.layer)) continue;
        const d = up ? gap(p, up) : 5;
        const score = (up && this.line(sim, p, { ...up, layer: nest.layer }) ? 1 : 0) - Math.abs(d - 4.5) * 0.15 + Math.min(1, this.snug(sim, p) * 0.4);
        if (score > top) [best, top] = [{ ...p, face: up ? Math.atan2(up.x - p.x, up.z - p.z) : nest.face }, score];
      }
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
    if (c.bent === 'shoot' && sim.tick >= c.rest && ids.some((i) => u.order[i] === Order.Idle)) return true;
    if (sim.tick < c.sharp) return true;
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
    c.since = c.hot = sim.tick;
    c.shift = sim.tick + sec(sim.rng.range(...this.nerve.shift));
    c.hits++;
    // Both at the same one first: whoever is furthest from the others.
    const alone = [...marks].sort((a, b) => crowd(b) - crowd(a) || a - b)[0];
    c.zone = { x: u.x[alone], z: u.z[alone] };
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
    const at: Stand[] = marks.map((j) => ({ x: u.x[j], z: u.z[j], layer: u.layer[j], face: 0 }));
    for (const s of this.intel) if (s.i >= 0 && !marks.includes(s.i) && sim.tick - s.at < sec(4)) at.push({ x: s.x, z: s.z, layer: s.layer, face: 0 });
    const spots = at.map((p) => ({ p, n: at.filter((q) => gap(p, q) < 2.8 && p.layer === q.layer).length })).filter((q) => q.n >= few);
    for (const { p } of spots.sort((a, b) => b.n - a.n)) {
      if (ids.some((q) => gap({ x: u.x[q], z: u.z[q] }, p) < 4.2)) continue;
      const by = ids.find((i) => grenades.canThrow(i, p.x, p.z, 'frag', p.layer));
      // (Held on to for a moment, so that there's less time to run.)
      if (by !== undefined) return grenades.throwAt(by, p.x, p.z, 'frag', p.layer, sec(0.5));
    }
    return false;
  }
}

/** Can they get away from here in more than one direction? */
function roomy(sim: Sim, p: Point & { layer?: number }): boolean {
  const { map } = sim;
  let n = 0;
  for (let k = 0; k < 8; k++) {
    const [x, z] = [p.x + Math.sin((k * Math.PI) / 4) * 2, p.z + Math.cos((k * Math.PI) / 4) * 2];
    if (map.walkableAt(x, z, 0, ENEMY)) n++;
  }
  return n >= 3;
}
