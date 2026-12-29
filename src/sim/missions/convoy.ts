import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import { Res, type Structure } from '../structures';
import { Order } from '../units';
import { UnitKind, UNIT_TYPES } from '../unitTypes';
import { ENEMY, PLAYER, Site, type MissionScript, type Point } from './common';
import type { Mission } from './mission';

const base = { x: 44, z: 64 };
const foe = { x: 112, z: 64 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
const PREPARE_SEC = 150;

/** The ridge, and the two gaps through it. */
const RIDGE = 66;
const NORTH: [number, number] = [36, 43];
const SOUTH: [number, number] = [88, 95];
/** Each road, from where they come in to where they get away. The third step is the gap. */
const ROADS: Point[][] = [
  [{ x: 88, z: 62 }, { x: 78, z: 42 }, { x: RIDGE, z: 39.5 }, { x: 52, z: 42 }, { x: 28, z: 56 }, { x: 5, z: 64 }],
  [{ x: 88, z: 66 }, { x: 80, z: 90 }, { x: RIDGE, z: 91.5 }, { x: 52, z: 88 }, { x: 28, z: 72 }, { x: 5, z: 64 }],
];
const GAP = 3.2;
/** A truck shot down to this much of its strength doesn't go any further. (The command post gives out sooner, so there's something left to take.) */
const BROKEN = 0.4;
const BROKEN_POST = 0.65;
/** How many trucks try it. */
const TRUCKS = { easy: 3, normal: 4, hard: 4 };
/** Seconds somebody has to stand next to it to drive it off. */
const TAKE_SEC = 1.6;
/** Seconds their men need at a ditch to fill it in, when both passes are shut (three times that with nobody left to dig). */
const FILL_SEC = 20;

const key = (what: string, i: number): string => `${what}${i}`;

/** Which road can still be driven. */
function open(sim: Sim, road: number): boolean {
  const { map } = sim;
  const [a, b] = road ? SOUTH : NORTH;
  for (let x = RIDGE - 4; x <= RIDGE + 4; x++) {
    let free = 0;
    for (let z = a; z <= b; z++) free = map.walkable(x, z, 0, ENEMY) ? free + 1 : 0;
    if (free === 0) {
      let any = false;
      for (let z = a; z <= b && !any; z++) any = map.walkable(x, z, 0, ENEMY);
      if (!any) return false;
    }
  }
  return true;
}

/** Ditches of yours across a road's pass. */
function ditches(sim: Sim, road: number): Structure[] {
  const [a, b] = road ? SOUTH : NORTH;
  return sim.structures.filter((s) => s.kind === 'ditch' && s.owner === PLAYER && Math.abs(s.tx - RIDGE) <= 5 && s.tz >= a - 3 && s.tz <= b + 3);
}

/** The men in the back of a truck get out. */
function dismount(m: Mission, sim: Sim, i: number): number[] {
  const u = sim.units;
  if (m.vars[key('out', i)]) return [];
  m.vars[key('out', i)] = 1;
  return m.muster(sim, 'escort', ENEMY, { x: u.x[i] - Math.sin(u.heading[i]) * 1.8, z: u.z[i] - Math.cos(u.heading[i]) * 1.8 }, u.heading[i] + Math.PI, [[UnitKind.Rifleman, m.many(3)]]);
}

/** Both passes are shut: they get out and fill in a ditch, unless you keep them from it. */
function dig(m: Mission, sim: Sim, column: number[]): void {
  const u = sim.units;
  const road = m.vars.road;
  if (sim.tick % 10 !== 0 || open(sim, road)) return;
  const dug = ditches(sim, road);
  if (!dug.length) {
    if (ditches(sim, 1 - road).length) m.vars.road = 1 - road;
    return;
  }
  const way = ROADS[road];
  if (!column.some((i) => Math.hypot(u.x[i] - way[1].x, u.z[i] - way[1].z) < 9)) return;
  if (m.vars.dug === undefined) {
    m.vars.dug = 0;
    m.say(sim, 'Both passes are shut, and they know it. Their men are getting out to fill in your ditch. This is your chance.');
  }
  for (const i of column) if (u.kind[i] === UnitKind.Truck) dismount(m, sim, i);
  const digging = m.group('escort').some((i) => dug.some((s) => Math.hypot(u.x[i] - s.tx - 0.5, u.z[i] - s.tz - 0.5) < 4));
  if (!digging && sim.tick % (4 * TICK_RATE) === 0) m.sendAt(sim, 'escort', way[2].x + 4, way[2].z);
  m.vars.dug += (10 * TICK_SEC) / (digging ? 1 : 3);
  if (m.vars.dug < FILL_SEC) return;
  for (const s of dug) sim.damageStructure(s, s.hp + 1);
  m.vars.dug = 0;
  for (const i of column) if (u.x[i] > RIDGE + 1) m.vars[key('at', i)] = Math.min(m.vars[key('at', i)] ?? 0, 1);
  m.say(sim, 'They’ve filled in the ditch. Here they come.');
}

/** Under fire: a truck keeps going until its engine gives out. Then whoever is in the back gets out and fights. */
function limp(m: Mission, sim: Sim, i: number): void {
  const u = sim.units;
  // (The driver has a foot on the floor and no eyes for anything but the road.)
  u.suppressed[i] = 0;
  if (m.vars[key('broken', i)] || u.hp[i] > UNIT_TYPES[UnitKind.Truck].hp * (i === m.vars.command ? BROKEN_POST : BROKEN)) return;
  m.vars[key('broken', i)] = 1;
  u.order[i] = Order.Idle;
  const near = nearest(sim, u.x[i], u.z[i]);
  for (const j of dismount(m, sim, i)) sim.awareness.alarm(j, near.x, near.z, 4);
  // The nearest of the armor stays with it.
  const far = (j: number): number => Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]);
  const [guard] = m.group('convoy').filter((j) => u.kind[j] !== UnitKind.Truck && !m.vars[key('stays', j)] && far(j) < 26).sort((a, b) => far(a) - far(b));
  if (guard !== undefined) m.vars[key('stays', guard)] = 1;
  if (i === m.vars.command) {
    // (In one piece is what it's wanted in.)
    sim.combat.spared = i;
    m.say(sim, 'Their command post has stopped, and the driver is running for it. Clear the men around it, then send somebody to the truck.');
  } else if (!m.vars.stopped) m.say(sim, 'One truck has stopped for good. Watch the men getting out of it.');
  m.vars.stopped = 1;
}

function drive(m: Mission, sim: Sim): void {
  const u = sim.units;
  const all = m.group('convoy').filter((i) => u.owner[i] === ENEMY);
  // Anybody hit? They put their foot down and shoot back on the move: they stop for nobody.
  let hp = 0;
  for (const i of all) hp += u.hp[i];
  const hit = hp < (m.vars.hp ?? hp) - 0.5;
  m.vars.hp = hp;
  if (hit && !m.vars.contact) {
    m.vars.contact = 1;
    m.say(sim, 'They’re not stopping! The trucks are trying to drive right through. Don’t let them past!');
  }
  for (const i of all) {
    if (u.kind[i] === UnitKind.Truck) limp(m, sim, i);
    else if (m.vars[key('stays', i)] && (sim.tick + i) % (3 * TICK_RATE) === 0) {
      // (Whoever comes close is shot at from where it stands. It only goes looking when nobody does.)
      const at = nearest(sim, u.x[i], u.z[i]);
      if (Math.hypot(at.x - u.x[i], at.z - u.z[i]) < 15) u.order[i] = Order.Idle;
      else sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: [i], x: at.x, z: at.z });
    }
  }
  const column = all.filter((i) => !m.vars[key('stays', i)] && !m.vars[key('broken', i)]);
  // The way is blocked: turn round and take the other one.
  if (sim.tick % 10 === 0) {
    const road = m.vars.road;
    if (!open(sim, road) && open(sim, 1 - road)) {
      m.vars.road = 1 - road;
      m.vars.turned = sim.tick;
      const caught = column.some((i) => u.x[i] > RIDGE && u.x[i] < 100);
      m.say(sim, caught ? 'The road is shut in front of them. They’re turning round for the other pass.' : `They’ve noticed that. Now they’ll come through the ${road ? 'north' : 'south'} pass.`);
      for (const i of column) if (u.x[i] > RIDGE + 1) m.vars[key('at', i)] = 0;
    }
  }
  dig(m, sim, column);
  const turning = m.vars.turned !== undefined && (sim.tick - m.vars.turned) * TICK_SEC < 5 && column.some((i) => u.x[i] < 100);
  let ahead: number | null = null;
  for (const i of column) {
    if (turning) {
      if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
      ahead = i;
      continue;
    }
    const way = ROADS[m.vars.road];
    let k = m.vars[key('at', i)] ?? 0;
    if (Math.hypot(u.x[i] - way[k].x, u.z[i] - way[k].z) < 3.5) {
      k++;
      if (k >= way.length) {
        // Off the edge of the map.
        if (u.kind[i] === UnitKind.Truck) {
          m.vars.escaped = (m.vars.escaped ?? 0) + 1;
          m.settle(1, false);
          if (i === m.vars.command) m.settle(0, false);
          m.say(sim, i === m.vars.command ? 'The command truck got away.' : 'A truck got past you.');
        }
        m.vanish(sim, i);
        m.vars.hp = 0;
        for (const j of m.groups.convoy) if (u.alive[j] && u.owner[j] === ENEMY) m.vars.hp += u.hp[j];
        continue;
      }
      m.vars[key('at', i)] = k;
      u.order[i] = Order.Idle;
    }
    // Keep your distance, and wait for whoever is in front.
    const close = ahead !== null && Math.hypot(u.x[ahead] - u.x[i], u.z[ahead] - u.z[i]) < GAP && u.order[ahead] !== Order.Control;
    if (close) {
      if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
    } else if (u.order[i] !== Order.Move && (sim.tick + i) % 5 === 0 && sim.setDestination(i, way[k].x, way[k].z, 0)) u.order[i] = Order.Move;
    ahead = i;
  }
}

/** The player's soldier nearest to a spot. */
function nearest(sim: Sim, x: number, z: number): Point {
  const u = sim.units;
  let best = { x: base.x, z: base.z };
  let d = Infinity;
  for (let i = 0; i < u.count; i++) {
    if (!u.alive[i] || u.owner[i] !== PLAYER || !UNIT_TYPES[u.kind[i]].armed) continue;
    const r = Math.hypot(u.x[i] - x, u.z[i] - z);
    if (r < d) {
      d = r;
      best = { x: u.x[i], z: u.z[i] };
    }
  }
  return best;
}

export const convoy: MissionScript = {
  info: {
    key: 'convoy',
    title: "Dead Man's Road",
    brief: 'A supply convoy that stops for nobody, and two passes through the ridge. Close one, mine the other, and stop the trucks before they’re past you.',
    views: 'Command, on foot, demolitions',
    bonus: ['Take the command truck in one piece', 'Not one truck gets through', 'Lose fewer than four soldiers'],
    seed: 9091,
  },
  stages: [
    {
      title: 'Set the ambush',
      mark: 'They come through here',
      text: 'They like the north pass. The rock above it is rigged: send a soldier to bring it down, and they have to go south, past an old fuel stop. Lay mines and ditches from the Build menu, and put your people where they can fire at the road for a long time.',
    },
    {
      title: 'Stop the convoy',
      mark: 'Truck',
      text: 'The trucks stop for nobody, so shoot them to a standstill before they’re through: if two get away, you’ve lost. The marked one is the command post. Once it has stopped, send somebody to it and it’s yours.',
    },
  ],
  base,
  foe,
  map: (seed) => ({
    width: 128,
    height: 128,
    seed,
    duneScale: 1.1,
    rockiness: 0.72,
    wildTrees: 10,
    clearings: [
      { ...base, r: 7 },
      { ...foe, r: 8 },
      { x: 76, z: 91, r: 6 },
      { x: 54, z: 90, r: 5 },
      { x: 78, z: 41, r: 5 },
      { x: 54, z: 41, r: 5 },
    ],
    ridges: [
      {
        x: RIDGE,
        w: 6,
        gaps: [
          [NORTH[0] - 1, NORTH[1] + 1],
          [SOUTH[0] - 1, SOUTH[1] + 1],
        ],
      },
    ],
    oases: [{ x: 24, z: 28, r: 3.5 }],
    extraOases: 1,
    oilPatches: 1,
    groves: [{ x: 40, z: 96, r: 4 }],
    outcrops: [
      { x: 58, z: 34, r: 1.8 },
      { x: 58, z: 49, r: 1.8 },
      { x: 59, z: 83, r: 1.8 },
      { x: 58, z: 98, r: 1.8 },
      { x: 73, z: 33, r: 1.7 },
      { x: 72, z: 99, r: 1.7 },
    ],
    tint: { hue: -0.012, sat: 0.05, light: -0.03 },
  }),
  builds: 'traps',

  setUp(m, sim) {
    const { map } = sim;
    // The road itself: nothing in the way.
    const rock = new Site(sim, 0, { x: 0, z: 0 });
    for (let z = NORTH[0] - 1; z >= NORTH[0] - 6; z--) {
      if (!map.walkable(RIDGE - 4, z, 0, PLAYER)) continue;
      const s = rock.put('charges', RIDGE - 4, z);
      if (!s) continue;
      const tiles: number[] = [];
      for (let q = NORTH[0] - 2; q <= NORTH[1] + 2; q++) for (const x of [RIDGE, RIDGE + 1]) if (map.walkable(x, q, 0, 0)) tiles.push(map.idx(x, q));
      sim.devices.falls.set(s.id, tiles);
      m.goal = [s.id];
      break;
    }
    // An old filling station on the south road.
    for (const [x, z] of [[60, 88], [61, 88], [60, 95], [61, 95], [71, 88], [72, 88], [71, 95], [56, 93], [57, 93]]) rock.put('drums', x, z);
    const eco = sim.economy.player(PLAYER);
    eco.funds = 60;
    eco.stock[Res.Steel] = 30;
    eco.stock[Res.Fuel] = 12;
    if (m.has('stores')) {
      eco.funds += 140;
      eco.stock[Res.Steel] += 20;
    }
    if (m.kit.includes('supplies')) {
      eco.funds += 160;
      eco.stock[Res.Steel] += 25;
    }
    m.muster(sim, 'team', PLAYER, base, EAST, [
      [UnitKind.Rifleman, 8],
      [UnitKind.Gunner, 2],
      [UnitKind.Engineer, 2],
      [UnitKind.AT, 2],
      [UnitKind.Marksman, 2],
    ]);
    sim.holdClock = phaseStartSec('dusk') + 8;
    m.vars.road = 0;
  },

  update(m, sim) {
    const u = sim.units;
    const team = m.group('team');
    if (m.stage < 0) {
      // (Nobody picked out yet: on phones the Build button makes way for whoever is.)
      m.begin(sim, 0, 'command', [], base, [team]);
      m.say(sim, 'They’ll be here in two and a half minutes. The north pass is the short way, so that’s the one they like. You choose where to meet them.');
    }
    if (m.stage === 0) {
      m.timer = Math.max(0, PREPARE_SEC - m.seconds(sim));
      if (!open(sim, 0)) m.vars.road = 1;
      const way = ROADS[m.vars.road][2];
      m.marker = { ...way };
      m.note = { text: `They’ll come by the ${m.vars.road ? 'south' : 'north'} pass`, good: true };
      if (m.ready || m.timer <= 0) {
        const kinds = [UnitKind.ArmoredCar, ...Array.from({ length: TRUCKS[m.difficulty] }, () => UnitKind.Truck), UnitKind.Tank];
        if (m.difficulty === 'hard') kinds.splice(2, 0, UnitKind.ArmoredCar);
        if (m.difficulty === 'easy') kinds.pop();
        kinds.forEach((k, n) => {
          m.muster(sim, 'convoy', ENEMY, { x: foe.x + n * GAP, z: foe.z }, WEST, [[k, 1]]);
        });
        const trucks = m.group('convoy').filter((i) => u.kind[i] === UnitKind.Truck);
        m.vars.command = trucks[trucks.length >> 1];
        m.begin(sim, 1, 'command', [], base);
        m.say(sim, 'I hear engines in the east. Here they come.');
      }
    } else {
      drive(m, sim);
      const cmd = m.vars.command;
      // (One that has broken down, with nobody left to look after it, is done for. The command post you'll want to fetch.)
      const trucks = m.group('convoy').filter((i) => u.kind[i] === UnitKind.Truck && u.owner[i] === ENEMY && (i === cmd || !m.vars[key('broken', i)] || m.count(sim, ENEMY, { x: u.x[i], z: u.z[i] }, 10) > 0));
      const alive = u.alive[cmd] === 1 && m.group('convoy').includes(cmd);
      if (!alive) m.settle(0, false);
      if (m.losses >= 4) m.settle(2, false);
      const next = alive && u.owner[cmd] === ENEMY ? cmd : trucks[0];
      const waiting = next === cmd && next !== undefined && !!m.vars[key('broken', cmd)];
      m.spots = [];
      m.note = null;
      if (waiting) {
        // Whoever stands next to it with nobody shooting at them has it going in no time.
        const post = m.check(sim, { x: u.x[cmd], z: u.z[cmd] }, 1.7, team, 1, 'Command post', 'Send somebody to it');
        const watched = m.count(sim, ENEMY, post, 7) > 0;
        if (watched) post.hint = 'Clear the men around it first';
        m.vars.taking = post.done && !watched ? (m.vars.taking ?? 0) + TICK_SEC : 0;
        if (m.vars.taking >= TAKE_SEC) sim.devices.takeTruck(post.inside[0], cmd);
        m.spots = [post];
        m.note = { text: watched ? 'Clear the men around the command post' : post.done ? 'Getting the truck going' : 'Send somebody to the command post', good: !watched };
      }
      m.marker = next !== undefined ? { x: u.x[next], z: u.z[next] } : null;
      // Those on foot go after whoever is shooting at them.
      if (sim.tick % (6 * TICK_RATE) === 0 && m.group('escort').length) {
        const [e] = m.group('escort');
        const at = nearest(sim, u.x[e], u.z[e]);
        if (Math.hypot(at.x - u.x[e], at.z - u.z[e]) < 34) m.sendAt(sim, 'escort', at.x, at.z);
      }
      if ((m.vars.escaped ?? 0) >= 2) sim.finish('defeat', 'The convoy got through.');
      else if (trucks.length === 0) {
        m.settle(0, alive && u.owner[cmd] === PLAYER);
        m.settle(1, true);
        m.settle(2, true);
        sim.finish('victory', u.owner[cmd] === PLAYER && alive ? 'The convoy is finished, and you have their command post.' : 'Nothing got through that they can use.');
      }
    }
    if (!m.anyone(sim)) sim.finish('defeat', 'The ambush failed.');
  },
};
