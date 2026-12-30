import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { House } from '../map';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UnitKind } from '../unitTypes';
import { ENEMY, PLAYER, Site, type MissionScript, type Point, type Spot } from './common';
import type { Mission } from './mission';
import { FORT, layQuarter, START, WAYS_IN } from './quarterGround';

/**
 * House to House: their special forces are lying up in the old quarter, in pairs, and mean to be inside the fort by
 * dark. Ours go through the houses one by one. Every so often a pair of them slips across a street into the next
 * house, always eastwards and always where nobody seems to be looking; once it's dark, whoever is left runs for it.
 */

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
/** Seconds until it's dark, and from when to when the light goes. */
const LIGHT_SEC = 300;
const FROM = phaseStartSec('dusk') + 3;
const TO = phaseStartSec('night') + 30;
/** How many of them there are, how many flashbangs they and you carry, and how many of them the fort can stand. */
const PAIRS = { easy: 3, normal: 4, hard: 5 };
const THEIRS = { easy: 0, normal: 1, hard: 1 };
const YOURS = { easy: 3, normal: 2, hard: 2 };
const LIMIT = 3;
/** Seconds a pair keeps still in a house before it moves on, at least and at most. */
const LIE = { easy: [36, 66], normal: [28, 54], hard: [20, 40] } as const;
/** How often somebody notices them cross a street and tells you. */
const TOLD = { easy: 1, normal: 0.8, hard: 0.55 };
/** Which houses they start in, and what each has to blow up in the fort. */
const LAIRS = ['Tinsmith', 'School', 'Doctor', 'Tea house', 'Dyer'];
/** From here on east it's the fort's wall: they've done it. */
const THERE = 2.4;

/** Two of theirs, who go everywhere together. */
export interface Pair {
  /** Lying up in a house, on the way to one, or running for the fort. */
  now: 'lie' | 'dash' | 'run';
  /** The house they're in or making for, and which way into the fort they've picked. */
  house: number;
  way: number;
  leg: number;
  /** Tick this began, tick they mean to move on, and until when they have a fight on their hands. */
  since: number;
  until: number;
  hot: number;
  /** Strength at the last look (to know they've been hit). */
  hp: number;
}

const name = (k: number): string => `pair${k}`;
const mid = (h: House): Point => ({ x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 });
const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Where your soldiers are. */
function yours(sim: Sim): (Point & { i: number })[] {
  const u = sim.units;
  const out: (Point & { i: number })[] = [];
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER) out.push({ i, x: u.x[i], z: u.z[i] });
  return out;
}

/** How many of your people are near the straight way from a to b (closer counts for more). */
function danger(men: Point[], a: Point, b: Point): number {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const l2 = dx * dx + dz * dz || 1;
  let sum = 0;
  for (const p of men) {
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
    const d = Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
    if (d < 13) sum += (13 - d) / 13;
  }
  return sum;
}

/** The next house: further east, with nobody in it or near the way there. (`late`: any will do.) */
function nextHouse(m: Mission, sim: Sim, p: Pair, at: Point, late: boolean): House | null {
  const { map, rooms } = sim;
  const men = yours(sim);
  let best: House | null = null;
  let bestScore = late ? -Infinity : -0.9;
  for (const h of map.houses) {
    const c = mid(h);
    const on = c.x - at.x;
    if (h.id === p.house || on < 4 || gap(c, at) > 30) continue;
    if (m.teams.some((q, k) => q !== p && q.house === h.id && q.now !== 'run' && m.group(name(k)).length)) continue;
    if (men.some((q) => map.indoors(q.x, q.z) === h.id || gap(q, c) < 6)) continue;
    // Behind the backs of those who have been through it already is best of all.
    const score = 0.5 + (rooms.cleared(PLAYER, h.id) ? 0.35 : 0) + Math.min(on, 16) * 0.02 - gap(c, at) * 0.02 - danger(men, at, c) * 0.8 + sim.rng.next() * 0.35;
    if (score > bestScore) [best, bestScore] = [h, score];
  }
  return best;
}

/** Somebody saw them: a rough idea of where, which goes stale. */
function told(m: Mission, sim: Sim, h: House): void {
  if (sim.rng.next() > TOLD[m.difficulty]) return;
  const c = mid(h);
  m.vars.seenX = c.x + sim.rng.range(-2.5, 2.5);
  m.vars.seenZ = c.z + sim.rng.range(-2.5, 2.5);
  m.vars.seenAt = sim.tick;
  m.vars.seenHouse = h.id;
  const place = /^(Dyer|Tinsmith|Doctor|Carpenter|Tailor|Weaver)$/.test(h.name) ? `the ${h.name.toLowerCase()}’s house` : `the ${h.name.toLowerCase()}`;
  const lines = [`Somebody just slipped across the street near ${place}.`, `Movement by ${place}. Two of them.`, `The fort saw a shadow go past ${place}.`, `A door just opened at ${place}, or close by.`];
  m.say(sim, lines[sim.rng.int(lines.length)]);
}

/** Everybody a place in the house from where they can see a door, and not from too close. */
function settle(sim: Sim, ids: readonly number[], h: House): Point[] {
  const { map } = sim;
  const u = sim.units;
  const taken: Point[] = [];
  ids.forEach((i, n) => {
    const door = h.doors[n % h.doors.length];
    const inside = { x: door.x - door.dx, z: door.z - door.dz };
    let best: Point = { x: u.x[i], z: u.z[i] };
    let bestScore = -Infinity;
    for (let z = h.z0; z < h.z0 + h.h; z++) {
      for (let x = h.x0; x < h.x0 + h.w; x++) {
        const p = { x: x + 0.5, z: z + 0.5 };
        if (map.indoors(p.x, p.z) !== h.id || map.doorway(map.idx(x, z)) || !map.walkable(x, z, 0, ENEMY) || taken.some((t) => gap(t, p) < 1.5)) continue;
        const y = map.heightAt(p.x, p.z) + 0.7;
        const sees = map.clearLine(p.x, y, p.z, inside.x, y, inside.z);
        // (To one side of the door, not straight in front of it.)
        const off = Math.abs((p.x - door.x) * door.dz) + Math.abs((p.z - door.z) * door.dx);
        const score = (sees ? 3 : 0) + Math.min(5, gap(p, inside)) * 0.4 + Math.min(1.5, off) * 0.6;
        if (score > bestScore) [best, bestScore] = [p, score];
      }
    }
    taken.push(best);
    sim.awareness.post(i, { ...best, layer: 0, face: Math.atan2(door.x - best.x, door.z - best.z), scan: 0.35, strict: true });
  });
  return taken;
}

function go(sim: Sim, p: Pair, ids: readonly number[], now: Pair['now'], to: Point): void {
  p.now = now;
  p.since = sim.tick;
  sim.enqueue({ type: 'move', owner: ENEMY, ids: [...ids], x: to.x, z: to.z });
}

/** One of them has got to the wall: something in the fort goes up. */
function through(m: Mission, sim: Sim, i: number): void {
  m.vars.through = (m.vars.through ?? 0) + 1;
  m.settle(1, false);
  m.vanish(sim, i);
  const what = m.goal.map((id) => sim.structureById(id)).find((s) => s);
  const left = LIMIT - m.vars.through;
  if (what) sim.damageStructure(what, 1e9);
  if (left > 0) m.say(sim, `One of them has got into the fort${what ? ` and blown up the ${what.kind === 'generator' ? 'generator' : what.kind === 'depot' ? 'stores' : 'kitchen'}` : ''}. ${left === 1 ? 'One more and we’ve lost it.' : 'We can take two more of those, no more.'}`);
}

function think(m: Mission, sim: Sim, p: Pair, k: number, dark: boolean): void {
  const u = sim.units;
  const { map, tick } = sim;
  const ids = m.group(name(k));
  if (!ids.length) return;
  const at = { x: u.x[ids[0]], z: u.z[ids[0]] };
  const hp = ids.reduce((n, i) => n + u.hp[i], 0);
  const seen = sim.vision.seen[ENEMY];
  const men = yours(sim);
  // Anybody they can see and hit from here?
  const near = men.filter((q) => seen[q.i] === 1 && gap(q, at) < 13);
  if (hp < p.hp - 0.5 || ids.some((i) => u.target[i] >= 0)) p.hot = tick + 6 * TICK_RATE;
  p.hp = hp;
  if (p.now === 'run') {
    const { by, ...wall } = WAYS_IN[p.way];
    if (p.leg < by.length && ids.some((i) => gap({ x: u.x[i], z: u.z[i] }, by[p.leg]) < 3)) {
      p.leg++;
      go(sim, p, ids, 'run', by[p.leg] ?? wall);
      return;
    }
    const to = by[p.leg] ?? wall;
    for (const i of ids) {
      if (gap({ x: u.x[i], z: u.z[i] }, wall) < THERE) through(m, sim, i);
      else if (u.order[i] !== Order.Move) sim.enqueue({ type: 'move', owner: ENEMY, ids: [i], x: to.x, z: to.z });
    }
    return;
  }
  const h = map.houses[p.house - 1];
  if (p.now === 'dash') {
    const inside = ids.filter((i) => map.indoors(u.x[i], u.z[i]) === h.id);
    const taken = men.some((q) => map.indoors(q.x, q.z) === h.id);
    if (inside.length === ids.length && !taken) {
      p.now = 'lie';
      p.since = tick;
      const [a, b] = LIE[m.difficulty];
      p.until = tick + Math.round(sim.rng.range(a, b) * TICK_RATE);
      settle(sim, ids, h);
    } else if (tick - p.since > 22 * TICK_RATE || taken) {
      // Somebody got there first, or they're stuck in a fight: another one.
      const other = nextHouse(m, sim, p, at, true);
      if (other) {
        p.house = other.id;
        go(sim, p, ids, 'dash', mid(other));
      } else if (!taken) p.since = tick;
      else run(m, sim, p, ids, at);
    }
    return;
  }
  // Lying up. Whoever comes in gets shot at; nobody else does, unless they shoot first.
  const visitors = near.filter((q) => map.indoors(q.x, q.z) === h.id);
  if (visitors.length) for (const i of ids) sim.awareness.loosen(ENEMY, u.x[i], u.z[i], 3);
  if (dark) {
    if (tick >= p.until || p.until > tick + 8 * TICK_RATE) p.until = Math.min(p.until, tick + Math.round((1 + 1.7 * k) * TICK_RATE));
    if (tick >= p.until && !visitors.length) run(m, sim, p, ids, at);
    return;
  }
  // People lining up at one door: out by the other, if there's time. (Some would rather wait for them.)
  const coming = sim.rooms.entries.find((e) => e.owner === PLAYER && e.house === h.id);
  if (coming && !visitors.length && m.vars[`stay${k}`] !== h.id) {
    if (sim.rng.next() < 0.5) p.until = Math.min(p.until, tick);
    m.vars[`stay${k}`] = h.id;
  }
  // In a fight they stand their ground for a while, then break off.
  if (visitors.length || (tick < p.hot && tick - p.since < 12 * TICK_RATE)) return;
  if (tick < p.until) return;
  const c = mid(h);
  if (c.x > 66) {
    // The last row of houses: across the open ground, if nobody's watching it.
    const way = wayIn(sim, at);
    if (way.risk < 0.7) run(m, sim, p, ids, at);
    else p.until = tick + 4 * TICK_RATE;
    return;
  }
  const to = nextHouse(m, sim, p, at, tick < p.hot);
  if (!to) {
    p.until = tick + 3 * TICK_RATE;
    return;
  }
  p.house = to.id;
  go(sim, p, ids, 'dash', mid(to));
  told(m, sim, to);
}

function wayIn(sim: Sim, at: Point): { k: number; risk: number } {
  const men = yours(sim);
  let best = { k: 0, risk: Infinity };
  WAYS_IN.forEach((w, k) => {
    let risk = 0;
    let from = at;
    for (const to of [...w.by, w]) {
      risk += danger(men, from, to) + gap(from, to) * 0.006;
      from = to;
    }
    if (risk < best.risk) best = { k, risk };
  });
  return best;
}

function run(m: Mission, sim: Sim, p: Pair, ids: readonly number[], at: Point): void {
  p.way = wayIn(sim, at).k;
  p.leg = 0;
  const to = WAYS_IN[p.way];
  go(sim, p, ids, 'run', to.by[0]);
  if (sim.tick - (m.vars.ranAt ?? -999) > 5 * TICK_RATE) m.say(sim, `They’re making for the fort, ${to.name}! Stop them!`);
  m.vars.ranAt = sim.tick;
}

export const quarter: MissionScript = {
  info: {
    key: 'quarter',
    title: 'House to House',
    brief: 'Their special forces are hiding in the old quarter and mean to be in the fort by dark. Yours go through the houses one by one, while they try to slip past.',
    views: 'Command, on foot, close quarters',
    bonus: ['Stop them all before dark', 'Not one of them reaches the fort', 'Lose no more than two soldiers'],
    seed: 5151,
  },
  stages: [
    {
      title: 'Clear the old quarter',
      text: 'Send a team into a house and they’ll go through it by the book. The green light over a door means it’s clear. Keep an eye on the streets: they move from house to house, always towards the fort, and three of them in there are too many.',
    },
    {
      title: 'It’s dark: stop them',
      text: 'Whoever is left is running for the fort now. Get between them and the wall.',
    },
  ],
  base: START,
  foe: { x: 34, z: 56 },
  map: (seed) => layQuarter(seed),

  setUp(m, sim) {
    const u = sim.units;
    const fort = new Site(sim, PLAYER, FORT);
    fort.ring(7, ['west'], [0, 2]);
    // (What they're after, the worst first.)
    m.goal = [fort.put('generator', 2, -5), fort.put('depot', 2, 3), fort.put('hub', -3, -4)].flatMap((s) => (s ? [s.id] : []));
    fort.put('floodlight', -5, 0, WEST);
    // The garrison is out on the road, but for two on the wall.
    m.station(sim, 'watch', PLAYER, [[UnitKind.Rifleman, 2]], [
      { x: FORT.x - 6.5, z: FORT.z - 4, layer: 1, face: WEST - 0.4, scan: 0.9, strict: true },
      { x: FORT.x - 6.5, z: FORT.z + 4, layer: 1, face: WEST + 0.4, scan: 0.9, strict: true },
    ]);
    sim.economy.player(PLAYER).funds = 0;
    const red = m.muster(sim, 'red', PLAYER, { x: START.x, z: START.z - 4 }, WEST, [[UnitKind.Operator, 4]]);
    const blue = m.muster(sim, 'blue', PLAYER, { x: START.x, z: START.z + 4 }, WEST, [[UnitKind.Operator, 4]]);
    m.muster(sim, 'eyes', PLAYER, { x: START.x + 2, z: START.z }, WEST, [[UnitKind.Marksman, 2]]);
    for (const i of [...red, ...blue]) sim.rooms.flash[i] = YOURS[m.difficulty];
    const kinds = LAIRS.slice(0, PAIRS[m.difficulty]);
    // They wait for nobody's orders and run after nobody: they have somewhere to be.
    sim.awareness.minds.delete(ENEMY);
    kinds.forEach((lair, k) => {
      const h = sim.map.houses.find((q) => q.name === lair)!;
      const ids = m.muster(sim, name(k), ENEMY, h.rooms[0], EAST, [[UnitKind.Operator, 2]]);
      for (const i of ids) sim.rooms.flash[i] = THEIRS[m.difficulty];
      settle(sim, ids, h).forEach((p, n) => {
        u.x[ids[n]] = u.px[ids[n]] = p.x;
        u.z[ids[n]] = u.pz[ids[n]] = p.z;
      });
      const hp = ids.reduce((n, i) => n + u.hp[i], 0);
      m.teams.push({ now: 'lie', house: h.id, way: 0, leg: 0, since: 0, until: Math.round((24 + 14 * k + sim.rng.range(0, 8)) * TICK_RATE), hot: 0, hp });
    });
    m.vars.all = kinds.length * 2;
    sim.holdClock = FROM;
  },

  update(m, sim) {
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], START, [m.group('red'), m.group('blue'), m.group('eyes')]);
      m.say(sim, `${m.vars.all === 6 ? 'Six' : m.vars.all === 8 ? 'Eight' : 'Ten'} of them went in there this afternoon, and none has come out. Two teams, two marksmen: start with the near houses and work west.`);
    }
    const sec = sim.tick * TICK_SEC;
    const dark = m.stage === 1;
    if (!dark) {
      m.timer = Math.max(0, LIGHT_SEC - sec);
      sim.holdClock = FROM + (TO - FROM) * Math.min(1, sec / LIGHT_SEC) ** 1.6;
      if (m.timer <= 0) {
        m.settle(0, false);
        m.begin(sim, 1, 'command', [], START);
        m.say(sim, 'That’s the last of the light. They’ll all go now. Between them and the wall, quick!');
      } else if (m.timer < 45 && !m.vars.warned) {
        m.vars.warned = 1;
        m.say(sim, 'Less than a minute of light left. Think about who’s going to be standing in front of the fort.');
      }
    }
    if (sim.tick % 5 === 0) m.teams.forEach((p, k) => think(m, sim, p, k, dark));
    if (sim.result) return;
    const left = m.teams.reduce((n, _, k) => n + m.group(name(k)).length, 0);
    const got = m.vars.through ?? 0;
    const clear = sim.map.houses.filter((h) => sim.rooms.cleared(PLAYER, h.id)).length;
    m.note = { text: `${left} of them left${got ? `, ${got} got through` : ''}. Houses clear: ${clear} of ${sim.map.houses.length}`, good: got === 0 };
    m.spots = [];
    if (m.vars.seenAt !== undefined && sim.tick - m.vars.seenAt < 22 * TICK_RATE) {
      const s: Spot = { x: m.vars.seenX, z: m.vars.seenZ, r: 6, label: 'Movement', inside: [], need: 0, done: false, hint: 'Seen here' };
      m.spots = [s];
    }
    if (m.losses > 2) m.settle(2, false);
    if (got >= LIMIT) sim.finish('defeat', 'Three of them got into the fort. There’s nothing left to defend.');
    else if (left === 0) {
      for (const k of [0, 1, 2]) m.settle(k, true);
      sim.finish('victory', got ? 'The old quarter is clear. The fort has had better days, but it’s standing.' : 'Not one of them got past you.');
    } else if (!m.anyone(sim)) sim.finish('defeat', 'There’s nobody left to stop them.');
  },
};
