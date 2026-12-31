import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { Land } from '../src/sim/land';
import { Block, Door, STOREY } from '../src/sim/map';
import { encode, restore } from '../src/sim/save';
import { ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim } from '../src/sim/sim';
import { Order } from '../src/sim/units';
import { UnitKind } from '../src/sim/unitTypes';

/**
 * Three floors and a roof. The stairs are in the strip along the north side: first east, then back west, then east
 * again; the big rooms are south of it. Its door is on the south side.
 */
const PLANS = [
  [
    '#########', //
    '#..>>...#',
    'w.......w',
    '#.......#',
    '##+######',
    'w.......w',
    '#.......#',
    '#D##w##w#',
  ],
  [
    '#########',
    '#..~~...#',
    'w.......w',
    '#...<<..#',
    '##+######',
    'w.......w',
    '#.......#',
    '#w##w##w#',
  ],
  [
    '#########',
    '#..>>...#',
    'w.......w',
    '#...~~..#',
    '##+######',
    'w.......w',
    '#.......#',
    '#w##w##w#',
  ],
];
const [X, Z] = [16, 14];

function land(): Land {
  const L = new Land(44, 44, 3);
  L.tower('Tall house', X, Z, PLANS);
  L.finish({ x: 20, z: 34 }, []);
  return L;
}

function world(): Sim {
  const sim = new Sim({ map: land().map, seed: 7, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}

const run = (sim: Sim, sec: number, each?: () => void): void => {
  for (let k = 0; k < sec * TICK_RATE; k++) {
    sim.step();
    each?.();
  }
};
const line = (sim: Sim, a: [number, number, number], b: [number, number, number]): boolean =>
  sim.map.clearLine(a[0], sim.map.heightAt(a[0], a[1]) + a[2], a[1], b[0], sim.map.heightAt(b[0], b[1]) + b[2], b[1]);

describe('houses with several floors', () => {
  it('knows its floors, rooms and stairs', () => {
    const { map } = land();
    const [h] = map.houses;
    expect(map.layers).toBe(4);
    expect(h.rooms.map((r) => r.layer)).toEqual([0, 0, 2, 2, 3, 3]);
    expect(h.ways.filter((w) => w.up).map((w) => [w.a, w.b])).toEqual([[0, 2], [2, 4]]);
    expect(h.steps).toEqual({ x: 19.5, z: 15.5, layer: 3 });
    expect(h.windows.filter((w) => w.layer === 3).length).toBeGreaterThan(5);
    const i = map.idx(20, 20);
    expect(map.tall[i]).toBe(3);
    expect(map.floorAt(3, i)).toBeCloseTo(2 * STOREY);
    expect(map.deckH[i]).toBeCloseTo(3 * STOREY);
    // The stairs: on the ground at their foot, a step higher up there.
    const foot = map.idx(19, 15);
    expect(map.across(0, foot)).toBe(2);
    expect(map.across(2, foot)).toBe(0);
    expect(map.floorAt(2, foot)).toBeCloseTo(STOREY / 3);
    expect(map.blocked[map.idx(20, 15)]).toBe(Block.Terrain);
    expect(map.indoors(20.5, 20.5, 3)).toBe(1);
  });

  it('people walk all the way up onto the roof, and down again', () => {
    const sim = world();
    const u = sim.units;
    const i = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 17.5, 28.5);
    const been = new Set<number>();
    let jump = 0;
    let was = 0;
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [i], x: 21.5, z: 19.5, layer: 1 });
    const watch = (): void => {
      been.add(u.layer[i]);
      jump = Math.max(jump, Math.abs(u.elev[i] - was));
      was = u.elev[i];
    };
    run(sim, 40, watch);
    expect(u.layer[i]).toBe(1);
    expect(u.elev[i]).toBeCloseTo(3 * STOREY, 1);
    expect([...been].sort()).toEqual([0, 1, 2, 3]);
    // (No hops: up the stairs, not through the ceiling.)
    expect(jump).toBeLessThan(0.35);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [i], x: 20.5, z: 29.5 });
    run(sim, 40, watch);
    expect(u.layer[i]).toBe(0);
    expect(u.z[i]).toBeGreaterThan(28);
    expect(jump).toBeLessThan(0.35);
  });

  it('a squad sent to a floor ends up on that floor, off the stairs and out of the doorways', () => {
    const sim = world();
    const u = sim.units;
    const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 17.5 + k, 28.5));
    // (Been through it before, or they'd start looking through the rest of the house.)
    sim.rooms.familiar(PLAYER, 1);
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 20.5, z: 19.5, layer: 2 });
    run(sim, 30);
    for (const i of ids) {
      expect(u.layer[i]).toBe(2);
      expect(sim.map.indoors(u.x[i], u.z[i], 2)).toBe(1);
      expect(u.elev[i]).toBeCloseTo(STOREY, 1);
    }
  });

  it('on foot: up by walking onto the stairs, down by walking off them, and not through the well', () => {
    const sim = world();
    const u = sim.units;
    const i = sim.spawnUnit(UnitKind.Operator, PLAYER, 18.5, 15.5);
    const steer = (mx: number, mz: number, sec: number): void => {
      for (let k = 0; k < sec * TICK_RATE; k++) {
        sim.enqueue({ type: 'control', owner: PLAYER, id: i, mx, mz, yaw: Math.atan2(mx, mz), fire: false, aim: false });
        sim.step();
      }
    };
    steer(1, 0, 2.2);
    expect(u.layer[i]).toBe(2);
    expect(u.elev[i]).toBeCloseTo(STOREY, 1);
    // Straight at the side of the well: no way down there.
    u.x[i] = 20.6;
    u.z[i] = 16.5;
    steer(0, -1, 0.8);
    expect(u.layer[i]).toBe(2);
    expect(u.z[i]).toBeGreaterThan(16);
    // Back down the stairs.
    u.x[i] = 21.6;
    u.z[i] = 15.5;
    steer(-1, 0, 2.4);
    expect(u.layer[i]).toBe(0);
    expect(u.elev[i]).toBeLessThan(0.1);
  });

  it('floors and walls are in the way of a look; windows and the well of the stairs are not', () => {
    const sim = world();
    // Down through the floor, and down the stairs.
    expect(line(sim, [20.5, 19.5, STOREY + 0.75], [20.5, 20.4, 0.6])).toBe(false);
    expect(line(sim, [22.5, 15.5, STOREY + 0.75], [18.5, 15.5, 0.6])).toBe(true);
    // Across one floor, and out of a window on the second floor into the street.
    expect(line(sim, [18.5, 19.5, 2 * STOREY + 0.75], [22.5, 20.5, 2 * STOREY + 0.6])).toBe(true);
    expect(line(sim, [20.5, 20.5, 2 * STOREY + 0.75], [20.5, 34.5, 0.6])).toBe(true);
    // Not out of the wall beside it, nor from the ground up into a room two floors up away from the window.
    expect(line(sim, [18.5, 20.5, 2 * STOREY + 0.75], [18.5, 34.5, 0.6])).toBe(false);
    expect(line(sim, [20.5, 24.5, 0.75], [20.5, 19.5, 2 * STOREY + 0.6])).toBe(false);
    // From the roof: over the edge into the street, not into the room below.
    expect(line(sim, [20.5, 21.2, 3 * STOREY + 0.75], [20.5, 32.5, 0.6])).toBe(true);
    expect(line(sim, [20.5, 19.5, 3 * STOREY + 0.75], [20.5, 19.8, 2 * STOREY + 0.6])).toBe(false);
  });

  it('people on different floors do not shoot each other through the ceiling; on the same one, or by a window, they do', () => {
    const duel = (a: [number, number, number], b: [number, number, number]): boolean => {
      const sim = world();
      const u = sim.units;
      const i = sim.spawnUnit(UnitKind.Rifleman, PLAYER, a[0], a[1]);
      const j = sim.spawnUnit(UnitKind.Rifleman, ENEMY, b[0], b[1]);
      for (const [k, [, , layer]] of [[i, a], [j, b]] as const) {
        u.layer[k] = layer;
        u.elev[k] = layer ? sim.map.floorAt(layer, sim.map.idx(Math.floor(u.x[k]), Math.floor(u.z[k]))) : 0;
        sim.tactics.hold[k] = 1;
        u.heading[k] = Math.atan2(b[0] - a[0], b[1] - a[1]) + (k === j ? Math.PI : 0);
      }
      run(sim, 8);
      return u.hp[i] < 100 * 0.99 || u.hp[j] < u.hp[i] || !u.alive[i] || !u.alive[j];
    };
    expect(duel([20.5, 19.5, 0], [21.5, 19.5, 2])).toBe(false);
    expect(duel([18.5, 19.5, 3], [22.5, 20.5, 3])).toBe(true);
    expect(duel([20.5, 20.5, 3], [20.5, 33.5, 0])).toBe(true);
  });

  it('a grenade stays on the floor it was thrown at, and hurts nobody through it', () => {
    const sim = world();
    const u = sim.units;
    const by = sim.spawnUnit(UnitKind.Operator, PLAYER, 18.5, 19.5);
    u.layer[by] = 2;
    u.elev[by] = STOREY;
    sim.tactics.hold[by] = 1;
    sim.grenades.frag[by] = 1;
    const put = (x: number, z: number, layer: number): number => {
      const j = sim.spawnUnit(UnitKind.Rifleman, ENEMY, x, z);
      u.layer[j] = layer;
      u.elev[j] = layer ? sim.map.floorAt(layer, sim.map.idx(Math.floor(x), Math.floor(z))) : 0;
      sim.tactics.hold[j] = 1;
      sim.rooms.dazed[j] = 200;
      return j;
    };
    const [below, same, above] = [put(22.5, 19.5, 0), put(22.5, 19.5, 2), put(22.5, 19.5, 3)];
    const before = [below, above].map((j) => u.hp[j]);
    expect(sim.grenades.throwAt(by, 22.5, 20, 'frag', 2)).toBe(true);
    run(sim, 5, () => {
      u.target[by] = -1;
    });
    expect(u.hp[same] < before[0] || !u.alive[same]).toBe(true);
    expect([below, above].map((j) => u.hp[j])).toEqual(before);
  });

  it('doors upstairs open for whoever walks at them, and a save keeps them open', () => {
    const sim = world();
    const u = sim.units;
    const i = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 18.5, 16.5);
    u.layer[i] = 2;
    u.elev[i] = STOREY;
    const door = sim.map.idx(18, 18);
    expect(sim.map.doorAt(door, 2)).toBe(Door.Shut);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [i], x: 20.5, z: 20.5, layer: 2 });
    run(sim, 6);
    expect(sim.map.doorAt(door, 2)).toBe(Door.Open);
    expect(sim.map.doorAt(door)).toBe(Door.Shut);
    const again = world();
    restore(again, JSON.parse(JSON.stringify(encode(sim))));
    again.afterRestore();
    expect(again.map.doorAt(door, 2)).toBe(Door.Open);
    expect(again.map.floorAt(3, door)).toBeCloseTo(2 * STOREY);
    run(sim, 3);
    run(again, 3);
    expect(again.hash()).toBe(sim.hash());
  });

  it('a squad searches every floor, and finds whoever is on the top one', () => {
    const sim = world();
    const u = sim.units;
    const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5 + k, 27.5));
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 20.5, z: 19.5 });
    let sec = 0;
    const upstairs = new Set<number>();
    run(sim, 150, () => {
      if (!sim.rooms.cleared(PLAYER, 1)) sec += 1 / TICK_RATE;
      for (const i of ids) upstairs.add(u.layer[i]);
    });
    expect(sim.rooms.cleared(PLAYER, 1)).toBe(true);
    expect(sec).toBeGreaterThan(20);
    expect(upstairs.has(3)).toBe(true);
    for (const i of ids) expect(u.order[i] === Order.Idle).toBe(true);
  }, 20_000);
});
