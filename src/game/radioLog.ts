import type { SimEvent } from '../sim/sim';
import type { Settings } from './settings';

/** A radio message on screen. */
export interface RadioEntry {
  id: number;
  call: string;
  text: string;
  /** 1 = chatter, 2 = worth knowing, 3 = important (see `Prio`). */
  prio: number;
  /** What it's about: where tapping it takes you. */
  x: number;
  z: number;
  /** Sim time it came in, and how often it was said again since. */
  at: number;
  times: number;
}

type RadioEvent = Extract<SimEvent, { type: 'radio' }>;

/** Messages kept on screen, and for how long (seconds): important ones stay longer. */
const MAX = 4;
const STAY = 8;
const STAY_IMPORTANT = 14;

/** The last few radio messages the player should see: filtered by setting, repeats merged, old ones dropped. */
export class RadioLog {
  entries: RadioEntry[] = [];
  private nextId = 1;

  /** Take in a message. True if it's worth a sound (new, not just repeated). */
  push(e: RadioEvent, now: number, level: Settings['radio']): boolean {
    if (level === 'off' || (level === 'important' && e.prio < 3)) return false;
    const same = this.entries.find((m) => m.call === e.call && m.text === e.text);
    if (same) {
      this.entries = [...this.entries.filter((m) => m !== same), { ...same, at: now, times: same.times + 1, x: e.x, z: e.z }];
      return false;
    }
    this.entries = [...this.entries, { id: this.nextId++, call: e.call, text: e.text, prio: e.prio, x: e.x, z: e.z, at: now, times: 1 }];
    // Full: the least important goes first, then the oldest.
    while (this.entries.length > MAX) {
      const drop = this.entries.reduce((a, b) => (b.prio < a.prio ? b : a));
      this.entries = this.entries.filter((m) => m !== drop);
      if (drop.id === this.nextId - 1) return false;
    }
    return true;
  }

  /** Drop what has been up long enough. True if anything changed. */
  prune(now: number): boolean {
    const keep = this.entries.filter((m) => now - m.at < (m.prio >= 3 ? STAY_IMPORTANT : STAY));
    if (keep.length === this.entries.length) return false;
    this.entries = keep;
    return true;
  }

  clear(): boolean {
    const had = this.entries.length > 0;
    this.entries = [];
    return had;
  }
}
