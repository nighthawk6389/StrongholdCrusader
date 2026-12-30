import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { House } from '../map';
import type { Sim } from '../sim';
import { Res } from '../structures';
import { Order, STANCE_HOLD_FIRE } from '../units';
import { UnitKind, UNIT_TYPES } from '../unitTypes';
import { ENEMY, PLAYER, type MissionScript, type Point, type Spot } from './common';
import { CHARGES, CUT_OFF, ENTRIES, layMarket, PICKUP, ROAD, START, WEST_END } from './marketGround';
import type { Mission } from './mission';

/**
 * Long Street: a mixed column drives through a market town, and we're sitting in the houses on both sides of the road.
 * Nobody fires until the ambush is sprung: charges at both ends shut the street, and the fight is about the vehicles
 * caught in between, and then about the soldiers who get out of them and come through the doors. Once the column is
 * finished, the rest of them turn up from every side, and it's down the narrow streets to the trucks.
 */

const EAST = Math.PI / 2;
const NORTH = Math.PI;
const PREPARE_SEC = 170;
const { ArmoredCar, AT, Engineer, Gunner, Marksman, Operator, Rifleman, Tank, Truck } = UnitKind;

/** What comes down the road, in this order, and how many walk beside it. */
const COLUMN = {
  easy: [ArmoredCar, Truck, Tank, Truck, ArmoredCar],
  normal: [ArmoredCar, Truck, Tank, Truck, Truck, ArmoredCar],
  hard: [ArmoredCar, Truck, Truck, Tank, Truck, Truck, ArmoredCar],
};
const ON_FOOT = { easy: 4, normal: 6, hard: 8 };
/** Who sits in the back of the trucks, one lot after another. */
const RIDERS: [number, number][][] = [
  [[Rifleman, 4], [Gunner, 1]],
  [[Operator, 4]],
  [[Rifleman, 4], [Marksman, 1]],
  [[Rifleman, 3], [Gunner, 2]],
];
/** Riflemen more or fewer in each lot. */
const EXTRA = { easy: -2, normal: -1, hard: 0 };
/** An armoured car on its own goes home after this long without a shot landing on anybody. */
const LULL_SEC = 45;
/** Tiles between one vehicle and the next, and the most a gap may grow before the front waits for the back. */
const GAP = 4.7;
const STRAGGLE = 7;
/** They come at a walk, with soldiers on foot beside them. */
const WALK = 1.75;
/** The charges under the road. */
const BLAST = { damage: 850, radius: 3.3, structDamage: 0 };
const ON_IT = 2.6;
/** Seconds before they come to their senses: after the charges, and when it starts with nothing but a shot. */
const SHOCK = { easy: 6.5, normal: 4.5, hard: 3.8 };
const STARTLED = 1.5;
/** A truck shot down to this much of its strength doesn't go any further. */
const BROKEN = 0.4;
/** Seconds the tank needs to push a heap of wreckage out of the way. */
const CLEAR_SEC = { easy: 34, normal: 27, hard: 27 };
/** So many vehicles out of the town, and it was for nothing. */
const LIMIT = 3;
/** How long the trucks wait, and how many have to be there for it to count. */
const WAIT_SEC = { easy: 170, normal: 150, hard: 135 };
const ENOUGH = 5;
/** Those who come running afterwards: seconds between one lot and the next, how many in it, and how many at a time. */
const EVERY = { easy: 17, normal: 13, hard: 11 };
const LOT = { easy: 2, normal: 3, hard: 4 };
const MOST = { easy: 6, normal: 11, hard: 16 };
/** The ones who get between you and the trucks. */
const CUTTERS = { easy: 2, normal: 4, hard: 6 };

const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
const key = (what: string, i: number): string => `${what}${i}`;
const mid = (h: House): Point => ({ x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 });

/** The house soldier i is in, or on top of (0 = out in the open). */
function house(sim: Sim, i: number): number {
  const { map, units: u } = sim;
  if (u.layer[i] === 1) return map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
  return map.indoors(u.x[i], u.z[i]);
}

function yours(sim: Sim): number[] {
  const u = sim.units;
  const out: number[] = [];
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && UNIT_TYPES[u.kind[i]].armed && !UNIT_TYPES[u.kind[i]].fly) out.push(i);
  return out;
}

/** Where your soldier nearest to this place is. */
function nearest(sim: Sim, at: Point): Point {
  const u = sim.units;
  let best: Point = { ...START };
  let d = Infinity;
  for (const i of yours(sim)) {
    const r = gap(at, { x: u.x[i], z: u.z[i] });
    if (r < d) [best, d] = [{ x: u.x[i], z: u.z[i] }, r];
  }
  return best;
}

const vehicles = (m: Mission): readonly number[] => m.group('column');

/** The heap of wreckage a vehicle has in front of it, if there is one: 0 at the east end, 1 at the west end. */
function ahead(m: Mission, x: number): number {
  let best = -1;
  CHARGES.forEach((c, k) => {
    if (m.vars[key('shut', k)] && x < c.x && (best < 0 || c.x < CHARGES[best].x)) best = k;
  });
  return best;
}

/** Everybody opens up. */
function spring(m: Mission, sim: Sim, why: string, shock = 0): void {
  if (m.vars.sprung) return;
  const u = sim.units;
  m.vars.sprung = sim.tick;
  for (const i of yours(sim)) u.stance[i] = 0;
  sim.awareness.loosen(PLAYER, 48, 54, 60);
  const walkers = m.group('walk');
  // (Nobody shoots straight with their ears ringing.)
  for (const i of [...walkers, ...vehicles(m)]) sim.rooms.dazed[i] = Math.round(shock * (0.8 + sim.rng.next() * 0.4) * TICK_RATE);
  for (const half of [walkers.filter((_, n) => n % 2 === 0), walkers.filter((_, n) => n % 2 === 1)]) squad(m, sim, half);
  delete m.groups.walk;
  m.begin(sim, 2, 'command', [], { x: 49, z: 54 });
  if (why) m.say(sim, why);
}

/** Both ends of the street go up, with whatever stands on them. */
function blow(m: Mission, sim: Sim): void {
  if (m.vars.blown) return;
  const { map, units: u } = sim;
  m.vars.blown = 1;
  const on = CHARGES.map((c) => vehicles(m).filter((i) => gap({ x: u.x[i], z: u.z[i] }, c) < ON_IT + 0.4).length);
  const caught = vehicles(m).filter((i) => u.x[i] > CHARGES[1].x - ON_IT && u.x[i] < CHARGES[0].x + ON_IT).length;
  m.settle(0, on[0] > 0 && on[1] > 0);
  CHARGES.forEach((c, k) => {
    sim.combat.blast(c.x, c.z, map.heightAt(c.x, c.z) + 0.5, PLAYER, BLAST);
    sim.emit({ type: 'explosion', x: c.x + 0.8, z: c.z - 1.6, owner: PLAYER });
    sim.awareness.shot(-1, PLAYER, c.x, c.z, false);
    for (let z = 51; z <= 56; z++) for (const x of [c.x, c.x + 1]) if (map.walkable(x, z, 0, ENEMY) && (x === c.x || z % 2)) sim.placeStructure('rubble', 0, x, z, ((x * 7 + z * 3) % 7) * 0.9);
    m.vars[key('shut', k)] = 1;
  });
  spring(m, sim, '', SHOCK[m.difficulty]);
  m.say(sim, on[0] && on[1] ? 'First one and last one, both gone! The rest are shut in. Now finish them!' : caught ? `${caught === 1 ? 'One of them is' : `${caught} of them are`} shut in between. Let them have it!` : 'The street is shut, but there’s nobody in it! They’ll have to clear the way first. Hit them while they do.');
}

/** A squad of theirs, on their feet and looking for a fight. */
function squad(m: Mission, sim: Sim, ids: readonly number[]): void {
  if (!ids.length) return;
  const k = m.vars.squads ?? 0;
  m.vars.squads = k + 1;
  m.groups[key('foot', k)] = [...ids];
  // (First they get behind something and find out where it's coming from.)
  m.vars[key('wait', k)] = sim.tick + Math.round((4 + 3 * (k % 4)) * TICK_RATE);
}

/** The men in the back of a truck get out. */
function dismount(m: Mission, sim: Sim, i: number): void {
  const u = sim.units;
  if (m.vars[key('out', i)]) return;
  m.vars[key('out', i)] = 1;
  const lot = RIDERS[(m.vars.lots ?? 0) % RIDERS.length];
  m.vars.lots = (m.vars.lots ?? 0) + 1;
  const back = { x: u.x[i] - Math.sin(u.heading[i]) * 1.8, z: u.z[i] - Math.cos(u.heading[i]) * 1.8 };
  const men = m.muster(sim, 'riders', ENEMY, back, u.heading[i] + Math.PI, lot.map(([kind, n]) => [kind, kind === Rifleman ? n + EXTRA[m.difficulty] : n]));
  for (const j of men) sim.rooms.dazed[j] = Math.round(sim.rooms.dazed[i] * 0.7);
  squad(m, sim, men);
}

/** Where they go next: into the house somebody is shooting from, up onto its roof, or after whoever is outside. */
function hunt(m: Mission, sim: Sim, k: number): void {
  const { map, units: u, tick } = sim;
  const ids = m.group(key('foot', k)).filter((i) => u.layer[i] === 0 || house(sim, i) > 0);
  if (!ids.length || tick < (m.vars[key('wait', k)] ?? 0)) return;
  m.vars[key('wait', k)] = tick + 6 * TICK_RATE + (k % 5) * 4;
  const at = { x: u.x[ids[0]], z: u.z[ids[0]] };
  const men = yours(sim);
  if (!men.length) return;
  let best: House | null = null;
  let bestScore = 0;
  let up = false;
  for (const h of map.houses) {
    const inside = men.filter((i) => house(sim, i) === h.id);
    if (!inside.length) continue;
    let others = 0;
    for (let q = 0; q < (m.vars.squads ?? 0); q++) if (q !== k && m.vars[key('at', q)] === h.id && m.group(key('foot', q)).length) others++;
    const score = 3 + Math.min(inside.length, 4) * 0.5 - gap(mid(h), at) * 0.13 - others * 1.2 + (m.vars[key('at', k)] === h.id ? 0.6 : 0);
    if (score > bestScore) [best, bestScore, up] = [h, score, inside.every((i) => u.layer[i] === 1)];
  }
  const near = men.reduce((a, b) => (gap(at, { x: u.x[a], z: u.z[a] }) < gap(at, { x: u.x[b], z: u.z[b] }) ? a : b));
  const out = !house(sim, near) && gap(at, { x: u.x[near], z: u.z[near] }) < 14;
  m.vars[key('at', k)] = best && !out ? best.id : 0;
  if (best && !out) {
    const c = up ? mid(best) : map.floorNear(best.id, mid(best).x, mid(best).z);
    // (Who's in already stays in, and goes on looking.)
    const go = ids.filter((i) => house(sim, i) !== best!.id || (up && u.layer[i] === 0));
    if (go.length) sim.enqueue({ type: 'move', owner: ENEMY, ids: go, x: c.x, z: c.z, layer: up ? 1 : 0 });
  } else sim.enqueue({ type: 'attackMove', owner: ENEMY, ids, x: u.x[near], z: u.z[near] });
}

/** Up and down the street in front of the house somebody's in, where it can see in at the windows (and they can see it); or straight at whoever's outside. */
function prowl(m: Mission, sim: Sim, i: number): { x: number; z: number } {
  const to = nearest(sim, { x: sim.units.x[i], z: sim.units.z[i] });
  const h = sim.map.houses[sim.map.house[sim.map.idx(Math.floor(to.x), Math.floor(to.z))] - 1];
  if (!h || h.z0 > 60 || h.z0 + h.h < 48) return to;
  m.vars[key('turn', i)] = 1 - (m.vars[key('turn', i)] ?? 0);
  return { x: mid(h).x + (m.vars[key('turn', i)] ? 6 : -6), z: 54 };
}

function drive(m: Mission, sim: Sim): void {
  const u = sim.units;
  const column = vehicles(m);
  const sprung = !!m.vars.sprung;
  const tank = column.find((i) => u.kind[i] === Tank);
  let before: number | null = null;
  column.forEach((i, n) => {
    // (The driver has a foot on the floor and no eyes for anything but the road.)
    u.suppressed[i] = 0;
    const at = { x: u.x[i], z: u.z[i] };
    const truck = u.kind[i] === Truck;
    if (truck && sprung && !m.vars[key('broken', i)] && u.hp[i] <= UNIT_TYPES[Truck].hp * BROKEN) {
      m.vars[key('broken', i)] = 1;
      dismount(m, sim, i);
    }
    const stop = (): void => {
      if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
    };
    if (m.vars[key('broken', i)]) return stop();
    const heap = ahead(m, at.x);
    if (heap >= 0) {
      if (truck) dismount(m, sim, i);
      const end = CHARGES[heap].x - 3.4;
      if (i === tank) {
        // The tank gets up to it and pushes, whoever is in its way.
        if (at.x > end - 2.2) {
          stop();
          m.vars.push = (m.vars.push ?? 0) + TICK_SEC;
          m.vars.pushing = sim.tick;
          if (m.vars.push >= CLEAR_SEC[m.difficulty]) clear(m, sim, heap);
        } else if ((sim.tick + i) % 5 === 0 && u.order[i] !== Order.Move && sim.setDestination(i, end, 53.5, 0)) u.order[i] = Order.Move;
        return;
      }
      // An armoured car with nobody left to clear the way for it goes round by the lanes, and comes looking for you.
      if (!truck && tank === undefined) {
        if (gap(at, WEST_END) < 4) return gone(m, sim, i);
        // (With nobody to shoot at for a good while, or getting nowhere, it gives up and goes back the way it came.)
        m.vars.alone ??= sim.tick;
        if (sim.tick - (m.vars.fought ?? 0) > LULL_SEC * TICK_RATE || sim.tick - m.vars.alone > 2 * LULL_SEC * TICK_RATE) {
          if (u.order[i] !== Order.Move && sim.setDestination(i, WEST_END.x, WEST_END.z, 0)) u.order[i] = Order.Move;
        } else if ((sim.tick + i) % (6 * TICK_RATE) === 0) sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: [i], ...prowl(m, sim, i) });
        return;
      }
      // Everybody else pulls up behind whoever is in front, and shoots back from there.
      if (at.x > end - 3 || (before !== null && u.x[before] - at.x < GAP * 0.8)) stop();
      else if (u.order[i] !== Order.Move && (sim.tick + i) % 5 === 0 && sim.setDestination(i, end, 54, 0)) u.order[i] = Order.Move;
      before = i;
      return;
    }
    let k = m.vars[key('leg', i)] ?? 0;
    if (gap(at, ROAD[k]) < 3) {
      k++;
      if (k >= ROAD.length) return gone(m, sim, i);
      m.vars[key('leg', i)] = k;
      stop();
    }
    const behind = column[n + 1];
    const close = before !== null && gap(at, { x: u.x[before], z: u.z[before] }) < (sprung ? GAP * 0.7 : GAP) && u.x[before] > at.x;
    const waits = !sprung && behind !== undefined && at.x - u.x[behind] > STRAGGLE && at.x > 10;
    if (close || waits) stop();
    else if (u.order[i] !== Order.Move && (sim.tick + i) % 5 === 0 && sim.setDestination(i, ROAD[k].x, ROAD[k].z, 0)) u.order[i] = Order.Move;
    before = i;
  });
}

/** One of them is out of the town and away. */
function gone(m: Mission, sim: Sim, i: number): void {
  m.vars.escaped = (m.vars.escaped ?? 0) + 1;
  m.settle(1, false);
  m.vanish(sim, i);
  const left = LIMIT - m.vars.escaped;
  if (left > 0) m.say(sim, `One of them is out of the town and away. ${left === 1 ? 'One more, and this was for nothing.' : 'Don’t let the others follow it!'}`);
}

/** The tank has pushed the wreckage aside. */
function clear(m: Mission, sim: Sim, heap: number): void {
  const c = CHARGES[heap];
  for (const s of [...sim.structures]) if (s.kind === 'rubble' && Math.abs(s.tx - c.x) < 3) sim.removeStructure(s);
  m.vars[key('shut', heap)] = 0;
  m.vars.push = 0;
  m.say(sim, 'The tank has pushed its way through! They’re moving again. Stop them!');
}

/** The ones on foot keep up with the first vehicles, a file on either side. */
function walk(m: Mission, sim: Sim): void {
  const u = sim.units;
  if (sim.tick % 10) return;
  m.group('walk').forEach((i, n) => {
    const with_ = vehicles(m)[Math.floor(n / 4)];
    if (with_ === undefined) return;
    const x = u.x[with_] + 1.6 - 1.5 * Math.floor((n % 4) / 2);
    const z = n % 2 ? 56.3 : 51.7;
    if (Math.hypot(x - u.x[i], z - u.z[i]) > 1 && x > u.x[i] - 1) {
      if (sim.setDestination(i, Math.min(106, x + 1.5), z, 0)) u.order[i] = Order.Move;
    } else if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
  });
}

/** More of them, from all over the district. */
function reinforce(m: Mission, sim: Sim): void {
  const sec = m.seconds(sim);
  const u = sim.units;
  if (sim.tick < (m.vars.next ?? 0)) return;
  m.vars.next = sim.tick + EVERY[m.difficulty] * TICK_RATE;
  let there = 0;
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === ENEMY && !UNIT_TYPES[u.kind[i]].vehicle) there++;
  if (there >= MOST[m.difficulty]) return;
  const n = m.vars.waves ?? 0;
  m.vars.waves = n + 1;
  const from = ENTRIES[n % (sec < 25 ? 2 : sec < 60 ? 3 : 4)];
  const kinds: [number, number][] = n % 3 === 2 ? [[Rifleman, LOT[m.difficulty] - 1], [Gunner, 1]] : [[Rifleman, LOT[m.difficulty]]];
  squad(m, sim, m.muster(sim, 'more', ENEMY, from, Math.atan2(PICKUP.x - from.x, PICKUP.z - from.z), kinds));
  m.vars[key('wait', m.vars.squads - 1)] = 0;
  if (n === 1 && m.difficulty !== 'easy') m.muster(sim, 'gunCar', ENEMY, ENTRIES[1], -EAST, [[ArmoredCar, m.difficulty === 'hard' ? 2 : 1]]);
  if (n < 4) m.say(sim, [`More of them, coming in ${from.name}!`, `Another lot, ${from.name}. Keep moving!`, `And ${from.name} as well. They’re everywhere.`, 'They just keep coming. Go, go!'][n]);
}

export const market: MissionScript = {
  info: {
    key: 'market',
    title: 'Long Street',
    brief: 'A column of trucks, armoured cars and a tank is coming through the market town, and you’re waiting in the houses. Shut the street, finish them, and get out on foot.',
    views: 'Command, on foot, close quarters',
    bonus: ['Catch the first and the last vehicle with the charges', 'Not one vehicle gets out of the town', 'Lose no more than five soldiers'],
    seed: 6161,
  },
  stages: [
    {
      title: 'Set the ambush',
      text: 'Send your people into the houses along Long Street, or up the steps onto the roofs. Nobody will notice them there, and they all hold their fire until you spring it. The two circles are the charges under the road: one for each end of the trap.',
    },
    {
      title: 'Let them drive in',
      text: 'Wait. When enough of them are between the two charges, spring it: both ends of the street go up, and everybody opens fire. Best of all is with the first one on the far charge and the last one on the near one.',
    },
    {
      title: 'Finish the column',
      text: 'Shoot the trucks and cars to a standstill. If you leave the tank alone, it pushes the wreckage aside and they all get away, so get your rockets on it. Their soldiers are coming into the houses after you: watch the doors.',
    },
    {
      title: 'Get to the trucks',
      mark: 'The trucks',
      text: 'The whole district heard that, and more of them are coming from every side. Take everybody south through the narrow streets to the trucks. They can’t wait for long.',
    },
  ],
  base: START,
  foe: WEST_END,
  map: (seed) => layMarket(seed),
  builds: 'traps',

  setUp(m, sim) {
    const eco = sim.economy.player(PLAYER);
    eco.funds = 20;
    eco.stock[Res.Steel] = 12;
    eco.stock[Res.Fuel] = 4;
    // (Anybody who's in the campaign's squad could be among them one day: the same kinds as everywhere.)
    m.muster(sim, 'red', PLAYER, { x: START.x - 6, z: START.z }, NORTH, [[Rifleman, 4], [Gunner, 1]]);
    m.muster(sim, 'blue', PLAYER, { x: START.x + 6, z: START.z }, NORTH, [[Rifleman, 4], [Gunner, 1]]);
    m.muster(sim, 'hunters', PLAYER, { x: START.x + 1, z: START.z + 1 }, NORTH, [[AT, 3], [Engineer, 1]]);
    m.muster(sim, 'ops', PLAYER, { x: START.x - 1, z: START.z + 4 }, NORTH, [[Operator, 4]]);
    m.muster(sim, 'eyes', PLAYER, { x: START.x + 4, z: START.z + 4 }, NORTH, [[Marksman, 2]]);
    const u = sim.units;
    for (const i of yours(sim)) u.stance[i] = STANCE_HOLD_FIRE;
    for (const i of m.group('ops')) sim.grenades.flash[i] = 2;
    // A grenade for everybody who can be trusted with one.
    for (const i of [...m.group('red'), ...m.group('blue'), ...m.group('ops')]) if (u.kind[i] !== Gunner) sim.grenades.frag[i] = 1;
    // (Our people have been here since the morning and have looked into every room.)
    for (const h of sim.map.houses) sim.rooms.familiar(PLAYER, h.id);
    // They're driving through, not standing guard.
    sim.awareness.minds.delete(ENEMY);
    m.places = ['Hotel', 'Bakery', 'Tea house', 'Cobbler'].flatMap((n) => sim.map.houses.filter((h) => h.name === n).map(mid));
    sim.holdClock = phaseStartSec('day') + 16;
  },

  unseen: (m, sim, i) => !m.vars.sprung && house(sim, i) > 0,

  pace(m, sim, i) {
    const u = sim.units;
    return u.owner[i] === ENEMY && !m.vars.sprung && UNIT_TYPES[u.kind[i]].vehicle ? Math.min(1, WALK / UNIT_TYPES[u.kind[i]].speed) : 1;
  },

  action(m, sim) {
    if (m.stage === 0) return 'We’re ready';
    if (m.stage === 1) return 'Spring the ambush';
    if (m.stage === 2) return m.vars.blown ? null : 'Blow the charges';
    const spot = m.spots[0];
    return spot && spot.inside.length >= ENOUGH && spot.inside.length < yours(sim).length ? `Leave now, with ${spot.inside.length} of ${yours(sim).length}` : null;
  },

  urgent: (m) => m.stage < 3,

  act(m, sim) {
    if (m.stage === 0) m.ready = true;
    else if (m.stage < 3) blow(m, sim);
    else if ((m.spots[0]?.inside.length ?? 0) >= ENOUGH) m.ready = true;
  },

  update(m, sim) {
    const u = sim.units;
    const men = yours(sim);
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], START, [m.group('red'), m.group('blue'), m.group('hunters'), m.group('ops'), m.group('eyes')]);
      m.say(sim, 'They’ll be here in under three minutes: trucks, armoured cars and a tank, with soldiers of every kind. Get everybody into the houses, and off the street.');
    }
    if (!men.length) return sim.finish('defeat', 'The ambush failed. There’s nobody left.');
    if (m.losses > 5) m.settle(2, false);
    const charges = (): Spot[] =>
      CHARGES.map((c, k) => {
        const on = m.stage === 1 && vehicles(m).some((i) => gap({ x: u.x[i], z: u.z[i] }, c) < ON_IT);
        return { x: c.x, z: c.z, r: ON_IT, label: k ? 'Near charge' : 'Far charge', inside: [], need: 0, done: on, hint: on ? 'They’re on it' : 'Buried here' };
      });
    if (m.stage === 0) {
      m.timer = Math.max(0, PREPARE_SEC - m.seconds(sim));
      m.spots = charges();
      const out = men.filter((i) => !house(sim, i)).length;
      m.note = { text: out ? `${out} of your ${men.length} are still out in the open` : 'Everybody is out of sight', good: !out };
      if (m.ready || m.timer <= 0) {
        COLUMN[m.difficulty].forEach((kind, n) => m.muster(sim, 'column', ENEMY, { x: WEST_END.x + 14 - n * 2.6, z: WEST_END.z }, EAST, [[kind, 1]]));
        m.muster(sim, 'walk', ENEMY, { x: WEST_END.x + 13, z: WEST_END.z + 3 }, EAST, [[Rifleman, ON_FOOT[m.difficulty]]]);
        m.vars.all = vehicles(m).length;
        m.places = [];
        m.ready = false;
        m.begin(sim, 1, 'command', [], CHARGES[1]);
        m.say(sim, out ? 'Engines, in the west. Here they come, and there are still people of ours outside! Get them in!' : 'Engines, in the west. Here they come. Nobody moves, nobody fires.');
      }
      return;
    }
    const hp = vehicles(m).reduce((n, i) => n + u.hp[i], 0) + m.group('walk').reduce((n, i) => n + u.hp[i], 0);
    if (m.stage === 1) {
      m.spots = charges();
      drive(m, sim);
      walk(m, sim);
      const between = vehicles(m).filter((i) => u.x[i] > CHARGES[1].x - ON_IT && u.x[i] < CHARGES[0].x + ON_IT).length;
      m.note = { text: `${between} of their ${m.vars.all} vehicles between the charges`, good: between >= m.vars.all - 1 };
      // Somebody couldn't wait, or was standing in the road.
      const hit = hp < (m.vars.hp ?? hp) - 0.5;
      const seen = men.some((i) => sim.vision.seen[ENEMY][i] === 1);
      if (hit || seen) spring(m, sim, seen && !hit ? 'They’ve seen somebody! So much for the surprise. Blow the charges and give them everything!' : 'That’s it, it’s on! Blow the charges before they’re through!', seen ? 0 : STARTLED);
      else if (vehicles(m).length < m.vars.all) spring(m, sim, 'The first one is through already! Blow the charges, quick!');
      m.vars.hp = hp;
      return;
    }
    for (let k = 0; k < (m.vars.squads ?? 0); k++) hunt(m, sim, k);
    drive(m, sim);
    const tank = vehicles(m).find((i) => u.kind[i] === Tank);
    const got = m.vars.escaped ?? 0;
    if (got >= LIMIT) return sim.finish('defeat', 'Too many of them got through the town.');
    if (m.stage === 2) {
      m.spots = m.vars.blown ? [] : charges();
      let life = 0;
      for (let i = 0; i < u.count; i++) if (u.alive[i]) life += u.hp[i];
      if (life < (m.vars.life ?? Infinity) - 0.5) m.vars.fought = sim.tick;
      m.vars.life = life;
      // Trucks that are shut in, with no tank left to clear the way, aren't going anywhere: their drivers run for it.
      if (tank === undefined) for (const i of vehicles(m)) if (u.kind[i] === Truck && ahead(m, u.x[i]) >= 0 && m.vars[key('out', i)]) m.vars[key('broken', i)] = 1;
      const left = vehicles(m).filter((i) => !m.vars[key('broken', i)]);
      const pushing = tank !== undefined && sim.tick - (m.vars.pushing ?? -99) < 10;
      m.marker = tank !== undefined && m.vars.blown ? { x: u.x[tank], z: u.z[tank] } : null;
      m.note = pushing
        ? { text: `The tank is clearing the way: ${Math.ceil(CLEAR_SEC[m.difficulty] - m.vars.push)} s`, good: false }
        : { text: `${left.length} of ${m.vars.all} vehicles left${got ? `, ${got} got away` : ''}`, good: !got };
      if (pushing && !m.vars.toldPush) {
        m.vars.toldPush = 1;
        m.say(sim, 'The tank is pushing the wreckage out of the way. Rockets, now!');
      }
      if (left.length) return;
      m.settle(0, false);
      m.settle(1, true);
      m.begin(sim, 3, 'command', [], PICKUP);
      m.say(sim, 'That was the last of them. But everybody between here and the hills heard it. Get out of there: the trucks are at the south end of the town. Careful, some of them are trying to cut you off.');
      m.vars.next = sim.tick + 3 * TICK_RATE;
      const cut = m.muster(sim, 'cutters', ENEMY, CUT_OFF[0], -EAST, [[Rifleman, CUTTERS[m.difficulty] - 1], [Gunner, 1]]);
      squad(m, sim, cut);
      m.vars[key('wait', m.vars.squads - 1)] = sim.tick + 24 * TICK_RATE;
      sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: cut, ...CUT_OFF[1] });
      return;
    }
    // Out, with everybody who can still walk.
    m.timer = Math.max(0, WAIT_SEC[m.difficulty] - m.seconds(sim));
    reinforce(m, sim);
    if (sim.tick % (5 * TICK_RATE) === 0) for (const i of m.group('gunCar')) sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: [i], ...nearest(sim, { x: u.x[i], z: u.z[i] }) });
    const spot = m.check(sim, PICKUP, 6, men, men.length, 'The trucks', 'Everybody here');
    m.spots = [spot];
    m.marker = { ...PICKUP };
    m.note = { text: `${spot.inside.length} of ${men.length} at the trucks`, good: spot.inside.length >= men.length / 2 };
    if (m.timer < 40 && !m.vars.hurry) {
      m.vars.hurry = 1;
      m.say(sim, 'We can’t hold the trucks much longer. Forty seconds, and we’re gone.');
    }
    if (spot.done || m.ready || m.timer <= 0) {
      const back = spot.inside.length;
      m.losses += men.length - back;
      if (back < Math.min(ENOUGH, men.length) || back === 0) return sim.finish('defeat', 'The trucks had to leave without them.');
      m.settle(2, m.losses <= 5);
      sim.finish('victory', back === men.length ? 'Everybody who can walk is on the trucks. Nothing is left of that column.' : `${back} of them are on the trucks. The others didn’t make it in time.`);
    }
  },
};
