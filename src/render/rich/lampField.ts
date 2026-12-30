import * as THREE from 'three';
import type { GameMap } from '../../sim/map';
import { STRUCTURE_DEFS, structureTop, type Structure } from '../../sim/structures';
import { footprintBase } from '../structures';
import type { Sim } from '../../sim/sim';
import { glowUniforms } from './look';
import type { Lamp } from './lamps';

/** Dots per tile. */
const FINE = 4;
const MOST = 1024;
const MAX_LAMPS = 3000;

/** How high a building stands in the way of light (0: it doesn't). */
export function standsHigh(s: Pick<Structure, 'kind' | 'w' | 'h'>): number {
  const d = STRUCTURE_DEFS[s.kind];
  if (s.kind === 'hub' || s.kind === 'mines' || s.kind === 'ditch' || s.kind === 'trench') return 0;
  if (s.kind === 'tower' || s.kind === 'guntower') return 1.5;
  if (d.deckH !== undefined) return s.kind === 'stairs' || s.kind === 'ramp' ? d.deckH * 0.5 : d.deckH;
  return s.w * s.h >= 4 ? Math.min(1.6, structureTop(s.kind)) : 0;
}

const QUAD_VERTEX = /* glsl */ `
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** How much of the sky each spot can see past the buildings round it. */
const SKY_FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D tTop;
uniform vec2 size;
layout(location = 0) out vec4 result;
void main() {
  float h = textureLod(tTop, vUv, 0.0).r;
  float open = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = (float(i) + 0.5) * 0.5235988;
    vec2 dir = vec2(cos(a), sin(a));
    float steep = 0.0;
    for (int k = 1; k <= 7; k++) {
      float d = 0.22 * float(k) * (1.0 + 0.32 * float(k));
      steep = max(steep, (textureLod(tTop, vUv + dir * d / size, 0.0).r - h - 0.05) / d);
    }
    float s = steep / sqrt(1.0 + steep * steep);
    open += 1.0 - s;
  }
  result = vec4(mix(0.16, 1.0, open / 12.0), h, 0.0, 1.0);
}`;

const LAMP_VERTEX = /* glsl */ `
in vec4 aAt;
in vec4 aColor;
in vec3 aWay;
uniform vec2 size;
out vec2 vP;
flat out vec4 vAt;
flat out vec4 vColor;
flat out vec3 vWay;
void main() {
  vP = aAt.xz + position.xy * aAt.w;
  vAt = aAt;
  vColor = aColor;
  vWay = aWay;
  gl_Position = vec4(vP / size * 2.0 - 1.0, 0.0, 1.0);
}`;

const LAMP_FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vP;
flat in vec4 vAt;
flat in vec4 vColor;
flat in vec3 vWay;
uniform sampler2D tTop;
uniform vec2 size;
layout(location = 0) out vec4 light;
layout(location = 1) out vec4 from;
void main() {
  vec3 P = vec3(vP.x, textureLod(tTop, vP / size, 0.0).r + 0.12, vP.y);
  vec3 to = vAt.xyz - P;
  float flatD = length(to.xz) / vAt.w;
  if (flatD >= 1.0) discard;
  float win = 1.0 - flatD * flatD;
  float d2 = dot(to, to);
  float e = win * win / (0.4 + d2);
  float d = sqrt(d2);
  if (dot(vWay, vWay) > 0.1) e *= smoothstep(-0.35, 0.75, dot(-to / d, vWay));
  // Whatever stands higher than the straight line to the lamp is in the way.
  float block = 0.0;
  for (int i = 1; i < 18; i++) {
    float t = float(i) / 18.0;
    vec3 q = P + to * t;
    block = max(block, (textureLod(tTop, q.xz / size, 0.0).r - q.y) * smoothstep(0.0, 0.2, 1.0 - t));
  }
  e *= 1.0 - smoothstep(0.0, 0.22, block);
  if (e < 1e-4) discard;
  float w = dot(vColor.rgb, vec3(0.3, 0.5, 0.2)) * e;
  light = vec4(vColor.rgb * e, vColor.a * w);
  from = vec4(to.x, vAt.y, to.z, 1.0) * w;
}`;

/**
 * Light from hundreds of lamps at the price of a few. The map is nearly flat, so what every lamp, window and
 * fire puts on the ground (with the shadows buildings throw in it) is worked out once into a picture of the
 * map from above, again whenever something is built or destroyed; anything drawn then looks up the light
 * where it stands, and the direction it comes from. The haze reads the same picture to glow round the lamps.
 */
export class LampField {
  private readonly w: number;
  private readonly h: number;
  private readonly base: Float32Array;
  private readonly top: Float32Array;
  private readonly topTex: THREE.DataTexture;
  private readonly light: THREE.WebGLRenderTarget;
  private readonly sky: THREE.WebGLRenderTarget;
  private readonly quad: THREE.Mesh;
  private readonly lamps: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly cam = new THREE.Camera();
  private readonly clear = new THREE.Color();
  /** How many lamps burn (for tests and curiosity). */
  count = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private sim: Sim,
  ) {
    const map: GameMap = sim.map;
    const fine = Math.min(FINE, MOST / Math.max(map.width, map.height));
    const w = (this.w = Math.round(map.width * fine));
    const h = (this.h = Math.round(map.height * fine));
    this.base = new Float32Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) this.base[j * w + i] = map.heightAt(((i + 0.5) / w) * map.width, ((j + 0.5) / h) * map.height);
    }
    // Houses that stand on the map from the start.
    if (map.relief) {
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const t = map.idx(Math.floor(((i + 0.5) / w) * map.width), Math.floor(((j + 0.5) / h) * map.height));
          if (map.deck[t] && !map.lid[t]) this.base[j * w + i] += map.deckH[t];
        }
      }
      for (const s of sim.structures) this.stamp(this.base, s, -map.deckH[map.idx(s.tx, s.tz)] * map.deck[map.idx(s.tx, s.tz)]);
    }
    this.top = new Float32Array(this.base);
    this.topTex = new THREE.DataTexture(this.top, w, h, THREE.RedFormat, THREE.FloatType);
    this.topTex.minFilter = this.topTex.magFilter = THREE.NearestFilter;
    const opts = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter } as const;
    this.light = new THREE.WebGLRenderTarget(w, h, { ...opts, count: 2 });
    this.sky = new THREE.WebGLRenderTarget(w, h, opts);

    const size = { value: new THREE.Vector2(map.width, map.height) };
    const tTop = { value: this.topTex };
    const skyMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD_VERTEX, fragmentShader: SKY_FRAGMENT, uniforms: { tTop, size }, depthTest: false, depthWrite: false });
    skyMat.userData.direct = true;
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(tri, skyMat);
    this.quad.frustumCulled = false;

    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [name, n] of [['aAt', 4], ['aColor', 4], ['aWay', 3]] as const) g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(MAX_LAMPS * n), n));
    const lampMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: LAMP_VERTEX,
      fragmentShader: LAMP_FRAGMENT,
      uniforms: { tTop, size },
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    lampMat.userData.direct = true;
    this.lamps = new THREE.Mesh(g, lampMat);
    this.lamps.frustumCulled = false;

    glowUniforms.tGlowA.value = this.light.textures[0];
    glowUniforms.tGlowB.value = this.light.textures[1];
    glowUniforms.tGlowC.value = this.sky.texture;
    glowUniforms.uGlowMap.value.set(1 / map.width, 1 / map.height, 0, 0);
  }

  /** Raise the ground under a building by `up`. */
  private stamp(to: Float32Array, s: Structure, up: number, floor = -Infinity): void {
    const { width, height } = this.sim.map;
    const fx = this.w / width;
    const fz = this.h / height;
    // (A touch smaller than its tiles, as the models are.)
    const x1 = Math.round((s.tx + s.w - 0.05) * fx);
    const z1 = Math.round((s.tz + s.h - 0.05) * fz);
    for (let j = Math.round((s.tz + 0.05) * fz); j < z1; j++) for (let i = Math.round((s.tx + 0.05) * fx); i < x1; i++) to[j * this.w + i] = floor > -Infinity ? floor + up : to[j * this.w + i] + up;
  }

  /** Something was built or destroyed, or a lamp went on or off: work it all out again. */
  bake(lamps: readonly Lamp[]): void {
    const { sim, renderer: r } = this;
    this.top.set(this.base);
    for (const s of sim.structures) {
      const up = standsHigh(s);
      if (up > 0) this.stamp(this.top, s, up, footprintBase(sim, s.tx, s.tz, s.w, s.h));
    }
    this.topTex.needsUpdate = true;
    const g = this.lamps.geometry;
    const at = g.getAttribute('aAt') as THREE.InstancedBufferAttribute;
    const color = g.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const way = g.getAttribute('aWay') as THREE.InstancedBufferAttribute;
    const n = (this.count = Math.min(MAX_LAMPS, lamps.length));
    for (let i = 0; i < n; i++) {
      const l = lamps[i];
      at.setXYZW(i, l.x, l.y, l.z, l.reach);
      color.setXYZW(i, l.r, l.g, l.b, l.fire);
      way.setXYZ(i, l.nx, l.ny, l.nz);
    }
    at.needsUpdate = color.needsUpdate = way.needsUpdate = true;
    g.instanceCount = n;

    const before = r.getRenderTarget();
    const alpha = r.getClearAlpha();
    r.getClearColor(this.clear);
    const auto = r.autoClear;
    r.autoClear = true;
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.sky);
    r.render(this.quad, this.cam);
    r.setRenderTarget(this.light);
    r.clear();
    r.autoClear = false;
    if (n) r.render(this.lamps, this.cam);
    r.autoClear = auto;
    r.setClearColor(this.clear, alpha);
    r.setRenderTarget(before);
  }
}
