import { describe, expect, it } from 'vitest';
import { FORT, LIE_UP } from '../src/sim/missions/fortGround';
import type { CampaignOrders, Mission } from '../src/sim/missions';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import type { Sim, SimEvent } from '../src/sim/sim';
import type { Structure } from '../src/sim/structures';
import { UnitKind } from '../src/sim/unitTypes';

type Diff = 'easy' | 'normal' | 'hard';
const orders = (o: Partial<CampaignOrders> = {}): CampaignOrders => ({ men: [], missing: [], others: [], kit: [], edge: [], ...o });

function play(mission: 'eve' | 'fort', campaign?: CampaignOrders, difficulty: Diff = 'normal'): { sim: Sim; m: Mission; log: SimEvent[]; run: (sec: number) => void } {
  const { sim } = createScenario('mission', 1, difficulty, { mission, luck: 3, campaign });
  const log: SimEvent[] = [];
  const run = (sec: number): void => {
    for (let t = 0; t < sec * 20 && !sim.result; t++) {
      sim.step();
      log.push(...sim.drainEvents());
    }
  };
  run(1.5);
  return { sim, m: sim.mission!, log, run };
}

const theirs = (sim: Sim, kind: Structure['kind']): Structure[] => sim.structures.filter((s) => s.owner === ENEMY && s.kind === kind);
const lit = (sim: Sim): number => [...theirs(sim, 'floodlight'), ...theirs(sim, 'searchlight')].filter((s) => s.powered).length;
const kill = (sim: Sim, ids: readonly number[]): void => [...ids].forEach((i) => sim.combat.damageUnit(i, 1e6, -1));
const place = (sim: Sim, i: number, x: number, z: number): void => {
  sim.units.x[i] = sim.units.px[i] = x;
  sim.units.z[i] = sim.units.pz[i] = z;
  sim.units.layer[i] = sim.units.goalLayer[i] = 0;
};
/** Go up to something and do what there is to do with it. */
function work(p: ReturnType<typeof play>, i: number, s: Structure, x: number, z: number, sec = 8): void {
  place(p.sim, i, x, z);
  p.sim.enqueue({ type: 'useDevice', owner: PLAYER, ids: [i], id: s.id });
  p.run(sec);
}
/** What there is to do in the fort, one after the other, with nobody left to mind. */
function doAll(p: ReturnType<typeof play>): void {
  const { sim, m } = p;
  const [i] = m.group('operators');
  const [gen, gate, depot] = m.goal.map((id) => sim.structureById(id)!);
  work(p, i, gen, gen.tx + 1, gen.tz + gen.h + 0.4);
  work(p, i, gate, gate.tx + gate.w + 0.4, gate.tz + 1.5);
  const drums = theirs(sim, 'drums').sort((a, b) => Math.hypot(a.tx - depot.tx, a.tz - depot.tz) - Math.hypot(b.tx - depot.tx, b.tz - depot.tz))[0];
  work(p, i, drums, drums.tx + 0.5, drums.tz + drums.h + 0.4, 5);
}

describe('chapter one: the night before', () => {
  it('has a fort that can be hurt in three places, and a way home', () => {
    const p = play('eve');
    const { sim, m, run } = p;
    expect(sim.scripted).toBe(true);
    kill(sim, m.group('guards'));
    const [i] = m.group('operators');
    expect(lit(sim)).toBeGreaterThan(4);
    doAll(p);
    expect(m.bonus.slice(0, 2)).toEqual(['won', 'won']);
    expect(lit(sim)).toBe(0);
    expect(sim.devices.rigs.get(m.goal[1])).toBe(true);
    expect(sim.structureById(m.goal[1])).toBeTruthy();
    // The fuse is long enough to walk home on, and once everybody is there it goes at once.
    run(40);
    expect(m.bonus[2]).toBe('open');
    expect(m.status(sim).note?.text).toMatch(/stores go up/);
    place(sim, i, LIE_UP.x, LIE_UP.z);
    run(1);
    expect(m.bonus[2]).toBe('won');
    expect(sim.result).toBeNull();
    run(4.5);
    expect(m.bonus).toEqual(['won', 'won', 'won']);
    expect(sim.structureById(m.goal[2])).toBeFalsy();
    expect(sim.result?.result).toBe('victory');
    expect(m.stars).toBe(7);
  });

  it('the bang of the stores does not count as an alarm, but one before it does', () => {
    for (const early of [false, true]) {
      const p = play('eve');
      kill(p.sim, p.m.group('guards').slice(1));
      if (early) p.m.alarm = true;
      p.run(0.5);
      p.sim.removeStructure(p.sim.structureById(p.m.goal[2])!);
      p.run(0.5);
      p.m.alarm = true;
      p.run(0.5);
      expect(!!p.m.vars.late).toBe(!early);
    }
  });

  it('walking away keeps the night going; when nobody is left, it is over', () => {
    const { sim, m, run } = play('eve');
    kill(sim, m.group('guards'));
    const [a, b] = m.group('operators');
    place(sim, a, FORT.x, FORT.z - 8);
    run(1);
    expect(m.stage).toBe(1);
    sim.damageStructure(sim.structureById(m.goal[0])!, 1e9, true);
    place(sim, a, LIE_UP.x, LIE_UP.z);
    run(3);
    expect(m.status(sim).note?.text).toMatch(/Leaving in/);
    place(sim, a, LIE_UP.x + 20, LIE_UP.z);
    run(6);
    expect(sim.result).toBeNull();
    kill(sim, [a, b]);
    run(1);
    expect(sim.result?.result).toBe('defeat');
    expect(m.bonus[0]).toBe('won');
  });

  it('comes back from a save as it was: the charge, the long fuse, the wind and the sleepy guards', () => {
    const p = play('eve');
    kill(p.sim, p.m.group('guards'));
    doAll(p);
    const back = loadSim(JSON.parse(JSON.stringify(saveSim(p.sim, 'mission', 1, 'normal', { mission: 'eve', luck: 3 })))).sim;
    expect([...back.devices.rigs]).toEqual([...p.sim.devices.rigs]);
    expect([...back.devices.fuses]).toEqual([...p.sim.devices.fuses]);
    expect(back.devices.fuses.size).toBeGreaterThan(0);
    expect(back.devices.fuseSec).toBe(p.sim.devices.fuseSec);
    expect(back.ropes.stay).toBe(p.sim.ropes.stay);
    expect(back.awareness.hush).toBe(p.sim.awareness.hush);
    expect(back.vision.wits).toEqual(p.sim.vision.wits);
    expect(back.mission!.bonus).toEqual(p.m.bonus);
  });
});

describe('chapter one: the siege', () => {
  const men = (p: ReturnType<typeof play>): number => p.m.group('garrison').length;

  it('is a battle like any other, against a commander', () => {
    const { sim, ai } = createScenario('mission', 1, 'normal', { mission: 'fort' });
    expect(ai?.personality.name).toBe('Old Sarge');
    expect(sim.scripted).toBe(false);
    expect(sim.commanderOf(PLAYER)).toBeGreaterThanOrEqual(0);
    expect(sim.economy.hqOf(PLAYER)).toBeTruthy();
    expect(sim.economy.hqOf(ENEMY)).toBeTruthy();
  });

  it('shows what the night has done to the fort', () => {
    const plain = play('fort', orders());
    expect(lit(plain.sim)).toBeGreaterThan(4);
    expect(plain.m.status(plain.sim).action ?? null).toBeNull();
    const dark = play('fort', orders({ edge: ['dark'], night: { kills: 0, alarm: false } }));
    expect(lit(dark.sim)).toBe(0);
    const burnt = play('fort', orders({ edge: ['burnt'], night: { kills: 0, alarm: false } }));
    expect(theirs(burnt.sim, 'depot')).toHaveLength(0);
    expect(burnt.m.bonus[1]).toBe('lost');
    expect(burnt.sim.economy.player(ENEMY).funds).toBeLessThan(plain.sim.economy.player(ENEMY).funds);
    const fewer = play('fort', orders({ night: { kills: 4, alarm: false } }));
    expect(men(fewer)).toBe(men(plain) - 4);
    expect(men(play('fort', orders({ night: { kills: 40, alarm: false } })))).toBeGreaterThan(8);
    expect(men(play('fort', orders({ night: { kills: 0, alarm: true } })))).toBeGreaterThan(men(plain));
  });

  it('the charge in the gate goes off when you say so, also after a save', () => {
    const p = play('fort', orders({ edge: ['charge'] }));
    const sim = loadSim(JSON.parse(JSON.stringify(saveSim(p.sim, 'mission', 1, 'normal', { mission: 'fort', luck: 3, campaign: orders({ edge: ['charge'] }) })))).sim;
    const m = sim.mission!;
    const gate = m.goal[1];
    expect(m.status(sim).action).toMatch(/west gate/i);
    expect(sim.structureById(gate)).toBeTruthy();
    sim.enqueue({ type: 'missionReady', owner: PLAYER });
    for (let t = 0; t < 40; t++) sim.step();
    expect(sim.structureById(gate)).toBeFalsy();
    expect(m.status(sim).action ?? null).toBeNull();
    // Only that one.
    expect(theirs(sim, 'gate')).toHaveLength(3);
  });

  it('night falls, the column comes with the morning, and their lights come back after a day', () => {
    const { sim, m, run } = play('fort', orders({ edge: ['dark'] }), 'easy');
    // (Nobody to fight: only the clock matters here.)
    for (const c of [...sim.controllers]) if (c !== (m as unknown)) sim.controllers.splice(sim.controllers.indexOf(c), 1);
    run(290);
    expect(m.stage).toBe(1);
    expect(lit(sim)).toBe(0);
    run(170);
    expect(m.stage).toBe(2);
    expect(m.group('column').some((i) => sim.units.kind[i] === UnitKind.Tank)).toBe(true);
    run(30);
    expect(sim.devices.works(m.goal[2])).toBe(true);
    sim.damageStructure(sim.economy.hqOf(ENEMY)!, 1e9, true);
    run(1);
    expect(sim.result?.result).toBe('victory');
    expect(m.bonus).toEqual(['won', 'won', 'won']);
  });

  it('is lost with your HQ or your Commander', () => {
    const a = play('fort');
    a.sim.damageStructure(a.sim.economy.hqOf(PLAYER)!, 1e9, true);
    a.run(1);
    expect(a.sim.result?.result).toBe('defeat');
    const b = play('fort');
    kill(b.sim, [b.sim.commanderOf(PLAYER)]);
    b.run(1);
    expect(b.sim.result?.result).toBe('defeat');
  });
});
