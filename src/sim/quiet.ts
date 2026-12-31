import { TICK_RATE } from './clock';
import { CLIMB_DOWN_COST, CLIMB_UP_COST, DIR_X, DIR_Z } from './flowfield';
import type { Sim } from './sim';
import { UNIT_TYPES } from './unitTypes';
import { Order } from './units';
import { scent, type Sensor, type Watcher } from './vision';

/**
 * How special forces get about near the enemy when they're sent from above: round behind people's backs and out of the
 * light rather than straight across, over a wall where nobody is looking, and waiting a moment for somebody to turn
 * round if that's what it takes. They only allow for what their side can see; anybody else is a nasty surprise.
 */

interface Trip {
  x: number;
  z: number;
  layer: number;
  /** Where to step, one after the other (layer * tiles on the map + tile), and how far along they are. */
  path: number[];
  at: number;
  /** The step they've been told to walk to. */
  to: number;
  planned: number;
  /** Standing still since this tick to let somebody look away (0 = not), and how long they've spent on that altogether. */
  since: number;
  waited: number;
  /** Down low: somebody could notice them hereabouts. */
  low: boolean;
}

/** A second of being looked at is as bad as walking this many tiles further. */
const FEAR = 26;
/** Indoors, up from the street, they're seen this much less than in it. */
const UPSTAIRS = 0.35;
/** Allow for people turning their heads a bit. */
const GLANCE = 0.35;
/** How much of the danger next door counts as well. */
const MARGIN = 0.6;
/** Work out the way again this often: with somebody about, and with nobody near. */
const AGAIN = 1.6 * TICK_RATE;
const AGAIN_CLEAR = 6 * TICK_RATE;
/** How far ahead they look before going on, what counts as being watched there, and how long they'll wait for it to pass. */
const AHEAD = 4;
const LOW = 16;
const HOT = 0.35;
const COOL = 0.12;
const WAIT_ONCE = 5 * TICK_RATE;
const WAIT_ALL = 22 * TICK_RATE;
/** How long a picture of where it's dangerous stays good (everybody on the same side shares one). */
const FRESH = 0.8 * TICK_RATE;
/** Straight for it when in doubt: a little less than the very best way, found a good deal sooner. */
const EAGER = 1.15;
/** Steps to walk before being given the next few. */
const STRIDE = 3;
/** Give up looking for a better way after this many places. From the first number on, any way that gets there will do more and more. */
const KEEN_LOOKED = 5_000;
const MAX_LOOKED = 22_000;
/** How far off somebody who was last seen somewhere is still reckoned with (tiles). */
const VIEW = 18;
const SQRT2 = Math.SQRT2;

// Scratch paper, shared and wiped before each use.
let cost = new Float32Array(0);
let from = new Int32Array(0);
let mark = new Int32Array(0);
let shut = new Int32Array(0);
let stamp = 0;
const heap: number[] = [];
const heapF: number[] = [];

function push(node: number, f: number): void {
  let k = heap.length;
  heap.push(node);
  heapF.push(f);
  while (k > 0) {
    const p = (k - 1) >> 1;
    if (heapF[p] <= f) break;
    heap[k] = heap[p];
    heapF[k] = heapF[p];
    k = p;
  }
  heap[k] = node;
  heapF[k] = f;
}

function pop(): number {
  const top = heap[0];
  const node = heap.pop()!;
  const f = heapF.pop()!;
  const n = heap.length;
  if (n) {
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= n) break;
      if (c + 1 < n && heapF[c + 1] < heapF[c]) c++;
      if (heapF[c] >= f) break;
      heap[k] = heap[c];
      heapF[k] = heapF[c];
      k = c;
    }
    heap[k] = node;
    heapF[k] = f;
  }
  return top;
}

export class Quiet {
  private readonly trips = new Map<number, Trip>();
  /** For each side with somebody out: how closely each tile is watched (with a tile to spare all round), and when that was. */
  private readonly pictures = new Map<number, { at: number; danger: Float32Array }>();
  /** Places a side means to keep out of sight of: somebody was about there a moment ago (`n`: how much that matters). */
  readonly wary = new Map<number, { x: number; z: number; n: number }[]>();
  /** What can be seen from a place: tiles, and how close they are (1 = right there, 0 = as far as it goes). */
  private readonly views = new Map<number, [number, number][]>();
  /** Only one way is worked out per tick; whoever comes second waits a moment. */
  private busy = -1;

  constructor(private readonly sim: Sim) {}

  onSpawn(i: number): void {
    this.trips.delete(i);
  }

  ordered(ids: readonly number[]): void {
    for (const i of ids) this.trips.delete(i);
  }

  /** On a quiet way somewhere (perhaps standing still for a moment)? */
  under(i: number): boolean {
    return this.trips.has(i);
  }

  /** Close enough to somebody (or to a light, or dogs) to go the rest at a crouch? */
  low(i: number): boolean {
    return this.trips.get(i)?.low ?? false;
  }

  /** Soldier i has been sent to (x, z): find a quiet way if there's anybody to keep it quiet from. False: just walk. */
  go(i: number, x: number, z: number, layer: number): boolean {
    const { sim } = this;
    const u = sim.units;
    this.trips.delete(i);
    if ((sim.scripted && !sim.rooms.brains.has(u.owner[i])) || !sim.vision.sneaks(i) || (!UNIT_TYPES[u.kind[i]].climber && !sim.rooms.brains.has(u.owner[i])) || u.order[i] !== Order.Move) return false;
    const trip: Trip = { x, z, layer, path: [], at: 0, to: -1, planned: 0, since: 0, waited: 0, low: false };
    // (Several sent at once: the others set off, and are told the way in a moment.)
    if (this.busy !== sim.tick && !this.plan(i, trip)) return false;
    this.trips.set(i, trip);
    return true;
  }

  /** Everybody the other sides have looking out, as far as `owner` can tell. */
  private watchers(owner: number): Watcher[] {
    const { vision } = this.sim;
    const out: Watcher[] = [];
    for (const team of [1, 2]) if (team !== owner) for (const w of vision.watchers(team)) if (w.unit < 0 || w.above || vision.isSeen(owner, w.unit)) out.push(w);
    return out;
  }

  /** Their dogs and sensors: those stand about for everybody to see. */
  private noses(owner: number): Sensor[] {
    return [1, 2].flatMap((team) => (team === owner ? [] : this.sim.vision.sensors(team)));
  }

  /** Where it's dangerous for `team` to be about, as things were a moment ago at the latest. */
  private picture(i: number, team: number): Float32Array {
    const { sim } = this;
    const { map, vision } = sim;
    const { width: w, height: h } = map;
    const old = this.pictures.get(team);
    if (old && sim.tick - old.at < FRESH) return old.danger;
    const risk = new Float32Array(w * h);
    for (const o of this.watchers(team)) {
      const seenBy = o.half >= Math.PI ? o : { ...o, half: Math.min(Math.PI, o.half + GLANCE) };
      const r = Math.min(14, o.sight);
      for (let z = Math.max(0, Math.floor(o.z - r)); z <= Math.min(h - 1, Math.floor(o.z + r)); z++) {
        for (let x = Math.max(0, Math.floor(o.x - r)); x <= Math.min(w - 1, Math.floor(o.x + r)); x++) {
          const t = z * w + x;
          if (map.blocked[t] !== 0 && !map.deck[t]) continue;
          risk[t] += vision.creeping(seenBy, i, x + 0.5, z + 0.5);
        }
      }
    }
    for (const s of this.noses(team)) {
      for (let z = Math.max(0, Math.floor(s.z - s.range)); z <= Math.min(h - 1, Math.floor(s.z + s.range)); z++) {
        for (let x = Math.max(0, Math.floor(s.x - s.range)); x <= Math.min(w - 1, Math.floor(s.x + s.range)); x++) {
          const d = Math.hypot(x + 0.5 - s.x, z + 0.5 - s.z);
          if (d < s.range) risk[z * w + x] += scent(s, d, 1);
        }
      }
    }
    for (const p of this.wary.get(team) ?? []) for (const [t, near] of this.view(p.x, p.z)) risk[t] += p.n * near;
    // (With a tile to spare: nobody walks exactly along a line.)
    const danger = risk.slice();
    for (let t = 0; t < risk.length; t++) {
      const v = risk[t] * MARGIN;
      if (v <= 0) continue;
      if (t >= 1 && danger[t - 1] < v) danger[t - 1] = v;
      if (t + 1 < risk.length && danger[t + 1] < v) danger[t + 1] = v;
      if (t >= w && danger[t - w] < v) danger[t - w] = v;
      if (t + w < risk.length && danger[t + w] < v) danger[t + w] = v;
    }
    this.pictures.set(team, { at: sim.tick, danger });
    return danger;
  }

  /** Everything somebody at (x, z) might see, near or not so near. */
  private view(x: number, z: number): [number, number][] {
    const { map } = this.sim;
    const [cx, cz] = [Math.floor(x / 2) * 2 + 1, Math.floor(z / 2) * 2 + 1];
    const key = cz * map.width + cx;
    let out = this.views.get(key);
    if (out) return out;
    out = [];
    const y = map.heightAt(cx, cz) + 0.85;
    for (let tz = Math.max(0, cz - VIEW); tz <= Math.min(map.height - 1, cz + VIEW); tz++) {
      for (let tx = Math.max(0, cx - VIEW); tx <= Math.min(map.width - 1, cx + VIEW); tx++) {
        const t = tz * map.width + tx;
        const d = Math.hypot(tx + 0.5 - cx, tz + 0.5 - cz);
        if (d > VIEW || (map.blocked[t] !== 0 && !map.deck[t])) continue;
        // (Right next to them it makes no odds what's in between.)
        if (d < 4 || map.clearLine(cx, y, cz, tx + 0.5, map.heightAt(tx + 0.5, tz + 0.5) + 0.6, tz + 0.5, 0.5)) out.push([t, 1 - d / (VIEW + 4)]);
      }
    }
    // (Doors get opened: not for ever.)
    if (this.views.size > 40) this.views.clear();
    this.views.set(key, out);
    return out;
  }

  /** Work out the way from where they are now. False if there's no telling a better one. */
  private plan(i: number, trip: Trip): boolean {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    const { width: w, height: h } = map;
    const n = w * h;
    const team = u.owner[i];
    const climbs = UNIT_TYPES[u.kind[i]].climber;
    const nodes = map.layers * n;
    const floors = map.upper.length > 0;
    if (cost.length < nodes) {
      cost = new Float32Array(nodes);
      from = new Int32Array(nodes);
      mark = new Int32Array(nodes);
      shut = new Int32Array(nodes);
      stamp = 0;
    }
    stamp++;
    this.busy = trip.planned = sim.tick;
    const danger = this.picture(i, team);
    const start = u.layer[i] * n + map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]));
    const [gx, gz] = [Math.floor(trip.x), Math.floor(trip.z)];
    const goal = trip.layer * n + map.idx(gx, gz);
    const guess = (node: number): number => {
      const t = node % n;
      const x = t % w;
      const dx = Math.abs(x - gx);
      const dz = Math.abs((t - x) / w - gz);
      return EAGER * (dx + dz - (2 - SQRT2) * Math.min(dx, dz));
    };
    heap.length = heapF.length = 0;
    cost[start] = 0;
    from[start] = -1;
    mark[start] = stamp;
    push(start, guess(start));
    let looked = 0;
    let thrift = 1;
    let found = false;
    while (heap.length) {
      const cur = pop();
      if (shut[cur] === stamp) continue;
      shut[cur] = stamp;
      if (cur === goal) {
        found = true;
        break;
      }
      if (++looked > MAX_LOOKED) break;
      // (A place well watched from all sides: without this they'd look everywhere else first, and find nothing.)
      if (looked > KEEN_LOOKED) thrift = Math.max(0.01, 1 - (looked - KEEN_LOOKED) / 4000);
      const layer = Math.floor(cur / n);
      const t = cur - layer * n;
      const x = t % w;
      const z = (t - x) / w;
      const c0 = cost[cur];
      const step = (node: number, c: number): void => {
        if (shut[node] === stamp) return;
        const nc = c0 + c * (1 + FEAR * danger[node % n] * (node >= 2 * n ? UPSTAIRS : 1));
        if (mark[node] === stamp && cost[node] <= nc) return;
        mark[node] = stamp;
        cost[node] = nc;
        from[node] = cur;
        push(node, nc * thrift + guess(node));
      };
      for (let d = 0; d < 8; d++) {
        const nx = x + DIR_X[d];
        const nz = z + DIR_Z[d];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        if (map.walkable(nx, nz, layer, team) && !(floors && layer && !map.level(layer, t, nz * w + nx))) {
          if (!(d & 1) || (map.walkable(nx, z, layer, team) && map.walkable(x, nz, layer, team))) step(layer * n + nz * w + nx, d & 1 ? SQRT2 : 1);
        }
        // Up a wall or down it again.
        if (climbs && layer < 2 && !(d & 1) && !(floors && (map.tall[layer ? nz * w + nx : t] > 0 || map.tall[layer ? t : nz * w + nx] > 2)) && map.walkable(nx, nz, 1 - layer, team) && !(layer ? map.deck[nz * w + nx] : map.stairs[nz * w + nx])) step((1 - layer) * n + nz * w + nx, layer ? CLIMB_DOWN_COST : CLIMB_UP_COST);
      }
      const over = map.across(layer, t);
      if (over >= 0) step(over * n + t, 1);
    }
    if (!found) return false;
    const path: number[] = [];
    for (let k = goal; k >= 0; k = from[k]) path.push(k);
    path.reverse();
    trip.path = path;
    trip.at = 0;
    trip.to = -1;
    return true;
  }

  /** How badly soldier i would be watched at a step of the way, as things are this moment. */
  private watched(i: number, node: number, eyes: readonly Watcher[]): number {
    const { map, vision } = this.sim;
    const t = node % (map.width * map.height);
    const [x, z] = [(t % map.width) + 0.5, Math.floor(t / map.width) + 0.5];
    if (node >= 2 * map.width * map.height) return 0;
    let r = 0;
    for (const o of eyes) if (Math.abs(o.x - x) < 14 && Math.abs(o.z - z) < 14) r += vision.creeping(o, i, x, z);
    return r;
  }

  update(): void {
    if (this.trips.size === 0) {
      if (this.pictures.size) this.pictures.clear();
      return;
    }
    const { sim } = this;
    const u = sim.units;
    const { map, tick } = sim;
    const n = map.width * map.height;
    const eyes = new Map<number, Watcher[]>();
    for (const [i, trip] of [...this.trips]) {
      if (!u.isAlive(i) || (u.order[i] !== Order.Move && u.order[i] !== Order.Idle)) {
        this.trips.delete(i);
        continue;
      }
      if ((tick + i) % 4 !== 0 || sim.ropes.busy(i)) continue;
      const here = u.layer[i] * n + map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]));
      const team = u.owner[i];
      let near = eyes.get(team);
      if (!near) eyes.set(team, (near = this.watchers(team)));
      const about = near.some((o) => Math.hypot(o.x - u.x[i], o.z - u.z[i]) < 22);
      trip.low = near.some((o) => !o.above && Math.hypot(o.x - u.x[i], o.z - u.z[i]) < LOW) || this.noses(team).some((s) => Math.hypot(s.x - u.x[i], s.z - u.z[i]) < s.range + 1);
      // Along the way they've got to?
      let at = -1;
      for (let k = Math.max(0, trip.at - 2); k < Math.min(trip.path.length, trip.at + STRIDE + 4); k++) if (trip.path[k] === here) at = k;
      if (at >= 0) trip.at = at;
      // (Not two on the same tick: it'll be their turn in a moment.)
      const turn = this.busy !== tick;
      if (!trip.path.length && !turn) continue;
      const age = trip.path.length ? tick - trip.planned : Infinity;
      const due = turn && (age > (about ? AGAIN : AGAIN_CLEAR) || (at < 0 && age > TICK_RATE));
      // Look round first, and work out the way next time.
      if (due && tick - (this.pictures.get(team)?.at ?? -Infinity) >= FRESH) {
        this.busy = tick;
        this.picture(i, team);
        continue;
      }
      const last = u.layer[i] === trip.layer && Math.hypot(u.x[i] - trip.x, u.z[i] - trip.z) < 1.5;
      if (last || (due && !this.plan(i, trip))) {
        // As good as there, or no way to be had: walk the rest.
        this.walk(i, trip.x, trip.z, trip.layer);
        this.trips.delete(i);
        continue;
      }
      if (!sim.awareness.loose[i] && about && this.pause(i, trip, near)) continue;
      // The next few steps, or the next wall.
      let to = trip.at;
      const level = Math.floor(trip.path[trip.at] / n);
      while (to < trip.path.length - 1 && to < trip.at + STRIDE && Math.floor(trip.path[to + 1] / n) === level) to++;
      if (to === trip.at && to < trip.path.length - 1) to++;
      if (trip.to === trip.path[to] && u.order[i] === Order.Move) continue;
      trip.to = trip.path[to];
      const t = trip.to % n;
      if (to === trip.path.length - 1) this.walk(i, trip.x, trip.z, trip.layer);
      else this.walk(i, (t % map.width) + 0.5, Math.floor(t / map.width) + 0.5, Math.floor(trip.to / n));
    }
  }

  private walk(i: number, x: number, z: number, layer: number): void {
    const u = this.sim.units;
    if (this.sim.setDestination(i, x, z, layer)) u.order[i] = Order.Move;
  }

  /** Better stay put for a moment? */
  private pause(i: number, trip: Trip, eyes: readonly Watcher[]): boolean {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    let ahead = 0;
    for (let k = trip.at + 1; k <= Math.min(trip.path.length - 1, trip.at + AHEAD); k++) ahead = Math.max(ahead, this.watched(i, trip.path[k], eyes));
    const now = ahead > HOT || trip.since ? this.watched(i, trip.path[trip.at], eyes) : 0;
    const patient = trip.waited < WAIT_ALL && (!trip.since || tick - trip.since < WAIT_ONCE);
    if (patient && now < COOL && ahead > (trip.since ? HOT / 2 : HOT)) {
      if (!trip.since) {
        trip.since = tick;
        trip.to = -1;
        u.order[i] = Order.Idle;
        u.vx[i] = u.vz[i] = 0;
        sim.tactics.crouch(i, true);
      }
      return true;
    }
    if (trip.since) {
      trip.waited += tick - trip.since;
      trip.since = 0;
      u.order[i] = Order.Move;
    }
    return false;
  }

  hash(mix: (v: number) => void): void {
    for (const [i, t] of this.trips) mix(i * 1024 + t.at * 8 + (t.since ? 1 : 0));
  }
}
