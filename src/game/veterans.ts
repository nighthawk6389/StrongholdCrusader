import { VETERANS_MAX, rankFor, serves, type Veteran } from '../sim/service';

/**
 * The soldiers who come with you along the Commander's Trail. Kept per stage cleared, so replaying or retrying a
 * stage always starts with the people who came out of the one before it.
 */
const KEY = 'siege-veterans';
const COUNT = 0xffff;

type Rosters = Record<string, Veteran[]>;

const whole = (v: unknown, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(max, Math.floor(v)) : null;

/** Drop anything that isn't a believable record (old or damaged storage). */
export function sanitizeVeterans(raw: unknown): Veteran[] {
  if (!Array.isArray(raw)) return [];
  const out: Veteran[] = [];
  for (const r of raw as Partial<Record<keyof Veteran, unknown>>[]) {
    if (!r || typeof r !== 'object') continue;
    const who = whole(r.who, COUNT);
    const kind = whole(r.kind, 255);
    const kills = whole(r.kills, COUNT);
    const battles = whole(r.battles, 255);
    const xp = typeof r.xp === 'number' && Number.isFinite(r.xp) ? Math.min(1000, Math.max(0, r.xp)) : null;
    if (!who || kind === null || kills === null || battles === null || xp === null || !serves(kind)) continue;
    if (!out.some((v) => v.who === who)) out.push({ who, kind, xp, kills, battles });
    if (out.length === VETERANS_MAX) break;
  }
  return out;
}

function load(): Rosters {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Rosters) : {};
  } catch {
    return {};
  }
}

/** Who sets out for `stage` (0-based): the survivors of the stage before. */
export function veteransFor(stage: number | null): Veteran[] {
  return stage === null || stage <= 0 ? [] : sanitizeVeterans(load()[stage - 1]);
}

/** Remember who came out of `stage` after a win. */
export function keepVeterans(stage: number, veterans: Veteran[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...load(), [stage]: sanitizeVeterans(veterans) }));
  } catch {
    /* storage unavailable: they just don't come along */
  }
}

export const veteranRank = (v: Veteran): number => rankFor(v.xp);
