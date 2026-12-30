import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { Land } from '../src/sim/land';
import { createMission } from '../src/sim/missions';
import { CHARGES, ENTRIES, PICKUP, ROAD, START } from '../src/sim/missions/marketGround';
import { ENEMY, PLAYER } from '../src/sim/scenario';
import { Sim } from '../src/sim/sim';
import { Order } from '../src/sim/units';
import { UNIT_TYPES, UnitKind } from '../src/sim/unitTypes';

type Level = 'easy' | 'normal' | 'hard';

/** Long Street, with a few words for what a player does there. */
function town(level: Level = 'normal', seed = 1) {
  const { sim } = createMission('market', level, undefined, seed);
  const m = sim.mission!;
  const { map, units: u } = sim;
  sim.step();
  const inside = (i: number): string => {
    const at = map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
    return at && (u.layer[i] === 1 || map.indoors(u.x[i], u.z[i])) ? map.houses[at - 1].name : '';
  };
  const send = (ids: readonly number[], name: string, up = false): void => {
    const h = map.houses.find((q) => q.name === name)!;
    const c = { x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 };
    const to = up ? c : map.floorNear(h.id, c.x, c.z);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [...ids], x: to.x, z: to.z, layer: up ? 1 : 0 });
  };
  const until = (sec: number, stop: () => boolean): void => {
    for (let k = 0; k < sec * TICK_RATE && !sim.result && !stop(); k++) sim.step();
  };
  const press = (): void => {
    sim.enqueue({ type: 'missionReady', owner: PLAYER });
    sim.step();
  };
  const mine = (): number[] => [...Array(u.count).keys()].filter((i) => u.alive[i] && u.owner[i] === PLAYER);
  /** Everybody into the houses, the rockets on the roofs by the far charge. */
  const hide = (): void => {
    send(m.group('red'), 'Hotel');
    send(m.group('blue'), 'Tea house');
    send(m.group('ops'), 'Cobbler');
    send(m.group('hunters').slice(0, 2), 'Bakery', true);
    send(m.group('hunters').slice(2), 'Cobbler', true);
    send(m.group('eyes'), 'Hotel', true);
    until(75, () => mine().every((i) => inside(i) && u.order[i] === Order.Idle));
  };
  const onCharge = (k: 0 | 1): boolean => m.group('column').some((i) => Math.hypot(u.x[i] - CHARGES[k].x, u.z[i] - CHARGES[k].z) < 2.4);
  const lead = (): number => Math.max(...m.group('column').map((i) => u.x[i]));
  return { sim, m, map, u, inside, send, until, press, mine, hide, onCharge, lead };
}

describe('Long Street', () => {
  it('every house, the road and the way out can be reached', () => {
    const { map, sim, m } = town();
    expect(map.houses.length).toBeGreaterThan(9);
    const flow = sim.flow.get({ goal: map.idx(Math.floor(START.x), Math.floor(START.z)), goalLayer: 0, team: PLAYER, breach: false });
    const n = map.width * map.height;
    for (const p of [...ROAD, PICKUP, ...ENTRIES]) expect(flow.distAt(map.idx(Math.floor(p.x), Math.floor(p.z)))).toBeLessThan(Infinity);
    for (const h of map.houses) {
      for (const r of h.rooms) expect(flow.distAt(map.idx(Math.floor(r.x), Math.floor(r.z)))).toBeLessThan(Infinity);
      expect(flow.distAt(n + map.idx(Math.floor(h.x0 + h.w / 2), Math.floor(h.z0 + h.h / 2)))).toBeLessThan(Infinity);
    }
    expect(m.group('red').length + m.group('blue').length + m.group('hunters').length + m.group('ops').length + m.group('eyes').length).toBe(20);
  });

  it('they drive in without noticing anybody, and both charges shut the street behind and before them', () => {
    const { sim, m, map, u, hide, press, until, mine, onCharge, inside } = town();
    hide();
    expect(mine().filter((i) => !inside(i))).toEqual([]);
    press();
    expect(m.stage).toBe(1);
    // (Enter springs it, even while somebody is on the radio.)
    expect(m.status(sim)).toMatchObject({ action: 'Spring the ambush', urgent: true });
    until(60, () => (onCharge(0) && onCharge(1)) || m.stage !== 1);
    expect(m.stage).toBe(1);
    expect(mine()).toHaveLength(20);
    for (const i of mine()) expect(sim.vision.isSeen(ENEMY, i)).toBe(false);
    const before = m.group('column').length;
    press();
    expect(m.stage).toBe(2);
    expect(m.bonus[0]).not.toBe('lost');
    expect(m.group('column').length).toBeLessThan(before);
    for (const c of CHARGES) for (let z = 51; z <= 56; z++) expect(map.walkable(c.x, z, 0, ENEMY)).toBe(false);
    expect(u.stance[mine()[0]]).toBe(0);
  });

  it('left alone they drive through and away, and it’s lost', () => {
    const { sim, until } = town('easy');
    until(240, () => false);
    expect(sim.result?.result).toBe('defeat');
  }, 15_000);

  it('a tank that’s left alone pushes the wreckage aside', () => {
    const { m, map, u, hide, press, until, onCharge } = town();
    hide();
    press();
    until(60, () => onCharge(0) && onCharge(1));
    press();
    const tank = m.group('column').find((i) => u.kind[i] === UnitKind.Tank)!;
    expect(tank).toBeDefined();
    until(75, () => {
      u.hp[tank] = UNIT_TYPES[UnitKind.Tank].hp;
      return !m.vars.shut0;
    });
    expect(m.vars.shut0).toBe(0);
    for (let z = 52; z <= 55; z++) expect(map.walkable(CHARGES[0].x, z, 0, ENEMY)).toBe(true);
  }, 15_000);

  it('a sound plan wins it: rockets on the tank, then everybody out', () => {
    const { sim, m, u, hide, press, until, mine, onCharge, lead } = town();
    hide();
    press();
    until(60, () => (onCharge(0) && onCharge(1)) || lead() > 65);
    press();
    let k = 0;
    until(260, () => {
      if (k++ % 60 === 0) {
        if (m.stage === 2) {
          const at = m.group('hunters').filter((i) => u.kind[i] === UnitKind.AT);
          const [target] = [...m.group('column')].sort((a, b) => Number(u.kind[b] === UnitKind.Tank) - Number(u.kind[a] === UnitKind.Tank) || u.x[b] - u.x[a]);
          if (at.length && target !== undefined) sim.enqueue({ type: 'attack', owner: PLAYER, ids: at, target });
        } else {
          const ids = mine().filter((i) => Math.hypot(u.x[i] - PICKUP.x, u.z[i] - PICKUP.z) > 4);
          const last = ids.filter((i) => u.z[i] > 86);
          sim.enqueue({ type: 'attackMove', owner: PLAYER, ids: ids.filter((i) => u.z[i] <= 86), x: 50, z: 91 });
          sim.enqueue({ type: 'move', owner: PLAYER, ids: last, x: PICKUP.x, z: PICKUP.z, run: true });
        }
      }
      return false;
    });
    expect(sim.result?.result).toBe('victory');
  }, 20_000);
});

/** A house beside a street, with windows on every side. Its steps are on the west side. */
const PLAN = ['#w##w##', '#..#..#', 'w..+..w', '#..#..#', '#D##w##'];

function street(): Sim {
  const L = new Land(48, 48, 3);
  L.pave(0, 23, 48, 5);
  L.hall('Test house', 16, 16, PLAN, [3, 2]);
  L.finish({ x: 20, z: 34 }, []);
  const sim = new Sim({ map: L.map, seed: 7, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}
const steps = (sim: Sim, sec: number): void => {
  for (let k = 0; k < sec * TICK_RATE; k++) sim.step();
};

describe('fighting from a house', () => {
  it('sent in, they take the windows on the street; when one falls, another takes over', () => {
    const sim = street();
    const { units: u, map } = sim;
    const ids = [0, 1, 2, 3, 4, 5].map((k) => sim.spawnUnit(UnitKind.Rifleman, PLAYER, 17.5 + k, 29.5));
    const to = map.floorNear(1, 19, 18);
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: to.x, z: to.z, layer: 0 });
    steps(sim, 30);
    for (const i of ids) expect(map.indoors(u.x[i], u.z[i])).toBe(1);
    const at = (w: { x: number; z: number }): number | undefined => ids.find((i) => u.alive[i] && Math.hypot(u.x[i] - w.x, u.z[i] - w.z) < 0.6);
    const front = map.houses[0].windows.find((w) => w.dz === 1)!;
    const first = at(front)!;
    expect(first).toBeDefined();
    sim.combat.damageUnit(first, 1e6, -1);
    steps(sim, 8);
    const next = at(front);
    expect(next).toBeDefined();
    expect(next).not.toBe(first);
  });

  it('told to attack, somebody on a roof goes to the edge and doesn’t come down for it', () => {
    const sim = street();
    const { units: u, map } = sim;
    const id = sim.spawnUnit(UnitKind.AT, PLAYER, 14.5, 18.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [id], x: 19.5, z: 18.5, layer: 1 });
    steps(sim, 12);
    expect(u.layer[id]).toBe(1);
    const tank = sim.spawnUnit(UnitKind.Tank, ENEMY, 28.5, 25.5);
    u.stance[id] = 0;
    sim.enqueue({ type: 'attack', owner: PLAYER, ids: [id], target: tank });
    let fired = false;
    for (let k = 0; k < 14 * TICK_RATE && !fired && u.alive[id]; k++) {
      u.hp[id] = 100;
      sim.step();
      expect(u.layer[id]).toBe(1);
      fired = u.hp[tank] < UNIT_TYPES[UnitKind.Tank].hp;
    }
    expect(fired).toBe(true);
    expect(map.house[map.idx(Math.floor(u.x[id]), Math.floor(u.z[id]))]).toBe(1);
  });

  it('nothing on wheels goes in at the front door', () => {
    const sim = street();
    const { units: u, map } = sim;
    const car = sim.spawnUnit(UnitKind.ArmoredCar, ENEMY, 17.5, 27.5);
    sim.enqueue({ type: 'move', owner: ENEMY, ids: [car], x: 18.5, z: 18.5 });
    for (let k = 0; k < 10 * TICK_RATE; k++) {
      sim.step();
      expect(map.indoors(u.x[car], u.z[car])).toBe(0);
    }
  });
});
