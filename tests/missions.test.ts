import { describe, expect, it } from 'vitest';
import { setupFromParams, setupQuery, sameMatch } from '../src/game/setup';
import { missionSetup, nextMission, starCount } from '../src/game/missionProgress';
import { MISSION_KEYS, type Mission, type MissionKey } from '../src/sim/missions';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, type GameMode, type MatchOptions } from '../src/sim/scenario';
import type { Sim, SimEvent } from '../src/sim/sim';
import { Res, type Structure } from '../src/sim/structures';
import { Order } from '../src/sim/units';
import { UNIT_TYPES, UnitKind } from '../src/sim/unitTypes';

const PLAYER = 1;
const ENEMY = 2;

function play(key: MissionKey, difficulty: 'easy' | 'normal' | 'hard' = 'normal', luck = 0): { sim: Sim; m: Mission; log: SimEvent[]; run: (sec: number) => void } {
  const { sim } = createScenario('mission', 1, difficulty, { mission: key, luck });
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

/** Stand unit i against the south side of a structure. */
function beside(sim: Sim, i: number, s: Structure): void {
  sim.units.x[i] = sim.units.px[i] = s.tx + s.w / 2;
  sim.units.z[i] = sim.units.pz[i] = s.tz + s.h + 0.35;
  sim.units.layer[i] = sim.units.goalLayer[i] = 0;
}

/** Use whatever is north of unit i, down on one knee, and stay at it until it's done. */
function hands(sim: Sim, i: number, run: (sec: number) => void): void {
  for (let k = 0; k < 100; k++) {
    sim.enqueue({ type: 'control', owner: PLAYER, id: i, mx: 0, mz: 0, yaw: Math.PI, aim: false, fire: false, crouch: true, use: k === 0 });
    run(0.05);
  }
}

describe('missions', () => {
  it('each start in the right view, with a plan and three bonus goals', () => {
    const view: Record<MissionKey, string> = { founding: 'command', eve: 'foot', fort: 'command', hold: 'command', vigil: 'command', blackout: 'foot', relief: 'command', homecoming: 'drone', storm: 'foot', convoy: 'command', longshot: 'foot', quarter: 'command', market: 'command', turncoat: 'foot' };
    for (const key of MISSION_KEYS) {
      const { sim, m, log, run } = play(key);
      run(1);
      expect(stages(log).map((e) => [e.stage, e.view])).toEqual([[0, view[key]]]);
      const s = m.status(sim);
      expect(s.stages).toBe(m.plan.length);
      expect(s.bonus.map((b) => b.state)).toEqual(['open', 'open', 'open']);
      expect(sim.result).toBeNull();
      if (key === 'eve' || key === 'blackout' || key === 'homecoming' || key === 'longshot' || key === 'turncoat') expect(sim.cycle.daylight).toBeLessThan(0.05);
    }
  });

  it('Homecoming: which camp the hostages are in changes from one game to the next', () => {
    const where = [1, 2, 3, 4, 5, 6].map((luck) => {
      const { sim } = createScenario('mission', 1, 'normal', { mission: 'homecoming', luck });
      expect(sim.structures.filter((s) => s.kind === 'cell')).toHaveLength(1);
      return sim.mission!.vars.site;
    });
    expect(new Set(where).size).toBe(3);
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

    it('the siren brings help from outside while the two are still at it', () => {
      const { sim, m, run } = play('blackout');
      run(1);
      for (const i of m.group('operators')) sim.units.hp[i] = 1e6;
      const n = m.group('guards').length;
      sim.devices.raise(ENEMY, 95, 67, 92, 50);
      run(30);
      expect(m.alarm).toBe(true);
      expect(m.group('guards').length).toBeLessThanOrEqual(n);
      run(12);
      const late = m.group('guards').slice(n);
      expect(late.some((i) => sim.units.kind[i] === UnitKind.ArmoredCar)).toBe(true);
      expect(late.length).toBeGreaterThan(2);
    });

    it('in the dark they light up whoever they can make out, and only the HQ ends it', () => {
      const { sim, m, log, run } = play('blackout');
      run(31);
      expect(sim.commanderOf(ENEMY)).toBe(-1);
      sim.damageStructure(sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!, 1e9);
      run(2);
      expect(sim.result).toBeNull();
      const [a] = m.group('force');
      sim.units.hp[a] = 1e6;
      for (let k = 0; k < 100; k++) {
        sim.units.x[a] = sim.units.px[a] = 79.5;
        sim.units.z[a] = sim.units.pz[a] = 66.5;
        run(0.1);
      }
      const lights = log.filter((e): e is Extract<SimEvent, { type: 'flare' }> => e.type === 'flare' && e.owner === ENEMY);
      expect(lights.length).toBeGreaterThan(0);
      expect(Math.hypot(lights[0].x - 79.5, lights[0].z - 66.5)).toBeLessThan(18);
    });

    it('being seen sends a guard running for the alarm box; a glimpse does not', () => {
      const { sim, m, log, run } = play('blackout');
      run(1);
      expect(m.status(sim).exposure).toBe(0);
      const [a] = m.group('operators');
      const gate = sim.structures.find((s) => s.owner === ENEMY && s.kind === 'gate')!;
      const [hx, hz] = [sim.units.x[a], sim.units.z[a]];
      const go = (x: number, z: number): void => {
        sim.units.x[a] = sim.units.px[a] = x;
        sim.units.z[a] = sim.units.pz[a] = z;
      };
      sim.units.hp[a] = 1e6;
      sim.units.hp[m.group('operators')[1]] = 1e6;
      go(gate.tx - 5, gate.tz + 1);
      for (let k = 0; k < 40 && m.status(sim).exposure! < 0.3; k++) run(0.05);
      expect(m.status(sim).exposure).toBeGreaterThanOrEqual(0.3);
      expect(m.status(sim).exposure).toBeLessThan(1);
      go(hx, hz);
      run(9);
      expect(m.alarm).toBe(false);
      expect(m.status(sim).exposure).toBeLessThan(0.3);
      expect(m.status(sim).mood).not.toBe('alarm');
      go(gate.tx - 5, gate.tz + 1);
      const moods = new Set<string>();
      for (let k = 0; k < 240 && !m.alarm; k++) {
        go(gate.tx - 5, gate.tz + 1);
        run(0.1);
        moods.add(m.status(sim).mood);
      }
      expect(moods.has('runner')).toBe(true);
      expect(m.alarm).toBe(true);
      expect(log.some((e) => e.type === 'siren')).toBe(true);
      expect(m.status(sim).bonus[0].state).toBe('lost');
    });

    it('with both alarm boxes cut nobody can raise it', () => {
      const { sim, m, run } = play('blackout');
      run(1);
      const [a] = m.group('operators');
      sim.units.hp[a] = 1e6;
      const cut = (): number => sim.structures.filter((s) => s.kind === 'alarm' && !sim.devices.works(s.id)).length;
      for (const s of sim.structures.filter((q) => q.kind === 'alarm')) {
        sim.units.x[a] = sim.units.px[a] = s.tx + 0.5;
        sim.units.z[a] = sim.units.pz[a] = s.tz - 0.4;
        const was = cut();
        for (let k = 0; k < 60 && cut() === was; k++) {
          sim.enqueue({ type: 'control', owner: PLAYER, id: a, mx: 0, mz: 0, yaw: 0, aim: false, fire: false, use: k % 8 === 0 });
          run(0.05);
        }
      }
      expect(cut()).toBe(2);
      run(30);
      expect(m.alarm).toBe(false);
    });

    it('shutting the generator down by hand works as well as blowing it up', () => {
      const { sim, m, run } = play('blackout');
      run(1);
      const [a] = m.group('operators');
      const gen = sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!;
      sim.units.hp[a] = 1e6;
      sim.units.x[a] = sim.units.px[a] = gen.tx + 1;
      sim.units.z[a] = sim.units.pz[a] = gen.tz + gen.h + 0.4;
      sim.enqueue({ type: 'useDevice', owner: PLAYER, ids: [...m.group('operators')], id: gen.id });
      run(5);
      expect(m.stage).toBe(1);
      expect(lit(sim)).toBe(0);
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
        // Over the back of the camp, away from the men at its entrance.
        sim.units.x[d] = at.x + 11;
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
      // The lock takes a moment.
      const [a] = m.group('team');
      sim.units.hp[a] = 1e6;
      const cell = sim.structures.find((s) => s.kind === 'cell')!;
      beside(sim, a, cell);
      run(0.2);
      expect(m.stage).toBe(1);
      hands(sim, a, run);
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

    it('lets the drone fly straight to any of the three camps and live', () => {
      const seen = new Set<number>();
      for (let luck = 0; luck < 12; luck++) {
        const { sim, m, run } = play('homecoming', 'hard', luck);
        run(1);
        let aim = '';
        for (let k = 0; k < 60 && m.stage === 0; k++) {
          const at = m.status(sim).marker!;
          if (aim !== `${at.x},${at.z}`) sim.enqueue({ type: 'move', owner: PLAYER, ids: [...m.group('drone')], x: at.x, z: at.z });
          aim = `${at.x},${at.z}`;
          run(0.5);
        }
        expect(m.stage).toBe(1);
        expect(m.stars & 1).toBe(1);
        seen.add(m.vars.site);
      }
      expect(seen.size).toBe(3);
    });

    it('starts the team in the trees, a good way from the camp and from every guard', () => {
      const seen = new Set<number>();
      for (let luck = 0; luck < 12 && seen.size < 3; luck++) {
        const { sim, m, run } = play('homecoming', 'hard', luck);
        run(1);
        if (seen.has(m.vars.site)) continue;
        seen.add(m.vars.site);
        const u = sim.units;
        fly(sim, m, run);
        const camp = m.sites[m.vars.site];
        run(10);
        expect(m.alarm).toBe(false);
        for (const i of m.group('team')) {
          expect(Math.hypot(u.x[i] - camp.x, u.z[i] - camp.z)).toBeGreaterThan(26);
          for (const g of m.group('guards')) expect(Math.hypot(u.x[i] - u.x[g], u.z[i] - u.z[g])).toBeGreaterThan(17);
          expect(sim.map.trees.filter((t) => t.wood > 0 && Math.hypot(t.x + 0.5 - u.x[i], t.z + 0.5 - u.z[i]) < 3).length).toBeGreaterThan(3);
        }
      }
      expect(seen.size).toBe(3);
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
      const [a] = m.group('team');
      beside(sim, a, sim.structures.find((s) => s.kind === 'cell')!);
      hands(sim, a, run);
      kill(sim, m.group('officer'));
      run(0.5);
      expect(sim.result).toEqual({ result: 'defeat', reason: 'Captain Vale was killed.' });
    });
  });

  describe('Eye of the Storm', () => {
    it('the wind comes and goes, and hides whoever moves with it', () => {
      const { sim, m, run } = play('storm');
      let lo = 1;
      let hi = 0;
      const said = new Set<string>();
      for (let k = 0; k < 90; k++) {
        run(0.5);
        lo = Math.min(lo, sim.haze);
        hi = Math.max(hi, sim.haze);
        said.add(String(m.status(sim).note?.good));
      }
      expect(lo).toBeLessThan(0.3);
      expect(hi).toBe(1);
      expect(said).toEqual(new Set(['true', 'false']));
      expect(m.alarm).toBe(false);
      expect(m.group('team')).toHaveLength(3);
    });

    /** All three inside, the cameras still on. */
    function inside(difficulty: 'easy' | 'normal' | 'hard' = 'normal') {
      const o = play('storm', difficulty);
      const { sim, m, run } = o;
      run(1);
      const u = sim.units;
      const [a, b, c] = m.group('team');
      const [drain, out] = sim.structures.filter((s) => s.kind === 'hatch').sort((p, q) => p.tx - q.tx);
      // Out of the other end while the sand is blowing.
      for (let k = 0; k < 80 && sim.haze > 0.3; k++) run(0.5);
      [a, b, c].forEach((i, k) => {
        u.x[i] = u.px[i] = drain.tx + 0.5 - k;
        u.z[i] = u.pz[i] = drain.tz + 0.5;
      });
      sim.enqueue({ type: 'follow', owner: PLAYER, ids: [b, c], leader: a });
      run(0.1);
      expect(sim.offer(a)).toBe('Into the tunnel');
      hands(sim, a, run);
      run(3);
      return { ...o, a, b, c, drain, out, only: (kind: string) => sim.structures.find((s) => s.kind === kind)! };
    }

    /** Unit i, on the west side of s, puts a charge on it. */
    function charge(o: { sim: Sim; run: (sec: number) => void }, i: number, s: Structure): void {
      const { sim, run } = o;
      sim.units.x[i] = sim.units.px[i] = s.tx - 0.5;
      sim.units.z[i] = sim.units.pz[i] = s.tz + 1;
      for (let k = 0; k < 200 && !sim.devices.fuses.has(s.id); k++) {
        sim.enqueue({ type: 'control', owner: PLAYER, id: i, mx: 0, mz: 0, yaw: Math.PI / 2, aim: false, fire: false, crouch: true, plant: k === 0 });
        run(0.05);
      }
    }

    it('the marker takes you in through the drain, to the breaker, the radar, back out and to the helicopter', () => {
      const o = inside();
      const { sim, m, run, a, b, c, out, only } = o;
      const u = sim.units;
      const near = (s: { tx: number; tz: number }, d = 2.2): boolean => Math.hypot(m.status(sim).marker!.x - s.tx, m.status(sim).marker!.z - s.tz) < d;
      // All three came through.
      expect(m.stage).toBe(1);
      for (const i of [a, b, c]) expect(Math.hypot(u.x[i] - out.tx, u.z[i] - out.tz)).toBeLessThan(5);
      expect(near(only('breaker'))).toBe(true);
      const breaker = only('breaker');
      u.x[a] = u.px[a] = breaker.tx + 0.5;
      u.z[a] = u.pz[a] = breaker.tz + 1.4;
      run(0.1);
      expect(sim.offer(a)).toBe('Throw the breaker');
      hands(sim, a, run);
      expect(m.stage).toBe(2);
      expect(sim.structures.some((s) => s.kind === 'camera' && s.powered)).toBe(false);
      const radar = only('radar');
      expect(near(radar)).toBe(true);
      charge(o, a, radar);
      // It burns for a while; back to the drain with everybody.
      run(0.2);
      expect(m.stage).toBe(3);
      expect(sim.structureById(radar.id)).toBeDefined();
      expect(m.status(sim).timer).toBeGreaterThan(15);
      expect(near(out)).toBe(true);
      u.x[a] = u.px[a] = out.tx + 0.5;
      u.z[a] = u.pz[a] = out.tz + 0.5;
      for (const i of [b, c]) [u.x[i], u.z[i]] = [out.tx + 1.5, out.tz + 0.5];
      sim.enqueue({ type: 'follow', owner: PLAYER, ids: [b, c], leader: a });
      run(0.1);
      hands(sim, a, run);
      run(3);
      for (const i of [a, b, c]) expect(u.x[i]).toBeLessThan(70);
      expect(m.alarm).toBe(false);
      expect(m.bonus[0]).toBe('open');
      for (const i of [a, b, c]) u.hp[i] = 1e6;
      for (let k = 0; k < 60 && m.stage === 3; k++) run(1);
      expect(m.stage).toBe(4);
      expect(sim.structureById(radar.id)).toBeUndefined();
      expect(m.bonus[0]).toBe('won');
      // The card says go once it has really arrived, not before.
      expect(m.status(sim).note?.good).toBe(false);
      run(6);
      expect(m.status(sim).note?.good).toBe(true);
      expect(sim.haze).toBeLessThan(0.3);
      const at = m.status(sim).marker!;
      for (const i of m.group('team')) [u.x[i], u.z[i]] = [at.x, at.z];
      run(0.5);
      expect(sim.result?.result).toBe('victory');
      expect(m.stars & 4).toBe(4);
    });

    it('one guard walks the lane inside, comes to look at the breaker from the far end, and is missed when he is gone', () => {
      const { sim, m, run, a, b, c, only } = inside();
      const u = sim.units;
      const w = m.vars.walker;
      // Your two wait at the hatch while you go on.
      run(1);
      expect([u.order[b], u.order[c]]).toEqual([Order.Idle, Order.Idle]);
      // His round takes him down the lane and round the corner past the radar, and he takes no breaks.
      let [south, east, turns, out] = [0, 0, 0, true];
      for (let k = 0; k < 120; k++) {
        run(0.5);
        south = Math.max(south, u.z[w]);
        east = Math.max(east, u.x[w]);
        if (out !== u.goalX[w] > 88) turns++;
        out = u.goalX[w] > 88;
      }
      expect([south > 57, east > 90, turns >= 4, m.alarm]).toEqual([true, true, true, false]);
      // The cameras go out: he comes, but not before he has been to the far end.
      const breaker = only('breaker');
      sim.devices.blackout.set(ENEMY, sim.tick + 200);
      run(0.2);
      expect(m.stage).toBe(2);
      for (const i of [a, b, c]) [u.x[i], u.z[i]] = [20 + i, 110];
      let far = false;
      let came = false;
      for (let k = 0; k < 160 && !came; k++) {
        run(0.5);
        far ||= u.x[w] > 90;
        came = Math.hypot(u.x[w] - breaker.tx - 1.5, u.z[w] - breaker.tz - 0.5) < 1.6;
        if (came) expect(far).toBe(true);
      }
      expect(came).toBe(true);
      run(20);
      expect(u.order[w]).toBe(Order.Patrol);
      // Without him: somebody else comes up the lane to look for him.
      m.vanish(sim, w);
      let looked = false;
      for (let k = 0; k < 120 && !looked; k++) {
        run(0.5);
        looked = m.group('garrison').some((i) => u.layer[i] === 0 && u.x[i] < 84.5 && u.x[i] > 80 && Math.abs(u.z[i] - 56.5) < 2);
      }
      expect(looked).toBe(true);
    });

    it('nobody switches the cameras on again behind your back', () => {
      const { sim, m, run } = inside();
      sim.devices.blackout.set(ENEMY, sim.tick + 200);
      run(0.2);
      expect(m.stage).toBe(2);
      for (const i of m.group('team')) [sim.units.x[i], sim.units.z[i]] = [20 + i, 110];
      run(90);
      expect(sim.structures.some((s) => s.kind === 'camera' && s.powered)).toBe(false);
    });

    it('a charge goes on the radar or the mortar, not on the shed next to it, and both go off together', () => {
      const o = inside('easy');
      const { sim, m, run, a, b, only } = o;
      sim.devices.blackout.set(ENEMY, sim.tick + 200);
      run(0.2);
      const [mortar, radar] = [only('mortar'), only('radar')];
      // Between the house and the mortar, closer to the house.
      const u = sim.units;
      const house = sim.structures.find((s) => s.kind === 'house' && s.tx < mortar.tx && s.tx > mortar.tx - 5 && Math.abs(s.tz - mortar.tz) < 2)!;
      const gap = mortar.tx - (house.tx + house.w);
      expect(gap).toBeLessThan(2.5);
      // Up against the wall behind it: keep it.
      const [log, wall] = [o.log, sim.structures.find((s) => s.kind === 'wall' && s.tz > mortar.tz && s.tx < house.tx)!];
      [u.x[b], u.z[b]] = [wall.tx + 0.5, wall.tz - 0.4];
      sim.enqueue({ type: 'control', owner: PLAYER, id: b, mx: 0, mz: 0, yaw: 0, aim: false, fire: false, crouch: true, plant: true });
      run(0.1);
      expect(u.plantTimer[b]).toBe(0);
      expect(log.some((e) => e.type === 'notice' && /Save your charge for the radar station or the mortar pit/.test(e.text))).toBe(true);
      u.x[b] = u.px[b] = mortar.tx - gap * 0.55;
      u.z[b] = u.pz[b] = mortar.tz + 1;
      for (let k = 0; k < 200 && !sim.devices.fuses.has(mortar.id); k++) {
        sim.enqueue({ type: 'control', owner: PLAYER, id: b, mx: 0, mz: 0, yaw: Math.PI / 2, aim: false, fire: false, crouch: true, plant: k === 0 });
        run(0.05);
      }
      expect(sim.devices.fuses.has(mortar.id)).toBe(true);
      sim.enqueue({ type: 'release', owner: PLAYER, id: b });
      charge(o, a, radar);
      run(0.1);
      expect(sim.devices.fuses.get(mortar.id)).toBe(sim.devices.fuses.get(radar.id));
      for (const i of m.group('team')) [u.x[i], u.z[i], u.order[i]] = [20 + i, 110, 0];
      run(62);
      expect([sim.structureById(mortar.id), sim.structureById(radar.id)]).toEqual([undefined, undefined]);
      expect(m.bonus.slice(0, 2)).toEqual(['won', 'won']);
    });
  });

  describe("Dead Man's Road", () => {
    it('left alone, the convoy drives through and it is lost', () => {
      const { sim, m, run } = play('convoy');
      run(1);
      expect(m.status(sim).builds).toBe('traps');
      // Out of the way, eyes shut.
      sim.enqueue({ type: 'stance', owner: PLAYER, ids: [...m.group('team')], holdFire: true });
      for (const i of m.group('team')) {
        sim.units.x[i] = 30 + (i % 4);
        sim.units.z[i] = 10 + Math.floor(i / 4);
      }
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      run(1);
      expect(m.stage).toBe(1);
      expect(m.status(sim).builds).toBeNull();
      let north = false;
      for (let k = 0; k < 150 && !sim.result; k++) {
        run(1);
        north ||= m.group('convoy').some((i) => Math.abs(sim.units.x[i] - 66) < 2 && sim.units.z[i] < 50);
      }
      expect(north).toBe(true);
      expect(sim.result).toEqual({ result: 'defeat', reason: 'The convoy got through.' });
    });

    it('everything they brought along can be laid, and paid for with what it costs', () => {
      for (const kind of ['mines', 'wire', 'ditch', 'trench'] as const) {
        const { sim, run } = play('convoy');
        run(1);
        const eco = sim.economy;
        const p = eco.player(PLAYER);
        const line = Array.from({ length: 5 }, (_, k): [number, number] => [66, 37 + k]);
        expect(eco.planLine(PLAYER, kind, line), kind).toEqual({ tiles: line.map(([x, z]) => ({ x, z, ok: true })), reason: null });
        expect(eco.buildWall(PLAYER, line.flat(), kind), kind).toBe(5);
        // More than they can pay for: as far as it goes, and then it says what is missing.
        p.funds = 3;
        p.stock[Res.Steel] = p.stock[Res.Fuel] = 2;
        const more = line.map(([, z]): [number, number] => [70, z]);
        const plan = eco.planLine(PLAYER, kind, more);
        const some = kind === 'wire' ? 2 : 1;
        expect(plan.tiles.filter((t) => t.ok).length, kind).toBe(some);
        expect(eco.buildWall(PLAYER, more.flat(), kind), kind).toBe(some);
        expect(eco.planLine(PLAYER, kind, [[72, 40]]).reason, kind).toBe(`Not enough ${kind === 'ditch' ? 'funds' : kind === 'trench' ? 'fuel' : 'steel'}`);
      }
    });

    it('losing a trap or taking one up does not cost them everything else they carry', () => {
      const { sim, run } = play('convoy');
      run(1);
      const p = sim.economy.player(PLAYER);
      sim.economy.buildWall(PLAYER, [66, 38, 66, 39], 'wire');
      const [a, b] = sim.structures.filter((s) => s.kind === 'wire');
      const [steel, fuel] = [p.stock[Res.Steel], p.stock[Res.Fuel]];
      expect(steel).toBeGreaterThan(20);
      sim.damageStructure(a, 1e4);
      sim.economy.demolish(PLAYER, b.id);
      expect(p.stock[Res.Steel]).toBeGreaterThanOrEqual(steel);
      expect(p.stock[Res.Fuel]).toBe(fuel);
    });

    it('with both passes shut they fill in a ditch and drive on', () => {
      const { sim, m, run } = play('convoy');
      run(1);
      const across = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, k) => [66, a + k]).flat();
      sim.economy.buildWall(PLAYER, across(34, 45), 'ditch');
      sim.economy.buildWall(PLAYER, across(86, 97), 'ditch');
      sim.enqueue({ type: 'stance', owner: PLAYER, ids: [...m.group('team')], holdFire: true });
      for (const i of m.group('team')) {
        sim.units.x[i] = 30 + (i % 4);
        sim.units.z[i] = 10 + Math.floor(i / 4);
      }
      const before = sim.structures.filter((s) => s.kind === 'ditch').length;
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      let diggers = 0;
      for (let k = 0; k < 240 && !sim.result; k++) {
        run(1);
        diggers = Math.max(diggers, m.group('escort').length);
      }
      expect(diggers).toBeGreaterThan(5);
      expect(sim.structures.filter((s) => s.kind === 'ditch').length).toBeLessThan(before);
      expect(sim.result).toEqual({ result: 'defeat', reason: 'The convoy got through.' });
    });

    it('closing the north pass sends it south', () => {
      const { sim, m, run } = play('convoy');
      run(1);
      const rock = sim.structures.find((s) => s.kind === 'charges')!;
      const [a] = m.group('team');
      sim.units.x[a] = rock.tx + 0.5;
      sim.units.z[a] = rock.tz + 1.4;
      sim.enqueue({ type: 'useDevice', owner: PLAYER, ids: [...m.group('team')], id: rock.id });
      run(4);
      expect(sim.structures.some((s) => s.kind === 'rubble')).toBe(true);
      expect(sim.structures.some((s) => s.kind === 'charges')).toBe(false);
      expect(m.status(sim).note!.text).toContain('south');
      sim.enqueue({ type: 'stance', owner: PLAYER, ids: [...m.group('team')], holdFire: true });
      for (const i of m.group('team')) {
        sim.units.x[i] = 30 + (i % 4);
        sim.units.z[i] = 10 + Math.floor(i / 4);
      }
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      let south = false;
      for (let k = 0; k < 150 && !sim.result; k++) {
        run(1);
        south ||= m.group('convoy').some((i) => Math.abs(sim.units.x[i] - 66) < 2 && sim.units.z[i] > 80);
      }
      expect(south).toBe(true);
    });

    const away = (sim: Sim, m: Mission): void => {
      sim.enqueue({ type: 'stance', owner: PLAYER, ids: [...m.group('team')], holdFire: true });
      m.group('team').forEach((i, k) => {
        sim.units.x[i] = sim.units.px[i] = 30 + (k % 4);
        sim.units.z[i] = sim.units.pz[i] = 10 + Math.floor(k / 4);
      });
    };

    it('drives on under fire; a truck that is shot up badly stops for good, and its men get out', () => {
      const { sim, m, log, run } = play('convoy');
      const u = sim.units;
      run(1);
      away(sim, m);
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      run(8);
      const trucks = m.group('convoy').filter((i) => u.kind[i] === UnitKind.Truck);
      expect(trucks).toHaveLength(4);
      // Hit, but not badly: nobody stops, nobody gets out.
      for (const i of m.group('convoy')) sim.combat.damageUnit(i, 5, -1, true);
      const before = trucks.map((i) => u.x[i]);
      run(4);
      trucks.forEach((i, k) => expect(before[k] - u.x[i]).toBeGreaterThan(4));
      expect(m.group('escort')).toHaveLength(0);
      // The first one, to a wreck that no longer drives.
      const hurt = trucks.find((i) => i !== m.vars.command)!;
      sim.combat.damageUnit(hurt, u.hp[hurt] * 0.8, -1, true);
      run(3);
      const [x, z] = [u.x[hurt], u.z[hurt]];
      expect(m.group('escort').length).toBeGreaterThan(2);
      const next = trucks.filter((i) => i !== hurt).map((i) => u.x[i]);
      run(4);
      expect(Math.hypot(u.x[hurt] - x, u.z[hurt] - z)).toBeLessThan(0.5);
      trucks.filter((i) => i !== hurt).forEach((i, k) => expect(next[k] - u.x[i]).toBeGreaterThan(4));
      expect(log.some((e) => e.type === 'taunt' && e.text.includes('not stopping'))).toBe(true);
    });

    it('its command truck can be had by standing next to it, once nobody guards it', () => {
      const { sim, m, run } = play('convoy');
      const u = sim.units;
      run(1);
      away(sim, m);
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      run(8);
      const cmd = m.vars.command;
      sim.combat.damageUnit(cmd, u.hp[cmd] * 0.5, -1, true);
      run(4);
      const [post] = m.spots;
      expect(post.label).toBe('Command post');
      expect(Math.hypot(post.x - u.x[cmd], post.z - u.z[cmd])).toBeLessThan(0.5);
      // Nobody shoots it to pieces by accident any more.
      expect(sim.combat.spared).toBe(cmd);
      const [a] = m.group('team');
      sim.units.hp[a] = 1e6;
      const stand = (): void => {
        u.x[a] = u.px[a] = u.x[cmd];
        u.z[a] = u.pz[a] = u.z[cmd] + 1.2;
      };
      stand();
      run(2.5);
      expect(u.owner[cmd]).toBe(ENEMY);
      kill(sim, m.group('escort'));
      for (const i of [...m.group('convoy')]) if (u.kind[i] !== UnitKind.Truck) kill(sim, [i]);
      stand();
      run(2.5);
      expect(u.owner[cmd]).toBe(PLAYER);
      for (const i of [...m.group('convoy')]) if (i !== cmd) kill(sim, [i]);
      run(0.5);
      expect(sim.result?.result).toBe('victory');
      expect(m.stars & 1).toBe(1);
    });
  });

  describe('The Long Shot', () => {
    const colonelOf = (m: Mission): number => m.vars.colonel;
    const lucky = (luck: number): Sim => createScenario('mission', 1, 'normal', { mission: 'longshot', luck }).sim;
    /** Put the marksman up in one of the good places, and give them time to settle. */
    const perch = (sim: Sim, at: { x: number; z: number }): void => {
      const u = sim.units;
      const shot = sim.mission!.vars.shot;
      u.x[shot] = u.px[shot] = at.x;
      u.z[shot] = u.pz[shot] = at.z;
      u.layer[shot] = u.goalLayer[shot] = 1;
      u.elev[shot] = sim.map.deckH[sim.map.idx(Math.floor(at.x), Math.floor(at.z))];
      for (let t = 0; t < 60; t++) sim.step();
    };
    /** Aim at somebody through the scope and pull the trigger once. */
    const shoot = (sim: Sim, target: number): void => {
      const u = sim.units;
      const shot = sim.mission!.vars.shot;
      const dx = u.x[target] - u.x[shot];
      const dz = u.z[target] - u.z[shot];
      const feet = (i: number): number => sim.map.heightAt(u.x[i], u.z[i]) + u.elev[i];
      const pitch = Math.atan2(feet(target) + 0.7 - feet(shot) - 0.8, Math.hypot(dx, dz));
      sim.enqueue({ type: 'control', owner: PLAYER, id: shot, mx: 0, mz: 0, yaw: Math.atan2(dx, dz), pitch, aim: true, fire: true, single: true });
      sim.step();
    };

    it('three places to shoot from: each can be walked up to, and shows at least two of the three officers', () => {
      const start = lucky(1);
      for (const p of start.mission!.places) {
        const sim = lucky(1);
        const m = sim.mission!;
        const u = sim.units;
        for (let t = 0; t < 20; t++) sim.step();
        const shot = m.vars.shot;
        kill(sim, m.group('guards').filter((g) => u.x[g] < 90));
        sim.enqueue({ type: 'move', owner: PLAYER, ids: [shot], x: p.x, z: p.z, layer: 1 });
        for (let t = 0; t < 1200 && m.stage === 0; t++) sim.step();
        expect(m.stage).toBe(1);
        expect(u.layer[shot]).toBe(1);
        expect(Math.hypot(u.x[shot] - p.x, u.z[shot] - p.z)).toBeLessThan(1.5);
        for (let t = 0; t < 20; t++) sim.step();
        const seen = m.group('officers').filter((o) => sim.vision.seen[PLAYER][o]);
        expect(seen.length).toBeGreaterThanOrEqual(2);
      }
      expect(start.mission!.places).toHaveLength(3);
    });

    it('both ways round for the operator are open on foot', () => {
      for (const way of [[[60, 63], [90, 64], [118, 61]], [[62, 98], [96, 97], [125, 97], [132, 77]]]) {
        const sim = lucky(1);
        const m = sim.mission!;
        const u = sim.units;
        for (let t = 0; t < 20; t++) sim.step();
        const op = m.group('pair').find((i) => i !== m.vars.shot)!;
        kill(sim, m.group('guards'));
        m.alarm = false;
        for (const [x, z] of way) {
          sim.enqueue({ type: 'move', owner: PLAYER, ids: [op], x, z });
          for (let t = 0; t < 900 && Math.hypot(u.x[op] - x, u.z[op] - z) > 1.2; t++) sim.step();
          expect(Math.hypot(u.x[op] - x, u.z[op] - z)).toBeLessThan(1.3);
        }
      }
    });

    it('who the colonel is changes from one game to the next, and not when you go back a stage', () => {
      const which = (sim: Sim): number => sim.mission!.group('officers').indexOf(colonelOf(sim.mission!));
      expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map((n) => which(lucky(n)))).size).toBe(3);
      const sim = lucky(2);
      const again = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'normal', { mission: 'longshot', luck: 2 })))).sim;
      expect(which(again)).toBe(which(sim));
      expect(again.structures.map((s) => s.id)).toEqual(sim.structures.map((s) => s.id));
    });

    it('tapping the line says which one, and one shot under the guns does it without being heard', () => {
      const { sim, m, run } = play('longshot');
      run(1);
      const u = sim.units;
      const [shot, op] = m.group('pair');
      expect(u.kind[shot]).toBe(UnitKind.Marksman);
      // Exactly one of the three has as many men with him as the message says.
      const near = (o: number): number => m.group('guards').filter((g) => u.leader[g] === o || (u.leader[g] < 0 && Math.hypot(u.x[g] - u.x[o], u.z[g] - u.z[o]) < 1.8)).length;
      expect(m.group('officers').map(near).sort()).toEqual([0, 1, 2]);
      expect(near(colonelOf(m))).toBe(m.vars.men);
      perch(sim, m.places[1]);
      expect(m.stage).toBe(1);
      // Once the man on that side has turned his back.
      const box = sim.structures.find((s) => s.kind === 'junction')!;
      const beat = m.group('guards').find((g) => Math.abs(u.x[g] - 120) < 1 && u.z[g] < 92)!;
      for (let k = 0; k < 800 && !(u.z[beat] > box.tz + 5 && u.vz[beat] > 1); k++) run(0.05);
      beside(sim, op, box);
      hands(sim, op, run);
      run(0.5);
      expect(m.stage).toBe(2);
      expect(m.alarm).toBe(false);
      expect(m.status(sim).text).toContain(['nobody', 'one man', 'two men'][m.vars.men]);
      // Wait for the battery.
      for (let k = 0; k < 400 && !m.status(sim).note?.good; k++) run(0.05);
      expect(m.status(sim).note?.good).toBe(true);
      run(0.5);
      shoot(sim, colonelOf(m));
      run(0.2);
      expect(u.alive[colonelOf(m)]).toBe(0);
      expect(sim.vision.reveal[shot]).toBe(0);
      expect(m.vars.heard).toBeUndefined();
      expect(m.stage).toBe(3);
      expect(m.stars & 1).toBe(1);
      const at = m.status(sim).marker!;
      for (const i of m.group('pair')) {
        u.x[i] = at.x;
        u.z[i] = at.z;
        u.layer[i] = 0;
      }
      run(0.5);
      expect(sim.result?.result).toBe('victory');
      expect(m.stars).toBe(7);
    });

    it('a shot they hear brings a search party sooner, and it comes to where you fired from', () => {
      const came = (loud: boolean): { at: number; near: number } => {
        const sim = lucky(3);
        const m = sim.mission!;
        const u = sim.units;
        for (let t = 0; t < 20; t++) sim.step();
        const [spot] = m.places.slice(1);
        perch(sim, spot);
        for (let k = 0; k < 900 && sim.tick < sim.awareness.din === loud; k++) sim.step();
        for (let t = 0; t < 10; t++) sim.step();
        shoot(sim, colonelOf(m));
        for (let t = 0; t < 4; t++) sim.step();
        expect(m.stage).toBe(3);
        const from = sim.tick;
        // (Nobody left there to find.)
        for (const i of m.group('pair')) [u.x[i], u.z[i], u.layer[i], u.elev[i]] = [15, 60, 0, 0];
        let at = 0;
        let near = 99;
        for (let t = 0; t < 2400 && !sim.result; t++) {
          sim.step();
          const men = m.group('hunters');
          if (men.length && !at) at = (sim.tick - from) / 20;
          for (const i of men) near = Math.min(near, Math.hypot(u.x[i] - m.vars.fromX, u.z[i] - m.vars.fromZ));
        }
        return { at, near };
      };
      const heard = came(true);
      const unheard = came(false);
      expect(heard.at).toBeLessThan(12);
      expect(unheard.at).toBeGreaterThan(30);
      expect(Math.max(heard.near, unheard.near)).toBeLessThan(6);
    });

    it('the wrong man down, and the colonel runs for his car and is gone', () => {
      const { sim, m, run } = play('longshot');
      run(1);
      for (const i of m.group('pair')) sim.units.hp[i] = 1e6;
      const other = m.group('officers').find((i) => i !== colonelOf(m))!;
      kill(sim, [other]);
      run(60);
      expect(sim.result).toEqual({ result: 'defeat', reason: 'The colonel got away.' });
    });

    it('stopping the car counts too', () => {
      const { sim, m, run } = play('longshot');
      run(1);
      kill(sim, [m.group('officers').find((i) => i !== colonelOf(m))!]);
      for (let k = 0; k < 200 && !m.vars.inCar; k++) run(0.2);
      expect(m.vars.inCar).toBe(1);
      kill(sim, m.group('car'));
      run(0.2);
      expect(m.stage).toBe(3);
    });

    it('does not move on (or make a place to start again from) while they are after somebody', () => {
      // Right beside the man on the tall house's roof.
      const sim = lucky(1);
      const m = sim.mission!;
      for (let t = 0; t < 20; t++) sim.step();
      perch(sim, m.places[0]);
      expect(m.mood).not.toBe('quiet');
      expect(m.stage).toBe(0);
    });

    it('goes on without the marksman, and without the operator', () => {
      for (const left of ['shot', 'op'] as const) {
        const { sim, m, run } = play('longshot');
        run(1);
        kill(sim, m.group('pair').filter((i) => (i === m.vars.shot) === (left === 'op')));
        run(2);
        expect(sim.result).toBeNull();
        expect(m.stage).toBe(left === 'op' ? 1 : 0);
        if (left === 'shot') perch(sim, m.places[1]);
        run(1);
        expect(m.stage).toBe(left === 'op' ? 1 : 2);
      }
    });
  });

  describe('Turncoat Guns', () => {
    it('out of the cage, round with the guns, and the fort changes hands', () => {
      const { sim, m, run } = play('turncoat');
      run(1);
      const u = sim.units;
      const [a] = m.group('operators');
      for (const i of m.group('operators')) u.hp[i] = 1e6;
      const cell = sim.structures.find((s) => s.kind === 'cell')!;
      // (Everyone with a view of the cage.)
      kill(sim, m.group('garrison').filter((i) => Math.hypot(u.x[i] - cell.tx, u.z[i] - cell.tz) < 13));
      beside(sim, a, cell);
      hands(sim, a, run);
      run(0.5);
      expect(m.stage).toBe(1);
      expect(m.group('prisoners')).toHaveLength(8);
      kill(sim, m.group('garrison'));
      run(0.2);
      for (const kind of ['mortar', 'guntower'] as const) {
        const s = sim.structures.find((q) => q.kind === kind && q.owner === ENEMY)!;
        beside(sim, a, s);
        run(0.1);
        expect(sim.offer(a)).toContain('Turn');
        hands(sim, a, run);
        expect(s.owner).toBe(PLAYER);
      }
      expect(m.stage).toBe(2);
      expect(sim.economy.hqOf(PLAYER)).toBeTruthy();
      expect(sim.structures.filter((s) => s.kind === 'gate')[0].owner).toBe(PLAYER);
      expect(m.status(sim).timer).toBeGreaterThan(100);
      for (let k = 0; k < 200 && !sim.result; k++) {
        run(1);
        kill(sim, m.group('attack'));
      }
      expect(sim.result?.result).toBe('victory');
    });
  });

  it.each(MISSION_KEYS.map((k) => [k]))('save and load in the middle, and carry on exactly the same: %s', (key) => {
    const a = play(key, 'hard', 3);
    a.run(8);
    if (key === 'blackout') a.sim.damageStructure(a.sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!, 1e9);
    a.run(2);
    const b = loadSim(JSON.parse(JSON.stringify(saveSim(a.sim, 'mission', 1, 'hard', { mission: key, luck: 3 })))).sim;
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
  });

  it('have links of their own', () => {
    const s = missionSetup('relief', 'hard');
    const back = setupFromParams(new URLSearchParams(setupQuery(s)))!;
    expect(sameMatch(s, back)).toBe(true);
    expect(sameMatch(s, missionSetup('blackout', 'hard'))).toBe(false);
    expect(setupFromParams(new URLSearchParams('mode=mission&mission=nope'))).toBeNull();
    expect(nextMission('blackout')).toBe('relief');
    expect(nextMission('homecoming')).toBe('storm');
    expect(nextMission('turncoat')).toBeNull();
    expect(starCount(0b101)).toBe(2);
  });
});

describe('setting out', () => {
  const starts: [GameMode, MatchOptions][] = [...MISSION_KEYS.map((mission) => ['mission', { mission }] as [GameMode, MatchOptions]), ['tutorial', {}], ['hold', {}], ['skirmish', {}]];
  it.each(starts)('nobody starts inside something: %s %o', (mode, opts) => {
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      const { sim } = createScenario(mode, 3, difficulty, opts);
      const u = sim.units;
      sim.step();
      for (let i = 0; i < u.count; i++) {
        if (!u.alive[i] || UNIT_TYPES[u.kind[i]].fly) continue;
        const [x, z] = [Math.floor(u.x[i]), Math.floor(u.z[i])];
        expect(sim.map.walkable(x, z, u.layer[i], u.owner[i]), `${difficulty}: ${UNIT_TYPES[u.kind[i]].name} of side ${u.owner[i]} at ${x},${z} in ${sim.structureAt(x, z)?.kind}`).toBe(true);
      }
    }
  });
});
