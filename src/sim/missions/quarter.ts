import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UnitKind } from '../unitTypes';
import { ENEMY, PLAYER, Site, type MissionScript, type Point } from './common';
import type { Mission } from './mission';
import { FORT, layQuarter, START, WAYS_IN } from './quarterGround';
import { NERVE, Shadows, type Cell, type Stand } from './shadows';

/**
 * House to House: their special forces are loose in the old quarter, in pairs, and mean to be inside the fort by dark.
 * They don't sit in a room waiting to be found. They lie in wait where somebody is about to come through, follow a team
 * about and hit it from behind, are gone again before it has sorted itself out, and get on towards the fort whenever
 * nobody is looking (see `Shadows`). Once it's dark, whoever is left runs for it.
 */

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
/** Seconds until it's dark, and from when to when the light goes. */
const LIGHT_SEC = 390;
const FROM = phaseStartSec('dusk') + 3;
const TO = phaseStartSec('night') + 30;
/** How many of them there are, what yours carry, and how many of them the fort can stand. */
const PAIRS = { easy: 3, normal: 4, hard: 5 };
const FLASHES = { easy: 3, normal: 2, hard: 2 };
const FRAGS = { easy: 3, normal: 2, hard: 1 };
const LIMIT = 3;
/** Where they are at first: well apart, the nearest of them close to where yours come in. */
const FIRST: readonly Point[] = [{ x: 74, z: 40 }, { x: 54, z: 58 }, { x: 72, z: 76 }, { x: 44, z: 78 }, { x: 42, z: 40 }];
/** From here on east it's the fort's wall: they've done it. */
const THERE = 2.4;
/** Which pair has the long rifle. */
const RIFLE = 2;
/** From so far off they get up and run for it. */
const DASH = 9;
/** East of this there's only open ground left to cross. */
const EDGE = 80;

const name = (k: number): string => `pair${k}`;
const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
const secs = (n: number): number => Math.round(n * TICK_RATE);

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

/** Are most of yours standing about between the town and the fort, waiting for them to come? */
function camped(m: Mission, sim: Sim): boolean {
  return sim.tick < (m.vars.campedTill ?? 0);
}

/** They've seen a few of yours out there, or been shot at from there: that's worth remembering, until yours turn up in the town. */
function watch(m: Mission, sim: Sim): void {
  let out = 0;
  let town = 0;
  for (const s of m.shadows!.intel) {
    if (sim.tick - s.at > secs(15) || s.i < 0) continue;
    if (s.x > EDGE + 3) out++;
    else town++;
  }
  if (out >= 3) m.vars.campedTill = sim.tick + secs(110);
  else if (town >= 4) m.vars.campedTill = 0;
}

/** The best way into the fort from here, going by who they know to be about, and how bad it is. */
function wayIn(m: Mission, sim: Sim, at: Point): { k: number; risk: number } {
  const groups = m.shadows!.groups(sim.tick, secs(100));
  let best = { k: 0, risk: Infinity };
  WAYS_IN.forEach((w, k) => {
    let risk = m.teams.some((c) => c.now === 'run' && c.way === k) ? 0.6 : 0;
    let from = at;
    for (const to of [...w.by, w]) {
      const [dx, dz] = [to.x - from.x, to.z - from.z];
      const l2 = dx * dx + dz * dz || 1;
      for (const g of groups) {
        const t = Math.min(1, Math.max(0, ((g.x - from.x) * dx + (g.z - from.z) * dz) / l2));
        const d = Math.hypot(g.x - from.x - dx * t, g.z - from.z - dz * t);
        if (d < 14) risk += (g.n * (14 - d)) / 14;
      }
      risk += gap(from, to) * 0.004;
      from = to;
    }
    if (risk < best.risk) best = { k, risk };
  });
  return best;
}

function run(m: Mission, sim: Sim, c: Cell, ids: readonly number[], at: Point): void {
  c.now = 'run';
  c.since = sim.tick;
  c.way = wayIn(m, sim, at).k;
  c.leg = 0;
  c.loud = false;
  leg(sim, c, ids);
}

/** On to the next point of the way: crawling, unless they've been seen or there's only the last bit left. */
function leg(sim: Sim, c: Cell, ids: readonly number[]): void {
  const u = sim.units;
  const { by, ...wall } = WAYS_IN[c.way];
  const to = by[c.leg] ?? wall;
  for (const i of ids) {
    sim.awareness.posts.delete(i);
    sim.tactics.hold[i] = 0;
    if (!sim.setDestination(i, to.x, to.z, 0)) continue;
    u.order[i] = Order.Move;
    if (!c.loud && gap({ x: u.x[i], z: u.z[i] }, wall) > DASH) sim.quiet.go(i, to.x, to.z, 0);
    else sim.quiet.ordered([i]);
  }
}

/** Teams of yours worth following, nearest first. (Those who stand in the open and wait are for the rifle.) */
function quarry(m: Mission, sim: Sim, c: Cell, at: Point): ReturnType<Shadows['groups']> {
  const out = c.bent !== 'shoot' && camped(m, sim);
  return m.shadows!.groups(sim.tick, secs(100)).filter((g) => gap(g, at) < 40 && !(out && g.x > EDGE - 2)).sort((a, b) => gap(a, at) - gap(b, at));
}

/** What next? */
function decide(m: Mission, sim: Sim, c: Cell, ids: readonly number[], at: Point): void {
  const s = m.shadows!;
  const late = Math.min(1, (sim.tick * TICK_SEC) / LIGHT_SEC);
  const others = m.teams.filter((q, n) => q !== c && m.group(name(n)).length > 0);
  // Nearer the fort: when it's late, when they've done their bit or lost somebody, or when others are keeping yours busy.
  const urge = late * 1.05 + c.hits * 0.14 + (ids.length < 2 ? 0.3 : 0) + (others.some((q) => q.now === 'fight') ? 0.2 : 0) + sim.rng.next() * 0.35;
  c.since = sim.tick;
  // (Not into the guns of people who are waiting for just that. It'll be dark soon enough.)
  if (urge > 0.95 && !camped(m, sim)) {
    if (at.x > EDGE) {
      const way = wayIn(m, sim, at);
      if (way.risk < 0.9 || urge > 1.6) return run(m, sim, c, ids, at);
    }
    const next = at.x > EDGE + 6 ? null : s.hide(sim, { x: Math.min(EDGE + 4, at.x + 11), z: at.z }, ids.length, 0, 10, { x: EDGE + 8, z: at.z }, at.x + 3);
    if (next) {
      c.now = 'slip';
      c.stands = next.stands;
      c.zone = next.zone;
      c.until = sim.tick + secs(28);
      s.send(sim, ids, next.stands);
      return;
    }
  }
  const out = camped(m, sim);
  const near = quarry(m, sim, c, at);
  if (c.bent !== 'lurk' && near.length) return stalk(m, sim, c, ids, near[0]);
  // No idea where anybody is? Then somebody goes and has a look.
  if (!near.length && !out && s.last && (c.bent !== 'lurk' || sim.rng.next() < 0.4)) {
    const spot = s.hide(sim, s.last, ids.length, 9, 20);
    if (spot) {
      c.now = 'stalk';
      c.stands = spot.stands;
      c.zone = spot.zone;
      c.until = sim.tick + secs(30);
      s.send(sim, ids, spot.stands);
      return;
    }
  }
  const spot = (out ? s.hide(sim, { x: Math.min(at.x, EDGE - 18), z: at.z }, ids.length, 0, 14) : null) ?? s.lay(sim, at, ids.length, (p) => others.some((q) => q.now !== 'run' && gap(q.zone, p) < 9)) ?? s.hide(sim, at, ids.length, 0, 14);
  if (!spot) {
    c.until = sim.tick + secs(3);
    return;
  }
  c.now = 'lurk';
  c.stands = spot.stands;
  c.zone = spot.zone;
  c.until = sim.tick + secs(sim.rng.range(...s.nerve.wait));
  s.send(sim, ids, spot.stands);
}

/** After them, out of sight. If they've stopped somewhere, or there are only one or two, round to where they can be had. */
function stalk(m: Mission, sim: Sim, c: Cell, ids: readonly number[], g: Point & { n: number; vx: number; vz: number; at: number }): void {
  const s = m.shadows!;
  const halted = Math.hypot(g.vx, g.vz) < 0.5 && sim.tick - g.at < secs(4);
  const ready = sim.tick >= c.rest - secs(4);
  // (Nobody goes up to six of them to have a go. That's for whoever has the long rifle.)
  const close = !ready ? null : c.bent === 'shoot' ? s.perch(sim, g, ids.length) : (halted && g.n <= 5) || g.n <= 2 ? s.flank(sim, g, ids.length) : null;
  const ahead = { x: g.x + g.vx * 1.5, z: g.z + g.vz * 1.5 };
  const spot = close ?? s.hide(sim, ahead, ids.length, g.n > 5 ? 13 : 9, g.n > 5 ? 20 : 15);
  c.now = 'stalk';
  c.since = sim.tick;
  c.until = sim.tick + secs(close ? (c.bent === 'shoot' ? 20 : 9) : 6);
  if (!spot) return;
  c.stands = spot.stands;
  c.zone = close ? { x: g.x, z: g.z } : spot.zone;
  s.send(sim, ids, spot.stands);
}

/** Away from here, fast at first, and quiet again. */
function fade(m: Mission, sim: Sim, c: Cell, ids: readonly number[], at: Point): void {
  const s = m.shadows!;
  const late = (sim.tick * TICK_SEC) / LIGHT_SEC > 0.55;
  const spot = s.hide(sim, at, ids.length, 10, 22, late ? { x: EDGE, z: at.z } : undefined) ?? s.hide(sim, at, ids.length, 6, 26);
  c.now = 'fade';
  c.since = sim.tick;
  c.until = sim.tick + secs(18);
  c.rest = sim.tick + secs(s.nerve.rest * (0.8 + sim.rng.next() * 0.4));
  if (!spot) return;
  c.stands = spot.stands;
  c.zone = spot.zone;
  // Something to keep heads down with.
  const marks = s.marks(sim, ids, 8);
  // (A grenade for whoever means to follow, or a flashbang.)
  if (!s.lobAt(sim, ids, marks, sim.rng.next() < 0.6 ? 1 : 2) && marks.length) {
    const u = sim.units;
    const by = ids.find((i) => sim.grenades.flash[i] > 0 && sim.grenades.canThrow(i, u.x[marks[0]], u.z[marks[0]]));
    if (by !== undefined) sim.grenades.throwAt(by, u.x[marks[0]], u.z[marks[0]]);
  }
  s.send(sim, ids, spot.stands);
}

function think(m: Mission, sim: Sim, c: Cell, k: number, dark: boolean): void {
  const u = sim.units;
  const { tick } = sim;
  const s = m.shadows!;
  const ids = m.group(name(k));
  if (!ids.length) return;
  const at = { x: u.x[ids[0]], z: u.z[ids[0]] };
  const hp = ids.reduce((n, i) => n + u.hp[i], 0);
  const hurt = hp < c.hp - 0.5;
  if (hurt && at.x > EDGE - 5) m.vars.campedTill = tick + secs(110);
  c.hp = hp;
  if (ids.some((i) => sim.grenades.dodging(i))) return;
  if (c.now === 'run') {
    const { by, ...wall } = WAYS_IN[c.way];
    if (c.leg < by.length && ids.some((i) => gap({ x: u.x[i], z: u.z[i] }, by[c.leg]) < 3)) {
      c.leg++;
      return leg(sim, c, ids);
    }
    // At dark they wait for each other before the last bit, so that all of them come at once.
    if (dark && !c.loud && c.leg === by.length && tick < (m.vars.goAt ?? Infinity)) {
      if (!m.vars.goAt) {
        const late = tick - (m.vars.darkAt ?? tick) > secs(80);
        const all = m.teams.every((q, n) => !m.group(name(n)).length || q === c || q.bent === 'shoot' || (q.now === 'run' && (q.loud || q.leg >= WAYS_IN[q.way].by.length)));
        if (late || all) m.vars.goAt = tick + secs(2);
      }
      for (const i of ids) {
        if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
        u.vx[i] = u.vz[i] = 0;
        sim.quiet.ordered([i]);
        sim.tactics.crouch(i, true);
      }
      if (!hurt && !ids.some((i) => sim.vision.isSeen(PLAYER, i))) return;
    }
    // Seen, or shot at: no more point in crawling.
    const seen = hurt || ids.some((i) => sim.vision.isSeen(PLAYER, i));
    if (seen && !c.loud) {
      c.loud = true;
      leg(sim, c, ids);
    }
    for (const i of ids) {
      const d = gap({ x: u.x[i], z: u.z[i] }, wall);
      if (d < THERE) through(m, sim, i);
      else if (u.order[i] !== Order.Move && !sim.quiet.under(i)) leg(sim, c, [i]);
      else if (d < DASH && sim.quiet.under(i)) leg(sim, c, [i]);
    }
    if (seen && !m.vars[`ran${k}`]) {
      m.vars[`ran${k}`] = 1;
      m.vars.ranAt = tick;
      if (tick - (m.vars.saidAt ?? -999) > secs(5)) m.say(sim, `They’re making for the fort, ${WAYS_IN[c.way].name}! Stop them!`);
      m.vars.saidAt = tick;
    }
    return;
  }
  const marks = s.marks(sim, ids, c.bent === 'shoot' ? 21 : 13);
  if (c.now === 'fight') {
    const cold = !marks.length && tick - c.since > secs(1.5);
    // Beaten to it, or it isn't going their way: gone.
    const bad = ids.length < 2 && c.stands.length > 1;
    // They've got behind something, or keep close together.
    if (tick - c.since > secs(1.5) && (tick + k * 7) % 10 === 0) s.lobAt(sim, ids, marks, marks.length ? 2 : 1);
    if (tick >= c.until || cold || bad || (hurt && hp < 0.45 * 110 * ids.length)) return fade(m, sim, c, ids, at);
    for (const i of ids) {
      sim.awareness.loosen(ENEMY, u.x[i], u.z[i], 1);
      sim.tactics.hold[i] = 1;
    }
    return;
  }
  if (dark) {
    // Everybody goes now, and not all the same way. Whoever has the rifle stays behind for a bit and keeps yours busy.
    const wait = c.bent === 'shoot' && camped(m, sim) ? (m.vars.goAt ? 14 + (m.vars.goAt - (m.vars.darkAt ?? tick)) * TICK_SEC : 999) : 1 + 2.5 * k;
    if (wait > 20 && (c.now === 'lurk' || c.now === 'stalk' || c.now === 'fade')) {
      if (s.ripe(sim, c, ids, marks)) return s.open(sim, c, ids, marks);
      if (hurt) return fade(m, sim, c, ids, at);
      const there = s.settle(sim, ids, c.stands);
      if (tick >= c.until || (there && c.now === 'fade' && tick - c.since > secs(5))) decide(m, sim, c, ids, at);
    }
    if (tick - (m.vars.darkAt ?? tick) > secs(wait) && !(marks.length && tick - c.since < secs(6))) run(m, sim, c, ids, at);
    return;
  }
  if (s.ripe(sim, c, ids, marks) || (hurt && marks.length > 0)) {
    for (const i of ids) {
      if (u.order[i] !== Order.Move) continue;
      u.order[i] = Order.Idle;
      u.vx[i] = u.vz[i] = 0;
      sim.quiet.ordered([i]);
    }
    return s.open(sim, c, ids, marks);
  }
  // Hit, and no telling where from: they don't stay to find out.
  if (hurt) return fade(m, sim, c, ids, at);
  const there = s.settle(sim, ids, c.stands);
  if (c.now === 'stalk') {
    if (tick < c.until && !(there && tick - c.since > secs(3)) && !(c.until - c.since > secs(20) && tick - c.since > secs(3) && s.groups(tick, secs(4)).some((g) => gap(g, at) < 34))) return;
    const [g] = quarry(m, sim, c, at);
    if (g) stalk(m, sim, c, ids, g);
    else decide(m, sim, c, ids, at);
    return;
  }
  if (c.now === 'lurk') {
    // Nobody's coming. (If somebody is just outside, they stay as quiet as mice.)
    const about = s.groups(tick, secs(5)).some((g) => gap(g, c.zone) < 12);
    if (tick >= c.until && !about) decide(m, sim, c, ids, at);
    return;
  }
  // Slipping on, or getting away: arrived, or not getting anywhere.
  if (there ? tick - c.since > secs(c.now === 'fade' ? 6 : 2) : tick >= c.until) decide(m, sim, c, ids, at);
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
      title: 'Hunt them down',
      text: 'They’re moving about in there in pairs, and they’ll be waiting for you where you least want them. Keep your teams close enough to help each other, stop and listen, and never line up at a door with nobody watching the street. Three of them inside the fort are too many.',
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
    for (const i of [...red, ...blue]) {
      sim.grenades.flash[i] = FLASHES[m.difficulty];
      sim.grenades.frag[i] = FRAGS[m.difficulty];
    }
    // They wait for nobody's orders and run after nobody: they have a plan of their own.
    const nerve = NERVE[m.difficulty];
    const s = (m.shadows = new Shadows(nerve, EDGE + 6));
    sim.awareness.minds.delete(ENEMY);
    sim.rooms.brains.set(ENEMY, nerve.sting);
    // (They've watched yours get out over there.)
    for (const i of [...red, ...blue, ...m.group('eyes')]) s.intel.push({ i, x: u.x[i], z: u.z[i], vx: 0, vz: 0, at: 0 });
    s.last = { x: START.x, z: START.z };
    m.vars.campedTill = secs(45);
    FIRST.slice(0, PAIRS[m.difficulty]).forEach((p, k) => {
      const shoot = k === RIFLE;
      const ids = m.muster(sim, name(k), ENEMY, p, EAST, shoot ? [[UnitKind.Marksman, 1], [UnitKind.Operator, 1]] : [[UnitKind.Operator, 2]]);
      for (const i of ids) {
        sim.grenades.frag[i] = nerve.frags;
        sim.grenades.flash[i] = nerve.flashes;
        // (The one with the rifle keeps as quiet as the rest.)
        sim.vision.quiet.add(i);
      }
      // (Not where yours would see them as they get out.)
      let spot: { stands: Stand[]; zone: Point } | null = null;
      for (let t = 0; t < 6 && !spot; t++) {
        spot = s.lay(sim, p, ids.length, (q) => gap(q, p) > 24 || m.teams.some((c) => gap(c.zone, q) < 12));
        if (spot?.stands.some((a) => a.x > 80 || (gap(a, START) < 34 && s.line(sim, START, a)))) spot = null;
      }
      spot ??= s.hide(sim, p, ids.length, 0, 14) ?? { stands: ids.map((i) => ({ x: u.x[i], z: u.z[i], layer: 0, face: EAST })), zone: p };
      ids.forEach((i, n) => {
        const at = spot.stands[n];
        u.x[i] = u.px[i] = at.x;
        u.z[i] = u.pz[i] = at.z;
        u.layer[i] = at.layer;
        u.elev[i] = u.pelev[i] = at.layer ? sim.map.deckH[sim.map.idx(Math.floor(at.x), Math.floor(at.z))] : 0;
        u.heading[i] = at.face;
      });
      m.teams.push({ now: 'lurk', bent: shoot ? 'shoot' : k % 2 ? 'stalk' : 'lurk', ...spot, since: 0, until: secs(nerve.wait[0] + 12 * k), rest: 0, hp: ids.reduce((n, i) => n + u.hp[i], 0), hits: 0, way: 0, leg: 0, loud: false });
    });
    m.vars.all = m.teams.length * 2;
    sim.holdClock = FROM;
  },

  update(m, sim) {
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], START, [m.group('red'), m.group('blue'), m.group('eyes')]);
      m.say(sim, `${m.vars.all === 6 ? 'Six' : m.vars.all === 8 ? 'Eight' : 'Ten'} of them went in there this afternoon, and nobody has seen one since. They won’t be sitting still. Two teams, two marksmen: keep together, and keep listening.`);
    }
    const sec = sim.tick * TICK_SEC;
    const dark = m.stage === 1;
    if (!dark) {
      m.timer = Math.max(0, LIGHT_SEC - sec);
      sim.holdClock = FROM + (TO - FROM) * Math.min(1, sec / LIGHT_SEC) ** 1.6;
      if (m.timer <= 0) {
        m.settle(0, false);
        m.vars.darkAt = sim.tick;
        m.begin(sim, 1, 'command', [], START);
        m.say(sim, 'That’s the last of the light. They’ll all go now. Between them and the wall, quick!');
      } else if (m.timer < 45 && !m.vars.warned) {
        m.vars.warned = 1;
        m.say(sim, 'Less than a minute of light left. Think about who’s going to be standing in front of the fort.');
      }
    }
    if (sim.tick % 5 === 0) {
      m.shadows!.look(sim);
      watch(m, sim);
      m.teams.forEach((c, k) => think(m, sim, c, k, dark));
    }
    if (sim.result) return;
    const left = m.teams.reduce((n, _, k) => n + m.group(name(k)).length, 0);
    const got = m.vars.through ?? 0;
    m.note = { text: `${left} of them left${got ? `, ${got} got through` : ''}`, good: got === 0 };
    m.spots = [];
    if (m.losses > 2) m.settle(2, false);
    if (got >= LIMIT) sim.finish('defeat', 'Three of them got into the fort. There’s nothing left to defend.');
    else if (left === 0) {
      for (const k of [0, 1, 2]) m.settle(k, true);
      sim.finish('victory', got ? 'The old quarter is clear. The fort has had better days, but it’s standing.' : 'Not one of them got past you.');
    } else if (!m.anyone(sim)) sim.finish('defeat', 'There’s nobody left to stop them.');
  },
};
