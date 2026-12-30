import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { Land, turned } from '../src/sim/land';
import { Block, Door } from '../src/sim/map';
import { encode, restore } from '../src/sim/save';
import { ENEMY, PLAYER } from '../src/sim/scenario';
import { createMission } from '../src/sim/missions';
import { Sim } from '../src/sim/sim';
import { Order } from '../src/sim/units';
import { UnitKind } from '../src/sim/unitTypes';

/** Two rooms, a door on the south side, windows all round, a door between. Its steps are on the west side. */
const PLAN = [
  '#w##w##', //
  '#..#..#',
  'w..+..w',
  '#..#..#',
  '#D##w##',
];
const [X, Z] = [16, 16];

function land(): Land {
  const L = new Land(40, 40, 3);
  L.hall('Test house', X, Z, PLAN, [3, 2]);
  L.finish({ x: 20, z: 30 }, []);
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

describe('houses with rooms', () => {
  it('plans turn', () => {
    expect(turned(['ab', 'cd', 'ef'], 1)).toEqual(['eca', 'fdb']);
    expect(turned(['ab', 'cd', 'ef'], 4)).toEqual(['ab', 'cd', 'ef']);
  });

  it('knows its rooms, doors and windows, and can be walked into and climbed', () => {
    const { map } = land();
    const [h] = map.houses;
    expect(h.rooms).toHaveLength(2);
    expect(h.doors).toEqual([{ x: 17.5, z: 20.5, dx: 0, dz: 1 }]);
    expect(h.windows).toHaveLength(5);
    for (const r of h.rooms) expect(map.indoors(r.x, r.z)).toBe(1);
    expect(map.indoors(17.5, 25.5)).toBe(0);
    expect(map.climbable(map.idx(18, 18))).toBe(true);
    expect(map.blocked[map.idx(16, 16)]).toBe(Block.Terrain);
  });

  it('walls, a shut door and the roof are in the way; windows and an open door are not', () => {
    const sim = world();
    // In through the window on the north side, over the sill and under the lintel.
    expect(line(sim, [17.5, 10.5, 0.75], [17.5, 17.5, 0.6])).toBe(true);
    // Through the wall beside it.
    expect(line(sim, [18.5, 10.5, 0.75], [18.5, 17.5, 0.6])).toBe(false);
    // The door, shut and open.
    expect(line(sim, [17.5, 26.5, 0.75], [17.5, 18.5, 0.6])).toBe(false);
    sim.map.openDoor(sim.map.idx(17, 20));
    expect(line(sim, [17.5, 26.5, 0.75], [17.5, 18.5, 0.6])).toBe(true);
    // From one room to the other, with the door between them shut.
    expect(line(sim, [17.5, 18.5, 0.75], [20.5, 18.5, 0.6])).toBe(false);
    // Somebody on the roof, and somebody in the room under them.
    expect(line(sim, [17.5, 18.5, 1.55 + 0.75], [18.5, 18.5, 0.6])).toBe(false);
    expect(line(sim, [18.5, 18.5, 0.75], [18.5, 18.5, 1.55 + 0.6])).toBe(false);
    // From the edge of the roof down into the street; from the street up to them.
    expect(line(sim, [17.5, 19.5, 1.55 + 0.75], [17.5, 26.5, 0.6])).toBe(true);
    expect(line(sim, [17.5, 28.5, 0.75], [17.5, 20.4, 1.55 + 0.6])).toBe(true);
    // From another height over the roof into the room: no.
    expect(line(sim, [17.5, 8.5, 5], [17.5, 18.5, 0.6])).toBe(false);
  });

  it('shots obey the same rules', () => {
    const sim = world();
    const u = sim.units;
    const shoot = (from: [number, number], mark: [number, number], up = false): boolean => {
      const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, ...from);
      const b = sim.spawnUnit(UnitKind.Rifleman, ENEMY, ...mark);
      if (up) {
        u.layer[a] = 1;
        u.elev[a] = 1.55;
      }
      const yaw = Math.atan2(mark[0] - from[0], mark[1] - from[1]);
      const hit = sim.combat.fire(a, yaw, 30, 1, false, 0, b);
      u.alive[a] = u.alive[b] = 0;
      return hit === b;
    };
    expect(shoot([17.5, 10.5], [17.5, 17.5])).toBe(true);
    expect(shoot([18.5, 10.5], [18.5, 17.5])).toBe(false);
    expect(shoot([17.5, 26.5], [17.5, 18.5])).toBe(false);
    expect(shoot([17.5, 18.5], [17.5, 17.2], true)).toBe(false);
    expect(shoot([17.5, 20.4], [17.5, 26.5], true)).toBe(true);
  });

  it('a squad ordered in goes in by the door and ends up spread over the rooms', () => {
    const sim = world();
    const u = sim.units;
    const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5 + k, 29.5));
    let opened = 0;
    let cleared = 0;
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 20.5, z: 17.5 });
    run(sim, 25, () => {
      for (const e of sim.drainEvents()) {
        if (e.type === 'door') opened++;
        if (e.type === 'cleared') cleared++;
      }
    });
    for (const i of ids) {
      expect(sim.map.indoors(u.x[i], u.z[i], u.layer[i])).toBe(1);
      expect(sim.map.doorway(sim.map.idx(Math.floor(u.x[i]), Math.floor(u.z[i])))).toBe(false);
    }
    expect(opened).toBe(2);
    expect(cleared).toBe(1);
    expect(sim.rooms.cleared(PLAYER, 1)).toBe(true);
  });

  it('ordered onto the roof they take the steps', () => {
    const sim = world();
    const u = sim.units;
    const id = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 17.5, 29.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [id], x: 20.5, z: 18.5, layer: 1 });
    run(sim, 20);
    expect(u.layer[id]).toBe(1);
    expect(Math.hypot(u.x[id] - 20.5, u.z[id] - 18.5)).toBeLessThan(1);
  });

  it('somebody inside: they line up, throw a flashbang, and win the room', () => {
    let ours = 0;
    let theirs = 0;
    for (let n = 0; n < 6; n++) {
      const sim = world();
      const u = sim.units;
      for (let k = 0; k < n; k++) sim.rng.next();
      const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5 + k, 28.5));
      for (const i of ids) sim.rooms.flash[i] = 2;
      const foes = [[17.5, 17.5], [18.5, 18.5]].map(([x, z]) => sim.spawnUnit(UnitKind.Operator, ENEMY, x, z));
      let bangs = 0;
      sim.enqueue({ type: 'attackMove', owner: PLAYER, ids, x: 18.5, z: 18.5 });
      run(sim, 20, () => {
        for (const e of sim.drainEvents()) if (e.type === 'flashbang') bangs++;
      });
      expect(bangs).toBeGreaterThan(0);
      ours += ids.filter((i) => u.alive[i]).length;
      theirs += foes.filter((i) => u.alive[i]).length;
    }
    expect(theirs).toBeLessThanOrEqual(1);
    expect(ours).toBeGreaterThan(18);
  });

  it('a flashbang works through a doorway but not through a wall, and hardly on those who threw it', () => {
    const sim = world();
    const near = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 17.5, 17.5);
    const next = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 20.5, 17.5);
    const mate = sim.spawnUnit(UnitKind.Operator, PLAYER, 18.5, 19.5);
    const thrower = sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5, 22.5);
    sim.rooms.flash[thrower] = 1;
    sim.map.openDoor(sim.map.idx(17, 20));
    expect(sim.rooms.canThrow(thrower, 17.5, 18.5)).toBe(true);
    expect(sim.rooms.canThrow(thrower, 20.5, 18.5)).toBe(false);
    sim.rooms.throwAt(thrower, 17.5, 18.5);
    run(sim, 1.4);
    expect(sim.rooms.dazed[near]).toBeGreaterThan(20);
    expect(sim.rooms.dazed[next]).toBe(0);
    expect(sim.rooms.dazed[mate]).toBeLessThan(18);
    expect(sim.rooms.flash[thrower]).toBe(0);
    expect(sim.tied(near)).toBe(true);
  });

  it('opened doors stay open in a saved game', () => {
    const sim = world();
    const door = sim.map.idx(17, 20);
    sim.map.openDoor(door);
    const data = JSON.parse(JSON.stringify(encode(sim)));
    const back = world();
    restore(back, data);
    expect(back.map.door[door]).toBe(Door.Open);
    expect(back.map.top[door]).toBe(0);
    expect(back.map.lid[door]).toBe(sim.map.lid[door]);
    expect(back.hash()).toBe(sim.hash());
  });

  it('the player opens a door by walking at it', () => {
    const sim = world();
    const id = sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5, 23.5);
    for (let k = 0; k < 60; k++) {
      sim.enqueue({ type: 'control', owner: PLAYER, id, mx: 0, mz: -1, yaw: Math.PI, fire: false, aim: false });
      sim.step();
    }
    expect(sim.units.order[id]).toBe(Order.Control);
    expect(sim.map.door[sim.map.idx(17, 20)]).toBe(Door.Open);
    expect(sim.map.indoors(sim.units.x[id], sim.units.z[id])).toBe(1);
  });
});

describe('House to House', () => {
  const start = (difficulty: 'easy' | 'normal' | 'hard', luck = 0) => createMission('quarter', difficulty, undefined, luck).sim;

  it('puts pairs of theirs in houses, and every house can be reached', () => {
    for (const [d, n] of [['easy', 3], ['normal', 4], ['hard', 5]] as const) {
      const sim = start(d);
      const m = sim.mission!;
      expect(m.teams).toHaveLength(n);
      m.teams.forEach((p, k) => {
        const ids = m.group(`pair${k}`);
        expect(ids).toHaveLength(2);
        for (const i of ids) expect(sim.map.indoors(sim.units.x[i], sim.units.z[i])).toBe(p.house);
      });
      const op = m.group('red')[0];
      for (const h of sim.map.houses) for (const r of h.rooms) expect(sim.setDestination(op, r.x, r.z, 0)).toBe(true);
    }
  });

  it('they slip from house to house towards the fort, and doing nothing loses it', () => {
    const sim = start('normal');
    const m = sim.mission!;
    // (Everybody of yours is looking the other way, a long way off.)
    for (const g of ['red', 'blue', 'eyes']) {
      for (const i of m.group(g)) {
        sim.units.x[i] = sim.units.px[i] = 6;
        sim.units.z[i] = sim.units.pz[i] = 50 + (i % 10);
      }
    }
    const first = m.teams.map((p) => sim.map.houses[p.house - 1].x0);
    const been = m.teams.map((p) => new Set([p.house]));
    run(sim, 200, () => m.teams.forEach((p, k) => been[k].add(p.house)));
    expect(been.some((s) => s.size > 2)).toBe(true);
    m.teams.forEach((p, k) => expect(sim.map.houses[p.house - 1].x0).toBeGreaterThanOrEqual(first[k]));
    run(sim, 200);
    expect(sim.result?.result).toBe('defeat');
  });

  it('a team sent into the house they’re in finds them, and stopping them all wins it', () => {
    const sim = start('normal');
    const m = sim.mission!;
    sim.step();
    for (let k = 0; k < 4; k++) {
      for (const i of [...m.group(`pair${k}`)]) sim.combat.damageUnit(i, 1e6, m.group('red')[0]);
    }
    run(sim, 1);
    expect(sim.result?.result).toBe('victory');
    expect(m.bonus).toEqual(['won', 'won', 'won']);
  });
});
