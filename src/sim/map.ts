import type { Rope } from './ropes';
import { Rng, fbm, hash2 } from './rng';

/** Tile types. Plain object (not a TS enum) so it works under isolatedModules everywhere. */
export const Tile = {
  Sand: 0,
  Rock: 1,
  Fertile: 2,
  Water: 3,
  Oil: 4,
  /** Ruined concrete: blocks movement and bullets (cover); quarries can salvage it. */
  Ruin: 5,
  /** Ground too steep to climb. Counts as rock for quarries. */
  Cliff: 6,
  /** Dirt track or asphalt: the quickest way to walk and drive. */
  Road: 7,
  /** What a house or a wreck stands on. */
  Yard: 8,
} as const;
export type TileType = (typeof Tile)[keyof typeof Tile];

/** Passability values stored in `GameMap.blocked`. */
/** In `gateOwner`: standing open, so anybody can walk through. */
export const GATE_OPEN = 255;

export const Block = {
  Free: 0,
  Terrain: 1,
  Structure: 2,
  /** Gatehouse: walkable on the ground only for `gateOwner`'s team (or anybody, see GATE_OPEN). */
  Gate: 3,
  /** Anti-tank ditch: nobody walks or drives across, but shots and sight pass over it. */
  Ditch: 4,
} as const;

/**
 * Navigation layers: the ground, the walkable tops of walls, towers and houses, and from `Upper` on the floors of tall
 * houses above the ground floor (the first floor up, the second, the third).
 */
export const Layer = {
  Ground: 0,
  Deck: 1,
  Upper: 2,
} as const;

/** How far one floor of a tall house is above the one below it. */
export const STOREY = 1.55;
/** Nobody steps up or down further than this from one tile to the next. */
const STEP = 0.6;

/** One floor of all the tall houses, above the ground floor. Heights are measured from that floor, but for `floor`. */
export interface Upper {
  /** 1 where somebody can stand. */
  pass: Uint8Array;
  /** How far above the ground they stand there. */
  floor: Float32Array;
  /** As in `GameMap`: how far up what stands there reaches, from where on something is overhead (0 = the well of the stairs, or the sky), doors. */
  top: Uint8Array;
  lid: Uint8Array;
  door: Uint8Array;
}

/** How far back from the edge of a roof somebody can still shoot over it, and be seen from below. */
export const ROOF_LEAN = 2.6;
const ROOF_EDGE = 1.3;
/** Nothing on any map reaches higher than this. */
export const SKY = 14;

export interface Oasis {
  x: number;
  z: number;
  r: number;
  /** Ground level of the flattened oasis basin. */
  level: number;
}

/** A tree that lumber workers can fell. Trees are walkable but block construction. */
export interface Tree {
  x: number;
  z: number;
  /** Logs left; the tree disappears at 0. */
  wood: number;
  /** 0 = date palm (oases), 1 = acacia (groves). */
  kind: 0 | 1;
}

/** A winding strip of water at one level. */
export interface River {
  pts: { x: number; z: number }[];
  /** Half its width. */
  r: number;
  level: number;
}

/** Something standing on the map from the start, for drawing (its tiles say what it does to people). */
export interface Prop {
  kind: string;
  /** Middle, in tiles. */
  x: number;
  z: number;
  /** Quarter turns. */
  turn: number;
  /** 0..1, to tell copies apart. */
  v: number;
  /** Footprint before turning, for the kinds that come in sizes. */
  w?: number;
  h?: number;
  /** Which of its neighbours it joins on to (walls). */
  join?: number;
}

/** A house you can go into. Its walls, windows and doorways are tiles of their own. */
export interface House {
  /** What `GameMap.house` says on its tiles (from 1 up). */
  id: number;
  name: string;
  x0: number;
  z0: number;
  w: number;
  h: number;
  /** Its plan, a letter a tile (see `missions/townHouses`): of the ground floor, and of all its floors. */
  plan: string[];
  plans: string[][];
  /** Its rooms, by a clear place in the middle of each, and what people call them. (`layer`: which floor, see `Layer`.) */
  rooms: { x: number; z: number; w: number; h: number; name: string; layer: number }[];
  /** Every bit of floor there is to stand on, and the room it's in. */
  floor: { x: number; z: number; room: number; layer: number }[];
  /**
   * Every doorway, and what is on either side of it: (dx, dz) points from `a` to `b` (a room, `OUTSIDE` or `COURT`).
   * Stairs too: from their foot in `a`, to `up` in `b`.
   */
  ways: { x: number; z: number; dx: number; dz: number; a: number; b: number; layer: number; up?: { x: number; z: number; layer: number } }[];
  /** Doorways in the outside walls, and which way is out. */
  doors: { x: number; z: number; dx: number; dz: number }[];
  /** Windows: the floor just inside them, and which way they look. */
  windows: { x: number; z: number; dx: number; dz: number; layer: number }[];
  /** Where the steps to the roof begin. */
  steps: { x: number; z: number; layer: number } | null;
}

/** What a doorway leads to if it isn't a room. */
export const OUTSIDE = -1;
export const COURT = -2;

export const Door = { None: 0, Shut: 1, Open: 2 } as const;

/** What `GameMap.storey` counts the floors of tall houses from. */
export const FLOORS = 10;

/** Heights in `GameMap.top` are kept in steps of this. */
export const TOP_STEP = 0.05;

export interface Clearing {
  x: number;
  z: number;
  r: number;
}

/**
 * Tile grid. One tile = one world unit (~2 m). Tile (tx, tz) covers [tx, tx+1) × [tz, tz+1).
 * Heights are stored per tile *corner* ((w+1)·(h+1) vertices) for a continuous surface.
 */
export class GameMap {
  readonly tiles: Uint8Array;
  readonly blocked: Uint8Array;
  readonly heights: Float32Array;
  readonly oases: Oasis[] = [];
  readonly trees: Tree[] = [];
  /** Owner of the gatehouse on a tile (0 = none). */
  readonly gateOwner: Uint8Array;
  /** 1 where the tile has a walkable top (wall, tower, gatehouse, stairs). */
  readonly deck: Uint8Array;
  /** Height of the walkable top above the ground. */
  readonly deckH: Float32Array;
  /** 1 on stairs: the only tiles where units switch between ground and deck. */
  readonly stairs: Uint8Array;
  /** Structure id covering each tile (0 = none). */
  readonly structAt: Int32Array;
  /** Owner of the structure covering each tile (0 = none). */
  readonly structOwner: Uint8Array;
  /** Tree index per tile, -1 if none. */
  readonly treeAt: Int32Array;
  /** Ropes hanging over the edges of walls: ways up and down for the side that put them there. */
  readonly ropes: Rope[] = [];
  /**
   * Real ground (the big maps): hills, walls and roofs decide who can see and shoot whom, so high ground and low
   * walls count. On the classic maps shots and sight ignore the lie of the land.
   */
  relief = false;
  /** How far up whatever stands on a tile reaches, in steps of TOP_STEP (0 = open). Only kept with `relief`. */
  readonly top: Uint8Array;
  /** 1 = tall grass, crops or scrub, which hide whoever is in them. */
  readonly brush: Uint8Array;
  /** Goes up when brush is cleared (so it's drawn again). */
  brushVersion = 0;
  readonly rivers: River[] = [];
  /** 1 where roads are asphalt, 0 where they're dirt tracks. */
  paved = 0;
  readonly props: Prop[] = [];
  /** Houses with rooms in them, and which one a tile belongs to (0 = none). */
  readonly houses: House[] = [];
  readonly house: Uint8Array;
  /** What's overhead (a roof, a lintel): from how far up, and to how far up, in steps of TOP_STEP (0 = the open sky). */
  readonly lid: Uint8Array;
  readonly cap: Uint8Array;
  /** Doors (see `Door`). You can always walk through one, but until somebody has, nobody sees past it. */
  readonly door: Uint8Array;
  /** Goes up whenever a door opens. */
  opened = 0;
  /** How many floors there are on a tile of a house with several (0 = everywhere else). */
  readonly tall: Uint8Array;
  /** Their floors above the ground floor: layer `Layer.Upper` first. */
  readonly upper: Upper[] = [];
  /** Stairs in tall houses, by node (layer * tiles + tile): the node at the other end. */
  readonly links = new Map<number, number>();
  /** The upper half of each of those flights, by node: 1 if it runs east or west, a row of tiles if north or south. */
  readonly flights = new Map<number, number>();
  /** Good places to look and shoot from (roofs, hilltops). */
  readonly lookouts: { x: number; z: number; layer: number }[] = [];
  /** Incremented whenever passability changes (flow-field caches key off this). */
  version = 0;
  /** Look of the terrain (sand/rock colour shift), set by the map type. */
  tint = { hue: 0, sat: 0, light: 0 };

  constructor(
    readonly width: number,
    readonly height: number,
    readonly seed: number,
  ) {
    this.tiles = new Uint8Array(width * height);
    this.blocked = new Uint8Array(width * height);
    this.heights = new Float32Array((width + 1) * (height + 1));
    this.treeAt = new Int32Array(width * height).fill(-1);
    const n = width * height;
    this.gateOwner = new Uint8Array(n);
    this.deck = new Uint8Array(n);
    this.deckH = new Float32Array(n);
    this.stairs = new Uint8Array(n);
    this.structAt = new Int32Array(n);
    this.structOwner = new Uint8Array(n);
    this.top = new Uint8Array(n);
    this.brush = new Uint8Array(n);
    this.house = new Uint8Array(n);
    this.lid = new Uint8Array(n);
    this.cap = new Uint8Array(n);
    this.door = new Uint8Array(n);
    this.tall = new Uint8Array(n);
  }

  // ------------------------------------------------------------------ floors

  /** How many layers there are to walk on. */
  get layers(): number {
    return Layer.Upper + this.upper.length;
  }

  /** The floor of tall houses that `layer` is, made if there isn't one yet. */
  storeyOf(layer: number): Upper {
    const n = this.width * this.height;
    while (this.upper.length <= layer - Layer.Upper) {
      this.upper.push({ pass: new Uint8Array(n), floor: new Float32Array(n), top: new Uint8Array(n), lid: new Uint8Array(n), door: new Uint8Array(n) });
    }
    return this.upper[layer - Layer.Upper];
  }

  /** What stands on, hangs over and leads through a tile, on the ground or a floor of a tall house. */
  private on(layer: number): { top: Uint8Array; lid: Uint8Array; door: Uint8Array } {
    return layer >= Layer.Upper ? this.upper[layer - Layer.Upper] : this;
  }

  /** How far above the ground somebody on this layer stands on a tile. */
  floorAt(layer: number, tile: number): number {
    return layer === Layer.Ground ? 0 : layer === Layer.Deck ? this.deckH[tile] : this.upper[layer - Layer.Upper].floor[tile];
  }

  /** The layer the stairs on this tile lead to, or -1 if there are none. */
  across(layer: number, tile: number): number {
    if (layer < Layer.Upper && this.stairs[tile]) return 1 - layer;
    if (!this.links.size) return -1;
    const n = this.width * this.height;
    const to = this.links.get(layer * n + tile);
    return to === undefined ? -1 : Math.floor(to / n);
  }

  /** Can somebody on this layer step from one tile to the next without falling off something? (Only tall houses have such edges.) */
  level(layer: number, a: number, b: number): boolean {
    if (layer === Layer.Ground || !this.upper.length || a === b) return true;
    const up = Math.abs(this.floorAt(layer, a) - this.floorAt(layer, b));
    if (up < 0.1 || up >= STEP) return up < 0.1;
    // (Not over the banister.)
    const n = layer * this.width * this.height;
    const way = this.flights.get(n + a) ?? this.flights.get(n + b);
    return way === undefined || Math.abs(a - b) === way;
  }

  /** The house whose rooms (x, z) is in, for somebody on this layer (0 = out of doors, or on a roof). */
  indoors(x: number, z: number, layer = 0): number {
    if (layer === 1 || !this.houses.length) return 0;
    const i = Math.floor(z) * this.width + Math.floor(x);
    return this.lid[i] || this.tall[i] ? this.house[i] : 0;
  }

  /** The house whose plot (x, z) is on: its rooms, its courtyard or its steps (0 = none). */
  plot(x: number, z: number): number {
    if (!this.houses.length) return 0;
    return this.house[Math.floor(z) * this.width + Math.floor(x)];
  }

  /** How high whoever stands on this layer here has their feet. */
  footing(x: number, z: number, layer = 0): number {
    const tile = this.idx(Math.floor(x), Math.floor(z));
    return this.heightAt(x, z) + (layer > 1 ? this.floorAt(layer, tile) : layer && this.deck[tile] ? this.deckH[tile] : 0);
  }

  /** The point itself if it's on the floor of this house, or the nearest place in it that is. */
  floorNear(house: number, x: number, z: number, layer = 0): { x: number; z: number } {
    const { lid } = this.on(layer);
    const ok = (i: number): boolean => this.house[i] === house && (lid[i] > 0 || (layer > 1 && this.tall[i] === layer - 1)) && (layer ? this.upper[layer - Layer.Upper].pass[i] === 1 && this.floorAt(layer, i) > (layer - 1) * STOREY - 0.1 : this.blocked[i] === Block.Free) && !this.doorway(i, layer);
    if (this.inBounds(Math.floor(x), Math.floor(z)) && ok(this.idx(Math.floor(x), Math.floor(z)))) return { x, z };
    const h = this.houses[house - 1];
    const room = h.rooms.find((r) => r.layer === layer) ?? h.rooms[0];
    let best = { x: room.x, z: room.z };
    let bestD = Infinity;
    for (let tz = h.z0; tz < h.z0 + h.h; tz++) {
      for (let tx = h.x0; tx < h.x0 + h.w; tx++) {
        const d = Math.hypot(tx + 0.5 - x, tz + 0.5 - z);
        if (d >= bestD || !ok(this.idx(tx, tz))) continue;
        bestD = d;
        best = { x: tx + 0.5, z: tz + 0.5 };
      }
    }
    return best;
  }

  /** How near (x, z) is to the rooms of a house: 1 inside, down to 0 from a step or two outside. */
  closeness(x: number, z: number): number {
    let near = 0;
    for (const h of this.houses) {
      const d = Math.hypot(Math.max(h.x0 + 0.5 - x, 0, x - h.x0 - h.w + 0.5), Math.max(h.z0 + 0.5 - z, 0, z - h.z0 - h.h + 0.5));
      if (d < 2) near = Math.max(near, Math.min(1, (2 - d) / 1.4));
    }
    return near;
  }

  /** Is this tile the way through a doorway? */
  doorway(tile: number, layer = 0): boolean {
    const { lid } = this.on(layer);
    return (layer >= Layer.Upper ? this.upper[layer - Layer.Upper].pass[tile] === 1 : this.blocked[tile] === Block.Free) && lid[tile] > 0 && lid[tile] * TOP_STEP < 1.3;
  }

  /** What is there of a door on this tile (see `Door`)? */
  doorAt(tile: number, layer = 0): number {
    return layer === Layer.Deck ? Door.None : this.on(layer).door[tile];
  }

  /** A door opens, for good. */
  openDoor(tile: number, layer = 0): void {
    const { door, top } = this.on(layer);
    if (door[tile] !== Door.Shut) return;
    door[tile] = Door.Open;
    top[tile] = 0;
    this.opened++;
  }

  /**
   * Is a point `y` up under (1) or on top of (2) the roof over a tile, or in it (3)? 0 = there isn't one. In a house with
   * several floors it's `FLOORS` and the number of the one it is on, or above (its roof counts as one more).
   */
  storey(tile: number, x: number, y: number, z: number): number {
    const n = this.tall[tile];
    if (n) {
      const over = y - this.heightAt(x, z);
      const k = Math.max(0, Math.floor(over / STOREY + 1e-4));
      if (k >= n) return over < this.cap[tile] * TOP_STEP - 1e-3 ? 3 : k === n ? FLOORS + n : 0;
      const lid = k ? this.upper[k - 1].lid[tile] : this.lid[tile];
      return lid && over - k * STOREY >= lid * TOP_STEP ? 3 : FLOORS + k;
    }
    if (!this.lid[tile]) return 0;
    const over = y - this.heightAt(x, z);
    return over < this.lid[tile] * TOP_STEP ? 1 : over >= this.cap[tile] * TOP_STEP ? 2 : 3;
  }

  /** The same for somebody standing there, who is one or the other. */
  floorOf(tile: number, x: number, y: number, z: number): number {
    if (this.tall[tile]) return FLOORS + Math.min(this.tall[tile], Math.max(0, Math.floor((y - this.heightAt(x, z)) / STOREY + 1e-4)));
    return this.lid[tile] ? (this.onRoof(tile, x, y, z) ? 2 : 1) : 0;
  }

  /** Are these two points on different floors of the same house? */
  floorsApart(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const [a, b] = [Math.floor(z0) * this.width + Math.floor(x0), Math.floor(z1) * this.width + Math.floor(x1)];
    return this.house[a] > 0 && this.house[a] === this.house[b] && this.tall[a] > 0 && this.tall[b] > 0 && this.floorOf(a, x0, y0, z0) !== this.floorOf(b, x1, y1, z1);
  }

  /** The floor that something `over` the ground on a tile of a tall house would come to rest on. */
  floorUnder(tile: number, over: number): number {
    const n = this.tall[tile];
    for (let k = Math.min(n, Math.floor((over + 0.12) / STOREY) + 1); k > 0; k--) {
      const up = this.upper[k - 1];
      const low = k === n && !(up?.pass[tile] || up?.top[tile]) ? this.deckH[tile] : up.floor[tile];
      if (low <= over + 0.12) return low;
    }
    return 0;
  }

  /** Is this point inside something that stands on its tile? (Not a ceiling: see `storey`.) */
  solidAt(tile: number, x: number, y: number, z: number): boolean {
    const n = this.tall[tile];
    if (n) {
      const over = y - this.heightAt(x, z);
      const k = Math.floor(over / STOREY + 1e-4);
      if (k > 0) return k < this.layers - 1 && k <= n && over - k * STOREY < this.upper[k - 1].top[tile] * TOP_STEP;
      return over < this.top[tile] * TOP_STEP;
    }
    const up = this.top[tile];
    return up > 0 && y < this.heightAt(x, z) + up * TOP_STEP;
  }

  /**
   * A straight line from one point to another goes from floor `a` to floor `b` (as `storey` counts them): is that by the
   * well of the stairs?
   */
  throughWell(a: number, b: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    if (a < FLOORS || b < FLOORS || Math.abs(a - b) !== 1) return false;
    const low = Math.min(a, b) - FLOORS;
    const t = (this.heightAt(x0, z0) + (low + 1) * STOREY - y0) / (y1 - y0 || 1e-6);
    const [x, z] = [x0 + (x1 - x0) * Math.min(1, Math.max(0, t)), z0 + (z1 - z0) * Math.min(1, Math.max(0, t))];
    const tile = Math.floor(z) * this.width + Math.floor(x);
    if (this.tall[tile] <= low) return false;
    const { lid, top } = low ? this.upper[low - 1] : this;
    return !lid[tile] && top[tile] * TOP_STEP < STOREY - 0.1;
  }

  /** Flatten or burn off the brush within `r` of a point. */
  clearBrush(x: number, z: number, r: number): void {
    let any = false;
    for (let tz = Math.max(0, Math.floor(z - r)); tz <= Math.min(this.height - 1, Math.floor(z + r)); tz++) {
      for (let tx = Math.max(0, Math.floor(x - r)); tx <= Math.min(this.width - 1, Math.floor(x + r)); tx++) {
        const i = tz * this.width + tx;
        if (!this.brush[i] || Math.hypot(tx + 0.5 - x, tz + 0.5 - z) > r) continue;
        this.brush[i] = 0;
        any = true;
      }
    }
    if (any) this.brushVersion++;
  }

  /** Is anybody standing at (x, z) in tall grass or crops? */
  inBrush(x: number, z: number): boolean {
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    return this.inBounds(tx, tz) && this.brush[tz * this.width + tx] === 1;
  }

  /**
   * Is the straight line between two points in the air clear of the ground and everything on it? What stands on the
   * tiles at either end doesn't count, nor, for somebody on a roof, do the few tiles of roof between them and its
   * edge: they lean out over it, but somebody well back from the edge can't be seen from below.
   */
  clearLine(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, step = 0.35): boolean {
    const { width: w, top, deck } = this;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const floors = this.upper.length > 0;
    const steps = Math.ceil((floors ? Math.max(len, Math.abs(y1 - y0)) : len) / step);
    const own = Math.floor(z0) * w + Math.floor(x0);
    const there = Math.floor(z1) * w + Math.floor(x1);
    const roof0 = this.onRoof(own, x0, y0, z0);
    const roof1 = this.onRoof(there, x1, y1, z1);
    const rooms = this.houses.length > 0;
    let floor = rooms ? this.floorOf(own, x0, y0, z0) : 0;
    const last = rooms ? this.floorOf(there, x1, y1, z1) : 0;
    // One under a roof and one on top of the same one.
    if (floor && last && floor !== last && this.house[own] === this.house[there] && (roof0 !== roof1 || floor < FLOORS)) return false;
    if (floors) return this.clearFloors(x0, y0, z0, x1, y1, z1, steps, roof0, roof1, floor, last);
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const y = y0 + (y1 - y0) * t;
      if (y > SKY) continue;
      const x = x0 + dx * t;
      const z = z0 + dz * t;
      const g = this.heightAt(x, z);
      if (y < g) return false;
      const tile = Math.floor(z) * w + Math.floor(x);
      const lean = deck[tile] === 1 && ((roof0 && len * t < ROOF_LEAN) || (roof1 && len * (1 - t) < ROOF_EDGE));
      if (rooms) {
        const now = lean || tile === own || tile === there ? floor : this.storey(tile, x, y, z);
        // Into a roof (or a lintel), or through one between here and the last step.
        if (now === 3 || (now && floor && now !== floor)) return false;
        floor = lean ? 0 : now;
      }
      const up = top[tile];
      if (up === 0 || y >= g + up * TOP_STEP || tile === own || tile === there || lean) continue;
      return false;
    }
    return !(floor && last && floor !== last);
  }

  /** The rest of `clearLine`, where there are houses with several floors about. */
  private clearFloors(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, steps: number, roof0: boolean, roof1: boolean, floor: number, last: number): boolean {
    const { width: w, deck } = this;
    const [dx, dy, dz] = [x1 - x0, y1 - y0, z1 - z0];
    const len = Math.hypot(dx, dz);
    const own = Math.floor(z0) * w + Math.floor(x0);
    const there = Math.floor(z1) * w + Math.floor(x1);
    let [px, py, pz] = [x0, y0, z0];
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const [x, y, z] = [x0 + dx * t, y0 + dy * t, z0 + dz * t];
      if (y > SKY) {
        floor = 0;
        continue;
      }
      if (k < steps && y < this.heightAt(x, z)) return false;
      const tile = Math.floor(z) * w + Math.floor(x);
      const end = tile === own || tile === there;
      const lean = deck[tile] === 1 && ((roof0 && len * t < ROOF_LEAN) || (roof1 && len * (1 - t) < ROOF_EDGE));
      const now = k === steps ? last : lean || (end && !this.tall[tile]) ? floor : this.storey(tile, x, y, z);
      if (now === 3 || (now && floor && now !== floor && !this.throughWell(floor, now, px, py, pz, x, y, z))) return false;
      floor = lean ? 0 : now;
      if (!end && !lean && this.solidAt(tile, x, y, z)) return false;
      [px, py, pz] = [x, y, z];
    }
    return true;
  }

  /** Is a point this high above a tile up on whatever roof or wall is there? */
  onRoof(tile: number, x: number, y: number, z: number): boolean {
    return this.deck[tile] === 1 && y >= this.heightAt(x, z) + this.deckH[tile] - 0.05;
  }

  /** Height of the wall, gate or tower top that steps at a tile lead up to when they face `rot` (0 = none there). */
  topAhead(tx: number, tz: number, rot: number): number {
    const x = tx + Math.round(Math.sin(rot));
    const z = tz + Math.round(Math.cos(rot));
    if (!this.inBounds(x, z)) return 0;
    const i = this.idx(x, z);
    return this.deck[i] && !this.stairs[i] ? this.deckH[i] : 0;
  }

  /** Is there more than one floor of this house to choose from (its roof included)? Only in a town with tall houses. */
  stacked(h: House): boolean {
    return h.plans.length > 1 || (this.upper.length > 0 && h.steps !== null);
  }

  /** Is there a way up to this roof (or wall top): steps at one end or another of it? */
  climbable(tile: number): boolean {
    if (!this.deck[tile]) return false;
    const seen = new Set([tile]);
    for (const i of seen) {
      if ((this.stairs[i] && this.blocked[i] === Block.Free) || this.links.has(this.width * this.height + i)) return true;
      for (const n of [i - 1, i + 1, i - this.width, i + this.width]) if (this.deck[n] && Math.abs(this.deckH[n] - this.deckH[i]) < 1.1) seen.add(n);
    }
    return false;
  }

  /** Walkability for a unit of `team` on `layer`. */
  walkable(tx: number, tz: number, layer: number, team: number): boolean {
    if (tx < 0 || tz < 0 || tx >= this.width || tz >= this.height) return false;
    const i = tz * this.width + tx;
    if (layer === 1) return this.deck[i] === 1;
    if (layer >= Layer.Upper) return this.upper[layer - Layer.Upper]?.pass[i] === 1;
    const b = this.blocked[i];
    return b === Block.Free || (b === Block.Gate && (this.gateOwner[i] === team || this.gateOwner[i] === GATE_OPEN));
  }

  walkableAt(x: number, z: number, layer: number, team: number): boolean {
    return this.walkable(Math.floor(x), Math.floor(z), layer, team);
  }

  /** Does this tile stop bullets fired at ground level? (Rocks and structures; gates count as closed.) */
  blocksGroundFire(tx: number, tz: number): boolean {
    if (!this.inBounds(tx, tz)) return true;
    const i = tz * this.width + tx;
    if (this.relief) return this.top[i] * TOP_STEP > 0.7;
    const b = this.blocked[i];
    return b === Block.Terrain || b === Block.Structure || b === Block.Gate;
  }

  /** Nearest tile walkable on `layer` for `team`, or -1. */
  nearestOnLayer(tx: number, tz: number, layer: number, team: number, maxR = 12): number {
    if (this.walkable(tx, tz, layer, team)) return this.idx(tx, tz);
    for (let r = 1; r <= maxR; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (!this.walkable(tx + dx, tz + dz, layer, team)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = this.idx(tx + dx, tz + dz);
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** The free tile out of doors nearest to one that's inside a house, or -1. */
  nearestOutside(tile: number, team: number): number {
    const [tx, tz] = [tile % this.width, Math.floor(tile / this.width)];
    let best = -1;
    let bestD = Infinity;
    for (let dz = -9; dz <= 9; dz++) {
      for (let dx = -9; dx <= 9; dx++) {
        const d = dx * dx + dz * dz;
        if (d >= bestD || !this.walkable(tx + dx, tz + dz, 0, team) || this.indoors(tx + dx, tz + dz)) continue;
        [best, bestD] = [this.idx(tx + dx, tz + dz), d];
      }
    }
    return best;
  }

  /** Straight-line walkability on a layer (sampled). Deck movement ignores unit radius. */
  segmentClearOn(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    radius: number,
    layer: number,
    team: number,
  ): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return this.walkableAt(x0, z0, layer, team);
    const r = layer === 1 ? 0 : radius;
    const nx = (-dz / len) * r;
    const nz = (dx / len) * r;
    const steps = Math.ceil(len / 0.3);
    const edges = layer > 0 && this.upper.length > 0;
    let was = Math.floor(z0) * this.width + Math.floor(x0);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const pz = z0 + dz * t;
      if (!this.walkableAt(px, pz, layer, team)) return false;
      if (edges) {
        const now = Math.floor(pz) * this.width + Math.floor(px);
        if (!this.level(layer, was, now)) return false;
        was = now;
        if (r > 0 && !(this.level(layer, now, Math.floor(pz + nz) * this.width + Math.floor(px + nx)) && this.level(layer, now, Math.floor(pz - nz) * this.width + Math.floor(px - nx)))) return false;
      }
      if (r > 0 && (!this.walkableAt(px + nx, pz + nz, layer, team) || !this.walkableAt(px - nx, pz - nz, layer, team))) {
        return false;
      }
    }
    return true;
  }

  addTree(tx: number, tz: number, kind: 0 | 1, wood: number, jitter: number): void {
    const i = this.idx(tx, tz);
    if (this.treeAt[i] >= 0) return;
    this.treeAt[i] = this.trees.length;
    this.trees.push({ x: tx + 0.5 + (jitter - 0.5) * 0.4, z: tz + 0.5 + (jitter * 7.3 - Math.floor(jitter * 7.3) - 0.5) * 0.4, wood, kind });
  }

  /** Remove a depleted tree from its tile (the record stays so indices remain stable). */
  clearTree(index: number): void {
    const t = this.trees[index];
    if (!t) return;
    t.wood = 0;
    const i = this.idx(Math.floor(t.x), Math.floor(t.z));
    if (this.treeAt[i] === index) this.treeAt[i] = -1;
  }

  idx(tx: number, tz: number): number {
    return tz * this.width + tx;
  }

  inBounds(tx: number, tz: number): boolean {
    return tx >= 0 && tz >= 0 && tx < this.width && tz < this.height;
  }

  isWalkableTile(tx: number, tz: number): boolean {
    return this.inBounds(tx, tz) && this.blocked[tz * this.width + tx] === Block.Free;
  }

  isWalkable(x: number, z: number): boolean {
    return this.isWalkableTile(Math.floor(x), Math.floor(z));
  }

  tileAt(tx: number, tz: number): TileType {
    return this.tiles[tz * this.width + tx] as TileType;
  }

  setBlocked(tx: number, tz: number, value: number): void {
    const i = this.idx(tx, tz);
    if (this.blocked[i] !== value) {
      this.blocked[i] = value;
      this.version++;
    }
  }

  vertexHeight(vx: number, vz: number): number {
    const cx = Math.min(Math.max(vx, 0), this.width);
    const cz = Math.min(Math.max(vz, 0), this.height);
    return this.heights[cz * (this.width + 1) + cx];
  }

  /** Bilinear ground height at a world position. */
  heightAt(x: number, z: number): number {
    const cx = Math.min(Math.max(x, 0), this.width - 1e-4);
    const cz = Math.min(Math.max(z, 0), this.height - 1e-4);
    const x0 = Math.floor(cx);
    const z0 = Math.floor(cz);
    const fx = cx - x0;
    const fz = cz - z0;
    const w1 = this.width + 1;
    const h00 = this.heights[z0 * w1 + x0];
    const h10 = this.heights[z0 * w1 + x0 + 1];
    const h01 = this.heights[(z0 + 1) * w1 + x0];
    const h11 = this.heights[(z0 + 1) * w1 + x0 + 1];
    // Match the triangle split used by the terrain mesh (diagonal from (0,0) to (1,1)).
    if (fx >= fz) {
      return h00 + (h10 - h00) * fx + (h11 - h10) * fz;
    }
    return h00 + (h11 - h01) * fx + (h01 - h00) * fz;
  }

  /** Nearest walkable tile index to (tx, tz) within `maxR` rings, or -1. */
  nearestWalkable(tx: number, tz: number, maxR = 12): number {
    if (this.isWalkableTile(tx, tz)) return this.idx(tx, tz);
    for (let r = 1; r <= maxR; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = tx + dx;
          const nz = tz + dz;
          if (!this.isWalkableTile(nx, nz)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) {
            bestD = d;
            best = this.idx(nx, nz);
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /**
   * True if a unit of the given radius can walk the straight segment (x0,z0)→(x1,z1)
   * without touching a blocked tile. Sampled, which is plenty for steering decisions.
   */
  segmentClear(x0: number, z0: number, x1: number, z1: number, radius: number): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return this.isWalkable(x0, z0);
    const nx = -dz / len;
    const nz = dx / len;
    const steps = Math.ceil(len / 0.3);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = x0 + dx * t;
      const pz = z0 + dz * t;
      if (
        !this.isWalkable(px, pz) ||
        !this.isWalkable(px + nx * radius, pz + nz * radius) ||
        !this.isWalkable(px - nx * radius, pz - nz * radius)
      ) {
        return false;
      }
    }
    return true;
  }
}

export interface DesertMapSpec {
  width: number;
  height: number;
  seed: number;
  /** Areas kept flat and rock-free (bases). */
  clearings: Clearing[];
  /** Guaranteed oases; more are added procedurally. */
  oases: { x: number; z: number; r: number }[];
  extraOases?: number;
  oilPatches?: number;
  /** Guaranteed acacia groves (timber sources). */
  groves?: { x: number; z: number; r: number }[];
  /** Guaranteed oil seeps (centres). */
  oil?: { x: number; z: number }[];
  /** Copy the west half onto the east half, mirrored, so both sides start alike. */
  mirror?: boolean;
  /** Dune height multiplier (default 1). */
  duneScale?: number;
  /** Rock-ridge noise threshold: lower means more rock (default 0.64). */
  rockiness?: number;
  /** Wild acacia noise threshold: higher means fewer trees (default 0.69). */
  wildTrees?: number;
  /** North–south rock ridges (a band around `x`), open at the `gaps` (z ranges). */
  ridges?: { x: number; w: number; gaps: [number, number][] }[];
  /** Guaranteed rock outcrops (quarry sites). */
  outcrops?: { x: number; z: number; r: number }[];
  /** Ruined buildings: how many, and the x range (west half when mirrored) they're scattered over. */
  ruins?: { count: number; x0: number; x1: number };
  tint?: { hue: number; sat: number; light: number };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Procedurally generate a desert map with dunes, rock ridges, oases and oil. Deterministic per seed. */
export function generateDesertMap(spec: DesertMapSpec): GameMap {
  const { width, height, seed } = spec;
  const map = new GameMap(width, height, seed);
  if (spec.tint) map.tint = { ...spec.tint };
  const rng = new Rng(seed ^ 0x9e3779b9);
  const w1 = width + 1;
  const dunes = spec.duneScale ?? 1;
  const rockiness = spec.rockiness ?? 0.64;

  // 1. Dune heights at vertices.
  for (let vz = 0; vz <= height; vz++) {
    for (let vx = 0; vx <= width; vx++) {
      const big = (fbm(vx * 0.03, vz * 0.03, seed, 4) - 0.5) * 3.4 * dunes;
      const small = (fbm(vx * 0.11, vz * 0.11, seed + 7, 3) - 0.5) * 0.6;
      map.heights[vz * w1 + vx] = big + small;
    }
  }

  // 2. Pick oases (guaranteed + extra, away from clearings and each other).
  const oasisSeeds = spec.oases.map((o) => ({ ...o }));
  const extra = spec.extraOases ?? 2;
  for (let tries = 0, added = 0; added < extra && tries < 200; tries++) {
    const x = rng.range(12, spec.mirror ? width / 2 - 8 : width - 12);
    const z = rng.range(12, height - 12);
    const r = rng.range(2.5, 4.5);
    const nearClearing = spec.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + r + 10);
    const nearOasis = oasisSeeds.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r + 14);
    if (nearClearing || nearOasis) continue;
    oasisSeeds.push({ x, z, r });
    added++;
  }

  // 3. Flatten clearings and oasis basins (vertex heights).
  const flatten = (cx: number, cz: number, inner: number, outer: number): number => {
    const level = map.vertexHeight(Math.round(cx), Math.round(cz));
    for (let vz = 0; vz <= height; vz++) {
      for (let vx = 0; vx <= width; vx++) {
        const d = Math.hypot(vx - cx, vz - cz);
        if (d > outer) continue;
        const k = 1 - smoothstep(inner, outer, d);
        const i = vz * w1 + vx;
        map.heights[i] = map.heights[i] * (1 - k) + level * k;
      }
    }
    return level;
  };
  for (const c of spec.clearings) flatten(c.x, c.z, c.r + 1, c.r + 7);
  for (const o of oasisSeeds) {
    const level = flatten(o.x, o.z, o.r + 4, o.r + 9);
    map.oases.push({ x: o.x, z: o.z, r: o.r, level });
  }

  // 4. Classify tiles.
  for (let tz = 0; tz < height; tz++) {
    for (let tx = 0; tx < width; tx++) {
      const cx = tx + 0.5;
      const cz = tz + 0.5;
      const i = tz * width + tx;
      let type: TileType = Tile.Sand;

      for (const o of map.oases) {
        const n = (fbm(cx * 0.3, cz * 0.3, seed + 11, 2) - 0.5) * 2.2;
        const d = Math.hypot(cx - o.x, cz - o.z) + n;
        if (d < o.r) {
          type = Tile.Water;
          break;
        }
        if (d < o.r + 4.5) type = Tile.Fertile;
      }

      if (type === Tile.Sand) {
        const inClearing = spec.clearings.some((c) => Math.hypot(cx - c.x, cz - c.z) < c.r + 3);
        if (!inClearing) {
          const ridge = fbm(cx * 0.06, cz * 0.06, seed + 31, 4);
          if (ridge > rockiness || hash2(tx, tz, seed + 99) < 0.006) type = Tile.Rock;
          for (const rg of spec.ridges ?? []) {
            const wobble = (fbm(cx * 0.15, cz * 0.15, seed + 41, 2) - 0.5) * 3;
            if (Math.abs(cx - rg.x - wobble) > rg.w / 2) continue;
            if (rg.gaps.some(([a, b]) => cz >= a && cz <= b)) continue;
            type = Tile.Rock;
          }
          for (const o of spec.outcrops ?? []) {
            const n = (fbm(cx * 0.5, cz * 0.5, seed + 53, 2) - 0.5) * 1.6;
            if (Math.hypot(cx - o.x, cz - o.z) + n < o.r) type = Tile.Rock;
          }
        }
      }
      map.tiles[i] = type;
    }
  }

  // 4b. Ruined buildings: broken wall outlines with gaps, and rubble inside.
  if (spec.ruins) {
    const { count, x0, x1 } = spec.ruins;
    for (let tries = 0, added = 0; added < count && tries < 200; tries++) {
      const w = 3 + rng.int(4);
      const h = 3 + rng.int(4);
      const rx = Math.floor(rng.range(x0, x1 - w));
      const rz = Math.floor(rng.range(10, height - 10 - h));
      const cx = rx + w / 2;
      const cz = rz + h / 2;
      if (spec.clearings.some((c) => Math.hypot(c.x - cx, c.z - cz) < c.r + 6)) continue;
      if (map.oases.some((o) => Math.hypot(o.x - cx, o.z - cz) < o.r + 6)) continue;
      let clear = true;
      for (let z = rz - 1; z <= rz + h && clear; z++) {
        for (let x = rx - 1; x <= rx + w && clear; x++) clear = map.inBounds(x, z) && map.tiles[z * width + x] === Tile.Sand;
      }
      if (!clear) continue;
      for (let z = rz; z < rz + h; z++) {
        for (let x = rx; x < rx + w; x++) {
          const edge = x === rx || z === rz || x === rx + w - 1 || z === rz + h - 1;
          const hh = hash2(x, z, seed + 61);
          if ((edge && hh < 0.62) || (!edge && hh < 0.12)) map.tiles[z * width + x] = Tile.Ruin;
        }
      }
      added++;
    }
  }

  // 5. Oil patches on open sand (the guaranteed ones first).
  const oil = spec.oilPatches ?? 3;
  const fixedOil = spec.oil ?? [];
  for (let tries = 0, added = 0; added < oil + fixedOil.length && tries < 300 + fixedOil.length; tries++) {
    const fixed = added < fixedOil.length ? fixedOil[added] : null;
    const x = fixed ? fixed.x : rng.range(8, spec.mirror ? width / 2 - 4 : width - 8);
    const z = fixed ? fixed.z : rng.range(8, height - 8);
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (!fixed && map.tiles[tz * width + tx] !== Tile.Sand) continue;
    if (!fixed && spec.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + 4)) continue;
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const nx = tx + dx;
        const nz = tz + dz;
        if (!map.inBounds(nx, nz)) continue;
        const d = Math.hypot(dx, dz) + hash2(nx, nz, seed + 5) * 1.2;
        const under = map.tiles[nz * width + nx];
        // Guaranteed seeps push through rock too (never water or farmland).
        if (d < 2.6 && (under === Tile.Sand || (fixed && (under === Tile.Rock || under === Tile.Ruin)))) map.tiles[nz * width + nx] = Tile.Oil;
      }
    }
    added++;
  }

  // 6. Sink water tiles' corners below the oasis water line; raise rock slightly.
  for (let tz = 0; tz < height; tz++) {
    for (let tx = 0; tx < width; tx++) {
      const t = map.tiles[tz * width + tx];
      if (t === Tile.Water) {
        const o = map.oases.reduce((best, cur) =>
          Math.hypot(cur.x - tx, cur.z - tz) < Math.hypot(best.x - tx, best.z - tz) ? cur : best,
        );
        for (const [vx, vz] of [
          [tx, tz],
          [tx + 1, tz],
          [tx, tz + 1],
          [tx + 1, tz + 1],
        ]) {
          const vi = vz * w1 + vx;
          map.heights[vi] = Math.min(map.heights[vi], o.level - 0.7);
        }
      }
    }
  }

  // 7. Passability.
  for (let i = 0; i < width * height; i++) {
    const t = map.tiles[i];
    map.blocked[i] = t === Tile.Rock || t === Tile.Water || t === Tile.Ruin ? Block.Terrain : Block.Free;
  }
  // Every base must reach the middle of the map: cut a pass through rock or ruins if a seed walled it off.
  if (spec.clearings.length) connectToCentre(map, spec.clearings[0]);

  // 8. Trees: palms on fertile ground, acacia groves on sand.
  const inClearing = (x: number, z: number, pad: number): boolean =>
    spec.clearings.some((c) => Math.hypot(c.x - x, c.z - z) < c.r + pad);
  for (let tz = 0; tz < height; tz++) {
    for (let tx = 0; tx < width; tx++) {
      const i = tz * width + tx;
      if (map.blocked[i] !== Block.Free) continue;
      const t = map.tiles[i];
      const h = hash2(tx, tz, seed + 17);
      const cx = tx + 0.5;
      const cz = tz + 0.5;
      if (t === Tile.Fertile) {
        if (h < 0.16) map.addTree(tx, tz, 0, 3, h * 6.1);
        continue;
      }
      if (t !== Tile.Sand || inClearing(cx, cz, 2)) continue;
      const grove = (spec.groves ?? []).some(
        (g) => Math.hypot(g.x - cx, g.z - cz) + (fbm(cx * 0.4, cz * 0.4, seed + 3, 2) - 0.5) * 2 < g.r,
      );
      const wild = fbm(cx * 0.07, cz * 0.07, seed + 77, 3) > (spec.wildTrees ?? 0.69);
      if ((grove && h < 0.5) || (wild && h < 0.22)) map.addTree(tx, tz, 1, 2, h * 2.3);
    }
  }

  if (spec.mirror) mirrorWestToEast(map);
  map.version++;
  return map;
}

/** Flood fill from a clearing; if it can't reach the centre column, carve a pass toward it. */
function connectToCentre(map: GameMap, from: Clearing): void {
  const { width: w, height: h } = map;
  const reach = (): Uint8Array => {
    const seen = new Uint8Array(w * h);
    const start = map.idx(Math.floor(from.x), Math.floor(from.z));
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const z = (i - x) / w;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const nz = z + dz;
        if (!map.isWalkableTile(nx, nz) || seen[nz * w + nx]) continue;
        seen[nz * w + nx] = 1;
        stack.push(nz * w + nx);
      }
    }
    return seen;
  };
  const cx = Math.floor(w / 2) - 1;
  for (const dz of [0, -16, 16, -32, 32]) {
    const seen = reach();
    for (let z = 0; z < h; z++) if (seen[z * w + cx]) return;
    // Carve a 3-wide pass from the clearing to the centre through rock and ruins (not water).
    const tz = Math.min(h - 3, Math.max(2, Math.floor(from.z) + dz));
    const steps = Math.ceil(Math.hypot(cx - from.x, tz - from.z));
    for (let k = 0; k <= steps; k++) {
      const x = Math.round(from.x + ((cx - from.x) * k) / steps);
      const z = Math.round(from.z + ((tz - from.z) * k) / steps);
      for (let oz = -1; oz <= 1; oz++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (!map.inBounds(x + ox, z + oz)) continue;
          const i = map.idx(x + ox, z + oz);
          if (map.tiles[i] === Tile.Rock || map.tiles[i] === Tile.Ruin) {
            map.tiles[i] = Tile.Sand;
            map.blocked[i] = Block.Free;
          }
        }
      }
    }
  }
}

/** Make the east half a mirror image of the west half (terrain, trees, oases). */
function mirrorWestToEast(map: GameMap): void {
  const { width: w, height: h } = map;
  const w1 = w + 1;
  for (let tz = 0; tz < h; tz++) {
    for (let tx = Math.ceil(w / 2); tx < w; tx++) {
      const src = tz * w + (w - 1 - tx);
      map.tiles[tz * w + tx] = map.tiles[src];
      map.blocked[tz * w + tx] = map.blocked[src];
    }
  }
  for (let vz = 0; vz <= h; vz++) {
    for (let vx = Math.floor(w / 2) + 1; vx <= w; vx++) map.heights[vz * w1 + vx] = map.heights[vz * w1 + (w - vx)];
  }
  const west = map.trees.filter((t) => t.x < w / 2);
  map.trees.length = 0;
  map.treeAt.fill(-1);
  const put = (t: Tree): void => {
    map.treeAt[Math.floor(t.z) * w + Math.floor(t.x)] = map.trees.length;
    map.trees.push(t);
  };
  for (const t of west) put({ ...t });
  for (const t of west) put({ ...t, x: w - t.x });
  const oases = map.oases.filter((o) => o.x <= w / 2 + 0.5);
  map.oases.length = 0;
  for (const o of oases) {
    map.oases.push(o);
    if (o.x < w / 2 - 1) map.oases.push({ ...o, x: w - o.x });
  }
}
