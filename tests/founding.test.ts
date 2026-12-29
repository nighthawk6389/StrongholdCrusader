import { describe, expect, it } from 'vitest';
import { recordCastle } from '../src/sim/castle';
import { CAMP, FORT, SPOTS } from '../src/sim/missions/fortGround';
import type { CampaignOrders, Mission, MissionKey } from '../src/sim/missions';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import type { Sim, SimEvent } from '../src/sim/sim';
import { maxHp, Res, STRUCTURE_DEFS, type Structure, type StructureKind } from '../src/sim/structures';
import { UnitKind } from '../src/sim/unitTypes';

/** The first day: a camp from nothing, two operators trained in it, and a place for them to wait for the dark. */

type Diff = 'easy' | 'normal' | 'hard';
const orders = (o: Partial<CampaignOrders> = {}): CampaignOrders => ({ men: [], missing: [], others: [], kit: [], edge: [], ...o });

interface Play {
  sim: Sim;
  m: Mission;
  log: SimEvent[];
  run: (sec: number) => void;
}

function play(mission: MissionKey = 'founding', campaign?: CampaignOrders, difficulty: Diff = 'normal'): Play {
  const { sim } = createScenario('mission', 1, difficulty, { mission, luck: 3, campaign });
  const log: SimEvent[] = [];
  const run = (sec: number): void => {
    for (let t = 0; t < sec * 20 && !sim.result; t++) {
      sim.step();
      log.push(...sim.drainEvents());
    }
  };
  run(1);
  return { sim, m: sim.mission!, log, run };
}

const all = (sim: Sim, owner: number, kind: number): number[] => Array.from({ length: sim.units.count }, (_, i) => i).filter((i) => sim.units.alive[i] && sim.units.owner[i] === owner && sim.units.kind[i] === kind);
const kill = (sim: Sim, ids: readonly number[]): void => [...ids].forEach((i) => sim.combat.damageUnit(i, 1e6, -1));
const put = (sim: Sim, i: number, x: number, z: number): void => {
  sim.units.x[i] = sim.units.px[i] = x;
  sim.units.z[i] = sim.units.pz[i] = z;
  sim.enqueue({ type: 'stop', owner: PLAYER, ids: [i] });
};
/** As near the HQ as it will go, paid for by somebody else. */
function build(sim: Sim, kind: StructureKind, near = CAMP): Structure {
  const p = sim.economy.player(PLAYER);
  const { funds = 0, timber = 0, concrete = 0, steel = 0 } = STRUCTURE_DEFS[kind].cost;
  p.funds += funds;
  p.stock[Res.Timber] += timber;
  p.stock[Res.Concrete] += concrete;
  p.stock[Res.Steel] += steel;
  for (let r = 6; r < 40; r++) {
    for (let k = 0; k < 8 * r; k++) {
      const side = Math.floor(k / (2 * r));
      const d = (k % (2 * r)) - r;
      const [dx, dz] = [[d, -r], [r, d], [-d, r], [-r, -d]][side];
      const [tx, tz] = [Math.floor(near.x + dx), Math.floor(near.z + dz)];
      if (sim.economy.canPlace(PLAYER, kind, tx, tz).ok) return sim.placeStructure(kind, PLAYER, tx, tz)!;
    }
  }
  throw new Error(`nowhere for ${kind}`);
}
/** Two operators, trained on the spot. */
function two(p: Play): number[] {
  const ops = [0, 1].map((k) => p.sim.spawnUnit(UnitKind.Operator, PLAYER, CAMP.x + 6 + k, CAMP.z + 4));
  p.run(0.5);
  return ops;
}

describe('the first day: a camp of your own', () => {
  it('says what to build next until the last link is there, and then what the training is waiting for', () => {
    const p = play();
    const { sim, m, run } = p;
    expect(m.stage).toBe(0);
    const chain: [StructureKind, RegExp][] = [['lumber', /lumber camp/], ['orchard', /eat/], ['scrapyard', /scrap yard/], ['arms', /arms factory/]];
    for (const [kind, says] of chain) {
      expect(m.clue).toMatch(says);
      build(sim, kind);
      run(0.2);
    }
    expect(m.clue).toMatch(/night-ops kits/);
    const arms = sim.structures.find((s) => s.kind === 'arms' && s.owner === PLAYER)!;
    sim.enqueue({ type: 'setRecipe', owner: PLAYER, id: arms.id, recipe: STRUCTURE_DEFS.arms.recipes!.findIndex((r) => r.output === Res.NVKit) });
    run(0.2);
    expect(m.clue).toMatch(/armory/);
    build(sim, 'armory');
    run(0.2);
    expect(m.clue).toMatch(/barracks/);
    const barracks = build(sim, 'barracks');
    run(0.2);
    expect(m.stage).toBe(1);
    expect(m.clue).toMatch(/steel|working/);
    // With a kit in the armory it says so, and training two takes it on.
    sim.economy.player(PLAYER).stock[Res.NVKit] = 2;
    sim.economy.recount();
    run(0.2);
    expect(m.clue).toMatch(/kit in the armory/);
    sim.economy.player(PLAYER).funds += 200;
    sim.enqueue({ type: 'recruit', owner: PLAYER, barracks: barracks.id, kind: UnitKind.Operator, count: 2 });
    run(45);
    expect(all(sim, PLAYER, UnitKind.Operator).length).toBe(2);
    expect(m.stage).toBe(2);
  });

  it('two of them in a hiding place, whoever comes seen off: then the day can end, and the place is written down', () => {
    for (const spot of [0, 1, 2]) {
      const p = play();
      const { sim, m, run } = p;
      const ops = two(p);
      expect(m.stage).toBe(1 + 1);
      expect(m.status(sim).action ?? null).toBeNull();
      const at = SPOTS[spot];
      put(sim, ops[0], at.x, at.z);
      run(1);
      expect([m.stage, m.vars.placed]).toEqual([2, 0]); // one isn't enough
      put(sim, ops[1], at.x + 0.7, at.z);
      run(1);
      expect([m.stage, m.vars.placed, m.bonus[0]]).toEqual([3, spot + 1, 'won']);
      // Everybody who comes is stopped on the road.
      for (let k = 0; k < 400 && !m.vars.calm; k++) {
        run(1);
        kill(sim, m.group('raid'));
      }
      expect(m.vars.calm).toBe(1);
      expect(sim.result).toBeNull();
      expect(m.status(sim).action).toBe('End the day here');
      sim.enqueue({ type: 'missionReady', owner: PLAYER });
      run(1);
      expect(sim.result?.result).toBe('victory');
      expect([m.vars.spot, m.stars]).toEqual([spot, 7]);
    }
  });

  it('nobody in place when the time is up: lost. In place after dark: won, but not in time for the first bonus', () => {
    const late = (sim: Sim, sec: number): void => void (sim.tick += sec * 20);
    const none = play();
    for (const [p, ops] of [[none, []], [play(), null]] as [Play, number[] | null][]) {
      const { sim, m, run } = p;
      late(sim, 720);
      run(1);
      kill(sim, m.group('raid'));
      const two_ = ops ?? two(p);
      two_.forEach((i, k) => put(sim, i, SPOTS[0].x + k * 0.7, SPOTS[0].z));
      run(1);
      kill(sim, m.group('raid'));
      late(sim, 176);
      for (let k = 0; k < 8; k++) {
        run(1);
        kill(sim, m.group('raid'));
      }
      expect(sim.result).toMatchObject(ops ? { result: 'defeat', reason: 'The night is half over, and there is nobody to send.' } : { result: 'victory' });
      expect(m.bonus[0]).toBe('lost');
      if (!ops) expect(sim.cycle.daylight).toBeLessThan(0.2);
    }
  });

  it('nobody finds those who lie still in a hiding place; whoever walks up to it is seen', () => {
    for (const mission of ['founding', 'eve'] as const) {
      const p = play(mission);
      const { sim, run } = p;
      const at = SPOTS[1];
      const i = mission === 'eve' ? p.m.group('operators')[0] : two(p)[0];
      put(sim, i, at.x, at.z);
      const guard = sim.spawnUnit(UnitKind.Rifleman, ENEMY, at.x - 9, at.z);
      sim.units.heading[guard] = Math.PI / 2;
      let worst = 0;
      for (let k = 0; k < 40; k++) {
        run(0.1);
        put(sim, guard, at.x - 6, at.z);
        sim.units.heading[guard] = Math.PI / 2;
        worst = Math.max(worst, sim.vision.suspicion(i));
      }
      expect(worst).toBe(0);
    }
    // (The same guard, the same distance, out in the open.)
    const { sim, run } = play();
    const i = sim.spawnUnit(UnitKind.Operator, PLAYER, 76, 86);
    const guard = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 82, 86);
    sim.units.heading[guard] = -Math.PI / 2;
    run(2);
    expect(sim.vision.suspicion(i)).toBeGreaterThan(0.9);
  });

  it('they come to look three times, more each time, and go home again; the fort itself cannot fall today', () => {
    const { sim, m, run } = play();
    const hq = sim.economy.hqOf(PLAYER)!;
    const lots: number[] = [];
    let had = 0;
    for (let s = 0; s < 760 && !sim.result; s += 2) {
      run(2);
      hq.hp = maxHp(hq);
      for (const i of all(sim, PLAYER, UnitKind.Commander)) sim.units.hp[i] = 1e6;
      if ((m.vars.raids ?? 0) > had) {
        had = m.vars.raids;
        lots.push(m.columns.at(-1)!.ids.length);
      }
    }
    expect(lots.length).toBe(3);
    expect(lots[1]).toBeGreaterThan(lots[0]);
    expect(lots[2]).toBeGreaterThan(lots[1]);
    expect(m.columns.length).toBe(0);
    const theirs = sim.economy.hqOf(ENEMY)!;
    sim.damageStructure(theirs, maxHp(theirs) / 2);
    run(0.2);
    expect(theirs.hp).toBe(maxHp(theirs));
    // An army at their door only brings more of them.
    const foes = all(sim, ENEMY, UnitKind.Rifleman).length;
    for (let k = 0; k < 5; k++) sim.spawnUnit(UnitKind.Rifleman, PLAYER, FORT.x - 24, FORT.z - 2 + k);
    run(1.2);
    expect(all(sim, ENEMY, UnitKind.Rifleman).length).toBeGreaterThan(foes);
  }, 20000);

  it('whoever is trained the moment an attacker falls is not taken for one of them', () => {
    const { sim, m, run } = play();
    sim.tick += 240 * 20;
    run(1);
    const [i] = m.group('raid');
    kill(sim, [i]);
    const mine: number[] = [];
    while (!mine.includes(i) && mine.length < 60) mine.push(sim.spawnUnit(UnitKind.Rifleman, PLAYER, CAMP.x + 4, CAMP.z + 4));
    expect(mine).toContain(i);
    run(0.2);
    expect(m.group('raid')).not.toContain(i);
    expect(m.columns.some((c) => c.ids.includes(i))).toBe(false);
  });

  it('saved in the middle of it, it goes on just the same', () => {
    const p = play('founding', orders());
    const { sim, run } = p;
    build(sim, 'lumber');
    build(sim, 'scrapyard');
    const ops = two(p);
    ops.forEach((i, k) => put(sim, i, SPOTS[2].x + k * 0.7, SPOTS[2].z));
    run(20);
    const b = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'normal', { mission: 'founding', campaign: orders() })))).sim;
    for (const s of [sim, b]) for (let t = 0; t < 300; t++) { s.step(); s.drainEvents(); } // prettier-ignore
    expect(b.hash()).toBe(sim.hash());
    expect(b.mission!.status(b)).toEqual(sim.mission!.status(sim));
  });
});

describe('the first day: what comes of it', () => {
  it('the night begins and ends where they hid', () => {
    for (const spot of [0, 1, 2]) {
      const { sim, m } = play('eve', orders({ spot }));
      for (const i of m.group('operators')) expect(Math.hypot(sim.units.x[i] - SPOTS[spot].x, sim.units.z[i] - SPOTS[spot].z)).toBeLessThan(4);
      expect(Math.hypot(m.base.x - SPOTS[spot].x, m.base.z - SPOTS[spot].z)).toBeLessThan(2);
    }
    const plain = play('eve', orders({ spot: 0 }));
    const early = play('eve', orders({ spot: 0, edge: ['early'] }));
    expect(early.sim.holdClock!).toBeLessThan(plain.sim.holdClock!);
    const unseen = play('eve', orders({ spot: 0, edge: ['unseen'] }));
    expect(all(unseen.sim, ENEMY, UnitKind.Rifleman).length).toBeLessThan(all(plain.sim, ENEMY, UnitKind.Rifleman).length);
  });

  it('the siege is fought from the camp you built: yours only, with what was in it', () => {
    const p = play('founding', orders());
    build(p.sim, 'lumber');
    build(p.sim, 'barracks');
    const tower = p.sim.placeStructure('tower', PLAYER, CAMP.x + 14, CAMP.z)!;
    const castle = recordCastle(p.sim, PLAYER, p.m.sent, true);
    expect(castle.built.some((b) => b[0] === 'tower' && b[1] === tower.tx && b[2] === tower.tz)).toBe(true);
    // Nothing of the fort's.
    expect(castle.built.every((b) => Math.hypot(b[1] - FORT.x, b[2] - FORT.z) > 25)).toBe(true);
    const { sim } = play('fort', orders({ castle }));
    const mine = sim.structures.filter((s) => s.owner === PLAYER);
    expect(mine.map((s) => `${s.kind} ${s.tx} ${s.tz}`).sort()).toEqual(castle.built.map((b) => `${b[0]} ${b[1]} ${b[2]}`).sort());
    expect(sim.economy.hqOf(ENEMY)).toBeTruthy();
    expect(sim.economy.player(PLAYER).funds).toBeGreaterThanOrEqual(450);
    // Volunteers.
    const more = play('fort', orders({ castle, edge: ['volunteers'] })).sim;
    expect(all(more, PLAYER, UnitKind.Rifleman).length).toBe(all(sim, PLAYER, UnitKind.Rifleman).length + 4);
    // Nobody wrote anything down: the camp the army puts up, as it always was.
    expect(play('fort', orders()).sim.structures.filter((s) => s.owner === PLAYER && s.kind === 'hq').length).toBe(1);
  });
});
