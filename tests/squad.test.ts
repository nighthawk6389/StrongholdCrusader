import { describe, expect, it } from 'vitest';
import { aimedAt, nextInSquad, orderSquad, squadOf, successor, type Ray } from '../src/game/squad';
import { isCall, openCalls } from '../src/game/radioLog';
import { GameMap } from '../src/sim/map';
import { Sim } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';
import { Act, Order } from '../src/sim/units';

const ME = 1;
const FOE = 2;

function field(): Sim {
  const sim = new Sim({ map: new GameMap(64, 64, 1), seed: 3, startSec: 100 });
  sim.economy.player(ME);
  sim.economy.player(FOE);
  return sim;
}
const run = (sim: Sim, sec: number): void => {
  for (let t = 0; t < sec * 20; t++) {
    sim.step();
    sim.drainEvents();
  }
};
const team = (sim: Sim, n: number, x: number, z: number, kind: number = UnitKind.Rifleman): number[] =>
  Array.from({ length: n }, (_, k) => sim.spawnUnit(kind, ME, x + (k % 2), z + Math.floor(k / 2), 0));
const control = (sim: Sim, id: number): void => {
  sim.enqueue({ type: 'control', owner: ME, id, moveX: 0, moveZ: 0, yaw: 0, fire: false, aim: false } as never);
  run(sim, 0.1);
};
/** From a head at (x, z) toward a point. */
const look = (x: number, z: number, tx: number, tz: number, ty = 0.6, y = 1.4): Ray => ({
  yaw: Math.atan2(tx - x, tz - z),
  pitch: Math.atan2(ty - y, Math.hypot(tx - x, tz - z)),
  ex: x,
  ey: y,
  ez: z,
});

describe('leading from the ground', () => {
  it('knows what the crosshair is on: an enemy, a building, the ground, or nothing', () => {
    const sim = field();
    team(sim, 1, 20, 20);
    const e = sim.spawnUnit(UnitKind.Rifleman, FOE, 30, 20, 0);
    const wall = sim.placeStructure('wall', FOE, 20, 32)!;
    run(sim, 0.5);
    expect(aimedAt(sim, ME, look(20, 20, 30, 20.2))).toMatchObject({ kind: 'unit', id: e });
    expect(aimedAt(sim, ME, look(20.5, 20, 20.5, 32.5))).toMatchObject({ kind: 'structure', id: wall.id });
    const g = aimedAt(sim, ME, look(20, 20, 12, 14, 0))!;
    expect(g.kind).toBe('ground');
    expect(Math.hypot(g.x - 12, g.z - 14)).toBeLessThan(0.6);
    expect(aimedAt(sim, ME, { ...look(20, 20, 30, 40), pitch: 0.4 })).toBeNull();
    // Never your own people.
    const friend = sim.spawnUnit(UnitKind.Rifleman, ME, 20, 10, 0);
    run(sim, 0.2);
    expect(aimedAt(sim, ME, look(20, 20, 20, 10))?.id).not.toBe(friend);
  });

  it('the squad is who came along plus the fireteam, or whoever stands idle nearby', () => {
    const sim = field();
    const four = team(sim, 4, 20, 20);
    const far = team(sim, 4, 50, 50);
    run(sim, 3);
    control(sim, four[0]);
    expect(squadOf(sim, four[0], []).sort()).toEqual(four.slice(1).sort());
    expect(squadOf(sim, four[0], [far[0]])).toContain(far[0]);
    // On your own: the idle ones within earshot come, those far away don't.
    const lone = sim.spawnUnit(UnitKind.Tank, ME, 24, 20, 0);
    run(sim, 0.2);
    const heard = squadOf(sim, lone, []);
    expect(heard.length).toBeGreaterThan(0);
    for (const i of far) expect(heard).not.toContain(i);
  });

  it('attack, hold and on me reach the team, and the leader waves', () => {
    const sim = field();
    const ids = team(sim, 4, 20, 20);
    const tank = sim.spawnUnit(UnitKind.Tank, ME, 23, 20, 0);
    run(sim, 3);
    const [me] = ids;
    control(sim, me);
    const squad = squadOf(sim, me, [tank]);
    const u = sim.units;
    for (const c of orderSquad(sim, me, squad, 'hold', { kind: 'ground', id: -1, x: 34, z: 20 })) sim.enqueue(c);
    run(sim, 0.1);
    expect(u.act[me]).toBe(Act.SignalHalt);
    run(sim, 14);
    for (const i of ids.slice(1)) expect(Math.hypot(u.x[i] - 34, u.z[i] - 20)).toBeLessThan(5);
    expect(Math.hypot(u.x[tank] - 34, u.z[tank] - 20)).toBeLessThan(5);
    expect(Math.hypot(u.x[me] - 20, u.z[me] - 20)).toBeLessThan(2);
    for (const c of orderSquad(sim, me, squad, 'cover', null)) sim.enqueue(c);
    run(sim, 14);
    for (const i of [...ids.slice(1), tank]) {
      expect(u.order[i]).toBe(Order.Follow);
      expect(Math.hypot(u.x[i] - u.x[me], u.z[i] - u.z[me])).toBeLessThan(7);
    }
    const e = sim.spawnUnit(UnitKind.Rifleman, FOE, 36, 24, 0);
    u.hp[e] = 1e6;
    run(sim, 0.3);
    for (const c of orderSquad(sim, me, squad, 'attack', { kind: 'unit', id: e, x: 36, z: 24 })) sim.enqueue(c);
    run(sim, 0.1);
    for (const i of [...ids.slice(1), tank]) expect(u.target[i]).toBe(e);
  });

  it('two teams told to hold one spot stand side by side', () => {
    const sim = field();
    const a = team(sim, 4, 20, 18);
    const b = team(sim, 4, 20, 24);
    run(sim, 3);
    const orders = orderSquad(sim, a[0], [...a.slice(1), ...b], 'hold', { kind: 'ground', id: -1, x: 34, z: 20 });
    const spots = orders.filter((o) => o.type === 'teamOrder');
    expect(spots.length).toBeGreaterThan(1);
    const [p, q] = spots as { x: number; z: number }[];
    expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(3);
  });

  it('when you fall you become the next in line: by rank, never the Commander, and nobody if all are gone', () => {
    const sim = field();
    const ids = team(sim, 4, 20, 20);
    const boss = sim.spawnUnit(UnitKind.Commander, ME, 21, 23, 0);
    run(sim, 3);
    const [me, , , sergeant] = ids;
    control(sim, me);
    sim.service.gain(sergeant, 6);
    const t = sim.tactics.team(me)!.id;
    sim.combat.damageUnit(me, 1e6, -1);
    expect(successor(sim, ME, t, ids, { x: 20, z: 20 })).toBe(sergeant);
    for (const i of ids) if (sim.units.alive[i]) sim.combat.damageUnit(i, 1e6, -1);
    expect(successor(sim, ME, t, [...ids, boss], { x: 20, z: 20 })).toBe(-1);
  });

  it('switching goes round the whole squad and back', () => {
    const sim = field();
    const ids = team(sim, 4, 20, 20);
    run(sim, 3);
    let at = ids[0];
    const seen = new Set<number>();
    for (let k = 0; k < 4; k++) {
      seen.add(at);
      at = nextInSquad(sim, at, ids.filter((i) => i !== at));
    }
    expect(seen.size).toBe(4);
    expect(at).toBe(ids[0]);
    expect(nextInSquad(sim, ids[0], [])).toBe(-1);
  });

  it('only a team in a fight or in trouble can be taken over from the radio', () => {
    const msg = (key: string): never => ({ key }) as never;
    for (const k of ['contact', 'needPeople', 'leaderDown', 'takingFire']) expect(isCall(msg(k))).toBe(true);
    for (const k of ['ack', 'arrived', 'clear', 'breach']) expect(isCall(msg(k))).toBe(false);
    const entry = (id: number, team: number, key: string): never => ({ id, msg: { key, team } }) as never;
    const list = [entry(1, 7, 'contact'), entry(2, 8, 'takingFire'), entry(3, 7, 'needPeople'), entry(4, 7, 'ack')];
    expect(openCalls(list, -1).map((e) => e.id)).toEqual([2, 3]);
    expect(openCalls(list, 7).map((e) => e.id)).toEqual([2]);
  });
});
