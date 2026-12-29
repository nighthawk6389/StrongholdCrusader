import { Alert } from './awareness';
import { TICK_RATE, TICK_SEC } from './clock';
import { Block, GATE_OPEN, TOP_STEP } from './map';
import type { Sim } from './sim';
import { STRUCTURE_DEFS, structureTop, type Structure, type StructureKind } from './structures';
import { MAX_UNITS, Order } from './units';
import { UNIT_TYPES, UnitKind } from './unitTypes';

/**
 * Things on the map that a soldier can do something with (the Use key, or a click on them from above): cut an alarm,
 * throw a breaker, listen in on the telephone, set off fuel drums, break a prisoner out, take a tunnel, bring down a
 * rock face, turn a captured gun round, open a gate from the inside. And what people do about their own: whoever finds
 * out you're there runs for the alarm box, and somebody always has to go and switch the lights back on or shut the gate.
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
  gate: { verb: 'Open the gate', doing: 'Opening the gate', sec: 3.4 },
};
/** A gate somebody has asked you to leave something in (see `rigs`). */
const RIG: Job = { verb: 'Hide a charge', doing: 'Hiding a charge in the hinges', sec: 4 };
/** The same things when they're your own. */
const OWN: Partial<Record<StructureKind, Job>> = {
  gate: { verb: 'Shut the gate', doing: 'Shutting the gate', sec: 2.4 },
  breaker: { verb: 'Switch the power back on', doing: 'Switching the power back on', sec: 2.4 },
};
const TRUCK: Job = { verb: 'Take the truck', doing: 'Getting the truck going', sec: 1.6 };

/** Somebody sent to an alarm box, a breaker or an open gate. */
interface Errand {
  unit: number;
  device: number;
  what: 'alarm' | 'power' | 'gate';
  /** Tick they got there (0 = still on the way). */
  there: number;
}

/** Everybody who could have things to look after. */
const SIDES = [2, 1];
/** How near you have to be to work on something. */
const REACH = 1.05;
/** The lights stay out this long if there's nobody to put them back on. */
const OUT_SEC = 90;
/** A shot-out lamp or a cut cable is mended after this long (in missions, never). */
const MEND_SEC = 150;
const FUSE_SEC = 5;
const DRUMS = { damage: 260, radius: 3.4, structDamage: 420 };
/** What a charge hidden in a gate does to whoever stands next to it. */
const HIDDEN = { damage: 160, radius: 3, structDamage: 200 };
/** Drums this close go up as well. */
const CHAIN = 3.2;
/** How far somebody who knows about you will run for the alarm. */
const RUN = 34;
/** In a battle: how far an alarm carries, how long it rings at least, and how long before anybody misses the power or sees the gate standing open. */
const ALARM_CARRIES = 45;
const ALARM_SEC = 60;
const MISSED_SEC = 7;
/** Nobody goes near a gate to shut it with the enemy this close to it. */
const GATE_CLEAR = 7;
/** The motor and the chains are heard this far. */
const GATE_NOISE = 9;
/** Soldiers of the player's see to things this near by themselves, when they have nothing else to do. */
const HANDY = 22;
/** An alarm box of the player's rings for enemies seen this near it, and this many who are free come running, from this far. */
export const ALARM_REACH = 12;
const ALARM_COME = 24;
const ALARM_MEN = 8;
/** While it's ringing, somebody seen inside the walls is worth another call, this long after the last. */
const ALARM_AGAIN = 12;
/** What keeps an enemy out of a castle. */
const FENCE = new Set<StructureKind>(['wall', 'gate', 'tower', 'guntower', 'stairs']);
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
  /** Gates to hide a charge in: whether it's in there yet. */
  readonly rigs = new Map<number, boolean>();
  /** How long a fuse burns. */
  fuseSec = FUSE_SEC;
  /** Burning fuses: device → the tick it goes off. */
  readonly fuses = new Map<number, number>();
  /** Where a charge doesn't go off at once: structure → how long the fuse burns. */
  readonly slow = new Map<number, number>();
  /** Sides whose breaker is thrown (until which tick), and sides whose alarm has gone off (since when). */
  readonly blackout = new Map<number, number>();
  readonly raised = new Map<number, number>();
  /** People seeing to things by themselves. */
  readonly errands: Errand[] = [];
  /** Gates standing open for anybody, and since when; which side of a gate is the inside (see `inner`). */
  readonly gates = new Map<number, number>();
  private readonly sides = new Map<number, number>();
  /** Where the trouble was when a side's alarm went off. */
  readonly scare = new Map<number, { x: number; z: number }>();
  /** The player's soldiers an alarm called away, and where they stood. */
  private readonly called = new Map<number, { x: number; z: number }>();
  /** When an alarm last called them. */
  private readonly rang = new Map<number, number>();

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

  /** A charge has been put on s. True if it has a fuse, and that is burning now. */
  light(s: Structure, owner: number): boolean {
    const sec = this.slow.get(s.id);
    if (sec === undefined || this.fuses.has(s.id)) return false;
    this.fuses.set(s.id, this.sim.tick + Math.round(sec * TICK_RATE));
    this.sim.emit({ type: 'device', what: 'fuse', kind: s.kind, id: s.id, owner, x: s.tx + s.w / 2, z: s.tz + s.h / 2 });
    return true;
  }

  /** Broken for good: a breaker nobody can put on again. */
  wreck(s: Structure): void {
    const never = this.sim.tick + 1e8;
    this.out.set(s.id, never);
    this.blackout.set(s.owner, never);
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
    return !!JOBS[kind] && !LAMPS[kind] && kind !== 'generator' && kind !== 'guntower' && kind !== 'mortar' && kind !== 'gate';
  }

  /**
   * Would an order to go for this mean working on it, rather than shooting at it? Lamps, generators, gates and the like
   * only for people who sneak up on things: anybody else sent at them is there to wreck them.
   */
  meant(ids: readonly number[], s: Structure): boolean {
    if (!ids.some((i) => this.job(i, s))) return false;
    const { vision } = this.sim;
    if (s.owner === this.sim.units.owner[ids[0]]) return true;
    return !(LAMPS[s.kind] || s.kind === 'generator' || s.kind === 'gate') || ids.every((i) => !this.job(i, s) || vision.sneaks(i));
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
    if (mine) return (s.kind === 'gate' && this.gates.has(s.id)) || (s.kind === 'breaker' && this.dark(s.owner)) ? OWN[s.kind]! : null;
    if (s.owner === 0) return null;
    if (s.kind === 'gate') return this.rigs.get(s.id) === false ? RIG : this.gates.has(s.id) ? null : job;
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
    // A gate is worked from the inside, on the ground.
    if (s.kind === 'gate' && (u.layer[i] !== 0 || (s.owner !== u.owner[i] && !this.inside(s, u.x[i], u.z[i])))) return 99;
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
    const job = this.jobOf(i);
    return job ? { doing: job.doing, k: Math.min(1, this.work[i] / job.sec) } : null;
  }

  private jobOf(i: number): Job | null {
    const id = this.on[i];
    if (id < 0) return TRUCK;
    const s = id ? this.sim.structureById(id) : undefined;
    if (!s) return null;
    const mine = s.owner === this.sim.units.owner[i];
    return (mine && OWN[s.kind] ? OWN[s.kind] : !mine && this.rigs.get(s.id) === false ? RIG : JOBS[s.kind]) ?? null;
  }

  // ------------------------------------------------------------------ gates

  /** Which way is in, across the wall a gate stands in: +1 or -1 along x or z. */
  inner(s: Structure): number {
    let side = this.sides.get(s.id);
    if (side === undefined) {
      const { structures } = this.sim;
      const own = structures.filter((o) => o.owner === s.owner && o !== s);
      const heart = own.filter((o) => o.kind === 'hq');
      const list = heart.length ? heart : own;
      const across = s.h > s.w ? (o: Structure): number => o.tx + o.w / 2 : (o: Structure): number => o.tz + o.h / 2;
      const mean = list.reduce((a, o) => a + across(o), 0) / (list.length || 1);
      side = mean >= across(s) ? 1 : -1;
      this.sides.set(s.id, side);
    }
    return side;
  }

  /** Is (x, z) on the inner side of this gate? */
  inside(s: Structure, x: number, z: number): boolean {
    return (s.h > s.w ? x - s.tx - s.w / 2 : z - s.tz - s.h / 2) * this.inner(s) > 0;
  }

  /** Doors open: anybody can walk (and see, and shoot) through until somebody shuts them again. */
  openGate(s: Structure): void {
    if (this.gates.has(s.id)) return;
    this.gates.set(s.id, this.sim.tick);
    this.hang(s, true);
  }

  shutGate(s: Structure): void {
    if (!this.gates.delete(s.id)) return;
    this.hang(s, false);
  }

  private hang(s: Structure, open: boolean): void {
    const { map } = this.sim;
    const mid = map.idx(s.tx + (s.w >> 1), s.tz + (s.h >> 1));
    for (let z = s.tz; z < s.tz + s.h; z++) {
      for (let x = s.tx; x < s.tx + s.w; x++) {
        const i = map.idx(x, z);
        map.gateOwner[i] = open ? GATE_OPEN : s.owner;
        // Nothing in the way between the posts; the posts themselves still stop rounds.
        if (i !== mid) continue;
        map.blocked[i] = open ? Block.Free : Block.Gate;
        if (map.relief) map.top[i] = open ? 0 : Math.round(structureTop(s.kind) / TOP_STEP);
      }
    }
    map.version++;
  }

  /** Somebody else's soldiers near enough to this gate to stop anybody going there (that `owner` can see). */
  private contested(s: Structure, owner: number, r: number): boolean {
    const { units: u, vision } = this.sim;
    for (let j = 0; j < u.count; j++) {
      if (u.alive[j] && u.owner[j] !== owner && u.owner[j] !== 0 && UNIT_TYPES[u.kind[j]].armed && vision.isSeen(owner, j) && distTo(u.x[j], u.z[j], s) < r) return true;
    }
    return false;
  }

  /** Somebody standing between the doors? */
  private blocked(s: Structure): boolean {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) if (u.alive[j] && u.layer[j] === 0 && !UNIT_TYPES[u.kind[j]].fly && distTo(u.x[j], u.z[j], s) <= 0) return true;
    return false;
  }

  /** The charge hidden in this gate goes off. */
  blow(s: Structure, owner: number): void {
    if (!this.rigs.get(s.id)) return;
    const { sim } = this;
    const [x, z] = [s.tx + s.w / 2, s.tz + s.h / 2];
    this.rigs.delete(s.id);
    sim.combat.blast(x, z, sim.map.heightAt(x, z) + 0.6, -1, HIDDEN);
    sim.emit({ type: 'explosion', x, z, owner });
    if (s.hp > 0) sim.damageStructure(s, 1e9, true);
  }

  /** The building is gone. */
  gone(s: Structure): void {
    this.rigs.delete(s.id);
    this.gates.delete(s.id);
    this.sides.delete(s.id);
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
    const able = ids.filter((i) => this.job(i, s));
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
    const gate = s.kind === 'gate';
    for (let z = s.tz - pad; z < s.tz + s.h + pad; z++) {
      for (let x = s.tx - pad; x < s.tx + s.w + pad; x++) {
        if (!map.inBounds(x, z) || !map.walkable(x, z, 0, u.owner[i])) continue;
        if (gate && (distTo(x + 0.5, z + 0.5, s) <= 0 || !this.inside(s, x + 0.5, z + 0.5))) continue;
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
    if (this.going[i]) sim.quiet.go(i, best[0], best[1], 0);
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
        this.fuses.set(s.id, sim.tick + this.fuseSec * TICK_RATE);
        return tell('fuse');
      case 'charges':
        this.fall(s);
        return tell('rockfall');
      case 'gate':
        if (s.owner !== owner) {
          if (this.rigs.get(s.id) === false) {
            this.rigs.set(s.id, true);
            return tell('rigged');
          }
          this.openGate(s);
          sim.awareness.noise(owner, s.tx + s.w / 2, s.tz + s.h / 2, GATE_NOISE * Math.min(1, sim.awareness.hush));
          return tell('gateOpen');
        }
        // (Not on somebody's foot: they'll try again.)
        if (this.blocked(s)) {
          this.on[i] = id;
          this.work[i] = 0;
          return;
        }
        this.shutGate(s);
        return tell('gateShut');
      case 'breaker':
        if (s.owner === owner) {
          this.powerUp(s);
          return;
        }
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

  private powerUp(s: Structure): void {
    this.blackout.delete(s.owner);
    this.sim.economy.allocatePower();
    this.sim.emit({ type: 'device', what: 'light', kind: 'breaker', id: s.id, owner: s.owner, x: s.tx + 0.5, z: s.tz + 0.5 });
  }

  private breakIt(s: Structure): void {
    const light = !!LAMPS[s.kind] || s.kind === 'generator';
    this.out.set(s.id, (light || s.kind === 'alarm') && !this.sim.scripted ? this.sim.tick + MEND_SEC * TICK_RATE : Infinity);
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
        if (s.kind === 'gate' && !this.gates.has(s.id)) map.gateOwner[i] = owner;
      }
    }
    map.version++;
    this.sim.economy.recount();
    this.sim.emit({ type: 'structureRemoved', id: s.id });
    this.sim.emit({ type: 'structureAdded', id: s.id });
  }

  /** Soldier i, standing next to it, drives truck j off. */
  takeTruck(i: number, j: number): void {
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

  /** What soldier i is at, or on their way to, on orders from above (a structure's id, or 0). */
  aimOf(i: number): number {
    return this.on[i] || this.going[i];
  }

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
    this.scare.set(owner, { x: hx, z: hz });
    const u = sim.units;
    const carries = sim.scripted ? Infinity : ALARM_CARRIES;
    const minds = sim.awareness.minds.has(owner);
    for (let j = 0; j < u.count; j++) if (u.alive[j] && u.owner[j] === owner && minds && Math.hypot(u.x[j] - x, u.z[j] - z) < carries) sim.awareness.alarm(j, hx, hz, 10 + ((j * 7) % 25));
    sim.emit({ type: 'siren', owner, x, z });
    if (!minds) this.call(owner, x, z, hx, hz);
  }

  /** The player's alarm: whoever is near and has nothing to do goes to where the trouble is, but half of them keep their posts. */
  private call(owner: number, x: number, z: number, hx: number, hz: number): void {
    const { sim } = this;
    const u = sim.units;
    const men: number[] = [];
    for (let j = 0; j < u.count; j++) if (this.free(j, owner) && Math.hypot(u.x[j] - x, u.z[j] - z) < ALARM_COME) men.push(j);
    men.sort((a, b) => Math.hypot(u.x[a] - hx, u.z[a] - hz) - Math.hypot(u.x[b] - hx, u.z[b] - hz) || a - b);
    const go = men.slice(0, Math.min(ALARM_MEN, Math.max(2, Math.ceil(men.length / 2))));
    for (const j of go) this.called.set(j, { x: u.x[j], z: u.z[j] });
    this.rang.set(owner, sim.tick);
    const [gx, gz] = this.muster(owner, x, z, hx, hz);
    if (go.length) sim.enqueue({ type: 'attackMove', owner, ids: go, x: gx, z: gz });
  }

  /** Where to meet trouble at (hx, hz): there, or behind their own wall if it's still outside. Nobody runs out through the gate. */
  private muster(owner: number, x: number, z: number, hx: number, hz: number): [number, number] {
    const { map } = this.sim;
    const n = Math.ceil(Math.hypot(hx - x, hz - z) * 2);
    for (let k = 1; k <= n; k++) {
      const [px, pz] = [x + ((hx - x) * k) / n, z + ((hz - z) * k) / n];
      const s = this.sim.structureAt(Math.floor(px), Math.floor(pz));
      if (!s || s.owner !== owner || !FENCE.has(s.kind) || this.gates.has(s.id)) continue;
      const back = Math.max(0, k - 5) / n;
      const [bx, bz] = [x + (hx - x) * back, z + (hz - z) * back];
      return map.walkableAt(bx, bz, 0, owner) ? [bx, bz] : [x, z];
    }
    return [hx, hz];
  }

  /** On the ground with nothing to do, and not told to stay put. */
  private free(i: number, owner: number): boolean {
    const { sim } = this;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    return (
      u.alive[i] === 1 && u.owner[i] === owner && u.layer[i] === 0 && u.order[i] === Order.Idle && u.target[i] < 0 && u.stance[i] === 0 && sim.tactics.hold[i] === 0 &&
      t.armed && !t.vehicle && !t.fly && !t.artillery && u.kind[i] !== UnitKind.Commander && !sim.vision.sneaks(i) && !sim.tied(i) && !this.on[i]
    );
  }

  /** In a long battle an alarm stops ringing once things have calmed down, and can go off again. */
  private settle(): void {
    const { sim } = this;
    const u = sim.units;
    for (const [owner, at] of [...this.raised]) {
      if ((sim.tick - at) * TICK_SEC < ALARM_SEC) continue;
      const minds = sim.awareness.minds.has(owner);
      const boxes = sim.structures.filter((s) => s.kind === 'alarm' && s.owner === owner);
      let calm = true;
      if (minds) for (let j = 0; j < u.count && calm; j++) calm = !(u.alive[j] && u.owner[j] === owner && sim.awareness.level[j] === Alert.Alarmed && boxes.some((s) => distTo(u.x[j], u.z[j], s) < RUN));
      else calm = !boxes.some((s) => this.contested(s, owner, ALARM_REACH));
      if (!calm) continue;
      this.raised.delete(owner);
      this.scare.delete(owner);
      // Back to where they were standing.
      for (const [j, p] of [...this.called]) {
        if (u.owner[j] !== owner) continue;
        this.called.delete(j);
        if (u.isAlive(j) && u.order[j] === Order.Idle && u.target[j] < 0 && Math.hypot(u.x[j] - p.x, u.z[j] - p.z) > 1.5) sim.enqueue({ type: 'move', owner, ids: [j], x: p.x, z: p.z });
      }
    }
  }

  /** The player's alarm boxes ring by themselves as soon as one of theirs sees an enemy near one; and call again for anyone who turns up inside the walls meanwhile. */
  private listen(): void {
    const { sim } = this;
    const u = sim.units;
    for (const s of sim.structures) {
      if (s.kind !== 'alarm' || s.owner === 0 || sim.awareness.minds.has(s.owner) || !this.works(s.id)) continue;
      if (this.raised.has(s.owner) && (sim.tick - (this.rang.get(s.owner) ?? 0)) * TICK_SEC < ALARM_AGAIN) continue;
      const [x, z] = [s.tx + 0.5, s.tz + 0.5];
      let near = -1;
      let nearD = ALARM_REACH;
      for (let j = 0; j < u.count; j++) {
        if (!u.alive[j] || u.owner[j] === s.owner || u.owner[j] === 0 || !UNIT_TYPES[u.kind[j]].armed || UNIT_TYPES[u.kind[j]].fly || !sim.vision.isSeen(s.owner, j)) continue;
        const d = Math.hypot(u.x[j] - x, u.z[j] - z);
        if (d < nearD) {
          nearD = d;
          near = j;
        }
      }
      if (near < 0) continue;
      const [ex, ez] = [u.x[near], u.z[near]];
      if (!this.raised.has(s.owner)) this.raise(s.owner, x, z, ex, ez);
      else if (this.muster(s.owner, x, z, ex, ez)[0] === ex) this.call(s.owner, x, z, ex, ez);
    }
  }

  private runErrands(): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    for (let k = this.errands.length - 1; k >= 0; k--) {
      const e = this.errands[k];
      const s = sim.structureById(e.device);
      const pointless = !s || !this.works(e.device) || (e.what === 'alarm' ? this.raised.has(u.owner[e.unit]) : e.what === 'gate' ? !this.gates.has(s.id) || this.contested(s, s.owner, GATE_CLEAR) : !this.dark(s.owner));
      if (pointless || !u.isAlive(e.unit)) {
        this.errands.splice(k, 1);
        continue;
      }
      if (e.there) {
        u.heading[e.unit] = Math.atan2(s.tx + s.w / 2 - u.x[e.unit], s.tz + s.h / 2 - u.z[e.unit]);
        if ((tick - e.there) * TICK_SEC < (e.what === 'alarm' ? 1.1 : 3.5)) continue;
        if (e.what === 'gate' && this.blocked(s)) continue;
        this.errands.splice(k, 1);
        if (e.what === 'alarm') {
          this.raise(s.owner, s.tx + 0.5, s.tz + 0.5, sim.awareness.hintX[e.unit], sim.awareness.hintZ[e.unit]);
        } else if (e.what === 'gate') {
          this.shutGate(s);
          sim.emit({ type: 'device', what: 'gateShut', kind: 'gate', id: s.id, owner: s.owner, x: s.tx + s.w / 2, z: s.tz + s.h / 2 });
        } else this.powerUp(s);
      } else if (distTo(u.x[e.unit], u.z[e.unit], s) < REACH) {
        e.there = tick;
        u.order[e.unit] = Order.Idle;
        u.vx[e.unit] = u.vz[e.unit] = 0;
      } else if (u.order[e.unit] !== Order.Move && !this.walkTo(e.unit, s)) this.errands.splice(k, 1);
    }
  }

  /**
   * Somebody who knows the enemy is here runs for the alarm; somebody who doesn't goes to see about the lights, or the
   * gate that's standing open. (Of the player's soldiers only the ones near by with nothing to do, and never for the alarm.)
   */
  private sendErrands(): void {
    const { sim } = this;
    const u = sim.units;
    const { awareness, tick } = sim;
    for (const owner of SIDES) {
      const minds = awareness.minds.has(owner);
      const pick = (kind: StructureKind, what: Errand['what'], fit: (i: number) => boolean, far: number, want?: (s: Structure) => boolean): void => {
        if (this.errands.some((e) => e.what === what && u.owner[e.unit] === owner)) return;
        let best: { unit: number; device: number } | null = null;
        let bestD = far;
        for (const s of sim.structures) {
          if (s.kind !== kind || s.owner !== owner || !this.works(s.id) || (want && !want(s))) continue;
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
        const lines = { alarm: ['Get to the alarm!', 'Sound the alarm!'], power: ['Lights are out again. I will go and look.', 'Breaker has gone. Give me a minute.'], gate: ['Who left that gate open?', 'The gate is open! I will shut it.'] }[what];
        sim.emit({ type: 'bark', unit: best.unit, owner, text: lines[tick % 2], loud: what === 'alarm' });
      };
      if (minds && !this.raised.has(owner)) {
        pick('alarm', 'alarm', (i) => awareness.level[i] === Alert.Alarmed && awareness.reactAt[i] === 0 && (tick - awareness.since[i]) * TICK_SEC > sim.vision.wits.think && u.suppressed[i] <= 0, RUN);
      }
      const calm = (i: number): boolean => (minds ? awareness.level[i] < Alert.Alarmed && u.order[i] !== Order.Move : this.free(i, owner));
      const missed = sim.scripted ? 0 : MISSED_SEC * TICK_RATE;
      if (this.dark(owner) && this.blackout.get(owner)! - tick < OUT_SEC * TICK_RATE - missed) pick('breaker', 'power', calm, minds ? 40 : HANDY);
      if (this.gates.size) pick('gate', 'gate', calm, minds ? 40 : HANDY, (s) => tick - (this.gates.get(s.id) ?? tick) > MISSED_SEC * TICK_RATE && !this.contested(s, owner, GATE_CLEAR));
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
        } else if (u.order[i] !== Order.Move && !sim.quiet.under(i)) this.going[i] = 0;
      }
      if (!this.on[i]) continue;
      const s = this.on[i] > 0 ? sim.structureById(this.on[i]) : undefined;
      if (this.on[i] > 0 && (!s || this.reach(i, s) > REACH + 0.3)) {
        this.on[i] = 0;
        continue;
      }
      if (s) u.heading[i] = u.order[i] === Order.Control ? u.heading[i] : Math.atan2(s.tx + s.w / 2 - u.x[i], s.tz + s.h / 2 - u.z[i]);
      this.work[i] += TICK_SEC * (UNIT_TYPES[u.kind[i]].charges > 0 ? 1 : 0.7);
      const job = this.jobOf(i);
      if (!job) this.on[i] = 0;
      else if (this.work[i] >= job.sec) this.done(i);
    }
    for (const [id, at] of [...this.fuses]) {
      if (tick < at) continue;
      this.fuses.delete(id);
      const s = sim.structureById(id);
      if (s && this.slow.delete(id)) {
        sim.combat.blow(s, s.owner === 1 ? 2 : 1, s.tx + s.w / 2, s.tz + s.h / 2);
        // (Whoever had time to lay a fuse had time to put it where it counts.)
        if (sim.structureById(id)) sim.damageStructure(s, 1e9, true);
      } else if (s) sim.damageStructure(s, 1e9, true);
    }
    if (this.errands.length) this.runErrands();
    if (tick % 10 === 7) this.sendErrands();
    if (!sim.scripted && tick % 10 === 2) {
      this.listen();
      if (this.raised.size) this.settle();
    }
  }

  hash(mix: (v: number) => void): void {
    mix(this.out.size * 64 + this.fuses.size * 8 + this.errands.length + this.gates.size * 4096);
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) if (this.on[i] || this.under[i] > this.sim.tick) mix(i * 4096 + Math.round(this.work[i] * 100));
  }
}
