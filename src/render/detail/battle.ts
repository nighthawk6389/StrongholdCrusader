import * as THREE from 'three';
import type { Sim, SimEvent } from '../../sim/sim';
import { UNIT_TYPES, UnitKind } from '../../sim/unitTypes';
import { Posture } from '../../sim/units';
import { TEAM_COLORS } from '../palette';
import { IDLE_COLOR } from '../units';
import { detailMaterial } from './detailMaterial';
import { FALL_SEC, LYING } from './fallen';
import { figureFallen } from './figures';
import type { Models } from './models';
import { RUBBLES } from './nature';
import type { Fallen } from './soldiers';

type Shot = Extract<SimEvent, { type: 'shot' }>;
type Death = Extract<SimEvent, { type: 'death' }>;

const FLASHES = 48;
const CASINGS = 160;
const FALLEN = 150;
const OUT = -1000;
const HEAPS = 48;
const HEAP_SEC = 90;

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/** Flame shooting out of a barrel along +z: three crossed blades and a star facing the shooter. */
function flashGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const kind: number[] = [];
  const idx: number[] = [];
  const quad = (p: number[][], k: number): void => {
    const b = pos.length / 3;
    p.forEach((v, i) => {
      pos.push(...v);
      uv.push(i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0);
      kind.push(k);
    });
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const [x, y] = [Math.cos(a) * 0.085, Math.sin(a) * 0.085];
    quad([[-x, -y, -0.02], [x, y, -0.02], [x, y, 0.5], [-x, -y, 0.5]], 0);
  }
  quad([[-0.17, -0.17, 0.05], [0.17, -0.17, 0.05], [0.17, 0.17, 0.05], [-0.17, 0.17, 0.05]], 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('kind', new THREE.Float32BufferAttribute(kind, 1));
  g.setIndex(idx);
  return g;
}

function flashMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float kind;
      attribute float heat;
      varying vec2 vUv;
      varying float vKind;
      varying float vHeat;
      varying float vSeed;
      void main() {
        vUv = uv;
        vKind = kind;
        vHeat = heat;
        vSeed = fract(instanceMatrix[3].x * 3.7 + instanceMatrix[3].z * 5.3);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vKind;
      varying float vHeat;
      varying float vSeed;
      void main() {
        float a;
        if (vKind < 0.5) {
          // A tongue of flame: narrow at the muzzle, bulging, then torn to a point.
          float v = vUv.y;
          float w = (0.22 + 0.75 * sin(min(1.0, v * 1.35 + 0.12) * 3.14159)) * (1.0 - v * 0.45);
          w *= 0.85 + 0.25 * sin(v * 23.0 + vSeed * 40.0);
          float x = abs(vUv.x - 0.5) * 2.0;
          a = (1.0 - smoothstep(w * 0.25, w, x)) * (1.0 - smoothstep(0.5, 1.0, v));
        } else {
          vec2 q = (vUv - 0.5) * 2.0;
          float r = length(q);
          float arm = pow(abs(cos(atan(q.y, q.x) * 2.5 + vSeed * 6.0)), 3.0);
          a = (1.0 - smoothstep(0.0, 0.3 + 0.7 * arm, r)) * 0.8;
        }
        vec3 hot = mix(vec3(5.0, 1.7, 0.35), vec3(9.0, 6.0, 3.0), a);
        gl_FragColor = vec4(hot * a * vHeat, a * vHeat);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** What a fight leaves behind and throws about: muzzle flashes, brass, the fallen, and heaps of rubble. */
export class BattleDetail {
  readonly group = new THREE.Group();
  private flashes: THREE.InstancedMesh;
  private heat: THREE.InstancedBufferAttribute;
  private flashLife = new Float32Array(FLASHES).fill(OUT);
  private nextFlash = 0;

  private casings: THREE.InstancedMesh;
  private brass: { p: THREE.Vector3; v: THREE.Vector3; spin: THREE.Vector3; age: number; rest: boolean }[] = [];
  private nextCasing = 0;

  private fallen: { team: THREE.InstancedMesh; rest: THREE.InstancedMesh; gear: THREE.InstancedMesh; next: number }[] = [];
  /** Everyone lying about. `acted`: seconds a detailed soldier plays the fall for (0 = not); `state`: which matrix is in place. */
  private down: (Fallen & { slot: number; t: number; acted: number; state: 'falling' | 'still' | 'hidden'; d: number })[] = [];
  /** Plays the fall with the sculpted soldier, if he is drawn that way: seconds until he lies still, or 0. */
  act: ((unit: number, f: Fallen) => number) | null = null;

  private heaps: THREE.InstancedMesh[][];
  private rubble: { variant: number; m: THREE.Matrix4; age: number }[] = [];

  private m = new THREE.Matrix4();
  private t = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private s = new THREE.Vector3();
  private col = new THREE.Color();

  constructor(
    private sim: Sim,
    models: Models,
  ) {
    const geo = flashGeometry();
    this.heat = new THREE.InstancedBufferAttribute(new Float32Array(FLASHES), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('heat', this.heat);
    this.flashes = this.batch(geo, flashMaterial(), FLASHES, false);
    this.flashes.renderOrder = 6;
    this.casings = this.batch(new THREE.CylinderGeometry(0.007, 0.007, 0.034, 6), new THREE.MeshPhongMaterial({ color: 0xb98a35, specular: 0xffdf9a, shininess: 60 }), CASINGS, false);
    for (let i = 0; i < CASINGS; i++) this.brass.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), spin: new THREE.Vector3(), age: 1e9, rest: true });
    const cloth = detailMaterial({ local: true, far: true });
    for (let v = 0; v < LYING; v++) {
      const f = figureFallen(v);
      const team = this.batch(f.team, cloth, FALLEN / LYING, true);
      const rest = this.batch(f.rest, cloth, FALLEN / LYING, true);
      team.setColorAt(0, this.col.setRGB(1, 1, 1));
      const gear = this.batch(f.gear, cloth, FALLEN / LYING, true);
      for (const im of [team, rest, gear]) im.count = 0;
      this.fallen.push({ team, rest, gear, next: 0 });
    }
    this.heaps = Array.from({ length: RUBBLES }, (_, i) => [this.batch(models.get(`rubble${i}:0`)!, detailMaterial({ local: true }), HEAPS, true), this.batch(models.get(`rubble${i}:1`)!, detailMaterial({ local: true, far: true }), HEAPS, true)]);
    for (const h of this.heaps.flat()) h.count = 0;
  }

  private batch(g: THREE.BufferGeometry, mat: THREE.Material, n: number, solid: boolean): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(g, mat, n);
    for (let i = 0; i < n; i++) im.setMatrixAt(i, ZERO);
    im.frustumCulled = false;
    im.castShadow = im.receiveShadow = solid;
    this.group.add(im);
    return im;
  }

  /** Flash at the muzzle; brass flies when you're close enough to see it. */
  shot(e: Shot, eye: THREE.Vector3): void {
    const from = this.a.set(e.fromX, e.fromY, e.fromZ);
    const dir = this.b.set(e.toX - e.fromX, e.toY - e.fromY, e.toZ - e.fromZ).normalize();
    const kind = e.unit >= 0 ? this.sim.units.kind[e.unit] : -1;
    const type = kind >= 0 ? UNIT_TYPES[kind] : null;
    const i = this.nextFlash++ % FLASHES;
    const big = type?.silenced ? 0.35 : type?.fly ? 0.8 : type?.vehicle || kind < 0 ? 1.7 : kind === UnitKind.Gunner ? 1.35 : 1;
    this.q.setFromUnitVectors(this.s.set(0, 0, 1), dir);
    this.m.compose(from, this.q, this.s.setScalar(big * rand(0.8, 1.25))).multiply(this.t.makeRotationZ(Math.random() * 6));
    this.flashes.setMatrixAt(i, this.m);
    this.flashes.instanceMatrix.needsUpdate = true;
    this.flashLife[i] = 0.05;
    if (type?.fly || type?.silenced || from.distanceTo(eye) > 24) return;
    const c = this.brass[this.nextCasing++ % CASINGS];
    // Out of the right side of the gun, a little back from the muzzle.
    const right = this.s.set(-dir.z, 0, dir.x).normalize();
    c.p.copy(from).addScaledVector(dir, -0.42).addScaledVector(right, 0.04);
    c.v.copy(right).multiplyScalar(rand(0.7, 1.3)).addScaledVector(dir, rand(-0.3, 0.1));
    c.v.y += rand(0.7, 1.3);
    c.spin.set(rand(-22, 22), rand(-22, 22), rand(-22, 22));
    c.age = 0;
    c.rest = false;
  }

  /** A soldier goes down where he stood: on his face, on his back or on his side. */
  fall(e: Death): void {
    const u = this.sim.units;
    const h = Math.abs(Math.floor(e.x * 7 + e.z * 13 + e.unit));
    // Someone lying down stays on his face, and nobody running forward lands on his back.
    const run = Math.hypot(u.x[e.unit] - u.px[e.unit], u.z[e.unit] - u.pz[e.unit]) * 20 > 1.2;
    const variant = u.posture[e.unit] === Posture.Prone ? 0 : run ? [0, 0, 2][h % 3] : h % LYING;
    const f = this.fallen[variant];
    const slot = f.next++ % (FALLEN / LYING);
    f.team.setColorAt(slot, this.col.setHex(e.kind === UnitKind.Civilian ? IDLE_COLOR : (TEAM_COLORS[e.owner] ?? 0xffffff)).multiplyScalar(0.8));
    if (f.team.instanceColor) f.team.instanceColor.needsUpdate = true;
    this.down = this.down.filter((o) => o.variant !== variant || o.slot !== slot);
    const d = { variant, slot, x: e.x, y: e.y, z: e.z, yaw: u.heading[e.unit] ?? 0, owner: e.owner, kind: e.kind, pick: Math.floor(h / LYING), t: 0, acted: 0, state: 'falling' as const, d: 0 };
    d.acted = this.act?.(e.unit, d) ?? 0;
    this.down.push(d);
    if (d.acted) this.put(variant, slot, ZERO, false);
  }

  private put(variant: number, slot: number, m: THREE.Matrix4, armed: boolean): void {
    const { team, rest, gear, next } = this.fallen[variant];
    for (const im of [team, rest, gear]) {
      im.count = Math.min(next, FALLEN / LYING);
      im.setMatrixAt(slot, im === gear && !armed ? ZERO : m);
      im.instanceMatrix.needsUpdate = true;
    }
  }

  private lay(gameDt: number, eye: THREE.Vector3, laid: ((f: Fallen, was: boolean) => boolean) | null): void {
    for (const f of this.down) f.d = Math.hypot(f.x - eye.x, f.z - eye.z);
    if (laid) this.down.sort((a, b) => a.d - b.d);
    for (const f of this.down) {
      f.t += gameDt;
      const u = Math.min(1, f.t / (f.acted || FALL_SEC));
      if (f.acted && u < 1) continue;
      if (u >= 1 && laid?.(f, f.state === 'hidden')) {
        if (f.state !== 'hidden') this.put(f.variant, f.slot, ZERO, false);
        f.state = 'hidden';
        continue;
      }
      if (f.state === 'still') continue;
      // Slow to start, then the ground arrives all at once, with a small bounce.
      const down = u < 0.86 ? Math.pow(u / 0.86, 2.2) : 1 - 0.05 * Math.sin(((u - 0.86) / 0.14) * Math.PI);
      // The model's head points along +z: the way he faced when on his face, the other way when on his back.
      this.m.compose(this.a.set(f.x, f.y, f.z), this.q.setFromAxisAngle(this.b.set(0, 1, 0), f.yaw + (f.variant === 1 ? Math.PI : 0)), this.s.setScalar(f.kind === UnitKind.Commander ? 1.15 : 1));
      this.m.multiply(this.t.makeTranslation(0, 0, -0.15 * down));
      this.m.multiply(this.t.makeRotationX((down - 1) * (Math.PI / 2)));
      this.m.multiply(this.t.makeTranslation(0, 0, 0.45));
      this.put(f.variant, f.slot, this.m, f.kind !== UnitKind.Civilian);
      if (u >= 1) f.state = 'still';
    }
  }

  /** A building came down: leave a heap that slowly sinks into the sand. */
  heap(x: number, z: number, w: number, h: number): void {
    const y = this.sim.map.heightAt(x, z);
    const size = w * h === 1 ? 0.62 : 0.5 * Math.max(w, h);
    this.e.set(0, Math.random() * 6, 0);
    this.m.compose(this.a.set(x, y, z), this.q.setFromEuler(this.e), this.s.set(size, 0.55 + size * 0.45, size));
    this.rubble.push({ variant: Math.floor(Math.random() * RUBBLES), m: this.m.clone(), age: 0 });
    if (this.rubble.length > HEAPS) this.rubble.shift();
  }

  /** `dt`: real time, for flashes; `gameDt`: stops while the game is paused. `laid`: draws someone lying still with the sculpted model, if they're big enough on screen. */
  update(dt: number, gameDt: number, near: (x: number, y: number, z: number) => boolean, eye: THREE.Vector3, laid: ((f: Fallen, was: boolean) => boolean) | null): void {
    for (let i = 0; i < FLASHES; i++) {
      const life = this.flashLife[i];
      if (life === OUT) continue;
      // Every flash is seen for at least one frame, however slow the frames are.
      this.heat.setX(i, Math.max(0, Math.min(1, life / 0.035)));
      this.heat.needsUpdate = true;
      this.flashLife[i] = life > 0 ? life - dt : OUT;
      if (life > 0) continue;
      this.flashes.setMatrixAt(i, ZERO);
      this.flashes.instanceMatrix.needsUpdate = true;
    }

    let moved = false;
    this.brass.forEach((c, i) => {
      if (c.rest && c.age < 20) {
        c.age += gameDt;
        if (c.age >= 20) {
          this.casings.setMatrixAt(i, ZERO);
          moved = true;
        }
      }
      if (c.rest || gameDt <= 0) return;
      moved = true;
      c.age += gameDt;
      c.v.y -= 5.5 * gameDt;
      c.p.addScaledVector(c.v, gameDt);
      const g = this.sim.map.heightAt(c.p.x, c.p.z) + 0.008;
      if (c.p.y < g) {
        c.p.y = g;
        c.v.set(c.v.x * 0.45, Math.abs(c.v.y) * 0.35, c.v.z * 0.45);
        c.spin.multiplyScalar(0.5);
        if (c.v.y < 0.18) c.rest = true;
      }
      this.e.set(c.rest ? Math.PI / 2 : c.spin.x * c.age, c.spin.y * c.age, c.rest ? 0 : c.spin.z * c.age, 'YXZ');
      this.casings.setMatrixAt(i, this.m.compose(c.p, this.q.setFromEuler(this.e), this.s.set(1, 1, 1)));
    });
    if (moved) this.casings.instanceMatrix.needsUpdate = true;

    this.lay(gameDt, eye, laid);

    if (this.rubble.length || this.heaps.some((h) => h.some((m) => m.count))) {
      for (const m of this.heaps.flat()) m.count = 0;
      for (let k = this.rubble.length - 1; k >= 0; k--) {
        const r = this.rubble[k];
        r.age += gameDt;
        if (r.age > HEAP_SEC + 8) {
          this.rubble.splice(k, 1);
          continue;
        }
        const e = r.m.elements;
        // Rises out of the dust as the building comes down.
        const up = Math.min(1, r.age / 0.7);
        this.m.copy(r.m);
        this.m.elements[13] += (up - 1) * 0.5 - Math.max(0, r.age - HEAP_SEC) * 0.09;
        const im = this.heaps[r.variant][near(e[12], e[13], e[14]) ? 0 : 1];
        im.setMatrixAt(im.count++, this.m);
        im.instanceMatrix.needsUpdate = true;
      }
      for (const m of this.heaps.flat()) m.visible = m.count > 0;
    }
  }
}
