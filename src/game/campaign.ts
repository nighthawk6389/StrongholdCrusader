import type { Difficulty } from '../sim/ai';
import { readCastle, restCastle, type Castle } from '../sim/castle';
import type { CampaignOrders, EdgeKey, KitKey, MissionKey, Night } from '../sim/missions';
import { isMissionKey } from '../sim/missions';
import { EDGES, KITS, MISSED } from '../sim/missions/orders';
import { drawNames, rankFor, serves, SURVIVOR_XP, type Veteran } from '../sim/service';
import { UnitKind } from '../sim/unitTypes';
import { missionSetup } from './missionProgress';
import type { MatchSetup } from './setup';

/**
 * Nine Days East: one story, fought by one squad. Whoever falls is gone, whoever is badly hurt sits a day out, those
 * who do well in somebody else's unit ask to join, and what you achieve on one day changes the ones after it. It is
 * built round one castle: a night inside a fort, the siege of that fort the day after, then holding on to it and to the
 * camp you built when they want it back, and once more some nights later. What you build and what you break stays that
 * way. This file is the rules and what's kept in the browser; the words are in story.ts.
 */
export type DayKey = Exclude<MissionKey, 'relief'>;
export const DAYS: readonly DayKey[] = ['eve', 'fort', 'hold', 'convoy', 'homecoming', 'vigil', 'storm', 'blackout', 'longshot', 'turncoat'];
/** The days fought in your own castle: it is there as you left it, and it is written down again at the end of each. */
export const AT_HOME: readonly MissionKey[] = ['hold', 'vigil'];
export const RECORDED: readonly MissionKey[] = ['fort', ...AT_HOME];

/** The story starts the evening before the first day. */
export const dayLabel = (d: number): string => (d ? `Day ${d}` : 'The night before');

const { Rifleman, Gunner, Marksman, Engineer, Operator, AT } = UnitKind;

/** The kinds of soldier in the squad, in the order they're listed, and how many of each it can hold. */
export const ROLES: readonly { kind: number; name: string; room: number; start: readonly number[] }[] = [
  { kind: Operator, name: 'Operators', room: 4, start: [6, 2.5, 0.5, 0] },
  { kind: Marksman, name: 'Marksmen', room: 2, start: [2, 0] },
  { kind: Gunner, name: 'Machine gunners', room: 2, start: [2, 0] },
  { kind: Rifleman, name: 'Riflemen', room: 4, start: [5, 1, 0] },
  { kind: Engineer, name: 'Engineers', room: 2, start: [1] },
  { kind: AT, name: 'Rocket soldiers', room: 2, start: [0] },
];

/** How many of each kind go on a mission: your own take the first places, soldiers from other units the rest. */
export const PLACES: Record<DayKey, readonly [kind: number, n: number][]> = {
  eve: [[Operator, 2]],
  fort: [[Operator, 2], [Marksman, 2], [Gunner, 2], [Rifleman, 10], [Engineer, 2], [AT, 1]],
  hold: [[Operator, 2], [Marksman, 2], [Gunner, 2], [Rifleman, 10], [Engineer, 2], [AT, 1]],
  convoy: [[Marksman, 2], [Gunner, 2], [Rifleman, 8], [Engineer, 2], [AT, 2]],
  homecoming: [[Operator, 4], [Marksman, 2], [Gunner, 2], [Rifleman, 8]],
  vigil: [[Operator, 4], [Marksman, 2], [Gunner, 2], [Rifleman, 10], [Engineer, 2], [AT, 2]],
  storm: [[Operator, 3]],
  blackout: [[Operator, 2], [Marksman, 3], [Gunner, 3], [Rifleman, 16], [Engineer, 4], [AT, 2]],
  longshot: [[Operator, 1], [Marksman, 1]],
  turncoat: [[Operator, 2], [Marksman, 2], [Gunner, 2], [Rifleman, 4], [Engineer, 2], [AT, 2]],
};

/** On the last day nobody stands in for you: those who come over the wall are the squad itself. */
export const LAST: DayKey = 'turncoat';

export const KIT_INFO: Record<KitKey, { name: string; text: string; for: 'all' | 'quiet' | 'base' }> = {
  plates: { name: 'Armor plates', text: 'Everyone takes a fifth less damage, but is heard from a little further off.', for: 'all' },
  dressings: { name: 'Field dressings', text: 'Whenever a new stage begins, everyone hurt is patched up.', for: 'all' },
  charges: { name: 'Extra charges', text: 'One more demolition charge for every operator and engineer.', for: 'all' },
  soles: { name: 'Soft soles', text: 'Guards hear you only from much closer.', for: 'quiet' },
  gloves: { name: 'Sap gloves', text: 'Taking a guard down is over a third quicker.', for: 'quiet' },
  supplies: { name: 'Crate of supplies', text: 'More money and materials to build and lay traps with.', for: 'base' },
};

const BUILDING: readonly MissionKey[] = ['fort', 'convoy', ...AT_HOME];

export function kitFor(key: MissionKey): KitKey[] {
  const base = BUILDING.includes(key);
  return KITS.filter((k) => KIT_INFO[k].for === 'all' || (KIT_INFO[k].for === 'base') === base);
}

const QUIET: readonly MissionKey[] = ['homecoming', 'storm', 'blackout', 'longshot', 'turncoat'];

/** What a day's bonus goals (by number) win you for the days after. */
export const EDGE_INFO: Record<EdgeKey, { day: MissionKey; bonus: number; on: readonly MissionKey[]; name: string; text: string; at?: Partial<Record<MissionKey, string>> }> = {
  dark: { day: 'eve', bonus: 0, on: ['fort'], name: 'Their lights are out', text: 'Their generator is broken until the first night is over: no floodlights, no searchlight.' },
  charge: { day: 'eve', bonus: 1, on: ['fort'], name: 'A charge in their gate', text: 'Blow the west gate open whenever you like, with the button on the mission card.' },
  burnt: { day: 'eve', bonus: 2, on: ['fort'], name: 'Their stores are ashes', text: 'They start with next to nothing: fewer heavy weapons, no armored car, and a later first attack. But there is nothing left to capture either.' },
  stores: {
    day: 'fort',
    bonus: 1,
    on: ['hold', 'convoy'],
    name: 'You have their stores',
    text: 'More money to build with tomorrow, and more money and steel for the ambush after that.',
    at: { hold: 'More money to put the place in order with.', convoy: 'More money and steel for the ambush.' },
  },
  road: {
    day: 'hold',
    bonus: 0,
    on: ['vigil'],
    name: 'The road is shut to them',
    text: 'Nothing on tracks gets past the fort. When they come for your castle again, they come without a tank.',
  },
  schedule: { day: 'convoy', bonus: 0, on: QUIET, name: 'Their duty roster', text: 'The rounds their patrols walk are on your briefing map and on the small map in the corner, even on Hard, and you can see when they change shifts.' },
  shortages: {
    day: 'convoy',
    bonus: 1,
    on: [...QUIET, 'vigil'],
    name: 'They are short of men',
    text: 'Their guards walk their rounds alone, no longer in pairs, and when they attack there are fewer of them.',
    at: { vigil: 'A quarter of those who would have come for your castle are not there.' },
  },
  captain: { day: 'homecoming', bonus: 1, on: [], name: 'Captain Vale is planning', text: 'You can take one more piece of gear every day.' },
  guns: {
    day: 'vigil',
    bonus: 0,
    on: ['blackout'],
    name: 'A howitzer of your own',
    text: 'Out of their two broken guns your engineers have made one that works. It comes along to the fortress.',
  },
  skies: { day: 'storm', bonus: 1, on: ['turncoat'], name: 'The sky is clear', text: 'Your wounded are flown out and back on their feet at once, and on the last day the helicopters come early.' },
  papers: { day: 'blackout', bonus: 0, on: ['longshot'], name: 'The driver took your money', text: 'There is no car waiting for the colonel.' },
  leaderless: { day: 'longshot', bonus: 0, on: ['turncoat'], name: 'Nobody gives them orders', text: 'On the last day they come at the fort twice, not three times.' },
};

/** The same, in the words that go with one day. */
export const edgeText = (k: EdgeKey, on: MissionKey): string => EDGE_INFO[k].at?.[on] ?? EDGE_INFO[k].text;

export interface Member extends Veteran {
  /** Days still to sit out. */
  hurt: number;
}

export interface Loss {
  who: number;
  kind: number;
  xp: number;
  kills: number;
  day: number;
  /** Missing: lost in enemy country, and nobody saw what became of them. */
  how: 'killed' | 'missing';
}

export interface DayReport {
  day: number;
  key: MissionKey;
  stars: number;
  edge: EdgeKey[];
  lost: Loss[];
  hurt: number[];
  joined: Member[];
  found: Member[];
  rose: { who: number; rank: number }[];
  /** What the other side noticed of the night. */
  night?: Night;
}

export interface Picks {
  men: number[];
  kit: KitKey[];
}

export interface Campaign {
  v: 3;
  /** Makes one campaign different from the next: who's in it. */
  seed: number;
  difficulty: Difficulty;
  /** The day to be played (0: the night before the first); past the last one, it's over. */
  day: number;
  squad: Member[];
  lost: Loss[];
  edge: EdgeKey[];
  stars: number[];
  /** Who and what goes today (null = not decided yet). */
  picks: Picks | null;
  last: DayReport | null;
  /** How the night before the siege went. */
  night: Night | null;
  /** What you've built, as it stands today (null: nobody has written it down). */
  castle: Castle | null;
}

/** Below this share of their health at the end of a day, they sit out the next one. */
const BADLY_HURT = 0.4;
/** Gear for a day. */
const GEAR = 2;
/** At most this many new faces a day. */
const JOIN = 3;
/** Where those who fall are left behind. */
const AWAY: readonly MissionKey[] = ['eve', 'homecoming', 'storm', 'longshot'];

export function newCampaign(seed: number, difficulty: Difficulty): Campaign {
  const names = drawNames(seed, ROLES.reduce((n, r) => n + r.start.length, 0));
  const squad = ROLES.flatMap((r) => r.start.map((xp): Member => ({ who: names.shift()!, kind: r.kind, xp, kills: Math.round(xp), battles: Math.ceil(xp / 2), hurt: 0 })));
  return { v: 3, seed, difficulty, day: 0, squad, lost: [], edge: [], stars: [], picks: null, last: null, night: null, castle: null };
}

export const missionOf = (c: Campaign): DayKey | null => DAYS[c.day] ?? null;
export const isOver = (c: Campaign): boolean => c.day >= DAYS.length;
export const gearAllowed = (c: Campaign): number => GEAR + (c.edge.includes('captain') ? 1 : 0);

export function campaignSetup(c: Campaign): MatchSetup | null {
  const key = missionOf(c);
  return key && { ...missionSetup(key, c.difficulty), campaign: true };
}

const best = (a: Veteran, b: Veteran): number => b.xp - a.xp || b.kills - a.kills || a.who - b.who;

/** The most senior of them: speaks for the squad. */
export function leaderOf(c: Campaign): Member | null {
  return [...c.squad].sort(best)[0] ?? null;
}

export function placesFor(key: DayKey, kind: number): number {
  return PLACES[key].find(([k]) => k === kind)?.[1] ?? 0;
}

/** Everyone fit who fits, most experienced first, and the gear that suits the day. */
export function suggest(c: Campaign): Picks {
  const key = missionOf(c)!;
  const men = ROLES.flatMap((r) => c.squad.filter((m) => m.kind === r.kind && !m.hurt).sort(best).slice(0, placesFor(key, r.kind)));
  const quiet: KitKey[] = ['soles', 'dressings', 'gloves'];
  const loud: KitKey[] = ['supplies', 'plates', 'dressings'];
  return { men: men.map((m) => m.who), kit: (BUILDING.includes(key) ? loud : quiet).slice(0, gearAllowed(c)) };
}

/** What was chosen, as far as it's allowed. */
export function checkPicks(c: Campaign, p: Picks | null): Picks {
  const key = missionOf(c);
  if (!key) return { men: [], kit: [] };
  if (!p) return suggest(c);
  const men: number[] = [];
  for (const r of ROLES) {
    const fit = c.squad.filter((m) => m.kind === r.kind && !m.hurt && p.men.includes(m.who)).sort(best);
    men.push(...fit.slice(0, placesFor(key, r.kind)).map((m) => m.who));
  }
  const offer = kitFor(key);
  return { men, kit: [...new Set(p.kit)].filter((k) => offer.includes(k)).slice(0, gearAllowed(c)) };
}

/** What the mission is told. */
export function ordersFor(c: Campaign): CampaignOrders {
  const p = checkPicks(c, c.picks);
  const plain = ({ who, kind, xp, kills, battles }: Veteran): Veteran => ({ who, kind, xp, kills, battles });
  return {
    men: p.men.map((w) => plain(c.squad.find((m) => m.who === w)!)),
    missing: missionOf(c) === LAST ? c.lost.filter((l) => l.how === 'missing').map((l) => plain({ ...l, battles: l.day + 1 })) : [],
    others: [...c.squad.map((m) => m.who).filter((w) => !p.men.includes(w)), ...c.lost.map((l) => l.who)],
    kit: p.kit,
    edge: [...c.edge],
    night: missionOf(c) === 'fort' ? c.night : null,
    castle: AT_HOME.includes(missionOf(c)!) ? c.castle : null,
  };
}

export interface Outcome {
  key: MissionKey;
  stars: number;
  /** Your soldiers still standing, with the share of their health they have left. */
  alive: (Veteran & { hp: number })[];
  /** Which of the squad (and of the missing) took part. */
  sent: number[];
  /** After a night in the fort: what they noticed of it. */
  night?: Night;
  /** After a day in your own castle: what's left of it. */
  castle?: Castle;
}

/** What a night in the fort means for the siege, besides the things you broke. */
export function nightRows(n: Night): { key: string; good: boolean; name: string; text: string }[] {
  const rows: ReturnType<typeof nightRows> = [];
  const gone = Math.min(MISSED, n.kills);
  if (gone) rows.push({ key: 'kills', good: true, name: 'Fewer of them', text: `${gone} ${gone === 1 ? 'guard is' : 'guards are'} missing from the fort.` });
  if (n.alarm) rows.push({ key: 'alarm', good: false, name: 'They know you were there', text: 'The alarm went off in the night, and more men came up the road before dawn.' });
  else rows.push({ key: 'quiet', good: true, name: 'Nobody rang for help', text: 'The alarm never went off, so no more men have come to the fort.' });
  return rows;
}

/** Heads or tails, the same every time you look. */
const coin = (who: number, day: number): boolean => ((Math.imul(who * 31 + day * 17 + 7, 0x9e3779b1) >>> 16) & 1) === 1;

/** A day is won: who's left, who's hurt, who joins, and what it has earned. (A lost day changes nothing: play it again.) */
export function settleDay(c: Campaign, o: Outcome): Campaign {
  if (missionOf(c) !== o.key) return c;
  const { day } = c;
  const report: DayReport = { day, key: o.key, stars: o.stars & 7, edge: [], lost: [], hurt: [], joined: [], found: [], rose: [] };
  if (o.night) report.night = o.night;
  report.edge = (Object.keys(EDGE_INFO) as EdgeKey[]).filter((k) => EDGE_INFO[k].day === o.key && o.stars & (1 << EDGE_INFO[k].bonus) && !c.edge.includes(k));
  const edge = [...c.edge, ...report.edge];
  const sent = new Set(o.sent);
  const alive = new Map(o.alive.map((v) => [v.who, v]));
  const home = (v: Veteran & { hp: number }): Member => {
    const xp = Math.round((v.xp + SURVIVOR_XP) * 100) / 100;
    const hurt = v.hp < BADLY_HURT && !edge.includes('skies') && o.key !== LAST ? 1 : 0;
    if (hurt) report.hurt.push(v.who);
    return { who: v.who, kind: v.kind, xp, kills: v.kills, battles: v.battles + 1, hurt };
  };

  const squad: Member[] = [];
  for (const m of c.squad) {
    const v = alive.get(m.who);
    if (!sent.has(m.who)) squad.push({ ...m, hurt: edge.includes('skies') ? 0 : Math.max(0, m.hurt - 1) });
    else if (v) {
      const back = home(v);
      if (rankFor(back.xp) > rankFor(m.xp)) report.rose.push({ who: m.who, rank: rankFor(back.xp) });
      squad.push(back);
    } else report.lost.push({ who: m.who, kind: m.kind, xp: m.xp, kills: m.kills, day, how: AWAY.includes(o.key) && coin(m.who, day) ? 'missing' : 'killed' });
  }
  // Those out of the cage, and those who'd been in it and didn't get out.
  let lost = c.lost;
  for (const l of c.lost) {
    if (l.how !== 'missing' || !sent.has(l.who)) continue;
    const v = alive.get(l.who);
    if (v) {
      const back = home(v);
      report.found.push(back);
      squad.push(back);
      lost = lost.filter((x) => x !== l);
    } else lost = lost.map((x) => (x === l ? { ...l, day, how: 'killed' } : x));
  }
  // Soldiers from other units who came through it and would rather stay with you: first where you're short.
  if (o.key !== LAST) {
    const others = o.alive.filter((v) => v.who > 0 && serves(v.kind) && !sent.has(v.who) && !squad.some((m) => m.who === v.who)).sort(best);
    const room = (kind: number): number => {
      const r = ROLES.find((x) => x.kind === kind);
      return r ? (r.room - squad.filter((m) => m.kind === kind).length) / r.room : 0;
    };
    while (report.joined.length < JOIN) {
      const next = others.reduce<(Veteran & { hp: number }) | null>((a, b) => (room(b.kind) > (a ? room(a.kind) : 0) ? b : a), null);
      if (!next) break;
      others.splice(others.indexOf(next), 1);
      const m = home(next);
      report.joined.push(m);
      squad.push(m);
    }
  }
  // The castle: as you've just left it, or a day older. (Those who have joined the squad are no longer among its garrison.)
  let castle = o.castle ?? (c.castle && restCastle(c.castle));
  if (o.castle) castle = { ...o.castle, troops: o.castle.troops.map(([k, n]): [number, number] => [k, n - report.joined.filter((m) => m.kind === k).length]).filter(([, n]) => n > 0) };
  return { ...c, day: day + 1, squad, lost: [...lost, ...report.lost], edge, stars: [...c.stars, o.stars & 7], picks: null, last: report, night: o.night ?? null, castle };
}

// ------------------------------------------------------------------ kept in the browser

const KEY = 'siege-campaign';

const num = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => !!x && typeof x === 'object') : []);

function sanitize(raw: unknown): Campaign | null {
  const r = raw as Partial<Record<keyof Campaign, unknown>> | null;
  if (!r || typeof r !== 'object' || (r.v !== 1 && r.v !== 2 && r.v !== 3)) return null;
  // Before the first chapter had a night of its own, the first day came first. And before the castle lasted, there were
  // eight days: which of today's each of those was, and which one comes next for somebody who had got that far.
  const first = r.v === 1 && num(r.day, 7) > 0 ? 1 : 0;
  const was = [0, 1, 3, 4, 6, 7, 8, 9];
  const comes = [0, 1, 2, 4, 5, 7, 8, 9, 10];
  const old = r.v !== 3;
  const dayOf = (d: number): number => (old ? (was[d + first] ?? DAYS.length - 1) : d);
  const person = (x: Record<string, unknown>): Veteran | null => {
    const kind = num(x.kind, 255);
    const who = Math.floor(num(x.who, 0xffff));
    return who && serves(kind) ? { who, kind, xp: num(x.xp, 1000), kills: Math.floor(num(x.kills, 0xffff)), battles: Math.floor(num(x.battles, 255)) } : null;
  };
  const seen = new Set<number>();
  const once = <T extends Veteran>(p: T | null): p is T => !!p && !seen.has(p.who) && !!seen.add(p.who);
  const squad = list(r.squad).map((x) => { const p = person(x); return p && { ...p, hurt: Math.floor(num(x.hurt, 7)) }; }).filter(once); // prettier-ignore
  const lost = list(r.lost).flatMap((x): Loss[] => {
    const p = person(x);
    return p && !seen.has(p.who) ? [{ who: p.who, kind: p.kind, xp: p.xp, kills: p.kills, day: dayOf(Math.floor(num(x.day, DAYS.length - 1))), how: x.how === 'missing' ? 'missing' : 'killed' }] : [];
  });
  const reached = Math.floor(num(r.day, DAYS.length));
  const day = old ? (comes[reached + first] ?? DAYS.length) : reached;
  const stars: number[] = Array.from({ length: day }, () => 0);
  if (Array.isArray(r.stars)) r.stars.forEach((s, k) => { if (dayOf(k) < day) stars[dayOf(k)] = num(s, 7); }); // prettier-ignore
  const n = r.night as Partial<Night> | null | undefined;
  const p = r.picks as Partial<Record<keyof Picks, unknown>> | null | undefined;
  const last = r.last as DayReport | null | undefined;
  return {
    v: 3,
    seed: Math.floor(num(r.seed, 0x7fffffff)),
    difficulty: r.difficulty === 'easy' || r.difficulty === 'hard' ? r.difficulty : 'normal',
    day,
    squad,
    lost,
    edge: EDGES.filter((k) => Array.isArray(r.edge) && r.edge.includes(k)),
    stars,
    picks: p && Array.isArray(p.men) && Array.isArray(p.kit) ? { men: p.men.filter((x): x is number => typeof x === 'number'), kit: p.kit.filter((k): k is KitKey => KITS.includes(k as KitKey)) } : null,
    last: last && typeof last === 'object' && isMissionKey(last.key) && [last.edge, last.lost, last.hurt, last.joined, last.found, last.rose].every(Array.isArray) ? { ...last, day: dayOf(last.day) } : null,
    night: n && typeof n === 'object' ? { kills: Math.floor(num(n.kills, 99)), alarm: n.alarm === true } : null,
    castle: readCastle(r.castle),
  };
}

export function loadCampaign(): Campaign | null {
  try {
    return sanitize(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return null;
  }
}

/** False if the browser refused. */
export function saveCampaign(c: Campaign): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
    return true;
  } catch {
    return false;
  }
}

/** Is this mission the day the campaign has reached? (An old link, or a day already won, isn't.) */
export function isToday(setup: MatchSetup): boolean {
  const c = setup.campaign ? loadCampaign() : null;
  return !!c && missionOf(c) === setup.mission && c.difficulty === setup.difficulty;
}
