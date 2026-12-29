import { describe, expect, it } from 'vitest';
import { missionOf, newCampaign, ordersFor, DAYS, settleDay, suggest, type Campaign, type DayKey, type Outcome } from '../src/game/campaign';
import { castlePlans, castleRows } from '../src/game/castleReport';
import { scene } from '../src/game/story';
import { readCastle, rebuildCastle, recordCastle, restCastle, type Castle } from '../src/sim/castle';
import { CAMP, FORT, RING } from '../src/sim/missions/fortGround';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import type { Sim } from '../src/sim/sim';
import { maxHp, Res, STRUCTURE_DEFS } from '../src/sim/structures';
import { UnitKind } from '../src/sim/unitTypes';

/** What you build in the siege is there again when they come to take it back. */

const at = (key: DayKey, over: Partial<Campaign> = {}): Campaign => ({ ...newCampaign(77, 'normal'), day: DAYS.indexOf(key), ...over });
const start = (c: Campaign): Sim => createScenario('mission', 1, c.difficulty, { mission: missionOf(c)!, campaign: ordersFor(c) }).sim;
const run = (sim: Sim, sec: number): void => {
  for (let t = 0; t < sec * 20; t++) {
    sim.step();
    sim.drainEvents();
  }
};
const tileOf = (b: Castle['built'][number]): string => b.slice(0, 5).join(' ');

/** The siege with a few things of your own built, and the fort taken through a hole in its west wall. */
function siege(): { sim: Sim; castle: Castle } {
  const sim = start(at('fort'));
  run(sim, 1);
  for (let k = 0; k < 6; k++) expect(sim.placeStructure('wall', PLAYER, CAMP.x + 14, CAMP.z - 3 + k)).toBeTruthy();
  const tower = sim.placeStructure('guntower', PLAYER, CAMP.x + 14, CAMP.z - 6)!;
  tower.hp = maxHp(tower) / 4;
  for (const dz of [-3, -2, 0]) sim.removeStructure(sim.structureAt(FORT.x - RING, FORT.z + dz)!);
  sim.removeStructure(sim.economy.hqOf(ENEMY)!);
  sim.economy.player(PLAYER).funds = 321;
  return { sim, castle: recordCastle(sim, PLAYER, sim.mission!.sent) };
}

describe('a castle that lasts', () => {
  const { sim: before, castle } = siege();

  it('is written down whole: yours and theirs, with the damage, and without the squad', () => {
    expect(castle.built.filter((b) => b[0] === 'hq').length).toBe(1);
    expect(castle.built.find((b) => b[0] === 'guntower' && b[1] === CAMP.x + 14)![5]).toBe(25);
    expect(castle.funds).toBe(321);
    expect(castle.people).toBeGreaterThan(5);
    // Whoever has a name in the squad comes back by themselves.
    const u = before.units;
    const mine = Array.from({ length: u.count }, (_, i) => i).filter((i) => u.alive[i] && u.owner[i] === PLAYER && u.kind[i] === UnitKind.Rifleman);
    const strangers = mine.filter((i) => !before.mission!.sent.includes(u.who[i])).length;
    expect(castle.troops.find(([k]) => k === UnitKind.Rifleman)?.[1] ?? 0).toBe(strangers);
    expect(JSON.stringify(castle).length).toBeLessThan(9000);
    expect(readCastle(JSON.parse(JSON.stringify(castle)))).toEqual(castle);
  });

  it('comes back on the same ground, hole and all', () => {
    const c = settleDay(at('fort'), { key: 'fort', stars: 2, alive: ordersFor(at('fort')).men.map((m) => ({ ...m, hp: 1 })), sent: ordersFor(at('fort')).men.map((m) => m.who), castle });
    expect(missionOf(c)).toBe('hold');
    expect(ordersFor(c).castle).toEqual(castle);
    const sim = start(c);
    const again = recordCastle(sim, PLAYER, sim.mission!.sent);
    expect(again.built.map(tileOf).sort()).toEqual(castle.built.map(tileOf).sort());
    expect(sim.structures.every((s) => s.owner !== ENEMY)).toBe(true);
    expect(sim.structureAt(FORT.x - RING, FORT.z)).toBeFalsy();
    expect(sim.economy.player(PLAYER).funds).toBeGreaterThanOrEqual(castle.funds);
    // Building goes for the fort as well as for the camp.
    expect(sim.economy.canPlace(PLAYER, 'wall', FORT.x - RING, FORT.z)).toMatchObject({ ok: true });
  });

  it('mends and works while you are away, but nothing that is gone comes back', () => {
    const later = restCastle(castle);
    expect(later.built.length).toBe(castle.built.length);
    expect(later.built.find((b) => b[0] === 'guntower' && b[1] === CAMP.x + 14)![5]).toBe(85);
    expect(later.funds).toBeGreaterThan(castle.funds);
    expect(later.stock.every((n, k) => n >= castle.stock[k] || k === Res.Steel)).toBe(true);
    // However long it goes on, the stores only hold what they hold.
    let c = castle;
    for (let k = 0; k < 30; k++) c = restCastle(c);
    const room = c.built.reduce((n, b) => n + (STRUCTURE_DEFS[b[0]].storage?.capacity ?? 0) * 2, 0);
    expect(c.stock.reduce((n, k) => n + k, 0)).toBeLessThan(room + castle.stock.reduce((n, k) => n + k, 0));
    expect(c.people).toBeLessThanOrEqual(60);
  });

  it('is there on the days fought in it, and older by a day after the others', () => {
    const go = (c: Campaign, o: Partial<Outcome> = {}): Campaign => settleDay(c, { key: missionOf(c)!, stars: 0, alive: ordersFor(c).men.map((m) => ({ ...m, hp: 1 })), sent: ordersFor(c).men.map((m) => m.who), ...o });
    let c = go(at('fort'), { castle });
    c = go(c, { castle: { ...castle, funds: 100 } });
    expect(missionOf(c)).toBe('convoy');
    expect(ordersFor(c).castle ?? null).toBeNull();
    c = go(c);
    c = go(c);
    expect(missionOf(c)).toBe('vigil');
    expect(ordersFor(c).castle!.funds).toBeGreaterThan(100);
    expect(ordersFor(c).castle!.built.find((b) => b[0] === 'guntower' && b[1] === CAMP.x + 14)![5]).toBe(100);
    // Those of the garrison who join the squad aren't counted twice.
    const few = { ...at('fort'), squad: at('fort').squad.slice(0, 4) };
    const strangers = [50001, 50002].map((who) => ({ who, kind: UnitKind.Rifleman, xp: 2, kills: 1, battles: 1, hp: 1 }));
    const joined = go(few, { castle: { ...castle, troops: [[UnitKind.Rifleman, 5]] }, alive: strangers });
    expect(joined.last!.joined.length).toBe(2);
    expect(joined.castle!.troops).toEqual([[UnitKind.Rifleman, 3]]);
  });

  it('is told about in words and drawn from above', () => {
    const row = (c: Castle, key: string) => castleRows(c).find((r) => r.key === key)!;
    expect(row(castle, 'camp')).toMatchObject({ good: false, name: 'Your camp is open in the north, south and west' });
    const wall = (tx: number, tz: number): Castle['built'][number] => ['wall', tx, tz, 0, 1, 100, 0];
    const line = Array.from({ length: 33 }, (_, k) => k - 16);
    const [hx, hz] = castle.built.find((b) => b[0] === 'hq')!.slice(1, 3) as [number, number];
    const half = { ...castle, built: [...castle.built, ...line.flatMap((k) => [wall(hx + 18, hz + k), wall(hx + k, hz - 16)])] };
    expect(row(half, 'camp')).toMatchObject({ good: false, name: 'Your camp is open in the south and west' });
    const round = { ...castle, built: [...half.built, ...line.flatMap((k) => [wall(hx - 16, hz + k), wall(hx + k, hz + 18)])] };
    expect(row(round, 'camp')).toMatchObject({ good: true });
    expect(row(castle, 'fort')).toMatchObject({ good: false, name: 'The fort has holes in it' });
    expect(row(castle, 'fort').text).toContain('west');
    const whole = { ...castle, built: [...castle.built, ...[-3, -2].map((dz): Castle['built'][number] => ['wall', FORT.x - RING, FORT.z + dz, 0, 1, 100, 0]), ['gate', FORT.x - RING, FORT.z - 1, Math.round((Math.PI / 2) * 1000) / 1000, 1, 100, 0] as Castle['built'][number]] };
    expect(row(whole, 'fort')).toMatchObject({ good: true });
    const bare = { ...castle, built: castle.built.filter((b) => b[0] === 'hq'), troops: [] };
    expect(castleRows(bare).filter((r) => r.good)).toEqual([]);
    for (const c of [castle, whole, bare, half, round]) for (const r of castleRows(c)) expect(`${r.name} ${r.text}`).not.toMatch(/undefined|NaN|null| {2}|^,|: ,/);
    const [camp, fort] = castlePlans(castle);
    expect(camp.boxes.some((b) => b.what === 'gun')).toBe(true);
    expect(fort.boxes.filter((b) => b.what === 'gone').length).toBe(3);
    expect(castlePlans(whole)[1].boxes.filter((b) => b.what === 'gone').length).toBe(0);
  });

  it('nonsense in the browser is thrown away', () => {
    for (const bad of [null, 5, 'x', {}, { built: [], stock: [], troops: [] }, { built: [['house', 1, 1]], stock: [], troops: [] }]) expect(readCastle(bad)).toBeNull();
    const odd = readCastle({ built: [['hq', 40, 80, 0, 1, 100, 0], ['toString', 1, 1, 0, 1, 1, 0], ['wall', -5, 1e9, 'x', 99, -1, 0], null], funds: 1e99, stock: ['a', 5], people: -3, troops: [[UnitKind.Rifleman, 1e6], [400, 2], 'x'] })!;
    expect(odd.built.map((b) => b[0])).toEqual(['hq', 'wall']);
    expect(odd.funds).toBe(1e5);
    expect(odd.people).toBe(0);
    expect(odd.troops).toEqual([[UnitKind.Rifleman, 18]]);
    // Even that doesn't break the mission.
    const sim = start(at('hold', { castle: odd }));
    run(sim, 1);
    expect(sim.economy.hqOf(PLAYER)).toBeTruthy();
    expect(sim.result).toBeNull();
    expect(rebuildCastle(sim, PLAYER, { ...odd, built: [] })).toEqual([]);
  });

  it('they come for the fort first; saved in the middle of it, it goes on just the same', () => {
    const c = at('hold', { castle });
    const a = start(c);
    run(a, 200);
    expect(a.mission!.stage).toBeGreaterThan(0);
    const near = (sim: Sim, p: { x: number; z: number }, r: number): number => Array.from({ length: sim.units.count }, (_, i) => i).filter((i) => sim.units.alive[i] && sim.units.owner[i] === ENEMY && Math.hypot(sim.units.x[i] - p.x, sim.units.z[i] - p.z) < r).length;
    expect(near(a, FORT, 45)).toBeGreaterThan(4);
    const b = loadSim(JSON.parse(JSON.stringify(saveSim(a, 'mission', 1, 'normal', { mission: 'hold', campaign: ordersFor(c) })))).sim;
    run(a, 15);
    run(b, 15);
    expect(b.hash()).toBe(a.hash());
    expect(b.mission!.status(b)).toEqual(a.mission!.status(a));
  });

  it('at night they go for the lights, then a gate, then bring guns; no tank if you kept the road', () => {
    const kinds = (sim: Sim): Set<number> => new Set(Array.from({ length: sim.units.count }, (_, i) => i).filter((i) => sim.units.alive[i] && sim.units.owner[i] === ENEMY).map((i) => sim.units.kind[i]));
    const tanks: boolean[] = [];
    for (const edge of [['road' as const], []]) {
      const sim = start(at('vigil', { castle, edge }));
      const seen = new Set<number>();
      let dark = false;
      for (let n = 0; n < 42 && !sim.result; n++) {
        run(sim, 10);
        for (const k of kinds(sim)) seen.add(k);
        dark ||= sim.cycle.daylight < 0.05;
        // (Whatever happens to the castle meanwhile.)
        const hq = sim.economy.hqOf(PLAYER)!;
        hq.hp = maxHp(hq);
        for (const i of [...sim.mission!.group('commander'), ...Array.from({ length: sim.units.count }, (_, k) => k).filter((k) => sim.units.kind[k] === UnitKind.Commander)]) sim.units.hp[i] = 1e6;
      }
      expect(dark).toBe(true);
      for (const k of [UnitKind.Operator, UnitKind.Rifleman, UnitKind.Howitzer]) expect(seen.has(k)).toBe(true);
      tanks.push(seen.has(UnitKind.Tank));
    }
    expect(tanks).toEqual([false, true]);
  }, 20000);

  describe('how much you put by for the siege', () => {
    const ids = (sim: Sim, owner: number, kind?: number): number[] => Array.from({ length: sim.units.count }, (_, i) => i).filter((i) => sim.units.alive[i] && sim.units.owner[i] === owner && (kind === undefined || sim.units.kind[i] === kind));
    const camp = (() => {
      const sim = start(at('founding'));
      run(sim, 1);
      return recordCastle(sim, PLAYER, sim.mission!.sent, true);
    })();
    const day = (over: Partial<Castle>, c: Partial<Campaign> = {}): Campaign => {
      const d = at('fort', { castle: { ...camp, ...over }, ...c });
      // (Without the crate of supplies you can pick as gear.)
      return { ...d, picks: { ...suggest(d), kit: [] } };
    };
    const stock = (steel: number, fuel: number): number[] => camp.stock.map((n, r) => (r === Res.Steel ? steel : r === Res.Fuel ? fuel : n));
    const modest = day({ funds: 300, stock: stock(20, 0) });
    const rich = day({ funds: 3500, stock: stock(120, 80) });

    it('a modest camp gets something from the trucks and finds the fort as it was; a rich one gets nothing and finds rockets, mines and tanks', () => {
      const [a, b] = [start(modest), start(rich)];
      expect(a.economy.player(PLAYER).funds).toBeGreaterThan(300);
      expect(b.economy.player(PLAYER).funds).toBe(3500);
      expect(b.economy.player(PLAYER).stock[Res.Steel]).toBe(120);
      expect(ids(a, ENEMY, UnitKind.Tank)).toHaveLength(0);
      expect(ids(b, ENEMY, UnitKind.Tank)).toHaveLength(3);
      expect(ids(b, ENEMY, UnitKind.AT).length).toBeGreaterThan(ids(a, ENEMY, UnitKind.AT).length + 5);
      const mines = (sim: Sim): number => sim.structures.filter((s) => s.owner === ENEMY && s.kind === 'mines').length;
      expect(mines(b)).toBeGreaterThan(mines(a));
      run(a, 1);
      run(b, 1);
      expect(a.mission!.clue).not.toContain('tanks');
      expect(b.mission!.clue).toContain('tanks in front of the west gate');
      // Whoever burned his stores burned half of that as well.
      expect(ids(start({ ...rich, edge: ['burnt'] }), ENEMY, UnitKind.AT).length).toBeLessThan(ids(b, ENEMY, UnitKind.AT).length - 2);
    });

    it('the captain has seen it too', () => {
      const told = (c: Campaign): boolean => scene(c).lines.some((l) => l.who === 'Captain Vale' && l.text.includes('tanks'));
      expect(told(rich)).toBe(true);
      expect(told(modest)).toBe(false);
    });

    it('what he got for it stays at home: it never comes for your camp', () => {
      const sim = start(rich);
      run(sim, 1);
      const tanks = ids(sim, ENEMY, UnitKind.Tank);
      let out = 0;
      for (let k = 0; k < 40 && !sim.result; k++) {
        run(sim, 10);
        for (const i of sim.units.alive[tanks[0]] ? tanks : []) out = Math.max(out, Math.hypot(sim.units.x[i] - FORT.x, sim.units.z[i] - FORT.z));
      }
      expect(out).toBeGreaterThan(0);
      expect(out).toBeLessThan(45);
    }, 15000);

    it('the day after, they bring rockets for your tanks', () => {
      const rockets = [[], [[UnitKind.Tank, 4]]].map((more) => {
        const sim = start(at('hold', { castle: { ...castle, troops: [...castle.troops, ...(more as [number, number][])] } }));
        const seen = new Set<number>();
        for (let k = 0; k < 22 && !sim.result; k++) {
          run(sim, 10);
          for (const i of ids(sim, ENEMY, UnitKind.AT)) seen.add(i);
        }
        return seen.size;
      });
      expect(rockets[1]).toBeGreaterThan(rockets[0]);
    }, 15000);
  });
});
