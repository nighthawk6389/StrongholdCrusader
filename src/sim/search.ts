import { TICK_RATE, TICK_SEC } from './clock';
import { COURT, OUTSIDE, type House } from './map';
import { turnToward, type Sim } from './sim';
import { Order } from './units';
import { UNIT_TYPES } from './unitTypes';

/** So many go through a house together; the rest split off and take other rooms. */
const TEAM = 4;
/** How long they wait at a door for each other, listen, and give a room (ticks). */
const LINE_UP = 5 * TICK_RATE;
const LISTEN = Math.round(0.5 * TICK_RATE);
const IN_ROOM = 5 * TICK_RATE;
/** They leave a room with less than this much of its floor unseen, unless it's the last one. */
const ENOUGH = 0.12;
const THERE = 0.75;

type Way = House['ways'][number];

interface Spot {
  x: number;
  z: number;
  face: number;
  layer: number;
}

/** A doorway, or a flight of stairs, as it is for somebody on the way through it: (dx, dz) points the way they go. */
interface Gate {
  x: number;
  z: number;
  dx: number;
  dz: number;
  /** The room (or `OUTSIDE`, `COURT`) they come from. */
  from: number;
  layer: number;
  /** Where they come out: the same doorway, or the other end of the stairs. */
  out: { x: number; z: number; layer: number };
}

function gate(w: Way, room: number): Gate {
  const k = w.b === room ? 1 : -1;
  const [dx, dz] = [w.dx * k, w.dz * k];
  const from = w.b === room ? w.a : w.b;
  const low = { x: w.x, z: w.z, layer: w.layer };
  if (!w.up) return { ...low, dx, dz, from, out: low };
  return k > 0 ? { ...low, dx, dz, from, out: w.up } : { ...w.up, dx, dz, from, out: low };
}

/** Some of them working their way through a house. */
export interface Sweep {
  owner: number;
  house: number;
  ids: number[];
  /** The room they're in or going into (-1 = still to be decided), the doorway into it (-1 = in there already), and where it leads from. */
  room: number;
  way: number;
  phase: 'think' | 'line' | 'listen' | 'bang' | 'in';
  since: number;
  /** Where each of them is to stand (on which floor), and look. */
  to: Spot[];
}

/**
 * Going through a house by the book: line up at the door, listen, go in, a corner each, and on to the next room.
 * It takes time, it can be heard, and it only finds what somebody actually lays eyes on.
 */
export class Search {
  readonly sweeps: Sweep[] = [];

  constructor(private readonly sim: Sim) {}

  /** Given an order: they leave off what they were doing in there. */
  ordered(ids: readonly number[]): void {
    for (const s of this.sweeps) if (s.ids.some((i) => ids.includes(i))) s.ids = s.ids.filter((i) => !ids.includes(i));
  }

  of(i: number): Sweep | undefined {
    return this.sweeps.find((s) => s.ids.includes(i));
  }

  /** Can soldier i do this now? (Nobody who has been told to stay put, or has somebody to shoot at.) */
  private free(i: number): boolean {
    const { sim } = this;
    const u = sim.units;
    return u.alive[i] === 1 && u.order[i] === Order.Idle && u.layer[i] !== 1 && u.target[i] < 0 && !sim.rooms.dazed[i] && !sim.tactics.hold[i] && !sim.awareness.posts.has(i) && !sim.tied(i) && UNIT_TYPES[u.kind[i]].armed && !UNIT_TYPES[u.kind[i]].vehicle && !UNIT_TYPES[u.kind[i]].fly && !sim.grenades.dodging(i);
  }

  /** The room of house h that (x, z) is in, or whichever is nearest. */
  private roomAt(h: House, x: number, z: number, layer: number): number {
    let best = 0;
    let d = Infinity;
    for (const f of h.floor) {
      const r = Math.abs(f.x - x) + Math.abs(f.z - z) + (f.layer === layer ? 0 : 100);
      if (r < d) [best, d] = [f.room, r];
    }
    return best;
  }

  /** The way to the nearest room that wants looking at: which one, and the doorway into it. */
  private next(h: House, from: number, wanted: (room: number) => boolean): { room: number; way: number } | null {
    if (wanted(from)) return { room: from, way: -1 };
    const seen = new Set([from]);
    const queue: number[] = [from];
    for (const r of queue) {
      for (let k = 0; k < h.ways.length; k++) {
        const w = h.ways[k];
        const to = w.a === r ? w.b : w.b === r ? w.a : null;
        if (to === null || to === OUTSIDE || seen.has(to)) continue;
        seen.add(to);
        if (to !== COURT && wanted(to)) return { room: to, way: k };
        queue.push(to);
      }
    }
    return null;
  }

  private send(i: number, { x, z, layer }: Spot): void {
    const u = this.sim.units;
    if (u.layer[i] === layer && Math.hypot(u.x[i] - x, u.z[i] - z) < 0.35) return;
    if (this.sim.setDestination(i, x, z, layer)) u.order[i] = Order.Move;
  }

  /** Beside the door, not in front of it. */
  private lineUp(s: Sweep, h: House, w: Way): void {
    const { map, units: u } = this.sim;
    const g = gate(w, s.room);
    const { dx, dz, from, layer } = g;
    const spots: { x: number; z: number; score: number }[] = [];
    for (let a = -3; a <= 3; a++) {
      for (let b = 1; b <= 4; b++) {
        const [x, z] = [g.x - dx * b + dz * a, g.z - dz * b + dx * a];
        if (!map.walkableAt(x, z, layer, s.owner) || map.doorway(map.idx(Math.floor(x), Math.floor(z)), layer)) continue;
        if (from >= 0 ? this.roomOf(h, x, z, layer) !== from : map.plot(x, z) !== h.id || map.indoors(x, z)) continue;
        spots.push({ x, z, score: b + Math.abs(a) * 0.6 + (a === 0 ? 2.5 : 0) });
      }
    }
    spots.sort((p, q) => p.score - q.score || p.x - q.x || p.z - q.z);
    s.ids.sort((p, q) => Math.hypot(u.x[p] - g.x, u.z[p] - g.z) - Math.hypot(u.x[q] - g.x, u.z[q] - g.z) || p - q);
    s.to = s.ids.map((i, n) => {
      const p = spots[Math.min(n, spots.length - 1)] ?? { x: u.x[i], z: u.z[i] };
      // The last one looks the other way.
      return { x: p.x, z: p.z, face: n === 3 ? Math.atan2(-dx, -dz) : Math.atan2(g.x - p.x, g.z - p.z), layer };
    });
    s.ids.forEach((i, n) => this.send(i, s.to[n]));
  }

  private roomOf(h: House, x: number, z: number, layer: number): number {
    return h.floor.find((f) => f.layer === layer && Math.abs(f.x - x) < 0.5 && Math.abs(f.z - z) < 0.5)?.room ?? -3;
  }

  /** In: a corner each, the first two along the wall to either side of the door. */
  private goIn(s: Sweep, h: House, w: Way): void {
    const { dx, dz, out } = gate(w, s.room);
    const floor = h.floor.filter((f) => f.room === s.room);
    const mid = h.rooms[s.room];
    const taken: { x: number; z: number }[] = [];
    s.to = s.ids.map((_, n) => {
      let best = floor[0];
      let top = -Infinity;
      for (const f of floor) {
        const deep = (f.x - out.x) * dx + (f.z - out.z) * dz;
        const side = (f.x - out.x) * dz - (f.z - out.z) * dx;
        const near = Math.min(3, ...taken.map((t) => Math.hypot(t.x - f.x, t.z - f.z)));
        // First left, second right, third further in, the last just inside the door.
        const score = n < 2 ? (n ? side : -side) * 1 - Math.abs(deep - 1.5) * 0.7 - Math.max(0, Math.abs(side) - 4) * 1.6 : n === 2 ? -Math.abs(deep - 3) - Math.abs(side) * 0.3 : -Math.abs(deep - 1) - Math.abs(Math.abs(side) - 1) * 0.6;
        if (near < 0.9) continue;
        if (score + near * 0.25 > top) [best, top] = [f, score + near * 0.25];
      }
      taken.push(best);
      return { x: best.x, z: best.z, face: Math.atan2(mid.x - best.x || dx, mid.z - best.z || dz), layer: mid.layer };
    });
    s.ids.forEach((i, n) => this.send(i, s.to[n]));
  }

  /** The bits of floor in here nobody has looked at yet. */
  private lookInto(s: Sweep, h: House, seen: readonly number[]): void {
    const { units: u } = this.sim;
    const left = h.floor.filter((f, k) => f.room === s.room && !seen[k]);
    const { map } = this.sim;
    const { layer } = h.rooms[s.room];
    const high = (f: { x: number; z: number }): number => map.heightAt(f.x, f.z) + (layer ? map.floorAt(layer, map.idx(Math.floor(f.x), Math.floor(f.z))) : 0);
    const taken: { x: number; z: number }[] = [];
    s.to = s.ids.map((i, n) => {
      const mark = left.length ? left[(n * Math.max(1, Math.floor(left.length / 2))) % left.length] : h.rooms[s.room];
      if (n > 1) return { x: u.x[i], z: u.z[i], face: Math.atan2(mark.x - u.x[i], mark.z - u.z[i]), layer: u.layer[i] };
      // Somewhere from where it can be seen, not too close.
      let best = { x: u.x[i], z: u.z[i] };
      let top = Infinity;
      for (const f of h.floor) {
        if (f.room !== s.room || taken.some((t) => Math.hypot(t.x - f.x, t.z - f.z) < 0.9)) continue;
        const d = Math.hypot(f.x - mark.x, f.z - mark.z);
        if (d > 6 || !map.clearLine(f.x, high(f) + 0.8, f.z, mark.x, high(mark) + 0.45, mark.z)) continue;
        const score = Math.hypot(f.x - u.x[i], f.z - u.z[i]) + Math.abs(d - 2.5) * 0.4;
        if (score < top) [best, top] = [f, score];
      }
      taken.push(best);
      return { x: best.x, z: best.z, face: Math.atan2(mark.x - best.x, mark.z - best.z), layer };
    });
    s.ids.forEach((i, n) => this.send(i, s.to[n]));
  }

  private there(s: Sweep, n: number): boolean {
    const u = this.sim.units;
    return s.ids.slice(0, n).every((i, k) => (u.layer[i] === s.to[k].layer && Math.hypot(u.x[i] - s.to[k].x, u.z[i] - s.to[k].z) < THERE) || u.order[i] === Order.Idle);
  }

  private step(s: Sweep): void {
    const { sim } = this;
    const { map, tick, units: u } = sim;
    const h = map.houses[s.house - 1];
    const known = sim.rooms.knows(s.owner, s.house);
    if (!known) return;
    const unseen = (r: number): number => {
      let [n, all] = [0, 0];
      h.floor.forEach((f, k) => {
        if (f.room !== r) return;
        all++;
        if (!known.seen[k]) n++;
      });
      return n / Math.max(1, all);
    };
    const go = (phase: Sweep['phase']): void => {
      s.phase = phase;
      s.since = tick;
    };
    const w = s.way >= 0 ? h.ways[s.way] : null;
    switch (s.phase) {
      case 'think': {
        const at = this.roomAt(h, u.x[s.ids[0]], u.z[s.ids[0]], u.layer[s.ids[0]]);
        const others = this.sweeps.filter((o) => o !== s && o.owner === s.owner && o.house === s.house).map((o) => o.room);
        const to = this.next(h, at, (r) => unseen(r) > ENOUGH && !others.includes(r)) ?? this.next(h, at, (r) => unseen(r) > 0 && !others.includes(r));
        if (!to) {
          s.ids = [];
          return;
        }
        s.room = to.room;
        s.way = to.way;
        if (to.way < 0) {
          this.lookInto(s, h, known.seen);
          go('in');
        } else {
          this.lineUp(s, h, h.ways[to.way]);
          go('line');
        }
        return;
      }
      case 'line':
        if (this.there(s, Math.min(2, s.ids.length)) || tick - s.since > LINE_UP) go('listen');
        return;
      case 'listen': {
        if (tick - s.since < LISTEN) return;
        // Somebody in there? Heard, or seen a moment ago: then a flashbang goes first.
        const mid = h.rooms[s.room];
        const about = sim.ears.inside(s.owner, s.house, mid.x, mid.z, Math.max(mid.w, mid.h) / 2 + 1, mid.layer) || this.seenIn(s.owner, h, s.room);
        const by = s.ids.find((i) => sim.grenades.flash[i] > 0);
        if (about && by !== undefined && w) {
          const g = gate(w, s.room);
          if (!w.up) {
            map.openDoor(map.idx(Math.floor(w.x), Math.floor(w.z)), w.layer);
            sim.emit({ type: 'door', x: w.x, z: w.z, layer: w.layer });
          }
          const far = w.up ? 1 : 2;
          if (sim.grenades.throwAt(by, g.out.x + g.dx * far, g.out.z + g.dz * far, 'flash', g.out.layer)) return go('bang');
        }
        if (w) this.goIn(s, h, w);
        return go('in');
      }
      case 'bang':
        if (tick - s.since < 1.4 * TICK_RATE) return;
        if (w) this.goIn(s, h, w);
        return go('in');
      case 'in': {
        const gone = unseen(s.room) <= ENOUGH;
        if (gone && (s.way < 0 || this.there(s, Math.min(2, s.ids.length)))) return go('think');
        if (this.there(s, s.ids.length) && tick - s.since > 0.9 * TICK_RATE) {
          if (tick - s.since > IN_ROOM * 2) {
            // (Something in there can't be looked at: behind a cupboard, say. Good enough.)
            h.floor.forEach((f, k) => {
              if (f.room === s.room) known.seen[k] = 1;
            });
            return go('think');
          }
          this.lookInto(s, h, known.seen);
          s.way = -1;
        } else if (tick - s.since > IN_ROOM) go('think');
      }
    }
  }

  private seenIn(owner: number, h: House, room: number): boolean {
    const { units: u, vision, map } = this.sim;
    for (let j = 0; j < u.count; j++) if (u.alive[j] && u.owner[j] !== owner && vision.isSeen(owner, j) && map.indoors(u.x[j], u.z[j], u.layer[j]) === h.id && this.roomOf(h, Math.floor(u.x[j]) + 0.5, Math.floor(u.z[j]) + 0.5, u.layer[j]) === room) return true;
    return false;
  }

  update(): void {
    const { sim } = this;
    const { map, tick, units: u } = sim;
    if (!map.houses.length) return;
    // Looking where they're meant to, slowly from side to side.
    for (const s of this.sweeps) {
      s.ids.forEach((i, n) => {
        if (u.order[i] !== Order.Idle || u.target[i] >= 0 || !s.to[n]) return;
        const swing = s.phase === 'in' ? Math.sin(((tick + i * 9) * TICK_SEC * Math.PI) / 1.5) * 1.1 : 0;
        u.heading[i] = turnToward(u.heading[i], s.to[n].face + swing, 6 * TICK_SEC);
      });
    }
    if (tick % 5 !== 1) return;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || sim.rooms.brains.has(u.owner[i]) || !this.free(i) || this.of(i)) continue;
      const id = map.indoors(u.x[i], u.z[i], u.layer[i]);
      if (!id || sim.rooms.cleared(u.owner[i], id) || !sim.rooms.knows(u.owner[i], id)) continue;
      const near = this.sweeps.find((s) => s.owner === u.owner[i] && s.house === id && s.ids.length > 0 && s.ids.length < TEAM && s.phase !== 'in');
      if (near) {
        near.ids.push(i);
        near.to.push({ x: u.x[i], z: u.z[i], face: u.heading[i], layer: u.layer[i] });
      } else this.sweeps.push({ owner: u.owner[i], house: id, ids: [i], room: -1, way: -1, phase: 'think', since: tick, to: [{ x: u.x[i], z: u.z[i], face: u.heading[i], layer: u.layer[i] }] });
    }
    for (let k = this.sweeps.length - 1; k >= 0; k--) {
      const s = this.sweeps[k];
      // Whoever is down, called away, or has a fight on their hands is out of it.
      const keep = s.ids.map((i) => u.alive[i] === 1 && (u.order[i] === Order.Idle || u.order[i] === Order.Move) && map.plot(u.x[i], u.z[i]) === s.house && !sim.grenades.dodging(i));
      if (keep.includes(false)) {
        s.to = s.to.filter((_, n) => keep[n]);
        s.ids = s.ids.filter((_, n) => keep[n]);
      }
      if (!s.ids.length || sim.rooms.cleared(s.owner, s.house)) {
        this.sweeps.splice(k, 1);
        continue;
      }
      // (A fight comes first.)
      if (s.ids.some((i) => u.target[i] >= 0)) continue;
      this.step(s);
    }
  }

  hash(mix: (v: number) => void): void {
    for (const s of this.sweeps) mix(s.house * 256 + s.room * 16 + s.ids.length);
  }
}
