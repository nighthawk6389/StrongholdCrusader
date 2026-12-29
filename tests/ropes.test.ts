import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { GameMap, Tile } from '../src/sim/map';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim } from '../src/sim/sim';
import { Order } from '../src/sim/units';
import { UnitKind } from '../src/sim/unitTypes';

function openSim(z0 = 20, w = 40, h = 40): Sim {
  const map = new GameMap(w, h, 1);
  map.tiles.fill(Tile.Sand);
  const sim = new Sim({ map, seed: 7, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  for (let x = 0; x < w; x++) sim.placeStructure('wall', ENEMY, x, z0);
  return sim;
}

function run(sim: Sim, sec: number, each?: () => void): void {
  for (let k = 0; k < sec * TICK_RATE; k++) {
    sim.step();
    each?.();
  }
}

const control = (sim: Sim, id: number, mz: number, extra: object = {}): void =>
  sim.enqueue({ type: 'control', owner: PLAYER, id, mx: 0, mz, yaw: 0, fire: false, aim: false, ...extra });

describe('ropes', () => {
  it('climbing takes time: throw, hand over hand, over the edge, and down again', () => {
    const sim = openSim();
    const u = sim.units;
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 18.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [op], x: 10.5, z: 24.5 });
    let most = 0;
    let jump = 0;
    let up = -1;
    let down = -1;
    let last = [u.x[op], u.z[op], 0];
    run(sim, 20, () => {
      const now = [u.x[op], u.z[op], u.elev[op]];
      jump = Math.max(jump, Math.hypot(now[0] - last[0], now[1] - last[1], now[2] - last[2]));
      last = now;
      most = Math.max(most, u.elev[op]);
      if (up < 0 && u.layer[op] === 1) up = sim.tick / TICK_RATE;
      if (down < 0 && up > 0 && u.layer[op] === 0) down = sim.tick / TICK_RATE;
    });
    expect(most).toBeCloseTo(1.55, 1);
    expect(up).toBeGreaterThan(3);
    expect(up).toBeLessThan(6);
    expect(down - up).toBeGreaterThan(1.5);
    expect(down).toBeLessThan(11);
    // No teleporting on the way.
    expect(jump).toBeLessThan(0.45);
    expect(u.z[op]).toBeGreaterThan(23);
  });

  it('whoever follows you along a wall stays on your side of it', () => {
    const sim = openSim();
    const u = sim.units;
    const [a, b, c] = [0, 1, 2].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 8.5 + k, 18.5));
    sim.enqueue({ type: 'follow', owner: PLAYER, ids: [b, c], leader: a });
    let over = false;
    for (const yaw of [Math.PI / 2, -Math.PI / 2]) {
      run(sim, 6, () => {
        sim.enqueue({ type: 'control', owner: PLAYER, id: a, mx: Math.sign(yaw), mz: 0, yaw, fire: false, aim: false });
        over ||= [b, c].some((i) => u.layer[i] !== 0 || u.z[i] > 20 || sim.ropes.busy(i));
      });
    }
    expect(over).toBe(false);
    for (const i of [b, c]) expect(Math.hypot(u.x[i] - u.x[a], u.z[i] - u.z[a])).toBeLessThan(6);
  });

  it('a squad shares the rope, and once it is up riflemen can use it too', () => {
    const sim = openSim();
    const u = sim.units;
    const ops = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 9.5 + k * 0.8, 17.5));
    sim.enqueue({ type: 'move', owner: PLAYER, ids: ops, x: 10.5, z: 25.5 });
    let most = 0;
    run(sim, 20, () => (most = Math.max(most, sim.map.ropes.length)));
    for (const i of ops) expect(u.z[i]).toBeGreaterThan(21);
    expect(most).toBeLessThanOrEqual(4);
    const rf = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 16.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [rf], x: 10.5, z: 25.5 });
    run(sim, 18);
    expect(u.z[rf]).toBeGreaterThan(21);
  });

  it('is taken in when nobody uses it, and then riflemen are shut out again', () => {
    const sim = openSim();
    const u = sim.units;
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 18.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [op], x: 10.5, z: 26.5 });
    run(sim, 12);
    expect(sim.map.ropes.length).toBeGreaterThan(0);
    run(sim, 45);
    expect(sim.map.ropes.length).toBe(0);
    const rf = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 16.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [rf], x: 10.5, z: 25.5 });
    run(sim, 10);
    expect(u.z[rf]).toBeLessThan(20);
  });

  it('nobody shoots with both hands on a rope', () => {
    const sim = openSim();
    const u = sim.units;
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 19.6);
    control(sim, op, 0, { use: true });
    run(sim, 1.5, () => control(sim, op, 1));
    expect(sim.ropes.on[op]).toBeGreaterThan(0);
    const ammo = u.ammo[op];
    run(sim, 0.5, () => control(sim, op, 1, { fire: true, aim: true }));
    expect(u.ammo[op]).toBe(ammo);
  });

  it('under direct control: throw with the use key, climb, stop, and slide down', () => {
    const sim = openSim();
    const u = sim.units;
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 19.6);
    control(sim, op, 0);
    sim.step();
    expect(sim.ropes.offer(op)).toBe('throw');
    control(sim, op, 0, { use: true });
    run(sim, 1.4, () => control(sim, op, 0));
    expect(sim.ropes.on[op]).toBeGreaterThan(0);
    run(sim, 0.8, () => control(sim, op, 1));
    const h = u.elev[op];
    expect(h).toBeGreaterThan(0.4);
    run(sim, 1, () => control(sim, op, 0));
    expect(u.elev[op]).toBeCloseTo(h, 1);
    control(sim, op, 0, { use: true });
    run(sim, 0.6, () => control(sim, op, 0));
    expect(sim.ropes.on[op]).toBe(0);
    expect(u.elev[op]).toBeLessThan(0.05);
    // The rope stays: a rifleman can take it.
    const rf = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 10.5, 19.6);
    control(sim, rf, 0);
    sim.step();
    expect(sim.ropes.offer(rf)).toBe('climb');
  });

  it('a guard who comes across a rope raises the alarm and cuts it', () => {
    const sim = openSim();
    sim.holdClock = 60 * 6;
    const u = sim.units;
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 19.4);
    control(sim, op, 0, { use: true });
    run(sim, 1.5, () => control(sim, op, 1));
    expect(sim.map.ropes.length).toBe(1);
    const guard = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 13.5, 20.5, -Math.PI / 2);
    u.layer[guard] = 1;
    u.hp[guard] = 5000;
    const heard: string[] = [];
    const hp = u.hp[op];
    run(sim, 6, () => {
      for (const e of sim.drainEvents()) if (e.type === 'bark') heard.push(e.text);
      if (u.alive[guard] && u.order[guard] === Order.Idle) sim.goTo(guard, 11, 20.5, 1);
    });
    expect(sim.map.ropes.length).toBe(0);
    expect(heard.some((t) => /rope|wall|Contact|enemy/i.test(t))).toBe(true);
    expect(u.alive[op] ? u.hp[op] : 0).toBeLessThan(hp);
  });

  it('carries on the same after saving halfway up', () => {
    const { sim } = createScenario('sandbox', 3, 'normal');
    const [cx, cz] = [Math.floor(sim.map.width / 2), Math.floor(sim.map.height / 2)];
    let spot: [number, number] | null = null;
    for (let z = 10; z < sim.map.height - 10 && !spot; z++) for (let x = 10; x < sim.map.width - 10 && !spot; x++) {
      let ok = true;
      for (let a = -1; a <= 1 && ok; a++) for (let b = -3; b <= 3 && ok; b++) if (!sim.map.isWalkableTile(x + a, z + b)) ok = false;
      if (ok && Math.hypot(x - cx, z - cz) > 15) spot = [x, z];
    }
    const [x, z] = spot!;
    sim.placeStructure('wall', PLAYER, x, z);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, x + 0.5, z - 0.5);
    control(sim, op, 0, { use: true });
    run(sim, 2, () => control(sim, op, 1));
    expect(sim.ropes.on[op]).toBeGreaterThan(0);
    const again = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'sandbox', 3, 'normal')))).sim;
    expect(again.hash()).toBe(sim.hash());
    for (const s of [sim, again]) run(s, 3);
    expect(again.hash()).toBe(sim.hash());
  });
});
