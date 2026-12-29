import { TICK_RATE, TICK_SEC } from './clock';
import { Block, Tile, type GameMap } from './map';
import type { Sim } from './sim';
import {
  FOOD_RES,
  PRICES,
  RES_COUNT,
  RES_INFO,
  inText,
  Res,
  STRUCTURE_DEFS,
  maxHp,
  nextUpgrade,
  upgradeAdd,
  upgradeMul,
  footprint,
  resIdsFor,
  type Cost,
  type ResId,
  type StoreKind,
  type Structure,
  type StructureKind,
} from './structures';
import { UNIT_TYPES, UnitKind } from './unitTypes';
import { CONTRACTS, CONTRACT_COOLDOWN } from './contracts';
import { CARRY_LOG, CARRY_NONE, Order, Task } from './units';

// ------------------------------------------------------------------ tuning tables

export interface RationLevel {
  key: string;
  name: string;
  /** Food units eaten per civilian per minute. */
  perMin: number;
  morale: number;
}

export const RATION_LEVELS: RationLevel[] = [
  { key: 'none', name: 'None', perMin: 0, morale: -8 },
  { key: 'half', name: 'Half', perMin: 0.25, morale: -3 },
  { key: 'normal', name: 'Normal', perMin: 0.5, morale: 2 },
  { key: 'extra', name: 'Extra', perMin: 0.75, morale: 5 },
  { key: 'double', name: 'Double', perMin: 1, morale: 8 },
];

export interface TaxLevel {
  key: string;
  name: string;
  /** Funds per civilian per minute (negative = bribe paid out). */
  perMin: number;
  morale: number;
}

export const TAX_LEVELS: TaxLevel[] = [
  { key: 'bribe', name: 'Bribe', perMin: -1, morale: 5 },
  { key: 'none', name: 'None', perMin: 0, morale: 2 },
  { key: 'low', name: 'Low', perMin: 1, morale: 0 },
  { key: 'normal', name: 'Normal', perMin: 1.6, morale: -2 },
  { key: 'high', name: 'High', perMin: 2.4, morale: -5 },
  { key: 'extortionate', name: 'Extortionate', perMin: 3.4, morale: -9 },
];

/** Morale moves by (sum of factors) / MORALE_DIVISOR per second. */
const MORALE_DIVISOR = 20;
/** Max distance from your HQ at which you may build. */
export const BUILD_RADIUS = 40;
const ENEMY_KEEP_OUT = 10;
const TREE_SEARCH_RADIUS = 36;
const CHOP_SEC = 3;
const ARRIVE_R = 1.25;
/** Fraction of cost refunded on demolish. */
const REFUND = 0.5;
/** Where people with nothing to do spend their time. */
/** What a quarry can dig stone out of. */
const ROCKY = new Set<number>([Tile.Rock, Tile.Ruin, Tile.Cliff]);
/** Buildings need ground no more uneven than this from corner to corner (the big maps). */
const TOO_STEEP = 1.25;

function unevenness(map: GameMap, tx: number, tz: number, w: number, h: number): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let z = tz; z <= tz + h; z++) {
    for (let x = tx; x <= tx + w; x++) {
      const y = map.vertexHeight(x, z);
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
  }
  return hi - lo;
}

const HAUNTS = new Set<StructureKind>(['hub', 'hq', 'house', 'rations', 'market', 'depot']);
const DEFENSE_KINDS: StructureKind[] = ['wall', 'tower', 'gate', 'stairs', 'guntower'];
/** Room for fewer tiles than this and no way out: a gap between buildings, not a courtyard. */
const POCKET = 150;

interface Rect {
  tx: number;
  tz: number;
  w: number;
  h: number;
}
const within = (r: Rect, x: number, z: number): boolean => x >= r.tx && z >= r.tz && x < r.tx + r.w && z < r.tz + r.h;

export interface MoraleFactor {
  key: string;
  label: string;
  value: number;
}

export class PlayerEconomy {
  /** Only active economies eat, pay taxes and attract civilians. */
  active = false;
  funds = 0;
  readonly stock = new Float64Array(RES_COUNT);
  morale = 60;
  rationLevel = 2;
  taxLevel = 3;
  // Derived each economy second:
  population = 0;
  idle = 0;
  housing = 0;
  materialsCap = 0;
  foodCap = 0;
  gearCap = 0;
  /** Seconds of food left at the current ration level (Infinity if not eating). */
  foodSeconds = Infinity;
  factors: MoraleFactor[] = [];
  moraleTrend = 0;
  arrivalTimer = 0;
  departTimer = 0;
  /** Keep working through the night (costs morale after dark). */
  nightShift = false;
  /** Flares on hand (one more every FLARE_REGEN_SEC, up to FLARE_MAX). */
  flares = FLARE_MAX;
  flareTimer = 0;
  /** Sim time when the next PMC contract can be signed. */
  contractAt = 0;
  powerSupply = 0;
  powerDemand = 0;
  /** Missions: a fixed supply that needs no workers (null = whatever the generators make). */
  mains: number | null = null;

  /** Places besides the HQ where anything may be built (a fort you've taken). */
  outposts: { x: number; z: number; r: number }[] = [];

  constructor(readonly owner: number) {}

  stored(kind: StoreKind): number {
    let s = 0;
    for (const r of resIdsFor(kind)) s += this.stock[r];
    return s;
  }

  cap(kind: StoreKind): number {
    return kind === 'food' ? this.foodCap : kind === 'gear' ? this.gearCap : this.materialsCap;
  }

  canAfford(c: Cost): boolean {
    return (
      (c.funds ?? 0) <= this.funds + 1e-9 &&
      (c.timber ?? 0) <= this.stock[0] + 1e-9 &&
      (c.concrete ?? 0) <= this.stock[1] + 1e-9 &&
      (c.steel ?? 0) <= this.stock[4] + 1e-9 &&
      (c.fuel ?? 0) <= this.stock[Res.Fuel] + 1e-9
    );
  }

  pay(c: Cost): void {
    this.funds -= c.funds ?? 0;
    this.stock[0] -= c.timber ?? 0;
    this.stock[1] -= c.concrete ?? 0;
    this.stock[4] -= c.steel ?? 0;
    this.stock[Res.Fuel] -= c.fuel ?? 0;
  }

  /** Why `c` can't be paid, or null. */
  shortOf(c: Cost): string | null {
    if ((c.timber ?? 0) > this.stock[0] + 1e-9) return 'Not enough timber';
    if ((c.concrete ?? 0) > this.stock[1] + 1e-9) return 'Not enough concrete';
    if ((c.steel ?? 0) > this.stock[4] + 1e-9) return 'Not enough steel';
    if ((c.fuel ?? 0) > this.stock[Res.Fuel] + 1e-9) return 'Not enough fuel';
    if ((c.funds ?? 0) > this.funds + 1e-9) return 'Not enough funds';
    return null;
  }
}

export interface PlaceCheck {
  ok: boolean;
  reason?: string;
}

export const FLARE_MAX = 3;
export const FLARE_REGEN_SEC = 60;

/** Economy: population, morale, storage, placement, recruiting, and the civilian work cycle. */
export class Economy {
  readonly players = new Map<number, PlayerEconomy>();
  /** Why the last wall line failed (for UI feedback). */
  lastWallReason = '';
  private secTimer = 0;

  constructor(private sim: Sim) {}

  player(owner: number): PlayerEconomy {
    let p = this.players.get(owner);
    if (!p) {
      p = new PlayerEconomy(owner);
      this.players.set(owner, p);
    }
    return p;
  }

  // ------------------------------------------------------------------ placement

  hqOf(owner: number): Structure | undefined {
    return this.sim.structures.find((s) => s.owner === owner && s.kind === 'hq');
  }

  /** Inside the build radius and away from the enemy. */
  private territory(owner: number, cx: number, cz: number, kind: StructureKind): PlaceCheck {
    const hq = this.hqOf(owner);
    // Work sites, farms and stores can go wherever the resources are; everything else stays near the HQ.
    const def = STRUCTURE_DEFS[kind];
    const anywhere = def.category === 'industry' || def.category === 'food' || def.storage?.kind === 'materials' || def.storage?.kind === 'food';
    const near = (): boolean => this.player(owner).outposts.some((o) => Math.hypot(cx - o.x, cz - o.z) <= o.r);
    if (hq && !anywhere && Math.hypot(cx - (hq.tx + hq.w / 2), cz - (hq.tz + hq.h / 2)) > BUILD_RADIUS && !near()) {
      return { ok: false, reason: 'Too far from your HQ' };
    }
    for (const s of this.sim.structures) {
      if (s.owner === owner || s.owner === 0) continue;
      if (Math.hypot(cx - (s.tx + s.w / 2), cz - (s.tz + s.h / 2)) < ENEMY_KEEP_OUT) {
        return { ok: false, reason: 'Too close to the enemy' };
      }
    }
    return { ok: true };
  }

  /** Is the tile empty ground that can take a structure? Returns a reason if not. */
  private tileFree(x: number, z: number): string | null {
    const map = this.sim.map;
    if (!map.inBounds(x, z)) return 'Off the map';
    const i = map.idx(x, z);
    if (map.blocked[i] !== Block.Free || map.structAt[i] !== 0) return 'Blocked';
    if (map.treeAt[i] >= 0) return 'Trees in the way';
    return null;
  }

  /** Enemy soldiers standing on the footprint block construction (your own people step aside). */
  private enemiesOn(owner: number, x: number, z: number, w: number, h: number): boolean {
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.layer[i] !== 0 || u.owner[i] === owner) continue;
      const ux = Math.floor(u.x[i]);
      const uz = Math.floor(u.z[i]);
      if (ux >= x && uz >= z && ux < x + w && uz < z + h) return true;
    }
    return false;
  }

  canPlace(owner: number, kind: StructureKind, tx: number, tz: number, rot = 0): PlaceCheck {
    const def = STRUCTURE_DEFS[kind];
    const map = this.sim.map;
    if (!def.buildable) return { ok: false, reason: 'Not buildable' };
    const { w, h } = footprint(kind, rot);
    for (let z = tz; z < tz + h; z++) {
      for (let x = tx; x < tx + w; x++) {
        const r = this.tileFree(x, z);
        if (r) return { ok: false, reason: r };
      }
    }
    if (map.relief && !DEFENSE_KINDS.includes(kind) && unevenness(map, tx, tz, w, h) > TOO_STEEP) return { ok: false, reason: 'The ground is too steep' };
    if (this.enemiesOn(owner, tx, tz, w, h)) return { ok: false, reason: 'Enemies in the way' };
    const terr = this.territory(owner, tx + w / 2, tz + h / 2, kind);
    if (!terr.ok) return terr;
    if (def.requires === 'nearRock') {
      let rock = 0;
      for (let z = tz - 1; z <= tz + h; z++) {
        for (let x = tx - 1; x <= tx + w; x++) {
          if (map.inBounds(x, z) && ROCKY.has(map.tileAt(x, z))) rock++;
        }
      }
      if (rock < 2) return { ok: false, reason: 'Must touch a rock outcrop or ruins' };
    }
    if (def.requires === 'fertile') {
      let fertile = 0;
      for (let z = tz; z < tz + h; z++) {
        for (let x = tx; x < tx + w; x++) if (map.tileAt(x, z) === Tile.Fertile) fertile++;
      }
      if (fertile < Math.ceil(w * h * 0.6)) return { ok: false, reason: 'Needs fertile ground' };
    }
    if (def.requires === 'onOil') {
      let oil = 0;
      for (let z = tz; z < tz + h; z++) {
        for (let x = tx; x < tx + w; x++) if (map.tileAt(x, z) === Tile.Oil) oil++;
      }
      if (oil === 0) return { ok: false, reason: 'Must sit on an oil seep' };
    }
    if (def.requires === 'besideWall' && this.stairsFacing(tx, tz, owner) === null) {
      return { ok: false, reason: 'Must be right next to your wall' };
    }
    if (!DEFENSE_KINDS.includes(kind) && this.findDoor(tx, tz, w, h, owner, true) === null) {
      return { ok: false, reason: 'No access' };
    }
    const p = this.player(owner);
    const short = p.shortOf(def.cost);
    if (short) return { ok: false, reason: short };
    if (!DEFENSE_KINDS.includes(kind) && def.blocks) {
      const shut = this.shutsIn(owner, { tx, tz, w, h });
      if (shut) return { ok: false, reason: `Would shut in the ${inText(STRUCTURE_DEFS[shut.kind].name)}` };
    }
    return { ok: true };
  }

  /** Validate, pay and place. Returns the new structure or null. */
  build(owner: number, kind: StructureKind, tx: number, tz: number, rot = 0): Structure | null {
    if (!this.canPlace(owner, kind, tx, tz, rot).ok) return null;
    this.player(owner).pay(STRUCTURE_DEFS[kind].cost);
    const s = this.sim.placeStructure(kind, owner, tx, tz, rot);
    if (s) this.displaceUnits(s);
    this.recount();
    return s;
  }

  /** Why `id` can't be upgraded right now, or null if it can. */
  upgradeBlocker(owner: number, id: number): string | null {
    const s = this.sim.structureById(id);
    if (!s || s.owner !== owner) return 'Not yours';
    const up = nextUpgrade(s);
    if (!up) return 'Fully upgraded';
    return this.player(owner).shortOf(up.cost);
  }

  /** Pay for and apply the next upgrade. Returns true if it happened. */
  upgrade(owner: number, id: number): boolean {
    if (this.upgradeBlocker(owner, id)) return false;
    const s = this.sim.structureById(id)!;
    const up = nextUpgrade(s)!;
    this.player(owner).pay(up.cost);
    const before = maxHp(s);
    if (up.into) {
      // A different building on the same footprint (e.g. watchtower → gun tower).
      const def = STRUCTURE_DEFS[up.into];
      s.kind = up.into;
      s.level = 1;
      s.hp = (s.hp / before) * def.hp;
      s.ammo = def.turret?.mag ?? 0;
      s.cooldown = 0;
      s.reload = 0;
      s.target = -1;
    } else {
      s.level++;
      s.hp += maxHp(s) - before;
    }
    this.sim.emit({ type: 'upgraded', owner, id: s.id, kind: s.kind, level: s.level });
    this.recount();
    this.allocatePower();
    return true;
  }

  /** Per-tile check for a wall segment (no cost). */
  canPlaceWallTile(owner: number, x: number, z: number): PlaceCheck {
    const r = this.tileFree(x, z);
    if (r) return { ok: false, reason: r };
    if (this.enemiesOn(owner, x, z, 1, 1)) return { ok: false, reason: 'Enemies in the way' };
    return this.territory(owner, x + 0.5, z + 0.5, 'wall');
  }

  /**
   * What laying `kind` along these tiles would do: which of them would be built, stopping when what it costs
   * runs out, and if none would, why not.
   */
  planLine(owner: number, kind: StructureKind, tiles: readonly (readonly [number, number])[]): { tiles: { x: number; z: number; ok: boolean }[]; reason: string | null } {
    const p = this.player(owner);
    const { cost } = STRUCTURE_DEFS[kind];
    const have = { funds: p.funds, timber: p.stock[Res.Timber], concrete: p.stock[Res.Concrete], steel: p.stock[Res.Steel], fuel: p.stock[Res.Fuel] };
    let left = Infinity;
    for (const k of Object.keys(have) as (keyof typeof have)[]) if (cost[k]) left = Math.min(left, Math.floor((have[k] + 1e-9) / cost[k]));
    let reason = left > 0 ? null : p.shortOf(cost);
    let any = false;
    const plan = tiles.map(([x, z]) => {
      const check = left > 0 ? this.canPlaceWallTile(owner, x, z) : null;
      if (check?.ok) left--;
      else reason ??= check?.reason ?? null;
      any ||= !!check?.ok;
      return { x, z, ok: !!check?.ok };
    });
    return { tiles: plan, reason: any ? null : reason };
  }

  /** Build as much of a line (walls, mines, ditches, trenches, wire) as is valid and affordable. Returns tiles built. */
  buildWall(owner: number, tiles: number[], kind: StructureKind = 'wall'): number {
    const p = this.player(owner);
    if (!STRUCTURE_DEFS[kind].line) return 0;
    const cost = STRUCTURE_DEFS[kind].cost;
    let built = 0;
    this.lastWallReason = 'Nothing to build';
    for (let k = 0; k + 1 < tiles.length; k += 2) {
      const x = tiles[k];
      const z = tiles[k + 1];
      const check = this.canPlaceWallTile(owner, x, z);
      if (!check.ok) {
        this.lastWallReason = check.reason ?? 'Blocked';
        continue;
      }
      if (!p.canAfford(cost)) {
        this.lastWallReason = p.shortOf(cost) ?? 'Not enough';
        break;
      }
      p.pay(cost);
      const s = this.sim.placeStructure(kind, owner, x, z);
      if (s) {
        this.displaceUnits(s);
        built++;
      }
    }
    return built;
  }

  /** Direction from a stairs tile to the adjacent own wall/tower/gate deck, or null if none. */
  stairsFacing(tx: number, tz: number, owner: number): number | null {
    const map = this.sim.map;
    const dirs: [number, number, number][] = [
      [0, 1, 0],
      [1, 0, Math.PI / 2],
      [0, -1, Math.PI],
      [-1, 0, -Math.PI / 2],
    ];
    for (const [dx, dz, rot] of dirs) {
      const x = tx + dx;
      const z = tz + dz;
      if (!map.inBounds(x, z)) continue;
      const i = map.idx(x, z);
      if (map.deck[i] && !map.stairs[i] && map.structOwner[i] === owner) return rot;
    }
    return null;
  }

  demolish(owner: number, id: number): boolean {
    const s = this.sim.structureById(id);
    if (!s || s.owner !== owner || !STRUCTURE_DEFS[s.kind].buildable) return false;
    const cost = STRUCTURE_DEFS[s.kind].cost;
    const p = this.player(owner);
    this.onStructureLost(s);
    p.funds += Math.floor((cost.funds ?? 0) * REFUND);
    p.stock[0] += Math.floor((cost.timber ?? 0) * REFUND);
    p.stock[1] += Math.floor((cost.concrete ?? 0) * REFUND);
    p.stock[4] += Math.floor((cost.steel ?? 0) * REFUND);
    p.stock[Res.Fuel] += Math.floor((cost.fuel ?? 0) * REFUND);
    this.sim.removeStructure(s);
    this.afterStructureRemoved(s);
    return true;
  }

  /** A structure is going away (demolished or destroyed): free its workers. */
  onStructureLost(s: Structure): void {
    for (const w of [...s.workers]) this.release(w);
    s.workers = [];
  }

  /** Storage may have shrunk: recount and spill any excess. */
  afterStructureRemoved(s: Structure): void {
    this.recount();
    this.clampStock(this.player(s.owner), STRUCTURE_DEFS[s.kind].storage !== undefined);
  }

  setActive(owner: number, id: number, active: boolean): void {
    const s = this.sim.structureById(id);
    if (!s || s.owner !== owner) return;
    s.active = active;
    if (!active) {
      for (const w of [...s.workers]) this.release(w);
      s.status = 'paused';
    }
  }

  setRecipe(owner: number, id: number, recipe: number): void {
    const s = this.sim.structureById(id);
    if (!s || s.owner !== owner) return;
    const recipes = STRUCTURE_DEFS[s.kind].recipes;
    if (!recipes || recipe < 0 || recipe >= recipes.length) return;
    s.recipe = recipe;
  }

  /** Walkable tile next to the footprint, preferring the side facing the owner's HQ. */
  findDoor(tx: number, tz: number, w: number, h: number, owner: number, strict = false): { x: number; z: number } | null {
    const { map } = this.sim;
    const hq = this.hqOf(owner);
    const fx = hq ? hq.tx + hq.w / 2 : map.width / 2;
    const fz = hq ? hq.tz + hq.h / 2 : map.height / 2;
    const far = ([x, z]: readonly [number, number]): number => Math.hypot(x + 0.5 - fx, z + 0.5 - fz);
    const all = this.sides({ tx, tz, w, h })
      .map((p, k) => ({ p, k, d: far(p) }))
      .sort((a, b) => a.d - b.d || a.k - b.k);
    // The nearest side that people can get to. (Failing that, any side: whatever shuts it in may be gone later.)
    const best = all.find(({ p: [x, z] }) => this.open(x, z, owner)) ?? (strict ? undefined : all[0]);
    return best ? { x: best.p[0] + 0.5, z: best.p[1] + 0.5 } : null;
  }

  /** The free ground all along a building's walls, not counting what `less` would cover. */
  private sides({ tx, tz, w, h }: Rect, less?: Rect): [number, number][] {
    const { map } = this.sim;
    const out: [number, number][] = [];
    const consider = (x: number, z: number): void => {
      if (map.isWalkableTile(x, z) && map.structAt[map.idx(x, z)] === 0 && !(less && within(less, x, z))) out.push([x, z]);
    };
    for (let x = tx; x < tx + w; x++) {
      consider(x, tz - 1);
      consider(x, tz + h);
    }
    for (let z = tz; z < tz + h; z++) {
      consider(tx - 1, z);
      consider(tx + w, z);
    }
    return out;
  }

  /** Everywhere `owner`'s people can get to from this tile, if that isn't far: they're shut in (null: there's a way out). */
  private pocket(tx: number, tz: number, owner: number, less?: Rect): Set<number> | null {
    const { map } = this.sim;
    const seen = new Set([map.idx(tx, tz)]);
    for (const i of seen) {
      if (seen.size > POCKET) return null;
      const x = i % map.width;
      const z = Math.floor(i / map.width);
      for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) if (map.walkable(nx, nz, 0, owner) && !(less && within(less, nx, nz))) seen.add(map.idx(nx, nz)); // prettier-ignore
    }
    return seen;
  }

  /** Can people get here from outside? (If the HQ itself is walled in without a gate, then from the HQ.) */
  private open(tx: number, tz: number, owner: number): boolean {
    const p = this.pocket(tx, tz, owner);
    if (!p) return true;
    const hq = this.hqOf(owner);
    const round = hq ? this.sides(hq) : [];
    return round.some(([x, z]) => p.has(this.sim.map.idx(x, z))) && round.every(([x, z]) => this.pocket(x, z, owner) !== null);
  }

  /** The building of yours nobody could get to any more if something stood here. */
  private shutsIn(owner: number, at: Rect): Structure | null {
    const { map } = this.sim;
    const cut = new Set<number>();
    for (let z = at.tz - 1; z <= at.tz + at.h; z++) {
      for (let x = at.tx - 1; x <= at.tx + at.w; x++) {
        if (within(at, x, z) || !map.walkable(x, z, 0, owner) || cut.has(map.idx(x, z))) continue;
        for (const i of this.pocket(x, z, owner, at) ?? []) cut.add(i);
      }
    }
    const reach = Math.max(at.w, at.h) + POCKET / 4;
    for (const s of this.sim.structures) {
      if (s.owner !== owner || DEFENSE_KINDS.includes(s.kind) || !STRUCTURE_DEFS[s.kind].blocks || Math.hypot(s.tx - at.tx, s.tz - at.tz) > reach) continue;
      const left = this.sides(s, at);
      if (left.every(([x, z]) => cut.has(map.idx(x, z))) && this.sides(s).length > 0) return s;
    }
    return null;
  }

  /** The map as it was when each building's door was last looked at. */
  private readonly doorsAt = new Map<number, number>();

  /** The door of `s`, moved to another side if something has since been built on it, or in the way to it. */
  door(s: Structure): { x: number; z: number } {
    const { map } = this.sim;
    if (this.doorsAt.get(s.id) !== map.version) {
      this.doorsAt.set(s.id, map.version);
      const tx = Math.floor(s.doorX);
      const tz = Math.floor(s.doorZ);
      if (!map.isWalkableTile(tx, tz) || map.structAt[map.idx(tx, tz)] !== 0 || !this.open(tx, tz, s.owner)) {
        const d = this.findDoor(s.tx, s.tz, s.w, s.h, s.owner);
        if (d) {
          s.doorX = d.x;
          s.doorZ = d.z;
        }
      }
    }
    return { x: s.doorX, z: s.doorZ };
  }

  private displaceUnits(s: Structure): void {
    const u = this.sim.units;
    const map = this.sim.map;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.layer[i] !== 0) continue;
      const x = Math.floor(u.x[i]);
      const z = Math.floor(u.z[i]);
      if (x < s.tx || z < s.tz || x >= s.tx + s.w || z >= s.tz + s.h) continue;
      if (map.walkable(x, z, 0, u.owner[i])) continue; // e.g. own gatehouse or stairs
      const t = map.nearestOnLayer(x, z, 0, u.owner[i], 8);
      if (t < 0) continue;
      u.x[i] = u.px[i] = (t % map.width) + 0.5;
      u.z[i] = u.pz[i] = Math.floor(t / map.width) + 0.5;
    }
  }

  // ------------------------------------------------------------------ trade

  hasMarket(owner: number): boolean {
    return this.sim.structures.some((s) => s.owner === owner && s.kind === 'market');
  }

  /** Buy (amount > 0) or sell (amount < 0) at a Trade Post. Returns units actually traded. */
  trade(owner: number, res: ResId, amount: number): number {
    if (!this.hasMarket(owner) || amount === 0) return 0;
    const p = this.player(owner);
    const price = PRICES[res];
    if (amount > 0) {
      const kind = RES_INFO[res].store;
      const room = Math.floor(p.cap(kind) - p.stored(kind));
      const n = Math.min(amount, room, Math.floor(p.funds / price));
      if (n <= 0) return 0;
      p.funds -= n * price;
      p.stock[res] += n;
      return n;
    }
    const n = Math.min(-amount, Math.floor(p.stock[res]));
    if (n <= 0) return 0;
    p.stock[res] -= n;
    p.funds += n * Math.floor(price / 2);
    return -n;
  }

  // ------------------------------------------------------------------ recruiting

  private idleCivilians(owner: number): number[] {
    const u = this.sim.units;
    const out: number[] = [];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== owner || u.kind[i] !== UnitKind.Civilian) continue;
      if (u.job[i] < 0 && u.task[i] !== Task.Recruit) out.push(i);
    }
    return out;
  }

  /** What one `kind` costs to train (soldiers: a weapon from the armory; vehicles: steel and fuel). */
  trainCost(kind: number): { funds: number; steel: number; fuel: number; gear: ResId | null } {
    const t = UNIT_TYPES[kind];
    return { funds: t.funds, steel: t.steel, fuel: t.fuel, gear: t.gear };
  }

  /** Why recruiting can't proceed right now, or null if it can. */
  recruitBlocker(owner: number, kind: number): string | null {
    const t = UNIT_TYPES[kind];
    const p = this.player(owner);
    if (t.vehicle) {
      if (p.stock[Res.Steel] < t.steel) return 'Not enough steel';
      if (p.stock[Res.Fuel] < t.fuel) return 'Not enough fuel';
    } else {
      if (t.gear === null) return 'Cannot be trained';
      if (p.stock[t.gear] < 1) return `No ${inText(RES_INFO[t.gear].name)} in the armory`;
    }
    if (p.funds < t.funds) return 'Not enough funds';
    if (this.idleCivilians(owner).length === 0) return t.vehicle ? 'No idle civilians to crew it' : 'No idle civilians';
    return null;
  }

  /** How many of `kind` could be trained right now, and what runs out first. */
  recruitLimit(owner: number, kind: number): { n: number; why: string } {
    const t = UNIT_TYPES[kind];
    const p = this.player(owner);
    const limits: { n: number; why: string }[] = [];
    if (t.vehicle) {
      limits.push({ n: p.stock[Res.Steel] / t.steel, why: 'not enough steel for more' }, { n: p.stock[Res.Fuel] / t.fuel, why: 'not enough fuel for more' });
    } else if (t.gear === null) return { n: 0, why: 'cannot be trained' };
    else limits.push({ n: p.stock[t.gear], why: `no more ${inText(RES_INFO[t.gear].name)} in the armory. An Arms Factory makes them` });
    limits.push({ n: p.funds / t.funds, why: 'not enough funds for more' }, { n: this.idleCivilians(owner).length, why: 'no more idle civilians' });
    const least = limits.reduce((a, b) => (Math.floor(b.n) < Math.floor(a.n) ? b : a));
    return { n: Math.max(0, Math.floor(least.n)), why: least.why };
  }

  /** Why `count` of them can't be trained in one go right now, or null if they can. */
  shortOf(owner: number, kind: number, count: number): string | null {
    const most = this.recruitLimit(owner, kind);
    return most.n >= count ? null : `Enough for ${most.n} right now: ${most.why}`;
  }

  /** Send idle civilians to the barracks (soldiers) or motor pool (vehicles); costs are paid up front. Returns how many. */
  recruit(owner: number, barracksId: number, kind: number, count: number): number {
    const b = this.sim.structureById(barracksId);
    const t = UNIT_TYPES[kind];
    if (!b || b.owner !== owner || b.kind !== (t.vehicle ? 'motorpool' : 'barracks')) return 0;
    if (t.gear === null && !t.vehicle) return 0;
    const p = this.player(owner);
    const u = this.sim.units;
    const d = this.door(b);
    let n = 0;
    for (let k = 0; k < count; k++) {
      if (this.recruitBlocker(owner, kind)) break;
      const idle = this.idleCivilians(owner);
      idle.sort((a, c) => Math.hypot(u.x[a] - d.x, u.z[a] - d.z) - Math.hypot(u.x[c] - d.x, u.z[c] - d.z) || a - c);
      const i = idle[0];
      if (t.gear !== null) p.stock[t.gear]--;
      p.stock[Res.Steel] -= t.steel;
      p.stock[Res.Fuel] -= t.fuel;
      p.funds -= t.funds;
      u.task[i] = Task.Recruit;
      u.dest[i] = b.id;
      u.recruitKind[i] = kind;
      u.retries[i] = 0;
      this.sim.goTo(i, d.x, d.z);
      n++;
    }
    this.recount();
    return n;
  }

  /** Why a PMC contract can't be signed right now, or null. */
  hireBlocker(owner: number, officeId: number, contract: number): string | null {
    const office = this.sim.structureById(officeId);
    if (!office || office.owner !== owner || office.kind !== 'contracts') return 'Needs a Contracts Office';
    const c = CONTRACTS[contract];
    if (!c) return 'No such contract';
    const p = this.player(owner);
    const wait = p.contractAt - this.sim.elapsed;
    if (wait > 0) return `Next contract in ${Math.ceil(wait)}s`;
    if (p.funds < c.funds) return 'Not enough funds';
    return null;
  }

  /** Sign a PMC contract: pay, and the team turns up outside the office. Returns their unit ids. */
  hire(owner: number, officeId: number, contract: number): number[] {
    if (this.hireBlocker(owner, officeId, contract)) return [];
    const office = this.sim.structureById(officeId)!;
    const c = CONTRACTS[contract];
    const p = this.player(owner);
    p.funds -= c.funds;
    p.contractAt = this.sim.elapsed + CONTRACT_COOLDOWN;
    const d = this.door(office);
    const ids: number[] = [];
    let k = 0;
    for (const [kind, n] of c.units) {
      for (let j = 0; j < n; j++, k++) {
        const spot = UNIT_TYPES[kind].vehicle ? (this.openGround(d.x, d.z) ?? d) : d;
        let x = spot.x + (UNIT_TYPES[kind].vehicle ? 0 : ((k % 3) - 1) * 0.5);
        let z = spot.z + (UNIT_TYPES[kind].vehicle ? 0 : Math.floor(k / 3) * 0.5);
        // Never inside a wall or a building: fall back to the doorstep.
        if (!this.sim.map.walkableAt(x, z, 0, owner)) {
          x = spot.x;
          z = spot.z;
        }
        ids.push(this.sim.spawnUnit(kind, owner, x, z));
      }
    }
    this.sim.emit({ type: 'hired', owner, name: c.name, ids });
    if (office.rallyX !== undefined && office.rallyZ !== undefined) {
      this.sim.enqueue({ type: 'move', owner, ids, x: office.rallyX, z: office.rallyZ });
    }
    return ids;
  }

  /** Nearest tile centre whose whole 3×3 neighbourhood is free ground, or null. */
  private openGround(x: number, z: number): { x: number; z: number } | null {
    const map = this.sim.map;
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    for (let r = 0; r <= 10; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          let open = true;
          for (let oz = -1; oz <= 1 && open; oz++) {
            for (let ox = -1; ox <= 1 && open; ox++) open = map.isWalkableTile(cx + dx + ox, cz + dz + oz);
          }
          if (open) return { x: cx + dx + 0.5, z: cz + dz + 0.5 };
        }
      }
    }
    return null;
  }

  private updateRecruit(i: number): void {
    const u = this.sim.units;
    const b = this.sim.structureById(u.dest[i]);
    const kind = u.recruitKind[i];
    if (!b || kind < 0) {
      // Barracks gone: refund and stand down.
      if (kind >= 0) {
        const t = UNIT_TYPES[kind];
        const p = this.player(u.owner[i]);
        if (t.gear !== null) p.stock[t.gear]++;
        p.stock[Res.Steel] += t.steel;
        p.stock[Res.Fuel] += t.fuel;
        p.funds += t.funds;
      }
      u.task[i] = Task.Idle;
      u.recruitKind[i] = -1;
      return;
    }
    const d = this.door(b);
    const r = this.reached(i, d.x, d.z);
    if (r === 'stuck') {
      u.retries[i] = 0;
      return;
    }
    if (!r) return;
    u.convert(i, kind);
    if (UNIT_TYPES[kind].vehicle) {
      // Vehicles roll out onto open ground (the door can be a cramped gap between buildings).
      const spot = this.openGround(d.x, d.z);
      if (spot) {
        u.x[i] = u.px[i] = spot.x;
        u.z[i] = u.pz[i] = spot.z;
      }
    }
    this.sim.emit({ type: 'recruited', owner: u.owner[i], unit: i, kind });
    // Head for the rally point, or muster a little way from the door.
    const a = this.sim.rng.next() * Math.PI * 2;
    if (b.rallyX !== undefined && b.rallyZ !== undefined) this.sim.goTo(i, b.rallyX + Math.cos(a) * 1.2, b.rallyZ + Math.sin(a) * 1.2);
    else this.sim.goTo(i, d.x + Math.cos(a) * 2, d.z + Math.sin(a) * 2);
    this.recount();
  }

  // ------------------------------------------------------------------ per tick

  update(): void {
    const u = this.sim.units;
    const dayRate = 0.35 + 0.65 * this.sim.cycle.daylight;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.kind[i] !== UnitKind.Civilian) continue;
      if (u.task[i] === Task.Recruit) this.updateRecruit(i);
      else this.updateCivilian(i, this.players.get(u.owner[i])?.nightShift ? 1 : dayRate);
    }
    for (const p of this.players.values()) {
      if (p.flares >= FLARE_MAX) continue;
      p.flareTimer += TICK_SEC;
      if (p.flareTimer >= FLARE_REGEN_SEC) {
        p.flareTimer = 0;
        p.flares++;
      }
    }
    if (++this.secTimer >= TICK_RATE) {
      this.secTimer = 0;
      this.recount();
      for (const p of this.players.values()) if (p.active) this.perSecond(p);
      this.assignJobs();
      this.allocatePower();
    }
  }

  /** Share each player's power among lights and sensors (oldest first); the rest go dark. */
  allocatePower(): void {
    for (const p of this.players.values()) {
      p.powerSupply = 0;
      p.powerDemand = 0;
    }
    for (const s of this.sim.structures) {
      const pw = (STRUCTURE_DEFS[s.kind].power ?? 0) + upgradeAdd(s, 'power');
      if (pw <= 0) continue;
      const p = this.player(s.owner);
      const running = this.sim.devices.works(s.id) && (!STRUCTURE_DEFS[s.kind].jobs || (s.active && s.workers.length > 0));
      if (running) p.powerSupply += pw;
    }
    const left = new Map<number, number>();
    for (const p of this.players.values()) {
      if (p.mains !== null) p.powerSupply = p.mains;
      left.set(p.owner, p.powerSupply);
    }
    for (const s of this.sim.structures) {
      const pw = STRUCTURE_DEFS[s.kind].power ?? 0;
      if (pw >= 0) continue;
      const p = this.player(s.owner);
      p.powerDemand += -pw;
      const have = left.get(s.owner) ?? 0;
      s.powered = have >= -pw && !this.sim.devices.dark(s.owner) && this.sim.devices.works(s.id);
      if (s.powered) left.set(s.owner, have + pw);
    }
  }

  /** Recompute population, housing and storage capacity for every player. */
  recount(): void {
    for (const p of this.players.values()) {
      p.population = 0;
      p.idle = 0;
      p.housing = 0;
      p.materialsCap = 0;
      p.foodCap = 0;
      p.gearCap = 0;
    }
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.kind[i] !== UnitKind.Civilian) continue;
      const p = this.player(u.owner[i]);
      p.population++;
      if (u.job[i] < 0 && u.task[i] !== Task.Recruit) p.idle++;
    }
    for (const s of this.sim.structures) {
      const def = STRUCTURE_DEFS[s.kind];
      if (!def.housing && !def.storage) continue;
      const p = this.player(s.owner);
      p.housing += (def.housing ?? 0) + upgradeAdd(s, 'housing');
      const cap = (def.storage?.capacity ?? 0) * upgradeMul(s, 'storage');
      if (def.storage?.kind === 'materials') p.materialsCap += cap;
      if (def.storage?.kind === 'food') p.foodCap += cap;
      if (def.storage?.kind === 'gear') p.gearCap += cap;
    }
  }

  private clampStock(p: PlayerEconomy, lostStorage: boolean): void {
    // Storage lost (e.g. a depot destroyed): spill the excess proportionally.
    for (const kind of ['materials', 'food', 'gear'] as const) {
      const cap = p.cap(kind);
      // Nowhere to keep it to begin with: it's what a mission's squad carries, and losing a mine doesn't cost them that.
      if (cap <= 0 && !lostStorage) continue;
      const have = p.stored(kind);
      if (have <= cap || have <= 0) continue;
      const k = cap / have;
      for (const r of resIdsFor(kind)) p.stock[r] *= k;
    }
  }

  private perSecond(p: PlayerEconomy): void {
    // --- Food
    const level = RATION_LEVELS[p.rationLevel];
    const need = (p.population * level.perMin) / 60;
    const totalFood = p.stored('food');
    let effectiveRation = p.rationLevel;
    if (need > 0) {
      if (totalFood >= need) {
        for (const r of FOOD_RES) p.stock[r] -= (need * p.stock[r]) / totalFood;
        p.foodSeconds = totalFood / need;
      } else {
        for (const r of FOOD_RES) p.stock[r] = 0;
        effectiveRation = 0;
        p.foodSeconds = 0;
      }
    } else {
      p.foodSeconds = Infinity;
    }
    let types = 0;
    for (const r of FOOD_RES) if (p.stock[r] >= 1) types++;
    const variety = effectiveRation > 0 ? Math.max(0, types - 1) * 2 : 0;

    // --- Taxes
    let tax = TAX_LEVELS[p.taxLevel];
    const income = (p.population * tax.perMin) / 60;
    if (income < 0 && p.funds < -income) tax = TAX_LEVELS[1];
    else p.funds += income;

    // --- Morale
    const factors: MoraleFactor[] = [
      {
        key: 'rations',
        label: effectiveRation === p.rationLevel ? `Rations: ${level.name}` : 'Rations: none (out of food!)',
        value: RATION_LEVELS[effectiveRation].morale,
      },
      { key: 'variety', label: `Food variety (${types} type${types === 1 ? '' : 's'})`, value: variety },
      { key: 'taxes', label: `Taxes: ${tax.name}`, value: tax.morale },
    ];
    if (p.population > p.housing) factors.push({ key: 'housing', label: 'Overcrowding', value: -4 });
    if (p.nightShift && this.sim.cycle.daylight < 0.5) factors.push({ key: 'night', label: 'Night shifts', value: -4 });
    const total = factors.reduce((a, f) => a + f.value, 0);
    p.factors = factors;
    p.moraleTrend = total;
    p.morale = Math.min(100, Math.max(0, p.morale + total / MORALE_DIVISOR));

    // --- Population flow
    if (p.morale >= 50 && p.population < p.housing) {
      p.departTimer = 0;
      p.arrivalTimer++;
      const interval = 10 - ((p.morale - 50) / 50) * 7;
      if (p.arrivalTimer >= interval) {
        p.arrivalTimer = 0;
        this.spawnArrivals(p.owner, Math.min(2, p.housing - p.population));
      }
    } else if (p.morale < 50 || p.population > p.housing) {
      p.arrivalTimer = 0;
      p.departTimer++;
      const interval = p.morale < 50 ? 10 - ((50 - p.morale) / 50) * 7 : 6;
      if (p.departTimer >= interval && p.population > 0) {
        p.departTimer = 0;
        this.departOne(p.owner);
      }
    }
  }

  private hubOf(owner: number): Structure | undefined {
    return this.sim.structures.find((s) => s.owner === owner && s.kind === 'hub') ?? this.hqOf(owner);
  }

  spawnArrivals(owner: number, n: number): void {
    const hub = this.hubOf(owner);
    if (!hub) return;
    const d = this.door(hub);
    for (let k = 0; k < n; k++) {
      // Those who already live here when it all begins are out and about; later ones come in at the gate house.
      const at = this.sim.tick === 0 ? this.loiter(owner) : null;
      const id = this.sim.spawnUnit(
        UnitKind.Civilian,
        owner,
        at?.x ?? d.x + (this.sim.rng.next() - 0.5) * 0.6,
        at?.z ?? d.z + (this.sim.rng.next() - 0.5) * 0.6,
        this.sim.rng.next() * Math.PI * 2,
      );
      if (id >= 0) this.sim.emit({ type: 'arrived', owner, unit: id });
    }
    this.recount();
  }

  private departOne(owner: number): void {
    const u = this.sim.units;
    let pick = -1;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== owner || u.kind[i] !== UnitKind.Civilian || u.task[i] === Task.Recruit) continue;
      if (u.job[i] < 0) {
        pick = i;
        break;
      }
      if (pick < 0) pick = i;
    }
    if (pick < 0) return;
    this.release(pick);
    this.sim.emit({ type: 'departed', owner, x: u.x[pick], z: u.z[pick] });
    u.kill(pick);
    this.recount();
  }

  // ------------------------------------------------------------------ jobs

  private assignJobs(): void {
    const u = this.sim.units;
    for (const s of this.sim.structures) {
      const def = STRUCTURE_DEFS[s.kind];
      if (!def.jobs) continue;
      if (!s.active) {
        s.status = 'paused';
        continue;
      }
      s.workers = s.workers.filter((w) => u.isAlive(w) && u.job[w] === s.id);
      while (s.workers.length < def.jobs) {
        const d = this.door(s);
        let best = -1;
        let bestD = Infinity;
        for (let i = 0; i < u.count; i++) {
          if (!u.alive[i] || u.owner[i] !== s.owner || u.kind[i] !== UnitKind.Civilian) continue;
          if (u.job[i] >= 0 || u.task[i] === Task.Recruit) continue;
          const dist = Math.hypot(u.x[i] - d.x, u.z[i] - d.z);
          if (dist < bestD) {
            bestD = dist;
            best = i;
          }
        }
        if (best < 0) break;
        s.workers.push(best);
        u.job[best] = s.id;
        u.carry[best] = CARRY_NONE;
        this.startLeg(best, Task.ToWork, d.x, d.z);
      }
      if (s.workers.length === 0) s.status = 'noWorker';
    }
  }

  /** Detach a civilian from its job (drops any cargo) and send it back to the hub. */
  release(i: number): void {
    const u = this.sim.units;
    const s = u.job[i] >= 0 ? this.sim.structureById(u.job[i]) : undefined;
    if (s) s.workers = s.workers.filter((w) => w !== i);
    u.job[i] = -1;
    u.carry[i] = CARRY_NONE;
    u.carryAmt[i] = 0;
    u.task[i] = Task.Idle;
    u.taskTimer[i] = 0;
    if (u.alive[i]) {
      const hub = this.hubOf(u.owner[i]);
      if (hub) {
        const d = this.door(hub);
        this.sim.goTo(i, d.x, d.z);
      }
    }
  }

  /** Called by the sim when any unit dies. */
  onUnitRemoved(i: number): void {
    const u = this.sim.units;
    if (u.job[i] >= 0) {
      const s = this.sim.structureById(u.job[i]);
      if (s) s.workers = s.workers.filter((w) => w !== i);
    }
  }

  private startLeg(i: number, task: number, x: number, z: number): void {
    const u = this.sim.units;
    u.task[i] = task;
    u.retries[i] = 0;
    this.sim.goTo(i, x, z);
  }

  /** True if the unit is at (x,z). Re-paths if it stopped short; gives up after a few tries. */
  private reached(i: number, x: number, z: number, r = ARRIVE_R): boolean | 'stuck' {
    const u = this.sim.units;
    const d = Math.hypot(u.x[i] - x, u.z[i] - z);
    if (d <= r) {
      if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
      return true;
    }
    if (u.order[i] === Order.Idle) {
      if (u.retries[i] >= 4) return 'stuck';
      u.retries[i]++;
      this.sim.goTo(i, x, z);
    }
    return false;
  }

  private updateCivilian(i: number, rate: number): void {
    const u = this.sim.units;
    if (u.order[i] === Order.Control) return;
    const jobId = u.job[i];
    if (jobId < 0) {
      this.updateIdle(i);
      return;
    }
    const s = this.sim.structureById(jobId);
    if (!s || !s.active) {
      this.release(i);
      return;
    }
    const def = STRUCTURE_DEFS[s.kind];
    const recipe = def.recipes?.[s.recipe];
    const prod = def.producer;
    const door = this.door(s);
    if (!prod && !recipe) {
      // Operator jobs (generators): walk over and keep it running.
      if (u.task[i] !== Task.Working) {
        const r = this.reached(i, door.x, door.z);
        if (r === true) {
          u.task[i] = Task.Working;
          s.status = 'ok';
        }
      }
      return;
    }
    const output = (recipe?.output ?? prod?.output) as ResId;

    switch (u.task[i]) {
      case Task.Idle:
      case Task.ToWork: {
        const r = this.reached(i, door.x, door.z);
        if (r === 'stuck') return this.wait(i, 2);
        if (!r) return;
        if (prod?.gather === 'tree' && u.carry[i] !== CARRY_LOG) {
          this.goToTree(i, s);
        } else if (recipe && u.carry[i] !== recipe.input) {
          this.goFetch(i, s, recipe.input, recipe.inputAmount);
        } else {
          u.task[i] = Task.Working;
          u.taskTimer[i] = (recipe?.work ?? prod!.work) * upgradeMul(s, 'work');
          u.carry[i] = CARRY_NONE;
          s.status = 'ok';
        }
        return;
      }
      case Task.Working:
        u.taskTimer[i] -= TICK_SEC * rate;
        if (u.taskTimer[i] <= 0) {
          u.carry[i] = output;
          u.carryAmt[i] = recipe ? 1 : prod!.batch + upgradeAdd(s, 'load');
          this.goToStore(i, s, output);
        }
        return;
      case Task.ToFetch: {
        const depot = this.sim.structureById(u.dest[i]);
        if (!depot || !recipe) return this.wait(i, 2);
        const d = this.door(depot);
        const r = this.reached(i, d.x, d.z);
        if (r === 'stuck') return this.wait(i, 2);
        if (!r) return;
        const p = this.player(s.owner);
        if (p.stock[recipe.input] < recipe.inputAmount) {
          s.status = 'noInput';
          return this.wait(i, 3);
        }
        p.stock[recipe.input] -= recipe.inputAmount;
        u.carry[i] = recipe.input;
        u.carryAmt[i] = recipe.inputAmount;
        this.startLeg(i, Task.ToWork, door.x, door.z);
        return;
      }
      case Task.ToTree: {
        const tree = this.sim.map.trees[u.dest[i]];
        if (!tree || tree.wood <= 0) return this.goToTree(i, s);
        const r = this.reached(i, tree.x, tree.z, 0.9);
        if (r === 'stuck') return this.goToTree(i, s);
        if (r) {
          u.task[i] = Task.Chopping;
          u.taskTimer[i] = CHOP_SEC * upgradeMul(s, 'work');
        }
        return;
      }
      case Task.Chopping: {
        const tree = this.sim.map.trees[u.dest[i]];
        if (!tree || tree.wood <= 0) return this.goToTree(i, s);
        u.taskTimer[i] -= TICK_SEC * rate;
        if (u.taskTimer[i] <= 0) {
          tree.wood--;
          if (tree.wood <= 0) {
            this.sim.map.clearTree(u.dest[i]);
            this.sim.emit({ type: 'treeFelled', index: u.dest[i] });
          }
          u.carry[i] = CARRY_LOG;
          u.carryAmt[i] = 1;
          this.startLeg(i, Task.ToWork, door.x, door.z);
        }
        return;
      }
      case Task.ToStore: {
        const store = this.sim.structureById(u.dest[i]);
        if (!store) return this.goToStore(i, s, u.carry[i] as ResId);
        const sd = this.door(store);
        const r = this.reached(i, sd.x, sd.z);
        if (r === 'stuck') {
          this.unreachableStore.set(i, store.id);
          return this.wait(i, 2);
        }
        if (!r) return;
        this.unreachableStore.delete(i);
        this.deposit(i, s);
        this.startLeg(i, Task.ToWork, door.x, door.z);
        return;
      }
      case Task.Wait:
        u.taskTimer[i] -= TICK_SEC;
        if (u.taskTimer[i] > 0) return;
        if (u.carry[i] >= 0 && u.carry[i] < RES_COUNT && u.carry[i] !== recipe?.input) {
          this.goToStore(i, s, u.carry[i] as ResId);
        } else {
          this.startLeg(i, Task.ToWork, door.x, door.z);
        }
        return;
    }
  }

  private wait(i: number, sec: number): void {
    const u = this.sim.units;
    u.task[i] = Task.Wait;
    u.taskTimer[i] = sec;
    if (u.order[i] === Order.Move) u.order[i] = Order.Idle;
  }

  /** Stores a worker couldn't get to last time (unit id → store id): it tries the others first. */
  private unreachableStore = new Map<number, number>();

  private nearestStore(owner: number, kind: StoreKind, x: number, z: number, avoid = -1): Structure | undefined {
    let best: Structure | undefined;
    let bestD = Infinity;
    for (const st of this.sim.structures) {
      if (st.owner !== owner || STRUCTURE_DEFS[st.kind].storage?.kind !== kind) continue;
      const d = Math.hypot(st.doorX - x, st.doorZ - z) + (st.id === avoid ? 1e4 : 0);
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return best;
  }

  private goFetch(i: number, s: Structure, res: ResId, amount: number): void {
    const u = this.sim.units;
    const p = this.player(s.owner);
    if (p.stock[res] < amount) {
      s.status = 'noInput';
      return this.wait(i, 3);
    }
    const depot = this.nearestStore(s.owner, RES_INFO[res].store, u.x[i], u.z[i]);
    if (!depot) {
      s.status = 'noInput';
      return this.wait(i, 3);
    }
    u.dest[i] = depot.id;
    const d = this.door(depot);
    this.startLeg(i, Task.ToFetch, d.x, d.z);
  }

  private goToTree(i: number, s: Structure): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const cx = s.tx + s.w / 2;
    const cz = s.tz + s.h / 2;
    let best = -1;
    let bestD = TREE_SEARCH_RADIUS;
    for (let t = 0; t < map.trees.length; t++) {
      const tree = map.trees[t];
      if (tree.wood <= 0) continue;
      const d = Math.hypot(tree.x - cx, tree.z - cz);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    if (best < 0) {
      s.status = 'noTrees';
      return this.wait(i, 3);
    }
    s.status = 'ok';
    u.dest[i] = best;
    this.startLeg(i, Task.ToTree, map.trees[best].x, map.trees[best].z);
  }

  private goToStore(i: number, s: Structure, res: ResId): void {
    const u = this.sim.units;
    const p = this.player(s.owner);
    const kind = RES_INFO[res].store;
    if (p.stored(kind) + u.carryAmt[i] > p.cap(kind) + 1e-6) {
      s.status = 'storageFull';
      return this.wait(i, 2);
    }
    const best = this.nearestStore(s.owner, kind, u.x[i], u.z[i], this.unreachableStore.get(i) ?? -1);
    if (!best) {
      s.status = 'storageFull';
      return this.wait(i, 3);
    }
    u.dest[i] = best.id;
    const d = this.door(best);
    this.startLeg(i, Task.ToStore, d.x, d.z);
  }

  private deposit(i: number, s: Structure): void {
    const u = this.sim.units;
    const res = u.carry[i];
    if (res < 0 || res >= RES_COUNT) return;
    const p = this.player(s.owner);
    const kind = RES_INFO[res].store;
    const amount = Math.max(0, Math.min(u.carryAmt[i], p.cap(kind) - p.stored(kind)));
    p.stock[res] += amount;
    this.sim.emit({ type: 'delivered', owner: s.owner, res: res as ResId, amount, x: u.x[i], z: u.z[i] });
    u.carry[i] = CARRY_NONE;
    u.carryAmt[i] = 0;
  }

  private updateIdle(i: number): void {
    const u = this.sim.units;
    if (u.order[i] !== Order.Idle) return;
    u.taskTimer[i] -= TICK_SEC;
    if (u.taskTimer[i] > 0) return;
    u.taskTimer[i] = 7 + this.sim.rng.next() * 11;
    const to = this.sim.rng.next() < 0.35 ? this.beside(i) : this.loiter(u.owner[i], i);
    if (to) this.sim.goTo(i, to.x, to.z);
  }

  /** Somewhere to be with nothing to do: outside the homes, the stores or the headquarters, and not on top of anyone. */
  private loiter(owner: number, who = -1): { x: number; z: number } | null {
    const { rng, map } = this.sim;
    const hub = this.hubOf(owner);
    if (!hub) return null;
    const places = this.sim.structures.filter((s) => s.owner === owner && HAUNTS.has(s.kind) && Math.hypot(s.doorX - hub.doorX, s.doorZ - hub.doorZ) < 12);
    for (let k = 0; k < 6; k++) {
      const d = this.door(places[Math.floor(rng.next() * places.length)] ?? hub);
      const a = rng.next() * Math.PI * 2;
      const r = 0.7 + rng.next() * 2.6;
      const x = d.x + Math.cos(a) * r;
      const z = d.z + Math.sin(a) * r;
      if (map.isWalkable(x, z) && !this.taken(owner, x, z, who)) return { x, z };
    }
    return null;
  }

  /** Is another civilian standing there, or on the way there? */
  private taken(owner: number, x: number, z: number, who: number): boolean {
    const u = this.sim.units;
    for (let j = 0; j < u.count; j++) {
      if (j === who || !u.alive[j] || u.owner[j] !== owner || u.kind[j] !== UnitKind.Civilian) continue;
      const moving = u.order[j] === Order.Move;
      if (Math.hypot((moving ? u.goalX[j] : u.x[j]) - x, (moving ? u.goalZ[j] : u.z[j]) - z) < 1) return true;
    }
    return false;
  }

  /** Up to someone else who has nothing to do, for a word: they end up face to face, an arm's length apart. */
  private beside(i: number): { x: number; z: number } | null {
    const u = this.sim.units;
    let best = -1;
    let near = 9;
    for (let j = 0; j < u.count; j++) {
      if (j === i || !u.alive[j] || u.owner[j] !== u.owner[i] || u.kind[j] !== UnitKind.Civilian || u.job[j] >= 0 || u.order[j] !== Order.Idle) continue;
      const d = Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]);
      if (d < near) [best, near] = [j, d];
    }
    if (best < 0 || near < 0.1) return null;
    const x = u.x[best] + ((u.x[i] - u.x[best]) / near) * 0.75;
    const z = u.z[best] + ((u.z[i] - u.z[best]) / near) * 0.75;
    if (!this.sim.map.isWalkable(x, z)) return null;
    u.heading[best] = Math.atan2(u.x[i] - u.x[best], u.z[i] - u.z[best]);
    u.taskTimer[best] = Math.max(u.taskTimer[best], 8);
    return { x, z };
  }
}
