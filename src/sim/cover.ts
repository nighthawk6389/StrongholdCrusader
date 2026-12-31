import { DIR_X, DIR_Z } from './flowfield';
import { Block, Tile, TOP_STEP, type GameMap } from './map';
import type { Sim } from './sim';
import { STRUCTURE_DEFS } from './structures';

/** Ground within this many tiles of a side's own buildings counts as its base (soldiers just walk there). */
export const BASE_REACH = 7;

/** How much each kind of cover shrinks a target (0 = none, 1 = as good as it gets). */
const DEAD_AHEAD = 1;
const CORNER = 0.7;
const TREE = 0.35;
const BREAST_HIGH = 0.38;

/** Which of the 8 neighbour directions (flow-field order: E, SE, S, SW, W, NW, N, NE) a vector points to. */
export function octant(dx: number, dz: number): number {
  return (Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) + 8) & 7;
}

/**
 * Where there's cover, and against fire from which side. For every tile it keeps which neighbours are
 * solid (rocks, ruins, walls, buildings), so "am I covered from the north-east?" is one lookup. Worked
 * out once and again only when the map changes; it depends on nothing but the map, so it isn't saved.
 */
export class Cover {
  /** Bit d set: the neighbour in direction d stops bullets. */
  readonly solid: Uint8Array;
  /** Bit `owner` set: within BASE_REACH tiles of that side's buildings. */
  readonly base: Uint16Array;
  /** The same as `solid` for the floors of tall houses, by layer. */
  readonly upper: Uint8Array[] = [];
  private version = -1;

  constructor(private readonly map: GameMap) {
    this.solid = new Uint8Array(map.width * map.height);
    this.base = new Uint16Array(map.width * map.height);
  }

  /** Bring the tables up to date with the map (cheap when nothing changed). */
  sync(sim: Sim): void {
    if (this.version === this.map.version) return;
    this.version = this.map.version;
    this.rebuildSolid();
    this.rebuildBase(sim);
  }

  /** Forget everything (after loading a game). */
  reset(): void {
    this.version = -1;
  }

  private rebuildSolid(): void {
    const { map, solid } = this;
    const { width: w, height: h, blocked, tiles } = map;
    solid.fill(0);
    if (map.relief) return this.rebuildRelief();
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        const i = z * w + x;
        const b = blocked[i];
        // Water stops people but hides nobody.
        if (!(b === Block.Structure || b === Block.Gate || (b === Block.Terrain && tiles[i] !== Tile.Water))) continue;
        // Tell the neighbours: seen from them, this tile lies the opposite way.
        for (let d = 0; d < 8; d++) {
          const nx = x + DIR_X[d];
          const nz = z + DIR_Z[d];
          if (nx >= 0 && nz >= 0 && nx < w && nz < h) solid[nz * w + nx] |= 1 << ((d + 4) & 7);
        }
      }
    }
  }

  /** On real ground a bank or a low wall will do: anything that comes up to a kneeling soldier's chest. */
  private rebuildRelief(): void {
    const { map, solid } = this;
    const { width: w, height: h, top } = map;
    const mid = new Float32Array(w * h);
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) mid[z * w + x] = map.heightAt(x + 0.5, z + 0.5);
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        const i = z * w + x;
        let s = 0;
        for (let d = 0; d < 8; d++) {
          const nx = x + DIR_X[d];
          const nz = z + DIR_Z[d];
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          const n = nz * w + nx;
          if (mid[n] + top[n] * TOP_STEP - mid[i] >= BREAST_HIGH) s |= 1 << d;
        }
        solid[i] = s;
      }
    }
    map.upper.forEach((f, k) => {
      const out = (this.upper[k + 2] ??= new Uint8Array(w * h));
      out.fill(0);
      for (let i = 0; i < out.length; i++) {
        if (!f.pass[i]) continue;
        for (let d = 0; d < 8; d++) if (f.top[i + DIR_Z[d] * w + DIR_X[d]] * TOP_STEP >= BREAST_HIGH) out[i] |= 1 << d;
      }
    });
  }

  /** Which of its neighbours stop bullets, for somebody standing on a tile on this layer. */
  at(tile: number, layer = 0): number {
    return layer > 1 ? (this.upper[layer]?.[tile] ?? 0) : this.solid[tile];
  }

  private rebuildBase(sim: Sim): void {
    const { map, base } = this;
    const { width: w, height: h } = map;
    base.fill(0);
    for (const s of sim.structures) {
      if (s.owner === 0 || STRUCTURE_DEFS[s.kind].trap || s.kind === 'ramp') continue;
      const bit = 1 << s.owner;
      const x0 = Math.max(0, s.tx - BASE_REACH);
      const x1 = Math.min(w - 1, s.tx + s.w - 1 + BASE_REACH);
      const z1 = Math.min(h - 1, s.tz + s.h - 1 + BASE_REACH);
      for (let z = Math.max(0, s.tz - BASE_REACH); z <= z1; z++) {
        for (let i = z * w + x0, e = z * w + x1; i <= e; i++) base[i] |= bit;
      }
    }
  }

  /** Is this point in (or right outside) `owner`'s base? */
  inBase(owner: number, x: number, z: number): boolean {
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    return this.map.inBounds(tx, tz) && (this.base[tz * this.map.width + tx] & (1 << owner)) !== 0;
  }

  /** Cover (0..1) at a point against fire from the direction (dx, dz). */
  against(x: number, z: number, dx: number, dz: number, layer = 0): number {
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (!this.map.inBounds(tx, tz)) return 0;
    const i = tz * this.map.width + tx;
    const o = octant(dx, dz);
    const s = this.at(i, layer);
    if (s !== 0) {
      if (s & (1 << o)) return DEAD_AHEAD;
      if (s & ((1 << ((o + 1) & 7)) | (1 << ((o + 7) & 7)))) return CORNER;
    }
    if (layer > 1) return 0;
    const trees = this.map.treeAt;
    if (trees[i] >= 0) return TREE;
    const nx = tx + DIR_X[o];
    const nz = tz + DIR_Z[o];
    return this.map.inBounds(nx, nz) && trees[nz * this.map.width + nx] >= 0 ? TREE : 0;
  }

  /** Cover (0..1) from fire coming from `from`. */
  from(x: number, z: number, fromX: number, fromZ: number, layer = 0): number {
    return this.against(x, z, fromX - x, fromZ - z, layer);
  }

  /** Can a shot fired along the ground (or that far above it) from one point reach the other? (Same rules as soldiers' line of sight.) */
  clearShot(x0: number, z0: number, x1: number, z1: number, up0 = 0, up1 = 0): boolean {
    if (this.map.relief) return this.map.clearLine(x0, this.map.heightAt(x0, z0) + up0 + 0.74, z0, x1, this.map.heightAt(x1, z1) + up1 + 0.6, z1);
    const { blocked, width: w } = this.map;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const steps = Math.ceil(Math.hypot(dx, dz) / 0.3);
    const own = Math.floor(x0) + Math.floor(z0) * w;
    const there = Math.floor(x1) + Math.floor(z1) * w;
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const tile = Math.floor(x0 + dx * t) + Math.floor(z0 + dz * t) * w;
      if (tile === own || tile === there) continue;
      const b = blocked[tile];
      if (b === Block.Terrain || b === Block.Structure || b === Block.Gate) return false;
    }
    return true;
  }
}
