import { bearing } from '../radio';
import { angleDiff, exposure, flankRoute, homeField, planBreaches, type SiegeMemory } from '../siege';
import type { Sim } from '../sim';
import { STRUCTURE_DEFS, type Structure } from '../structures';
import { Order } from '../units';
import { UNIT_TYPES } from '../unitTypes';
import { centre, ENEMY, PLAYER, type Point } from './common';
import { FORT } from './fortGround';
import type { Mission } from './mission';

/**
 * Attacks that look before they leap, for missions without a commander on the other side. Each lot picks the weakest
 * stretch of whatever you've built (towers, traps, thickness, and where the last lot was beaten back all count), walks
 * round to it out of reach, opens it and goes in; with a howitzer along, that takes down the gun towers first. So where your walls are, and where they aren't, decides where they come.
 */
export interface Column {
  ids: number[];
  /** What they're after (0: the HQ). */
  at: number;
  /** The wall or gate they mean to open (0: there's a way in already). */
  wall: number;
  /** Just outside it. */
  ox: number;
  oz: number;
  route: Point[];
  leg: number;
  /** ('held': they've taken the fort and stay in it. 'out': no way in and nothing left to make one with, so back they go.) */
  phase: 'march' | 'soften' | 'breach' | 'in' | 'held' | 'out';
  /** Where they came from. */
  from: Point;
  /** Where they were when they last got anywhere, and when that was. */
  still: Point & { since: number };
  since: number;
  /** Bearing of the way in, seen from what they're after. */
  angle: number;
  /** How many set out. */
  size: number;
  /** Special forces who open the gate from the inside while the rest wait. */
  inside: number[];
  /** Howitzers: they stay back. */
  guns: number[];
}

/** Seconds for one leg of the march, for a breach, and for two people to get a gate open. */
const LEG_SEC = 45;
const BREACH_SEC = 70;
/** The rest wait this long for the guns to deal with the gun towers over the way in, and how near those have to be to count. */
const SOFTEN_SEC = 48;
const COVERED = 17;
const GATE_SEC = 80;
/** This long on the same spot with nobody to shoot at, and it isn't working. */
const STILL_SEC = 22;

const opens = (sim: Sim, i: number): boolean => {
  const t = UNIT_TYPES[sim.units.kind[i]];
  return sim.units.charges[i] > 0 || !!t.siege || !!t.artillery;
};

const target = (sim: Sim, at: number): Structure | undefined => {
  const s = at ? sim.structureById(at) : undefined;
  return s?.owner === PLAYER ? s : sim.economy.hqOf(PLAYER);
};

/** Somebody can walk in: where they'd come through the wall, if there is one (a hole, or a side left open). */
function gapIn(sim: Sim, from: Point, s: Structure): Point | null {
  const { map } = sim;
  const field = homeField(sim, ENEMY, from.x, from.z);
  if (!field) return null;
  const far = (x: number, z: number): number => (map.inBounds(x, z) ? field.distAt(map.idx(x, z)) : Infinity);
  let [x, z] = [Math.floor(s.doorX), Math.floor(s.doorZ)];
  if (!Number.isFinite(far(x, z))) return null;
  for (let k = 0; k < 90; k++) {
    // From their door to the open: the first place with wall close by.
    let walls = 0;
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (STRUCTURE_DEFS[sim.structureAt(x + dx, z + dz)?.kind ?? 'house'].armored) walls++;
    if (k > 3 && walls >= 2) return { x: x + 0.5, z: z + 0.5 };
    let [bx, bz, low] = [x, z, far(x, z)];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const d = far(x + dx, z + dz);
      if (d < low) [bx, bz, low] = [x + dx, z + dz, d];
    }
    if (bx === x && bz === z) return null;
    [x, z] = [bx, bz];
  }
  return null;
}

export interface Weakness {
  at: Point;
  /** Which side of what they're after. */
  side: string;
  /** Nothing to break through: a hole in the wall, or no wall there at all. */
  open: 'hole' | 'none' | null;
}

/** Where somebody who has had a good look would come in. */
export function weakness(sim: Sim, from: Point, at?: Structure): Weakness | null {
  const goal = at ?? sim.economy.hqOf(PLAYER);
  if (!goal) return null;
  const c = centre(goal);
  const where = (p: Point, open: Weakness['open']): Weakness => ({ at: p, side: bearing(p.x - c.x, p.z - c.z), open });
  const p = planBreaches(sim, ENEMY, PLAYER, from, { failures: [], heat: new Float32Array(1), heatCell: 1e4 }, { max: 1, spread: 1.2, noise: 0, marchCost: 5, at })[0];
  if (p) return where({ x: p.ox, z: p.oz }, null);
  const gap = gapIn(sim, from, goal);
  return gap ? where(gap, 'hole') : where(softSide(sim, from, goal), 'none');
}

/** No walls in the way: the side with the least looking at it, if that's worth the walk. */
function softSide(sim: Sim, from: Point, s: Structure): Point {
  const c = centre(s);
  const direct = Math.atan2(from.z - c.z, from.x - c.x);
  let best = { x: s.doorX, z: s.doorZ };
  let low = Infinity;
  for (let k = 0; k < 12; k++) {
    const a = direct + (k * Math.PI) / 6;
    const t = sim.map.nearestOnLayer(Math.floor(c.x + Math.cos(a) * 21), Math.floor(c.z + Math.sin(a) * 21), 0, ENEMY, 5);
    if (t < 0) continue;
    const p = { x: (t % sim.map.width) + 0.5, z: Math.floor(t / sim.map.width) + 0.5 };
    const score = exposure(sim, PLAYER, p.x, p.z, null) + exposure(sim, PLAYER, (p.x + c.x) / 2, (p.z + c.z) / 2, null) + angleDiff(a, direct) * 2.2;
    if (score < low) [low, best] = [score, p];
  }
  return best;
}

/** Send them off. `at`: the building they're after instead of the HQ. `inside`: who opens a gate for them, if there is one. */
export function launch(m: Mission, sim: Sim, ids: number[], opts: { at?: Structure; inside?: number[]; from?: Point } = {}): void {
  const u = sim.units;
  const goal = opts.at ?? sim.economy.hqOf(PLAYER);
  if (!ids.length || !goal) return;
  const from = { x: ids.reduce((a, i) => a + u.x[i], 0) / ids.length, z: ids.reduce((a, i) => a + u.z[i], 0) / ids.length };
  const mem: SiegeMemory = { failures: m.beaten.filter((f) => f.of === (opts.at ? 1 : 0)), heat: new Float32Array(1), heatCell: 1e4 };
  const inside = opts.inside ?? [];
  const plan = (gates: boolean) => planBreaches(sim, ENEMY, PLAYER, from, mem, { max: 1, spread: 1.2, noise: m.difficulty === 'hard' ? 2 : 5, marchCost: 5, gates, at: opts.at })[0];
  const p = (inside.length ? plan(true) : undefined) ?? plan(false);
  const gap = p ? null : gapIn(sim, from, goal);
  const side = p ? { x: p.sx, z: p.sz } : softSide(sim, gap ?? from, goal);
  const c = centre(goal);
  const guns = ids.filter((i) => UNIT_TYPES[u.kind[i]].artillery);
  const col: Column = {
    guns,
    ids: ids.filter((i) => !guns.includes(i)),
    at: opts.at?.id ?? 0,
    wall: p?.wall ?? 0,
    ox: p?.ox ?? side.x,
    oz: p?.oz ?? side.z,
    route: p ? flankRoute(sim, ENEMY, PLAYER, from, side, opts.at) : [side],
    leg: 0,
    phase: 'march',
    from: opts.from ?? from,
    still: { ...from, since: sim.elapsed },
    since: sim.elapsed,
    angle: p?.angle ?? Math.atan2(side.z - c.z, side.x - c.x),
    size: ids.length + inside.length,
    inside: [...inside],
  };
  m.columns.push(col);
  sim.enqueue({ type: 'move', owner: ENEMY, ids: [...ids, ...inside], x: col.route[0].x, z: col.route[0].z });
}

/** Enough: back to where they came from. */
export function retreat(sim: Sim, c: Column): void {
  c.phase = 'out';
  const ids = [...c.ids, ...c.inside, ...c.guns];
  if (ids.length) sim.enqueue({ type: 'move', owner: ENEMY, ids, x: c.from.x, z: c.from.z });
}

/** What the guns fire at: a gun tower that covers the way in, and once those are gone the wall itself. */
function mark(sim: Sim, c: Column): Structure | undefined {
  const towers = sim.structures.filter((s) => s.owner === PLAYER && (s.kind === 'guntower' || s.kind === 'mortar') && Math.hypot(centre(s).x - c.ox, centre(s).z - c.oz) < COVERED);
  towers.sort((a, b) => Math.hypot(centre(a).x - c.ox, centre(a).z - c.oz) - Math.hypot(centre(b).x - c.ox, centre(b).z - c.oz) || a.id - b.id);
  return towers[0];
}

/** Every half second, for every attack under way. `onOpen`: they're in ('gate': let in from the inside). `next`: what to go for after the building they were sent to destroy. */
export function press(m: Mission, sim: Sim, onOpen?: (c: Column, how: 'gate' | 'wall') => void, next?: () => Structure | null): void {
  if (sim.tick % 10 !== 0) return;
  const u = sim.units;
  const live = (i: number): boolean => u.alive[i] === 1 && u.owner[i] === ENEMY;
  for (const c of [...m.columns]) {
    c.ids = c.ids.filter(live);
    c.inside = c.inside.filter(live);
    c.guns = c.guns.filter(live);
    if (c.guns.length) shoot(sim, c);
    if (!c.ids.length && !c.inside.length && !c.guns.length) {
      m.columns.splice(m.columns.indexOf(c), 1);
      // The next lot tries somewhere else.
      m.beaten.push({ angle: c.angle, at: sim.elapsed, of: c.at ? 1 : 0 });
      continue;
    }
    // (Nobody left but the guns: those just go on firing.)
    if (c.phase === 'held' || (!c.ids.length && !c.inside.length)) continue;
    if (c.phase === 'out') {
      // Off the map, for good.
      for (const i of [...c.ids, ...c.guns]) if (Math.hypot(u.x[i] - c.from.x, u.z[i] - c.from.z) < 9) m.vanish(sim, i);
      continue;
    }
    if (c.phase === 'in') {
      if (c.at && sim.structureById(c.at)?.owner !== PLAYER) {
        const then = next?.();
        if (then) {
          c.at = then.id;
          sim.combat.startAssault(c.ids, PLAYER, c.at);
        } else {
          c.phase = 'held';
          sim.enqueue({ type: 'move', owner: ENEMY, ids: [...c.ids], x: FORT.x, z: FORT.z });
        }
        continue;
      }
      const at = { x: c.ids.reduce((a, i) => a + u.x[i], 0) / c.ids.length, z: c.ids.reduce((a, i) => a + u.z[i], 0) / c.ids.length };
      if (Math.hypot(at.x - c.still.x, at.z - c.still.z) > 1.5 || c.ids.some((i) => u.target[i] >= 0 || u.order[i] === Order.Breach)) c.still = { ...at, since: sim.elapsed };
      else if (sim.elapsed - c.still.since > STILL_SEC) {
        // Another look: there may be a way in by now, or they may still have what it takes to make one.
        const w = weakness(sim, at, target(sim, c.at));
        if (w?.open || c.ids.some((i) => opens(sim, i))) {
          m.columns.splice(m.columns.indexOf(c), 1);
          launch(m, sim, [...c.ids, ...c.guns], { at: c.at ? target(sim, c.at) : undefined, from: c.from });
        } else {
          retreat(sim, c);
        }
      }
      continue;
    }
    const storm = (how: 'gate' | 'wall' | null = null): void => {
      c.phase = 'in';
      c.ids.push(...c.inside);
      c.inside = [];
      sim.combat.startAssault(c.ids, PLAYER, target(sim, c.at)?.id === c.at ? c.at : 0);
      if (how) onOpen?.(c, how);
    };
    const wall = c.wall ? sim.structureById(c.wall) : undefined;
    const shut = wall?.owner === PLAYER && !sim.devices.gates.has(c.wall);
    if (c.phase === 'march') {
      const wp = c.route[c.leg];
      const there = c.ids.filter((i) => Math.hypot(u.x[i] - wp.x, u.z[i] - wp.z) < 7).length;
      if (there < c.ids.length * 0.65 && sim.elapsed - c.since < LEG_SEC) continue;
      c.leg++;
      c.since = sim.elapsed;
      if (c.leg < c.route.length) {
        sim.enqueue({ type: 'move', owner: ENEMY, ids: [...c.ids, ...c.inside, ...c.guns], x: c.route[c.leg].x, z: c.route[c.leg].z });
        continue;
      }
      if (!shut) {
        storm();
        continue;
      }
      c.phase = c.guns.length && mark(sim, c) ? 'soften' : 'breach';
      if (c.phase === 'soften') continue;
      if (c.inside.length && wall.kind === 'gate') {
        const breaker = sim.structures.find((s) => s.owner === PLAYER && s.kind === 'breaker' && Math.hypot(s.tx - wall.tx, s.tz - wall.tz) < 40 && sim.devices.job(c.inside[c.inside.length - 1], s));
        sim.enqueue({ type: 'useDevice', owner: ENEMY, ids: [c.inside[0]], id: c.wall });
        if (c.inside.length > 1) sim.enqueue({ type: 'useDevice', owner: ENEMY, ids: [c.inside[1]], id: breaker?.id ?? c.wall });
      } else breach(sim, c, wall, true);
      continue;
    }
    if (!shut) {
      storm(c.inside.length > 0 ? 'gate' : 'wall');
      continue;
    }
    if (c.phase === 'soften') {
      if (c.guns.length && mark(sim, c) && sim.elapsed - c.since < SOFTEN_SEC) continue;
      c.phase = 'breach';
      c.since = sim.elapsed;
      breach(sim, c, wall, true);
      continue;
    }
    if (c.inside.length) {
      if (wall.kind === 'gate' && sim.elapsed - c.since < GATE_SEC) {
        if (!c.inside.some((i) => sim.devices.aimOf(i) === c.wall)) sim.enqueue({ type: 'useDevice', owner: ENEMY, ids: c.inside, id: c.wall });
        continue;
      }
      // They didn't manage. The loud way, then.
      c.ids.push(...c.inside);
      c.inside = [];
      c.since = sim.elapsed;
      breach(sim, c, wall, true);
      continue;
    }
    if (!c.ids.some((i) => opens(sim, i)) || sim.elapsed - c.since > BREACH_SEC) storm();
    else breach(sim, c, wall, false);
  }
}

/** Those who've sat in the fort since they took it are given new charges, and come along. */
export function rejoin(m: Mission, sim: Sim): void {
  for (const c of m.columns.filter((x) => x.phase === 'held')) {
    m.columns.splice(m.columns.indexOf(c), 1);
    for (const i of c.ids) sim.units.charges[i] = Math.max(sim.units.charges[i], UNIT_TYPES[sim.units.kind[i]].charges);
    launch(m, sim, [...c.ids, ...c.guns], { from: c.from });
  }
}

/** The guns: from as far off as they can, on the side the others go in. */
function shoot(sim: Sim, c: Column): void {
  if (c.phase === 'march' || c.phase === 'held' || c.phase === 'out') return;
  const u = sim.units;
  const s = mark(sim, c) ?? (c.wall ? sim.structureById(c.wall) : undefined) ?? target(sim, c.at);
  if (!s || s.owner !== PLAYER) return;
  const idle = c.guns.filter((i) => u.targetStruct[i] !== s.id || u.order[i] === Order.Idle);
  if (idle.length) sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: idle, structure: s.id });
}

/** Those with charges or a big gun open it, the rest come up behind them. */
function breach(sim: Sim, c: Column, wall: Structure, first: boolean): void {
  const u = sim.units;
  const openers = c.ids.filter((i) => opens(sim, i) && (first || u.order[i] === Order.Idle || u.order[i] === Order.Move));
  if (openers.length) sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: openers, structure: wall.id });
  if (!first) return;
  const w = centre(wall);
  const d = Math.hypot(c.ox - w.x, c.oz - w.z) || 1;
  const cover = c.ids.filter((i) => !opens(sim, i));
  if (cover.length) sim.enqueue({ type: 'move', owner: ENEMY, ids: cover, x: c.ox + ((c.ox - w.x) / d) * 3, z: c.oz + ((c.oz - w.z) / d) * 3 });
}
