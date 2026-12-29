import * as THREE from 'three';
import { Tile } from '../../sim/map';
import type { Sim } from '../../sim/sim';
import { UNIT_TYPES } from '../../sim/unitTypes';
import { buildStone } from './fortModel';
import { noise3 } from './sdf';
import { glowing } from '../rich/look';

const STONE_RANGE = 15;
const GRASS_RANGE = 26;
const MAX_PEBBLES = 3200;
const MAX_STONES = 260;
const MAX_TUFTS = 380;
const MAX_TWIGS = 80;
const MAX_TRACKS = 1800;

function hash(x: number, z: number, k: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(k, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A clump of dry grass: thin curved blades fanning out from one root. */
function tuft(blades: number, spread: number, seed: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const SEG = 3;
  for (let b = 0; b < blades; b++) {
    const a = hash(b, seed, 1) * Math.PI * 2;
    const out = hash(b, seed, 2);
    const len = 0.07 + 0.15 * hash(b, seed, 3) * (1.15 - out * 0.5);
    const lean = (0.15 + out * 0.95) * spread;
    const w = 0.0016 + 0.0016 * hash(b, seed, 4);
    const tone = 0.72 + 0.5 * hash(b, seed, 5);
    const green = hash(b, seed, 6) > 0.72 ? 1 : 0;
    const rx = Math.cos(a) * 0.03 * out;
    const rz = Math.sin(a) * 0.03 * out;
    const base = pos.length / 3;
    let x = rx;
    let y = -0.01;
    let z = rz;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG;
      const ang = lean * (0.35 + 1.1 * t);
      const ww = w * (1 - t * 0.92);
      const sx = -Math.sin(a) * ww;
      const sz = Math.cos(a) * ww;
      pos.push(x - sx, y, z - sz, x + sx, y, z + sz);
      // Shade like the ground they stand on, leaning a little toward their own side.
      const nx = Math.cos(a) * 0.45;
      const nz = Math.sin(a) * 0.45;
      const l = Math.hypot(nx, 1, nz);
      nor.push(nx / l, 1 / l, nz / l, nx / l, 1 / l, nz / l);
      const k = tone * (0.4 + 0.75 * t);
      const c = green ? [0.46 * k, 0.42 * k, 0.17 * k] : [0.74 * k, 0.55 * k, 0.27 * k];
      col.push(...c, ...c);
      x += (Math.cos(a) * Math.sin(ang) * len) / SEG;
      z += (Math.sin(a) * Math.sin(ang) * len) / SEG;
      y += (Math.cos(ang) * len) / SEG;
    }
    for (let s = 0; s < SEG; s++) {
      const i = base + s * 2;
      idx.push(i, i + 1, i + 3, i, i + 3, i + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** A low desert shrub: woody stems branching out from the root, with small leathery leaves. */
function shrub(): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const tri = (pts: number[][], n: number[], c: number[]): void => {
    const b = pos.length / 3;
    for (const p of pts) {
      pos.push(...p);
      nor.push(...n);
      col.push(...c);
    }
    for (let i = 2; i < pts.length; i++) idx.push(b, b + i - 1, b + i);
  };
  for (let b = 0; b < 30; b++) {
    const a = hash(b, 5, 1) * Math.PI * 2;
    const lean = 0.25 + 1.05 * hash(b, 5, 2);
    const len = 0.24 + 0.2 * hash(b, 5, 3);
    let x = 0;
    let y = -0.02;
    let z = 0;
    const SEG = 5;
    for (let s = 0; s < SEG; s++) {
      const t = (s + 1) / SEG;
      const ang = lean * (0.55 + 0.6 * t) + (hash(b, s, 4) - 0.5) * 0.5;
      const aa = a + (hash(b, s, 5) - 0.5) * 0.9;
      const nx = x + (Math.cos(aa) * Math.sin(ang) * len) / SEG;
      const nz = z + (Math.sin(aa) * Math.sin(ang) * len) / SEG;
      const ny = y + (Math.cos(ang) * len) / SEG;
      const w = 0.0045 * (1.25 - t);
      const px = -Math.sin(a) * w;
      const pz = Math.cos(a) * w;
      const k = 0.55 + 0.4 * t;
      tri([[x - px, y, z - pz], [x + px, y, z + pz], [nx + px, ny, nz + pz], [nx - px, ny, nz - pz]], [0, 1, 0], [0.34 * k, 0.25 * k, 0.16 * k]);
      x = nx;
      y = ny;
      z = nz;
      if (s < 1) continue;
      for (let l = 0; l < 4; l++) {
        const la = hash(b * 7 + s, l, 6) * Math.PI * 2;
        const up = hash(b * 7 + s, l, 7) * 1.3 - 0.25;
        const L = 0.018 + 0.016 * hash(b * 7 + s, l, 8);
        const dx = Math.cos(la) * Math.cos(up) * L;
        const dz = Math.sin(la) * Math.cos(up) * L;
        const dy = Math.sin(up) * L;
        const sx = -Math.sin(la) * L * 0.34;
        const sz = Math.cos(la) * L * 0.34;
        const r = Math.hypot(x, 0.16, z);
        const tone = (0.6 + 0.5 * hash(b, s * 5 + l, 9)) * (0.55 + 1.6 * y);
        tri(
          [[x, y, z], [x + dx * 0.55 + sx, y + dy * 0.55, z + dz * 0.55 + sz], [x + dx, y + dy, z + dz], [x + dx * 0.55 - sx, y + dy * 0.55, z + dz * 0.55 - sz]],
          [(x / r) * 0.6, 0.8, (z / r) * 0.6],
          [0.5 * tone, 0.47 * tone, 0.24 * tone],
        );
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

function twig(): THREE.BufferGeometry {
  const c = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.1, 0.004, 0),
    new THREE.Vector3(-0.03, 0.012, 0.014),
    new THREE.Vector3(0.04, 0.006, -0.006),
    new THREE.Vector3(0.11, 0.013, 0.012),
  ]);
  const g = new THREE.TubeGeometry(c, 10, 0.0035, 5);
  g.deleteAttribute('uv');
  return g;
}

/**
 * What lies on open sand when you stand on it: pebbles, stones, twigs and dry grass scattered around
 * the camera (always the same ones in the same place), and the prints and tyre tracks units leave.
 */
export class GroundDetail {
  readonly group = new THREE.Group();
  private pebbles: THREE.InstancedMesh[];
  private stones: THREE.InstancedMesh[];
  private tufts: THREE.InstancedMesh[];
  private twigs: THREE.InstancedMesh;
  private shrubs: THREE.InstancedMesh;
  private tracks: THREE.InstancedMesh;
  private trackAt = new Float32Array(MAX_TRACKS);
  private trackN = 0;
  private lastX: Float32Array;
  private lastZ: Float32Array;
  private odd: Uint8Array;
  private trackTick = 0;
  private at = new THREE.Vector3(1e9, 0, 0);
  private sig = -1;
  private wind = { value: 0 };
  private now = { value: 0 };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private n = new THREE.Vector3();
  private col = new THREE.Color();
  private readonly up = new THREE.Vector3(0, 1, 0);

  /** `scrub` = the plain bushes of the overview; real shrubs take their places up close. */
  constructor(
    private sim: Sim,
    private scrub: THREE.InstancedMesh,
  ) {
    const stoneMat = glowing(new THREE.MeshLambertMaterial({ color: 0xffffff }), 'pebbles');
    const inst = (g: THREE.BufferGeometry, mat: THREE.Material, n: number, shadow: boolean): THREE.InstancedMesh => {
      const im = new THREE.InstancedMesh(g, mat, n);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = shadow;
      im.receiveShadow = true;
      this.group.add(im);
      return im;
    };
    this.pebbles = [0, 1].map((v) => inst(buildStone(v, 0), stoneMat, MAX_PEBBLES / 2, false));
    this.stones = [2, 3].map((v) => inst(buildStone(v, 2), stoneMat, MAX_STONES / 2, true));
    const grassMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWind = this.wind;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uWind;')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
float gw = instanceMatrix[3].x * 0.9 + instanceMatrix[3].z * 0.7;
float bend = max(position.y, 0.0) * (sin(uWind * 2.1 + gw) * 0.5 + sin(uWind * 5.3 + gw * 2.3 + position.x * 30.0) * 0.2 + 0.35);
transformed.x += bend * 0.32;
transformed.z += bend * 0.16;`,
        );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        // Both faces of a blade share one normal, so clumps shade softly instead of flickering.
        '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
      );
    };
    glowing(grassMat, 'dry-grass');
    this.tufts = [tuft(46, 0.8, 3), tuft(30, 1.15, 8), tuft(110, 1.05, 15)].map((g) => inst(g, grassMat, MAX_TUFTS, true));
    this.shrubs = inst(shrub(), grassMat, Math.max(1, scrub.count), true);
    this.twigs = inst(twig(), glowing(new THREE.MeshLambertMaterial({ color: 0x8a6f4e }), 'pebbles'), MAX_TWIGS, true);

    const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const born = new THREE.InstancedBufferAttribute(this.trackAt, 1);
    born.setUsage(THREE.DynamicDrawUsage);
    quad.setAttribute('born', born);
    // Too small for ambient occlusion to notice; skipping them there saves a whole pass.
    for (const im of [...this.pebbles, ...this.tufts, this.twigs, this.shrubs]) im.userData.noAO = true;
    this.tracks = new THREE.InstancedMesh(quad, this.trackMaterial(), MAX_TRACKS);
    this.tracks.count = 0;
    this.tracks.frustumCulled = false;
    this.tracks.receiveShadow = true;
    this.tracks.renderOrder = 1;
    for (let i = 0; i < MAX_TRACKS; i++) this.tracks.setColorAt(i, this.col.setRGB(0, 0, 0));
    this.group.add(this.tracks);
    this.group.visible = false;

    const cap = sim.units.x.length;
    this.lastX = new Float32Array(cap).fill(-1e6);
    this.lastZ = new Float32Array(cap);
    this.odd = new Uint8Array(cap);
  }

  /** Boot prints and tyre marks: pressed-in shapes shaded by their own slopes. Instance colour r = 1 for tyres. */
  private trackMaterial(): THREE.Material {
    const mat = new THREE.MeshLambertMaterial({ color: 0x6b5232, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uNow = this.now;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float born;\nuniform float uNow;\nvarying vec2 vTr;\nvarying float vAge;\nvarying float vTyre;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTr = position.xz;\nvAge = clamp((uNow - born) / 240.0, 0.0, 1.0);\nvTyre = instanceColor.r;')
        .replace('#include <color_vertex>', '');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
varying vec2 vTr;
varying float vAge;
varying float vTyre;
/** Depth of the print, 0..1. x across, y along (toe positive). */
float bootDepth(vec2 p) {
  vec2 q = p * vec2(1.0, 1.0);
  float ball = length((q - vec2(0.0, 0.16)) / vec2(0.29, 0.29));
  float heel = length((q - vec2(0.0, -0.29)) / vec2(0.23, 0.17));
  float arch = max(abs(q.x) / 0.17, abs(q.y + 0.06) / 0.2);
  float d = min(min(ball, heel), max(arch, 0.0) + 0.12);
  float s = 1.0 - smoothstep(0.78, 1.06, d);
  float lug = smoothstep(-0.2, 0.5, sin(q.y * 62.0 + abs(q.x) * 26.0));
  return s * (0.62 + 0.38 * lug);
}
float tyreDepth(vec2 p) {
  float s = 1.0 - smoothstep(0.32, 0.46, abs(p.x));
  float lug = smoothstep(-0.3, 0.4, sin((p.y + abs(p.x) * 0.55) * 25.13));
  return s * (0.45 + 0.55 * lug);
}
float trackDepth(vec2 p) { return vTyre > 0.5 ? tyreDepth(p) : bootDepth(p); }`,
        )
        .replace('#include <color_fragment>', '')
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
float td = trackDepth(vTr);
vec2 tg = vec2(trackDepth(vTr + vec2(0.012, 0.0)) - td, trackDepth(vTr + vec2(0.0, 0.012)) - td) / 0.012;
// Slope of the pressed edge, in the ground's plane.
vec3 tx = normalize(dFdx(vViewPosition) * dFdy(vTr.y) - dFdy(vViewPosition) * dFdx(vTr.y));
vec3 tz = normalize(dFdy(vViewPosition) * dFdx(vTr.x) - dFdx(vViewPosition) * dFdy(vTr.x));
float ts = sign(dFdx(vTr.x) * dFdy(vTr.y) - dFdy(vTr.x) * dFdx(vTr.y));
normal = normalize(normal - (tx * tg.x + tz * tg.y) * ts * 0.2);
float edge = clamp(length(tg) * 0.09, 0.0, 1.0);
diffuseColor.a = clamp(td * 0.8 + edge * 0.55, 0.0, 0.95) * (1.0 - vAge) * (vTyre > 0.5 ? 0.7 : 1.0);
diffuseColor.rgb = mix(vec3(0.5, 0.375, 0.215), diffuseColor.rgb, td * 0.75);
if (diffuseColor.a < 0.01) discard;`,
        );
    };
    return glowing(mat, 'tracks');
  }

  private addTrack(x: number, z: number, heading: number, w: number, l: number, tyre: boolean): void {
    const map = this.sim.map;
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (!map.inBounds(tx, tz) || map.tileAt(tx, tz) !== Tile.Sand) return;
    const i = this.trackN++ % MAX_TRACKS;
    this.normal(x, z);
    this.q.setFromUnitVectors(this.up, this.n).multiply(this.q2.setFromAxisAngle(this.up, heading));
    this.p.set(x, map.heightAt(x, z) + 0.006, z);
    this.m.compose(this.p, this.q, this.s.set(w, 1, l));
    this.tracks.setMatrixAt(i, this.m);
    this.tracks.setColorAt(i, this.col.setRGB(tyre ? 1 : 0, 0, 0));
    this.trackAt[i] = this.now.value;
    this.tracks.count = Math.min(this.trackN, MAX_TRACKS);
    this.tracks.instanceMatrix.needsUpdate = true;
    if (this.tracks.instanceColor) this.tracks.instanceColor.needsUpdate = true;
    this.tracks.geometry.getAttribute('born').needsUpdate = true;
  }

  private normal(x: number, z: number): void {
    const map = this.sim.map;
    const e = 0.15;
    this.n.set(map.heightAt(x - e, z) - map.heightAt(x + e, z), 2 * e, map.heightAt(x, z - e) - map.heightAt(x, z + e)).normalize();
  }

  /** A detailed soldier's boot came down here. */
  step(x: number, z: number, heading: number, left: boolean): void {
    this.addTrack(x, z, heading + (left ? 0.12 : -0.12), 0.1, 0.215, false);
  }

  /**
   * Prints and tyre marks for everyone else, all match long, so the ground already tells a story when
   * you take control. `skip` = units whose boots report their own steps.
   */
  trackUnits(gameDt: number, visible: (id: number) => boolean, skip: (id: number) => boolean): void {
    this.now.value += gameDt;
    if (this.sim.tick === this.trackTick) return;
    this.trackTick = this.sim.tick;
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.layer[i] !== 0) continue;
      const t = UNIT_TYPES[u.kind[i]];
      if (t.fly) continue;
      const dx = u.x[i] - this.lastX[i];
      const dz = u.z[i] - this.lastZ[i];
      const d = Math.hypot(dx, dz);
      const step = t.vehicle ? 0.42 : 0.46;
      if (d < step) continue;
      this.lastX[i] = u.x[i];
      this.lastZ[i] = u.z[i];
      if (d > 2 || !visible(i) || skip(i)) continue;
      const h = Math.atan2(dx, dz);
      const cs = Math.cos(h);
      const sn = Math.sin(h);
      if (t.vehicle) {
        for (const side of [-0.42, 0.42]) this.addTrack(u.x[i] + cs * side - sn * 0.3, u.z[i] - sn * side - cs * 0.3, h, 0.26, 0.46, true);
      } else {
        const side = this.odd[i] ? 0.055 : -0.055;
        this.odd[i] ^= 1;
        this.step(u.x[i] + cs * side, u.z[i] - sn * side, h, side > 0);
      }
    }
  }

  hide(): void {
    this.group.visible = false;
    this.scrub.visible = true;
  }

  update(camera: THREE.Vector3, gameDt: number): void {
    this.group.visible = true;
    this.scrub.visible = false;
    this.wind.value += gameDt;
    const count = this.sim.structures.length;
    if (count === this.sig && Math.hypot(camera.x - this.at.x, camera.z - this.at.z) < 1.5) return;
    this.sig = count;
    this.at.copy(camera);
    this.scatter(camera.x, camera.z);
  }

  private scatter(cx: number, cz: number): void {
    const map = this.sim.map;
    const seed = map.seed;
    const pn = [0, 0];
    const sn = [0, 0];
    const tn = [0, 0, 0];
    let wn = 0;
    const R = GRASS_RANGE;
    const put = (im: THREE.InstancedMesh, i: number, x: number, z: number, sink: number, sx: number, sy: number, sz: number): void => {
      this.p.set(x, map.heightAt(x, z) - sink, z);
      this.m.compose(this.p, this.q, this.s.set(sx, sy, sz));
      im.setMatrixAt(i, this.m);
    };
    for (let tz = Math.floor(cz - R); tz <= cz + R; tz++) {
      for (let tx = Math.floor(cx - R); tx <= cx + R; tx++) {
        if (!map.inBounds(tx, tz)) continue;
        const i = map.idx(tx, tz);
        const tile = map.tiles[i];
        if ((tile !== Tile.Sand && tile !== Tile.Fertile) || map.blocked[i]) continue;
        const d = Math.hypot(tx + 0.5 - cx, tz + 0.5 - cz);
        if (d > R) continue;
        const patch = noise3(tx * 0.23 + 5, seed % 97, tz * 0.23 + 9);
        const stony = noise3(tx * 0.31 + 40, seed % 89, tz * 0.31 + 3);
        if (d < STONE_RANGE) {
          // Things shrink into the sand toward the edge of the circle instead of popping in.
          const fade = Math.min(1, (STONE_RANGE - d) / 4);
          const n = Math.floor(2 + 16 * stony * stony);
          for (let k = 0; k < n; k++) {
            const a = hash(tx, tz, 100 + k * 7);
            const v = k & 1;
            if (pn[v] >= MAX_PEBBLES / 2) break;
            const size = (0.007 + 0.017 * a * a * a + 0.004 * stony) * fade;
            this.q.setFromEuler(this.e.set(a * 7, a * 40, a * 3));
            put(this.pebbles[v], pn[v], tx + hash(tx, tz, 101 + k * 7), tz + hash(tx, tz, 102 + k * 7), size * 0.25, size * 1.2, size, size);
            this.pebbles[v].setColorAt(pn[v]++, this.stoneColor(hash(tx, tz, 103 + k * 7)));
          }
          if (hash(tx, tz, 1) < 0.14 + 0.5 * stony * stony) {
            const a = hash(tx, tz, 2);
            const v = a > 0.5 ? 1 : 0;
            if (sn[v] < MAX_STONES / 2) {
              const size = (0.03 + 0.085 * a * a) * fade;
              this.q.setFromEuler(this.e.set((a - 0.5) * 0.6, a * 50, (a - 0.5) * 0.4));
              put(this.stones[v], sn[v], tx + hash(tx, tz, 3), tz + hash(tx, tz, 4), size * 0.28, size * 1.15, size, size);
              this.stones[v].setColorAt(sn[v]++, this.stoneColor(hash(tx, tz, 5)));
            }
          }
          if (wn < MAX_TWIGS && hash(tx, tz, 6) < 0.06) {
            const a = hash(tx, tz, 7);
            this.q.setFromEuler(this.e.set(0, a * 30, 0));
            put(this.twigs, wn++, tx + hash(tx, tz, 8), tz + hash(tx, tz, 9), 0, (0.6 + a) * fade, fade, 0.6 + a);
          }
        }
        // Grass grows in patches.
        const want = patch > 0.55 ? (patch - 0.55) * 4.6 : 0.07;
        const fade = Math.min(1, (R - d) / 5);
        for (let k = 0; k < 2; k++) {
          const a = hash(tx, tz, 20 + k * 5);
          if (a > want) continue;
          const b = hash(tx, tz, 21 + k * 5);
          const v = b > 0.93 ? 2 : b > 0.5 ? 1 : 0;
          if (tn[v] >= MAX_TUFTS) continue;
          const size = (0.55 + 0.75 * hash(tx, tz, 22 + k * 5)) * (v === 2 ? 1.35 : 1) * fade;
          this.q.setFromAxisAngle(this.up, b * 60);
          put(this.tufts[v], tn[v], tx + hash(tx, tz, 23 + k * 5), tz + hash(tx, tz, 24 + k * 5), 0, size, size, size);
          this.tufts[v].setColorAt(tn[v]++, this.col.setScalar(0.85 + 0.35 * a));
        }
      }
    }
    const done = (im: THREE.InstancedMesh, n: number): void => {
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    };
    this.pebbles.forEach((im, i) => done(im, pn[i]));
    this.stones.forEach((im, i) => done(im, sn[i]));
    this.tufts.forEach((im, i) => done(im, tn[i]));
    done(this.twigs, wn);
    let bushes = 0;
    for (let i = 0; i < this.scrub.count; i++) {
      this.scrub.getMatrixAt(i, this.m);
      const x = this.m.elements[12];
      const z = this.m.elements[14];
      if (Math.hypot(x - cx, z - cz) > 38) continue;
      const a = hash(Math.floor(x), Math.floor(z), 60);
      this.q.setFromAxisAngle(this.up, a * 40);
      const size = 0.8 + 0.7 * a;
      put(this.shrubs, bushes, x, z, 0.01, size, size * (0.85 + 0.3 * a), size);
      this.shrubs.setColorAt(bushes++, this.col.setScalar(0.8 + 0.4 * a));
    }
    done(this.shrubs, bushes);
  }

  private stoneColor(h: number): THREE.Color {
    // Mostly sandstone, some grey, a few dark ones.
    if (h > 0.88) return this.col.setRGB(0.13, 0.1, 0.08);
    if (h > 0.66) return this.col.setRGB(0.4 + h * 0.1, 0.33 + h * 0.08, 0.24 + h * 0.06);
    return this.col.setRGB(0.42 + h * 0.3, 0.29 + h * 0.22, 0.16 + h * 0.15);
  }
}
