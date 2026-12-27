import { describe, expect, it } from 'vitest';
import { phaseStartSec } from '../src/sim/clock';
import { GameMap, Tile } from '../src/sim/map';
import { createScenario } from '../src/sim/scenario';
import { Sim } from '../src/sim/sim';
import type { Structure } from '../src/sim/structures';
import { UnitKind } from '../src/sim/unitTypes';
import { Order } from '../src/sim/units';

const PLAYER = 1;
const ENEMY = 2;

function open(startSec = 100): Sim {
  const map = new GameMap(60, 60, 1);
  map.tiles.fill(Tile.Sand);
  return new Sim({ map, seed: 5, startSec });
}

/** A walled yard with a gate to the west and an HQ in the middle. */
function yard(sim: Sim, owner: number, cx = 40, cz = 30, r = 7): Structure {
  sim.placeStructure('hq', owner, cx - 2, cz - 2);
  for (let k = -r; k <= r; k++) {
    for (const [x, z] of [[cx + k, cz - r], [cx + k, cz + r], [cx + r, cz + k]]) if (!sim.structureAt(x, z)) sim.placeStructure('wall', owner, x, z);
    if (Math.abs(k) > 1 && !sim.structureAt(cx - r, cz + k)) sim.placeStructure('wall', owner, cx - r, cz + k);
  }
  return sim.placeStructure('gate', owner, cx - r, cz - 1, Math.PI / 2)!;
}

function until(sim: Sim, max: number, done: () => boolean): number {
  for (let n = 0; n < max * 20; n++) {
    sim.step();
    sim.drainEvents();
    if (done()) return n / 20;
  }
  return Infinity;
}

describe('opening a gate from the inside', () => {
  it('an operator goes over the wall, opens it, and everybody else walks in', () => {
    const sim = open();
    const gate = yard(sim, ENEMY);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 22, 26);
    const men = Array.from({ length: 6 }, (_, k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 18, 26 + k));
    const inside = (i: number): boolean => sim.units.x[i] > 34;
    // Shut: nobody without a rope gets in.
    sim.enqueue({ type: 'move', owner: PLAYER, ids: men, x: 36.5, z: 33.5 });
    until(sim, 25, () => false);
    expect(men.some(inside)).toBe(false);
    sim.enqueue({ type: 'useDevice', owner: PLAYER, ids: [op, ...men], id: gate.id });
    expect(until(sim, 60, () => sim.devices.gates.has(gate.id))).toBeLessThan(60);
    expect(inside(op)).toBe(true);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: men, x: 36.5, z: 33.5 });
    expect(until(sim, 40, () => men.every(inside))).toBeLessThan(40);
  });

  it('works from the ground inside only, and not for the people outside', () => {
    const sim = open();
    const gate = yard(sim, ENEMY);
    const out = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 32.3, 30.5, Math.PI / 2);
    const top = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 33.5, 30.5, Math.PI / 2);
    sim.units.layer[top] = 1;
    const within = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 34.6, 30.5, -Math.PI / 2);
    expect(sim.devices.offer(out)).toBeNull();
    expect(sim.devices.offer(top)).toBeNull();
    expect(sim.devices.offer(within)).toBe('Open the gate');
    sim.devices.openGate(gate);
    expect(sim.devices.offer(within)).toBeNull();
  });

  it('rounds go through an open gate but not a shut one', () => {
    for (const isOpen of [false, true]) {
      const sim = open();
      const gate = yard(sim, ENEMY);
      if (isOpen) sim.devices.openGate(gate);
      const foe = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 36.5, 30.5);
      const hit = sim.combat.fireFrom(-1, PLAYER, 28, 30.5, 1.2, false, Math.PI / 2, 20, 10, true, 0);
      expect(hit === foe, `open ${isOpen}`).toBe(isOpen);
    }
  });

  it('its own people go and shut it again, once nobody hostile is near', () => {
    const sim = open();
    const gate = yard(sim, ENEMY);
    sim.spawnUnit(UnitKind.Rifleman, ENEMY, 44.5, 35.5);
    sim.devices.openGate(gate);
    expect(sim.map.walkable(33, 30, 0, PLAYER)).toBe(true);
    const t = until(sim, 60, () => !sim.devices.gates.has(gate.id));
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThan(40);
    expect(sim.map.walkable(33, 30, 0, PLAYER)).toBe(false);
    expect(sim.map.walkable(33, 30, 0, ENEMY)).toBe(true);
  });

  it('a soldier of yours with nothing to do shuts yours, and leaves it alone while they are at it', () => {
    const sim = open();
    const gate = yard(sim, PLAYER);
    const man = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 38.5, 34.5);
    sim.devices.openGate(gate);
    expect(until(sim, 40, () => !sim.devices.gates.has(gate.id))).toBeLessThan(40);
    expect(sim.units.alive[man]).toBe(1);
    // Told to stay where they are: they do.
    sim.enqueue({ type: 'holdPosition', owner: PLAYER, ids: [man], on: true });
    sim.devices.openGate(gate);
    expect(until(sim, 25, () => !sim.devices.gates.has(gate.id))).toBe(Infinity);
    // And an order does it.
    sim.enqueue({ type: 'useDevice', owner: PLAYER, ids: [man], id: gate.id });
    expect(until(sim, 25, () => !sim.devices.gates.has(gate.id))).toBeLessThan(25);
  });

  it('a gate blown up while it stands open leaves plain ground', () => {
    const sim = open();
    const gate = yard(sim, ENEMY);
    sim.devices.openGate(gate);
    sim.removeStructure(gate);
    expect(sim.devices.gates.size).toBe(0);
    for (let z = 29; z < 32; z++) expect(sim.map.walkable(33, z, 0, PLAYER)).toBe(true);
  });
});

describe('power and alarms in a battle', () => {
  const night = phaseStartSec('night') + 20;

  it('both castles have a breaker, and theirs has an alarm', () => {
    const { sim } = createScenario('skirmish', 3, 'normal', { map: 'basin' });
    const count = (kind: string, owner: number): number => sim.structures.filter((s) => s.kind === kind && s.owner === owner).length;
    expect(count('breaker', PLAYER)).toBe(1);
    expect(count('breaker', ENEMY)).toBe(1);
    expect(count('alarm', ENEMY)).toBe(1);
    expect(count('alarm', PLAYER)).toBe(0);
  });

  it('a thrown breaker puts their lights out until one of theirs switches it back on', () => {
    const sim = open(night);
    yard(sim, ENEMY);
    sim.economy.player(ENEMY).mains = 20;
    const box = sim.placeStructure('breaker', ENEMY, 44, 34)!;
    const lamp = sim.placeStructure('floodlight', ENEMY, 36, 26)!;
    sim.economy.allocatePower();
    expect(lamp.powered).toBe(true);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 45.6, 34.5, -Math.PI / 2);
    expect(sim.devices.use(op)).toBe(true);
    expect(until(sim, 5, () => sim.devices.dark(ENEMY))).toBeLessThan(5);
    expect(lamp.powered).toBe(false);
    sim.units.alive[op] = 0;
    sim.spawnUnit(UnitKind.Rifleman, ENEMY, 36.5, 34.5);
    const t = until(sim, 60, () => !sim.devices.dark(ENEMY));
    expect(t).toBeGreaterThan(8);
    expect(t).toBeLessThan(40);
    expect(lamp.powered).toBe(true);
    expect(sim.structureById(box.id)).toBeDefined();
  });

  it('an alarm box of yours rings for a raider you can see, soldiers come running, and it can ring again later', () => {
    const sim = open(100);
    yard(sim, PLAYER);
    sim.placeStructure('alarm', PLAYER, 40, 33);
    const men = [0, 1, 2].map((k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 36.5 + k, 25.5));
    const held = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 36.5, 24.5);
    sim.enqueue({ type: 'holdPosition', owner: PLAYER, ids: [held], on: true });
    const foe = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 44.5, 35.5);
    sim.units.hp[foe] = 5000;
    expect(until(sim, 10, () => sim.devices.raised.has(PLAYER))).toBeLessThan(10);
    until(sim, 1, () => false);
    // Half of them go (and one more than that when they're few); somebody always stays.
    expect(men.filter((i) => sim.units.order[i] !== Order.Idle || sim.units.target[i] >= 0).length).toBe(2);
    sim.combat.damageUnit(foe, 1e6, -1, true);
    expect(until(sim, 120, () => !sim.devices.raised.has(PLAYER))).toBeLessThan(120);
    until(sim, 15, () => false);
    for (const i of men) expect(Math.hypot(sim.units.x[i] - 37.5, sim.units.z[i] - 25.5)).toBeLessThan(3);
    expect(Math.hypot(sim.units.x[held] - 36.5, sim.units.z[held] - 24.5)).toBeLessThan(1.5);
    sim.spawnUnit(UnitKind.Rifleman, ENEMY, 44.5, 35.5);
    expect(until(sim, 10, () => sim.devices.raised.has(PLAYER))).toBeLessThan(10);
  });

  it('nobody runs out through the gate because of it: they wait behind the wall', () => {
    const sim = open(100);
    yard(sim, PLAYER);
    sim.placeStructure('alarm', PLAYER, 35, 33);
    const men = [0, 1, 2, 3, 4, 5].map((k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 36.5 + (k % 3), 24.5 + Math.floor(k / 3)));
    const lookout = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 28.5, 40.5);
    sim.units.hp[lookout] = 1e6;
    const foe = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 26.5, 34.5);
    sim.units.hp[foe] = 1e6;
    expect(until(sim, 10, () => sim.devices.raised.has(PLAYER))).toBeLessThan(10);
    let out = false;
    let came = false;
    until(sim, 25, () => {
      out ||= men.some((i) => sim.units.x[i] < 33);
      came ||= men.some((i) => sim.units.z[i] > 30);
      return false;
    });
    expect(came).toBe(true);
    expect(out).toBe(false);
  });

  it('cut, it stays quiet', () => {
    const sim = open(100);
    yard(sim, PLAYER);
    const box = sim.placeStructure('alarm', PLAYER, 40, 33)!;
    sim.devices.out.set(box.id, sim.tick + 1000);
    sim.spawnUnit(UnitKind.Rifleman, PLAYER, 40.5, 25.5);
    sim.spawnUnit(UnitKind.Rifleman, ENEMY, 44.5, 35.5);
    expect(until(sim, 8, () => sim.devices.raised.has(PLAYER))).toBe(Infinity);
  });
});

describe('the computer raids you', () => {
  it('sends operators over the wall at night to open your gate, with an army waiting for it', { timeout: 60_000 }, () => {
    const { sim, playerBase: P, enemyBase: E } = createScenario('skirmish', 1, 'hard', { opponent: 'nightshade', map: 'flats' });
    const r = 13;
    const put = (kind: 'wall' | 'gate', x: number, z: number, rot = 0): void => {
      if (sim.map.inBounds(x, z) && !sim.structureAt(x, z)) sim.placeStructure(kind, PLAYER, x, z, rot);
    };
    for (const s of [-1, 1]) {
      put('gate', P.x + s * r, P.z - 1, Math.PI / 2);
      put('gate', P.x - 1, P.z + s * r);
    }
    for (let k = -r; k <= r; k++) for (const s of [-1, 1]) {
      put('wall', P.x + k, P.z + s * r);
      put('wall', P.x + s * r, P.z + k);
    }
    for (let k = 0; k < 14; k++) sim.spawnUnit(k < 3 ? UnitKind.Operator : UnitKind.Rifleman, ENEMY, E.x - 5 - (k % 5), E.z - 3 + Math.floor(k / 5));
    // Early evening; somebody has already had a look at the place.
    until(sim, 20, () => false);
    sim.skipToPhase('night');
    let opened = false;
    let stormed = 0;
    for (let n = 0; n < 300 * 20 && stormed < 4 && !sim.result; n++) {
      sim.step();
      for (const e of sim.drainEvents()) if (e.type === 'device' && e.what === 'gateOpen' && e.owner === ENEMY) opened = true;
      if (!opened) continue;
      stormed = 0;
      for (let i = 0; i < sim.units.count; i++) if (sim.units.alive[i] && sim.units.owner[i] === ENEMY && Math.max(Math.abs(sim.units.x[i] - P.x), Math.abs(sim.units.z[i] - P.z)) < r - 1) stormed++;
    }
    expect(opened).toBe(true);
    expect(stormed).toBeGreaterThanOrEqual(4);
  });
});

describe('a raid ordered from above', () => {
  /** How suspicious a guard gets on the way (1 = found out). */
  const walkPast = (quiet: boolean): { worst: number; seen: boolean; there: boolean } => {
    const sim = open(400);
    const gate = yard(sim, ENEMY);
    // A guard outside the wall, looking west along the straight way in.
    const guard = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 29.5, 26, -Math.PI / 2);
    sim.tactics.hold[guard] = 1;
    sim.spawnUnit(UnitKind.Operator, PLAYER, 26, 40); // (somebody who can see the guard)
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 20, 21.5);
    if (!quiet) sim.quiet.go = () => false;
    sim.step();
    sim.enqueue({ type: 'useDevice', owner: PLAYER, ids: [op], id: gate.id });
    let worst = 0;
    let seen = false;
    until(sim, 60, () => {
      worst = Math.max(worst, sim.vision.notice[ENEMY][op]);
      seen ||= sim.vision.isSeen(ENEMY, op);
      return seen || sim.devices.gates.has(gate.id);
    });
    return { worst, seen, there: sim.devices.gates.has(gate.id) };
  };

  it('operators go round behind a guard instead of past their nose', () => {
    const q = walkPast(true);
    expect(q.there).toBe(true);
    expect(q.seen).toBe(false);
    expect(walkPast(false).worst).toBeGreaterThan(q.worst);
  });

  it('storming soldiers pour in through an open gate instead of stopping in it', () => {
    const sim = open();
    const gate = yard(sim, ENEMY);
    // Something soft right behind the gate that used to make them stop and shoot at it from the gateway.
    sim.placeStructure('scrapyard', ENEMY, 35, 29);
    const guards = [sim.spawnUnit(UnitKind.Rifleman, ENEMY, 36.5, 35.5), sim.spawnUnit(UnitKind.Rifleman, ENEMY, 36.5, 25.5)];
    for (const g of guards) sim.units.hp[g] = 1e5;
    const men = Array.from({ length: 12 }, (_, k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20 + (k % 3), 28 + Math.floor(k / 3)));
    for (const i of men) sim.units.hp[i] = 1e5;
    sim.devices.openGate(gate);
    sim.enqueue({ type: 'assault', owner: PLAYER, ids: men, target: ENEMY });
    until(sim, 16, () => false);
    expect(men.filter((i) => sim.units.x[i] > 34).length).toBeGreaterThanOrEqual(10);
  });
});
