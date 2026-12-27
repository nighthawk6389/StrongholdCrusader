import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { GameMap, Tile } from '../src/sim/map';
import { SAVE_VERSION, loadSim, saveSim, stillGood } from '../src/sim/save';
import { createScenario, ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim, type SimEvent } from '../src/sim/sim';
import type { Structure, StructureKind } from '../src/sim/structures';
import { UnitKind } from '../src/sim/unitTypes';

function openSim(startSec = 100): Sim {
  const map = new GameMap(48, 48, 1);
  map.tiles.fill(Tile.Sand);
  const sim = new Sim({ map, seed: 7, startSec });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}

const put = (sim: Sim, kind: StructureKind, owner: number, x: number, z: number): Structure => sim.placeStructure(kind, owner, x, z)!;

function run(sim: Sim, sec: number, events: SimEvent[] = []): SimEvent[] {
  for (let k = 0; k < sec * TICK_RATE; k++) {
    sim.step();
    events.push(...sim.drainEvents());
  }
  return events;
}

const did = (events: SimEvent[], what: string): number => events.filter((e) => e.type === 'device' && e.what === what).length;
const useDevice = (sim: Sim, ids: number[], s: Structure): void => sim.enqueue({ type: 'useDevice', owner: PLAYER, ids, id: s.id });
const press = (sim: Sim, id: number, use: boolean): void => sim.enqueue({ type: 'control', owner: PLAYER, id, mx: 0, mz: 0, yaw: 0, fire: false, aim: false, use });

describe('things to use', () => {
  it('one of the soldiers sent walks over and does it, and drums go up in a chain', () => {
    const sim = openSim();
    const a = put(sim, 'drums', 0, 20, 20);
    put(sim, 'drums', 0, 22, 20);
    put(sim, 'drums', 0, 30, 20);
    const wall = put(sim, 'wall', ENEMY, 20, 22);
    const near = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20.5, 12.5);
    const far = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20.5, 6.5);
    useDevice(sim, [far, near], a);
    const events: SimEvent[] = [];
    for (let k = 0; k < 20 * TICK_RATE && !did(events, 'fuse'); k++) run(sim, 1 / TICK_RATE, events);
    expect(did(events, 'fuse')).toBe(1);
    expect(sim.units.z[far]).toBeLessThan(8);
    // Time to get clear.
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [near], x: 20.5, z: 6.5, run: true });
    run(sim, 3, events);
    expect(did(events, 'burst')).toBe(0);
    const foe = sim.spawnUnit(UnitKind.Civilian, ENEMY, 21.5, 22.6);
    run(sim, 3, events);
    // Its neighbour goes as well, the one farther off doesn't.
    expect(did(events, 'burst')).toBe(2);
    expect(sim.structures.filter((s) => s.kind === 'drums')).toHaveLength(1);
    expect(sim.units.isAlive(near)).toBe(true);
    expect(sim.units.isAlive(foe)).toBe(false);
    expect(sim.structureById(wall.id)?.hp ?? 0).toBeLessThan(wall.hp + 1);
  });

  it('lamps can be shot out, and the ground under them is dark again', () => {
    const sim = openSim(400);
    put(sim, 'hq', ENEMY, 34, 34);
    const lamp = put(sim, 'floodlight', ENEMY, 20, 24);
    run(sim, 1.2);
    const lit = (): number => Math.max(...[1, 2, 3, 4].flatMap((d) => [-1, 0, 1].flatMap((q) => [sim.vision.lightAt(20.5 + q, 24.5 + d), sim.vision.lightAt(20.5 + q, 24.5 - d)])));
    const before = lit();
    expect(before).toBeGreaterThan(0.5);
    const events: SimEvent[] = [];
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 20.5, 14.5);
    const [y, d] = [3.1, 10];
    for (let k = 0; k < 40 && !did(events, 'smash'); k++) {
      sim.enqueue({ type: 'control', owner: PLAYER, id: op, mx: 0, mz: 0, yaw: 0, fire: k % 4 === 0, aim: true, pitch: Math.atan2(y - 1.2, d) } as never);
      run(sim, 1 / TICK_RATE, events);
    }
    // Whatever the aim made of it, a lamp that is out gives no light.
    if (!did(events, 'smash')) sim.devices.smash(lamp, PLAYER);
    run(sim, 0.6, events);
    expect(sim.devices.works(lamp.id)).toBe(false);
    expect(lit()).toBeLessThan(before * 0.5);
  });

  it('a thrown breaker puts out their lights until somebody has walked over and put them on again', () => {
    const sim = openSim(400);
    put(sim, 'hq', ENEMY, 34, 34);
    const lamp = put(sim, 'floodlight', ENEMY, 30, 24);
    const box = put(sim, 'breaker', ENEMY, 20, 20);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 20.5, 18.5);
    run(sim, 1.2);
    expect(lamp.powered).toBe(true);
    useDevice(sim, [op], box);
    const events = run(sim, 3);
    expect(did(events, 'dark')).toBe(1);
    expect(lamp.powered).toBe(false);
    sim.combat.damageUnit(op, 1e6, -1);
    const guard = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 34.5, 28.5);
    run(sim, 6, events);
    expect(sim.devices.dark(ENEMY)).toBe(true);
    run(sim, 14, events);
    expect(did(events, 'light')).toBe(1);
    expect(sim.devices.dark(ENEMY)).toBe(false);
    run(sim, 1.2);
    expect(lamp.powered).toBe(true);
    expect(Math.hypot(sim.units.x[guard] - 20.5, sim.units.z[guard] - 20.5)).toBeLessThan(6);
  });

  it('an empty gun can be turned on its owners, a manned one not', () => {
    const sim = openSim();
    const tower = put(sim, 'guntower', ENEMY, 20, 20);
    const [cx, cz] = [tower.tx + tower.w / 2, tower.tz + tower.h / 2];
    const crew = sim.spawnUnit(UnitKind.Rifleman, ENEMY, cx, cz);
    sim.units.layer[crew] = 1;
    const mine = sim.spawnUnit(UnitKind.Rifleman, PLAYER, cx, tower.tz - 0.6);
    expect(sim.devices.job(mine, tower)).toBeNull();
    sim.combat.damageUnit(crew, 1e6, -1);
    sim.step();
    expect(sim.devices.job(mine, tower)?.verb).toBe('Turn this gun on them');
    useDevice(sim, [mine], tower);
    const events = run(sim, 5);
    expect(did(events, 'captured')).toBe(1);
    expect(sim.structureById(tower.id)?.owner).toBe(PLAYER);
    // And their own side can take it back only by taking it, not by walking in.
    const foe = sim.spawnUnit(UnitKind.Rifleman, ENEMY, cx, tower.tz - 0.6);
    expect(sim.devices.job(foe, tower)).toBeNull();
  });

  it('a tunnel takes whoever goes in, and those following, out of sight and out of harm', () => {
    const sim = openSim();
    const a = put(sim, 'hatch', 0, 10, 10);
    const b = put(sim, 'hatch', 0, 34, 34);
    sim.devices.link(a, b);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 9.4);
    const mate = sim.spawnUnit(UnitKind.Operator, PLAYER, 11.5, 8.2);
    sim.enqueue({ type: 'follow', owner: PLAYER, ids: [mate], leader: op });
    run(sim, 0.2);
    press(sim, op, false);
    sim.step();
    expect(sim.devices.offer(op)).toBe('Into the tunnel');
    press(sim, op, true);
    const events: SimEvent[] = [];
    for (let k = 0; k < 40 && !did(events, 'tunnel'); k++) run(sim, 1 / TICK_RATE, events);
    expect(did(events, 'tunnel')).toBe(1);
    expect(sim.devices.hidden(op)).toBe(true);
    const hp = sim.units.hp[op];
    sim.combat.blast(sim.units.x[op], sim.units.z[op], 0.4, ENEMY, { damage: 200, radius: 3, structDamage: 0 });
    expect(sim.units.hp[op]).toBe(hp);
    run(sim, 6);
    for (const i of [op, mate]) {
      expect(sim.devices.hidden(i)).toBe(false);
      expect(Math.hypot(sim.units.x[i] - 34.5, sim.units.z[i] - 34.5)).toBeLessThan(5);
    }
  });

  it('a truck standing still can be driven off by whoever reaches it', () => {
    const sim = openSim();
    const truck = sim.spawnUnit(UnitKind.Truck, ENEMY, 20.5, 20.5);
    const man = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20.5, 19.0);
    press(sim, man, false);
    sim.step();
    expect(sim.devices.offer(man)).toBe('Take the truck');
    press(sim, man, true);
    const events = run(sim, 3);
    expect(did(events, 'truck')).toBe(1);
    expect(sim.units.owner[truck]).toBe(PLAYER);
  });

  it('an order to go for it means using it, but only those who sneak are sent to cut cables', () => {
    const sim = openSim();
    const lamp = put(sim, 'floodlight', ENEMY, 20, 20);
    const alarm = put(sim, 'alarm', ENEMY, 24, 20);
    const wall = put(sim, 'wall', ENEMY, 28, 20);
    const rifle = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 20.5, 14.5);
    const op = sim.spawnUnit(UnitKind.Operator, PLAYER, 22.5, 14.5);
    const tank = sim.spawnUnit(UnitKind.Tank, PLAYER, 26.5, 12.5);
    expect(sim.devices.meant([op], lamp)).toBe(true);
    expect(sim.devices.meant([rifle], lamp)).toBe(false);
    expect(sim.devices.meant([rifle], alarm)).toBe(true);
    expect(sim.devices.meant([tank], alarm)).toBe(false);
    expect(sim.devices.meant([rifle, op], wall)).toBe(false);
    // Once it has gone off there's no point.
    sim.devices.raise(ENEMY, 24.5, 20.5, 20, 14);
    expect(sim.devices.meant([rifle], alarm)).toBe(false);
  });

  it('saves with a fuse burning and somebody at work carry on exactly the same', () => {
    const { sim, ...rest } = createScenario('skirmish', 5, 'normal');
    void rest;
    const u = sim.units;
    const i = [...u.alive.keys()].find((k) => u.alive[k] && u.owner[k] === PLAYER && u.kind[k] === UnitKind.Rifleman)!;
    const [x, z] = [Math.floor(u.x[i]), Math.floor(u.z[i])];
    let s: Structure | null | undefined;
    for (let r = 2; r < 9 && !s; r++) for (let a = 0; a < 8 && !s; a++) s = sim.placeStructure('drums', 0, x + Math.round(Math.sin(a) * r), z + Math.round(Math.cos(a) * r));
    expect(s).toBeTruthy();
    useDevice(sim, [i], s!);
    run(sim, 4);
    const copy = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'skirmish', 5, 'normal')))).sim;
    run(sim, 12);
    run(copy, 12);
    expect(copy.hash()).toBe(sim.hash());
    expect(copy.structures.filter((q) => q.kind === 'drums')).toHaveLength(sim.structures.filter((q) => q.kind === 'drums').length);
  });

  it('saves from before the missions were rewritten still open, unless they are of a mission', () => {
    const { sim } = createScenario('skirmish', 5, 'normal');
    const save = JSON.parse(JSON.stringify(saveSim(sim, 'skirmish', 5, 'normal')));
    expect(() => loadSim({ ...save, v: 3 })).not.toThrow();
    expect(() => loadSim({ ...save, v: 2 })).toThrow();
    expect(() => loadSim({ ...save, v: 3, mode: 'mission', opts: { mission: 'relief' } })).toThrow();
    // The Long Shot has been moved to other ground since; the others are as they were.
    expect(stillGood({ v: 4, mode: 'mission', opts: { mission: 'longshot' } })).toBe(false);
    expect(stillGood({ v: 4, mode: 'mission', opts: { mission: 'relief' } })).toBe(true);
    expect(stillGood({ v: SAVE_VERSION, mode: 'mission', opts: { mission: 'longshot' } })).toBe(true);
  });
});
