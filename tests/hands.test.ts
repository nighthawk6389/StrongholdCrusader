import { describe, expect, it } from 'vitest';
import type { Difficulty } from '../src/sim/ai';
import { Alert } from '../src/sim/awareness';
import { TICK_RATE } from '../src/sim/clock';
import { Block, GameMap, Tile } from '../src/sim/map';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim, type Command, type SimEvent } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';
import { Order } from '../src/sim/units';
import { WITS } from '../src/sim/vision';

const S = Math.PI; // facing -z
const N = 0; // facing +z

function field(level: Difficulty = 'normal', startSec = 400): Sim {
  const map = new GameMap(64, 64, 1);
  map.tiles.fill(Tile.Sand);
  const sim = new Sim({ map, seed: 9, startSec });
  sim.vision.wits = { ...WITS[level] };
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}
const rock = (sim: Sim, x: number, z: number): void => {
  sim.map.tiles[sim.map.idx(x, z)] = Tile.Rock;
  sim.map.blocked[sim.map.idx(x, z)] = Block.Terrain;
  sim.map.version++;
};
function guard(sim: Sim, x: number, z: number, face: number, scan = 0): number {
  const i = sim.spawnUnit(UnitKind.Rifleman, ENEMY, x, z, face);
  sim.awareness.post(i, { x, z, layer: 0, face, scan });
  return i;
}
type Hold = Partial<Extract<Command, { type: 'control' }>>;
function step(sim: Sim, id: number, c: Hold = {}): SimEvent[] {
  sim.enqueue({ type: 'control', id, owner: PLAYER, mx: 0, mz: 0, yaw: sim.units.heading[id], fire: false, aim: false, crouch: true, ...c });
  sim.step();
  return sim.drainEvents();
}
function run(sim: Sim, id: number, sec: number, c: Hold | (() => Hold) = {}): SimEvent[] {
  const log: SimEvent[] = [];
  for (let t = 0; t < sec * TICK_RATE; t++) log.push(...step(sim, id, typeof c === 'function' ? c() : c));
  return log;
}
/** Creep up behind them until there's something to take hold of. */
function sneakUp(sim: Sim, op: number, g: number, sec = 30): boolean {
  const u = sim.units;
  for (let t = 0; t < sec * TICK_RATE; t++) {
    if (sim.hands.victim(op) === g) return true;
    if (!u.alive[g] || sim.awareness.level[g] === Alert.Alarmed) return false;
    const [dx, dz] = [u.x[g] - Math.sin(u.heading[g]) * 0.8 - u.x[op], u.z[g] - Math.cos(u.heading[g]) * 0.8 - u.z[op]];
    const d = Math.hypot(dx, dz) || 1;
    const k = Math.min(1, d);
    step(sim, op, { mx: (dx / d) * k, mz: (dz / d) * k, yaw: Math.atan2(u.x[g] - u.x[op], u.z[g] - u.z[op]) });
  }
  return false;
}
const saw = (log: SimEvent[], what: string): boolean => log.some((e) => e.type === 'hands' && e.what === what);

describe('taking a guard down from behind', () => {
  for (const level of ['easy', 'normal', 'hard'] as const) {
    it(`works on somebody standing guard, and on somebody walking their rounds (${level})`, () => {
      for (const walking of [false, true]) {
        const sim = field(level);
        const u = sim.units;
        const g = guard(sim, 30.5, 26.5, N);
        if (walking) sim.awareness.post(g, { x: 30.5, z: 26.5, layer: 0, face: N, scan: 0, beat: { x: 30.5, z: 44.5 } });
        const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 21.5, N);
        expect(sneakUp(sim, op, g), `${level} ${walking}`).toBe(true);
        expect(sim.offer(op)).toBe('Take them down');
        const log = step(sim, op, { use: true });
        expect(saw(log, 'grab')).toBe(true);
        expect(sim.hands.progress(op)).not.toBeNull();
        const at = [u.x[g], u.z[g]];
        log.push(...run(sim, op, 1.3));
        expect(u.alive[g]).toBe(0);
        expect(saw(log, 'down')).toBe(true);
        const death = log.find((e) => e.type === 'death');
        expect(death && death.type === 'death' && death.body).toBe(sim.awareness.bodies[0].id);
        expect(Math.hypot(sim.awareness.bodies[0].x - at[0], sim.awareness.bodies[0].z - at[1])).toBeLessThan(0.3);
      }
    });
  }

  it("isn't offered from the front, against somebody on the alert, or against a commander", () => {
    const sim = field('normal', 400);
    const g = guard(sim, 30.5, 26.5, N);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 27.4, S);
    expect(sim.hands.victim(op)).toBe(-1);
    sim.units.x[op] = 30.5;
    sim.units.z[op] = 25.6;
    sim.units.heading[op] = N;
    expect(sim.hands.victim(op)).toBe(g);
    sim.awareness.alarm(g, 30.5, 34.5);
    run(sim, op, 0.2, { yaw: N });
    expect(sim.hands.victim(op)).toBe(-1);
    const c = sim.spawnUnit(UnitKind.Commander, ENEMY, 40.5, 26.5, N);
    sim.units.x[op] = 40.5;
    sim.units.z[op] = 25.6;
    expect(sim.hands.victim(op)).toBe(-1);
    expect(sim.units.alive[c]).toBe(1);
  });

  it('goes unnoticed by those who look away, but not by somebody watching', () => {
    for (const watching of [false, true]) {
      const sim = field();
      const g = guard(sim, 30.5, 26.5, N);
      const other = guard(sim, 30.5, 34.5, watching ? S : N);
      const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 25.7, N);
      step(sim, op, { use: true });
      run(sim, op, 1.6);
      expect(sim.units.alive[g]).toBe(0);
      expect(sim.awareness.level[other] === Alert.Alarmed, String(watching)).toBe(watching);
    }
  });

  it('comes loose, and raises the roof, when you are hit', () => {
    const sim = field();
    const g = guard(sim, 30.5, 26.5, N);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 25.7, N);
    step(sim, op, { use: true });
    run(sim, op, 0.4);
    sim.combat.damageUnit(op, 10, -1);
    const log = run(sim, op, 0.2);
    expect(sim.units.alive[g]).toBe(1);
    expect(sim.hands.busy(op) || sim.hands.busy(g)).toBe(false);
    expect(sim.awareness.level[g]).toBe(Alert.Alarmed);
    void log;
  });
});

describe('moving a body', () => {
  it('drags it along, slowly, and leaves it where you say', () => {
    const sim = field();
    const u = sim.units;
    const g = guard(sim, 30.5, 26.5, N);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 25.7, N);
    sim.combat.damageUnit(g, 1e6, op, true, true);
    expect(sim.offer(op)).toBeNull(); // still falling
    run(sim, op, 1.6);
    expect(sim.offer(op)).toBe('Drag the body away');
    step(sim, op, { use: true });
    expect(sim.hands.drag[op]).toBe(sim.awareness.bodies[0].id);
    const x = u.x[op];
    run(sim, op, 4, { mx: 1, mz: 0, yaw: Math.PI / 2, crouch: false });
    const went = u.x[op] - x;
    expect(went).toBeGreaterThan(4);
    expect(went).toBeLessThan(7);
    const b = sim.awareness.bodies[0];
    expect(Math.hypot(b.x - u.x[op], b.z - u.z[op])).toBeLessThan(1.2);
    expect(sim.offer(op)).toMatch(/^Leave them here/);
    step(sim, op, { use: true });
    expect(sim.hands.drag[op]).toBe(0);
    const left = b.x;
    run(sim, op, 1, { mx: 1, mz: 0 });
    expect(b.x).toBe(left);
  });

  it('is dropped to shoot, and by whoever lets go of the soldier', () => {
    for (const how of ['fire', 'release'] as const) {
      const sim = field();
      const g = guard(sim, 30.5, 26.5, N);
      const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 25.7, N);
      sim.combat.damageUnit(g, 1e6, op, true, true);
      run(sim, op, 1.6);
      step(sim, op, { use: true });
      expect(sim.hands.drag[op]).toBeGreaterThan(0);
      if (how === 'fire') step(sim, op, { fire: true });
      else {
        sim.enqueue({ type: 'release', id: op, owner: PLAYER });
        sim.step();
      }
      expect(sim.hands.drag[op]).toBe(0);
      expect(sim.awareness.bodies[0].by).toBe(0);
    }
  });

  it('out in the open it is found; tucked in between rocks in the dark it is not', () => {
    for (const hide of [false, true]) {
      const sim = field('normal', 400); // night
      const u = sim.units;
      for (const [x, z] of [[21, 25], [21, 26], [21, 27], [22, 27], [23, 27], [22, 25], [23, 25]]) rock(sim, x, z);
      const g = guard(sim, 30.5, 26.5, N);
      const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 25.7, N);
      sim.combat.damageUnit(g, 1e6, op, true, true);
      const b = sim.awareness.bodies[0];
      if (hide) {
        b.x = 22.4;
        b.z = 26.5;
        expect(sim.awareness.wellHidden(b)).toBe(true);
      } else expect(sim.awareness.wellHidden(b)).toBe(false);
      u.x[op] = u.px[op] = 5;
      u.z[op] = u.pz[op] = 5;
      const mate = guard(sim, b.x, b.z + 3.6, S, 0.5);
      run(sim, op, 5);
      expect(sim.awareness.level[mate] > Alert.Calm || sim.awareness.found.size > 0, String(hide)).toBe(!hide);
    }
  });
});

describe('throwing a stone', () => {
  it('draws the nearest guard over for a look, and then they go back', () => {
    const sim = field();
    const u = sim.units;
    const near = guard(sim, 30.5, 30.5, N);
    const far = guard(sim, 38.5, 34.5, N);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 20.5, 22.5, N);
    const yaw = Math.atan2(28.5 - 20.5, 24.5 - 22.5);
    const log = step(sim, op, { toss: true, yaw, pitch: -0.13 });
    const s = log.find((e) => e.type === 'stone');
    if (s?.type !== 'stone') throw new Error('no stone');
    expect(Math.hypot(s.toX - 20.5, s.toZ - 22.5)).toBeGreaterThan(5);
    expect(step(sim, op, { toss: true, yaw }).some((e) => e.type === 'stone')).toBe(false); // not at once again
    let closest = 99;
    let moved = 0;
    const more = run(sim, op, 14, () => {
      closest = Math.min(closest, Math.hypot(u.x[near] - s.toX, u.z[near] - s.toZ));
      moved = Math.max(moved, Math.hypot(u.x[far] - 38.5, u.z[far] - 34.5));
      return {};
    });
    expect(saw(more, 'clink')).toBe(true);
    expect(closest).toBeLessThan(2);
    expect(moved).toBeLessThan(0.5);
    run(sim, op, 16);
    expect(Math.hypot(u.x[near] - 30.5, u.z[near] - 30.5)).toBeLessThan(1.5);
    expect(sim.awareness.level[near]).toBeLessThan(Alert.Alarmed);
  });

  it('a patrol goes back to its rounds afterwards', () => {
    const sim = field();
    const u = sim.units;
    const g = guard(sim, 30.5, 26.5, N);
    sim.awareness.post(g, { x: 30.5, z: 26.5, layer: 0, face: N, scan: 0, beat: { x: 30.5, z: 40.5 } });
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 5.5, 5.5, N);
    run(sim, op, 3);
    expect(u.order[g]).toBe(Order.Patrol);
    sim.awareness.lure(PLAYER, 25.5, 30.5, 9);
    run(sim, op, 2.5);
    expect(u.order[g]).toBe(Order.Move);
    run(sim, op, 25);
    expect(u.order[g]).toBe(Order.Patrol);
  });

  it('they only fall for it so often: once on hard, three times on easy', () => {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const sim = field(level);
      const g = guard(sim, 30.5, 26.5, N);
      const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 5.5, 5.5, N);
      let n = 0;
      while (sim.awareness.level[g] !== Alert.Alarmed && n < 9) {
        n++;
        sim.awareness.lure(PLAYER, 28.5, 22.5, 9);
        run(sim, op, 15);
        if (sim.awareness.level[g] === Alert.Alarmed) break;
      }
      expect(n, level).toBe(WITS[level].patience + 1);
    }
  });
});

describe('difficulty', () => {
  it('sets how sharp the guards are', () => {
    const time = (level: Difficulty): number => {
      const sim = field(level, 200); // broad daylight
      guard(sim, 30.5, 26.5, S);
      const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 14.5, N);
      let t = 0;
      while (!sim.vision.isSeen(ENEMY, op) && t++ < 60 * TICK_RATE) step(sim, op);
      return t / TICK_RATE;
    };
    const [easy, normal, hard] = [time('easy'), time('normal'), time('hard')];
    expect(easy).toBeGreaterThan(normal);
    expect(normal).toBeGreaterThan(hard);
    const crew = (level: Difficulty): number => {
      const { sim } = createScenario('mission', 1, level, { mission: 'blackout' });
      let n = 0;
      for (let i = 0; i < sim.units.count; i++) if (sim.units.alive[i] && sim.units.owner[i] === ENEMY) n++;
      return n;
    };
    expect(crew('easy')).toBeLessThan(crew('normal'));
    expect(crew('normal')).toBeLessThan(crew('hard'));
  });
});

it('grabs, drags, stones and checks are saved and restored exactly', () => {
  const { sim } = createScenario('mission', 1, 'hard', { mission: 'blackout' });
  const u = sim.units;
  const free = (i: number): boolean => u.alive[i] === 1 && u.order[i] !== Order.Control;
  const ops = [...Array(u.count).keys()].filter((i) => free(i) && u.owner[i] === PLAYER && u.kind[i] === UnitKind.Operator);
  const foes = [...Array(u.count).keys()].filter((i) => free(i) && u.owner[i] === ENEMY && u.layer[i] === 0 && sim.tactics.eligible(i));
  const [op, op2] = ops;
  // Somebody with room behind them.
  const g = foes.find((i) => {
    u.x[op] = u.px[op] = u.x[i] - Math.sin(u.heading[i]) * 0.8;
    u.z[op] = u.pz[op] = u.z[i] - Math.cos(u.heading[i]) * 0.8;
    u.heading[op] = u.heading[i];
    return sim.map.walkableAt(u.x[op], u.z[op], 0, PLAYER) && sim.hands.victim(op) === i;
  })!;
  const h = foes.find((i) => i !== g)!;
  sim.combat.damageUnit(h, 1e6, op2, true, true);
  const b = sim.awareness.bodies[0];
  b.x = u.x[op2] + 0.3;
  b.z = u.z[op2];
  b.at -= 2 * TICK_RATE;
  step(sim, op2, { yaw: Math.PI / 2 });
  step(sim, op2, { use: true, yaw: Math.PI / 2 });
  u.x[op] = u.px[op] = u.x[g] - Math.sin(u.heading[g]) * 0.8;
  u.z[op] = u.pz[op] = u.z[g] - Math.cos(u.heading[g]) * 0.8;
  u.heading[op] = u.heading[g];
  step(sim, op, { use: true });
  sim.awareness.lure(PLAYER, u.x[op] + 3, u.z[op], 9);
  expect(sim.hands.busy(op)).toBe(true);
  expect(sim.hands.drag[op2]).toBeGreaterThan(0);
  const copy = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'hard', { mission: 'blackout' })))).sim;
  expect(copy.hash()).toBe(sim.hash());
  for (let t = 0; t < 200; t++) {
    sim.step();
    copy.step();
  }
  expect(copy.hash()).toBe(sim.hash());
});
