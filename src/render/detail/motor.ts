import * as THREE from 'three';
import type { Sim } from '../../sim/sim';
import { UnitKind } from '../../sim/unitTypes';
import { TEAM_COLORS } from '../palette';
import { detailMaterial, type DetailOptions } from './detailMaterial';
import type { LodView } from './lod';
import type { Models } from './models';
import { TRACK_PHASES, VEHICLE_SPECS } from './vehicles';

/** Pixels per unit above which the full models are used. */
const NEAR = 48;
const LINK = 0.088;

const SPEC: Record<number, number> = { [UnitKind.ArmoredCar]: 0, [UnitKind.Tank]: 1, [UnitKind.Howitzer]: 2, [UnitKind.Breacher]: 3, [UnitKind.Truck]: 4 };

/** Where shots leave, relative to the turret (or the hull if it has none). */
const MUZZLE = [new THREE.Vector3(0, 0.135, 0.58), new THREE.Vector3(0, 0.2, 1.95), new THREE.Vector3(0, 1.69, 1.55), new THREE.Vector3(-0.12, 1.24, 0.04), new THREE.Vector3(0, 0.8, 1)];

/** Same model drawn many times; grows as needed. */
class Batch {
  mesh: THREE.InstancedMesh;
  private n = 0;

  constructor(
    private group: THREE.Group,
    private geo: THREE.BufferGeometry,
    private mat: THREE.Material,
  ) {
    this.mesh = this.make(8);
  }

  private make(cap: number): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(this.geo, this.mat, cap);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.frustumCulled = false;
    im.castShadow = im.receiveShadow = true;
    im.count = 0;
    this.group.add(im);
    return im;
  }

  push(m: THREE.Matrix4): void {
    if (this.n === this.mesh.instanceMatrix.count) {
      const old = this.mesh;
      this.mesh = this.make(this.n * 2);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
      this.group.remove(old);
      old.dispose();
    }
    this.mesh.setMatrixAt(this.n++, m);
  }

  flush(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) this.mesh.instanceMatrix.needsUpdate = true;
    this.n = 0;
  }
}

interface Motion {
  kind: number;
  /** Distance rolled. */
  dist: number;
  /** Which way the turret points (world). */
  yaw: number;
  /** Eased tilt on slopes. */
  pitch: number;
  roll: number;
  muzzle: THREE.Vector3;
  frame: number;
  owner: number;
  /** Where it stood in the last frame. */
  base: THREE.Matrix4;
}

/** A knocked-out vehicle: burnt, turret askew, sinking into the sand after a while. */
interface Wreck {
  kind: number;
  base: THREE.Matrix4;
  yaw: number;
  age: number;
}

const WRECK_SEC = 45;
const MAX_WRECKS = 14;

/** Draws every vehicle and drone with its detailed model: wheels roll, tracks run, turrets follow the target. */
export class DetailVehicles {
  readonly group = new THREE.Group();
  private batches = new Map<string, Batch>();
  private motion = new Map<number, Motion>();
  private wrecks: Wreck[] = [];
  private frame = 0;
  private dt = 0;
  private gameDt = 0;
  private alpha = 0;
  private controlled = -1;
  private aimYaw = 0;
  private view: LodView | null = null;

  private base = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private t = new THREE.Matrix4();
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(
    private sim: Sim,
    private models: Models,
  ) {}

  begin(o: { view: LodView; dt: number; gameDt: number; alpha: number; controlled: number; aimYaw: number }): void {
    this.frame++;
    Object.assign(this, o);
  }

  private draw(part: string, lod: number, owner: number, look: DetailOptions, m: THREE.Matrix4): void {
    const key = `${part}:${lod}:${owner}${look.burnt ? 'b' : ''}`;
    let b = this.batches.get(key);
    if (!b) {
      b = new Batch(this.group, this.models.get(`v:${part}:${lod}`)!, detailMaterial({ ...look, far: lod === 1, local: true, team: TEAM_COLORS[owner] ?? 0xaaaaaa }));
      this.batches.set(key, b);
    }
    b.push(m);
  }

  /** One vehicle this frame, at its interpolated place. */
  vehicle(id: number, x: number, y: number, z: number, heading: number): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const kind = u.kind[id];
    const v = SPEC[kind] ?? 0;
    const spec = VEHICLE_SPECS[v];
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    // Lean with the ground under the wheels.
    const h = (f: number, s: number): number => map.heightAt(x + sin * f + cos * s, z + cos * f - sin * s);
    const front = h(0.8, 0);
    const back = h(-0.8, 0);
    const right = h(0, 0.55);
    const left = h(0, -0.55);
    const pitch = -Math.atan2(front - back, 1.6);
    const roll = Math.atan2(right - left, 1.1);
    let s = this.motion.get(id);
    if (!s || s.kind !== kind) {
      s = { kind, dist: 0, yaw: heading, pitch, roll, muzzle: new THREE.Vector3(), frame: 0, owner: 0, base: new THREE.Matrix4() };
      this.motion.set(id, s);
    }
    s.frame = this.frame;
    const ease = 1 - Math.exp(-8 * this.dt);
    s.pitch += (pitch - s.pitch) * ease;
    s.roll += (roll - s.roll) * ease;
    const vx = (u.x[id] - u.px[id]) * 20;
    const vz = (u.z[id] - u.pz[id]) * 20;
    s.dist += (vx * sin + vz * cos) * this.gameDt;

    // Kick from the last shot.
    const since = (this.sim.tick - u.lastShot[id] + this.alpha) * 0.05;
    const kick = since >= 0 && since < 1 ? Math.exp(-since * 7) * Math.min(1, since * 40) : 0;
    const big = v === 1 || v === 2 ? 1 : 0;
    this.p.set(x, y + ((front + back) / 2 - map.heightAt(x, z)) * 0.5, z);
    this.q.setFromEuler(this.e.set(s.pitch - kick * 0.03 * big, heading, s.roll, 'YXZ'));
    this.base.compose(this.p, this.q, this.one);
    if (v === 2) this.base.multiply(this.t.makeTranslation(0, 0, -0.07 * kick));

    s.base.copy(this.base);
    s.owner = u.owner[id];
    const lod = this.view!.scale(x, y, z) > NEAR ? 0 : 1;
    const owner = u.owner[id];
    this.draw(spec.hull, lod, owner, {}, this.base);
    if (spec.turret) {
      // Aim by hand, at the target, or straight ahead.
      const tgt = u.target[id];
      const st = u.targetStruct[id] >= 0 ? this.sim.structureById(u.targetStruct[id]) : undefined;
      let want = heading;
      if (id === this.controlled) want = this.aimYaw;
      else if (tgt >= 0 && u.alive[tgt]) want = Math.atan2(u.x[tgt] - x, u.z[tgt] - z);
      else if (st) want = Math.atan2(st.tx + st.w / 2 - x, st.tz + st.h / 2 - z);
      const d = Math.atan2(Math.sin(want - s.yaw), Math.cos(want - s.yaw));
      s.yaw += d * (1 - Math.exp(-(id === this.controlled ? 14 : 5) * this.dt));
      const { part, x: tx, y: ty, z: tz } = spec.turret;
      this.m.copy(this.base).multiply(this.t.makeRotationY(s.yaw - heading).setPosition(tx, ty, tz));
      if (kick) this.m.multiply(this.t.makeTranslation(0, 0, -kick * (big ? 0.09 : 0.02)));
      this.draw(part, lod, owner, { lift: 1 }, this.m);
      s.muzzle.copy(MUZZLE[v]).applyMatrix4(this.m);
    } else s.muzzle.copy(MUZZLE[v]).applyMatrix4(this.base);
    if (spec.tracks) {
      const ph = ((Math.floor((-s.dist / LINK) * TRACK_PHASES) % TRACK_PHASES) + TRACK_PHASES) % TRACK_PHASES;
      this.draw(`${spec.tracks}${lod ? 0 : ph}`, lod, 0, { lift: 1, dusty: 0.4 }, this.base);
    }
    for (const w of spec.wheels) {
      const a = (s.dist / w.r) % (Math.PI * 2);
      for (const side of [1, -1]) {
        this.e.set(side * a, side > 0 ? 0 : Math.PI, 0, 'YXZ');
        this.m.copy(this.base).multiply(this.t.makeRotationFromEuler(this.e).setPosition(w.x * side, w.y, w.z));
        this.draw(spec.wheel, lod, 0, { lift: 1, dusty: 0.35 }, this.m);
      }
    }
  }

  /** One drone: 0 recon, 1 strike. The matrix already has its bank and bob. */
  drone(v: number, owner: number, m: THREE.Matrix4): void {
    const e = m.elements;
    const lod = this.view!.scale(e[12], e[13], e[14]) > NEAR ? 0 : 1;
    this.draw(v ? 'strike' : 'recon', lod, owner, { lift: 2, clean: true }, m);
  }

  /** A vehicle was just destroyed: leave its wreck behind. */
  wreck(id: number): void {
    const s = this.motion.get(id);
    if (!s || s.frame < this.frame - 2) return;
    this.motion.delete(id);
    this.wrecks.push({ kind: s.kind, base: s.base.clone(), yaw: 0.5 + ((id * 7) % 5) * 0.3, age: 0 });
    if (this.wrecks.length > MAX_WRECKS) this.wrecks.shift();
  }

  private drawWrecks(): void {
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i];
      w.age += this.gameDt;
      if (w.age > WRECK_SEC + 4) {
        this.wrecks.splice(i, 1);
        continue;
      }
      const spec = VEHICLE_SPECS[SPEC[w.kind] ?? 0];
      const e = w.base.elements;
      const lod = this.view!.scale(e[12], e[13], e[14]) > NEAR ? 0 : 1;
      const look = { burnt: true };
      const at = this.t.makeTranslation(0, -0.06 - Math.max(0, w.age - WRECK_SEC) * 0.45, 0);
      const base = new THREE.Matrix4().multiplyMatrices(at, w.base);
      this.draw(spec.hull, lod, 0, look, base);
      if (spec.turret) {
        const { part, x, y, z } = spec.turret;
        this.e.set(0.07, w.yaw, 0.12, 'YXZ');
        this.m.copy(base).multiply(this.t.makeRotationFromEuler(this.e).setPosition(x + 0.06, y - 0.02, z));
        this.draw(part, lod, 0, look, this.m);
      }
      if (spec.tracks) this.draw(`${spec.tracks}0`, lod, 0, look, base);
      spec.wheels.forEach((wh, k) => {
        for (const side of [1, -1]) {
          // One wheel has come off.
          if (k === 0 && side < 0) continue;
          this.m.copy(base).multiply(this.t.makeRotationY(side > 0 ? 0 : Math.PI).setPosition(wh.x * side, wh.y - 0.03, wh.z));
          this.draw(spec.wheel, lod, 0, look, this.m);
        }
      });
    }
  }

  end(): void {
    this.drawWrecks();
    for (const b of this.batches.values()) b.flush();
    if (this.frame % 200 === 0) for (const [id, s] of this.motion) if (s.frame < this.frame) this.motion.delete(id);
  }

  /** World position of a vehicle's gun, if it was drawn in the last frame or two. */
  muzzle(id: number): THREE.Vector3 | null {
    const s = this.motion.get(id);
    return s && s.frame >= this.frame - 1 ? s.muzzle : null;
  }
}
