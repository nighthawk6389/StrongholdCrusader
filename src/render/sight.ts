import * as THREE from 'three';
import { SKY, STOREY, TOP_STEP, type GameMap } from '../sim/map';
import type { Vision } from '../sim/vision';

/** Lookouts worked through per frame, and how long a finished picture is good for (seconds). */
const PER_FRAME = 6;
const EVERY = 0.45;
const RAYS = 144;
/** What has to be in view for the ground there to count as seen: somebody crouching on it. */
const STANDS = 0.6;

/**
 * Which ground one side has in view, for shading the rest. Rays go out from every lookout and climb over whatever
 * is in the way, a few lookouts a frame; the picture fades from one state to the next.
 */
export class SightMap {
  readonly texture: THREE.DataTexture;
  /** 0..255 per tile as drawn now. */
  readonly shown: Uint8Array;
  private data: Uint8Array;
  private next: Uint8Array;
  private goal: Uint8Array;
  private todo: ReturnType<Vision['eyes']> = [];
  private wait = 0;
  private busy = false;
  private fading = false;
  private fadeIn = 0;
  private solid = new Float32Array(0);
  private version = '';

  constructor(
    private map: GameMap,
    private vision: Vision,
    /** Houses with their roofs on hide what's inside them; what you see is the roof. */
    private houses: { version: number; roofed(house: number): boolean; floor(house: number): number },
  ) {
    const n = map.width * map.height;
    this.data = new Uint8Array(n);
    this.shown = this.data;
    this.next = new Uint8Array(n);
    this.goal = new Uint8Array(n);
    const t = (this.texture = new THREE.DataTexture(this.data, map.width, map.height, THREE.RedFormat, THREE.UnsignedByteType));
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.unpackAlignment = 1;
    t.needsUpdate = true;
  }

  /** Do a bit of the work. `now`: all of it at once (at the start). */
  update(dt: number, team: number, now = false): void {
    this.wait -= dt;
    if (!this.busy && (this.wait <= 0 || now)) {
      this.busy = true;
      this.wait = EVERY;
      this.todo = this.vision.eyes(team);
      this.next.fill(0);
      this.heights();
    }
    if (this.busy) {
      for (let k = 0; (k < PER_FRAME || now) && this.todo.length; k++) this.look(this.todo.pop()!);
      if (!this.todo.length) {
        this.busy = false;
        [this.next, this.goal] = [this.goal, this.next];
        this.fading = true;
      }
    }
    if (!this.fading) return;
    this.fadeIn -= dt;
    if (this.fadeIn > 0 && !now) return;
    this.fadeIn = 0.06;
    const { data, goal } = this;
    let left = false;
    for (let i = 0; i < data.length; i++) {
      const d = goal[i] - data[i];
      if (!d) continue;
      if (now) data[i] = goal[i];
      else {
        data[i] += d > 0 ? Math.min(d, 60) : Math.max(d, -28);
        left = true;
      }
    }
    this.fading = left;
    this.texture.needsUpdate = true;
  }

  /** How high the ground, and whatever stands on it, reaches on every tile. */
  private heights(): void {
    const { map } = this;
    const version = `${map.version},${map.opened},${this.houses.version}`;
    if (this.version === version) return;
    this.version = version;
    const n = map.width * map.height;
    if (this.solid.length !== n) this.solid = new Float32Array(n);
    const H = map.heights;
    const w1 = map.width + 1;
    for (let i = 0; i < n; i++) {
      const v = i + Math.floor(i / map.width);
      // (In a house with several floors, whatever is on the one you're looking at.)
      const cut = map.tall[i] ? Math.min(map.tall[i], this.houses.floor(map.house[i])) : 0;
      const up = cut < map.tall[i] ? map.upper[cut - 1] : undefined;
      const high = map.tall[i] ? (cut === map.tall[i] ? map.deckH[i] : up ? up.floor[i] + up.top[i] * TOP_STEP : Math.min(STOREY, map.top[i] * TOP_STEP)) : map.lid[i] && this.houses.roofed(map.house[i]) ? map.deckH[i] : map.top[i] * TOP_STEP;
      this.solid[i] = (H[v] + H[v + 1] + H[v + w1] + H[v + w1 + 1]) / 4 + high;
    }
  }

  private look({ o, dark, lit }: ReturnType<Vision['eyes']>[number]): void {
    const { map, solid, next } = this;
    const w = map.width;
    const light = this.vision.light;
    const reach = Math.min(64, Math.max(dark, lit));
    const rays = Math.min(RAYS, Math.ceil(reach * 5));
    for (let r = 0; r < rays; r++) {
      const a = ((r + 0.5) / rays) * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      let steepest = -Infinity;
      for (let d = 0.7; d <= reach; d += 0.9) {
        const tx = Math.floor(o.x + dx * d);
        const tz = Math.floor(o.z + dz * d);
        if (tx < 0 || tz < 0 || tx >= w || tz >= map.height) break;
        const i = tz * w + tx;
        // Nothing beyond can be seen over what's gone before.
        if (!o.above && (SKY - o.y) / d < steepest) break;
        const top = solid[i];
        const far = dark + (lit - dark) * Math.min(1, light[i]);
        if (d <= far && (o.above || (top + STANDS - o.y) / d >= steepest)) {
          const v = d > far - 4 ? Math.round(255 * Math.max(0.3, (far - d) / 4)) : 255;
          if (v > next[i]) next[i] = v;
          // The gaps between rays, far out.
          if (d > 14) {
            const s = i + (Math.abs(dx) > Math.abs(dz) ? w : 1);
            if (s < next.length && v > next[s] && Math.abs(solid[s] - top) < 0.8) next[s] = v;
          }
        }
        if (d > 1.2) steepest = Math.max(steepest, (top - o.y) / d);
      }
    }
  }
}
