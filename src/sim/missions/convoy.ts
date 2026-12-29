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
/** Seconds they stay put after being hit, before the rest push on. */
const HALT_SEC = 14;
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
    m.say(sim, 'Both passes are shut, and they know it. Their men are getting out to fill in your ditch. Now would be a good time.');
  }
  for (const i of column) if (u.kind[i] === UnitKind.Truck) dismount(m, sim, i);
  const digging = m.group('escort').some((i) => dug.some((s) => Math.hypot(u.x[i] - s.tx - 0.5, u.z[i] - s.tz - 0.5) < 4));
  if (!digging && sim.tick % (4 * TICK_RATE) === 0) m.sendAt(sim, 'escort', way[2].x + 4, way[2].z);
  m.vars.dug += (10 * TICK_SEC) / (digging ? 1 : 3);
  if (m.vars.dug < FILL_SEC) return;
  for (const s of dug) sim.damageStructure(s, s.hp + 1);
  m.vars.dug = 0;
  for (const i of column) if (u.x[i] > RIDGE + 1) m.vars[key('at', i)] = Math.min(m.vars[key('at', i)] ?? 0, 1);
  m.say(sim, 'They have filled it in. Here they come.');
}

function drive(m: Mission, sim: Sim): void {
  const u = sim.units;
  const column = m.group('convoy').filter((i) => u.owner[i] === ENEMY);
  // Anybody hit? Everybody stops, and the men in the back get out and fight.
  let hp = 0;
  for (const i of column) hp += u.hp[i];
  const hit = hp < (m.vars.hp ?? hp) - 0.5;
  m.vars.hp = hp;
  if (hit) {
    if (!m.vars.contact) m.say(sim, 'They have stopped. Men getting out of the trucks. Finish them before they pull themselves together.');
    m.vars.contact = 1;
    m.vars.hit = sim.tick;
  }
  const halted = m.vars.hit !== undefined && (sim.tick - m.vars.hit) * TICK_SEC < HALT_SEC;
  // The way is blocked: turn round and take the other one.
  if (sim.tick % 10 === 0) {
    const road = m.vars.road;
    if (!open(sim, road) && open(sim, 1 - road)) {
      m.vars.road = 1 - road;
      m.vars.turned = sim.tick;
      const caught = column.some((i) => u.x[i] > RIDGE && u.x[i] < 100);
      m.say(sim, caught ? 'The road is shut in front of them. They are turning round for the other pass.' : `They will have seen that. They will come by the ${road ? 'north' : 'south'} road now.`);
      for (const i of column) if (u.x[i] > RIDGE + 1) m.vars[key('at', i)] = 0;
    }
  }
  dig(m, sim, column);
  const turning = m.vars.turned !== undefined && (sim.tick - m.vars.turned) * TICK_SEC < 5 && column.some((i) => u.x[i] < 100);
  let ahead: number | null = null;
  for (const i of column) {
    if (halted || turning) {
      if (halted && u.kind[i] === UnitKind.Truck && !m.vars[key('out', i)] && (sim.tick - m.vars.hit) * TICK_SEC > 1.2 + (i % 3) * 0.5) {
        const men = dismount(m, sim, i);
        const near = nearest(sim, u.x[i], u.z[i]);
        for (const j of men) sim.awareness.alarm(j, near.x, near.z, 4);
      }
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
    brief: 'A supply convoy with a tank behind it, and two passes through the ridge. Choose where to meet it: close one pass, mine the other, and wait.',
    views: 'Command, on foot, demolitions',
    bonus: ['Take the command truck in one piece', 'Not one truck gets through', 'Lose fewer than four soldiers'],
    seed: 9091,
  },
  stages: [
    {
      title: 'Set the ambush',
      mark: 'They come through here',
      text: 'They like the north pass. The rock above it is rigged: send a soldier to bring it down and they must go south, past an old fuel stop. Lay mines, wire and ditches from the Build menu.',
    },
    {
      title: 'Stop the convoy',
      mark: 'Truck',
      text: 'Three trucks, an armored car in front, a tank behind. They stop when they are hit, and then they fight. The middle truck is the command post: walk up to it and take it.',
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
      m.say(sim, 'Two and a half minutes. North pass is the short way, so that is the one they like. Your ground, your choice.');
    }
    if (m.stage === 0) {
      m.timer = Math.max(0, PREPARE_SEC - m.seconds(sim));
      if (!open(sim, 0)) m.vars.road = 1;
      const way = ROADS[m.vars.road][2];
      m.marker = { ...way };
      m.note = { text: `They will come by the ${m.vars.road ? 'south' : 'north'} pass`, good: true };
      if (m.ready || m.timer <= 0) {
        const kinds = [UnitKind.ArmoredCar, UnitKind.Truck, UnitKind.Truck, UnitKind.Truck, UnitKind.Tank];
        if (m.difficulty === 'hard') kinds.splice(2, 0, UnitKind.ArmoredCar);
        if (m.difficulty === 'easy') kinds.pop();
        kinds.forEach((k, n) => {
          m.muster(sim, 'convoy', ENEMY, { x: foe.x + n * GAP, z: foe.z }, WEST, [[k, 1]]);
        });
        const trucks = m.group('convoy').filter((i) => u.kind[i] === UnitKind.Truck);
        m.vars.command = trucks[1];
        m.begin(sim, 1, 'command', [], base);
        m.say(sim, 'Engines to the east. Here they come.');
      }
    } else {
      drive(m, sim);
      const trucks = m.group('convoy').filter((i) => u.kind[i] === UnitKind.Truck && u.owner[i] === ENEMY);
      const cmd = m.vars.command;
      const alive = u.alive[cmd] === 1 && m.group('convoy').includes(cmd);
      if (!alive) m.settle(0, false);
      if (m.losses >= 4) m.settle(2, false);
      const next = alive && u.owner[cmd] === ENEMY ? cmd : trucks[0];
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
