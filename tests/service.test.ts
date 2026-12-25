import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keepVeterans, sanitizeVeterans, veteransFor } from '../src/game/veterans';
import { TICK_RATE } from '../src/sim/clock';
import { GameMap, Tile } from '../src/sim/map';
import { loadSim, saveSim, type SimSave } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { RANKS, SURVIVOR_XP, VETERANS_MAX, rankFor, rankedName, serves, soldierName, type Veteran } from '../src/sim/service';
import { Sim, type SimEvent } from '../src/sim/sim';
import { UNIT_TYPES, UnitKind } from '../src/sim/unitTypes';

function openSim(): Sim {
  const map = new GameMap(64, 64, 1);
  map.tiles.fill(Tile.Sand);
  const sim = new Sim({ map, seed: 9, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}

function run(sim: Sim, sec: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < sec * TICK_RATE; i++) {
    sim.step();
    out.push(...sim.drainEvents());
  }
  return out;
}

describe('names', () => {
  it('foot soldiers get a name; civilians, vehicles, drones and the Commander do not', () => {
    const sim = openSim();
    const ids = Object.values(UNIT_TYPES).map((t, i) => [t.id, sim.spawnUnit(t.id, PLAYER, 5.5 + i * 3, 10.5)] as const);
    run(sim, 1);
    for (const [kind, id] of ids) expect(sim.units.who[id] > 0, UNIT_TYPES[kind].name).toBe(serves(kind));
    expect(serves(UnitKind.Rifleman) && serves(UnitKind.Operator) && serves(UnitKind.Engineer)).toBe(true);
    expect(serves(UnitKind.Commander) || serves(UnitKind.Civilian) || serves(UnitKind.Tank) || serves(UnitKind.ReconDrone)).toBe(false);
  });

  it('surnames are not shared on one side, and every number gives a readable name', () => {
    const sim = openSim();
    const ids = Array.from({ length: 40 }, (_, i) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 4.5 + (i % 20) * 2, 10.5 + Math.floor(i / 20) * 2));
    run(sim, 1);
    const surnames = ids.map((i) => soldierName(sim.units.who[i]).split(' ')[1]);
    expect(new Set(surnames).size).toBe(ids.length);
    for (const who of [1, 27, 999, 2210, 65535]) expect(soldierName(who)).toMatch(/^[A-Z]\. [A-Z][a-z]+$/);
    expect(soldierName(0)).toBe('');
  });

  it('a new soldier in a reused slot starts with a clean record', () => {
    const sim = openSim();
    const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 10.5);
    run(sim, 1);
    sim.service.gain(a, 30);
    expect(sim.units.rank[a]).toBe(RANKS.length - 1);
    sim.combat.damageUnit(a, 1e6, -1);
    const b = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 10.5);
    expect(b).toBe(a);
    expect([sim.units.who[b], sim.units.xp[b], sim.units.kills[b], sim.units.rank[b], sim.units.battles[b]]).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('ranks', () => {
  it('damage earns experience in proportion, and the kill goes to whoever finished it', () => {
    const sim = openSim();
    const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 10.5);
    const b = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 12.5, 10.5);
    const foe = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 40.5, 40.5);
    const hp = sim.units.hp[foe];
    sim.combat.damageUnit(foe, hp * 0.75, a, true);
    sim.combat.damageUnit(foe, hp * 10, b, true);
    expect(sim.units.xp[a]).toBeCloseTo(0.75, 3);
    expect(sim.units.xp[b]).toBeCloseTo(0.25, 3);
    expect([sim.units.kills[a], sim.units.kills[b]]).toEqual([0, 1]);
  });

  it('civilians and your own side are worth nothing; armor is worth more', () => {
    const sim = openSim();
    const a = sim.spawnUnit(UnitKind.AT, PLAYER, 10.5, 10.5);
    sim.combat.damageUnit(sim.spawnUnit(UnitKind.Civilian, ENEMY, 40.5, 40.5), 1e6, a, true);
    sim.combat.damageUnit(sim.spawnUnit(UnitKind.Rifleman, PLAYER, 42.5, 40.5), 1e6, a, true);
    expect(sim.units.xp[a]).toBe(0);
    expect(sim.units.kills[a]).toBe(0);
    sim.combat.damageUnit(sim.spawnUnit(UnitKind.Tank, ENEMY, 44.5, 40.5), 1e6, a, true);
    expect(sim.units.xp[a]).toBe(4);
  });

  it('promotions are announced once per rank', () => {
    const sim = openSim();
    const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 10.5);
    sim.service.gain(a, RANKS[1].xp - 0.1);
    expect(sim.units.rank[a]).toBe(0);
    sim.service.gain(a, 0.2);
    sim.service.gain(a, 0.2);
    const promoted = sim.drainEvents().filter((e) => e.type === 'promoted');
    expect(promoted).toEqual([{ type: 'promoted', unit: a, owner: PLAYER, rank: 1 }]);
    expect(rankFor(1e9)).toBe(RANKS.length - 1);
  });

  it('rank steadies the hands, but only modestly', () => {
    const sim = openSim();
    const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 10.5);
    expect([sim.service.steady(a), sim.service.quick(a), sim.service.cool(a)]).toEqual([1, 1, 1]);
    sim.service.gain(a, 1000);
    // Aim and rate of fire stay close to a recruit's; recovering under fire may differ more.
    for (const [f, least] of [[sim.service.steady(a), 0.8], [sim.service.quick(a), 0.85], [sim.service.cool(a), 0.65]]) {
      expect(f).toBeLessThan(1);
      expect(f).toBeGreaterThanOrEqual(least);
    }
  });

  it('veterans beat recruits more often than not, without being unbeatable', () => {
    let won = 0;
    const N = 40;
    for (let k = 0; k < N; k++) {
      const map = new GameMap(48, 48, 1);
      map.tiles.fill(Tile.Sand);
      const sim = new Sim({ map, seed: 100 + k, startSec: 100 });
      sim.economy.player(PLAYER);
      sim.economy.player(ENEMY);
      const mine: number[] = [];
      for (let i = 0; i < 4; i++) {
        mine.push(sim.spawnUnit(UnitKind.Rifleman, PLAYER, 18.5, 18.5 + i * 1.5));
        sim.spawnUnit(UnitKind.Rifleman, ENEMY, 25.5, 18.5 + i * 1.5);
        sim.service.gain(mine[i], 1000);
      }
      run(sim, 40);
      const left = (o: number): number => Array.from({ length: sim.units.count }, (_, i) => i).filter((i) => sim.units.alive[i] && sim.units.owner[i] === o).length;
      if (left(PLAYER) > left(ENEMY)) won++;
    }
    expect(won / N).toBeGreaterThan(0.6);
    expect(won / N).toBeLessThan(0.97);
  });

  it('ranked soldiers who die are remembered; unknown privates are not', () => {
    const sim = openSim();
    const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 10.5);
    const b = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20.5, 10.5);
    run(sim, 1);
    sim.service.gain(a, RANKS[2].xp);
    const who = sim.units.who[a];
    sim.combat.damageUnit(a, 1e6, -1);
    sim.combat.damageUnit(b, 1e6, -1);
    expect(sim.service.fallen.map((f) => [f.who, f.rank])).toEqual([[who, 2]]);
    const death = sim.drainEvents().find((e) => e.type === 'death');
    expect(death).toMatchObject({ who, rank: 2 });
    expect(rankedName(who, 2)).toMatch(/^Sgt [A-Z]\. /);
  });
});

describe('veterans', () => {
  const vet = (who: number, over: Partial<Veteran> = {}): Veteran => ({ who, kind: UnitKind.Rifleman, xp: 6, kills: 5, battles: 1, ...over });

  it('they replace the starting riflemen, keep their trade and record, and only join your side', () => {
    const veterans = [vet(10), vet(11, { kind: UnitKind.Marksman, xp: 12, kills: 9 }), vet(12), vet(13), vet(14)];
    const plain = createScenario('skirmish', 5, 'normal', {}).sim;
    const { sim } = createScenario('skirmish', 5, 'normal', { veterans });
    const u = sim.units;
    const army = (s: Sim, o: number): number[] => Array.from({ length: s.units.count }, (_, i) => i).filter((i) => s.units.alive[i] && s.units.owner[i] === o && serves(s.units.kind[i]));
    expect(army(plain, PLAYER).length).toBe(4);
    expect(army(sim, PLAYER).length).toBe(5);
    expect(army(sim, ENEMY).length).toBe(4);
    const m = army(sim, PLAYER).find((i) => u.who[i] === 11)!;
    expect([u.kind[m], u.rank[m], u.kills[m], u.battles[m]]).toEqual([UnitKind.Marksman, 3, 9, 1]);
    run(sim, 1);
    expect(u.who[m]).toBe(11);
  });

  it('the best survivors go on, with a little experience for coming through', () => {
    const sim = openSim();
    const ids = Array.from({ length: 9 }, (_, i) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 5.5 + i * 2, 10.5));
    sim.spawnUnit(UnitKind.Commander, PLAYER, 5.5, 20.5);
    sim.spawnUnit(UnitKind.Rifleman, ENEMY, 50.5, 50.5);
    run(sim, 1);
    ids.forEach((id, i) => sim.service.gain(id, i));
    const v = sim.service.veterans(PLAYER);
    expect(v.length).toBe(VETERANS_MAX);
    expect(v[0].who).toBe(sim.units.who[ids[8]]);
    expect(v[0].xp).toBeCloseTo(8 + SURVIVOR_XP);
    expect(v[0].battles).toBe(1);
  });

  it('a saved battle keeps names, ranks and the fallen, and carries on identically', () => {
    const { sim } = createScenario('skirmish', 5, 'normal', { veterans: [vet(10)] });
    run(sim, 20);
    const id = sim.service.best(PLAYER, 1)[0];
    sim.service.gain(id, 20);
    const lost = sim.service.best(PLAYER, 2)[1];
    sim.service.gain(lost, 5);
    sim.combat.damageUnit(lost, 1e6, -1);
    const save = JSON.parse(JSON.stringify(saveSim(sim, 'skirmish', 5, 'normal', {}))) as SimSave;
    const copy = loadSim(save).sim;
    expect(copy.units.who[id]).toBe(sim.units.who[id]);
    expect(copy.units.rank[id]).toBe(sim.units.rank[id]);
    expect(copy.service.fallen).toEqual(sim.service.fallen);
    run(sim, 30);
    run(copy, 30);
    expect(copy.hash()).toBe(sim.hash());
  });

  it('a save from before service records still loads, and its soldiers get names', () => {
    const { sim } = createScenario('skirmish', 5, 'normal', {});
    run(sim, 5);
    const save = JSON.parse(JSON.stringify(saveSim(sim, 'skirmish', 5, 'normal', {}))) as { sim: { service?: unknown; units: Record<string, unknown> } } & SimSave;
    delete save.sim.service;
    for (const k of ['who', 'xp', 'kills', 'rank', 'battles']) delete save.sim.units[k];
    const copy = loadSim(save).sim;
    run(copy, 2);
    for (const i of copy.service.best(PLAYER, 10)) expect(copy.units.who[i]).toBeGreaterThan(0);
    expect(copy.service.best(PLAYER, 10).length).toBeGreaterThan(0);
  });

  describe('between battles', () => {
    beforeEach(() => {
      const data = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => data.get(k) ?? null,
        setItem: (k: string, v: string) => void data.set(k, v),
        removeItem: (k: string) => void data.delete(k),
      });
    });

    it('each stage starts with the people who came out of the one before', () => {
      expect(veteransFor(null)).toEqual([]);
      expect(veteransFor(0)).toEqual([]);
      expect(veteransFor(1)).toEqual([]);
      keepVeterans(0, [vet(1)]);
      keepVeterans(1, [vet(1), vet(2)]);
      expect(veteransFor(1).map((v) => v.who)).toEqual([1]);
      expect(veteransFor(2).map((v) => v.who)).toEqual([1, 2]);
      // Replaying an earlier stage changes only who sets out for the next one.
      keepVeterans(0, [vet(7)]);
      expect(veteransFor(1).map((v) => v.who)).toEqual([7]);
      expect(veteransFor(2).map((v) => v.who)).toEqual([1, 2]);
    });

    it('damaged records are dropped, not trusted', () => {
      localStorage.setItem('siege-veterans', '{oops');
      expect(veteransFor(1)).toEqual([]);
      const bad = [null, 5, {}, vet(0), vet(3, { kind: UnitKind.Tank }), vet(4, { kind: 99 }), vet(5, { xp: NaN }), vet(6), vet(6)];
      expect(sanitizeVeterans(bad).map((v) => v.who)).toEqual([6]);
      expect(sanitizeVeterans([vet(8, { xp: 1e12 })])[0].xp).toBe(1000);
      expect(sanitizeVeterans(Array.from({ length: 50 }, (_, i) => vet(i + 1))).length).toBe(VETERANS_MAX);
    });
  });
});
