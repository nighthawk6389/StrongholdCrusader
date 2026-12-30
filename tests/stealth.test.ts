import { describe, expect, it } from 'vitest';
import { Alert } from '../src/sim/awareness';
import { TICK_RATE } from '../src/sim/clock';
import { GameMap, Tile, Block } from '../src/sim/map';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim, type SimEvent } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';
import { Order, Posture } from '../src/sim/units';

const S = Math.PI; // facing -z
const N = 0; // facing +z

function field(startSec = 400, w = 64, h = 64): Sim {
  const map = new GameMap(w, h, 1);
  map.tiles.fill(Tile.Sand);
  const sim = new Sim({ map, seed: 9, startSec });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}
const rock = (sim: Sim, x: number, z: number): void => {
  sim.map.tiles[sim.map.idx(x, z)] = Tile.Rock;
  sim.map.blocked[sim.map.idx(x, z)] = Block.Terrain;
  sim.map.version++;
};
function run(sim: Sim, sec: number, each?: () => void): SimEvent[] {
  const log: SimEvent[] = [];
  for (let t = 0; t < sec * TICK_RATE; t++) {
    sim.step();
    log.push(...sim.drainEvents());
    each?.();
  }
  return log;
}
const shotsBy = (log: SimEvent[], owner: number): number => log.filter((e) => e.type === 'shot' && e.owner === owner).length;
/** A guard who stays where they are and keeps looking one way. */
function guard(sim: Sim, x: number, z: number, face: number, scan = 0): number {
  const i = sim.spawnUnit(UnitKind.Rifleman, ENEMY, x, z, face);
  sim.awareness.post(i, { x, z, layer: 0, face, scan });
  return i;
}

describe('spotting special forces', () => {
  it('a light is not enough: somebody has to be looking', () => {
    const sim = field();
    sim.placeStructure('hq', ENEMY, 2, 50);
    sim.placeStructure('floodlight', ENEMY, 30, 22, S);
    sim.economy.allocatePower();
    const g = guard(sim, 30.5, 26.5, N); // looking the other way
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 17.5);
    run(sim, 6);
    expect(sim.vision.lightAt(30.5, 17.5)).toBeGreaterThan(0.5);
    expect(sim.vision.isSeen(ENEMY, op)).toBe(false);
    expect(sim.vision.suspicion(op)).toBe(0);
    // Turned round, the guard makes the operator out: not at once, but soon.
    sim.awareness.post(g, { x: 30.5, z: 26.5, layer: 0, face: S, scan: 0 });
    sim.units.heading[g] = S;
    run(sim, 0.3);
    expect(sim.vision.suspicion(op)).toBeGreaterThan(0);
    expect(sim.vision.isSeen(ENEMY, op)).toBe(false);
    run(sim, 2.5);
    expect(sim.vision.isSeen(ENEMY, op)).toBe(true);
  });

  it('a wall in between hides you, except from somebody on top of it', () => {
    const sim = field();
    sim.placeStructure('hq', ENEMY, 2, 50);
    sim.placeStructure('floodlight', ENEMY, 24, 20, Math.PI / 2);
    sim.economy.allocatePower();
    for (let x = 24; x < 38; x++) sim.placeStructure('wall', ENEMY, x, 23);
    guard(sim, 30.5, 27.5, S);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 19.5);
    sim.units.stance[op] = 1;
    run(sim, 4);
    expect(sim.vision.lightAt(30.5, 19.5)).toBeGreaterThan(0.3);
    expect(sim.vision.isSeen(ENEMY, op)).toBe(false);
    const up = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 30.5, 23.5, S);
    sim.units.layer[up] = 1;
    sim.awareness.post(up, { x: 30.5, z: 23.5, layer: 1, face: S, scan: 0 });
    run(sim, 3);
    expect(sim.vision.isSeen(ENEMY, op)).toBe(true);
  });

  it('a gun tower sees only where its gun points, and only with a crew', () => {
    const sim = field(100); // broad daylight
    const tower = sim.placeStructure('guntower', ENEMY, 30, 30, N)!;
    const behind = sim.spawnUnit(UnitKind.Operator, PLAYER, 31, 22);
    const ahead = sim.spawnUnit(UnitKind.Operator, PLAYER, 31, 40);
    for (const o of [behind, ahead]) sim.units.stance[o] = 1;
    run(sim, 3);
    expect(sim.vision.isSeen(ENEMY, ahead)).toBe(false);
    const crew = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 31, 31, N);
    sim.units.layer[crew] = 1;
    sim.awareness.post(crew, { x: 31, z: 31, layer: 1, face: N, scan: 0 });
    tower.aim = N;
    let seenBehind = false;
    run(sim, 1.6, () => (seenBehind ||= sim.vision.isSeen(ENEMY, behind)));
    expect(sim.vision.isSeen(ENEMY, ahead)).toBe(true);
    expect(seenBehind).toBe(false);
  });

  it('a glimpse fades; lying low helps; ordinary soldiers are spotted as before', () => {
    const time = (posture: number): number => {
      const sim = field(100);
      guard(sim, 30.5, 30.5, S);
      const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 20.5);
      sim.units.order[op] = Order.Control;
      sim.units.posture[op] = posture;
      for (let t = 0; t < 200; t++) {
        sim.step();
        if (sim.vision.isSeen(ENEMY, op)) return t;
      }
      return 999;
    };
    const [up, down] = [time(Posture.Stand), time(Posture.Prone)];
    expect(up).toBeLessThan(70);
    expect(down).toBeGreaterThan(up);

    const sim = field(100);
    const g = guard(sim, 30.5, 30.5, S);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 18.5);
    run(sim, 0.5);
    expect(sim.vision.suspicion(op)).toBeGreaterThan(0.1);
    sim.units.x[op] = 60;
    sim.units.z[op] = 60;
    run(sim, 6);
    expect(sim.vision.suspicion(op)).toBe(0);
    expect(sim.awareness.level[g]).toBe(Alert.Calm);

    const day = field(100);
    guard(day, 30.5, 30.5, S);
    const rifle = day.spawnUnit(UnitKind.Rifleman, PLAYER, 30.5, 50.5); // behind the guard
    run(day, 0.5);
    expect(day.vision.isSeen(ENEMY, rifle)).toBe(true);
  });
});

describe('coming too close', () => {
  type How = 'run' | 'walk' | 'creep';
  /** Come at a guard from `from` (0 = in front, PI = behind) until they're seen: how far off that was (0 = never). */
  function approach(from: number, how: How, startSec = 400): number {
    const sim = field(startSec);
    guard(sim, 32.5, 32.5, N);
    const [dx, dz] = [Math.sin(from), Math.cos(from)];
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 32.5 + dx * 14, 32.5 + dz * 14);
    const u = sim.units;
    const far = (): number => Math.hypot(u.x[op] - 32.5, u.z[op] - 32.5);
    const push = how === 'walk' ? 0.45 : 1;
    while (far() > 1.2) {
      sim.enqueue({ type: 'control', owner: PLAYER, id: op, mx: -dx * push, mz: -dz * push, yaw: from + S, fire: false, aim: false, crouch: how === 'creep' });
      sim.step();
      if (sim.vision.isSeen(ENEMY, op)) return far();
    }
    return 0;
  }
  /** Stay put this far off for a few seconds: seen? */
  function stay(from: number, d: number, sec = 5): boolean {
    const sim = field();
    guard(sim, 32.5, 32.5, N);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 32.5 + Math.sin(from) * d, 32.5 + Math.cos(from) * d);
    let seen = false;
    run(sim, sec, () => (seen ||= sim.vision.isSeen(ENEMY, op)));
    return seen;
  }

  it('gives you away from any side, the more so the faster you move', () => {
    for (const from of [S, S / 2]) {
      const [fast, slow, low] = [approach(from, 'run'), approach(from, 'walk'), approach(from, 'creep')];
      expect(fast).toBeGreaterThan(3.3);
      expect(slow).toBeGreaterThan(2.5);
      expect(slow).toBeLessThan(fast);
      // Creeping, you can still get right up behind somebody.
      expect(low).toBeLessThan(1.8);
    }
  });

  it('even in the dark and standing still', () => {
    expect(stay(0, 4)).toBe(true); // right in front
    expect(stay(S, 1.8)).toBe(true); // breathing down his neck
    expect(stay(S, 4)).toBe(false);
    expect(stay(0, 9)).toBe(false);
    // On the move you're made out from further off than that.
    expect(approach(0, 'run')).toBeGreaterThan(6);
    expect(approach(0, 'creep')).toBeLessThan(5);
  });

  it('is caught out of the corner of an eye by day, but not behind their back', () => {
    expect(approach(S / 2, 'walk', 100)).toBeGreaterThan(7);
    expect(approach(S, 'walk', 100)).toBeLessThan(4);
  });

  it("isn't noticed as far through a wall, nor by a camera behind its back", () => {
    const sim = field();
    for (let x = 24; x < 42; x++) sim.placeStructure('wall', ENEMY, x, 34);
    guard(sim, 32.5, 32.5, S);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 32.5, 35.7);
    const u = sim.units;
    let way = 1;
    let seen = false;
    run(sim, 6, () => {
      if (Math.abs(u.x[op] - 32.5) > 2) way = u.x[op] > 32.5 ? -1 : 1;
      sim.enqueue({ type: 'control', owner: PLAYER, id: op, mx: way * 0.45, mz: 0, yaw: N, fire: false, aim: false });
      seen ||= sim.vision.isSeen(ENEMY, op);
    });
    expect(seen).toBe(false);

    const cam = field();
    cam.placeStructure('hq', ENEMY, 2, 50);
    cam.placeStructure('generator', ENEMY, 8, 50);
    cam.placeStructure('camera', ENEMY, 32, 32, N);
    cam.economy.allocatePower();
    const by = cam.spawnUnit(UnitKind.Operator, PLAYER, 32.5, 30.5);
    run(cam, 3);
    expect(cam.vision.suspicion(by)).toBe(0);
  });

  it('so your squad goes at a crouch when you do, or when the enemy is near', () => {
    const sim = field();
    const u = sim.units;
    const [a, b] = [0, 1].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5 + k * 2, 10.5));
    const go = (sec: number, crouch: boolean): void => {
      run(sim, sec, () => sim.enqueue({ type: 'control', owner: PLAYER, id: a, mx: 0, mz: 1, yaw: N, fire: false, aim: false, crouch }));
    };
    sim.enqueue({ type: 'follow', owner: PLAYER, ids: [b], leader: a });
    go(2, false);
    expect(u.posture[b]).toBe(Posture.Stand);
    go(2, true);
    expect(u.posture[b]).toBe(Posture.Kneel);
    // Sent on their own, past a guard.
    const lone = field();
    guard(lone, 32.5, 40.5, N);
    const op = lone.spawnUnit(UnitKind.Operator, PLAYER, 20.5, 33.5);
    lone.enqueue({ type: 'move', owner: PLAYER, ids: [op], x: 44.5, z: 33.5 });
    let low = 0;
    let seen = false;
    run(lone, 14, () => {
      if (lone.units.posture[op] === Posture.Kneel) low++;
      seen ||= lone.vision.isSeen(ENEMY, op);
    });
    expect(low).toBeGreaterThan(80);
    expect(seen).toBe(false);
  });
});

describe('men dropping without a sound', () => {
  /** A shooter to the north in the dark, and four guards who can all see each other but have their backs to the shooter. */
  function yard(): { sim: Sim; op: number; men: number[] } {
    const sim = field();
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 32.5, 14.5, N);
    sim.units.stance[op] = 1;
    const men = [guard(sim, 30.5, 32.5, N), guard(sim, 34.5, 32.5, N), guard(sim, 31.5, 38.5, S), guard(sim, 33.5, 38.5, S)];
    run(sim, 1);
    return { sim, op, men };
  }
  const flares = (log: SimEvent[]) => log.filter((e): e is Extract<SimEvent, { type: 'flare' }> => e.type === 'flare' && e.owner === ENEMY);

  it('one is a mystery; after the second they put a flare up over whoever it was, and stay on their toes', () => {
    const { sim, op, men } = yard();
    sim.combat.damageUnit(men[0], 1e6, op);
    expect(flares(run(sim, 5))).toHaveLength(0);
    sim.combat.damageUnit(men[1], 1e6, op);
    const [f] = flares(run(sim, 5));
    expect(f).toBeDefined();
    expect(Math.hypot(f.x - 32.5, f.z - 14.5)).toBeLessThan(8);
    sim.units.x[op] = sim.units.px[op] = 4.5;
    sim.units.z[op] = sim.units.pz[op] = 4.5;
    run(sim, 150);
    for (const i of men.slice(2)) expect(sim.awareness.level[i]).toBeGreaterThanOrEqual(Alert.Wary);
  });

  it('several at the same moment are one surprise, not many', () => {
    const { sim, op, men } = yard();
    for (const i of men.slice(0, 3)) sim.combat.damageUnit(i, 1e6, op);
    expect(sim.awareness.picked.get(ENEMY)?.n).toBe(1);
    expect(flares(run(sim, 4))).toHaveLength(0);
  });

  it('somebody nobody was looking at tells them nothing', () => {
    const { sim, op } = yard();
    const lone = [guard(sim, 50.5, 14.5, S), guard(sim, 56.5, 20.5, N)];
    run(sim, 1);
    for (const i of lone) {
      sim.combat.damageUnit(i, 1e6, op);
      run(sim, 3);
    }
    expect(sim.awareness.picked.size).toBe(0);
  });
});

describe('special forces hold their fire', () => {
  function team(): { sim: Sim; ops: number[]; foes: number[] } {
    const sim = field();
    const ops = [0, 1, 2].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 29.5 + k * 1.5, 20.5, N));
    const foes = [0, 1, 2].map((k) => guard(sim, 28.5 + k * 2, 30.5, N)); // backs turned
    return { sim, ops, foes };
  }

  it('until the player shoots; then everyone drops a man', () => {
    const { sim, ops, foes } = team();
    sim.enqueue({ type: 'follow', owner: PLAYER, ids: ops.slice(1), leader: ops[0] });
    sim.enqueue({ type: 'control', owner: PLAYER, id: ops[0], mx: 0, mz: 0, yaw: N, fire: false, aim: true });
    expect(shotsBy(run(sim, 6), PLAYER)).toBe(0);
    expect(sim.vision.isSeen(PLAYER, foes[1])).toBe(true);
    const u = sim.units;
    const yaw = Math.atan2(u.x[foes[0]] - u.x[ops[0]], u.z[foes[0]] - u.z[ops[0]]);
    sim.enqueue({ type: 'control', owner: PLAYER, id: ops[0], mx: 0, mz: 0, yaw, fire: true, aim: true });
    const log = run(sim, 3);
    expect(new Set(log.flatMap((e) => (e.type === 'shot' && e.owner === PLAYER ? [e.unit] : []))).size).toBe(3);
    expect(foes.filter((f) => u.alive[f]).length).toBe(0);
  });

  it('until they are shot at, or seen', () => {
    const shot = team();
    run(shot.sim, 2);
    shot.sim.combat.damageUnit(shot.ops[1], 5, shot.foes[0]);
    expect(shotsBy(run(shot.sim, 2), PLAYER)).toBeGreaterThan(0);

    const seen = team();
    expect(shotsBy(run(seen.sim, 3), PLAYER)).toBe(0);
    seen.sim.awareness.post(seen.foes[1], { x: 30.5, z: 30.5, layer: 0, face: S, scan: 0 });
    seen.sim.vision.addFlare(30, 22, ENEMY);
    expect(shotsBy(run(seen.sim, 6), PLAYER)).toBeGreaterThan(0);
  });

  it('but not when ordered to attack', () => {
    const { sim, ops, foes } = team();
    sim.enqueue({ type: 'attack', owner: PLAYER, ids: ops, target: foes[0] });
    expect(shotsBy(run(sim, 3), PLAYER)).toBeGreaterThan(0);
  });
});

describe('soldiers react to being shot at', () => {
  function camp(): { sim: Sim; guards: number[]; sniper: number } {
    const sim = field();
    for (const [x, z] of [[26, 29], [30, 28], [34, 29], [38, 31], [28, 33], [24, 31], [31, 24], [35, 20], [27, 19]]) rock(sim, x, z);
    const guards = [0, 1, 2, 3, 4, 5].map((k) => guard(sim, 26.5 + (k % 3) * 4, 31.5 + Math.floor(k / 3) * 2, N, 0.5));
    const sniper = sim.spawnUnit(UnitKind.Marksman, PLAYER, 32.5, 12.5, N);
    sim.units.stance[sniper] = 1;
    return { sim, guards, sniper };
  }

  it('everyone nearby is on the alert within a moment, takes cover, and some go looking', () => {
    const { sim, guards, sniper } = camp();
    run(sim, 2);
    const u = sim.units;
    sim.combat.damageUnit(guards[1], 20, sniper);
    sim.awareness.shot(sniper, PLAYER, 32.5, 12.5, false);
    u.x[sniper] = 60; // gone by the time they come
    u.z[sniper] = 60;
    run(sim, 1.5);
    for (const g of guards) expect(sim.awareness.level[g]).toBe(Alert.Alarmed);
    run(sim, 1);
    expect(guards.filter((g) => u.posture[g] !== Posture.Stand || u.vx[g] !== 0 || u.vz[g] !== 0).length).toBeGreaterThanOrEqual(5);
    // Half of them close in on where the shot came from; the others stay behind to cover them.
    let nearest = 99;
    let sent = 0;
    const log = run(sim, 25, () => {
      sent = Math.max(sent, ...[...sim.awareness.parties.values()].map((p) => p.sent.length), 0);
      for (const g of guards) nearest = Math.min(nearest, Math.hypot(u.x[g] - 32.5, u.z[g] - 12.5));
    });
    expect(sent).toBe(4);
    expect(nearest).toBeLessThan(8);
    expect(log.some((e) => e.type === 'bark')).toBe(true);
    // Nothing there: back to their posts.
    run(sim, 50);
    expect(sim.awareness.parties.size).toBe(0);
    for (const g of guards) expect(u.order[g]).toBe(Order.Idle);
    expect(guards.filter((g, k) => Math.hypot(u.x[g] - (26.5 + (k % 3) * 4), u.z[g] - (31.5 + Math.floor(k / 3) * 2)) < 1.5).length).toBe(6);
  });

  it('a silent kill goes unnoticed until somebody looks at the body', () => {
    const { sim, guards } = camp();
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 45.5, 45.5);
    run(sim, 1);
    const loner = guard(sim, 50.5, 50.5, S);
    sim.combat.damageUnit(loner, 1e4, op);
    run(sim, 5);
    for (const g of guards) expect(sim.awareness.level[g]).toBe(Alert.Calm);
    const finder = guard(sim, 50.5, 54.2, S);
    run(sim, 3);
    expect(sim.awareness.level[finder]).toBe(Alert.Alarmed);
  });

  it("the player's own soldiers take cover but wait for orders", () => {
    const sim = field(100);
    const mine = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20.5 + k, 20.5));
    const far = sim.spawnUnit(UnitKind.Marksman, ENEMY, 21.5, 44.5);
    sim.units.stance[far] = 1;
    run(sim, 1);
    sim.combat.damageUnit(mine[0], 5, far);
    run(sim, 20);
    expect(sim.awareness.parties.size).toBe(0);
    for (const i of mine) expect(Math.hypot(sim.units.x[i] - 21.5, sim.units.z[i] - 20.5)).toBeLessThan(8);
  });

  it('is saved and restored exactly', () => {
    const { sim } = createScenario('mission', 1, 'normal', { mission: 'blackout' });
    for (let t = 0; t < 40; t++) sim.step();
    const foe = sim.units.owner.findIndex((o, i) => o === ENEMY && sim.units.alive[i] === 1 && sim.units.kind[i] === UnitKind.Rifleman);
    sim.combat.damageUnit(foe, 5, sim.mission!.group('operators')[0]);
    for (let t = 0; t < 100; t++) sim.step();
    expect(sim.awareness.parties.size).toBeGreaterThan(0);
    sim.drainEvents();
    const copy = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'normal', { mission: 'blackout' })))).sim;
    expect(copy.hash()).toBe(sim.hash());
    for (let t = 0; t < 400; t++) {
      sim.step();
      copy.step();
    }
    expect(copy.hash()).toBe(sim.hash());
  });
});
