import { describe, expect, it } from 'vitest';
import { BRIEFINGS, briefingMap, MARKS, type BriefingMap } from '../src/game/briefings';
import type { Difficulty } from '../src/sim/ai';
import { MISSION_KEYS, type MissionKey } from '../src/sim/missions';
import { LOOKOUT, WAY } from '../src/sim/missions/storm';
import { createScenario } from '../src/sim/scenario';
import type { Sim } from '../src/sim/sim';
import { UNIT_TYPES } from '../src/sim/unitTypes';

const PLAYER = 1;
const ENEMY = 2;

function open(key: MissionKey, difficulty: Difficulty = 'normal', steps = 0): { sim: Sim; map: () => BriefingMap } {
  const { sim, playerBase } = createScenario('mission', 1, difficulty, { mission: key });
  for (let t = 0; t < steps; t++) sim.step();
  return { sim, map: () => briefingMap(sim, key, difficulty, PLAYER, playerBase) };
}
const count = (m: BriefingMap, kind: string): number => m.marks.filter((x) => x.kind === kind).length;

describe('briefings', () => {
  it('every mission has something to say about each part', () => {
    for (const key of MISSION_KEYS) {
      const b = BRIEFINGS[key];
      expect(b.situation.length).toBeGreaterThan(80);
      for (const list of [b.have, b.watch, b.tips]) expect(list.length).toBeGreaterThan(0);
    }
  });

  it('the map is there before the mission begins and after, with you on it and everything in the frame', () => {
    for (const key of MISSION_KEYS) for (const steps of [0, 20]) {
      const { sim, map } = open(key, 'normal', steps);
      const m = map();
      const { x, z, w, h } = m.view;
      expect(count(m, 'you')).toBe(1);
      expect([x, z].every((v) => v >= 0) && x + w <= sim.map.width && z + h <= sim.map.height, key).toBe(true);
      for (const p of [...m.marks, ...m.routes.flatMap((r) => r.points)]) expect(p.x >= x && p.x <= x + w && p.z >= z && p.z <= z + h, `${key} ${JSON.stringify(p)}`).toBe(true);
      // There is always something to go for, or to look for, or to close, or somewhere to hide, or a road to lie in wait by.
      expect(count(m, 'goal') + count(m, 'maybe') + count(m, 'weak') + count(m, 'hide') + m.routes.filter((r) => r.kind === 'road').length, key).toBeGreaterThan(0);
      for (const o of m.marks) expect(MARKS[o.kind]).toBeDefined();
    }
  });

  it('marks what the plan talks about', () => {
    const blackout = open('blackout').map();
    expect([count(blackout, 'alarm'), count(blackout, 'goal'), count(blackout, 'force')]).toEqual([2, 1, 1]);
    const storm = open('storm').map();
    expect([count(storm, 'alarm'), count(storm, 'camera'), count(storm, 'tunnel'), count(storm, 'breaker'), count(storm, 'away')]).toEqual([3, 4, 2, 1, 1]);
    // The star is on what it's about, not on the first thing you walk to; the way there and back is drawn.
    const early = open('storm', 'normal', 20);
    for (const map of [storm, early.map()]) {
      const radar = early.sim.structures.find((s) => s.kind === 'radar')!;
      expect(map.marks.filter((o) => o.kind === 'goal').map((o) => [o.x, o.z])).toEqual([[radar.tx + 1.5, radar.tz + 1.5]]);
      expect([count(map, 'lookout'), map.routes.filter((r) => r.kind === 'way').length]).toEqual([1, 3]);
    }
    const tower = early.sim.structures.find((s) => s.kind === 'tower' && s.tx === LOOKOUT.x && s.tz === LOOKOUT.z);
    expect(tower).toBeDefined();
    // Nothing stands in the way it shows.
    for (const way of WAY) for (const p of way) expect(early.sim.map.walkable(Math.floor(p.x), Math.floor(p.z), 0, PLAYER), JSON.stringify(p)).toBe(true);
    const convoy = open('convoy').map();
    expect([count(convoy, 'rock'), convoy.routes.length]).toEqual([1, 2]);
    // Somewhere to shoot from first; the telephone box is known about, and becomes the objective once that's done.
    const hill = open('longshot', 'normal', 20);
    const long = hill.map();
    expect([count(long, 'perch'), count(long, 'goal'), count(long, 'phone')]).toEqual([3, 0, 1]);
    const { units: u, mission: m } = hill.sim;
    const [, hut] = m!.places;
    [u.x[m!.vars.shot], u.z[m!.vars.shot], u.layer[m!.vars.shot], u.elev[m!.vars.shot]] = [hut.x, hut.z, 1, 1.55];
    for (let t = 0; t < 60; t++) hill.sim.step();
    expect(m!.stage).toBe(1);
    const next = hill.map();
    expect([count(next, 'goal'), count(next, 'phone')]).toEqual([1, 0]);
    // The night in the fort: all three things to do, less those that are done.
    const night = open('eve', 'normal', 20);
    expect([count(night.map(), 'goal'), count(night.map(), 'away'), count(night.map(), 'perch')]).toEqual([3, 1, 0]);
    night.sim.damageStructure(night.sim.structureById(night.sim.mission!.goal[0])!, 1e9);
    for (let t = 0; t < 5; t++) night.sim.step();
    expect(count(night.map(), 'goal')).toBe(2);
    // Your castle: where they would get in, and the ways there. It isn't known any more once they're on their way.
    const mine = open('hold', 'normal', 20).map();
    expect([count(mine, 'weak'), count(mine, 'goal'), count(mine, 'perch'), mine.routes.length]).toEqual([2, 0, 0, 3]);
    // The first day: the three places to hide, their fort, and which way they'll come at you.
    const first = open('founding', 'normal', 20).map();
    expect([count(first, 'hide'), first.routes.filter((r) => r.kind === 'attack').length, first.routes.filter((r) => r.kind === 'rounds').length]).toEqual([3, 1, 2]);
    const relief = open('relief').map();
    expect(relief.routes.map((r) => r.kind)).toEqual(['attack']);
  });

  it('gives away nothing you are meant to find out', () => {
    // Homecoming: which of the three camps it is.
    for (const steps of [0, 20]) {
      const { sim, map } = open('homecoming', 'normal', steps);
      const m = map();
      expect(count(m, 'maybe')).toBe(3);
      expect([count(m, 'goal'), count(m, 'alarm'), m.routes.length]).toEqual([0, 0, 0]);
      expect(m.blocks.every((b) => b.mine !== false)).toBe(true);
      expect(sim.mission!.sites.length).toBe(3);
    }
    // Long Shot: which of the three officers is the colonel.
    const { sim, map } = open('longshot', 'normal', 20);
    const officers = sim.mission!.group('officers');
    expect(count(map(), 'maybe')).toBe(officers.length);
    // Other than their commanders, no soldier is shown standing anywhere.
    let foes = 0;
    for (let i = 0; i < sim.units.count; i++) if (sim.units.owner[i] === ENEMY && UNIT_TYPES[sim.units.kind[i]].armed) foes++;
    expect(foes).toBeGreaterThan(map().marks.filter((o) => o.kind === 'maybe').length);
  });

  it('patrols are drawn, except on Hard', () => {
    for (const key of ['founding', 'eve', 'blackout', 'storm', 'turncoat', 'longshot'] as const) {
      const rounds = (d: Difficulty): number => open(key, d, 20).map().routes.filter((r) => r.kind === 'rounds').length;
      expect(rounds('easy')).toBeGreaterThan(1);
      expect(rounds('normal')).toBeGreaterThan(1);
      expect(rounds('hard')).toBe(0);
      expect(open(key, 'hard', 20).map().note).toBeTruthy();
    }
  });

  it('follows the mission: help is no longer "later" once it has arrived', () => {
    const { sim, map } = open('blackout', 'normal', 20);
    sim.damageStructure(sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!, 1e9);
    for (let t = 0; t < 40; t++) sim.step();
    expect(sim.mission!.stage).toBe(1);
    expect(count(map(), 'force')).toBe(0);
    expect(count(map(), 'goal')).toBe(1);
  });
});
