import { Posture } from '../../sim/units';
import { addClip, Fade, flat, settle, STRIDE, turn, type Clip, type Clips, type Flat } from './motion';
import { Bone } from './soldierModel';

/** What the body is asked to do this frame. Metres and seconds, in his own frame. */
export interface Wish {
  /** Speed over the ground to his left and ahead. */
  side: number;
  fwd: number;
  /** How far he turned since the last frame (+ = to the left). */
  turned: number;
  posture: number;
  /** 0..1: rifle at the shoulder. */
  aim: number;
  /** Keeping his head down. */
  low: boolean;
  /** Busy with both hands: digging, or kneeling at something on the ground. */
  work: 'dig' | 'fix' | null;
}

/** Every clip the animator plays. All of them have to be in the file. */
const NAMES = [
  'walk', 'jog', 'run', 'sprint', 'lowwalk', 'lowrun', 'idle1', 'idle2', 'idle3', 'ready', 'kneelDown', 'kneel', 'kneelUp', 'getDown', 'prone', 'crawl', 'getUp',
  'go', 'halt', 'radio', 'throw', 'duck', 'fallBack1', 'fallBack2', 'fallFront1', 'fallFront2', 'fallSide1', 'fallSide2', 'dig',
] as const;
export type ClipName = (typeof NAMES)[number];
export type MoveSet = Record<ClipName, Clip>;

/** Ways to go down, by how he ends up lying: face down, on the back, on the side (as in `fallen.ts`). */
export const FALLS: readonly (readonly ClipName[])[] = [['fallFront1', 'fallFront2'], ['fallBack1', 'fallBack2'], ['fallSide1', 'fallSide2']];

/** The clips by name, or an error naming what's missing. */
export function moveSet(clips: Clips): MoveSet {
  const missing = NAMES.filter((n) => !clips.has(n));
  if (missing.length) throw new Error(`no clip for ${missing.join(', ')}`);
  return Object.fromEntries(NAMES.map((n) => [n, clips.get(n)!])) as MoveSet;
}

const IDLES = ['idle1', 'idle2', 'idle3'] as const;
const HIGH = ['walk', 'jog', 'run', 'sprint'] as const;
const LOW = ['lowwalk', 'lowrun'] as const;
const LEGS = [Bone.ThighR, Bone.ShinR, Bone.FootR, Bone.ThighL, Bone.ShinL, Bone.FootL];

/** Moving, or standing: 'up'. Changing between postures: 'shift'. */
type State = 'up' | 'kneel' | 'prone' | 'work' | 'shift';

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
const smooth = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

/**
 * Plays recorded movement for one body, minus what depends on the weapon: picks and mixes clips by speed and
 * posture, keeps the feet in step with the ground, and goes through a recorded change when the posture changes.
 */
export class Animator {
  /** This frame's pose: hips, then a turn for every bone (whole body, as in the clips). */
  readonly pose: Flat = flat();
  /** 0 = standing still, 1 = on the move. */
  moving = 0;
  /** 0..1 through the two steps of a stride; a foot comes down at 0 (left) and 0.5 (right). */
  phase: number;
  state: State = 'up';
  /** 0..1: how far down he is on the way to lying flat. */
  lying = 0;
  /** How much each foot (right, left) is turned against the body while it catches up with a turn on the spot, and how high it is lifted for that. */
  readonly lag = [0, 0];
  readonly lift = [0, 0];

  /** Upright, and bent low. */
  private high: Gaits;
  private bent: Gaits;
  private raw: Flat = flat();
  private last: Flat = flat();
  private fade = new Fade();
  private fresh = true;
  private low = 0;
  private aim = 0;
  /** Where he's heading: angle from straight ahead. */
  private way = 0;
  private back = false;
  private idle: number;
  private clock: number;
  private via: Clip | null = null;
  private to: State = 'up';
  private at = 0;
  private stepping = 0;
  private wasPhase = 0;
  /** Feet that came down this frame: right, left. */
  readonly landed = [false, false];

  constructor(
    private set: MoveSet,
    seed = 0,
  ) {
    this.high = new Gaits(HIGH.map((n) => set[n]));
    this.bent = new Gaits(LOW.map((n) => set[n]));
    this.phase = (seed * 0.37) % 1;
    this.idle = seed % IDLES.length;
    this.clock = (seed * 1.73) % 20;
  }

  /** `dt`: seconds for easing; `gameDt`: seconds the world moved on (0 while paused). */
  update(w: Wish, dt: number, gameDt: number): void {
    const { set, pose, last } = this;
    const ease = (from: number, to: number, rate: number): number => from + (to - from) * (1 - Math.exp(-rate * dt));
    const speed = Math.hypot(w.side, w.fwd);
    const go = speed > 0.15;
    this.moving = ease(this.moving, go ? 1 : 0, go ? 11 : 8);
    this.aim = ease(this.aim, w.aim, 9);
    const crouched = w.posture === Posture.Kneel || w.low;
    this.low = ease(this.low, crouched ? 1 : w.aim > 0.5 && go ? 0.55 : 0, 7);
    this.clock += gameDt;

    // Which way he's going. Backwards is walking the other way round.
    if (go) {
      const a = Math.atan2(w.side, w.fwd);
      if (this.back ? Math.abs(a) < 1.45 : Math.abs(a) > 1.95) this.back = !this.back;
      const b = this.back ? a - Math.PI * Math.sign(a) : a;
      this.way = this.moving < 0.15 ? b : ease(this.way, b, 9);
    } else this.way = ease(this.way, 0, 6);

    // What he should be doing, and how to get there.
    const still = this.moving < 0.35;
    const want: State = w.work ? 'work' : w.posture === Posture.Prone ? 'prone' : w.posture === Posture.Kneel && still ? 'kneel' : 'up';
    if (this.fresh) this.state = this.to = want;
    else if (want !== (this.state === 'shift' ? this.to : this.state)) this.change(want, w);
    if (this.state === 'shift') this.shift(go, gameDt);

    this.stride(speed, gameDt);
    this.build(w);
    settle(pose);
    this.fade.apply(pose, dt);
    last.set(pose);
    const flat = this.state === 'prone' || (this.state === 'shift' && this.via !== set.kneelDown && this.via !== set.kneelUp);
    this.lying = ease(this.lying, flat ? smooth((0.66 - pose[1]) / 0.36) : 0, 14);

    this.pivot(w.turned, dt);
    if (this.fresh) {
      this.fresh = false;
      this.fade.stop();
      this.lag.fill(0);
    }
    this.warp();
  }

  /** Switch what's playing without a jump. */
  private cut(state: State, sec: number): void {
    this.state = state;
    this.fading = sec;
  }
  private fading = 0;

  private change(want: State, w: Wish): void {
    const { set } = this;
    const now = this.state === 'shift' ? this.to : this.state;
    const hips = this.last[1];
    const via = (c: Clip, from = 0): void => {
      this.via = c;
      this.to = want;
      this.at = hips > set.idle3.data[1] - 0.06 ? from : meet(c, hips);
      this.cut('shift', 0.22);
    };
    if (want === 'prone') via(set.getDown);
    else if (now === 'prone') via(set.getUp);
    else if (want === 'kneel' || (want === 'work' && w.work === 'fix')) via(set.kneelDown);
    // Off at a crouch: no need to stand up first.
    else if (now === 'kneel' && (w.posture !== Posture.Kneel || w.work)) via(set.kneelUp);
    else this.cut((this.to = want), 0.32);
  }

  private shift(go: boolean, gameDt: number): void {
    const c = this.via!;
    // In a fight nobody takes his time; hurry even more when he has to move.
    this.at += gameDt * (c === this.set.getDown ? 2.3 : c === this.set.getUp ? 2.1 : 1.6) * (go ? 1.35 : 1);
    const hips = c.data[Math.min(c.frames - 1, Math.floor(this.at * c.fps)) * STRIDE + 1];
    const up = this.to !== 'prone';
    const early = up && ((this.to === 'kneel' && c === this.set.getUp && hips > 0.5) || (go && this.to === 'up' && hips > 0.72));
    if (this.at < c.sec && !early) return;
    this.cut(this.to, early ? 0.35 : 0.25);
  }

  /** Move the stride on by the ground he covered. */
  private stride(speed: number, gameDt: number): void {
    const { crawl } = this.set;
    this.wasPhase = this.phase;
    // Bigger steps the faster he goes.
    const len = this.state === 'prone' ? crawl.speed * crawl.sec : this.high.at(speed).stride * (1 - this.low) + this.bent.at(speed).stride * this.low;
    if (speed > 0.15) this.phase += ((this.back ? -1 : 1) * speed * gameDt) / len;
    const p = this.wasPhase;
    const q = this.phase;
    const on = this.moving > 0.5 && this.state === 'up' && gameDt > 0;
    this.landed[1] = on && Math.floor(p) !== Math.floor(q);
    this.landed[0] = on && Math.floor(p + 0.5) !== Math.floor(q + 0.5);
  }

  private first = true;
  private add(c: Clip, at: number, k: number): void {
    if (k < 0.004) return;
    addClip(this.pose, c, at, k, this.first);
    this.first = false;
  }

  /** Mix the clips for this frame into `pose`. */
  private build(w: Wish): void {
    const { set, pose, state } = this;
    const m = smooth(this.moving);
    this.first = true;
    if (state === 'shift') this.add(this.via!, this.at, 1);
    else if (state === 'work') this.add(w.work === 'fix' || (!w.work && this.last[1] < 0.7) ? set.kneel : set.dig, this.clock, 1);
    else if (state === 'kneel') this.add(set.kneel, this.clock * 0.6, 1);
    else if (state === 'prone') {
      this.add(set.prone, 0, 1 - m);
      this.add(set.crawl, this.phase * set.crawl.sec, m);
    } else {
      // (`stride` has just looked up the gaits for this speed.)
      const { high, bent, phase, low } = this;
      this.add(high.a, phase * high.a.sec, m * (1 - low) * (1 - high.k));
      this.add(high.b, phase * high.b.sec, m * (1 - low) * high.k);
      this.add(bent.a, phase * bent.a.sec, m * low * (1 - bent.k));
      this.add(bent.b, phase * bent.b.sec, m * low * bent.k);
      const ready = Math.max(0.62 * smooth(this.aim), low);
      this.add(set[IDLES[this.idle]], this.clock, (1 - m) * (1 - ready));
      this.add(set.ready, this.clock, (1 - m) * ready);
    }
    if (this.fading) {
      settle(pose);
      this.raw.set(pose);
      if (!this.fresh) this.fade.start(this.last, this.raw, this.fading);
      this.fading = 0;
    }
  }

  /** Turning on the spot: the feet stay where they are until they've fallen behind, then step round one by one. */
  private pivot(turned: number, dt: number): void {
    const { lag, lift } = this;
    const free = this.state === 'up' || this.state === 'work';
    lift[0] = lift[1] = 0;
    if (!free || this.moving > 0.5) {
      for (let k = 0; k < 2; k++) lag[k] *= Math.exp(-12 * dt);
      this.stepping = 0;
      return;
    }
    for (let k = 0; k < 2; k++) lag[k] = clamp(lag[k] - turned, -0.9, 0.9);
    const most = Math.max(Math.abs(lag[0]), Math.abs(lag[1]));
    if (!this.stepping && most > 0.32) this.stepping = 0.001;
    if (!this.stepping) return;
    this.stepping += dt / 0.42;
    // Start with the foot on the side he turns to.
    const lead = lag[0] + lag[1] > 0 ? 0 : 1;
    const s = this.stepping;
    for (let k = 0; k < 2; k++) {
      const u = clamp((s - (k === lead ? 0 : 0.42)) / 0.58, 0, 1);
      if (u <= 0 || u >= 1) continue;
      lag[k] *= Math.exp(-14 * dt);
      lift[k] = Math.sin(u * Math.PI) * 0.07;
    }
    if (s >= 1) this.stepping = 0;
  }

  /** Point the legs where he's going while the shoulders stay on what he faces. */
  private warp(): void {
    const { pose } = this;
    const lying = this.state === 'prone' || this.state === 'shift';
    const way = this.way * smooth(this.moving) * (lying ? 0 : 1);
    if (Math.abs(way) < 0.01) return;
    const hips = clamp(way * 0.55, -0.65, 0.65);
    yaw(pose, Bone.Hips, hips);
    yaw(pose, Bone.Spine, hips * 0.5);
    for (const b of LEGS) yaw(pose, b, b === Bone.FootL || b === Bone.FootR ? way * 0.8 : way);
  }
}



/** Turn one bone about the vertical. */
export function yaw(p: Flat, b: number, a: number): void {
  turn(p, 3 + b * 4, 0, Math.sin(a / 2), 0, Math.cos(a / 2));
}

/** Recordings of one way to move, slow to fast. */
class Gaits {
  /** After `at`: the two on either side of that speed, and how much of the second one. */
  a: Clip;
  b: Clip;
  k = 0;
  constructor(private clips: readonly Clip[]) {
    this.a = clips[0];
    this.b = clips[1];
  }

  at(speed: number): this {
    const { clips } = this;
    let i = 0;
    while (i < clips.length - 2 && clips[i + 1].speed < speed) i++;
    const a = (this.a = clips[i]);
    const b = (this.b = clips[i + 1]);
    this.k = clamp((speed - a.speed) / (b.speed - a.speed), 0, 1);
    return this;
  }

  /** Length of one stride. Between two recordings, something in between. */
  get stride(): number {
    const a = this.a.speed * this.a.sec;
    return a + (this.b.speed * this.b.sec - a) * this.k;
  }
}

/** When a clip's hips are about this high, for joining it halfway. */
export function meet(c: Clip, height: number): number {
  let best = 0;
  let miss = Infinity;
  for (let f = 0; f < c.frames; f++) {
    const d = Math.abs(c.data[f * STRIDE + 1] - height);
    if (d < miss - 0.01) [miss, best] = [d, f];
  }
  return best / c.fps;
}
