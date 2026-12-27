import { MISSION_KEYS, MISSIONS, SINGLE_KEYS, type MissionKey } from '../sim/missions';
import type { Difficulty } from '../sim/ai';
import { DEFAULT_SEED, type MatchSetup } from './setup';

/** Which missions you've won, and which of their bonus goals (as bits), kept in the browser. */
const KEY = 'siege-missions';

export type MissionProgress = Partial<Record<MissionKey, number>>;

export function missionProgress(): MissionProgress {
  const out: MissionProgress = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown> | null;
    for (const k of MISSION_KEYS) {
      const n = raw?.[k];
      if (typeof n === 'number' && Number.isInteger(n)) out[k] = n & 7;
    }
  } catch {
    /* nothing stored, or it's damaged: no progress */
  }
  return out;
}

/** Record a win. Bonus goals add up over several tries. */
export function clearMission(key: MissionKey, stars: number): void {
  try {
    const p = missionProgress();
    p[key] = (p[key] ?? 0) | (stars & 7);
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: progress just isn't kept */
  }
}

export const starCount = (bits: number): number => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1);

export function nextMission(key: MissionKey): MissionKey | null {
  return SINGLE_KEYS[SINGLE_KEYS.indexOf(key) + 1] ?? null;
}

export function missionSetup(key: MissionKey, difficulty: Difficulty): MatchSetup {
  return { mode: 'mission', difficulty, seed: DEFAULT_SEED, opponent: 'sarge', map: 'basin', trail: null, mission: key };
}

export const missionTitle = (key: MissionKey | null | undefined): string => (key ? MISSIONS[key].title : 'Mission');
