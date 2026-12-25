import { describe, expect, it } from 'vitest';
import { RadioLog } from '../src/game/radioLog';
import { radioText, strength } from '../src/game/radioText';
import { TICK_RATE } from '../src/sim/clock';
import { GameMap, Tile } from '../src/sim/map';
import { bearing, Prio, type RadioKey, type RadioMessage } from '../src/sim/radio';
import { ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim } from '../src/sim/sim';
import { UnitKind } from '../src/sim/unitTypes';

const { Rifleman, ArmoredCar } = UnitKind;

function openSim(w = 96, h = 72): Sim {
  const map = new GameMap(w, h, 1);
  map.tiles.fill(Tile.Sand);
  const sim = new Sim({ map, seed: 9, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}

function squad(sim: Sim, n: number, x: number, z: number, owner = PLAYER): number[] {
  const cols = Math.ceil(Math.sqrt(n));
  return Array.from({ length: n }, (_, k) => sim.spawnUnit(Rifleman, owner, x + (k % cols), z + Math.floor(k / cols)));
}

/** Everything one side says in `sec` seconds. */
function listen(sim: Sim, sec: number, owner = PLAYER, each?: () => void): RadioMessage[] {
  const out: RadioMessage[] = [];
  for (let i = 0; i < sec * TICK_RATE; i++) {
    sim.step();
    for (const e of sim.drainEvents()) if (e.type === 'radio' && e.owner === owner) out.push(e);
    each?.();
  }
  return out;
}

const message = (key: RadioKey, more: Partial<RadioMessage> = {}): RadioMessage => ({
  type: 'radio', key, owner: PLAYER, unit: 1, team: 1, call: 'Kestrel', prio: Prio.Normal, x: 5, z: 6, tick: 0, target: -1, structure: -1, variant: 0, data: {}, ...more,
});

describe('what gets reported', () => {
  it('an order is answered with the plan, naming real teams', () => {
    const sim = openSim();
    const ids = squad(sim, 8, 10.5, 30.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 70.5, z: 30.5 });
    const [ack, ...more] = listen(sim, 3);
    expect(more).toEqual([]);
    expect(ack).toMatchObject({ key: 'ack', prio: Prio.Normal, data: { order: 'move', plan: 'teams', teams: 2 } });
    const teams = [...sim.tactics.teams.values()];
    const names = teams.map((t) => t.name);
    expect(names).toContain(ack.call);
    expect(names).toContain(ack.data.first);
    expect(names).toContain(ack.data.second);
    expect(ack.data.first).not.toBe(ack.data.second);
    // Who's talking is the leader of the team it says, and the position is theirs.
    const team = sim.tactics.teams.get(ack.team)!;
    expect(team.name).toBe(ack.call);
    expect(sim.tactics.isLeader(ack.unit)).toBe(true);
    expect(team.members).toContain(ack.unit);
    expect(radioText(ack)).toBe(`${ack.data.first} moving, ${ack.data.second} covering.`);
    // Running is a different plan.
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 70.5, z: 32.5, run: true });
    expect(listen(sim, 1)[0].data.plan).toBe('run');
    // And in the end they say they're there, once for all of them.
    const rest = listen(sim, 40);
    expect(rest.map((m) => m.key)).toEqual(['arrived']);
  });

  it('contact: direction, strength, the place and the nearest enemy; one report for the same enemies', () => {
    const sim = openSim();
    squad(sim, 4, 30.5, 40.5);
    squad(sim, 4, 34.5, 44.5);
    listen(sim, 3);
    for (let k = 0; k < 6; k++) sim.spawnUnit(Rifleman, ENEMY, 44.5 + (k % 3), 26.5 + Math.floor(k / 3));
    sim.spawnUnit(ArmoredCar, ENEMY, 46.5, 28.5);
    for (let k = 0; k < sim.units.count; k++) sim.units.hp[k] = 2000; // a fight that lasts
    sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: [...Array(sim.units.count).keys()].filter((i) => sim.units.owner[i] === ENEMY), x: 32.5, z: 42.5 });
    const all = listen(sim, 12);
    const contacts = all.filter((m) => m.key === 'contact');
    expect(contacts.length).toBe(1);
    const [c] = contacts;
    expect(c.prio).toBe(Prio.High);
    expect(c.data).toMatchObject({ dir: 'north-east', armor: 1 });
    expect(c.data.foot).toBeGreaterThan(2);
    expect(Math.hypot(c.x - 45.5, c.z - 27.5)).toBeLessThan(3);
    expect(sim.units.owner[c.target]).toBe(ENEMY);
    expect(radioText(c)).toMatch(/^Contact, north-east, .+ with armour\.$/);
    // Nobody here can stop a vehicle: they ask for somebody who can.
    const need = all.find((m) => m.key === 'needAntiTank')!;
    expect(need.prio).toBe(Prio.High);
    expect(sim.units.kind[need.target]).toBe(ArmoredCar);
  });

  it('a leader falls: the next one says so', () => {
    const sim = openSim();
    const ids = squad(sim, 4, 30.5, 40.5);
    listen(sim, 3);
    const team = sim.tactics.team(ids[0])!;
    const [old, next] = sim.tactics.succession(team);
    sim.combat.damageUnit(old, 1e6, -1);
    const [m] = listen(sim, 1);
    expect(m).toMatchObject({ key: 'leaderDown', unit: next, call: team.name, prio: Prio.High, data: { fallen: old } });
  });

  it('a wall comes down: both sides report it, each in their own way', () => {
    const sim = openSim();
    const wall = sim.placeStructure('wall', ENEMY, 40, 40)!;
    squad(sim, 4, 30.5, 40.5);
    squad(sim, 4, 48.5, 40.5, ENEMY);
    for (let k = 0; k < sim.units.count; k++) sim.units.stance[k] = 1; // nobody shoots
    listen(sim, 3);
    sim.damageStructure(wall, 1e9, true);
    const heard: RadioMessage[] = [];
    for (let k = 0; k < 10; k++) {
      sim.step();
      for (const e of sim.drainEvents()) if (e.type === 'radio' && e.key === 'breach') heard.push(e);
    }
    expect(heard.map((m) => [m.owner, m.data.own, m.structure])).toEqual(expect.arrayContaining([[PLAYER, false, wall.id], [ENEMY, true, wall.id]]));
    expect(heard.length).toBe(2);
  });

  it('nobody talks for a soldier the player controls', () => {
    const sim = openSim();
    const me = sim.spawnUnit(Rifleman, PLAYER, 30.5, 40.5);
    const control = (): void => sim.enqueue({ type: 'control', owner: PLAYER, id: me, mx: 0, mz: 0, yaw: 0, fire: false, aim: false });
    control();
    listen(sim, 3);
    sim.units.hp[me] = 5000;
    squad(sim, 5, 40.5, 40.5, ENEMY);
    expect(listen(sim, 6)).toEqual([]);
  });
});

describe('discipline on the net', () => {
  it('stays bearable with 80 soldiers in a battle, and the important calls get through', { timeout: 60_000 }, () => {
    const sim = openSim();
    const ids = squad(sim, 80, 8.5, 30.5);
    const foes = squad(sim, 60, 76.5, 30.5, ENEMY);
    sim.enqueue({ type: 'attackMove', owner: PLAYER, ids, x: 66.5, z: 34.5 });
    sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: foes, x: 20.5, z: 34.5 });
    const all = listen(sim, 60);
    expect(all.some((m) => m.key === 'contact')).toBe(true);
    expect(all.length).toBeGreaterThan(4);
    expect(all.length).toBeLessThan(30); // at most one every two seconds or so
    // Never two at once, and only urgent ones close together.
    for (let k = 1; k < all.length; k++) {
      const gap = (all[k].tick - all[k - 1].tick) / TICK_RATE;
      expect(gap).toBeGreaterThanOrEqual(all[k].prio === Prio.High || all[k].key === 'ack' ? 0.8 : all[k].prio === Prio.Normal ? 2.5 : 5);
    }
    // "Important only" is a good deal quieter still.
    expect(all.filter((m) => m.prio === Prio.High).length).toBeLessThan(16);
  });

  it('a flurry of clicks gets one answer', () => {
    const sim = openSim();
    const ids = squad(sim, 6, 10.5, 30.5);
    for (let k = 0; k < 6; k++) {
      sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 60.5, z: 30.5 + k });
      expect(listen(sim, 0.2).length).toBe(k === 0 ? 1 : 0);
    }
  });

  it('callsigns are unique on a side, however many teams there are', () => {
    const sim = openSim();
    const ids = squad(sim, 160, 10.5, 10.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 60.5, z: 40.5 });
    sim.step();
    const names = [...sim.tactics.teams.values()].map((t) => t.name);
    expect(names.length).toBeGreaterThan(30);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('wording', () => {
  it('compass directions follow the map: north is up, east is right', () => {
    expect(bearing(1, 0)).toBe('east');
    expect(bearing(0, -1)).toBe('north');
    expect(bearing(-1, 1)).toBe('south-west');
    expect(bearing(1, -1)).toBe('north-east');
  });

  it('rough strength', () => {
    expect(strength(1, 0)).toBe('one');
    expect(strength(6, 1)).toBe('six or so with armour');
    expect(strength(0, 2)).toBe('2 vehicles');
    expect(strength(40, 0)).toBe('twenty plus');
  });

  it('every kind of message has words for every variant, with nothing missing in them', () => {
    const data = { order: 'move', plan: 'teams', first: 'Anvil', second: 'Flint', teams: 2, dir: 'west', side: 'left', foot: 3, armor: 1, left: 2, fallen: 4, from: 'Mesa', what: 'gate' } as const;
    const keys: RadioKey[] = ['hold', 'free', 'contact', 'takingFire', 'needAntiTank', 'needPeople', 'needMortar', 'needRelief', 'losses', 'heavyLosses', 'leaderDown', 'newChief', 'arrived', 'clear', 'flank', 'fallBack', 'fellBack', 'reload', 'breach'];
    const texts: string[] = [];
    for (let variant = 0; variant < 4; variant++) {
      for (const key of keys) texts.push(radioText(message(key, { variant, data })));
      for (const order of ['move', 'attackMove', 'patrol', 'assault', 'attack', 'structure', 'follow'] as const) {
        for (const plan of ['walk', 'run', 'teams', 'halves', 'alone'] as const) texts.push(radioText(message('ack', { variant, data: { ...data, order, plan } })));
      }
    }
    for (const t of texts) {
      expect(t.length).toBeGreaterThan(3);
      expect(t.length).toBeLessThan(80);
      expect(t).not.toMatch(/undefined|NaN|null/);
    }
  });
});

describe('the log on screen', () => {
  it('shows what the setting allows', () => {
    const low = message('arrived', { prio: Prio.Low });
    const high = message('contact', { prio: Prio.High, data: { dir: 'east', foot: 3 } });
    const log = new RadioLog();
    expect(log.push(low, 0, 'off')).toBe(false);
    expect(log.push(high, 0, 'off')).toBe(false);
    expect(log.push(low, 0, 'important')).toBe(false);
    expect(log.entries.length).toBe(0);
    expect(log.push(high, 0, 'important')).toBe(true);
    expect(log.push(low, 0, 'all')).toBe(true);
    expect(log.entries.map((e) => e.msg.key)).toEqual(['contact', 'arrived']);
    expect(log.clear()).toBe(true);
    expect(log.clear()).toBe(false);
  });

  it('merges repeats, keeps the latest place, and makes no second sound', () => {
    const log = new RadioLog();
    expect(log.push(message('needRelief'), 0, 'all')).toBe(true);
    expect(log.push(message('needRelief', { x: 40 }), 3, 'all')).toBe(false);
    expect(log.entries.length).toBe(1);
    expect(log.entries[0]).toMatchObject({ times: 2, at: 3 });
    expect(log.entries[0].msg.x).toBe(40);
    expect(log.push(message('needRelief', { team: 2, call: 'Flint' }), 4, 'all')).toBe(true);
  });

  it('is short: chatter makes way for important messages, and everything goes in the end', () => {
    const log = new RadioLog();
    const high = (team: number): RadioMessage => message('needPeople', { team, prio: Prio.High });
    log.push(message('arrived', { prio: Prio.Low }), 0, 'all');
    for (let k = 1; k <= 4; k++) log.push(high(k), 1, 'all');
    expect(log.entries.length).toBe(4);
    expect(log.entries.every((e) => e.msg.prio === Prio.High)).toBe(true);
    // No room for small talk now.
    expect(log.push(message('clear', { prio: Prio.Low }), 2, 'all')).toBe(false);
    expect(log.entries.length).toBe(4);
    expect(log.prune(5)).toBe(false);
    expect(log.prune(60)).toBe(true);
    expect(log.entries).toEqual([]);
  });
});
