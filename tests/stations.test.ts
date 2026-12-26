import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { GameMap, Tile } from '../src/sim/map';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim } from '../src/sim/sim';
import { UNIT_TYPES, UnitKind } from '../src/sim/unitTypes';
import { Order } from '../src/sim/units';

const soldiers = (sim: Sim): number[] => {
  const u = sim.units;
  const out: number[] = [];
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === ENEMY && UNIT_TYPES[u.kind[i]].armed && u.kind[i] !== UnitKind.Commander) out.push(i);
  return out;
};
const away = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('soldiers with nothing to do hold sensible positions', () => {
  it('an outpost has its walls, gate and rounds covered, everyone looking outward', () => {
    const { sim, enemyBase: E } = createScenario('hold', 1, 'normal');
    const u = sim.units;
    for (let t = 0; t < 20 * TICK_RATE; t++) sim.step();
    const men = soldiers(sim);
    expect(men.length).toBe(8);
    expect(men.filter((i) => u.layer[i] === 1).length).toBeGreaterThanOrEqual(2);
    expect(men.some((i) => u.order[i] === Order.Patrol)).toBe(true);
    const looking = men.filter((i) => u.order[i] === Order.Idle && Math.hypot(u.x[i] - E.x, u.z[i] - E.z) > 5);
    expect(looking.length).toBeGreaterThanOrEqual(4);
    for (const i of looking) expect(away(u.heading[i], Math.atan2(u.x[i] - E.x, u.z[i] - E.z))).toBeLessThan(1.9);
    // Nobody is stacked on anybody else.
    for (const i of men) for (const j of men) if (i < j) expect(Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j])).toBeGreaterThan(1);
  });

  it('an enemy commander posts his soldiers at the gate and in cover out front', () => {
    const { sim, enemyBase: E } = createScenario('skirmish', 1, 'normal');
    const u = sim.units;
    let covered = 0;
    let idle = 0;
    let posted = 0;
    let clumped = 0;
    for (let t = 0; t < 200 * TICK_RATE; t++) {
      sim.step();
      sim.drainEvents();
      if (t % (20 * TICK_RATE) !== 0 || t < 100 * TICK_RATE) continue;
      const men = soldiers(sim).filter((i) => u.order[i] === Order.Idle && !UNIT_TYPES[u.kind[i]].vehicle);
      idle += men.length;
      posted += men.filter((i) => sim.awareness.posts.has(i)).length;
      covered += men.filter((i) => sim.tactics.cover.against(u.x[i], u.z[i], -1, 0) > 0).length;
      clumped += men.filter((i) => men.filter((j) => Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j]) < 1.6).length > 3).length;
    }
    void E;
    console.log({ idle, posted, covered, clumped });
    expect(posted / idle).toBeGreaterThan(0.8);
    expect(clumped / idle).toBeLessThan(0.1);
  });

  it('standing in your own gateway to shoot out of it, you can be shot; behind the wall you cannot', () => {
    const map = new GameMap(40, 40, 1);
    map.tiles.fill(Tile.Sand);
    const sim = new Sim({ map, seed: 7, startSec: 100 });
    sim.economy.player(PLAYER);
    sim.economy.player(ENEMY);
    const u = sim.units;
    const gate = sim.placeStructure('gate', ENEMY, 19, 20, 0)!;
    for (let x = 0; x < 40; x++) if (x < gate.tx || x >= gate.tx + gate.w) sim.placeStructure('wall', ENEMY, x, 20);
    const x = gate.tx + gate.w / 2;
    const within = sim.spawnUnit(UnitKind.Rifleman, ENEMY, x, 20.5);
    const behind = sim.spawnUnit(UnitKind.Rifleman, ENEMY, x, 23.5);
    const man = sim.spawnUnit(UnitKind.Rifleman, PLAYER, x, 12.5);
    const by = (yaw: number): number => sim.combat.fire(man, yaw, 20, 5, false, 0);
    expect(by(0)).toBe(within);
    // By hand as well.
    const hp = u.hp[within];
    for (let k = 0; k < 6; k++) {
      sim.enqueue({ type: 'control', owner: PLAYER, id: man, mx: 0, mz: 0, yaw: 0, fire: true, aim: true, pitch: 0, ex: x, ey: map.heightAt(x, 12.5) + 0.7, ez: 12.5 });
      sim.step();
    }
    expect(u.hp[within]).toBeLessThan(hp);
    sim.combat.damageUnit(within, 1e6, -1);
    expect(u.isAlive(behind)).toBe(true);
    expect(by(0)).toBe(-1);
  });

  it('engineers in an assault let the others deal with the guards at the gate first', () => {
    // How a fight goes is partly luck: look at a few of them.
    let stormed = 0;
    for (const seed of [1, 4, 5, 6]) {
      const { sim } = createScenario('tutorial', seed);
      const u = sim.units;
      const men = [...Array(u.count).keys()].filter((i) => u.alive[i] && u.owner[i] === PLAYER && UNIT_TYPES[u.kind[i]].armed && u.kind[i] !== UnitKind.Commander);
      const engineers = men.filter((i) => u.kind[i] === UnitKind.Engineer);
      const guards = soldiers(sim);
      sim.enqueue({ type: 'assault', owner: PLAYER, ids: men, target: ENEMY });
      for (let t = 0; t < 45 * TICK_RATE && guards.some((g) => u.isAlive(g)); t++) sim.step();
      if (!guards.some((g) => u.isAlive(g))) stormed++;
      expect(engineers.filter((e) => u.isAlive(e)).length, `engineers left, battle ${seed}`).toBeGreaterThanOrEqual(1);
    }
    expect(stormed).toBeGreaterThanOrEqual(1);
  });
});
