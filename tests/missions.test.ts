import { describe, expect, it } from 'vitest';
import { setupFromParams, setupQuery, sameMatch } from '../src/game/setup';
import { missionSetup, nextMission, starCount } from '../src/game/missionProgress';
import { MISSION_KEYS, type Mission, type MissionKey } from '../src/sim/missions';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario } from '../src/sim/scenario';
import type { Sim, SimEvent } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';

const PLAYER = 1;
const ENEMY = 2;

function play(key: MissionKey, difficulty: 'easy' | 'normal' | 'hard' = 'normal'): { sim: Sim; m: Mission; log: SimEvent[]; run: (sec: number) => void } {
  const { sim } = createScenario('mission', 1, difficulty, { mission: key });
  const log: SimEvent[] = [];
  const run = (sec: number): void => {
    for (let t = 0; t < sec * 20 && !sim.result; t++) {
      sim.step();
      log.push(...sim.drainEvents());
    }
  };
  return { sim, m: sim.mission!, log, run };
}

const stages = (log: SimEvent[]) => log.filter((e): e is Extract<SimEvent, { type: 'mission' }> => e.type === 'mission');
const lit = (sim: Sim): number => sim.structures.filter((s) => s.owner === ENEMY && s.kind === 'floodlight' && s.powered).length;
const kill = (sim: Sim, ids: readonly number[]): void => [...ids].forEach((i) => sim.combat.damageUnit(i, 1e6, -1));

describe('missions', () => {
  it('each start in the right view, with a plan and three bonus goals', () => {
    const view = { blackout: 'foot', relief: 'command', homecoming: 'drone' } as const;
    for (const key of MISSION_KEYS) {
      const { sim, m, log, run } = play(key);
      run(1);
      expect(stages(log).map((e) => [e.stage, e.view])).toEqual([[0, view[key]]]);
      const s = m.status(sim);
      expect(s.stages).toBe(m.plan.length);
      expect(s.bonus.map((b) => b.state)).toEqual(['open', 'open', 'open']);
      expect(sim.result).toBeNull();
      if (key !== 'relief') expect(sim.cycle.daylight).toBeLessThan(0.05);
    }
  });

  it('stay dark however long they take', () => {
    const { sim, run } = play('blackout');
    run(1);
    sim.tick += 20 * 400;
    expect(sim.cycle.daylight).toBeLessThan(0.05);
  });

  describe('Blackout', () => {
    it('cutting the generator puts out every light and brings up the assault force', () => {
      const { sim, m, log, run } = play('blackout');
      run(1);
      expect(lit(sim)).toBe(5);
      sim.damageStructure(sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!, 1e9);
      run(2);
      expect(lit(sim)).toBe(0);
      expect(m.stage).toBe(1);
      const next = stages(log).at(-1)!;
      expect(next.view).toBe('command');
      expect(next.units.length).toBeGreaterThan(20);
      expect(m.stars & 1).toBe(1);
      sim.damageStructure(sim.economy.hqOf(ENEMY)!, 1e9);
      run(1);
      expect(sim.result?.result).toBe('victory');
      expect(m.stars).toBe(7);
    });

    it('losing both operators is not the end: the assault goes in with the lights on', () => {
      const { sim, m, run } = play('blackout');
      run(1);
      kill(sim, m.group('operators'));
      run(1);
      expect(sim.result).toBeNull();
      expect(m.stage).toBe(1);
      expect(lit(sim)).toBe(5);
      expect(m.stars & 3).toBe(0);
      kill(sim, m.group('force'));
      run(1);
      expect(sim.result?.result).toBe('defeat');
    });

    it('being seen raises the alarm, a glimpse does not', () => {
      const { sim, m, run } = play('blackout');
      run(1);
      expect(m.status(sim).exposure).toBe(0);
      const [a] = m.group('operators');
      const gate = sim.structures.find((s) => s.owner === ENEMY && s.kind === 'gate')!;
      const [hx, hz] = [sim.units.x[a], sim.units.z[a]];
      sim.units.hp[a] = 1e6;
      sim.units.x[a] = gate.tx - 4;
      sim.units.z[a] = gate.tz + 1;
      run(0.6);
      expect(m.alarm).toBe(false);
      expect(m.status(sim).exposure).toBeGreaterThan(0);
      sim.units.x[a] = hx;
      sim.units.z[a] = hz;
      run(9);
      expect(m.status(sim).exposure).toBeLessThan(0.3);
      sim.units.x[a] = gate.tx - 4;
      sim.units.z[a] = gate.tz + 1;
      run(5);
      expect(m.alarm).toBe(true);
      expect(m.status(sim).bonus[0].state).toBe('lost');
    });
  });

  describe('Hold for Relief', () => {
    it('you can start early, and hold with men on the wall', () => {
      const { sim, m, log, run } = play('relief');
      run(1);
      expect(m.status(sim).skippable).toBe(true);
      const men = m.group('garrison').filter((i) => sim.units.kind[i] !== UnitKind.Engineer);
      men.forEach((i, k) => sim.enqueue({ type: 'move', owner: PLAYER, ids: [i], x: 56.5, z: 57.5 + (k % 13), layer: 1 }));
      run(14);
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      run(1);
      expect(m.stage).toBe(1);
      for (let k = 0; k < 90 && !sim.result; k++) {
        const g = m.group('guns')[0];
        if (m.stage === 2 && k % 2 === 0) sim.enqueue({ type: 'attackMove', owner: PLAYER, ids: [...m.group('column')], x: sim.units.x[g], z: sim.units.z[g] });
        run(6);
      }
      expect(stages(log).map((e) => e.stage)).toEqual([0, 1, 2]);
      expect(sim.result?.result).toBe('victory');
    }, 30_000);

    it('is lost with the HQ', () => {
      const { sim, run } = play('relief');
      run(1);
      sim.damageStructure(sim.economy.hqOf(PLAYER)!, 1e9);
      run(1);
      expect(sim.result?.result).toBe('defeat');
    });
  });

  describe('Homecoming', () => {
    const fly = (sim: Sim, m: Mission, run: (s: number) => void): void => {
      for (let k = 0; k < 3 && m.stage === 0; k++) {
        const at = m.status(sim).marker!;
        const [d] = m.group('drone');
        sim.units.x[d] = at.x;
        sim.units.z[d] = at.z;
        run(0.5);
      }
    };

    it('finds the officer from the air, gets them out on foot and brings them home', () => {
      const { sim, m, log, run } = play('homecoming');
      run(1);
      fly(sim, m, run);
      expect(m.stage).toBe(1);
      expect(stages(log).at(-1)!.view).toBe('foot');
      expect(m.stars & 1).toBe(1);
      // Guards first: nobody walks out past them.
      const camp = m.status(sim).marker!;
      const [a] = m.group('team');
      sim.units.hp[a] = 1e6;
      sim.units.x[a] = camp.x - 2;
      sim.units.z[a] = camp.z + 0.5;
      run(0.2);
      expect(m.stage).toBe(1);
      kill(sim, m.group('guards'));
      run(0.5);
      expect(m.stage).toBe(2);
      const [officer] = m.group('officer');
      expect(sim.units.owner[officer]).toBe(PLAYER);
      expect(stages(log).at(-1)!.groups).toHaveLength(2);
      const home = m.status(sim).marker!;
      sim.units.x[officer] = home.x;
      sim.units.z[officer] = home.z;
      run(0.5);
      expect(sim.result?.result).toBe('victory');
    });

    it('sends a second drone if the first is lost, then the team goes in anyway', () => {
      const { sim, m, log, run } = play('homecoming');
      run(1);
      kill(sim, m.group('drone'));
      run(0.5);
      expect(m.stage).toBe(0);
      expect(m.group('drone')).toHaveLength(1);
      expect(stages(log)).toHaveLength(2);
      kill(sim, m.group('drone'));
      run(0.5);
      expect(m.stage).toBe(1);
      expect(m.stars & 1).toBe(0);
    });

    it('fails if the officer is killed', () => {
      const { sim, m, run } = play('homecoming');
      run(1);
      fly(sim, m, run);
      kill(sim, m.group('guards'));
      const camp = m.status(sim).marker!;
      const [a] = m.group('team');
      sim.units.x[a] = camp.x - 2;
      sim.units.z[a] = camp.z + 0.5;
      run(0.5);
      kill(sim, m.group('officer'));
      run(0.5);
      expect(sim.result).toEqual({ result: 'defeat', reason: 'The officer was killed.' });
    });
  });

  it('save and load in the middle, and carry on exactly the same', () => {
    for (const key of MISSION_KEYS) {
      const a = play(key, 'hard');
      a.run(8);
      if (key === 'blackout') a.sim.damageStructure(a.sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!, 1e9);
      a.run(2);
      const b = loadSim(JSON.parse(JSON.stringify(saveSim(a.sim, 'mission', 1, 'hard', { mission: key })))).sim;
      expect(b.mission).toBe(b.controllers.find((c) => c === b.mission));
      expect(b.mission!.status(b)).toEqual(a.m.status(a.sim));
      for (let t = 0; t < 300; t++) {
        a.sim.step();
        a.sim.drainEvents();
        b.step();
        b.drainEvents();
      }
      expect(b.hash()).toBe(a.sim.hash());
      expect(b.mission!.status(b)).toEqual(a.m.status(a.sim));
    }
  });

  it('have links of their own', () => {
    const s = missionSetup('relief', 'hard');
    const back = setupFromParams(new URLSearchParams(setupQuery(s)))!;
    expect(sameMatch(s, back)).toBe(true);
    expect(sameMatch(s, missionSetup('blackout', 'hard'))).toBe(false);
    expect(setupFromParams(new URLSearchParams('mode=mission&mission=nope'))).toBeNull();
    expect(nextMission('blackout')).toBe('relief');
    expect(nextMission('homecoming')).toBeNull();
    expect(starCount(0b101)).toBe(2);
  });
});
