import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DIR_X, DIR_Z } from '../sim/flowfield';
import { bagRows } from './detail/fort';
import type { Rope } from '../sim/ropes';
import type { Sim } from '../sim/sim';

const MAX = 24;
/** Pieces of rope per grapnel: enough for the slack in one that's being thrown. */
const PIECES = 8;
const ROPE = 0x9a8a64;
const STEEL = 0x4a4d50;

/** A three-pronged hook, hanging by its eye at the origin. */
function hook(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shank = new THREE.CylinderGeometry(0.014, 0.014, 0.2, 6);
  shank.translate(0, -0.1, 0);
  parts.push(shank);
  for (let k = 0; k < 3; k++) {
    const prong = new THREE.TorusGeometry(0.055, 0.011, 5, 8, Math.PI * 0.95);
    prong.rotateZ(Math.PI);
    prong.translate(0.055, -0.18, 0);
    prong.rotateY((k / 3) * Math.PI * 2);
    parts.push(prong);
  }
  return mergeGeometries(parts)!;
}

/** Grapnels on their way up, ropes hanging down walls, and the slack lying at the foot. */
export class RopeRenderer {
  readonly group = new THREE.Group();
  private line: THREE.InstancedMesh;
  private hooks: THREE.InstancedMesh;
  private coils: THREE.InstancedMesh;
  private pts = Array.from({ length: PIECES + 1 }, () => new THREE.Vector3());
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private s = new THREE.Vector3();
  private lips = new Map<number, number>();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    private sim: Sim,
    castShadows: boolean,
  ) {
    const unit = new THREE.CylinderGeometry(0.016, 0.016, 1, 5, 1, true);
    unit.translate(0, 0.5, 0);
    const coil = mergeGeometries(
      [0, 1, 2].map((k) => {
        const t = new THREE.TorusGeometry(0.13 - k * 0.022, 0.016, 5, 14);
        t.rotateX(Math.PI / 2);
        t.translate(k * 0.02, 0.016 + k * 0.022, 0);
        return t;
      }),
    )!;
    const make = (g: THREE.BufferGeometry, color: number, n: number): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ color }), n);
      im.frustumCulled = false;
      im.castShadow = castShadows;
      im.count = 0;
      im.visible = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(im);
      return im;
    };
    this.line = make(unit, ROPE, MAX * (PIECES + 1));
    this.hooks = make(hook(), STEEL, MAX);
    this.coils = make(coil, ROPE, MAX);
  }

  /** What the rope runs over at the edge: sandbags on the side that looks away from the wall's own base, else bare concrete. */
  private lip(r: Rope): number {
    let h = this.lips.get(r.id);
    if (h !== undefined) return h;
    const { map } = this.sim;
    const owner = map.structOwner[r.deck];
    const hq = this.sim.structures.find((s) => s.kind === 'hq' && s.owner === owner);
    const inward = hq ? DIR_X[r.dir] * (hq.tx + hq.w / 2 - r.x) + DIR_Z[r.dir] * (hq.tz + hq.h / 2 - r.z) : -DIR_X[r.dir];
    // (The deck tile's middle is what the bags go by.)
    const [cx, cz] = [(r.deck % map.width) + 0.5, Math.floor(r.deck / map.width) + 0.5];
    h = inward > 0 ? [0.05, 0.2, 0.36][bagRows(cx, cz)] : 0.05;
    this.lips.set(r.id, h);
    return h;
  }

  /** `now` in sim ticks. Ropes of a side that isn't `team` show only where one of its people is looking. */
  update(now: number, team: number): void {
    const { map, vision } = this.sim;
    let lines = 0;
    let n = 0;
    let coils = 0;
    for (const r of map.ropes) {
      if (n >= MAX) break;
      if (r.owner !== team && !r.noticed && vision.lightAt(r.x, r.z) < 0.35) continue;
      const [dx, dz] = [DIR_X[r.dir], DIR_Z[r.dir]];
      const foot = map.heightAt(r.x - dx * 0.1, r.z - dz * 0.1);
      const top = map.heightAt(r.x + dx * 0.4, r.z + dz * 0.4) + r.top;
      const p = this.pts;
      const thrown = r.ready - r.thrown > 18;
      const t = Math.min(1, Math.max(0, (now - r.thrown) / (r.ready - r.thrown)));
      // Over the parapet and hooked on the inside of it.
      const hx = r.x + dx * 0.3;
      const hz = r.z + dz * 0.3;
      if (t < 1 && thrown) {
        // Swung back first, then up in an arc with the rope running out behind it.
        const k = Math.max(0, (t - 0.38) / 0.62);
        const y0 = map.heightAt(r.fromX, r.fromZ);
        this.a.set(r.fromX, y0 + 0.72, r.fromZ);
        const swing = Math.min(1, t / 0.38) * Math.PI * 3;
        if (k === 0) this.b.copy(this.a).add(this.s.set(-dx * Math.cos(swing) * 0.3, -0.12 + Math.sin(swing) * 0.24, -dz * Math.cos(swing) * 0.3));
        else {
          const h = 1 - (1 - k) * (1 - k);
          this.b.set(r.fromX + (hx - r.fromX) * k, this.a.y + (top + 0.1 - this.a.y) * h + Math.sin(k * Math.PI) * 0.55, r.fromZ + (hz - r.fromZ) * k);
        }
        for (let j = 0; j <= PIECES; j++) {
          const f = j / PIECES;
          p[j].lerpVectors(this.a, this.b, f);
          p[j].y -= Math.sin(f * Math.PI) * 0.22 * k * (1.2 - k);
        }
      } else {
        const drop = thrown ? 1 : t;
        const lip = top + this.lip(r);
        p[0].set(hx, top + 0.13, hz);
        p[1].set(r.x + dx * 0.2, lip, r.z + dz * 0.2);
        p[2].set(r.x - dx * 0.02, lip, r.z - dz * 0.02);
        for (let j = 3; j <= PIECES; j++) {
          const f = (j - 2) / (PIECES - 2);
          p[j].set(r.x - dx * 0.06, lip + (foot + 0.03 - lip) * f * drop, r.z - dz * 0.06);
        }
        this.b.copy(p[0]);
        if (drop === 1) {
          this.m.compose(this.a.set(r.x - dx * 0.2, foot + 0.01, r.z - dz * 0.2), this.q.setFromAxisAngle(this.up, r.id), this.s.setScalar(1));
          this.coils.setMatrixAt(coils++, this.m);
        }
      }
      for (let j = 0; j < PIECES; j++) {
        this.s.subVectors(p[j + 1], p[j]);
        const len = this.s.length();
        if (len < 1e-3) continue;
        this.q.setFromUnitVectors(this.up, this.s.divideScalar(len));
        this.m.compose(p[j], this.q, this.s.set(1, len, 1));
        this.line.setMatrixAt(lines++, this.m);
      }
      this.m.compose(this.b, this.q.setFromAxisAngle(this.up, Math.atan2(dx, dz) + t * 9), this.s.setScalar(1));
      this.hooks.setMatrixAt(n++, this.m);
    }
    for (const [im, count] of [[this.line, lines], [this.hooks, n], [this.coils, coils]] as const) {
      im.count = count;
      im.visible = count > 0;
      if (count > 0) im.instanceMatrix.needsUpdate = true;
    }
  }
}
