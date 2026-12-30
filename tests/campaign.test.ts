import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import {
  checkPicks,
  DAYS,
  gearAllowed,
  isOver,
  isToday,
  LAST,
  loadCampaign,
  missionOf,
  newCampaign,
  ordersFor,
  PLACES,
  placesFor,
  ROLES,
  saveCampaign,
  settleDay,
  suggest,
  campaignSetup,
  nightRows,
  type Campaign,
  type DayKey,
  type Outcome,
} from '../src/game/campaign';
import { setupFromParams, setupQuery, sameMatch } from '../src/game/setup';
import { scene } from '../src/game/story';
import { MISSION_KEYS } from '../src/sim/missions';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { soldierName } from '../src/sim/service';
import { UnitKind } from '../src/sim/unitTypes';
import type { Sim } from '../src/sim/sim';

const run = (sim: Sim, ticks: number): void => {
  for (let i = 0; i < ticks; i++) sim.step();
};
const start = (c: Campaign): Sim => createScenario('mission', 1, c.difficulty, { mission: missionOf(c)!, campaign: ordersFor(c) }).sim;
/** The operators somebody trained on the first day. */
const OPS = [6, 2.5, 0.5, 0].map((xp, k) => ({ who: 40101 + k, kind: UnitKind.Operator as number, xp, kills: k, battles: k, hurt: 0 }));
const at = (key: DayKey, over: Partial<Campaign> = {}, seed = 77): Campaign => {
  const c = newCampaign(seed, 'normal');
  return { ...c, day: DAYS.indexOf(key), squad: key === 'founding' ? c.squad : [...OPS.map((m) => ({ ...m })), ...c.squad], ...over };
};

/** A day won, with everybody who went in one piece (except as told). */
function won(c: Campaign, o: { stars?: number; dead?: number[]; hp?: Record<number, number>; strangers?: Outcome['alive'] } = {}): Campaign {
  const orders = ordersFor(c);
  const men = [...orders.men, ...orders.missing];
  return settleDay(c, {
    key: missionOf(c)!,
    stars: o.stars ?? 0,
    sent: men.map((m) => m.who),
    alive: [...men.filter((m) => !o.dead?.includes(m.who)).map((m) => ({ ...m, hp: o.hp?.[m.who] ?? 1 })), ...(o.strangers ?? [])],
  });
}

describe('campaign: the squad and the days', () => {
  it('covers every mission once and starts with a squad that fits, all with different surnames', () => {
    // (The Relief Column was its first day once. It's still there to play on its own, like the fights in town.)
    expect([...DAYS, 'relief', 'quarter', 'market'].sort()).toEqual([...MISSION_KEYS].sort());
    const c = newCampaign(5, 'normal');
    for (const r of ROLES) expect(c.squad.filter((m) => m.kind === r.kind).length).toBeLessThanOrEqual(r.room);
    const surnames = c.squad.map((m) => soldierName(m.who).split(' ').pop());
    expect(new Set(surnames).size).toBe(c.squad.length);
    expect(newCampaign(6, 'normal').squad.map((m) => m.who)).not.toEqual(c.squad.map((m) => m.who));
  });

  it('only fit people go, no more than there are places, and only as much gear as is allowed', () => {
    const c = at('storm');
    const ops = c.squad.filter((m) => m.kind === UnitKind.Operator);
    ops[0].hurt = 1;
    expect(suggest(c).men).toEqual(ops.slice(1).map((m) => m.who));
    const all = checkPicks(c, { men: c.squad.map((m) => m.who), kit: ['plates', 'soles', 'gloves', 'supplies'] });
    expect(all.men.every((w) => ops.some((m) => m.who === w && !m.hurt))).toBe(true);
    expect(all.kit).toEqual(['plates', 'soles']);
    expect(gearAllowed({ ...c, edge: ['captain'] })).toBe(3);
    // Nobody at all is allowed too: others go in their place.
    expect(checkPicks(c, { men: [], kit: [] })).toEqual({ men: [], kit: [] });
  });

  it('the dead stay dead, the badly hurt sit one day out, the rest gain experience', () => {
    const c = at('fort', {}, 9);
    const [a, b, d] = suggest(c).men;
    const next = won(c, { dead: [a], hp: { [b]: 0.2 } });
    expect(next.day).toBe(3);
    expect(next.squad.some((m) => m.who === a)).toBe(false);
    expect(next.lost).toEqual([expect.objectContaining({ who: a, how: 'killed', day: 2 })]);
    expect(next.squad.find((m) => m.who === b)!.hurt).toBe(1);
    const before = c.squad.find((m) => m.who === d)!;
    expect(next.squad.find((m) => m.who === d)!).toMatchObject({ hurt: 0, battles: before.battles + 1, xp: before.xp + 1.5 });
    // Nobody who's hurt goes along, and a day later they're back.
    expect(suggest(next).men).not.toContain(b);
    expect(won(next).squad.find((m) => m.who === b)!.hurt).toBe(0);
    // A day that isn't today's changes nothing.
    expect(settleDay(c, { key: 'storm', stars: 7, alive: [], sent: [] })).toBe(c);
  });

  it('survivors from other units join where the squad is short, three at most, never over the room there is', () => {
    const c = at('fort', {}, 9);
    const strangers = Array.from({ length: 12 }, (_, k) => ({ who: 60001 + k, kind: k < 8 ? UnitKind.Rifleman : UnitKind.Engineer, xp: k, kills: k, battles: 1, hp: 1 }));
    const next = won(c, { strangers });
    expect(next.last!.joined.length).toBe(2); // one rifleman and one engineer: then it's full
    for (const r of ROLES) expect(next.squad.filter((m) => m.kind === r.kind).length).toBeLessThanOrEqual(r.room);
    const few = { ...c, squad: c.squad.slice(0, 1) };
    expect(won(few, { strangers }).last!.joined.length).toBe(3);
  });

  it('bonus goals win things for the days after, and a clear sky gets the wounded home', () => {
    let c = won(at('fort'), { stars: 2 });
    expect(c.edge).toEqual(['stores']);
    c = won(c, { stars: 1 }); // the fort held: no tank when they come back
    expect(c.edge).toEqual(['stores', 'road']);
    c = won(c, { stars: 7 });
    expect(c.edge).toEqual(['stores', 'road', 'schedule', 'shortages']);
    c = won(won(c, { stars: 0 }), { stars: 1 }); // nothing at the camps; both guns at your own castle
    expect(c.edge).toEqual(['stores', 'road', 'schedule', 'shortages', 'guns']);
    expect(missionOf(c)).toBe('storm');
    const [op] = suggest(c).men;
    const flown = won(c, { stars: 2, hp: { [op]: 0.1 } });
    expect(flown.edge).toContain('skies');
    expect(flown.squad.find((m) => m.who === op)!.hurt).toBe(0);
  });

  it('people lost far from home may be missing, and turn up in the cage on the last day', () => {
    let c = at('homecoming');
    c = { ...c, squad: [...c.squad] };
    const ops = suggest(c).men;
    const after = won(c, { dead: ops });
    const missing = after.lost.filter((l) => l.how === 'missing').map((l) => l.who);
    expect(after.lost.length).toBe(ops.length);
    expect(missing.length).toBeGreaterThan(0);
    expect(missing.length).toBeLessThan(ops.length);
    const last = { ...after, day: DAYS.indexOf(LAST) };
    expect(ordersFor(last).missing.map((m) => m.who)).toEqual(missing);
    const end = won(last, { dead: missing.slice(1) });
    expect(isOver(end)).toBe(true);
    expect(end.last!.found.map((m) => m.who)).toEqual([missing[0]]);
    expect(end.lost.filter((l) => l.how === 'missing')).toEqual([]);
    expect(end.squad.some((m) => m.who === missing[0])).toBe(true);
  });

  it('the night in the fort: what was broken, who was taken down and whether they rang goes along to the siege', () => {
    const c = at('eve', {}, 12);
    expect(suggest(c).men.length).toBe(2);
    const settle = (stars: number, night: { kills: number; alarm: boolean }, alive = true): Campaign =>
      settleDay(c, { key: 'eve', stars, night, sent: suggest(c).men, alive: alive ? ordersFor(c).men.map((m) => ({ ...m, hp: 1 })) : [] });
    const good = settle(5, { kills: 3, alarm: false });
    expect(missionOf(good)).toBe('fort');
    expect(good.edge).toEqual(['dark', 'burnt']);
    expect(ordersFor(good).night).toEqual({ kills: 3, alarm: false });
    expect(nightRows(good.night!).map((r) => [r.key, r.good])).toEqual([['kills', true], ['quiet', true]]);
    // Nobody came back: the morning comes all the same, with what they got done.
    const bad = settle(2, { kills: 0, alarm: true }, false);
    expect(missionOf(bad)).toBe('fort');
    expect(bad.edge).toEqual(['charge']);
    expect(bad.lost.length).toBe(2);
    expect(nightRows(bad.night!).map((r) => [r.key, r.good])).toEqual([['alarm', false]]);
    // After the siege it's in the past.
    expect(ordersFor(won(good)).night ?? null).toBeNull();
  });

  it('the first day: whoever you trained joins, as many as there is room for, and goes in that same night from where they hide', () => {
    const c = newCampaign(12, 'normal');
    expect(missionOf(c)).toBe('founding');
    expect(c.squad.some((m) => m.kind === UnitKind.Operator)).toBe(false);
    const men = ordersFor(c).men;
    expect(men.length).toBe(PLACES.founding.reduce((n, [kind]) => n + Math.min(placesFor('founding', kind), c.squad.filter((m) => m.kind === kind).length), 0));
    const strangers = [...OPS, { ...OPS[0], who: 40110 }, { ...OPS[0], who: 40120, kind: UnitKind.Rifleman }].map((m) => ({ who: m.who, kind: m.kind, xp: m.xp, kills: 0, battles: 0, hp: 0.1 }));
    const settle = (spot: number, stars: number): Campaign => settleDay(c, { key: 'founding', stars, spot, sent: men.map((m) => m.who), alive: [...men.map((m) => ({ ...m, hp: 1 })), ...strangers] });
    const night = settle(2, 7);
    expect(missionOf(night)).toBe('eve');
    const ops = night.squad.filter((m) => m.kind === UnitKind.Operator);
    expect(ops.length).toBe(4);
    expect(ops.every((m) => m.hurt === 0)).toBe(true);
    // (A rifleman hired that day is one of the garrison.)
    expect(night.squad.some((m) => m.who === 40120)).toBe(false);
    expect(night.edge).toEqual(['early', 'unseen', 'volunteers']);
    expect(ordersFor(night).spot).toBe(2);
    expect(suggest(night).men.length).toBe(2);
    // From there on it's in the past.
    expect(ordersFor(won(night)).spot ?? null).toBeNull();
    // What the story says of it, and that it says so for each of them.
    const told = [0, 1, 2].map((k) => scene(settle(k, 0)).lines.map((l) => l.text).join(' '));
    expect(new Set(told).size).toBe(3);
  });

  it('there is something to say on every day, however it went', () => {
    for (const difficulty of ['easy', 'hard'] as const) {
      for (const stars of [0, 7]) {
        let c = newCampaign(3, difficulty);
        while (!isOver(c)) {
          const s = scene(c);
          expect(s.lines.length).toBeGreaterThan(2);
          for (const l of s.lines) expect(`${l.who} ${l.text}`).not.toMatch(/undefined|NaN|\. {2}|null/);
          c = won(c, { stars, dead: stars ? [] : suggest(c).men.slice(0, 2) });
          if (!c.squad.some((m) => m.kind === UnitKind.Operator) && c.day === 1) c = { ...c, squad: [...OPS, ...c.squad] };
        }
        expect(scene(c).title).toBe('The road is open');
        expect(c.stars.length).toBe(11);
      }
    }
    // The whole squad gone: it still goes on, with others.
    expect(scene({ ...at('storm'), squad: [] }).lines.length).toBeGreaterThan(2);
    expect(ordersFor({ ...at('storm'), squad: [] }).men).toEqual([]);
  });
});

describe('campaign: in the browser', () => {
  const g = globalThis as { localStorage?: Storage };
  let before: Storage | undefined;
  const data = new Map<string, string>();
  beforeEach(() => {
    before = g.localStorage;
    data.clear();
    g.localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) } as unknown as Storage;
  });
  afterEach(() => {
    g.localStorage = before;
  });

  it('is kept as it is, and damaged records are dropped rather than trusted', () => {
    expect(loadCampaign()).toBeNull();
    let c = won(newCampaign(4, 'hard'), { stars: 7, dead: [suggest(newCampaign(4, 'hard')).men[0]] });
    c = { ...c, picks: suggest(c), spot: 1 };
    saveCampaign(c);
    expect(loadCampaign()).toEqual(c);
    for (const bad of ['{oops', '5', '[]', '{"v":9,"squad":[]}']) {
      data.set('siege-campaign', bad);
      expect(loadCampaign()).toBeNull();
    }
    data.set('siege-campaign', JSON.stringify({ v: 1, day: 99, squad: [{ who: 5, kind: 200 }, null, { who: 7, kind: UnitKind.Operator, xp: 1e9 }, { who: 7, kind: 0 }], lost: 'x', edge: ['nope', 'skies'] }));
    const mended = loadCampaign()!;
    expect(mended.day).toBe(DAYS.length);
    expect(mended.squad).toEqual([{ who: 7, kind: UnitKind.Operator, xp: 1000, kills: 0, battles: 0, hurt: 0 }]);
    expect(mended.edge).toEqual(['skies']);
  });

  it('one from before you built the camp yourself carries on; one that had hardly begun starts with the camp', () => {
    const fort = at('hold', { stars: [0, 3, 5] });
    data.set('siege-campaign', JSON.stringify({ ...fort, v: 3, day: 2, stars: [3, 5], lost: [{ who: 9, kind: UnitKind.Rifleman, xp: 1, kills: 0, day: 1, how: 'killed' }], spot: undefined }));
    const now = loadCampaign()!;
    expect(missionOf(now)).toBe('hold');
    expect([now.stars, now.lost[0].day, now.spot]).toEqual([[0, 3, 5], 2, null]);
    expect(now.squad).toEqual(fort.squad);
    data.set('siege-campaign', JSON.stringify({ ...at('eve'), v: 3, day: 0, difficulty: 'hard' }));
    expect(loadCampaign()).toEqual(newCampaign(77, 'hard'));
    // A hiding place there isn't.
    data.set('siege-campaign', JSON.stringify({ ...at('eve'), spot: 7 }));
    expect(loadCampaign()!.spot).toBeNull();
  });

  it('one from before the fort was the first chapter carries on where it was', () => {
    const c = won(at('homecoming'), { stars: 2, dead: [suggest(at('homecoming')).men[0]] });
    // (What it looked like then: no night before, and no castle to hold: Homecoming was its third day, counted from nought.)
    const old = { ...c, v: 1, day: 3, stars: [5, 1, 2], lost: c.lost.map((l) => ({ ...l, day: 2 })), last: null, castle: undefined };
    data.set('siege-campaign', JSON.stringify(old));
    const now = loadCampaign()!;
    expect(missionOf(now)).toBe('vigil');
    expect(now.stars).toEqual([0, 0, 5, 0, 1, 2]);
    expect(now.castle).toBeNull();
    expect(now.squad).toEqual(c.squad);
    expect(now.lost).toEqual(c.lost);
    expect(now.stars.length).toBe(now.day);
    expect(scene(now).lines.length).toBeGreaterThan(2);
    // One that had only just begun starts with the camp.
    data.set('siege-campaign', JSON.stringify({ ...newCampaign(4, 'easy'), v: 1 }));
    expect(missionOf(loadCampaign()!)).toBe('founding');
  });

  it('one from before the castle lasted: every day finds its place, and a finished one stays finished', () => {
    const was: DayKey[] = ['eve', 'fort', 'convoy', 'homecoming', 'storm', 'blackout', 'longshot', 'turncoat'];
    const next: (DayKey | null)[] = ['founding', 'fort', 'hold', 'homecoming', 'vigil', 'blackout', 'longshot', 'turncoat', null];
    for (let day = 0; day <= was.length; day++) {
      const stars = was.slice(0, day).map((_, k) => (k % 7) + 1);
      const lost = day ? [{ who: 9, kind: UnitKind.Rifleman, xp: 1, kills: 0, day: day - 1, how: 'killed' }] : [];
      data.set('siege-campaign', JSON.stringify({ ...newCampaign(4, 'easy'), v: 2, day, stars, lost, castle: undefined }));
      const now = loadCampaign()!;
      expect(missionOf(now)).toBe(next[day]);
      expect(now.stars.length).toBe(now.day);
      was.slice(0, day).forEach((k, d) => expect(now.stars[DAYS.indexOf(k)]).toBe(stars[d]));
      for (const l of now.lost) expect(DAYS[l.day]).toBe(was[day - 1]);
      expect(scene(now).lines.length).toBeGreaterThan(2);
      // And then it's one of today's.
      saveCampaign(now);
      expect(loadCampaign()).toEqual(now);
    }
  });

  it("the address says it's the campaign, and only today's mission counts", () => {
    const c = at('convoy');
    saveCampaign(c);
    const setup = setupFromParams(new URLSearchParams(setupQuery(campaignSetup(c)!)))!;
    expect(setup).toMatchObject({ mission: 'convoy', campaign: true });
    expect(isToday(setup)).toBe(true);
    expect(isToday({ ...setup, mission: 'fort' })).toBe(false);
    expect(sameMatch(setup, { ...setup, campaign: undefined })).toBe(false);
    expect(isToday({ ...setup, campaign: undefined })).toBe(false);
  });
});

describe('campaign: in the missions', () => {
  /** The first places go to the squad; every mission really has as many as PLACES says. */
  const PUSH: Record<DayKey, (sim: Sim) => void> = {
    founding: () => undefined,
    eve: () => undefined,
    fort: () => undefined,
    hold: () => undefined,
    vigil: () => undefined,
    convoy: () => undefined,
    homecoming: (sim) => {
      const m = sim.mission!;
      const [d] = m.group('drone');
      sim.units.x[d] = sim.units.px[d] = m.sites[m.vars.site].x;
      sim.units.z[d] = sim.units.pz[d] = m.sites[m.vars.site].z;
      run(sim, 20);
      sim.damageStructure(sim.structures.find((s) => s.kind === 'cell')!, 1e9, true);
    },
    storm: () => undefined,
    blackout: (sim) => {
      const gen = sim.structures.find((s) => s.kind === 'generator' && s.owner === ENEMY)!;
      sim.damageStructure(gen, 1e9, true);
    },
    longshot: () => undefined,
    turncoat: (sim) => {
      const m = sim.mission!;
      sim.damageStructure(sim.structureById(m.goal[0])!, 1e9, true);
      run(sim, 10);
      for (const id of m.goal.slice(1, 3)) sim.devices.capture(sim.structureById(id)!, PLAYER);
    },
  };

  it.each(DAYS.map((k) => [k]))('%s: everyone chosen is there, with their name, and nobody shares one', (key) => {
    let c = at(key);
    // A squad with no room left anywhere.
    const extra = ROLES.flatMap((r) => Array.from({ length: r.room - c.squad.filter((m) => m.kind === r.kind).length }, (_, k) => ({ who: 41000 + r.kind * 40 + k, kind: r.kind, xp: 3, kills: 1, battles: 1, hurt: 0 })));
    c = { ...c, squad: [...c.squad, ...extra] };
    const chosen = suggest(c).men;
    expect(chosen.length).toBe(PLACES[key].reduce((n, [kind]) => n + Math.min(placesFor(key, kind), c.squad.filter((m) => m.kind === kind).length), 0));
    const sim = start(c);
    run(sim, 20);
    PUSH[key](sim);
    // (Some only come with a later stage.)
    for (let n = 0; n < 20 && sim.mission!.sent.length < chosen.length; n++) run(sim, 20);
    const u = sim.units;
    expect([...sim.mission!.sent].sort()).toEqual([...chosen].sort());
    const names = Array.from({ length: u.count }, (_, i) => i).filter((i) => u.owner[i] === PLAYER && u.who[i]);
    for (const w of chosen) {
      const m = c.squad.find((x) => x.who === w)!;
      const i = names.find((x) => u.who[x] === w)!;
      expect(u.kind[i]).toBe(m.kind);
      expect(u.xp[i]).toBeGreaterThanOrEqual(m.xp);
    }
    expect(new Set(names.map((i) => u.who[i])).size).toBe(names.length);
    const home = c.squad.filter((m) => !chosen.includes(m.who)).map((m) => m.who);
    expect(names.some((i) => home.includes(u.who[i]))).toBe(false);
  });

  it('a mission on its own is exactly what it was', () => {
    const a = createScenario('mission', 1, 'normal', { mission: 'storm' }).sim;
    expect(a.mission!.campaign).toBe(false);
    expect(a.outfit.owner).toBe(0);
    run(a, 5);
    expect(a.mission!.sent).toEqual([]);
  });

  it('gear does what it says', () => {
    const plain = start(at('storm', { picks: { men: [], kit: [] } }));
    const geared = start(at('storm', { picks: { men: [], kit: ['plates', 'charges'] } }));
    run(plain, 5);
    run(geared, 5);
    const [p] = plain.mission!.group('team');
    const [g] = geared.mission!.group('team');
    expect(geared.units.charges[g]).toBe(plain.units.charges[p] + 1);
    const hurt = (sim: Sim, i: number): number => {
      const hp = sim.units.hp[i];
      sim.combat.damageUnit(i, 10, -1, true);
      return hp - sim.units.hp[i];
    };
    expect(hurt(geared, g)).toBeCloseTo(hurt(plain, p) * 0.78, 1);
    // Only yours: theirs wear what they always wore.
    const [foe] = geared.mission!.group('garrison');
    const [other] = plain.mission!.group('garrison');
    expect(hurt(geared, foe)).toBeCloseTo(hurt(plain, other), 5);
    const soft = start(at('storm', { picks: { men: [], kit: ['soles', 'gloves'] } }));
    expect(soft.outfit).toMatchObject({ owner: PLAYER, tread: 0.72, grip: 0.65 });
    // Supplies.
    const rich = start(at('fort', { picks: { men: [], kit: ['supplies'] } }));
    const poor = start(at('fort', { picks: { men: [], kit: [] } }));
    expect(rich.economy.player(PLAYER).funds).toBe(poor.economy.player(PLAYER).funds + 250);
    // Dressings: patched up when the next stage begins.
    const [med] = [start(at('storm', { picks: { men: [], kit: ['dressings'] } }))];
    run(med, 5);
    const [a] = med.mission!.group('team');
    med.combat.damageUnit(a, med.units.hp[a] * 0.8, -1, true);
    const low = med.units.hp[a];
    med.mission!.begin(med, 1, 'foot', med.mission!.group('team'), { x: 0, z: 0 });
    expect(med.units.hp[a]).toBeGreaterThan(low * 2);
  });

  it('what earlier days won shows on the ground', () => {
    const plain = start(at('storm'));
    const short = start(at('storm', { edge: ['shortages'] }));
    run(plain, 5);
    run(short, 5);
    expect(short.mission!.group('garrison').length).toBe(plain.mission!.group('garrison').length - 2);
    const car = (sim: Sim): number => sim.mission!.group('car').length;
    const drive = start(at('longshot'));
    const walk = start(at('longshot', { edge: ['papers'] }));
    run(drive, 5);
    run(walk, 5);
    expect([car(drive), car(walk)]).toEqual([1, 0]);
    // The colonel, warned, has nothing to get into: he must still not break the mission.
    run(walk, 100);
    walk.mission!.alarm = true;
    run(walk, 1200);
    expect(walk.result).toBeNull();
    // A howitzer taken at your own castle goes along to the fortress.
    const guns = ['guns' as const, null].map((e) => {
      const sim = start(at('blackout', { edge: e ? [e] : [] }));
      run(sim, 5);
      sim.damageStructure(sim.structures.find((s) => s.kind === 'generator' && s.owner === ENEMY)!, 1e9, true);
      run(sim, 40);
      return sim.mission!.group('force').filter((i) => sim.units.kind[i] === UnitKind.Howitzer).length;
    });
    expect(guns).toEqual([1, 0]);
    const stores = start(at('convoy', { edge: ['stores'], picks: { men: [], kit: [] } }));
    const none = start(at('convoy', { picks: { men: [], kit: [] } }));
    expect(stores.economy.player(PLAYER).funds).toBeGreaterThan(none.economy.player(PLAYER).funds);
  });

  it('the last day: the missing are in the cage, the rest come over the wall, and it all survives a save', () => {
    const c0 = at('turncoat');
    const [gone, ...rest] = c0.squad;
    const c: Campaign = { ...c0, squad: rest, lost: [{ who: gone.who, kind: gone.kind, xp: gone.xp, kills: gone.kills, day: 3, how: 'missing' }], edge: ['skies', 'leaderless'] };
    let sim = start(c);
    run(sim, 20);
    sim = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'normal', { mission: 'turncoat', campaign: ordersFor(c) })))).sim;
    const m = sim.mission!;
    sim.damageStructure(sim.structureById(m.goal[0])!, 1e9, true);
    run(sim, 10);
    expect(m.stage).toBe(1);
    expect(m.group('prisoners').length).toBe(8);
    expect(m.group('prisoners').some((i) => sim.units.who[i] === gone.who && sim.units.kind[i] === gone.kind)).toBe(true);
    for (const id of m.goal.slice(1, 3)) sim.devices.capture(sim.structureById(id)!, PLAYER);
    run(sim, 10);
    expect(m.stage).toBe(2);
    const men = ordersFor(c).men;
    expect(m.group('friends').length).toBe(men.length - 2);
    expect(m.timer!).toBeLessThanOrEqual(130);
    expect([...m.sent].sort()).toEqual([...men.map((v) => v.who), gone.who].sort());
  });
});
