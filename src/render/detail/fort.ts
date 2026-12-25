import * as THREE from 'three';
import type { Sim } from '../../sim/sim';
import type { Structure } from '../../sim/structures';
import { footprintBase } from '../structures';
import { TEAM_COLORS } from '../palette';
import { BAGS, buildStone, COPING_OUT, COPINGS, PANEL_OUT, PANELS, towerBags, wallBags, type BagSpot } from './fortModel';
import { fortMaterial } from './materials';
import { noise3 } from './sdf';

/** Detail is placed on walls and towers within this distance of the camera. */
const RANGE = 34;
const TOWER_RANGE = 62;
const BAG_RANGE = 26;
const MAX_FACES = 700;
const MAX_BAGS = 900;
const MAX_CHIPS = 900;
/** Outward normals of a tile's four sides, matching a turn of k·90° about y from +z. */
const SIDES = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
] as const;

/**
 * Dresses walls and towers near the camera: cast panels and coping on every exposed wall face, sandbags
 * on the side facing the enemy, rubble and drifted sand along the foot, and full detailed towers.
 */
export class CloseFort {
  readonly group = new THREE.Group();
  private panels: THREE.InstancedMesh[];
  private copings: THREE.InstancedMesh[];
  private bags: THREE.InstancedMesh[];
  private chips: THREE.InstancedMesh;
  private drift: THREE.Mesh;
  private towers = new Map<number, THREE.Mesh>();
  private teamMats = new Map<number, THREE.Material>();
  private at = new THREE.Vector3(1e9, 0, 0);
  private sig = '';
  private towerSpots = towerBags();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private col = new THREE.Color();

  constructor(
    private sim: Sim,
    private models: Map<string, THREE.BufferGeometry>,
    groundMaterial: THREE.Material,
  ) {
    const mat = this.material(0);
    const inst = (g: THREE.BufferGeometry, n: number): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(g, mat, n);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = im.receiveShadow = true;
      this.group.add(im);
      return im;
    };
    this.panels = Array.from({ length: PANELS }, (_, i) => inst(models.get(`panel${i}`)!, MAX_FACES));
    this.copings = Array.from({ length: COPINGS }, (_, i) => inst(models.get(`coping${i}`)!, MAX_FACES));
    this.bags = Array.from({ length: BAGS }, (_, i) => inst(models.get(`bag${i}`)!, MAX_BAGS));
    // Panels lie flat against the wall blocks, which already cast the shadow.
    for (const im of this.panels) im.castShadow = false;
    const chip = buildStone(4, 1);
    const n = chip.getAttribute('position').count;
    chip.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.42), 3));
    chip.setAttribute('aMat', new THREE.BufferAttribute(new Float32Array(n * 2).map((_, i) => (i % 2 ? 0.55 : 0)), 2));
    this.chips = inst(chip, MAX_CHIPS);
    this.chips.castShadow = false;
    this.chips.userData.noAO = true;
    this.drift = new THREE.Mesh(new THREE.BufferGeometry(), groundMaterial);
    this.drift.receiveShadow = true;
    this.drift.frustumCulled = false;
    this.group.add(this.drift);
    this.group.visible = false;
  }

  private material(owner: number): THREE.Material {
    let m = this.teamMats.get(owner);
    if (!m) {
      m = fortMaterial(TEAM_COLORS[owner] ?? 0xaaaaaa);
      this.teamMats.set(owner, m);
    }
    return m;
  }

  /** True when a detailed tower stands in for this structure's plain model. */
  replaces(id: number): boolean {
    return this.group.visible && this.towers.has(id);
  }

  /** Something was built, destroyed or upgraded. */
  invalidate(): void {
    this.at.x = 1e9;
  }

  update(camera: THREE.Vector3): void {
    this.group.visible = true;
    const list = this.sim.structures;
    const sig = `${list.length}:${list.length ? list[list.length - 1].id : 0}`;
    if (sig === this.sig && Math.hypot(camera.x - this.at.x, camera.z - this.at.z) < 4) return;
    this.sig = sig;
    this.at.copy(camera);
    this.place(camera);
  }

  private place(camera: THREE.Vector3): void {
    const sim = this.sim;
    const near: Structure[] = [];
    const walls = new Set<number>();
    const solid = new Set<number>();
    const key = (x: number, z: number): number => z * 4096 + x;
    for (const st of sim.structures) {
      const d = Math.hypot(st.tx + st.w / 2 - camera.x, st.tz + st.h / 2 - camera.z);
      const tower = st.kind === 'tower' || st.kind === 'guntower';
      if (d > (tower ? TOWER_RANGE : RANGE + 2)) continue;
      near.push(st);
      if (st.kind === 'wall') walls.add(key(st.tx, st.tz));
      // Anything built flush against a wall hides that face.
      if (st.kind === 'gate' || st.kind === 'stairs' || st.kind === 'ramp') for (let z = 0; z < st.h; z++) for (let x = 0; x < st.w; x++) solid.add(key(st.tx + x, st.tz + z));
    }
    const pn = this.panels.map(() => 0);
    const cn = this.copings.map(() => 0);
    const bn = this.bags.map(() => 0);
    let chips = 0;
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];

    const bag = (b: BagSpot, x: number, y: number, z: number, side: number): void => {
      if (bn[b.v] >= MAX_BAGS) return;
      const cs = Math.cos((side * Math.PI) / 2);
      const sn = Math.sin((side * Math.PI) / 2);
      this.p.set(x + b.x * cs + b.z * sn, y + b.y, z - b.x * sn + b.z * cs);
      this.q.setFromEuler(this.e.set(0, b.ry + (side * Math.PI) / 2, b.rz, 'YXZ'));
      this.m.compose(this.p, this.q, this.s.set(1, 1, 1));
      const im = this.bags[b.v];
      const t = noise3(this.p.x * 7.1, this.p.y * 9, this.p.z * 7.1);
      im.setColorAt(bn[b.v], this.col.setScalar(0.72 + 0.5 * t));
      im.setMatrixAt(bn[b.v]++, this.m);
    };

    const hq = new Map<number, { x: number; z: number } | null>();
    const home = (o: number): { x: number; z: number } | null => {
      if (!hq.has(o)) {
        const h = sim.structures.find((k) => k.kind === 'hq' && k.owner === o);
        hq.set(o, h ? { x: h.tx + h.w / 2, z: h.tz + h.h / 2 } : null);
      }
      return hq.get(o)!;
    };

    const alive = new Set<number>();
    for (const st of near) {
      const cx = st.tx + st.w / 2;
      const cz = st.tz + st.h / 2;
      const d = Math.hypot(cx - camera.x, cz - camera.z);
      const y = footprintBase(sim, st.tx, st.tz, st.w, st.h);
      if (st.kind === 'tower' || st.kind === 'guntower') {
        alive.add(st.id);
        let mesh = this.towers.get(st.id);
        const geo = this.models.get(st.kind)!;
        if (!mesh || mesh.geometry !== geo) {
          if (mesh) this.group.remove(mesh);
          mesh = new THREE.Mesh(geo, this.material(st.owner));
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.position.set(cx, y, cz);
          this.group.add(mesh);
          this.towers.set(st.id, mesh);
        }
        if (d < RANGE) for (const b of this.towerSpots) if (st.kind === 'tower' || b.y > 1) bag(b, cx, y, cz, 0);
        continue;
      }
      if (st.kind !== 'wall') continue;
      // The side that looks away from home gets the sandbags.
      const h = home(st.owner);
      let best = -1;
      let bestDot = -9;
      for (let k = 0; k < 4; k++) {
        const [nx, nz] = SIDES[k];
        if (walls.has(key(st.tx + nx, st.tz + nz)) || solid.has(key(st.tx + nx, st.tz + nz))) continue;
        const dot = h ? nx * (cx - h.x) + nz * (cz - h.z) : k === 1 ? 1 : 0;
        if (dot > bestDot) {
          bestDot = dot;
          best = k;
        }
      }
      for (let k = 0; k < 4; k++) {
        const [nx, nz] = SIDES[k];
        if (walls.has(key(st.tx + nx, st.tz + nz)) || solid.has(key(st.tx + nx, st.tz + nz))) continue;
        // Along the wall (his +x when looking at the face): is there a corner to close at either end?
        const ax = nz;
        const az = -nx;
        const open = (s: number): number => (walls.has(key(st.tx + ax * s, st.tz + az * s)) || solid.has(key(st.tx + ax * s, st.tz + az * s)) ? 0 : 1);
        const l = open(-1);
        const r = open(1);
        const ry = (k * Math.PI) / 2;
        const v = noise3(st.tx * 3.7 + 0.5, k * 5.3 + 0.5, st.tz * 3.7 + 0.5);
        this.q.setFromEuler(this.e.set(0, ry, 0));
        const put = (im: THREE.InstancedMesh, n: number, out: number): void => {
          const shift = ((r - l) * out) / 2;
          this.p.set(cx + ax * shift, y, cz + az * shift);
          this.m.compose(this.p, this.q, this.s.set(1 + (l + r) * out, 1, 1));
          im.setMatrixAt(n, this.m);
        };
        const pv = Math.floor(v * 91) % PANELS;
        const cv = Math.floor(v * 57) % COPINGS;
        if (pn[pv] < MAX_FACES) put(this.panels[pv], pn[pv]++, PANEL_OUT);
        if (cn[cv] < MAX_FACES) put(this.copings[cv], cn[cv]++, COPING_OUT);
        if (d < BAG_RANGE) {
          if (k === best) {
            const f = noise3(cx * 0.31 + 3, 1, cz * 0.31 + 7);
            if (f > 0.4) for (const b of wallBags(st.tx * 3 + st.tz, f > 0.52)) bag(b, cx, y, cz, k);
          }
          // Rubble along the foot.
          for (let c = 0; c < 4 && chips < MAX_CHIPS; c++) {
            const a = noise3(cx * 5 + c * 3.1, k, cz * 5);
            const b = noise3(cx * 5, k + 3.5, cz * 5 + c * 2.7);
            if (a < 0.42) continue;
            const along = (b * 1.7 - 0.85) * 0.5;
            const out = 0.58 + (a - 0.42) * 0.7;
            const x = cx + nx * out + ax * along;
            const z = cz + nz * out + az * along;
            const size = 0.012 + (b * a) * 0.07;
            this.p.set(x, sim.map.heightAt(x, z) + size * 0.2, z);
            const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(a * 9, b * 20, a * 5));
            this.m.compose(this.p, q2, this.s.setScalar(size));
            this.chips.setMatrixAt(chips++, this.m);
          }
          this.sandDrift(pos, nor, idx, cx, cz, nx, nz, ax, az, l, r);
        }
      }
    }
    for (const [id, mesh] of this.towers) {
      if (alive.has(id)) continue;
      this.group.remove(mesh);
      this.towers.delete(id);
    }
    const done = (im: THREE.InstancedMesh, n: number): void => {
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    };
    this.panels.forEach((im, i) => done(im, pn[i]));
    this.copings.forEach((im, i) => done(im, cn[i]));
    this.bags.forEach((im, i) => done(im, bn[i]));
    done(this.chips, chips);
    this.drift.geometry.dispose();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    this.drift.geometry = g;
    this.drift.visible = idx.length > 0;
  }

  /** Sand blown up against the foot of one wall face, following the ground. */
  private sandDrift(
    pos: number[], nor: number[], idx: number[],
    cx: number, cz: number, nx: number, nz: number, ax: number, az: number, l: number, r: number,
  ): void {
    const map = this.sim.map;
    const NU = 8;
    const NV = 5;
    const base = pos.length / 3;
    const H = (a: number, o: number): number => {
      const x = cx + nx * o + ax * a;
      const z = cz + nz * o + az * a;
      const n = noise3(x * 1.3, 2.5, z * 1.3);
      const reach = 0.22 + 0.5 * n;
      const t = Math.max(0, 1 - (o - 0.5) / reach);
      const ends = Math.min(1, l ? (a + 0.5) / 0.35 + 0.15 : 1, r ? (0.5 - a) / 0.35 + 0.15 : 1);
      return map.heightAt(x, z) - 0.004 + (0.03 + 0.2 * n * n) * t * t * ends;
    };
    for (let j = 0; j <= NV; j++) {
      const o = 0.5 + 0.75 * Math.pow(j / NV, 1.4);
      for (let i = 0; i <= NU; i++) {
        const a = -0.5 + i / NU;
        pos.push(cx + nx * o + ax * a, H(a, o), cz + nz * o + az * a);
        const ga = (H(a + 0.02, o) - H(a - 0.02, o)) / 0.04;
        const go = (H(a, o + 0.02) - H(a, Math.max(0.5, o - 0.02))) / (o - 0.02 < 0.5 ? o + 0.02 - 0.5 : 0.04);
        const vx = -(ga * ax + go * nx);
        const vz = -(ga * az + go * nz);
        const len = Math.hypot(vx, 1, vz);
        nor.push(vx / len, 1 / len, vz / len);
      }
    }
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const a = base + j * (NU + 1) + i;
        const b = a + NU + 1;
        idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
  }
}
