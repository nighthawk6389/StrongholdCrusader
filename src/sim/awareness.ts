import { TICK_RATE, TICK_SEC } from './clock';
import { turnToward, wrapAngle, type Sim } from './sim';
import { Leg } from './tactics';
import { UNIT_TYPES, UnitKind } from './unitTypes';
import { MAX_UNITS, Order } from './units';

/**
 * What soldiers make of what they notice. A sentry keeps to a post and looks around; a shape at the edge of their
 * view makes them stop and look; a shot, a hit or a body sends everyone nearby into cover, and if nobody can see who
 * did it, half of them go and find out while the others watch over them. When nothing turns up they go back to their
 * posts, on edge for a while.
 *
 * Special forces work the other way round: they hold their fire while nobody knows they're there (`holding`), and
 * open up together when the player shoots, when they're shot at or when they're seen.
 */

/** How worried somebody is. */
export const Alert = { Calm: 0, Wary: 1, Alarmed: 2 } as const;

/** Where a soldier belongs when nothing is going on. */
export interface Post {
  x: number;
  z: number;
  layer: number;
  /** Which way to look, and how far to either side the look wanders (radians). */
  face: number;
  scan: number;
  /** Other end of the beat for someone who walks one. */
  beat?: { x: number; z: number };
  /** On a gun or a lookout: no smoking, no sleeping, no changing places. */
  strict?: boolean;
}

/** Soldiers dealing with the same threat. */
export interface Party {
  id: number;
  owner: number;
  ids: number[];
  /** Taking cover; closing in on the spot; looking around there. */
  phase: 'cover' | 'search' | 'look';
  /** Best guess at where the enemy is, when it was made, and when this phase began. */
  x: number;
  z: number;
  heard: number;
  since: number;
  /** Those sent to look (the others cover them), and how many places they have looked in. */
  sent: number[];
  looks: number;
}

export interface Body {
  id: number;
  x: number;
  z: number;
  layer: number;
  /** Height above the ground (on a wall). */
  elev: number;
  owner: number;
  kind: number;
  /** Tick they fell. */
  at: number;
  /** Who is dragging them (unit + 1; 0 = nobody). */
  by: number;
}

/** Somebody on their way to see what that noise was. */
interface Check {
  x: number;
  z: number;
  /** Tick they set off, and when they got there (0 = not yet). */
  go: number;
  there: number;
  walking: boolean;
}

/** Somebody out there who picks them off without a sound: what it has cost a side lately, and what they make of it. */
interface Picked {
  n: number;
  /** Tick of the last one, and of the last one that counted: a volley is over before anybody can make sense of it. */
  last: number;
  counted: number;
  /** Where they think it comes from. */
  x: number;
  z: number;
  /** Tick a flare goes up over it (0 = none on the way), and when the last one did. */
  flare: number;
  lit: number;
}

/** So close together, men falling without a sound are one shooter's work. */
const PICKED_SEC = 60;
const VOLLEY = 1.2 * TICK_RATE;
/** From this many on nobody goes out to look for him any more: they stay behind something. */
const PINNED = 3;
/** Between flares. */
const FLARE_GAP = 14 * TICK_RATE;

/** How far a shot carries: enough to alarm people, or (silenced) just to make them look up. */
const LOUD = 26;
const QUIET = 5;
/** How far one carries under the noise of heavy guns. */
const DIN = 7;
/** Friends this close to somebody who is hit know about it. */
const SHOUT = 11;
/** How long an alarm lasts without anything new, and how long people stay on edge after it. */
const ALARM_TICKS = 25 * TICK_RATE;
const WARY_TICKS = 60 * TICK_RATE;
/** Seconds under cover before anyone goes looking; somebody alone waits longer. */
const WAIT_SEC = 2.6;
const ALONE_SEC = 9;
const MAX_SENT = 6;
const LOOKS = 3;
/** A body can be noticed for this long, from this far in good light. */
const BODY_TICKS = 300 * TICK_RATE;
const BODY_RANGE = 12;
/** Going to see what a noise was: they stare first, then walk over, look about, and give up on the way after a while. */
const CHECK_WAIT = 1.1 * TICK_RATE;
const CHECK_LOOK = 4.5 * TICK_RATE;
const CHECK_MAX = 24 * TICK_RATE;
/** A trick is forgotten after this long. */
const FOOLED_TICKS = 90 * TICK_RATE;
/** Walking about when nothing is wrong, and when something might be, against marching speed. */
const STROLL = 0.55;
const BRISK = 0.72;
/** Special forces keep shooting for this long after the last reason to. */
const LOOSE_TICKS = 7 * TICK_RATE;

export class Awareness {
  readonly level = new Uint8Array(MAX_UNITS);
  /** Tick this level wears off. */
  readonly until = new Int32Array(MAX_UNITS);
  /** Tick they were last alarmed after being calm. */
  readonly since = new Int32Array(MAX_UNITS);
  /** Where they think the trouble is, and when that reaches them (0 = nothing pending). */
  readonly hintX = new Float32Array(MAX_UNITS);
  readonly hintZ = new Float32Array(MAX_UNITS);
  readonly reactAt = new Int32Array(MAX_UNITS);
  /** Standing still to look at something until this tick. */
  readonly lookUntil = new Int32Array(MAX_UNITS);
  /** Tick this soldier's shots were last heard, and they were last hit. */
  private readonly heardAt = new Int32Array(MAX_UNITS);
  private readonly struckAt = new Int32Array(MAX_UNITS);
  /** Special forces shoot on their own until this tick. */
  readonly loose = new Int32Array(MAX_UNITS);
  readonly partyOf = new Int32Array(MAX_UNITS);
  readonly posts = new Map<number, Post>();
  readonly parties = new Map<number, Party>();
  readonly bodies: Body[] = [];
  readonly checks = new Map<number, Check>();
  readonly picked = new Map<number, Picked>();
  /** Sides that have seen enough tonight: on their toes for good. */
  readonly shaken = new Set<number>();
  /** How often each of them has gone to look for nothing lately, and when that last happened. */
  private readonly fooled = new Uint8Array(MAX_UNITS);
  private readonly fooledAt = new Int32Array(MAX_UNITS);
  /** Sides that act on what they notice by themselves. (The player's soldiers take cover, but wait for orders.) */
  readonly minds = new Set<number>([2]);
  /** How far noise carries, as a share of normal (wind), and the tick until which something louder covers it. */
  hush = 1;
  din = 0;
  private nextId = 1;
  private nextBody = 1;

  constructor(private readonly sim: Sim) {}

  // ------------------------------------------------------------------ posts

  /** Give soldier i a place to be and a way to look. They go there when they have nothing else to do. */
  post(i: number, p: Post): void {
    this.posts.set(i, p);
  }

  /** Given an order: whatever they were posted to or looking into is over. */
  ordered(ids: readonly number[]): void {
    for (const i of ids) {
      this.posts.delete(i);
      this.checks.delete(i);
      this.leaveParty(i);
      this.lookUntil[i] = 0;
    }
  }

  onSpawn(i: number): void {
    if (i < 0) return;
    this.level[i] = Alert.Calm;
    this.until[i] = this.reactAt[i] = this.lookUntil[i] = this.heardAt[i] = this.struckAt[i] = this.loose[i] = this.partyOf[i] = 0;
    this.fooled[i] = this.fooledAt[i] = 0;
    this.checks.delete(i);
    this.posts.delete(i);
  }

  // ------------------------------------------------------------------ what they notice

  /** Has this soldier no idea that `by` is there (or not taken it in yet)? */
  unaware(i: number, by: number): boolean {
    if (this.sim.rooms.dazed[i]) return true;
    return (this.level[i] < Alert.Alarmed || this.reactAt[i] > 0) && !this.sim.vision.isSeen(this.sim.units.owner[i], by);
  }

  private reacts(i: number): boolean {
    const u = this.sim.units;
    return u.alive[i] === 1 && this.sim.tactics.eligible(i) && u.kind[i] !== UnitKind.Commander;
  }

  /** Something bad came from about (x, z). */
  alarm(i: number, x: number, z: number, delay = 0): void {
    if (!this.reacts(i)) return;
    const { tick } = this.sim;
    const news = this.level[i] < Alert.Alarmed || Math.hypot(this.hintX[i] - x, this.hintZ[i] - z) > 5;
    if (this.level[i] !== Alert.Alarmed) this.since[i] = tick;
    this.level[i] = Alert.Alarmed;
    this.until[i] = tick + ALARM_TICKS;
    this.checks.delete(i);
    if (!news) return;
    this.hintX[i] = x;
    this.hintZ[i] = z;
    if (this.reactAt[i] === 0) this.reactAt[i] = tick + 1 + delay;
  }

  /** Did something move over there? Stop and look. */
  curious(i: number, x: number, z: number): void {
    if (!this.reacts(i) || this.level[i] === Alert.Alarmed) return;
    const { tick } = this.sim;
    if (this.level[i] === Alert.Calm) this.bark(i, ['Hm?', 'What was that?', 'Somebody there?']);
    this.level[i] = Alert.Wary;
    this.until[i] = Math.max(this.until[i], tick + 12 * TICK_RATE);
    this.hintX[i] = x;
    this.hintZ[i] = z;
    this.lookUntil[i] = tick + 3 * TICK_RATE;
  }

  /** Everyone of `owner` around (x, z) hears that the enemy is at (ex, ez). */
  shout(owner: number, x: number, z: number, ex: number, ez: number, r = SHOUT): void {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) {
      if (u.alive[j] && u.owner[j] === owner) {
        const dx = u.x[j] - x;
        const dz = u.z[j] - z;
        if (Math.abs(dx) >= r || Math.abs(dz) >= r) continue;
        const d = Math.hypot(dx, dz);
        if (d < r) this.alarm(j, ex, ez, 2 + Math.round(d * 0.7) + ((j * 7) % 5));
      }
    }
  }

  /** `watcher` (-1 = a gun or a camera) has made out enemy j. */
  spotted(owner: number, j: number, watcher: number, x: number, z: number): void {
    const u = this.sim.units;
    if (watcher >= 0) this.bark(watcher, ['Contact!', 'There! Enemy!', 'Intruder!'], true);
    this.shout(owner, x, z, u.x[j], u.z[j], 14);
  }

  /** Alarmed, and with fresh news of it: hearing it again wouldn't change anything. */
  private engrossed(i: number): boolean {
    return this.level[i] === Alert.Alarmed && this.sim.tick <= this.until[i] - ALARM_TICKS + 2 * TICK_RATE;
  }

  /** Somebody fired. */
  shot(shooter: number, owner: number, x: number, z: number, silenced: boolean): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    if (shooter >= 0) {
      if (u.order[shooter] === Order.Control || !silenced) this.loosen(owner, x, z, 18);
      else this.loose[shooter] = Math.max(this.loose[shooter], tick + LOOSE_TICKS);
      if (this.heardAt[shooter] > 0 && tick - this.heardAt[shooter] < 12) return;
      this.heardAt[shooter] = tick;
    }
    if (silenced) {
      this.noise(owner, x, z, QUIET * this.hush);
      return;
    }
    const covered = tick < this.din;
    const r = (covered ? DIN : LOUD) * this.hush;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner) continue;
      const dx = u.x[j] - x;
      const dz = u.z[j] - z;
      if (Math.abs(dx) > r || Math.abs(dz) > r) continue;
      const d = Math.hypot(dx, dz);
      if (d > r) continue;
      if (!this.engrossed(j)) {
        const [ex, ez] = this.guess(x, z, d * 0.12);
        this.alarm(j, ex, ez, 3 + Math.round(d * 0.4) + ((j * 7) % 5));
      }
    }
  }

  /** Something clinked: everyone in earshot looks up, and the nearest goes over to see. Returns who that is, or -1. */
  noise(owner: number, x: number, z: number, r: number): number {
    const u = this.sim.units;
    let best = -1;
    let bestD = r;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner) continue;
      const d = Math.hypot(u.x[j] - x, u.z[j] - z);
      if (d >= r) continue;
      this.curious(j, x, z);
      if (d < bestD && this.canCheck(j)) {
        bestD = d;
        best = j;
      }
    }
    if (best >= 0) this.check(best, x, z);
    return best;
  }

  /** The nearest of `owner` who is just standing at a post goes to see about something at (x, z). Returns who, or -1. */
  sendSomebody(owner: number, x: number, z: number, r: number): number {
    const u = this.sim.units;
    let best = -1;
    let bestD = r;
    for (const [j, p] of this.posts) {
      const d = Math.hypot(u.x[j] - x, u.z[j] - z);
      if (u.alive[j] && u.owner[j] === owner && d < bestD && !p.beat && !p.strict && this.canCheck(j)) [best, bestD] = [j, d];
    }
    if (best >= 0) this.check(best, x, z);
    return best;
  }

  /** A stone thrown to draw somebody off. They fall for that a couple of times. */
  lure(owner: number, x: number, z: number, r: number): void {
    const j = this.noise(owner, x, z, r);
    if (j < 0) return;
    const { tick } = this.sim;
    if (tick - this.fooledAt[j] > FOOLED_TICKS) this.fooled[j] = 0;
    this.fooledAt[j] = tick;
    const n = ++this.fooled[j];
    const { patience } = this.sim.vision.wits;
    if (n > patience) {
      this.fooled[j] = 0;
      this.bark(j, ['That is no accident. Somebody is in here!', 'Enough of this. Somebody is out there!'], true);
      const [ex, ez] = this.guess(x, z, 4);
      this.alarm(j, ex, ez);
      this.shout(this.sim.units.owner[j], this.sim.units.x[j], this.sim.units.z[j], ex, ez, 9);
    } else if (n === patience) this.bark(j, ['Again? Somebody is playing games.', 'That is the second time. Something is not right.']);
  }

  // ------------------------------------------------------------------ going to see what that was

  private canCheck(i: number): boolean {
    const { sim } = this;
    const u = sim.units;
    const o = u.order[i];
    return (
      this.minds.has(u.owner[i]) &&
      this.reacts(i) &&
      this.level[i] !== Alert.Alarmed &&
      u.layer[i] === 0 &&
      (o === Order.Idle || o === Order.Patrol || (o === Order.Move && (this.checks.has(i) || this.posts.has(i)))) &&
      !sim.tied(i) &&
      !sim.devices.onErrand(i)
    );
  }

  /** Go over there and have a look, then back to the post. */
  check(i: number, x: number, z: number): void {
    if (!this.canCheck(i)) return;
    const { tick } = this.sim;
    const c = this.checks.get(i);
    if (c && Math.hypot(c.x - x, c.z - z) < 1.5 && !c.there) return;
    this.stay(i);
    this.checks.set(i, { x, z, go: tick + CHECK_WAIT + ((i * 5) % 7), there: 0, walking: false });
  }

  /** Stop here, and remember where to go back to. */
  private stay(i: number): void {
    const u = this.sim.units;
    if (u.order[i] === Order.Patrol && !this.posts.has(i)) {
      this.posts.set(i, { x: u.patrolX[i], z: u.patrolZ[i], layer: 0, face: u.heading[i], scan: 0.5, beat: { x: u.goalX[i], z: u.goalZ[i] } });
    } else if (!this.posts.has(i) && u.layer[i] === 0) {
      this.posts.set(i, { x: u.x[i], z: u.z[i], layer: 0, face: u.heading[i], scan: 0.5 });
    }
    if (u.order[i] !== Order.Idle) u.order[i] = Order.Idle;
    u.vx[i] = u.vz[i] = 0;
  }

  private goAndSee(i: number, c: Check): void {
    const { sim } = this;
    const u = sim.units;
    const { tick, map } = sim;
    if (!u.alive[i] || this.level[i] === Alert.Alarmed || (u.order[i] !== Order.Idle && u.order[i] !== Order.Move)) {
      this.checks.delete(i);
      return;
    }
    if (sim.tied(i)) return;
    if (tick < c.go) {
      u.heading[i] = turnToward(u.heading[i], Math.atan2(c.x - u.x[i], c.z - u.z[i]), 5 * TICK_SEC);
      return;
    }
    const d = Math.hypot(c.x - u.x[i], c.z - u.z[i]);
    if (!c.there) {
      if (!c.walking) {
        c.walking = true;
        this.lookUntil[i] = 0;
        const t = map.nearestOnLayer(Math.floor(c.x), Math.floor(c.z), 0, u.owner[i], 4);
        if (d > 1.4 && t >= 0 && sim.setDestination(i, (t % map.width) + 0.5, Math.floor(t / map.width) + 0.5, 0)) {
          u.order[i] = Order.Move;
          if (d > 3) this.bark(i, ['Going to look.', 'I will have a look.', 'Wait here. I heard something.']);
          return;
        }
      } else if (d > 1 && u.order[i] === Order.Move && tick - c.go < CHECK_MAX) return;
      c.there = tick;
      u.order[i] = Order.Idle;
      u.vx[i] = u.vz[i] = 0;
      return;
    }
    // A look round: left, right, and behind.
    const t = (tick - c.there) / CHECK_LOOK;
    if (t >= 1) {
      this.checks.delete(i);
      if (this.fooled[i] < sim.vision.wits.patience) this.bark(i, ['Nothing.', 'Must have been the wind.', 'Rats again.']);
      return;
    }
    const at = d > 0.6 ? Math.atan2(c.x - u.x[i], c.z - u.z[i]) : this.hintHeading(i);
    u.heading[i] = turnToward(u.heading[i], wrapAngle(at + (t < 0.25 ? 0 : t < 0.5 ? 1.3 : t < 0.8 ? -1.3 : Math.PI)), 3.2 * TICK_SEC);
  }

  /** The way they were going when they got there. */
  private hintHeading(i: number): number {
    const p = this.posts.get(i);
    const u = this.sim.units;
    return p ? Math.atan2(u.x[i] - p.x, u.z[i] - p.z) : u.heading[i];
  }

  /** How fast somebody on their rounds walks, against marching speed. */
  amble(i: number): number {
    const u = this.sim.units;
    if (!this.minds.has(u.owner[i]) || this.level[i] === Alert.Alarmed) return 1;
    if (this.checks.has(i)) return BRISK;
    if (u.order[i] === Order.Move) return !this.posts.has(i) ? 1 : this.level[i] === Alert.Calm ? STROLL : BRISK;
    return u.order[i] === Order.Patrol ? (this.level[i] === Alert.Calm ? STROLL : BRISK) : 1;
  }

  /** There's a rope on the wall that shouldn't be there. */
  foundRope(i: number, x: number, z: number): void {
    const u = this.sim.units;
    if (!this.reacts(i)) return;
    this.bark(i, ['There is a rope on the wall!', 'Somebody has come over the wall!'], true);
    this.alarm(i, x, z);
    this.shout(u.owner[i], u.x[i], u.z[i], x, z, 16);
  }

  /** A shot from (x, z) hit soldier j or went past them. */
  struck(j: number, x: number, z: number): void {
    const u = this.sim.units;
    const { tick } = this.sim;
    if (this.sneaky(j)) this.loosen(u.owner[j], u.x[j], u.z[j], 14);
    if (this.struckAt[j] > 0 && tick - this.struckAt[j] < 10) return;
    this.struckAt[j] = tick;
    const [ex, ez] = this.whence(u.x[j], u.z[j], x, z);
    this.alarm(j, ex, ez);
    this.shout(u.owner[j], u.x[j], u.z[j], ex, ez);
  }

  /** What the body of soldier j is going to be known as, if they go down now (0 = leaves none to be found). */
  bodyOf(j: number): number {
    return this.sim.tactics.eligible(j) ? this.nextBody : 0;
  }

  /** Soldier j was killed, by somebody at (x, z) if that is known. `quiet`: without a sound, so only those who see it know. */
  died(j: number, x: number, z: number, known: boolean, quiet = false): void {
    if (this.sim.tick < this.din) known = false;
    const u = this.sim.units;
    this.leaveParty(j);
    this.posts.delete(j);
    this.checks.delete(j);
    this.level[j] = Alert.Calm;
    if (!this.sim.tactics.eligible(j)) return;
    const { tick } = this.sim;
    this.bodies.push({ id: this.nextBody++, x: u.x[j], z: u.z[j], layer: u.layer[j], elev: u.elev[j], owner: u.owner[j], kind: u.kind[j], at: tick, by: 0 });
    if (this.bodies.length > 40) this.bodies.shift();
    // Whoever saw them go down knows roughly where it came from, and says so unless they're in the thick of it already.
    const calling: number[] = [];
    let noticed = false;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== u.owner[j]) continue;
      const dx = u.x[i] - u.x[j];
      const dz = u.z[i] - u.z[j];
      if (Math.abs(dx) > 10 || Math.abs(dz) > 10) continue;
      const d = Math.hypot(dx, dz);
      if (d < 10 && this.level[i] > Alert.Calm) noticed = true; // On their toes already: they hear him go down.
      if (d > 10 || this.sim.hands.held[i] || (d > (quiet ? 1.5 : 3.5) && !this.sim.vision.lookingAt(i, u.x[j], u.z[j]))) continue;
      noticed = true;
      const [ex, ez] = known ? this.whence(u.x[j], u.z[j], x, z) : [u.x[j], u.z[j]];
      if (!this.engrossed(i)) calling.push(i, ex, ez);
      if (this.level[i] < Alert.Alarmed) this.bark(i, ['Man down!', 'They got him! Get down!', 'Sniper!'].slice(known ? 0 : 1), true);
      this.alarm(i, ex, ez, 3 + ((i * 7) % 6));
    }
    for (let k = 0; k < calling.length; k += 3) this.shout(u.owner[j], u.x[calling[k]], u.z[calling[k]], calling[k + 1], calling[k + 2]);
    if (noticed && !known && !quiet && this.minds.has(u.owner[j]) && Math.hypot(x - u.x[j], z - u.z[j]) > 1.5) this.tally(j, x, z);
  }

  /** Another one down in front of them, shot from (x, z) without a sound. Twice in a row is no accident: they begin to see where it comes from. */
  private tally(j: number, x: number, z: number): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    const owner = u.owner[j];
    const near: number[] = [];
    for (let i = 0; i < u.count; i++) if (i !== j && u.alive[i] && u.owner[i] === owner && this.reacts(i) && Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j]) < 20) near.push(i);
    if (near.length === 0) return;
    let p = this.picked.get(owner);
    if (!p) this.picked.set(owner, (p = { n: 0, last: 0, counted: -VOLLEY, x, z, flare: 0, lit: -FLARE_GAP }));
    if (tick - p.last > PICKED_SEC * TICK_RATE) p.n = 0;
    p.last = tick;
    if (p.n > 0 && tick - p.counted < VOLLEY) return;
    p.counted = tick;
    p.n++;
    if (p.n < Math.max(2, sim.vision.wits.patience)) return;
    this.shaken.add(owner);
    // The more of them it hits, the better they know.
    [p.x, p.z] = this.guess(x, z, Math.max(2, 8 - 1.7 * p.n));
    const dark = sim.vision.lightAt(p.x, p.z) < 0.5;
    if (dark && !p.flare && tick - p.lit > FLARE_GAP && sim.economy.player(owner).flares > 0) p.flare = tick + Math.round(1.3 * TICK_RATE);
    near.sort((a, b) => Math.hypot(u.x[a] - u.x[j], u.z[a] - u.z[j]) - Math.hypot(u.x[b] - u.x[j], u.z[b] - u.z[j]) || a - b);
    this.bark(near[0], p.flare ? ['He’s out there in the dark! Get a light up!', 'They’re shooting from over there! Flare!'] : ['Stay down! He can see us and we can’t see him!', 'Heads down! Nobody goes out there!'], true);
    for (const i of near) this.alarm(i, p.x, p.z, 4 + ((i * 7) % 9));
  }

  /** A flare over (x, z), if they have one left and it's dark there. */
  light(owner: number, x: number, z: number): boolean {
    const { sim } = this;
    const stock = sim.economy.player(owner);
    if (stock.flares <= 0 || sim.vision.lightAt(x, z) >= 0.5) return false;
    stock.flares--;
    const p = this.picked.get(owner);
    if (p) p.lit = sim.tick;
    sim.vision.addFlare(x, z, owner);
    sim.traps.igniteNear(x, z, 1.5);
    sim.emit({ type: 'flare', owner, x, z });
    return true;
  }

  /** Roughly there: `off` tiles out at most. */
  private guess(x: number, z: number, off: number): [number, number] {
    const { rng, map } = this.sim;
    const a = rng.next() * Math.PI * 2;
    const r = Math.sqrt(rng.next()) * off;
    return [Math.min(Math.max(x + Math.cos(a) * r, 1), map.width - 1), Math.min(Math.max(z + Math.sin(a) * r, 1), map.height - 1)];
  }

  /** From being hit you know the direction, but not how far away they are. */
  private whence(x: number, z: number, sx: number, sz: number): [number, number] {
    const { rng, map } = this.sim;
    const d = Math.hypot(sx - x, sz - z) * (0.7 + rng.next() * 0.45);
    const a = Math.atan2(sx - x, sz - z) + (rng.next() - 0.5) * 0.35;
    return [Math.min(Math.max(x + Math.sin(a) * d, 1), map.width - 1), Math.min(Math.max(z + Math.cos(a) * d, 1), map.height - 1)];
  }

  private bark(i: number, lines: string[], loud = false): void {
    const u = this.sim.units;
    this.sim.emit({ type: 'bark', unit: i, owner: u.owner[i], text: lines[(i + this.sim.tick) % lines.length], loud });
  }

  // ------------------------------------------------------------------ special forces hold their fire

  sneaky(i: number): boolean {
    return this.sim.vision.sneaks(i);
  }

  /** Is soldier i keeping quiet: hidden, and nobody has started anything? */
  holding(i: number): boolean {
    const u = this.sim.units;
    const o = u.order[i];
    if (this.sim.tick < this.loose[i] || (o !== Order.Idle && o !== Order.Follow && o !== Order.Move) || !this.sneaky(i)) return false;
    return !this.sim.tactics.cover.inBase(u.owner[i], u.x[i], u.z[i]);
  }

  /** No point in hiding any more for `owner`'s special forces around (x, z). */
  loosen(owner: number, x: number, z: number, r: number): void {
    const u = this.sim.units;
    const t = this.sim.tick + LOOSE_TICKS;
    for (let i = 0; i < u.count; i++) {
      if (u.alive[i] && u.owner[i] === owner && this.loose[i] < t && this.sneaky(i) && Math.hypot(u.x[i] - x, u.z[i] - z) < r) this.loose[i] = t;
    }
  }

  // ------------------------------------------------------------------ every tick

  update(): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      if (this.reactAt[i] > 0 && tick >= this.reactAt[i]) {
        this.reactAt[i] = 0;
        this.react(i);
      }
      if (this.level[i] > 0 && tick >= this.until[i]) {
        if (this.level[i] > Alert.Wary || !this.shaken.has(u.owner[i])) this.level[i]--;
        this.until[i] = tick + WARY_TICKS;
      }
    }
    for (const [owner, p] of this.picked) {
      if (!p.flare || tick < p.flare) continue;
      p.flare = 0;
      this.light(owner, p.x, p.z);
    }
    for (const [i, c] of this.checks) this.goAndSee(i, c);
    for (const [i, p] of this.posts) this.stand(i, p);
    for (const p of this.parties.values()) if ((tick + p.id) % 5 === 0) this.manage(p);
    if (tick % 10 === 3) this.findBodies();
  }

  /** The news has sunk in. */
  private react(i: number): void {
    const { sim } = this;
    if (sim.devices.onErrand(i)) return;
    const u = sim.units;
    const act = this.minds.has(u.owner[i]);
    // On the way back to a post, or on a beat: that can wait.
    if (u.order[i] === Order.Move && act && this.posts.has(i)) {
      u.order[i] = Order.Idle;
      u.vx[i] = u.vz[i] = 0;
    }
    const o = u.order[i];
    if (o !== Order.Idle && o !== Order.Patrol) return;
    if (o === Order.Patrol) {
      if (!act) return;
      if (!this.posts.has(i)) this.posts.set(i, { x: u.patrolX[i], z: u.patrolZ[i], layer: 0, face: u.heading[i], scan: 0.5, beat: { x: u.goalX[i], z: u.goalZ[i] } });
      u.order[i] = Order.Idle;
      u.vx[i] = u.vz[i] = 0;
    } else if (act && !this.posts.has(i) && u.layer[i] === 0) {
      this.posts.set(i, { x: u.x[i], z: u.z[i], layer: 0, face: u.heading[i], scan: 0.5 });
    }
    u.heading[i] = turnToward(u.heading[i], Math.atan2(this.hintX[i] - u.x[i], this.hintZ[i] - u.z[i]), 2.4);
    sim.tactics.startle(i, this.hintX[i], this.hintZ[i]);
    if (act && u.layer[i] === 0) this.joinParty(i);
  }

  /** At a post, or on the way back to it. */
  private stand(i: number, p: Post): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    if ((tick + i) % 2 !== 0 || u.order[i] !== Order.Idle || u.target[i] >= 0 || sim.tied(i) || sim.devices.onErrand(i) || this.checks.has(i)) return;
    if (sim.tick < this.lookUntil[i] || this.level[i] === Alert.Alarmed) {
      u.heading[i] = turnToward(u.heading[i], Math.atan2(this.hintX[i] - u.x[i], this.hintZ[i] - u.z[i]), 6 * TICK_SEC);
      return;
    }
    if (this.partyOf[i] || sim.tactics.leg[i] !== Leg.None) return;
    if (Math.hypot(p.x - u.x[i], p.z - u.z[i]) > 1.2 || u.layer[i] !== p.layer) {
      if ((tick + i * 3) % 40 < 2) {
        // Unless somebody else has the spot, or it can't be reached any more: here will do.
        if (sim.setDestination(i, p.x, p.z, p.layer) && Math.hypot(u.goalX[i] - u.x[i], u.goalZ[i] - u.z[i]) >= 1) {
          u.order[i] = Order.Move;
          return;
        }
      }
      if (!p.beat) this.scan(i, p);
      return;
    }
    if (p.beat) {
      if (sim.setDestination(i, p.beat.x, p.beat.z, 0)) {
        u.order[i] = Order.Patrol;
        u.patrolX[i] = p.x;
        u.patrolZ[i] = p.z;
        this.posts.delete(i);
      }
      return;
    }
    this.scan(i, p);
  }

  /** Look slowly from one side to the other; more restlessly when something has happened. */
  private scan(i: number, p: Post): void {
    const { units: u, habits } = this.sim;
    if (habits.kind[i]) {
      // Not looking round for once: at the other one, or straight ahead.
      const j = habits.partnerOf(i);
      u.heading[i] = turnToward(u.heading[i], j >= 0 ? Math.atan2(u.x[j] - u.x[i], u.z[j] - u.z[i]) : p.face, 2.6 * TICK_SEC);
      return;
    }
    const wary = this.level[i] > Alert.Calm;
    const t = (this.sim.tick * TICK_SEC) / (wary ? 5 : 9 + (i % 5)) + i * 0.37;
    // Holds each end for a moment rather than swinging like a pendulum.
    const s = Math.max(-1, Math.min(1, Math.sin(t * Math.PI * 2) * 1.5));
    u.heading[i] = turnToward(u.heading[i], wrapAngle(p.face + s * p.scan * (wary ? 1.4 : 1)), (wary ? 3 : 1.6) * TICK_SEC);
  }

  /** Paused on a beat to look at something? Turns them to it. */
  pausing(i: number): boolean {
    const { units: u, habits } = this.sim;
    if (this.sim.tick >= this.lookUntil[i]) {
      const j = habits.partnerOf(i);
      if (j >= 0) u.heading[i] = turnToward(u.heading[i], Math.atan2(u.x[j] - u.x[i], u.z[j] - u.z[i]), 2.6 * TICK_SEC);
      return habits.kind[i] !== 0;
    }
    u.heading[i] = turnToward(u.heading[i], Math.atan2(this.hintX[i] - u.x[i], this.hintZ[i] - u.z[i]), 5 * TICK_SEC);
    return true;
  }

  // ------------------------------------------------------------------ going to look

  private leaveParty(i: number): void {
    const p = this.parties.get(this.partyOf[i]);
    this.partyOf[i] = 0;
    if (!p) return;
    p.ids = p.ids.filter((k) => k !== i);
    p.sent = p.sent.filter((k) => k !== i);
    if (p.ids.length === 0) this.parties.delete(p.id);
  }

  private joinParty(i: number): void {
    const u = this.sim.units;
    const { tick } = this.sim;
    const [x, z] = [this.hintX[i], this.hintZ[i]];
    let p = this.parties.get(this.partyOf[i]);
    if (!p) {
      for (const q of this.parties.values()) {
        if (q.owner !== u.owner[i] || !q.ids.some((k) => Math.hypot(u.x[k] - u.x[i], u.z[k] - u.z[i]) < 14)) continue;
        p = q;
        break;
      }
      if (p) p.ids.push(i);
      else {
        p = { id: this.nextId++, owner: u.owner[i], ids: [i], phase: 'cover', x, z, heard: tick, since: tick, sent: [], looks: 0 };
        this.parties.set(p.id, p);
      }
      this.partyOf[i] = p.id;
    }
    // Fresh news beats what they were working from.
    p.heard = tick;
    if (Math.hypot(p.x - x, p.z - z) > 4) {
      p.x = x;
      p.z = z;
      if (p.phase === 'look') {
        p.phase = 'cover';
        p.since = tick;
      }
    }
  }

  /** The nearest enemy this side can see around (x, z), or -1. */
  private known(owner: number, x: number, z: number, r: number): number {
    const u = this.sim.units;
    const seen = this.sim.vision.seen[owner];
    let best = -1;
    let bestD = r;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner || seen[j] !== 1 || !UNIT_TYPES[u.kind[j]].armed || UNIT_TYPES[u.kind[j]].fly) continue;
      const d = Math.hypot(u.x[j] - x, u.z[j] - z);
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    }
    return best;
  }

  private manage(p: Party): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    // Anyone with orders from higher up has gone with them.
    for (const i of [...p.ids]) if (!u.alive[i] || (u.order[i] !== Order.Idle && u.order[i] !== Order.AttackMove)) this.leaveParty(i);
    if (p.ids.length === 0) return;
    const lead = p.ids[0];
    const foe = this.known(p.owner, u.x[lead], u.z[lead], 30);
    const sec = (tick - p.since) * TICK_SEC;
    if (foe >= 0) {
      // There they are. Whoever can shoot does; the others close in, a few at a time.
      p.x = u.x[foe];
      p.z = u.z[foe];
      p.heard = tick;
      for (const i of p.ids) {
        this.level[i] = Alert.Alarmed;
        this.until[i] = tick + ALARM_TICKS;
        this.hintX[i] = p.x;
        this.hintZ[i] = p.z;
      }
      if (p.phase !== 'search' || sec > 6) this.send(p, p.ids.filter((i) => !sim.tactics.engaged(i)), true);
      return;
    }
    const near = p.sent.filter((i) => Math.hypot(u.x[i] - p.x, u.z[i] - p.z) < 4).length;
    if (p.phase === 'cover') {
      const quiet = (tick - p.heard) * TICK_SEC;
      if (quiet < (p.ids.length > 1 ? WAIT_SEC + (p.id % 3) * 0.4 : ALONE_SEC)) return;
      const shooter = this.picked.get(p.owner);
      if (shooter && shooter.n >= PINNED && tick - shooter.last < 40 * TICK_RATE) return;
      this.send(p, p.ids, false);
    } else if (p.phase === 'search') {
      if (near === 0 && sec < 22 && p.sent.some((i) => u.order[i] === Order.AttackMove)) return;
      p.phase = 'look';
      p.since = tick;
      p.looks = 0;
      this.lookRound(p);
    } else if (sec > 5.5) {
      p.since = tick;
      if (++p.looks < LOOKS && p.sent.length) this.lookRound(p);
      else this.standDown(p);
    }
  }

  /** Those nearest the spot go, bounding from cover to cover; the rest stay down and watch. */
  private send(p: Party, from: number[], hot: boolean): void {
    const { sim } = this;
    const u = sim.units;
    const byDist = [...from].sort((a, b) => Math.hypot(u.x[a] - p.x, u.z[a] - p.z) - Math.hypot(u.x[b] - p.x, u.z[b] - p.z) || a - b);
    const n = Math.min(MAX_SENT, p.ids.length > 1 ? Math.ceil(p.ids.length * 0.6) : 1);
    p.sent = byDist.slice(0, n);
    p.phase = 'search';
    p.since = sim.tick;
    if (p.sent.length === 0) return;
    sim.issueMove(p.sent, p.x, p.z, 0, 'attackMove');
    for (const i of p.sent) if (u.order[i] === Order.Move) u.order[i] = Order.AttackMove;
    this.bark(p.sent[0], hot ? ['Move in! Cover me!', 'Push them! Go, go!'] : p.sent.length > 1 ? ['You two, cover us. We take a look.', 'Spread out. Find them.'] : ['Going to look.']);
  }

  /** Look behind the nearest things somebody could hide behind. */
  private lookRound(p: Party): void {
    const { sim } = this;
    const u = sim.units;
    const { map, rng, tactics } = sim;
    p.sent.forEach((i, k) => {
      if (u.layer[i] !== 0) return;
      let best: [number, number] | null = null;
      let bestScore = -1;
      const base = ((k + p.looks * 0.5) / Math.max(1, p.sent.length)) * Math.PI * 2;
      for (let n = 0; n < 6; n++) {
        const a = base + (rng.next() - 0.5) * 1.4;
        const r = 2.5 + rng.next() * 5;
        const [x, z] = [p.x + Math.sin(a) * r, p.z + Math.cos(a) * r];
        if (!map.walkableAt(x, z, 0, p.owner)) continue;
        const score = tactics.cover.against(x, z, p.x - x, p.z - z) + rng.next() * 0.3;
        if (score > bestScore) {
          bestScore = score;
          best = [x, z];
        }
      }
      if (best && sim.setDestination(i, best[0], best[1], 0)) u.order[i] = Order.AttackMove;
    });
  }

  private standDown(p: Party): void {
    const { sim } = this;
    this.bark(p.sent[0] ?? p.ids[0], ['Nothing here. Back to your posts.', 'They are gone. Stay sharp.']);
    for (const i of [...p.ids]) {
      this.level[i] = Alert.Wary;
      this.until[i] = sim.tick + WARY_TICKS;
      this.leaveParty(i);
      if (sim.units.order[i] === Order.AttackMove) sim.units.order[i] = Order.Idle;
    }
  }

  /** Bodies that have been come across already: no news any more. */
  readonly found = new Set<number>();

  /** From how far off a body lying there is noticed: a long way in the light, only close by in the dark. */
  private bodyRange(b: Body): number {
    return BODY_RANGE * (0.35 + 0.65 * this.sim.vision.lightAt(b.x, b.z));
  }

  /** Is a body out of sight where it is now: in the dark and tucked in beside something? */
  wellHidden(b: Body): boolean {
    const { sim } = this;
    if (this.bodyRange(b) > 6.5) return false;
    let shelter = 0;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      if (!sim.vision.sightline(b.x, b.z, b.elev + 0.3, b.x + Math.sin(a) * 2.6, b.z + Math.cos(a) * 2.6, b.elev + 0.8)) shelter++;
    }
    return shelter >= 3;
  }

  /** Somebody comes across a comrade who was killed quietly. */
  private findBodies(): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    for (let b = this.bodies.length - 1; b >= 0; b--) {
      const body = this.bodies[b];
      if (tick - body.at > BODY_TICKS && !body.by) {
        this.bodies.splice(b, 1);
        this.found.delete(body.id);
        continue;
      }
      if (this.found.has(body.id)) continue;
      if (tick - body.at < 2 * TICK_RATE) continue;
      const r = this.bodyRange(body);
      for (let i = 0; i < u.count; i++) {
        if (!u.alive[i] || u.owner[i] !== body.owner || !this.reacts(i) || sim.hands.held[i] || Math.hypot(u.x[i] - body.x, u.z[i] - body.z) > r) continue;
        if (!sim.vision.lookingAt(i, body.x, body.z)) continue;
        this.found.add(body.id);
        if (this.level[i] === Alert.Alarmed) break;
        this.bark(i, ['Man down! Somebody is in here!', 'He is dead. Sound off, everyone!'], true);
        const [x, z] = this.guess(body.x, body.z, 5);
        this.alarm(i, x, z);
        this.shout(u.owner[i], u.x[i], u.z[i], x, z, 18);
        break;
      }
    }
  }

  /** Mix everything that decides what happens next into a state hash. */
  hash(mix: (v: number) => void): void {
    const u = this.sim.units;
    mix(this.parties.size * 4096 + this.posts.size);
    for (let i = 0; i < u.count; i++) if (u.alive[i] && (this.level[i] || this.partyOf[i])) mix(i * 4096 + this.level[i] + this.partyOf[i] * 4);
    for (const [i, c] of this.checks) mix(i * 4096 + Math.round(c.x * 16) + Math.round(c.z * 16) * 64 + c.there);
    for (const b of this.bodies) mix(Math.round(b.x * 256) + Math.round(b.z * 256) * 7 + b.by);
  }
}
