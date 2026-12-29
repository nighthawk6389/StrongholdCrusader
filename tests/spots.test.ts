import { describe, expect, it } from 'vitest';
import { spotState } from '../src/game/spotTags';
import { MISSION_KEYS, type Mission, type MissionKey } from '../src/sim/missions';
import { LIE_UP as LAIR, SPOTS } from '../src/sim/missions/fortGround';
import { PERCHES, PICKUP as TRACK } from '../src/sim/missions/longshotGround';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import type { Sim } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';

function start(mission: MissionKey): { sim: Sim; m: Mission; run: (sec: number) => void } {
  const { sim } = createScenario('mission', 1, 'normal', { mission, luck: 3 });
  const run = (sec: number): void => {
    for (let t = 0; t < sec * 20 && !sim.result; t++) {
      sim.step();
      sim.drainEvents();
    }
  };
  run(1.5);
  return { sim, m: sim.mission!, run };
}
const place = (sim: Sim, i: number, x: number, z: number): void => {
  sim.units.x[i] = sim.units.px[i] = x;
  sim.units.z[i] = sim.units.pz[i] = z;
  sim.units.layer[i] = sim.units.goalLayer[i] = 0;
};
const nobodyLeft = (sim: Sim): void => {
  for (let i = 0; i < sim.units.count; i++) if (sim.units.alive[i] && sim.units.owner[i] === ENEMY) sim.combat.damageUnit(i, 1e6, -1);
};

describe('where the mission wants somebody', () => {
  it('every marker says what it stands for', () => {
    for (const key of MISSION_KEYS) {
      const { sim, m } = start(key);
      if (!m.marker) continue;
      const spot = m.spots.find((s) => Math.hypot(s.x - m.marker!.x, s.z - m.marker!.z) < 1.5);
      expect(spot?.label || m.nameOf(sim, m.marker), key).toBeTruthy();
    }
  });

  it('breaking ground: a circle round each hiding place, that turns once two are in the same one', () => {
    const { sim, m, run } = start('founding');
    const ops = [0, 1].map(() => sim.spawnUnit(UnitKind.Operator, PLAYER, 60, 85, 0));
    run(0.3);
    m.stage = 2;
    run(0.1);
    expect(m.spots.map((s) => s.label)).toEqual(SPOTS.map((s) => s.name));
    const [, house] = SPOTS;
    const { r } = m.spots[1];
    // Just outside the line, just inside it, and the second one too.
    place(sim, ops[0], house.x + r + 0.3, house.z);
    run(0.05);
    expect(m.spots[1].inside).toEqual([]);
    place(sim, ops[0], house.x + r - 0.3, house.z);
    run(0.05);
    expect(m.spots[1].inside).toEqual([ops[0]]);
    expect(spotState(m.spots[1])).toBe('1 of 2 here');
    expect(m.stage).toBe(2);
    place(sim, ops[1], house.x - r + 0.3, house.z);
    run(0.05);
    expect(m.stage).toBe(3);
    run(0.05);
    expect(m.spots.map((s) => [s.label, s.done, spotState(s)])).toEqual([[house.name, true, 'In place: 2 of 2']]);
  });

  it('the night before: the way out is only green when leaving would work', () => {
    const { sim, m, run } = start('eve');
    nobodyLeft(sim);
    const [a, b] = m.group('operators');
    expect(m.spots).toEqual([]);
    m.stage = 1;
    place(sim, b, LAIR.x + 5, LAIR.z);
    place(sim, a, LAIR.x + 6.4, LAIR.z);
    run(0.1);
    expect(m.spots[0]).toMatchObject({ inside: [b], need: 2, done: false });
    place(sim, a, LAIR.x + 3, LAIR.z);
    run(0.1);
    expect(m.spots[0].done).toBe(false);
    expect(spotState(m.spots[0])).toMatch(/break something/);
    sim.damageStructure(sim.structureById(m.goal[0])!, 1e9, true);
    run(0.2);
    expect(m.spots[0].done).toBe(true);
    expect(spotState(m.spots[0])).toMatch(/Leaving in/);
  });

  it('the long shot: a good place turns green once the marksman can see from it, and so does one of your own', () => {
    const { sim, m, run } = start('longshot');
    expect(m.spots.map((s) => s.label)).toEqual(PERCHES.map((p) => p.name));
    const [shot] = m.group('pair');
    const tank = PERCHES[2];
    place(sim, shot, tank.x + 2, tank.z);
    run(0.3);
    const spot = m.spots[2];
    expect(spot.inside).toEqual([shot]);
    // Green goes with the view, whatever it is from down here.
    expect(spot.done).toBe((m.vars.view ?? 0) >= 2);
    expect(spotState(spot)).toMatch(spot.done ? /Good view/ : /You see \d of the 3/);
  });

  it('storm and long shot: everybody has to be in the circle, and the last one in ends it', () => {
    for (const [key, group, stage] of [['storm', 'team', 2], ['longshot', 'pair', 3]] as const) {
      const { sim, m, run } = start(key);
      nobodyLeft(sim);
      m.stage = stage;
      run(0.1);
      const at = key === 'longshot' ? TRACK : m.spots[0];
      const people = m.group(group);
      expect(people.length, key).toBeGreaterThan(1);
      for (const i of people.slice(1)) place(sim, i, at.x + 1, at.z);
      run(0.1);
      expect(m.spots[0]).toMatchObject({ done: false, need: people.length });
      expect(m.spots[0].inside.length, key).toBe(people.length - 1);
      expect(sim.result, key).toBeNull();
      place(sim, people[0], at.x + m.spots[0].r - 0.3, at.z);
      run(0.2);
      expect(sim.result?.result, key).toBe('victory');
    }
  });
});
