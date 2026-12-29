import { ringBlueprint, type Side } from './blueprint';
import { serves } from './service';
import type { Sim } from './sim';
import { maxHp, Res, resIdsFor, STRUCTURE_DEFS, upgradeAdd, upgradeMul, type StoreKind, type Structure, type StructureKind } from './structures';
import { Task } from './units';
import { UnitKind, UNIT_TYPES } from './unitTypes';

/** What bases are made of when a battle starts with one: free and instant. */

/** Pre-built core of a base (HQ, hub, housing, stores, barracks, armory), mirrored for the east side. */
export function placeCore(sim: Sim, owner: number, cx: number, cz: number, mirror: boolean): void {
  const at = (kind: Parameters<Sim['placeStructure']>[0], dx: number, dz: number, w: number): void => {
    const tx = mirror ? cx - dx - w : cx + dx;
    sim.placeStructure(kind, owner, tx, cz + dz);
  };
  at('hq', -2, -2, 4);
  at('hub', -7, 2, 2);
  at('house', -8, -8, 2);
  at('house', -5, -8, 2);
  at('depot', 3, -8, 3);
  at('rations', 3, 5, 3);
  at('barracks', 6, -2, 3);
  at('armory', -8, -4, 3);
  at('generator', -4, 5, 2);
}

export function stockUp(sim: Sim, owner: number, extra = { timber: 0, concrete: 0, funds: 0 }): void {
  const eco = sim.economy.player(owner);
  eco.active = true;
  eco.funds = 350 + extra.funds;
  eco.stock[Res.Timber] = 90 + extra.timber;
  eco.stock[Res.Concrete] = 40 + extra.concrete;
  eco.stock[Res.Steel] = 10;
  eco.stock[Res.Produce] = 50;
  eco.stock[Res.Rifle] = 2;
}

/** A compound from the shared ring blueprint. */
export function buildWalledBase(sim: Sim, owner: number, cx: number, cz: number, ring: number, gates: Side[]): void {
  for (const p of ringBlueprint(cx, cz, ring, gates)) sim.placeStructure(p.kind, owner, p.tx, p.tz, p.rot);
}

// ------------------------------------------------------------------ a castle that lasts

/** What one thing you built is, and how it was left: kind, tile, facing, level, how much of it is left (percent), what it makes. */
export type Built = [kind: StructureKind, tx: number, tz: number, rot: number, level: number, left: number, recipe: number];

/** A castle at the end of a day of the campaign: everything needed to put it back on the same ground. */
export interface Castle {
  built: Built[];
  funds: number;
  stock: number[];
  /** Civilians. */
  people: number;
  /** Soldiers and vehicles that aren't in the squad: kind, and how many. */
  troops: [kind: number, n: number][];
}

/** At most this many of a kind stay with you: riflemen, anybody else, vehicles. */
const STAY = { rifle: 18, other: 5, vehicle: 3 };
const HANDS = 60;

const lasts = (kind: StructureKind): boolean => kind === 'hq' || STRUCTURE_DEFS[kind].buildable;

/** The place as it stands, with whatever was taken from the enemy (unless it's still theirs: `own`). `squad`: who isn't counted, because they're somebody. */
export function recordCastle(sim: Sim, owner: number, squad: readonly number[], own = false): Castle {
  const u = sim.units;
  const p = sim.economy.player(owner);
  const all = sim.structures.filter((s) => (own ? s.owner === owner : s.owner !== 0) && lasts(s.kind));
  // (Your own first: the first HQ on the list is the one that counts.)
  all.sort((a, b) => Number(a.owner !== owner) - Number(b.owner !== owner) || a.id - b.id);
  const troops = new Map<number, number>();
  let people = 0;
  for (let i = 0; i < u.count; i++) {
    if (!u.alive[i] || u.owner[i] !== owner) continue;
    const kind = u.kind[i];
    const t = UNIT_TYPES[kind];
    if (kind === UnitKind.Civilian) people += u.task[i] === Task.Recruit ? 0 : 1;
    else if ((serves(kind) || (t.vehicle && !t.fly && kind !== UnitKind.Truck)) && !(u.who[i] && squad.includes(u.who[i]))) troops.set(kind, (troops.get(kind) ?? 0) + 1);
  }
  const most = (k: number): number => (UNIT_TYPES[k].vehicle ? STAY.vehicle : k === UnitKind.Rifleman ? STAY.rifle : STAY.other);
  return {
    built: all.map((s) => [s.kind, s.tx, s.tz, Math.round(s.rot * 1000) / 1000, s.level, Math.max(1, Math.round((100 * s.hp) / maxHp(s))), s.recipe]),
    funds: Math.floor(p.funds),
    stock: Array.from(p.stock, (n) => Math.floor(n)),
    people: Math.min(HANDS, people),
    troops: [...troops].sort((a, b) => a[0] - b[0]).map(([k, n]) => [k, Math.min(most(k), n)]),
  };
}

/** Put it all back: every wall where it was, and every hole too. (People and soldiers are up to whoever calls this.) */
export function rebuildCastle(sim: Sim, owner: number, c: Castle): Structure[] {
  const { map } = sim;
  const out: Structure[] = [];
  // (Stairs lean on a wall, so that has to be there first.)
  for (const [kind, tx, tz, rot, level, left, recipe] of [...c.built].sort((a, b) => Number(a[0] === 'stairs') - Number(b[0] === 'stairs'))) {
    const def = STRUCTURE_DEFS[kind];
    if (!def) continue;
    // Whatever stood in the way was cleared the day it was built.
    for (let z = tz - 1; z <= tz + Math.max(def.w, def.h); z++) {
      for (let x = tx - 1; x <= tx + Math.max(def.w, def.h); x++) if (map.inBounds(x, z) && map.treeAt[map.idx(x, z)] >= 0) map.clearTree(map.treeAt[map.idx(x, z)]);
    }
    const s = sim.placeStructure(kind, owner, tx, tz, rot);
    if (!s) continue;
    s.level = Math.max(1, Math.min((def.upgrades?.length ?? 0) + 1, level));
    s.hp = (maxHp(s) * left) / 100;
    if (def.recipes?.[recipe]) s.recipe = recipe;
    out.push(s);
  }
  const p = sim.economy.player(owner);
  p.active = true;
  p.funds = c.funds;
  c.stock.forEach((n, r) => {
    if (r < p.stock.length) p.stock[r] = n;
  });
  sim.economy.recount();
  sim.economy.allocatePower();
  return out;
}

/** Seconds of a day that count as work while you're away. */
const WORKDAY = 110;
/** Weapons an arms factory finishes in that time, at most. */
const SHIFT = 4;

/**
 * A day goes by without you. What's damaged is mended (what's gone stays gone), and everybody with a job does it, as far as
 * there are hands and room in the stores.
 */
export function restCastle(c: Castle): Castle {
  const stock = [...c.stock];
  const room: Record<StoreKind, number> = { materials: 0, food: 0, gear: 0 };
  let beds = 0;
  const works: Structure[] = [];
  for (const [kind, , , , level, , recipe] of c.built) {
    const def = STRUCTURE_DEFS[kind];
    if (!def) continue;
    const s = { kind, level, recipe } as Structure;
    if (def.storage) room[def.storage.kind] += def.storage.capacity * upgradeMul(s, 'storage');
    beds += (def.housing ?? 0) + upgradeAdd(s, 'housing');
    if (def.producer || def.recipes) works.push(s);
  }
  const add = (r: number, n: number, store: StoreKind): void => {
    const full = resIdsFor(store).reduce<number>((a, k) => a + (stock[k] ?? 0), 0);
    stock[r] = (stock[r] ?? 0) + Math.max(0, Math.min(Math.floor(n), Math.floor(room[store] - full)));
  };
  // (Raw materials first, then whoever works with them.)
  works.sort((a, b) => Number(!!STRUCTURE_DEFS[a.kind].recipes) - Number(!!STRUCTURE_DEFS[b.kind].recipes));
  for (const s of works.slice(0, c.people)) {
    const { producer, recipes } = STRUCTURE_DEFS[s.kind];
    if (producer) {
      const trips = WORKDAY / (producer.work * upgradeMul(s, 'work') + (producer.gather ? 14 : 9));
      add(producer.output, trips * (producer.batch + upgradeAdd(s, 'load')), producer.output === Res.Produce || producer.output === Res.Meat ? 'food' : 'materials');
    } else if (recipes) {
      const r = recipes[s.recipe] ?? recipes[0];
      const n = Math.min(SHIFT, Math.floor(stock[Res.Steel] / r.inputAmount));
      stock[Res.Steel] -= n * r.inputAmount;
      add(r.output, n, 'gear');
    }
  }
  return {
    built: c.built.map((b) => [b[0], b[1], b[2], b[3], b[4], Math.min(100, b[5] + 60), b[6]]),
    funds: c.funds + 40 + 3 * c.people,
    stock,
    people: Math.max(c.people, Math.min(beds, c.people + 4, HANDS)),
    troops: c.troops,
  };
}

/** Whatever was kept in the browser, as far as it makes sense. */
export function readCastle(raw: unknown): Castle | null {
  const r = raw as Partial<Record<keyof Castle, unknown>> | null | undefined;
  if (!r || typeof r !== 'object' || !Array.isArray(r.built) || !Array.isArray(r.stock) || !Array.isArray(r.troops)) return null;
  const num = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);
  const built = r.built.slice(0, 2000).flatMap((b: unknown): Built[] => {
    if (!Array.isArray(b) || typeof b[0] !== 'string' || !Object.hasOwn(STRUCTURE_DEFS, b[0]) || !lasts(b[0] as StructureKind)) return [];
    const rot = typeof b[3] === 'number' && Number.isFinite(b[3]) ? b[3] : 0;
    return [[b[0] as StructureKind, Math.floor(num(b[1], 1000)), Math.floor(num(b[2], 1000)), rot, Math.floor(num(b[4], 9)) || 1, num(b[5], 100) || 1, Math.floor(num(b[6], 20))]];
  });
  if (!built.some((b) => b[0] === 'hq')) return null;
  return {
    built,
    funds: num(r.funds, 1e5),
    stock: Array.from({ length: Object.keys(Res).length }, (_, k) => num((r.stock as unknown[])[k], 1e4)),
    people: Math.floor(num(r.people, HANDS)),
    troops: r.troops.flatMap((t: unknown): [number, number][] => (Array.isArray(t) && typeof t[0] === 'number' && UNIT_TYPES[t[0]] && (serves(t[0]) || UNIT_TYPES[t[0]].vehicle) ? [[t[0], Math.floor(num(t[1], STAY.rifle))]] : [])),
  };
}
