import { Block, GATE_OPEN, Tile, type GameMap } from './map';

/** 8 neighbour directions: E, SE, S, SW, W, NW, N, NE (in +x / +z grid space). */
export const DIR_X = [1, 1, 0, -1, -1, -1, 0, 1] as const;
export const DIR_Z = [0, 1, 1, 1, 0, -1, -1, -1] as const;
const DIR_COST = [1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2, 1, Math.SQRT2] as const;

/** Direction code: change layer here (only on stairs; see `GameMap.across`). */
export const SWITCH_LAYER = 8;
/** Direction codes CLIMB_BASE + d: a rope to the other layer of neighbour d (climbers bring their own; see Ropes). */
export const CLIMB_BASE = 9;
export const CLIMB_UP_COST = 10;
export const CLIMB_DOWN_COST = 6;
/** The same where a rope already hangs: that way is open to everyone on foot. */
const ROPE_UP_COST = 7;
const ROPE_DOWN_COST = 4;
export const UNREACHABLE = -2;
export const AT_GOAL = -1;

/** Extra cost for routing through an enemy structure in breach mode (≈ "how far would you walk around"). */
const BREACH_COST = 16;

/** Every step costs at least this much, so nodes this close together in distance can be taken in any order. */
const RING = 1;
/** More rings than the dearest single step is long (breaching, climbing). */
const RINGS = 64;

/** Nodes waiting to be looked at, in rings by distance from the goal: much less work than keeping them sorted. */
class Rings {
  private readonly lists: Int32Array[] = [];
  private readonly sizes = new Int32Array(RINGS);
  /** The ring being emptied, and how far through it we are. */
  ring = 0;
  private at = 0;
  size = 0;

  push(dist: number, node: number): void {
    const r = Math.floor(dist / RING) % RINGS;
    let l = this.lists[r];
    const k = this.sizes[r]++;
    if (!l) l = this.lists[r] = new Int32Array(64);
    else if (k >= l.length) {
      l = new Int32Array(l.length * 2);
      l.set(this.lists[r]);
      this.lists[r] = l;
    }
    l[k] = node;
    this.size++;
  }

  /** Nothing left in here is nearer the goal than this. */
  get top(): number {
    if (this.size === 0) return Infinity;
    for (;;) {
      const r = this.ring % RINGS;
      if (this.at < this.sizes[r]) return this.ring * RING;
      this.sizes[r] = 0;
      this.at = 0;
      this.ring++;
    }
  }

  /** The next one from the nearest ring (call `top` first). */
  pop(): number {
    this.size--;
    return this.lists[this.ring % RINGS][this.at++];
  }
}

export interface FieldSpec {
  goal: number;
  goalLayer: number;
  team: number;
  /** Treat enemy structures as passable at a high cost (for attackers that will blow through). */
  breach: boolean;
  /** Can scale walls: step between the ground and any adjacent wall top. */
  climb?: boolean;
  /** Vehicles: ground only (no stairs, no wall tops). */
  ground?: boolean;
}

export function fieldKey(map: GameMap, s: FieldSpec): number {
  const n = map.width * map.height;
  // (Goals up in a house go right on top, so that the rest stays what it was in games saved before there were any.)
  const team = s.team + (s.goalLayer >> 1) * TEAMS;
  return ((((team * 2 + (s.breach ? 1 : 0)) * 2 + (s.climb ? 1 : 0)) * 2 + (s.ground ? 1 : 0)) * 2 + (s.goalLayer & 1)) * n + s.goal;
}

/** More than there are sides, for `fieldKey`. */
const TEAMS = 8;

/** Enemy structure tile that attackers may route through in breach mode. */
export function isBreachable(map: GameMap, i: number, team: number): boolean {
  const b = map.blocked[i];
  return (b === Block.Structure || b === Block.Gate || b === Block.Ditch) && map.structOwner[i] !== team && map.structOwner[i] !== 0;
}

/**
 * Who can stand where, for one side: a grid padded with a blocked border (so neighbour lookups need no
 * bounds checks), ground layer, deck layer, upper floors; plus the extra cost of breaching each tile.
 */
interface Ground {
  /** 0: no, 1: yes, 2: once whatever stands there has been blown up. */
  pass: Uint8Array;
  enter: Float32Array;
}

/** On real ground people keep to the road where there is one, and go round steep slopes rather than over them. */
function roughness(map: GameMap, x: number, z: number, i: number): number {
  if (map.tiles[i] === Tile.Road) return 0;
  const w1 = map.width + 1;
  const h = map.heights;
  const v = z * w1 + x;
  const steep = Math.max(Math.abs(h[v] - h[v + w1 + 1]), Math.abs(h[v + 1] - h[v + w1]));
  return 0.12 + (map.brush[i] ? 0.1 : 0) + (steep > 0.35 ? (steep - 0.35) * 0.9 : 0);
}

/** `wheels`: for vehicles, which can't go through a house. */
function readGround(map: GameMap, team: number, breach: boolean, wheels = false): Ground {
  const w = map.width;
  const h = map.height;
  const pw = w + 2;
  const pn = pw * (h + 2);
  const { upper } = map;
  const pass = new Uint8Array(map.layers * pn);
  const enter = new Float32Array(w * h);
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      const i = z * w + x;
      const b = map.blocked[i];
      let ok = b === Block.Free || (b === Block.Gate && (map.gateOwner[i] === team || map.gateOwner[i] === GATE_OPEN));
      if (wheels && map.lid[i]) ok = false;
      if (breach && isBreachable(map, i, team)) {
        enter[i] = BREACH_COST;
        ok = true;
      } else if (map.relief && ok) enter[i] = roughness(map, x, z, i);
      const pi = (z + 1) * pw + x + 1;
      pass[pi] = enter[i] === BREACH_COST ? 2 : ok ? 1 : 0;
      pass[pn + pi] = map.deck[i] === 1 ? 1 : 0;
      if (map.tall[i]) for (let k = 0; k < upper.length; k++) pass[(k + 2) * pn + pi] = upper[k].pass[i];
    }
  }
  return { pass, enter };
}

/** A direction that hasn't been worked out yet. */
const UNKNOWN = 127;

/**
 * A flow field over all navigation layers (the ground, the deck, the floors of tall houses). Node index = layer * N + tile. The direction at a
 * node is a neighbour direction 0..7 on the same layer, SWITCH_LAYER, a CLIMB_BASE code, AT_GOAL or UNREACHABLE.
 *
 * It spreads out from the goal only as far as somebody asks about, and carries on from there when somebody
 * further away does. The answers don't depend on who asked before.
 */
export class FlowField {
  readonly key: number;
  readonly mapVersion: number;
  private readonly n: number;
  private readonly w: number;
  private readonly pw: number;
  private readonly pn: number;
  private readonly start: number;
  private readonly stairs: boolean;
  private readonly climb: boolean;
  private readonly dists: Float32Array;
  private readonly dirs: Int8Array;
  private readonly heap = new Rings();
  /** Nodes whose way on has been looked at. */
  private readonly done: Uint8Array;
  private readonly pOff = [0, 0, 0, 0, 0, 0, 0, 0];
  private readonly tOff = [0, 0, 0, 0, 0, 0, 0, 0];
  /** Ropes this side has up: the node at the other end of each, by node. */
  private ropes: Map<number, number[]> | null = null;

  constructor(
    private readonly map: GameMap,
    spec: FieldSpec,
    private readonly ground: Ground,
  ) {
    const w = map.width;
    const n = w * map.height;
    this.key = fieldKey(map, spec);
    this.mapVersion = map.version;
    this.w = w;
    this.n = n;
    this.pw = w + 2;
    this.pn = this.pw * (map.height + 2);
    const nodes = map.layers * n;
    this.dists = new Float32Array(nodes).fill(Infinity);
    this.dirs = new Int8Array(nodes).fill(UNKNOWN);
    this.done = new Uint8Array(nodes);
    this.stairs = !spec.ground;
    this.climb = !!spec.climb;
    for (let d = 0; d < 8; d++) {
      this.pOff[d] = DIR_Z[d] * this.pw + DIR_X[d];
      this.tOff[d] = DIR_Z[d] * w + DIR_X[d];
    }
    if (!spec.ground) {
      for (const r of map.ropes) {
        if (r.owner !== spec.team) continue;
        this.ropes ??= new Map();
        for (const [a, b] of [[r.ground, n + r.deck], [n + r.deck, r.ground]]) {
          const l = this.ropes.get(a);
          if (l) l.push(b);
          else this.ropes.set(a, [b]);
        }
      }
    }
    this.start = spec.goalLayer * n + spec.goal;
    this.dists[this.start] = 0;
    this.dirs[this.start] = AT_GOAL;
    this.heap.push(0, this.start);
  }

  /** How far it is from this node to the goal; Infinity if there's no way. */
  distAt(node: number): number {
    // Every step costs something, so once all that's left to look at is further away, this is final.
    if (this.dists[node] > this.heap.ring * RING && this.heap.top < this.dists[node]) this.spread(node);
    return this.dists[node];
  }

  /** Which way to go from this node. */
  dirAt(node: number): number {
    const d = this.dirs[node];
    return d === UNKNOWN ? (this.dirs[node] = this.choose(node)) : d;
  }

  /** Spread out until this node's distance is final. */
  private spread(until: number): void {
    const { heap, dists: dist, done, n, w, pw, pn, pOff, tOff, stairs, climb, ropes, map } = this;
    const { pass, enter } = this.ground;
    const floors = map.upper.length > 0;
    while (heap.top < dist[until]) {
      const cur = heap.pop();
      if (done[cur]) continue;
      done[cur] = 1;
      const d0 = dist[cur];
      const layer = cur < n ? 0 : floors ? Math.floor(cur / n) : 1;
      const tile = cur - layer * n;
      const cx = tile % w;
      const cz = (tile - cx) / w;
      const pi = (cz + 1) * pw + cx + 1;
      const lp = layer * pn;
      const ln = layer * n;
      // Walking forward from the neighbour INTO `cur` costs the step plus entering `cur`.
      const entering = layer === 0 ? enter[tile] : 0;
      for (let d = 0; d < 8; d++) {
        if (pass[lp + pi + pOff[d]] === 0) continue;
        // Diagonals on the ground can't cut a corner, that of a wall they mean to breach either (deck chains may run diagonally).
        if ((d & 1) === 1 && layer === 0 && (pass[pi + DIR_X[d]] !== 1 || pass[pi + DIR_Z[d] * pw] !== 1)) continue;
        if (floors && layer > 0 && !this.open(layer, tile, pi, d)) continue;
        const ni = ln + tile + tOff[d];
        const nd = d0 + DIR_COST[d] + entering;
        if (nd < dist[ni]) {
          dist[ni] = nd;
          heap.push(nd, ni);
        }
      }
      const over = stairs ? map.across(layer, tile) : -1;
      if (over >= 0) {
        const other = over * n + tile;
        const nd = d0 + 1;
        if (nd < dist[other]) {
          dist[other] = nd;
          heap.push(nd, other);
        }
      }
      const tied = ropes?.get(cur);
      if (tied) {
        for (const ni of tied) {
          const nd = d0 + (layer === 1 ? ROPE_UP_COST : ROPE_DOWN_COST);
          if (nd < dist[ni]) {
            dist[ni] = nd;
            heap.push(nd, ni);
          }
        }
      }
      if (climb && layer < 2) {
        // Neighbour on the other layer steps INTO cur: climbing up if cur is a deck, dropping if not.
        const cost = layer === 1 ? CLIMB_UP_COST : CLIMB_DOWN_COST;
        const op = (1 - layer) * pn;
        const on = (1 - layer) * n;
        for (let d = 0; d < 8; d += 2) {
          // (Not from inside a house, nor down into one.)
          if (pass[op + pi + pOff[d]] === 0 || map.lid[layer === 1 ? tile + tOff[d] : tile] || (floors && this.sheer(layer === 1 ? tile + tOff[d] : tile, layer === 1 ? tile : tile + tOff[d]))) continue;
          const ni = on + tile + tOff[d];
          const nd = d0 + cost;
          if (nd < dist[ni]) {
            dist[ni] = nd;
            heap.push(nd, ni);
          }
        }
      }
    }
  }

  /** Up in a house, or on its roof: is there a way from one tile to its neighbour that isn't over an edge, or round a corner? */
  private open(layer: number, tile: number, pi: number, d: number): boolean {
    const { map, tOff, pn } = this;
    if (!map.level(layer, tile, tile + tOff[d])) return false;
    if (!(d & 1)) return true;
    if (layer === 1) return map.level(layer, tile, tile + DIR_X[d]) && map.level(layer, tile, tile + DIR_Z[d] * this.w);
    const { pass } = this.ground;
    const h = map.floorAt(layer, tile);
    for (const [q, t] of [[pi + DIR_X[d], tile + DIR_X[d]], [pi + DIR_Z[d] * this.pw, tile + DIR_Z[d] * this.w], [pi + this.pOff[d], tile + tOff[d]]]) if (!pass[layer * pn + q] || Math.abs(map.floorAt(layer, t) - h) > 0.1) return false;
    return true;
  }

  /** Too far up for a rope, or from inside a house? */
  private sheer(ground: number, deck: number): boolean {
    return this.map.tall[deck] > 2 || this.map.tall[ground] > 0;
  }

  /** The best neighbour of a node: the one nearest the goal. (All of those that matter are final once the node is.) */
  private choose(node: number): number {
    const { dists: dist, n, w, pw, pn, pOff, tOff, map } = this;
    const { pass } = this.ground;
    let bestD = this.distAt(node);
    if (!(bestD < Infinity)) return UNREACHABLE;
    const floors = map.upper.length > 0;
    const layer = node < n ? 0 : floors ? Math.floor(node / n) : 1;
    const tile = node - layer * n;
    const x = tile % w;
    const z = (tile - x) / w;
    const pi = (z + 1) * pw + x + 1;
    const lp = layer * pn;
    const ln = layer * n;
    let best = -1;
    for (let d = 0; d < 8; d++) {
      if (pass[lp + pi + pOff[d]] === 0) continue;
      if ((d & 1) === 1 && layer === 0 && (pass[pi + DIR_X[d]] !== 1 || pass[pi + DIR_Z[d] * pw] !== 1)) continue;
      if (floors && layer > 0 && !this.open(layer, tile, pi, d)) continue;
      // (What it takes to get through a wall counts: with a hole next to it, that's the way.)
      const nd = dist[ln + tile + tOff[d]] + (layer === 0 && pass[pi + pOff[d]] === 2 ? BREACH_COST : 0);
      if (nd < bestD) {
        bestD = nd;
        best = d;
      }
    }
    const over = this.stairs ? map.across(layer, tile) : -1;
    if (over >= 0 && dist[over * n + tile] < bestD) {
      bestD = dist[over * n + tile];
      best = SWITCH_LAYER;
    }
    if (this.climb && layer < 2) {
      const op = (1 - layer) * pn;
      const on = (1 - layer) * n;
      for (let d = 0; d < 8; d += 2) {
        if (pass[op + pi + pOff[d]] === 0 || map.lid[layer === 0 ? tile : tile + tOff[d]] || (floors && this.sheer(layer === 0 ? tile : tile + tOff[d], layer === 0 ? tile + tOff[d] : tile))) continue;
        const nd = dist[on + tile + tOff[d]];
        if (nd < bestD) {
          bestD = nd;
          best = CLIMB_BASE + d;
        }
      }
    }
    const tied = this.ropes?.get(node);
    if (tied) {
      let to = tied[0];
      for (const t of tied) if (dist[t] < dist[to]) to = t;
      if (dist[to] < bestD) for (let d = 0; d < 8; d += 2) if (to % n === tile + tOff[d]) best = CLIMB_BASE + d;
    }
    return best >= 0 ? best : UNREACHABLE;
  }
}

export function buildFlowField(map: GameMap, spec: FieldSpec): FlowField {
  return new FlowField(map, spec, readGround(map, spec.team, spec.breach, !!spec.ground));
}

/** Small LRU cache of flow fields; invalidated when the map changes. */
export class FlowFieldCache {
  private fields = new Map<number, FlowField>();
  /** Who can stand where, by side and whether they mean to break through; for the map as it was at `groundVersion`. */
  private grounds = new Map<number, Ground>();
  private groundVersion = -1;
  builds = 0;

  constructor(
    private map: GameMap,
    private capacity = 48,
  ) {}

  get(spec: FieldSpec): FlowField {
    const key = fieldKey(this.map, spec);
    let f = this.fields.get(key);
    if (f && f.mapVersion === this.map.version) {
      this.fields.delete(key);
      this.fields.set(key, f);
      return f;
    }
    f = new FlowField(this.map, spec, this.groundFor(spec));
    this.builds++;
    this.fields.delete(key);
    this.fields.set(key, f);
    if (this.fields.size > this.capacity) {
      const oldest = this.fields.keys().next().value;
      if (oldest !== undefined) this.fields.delete(oldest);
    }
    return f;
  }

  private groundFor(spec: FieldSpec): Ground {
    if (this.groundVersion !== this.map.version) {
      this.grounds.clear();
      this.groundVersion = this.map.version;
    }
    const wheels = !!spec.ground && this.map.houses.length > 0;
    const k = spec.team * 4 + (spec.breach ? 2 : 0) + (wheels ? 1 : 0);
    let g = this.grounds.get(k);
    if (!g) this.grounds.set(k, (g = readGround(this.map, spec.team, spec.breach, wheels)));
    return g;
  }

  /** Decode a field key back to its spec (used by units that store only the key). */
  static decode(map: GameMap, key: number): FieldSpec {
    const n = map.width * map.height;
    const goal = key % n;
    let rest = (key - goal) / n;
    const low = rest % 2;
    rest = (rest - low) / 2;
    const ground = rest % 2 === 1;
    rest = (rest - (ground ? 1 : 0)) / 2;
    const climb = rest % 2 === 1;
    rest = (rest - (climb ? 1 : 0)) / 2;
    const breach = rest % 2 === 1;
    const top = (rest - (breach ? 1 : 0)) / 2;
    const team = top % TEAMS;
    const goalLayer = low + ((top - team) / TEAMS) * 2;
    return { goal, goalLayer, team, breach, climb, ground };
  }

  clear(): void {
    this.fields.clear();
    this.grounds.clear();
    this.groundVersion = -1;
  }
}
