/** How much to draw: 0 is everything; each step costs less. */
export interface Step {
  /** Drawing resolution, relative to the screen's. */
  scale: number;
  /** Switch to the light models this much sooner. */
  bias: number;
  /** Background blur in direct control. */
  blur: boolean;
}

export const STEPS: readonly Step[] = [
  { scale: 1, bias: 1, blur: true },
  { scale: 0.88, bias: 1.25, blur: true },
  { scale: 0.77, bias: 1.5, blur: true },
  { scale: 0.67, bias: 1.8, blur: false },
  { scale: 0.58, bias: 2.2, blur: false },
];

/** Slower than this (ms per frame, under 47 frames a second) is worth doing something about. */
const SLOW = 21.5;
/** At or below this the screen's 60 Hz is being met. */
const FINE = 17.8;
/** Judge over at least this long (ms). */
const WINDOW = 800;

/**
 * Keeps the game smooth on any machine: when frames take too long it draws a little less (mostly a lower
 * resolution, which the last pass sharpens again), and when things have been calm for a while it tries a
 * step back up. Steps that turn out not to help (the processor is the slow part, not the graphics card)
 * are taken back.
 */
export class Governor {
  level = 0;
  private frames: number[] = [];
  private sum = 0;
  /** Skip judging for this long: loading, or a change that hasn't settled. */
  private rest = 2500;
  private calm = 0;
  /** How long things must be calm before trying a step up; doubles after a failed try. */
  private patience = 5000;
  private lastMove = 0;
  private before = 0;
  private futile = 0;
  /** Very long frames in a row. */
  private stuck = 0;

  /** Tell it how long the last frame took. True when `level` has changed. */
  frame(ms: number): boolean {
    if (!(ms > 0)) return false;
    if (ms > 400) {
      // One long gap: the page was in the background, or something else held it up. Several in a row: this
      // machine can't keep up at all, so go straight to the least there is.
      if (++this.stuck < 3) return false;
      this.stuck = 0;
      return this.drop();
    }
    this.stuck = 0;
    if (this.rest > 0) {
      this.rest -= ms;
      return false;
    }
    this.frames.push(ms);
    this.sum += ms;
    if (this.sum < WINDOW || this.frames.length < 6) return false;
    // The middle value: single hitches don't count.
    const typical = this.frames.sort((a, b) => a - b)[this.frames.length >> 1];
    const span = this.sum;
    this.frames = [];
    this.sum = 0;
    const was = this.level;
    this.judge(typical, span);
    if (this.level === was) return false;
    this.rest = 300;
    return true;
  }

  /** Straight to the lightest step. True when that's a change. */
  drop(): boolean {
    return this.start(STEPS.length - 1);
  }

  /** Begin at this step, e.g. after timing a few frames while loading. */
  start(level: number): boolean {
    if (level === this.level) return false;
    this.level = level;
    this.frames = [];
    this.sum = this.calm = this.lastMove = 0;
    this.rest = 300;
    return true;
  }

  private judge(ms: number, span: number): void {
    const last = STEPS.length - 1;
    if (ms > SLOW) {
      this.calm = 0;
      if (this.lastMove < 0) {
        // The step up was too much: back down, and wait longer before the next try.
        this.patience = Math.min(120_000, this.patience * 2);
        this.lastMove = 0;
        this.level = Math.min(last, this.level + 1);
        return;
      }
      if (this.lastMove > 0) {
        this.futile = ms > this.before * 0.94 ? this.futile + 1 : 0;
        if (this.futile >= 2) {
          // Drawing less makes no difference: look as good as we can instead.
          this.level = Math.max(0, this.level - this.futile);
          this.futile = 0;
          this.lastMove = 0;
          this.rest = 0;
          this.hold = 30_000;
          return;
        }
      }
      if (this.hold > 0) {
        this.hold -= span;
        return;
      }
      if (this.level === last) return;
      this.before = ms;
      this.lastMove = 1;
      this.level++;
      return;
    }
    this.futile = 0;
    if (this.lastMove !== 0 && ms <= SLOW) this.lastMove = 0;
    this.calm = ms <= FINE ? this.calm + span : 0;
    if (this.level > 0 && this.calm >= this.patience) {
      this.calm = 0;
      this.lastMove = -1;
      this.level--;
    }
  }
  private hold = 0;
}

/** The step to begin with on a machine that needs this long for a frame at full quality (most of it is drawing pixels). */
export function stepFor(ms: number): number {
  if (ms <= SLOW) return 0;
  const i = STEPS.findIndex((s) => ms * s.scale * s.scale <= FINE);
  return i < 0 ? STEPS.length - 1 : i;
}
