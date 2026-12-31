import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UnitKind } from '../unitTypes';
import { ENEMY, PLAYER, Site, type MissionScript, type Point } from './common';
import type { Mission } from './mission';
import { FORT, layQuarter, START, WAYS_IN } from './quarterGround';
import { NERVE, newCell, Shadows, type Cell, type Stand } from './shadows';

/**
 * House to House: their special forces have the old quarter, in pairs, and mean to be inside the fort by dark. They lie
 * in wait where somebody is about to come through, and then they stand and fight: from cover, from room to room and
 * from floor to floor, with others coming round to help, and one or two of them on the roofs with long rifles (see
 * `Shadows`). Whoever is left when it's dark makes for the fort. The town is another one every time.
 */

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
/** Seconds until it's dark, and from when to when the light goes. */
const LIGHT = { easy: 900, normal: 780, hard: 660 };
const FROM = phaseStartSec('dusk') + 3;
const TO = phaseStartSec('night') + 30;
/** How many there are in each of their teams, how many of those teams have a long rifle, what yours carry, and how many the fort can stand. */
const TEAMS = { easy: [2, 2, 2, 2], normal: [2, 3, 3, 3], hard: [2, 2, 2, 3, 3] };
const RIFLES = { easy: 0, normal: 1, hard: 2 };
/** For every team still holding out at dark so many more come through, and never more than this altogether. */
const FRESH = { easy: 2, normal: 3, hard: 3 };
const MOST = 12;
const FLASHES = { easy: 4, normal: 3, hard: 3 };
const FRAGS = { easy: 4, normal: 3, hard: 2 };
const LIMIT = 3;
/** After so many seconds without a sign of them your marksmen notice something. */
const TIP = { easy: 40, normal: 60, hard: 90 };
/** From here on east it's the fort's wall: they've done it. */
const THERE = 2.4;
/** How far they'll take somebody on in the streets, and with the long rifle from up high. */
const REACH = 15;
const LONG = 30;
/** From so far off they get up and run for it. */
const DASH = 9;
/** East of this there's only open ground left to cross. */
const EDGE = 80;

const name = (k: number): string => `pair${k}`;
const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
const secs = (n: number): number => Math.round(n * TICK_RATE);
/** How much of the light is gone (1 = all of it). */
const late = (m: Mission, sim: Sim): number => Math.min(1, (sim.tick * TICK_SEC) / LIGHT[m.difficulty]);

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

/** To another place, out of sight. */
function go(sim: Sim, m: Mission, c: Cell, ids: readonly number[], now: Cell['now'], spot: { stands: Stand[]; zone: Point }, sec: number, fast = false): void {
  c.now = now;
  c.since = sim.tick;
  c.until = sim.tick + secs(sec);
  c.stands = spot.stands;
  c.zone = spot.zone;
  m.shadows!.send(sim, ids, spot.stands, fast);
}

/** What next? */
function decide(m: Mission, sim: Sim, c: Cell, ids: readonly number[], at: Point): void {
  const s = m.shadows!;
  if (c.bent === 'shoot') return perch(m, sim, c, ids, at);
  const others = m.teams.filter((q, n) => q !== c && m.group(name(n)).length > 0);
  c.since = sim.tick;
  // Nearer the fort, when the light's nearly gone. (Not into the guns of people who are waiting for just that.)
  if (late(m, sim) * 1.05 + c.hits * 0.04 + sim.rng.next() * 0.2 > 1 && !camped(m, sim) && at.x < EDGE + 2) {
    const next = s.hide(sim, { x: Math.min(EDGE + 4, at.x + 11), z: at.z }, ids.length, 0, 10, { x: EDGE + 8, z: at.z }, at.x + 3);
    if (next) return go(sim, m, c, ids, 'slip', next, 28);
  }
  const out = camped(m, sim);
  const near = quarry(m, sim, c, at);
  if (c.bent === 'stalk' && near.length) return stalk(m, sim, c, ids, near[0]);
  // No idea where anybody is? Then somebody goes and has a look. (Once. The rest stay where they are strong.)
  if (!near.length && !out && s.last && c.bent === 'stalk' && c.now === 'lurk') {
    const spot = s.hide(sim, s.last, ids.length, 9, 20);
    if (spot) return go(sim, m, c, ids, 'stalk', spot, 30);
  }
  const spot = (out ? s.hide(sim, { x: Math.min(at.x, EDGE - 18), z: at.z }, ids.length, 0, 14) : null) ?? s.lay(sim, at, ids.length, (p) => others.some((q) => q.now !== 'run' && gap(q.zone, p) < 9)) ?? s.hide(sim, at, ids.length, 0, 14);
  if (!spot) c.until = sim.tick + secs(3);
  else go(sim, m, c, ids, 'lurk', spot, sim.rng.range(...s.nerve.wait) * (c.bent === 'lurk' ? 2 : 1));
}

/** After them, out of sight. If they've stopped somewhere, or there are only one or two, round to where they can be had. */
function stalk(m: Mission, sim: Sim, c: Cell, ids: readonly number[], g: Point & { n: number; vx: number; vz: number; at: number }): void {
  const s = m.shadows!;
  const halted = Math.hypot(g.vx, g.vz) < 0.5 && sim.tick - g.at < secs(4);
  const ready = sim.tick >= c.rest - secs(4);
  // (A pair by itself doesn't go up to six of them to have a go.)
  const close = ready && ((halted && g.n <= 5) || g.n <= 2) ? s.flank(sim, g, ids.length) : null;
  const ahead = { x: g.x + g.vx * 1.5, z: g.z + g.vz * 1.5 };
  const spot = close ?? s.hide(sim, ahead, ids.length, g.n > 5 ? 13 : 9, g.n > 5 ? 20 : 15);
  c.now = 'stalk';
  c.since = sim.tick;
  c.until = sim.tick + secs(close ? 9 : 6);
  if (spot) go(sim, m, c, ids, 'stalk', { stands: spot.stands, zone: close ? { x: g.x, z: g.z } : spot.zone }, close ? 9 : 6);
}

/** Others are in a fight not far from here: round to the side of whoever they're up against, without being seen, and at them. */
function assist(m: Mission, sim: Sim, c: Cell, ids: readonly number[], at: Point): boolean {
  const s = m.shadows!;
  if (sim.tick < c.rest || camped(m, sim)) return false;
  // (Whoever holds a house doesn't leave it for something at the other end of town.)
  const reach = c.bent === 'stalk' ? 44 : 20;
  const fight = m.teams.find((q, n) => q !== c && q.now === 'fight' && c.asked < q.since && sim.tick - q.since > secs(1.5) && gap(q.zone, at) < reach && m.group(name(n)).length > 0);
  if (!fight) return false;
  if (m.teams.filter((q, n) => q !== c && q.asked >= fight.since && m.group(name(n)).length > 0).length >= s.nerve.help) return false;
  const [g] = s.groups(sim.tick, secs(8)).sort((a, b) => gap(a, fight.zone) - gap(b, fight.zone));
  if (!g || g.x > EDGE + 2) return false;
  const spot = s.flank(sim, g, ids.length) ?? s.hide(sim, g, ids.length, 8, 15);
  if (!spot || spot.stands.some((p) => s.covered(sim, p))) return false;
  c.asked = sim.tick;
  go(sim, m, c, ids, 'stalk', { stands: spot.stands, zone: { x: g.x, z: g.z } }, 30);
  c.sharp = sim.tick + secs(35);
  return true;
}

/** Whoever has the long rifle: to another place high up, with the other one watching the way there. */
function perch(m: Mission, sim: Sim, c: Cell, ids: readonly number[], at: Point, hit = false): void {
  const s = m.shadows!;
  const { map } = sim;
  const house = (p: Point): number => map.house[map.idx(Math.floor(p.x), Math.floor(p.z))];
  const taken = (p: Point): boolean => (house(p) === m.vars.post && m.group('eyes').length > 0) || m.teams.some((q) => q !== c && q.bent === 'shoot' && house(q.stands[0]) === house(p));
  const [g] = quarry(m, sim, c, at);
  let best: Stand | null = null;
  let top = -Infinity;
  s.nests.forEach((p, k) => {
    if (gap(p, c.stands[0]) < 2.5 || taken(p) || s.about(sim, p, 7).length || s.covered(sim, p)) return;
    // The best view, the same house, and somebody to be seen from there.
    const score = -k * 0.08 - gap(p, at) * 0.06 + (house(p) === house(at) ? 1.2 : 0) + (g && gap(p, g) < LONG && s.line(sim, p, g) ? 1.5 : 0) + sim.rng.next() * 0.8;
    if (score > top) [best, top] = [p, score];
  });
  c.rest = sim.tick + secs(2 + s.nerve.rest * 0.5);
  // Being shot at up here, or nowhere to go: indoors, out of sight, until things have calmed down.
  const home = house(at);
  if (hit || !best) {
    const spot = home ? s.under(sim, home, ids.length) : s.hide(sim, at, ids.length, 3, 12);
    if (spot) return go(sim, m, c, ids, 'lurk', spot, sim.rng.range(12, 24), true);
    if (!best) {
      c.now = 'lurk';
      c.since = sim.tick;
      c.until = sim.tick + secs(10);
      return;
    }
  }
  const nest: Stand = { ...(best as Stand) };
  if (g) nest.face = Math.atan2(g.x - nest.x, g.z - nest.z);
  const guard = ids.length > 1 ? [s.guard(sim, nest)] : [];
  go(sim, m, c, ids, 'lurk', { stands: [nest, ...guard], zone: { x: nest.x + Math.sin(nest.face) * 8, z: nest.z + Math.cos(nest.face) * 8 } }, sim.rng.range(...s.nerve.wait));
}

/** They give ground, one covering the other: to the next room, the next floor, the next house. There they turn round. */
function back(m: Mission, sim: Sim, c: Cell, ids: readonly number[], marks: readonly number[]): boolean {
  const s = m.shadows!;
  const u = sim.units;
  c.falls++;
  c.rest = sim.tick + secs(3);
  const spot = s.refuge(sim, { x: u.x[ids[0]], z: u.z[ids[0]], layer: u.layer[ids[0]], face: 0 }, ids.length);
  if (!spot) return false;
  c.now = 'back';
  c.since = sim.tick;
  c.until = sim.tick + secs(14);
  c.stands = spot.stands;
  c.zone = spot.zone;
  c.sharp = sim.tick + secs(75);
  // Something to keep heads down with: a grenade for whoever means to follow, or a flashbang.
  if (!s.lobAt(sim, ids, marks, 1) && marks.length) {
    const [j] = marks;
    const by = ids.find((i) => sim.grenades.flash[i] > 0 && sim.grenades.canThrow(i, u.x[j], u.z[j], 'flash', u.layer[j]));
    if (by !== undefined) sim.grenades.throwAt(by, u.x[j], u.z[j], 'flash', u.layer[j]);
  }
  s.send(sim, ids.slice(0, 1), spot.stands, true);
  c.follow = ids.length > 1 ? sim.tick + secs(1.6) : 0;
  return true;
}

/** Stay where they are for now, weapons on the way the others went. */
function hold(sim: Sim, c: Cell, ids: readonly number[], sec: number, foe?: Point): void {
  const u = sim.units;
  c.now = 'lurk';
  c.since = sim.tick;
  c.until = sim.tick + secs(sec);
  c.sharp = sim.tick + secs(sec + 20);
  if (foe) c.zone = { x: foe.x, z: foe.z };
  c.stands = ids.map((i) => ({ x: u.x[i], z: u.z[i], layer: u.layer[i], face: Math.atan2(c.zone.x - u.x[i], c.zone.z - u.z[i]) }));
}

/** Shooting it out: from behind something, one of them always shooting while the other finds a better place. */
function fight(m: Mission, sim: Sim, c: Cell, k: number, ids: readonly number[], at: Point, marks: readonly number[], hurt: boolean): void {
  const s = m.shadows!;
  const u = sim.units;
  const { tick } = sim;
  if (marks.length) c.hot = tick;
  const foes = s.about(sim, at, 26);
  const cold = (tick - c.hot) * TICK_SEC;
  const far = c.bent === 'shoot' && !foes.some((f) => gap(f, at) < 9);
  // A shot or two, and never from the same place again for long.
  if (far && (hurt || tick - c.since > secs(7) || cold > 3)) {
    c.falls = 0;
    return perch(m, sim, c, ids, at, hurt);
  }
  // It isn't going their way: more of them than they can hold here, or one of them is down.
  const own = ids.reduce((n, i) => n + u.hp[i] / 110, 0) / c.size;
  const over = foes.filter((f) => gap(f, at) < 3.4 && tick - f.at < secs(1)).length >= 2;
  if (c.falls < s.nerve.falls && tick >= c.rest && tick - c.since > secs(2) && (own < s.nerve.give / (1 + c.falls * 0.5) || over) && back(m, sim, c, ids, marks)) return;
  if ((tick + k * 7) % 10 === 0 && tick - c.since > secs(1.5)) s.lobAt(sim, ids, marks, marks.length ? 2 : 1);
  if (cold > 7) return hold(sim, c, ids, sim.rng.range(...s.nerve.hold), foes[0] ?? s.last ?? undefined);
  const moving = ids.some((i) => u.order[i] === Order.Move);
  for (const i of ids) {
    if (u.order[i] === Order.Move) continue;
    sim.awareness.loosen(ENEMY, u.x[i], u.z[i], 1);
    sim.tactics.hold[i] = 1;
    sim.tactics.crouch(i, true);
    if (moving || tick < c.shift || ids.indexOf(i) !== (Math.floor(tick / 40) + k) % ids.length) continue;
    // Nobody to shoot at from here, or pinned down: a better place, if there is one close by.
    const blind = !marks.some((j) => s.line(sim, { x: u.x[i], z: u.z[i], layer: u.layer[i] }, { x: u.x[j], z: u.z[j], layer: u.layer[j] }));
    const pinned = u.suppressed[i] > 0.3 || sim.tactics.underFire(i);
    if (!blind && !pinned) continue;
    c.shift = tick + secs(sim.rng.range(...s.nerve.shift));
    const spot = s.post(sim, i, foes, ids.filter((q) => q !== i).map((q) => ({ x: u.x[q], z: u.z[q] })), blind ? 6 : 4);
    if (!spot || gap(spot, { x: u.x[i], z: u.z[i] }) < 1) continue;
    sim.tactics.hold[i] = 0;
    if (sim.setDestination(i, spot.x, spot.z, spot.layer)) u.order[i] = Order.Move;
    return;
  }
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
        const over = tick - (m.vars.darkAt ?? tick) > secs(80);
        const all = m.teams.every((q, n) => !m.group(name(n)).length || q === c || q.bent === 'shoot' || (q.now === 'run' && (q.loud || q.leg >= WAYS_IN[q.way].by.length)));
        if (over || all) m.vars.goAt = tick + secs(2);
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
  const marks = s.marks(sim, ids, c.bent === 'shoot' ? LONG : REACH);
  if (c.now === 'fight') return fight(m, sim, c, k, ids, at, marks, hurt);
  if (c.now === 'back') {
    if (c.follow && tick >= c.follow) {
      c.follow = 0;
      return s.send(sim, ids.slice(1), c.stands.slice(1), true);
    }
    // (Whoever is still covering keeps shooting. The first one back turns round.)
    const there = ids.every((i, n) => (c.follow && n) || (u.order[i] !== Order.Move && gap({ x: u.x[i], z: u.z[i] }, c.stands[n] ?? c.stands[0]) < 1.5));
    if (c.follow || (!there && tick < c.until)) {
      for (const i of ids) sim.awareness.loosen(ENEMY, u.x[i], u.z[i], 1);
      return;
    }
    if (!there && marks.length) return s.open(sim, c, ids, marks);
    c.now = 'lurk';
    c.since = tick;
    c.until = tick + secs(sim.rng.range(...s.nerve.hold) * 1.4);
    return;
  }
  if (dark) {
    // Everybody goes now, and not all the same way. Whoever has the rifle stays behind for a bit and keeps yours busy.
    const wait = c.bent === 'shoot' && camped(m, sim) ? (m.vars.goAt ? 14 + (m.vars.goAt - (m.vars.darkAt ?? tick)) * TICK_SEC : 999) : 1 + 2.5 * k;
    if (wait > 20) {
      if (s.ripe(sim, c, ids, marks) || (hurt && marks.length)) return s.open(sim, c, ids, marks);
      s.settle(sim, ids, c.stands);
      if (hurt || tick >= c.until) decide(m, sim, c, ids, at);
      return;
    }
    if (marks.length && marks.some((j) => gap({ x: u.x[j], z: u.z[j] }, at) < 9) && tick - (m.vars.darkAt ?? tick) < secs(60)) return s.open(sim, c, ids, marks);
    if (tick - (m.vars.darkAt ?? tick) > secs(wait)) run(m, sim, c, ids, at);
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
  // Hit, and no telling where from: behind something, and wait for them to show themselves.
  if (hurt) {
    c.sharp = tick + secs(40);
    if (c.bent === 'shoot') return perch(m, sim, c, ids, at, true);
    if (c.falls < s.nerve.falls && tick >= c.rest && back(m, sim, c, ids, marks)) return;
  }
  if (c.bent !== 'shoot' && c.now !== 'slip' && assist(m, sim, c, ids, at)) return;
  const there = s.settle(sim, ids, c.stands);
  if (c.now === 'stalk') {
    if (tick < c.until && !(there && tick - c.since > secs(3)) && !(c.until - c.since > secs(26) && tick - c.since > secs(3) && s.groups(tick, secs(4)).some((g) => gap(g, at) < 34))) return;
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
  // Slipping on: arrived, or not getting anywhere.
  if (there ? tick - c.since > secs(2) : tick >= c.until) decide(m, sim, c, ids, at);
}

/** It's dark, and whoever still holds a house has kept the way open for others: how many are coming? */
function fresh(m: Mission, sim: Sim): number {
  const s = m.shadows!;
  const holding = m.teams.filter((_, k) => m.group(name(k)).length > 0).length;
  let left = Math.min(MOST, holding * FRESH[m.difficulty]);
  const all = left;
  for (let n = 0; left > 0; n++) {
    const some = Math.min(left, 3);
    left -= some;
    const k = m.teams.length;
    const ids = m.muster(sim, name(k), ENEMY, { x: 8 + (n % 2) * 3, z: 46 + ((n * 7) % 25) }, EAST, [[UnitKind.Operator, some]]);
    if (!ids.length) continue;
    for (const i of ids) {
      sim.grenades.frag[i] = s.nerve.frags;
      sim.vision.quiet.add(i);
    }
    const u = sim.units;
    const at = { x: u.x[ids[0]], z: u.z[ids[0]] };
    const spot = { stands: ids.map((i) => ({ x: u.x[i], z: u.z[i], layer: 0, face: EAST })), zone: { x: at.x + 6, z: at.z } };
    const c = { ...newCell('lurk', spot, ids.reduce((t, i) => t + u.hp[i], 0), 0), since: sim.tick };
    m.teams.push(c);
    run(m, sim, c, ids, at);
  }
  return all;
}

/** What people call the place where somebody is. */
function whereabouts(sim: Sim, p: Point, layer: number): string {
  const { map } = sim;
  const at = map.house[map.idx(Math.floor(p.x), Math.floor(p.z))];
  const h = at ? map.houses[at - 1] : [...map.houses].sort((a, b) => gap({ x: a.x0 + a.w / 2, z: a.z0 + a.h / 2 }, p) - gap({ x: b.x0 + b.w / 2, z: b.z0 + b.h / 2 }, p))[0];
  const the = `the ${h.name.toLowerCase()}`;
  if (layer === 1) return `on the roof of ${the}`;
  if (layer > 1) return `on the ${['second', 'third', 'fourth'][layer - 2] ?? 'top'} floor of ${the}`;
  return at && map.indoors(p.x, p.z) ? `in ${the}` : `outside ${the}`;
}

/** Up somewhere with nothing else to do, your marksmen each keep an eye on another side of it, wherever there's most to see. */
function sweep(m: Mission, sim: Sim): void {
  const u = sim.units;
  const { awareness } = sim;
  const eyes = m.group('eyes');
  const taken: number[] = [];
  for (const i of eyes) {
    const p = awareness.posts.get(i);
    if (p) taken.push(p.face);
  }
  for (const i of eyes) {
    if (u.layer[i] === 0 || u.order[i] !== Order.Idle || awareness.posts.has(i)) continue;
    const p = { x: u.x[i], z: u.z[i], layer: u.layer[i] };
    let best = u.heading[i];
    let top = -1;
    for (let k = 0; k < 12; k++) {
      const a = (k * Math.PI) / 6;
      if (taken.some((q) => Math.cos(q - a) > 0.1)) continue;
      let n = 0;
      for (const t of [-0.5, 0, 0.5]) for (let d = 6; d < 32; d += 3) if (m.shadows!.line(sim, p, { x: p.x + Math.sin(a + t) * d, z: p.z + Math.cos(a + t) * d })) n++;
      if (n > top) [best, top] = [a, n];
    }
    taken.push(best);
    awareness.post(i, { ...p, face: best, scan: 1.1, strict: true });
  }
}

/** Your marksmen say what they see from up there; and when it has been quiet for a while, where something moved. */
function overwatch(m: Mission, sim: Sim): void {
  const u = sim.units;
  const { tick } = sim;
  const eyes = m.group('eyes').filter((i) => u.layer[i] > 0);
  const theirs = m.teams.flatMap((_, k) => m.group(name(k)));
  const seen = theirs.filter((j) => sim.vision.isSeen(PLAYER, j));
  if (seen.length || !m.vars.quietAt) m.vars.quietAt = tick;
  if (!eyes.length || tick < (m.vars.toldAt ?? 0)) return;
  const spots = eyes.map((i) => ({ x: u.x[i], z: u.z[i], layer: u.layer[i] }));
  const j = seen.find((q) => tick >= (m.vars[`told${q}`] ?? 0) && spots.some((e) => gap(e, { x: u.x[q], z: u.z[q] }) < 45 && m.shadows!.line(sim, e, { x: u.x[q], z: u.z[q], layer: u.layer[q] })));
  if (j !== undefined) {
    // (Those next to them needn't be mentioned again straight away.)
    const near = seen.filter((q) => gap({ x: u.x[q], z: u.z[q] }, { x: u.x[j], z: u.z[j] }) < 6);
    for (const q of near) m.vars[`told${q}`] = tick + secs(40);
    m.vars.toldAt = tick + secs(9);
    return m.say(sim, `Overwatch: ${near.length > 1 ? `${near.length === 2 ? 'two' : 'several'} of them` : 'one of them'} ${whereabouts(sim, { x: u.x[j], z: u.z[j] }, u.layer[j])}.`);
  }
  if (tick - m.vars.quietAt < secs(TIP[m.difficulty])) return;
  // The pair nearest to any of yours down there.
  const yours = [...m.group('red'), ...m.group('blue')];
  const far = (i: number): number => Math.min(...yours.map((q) => gap({ x: u.x[i], z: u.z[i] }, { x: u.x[q], z: u.z[q] })));
  const [who] = [...theirs].sort((a, b) => far(a) - far(b) || a - b);
  if (who === undefined || !yours.length) return;
  m.vars.quietAt = tick;
  m.vars.toldAt = tick + secs(9);
  m.say(sim, `Overwatch: something moved ${whereabouts(sim, { x: u.x[who], z: u.z[who] }, u.layer[who])}. It’s gone again, no shot.`);
}

/** Up on a roof at the near end of town, two steps apart, with as much of the streets below them as there is to see. */
function lookout(sim: Sim, views: readonly (Stand & { score: number })[]): Stand[] | null {
  const { map } = sim;
  const house = (p: Point): number => map.house[map.idx(Math.floor(p.x), Math.floor(p.z))];
  const roofs = views.filter((p) => p.layer === 1);
  const [best] = roofs.filter((p) => p.x > EDGE - 32).sort((a, b) => b.score - gap(b, START) * 0.8 - (a.score - gap(a, START) * 0.8) || a.x - b.x || a.z - b.z);
  if (!best) return null;
  const mate = roofs.find((p) => house(p) === house(best) && gap(p, best) > 1.5) ?? best;
  return [best, mate].map(({ x, z, layer, face }) => ({ x, z, layer, face }));
}

/** Where a pair is to begin with: on their feet there, facing the right way. */
function put(sim: Sim, ids: readonly number[], stands: readonly Stand[]): void {
  const u = sim.units;
  ids.forEach((i, n) => {
    const at = stands[n] ?? stands[0];
    u.x[i] = u.px[i] = at.x;
    u.z[i] = u.pz[i] = at.z;
    u.layer[i] = u.goalLayer[i] = at.layer;
    u.elev[i] = u.pelev[i] = sim.map.footing(at.x, at.z, at.layer) - sim.map.heightAt(at.x, at.z);
    u.heading[i] = u.pheading[i] = at.face;
  });
}

export const quarter: MissionScript = {
  info: {
    key: 'quarter',
    title: 'House to House',
    brief: 'Their special forces hold the old quarter, and at dark the rest of them come through it to the fort. Clear it before then, house by house and floor by floor. The town is a new one every time.',
    views: 'Command, on foot, close quarters',
    bonus: ['Stop them all before dark', 'Not one of them reaches the fort', 'Lose no more than two soldiers'],
    seed: 5151,
  },
  stages: [
    {
      title: 'Clear the old quarter',
      text: 'They’re in teams of two or three, dug in where you least want them, and they’ll fight for every room. Your marksmen watch from the roof and tell you what they see. Keep your two teams close, and go in from more than one side. Every team still there at dark lets more of them through.',
    },
    {
      title: 'Stop them',
      text: 'They’re all running for the fort now. Get between them and the wall. Three of them inside are too many.',
    },
  ],
  base: START,
  foe: { x: 34, z: 56 },
  map: (seed) => layQuarter(seed),
  anew: true,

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
    for (const i of [...red, ...blue]) {
      sim.grenades.flash[i] = FLASHES[m.difficulty];
      sim.grenades.frag[i] = FRAGS[m.difficulty];
    }
    // They wait for nobody's orders and run after nobody: they have a plan of their own.
    const nerve = NERVE[m.difficulty];
    const s = (m.shadows = new Shadows(nerve, EDGE + 6));
    sim.awareness.minds.delete(ENEMY);
    sim.rooms.brains.set(ENEMY, nerve.sting);
    const views = s.survey(sim);
    // Your two marksmen went in ahead: up on a roof at this end of the town, with the street below them.
    const eyes = m.muster(sim, 'eyes', PLAYER, { x: START.x + 2, z: START.z }, WEST, [[UnitKind.Marksman, 2]]);
    const post = lookout(sim, views);
    if (post) {
      m.vars.post = sim.map.house[sim.map.idx(Math.floor(post[0].x), Math.floor(post[0].z))];
      put(sim, eyes, post);
      sim.tactics.setHold(eyes, true, false);
    }
    // (They've watched yours get out over there.)
    for (const i of [...red, ...blue]) s.intel.push({ i, x: u.x[i], z: u.z[i], layer: 0, vx: 0, vz: 0, at: 0 });
    s.last = { x: START.x, z: START.z };
    m.vars.campedTill = secs(45);
    const far = (p: Point): boolean => !post || gap(p, post[0]) > 15;
    // Theirs: the rifles where there's the most to see (but not yours, straight away), the rest each in a part of town of their own.
    TEAMS[m.difficulty].forEach((n, k) => {
      const shoot = k < RIFLES[m.difficulty];
      const ids = m.muster(sim, name(k), ENEMY, { x: 34, z: 58 + k }, EAST, shoot ? [[UnitKind.Marksman, 1], [UnitKind.Operator, n - 1]] : [[UnitKind.Operator, n]]);
      for (const i of ids) {
        sim.grenades.frag[i] = nerve.frags;
        sim.grenades.flash[i] = nerve.flashes;
        // (The one with the rifle keeps as quiet as the rest.)
        sim.vision.quiet.add(i);
      }
      const free = (p: Point): boolean => far(p) && !m.teams.some((c) => gap(c.stands[0], p) < 13);
      let spot: { stands: Stand[]; zone: Point } | null = null;
      if (shoot) {
        const open = (p: Stand): boolean => !!post?.some((e) => s.line(sim, p, e) || s.line(sim, e, p));
        const nest = s.nests.find((p) => free(p) && !open(p) && !open(s.guard(sim, p)) && !m.teams.some((c) => gap(c.stands[0], p) < 20));
        if (nest) spot = { stands: [{ ...nest }, s.guard(sim, nest)], zone: { x: nest.x + Math.sin(nest.face) * 8, z: nest.z + Math.cos(nest.face) * 8 } };
      }
      for (let t = 0; t < 14 && !spot; t++) {
        const h = sim.map.houses[sim.rng.int(sim.map.houses.length)];
        const p = { x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 };
        if (!far(p) || (t < 9 && !free(p))) continue;
        spot = s.lay(sim, p, ids.length, (q) => gap(q, p) > 16);
        // (Not where yours would see them straight away, nor on top of them.)
        if (spot?.stands.some((a) => !far(a) || a.x > EDGE || (gap(a, START) < 34 && s.line(sim, START, a)) || post?.some((e) => s.line(sim, e, a)))) spot = null;
      }
      spot ??= s.hide(sim, { x: 40, z: 40 + 12 * (k % 4) }, ids.length, 0, 14) ?? { stands: ids.map((i) => ({ x: u.x[i], z: u.z[i], layer: 0, face: EAST })), zone: { x: 40, z: 58 } };
      put(sim, ids, spot.stands);
      m.teams.push({ ...newCell(shoot ? 'shoot' : k === RIFLES[m.difficulty] ? 'stalk' : 'lurk', spot, ids.reduce((t, i) => t + u.hp[i], 0), secs(nerve.wait[0] + 12 * k)), size: n });
    });
    m.vars.all = TEAMS[m.difficulty].reduce((a, b) => a + b, 0);
    sim.holdClock = FROM;
  },

  update(m, sim) {
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], START, [m.group('red'), m.group('blue'), m.group('eyes')]);
      m.say(sim, `${{ 8: 'Eight', 11: 'Eleven', 12: 'Twelve' }[m.vars.all] ?? 'A lot'} of them are holding the old quarter, and when it’s dark the rest of them come through. Our two marksmen are on ${m.vars.post ? `the roof of the ${sim.map.houses[m.vars.post - 1].name.toLowerCase()}` : 'their way'}.`);
    }
    const sec = sim.tick * TICK_SEC;
    const dark = m.stage === 1;
    if (!dark) {
      m.timer = Math.max(0, LIGHT[m.difficulty] - sec);
      sim.holdClock = FROM + (TO - FROM) * late(m, sim) ** 1.6;
      if (m.timer <= 0) {
        m.settle(0, false);
        m.vars.darkAt = sim.tick;
        m.begin(sim, 1, 'command', [], START);
        const more = fresh(m, sim);
        m.say(sim, more ? `That’s the last of the light, and here come the others: ${more} more, from the west. Between them and the wall, quick!` : 'That’s the last of the light. They’ll all go now. Between them and the wall, quick!');
      } else if (sec > 20 && !m.group('red').length && !m.group('blue').length) {
        // Nobody left down there: they needn't wait for the dark, and call the others in straight away.
        m.settle(0, false);
        m.vars.darkAt = sim.tick;
        m.timer = null;
        m.begin(sim, 1, 'command', [], START);
        const more = fresh(m, sim);
        m.say(sim, `Both teams are down, and they know it. They’re not waiting for the dark any more${more ? `, and ${more} more are coming from the west` : ''}!`);
      } else if (m.timer < 45 && !m.vars.warned) {
        m.vars.warned = 1;
        m.say(sim, 'Less than a minute of light left. Think about who’s going to be standing in front of the fort.');
      }
    }
    if (sim.tick % 5 === 0) {
      m.shadows!.look(sim);
      watch(m, sim);
      sweep(m, sim);
      overwatch(m, sim);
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
