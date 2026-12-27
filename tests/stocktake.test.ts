import { describe, expect, it } from 'vitest';
import { GameMap, Tile } from '../src/sim/map';
import { Sim } from '../src/sim/sim';
import { PRICES, Res, STRUCTURE_DEFS } from '../src/sim/structures';
import { UnitKind } from '../src/sim/unitTypes';

const PLAYER = 1;
const ENEMY = 2;

function open(): Sim {
  const map = new GameMap(60, 60, 1);
  map.tiles.fill(Tile.Sand);
  return new Sim({ map, seed: 5, startSec: 100 });
}

/** Seconds until `done`, or Infinity. */
function until(sim: Sim, max: number, done: () => boolean): number {
  for (let n = 0; n < max * 20; n++) {
    sim.step();
    sim.drainEvents();
    if (done()) return n / 20;
  }
  return Infinity;
}

describe('things do what the game says they do', () => {
  it('a howitzer told to shell a wall, a gate or a tower brings it down', () => {
    for (const kind of ['wall', 'gate', 'tower'] as const) {
      const sim = open();
      const s = sim.placeStructure(kind, ENEMY, 40, 30)!;
      const gun = sim.spawnUnit(UnitKind.Howitzer, PLAYER, 20, 30);
      sim.enqueue({ type: 'attackStructure', owner: PLAYER, ids: [gun], structure: s.id });
      expect(until(sim, 90, () => !sim.structureById(s.id)), kind).toBeLessThan(90);
    }
  });

  it('a ditch holds a tank up far longer than an engineer or a Breacher', () => {
    const cross = (kind: number): number => {
      const sim = open();
      sim.placeStructure('hq', PLAYER, 45, 28);
      for (let z = 0; z < 60; z++) sim.placeStructure('ditch', PLAYER, 35, z);
      const i = sim.spawnUnit(kind, ENEMY, 26, 30.5);
      sim.enqueue({ type: 'assault', owner: ENEMY, ids: [i], target: PLAYER });
      return until(sim, 80, () => sim.units.x[i] > 36.2);
    };
    const tank = cross(UnitKind.Tank);
    expect(tank).toBeGreaterThan(25);
    expect(tank).toBeLessThan(80);
    expect(cross(UnitKind.Engineer)).toBeLessThan(15);
    expect(cross(UnitKind.Breacher)).toBeLessThan(15);
  });

  it('each lumber camp upgrade brings in about a quarter more timber, or better', () => {
    const made = (level: number): number => {
      const sim = open();
      for (let k = 0; k < 40; k++) {
        const x = 26 + (k % 10);
        const z = 38 + Math.floor(k / 10);
        sim.map.trees.push({ x: x + 0.5, z: z + 0.5, wood: 8 } as never);
        sim.map.treeAt[sim.map.idx(x, z)] = sim.map.trees.length - 1;
      }
      sim.placeStructure('hq', PLAYER, 10, 28);
      sim.placeStructure('depot', PLAYER, 24, 30);
      sim.placeStructure('lumber', PLAYER, 31, 31)!.level = level;
      sim.economy.player(PLAYER).nightShift = true;
      sim.spawnUnit(UnitKind.Civilian, PLAYER, 29, 31);
      const before = sim.economy.player(PLAYER).stock[Res.Timber];
      until(sim, 300, () => false);
      return sim.economy.player(PLAYER).stock[Res.Timber] - before;
    };
    const [plain, saws, loader] = [1, 2, 3].map(made);
    expect(saws / plain).toBeGreaterThan(1.2);
    expect(loader / saws).toBeGreaterThan(1.2);
  });

  it('stairs turn to what they serve and reach its top; a ramp stands square to it', () => {
    const sim = open();
    sim.placeStructure('wall', PLAYER, 10, 10);
    sim.placeStructure('tower', PLAYER, 20, 10);
    const low = sim.placeStructure('stairs', PLAYER, 10, 11)!;
    const high = sim.placeStructure('stairs', PLAYER, 20, 12)!;
    const deck = (s: { tx: number; tz: number }): number => sim.map.deckH[sim.map.idx(s.tx, s.tz)];
    expect(low.rot).toBeCloseTo(Math.PI);
    expect(deck(low)).toBeCloseTo(STRUCTURE_DEFS.stairs.deckH!);
    expect(deck(high) / STRUCTURE_DEFS.tower.deckH!).toBeCloseTo(deck(low) / STRUCTURE_DEFS.wall.deckH!);

    sim.placeStructure('gate', PLAYER, 30, 30, 0);
    const b = sim.spawnUnit(UnitKind.Breacher, ENEMY, 30.4, 26);
    const gate = sim.structureAt(30, 30)!;
    sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: [b], structure: gate.id });
    until(sim, 30, () => sim.structures.some((s) => s.kind === 'ramp'));
    const ramp = sim.structures.find((s) => s.kind === 'ramp')!;
    expect(Math.abs(Math.sin(ramp.rot) * Math.cos(ramp.rot))).toBeLessThan(1e-6);
    expect(sim.map.topAhead(ramp.tx, ramp.tz, ramp.rot)).toBeCloseTo(STRUCTURE_DEFS.gate.deckH!);
  });

  it('nothing made from bought steel sells for more than the steel cost', () => {
    for (const r of STRUCTURE_DEFS.arms.recipes!) expect(Math.floor(PRICES[r.output] / 2)).toBeLessThanOrEqual(r.inputAmount * PRICES[r.input]);
  });

  it('demolishing gives back half of everything paid, fuel too', () => {
    const sim = open();
    sim.placeStructure('hq', PLAYER, 10, 28);
    sim.placeStructure('depot', PLAYER, 24, 30);
    sim.economy.recount();
    const p = sim.economy.player(PLAYER);
    p.stock[Res.Fuel] = 10;
    const t = sim.placeStructure('trench', PLAYER, 30, 20)!;
    expect(sim.economy.demolish(PLAYER, t.id)).toBe(true);
    expect(p.stock[Res.Fuel]).toBe(11);
  });
});
