import { Alert } from './awareness';
import { TICK_RATE, TICK_SEC } from './clock';
import type { Sim } from './sim';
import { STRUCTURE_DEFS, type Structure, type StructureKind } from './structures';
import { MAX_UNITS, Order } from './units';
import { UNIT_TYPES, UnitKind } from './unitTypes';

/**
 * Things on the map that a soldier can do something with (the Use key, or a click on them from above): cut an alarm,
 * throw a breaker, listen in on the telephone, set off fuel drums, break a prisoner out, take a tunnel, bring down a
 * rock face, turn a captured gun round. And what the other side does with its own: whoever finds out you're there
 * runs for the alarm box, and somebody always has to go and switch the lights back on.
 */

interface Job {
  /** On the button. */
  verb: string;
  /** While it's going on. */
  doing: string;
  sec: number;
}

const JOBS: Partial<Record<StructureKind, Job>> = {
  alarm: { verb: 'Cut the alarm', doing: 'Cutting the wire', sec: 1.3 },
  breaker: { verb: 'Throw the breaker', doing: 'Throwing the breaker', sec: 0.7 },
  junction: { verb: 'Tap the line', doing: 'Listening in', sec: 4 },
  drums: { verb: 'Set a fuse', doing: 'Setting a fuse', sec: 1.1 },
  cell: { verb: 'Break the lock', doing: 'Working on the lock', sec: 2.4 },
  hatch: { verb: 'Into the tunnel', doing: 'Opening the hatch', sec: 0.6 },
  charges: { verb: 'Set off the charges', doing: 'Wiring the charges', sec: 1 },
  guntower: { verb: 'Turn this gun on them', doing: 'Turning the gun round', sec: 2 },
  mortar: { verb: 'Turn the mortar on them', doing: 'Turning the mortar round', sec: 2.5 },
  floodlight: { verb: 'Cut its cable', doing: 'Cutting the cable', sec: 0.9 },
  searchlight: { verb: 'Cut its cable', doing: 'Cutting the cable', sec: 1.2 },
  camera: { verb: 'Cut its cable', doing: 'Cutting the cable', sec: 0.7 },
  generator: { verb: 'Shut it down', doing: 'Shutting it down', sec: 2.6 },
};
const TRUCK: Job = { verb: 'Take the truck', doing: 'Getting the truck going', sec: 1.6 };

/** Somebody sent to an alarm box or a breaker. */
interface Errand {
  unit: number;
  device: number;
  what: 'alarm' | 'power';
  /** Tick they got there (0 = still on the way). */
  there: number;
}

/** How near you have to be to work on something. */
const REACH = 1.05;
/** The lights stay out this long if there's nobody to put them back on. */
const OUT_SEC = 90;
/** A shot-out lamp or a cut cable is mended after this long (in missions, never). */
const MEND_SEC = 150;
const FUSE_SEC = 5;
const DRUMS = { damage: 260, radius: 3.4, structDamage: 420 };
/** Drums this close go up as well. */
const CHAIN = 3.2;
/** Seconds somebody knows about you before they think of the alarm, and how far they'll run for it. */
const THINK_SEC = 0.9;
const RUN = 34;
/** Where the lamp sits (forward of the foot along its beam, and up). */
const LAMPS: Partial<Record<StructureKind, [number, number]>> = { floodlight: [0.16, 3.1], searchlight: [0, 3.05], camera: [0, 2.4] };
const LAMP_R = 0.3;

const distTo = (x: number, z: number, s: Structure): number => Math.hypot(Math.max(s.tx - x, 0, x - s.tx - s.w), Math.max(s.tz - z, 0, z - s.tz - s.h));

export class Devices {
  /** What each soldier is working on (structure id; a vehicle is -1 - its unit id; 0 = nothing), and for how long. */
  readonly on = new Int32Array(MAX_UNITS);
  readonly work = new Float32Array(MAX_UNITS);
  /** On their way to work on it, on orders from above. */
  private readonly going = new Int32Array(MAX_UNITS);
  /** In a tunnel until this tick. */
  readonly under = new Int32Array(MAX_UNITS);
  /** Cut, broken or used up: until which tick. */
  readonly out = new Map<number, number>();
  /** Tunnels: which hatch leads to which. */
  readonly pairs = new Map<number, number>();
  /** Rigged rock faces: the tiles that end up under them. */
  readonly falls = new Map<number, number[]>();
  /** Burning fuses: device → the tick it goes off. */
  readonly fuses = new Map<number, number>();
  /** Sides whose breaker is thrown (until which tick), and sides whose alarm has gone off (since when). */
  readonly blackout = new Map<number, number>();
  readonly raised = new Map<number, number>();
  /** The other side's people seeing to things. */
  readonly errands: Errand[] = [];

  constructor(private readonly sim: Sim) {}

  onSpawn(i: number): void {
    if (i < 0) return;
    this.on[i] = this.going[i] = this.under[i] = this.work[i] = 0;
  }

  /** New orders: whatever they were doing here is over. */
  ordered(ids: readonly number[]): void {
    for (const i of ids) this.on[i] = this.going[i] = 0;
  }

  /** Out of the world for a moment: can't act, can't be seen, can't be hurt. */
  hidden(i: number): boolean {
    return this.under[i] > this.sim.tick;
  }

  works(id: number): boolean {
    return (this.out.get(id) ?? 0) <= this.sim.tick;
  }

  /** Has `owner` no power right now because somebody threw the breaker? */
  dark(owner: number): boolean {
    return (this.blackout.get(owner) ?? 0) > this.sim.tick;
  }

  link(a: Structure, b: Structure): void {
    this.pairs.set(a.id, b.id);
    this.pairs.set(b.id, a.id);
  }

  // ------------------------------------------------------------------ what can be done

  has(kind: StructureKind): boolean {
    return !!JOBS[kind];
  }

  /** One of a kind, put there to be used (rather than a lamp or a gun that happens to have a cable or a trigger). */
  special(kind: StructureKind): boolean {
    return !!JOBS[kind] && !LAMPS[kind] && kind !== 'generator' && kind !== 'guntower' && kind !== 'mortar';
  }

  /**
   * Would an order to go for this mean working on it, rather than shooting at it? Lamps, generators and the like only
   * for people who sneak up on things: anybody else sent at them is there to wreck them.
   */
  meant(ids: readonly number[], s: Structure): boolean {
    if (!ids.some((i) => this.job(i, s))) return false;
    const { vision } = this.sim;
    return !(LAMPS[s.kind] || s.kind === 'generator') || ids.every((i) => !this.job(i, s) || vision.sneaks(i));
  }

  /** What soldier i could do with this, or null. */
  job(i: number, s: Structure): Job | null {
    const { sim } = this;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    const job = JOBS[s.kind];
    if (!job || t.fly || t.vehicle || u.kind[i] === UnitKind.Civilian || !this.works(s.id)) return null;
    const mine = s.owner === u.owner[i];
    if (s.kind === 'hatch') return this.pairs.has(s.id) ? job : null;
    if (s.kind === 'charges') return mine || s.owner === 0 ? job : null;
    if (s.kind === 'drums') return this.fuses.has(s.id) ? null : job;
    if (mine || s.owner === 0) return null;
    if (s.kind === 'breaker') return this.dark(s.owner) ? null : job;
    if (s.kind === 'alarm') return this.raised.has(s.owner) ? null : job;
    if (s.kind === 'guntower' || s.kind === 'mortar') return this.manned(s) ? null : job;
    return job;
  }

  /** Any of its own people close enough to stop you? */
  private manned(s: Structure): boolean {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) {
      if (u.alive[j] && u.owner[j] === s.owner && UNIT_TYPES[u.kind[j]].armed && distTo(u.x[j], u.z[j], s) < (u.layer[j] === 1 ? 0.6 : 1.6)) return true;
    }
    return false;
  }

  private reach(i: number, s: Structure): number {
    const u = this.sim.units;
    const d = distTo(u.x[i], u.z[i], s);
    return u.layer[i] === 1 ? (d <= 0 ? 0 : 99) : d;
  }

  /** An enemy truck standing next to soldier i that could be driven off, or -1. */
  private truck(i: number): number {
    const { sim } = this;
    const u = sim.units;
    if (u.layer[i] !== 0 || UNIT_TYPES[u.kind[i]].vehicle || UNIT_TYPES[u.kind[i]].fly) return -1;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.kind[j] !== UnitKind.Truck || u.owner[j] === u.owner[i]) continue;
      if (Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]) > 1.7 || Math.hypot(u.vx[j], u.vz[j]) > 0.4) continue;
      return j;
    }
    return -1;
  }

  /** The nearest thing soldier i could work on, preferring what they're looking at. */
  private at(i: number): { id: number; job: Job } | null {
    const { sim } = this;
    const u = sim.units;
    if (this.hidden(i) || sim.ropes.busy(i)) return null;
    let best: { id: number; job: Job } | null = null;
    let bestScore = Infinity;
    for (const s of sim.structures) {
      if (!JOBS[s.kind]) continue;
      const d = this.reach(i, s);
      if (d > REACH) continue;
      const job = this.job(i, s);
      if (!job) continue;
      const [dx, dz] = [s.tx + s.w / 2 - u.x[i], s.tz + s.h / 2 - u.z[i]];
      const l = Math.hypot(dx, dz);
      const facing = l < 0.6 ? 1 : (dx * Math.sin(u.heading[i]) + dz * Math.cos(u.heading[i])) / l;
      if (facing < 0.15) continue;
      const score = d - facing;
      if (score < bestScore) {
        bestScore = score;
        best = { id: s.id, job };
      }
    }
    if (best) return best;
    const t = this.truck(i);
    return t >= 0 ? { id: -1 - t, job: TRUCK } : null;
  }

  offer(i: number): string | null {
    return this.on[i] ? null : (this.at(i)?.job.verb ?? null);
  }

  /** What soldier i is doing, and how far along they are. */
  progress(i: number): { doing: string; k: number } | null {
    const job = this.jobOf(this.on[i]);
    return job ? { doing: job.doing, k: Math.min(1, this.work[i] / job.sec) } : null;
  }

  private jobOf(id: number): Job | null {
    if (id < 0) return TRUCK;
    const s = id ? this.sim.structureById(id) : undefined;
    return (s && JOBS[s.kind]) ?? null;
  }

  // ------------------------------------------------------------------ doing it

  use(i: number): boolean {
    const a = this.on[i] ? null : this.at(i);
    if (!a) return false;
    this.on[i] = a.id;
    this.work[i] = 0;
    this.sim.units.vx[i] = this.sim.units.vz[i] = 0;
    return true;
  }

  /** Walked off. */
  stop(i: number): void {
    this.on[i] = 0;
  }

  /** From above: whoever is nearest goes and sees to it (everyone, if it's a tunnel). */
  send(ids: readonly number[], id: number): void {
    const { sim } = this;
    const u = sim.units;
    const s = sim.structureById(id);
    if (!s) return;
    const able = ids.filter((i) => this.job(i, s) && u.layer[i] === 0);
    able.sort((a, b) => distTo(u.x[a], u.z[a], s) - distTo(u.x[b], u.z[b], s) || a - b);
    for (const i of s.kind === 'hatch' ? able : able.slice(0, 1)) {
      this.going[i] = id;
      if (this.reach(i, s) > REACH * 0.8 && !this.walkTo(i, s)) this.going[i] = 0;
    }
  }

  private walkTo(i: number, s: Structure): boolean {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    let best: [number, number] | null = null;
    let bestD = Infinity;
    const pad = STRUCTURE_DEFS[s.kind].blocks ? 1 : 0;
    for (let z = s.tz - pad; z < s.tz + s.h + pad; z++) {
      for (let x = s.tx - pad; x < s.tx + s.w + pad; x++) {
        if (!map.inBounds(x, z) || !map.walkable(x, z, 0, u.owner[i])) continue;
        const corner = pad && (x < s.tx || x >= s.tx + s.w) && (z < s.tz || z >= s.tz + s.h);
        const d = Math.hypot(x + 0.5 - u.x[i], z + 0.5 - u.z[i]) + (corner ? 3 : 0);
        if (d < bestD) {
          bestD = d;
          best = [x + 0.5, z + 0.5];
        }
      }
    }
    if (!best || !sim.setDestination(i, best[0], best[1], 0)) return false;
    u.order[i] = Order.Move;
    return true;
  }

  private done(i: number): void {
    const { sim } = this;
    const u = sim.units;
    const id = this.on[i];
    this.on[i] = 0;
    if (id < 0) return this.takeTruck(i, -1 - id);
    const s = sim.structureById(id);
    if (!s || !this.job(i, s)) return;
    const owner = u.owner[i];
    const tell = (what: string): void => sim.emit({ type: 'device', what, kind: s.kind, id: s.id, owner, x: s.tx + s.w / 2, z: s.tz + s.h / 2 });
    switch (s.kind) {
      case 'hatch':
        return this.enter(i, s);
      case 'drums':
        this.fuses.set(s.id, sim.tick + FUSE_SEC * TICK_RATE);
        return tell('fuse');
      case 'charges':
        this.fall(s);
        return tell('rockfall');
      case 'breaker':
        this.blackout.set(s.owner, sim.tick + OUT_SEC * TICK_RATE);
        sim.economy.allocatePower();
        return tell('dark');
      case 'guntower':
      case 'mortar':
        this.capture(s, owner);
        return tell('captured');
      default:
        this.breakIt(s);
        tell(s.kind === 'cell' ? 'open' : s.kind === 'junction' ? 'tapped' : 'cut');
    }
  }

  private breakIt(s: Structure): void {
    const light = !!LAMPS[s.kind] || s.kind === 'generator';
    this.out.set(s.id, light && !this.sim.mission ? this.sim.tick + MEND_SEC * TICK_RATE : Infinity);
    if (light) this.sim.economy.allocatePower();
  }

  /** Ownership changes hands, crew and all. */
  capture(s: Structure, owner: number): void {
    const { map } = this.sim;
    s.owner = owner;
    s.target = -1;
    s.workers = [];
    for (let z = s.tz; z < s.tz + s.h; z++) {
      for (let x = s.tx; x < s.tx + s.w; x++) {
        const i = map.idx(x, z);
        map.structOwner[i] = owner;
        if (s.kind === 'gate') map.gateOwner[i] = owner;
      }
    }
    map.version++;
    this.sim.economy.recount();
    this.sim.emit({ type: 'structureRemoved', id: s.id });
    this.sim.emit({ type: 'structureAdded', id: s.id });
  }

  private takeTruck(i: number, j: number): void {
    const { sim } = this;
    const u = sim.units;
    if (!u.isAlive(j) || this.truck(i) !== j) return;
    u.owner[j] = u.owner[i];
    u.order[j] = Order.Idle;
    u.vx[j] = u.vz[j] = 0;
    sim.tactics.onSpawn(j);
    sim.awareness.onSpawn(j);
    sim.vision.onSpawn(j);
    sim.emit({ type: 'device', what: 'truck', kind: 'drums', id: j, owner: u.owner[i], x: u.x[j], z: u.z[j] });
  }

  // ------------------------------------------------------------------ tunnels

  private enter(i: number, s: Structure): void {
    const { sim } = this;
    const u = sim.units;
    const exit = sim.structureById(this.pairs.get(s.id) ?? 0);
    if (!exit) return;
    const party = [i];
    // Whoever is following comes along.
    for (let j = 0; j < u.count; j++) {
      if (j !== i && u.alive[j] && u.owner[j] === u.owner[i] && u.order[j] === Order.Follow && u.leader[j] === i && Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]) < 9) party.push(j);
    }
    const way = Math.hypot(exit.tx - s.tx, exit.tz - s.tz);
    party.forEach((j, k) => {
      const r = k ? 0.75 + 0.25 * (k % 3) : 0;
      const { map } = sim;
      let [x, z] = [exit.tx + 0.5 + Math.sin(k * 2.4) * r, exit.tz + 0.5 + Math.cos(k * 2.4) * r];
      if (!map.walkableAt(x, z, 0, u.owner[j])) [x, z] = [exit.tx + 0.5, exit.tz + 0.5];
      this.under[j] = sim.tick + Math.round((1.1 + way / 14 + k * 0.7) * TICK_RATE);
      u.x[j] = u.px[j] = x;
      u.z[j] = u.pz[j] = z;
      u.vx[j] = u.vz[j] = 0;
      u.layer[j] = u.goalLayer[j] = 0;
      if (u.order[j] !== Order.Control && u.order[j] !== Order.Follow) u.order[j] = Order.Idle;
    });
    sim.emit({ type: 'device', what: 'tunnel', kind: 'hatch', id: i, owner: u.owner[i], x: exit.tx + 0.5, z: exit.tz + 0.5 });
  }

  // ------------------------------------------------------------------ fire and rock

  /** Heat, blast or a bullet close to (x, z): drums there are next. */
  heat(x: number, z: number, r: number): void {
    for (const s of this.sim.structures) {
      if (s.kind === 'drums' && distTo(x, z, s) < r && !((this.fuses.get(s.id) ?? Infinity) < this.sim.tick + 12)) {
        this.fuses.set(s.id, this.sim.tick + 2 + Math.round(distTo(x, z, s) * 2.5) + (s.id % 3));
      }
    }
  }

  /** A drum has been shot through (or its fuse has burnt down). */
  burst(s: Structure): void {
    const { sim } = this;
    const [x, z] = [s.tx + 0.5, s.tz + 0.5];
    this.fuses.delete(s.id);
    sim.combat.blast(x, z, sim.map.heightAt(x, z) + 0.4, -1, DRUMS);
    sim.emit({ type: 'device', what: 'burst', kind: 'drums', id: s.id, owner: 0, x, z });
    this.heat(x, z, CHAIN);
  }

  private fall(s: Structure): void {
    const { sim } = this;
    const { map } = sim;
    const u = sim.units;
    const tiles = this.falls.get(s.id) ?? [];
    for (const t of tiles) {
      const [tx, tz] = [t % map.width, Math.floor(t / map.width)];
      for (let j = 0; j < u.count; j++) if (u.alive[j] && Math.hypot(u.x[j] - tx - 0.5, u.z[j] - tz - 0.5) < 1) sim.combat.damageUnit(j, 600, -1, true);
      const there = sim.structureById(map.structAt[t]);
      if (there && STRUCTURE_DEFS[there.kind].trap) sim.removeStructure(there);
      sim.placeStructure('rubble', 0, tx, tz, (t % 7) * 0.9);
    }
    const mid = tiles[Math.floor(tiles.length / 2)] ?? map.idx(s.tx, s.tz);
    const [x, z] = [(mid % map.width) + 0.5, Math.floor(mid / map.width) + 0.5];
    sim.emit({ type: 'explosion', x, z, owner: s.owner });
    sim.emit({ type: 'explosion', x: s.tx + 0.5, z: s.tz + 0.5, owner: s.owner });
    sim.awareness.shot(-1, s.owner, x, z, false);
    this.falls.delete(s.id);
    sim.removeStructure(s);
  }

  // ------------------------------------------------------------------ lamps

  /**
   * A round flying from (ex, ey, ez) along (dx, dy, dz): the first lamp of somebody else's it would break, and how far
   * along that is.
   */
  lampHit(owner: number, ex: number, ey: number, ez: number, dx: number, dy: number, dz: number, from: number, to: number): { s: Structure; t: number } | null {
    const { sim } = this;
    let best: { s: Structure; t: number } | null = null;
    for (const s of sim.structures) {
      const lamp = LAMPS[s.kind];
      if (!lamp || s.owner === owner || !this.works(s.id)) continue;
      const [cx, cz] = [s.tx + s.w / 2, s.tz + s.h / 2];
      const x = cx + Math.sin(s.rot) * lamp[0] - ex;
      const z = cz + Math.cos(s.rot) * lamp[0] - ez;
      const y = sim.map.heightAt(cx, cz) + lamp[1] - ey;
      const t = x * dx + y * dy + z * dz;
      if (t < from || t > to || (best && t > best.t)) continue;
      if ((x - dx * t) ** 2 + (y - dy * t) ** 2 + (z - dz * t) ** 2 < LAMP_R * LAMP_R) best = { s, t };
    }
    return best;
  }

  smash(s: Structure, owner: number): void {
    const [x, z] = [s.tx + s.w / 2, s.tz + s.h / 2];
    this.breakIt(s);
    this.sim.emit({ type: 'device', what: 'smash', kind: s.kind, id: s.id, owner, x, z });
    this.sim.awareness.noise(owner, x, z, 7);
  }

  // ------------------------------------------------------------------ the other side's errands

  onErrand(i: number): boolean {
    return this.errands.some((e) => e.unit === i);
  }

  /** The soldier running for an alarm box right now, or -1. */
  runner(owner: number): number {
    return this.errands.find((e) => e.what === 'alarm' && this.sim.units.owner[e.unit] === owner)?.unit ?? -1;
  }

  /** Anybody not on `me`'s side who is running for an alarm box right now, or -1. */
  alarmRunner(me: number): number {
    return this.errands.find((e) => e.what === 'alarm' && this.sim.units.owner[e.unit] !== me)?.unit ?? -1;
  }

  /** Wake everybody up. */
  raise(owner: number, x: number, z: number, hx: number, hz: number): void {
    const { sim } = this;
    if (this.raised.has(owner)) return;
    this.raised.set(owner, sim.tick);
    const u = sim.units;
    for (let j = 0; j < u.count; j++) if (u.alive[j] && u.owner[j] === owner) sim.awareness.alarm(j, hx, hz, 10 + ((j * 7) % 25));
    sim.emit({ type: 'siren', owner, x, z });
  }

  private runErrands(): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    for (let k = this.errands.length - 1; k >= 0; k--) {
      const e = this.errands[k];
      const s = sim.structureById(e.device);
      const pointless = !s || !this.works(e.device) || (e.what === 'alarm' ? this.raised.has(u.owner[e.unit]) : !this.dark(s.owner));
      if (pointless || !u.isAlive(e.unit)) {
        this.errands.splice(k, 1);
        continue;
      }
      if (e.there) {
        u.heading[e.unit] = Math.atan2(s.tx + 0.5 - u.x[e.unit], s.tz + 0.5 - u.z[e.unit]);
        if ((tick - e.there) * TICK_SEC < (e.what === 'alarm' ? 1.1 : 3.5)) continue;
        this.errands.splice(k, 1);
        if (e.what === 'alarm') {
          this.raise(s.owner, s.tx + 0.5, s.tz + 0.5, sim.awareness.hintX[e.unit], sim.awareness.hintZ[e.unit]);
        } else {
          this.blackout.delete(s.owner);
          sim.economy.allocatePower();
          sim.emit({ type: 'device', what: 'light', kind: 'breaker', id: s.id, owner: s.owner, x: s.tx + 0.5, z: s.tz + 0.5 });
        }
      } else if (distTo(u.x[e.unit], u.z[e.unit], s) < REACH) {
        e.there = tick;
        u.order[e.unit] = Order.Idle;
        u.vx[e.unit] = u.vz[e.unit] = 0;
      } else if (u.order[e.unit] !== Order.Move && !this.walkTo(e.unit, s)) this.errands.splice(k, 1);
    }
  }

  /** Somebody who knows the enemy is here runs for the alarm; somebody who doesn't goes to see about the lights. */
  private sendErrands(): void {
    const { sim } = this;
    const u = sim.units;
    const { awareness, tick } = sim;
    for (const owner of awareness.minds) {
      const pick = (kind: StructureKind, what: Errand['what'], fit: (i: number) => boolean, far: number): void => {
        if (this.errands.some((e) => e.what === what && u.owner[e.unit] === owner)) return;
        let best: { unit: number; device: number } | null = null;
        let bestD = far;
        for (const s of sim.structures) {
          if (s.kind !== kind || s.owner !== owner || !this.works(s.id)) continue;
          for (let i = 0; i < u.count; i++) {
            if (!u.alive[i] || u.owner[i] !== owner || u.layer[i] !== 0 || u.kind[i] === UnitKind.Commander || !UNIT_TYPES[u.kind[i]].armed || UNIT_TYPES[u.kind[i]].vehicle || !fit(i)) continue;
            const d = distTo(u.x[i], u.z[i], s);
            if (d < bestD) {
              bestD = d;
              best = { unit: i, device: s.id };
            }
          }
        }
        if (!best || !this.walkTo(best.unit, sim.structureById(best.device)!)) return;
        this.errands.push({ ...best, what, there: 0 });
        const lines = what === 'alarm' ? ['Get to the alarm!', 'Sound the alarm!'] : ['Lights are out again. I will go and look.', 'Breaker has gone. Give me a minute.'];
        sim.emit({ type: 'bark', unit: best.unit, owner, text: lines[tick % 2], loud: what === 'alarm' });
      };
      if (!this.raised.has(owner)) {
        pick('alarm', 'alarm', (i) => awareness.level[i] === Alert.Alarmed && awareness.reactAt[i] === 0 && (tick - awareness.since[i]) * TICK_SEC > THINK_SEC && u.suppressed[i] <= 0, RUN);
      }
      if (this.dark(owner)) pick('breaker', 'power', (i) => awareness.level[i] < Alert.Alarmed && u.order[i] !== Order.Move, 40);
    }
  }

  // ------------------------------------------------------------------ every tick

  update(): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) {
        this.on[i] = this.going[i] = 0;
        continue;
      }
      if (this.going[i]) {
        const s = sim.structureById(this.going[i]);
        if (!s || !this.job(i, s)) this.going[i] = 0;
        else if (this.reach(i, s) <= REACH * 0.8) {
          this.on[i] = this.going[i];
          this.going[i] = this.work[i] = 0;
          u.order[i] = Order.Idle;
          u.vx[i] = u.vz[i] = 0;
        } else if (u.order[i] !== Order.Move) this.going[i] = 0;
      }
      if (!this.on[i]) continue;
      const s = this.on[i] > 0 ? sim.structureById(this.on[i]) : undefined;
      if (this.on[i] > 0 && (!s || this.reach(i, s) > REACH + 0.3)) {
        this.on[i] = 0;
        continue;
      }
      if (s) u.heading[i] = u.order[i] === Order.Control ? u.heading[i] : Math.atan2(s.tx + s.w / 2 - u.x[i], s.tz + s.h / 2 - u.z[i]);
      this.work[i] += TICK_SEC * (UNIT_TYPES[u.kind[i]].charges > 0 ? 1 : 0.7);
      const job = this.jobOf(this.on[i]);
      if (!job) this.on[i] = 0;
      else if (this.work[i] >= job.sec) this.done(i);
    }
    for (const [id, at] of [...this.fuses]) {
      if (tick < at) continue;
      this.fuses.delete(id);
      const s = sim.structureById(id);
      if (s) sim.damageStructure(s, 1e9, true);
    }
    if (this.errands.length) this.runErrands();
    if (tick % 10 === 7) this.sendErrands();
  }

  hash(mix: (v: number) => void): void {
    mix(this.out.size * 64 + this.fuses.size * 8 + this.errands.length);
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) if (this.on[i] || this.under[i] > this.sim.tick) mix(i * 4096 + Math.round(this.work[i] * 100));
  }
}
