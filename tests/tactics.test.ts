import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { Block, GameMap, Tile } from '../src/sim/map';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { loadSim, saveSim, type SimSave } from '../src/sim/save';
import { Sim } from '../src/sim/sim';
import { Gait, Leg } from '../src/sim/tactics';
import { UnitKind } from '../src/sim/unitTypes';
import { Act, Order, Posture, STANCE_HOLD_FIRE } from '../src/sim/units';

const { Rifleman, Gunner, Commander, Civilian, Operator, Tank } = UnitKind;

/** Flat open map in daylight; `rocks` are tiles that stop people and bullets. */
function openSim(rocks: [number, number][] = [], w = 72, h = 64): Sim {
  const map = new GameMap(w, h, 1);
  map.tiles.fill(Tile.Sand);
  for (const [x, z] of rocks) {
    map.tiles[z * w + x] = Tile.Rock;
    map.blocked[z * w + x] = Block.Terrain;
  }
  const sim = new Sim({ map, seed: 9, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}

/** Centre of the closest tile to (x, z) you can stand on. */
function standable(sim: Sim, x: number, z: number): { x: number; z: number } {
  const w = sim.map.width;
  const tile = sim.map.nearestWalkable(Math.floor(x), Math.floor(z));
  return { x: (tile % w) + 0.5, z: Math.floor(tile / w) + 0.5 };
}

/** Rocks strewn over the middle of the map (always the same ones). */
function boulders(n: number): [number, number][] {
  const out: [number, number][] = [];
  let r = 7;
  const next = (): number => (r = (r * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let k = 0; k < n; k++) out.push([12 + Math.floor(next() * 44), 12 + Math.floor(next() * 40)]);
  return out;
}

function squad(sim: Sim, n: number, x = 5.5, z = 30.5, owner = PLAYER, kind: number = Rifleman): number[] {
  const cols = Math.ceil(Math.sqrt(n));
  return Array.from({ length: n }, (_, k) => sim.spawnUnit(kind, owner, x + (k % cols), z + Math.floor(k / cols)));
}

/** Step for up to `sec` seconds, or until `done`. Returns the seconds it took (-1 = not done in time). */
function run(sim: Sim, sec: number, done?: () => boolean, each?: () => void): number {
  for (let i = 0; i < sec * TICK_RATE; i++) {
    sim.step();
    sim.drainEvents();
    each?.();
    if (done?.()) return i / TICK_RATE;
  }
  return -1;
}

const arrived = (sim: Sim, ids: number[]) => (): boolean => ids.every((i) => !sim.units.alive[i] || sim.units.order[i] === Order.Idle);
const speedOf = (sim: Sim, i: number): number => Math.hypot(sim.units.vx[i], sim.units.vz[i]);
const move = (sim: Sim, ids: number[], x: number, z: number, more: object = {}): void => sim.enqueue({ type: 'move', owner: PLAYER, ids, x, z, ...more });
const kill = (sim: Sim, i: number): void => sim.combat.damageUnit(i, 1e6, -1);

describe('bounding', () => {
  it('one half runs while the other kneels and covers, then they swap, and everybody arrives', () => {
    const sim = openSim(boulders(80));
    const ids = squad(sim, 8);
    move(sim, ids, 60.5, 32.5);
    run(sim, 0.5);
    const t = sim.tactics;
    expect(new Set(ids.map((i) => t.half[i])).size).toBe(2);
    // The group is on its way at once: nobody waits for a plan.
    expect(ids.some((i) => speedOf(sim, i) > 1)).toBe(true);
    let alternating = 0;
    let ticks = 0;
    let kneeling = 0;
    const movers = new Set<number>();
    const sec = run(sim, 60, arrived(sim, ids), () => {
      ticks++;
      const run0 = ids.some((i) => t.half[i] === 0 && t.leg[i] === Leg.Bound);
      const run1 = ids.some((i) => t.half[i] === 1 && t.leg[i] === Leg.Bound);
      const covers = ids.filter((i) => t.leg[i] === Leg.Cover);
      if (covers.length && (run0 || run1)) alternating++;
      if (covers.some((i) => sim.units.posture[i] === Posture.Kneel)) kneeling++;
      if (run0 && !run1) movers.add(0);
      if (run1 && !run0) movers.add(1);
    });
    expect(sec).toBeGreaterThan(0);
    expect(movers.size).toBe(2);
    expect(alternating).toBeGreaterThan(ticks * 0.4);
    expect(kneeling).toBeGreaterThan(ticks * 0.3);
    for (const i of ids) expect(Math.hypot(sim.units.x[i] - 60.5, sim.units.z[i] - 32.5)).toBeLessThan(6);
  });

  it('bounds end behind something when there is something', () => {
    const sim = openSim(boulders(110));
    const ids = squad(sim, 8);
    move(sim, ids, 62.5, 30.5);
    let halts = 0;
    let covered = 0;
    const was = new Map<number, number>();
    run(sim, 60, arrived(sim, ids), () => {
      for (const i of ids) {
        const l = sim.tactics.leg[i];
        if (l === Leg.Cover && was.get(i) === Leg.Bound) {
          halts++;
          if ([0, 1, -1].some((dz) => sim.tactics.cover.against(sim.units.x[i], sim.units.z[i], 1, dz) > 0)) covered++;
        }
        was.set(i, l);
      }
    });
    expect(halts).toBeGreaterThan(20);
    expect(covered / halts).toBeGreaterThan(0.4);
  });

  it('costs at most half as much time again; a run order costs none', { timeout: 60_000 }, () => {
    const time = (n: number, rocks: [number, number][], more: object, plain = false): number => {
      const sim = openSim(rocks);
      const ids = squad(sim, n);
      // The same men without any bounding: the calmest possible walk.
      if (plain) sim.tactics.eligible = () => false;
      move(sim, ids, 62.5, 31.5, more);
      const sec = run(sim, 90, arrived(sim, ids));
      expect(sec).toBeGreaterThan(0);
      return sec;
    };
    for (const n of [1, 3, 8, 20]) {
      for (const rocks of [[], boulders(110)] as [number, number][][]) {
        const plain = time(n, rocks, {}, true);
        expect(time(n, rocks, {}) / plain, `${n} soldiers bounding`).toBeLessThan(1.5);
        expect(time(n, rocks, { run: true }) / plain, `${n} soldiers running`).toBeLessThan(1.02);
      }
    }
  });

  it('"just run there" skips the halts: with the order, or for soldiers already on their way', () => {
    const sim = openSim(boulders(60));
    const ids = squad(sim, 8);
    move(sim, ids, 60.5, 32.5);
    run(sim, 6);
    expect(ids.some((i) => sim.tactics.leg[i] !== Leg.None)).toBe(true);
    sim.enqueue({ type: 'run', owner: PLAYER, ids });
    let halted = 0;
    run(sim, 40, arrived(sim, ids), () => {
      halted += ids.filter((i) => sim.tactics.leg[i] !== Leg.None).length;
    });
    expect(halted).toBe(0);
    expect(arrived(sim, ids)()).toBe(true);
  });

  it('nobody bounds inside their own base', () => {
    const { sim, playerBase } = createScenario('sandbox', 1337, 'normal');
    const at = standable(sim, playerBase.x + 3, playerBase.z + 3);
    const ids = Array.from({ length: 4 }, (_, k) => sim.spawnUnit(Rifleman, PLAYER, at.x + (k % 2) * 0.3, at.z + Math.floor(k / 2) * 0.3));
    run(sim, 0.2);
    move(sim, ids, playerBase.x - 5, playerBase.z - 2);
    let bounds = 0;
    const sec = run(sim, 30, arrived(sim, ids), () => {
      bounds += ids.filter((i) => sim.tactics.leg[i] !== Leg.None).length;
    });
    expect(sec).toBeGreaterThan(0);
    expect(bounds).toBe(0);
  });

  it('a new order replaces everything at once, and stop means stop', () => {
    const sim = openSim(boulders(60));
    const ids = squad(sim, 8);
    move(sim, ids, 60.5, 32.5);
    run(sim, 8);
    const x0 = Math.max(...ids.map((i) => sim.units.x[i]));
    move(sim, ids, 6.5, 55.5);
    sim.step();
    for (const i of ids) {
      expect(sim.units.goalX[i]).toBeLessThan(14);
      expect(sim.units.goalZ[i]).toBeGreaterThan(48);
    }
    // Within two seconds the first of them are clearly on the new way, and nobody carried on with the old one.
    run(sim, 2);
    expect(ids.some((i) => sim.units.vz[i] > 1 || sim.units.vx[i] < -1)).toBe(true);
    expect(Math.max(...ids.map((i) => sim.units.x[i]))).toBeLessThan(x0 + 1.5);
    expect(run(sim, 60, arrived(sim, ids))).toBeGreaterThan(0);
    move(sim, ids, 60.5, 32.5);
    run(sim, 4);
    sim.enqueue({ type: 'stop', owner: PLAYER, ids });
    run(sim, 0.5);
    for (const i of ids) {
      expect(sim.units.order[i]).toBe(Order.Idle);
      expect(speedOf(sim, i)).toBeLessThan(0.3);
    }
  });

  it('no deadlocks: 1, 3, 8 and 40 soldiers get through a gate and a rock field', { timeout: 60_000 }, () => {
    for (const n of [1, 3, 8, 40]) {
      // A wall right across the map with one gatehouse in it.
      const sim = openSim(boulders(70).filter(([x]) => x < 28 || x > 40));
      const gate = sim.placeStructure('gate', PLAYER, 34, 30, 1);
      expect(gate, 'gate').toBeTruthy();
      for (let z = 0; z < 64; z++) if (!sim.map.blocked[z * 72 + 34]) sim.placeStructure('wall', PLAYER, 34, z);
      const ids = squad(sim, n, 5.5, 28.5);
      move(sim, ids, 60.5, 31.5);
      const sec = run(sim, 120, arrived(sim, ids));
      expect(sec, `${n} soldiers`).toBeGreaterThan(0);
      for (const i of ids) expect(sim.units.x[i], `${n} soldiers`).toBeGreaterThan(50);
    }
  });

  it('vehicles, operators and a lone commander just go', () => {
    for (const kind of [Tank, Operator, Commander]) {
      const sim = openSim();
      const ids = squad(sim, kind === Operator ? 4 : 1, 5.5, 30.5, PLAYER, kind);
      move(sim, ids, 50.5, 30.5);
      let legs = 0;
      run(sim, 60, arrived(sim, ids), () => (legs += ids.filter((i) => sim.tactics.leg[i] !== Leg.None).length));
      expect(arrived(sim, ids)()).toBe(true);
      expect(legs).toBe(0);
    }
  });
});

describe('fireteams', () => {
  it('soldiers ordered together form teams of about four that keep their names', () => {
    const sim = openSim();
    const ids = squad(sim, 12);
    move(sim, ids, 30.5, 30.5);
    sim.step();
    const names = (): string[] => ids.map((i) => sim.tactics.callsign(i));
    expect(new Set(names()).size).toBe(3);
    expect(ids.filter((i) => sim.tactics.isLeader(i)).length).toBe(3);
    const before = names();
    run(sim, 5);
    move(sim, ids, 30.5, 50.5);
    run(sim, 5);
    expect(names()).toEqual(before);
    // One team sent off on its own is still the same team.
    move(sim, ids.filter((i) => sim.tactics.callsign(i) === before[0]), 10.5, 10.5);
    run(sim, 1);
    expect(names()).toEqual(before);
  });

  it('when the leader dies the next one takes over, down to the last soldier', () => {
    const sim = openSim();
    const ids = squad(sim, 4);
    ids.push(sim.spawnUnit(Commander, PLAYER, 7.5, 32.5));
    move(sim, ids, 40.5, 30.5);
    run(sim, 2);
    const name = sim.tactics.callsign(ids[0]);
    const team = sim.tactics.team(ids[0])!;
    expect(sim.tactics.isLeader(ids[4])).toBe(true); // rank first
    while (team.members.length > 1) {
      const [leader, next] = sim.tactics.succession(team);
      expect(team.leader).toBe(leader);
      kill(sim, leader);
      run(sim, 0.3);
      expect(team.leader).toBe(next);
      expect(sim.tactics.callsign(next)).toBe(name);
    }
    expect(run(sim, 60, arrived(sim, ids))).toBeGreaterThan(0);
  });

  it('soldiers standing about together find a team', () => {
    const sim = openSim();
    const ids = squad(sim, 5);
    run(sim, 3);
    expect(new Set(ids.map((i) => sim.tactics.callsign(i))).size).toBe(1);
  });

  it('a possessed soldier is never moved or put on the ground; their team stays theirs', () => {
    const sim = openSim();
    const ids = squad(sim, 4);
    run(sim, 3);
    const team = sim.tactics.team(ids[0])!;
    const me = ids.find((i) => i !== team.leader)!;
    const rest = ids.filter((i) => i !== me);
    sim.enqueue({ type: 'follow', owner: PLAYER, ids: rest, leader: me });
    sim.enqueue({ type: 'control', owner: PLAYER, id: me, mx: 0, mz: 0, yaw: 0, fire: false, aim: false });
    run(sim, 0.2);
    expect(sim.tactics.team(me)).toBe(team);
    expect(team.leader).toBe(me);
    expect(sim.tactics.speaker(team)).toBe(sim.tactics.succession(team)[1]);
    const x = sim.units.x[me];
    const z = sim.units.z[me];
    sim.units.hp[me] = 5000;
    const foe = sim.spawnUnit(Rifleman, ENEMY, x + 9, z);
    run(sim, 4, undefined, () => {
      expect(Math.hypot(sim.units.x[me] - x, sim.units.z[me] - z)).toBeLessThan(0.5);
      expect(sim.units.posture[me]).toBe(Posture.Stand);
    });
    expect(sim.units.hp[foe]).toBeLessThan(100); // the squad fought
  });

  it('a whole team can be told to attack, hold or cover, also with the player leading it', () => {
    const sim = openSim();
    const ids = squad(sim, 4, 20.5, 30.5);
    run(sim, 3);
    const team = sim.tactics.team(ids[0])!;
    const me = team.leader;
    const rest = ids.filter((i) => i !== me);
    const control = (): void => sim.enqueue({ type: 'control', owner: PLAYER, id: me, mx: 0, mz: 0, yaw: 0, fire: false, aim: false });
    control();
    run(sim, 0.1);
    const foe = sim.spawnUnit(Civilian, ENEMY, 40.5, 30.5);
    sim.enqueue({ type: 'teamOrder', owner: PLAYER, team: team.id, intent: 'attack', target: foe });
    sim.step();
    expect(team.intent).toMatchObject({ kind: 'attack', target: foe });
    for (const i of rest) expect(sim.units.order[i]).toBe(Order.Attack);
    expect(sim.units.order[me]).toBe(Order.Control);
    run(sim, 20);
    expect(sim.units.alive[foe]).toBe(0);
    expect(team.intent).toBe(null);

    sim.enqueue({ type: 'teamOrder', owner: PLAYER, team: team.id, intent: 'hold', x: 30.5, z: 40.5 });
    run(sim, 15, () => rest.every((i) => sim.units.order[i] === Order.Idle));
    for (const i of rest) {
      expect(Math.hypot(sim.units.x[i] - 30.5, sim.units.z[i] - 40.5)).toBeLessThan(2);
      expect(sim.tactics.hold[i]).toBe(1);
    }
    expect(team.intent).toMatchObject({ kind: 'hold', x: 30.5, z: 40.5 });

    sim.enqueue({ type: 'teamOrder', owner: PLAYER, team: team.id, intent: 'cover', target: me });
    sim.step();
    for (const i of rest) {
      expect(sim.units.order[i]).toBe(Order.Follow);
      expect(sim.units.leader[i]).toBe(me);
      expect(sim.tactics.hold[i]).toBe(0);
    }
    expect(team.members.length).toBe(4);
    // Nonsense is ignored.
    sim.enqueue({ type: 'teamOrder', owner: PLAYER, team: team.id, intent: 'attack', target: me });
    sim.enqueue({ type: 'teamOrder', owner: ENEMY, team: team.id, intent: 'hold', x: 5, z: 5 });
    sim.step();
    for (const i of rest) expect(sim.units.order[i]).toBe(Order.Follow);
  });
});

describe('under fire', () => {
  it('soldiers get down, get behind something close by, and return fire', () => {
    // Rocks two tiles from the soldiers, on the enemy's side.
    const sim = openSim([[22, 29], [22, 31], [22, 33]]);
    const ids = [sim.spawnUnit(Rifleman, PLAYER, 20.5, 28.5), sim.spawnUnit(Rifleman, PLAYER, 20.5, 32.5)];
    const foes = [0, 1, 2].map((k) => sim.spawnUnit(Rifleman, ENEMY, 31.5, 28.5 + k * 2));
    sim.enqueue({ type: 'holdPosition', owner: ENEMY, ids: foes, on: true });
    for (const i of ids) sim.units.hp[i] = 400;
    let low = 0;
    let covered = 0;
    let flinch = 0;
    let ticks = 0;
    run(sim, 6, undefined, () => {
      for (const i of ids) {
        ticks++;
        if (sim.units.posture[i] !== Posture.Stand) low++;
        if (sim.tactics.cover.from(sim.units.x[i], sim.units.z[i], 31.5, 30.5) >= 0.7) covered++;
        if (sim.units.act[i] === Act.Flinch) flinch++;
      }
    });
    expect(low / ticks).toBeGreaterThan(0.5);
    expect(covered / ticks).toBeGreaterThan(0.4);
    expect(flinch).toBeGreaterThan(0);
    expect(foes.some((f) => sim.units.hp[f] < 100)).toBe(true);
  });

  it('stand up again and go back to their post when it is over', () => {
    const sim = openSim([[22, 30]]);
    const i = sim.spawnUnit(Rifleman, PLAYER, 20.5, 28.5);
    const foe = sim.spawnUnit(Rifleman, ENEMY, 30.5, 30.5);
    sim.units.hp[i] = 600; // long enough to see it through
    sim.units.hp[foe] = 600;
    let off = 0;
    run(sim, 5, undefined, () => (off = Math.max(off, Math.hypot(sim.units.x[i] - 20.5, sim.units.z[i] - 28.5))));
    expect(off).toBeGreaterThan(0.8);
    kill(sim, foe);
    run(sim, 24);
    expect(sim.units.posture[i]).toBe(Posture.Stand);
    expect(Math.hypot(sim.units.x[i] - 20.5, sim.units.z[i] - 28.5)).toBeLessThan(0.8);
  });

  it('low and behind something is harder to hit and steadier; not from up on a wall', () => {
    const sim = openSim([[21, 30]]);
    const i = sim.spawnUnit(Rifleman, PLAYER, 20.5, 30.5);
    const j = sim.spawnUnit(Rifleman, PLAYER, 20.5, 40.5);
    run(sim, 0.1);
    const t = sim.tactics;
    expect(t.exposure(j, 30.5, 40.5, false)).toBe(1);
    expect(t.exposure(i, 30.5, 30.5, false)).toBeLessThan(0.7);
    expect(t.exposure(i, 10.5, 30.5, false)).toBe(1); // nothing behind them
    sim.units.posture[j] = Posture.Kneel;
    const kneel = t.exposure(j, 30.5, 40.5, false);
    sim.units.posture[j] = Posture.Prone;
    const prone = t.exposure(j, 30.5, 40.5, false);
    expect(kneel).toBeLessThan(1);
    expect(prone).toBeLessThan(kneel);
    expect(t.exposure(j, 30.5, 40.5, true)).toBeGreaterThan(0.9);
    expect(t.aim(j)).toBeLessThan(t.aim(i));
  });

  it('soldiers lying down can still shoot over open ground', () => {
    const sim = openSim();
    const i = sim.spawnUnit(Gunner, PLAYER, 20.5, 30.5);
    const foe = sim.spawnUnit(Rifleman, ENEMY, 31.5, 30.5);
    sim.enqueue({ type: 'holdPosition', owner: ENEMY, ids: [foe], on: true });
    sim.units.hp[i] = sim.units.hp[foe] = 5000;
    run(sim, 4);
    expect(sim.units.posture[i]).toBe(Posture.Prone);
    const hp = sim.units.hp[foe];
    run(sim, 3);
    expect(sim.units.posture[i]).toBe(Posture.Prone);
    expect(sim.units.hp[foe]).toBeLessThan(hp);
  });

  it('nobody shoots through rock', () => {
    const wall: [number, number][] = Array.from({ length: 21 }, (_, k) => [26, 20 + k]);
    const sim = openSim(wall);
    const i = sim.spawnUnit(Rifleman, PLAYER, 24.5, 30.5);
    const foe = sim.spawnUnit(Rifleman, ENEMY, 29.5, 30.5);
    run(sim, 6);
    expect(sim.units.hp[i]).toBe(100);
    expect(sim.units.hp[foe]).toBe(100);
  });

  it('part of a stronger group keeps firing while the rest goes round the flank', () => {
    const sim = openSim();
    const ids = squad(sim, 7, 14.5, 28.5);
    ids.push(sim.spawnUnit(Gunner, PLAYER, 15.5, 32.5));
    const foes = [0, 1, 2].map((k) => sim.spawnUnit(Rifleman, ENEMY, 40.5, 28.5 + k * 1.5));
    for (const f of foes) sim.units.hp[f] = 100;
    for (const i of ids) sim.units.hp[i] = 600; // a fight that lasts
    sim.enqueue({ type: 'holdPosition', owner: ENEMY, ids: foes, on: true });
    sim.enqueue({ type: 'attackMove', owner: PLAYER, ids, x: 50.5, z: 30.5 });
    let flankers = 0;
    let firing = 0;
    let widest = 0;
    run(sim, 30, undefined, () => {
      for (const f of foes) if (sim.units.alive[f]) sim.units.hp[f] = 100;
      const go = ids.filter((i) => sim.tactics.leg[i] === Leg.Flank);
      flankers = Math.max(flankers, go.length);
      if (go.length) firing = Math.max(firing, ids.filter((i) => !go.includes(i) && sim.tick - sim.units.lastShot[i] < 20).length);
      for (const i of go) widest = Math.max(widest, Math.abs(sim.units.z[i] - 30));
    });
    expect(flankers).toBeGreaterThanOrEqual(2);
    expect(firing).toBeGreaterThanOrEqual(2);
    expect(widest).toBeGreaterThan(5);
  });

  it('badly outmatched, a squad pulls back; told to hold position, it does not', () => {
    const go = (hold: boolean): { back: number; strayed: number } => {
      const sim = openSim();
      const ids = squad(sim, 4, 30.5, 30.5);
      run(sim, 3);
      if (hold) sim.enqueue({ type: 'holdPosition', owner: PLAYER, ids, on: true });
      run(sim, 0.2);
      const at = ids.map((i) => [sim.units.x[i], sim.units.z[i]]);
      const foes = squad(sim, 16, 42.5, 28.5, ENEMY);
      sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: foes, x: 30.5, z: 30.5 });
      let back = 0;
      let strayed = 0;
      run(sim, 12, () => ids.every((i) => !sim.units.alive[i]), () => {
        ids.forEach((i, k) => {
          if (!sim.units.alive[i]) return;
          back = Math.max(back, at[k][0] - sim.units.x[i]);
          strayed = Math.max(strayed, Math.hypot(sim.units.x[i] - at[k][0], sim.units.z[i] - at[k][1]));
        });
      });
      return { back, strayed };
    };
    expect(go(false).back).toBeGreaterThan(3);
    expect(go(true).strayed).toBeLessThan(0.7);
  });

  it('hold fire is respected on the move and at the halt', () => {
    const sim = openSim();
    const ids = squad(sim, 4, 20.5, 30.5);
    sim.spawnUnit(Civilian, ENEMY, 30.5, 33.5);
    sim.enqueue({ type: 'stance', owner: PLAYER, ids, holdFire: true });
    move(sim, ids, 26.5, 30.5);
    let shots = 0;
    for (let k = 0; k < 10 * TICK_RATE; k++) {
      sim.step();
      for (const e of sim.drainEvents()) if (e.type === 'shot') shots++;
    }
    expect(shots).toBe(0);
    for (const i of ids) expect(sim.units.stance[i]).toBe(STANCE_HOLD_FIRE);
  });

  it('a plain move means get there, even past the enemy', () => {
    const sim = openSim();
    const ids = squad(sim, 6, 5.5, 30.5);
    for (const i of ids) sim.units.hp[i] = 3000;
    squad(sim, 3, 34.5, 20.5, ENEMY);
    move(sim, ids, 62.5, 31.5);
    expect(run(sim, 45, arrived(sim, ids))).toBeGreaterThan(0);
  });

  it('reloads are staggered: a team is never all empty at once', () => {
    const sim = openSim();
    const ids = squad(sim, 4, 20.5, 29.5);
    const foes = [0, 1].map((k) => sim.spawnUnit(Civilian, ENEMY, 30.5, 30 + k));
    for (const f of foes) sim.units.hp[f] = 1e6;
    let reloads = 0;
    let together = 0;
    run(sim, 60, undefined, () => {
      const n = ids.filter((i) => sim.units.reload[i] > 0).length;
      if (n) reloads++;
      together = Math.max(together, n);
    });
    expect(reloads).toBeGreaterThan(0);
    expect(together).toBeLessThan(ids.length);
  });
});

describe('state', () => {
  const hashes = (sim: Sim, sec: number): number[] => {
    const out: number[] = [];
    for (let k = 0; k < sec; k++) {
      run(sim, 1);
      out.push(sim.hash());
    }
    return out;
  };
  const reload = (sim: Sim): Sim => loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'sandbox', 7, 'normal'))) as SimSave).sim;
  const battle = (): { sim: Sim; ids: number[] } => {
    const { sim, playerBase } = createScenario('sandbox', 7, 'normal');
    const at = standable(sim, playerBase.x + 26, playerBase.z);
    const ids = Array.from({ length: 10 }, (_, k) => sim.spawnUnit(k % 4 === 3 ? Gunner : Rifleman, PLAYER, at.x + (k % 3) * 0.2, at.z + Math.floor(k / 3) * 0.15));
    const foe = standable(sim, at.x + 24, at.z + 2);
    for (let k = 0; k < 6; k++) sim.spawnUnit(Rifleman, ENEMY, foe.x + (k % 3) * 0.2, foe.z + Math.floor(k / 3) * 0.2);
    sim.enqueue({ type: 'attackMove', owner: PLAYER, ids, x: foe.x + 6, z: foe.z });
    return { sim, ids };
  };

  it('is deterministic', { timeout: 60_000 }, () => {
    expect(hashes(battle().sim, 25)).toEqual(hashes(battle().sim, 25));
  });

  it('a game saved in the middle of a bound or a fight carries on exactly as it would have', { timeout: 60_000 }, () => {
    const { sim, ids } = battle();
    const legs = new Set<number>();
    for (const sec of [3, 3, 4, 5]) {
      run(sim, sec);
      for (const i of ids) if (sim.units.alive[i]) legs.add(sim.tactics.leg[i]);
      const copy = reload(sim);
      expect(copy.hash()).toBe(sim.hash());
      expect([...copy.tactics.teams.values()]).toEqual([...sim.tactics.teams.values()]);
      expect(hashes(copy, 4)).toEqual(hashes(sim, 4));
    }
    expect(legs.size).toBeGreaterThan(1); // it really was in the middle of something
  });

  it('a save from before there were fireteams still loads and plays on', { timeout: 60_000 }, () => {
    const { sim } = battle();
    run(sim, 6);
    const save = JSON.parse(JSON.stringify(saveSim(sim, 'sandbox', 7, 'normal'))) as SimSave;
    const state = save.sim as Record<string, Record<string, unknown>>;
    expect(state.tactics).toBeTruthy();
    delete state.tactics;
    for (const k of ['posture', 'act', 'actTick']) {
      expect(state.units[k]).toBeTruthy();
      delete state.units[k];
    }
    const old = loadSim(save).sim;
    expect(old.tactics.teams.size).toBe(0);
    run(old, 20);
    expect(old.tactics.teams.size).toBeGreaterThan(0);
  });

  it('the hash notices tactical state', () => {
    const { sim } = battle();
    run(sim, 4);
    const h = sim.hash();
    const i = [...sim.tactics.teams.values()][0].leader;
    sim.tactics.gait[i] = sim.tactics.gait[i] === Gait.Run ? Gait.Walk : Gait.Run;
    expect(sim.hash()).not.toBe(h);
  });
});
