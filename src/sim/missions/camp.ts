import { placeCore, rebuildCastle, stockUp, type Castle } from '../castle';
import type { Sim } from '../sim';
import { campPosts, manPosts } from '../stations';
import { PRICES, Res, STRUCTURE_DEFS, type Structure, type StructureKind } from '../structures';
import { UnitKind, UNIT_TYPES } from '../unitTypes';
import { weakness, type Weakness } from './besiege';
import { centre, ENEMY, PLAYER, Site, type Point } from './common';
import { CAMP, FORT, RING } from './fortGround';
import type { Mission } from './mission';

/**
 * Your castle on the road, on a later day: everything you built is where you put it, everything that was knocked down
 * is still down, and whoever came through the last battle is there. What the days on this ground have in common.
 */

const EAST = Math.PI / 2;

/** Where they can come from: along the road, down the river bed, and up the track from the south. */
export const WAYS = {
  east: { x: 170, z: 86 },
  north: { x: 6, z: 46 },
  south: { x: 62, z: 168 },
} as const;
export type Way = keyof typeof WAYS;

/** How far round the fort anything may be built. */
const FORT_REACH = 19;
/** What they're after in the fort, most wanted first. */
const PRIZES: StructureKind[] = ['hq', 'barracks', 'depot', 'armory', 'hub', 'generator', 'rations', 'house'];

const inFort = (s: Structure): boolean => Math.max(Math.abs(centre(s).x - FORT.x), Math.abs(centre(s).z - FORT.z)) <= RING;

/** Nobody wrote down what you'd built (a campaign from before that was done): a sensible camp, and the fort as it falls to most. */
function plainCastle(sim: Sim): void {
  placeCore(sim, PLAYER, CAMP.x, CAMP.z, false);
  const s = new Site(sim, PLAYER, CAMP);
  s.ring(RING, ['east', 'west']);
  s.put('breaker', -6, -7);
  s.put('floodlight', 8, 3, EAST);
  s.put('floodlight', -9, -1, -EAST);
  const f = new Site(sim, PLAYER, FORT);
  f.ring(RING, ['east', 'west', 'north', 'south']);
  const of = (kind: StructureKind, dx: number, dz: number): void => void f.put(kind, dx, dz);
  of('depot', -6, -8);
  of('barracks', -9, -2);
  of('house', 6, -8);
  // (The way the army came in.)
  for (const [dx, dz] of [[-RING, 0], [-RING, -2], [-RING, -3]]) {
    const w = sim.structureAt(FORT.x + dx, FORT.z + dz);
    if (w) sim.removeStructure(w);
  }
  stockUp(sim, PLAYER, { timber: 40, concrete: 40, funds: 100 });
  const eco = sim.economy.player(PLAYER);
  eco.stock[Res.Rifle] = 4;
  eco.stock[Res.Steel] = 20;
}

/** The castle, the people, the squad (group 1: at the camp) and whoever holds the fort (group 2). */
export function moveIn(m: Mission, sim: Sim, squad: [number, number][]): void {
  const c = m.castle;
  if (c) rebuildCastle(sim, PLAYER, c);
  else plainCastle(sim);
  const eco = sim.economy.player(PLAYER);
  eco.active = true;
  eco.outposts = [{ ...FORT, r: FORT_REACH }];
  // Nobody starts the day starving, or unable to mend a gate.
  eco.funds = Math.max(eco.funds, 150);
  eco.stock[Res.Produce] = Math.max(eco.stock[Res.Produce], 30 - eco.stock[Res.Meat]);
  eco.stock[Res.Concrete] = Math.max(eco.stock[Res.Concrete], 20);
  if (m.kit.includes('supplies')) {
    eco.funds += 250;
    eco.stock[Res.Concrete] += 40;
    eco.stock[Res.Steel] += 30;
  }
  sim.economy.recount();
  sim.economy.spawnArrivals(PLAYER, Math.max(8, Math.min(c?.people ?? 14, eco.housing)));

  const hq = sim.economy.hqOf(PLAYER)!;
  const door = { x: hq.doorX, z: hq.doorZ };
  // (The Commander in the middle of them.)
  m.muster(sim, 'boss', PLAYER, door, EAST, [[UnitKind.Commander, 1]]);
  m.muster(sim, 'army', PLAYER, door, EAST, squad);
  // Half of everybody else stays at the camp, half holds the fort (never fewer than a handful: the column leaves some behind).
  const [home, away]: [number, number][][] = [[], []];
  for (const [kind, n] of c?.troops ?? ([[UnitKind.Rifleman, 6]] as [number, number][])) {
    if (UNIT_TYPES[kind].vehicle) home.push([kind, n]);
    else {
      if (n > 1) away.push([kind, Math.floor(n / 2)]);
      home.push([kind, Math.ceil(n / 2)]);
    }
  }
  const held = away.reduce((a, [, n]) => a + n, 0);
  if (held < 6) away.push([UnitKind.Rifleman, 6 - held]);
  if (!away.some(([k]) => k === UnitKind.Gunner)) away.push([UnitKind.Gunner, 1]);
  const front = sim.structures.some((s) => s.owner === PLAYER && inFort(s)) ? { x: FORT.x + 0.5, z: FORT.z + 0.5 } : CAMP;
  manPosts(sim, m.muster(sim, 'camp', PLAYER, door, EAST, home), near(campPosts(sim, PLAYER, CAMP, RING, EAST), CAMP));
  manPosts(sim, m.muster(sim, 'fort', PLAYER, front, EAST, away), near(campPosts(sim, PLAYER, FORT, RING, EAST), FORT));
  sim.defender = PLAYER;
}

/** (The two places are far apart, but every wall is yours.) */
const near = <T extends Point>(posts: T[], c: Point): T[] => posts.filter((p) => Math.hypot(p.x - c.x, p.z - c.z) < 30);

/** What they want most of what's left in the fort (null: there's nothing there to hold). */
export function fortPrize(sim: Sim): Structure | null {
  const all = sim.structures.filter((s) => s.owner === PLAYER && !STRUCTURE_DEFS[s.kind].armored && inFort(s));
  for (const kind of PRIZES) {
    const s = all.find((x) => x.kind === kind);
    if (s) return s;
  }
  return null;
}

/** Money, and everything soldiers and vehicles are made of, in funds. */
export const savings = (funds: number, stock: ArrayLike<number>): number =>
  [Res.Steel, Res.Fuel, Res.Rifle, Res.MG, Res.Scoped, Res.Charges, Res.NVKit, Res.Launcher].reduce((n, r) => n + (stock[r] ?? 0) * PRICES[r], funds);

/** What your stores would make in soldiers and tanks before the day is an hour old, in funds: money, steel, fuel, weapons and vehicles. */
export function means(sim: Sim): number {
  const p = sim.economy.player(PLAYER);
  const u = sim.units;
  let n = savings(p.funds, p.stock);
  for (let i = 0; i < u.count; i++) {
    const t = UNIT_TYPES[u.kind[i]];
    if (u.alive[i] && u.owner[i] === PLAYER && t.vehicle && !t.fly) n += t.funds + t.steel * PRICES[Res.Steel] + t.fuel * PRICES[Res.Fuel];
  }
  return n;
}

/** The same for a castle that's put away for the night. */
export function castleMeans(c: Castle): number {
  return c.troops.reduce((n, [kind, count]) => {
    const t = UNIT_TYPES[kind];
    return n + (t?.vehicle && !t.fly ? count * (t.funds + t.steel * PRICES[Res.Steel] + t.fuel * PRICES[Res.Fuel]) : 0);
  }, savings(c.funds, c.stock));
}

/** Rocket soldiers for an attack: they bring one for every two tanks they know of. (The first time, somebody says so.) */
export function rockets(m: Mission, sim: Sim): [number, number][] {
  const u = sim.units;
  let tanks = 0;
  for (let i = 0; i < u.count; i++) {
    const t = UNIT_TYPES[u.kind[i]];
    if (u.alive[i] && u.owner[i] === PLAYER && t.vehicle && t.armed && !t.fly) tanks++;
  }
  const n = Math.min({ easy: 1, normal: 3, hard: 4 }[m.difficulty], Math.ceil(tanks / 2));
  if (n && !m.vars.rockets) {
    m.vars.rockets = 1;
    m.say(sim, 'They know about your tanks, and this group has brought rockets. Keep the tanks behind your infantry.');
  }
  return n ? [[UnitKind.AT, n]] : [];
}

/** Enough of the camp's own to go by: more of them come for a big army, or for full stores, than for a small one (not for good walls: those are yours to enjoy). */
export function crowd(sim: Sim): number {
  const u = sim.units;
  let n = 0;
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && UNIT_TYPES[u.kind[i]].armed) n += UNIT_TYPES[u.kind[i]].vehicle ? 3 : 1;
  const p = sim.economy.player(PLAYER);
  n += Math.max(0, savings(p.funds, p.stock) - 900) / 90;
  return Math.min(1.8, Math.max(0.85, 0.4 + n / 45));
}

const camp = (w: Weakness): string =>
  w.open === 'none' ? `Your camp has no wall in the ${w.side}.` : w.open === 'hole' ? `Anybody can walk into your camp from the ${w.side}.` : `Your camp is weakest in the ${w.side}.`;
const fort = (w: Weakness): string =>
  w.open === 'none' ? `The fort has no wall left in the ${w.side}.` : w.open === 'hole' ? `The fort has a hole in the ${w.side}.` : `The fort is weakest in the ${w.side}.`;

/** Before they come: where they'd get in, as things stand, on the map and in words. It moves as you build. */
export function lookRound(m: Mission, sim: Sim, ways: Way[], after: Structure | null): void {
  if ((sim.tick - m.since) % 60 !== 0) return;
  // (The way round that costs them least.)
  const all = ways.flatMap((w) => weakness(sim, WAYS[w]) ?? []);
  const mine = all.find((w) => w.open) ?? all[0];
  const theirs = after ? weakness(sim, WAYS.east, after) : null;
  m.clue = [mine && camp(mine), theirs && fort(theirs)].filter((t) => !!t).join(' ');
  m.marker = mine?.at ?? null;
  m.places = theirs ? [theirs.at] : [];
}

/** Gun towers at the camp: what a howitzer is brought along for. */
export const gunTowers = (sim: Sim): number => sim.structures.filter((s) => s.owner === PLAYER && s.kind === 'guntower' && Math.hypot(s.tx - CAMP.x, s.tz - CAMP.z) < 30).length;

/** Of the attackers, who's left to worry about. */
export const attackers = (m: Mission): number => m.columns.reduce((a, c) => a + (c.phase === 'out' ? 0 : c.ids.length + c.inside.length + c.guns.length), 0);

/** Which way a group is, seen from your camp. */
export const muster = (m: Mission, sim: Sim, way: Way, kinds: [number, number][]): number[] => {
  const at = WAYS[way];
  return m.muster(sim, 'attack', ENEMY, at, Math.atan2(CAMP.x - at.x, CAMP.z - at.z), kinds);
};
