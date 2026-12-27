import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { Block, GameMap, Tile, TOP_STEP } from '../src/sim/map';
import { Sim } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';
import { Order, Posture, STANCE_HOLD_FIRE } from '../src/sim/units';

/** Real ground (the big maps): the lie of the land, walls, roofs and tall grass decide who sees and shoots whom. */
function field(shape?: (map: GameMap) => void): Sim {
  const map = new GameMap(64, 64, 1);
  map.relief = true;
  shape?.(map);
  const sim = new Sim({ map, seed: 5, startSec: 100 });
  sim.defender = 1;
  sim.opponent = 2;
  return sim;
}

function ridge(map: GameMap, x: number, high: number, half = 4): void {
  for (let z = 0; z <= map.height; z++) for (let vx = 0; vx <= map.width; vx++) map.heights[z * (map.width + 1) + vx] = Math.max(0, high * (1 - Math.abs(vx - x) / half));
}

function wall(map: GameMap, x: number, z0: number, z1: number, top: number): void {
  for (let z = z0; z <= z1; z++) {
    map.blocked[map.idx(x, z)] = Block.Terrain;
    map.top[map.idx(x, z)] = Math.round(top / TOP_STEP);
  }
}

function roof(map: GameMap, x0: number, z0: number, n: number, high: number): void {
  for (let z = z0; z < z0 + n; z++) {
    for (let x = x0; x < x0 + n; x++) {
      const i = map.idx(x, z);
      map.blocked[i] = Block.Terrain;
      map.top[i] = Math.round((high + 0.35) / TOP_STEP);
      map.deck[i] = 1;
      map.deckH[i] = high;
    }
  }
}

/** Put somebody on the ground (or a roof) and have them stay there, quiet. */
function man(sim: Sim, kind: number, owner: number, x: number, z: number, up = false): number {
  const i = sim.spawnUnit(kind, owner, x, z);
  const u = sim.units;
  u.stance[i] = STANCE_HOLD_FIRE;
  if (up) {
    u.layer[i] = u.goalLayer[i] = 1;
    u.elev[i] = u.pelev[i] = sim.map.deckH[sim.map.idx(Math.floor(x), Math.floor(z))];
  }
  sim.tactics.setHold([i], true, false);
  return i;
}

const run = (sim: Sim, sec: number): void => {
  for (let t = 0; t < sec * TICK_RATE; t++) sim.step();
};

describe('real ground', () => {
  it('a rise in the ground hides you from the other side of it, and a hilltop sees both ways', () => {
    const sim = field((m) => ridge(m, 32, 2.4));
    const a = man(sim, UnitKind.Rifleman, 1, 24.5, 32.5);
    const b = man(sim, UnitKind.Rifleman, 2, 40.5, 32.5);
    run(sim, 1);
    expect(sim.vision.isSeen(1, b)).toBe(false);
    expect(sim.combat.los(a, b)).toBe(false);
    man(sim, UnitKind.Rifleman, 1, 32, 30.5);
    run(sim, 1);
    expect(sim.vision.isSeen(1, b)).toBe(true);
  });

  it('without the ridge they see each other, but not from the far end of the map', () => {
    const sim = field();
    man(sim, UnitKind.Rifleman, 1, 24.5, 32.5);
    const near = man(sim, UnitKind.Rifleman, 2, 40.5, 32.5);
    const far = man(sim, UnitKind.Rifleman, 2, 62.5, 60.5);
    run(sim, 1);
    expect(sim.vision.isSeen(1, near)).toBe(true);
    expect(sim.vision.isSeen(1, far)).toBe(false);
  });

  it('you can shoot over a low wall but not a high one, and lying behind it nobody sees you', () => {
    for (const [top, over] of [
      [0.5, true],
      [1.2, false],
    ] as const) {
      const sim = field((m) => wall(m, 32, 20, 44, top));
      const a = man(sim, UnitKind.Rifleman, 1, 31.4, 32.5);
      const b = man(sim, UnitKind.Rifleman, 2, 39.5, 32.5);
      expect(sim.combat.los(a, b)).toBe(over);
      expect(sim.combat.los(b, a)).toBe(over);
      sim.units.posture[a] = Posture.Prone;
      expect(sim.combat.los(b, a)).toBe(false);
    }
  });

  it('counts a low wall and the edge of a gully as cover', () => {
    const sim = field((m) => {
      wall(m, 32, 20, 44, 0.5);
      // A gully along z = 10..14.
      for (let x = 0; x <= 64; x++) for (const z of [11, 12, 13]) m.heights[z * 65 + x] = -0.9;
    });
    sim.tactics.cover.sync(sim);
    expect(sim.tactics.cover.from(31.5, 32.5, 45, 32.5)).toBeGreaterThan(0.6);
    expect(sim.tactics.cover.from(31.5, 32.5, 15, 32.5)).toBeLessThan(0.3);
    expect(sim.tactics.cover.from(20.5, 11.5, 20.5, 2)).toBeGreaterThan(0.6);
  });

  it('a roof looks over the garden wall, and someone back from its edge is out of sight from below', () => {
    const sim = field((m) => {
      roof(m, 20, 30, 5, 2.75);
      wall(m, 28, 20, 44, 1.2);
    });
    const top = man(sim, UnitKind.Marksman, 1, 24.3, 32.5, true);
    const foe = man(sim, UnitKind.Rifleman, 2, 36.5, 32.5);
    expect(sim.combat.los(top, foe)).toBe(true);
    const back = man(sim, UnitKind.Marksman, 1, 20.5, 32.5, true);
    const under = man(sim, UnitKind.Rifleman, 2, 26.5, 32.5);
    expect(sim.combat.los(under, back)).toBe(false);
    const low = man(sim, UnitKind.Rifleman, 1, 26.5, 35.5);
    expect(sim.combat.los(low, foe)).toBe(false);
  });

  it('reaches further downhill', () => {
    const sim = field((m) => ridge(m, 20, 4, 10));
    const up = man(sim, UnitKind.Marksman, 1, 20, 32.5);
    const down = man(sim, UnitKind.Marksman, 2, 40.5, 32.5);
    expect(sim.combat.reachTo(up, down)).toBeGreaterThan(sim.combat.reachTo(down, up) * 1.15);
  });

  it('tall grass hides whoever keeps still in it, until you are close or they fire', () => {
    const grass = (m: GameMap): void => {
      for (let z = 20; z < 44; z++) for (let x = 30; x < 40; x++) m.brush[m.idx(x, z)] = 1;
    };
    const seen = (d: number, posture: number, shot = false): boolean => {
      const sim = field(grass);
      const b = man(sim, UnitKind.Rifleman, 2, 33.5, 32.5);
      sim.units.posture[b] = posture;
      man(sim, UnitKind.Rifleman, 1, 33.5 - d, 32.5);
      if (shot) sim.vision.reveal[b] = 3;
      for (let t = 0; t < 10; t++) {
        sim.units.posture[b] = posture;
        sim.step();
      }
      return sim.vision.isSeen(1, b);
    };
    expect(seen(9, Posture.Stand)).toBe(false);
    expect(seen(9, Posture.Stand, true)).toBe(true);
    expect(seen(6, Posture.Stand)).toBe(true);
    expect(seen(6, Posture.Kneel)).toBe(false);
    expect(seen(3.4, Posture.Prone)).toBe(false);
    expect(seen(2, Posture.Prone)).toBe(true);
  });

  it('shots find somebody uphill and are stopped by the ground in between', () => {
    const fight = (shape: (m: GameMap) => void, x: number): number => {
      const sim = field(shape);
      const a = sim.spawnUnit(UnitKind.Rifleman, 1, 20.5, 32.5);
      const b = sim.spawnUnit(UnitKind.Rifleman, 2, x, 32.5);
      const u = sim.units;
      const hp = u.hp[b];
      for (let k = 0; k < 60; k++) sim.combat.fire(a, Math.PI / 2, 20, 1, false, 0, b);
      return hp - u.hp[b];
    };
    expect(fight((m) => ridge(m, 32, 3, 10), 31)).toBeGreaterThan(20);
    expect(fight((m) => ridge(m, 27, 2.4, 3), 33)).toBe(0);
  });

  it('is quicker along a road than through the grass, and slower uphill', () => {
    const time = (shape: (m: GameMap) => void): number => {
      const sim = field(shape);
      const i = sim.spawnUnit(UnitKind.Rifleman, 1, 12.5, 32.5);
      sim.setDestination(i, 30.5, 32.5, 0);
      sim.units.order[i] = Order.Move;
      for (let t = 0; t < 600; t++) {
        sim.step();
        if (sim.units.x[i] > 29.5) return t;
      }
      return 9999;
    };
    const plain = time(() => {});
    expect(time((m) => m.tiles.fill(Tile.Road))).toBeLessThan(plain * 0.96);
    expect(time((m) => m.brush.fill(1))).toBeGreaterThan(plain * 1.08);
    expect(time((m) => ridge(m, 32, 5, 20))).toBeGreaterThan(plain * 1.08);
  });

  it('will not let you build on a slope, and building clears the grass', () => {
    const sim = field((m) => {
      ridge(m, 44, 4, 5);
      m.brush.fill(1);
    });
    sim.placeStructure('hq', 1, 14, 14);
    const eco = sim.economy.player(1);
    eco.active = true;
    eco.funds = 9999;
    eco.stock.fill(999);
    expect(sim.economy.canPlace(1, 'house', 40, 20).reason).toMatch(/steep/);
    expect(sim.economy.canPlace(1, 'house', 20, 20).ok).toBe(true);
    sim.placeStructure('house', 1, 20, 20);
    expect(sim.map.brush[sim.map.idx(20, 20)]).toBe(0);
    expect(sim.map.top[sim.map.idx(20, 20)]).toBeGreaterThan(20);
  });
});
