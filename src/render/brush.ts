import * as THREE from 'three';
import { Tile, type GameMap } from '../sim/map';
import { hash2 } from '../sim/rng';
import { detailMaterial } from './detail/detailMaterial';
import type { LodView } from './detail/lod';
import type { Models } from './detail/models';
import { buildBrush } from './detail/nature';


interface Piece {
  x: number;
  y: number;
  z: number;
  tiles: number[];
  /** Near and far version, sharing where everything stands. */
  meshes: [THREE.InstancedMesh, THREE.InstancedMesh];
}

/** Tall grass and standing crops: a clump per tile, gone for good where it's been burnt, blown up or built on. */
export class BrushRenderer {
  readonly group = new THREE.Group();
  private pieces: Piece[] = [];
  private version = -1;
  private seen = -1;
  /** Tiles along one side of a piece that's drawn, or left out, as a whole. */
  private size: number;
  /** Pixels per unit above which the near version is used. */
  private near = 13;

  /** `fine`: the detailed clumps are coming (`dress`). Phones get fewer, bigger pieces. */
  constructor(
    private map: GameMap,
    fine: boolean,
  ) {
    const size = (this.size = fine ? 12 : 20);
    if (!map.relief) return;
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
    const geo = [0, 1].map((kind) => [buildBrush(kind as 0 | 1, 1), buildBrush(kind as 0 | 1, 2)]);
    const lists = new Map<number, number[]>();
    const nx = Math.ceil(map.width / size);
    for (let i = 0; i < map.brush.length; i++) {
      if (!map.brush[i]) continue;
      const x = i % map.width;
      const z = (i - x) / map.width;
      const key = (Math.floor(z / size) * nx + Math.floor(x / size)) * 2 + (map.tiles[i] === Tile.Fertile ? 1 : 0);
      const l = lists.get(key);
      if (l) l.push(i);
      else lists.set(key, [i]);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    for (const [key, tiles] of lists) {
      const crop = key & 1;
      const make = (lod: number): THREE.InstancedMesh => new THREE.InstancedMesh<THREE.BufferGeometry, THREE.Material>(geo[crop][lod], plain, tiles.length);
      const meshes: Piece['meshes'] = [make(0), make(1)];
      // Both show the same clumps.
      meshes[1].instanceMatrix = meshes[0].instanceMatrix;
      let [sx, sy, sz] = [0, 0, 0];
      tiles.forEach((i, k) => {
        const tx = i % map.width;
        const tz = (i - tx) / map.width;
        const h = hash2(tx, tz, map.seed + 41);
        const y = map.heightAt(tx + 0.5, tz + 0.5);
        // Thinner, lower and out of line at the edges, so a patch doesn't look like tiles.
        let near = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (map.inBounds(tx + dx, tz + dz) && map.brush[map.idx(tx + dx, tz + dz)]) near++;
        const inner = crop ? 1 : Math.min(1, near / 8);
        const off = crop ? 0 : 0.3 + 0.35 * (1 - inner);
        const s = (0.95 + 0.25 * ((h * 17) % 1)) * (0.82 + 0.18 * inner);
        q.setFromAxisAngle(up, Math.floor(h * 4) * (Math.PI / 2) + (crop ? 0 : (h - 0.5) * 0.7));
        m.compose(new THREE.Vector3(tx + 0.5 + (((h * 71) % 1) - 0.5) * off, y - 0.04, tz + 0.5 + (((h * 97) % 1) - 0.5) * off), q, new THREE.Vector3(s, (0.8 + 0.42 * ((h * 31) % 1)) * (0.72 + 0.28 * inner), s));
        meshes[0].setMatrixAt(k, m);
        const dry = (h * 53) % 1;
        c.setRGB(0.86 + dry * 0.3, 0.88 + dry * 0.2, 0.84 + dry * 0.18);
        meshes[0].setColorAt(k, c);
        sx += tx + 0.5;
        sy += y;
        sz += tz + 0.5;
      });
      meshes[1].instanceColor = meshes[0].instanceColor;
      const n = tiles.length;
      for (const mesh of meshes) {
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.visible = false;
        mesh.userData.crop = crop;
        this.group.add(mesh);
      }
      this.pieces.push({ x: sx / n, y: sy / n, z: sz / n, tiles, meshes });
    }
    this.version = map.brushVersion;
  }

  /** Swap in the detailed clumps. */
  dress(models: Models): void {
    const near = detailMaterial({ parts: true });
    const far = detailMaterial({ far: true });
    for (const p of this.pieces) {
      p.meshes.forEach((m, lod) => {
        m.geometry = models.get(`brush${m.userData.crop as number}:${lod}`)!;
        m.material = lod ? far : near;
      });
    }
    this.near = 34;
    this.seen = -1;
  }

  lod(view: LodView): void {
    if (this.map.brushVersion !== this.version) this.clear();
    if (view.version === this.seen) return;
    this.seen = view.version;
    for (const p of this.pieces) {
      const on = view.sees(p.x, p.y, p.z, this.size * 0.8);
      const near = on && view.scale(p.x, p.y, p.z) > this.near;
      p.meshes[0].visible = near;
      p.meshes[1].visible = on && !near;
    }
  }

  /** Take away what's gone since last time. */
  private clear(): void {
    this.version = this.map.brushVersion;
    const none = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const p of this.pieces) {
      let changed = false;
      p.tiles.forEach((i, k) => {
        if (this.map.brush[i] || p.meshes[0].instanceMatrix.array[k * 16 + 5] === 0) return;
        p.meshes[0].setMatrixAt(k, none);
        changed = true;
      });
      if (changed) p.meshes[0].instanceMatrix.needsUpdate = true;
    }
  }
}
