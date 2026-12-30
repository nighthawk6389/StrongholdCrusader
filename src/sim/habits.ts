import type { Post } from './awareness';
import { TICK_RATE } from './clock';
import type { Sim } from './sim';
import { UNIT_TYPES, UnitKind } from './unitTypes';
import { MAX_UNITS, Order } from './units';

/**
 * What sentries do when nothing happens. They light a cigarette, talk to whoever stands next to them, nod off in the
 * small hours, and every so often a whistle sends them to each other's posts. While they're at it they notice less, so
 * it pays to watch them for a while before you move. Anything out of the ordinary puts an end to it.
 *
 * It all hangs on the clock and on who they are, not on the battle's dice, so battles run as they would without it.
 */
export const Habit = { None: 0, Smoke: 1, Chat: 2, Doze: 3 } as const;

/** What's left of their eyes, ears and quickness, as shares of the usual. */
export interface Dulled {
  keen: number;
  reach: number;
  ears: number;
}

const DULLED: readonly Dulled[] = [
  { keen: 1, reach: 1, ears: 1 },
  // The glow spoils their eyes for the dark.
  { keen: 0.6, reach: 0.7, ears: 0.85 },
  // Eyes on each other, and they talk over your footsteps.
  { keen: 0.55, reach: 0.75, ears: 0.45 },
  { keen: 0.3, reach: 0.25, ears: 0.35 },
];

/** Near enough to talk. */
const TALK = 4.6;
/** Two posts that change places are this far apart. */
const SWAP_MIN = 3.5;
const SWAP_MAX = 17;
export const SHIFT_SEC = 110;
const FIRST_SHIFT_SEC = 70;
/** Somebody on their rounds wakes a sleeper from this close. */
const NUDGE = 2.4;
const SNORE_TICKS = 66;
/** Seconds between two lines of a talk. */
const LINE_SEC = 3;

const TALKS: readonly (readonly string[])[] = [
  ['Did you eat?', 'If you can call it that.'],
  ['What do they want with this place?', 'Nobody tells me anything.', 'Nobody tells them either, I think.'],
  ['My brother has a boat.', 'You do not have a brother.', 'Then I have a boat.'],
  ['How long until the change?', 'Long enough.'],
  ['Did you hear that?', 'That was you.', 'Right.'],
  ['I put in for leave.', 'And?', 'I am standing here, am I not?'],
  ['They say we move out next week.', 'They said that last week.'],
  ['Is it true, about the colonel?', 'Which part?', 'Any of it.'],
  ['Got a light?', 'You owe me three already.'],
  ['Stand up straight. The sergeant is about.', 'The sergeant is asleep.', 'With one eye open.'],
  ['There is sand in my boots.', 'There is sand in everything.'],
  ['If they come, which way do they come?', 'Not this way.', 'Why not?', 'Because we are here.'],
];
const NIGHT_TALKS: readonly (readonly string[])[] = [
  ['Cold tonight.', 'It is a desert. It is cold every night.'],
  ['You can see every star from here.', 'I would rather see my bed.'],
  ['Wake me if somebody comes.', 'Wake yourself.'],
];

export class Habits {
  readonly kind = new Uint8Array(MAX_UNITS);
  /** Tick it began, and tick it ends. */
  readonly since = new Int32Array(MAX_UNITS);
  private readonly until = new Int32Array(MAX_UNITS);
  /** Not before this tick, the next time (0 = hasn't been thought about). */
  private readonly next = new Int32Array(MAX_UNITS);
  /** Who they're talking to (unit + 1), and about what. */
  private readonly partner = new Int32Array(MAX_UNITS);
  private readonly topic = new Uint8Array(MAX_UNITS);
  /** Tick of the next change of shift (0 = they don't have shifts), and when the last one began. */
  shiftAt = 0;
  shiftSince = -1e6;

  constructor(private readonly sim: Sim) {}

  onSpawn(i: number): void {
    this.kind[i] = this.since[i] = this.until[i] = this.next[i] = this.partner[i] = 0;
  }

  /** From now on they change shifts. */
  startShifts(): void {
    this.shiftAt = this.sim.tick + FIRST_SHIFT_SEC * TICK_RATE;
  }

  /** Seconds until they change shifts, or null. */
  get untilShift(): number | null {
    return this.shiftAt > 0 ? Math.max(0, (this.shiftAt - this.sim.tick) / TICK_RATE) : null;
  }

  dulled(i: number): Dulled {
    return DULLED[this.kind[i]];
  }

  /** Fast asleep: they can be taken from any side. */
  asleep(i: number): boolean {
    return this.kind[i] === Habit.Doze;
  }

  /** The one soldier i is talking to, or -1. */
  partnerOf(i: number): number {
    return this.kind[i] === Habit.Chat ? this.partner[i] - 1 : -1;
  }

  /** Is it soldier i who is talking just now? */
  speaking(i: number): boolean {
    const j = this.partnerOf(i);
    if (j < 0) return false;
    const n = Math.floor((this.sim.tick - this.since[i] - TICK_RATE) / (LINE_SEC * TICK_RATE));
    return n >= 0 && n < this.lines(i).length && (n % 2 === 0) === i < j;
  }

  private lines(i: number): readonly string[] {
    const t = this.topic[i];
    return t < TALKS.length ? TALKS[t] : NIGHT_TALKS[t - TALKS.length];
  }

  /** 0..1, the same every time for the same soldier and `n`. */
  private luck(i: number, n: number): number {
    let h = Math.imul(i + 11, 0x9e3779b1) ^ Math.imul(n + 7, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  }

  /** Nothing on their mind, and standing where they belong. */
  private free(i: number): boolean {
    const { awareness, units: u, hands, devices, tactics } = this.sim;
    return (
      u.alive[i] === 1 &&
      (u.order[i] === Order.Idle || u.order[i] === Order.Patrol) &&
      awareness.level[i] === 0 &&
      awareness.reactAt[i] === 0 &&
      this.sim.tick >= awareness.lookUntil[i] &&
      !awareness.checks.has(i) &&
      !awareness.partyOf[i] &&
      u.target[i] < 0 &&
      u.suppressed[i] <= 0 &&
      !hands.held[i] &&
      !devices.onErrand(i) &&
      tactics.eligible(i)
    );
  }

  private stop(i: number): void {
    if (!this.kind[i]) return;
    const { tick } = this.sim;
    const slack = Math.max(0.1, this.sim.vision.wits.slack);
    this.kind[i] = Habit.None;
    this.partner[i] = 0;
    this.next[i] = tick + Math.round(((22 + 45 * this.luck(i, tick)) / slack) * TICK_RATE);
  }

  private start(i: number, kind: number, sec: number, partner = -1, topic = 0): void {
    const { tick } = this.sim;
    this.kind[i] = kind;
    this.since[i] = tick;
    this.until[i] = tick + Math.round(sec * TICK_RATE);
    this.partner[i] = partner + 1;
    this.topic[i] = topic;
  }

  private bark(i: number, text: string, loud = false): void {
    this.sim.emit({ type: 'bark', unit: i, owner: this.sim.units.owner[i], text, loud });
  }

  private heard(i: number, what: 'light' | 'snore'): void {
    const u = this.sim.units;
    this.sim.emit({ type: 'habit', what, unit: i, x: u.x[i], z: u.z[i] });
  }

  update(): void {
    const { sim } = this;
    const { units: u, awareness } = sim;
    const { tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!this.kind[i]) continue;
      const with_ = this.partner[i] - 1;
      if (!this.free(i) || (with_ >= 0 && this.kind[with_] !== Habit.Chat)) this.stop(i);
      else if (tick >= this.until[i]) this.stop(i);
      else if (with_ > i) this.talk(i, with_);
      else if (this.kind[i] === Habit.Doze) {
        if ((tick - this.since[i]) % SNORE_TICKS === 50) this.heard(i, 'snore');
        if ((tick + i) % TICK_RATE === 0) this.nudge(i);
      }
    }
    if (this.shiftAt > 0 && tick >= this.shiftAt) this.change();
    for (const [i, p] of awareness.posts) if ((tick + i * 7) % TICK_RATE === 0) this.consider(i, p);
    if (tick % TICK_RATE === 4) {
      // Those on their rounds take a break at either end.
      for (let i = 0; i < u.count; i++) {
        if (!u.alive[i] || u.order[i] !== Order.Patrol || !awareness.minds.has(u.owner[i])) continue;
        const end = Math.min(Math.hypot(u.goalX[i] - u.x[i], u.goalZ[i] - u.z[i]), Math.hypot(u.patrolX[i] - u.x[i], u.patrolZ[i] - u.z[i]));
        if (end < 1.6) this.consider(i, null);
      }
    }
  }

  /** This one takes no breaks: there's a rhythm to their rounds, and somebody may be counting on it. */
  steady(i: number): void {
    this.next[i] = 0x7fffffff;
  }

  /** Time for something? `p`: the post they stand at (null = on their rounds). */
  private consider(i: number, p: Post | null): void {
    const { sim } = this;
    const { units: u, awareness } = sim;
    const { tick } = sim;
    const { slack } = sim.vision.wits;
    if (this.kind[i] || !awareness.minds.has(u.owner[i]) || p?.strict || u.kind[i] === UnitKind.Commander || UNIT_TYPES[u.kind[i]].vehicle) return;
    if (!this.next[i]) this.next[i] = tick + Math.round((6 + 40 * this.luck(i, 1)) * TICK_RATE);
    if (tick < this.next[i] || slack <= 0 || !this.free(i)) return;
    if (p && (p.beat || u.order[i] !== Order.Idle || Math.hypot(p.x - u.x[i], p.z - u.z[i]) > 1.3)) return;
    const roll = this.luck(i, tick);
    const night = sim.cycle.daylight < 0.3;
    const mate = this.mate(i, !p);
    if (mate >= 0 && roll < 0.6) {
      const all = night ? [...TALKS, ...NIGHT_TALKS] : TALKS;
      const topic = Math.floor(this.luck(i + mate, tick) * all.length) % all.length;
      const sec = all[topic].length * LINE_SEC + 2.5 + 3 * roll;
      this.start(i, Habit.Chat, sec, mate, topic);
      this.start(mate, Habit.Chat, sec, i, topic);
    } else if (p && night && this.luck(i, 2) < 0.32 * slack && roll < 0.85) {
      this.start(i, Habit.Doze, 18 + 22 * this.luck(i, tick + 1));
    } else if (this.luck(i, 3) < 0.65) {
      this.start(i, Habit.Smoke, 13 + 8 * this.luck(i, tick + 2));
      this.heard(i, 'light');
    } else this.next[i] = tick + 12 * TICK_RATE;
  }

  /** Somebody near enough to talk to who has nothing better to do. */
  private mate(i: number, walking: boolean): number {
    const { units: u, awareness, vision } = this.sim;
    let best = -1;
    let bestD = walking ? 2.6 : TALK;
    for (let j = 0; j < u.count; j++) {
      if (j === i || !u.alive[j] || u.owner[j] !== u.owner[i] || u.layer[j] !== u.layer[i] || this.kind[j] || u.kind[j] === UnitKind.Commander) continue;
      const d = Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]);
      if (d >= bestD || UNIT_TYPES[u.kind[j]].vehicle || !this.free(j)) continue;
      const p = awareness.posts.get(j);
      if (walking ? u.order[j] !== Order.Patrol : !p || p.beat || p.strict || u.order[j] !== Order.Idle) continue;
      if (!vision.sightline(u.x[i], u.z[i], u.elev[i] + 0.8, u.x[j], u.z[j], u.elev[j] + 0.8)) continue;
      bestD = d;
      best = j;
    }
    return best;
  }

  /** The next line, if it's time for one. */
  private talk(i: number, j: number): void {
    const t = this.sim.tick - this.since[i] - TICK_RATE;
    if (t < 0 || t % (LINE_SEC * TICK_RATE) !== 0) return;
    const n = t / (LINE_SEC * TICK_RATE);
    const lines = this.lines(i);
    if (n < lines.length) this.bark(n % 2 ? j : i, lines[n]);
  }

  private nudge(i: number): void {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) {
      if (j === i || !u.alive[j] || u.owner[j] !== u.owner[i] || u.layer[j] !== u.layer[i] || this.kind[j] === Habit.Doze) continue;
      // Whoever has just been standing next to him all along lets him sleep.
      if (Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]) > NUDGE || Math.hypot(u.x[j] - u.px[j], u.z[j] - u.pz[j]) < 0.02) continue;
      this.stop(i);
      this.bark(j, ['Wake up. You want the sergeant to see you?', 'On your feet. Morning is hours away.'][(i + j) % 2]);
      return;
    }
  }

  /** The whistle: those on the ground go to each other's posts. Not while there is trouble. */
  private change(): void {
    const { sim } = this;
    const { units: u, awareness } = sim;
    const { tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || !awareness.minds.has(u.owner[i]) || awareness.level[i] === 0) continue;
      this.shiftAt = tick + 20 * TICK_RATE;
      return;
    }
    this.shiftAt = tick + SHIFT_SEC * TICK_RATE;
    const men = [...awareness.posts].filter(([i, p]) => awareness.minds.has(u.owner[i]) && p.layer === 0 && !p.beat && !p.strict && this.free(i) && u.order[i] === Order.Idle && u.kind[i] !== UnitKind.Commander).sort((a, b) => a[0] - b[0]);
    const pairs: [number, number][] = [];
    const taken = new Set<number>();
    for (const [i, p] of men) {
      if (taken.has(i)) continue;
      let best = -1;
      let bestD = SWAP_MAX;
      for (const [j, q] of men) {
        const d = Math.hypot(p.x - q.x, p.z - q.z);
        if (j === i || taken.has(j) || u.kind[j] !== u.kind[i] || u.owner[j] !== u.owner[i] || d < SWAP_MIN || d >= bestD) continue;
        bestD = d;
        best = j;
      }
      if (best < 0) continue;
      taken.add(i).add(best);
      pairs.push([i, best]);
    }
    if (!pairs.length) return;
    this.shiftSince = tick;
    for (const [i, j] of pairs) {
      const [p, q] = [awareness.posts.get(i)!, awareness.posts.get(j)!];
      awareness.posts.set(i, { ...q });
      awareness.posts.set(j, { ...p });
      for (const k of [i, j]) {
        this.stop(k);
        this.next[k] = Math.max(this.next[k], tick + Math.round((14 + 20 * this.luck(k, tick)) * TICK_RATE));
      }
    }
    // One whistle for every camp.
    const heard: { x: number; z: number }[] = [];
    for (const [i] of pairs) {
      if (heard.some((h) => Math.hypot(h.x - u.x[i], h.z - u.z[i]) < 26)) continue;
      heard.push({ x: u.x[i], z: u.z[i] });
      sim.emit({ type: 'shift', owner: u.owner[i], x: u.x[i], z: u.z[i] });
      this.bark(i, ['Change of shift!', 'All change!'][i % 2], true);
    }
  }
}
