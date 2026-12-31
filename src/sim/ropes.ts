import { TICK_RATE, TICK_SEC } from './clock';
import { DIR_X, DIR_Z } from './flowfield';
import type { Sim } from './sim';
import { Act, MAX_UNITS, Order, Posture } from './units';
import { UNIT_TYPES } from './unitTypes';

/**
 * Grapnels and ropes. Special forces throw a hook over the edge of a wall, climb it hand over hand and roll over the
 * top; from above they fix the rope and slide down. A rope stays up for a while after the last person used it, and
 * anyone on foot can climb one that's already there. The other side can find it: whoever notices a strange rope raises
 * the alarm, and anyone who gets to it cuts it.
 */

export interface Rope {
  id: number;
  owner: number;
  /** The tile at the foot of the wall, the tile up top, and the direction from the first to the second. */
  ground: number;
  deck: number;
  dir: number;
  /** Where it hangs against the wall, and how high the edge is. */
  x: number;
  z: number;
  top: number;
  /** Tick it was thrown and from how far out; tick the hook holds; tick it's taken in unless somebody uses it. */
  thrown: number;
  fromX: number;
  fromZ: number;
  ready: number;
  until: number;
  /** An enemy has seen it; seconds somebody has been cutting at it. */
  noticed: boolean;
  cut: number;
}

/** What the Use key would do with a wall or an edge right now. */
export type RopeOffer = 'throw' | 'climb' | 'fix' | 'down';

const THROW_TICKS = Math.round(1.15 * TICK_RATE);
const FIX_TICKS = Math.round(0.7 * TICK_RATE);
const STAY_TICKS = 40 * TICK_RATE;
/** Height climbed per second, let down on the rope, and sliding down in a hurry. */
const UP = 0.8;
const DOWN = 1.35;
const SLIDE = 2.6;
/** Seconds to get over the edge. */
const OVER_SEC = 0.6;
/** The edge is in reach of the hands this far below it. */
const REACH = 0.62;
/** How far out from the wall somebody on the rope hangs, and how far in they stand when they're up. */
const OUT = 0.24;
const IN = 0.5;
/** Room between two people on a rope. */
const ROOM = 0.8;
const CUT_SEC = 1.6;
/** Pushing against a wall or an edge this long counts as asking to climb it. */
const PUSH_SEC = 0.55;

export class Ropes {
  /** How long a rope hangs there after the last one used it. */
  stay = STAY_TICKS;
  /** Rope each soldier is on (0 = none), how far up, how far over the edge (0..1), and which way they're going. */
  readonly on = new Int32Array(MAX_UNITS);
  readonly h = new Float32Array(MAX_UNITS);
  readonly over = new Float32Array(MAX_UNITS);
  readonly way = new Int8Array(MAX_UNITS);
  /** Busy throwing or fixing a rope until this tick, and the rope to get on when that's done. */
  readonly throwing = new Int32Array(MAX_UNITS);
  private readonly want = new Int32Array(MAX_UNITS);
  /** Direct control: which way they want to go (-1..1), whether they're letting go, and time spent pushing at a wall. */
  private readonly wish = new Float32Array(MAX_UNITS);
  private readonly slide = new Uint8Array(MAX_UNITS);
  private readonly held = new Uint8Array(MAX_UNITS);
  private readonly push = new Float32Array(MAX_UNITS);
  /** Ticks spent waiting for a turn. */
  private readonly waited = new Uint16Array(MAX_UNITS);
  private nextId = 1;

  constructor(private readonly sim: Sim) {}

  get list(): Rope[] {
    return this.sim.map.ropes;
  }

  onSpawn(i: number): void {
    if (i < 0) return;
    this.on[i] = this.throwing[i] = this.want[i] = this.waited[i] = this.held[i] = this.slide[i] = 0;
    this.push[i] = this.wish[i] = this.over[i] = this.h[i] = 0;
  }

  /** On a rope, or busy with one: nothing else gets done. */
  busy(i: number): boolean {
    return this.on[i] > 0 || this.throwing[i] > this.sim.tick;
  }

  byId(id: number): Rope | undefined {
    return this.list.find((r) => r.id === id);
  }

  // ------------------------------------------------------------------ finding and fixing

  /** The rope over this edge, if there is one. */
  private at(owner: number, ground: number, deck: number): Rope | undefined {
    return this.list.find((r) => r.owner === owner && r.ground === ground && r.deck === deck);
  }

  private riders(r: Rope): number {
    const u = this.sim.units;
    let n = 0;
    for (let i = 0; i < u.count; i++) if (this.on[i] === r.id) n++;
    return n;
  }

  private standable(ground: number, deck: number, owner: number): boolean {
    const { map } = this.sim;
    const w = map.width;
    return map.walkable(deck % w, Math.floor(deck / w), 1, owner) && map.walkable(ground % w, Math.floor(ground / w), 0, owner);
  }

  /** Throw a hook up from the foot of the wall, or fix a rope at the edge. */
  private fix(i: number, ground: number, deck: number, dir: number): Rope {
    const { sim } = this;
    const u = sim.units;
    const { map, tick } = sim;
    const w = map.width;
    // It hangs in front of whoever put it up.
    const [gx, gz] = [ground % w, Math.floor(ground / w)];
    const [dx, dz] = [DIR_X[dir], DIR_Z[dir]];
    const side = (v: number, t: number): number => t + Math.min(0.72, Math.max(0.28, v - t));
    const up = u.layer[i] === 0;
    const r: Rope = {
      id: this.nextId++,
      owner: u.owner[i],
      ground,
      deck,
      dir,
      x: dx ? gx + 0.5 + dx * 0.5 : side(u.x[i], gx),
      z: dz ? gz + 0.5 + dz * 0.5 : side(u.z[i], gz),
      top: map.deckH[deck],
      thrown: tick,
      fromX: u.x[i],
      fromZ: u.z[i],
      ready: tick + (up ? THROW_TICKS : FIX_TICKS),
      until: 0,
      noticed: false,
      cut: 0,
    };
    r.until = r.ready + this.stay;
    this.list.push(r);
    map.version++;
    this.throwing[i] = r.ready;
    this.want[i] = r.id;
    this.waited[i] = 0;
    u.vx[i] = u.vz[i] = 0;
    u.heading[i] = Math.atan2(up ? dx : -dx, up ? dz : -dz);
    if (up) {
      u.act[i] = Act.Throw;
      u.actTick[i] = tick;
    }
    sim.emit({ type: 'rope', what: up ? 'throw' : 'fix', owner: r.owner, x: r.x, z: r.z });
    return r;
  }

  private remove(r: Rope, what: 'in' | 'cut'): void {
    const u = this.sim.units;
    const k = this.list.indexOf(r);
    if (k < 0) return;
    this.list.splice(k, 1);
    this.sim.map.version++;
    this.sim.emit({ type: 'rope', what, owner: r.owner, x: r.x, z: r.z });
    for (let i = 0; i < u.count; i++) {
      if (this.want[i] === r.id) this.want[i] = this.throwing[i] = 0;
      if (this.on[i] === r.id) this.fall(i, r);
    }
  }

  private fall(i: number, r: Rope): void {
    const u = this.sim.units;
    const h = u.elev[i];
    this.on[i] = 0;
    u.layer[i] = 0;
    u.x[i] = r.x - DIR_X[r.dir] * 0.4;
    u.z[i] = r.z - DIR_Z[r.dir] * 0.4;
    if (u.alive[i] && h > 0.5) this.sim.combat.damageUnit(i, h * 22, -1, true);
  }

  // ------------------------------------------------------------------ on the way somewhere (navigate)

  /** Soldier i's path leads over the edge between their tile and the next one in direction `d`. */
  via(i: number, tx: number, tz: number, d: number): void {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    const here = map.idx(tx, tz);
    const next = map.idx(tx + DIR_X[d], tz + DIR_Z[d]);
    const up = u.layer[i] === 0;
    const [ground, deck, dir] = up ? [here, next, d] : [next, here, (d + 4) % 8];
    u.navBestTick[i] = sim.tick;
    const climber = UNIT_TYPES[u.kind[i]].climber;
    let r = this.at(u.owner[i], ground, deck);
    // Somebody's rope a few steps along the wall is quicker than throwing another, unless there's a crowd at it.
    if (climber && !r && this.waited[i] < 60) r = this.handy(i, up, dir);
    if (!r) {
      if (climber) this.fix(i, ground, deck, dir);
      return;
    }
    const turn = this.free(r, up);
    if (this.walkUp(i, r, up, turn ? 0.3 : 1.3) && turn && sim.tick >= r.ready) {
      this.board(i, r, up);
      return;
    }
    this.waited[i]++;
    r.until = Math.max(r.until, sim.tick + 5 * TICK_RATE);
  }

  /** Walk to the end of the rope; true once within `near` of it. */
  private walkUp(i: number, r: Rope, up: boolean, near = 0.3): boolean {
    const u = this.sim.units;
    const s = up ? -0.4 : 0.4;
    const dx = r.x + DIR_X[r.dir] * s - u.x[i];
    const dz = r.z + DIR_Z[r.dir] * s - u.z[i];
    const d = Math.hypot(dx, dz);
    const v = d > near ? UNIT_TYPES[u.kind[i]].speed * 0.8 : 0;
    u.vx[i] = (dx / (d || 1)) * v;
    u.vz[i] = (dz / (d || 1)) * v;
    if (!v) return true;
    this.sim.moveWithCollision(i, u.vx[i] * TICK_SEC, u.vz[i] * TICK_SEC);
    u.heading[i] = Math.atan2(dx, dz);
    return false;
  }

  private handy(i: number, up: boolean, dir: number): Rope | undefined {
    const u = this.sim.units;
    const { map } = this.sim;
    let best: Rope | undefined;
    let bestD = 3.2;
    for (const r of this.list) {
      if (r.owner !== u.owner[i] || r.dir !== dir) continue;
      const s = up ? -0.4 : 0.4;
      const [x, z] = [r.x + DIR_X[r.dir] * s, r.z + DIR_Z[r.dir] * s];
      const d = Math.hypot(x - u.x[i], z - u.z[i]);
      if (d < bestD && map.segmentClearOn(u.x[i], u.z[i], x, z, up ? 0.2 : 0, u.layer[i], u.owner[i])) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  /** Room to get on at the bottom (or the top), and nobody coming the other way? */
  private free(r: Rope, up: boolean): boolean {
    const u = this.sim.units;
    const end = r.top - REACH;
    for (let i = 0; i < u.count; i++) {
      if (this.on[i] !== r.id) continue;
      if (this.way[i] !== (up ? 1 : -1)) return false;
      if (up ? this.h[i] < ROOM && this.over[i] === 0 : this.over[i] > 0 || this.h[i] > end - ROOM) return false;
    }
    return true;
  }

  private board(i: number, r: Rope, up: boolean): void {
    const u = this.sim.units;
    this.on[i] = r.id;
    this.want[i] = this.throwing[i] = 0;
    this.way[i] = up ? 1 : -1;
    this.h[i] = up ? 0 : r.top - REACH;
    this.over[i] = up ? 0 : 1;
    this.held[i] = 1;
    this.wish[i] = 0;
    this.slide[i] = 0;
    this.push[i] = 0;
    this.waited[i] = 0;
    this.sim.tactics.standUp(i);
    u.plantTimer[i] = 0;
    this.advance(i);
  }

  // ------------------------------------------------------------------ under direct control

  /** The edge soldier i is facing, if it could be climbed. */
  private edge(i: number): { ground: number; deck: number; dir: number; rope?: Rope } | null {
    const u = this.sim.units;
    const { map } = this.sim;
    const t = UNIT_TYPES[u.kind[i]];
    if (t.fly || t.vehicle || u.layer[i] > 1 || this.busy(i)) return null;
    const [tx, tz] = [Math.floor(u.x[i]), Math.floor(u.z[i])];
    if (!map.inBounds(tx, tz)) return null;
    const here = map.idx(tx, tz);
    const up = u.layer[i] === 0;
    let best: { ground: number; deck: number; dir: number; rope?: Rope } | null = null;
    let most = 0.55;
    for (let d = 0; d < 8; d += 2) {
      const facing = Math.sin(u.heading[i]) * DIR_X[d] + Math.cos(u.heading[i]) * DIR_Z[d];
      // Close enough to touch it.
      const gap = DIR_X[d] ? (DIR_X[d] > 0 ? tx + 1 - u.x[i] : u.x[i] - tx) : DIR_Z[d] > 0 ? tz + 1 - u.z[i] : u.z[i] - tz;
      if (facing < most || gap > 0.75 || !map.inBounds(tx + DIR_X[d], tz + DIR_Z[d])) continue;
      const next = map.idx(tx + DIR_X[d], tz + DIR_Z[d]);
      const [ground, deck, dir] = up ? [here, next, d] : [next, here, (d + 4) % 8];
      if (up ? map.deck[here] || !map.deck[next] || map.stairs[next] : map.deck[next]) continue;
      // (Nor right up the side of a tall house, or from inside one.)
      if (!this.standable(ground, deck, u.owner[i]) || map.tall[deck] > 2 || map.tall[ground]) continue;
      const rope = this.at(u.owner[i], ground, deck);
      if (!rope && !t.climber) continue;
      best = { ground, deck, dir, rope };
      most = facing;
    }
    return best;
  }

  /** What the Use key would do here. */
  offer(i: number): RopeOffer | null {
    const e = this.edge(i);
    if (!e) return null;
    const up = this.sim.units.layer[i] === 0;
    return e.rope ? (up ? 'climb' : 'down') : up ? 'throw' : 'fix';
  }

  /** Use key: put up a rope here, or take the one that's there. */
  use(i: number): boolean {
    if (this.on[i]) {
      this.slide[i] = 1;
      return true;
    }
    const e = this.edge(i);
    if (!e) return false;
    if (!e.rope) this.fix(i, e.ground, e.deck, e.dir);
    else {
      this.want[i] = e.rope.id;
      this.throwing[i] = Math.max(this.sim.tick + 1, e.rope.ready);
    }
    return true;
  }

  /** Walking into a wall and keeping at it comes to the same thing. */
  pushing(i: number, blocked: boolean): void {
    if (!blocked || !this.edge(i)) this.push[i] = 0;
    else if ((this.push[i] += TICK_SEC) > PUSH_SEC) {
      this.push[i] = 0;
      this.use(i);
    }
  }

  /** Direct control: `fwd` > 0 climbs, < 0 goes down. */
  steer(i: number, fwd: number): void {
    // Still holding the key that got them onto the rope: keep going that way until they let go of it.
    if (Math.abs(fwd) < 0.2) this.held[i] = 0;
    this.wish[i] = this.held[i] && fwd > 0 ? this.way[i] : fwd;
  }

  // ------------------------------------------------------------------ every tick

  /** One tick on the rope, or of getting it up there. */
  advance(i: number): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    u.posture[i] = Posture.Stand;
    u.navBestTick[i] = tick;
    if (!this.on[i]) return;
    u.vx[i] = u.vz[i] = 0;
    const r = this.byId(this.on[i]);
    if (!r) {
      this.on[i] = 0;
      return;
    }
    r.until = tick + this.stay;
    const control = u.order[i] === Order.Control;
    let v = control ? this.wish[i] : this.way[i];
    if (Math.abs(v) < 0.2) v = 0;
    if (this.slide[i]) v = -1;
    if (v !== 0) this.way[i] = v > 0 ? 1 : -1;
    const end = Math.max(0.05, r.top - REACH);
    if (this.over[i] > 0 || (this.h[i] >= end - 1e-3 && v > 0)) {
      // At the edge: nobody stops halfway over it.
      this.over[i] += ((v || this.way[i]) > 0 ? 1 : -1) * (TICK_SEC / OVER_SEC);
      if (this.over[i] >= 1) {
        if (this.way[i] > 0) return this.off(i, r, true);
        this.over[i] = 1;
      } else if (this.over[i] < 0) this.over[i] = 0;
    } else if (v !== 0) {
      const next = this.h[i] + Math.sign(v) * Math.min(1, Math.abs(v)) * (v > 0 ? UP : this.slide[i] ? SLIDE : DOWN) * TICK_SEC;
      if (this.room(i, r, next)) this.h[i] = Math.min(end, next);
      if (next <= 0) return this.off(i, r, false);
    }
    const k = this.over[i];
    const e = k * k * (3 - 2 * k);
    // Up over the edge first, then in.
    const inward = -OUT + (OUT + IN) * Math.max(0, (e - 0.35) / 0.65);
    u.x[i] += (r.x + DIR_X[r.dir] * inward - u.x[i]) * 0.6;
    u.z[i] += (r.z + DIR_Z[r.dir] * inward - u.z[i]) * 0.6;
    u.elev[i] = Math.max(0, this.h[i] + (r.top - this.h[i]) * Math.min(1, e * 1.4));
    u.heading[i] = Math.atan2(DIR_X[r.dir], DIR_Z[r.dir]);
  }

  private room(i: number, r: Rope, h: number): boolean {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) {
      if (j === i || this.on[j] !== r.id) continue;
      const d = this.h[j] + this.over[j] * REACH - h;
      if (Math.abs(d) < ROOM * 0.9 && Math.sign(d) === this.way[i]) return false;
    }
    return true;
  }

  private off(i: number, r: Rope, up: boolean): void {
    const u = this.sim.units;
    this.on[i] = this.slide[i] = 0;
    this.over[i] = 0;
    u.layer[i] = up ? 1 : 0;
    const s = up ? IN : -0.4;
    u.x[i] = r.x + DIR_X[r.dir] * s;
    u.z[i] = r.z + DIR_Z[r.dir] * s;
    u.elev[i] = up ? r.top : 0;
    // From here the way on is worked out afresh.
    u.navBest[i] = Infinity;
    u.repath[i] = 0;
    u.stuck[i] = 0;
  }

  update(): void {
    const { sim } = this;
    const { map, tick } = sim;
    const u = sim.units;
    if (this.list.length === 0) return;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) this.on[i] = this.want[i] = 0;
      else if (this.want[i] && this.throwing[i] <= tick) {
        // It's up: straight to it and onto it.
        const r = this.byId(this.want[i]);
        const up = u.layer[i] === 0;
        if (!r) this.want[i] = 0;
        else if (this.walkUp(i, r, up)) {
          this.throwing[i] = tick + 1;
          if (this.free(r, up)) this.board(i, r, up);
          else if (u.order[i] !== Order.Control || ++this.waited[i] > 60) this.want[i] = this.throwing[i] = 0;
        } else this.throwing[i] = tick + 1;
      }
    }
    for (const r of [...this.list]) {
      if (!map.deck[r.deck] || !this.standable(r.ground, r.deck, r.owner)) this.remove(r, 'cut');
      else if (tick >= r.until && this.riders(r) === 0) this.remove(r, 'in');
      else if (tick === r.ready && r.fromX !== r.x) sim.awareness.noise(r.owner, r.x, r.z, 4.5);
      else if (tick > r.ready && (tick + r.id) % 5 === 0) this.found(r);
    }
  }

  /** Does the other side notice the rope, and is anyone near enough to cut it? */
  private found(r: Rope): void {
    const { sim } = this;
    const u = sim.units;
    const reach = 3 + 5 * sim.vision.lightAt(r.x, r.z);
    let cutting = false;
    for (let i = 0; i < u.count; i++) {
      const t = UNIT_TYPES[u.kind[i]];
      if (!u.alive[i] || u.owner[i] === r.owner || !t.armed || t.fly || t.vehicle || this.busy(i)) continue;
      const d = Math.hypot(u.x[i] - r.x, u.z[i] - r.z);
      if (d > reach) continue;
      if (!r.noticed && sim.vision.lookingAt(i, r.x, r.z)) {
        r.noticed = true;
        sim.awareness.foundRope(i, r.x, r.z);
      }
      if (d < 1.4 && u.suppressed[i] <= 0) cutting = true;
    }
    r.cut = cutting ? r.cut + 5 * TICK_SEC : 0;
    if (r.cut >= CUT_SEC) this.remove(r, 'cut');
  }

  hash(mix: (v: number) => void): void {
    const u = this.sim.units;
    for (const r of this.list) mix(r.id * 64 + r.dir);
    for (let i = 0; i < u.count; i++) if (this.on[i]) mix(i * 4096 + Math.round((this.h[i] + this.over[i]) * 100));
  }
}
