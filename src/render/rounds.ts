import { gunOf } from '../sim/guns';
import type { SimEvent } from '../sim/sim';

export type ShotEvent = Extract<SimEvent, { type: 'shot' }>;

const MAX = 240;

/**
 * Spreads shots out in time. Guns cycle faster than the clock ticks, so a round fired by hand carries the moment within
 * its tick at which it went off; and one shot by a computer soldier stands for a short burst, which is what you see and
 * hear. Everything else passes straight through.
 */
export class Rounds {
  private clock = 0;
  private queue: { due: number; e: ShotEvent }[] = [];
  /** Told as soon as a burst is known, with the seconds until each of its rounds, so that it can be heard exactly on time. */
  heard: ((e: ShotEvent, offsets: number[], every: number) => void) | null = null;

  constructor(private kindOf: (unit: number) => number) {}

  /** What there is to show now: everything new except shots, and those rounds that are due. */
  take(events: readonly SimEvent[], gameDt: number): SimEvent[] {
    const out: SimEvent[] = [];
    for (const e of events) {
      if (e.type === 'shot') this.plan(e);
      else out.push(e);
    }
    this.clock += gameDt;
    if (!this.queue.length) return out;
    const later: typeof this.queue = [];
    for (const q of this.queue) {
      if (q.due <= this.clock) out.push(q.e);
      else later.push(q);
    }
    this.queue = later;
    return out;
  }

  private plan(e: ShotEvent): void {
    const gun = gunOf(e.unit < 0 ? -1 : this.kindOf(e.unit));
    if (!gun || e.byHand) {
      this.queue.push({ due: this.clock + (e.lag ?? 0), e });
      if (!e.quiet) this.heard?.(e, [e.lag ?? 0], gun ? 60 / gun.rpm : 0);
      return;
    }
    const every = 60 / gun.rpm;
    const [lo, hi] = gun.burst;
    const n = lo + Math.floor(Math.random() * (hi - lo + 1));
    // Two soldiers who fire in the same tick don't do so at the same instant. (A belt keeps its beat.)
    const start = gun.string > 1 ? 0 : Math.random() * 0.05;
    const offsets: number[] = [];
    for (let k = 0; k < n; k++) {
      const at = start + k * every;
      offsets.push(at);
      if (this.queue.length < MAX) this.queue.push({ due: this.clock + at, e: k === 0 ? e : this.stray(e) });
      for (let p = 1; k === 0 && p < Math.min(5, gun.pellets); p++) this.queue.push({ due: this.clock + at, e: { ...this.stray(e), quiet: true } });
    }
    this.heard?.(e, offsets, every);
  }

  /** The other rounds of a burst: they go past. */
  private stray(e: ShotEvent): ShotEvent {
    const dx = e.toX - e.fromX;
    const dz = e.toZ - e.fromZ;
    const d = Math.max(0.5, Math.hypot(dx, dz));
    const off = (Math.random() - 0.5) * (0.5 + d * 0.05);
    const on = 0.2 + Math.random() * 1.6;
    return { ...e, toX: e.toX + (dx / d) * on - (dz / d) * off, toZ: e.toZ + (dz / d) * on + (dx / d) * off, toY: e.toY + (Math.random() - 0.65) * 0.5, hit: false, target: -1, head: false };
  }

  clear(): void {
    this.queue.length = 0;
  }
}
