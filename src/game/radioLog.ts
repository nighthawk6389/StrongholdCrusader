import type { RadioMessage } from '../sim/radio';
import { radioText } from './radioText';
import type { Settings } from './settings';

/** A radio message on screen. */
export interface RadioEntry {
  id: number;
  /** The latest message of this kind: who, where, how important. */
  msg: RadioMessage;
  text: string;
  /** Sim time it came in, and how often it was said since. */
  at: number;
  times: number;
}

/** Messages worth stepping in for: the team is in a fight, or in trouble. */
const CALLS = new Set<RadioMessage['key']>([
  'contact',
  'takingFire',
  'needAntiTank',
  'needPeople',
  'needMortar',
  'needRelief',
  'losses',
  'heavyLosses',
  'leaderDown',
  'fallBack',
]);

/** Can the player answer this by taking over the team? */
export const isCall = (m: RadioMessage): boolean => CALLS.has(m.key);

/** The calls still open: the latest from each team, leaving out the team you already lead. Newest last. */
export function openCalls(entries: readonly RadioEntry[], own: number): RadioEntry[] {
  return entries.filter((m, k) => isCall(m.msg) && m.msg.team !== own && !entries.slice(k + 1).some((n) => isCall(n.msg) && n.msg.team === m.msg.team));
}

/** Messages kept on screen, and for how long (seconds): important ones stay longer. */
const MAX = 4;
const STAY = 8;
const STAY_IMPORTANT = 14;

/** The last few radio messages the player should see: filtered by setting, repeats merged, old ones dropped. */
export class RadioLog {
  entries: RadioEntry[] = [];
  private nextId = 1;

  /** Take in a message. True if it's worth a sound (new, not just repeated). */
  push(msg: RadioMessage, now: number, level: Settings['radio']): boolean {
    if (level === 'off' || (level === 'important' && msg.prio < 3)) return false;
    const text = radioText(msg);
    const same = this.entries.find((m) => m.msg.team === msg.team && m.text === text);
    if (same) {
      this.entries = [...this.entries.filter((m) => m !== same), { ...same, msg, at: now, times: same.times + 1 }];
      return false;
    }
    const entry: RadioEntry = { id: this.nextId++, msg, text, at: now, times: 1 };
    this.entries = [...this.entries, entry];
    // Full: the least important goes first, then the oldest.
    while (this.entries.length > MAX) {
      const drop = this.entries.reduce((a, b) => (b.msg.prio < a.msg.prio ? b : a));
      this.entries = this.entries.filter((m) => m !== drop);
      if (drop === entry) return false;
    }
    return true;
  }

  /** Drop what has been up long enough. True if anything changed. */
  prune(now: number): boolean {
    const keep = this.entries.filter((m) => now - m.at < (m.msg.prio >= 3 ? STAY_IMPORTANT : STAY));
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
