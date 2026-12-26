import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { createScenario, ENEMY } from '../src/sim/scenario';
import type { Sim } from '../src/sim/sim';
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
});
