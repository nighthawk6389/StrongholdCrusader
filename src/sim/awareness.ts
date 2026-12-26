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

interface Body {
  x: number;
  z: number;
  owner: number;
  at: number;
}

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
const BODY_TICKS = 150 * TICK_RATE;
const BODY_RANGE = 12;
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
  /** Sides that act on what they notice by themselves. (The player's soldiers take cover, but wait for orders.) */
  readonly minds = new Set<number>([2]);
  /** How far noise carries, as a share of normal (wind), and the tick until which something louder covers it. */
  hush = 1;
  din = 0;
  private nextId = 1;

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
      this.leaveParty(i);
      this.lookUntil[i] = 0;
    }
  }

  onSpawn(i: number): void {
    if (i < 0) return;
    this.level[i] = Alert.Calm;
    this.until[i] = this.reactAt[i] = this.lookUntil[i] = this.heardAt[i] = this.struckAt[i] = this.loose[i] = this.partyOf[i] = 0;
    this.posts.delete(i);
  }

  // ------------------------------------------------------------------ what they notice

  /** Has this soldier no idea that `by` is there (or not taken it in yet)? */
  unaware(i: number, by: number): boolean {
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
    const covered = tick < this.din;
    const r = (silenced ? QUIET : covered ? DIN : LOUD) * this.hush;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner) continue;
      const dx = u.x[j] - x;
      const dz = u.z[j] - z;
      if (Math.abs(dx) > r || Math.abs(dz) > r) continue;
      const d = Math.hypot(dx, dz);
      if (d > r) continue;
      if (silenced) this.curious(j, x, z);
      else if (!this.engrossed(j)) {
        const [ex, ez] = this.guess(x, z, d * 0.12);
        this.alarm(j, ex, ez, 3 + Math.round(d * 0.4) + ((j * 7) % 5));
      }
    }
  }

  /** Something clinked. */
  noise(owner: number, x: number, z: number, r: number): void {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) if (u.alive[j] && u.owner[j] !== owner && Math.hypot(u.x[j] - x, u.z[j] - z) < r) this.curious(j, x, z);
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

  /** Soldier j was killed, by somebody at (x, z) if that is known. */
  died(j: number, x: number, z: number, known: boolean): void {
    if (this.sim.tick < this.din) known = false;
    const u = this.sim.units;
    this.leaveParty(j);
    this.posts.delete(j);
    this.level[j] = Alert.Calm;
    if (!this.sim.tactics.eligible(j)) return;
    const { tick } = this.sim;
    this.bodies.push({ x: u.x[j], z: u.z[j], owner: u.owner[j], at: tick });
    if (this.bodies.length > 40) this.bodies.shift();
    // Whoever saw them go down knows roughly where it came from, and says so unless they're in the thick of it already.
    const calling: number[] = [];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== u.owner[j]) continue;
      const dx = u.x[i] - u.x[j];
      const dz = u.z[i] - u.z[j];
      if (Math.abs(dx) > 10 || Math.abs(dz) > 10) continue;
      const d = Math.hypot(dx, dz);
      if (d > 10 || (d > 3.5 && !this.sim.vision.lookingAt(i, u.x[j], u.z[j]))) continue;
      const [ex, ez] = known ? this.whence(u.x[j], u.z[j], x, z) : [u.x[j], u.z[j]];
      if (!this.engrossed(i)) calling.push(i, ex, ez);
      if (this.level[i] < Alert.Alarmed) this.bark(i, ['Man down!', 'They got him! Get down!', 'Sniper!'].slice(known ? 0 : 1), true);
      this.alarm(i, ex, ez, 3 + ((i * 7) % 6));
    }
    for (let k = 0; k < calling.length; k += 3) this.shout(u.owner[j], u.x[calling[k]], u.z[calling[k]], calling[k + 1], calling[k + 2]);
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
        this.level[i]--;
        this.until[i] = tick + WARY_TICKS;
      }
    }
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
    if ((tick + i) % 2 !== 0 || u.order[i] !== Order.Idle || u.target[i] >= 0 || sim.tied(i) || sim.devices.onErrand(i)) return;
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
    const u = this.sim.units;
    const wary = this.level[i] > Alert.Calm;
    const t = (this.sim.tick * TICK_SEC) / (wary ? 5 : 9 + (i % 5)) + i * 0.37;
    // Holds each end for a moment rather than swinging like a pendulum.
    const s = Math.max(-1, Math.min(1, Math.sin(t * Math.PI * 2) * 1.5));
    u.heading[i] = turnToward(u.heading[i], wrapAngle(p.face + s * p.scan * (wary ? 1.4 : 1)), (wary ? 3 : 1.6) * TICK_SEC);
  }

  /** Paused on a beat to look at something? Turns them to it. */
  pausing(i: number): boolean {
    if (this.sim.tick >= this.lookUntil[i]) return false;
    const u = this.sim.units;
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

  /** Somebody comes across a comrade who was killed quietly. */
  private findBodies(): void {
    const { sim } = this;
    const u = sim.units;
    const { tick } = sim;
    for (let b = this.bodies.length - 1; b >= 0; b--) {
      const body = this.bodies[b];
      if (tick - body.at > BODY_TICKS) {
        this.bodies.splice(b, 1);
        continue;
      }
      if (tick - body.at < 2 * TICK_RATE) continue;
      const r = BODY_RANGE * (0.35 + 0.65 * sim.vision.lightAt(body.x, body.z));
      for (let i = 0; i < u.count; i++) {
        if (!u.alive[i] || u.owner[i] !== body.owner || !this.reacts(i) || Math.hypot(u.x[i] - body.x, u.z[i] - body.z) > r) continue;
        if (!sim.vision.lookingAt(i, body.x, body.z)) continue;
        this.bodies.splice(b, 1);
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
  }
}
