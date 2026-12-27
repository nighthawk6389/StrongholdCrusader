import { isOpponentKey, type Difficulty, type OpponentKey } from '../sim/ai';
import type { MapSize } from '../sim/country';
import { isMapKey, type MapKey } from '../sim/maps';

/** What was last chosen on the skirmish page. */
export interface SkirmishPick {
  opponent: OpponentKey;
  map: MapKey;
  size: MapSize;
  difficulty: Difficulty;
}

export const FIRST_PICK: SkirmishPick = { opponent: 'sarge', map: 'borderland', size: 'large', difficulty: 'normal' };

const KEY = 'siege-skirmish';

/** The last choice, with anything missing or no longer known put right. */
export function lastPick(): SkirmishPick {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<keyof SkirmishPick, string>>;
    return {
      opponent: isOpponentKey(v.opponent) ? v.opponent : FIRST_PICK.opponent,
      map: isMapKey(v.map) ? v.map : FIRST_PICK.map,
      size: v.size === 'huge' ? 'huge' : 'large',
      difficulty: v.difficulty === 'easy' || v.difficulty === 'hard' ? v.difficulty : 'normal',
    };
  } catch {
    return FIRST_PICK;
  }
}

export function keepPick(p: SkirmishPick): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: it just isn't remembered */
  }
}
