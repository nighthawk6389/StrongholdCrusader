import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/sim/clock';
import { FRAG_REACH } from '../src/sim/grenades';
import { Land, turned } from '../src/sim/land';
import { Block, Door } from '../src/sim/map';
import { encode, restore } from '../src/sim/save';
import { ENEMY, PLAYER } from '../src/sim/scenario';
import { createMission } from '../src/sim/missions';
import { PLANS, plan } from '../src/sim/missions/townHouses';
import { Sim } from '../src/sim/sim';
import { Order } from '../src/sim/units';
import { UnitKind } from '../src/sim/unitTypes';

/** Two rooms, a door on the south side, windows all round, a door between. Its steps are on the west side. */
const PLAN = [
  '#w##w##', //
  '#..#..#',
  'w..+..w',
  '#..#..#',
  '#D##w##',
];
const [X, Z] = [16, 16];

function land(): Land {
  const L = new Land(40, 40, 3);
  L.hall('Test house', X, Z, PLAN, [3, 2]);
  L.finish({ x: 20, z: 30 }, []);
  return L;
}

function world(): Sim {
  const sim = new Sim({ map: land().map, seed: 7, startSec: 100 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  return sim;
}

const run = (sim: Sim, sec: number, each?: () => void): void => {
  for (let k = 0; k < sec * TICK_RATE; k++) {
    sim.step();
    each?.();
  }
};
const line = (sim: Sim, a: [number, number, number], b: [number, number, number]): boolean =>
  sim.map.clearLine(a[0], sim.map.heightAt(a[0], a[1]) + a[2], a[1], b[0], sim.map.heightAt(b[0], b[1]) + b[2], b[1]);

describe('houses with rooms', () => {
  it('plans turn', () => {
    expect(turned(['ab', 'cd', 'ef'], 1)).toEqual(['eca', 'fdb']);
    expect(turned(['ab', 'cd', 'ef'], 4)).toEqual(['ab', 'cd', 'ef']);
  });

  it('knows its rooms, doors and windows, and can be walked into and climbed', () => {
    const { map } = land();
    const [h] = map.houses;
    expect(h.rooms).toHaveLength(2);
    expect(h.doors).toEqual([{ x: 17.5, z: 20.5, dx: 0, dz: 1 }]);
    expect(h.windows).toHaveLength(5);
    for (const r of h.rooms) expect(map.indoors(r.x, r.z)).toBe(1);
    expect(map.indoors(17.5, 25.5)).toBe(0);
    expect(map.climbable(map.idx(18, 18))).toBe(true);
    expect(map.blocked[map.idx(16, 16)]).toBe(Block.Terrain);
  });

  it('walls, a shut door and the roof are in the way; windows and an open door are not', () => {
    const sim = world();
    // In through the window on the north side, over the sill and under the lintel.
    expect(line(sim, [17.5, 10.5, 0.75], [17.5, 17.5, 0.6])).toBe(true);
    // Through the wall beside it.
    expect(line(sim, [18.5, 10.5, 0.75], [18.5, 17.5, 0.6])).toBe(false);
    // The door, shut and open.
    expect(line(sim, [17.5, 26.5, 0.75], [17.5, 18.5, 0.6])).toBe(false);
    sim.map.openDoor(sim.map.idx(17, 20));
    expect(line(sim, [17.5, 26.5, 0.75], [17.5, 18.5, 0.6])).toBe(true);
    // From one room to the other, with the door between them shut.
    expect(line(sim, [17.5, 18.5, 0.75], [20.5, 18.5, 0.6])).toBe(false);
    // Somebody on the roof, and somebody in the room under them.
    expect(line(sim, [17.5, 18.5, 1.55 + 0.75], [18.5, 18.5, 0.6])).toBe(false);
    expect(line(sim, [18.5, 18.5, 0.75], [18.5, 18.5, 1.55 + 0.6])).toBe(false);
    // From the edge of the roof down into the street; from the street up to them.
    expect(line(sim, [17.5, 19.5, 1.55 + 0.75], [17.5, 26.5, 0.6])).toBe(true);
    expect(line(sim, [17.5, 28.5, 0.75], [17.5, 20.4, 1.55 + 0.6])).toBe(true);
    // From another height over the roof into the room: no.
    expect(line(sim, [17.5, 8.5, 5], [17.5, 18.5, 0.6])).toBe(false);
  });

  it('shots obey the same rules', () => {
    const sim = world();
    const u = sim.units;
    const shoot = (from: [number, number], mark: [number, number], up = false): boolean => {
      const a = sim.spawnUnit(UnitKind.Rifleman, PLAYER, ...from);
      const b = sim.spawnUnit(UnitKind.Rifleman, ENEMY, ...mark);
      if (up) {
        u.layer[a] = 1;
        u.elev[a] = 1.55;
      }
      const yaw = Math.atan2(mark[0] - from[0], mark[1] - from[1]);
      const hit = sim.combat.fire(a, yaw, 30, 1, false, 0, b);
      u.alive[a] = u.alive[b] = 0;
      return hit === b;
    };
    expect(shoot([17.5, 10.5], [17.5, 17.5])).toBe(true);
    expect(shoot([18.5, 10.5], [18.5, 17.5])).toBe(false);
    expect(shoot([17.5, 26.5], [17.5, 18.5])).toBe(false);
    expect(shoot([17.5, 18.5], [17.5, 17.2], true)).toBe(false);
    expect(shoot([17.5, 20.4], [17.5, 26.5], true)).toBe(true);
  });

  it('a squad ordered in goes in by the door and ends up spread over the rooms', () => {
    const sim = world();
    const u = sim.units;
    const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5 + k, 29.5));
    let opened = 0;
    let cleared = 0;
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 20.5, z: 17.5 });
    run(sim, 25, () => {
      for (const e of sim.drainEvents()) {
        if (e.type === 'door') opened++;
        if (e.type === 'cleared') cleared++;
      }
    });
    for (const i of ids) {
      expect(sim.map.indoors(u.x[i], u.z[i], u.layer[i])).toBe(1);
      expect(sim.map.doorway(sim.map.idx(Math.floor(u.x[i]), Math.floor(u.z[i])))).toBe(false);
    }
    expect(opened).toBe(2);
    expect(cleared).toBe(1);
    expect(sim.rooms.cleared(PLAYER, 1)).toBe(true);
  });

  it('ordered onto the roof they take the steps', () => {
    const sim = world();
    const u = sim.units;
    const id = sim.spawnUnit(UnitKind.Rifleman, PLAYER, 17.5, 29.5);
    sim.enqueue({ type: 'move', owner: PLAYER, ids: [id], x: 20.5, z: 18.5, layer: 1 });
    run(sim, 20);
    expect(u.layer[id]).toBe(1);
    expect(Math.hypot(u.x[id] - 20.5, u.z[id] - 18.5)).toBeLessThan(1);
  });

  it('somebody heard inside: they line up, throw a flashbang, and win the room', () => {
    let ours = 0;
    let theirs = 0;
    for (let n = 0; n < 6; n++) {
      const sim = world();
      const u = sim.units;
      for (let k = 0; k < n; k++) sim.rng.next();
      const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5 + k, 28.5));
      for (const i of ids) sim.grenades.flash[i] = 2;
      const foes = [[17.5, 17.5], [18.5, 18.5]].map(([x, z]) => sim.spawnUnit(UnitKind.Operator, ENEMY, x, z));
      sim.ears.traces.push({ owner: PLAYER, what: 'steps', x: 18, z: 18, at: 0, house: 1, layer: 0 });
      let bangs = 0;
      sim.enqueue({ type: 'attackMove', owner: PLAYER, ids, x: 18.5, z: 18.5 });
      run(sim, 20, () => {
        for (const e of sim.drainEvents()) if (e.type === 'flashbang') bangs++;
      });
      expect(bangs).toBeGreaterThan(0);
      ours += ids.filter((i) => u.alive[i]).length;
      theirs += foes.filter((i) => u.alive[i]).length;
    }
    expect(theirs).toBeLessThanOrEqual(2);
    // (They're operators as well: it costs something.)
    expect(ours).toBeGreaterThan(14);
  });

  it('nothing heard, nothing seen: no flashbang is wasted', () => {
    const sim = world();
    const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5 + k, 28.5));
    for (const i of ids) sim.grenades.flash[i] = 2;
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: 18.5, z: 18.5 });
    run(sim, 25);
    expect(ids.reduce((n, i) => n + sim.grenades.flash[i], 0)).toBe(8);
    expect(sim.rooms.share(PLAYER, 1)).toBe(1);
  });

  it('a flashbang works through a doorway but not through a wall, and hardly on those who threw it', () => {
    const sim = world();
    const near = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 17.5, 17.5);
    const next = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 20.5, 17.5);
    const mate = sim.spawnUnit(UnitKind.Operator, PLAYER, 18.5, 19.5);
    const thrower = sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5, 22.5);
    sim.units.stance[mate] = sim.units.stance[thrower] = 1;
    sim.grenades.flash[thrower] = 1;
    sim.map.openDoor(sim.map.idx(17, 20));
    expect(sim.grenades.canThrow(thrower, 17.5, 18.5)).toBe(true);
    expect(sim.grenades.canThrow(thrower, 20.5, 18.5)).toBe(false);
    let dazed = 0;
    let other = 0;
    let ours = 0;
    sim.grenades.throwAt(thrower, 17.5, 18.5);
    run(sim, 1.6, () => {
      dazed = Math.max(dazed, sim.rooms.dazed[near]);
      other = Math.max(other, sim.rooms.dazed[next]);
      ours = Math.max(ours, sim.rooms.dazed[mate]);
    });
    expect(dazed).toBeGreaterThan(20);
    expect(other).toBe(0);
    expect(ours).toBeLessThan(18);
    expect(sim.grenades.flash[thrower]).toBe(0);
  });

  it('opened doors stay open in a saved game', () => {
    const sim = world();
    const door = sim.map.idx(17, 20);
    sim.map.openDoor(door);
    const data = JSON.parse(JSON.stringify(encode(sim)));
    const back = world();
    restore(back, data);
    expect(back.map.door[door]).toBe(Door.Open);
    expect(back.map.top[door]).toBe(0);
    expect(back.map.lid[door]).toBe(sim.map.lid[door]);
    expect(back.hash()).toBe(sim.hash());
  });

  it('the player opens a door by walking at it', () => {
    const sim = world();
    const id = sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5, 23.5);
    for (let k = 0; k < 60; k++) {
      sim.enqueue({ type: 'control', owner: PLAYER, id, mx: 0, mz: -1, yaw: Math.PI, fire: false, aim: false });
      sim.step();
    }
    expect(sim.units.order[id]).toBe(Order.Control);
    expect(sim.map.door[sim.map.idx(17, 20)]).toBe(Door.Open);
    expect(sim.map.indoors(sim.units.x[id], sim.units.z[id])).toBe(1);
  });
});

describe('grenades', () => {
  /** A grenade lying at (x, z), about to go off. */
  const lay = (sim: Sim, x: number, z: number, owner = PLAYER, sec = 0.1): void => {
    sim.grenades.live.push({ id: 900, kind: 'frag', owner, by: -1, x, y: sim.map.heightAt(x, z) + 0.06, z, vx: 0, vy: 0, vz: 0, at: sim.tick + sec * TICK_RATE, down: 1 });
  };

  it('kill who is close, on either side, and not through a wall', () => {
    const sim = world();
    const u = sim.units;
    const [near, edge, wall, own] = [[17.5, 17.5, ENEMY], [18.5, 19.4, ENEMY], [20.5, 17.5, ENEMY], [18.5, 17.5, PLAYER]].map(([x, z, o]) => sim.spawnUnit(UnitKind.Rifleman, o, x, z));
    lay(sim, 17.6, 17.2);
    run(sim, 0.3);
    expect(u.alive[near]).toBe(0);
    expect(u.alive[own]).toBe(0);
    expect(u.hp[edge]).toBeLessThan(100);
    expect(u.hp[wall]).toBeGreaterThan(60);
  });

  it('go in through a window and over a wall, land about where they were meant to, and go off after a moment', () => {
    const sim = world();
    const i = sim.spawnUnit(UnitKind.Operator, PLAYER, 17.5, 11.5);
    sim.grenades.frag[i] = 3;
    expect(sim.grenades.canThrow(i, 17.5, 17.5, 'frag')).toBe(true);
    let at: { x: number; z: number; sec: number } | null = null;
    sim.grenades.throwAt(i, 17.5, 17.5, 'frag');
    run(sim, 3, () => {
      for (const e of sim.drainEvents()) if (e.type === 'frag') at = { x: e.x, z: e.z, sec: sim.tick / TICK_RATE };
    });
    expect(at).not.toBeNull();
    expect(Math.hypot(at!.x - 17.5, at!.z - 17.5)).toBeLessThan(1.8);
    expect(sim.map.indoors(at!.x, at!.z)).toBe(1);
    expect(at!.sec).toBeGreaterThan(2);
    // Up onto the roof as well.
    expect(sim.grenades.canThrow(i, 18.5, 18.5, 'frag', 1)).toBe(true);
  });

  it('people who see one land run for it', () => {
    let out = 0;
    for (let n = 0; n < 5; n++) {
      const sim = world();
      for (let k = 0; k < n; k++) sim.rng.next();
      const i = sim.spawnUnit(UnitKind.Rifleman, ENEMY, 28.5, 28.5 + n);
      run(sim, 0.5);
      lay(sim, 29.2, 28.5 + n, PLAYER, 2);
      sim.grenades.live[0].down = sim.tick;
      run(sim, 1.9);
      if (Math.hypot(sim.units.x[i] - 29.2, sim.units.z[i] - 28.5 - n) > FRAG_REACH * 0.8) out++;
    }
    expect(out).toBeGreaterThanOrEqual(4);
  });

  it('ordered from above, whoever can reach the place throws; otherwise one goes closer first', () => {
    const sim = world();
    const near = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 28.5);
    sim.grenades.frag[near] = 2;
    sim.enqueue({ type: 'throw', owner: PLAYER, ids: [near], x: 30.5, z: 22.5, kind: 'frag' });
    run(sim, 0.2);
    expect(sim.grenades.frag[near]).toBe(1);
    run(sim, 3);
    sim.enqueue({ type: 'throw', owner: PLAYER, ids: [near], x: 30.5, z: 12.5, kind: 'frag' });
    run(sim, 0.3);
    expect(sim.grenades.frag[near]).toBe(1);
    run(sim, 6);
    expect(sim.grenades.frag[near]).toBe(0);
  });

  it('the path shown before throwing on foot is the one it takes', () => {
    const sim = world();
    const i = sim.spawnUnit(UnitKind.Operator, PLAYER, 30.5, 34.5);
    sim.grenades.frag[i] = 1;
    const aim = { yaw: Math.PI, pitch: 0.1 };
    const path = sim.grenades.path(i, aim, 'frag');
    expect(sim.grenades.live).toHaveLength(0);
    sim.enqueue({ type: 'control', owner: PLAYER, id: i, mx: 0, mz: 0, fire: false, aim: false, frag: true, ...aim });
    let end = { x: 0, z: 0 };
    run(sim, 3, () => {
      for (const b of sim.grenades.live) end = { x: b.x, z: b.z };
    });
    const last = path[path.length - 1];
    expect(Math.hypot(end.x - last.x, end.z - last.z)).toBeLessThan(0.3);
    expect(34.5 - last.z).toBeGreaterThan(5);
  });
});

describe('listening', () => {
  /** How often one of theirs is heard, walking about in the room behind the wall. */
  const heard = (low: boolean, away: number): number => {
    const sim = world();
    const u = sim.units;
    const ear = sim.spawnUnit(UnitKind.Operator, PLAYER, 23 + away, 19.5);
    const foe = sim.spawnUnit(UnitKind.Operator, ENEMY, 21.4, 17.5);
    u.stance[ear] = u.stance[foe] = 1;
    if (low) sim.tactics.keepLow(foe, true);
    let n = 0;
    // (Down first, if they're told to.)
    run(sim, 1);
    sim.drainEvents();
    run(sim, 12, () => {
      if (sim.tick % 30 === 1) sim.enqueue({ type: 'move', owner: ENEMY, ids: [foe], x: 21.4, z: sim.tick % 60 === 1 ? 19.4 : 17.3 });
      for (const e of sim.drainEvents()) if (e.type === 'heard' && e.owner === PLAYER && e.what === 'steps') n++;
    });
    return n;
  };

  it('steps behind a wall are heard, unless they keep low or are too far off', () => {
    expect(heard(false, 2)).toBeGreaterThan(0);
    expect(heard(true, 2)).toBe(0);
    expect(heard(false, 9)).toBe(0);
  });
});

describe('homes', () => {
  it('every plan is a proper home: many rooms, a name for each, more than one way in, and everything in reach', () => {
    for (const name of Object.keys(PLANS) as (keyof typeof PLANS)[]) {
      const L = new Land(60, 60, 3);
      L.hall(name, 20, 20, plan(name));
      L.finish({ x: 10, z: 50 }, []);
      const sim = new Sim({ map: L.map, seed: 7, startSec: 100 });
      const h = sim.map.houses[0];
      expect(h.rooms.length, name).toBeGreaterThanOrEqual(4);
      expect(h.doors.length, name).toBeGreaterThanOrEqual(2);
      expect(h.windows.length, name).toBeGreaterThanOrEqual(6);
      for (const r of h.rooms) expect(r.name.length, name).toBeGreaterThan(2);
      const i = sim.spawnUnit(UnitKind.Operator, PLAYER, 10.5, 50.5);
      for (const f of h.floor) expect(sim.setDestination(i, f.x, f.z, 0), `${name} ${f.x},${f.z}`).toBe(true);
    }
  });

  it('a team told to go in looks at every bit of the floor, all by itself, and it takes a while', () => {
    const L = new Land(60, 60, 3);
    L.hall('Home', 20, 20, plan('TOWNHOUSE'));
    L.finish({ x: 26, z: 45 }, []);
    const sim = new Sim({ map: L.map, seed: 7, startSec: 100 });
    sim.economy.player(PLAYER);
    const ids = [0, 1, 2, 3].map((k) => sim.spawnUnit(UnitKind.Operator, PLAYER, 24.5 + k, 40.5));
    const h = sim.map.houses[0];
    sim.enqueue({ type: 'move', owner: PLAYER, ids, x: h.rooms[0].x, z: h.rooms[0].z });
    let done = 0;
    run(sim, 100, () => {
      if (!done && sim.rooms.cleared(PLAYER, 1)) done = sim.tick / TICK_RATE;
    });
    expect(done).toBeGreaterThan(14);
    expect(done).toBeLessThan(90);
  });
});

describe('House to House', () => {
  const start = (difficulty: 'easy' | 'normal' | 'hard', luck = 0) => createMission('quarter', difficulty, undefined, luck).sim;
  const theirs = (sim: Sim): number[] => sim.mission!.teams.flatMap((_, k) => sim.mission!.group(`pair${k}`));

  it('puts their teams out of sight, not on top of yours, and every room on every floor can be reached', () => {
    for (const [d, sizes] of [['easy', [2, 2, 2, 2]], ['normal', [2, 3, 3, 3]], ['hard', [2, 2, 2, 3, 3]]] as const) {
      const sim = start(d);
      const m = sim.mission!;
      const u = sim.units;
      expect(m.teams.map((_, k) => m.group(`pair${k}`).length)).toEqual(sizes);
      for (const i of theirs(sim)) {
        for (const j of [...m.group('eyes'), ...m.group('red'), ...m.group('blue')]) expect(Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j])).toBeGreaterThan(12);
      }
      const op = m.group('red')[0];
      for (const h of sim.map.houses) for (const r of h.rooms) expect(sim.setDestination(op, r.x, r.z, r.layer), `${h.name} ${r.name} ${r.layer}`).toBe(true);
    }
  });

  it('your marksmen start on a roof and say what they see', () => {
    for (const luck of [0, 1, 2, 3]) {
      const sim = start('normal', luck);
      const m = sim.mission!;
      const u = sim.units;
      const house = new Set(m.group('eyes').map((i) => sim.map.house[sim.map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))]));
      expect(m.group('eyes').map((i) => u.layer[i])).toEqual([1, 1]);
      expect(house.size).toBe(1);
      expect(house.has(0)).toBe(false);
    }
    const sim = start('normal');
    const u = sim.units;
    const m = sim.mission!;
    sim.step();
    const said: string[] = [];
    const [i] = m.group('pair1');
    const [e] = m.group('eyes');
    // One of theirs out in the open, on the side where one of the two is looking.
    run(sim, 0.5);
    const { face } = sim.awareness.posts.get(e)!;
    const other = sim.awareness.posts.get(m.group('eyes')[1])!.face;
    expect(Math.cos(face - other)).toBeLessThan(0.2);
    const roof = { x: u.x[e], z: u.z[e], layer: 1 };
    const spot = Array.from({ length: 60 }, (_, k) => ({ x: Math.floor(roof.x + Math.sin(face + ((k % 7) - 3) * 0.15) * (8 + k * 0.2)) + 0.5, z: Math.floor(roof.z + Math.cos(face + ((k % 7) - 3) * 0.15) * (8 + k * 0.2)) + 0.5 })).find((p) => {
      const at = sim.map.idx(Math.floor(p.x), Math.floor(p.z));
      return !sim.map.house[at] && sim.map.walkable(Math.floor(p.x), Math.floor(p.z), 0, ENEMY) && m.shadows!.line(sim, roof, p);
    })!;
    run(sim, 5, () => {
      u.x[i] = u.px[i] = spot.x;
      u.z[i] = u.pz[i] = spot.z;
      u.layer[i] = u.elev[i] = 0;
      for (const ev of sim.drainEvents()) if (ev.type === 'taunt') said.push(ev.text);
    });
    expect(said.join('\n')).toMatch(/Overwatch: one of them outside the /);
  });

  it('they stand and fight: from cover, giving ground a room at a time', () => {
    const did = new Set<string>();
    let [stayed, fights, lost] = [0, 0, 0];
    for (const luck of [1, 2, 3]) {
      const sim = start('hard', luck);
      const m = sim.mission!;
      const u = sim.units;
      sim.step();
      const open = new Map<number, { x: number; z: number; tick: number }>();
      let to = 0;
      run(sim, 150, () => {
        // Your two teams go from one of theirs to the next.
        if (sim.tick % 400 === 1) {
          const [q] = m.group(`pair${to++ % m.teams.length}`);
          if (q !== undefined) sim.enqueue({ type: 'attackMove', owner: PLAYER, ids: [...m.group('red'), ...m.group('blue')], x: u.x[q], z: u.z[q] });
        }
        m.teams.forEach((c, k) => {
          did.add(c.now);
          const [i] = m.group(`pair${k}`);
          if (i === undefined) return void open.delete(k);
          const f = open.get(k);
          if (!f && c.now === 'fight') open.set(k, { x: u.x[i], z: u.z[i], tick: sim.tick });
          else if (f && sim.tick - f.tick === 10 * TICK_RATE) {
            fights++;
            if (Math.hypot(u.x[i] - f.x, u.z[i] - f.z) < 9) stayed++;
          } else if (f && sim.tick - f.tick > 30 * TICK_RATE) open.delete(k);
        });
      });
      lost += m.losses;
    }
    for (const w of ['lurk', 'stalk', 'fight', 'back']) expect(did.has(w), w).toBe(true);
    expect(fights).toBeGreaterThan(5);
    expect(stayed / fights).toBeGreaterThan(0.6);
    expect(lost).toBeGreaterThan(4);
  }, 15_000);

  it('whoever holds out until dark lets the others in', () => {
    const sim = start('hard');
    const m = sim.mission!;
    sim.step();
    for (const k of [0, 1, 2]) for (const i of [...m.group(`pair${k}`)]) sim.combat.damageUnit(i, 1e6, m.group('red')[0]);
    run(sim, 0.2);
    expect(theirs(sim)).toHaveLength(6);
    sim.tick = 659 * TICK_RATE;
    run(sim, 3);
    expect(m.stage).toBe(1);
    // (Two of their teams were left: three more for each.)
    expect(theirs(sim)).toHaveLength(6 + 6);
    expect(m.teams.slice(5).every((c) => c.now === 'run')).toBe(true);
  });

  it('with nobody about they get to the fort, and doing nothing loses it', () => {
    const sim = start('normal');
    const m = sim.mission!;
    for (const g of ['red', 'blue', 'eyes']) {
      for (const i of m.group(g)) {
        sim.units.x[i] = sim.units.px[i] = 6;
        sim.units.z[i] = sim.units.pz[i] = 50 + (i % 10);
      }
    }
    run(sim, 900);
    expect(sim.result?.result).toBe('defeat');
  }, 20_000);

  it('goes on from a save as if nothing had happened', () => {
    const sim = start('normal');
    run(sim, 60);
    const back = start('normal');
    restore(back, JSON.parse(JSON.stringify(encode(sim))));
    back.afterRestore();
    expect(back.hash()).toBe(sim.hash());
    for (let k = 0; k < 300; k++) {
      sim.step();
      back.step();
    }
    expect(back.hash()).toBe(sim.hash());
  });

  it('stopping them all wins it', () => {
    const sim = start('normal');
    const m = sim.mission!;
    sim.step();
    for (const i of theirs(sim)) sim.combat.damageUnit(i, 1e6, m.group('red')[0]);
    run(sim, 1);
    expect(sim.result?.result).toBe('victory');
    expect(m.bonus).toEqual(['won', 'won', 'won']);
  });
});
