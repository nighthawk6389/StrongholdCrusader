import * as THREE from 'three';
import { Tile, type GameMap } from '../../sim/map';
import type { Sim } from '../../sim/sim';
import { NOISE_LOOKUP, noiseUniform } from '../noise';
import { SIGHT, SIGHT_PARS } from '../detail/detailMaterial';
import { glowing } from './look';

type P = { x: number; z: number };

const isRoad = (map: GameMap, x: number, z: number): boolean => {
  const [tx, tz] = [Math.floor(x), Math.floor(z)];
  return map.inBounds(tx, tz) && map.tiles[map.idx(tx, tz)] === Tile.Road;
};

/** Share of road round a point. */
function roadAt(map: GameMap, x: number, z: number): number {
  let n = 0;
  for (let i = 0; i < 9; i++) if (isRoad(map, x + ((i % 3) - 1) * 1.1, z + (Math.floor(i / 3) - 1) * 1.1)) n++;
  return n / 9;
}

/** The middle of the road next to a point, looking across it, and how wide it is there. */
function centre(map: GameMap, p: P, dir: number): P & { wide: number } {
  const [ax, az] = [-Math.sin(dir), Math.cos(dir)];
  let sum = 0;
  let n = 0;
  for (let d = -3; d <= 3; d += 0.25) {
    if (!isRoad(map, p.x + ax * d, p.z + az * d)) continue;
    sum += d;
    n++;
  }
  const d = n ? sum / n : 0;
  return { x: p.x + ax * d, z: p.z + az * d, wide: n * 0.25 };
}

/** Where wheels go from here: on in the same direction, but keeping to a road where there is one. With `road` only as far as that goes. */
export function follow(map: GameMap, from: P, dir: number, far: number, road = false): P[] {
  const out: P[] = [{ ...from }];
  let { x, z } = from;
  for (let gone = 0; gone < far; gone += 1.5) {
    let best = -1;
    let turn = 0;
    for (let k = -3; k <= 3; k++) {
      const a = dir + k * 0.16;
      const s = roadAt(map, x + Math.cos(a) * 2.4, z + Math.sin(a) * 2.4) + roadAt(map, x + Math.cos(a) * 4, z + Math.sin(a) * 4) - Math.abs(k) * 0.05;
      if (s > best) {
        best = s;
        turn = k * 0.16;
      }
    }
    if (road && best < 0.3) break;
    dir += turn;
    let p: P = { x: x + Math.cos(dir) * 1.5, z: z + Math.sin(dir) * 1.5 };
    if (road) p = centre(map, p, dir);
    if (!map.isWalkableTile(Math.floor(p.x), Math.floor(p.z))) break;
    x = p.x;
    z = p.z;
    out.push(p);
  }
  return out;
}

/** The middle lines of a map's roads. */
export function roadLines(map: GameMap): P[][] {
  const lines: P[][] = [];
  const done = new Uint8Array(map.width * map.height);
  const cover = (p: P): void => {
    for (let dz = -4; dz <= 4; dz++) for (let dx = -4; dx <= 4; dx++) if (map.inBounds(Math.floor(p.x) + dx, Math.floor(p.z) + dz)) done[map.idx(Math.floor(p.x) + dx, Math.floor(p.z) + dz)] = 1;
  };
  for (let z = 0; z < map.height; z++) {
    for (let x = 0; x < map.width; x++) {
      if (done[map.idx(x, z)] || !isRoad(map, x, z)) continue;
      // Which way it runs here: the direction with most road both ways.
      let dir = 0;
      let most = -1;
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 12;
        let n = 0;
        for (let d = -7; d <= 7; d++) if (isRoad(map, x + 0.5 + Math.cos(a) * d, z + 0.5 + Math.sin(a) * d)) n++;
        if (n > most) {
          most = n;
          dir = a;
        }
      }
      const at = centre(map, { x: x + 0.5, z: z + 0.5 }, dir);
      const line = [...follow(map, at, dir + Math.PI, 400, true).slice(1).reverse(), ...follow(map, at, dir, 400, true)];
      done[map.idx(x, z)] = 1;
      for (const p of line) cover(p);
      if (line.length > 6) lines.push(line);
    }
  }
  return lines;
}

const PARS = /* glsl */ `
varying vec4 vRut;
varying vec2 vAt;
varying vec3 vAcross;
uniform sampler2D tWear;
uniform vec2 uWearSize;
uniform float uPaved;
vec2 rTilt = vec2(0.0);
${NOISE_LOOKUP}
${SIGHT_PARS}
float rFbm(vec2 p) { return lookNoise(p) * 0.5 + lookNoise(p * 2.03 + 7.0) * 0.3 + lookNoise(p * 4.1 + 3.0) * 0.2; }
/** Two wheels: how deep the ground is pressed at a distance from the middle of the track. */
float wheels(float x) { return 1.0 - smoothstep(0.1, 0.25, abs(abs(x) - 0.4)); }
float lipOf(float x) { float a = abs(abs(x) - 0.4); return smoothstep(0.17, 0.26, a) * (1.0 - smoothstep(0.26, 0.4, a)); }
`;

const COLOR = /* glsl */ `#include <color_fragment>
{
  vec3 c;
  float alpha;
  float x = vRut.x;
  float along = vRut.y;
  float px = max(fwidth(x), fwidth(along));
  float mid = rFbm(vAt * 0.9);
  float fine = rFbm(vAt * 6.0);
  if (vRut.w > 2.5) {
    // Spilt oil, soaked in.
    float r = length(vec2(x, along));
    alpha = 1.0 - smoothstep(0.35, 0.95, r + (lookNoise(vAt * 2.1) - 0.5) * 1.1 + (fine - 0.5) * 0.4);
    c = mix(vec3(0.075, 0.062, 0.05), vec3(0.2, 0.155, 0.11), smoothstep(0.3, 0.8, r));
    alpha *= 0.82;
  } else if (vRut.w > 0.5) {
    float half_ = vRut.w > 1.5 ? 2.0 : 1.45;
    float w = abs(x);
    // Wheels keep to two lines on each side of a wide road, to the middle of a narrow one.
    float lane = half_ > 1.7 ? w - half_ * 0.47 : x;
    lane += (lookNoise(vec2(along * 0.16, 3.0)) - 0.5) * 0.24;
    float press = wheels(lane) * (0.55 + 0.45 * smoothstep(0.25, 0.6, lookNoise(vec2(along * 0.3, sign(x) * 3.0))));
    float lip = lipOf(lane);
    float edge = half_ - w;
    if (uPaved > 0.5) {
      // Old asphalt: bleached, patched, cracked, crumbling at the edge, with sand blown across.
      c = vec3(0.235, 0.222, 0.206) * (0.82 + 0.36 * fine) * (0.86 + 0.28 * mid);
      c *= 1.0 - 0.16 * press;
      vec2 cell = floor(vec2(x * 0.45 + 10.0, along * 0.21));
      float patch_ = step(0.72, lookNoise(cell * 7.7 + 1.3));
      c = mix(c, vec3(0.125, 0.12, 0.115) * (0.85 + 0.3 * fine), patch_ * 0.75);
      vec2 q = vAt + (rFbm(vAt * 1.6) - 0.5) * 0.7;
      float net = min(abs(lookNoise(q * 0.8 + 3.0) - 0.5) * 1.3, abs(lookNoise(q * 2.1 + 13.0) - 0.48));
      float some = smoothstep(0.4, 0.6, lookNoise(vAt * 0.45 + 21.0));
      c *= 1.0 - 0.5 * some * (1.0 - smoothstep(0.0, 0.012 + px * 0.12, net)) * (1.0 - smoothstep(0.03, 0.12, px));
      float line = 1.0 - smoothstep(0.05, 0.07 + px, w);
      float dash = smoothstep(0.0, 0.03, fract(along / 3.4)) * (1.0 - smoothstep(0.47, 0.5, fract(along / 3.4)));
      float kept = smoothstep(0.34, 0.56, lookNoise(vec2(x * 9.0, along * 2.6)) * 0.45 + lookNoise(vec2(along * 0.3, 2.0)) * 0.6);
      c = mix(c, vec3(0.74, 0.68, 0.55), line * dash * kept * 0.85);
      float side = (1.0 - smoothstep(0.045, 0.065 + px, abs(edge - 0.24))) * smoothstep(0.45, 0.7, lookNoise(vec2(along * 0.5, 8.0)) * 0.6 + fine * 0.5);
      c = mix(c, vec3(0.7, 0.65, 0.54), side * 0.6);
      float sand = smoothstep(0.55, 0.0, edge + (mid - 0.5) * 0.9) + smoothstep(0.62, 0.8, rFbm(vec2(x * 0.5, along * 0.22) + 40.0)) * 0.75;
      sand *= 1.0 - 0.6 * press;
      c = mix(c, vec3(0.62, 0.5, 0.345) * (0.85 + 0.3 * fine), clamp(sand, 0.0, 0.92));
      alpha = smoothstep(0.0, 0.05 + px, edge + (lookNoise(vAt * 2.7) - 0.5) * 0.3 + (fine - 0.5) * 0.2);
      rTilt = vec2(0.0);
    } else {
      // A dirt road: packed pale earth, wheel ruts, stones left between them and a loose bank either side.
      c = vec3(0.6, 0.475, 0.325) * (0.8 + 0.4 * fine) * (0.9 + 0.2 * mid);
      c = mix(c, vec3(0.375, 0.28, 0.185) * (0.8 + 0.4 * fine), press * 0.62);
      c = mix(c, vec3(0.7, 0.565, 0.39), lip * 0.4);
      float stony = smoothstep(0.62, 0.72, lookNoise(vAt * 4.3 + 5.0)) * (1.0 - press);
      c = mix(c, vec3(0.46, 0.385, 0.295) * (0.8 + 0.5 * fine), stony * 0.6);
      alpha = smoothstep(0.0, 0.7, edge + (mid - 0.5) * 1.1) * 0.92;
      float d = 0.03;
      rTilt.x = ((wheels(lane + d) - lipOf(lane + d) * 0.5) - (wheels(lane - d) - lipOf(lane - d) * 0.5)) / (2.0 * d) * -0.075 * (half_ > 1.7 ? sign(x) : 1.0);
    }
    // Shell holes and burnt patches go through.
    float sc = texture2D(tWear, vAt / uWearSize).b;
    c = mix(c, vec3(0.03, 0.025, 0.02) * (0.8 + 0.4 * fine), smoothstep(0.12, 0.8, sc + (mid - 0.5) * 0.5) * 0.88);
    alpha *= vRut.z;
  } else {
    float wob = (lookNoise(vec2(along * 0.35, 4.0)) - 0.5) * 0.16;
    float rut = wheels(x + wob);
    float lip = lipOf(x + wob);
    float near = 1.0 - smoothstep(0.02, 0.09, px);
    float lug = mix(0.75, 0.45 + 0.55 * smoothstep(-0.3, 0.4, sin(along * 34.0 + abs(abs(x + wob) - 0.4) * 26.0)), near);
    float worn = smoothstep(0.2, 0.55, lookNoise(vec2(along * 0.55, x * 1.3 + 9.0)) * 0.7 + lookNoise(vec2(along * 2.3, x * 3.0)) * 0.3);
    c = mix(vec3(0.27, 0.19, 0.12), vec3(0.72, 0.57, 0.37), lip);
    alpha = (rut * lug * 0.62 + lip * 0.3) * worn * vRut.z;
  }
  diffuseColor = vec4(c, alpha);
  if (alpha < 0.01) discard;
}`;

/** Roads as real surfaces with their wheel tracks and markings, marks in and out of every gate, and spilt oil. */
export class Ruts {
  readonly mesh: THREE.Mesh;
  private roads: P[][];
  private sig = '-';

  constructor(
    private sim: Sim,
    ground: { wear: { value: THREE.Texture | null } },
  ) {
    const { map } = sim;
    this.roads = roadLines(map);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, SIGHT, { tNoise: noiseUniform, tWear: ground.wear, uWearSize: { value: new THREE.Vector2(map.width, map.height) }, uPaved: { value: map.paved } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aRut;\nattribute vec2 aAcross;\nvarying vec4 vRut;\nvarying vec2 vAt;\nvarying vec3 vAcross;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRut = aRut;\nvAt = position.xz;\nvAcross = vec3(aAcross.x, 0.0, aAcross.y);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${PARS}`)
        .replace('#include <color_fragment>', COLOR)
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(normal - (viewMatrix * vec4(normalize(vAcross) * rTilt.x, 0.0)).xyz);')
        .replace('#include <opaque_fragment>', 'outgoingLight = inShade(outgoingLight, vAt);\n#include <opaque_fragment>');
    };
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), glowing(mat, 'ruts'));
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.userData.noAO = true;
  }

  lay(stains: readonly { x: number; z: number; r: number }[]): void {
    const { map, structures } = this.sim;
    // Only gates and oily yards matter here; walls come and go all the time.
    const sig = structures.filter((s) => s.kind === 'gate').map((s) => s.id).join() + stains.map((s) => s.x.toFixed(1)).join();
    if (sig === this.sig) return;
    this.sig = sig;
    const pos: number[] = [];
    const rut: number[] = [];
    const across: number[] = [];
    const idx: number[] = [];
    /** `kind`: 0 wheel marks, 1 narrow road, 2 wide road. */
    const strip = (pts: P[], half: number, kind: 0 | 1 | 2): void => {
      if (pts.length < 3) return;
      const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, 0, p.z)));
      const l = c.getLength();
      const n = Math.ceil(l / 0.45);
      const m = kind ? 10 : 4;
      const at = new THREE.Vector3();
      const to = new THREE.Vector3();
      const base = pos.length / 3;
      c.arcLengthDivisions = Math.max(200, n);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        c.getPointAt(t, at);
        c.getTangentAt(t, to).setY(0).normalize();
        const fade = Math.min(1, kind ? (t * l) / 5 : 1) * Math.min(1, ((1 - t) * l) / (kind ? 5 : 6));
        for (let j = 0; j <= m; j++) {
          const u = (j / m - 0.5) * 2 * half;
          const x = at.x - to.z * u;
          const z = at.z + to.x * u;
          pos.push(x, map.heightAt(x, z) + (kind ? 0.018 : 0.026), z);
          across.push(-to.z, to.x);
          rut.push(u, t * l, fade, kind);
          if (i < n && j < m) {
            const a = base + i * (m + 1) + j;
            idx.push(a, a + 1, a + m + 1, a + 1, a + m + 2, a + m + 1);
          }
        }
      }
    };
    for (const r of this.roads) {
      const mid = r[Math.floor(r.length / 2)] as P & { wide?: number };
      const wide = (mid.wide ?? 3) > 3.2;
      strip(r, wide ? 2.1 : 1.55, wide ? 2 : 1);
    }
    for (const g of structures) {
      if (g.kind !== 'gate') continue;
      const hq = structures.find((s) => s.kind === 'hq' && s.owner === g.owner);
      if (!hq) continue;
      const c = { x: g.tx + g.w / 2, z: g.tz + g.h / 2 };
      const wide = g.w > g.h || (g.w === g.h && Math.abs(Math.sin(g.rot)) < 0.5);
      const out = wide ? (hq.tz + hq.h / 2 > c.z ? -Math.PI / 2 : Math.PI / 2) : hq.tx + hq.w / 2 > c.x ? Math.PI : 0;
      const [dx, dz] = [Math.cos(out), Math.sin(out)];
      const edge = (wide ? g.h : g.w) / 2 + 0.3;
      strip(follow(map, { x: c.x + dx * edge, z: c.z + dz * edge }, out, 22), 0.8, 0);
      strip(follow(map, { x: c.x + dx * edge + dz * 0.5, z: c.z + dz * edge + dx * 0.5 }, out + 0.12, 16), 0.8, 0);
      strip(follow(map, { x: c.x - dx * edge, z: c.z - dz * edge }, out + Math.PI, 9), 0.8, 0);
      strip(follow(map, { x: c.x - dx * edge, z: c.z - dz * edge }, out + Math.PI + 0.45, 7), 0.8, 0);
    }
    for (const s of stains) {
      const a = pos.length / 3;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const [x, z] = [s.x + u * s.r, s.z + v * s.r];
        pos.push(x, map.heightAt(x, z) + 0.022, z);
        across.push(1, 0);
        rut.push(u, v, 1, 3);
      }
      idx.push(a, a + 2, a + 1, a, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aRut', new THREE.Float32BufferAttribute(rut, 4));
    g.setAttribute('aAcross', new THREE.Float32BufferAttribute(across, 2));
    g.setIndex(idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    this.mesh.visible = idx.length > 0;
  }
}
