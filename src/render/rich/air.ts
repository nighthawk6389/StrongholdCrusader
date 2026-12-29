import * as THREE from 'three';
import { NOISE_LOOKUP, noiseUniform } from '../noise';
import { FLICKER_GLSL, glowUniforms } from './look';
import { airUniforms, HAZE_GLSL } from './sky';

/** What the haze needs to know each frame. */
export interface Air {
  /** The sun (or moon) with its shadow map. */
  sun: THREE.DirectionalLight;
  sunDir: THREE.Vector3;
  /** How thick it is, 0..1. */
  thick: number;
  /** Height the haze lies on. */
  floor: number;
  /** How far one can see. */
  reach: number;
}

export const airPassUniforms = {
  tShadow: { value: null as THREE.Texture | null },
  uShadowMat: { value: new THREE.Matrix4() },
  uSunLight: { value: new THREE.Color() },
  uAirSky: { value: new THREE.Color() },
  uThick: { value: 0.02 },
  uFloor: { value: 0 },
  uReach: { value: 300 },
  tNoise: noiseUniform,
  ...glowUniforms,
  ...airUniforms,
};

export function setAir(a: Air): void {
  const u = airPassUniforms;
  u.tShadow.value = a.sun.shadow.map?.depthTexture ?? null;
  u.uShadowMat.value.copy(a.sun.shadow.matrix);
  u.uSunLight.value.copy(a.sun.color).multiplyScalar(a.sun.intensity);
  u.uAirSky.value.copy(airUniforms.uHaze.value);
  u.uThick.value = 0.021 * a.thick;
  u.uFloor.value = a.floor;
  u.uReach.value = a.reach;
}

/**
 * Walks from the camera to whatever a pixel shows and adds up the light the dust along the way throws back:
 * sun where nothing shades it (so walls and trees cut shafts into it), and the lamps' light close to them.
 * rgb = light added, a = how much of what lies behind still gets through. Half size.
 */
export const AIR_FRAGMENT = (depth: string): string => /* glsl */ `
varying vec2 vUv;
uniform vec2 texel;
uniform vec2 tanHalf;
uniform mat4 camWorld;
uniform highp sampler2DShadow tShadow;
uniform mat4 uShadowMat;
uniform vec3 uSunLight;
uniform vec3 uAirSky;
uniform float uThick;
uniform float uFloor;
uniform sampler2D tGlowA;
uniform sampler2D tGlowB;
uniform vec4 uGlowMap;
uniform vec3 uSunWay;
${NOISE_LOOKUP}
${FLICKER_GLSL}
${depth}
void main() {
  vec2 at = (floor((vUv + texel * 0.25) / texel) + 0.5) * texel;
  float z = min(zAt(at), 120.0);
  vec3 ray = mat3(camWorld) * vec3((at * 2.0 - 1.0) * tanHalf, -1.0);
  float len = length(ray);
  vec3 d = ray / len;
  vec3 eye = camWorld[3].xyz;
  float t1 = z * len;
  // From high up only the last stretch, down in the haze, matters.
  float t0 = 0.0;
  float ceiling = uFloor + 7.0;
  if (eye.y > ceiling) {
    if (d.y >= -0.001) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    t0 = min(t1, (eye.y - ceiling) / -d.y);
  }
  float span = t1 - t0;
  // Sixteen starting points in every 4x4 pixels; averaging those afterwards leaves no pattern.
  ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
  int bx = cell.x ^ cell.y;
  float jitter = (float(((bx & 1) << 3) | ((cell.y & 1) << 2) | (bx & 2) | ((cell.y & 2) >> 1)) + 0.5) / 16.0;
  float c = dot(d, uSunWay);
  // Dust throws light mostly forward: strongest looking into the sun.
  float phase = 0.1 + 0.62 * pow(max(c, 0.0), 6.0) + 0.16 * pow(max(c, 0.0), 2.0);
  vec3 sum = vec3(0.0);
  float through = 1.0;
  float before = 0.0;
  for (int i = 0; i < AIR_STEPS; i++) {
    float f = (float(i) + jitter) / float(AIR_STEPS);
    float g = f * f * 0.6 + f * 0.4;
    float next = (float(i) + 1.0) / float(AIR_STEPS);
    next = next * next * 0.6 + next * 0.4;
    float dt = (next - before) * span;
    before = next;
    vec3 p = eye + d * (t0 + g * span);
    float h = max(p.y - uFloor, 0.0);
    float wisp = 0.55 + 0.9 * lookNoise(vec3(p.x * 0.16 + uGlowMap.w * 0.05, p.y * 0.3, p.z * 0.16 + uGlowMap.w * 0.03));
    float dens = uThick * exp(-h * 0.3) * wisp;
    vec4 sc = uShadowMat * vec4(p, 1.0);
    float lit = 1.0;
    if (sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0) lit = texture(tShadow, vec3(sc.xy, sc.z - 0.0012));
    vec3 light = uSunLight * (phase * lit) + uAirSky * 0.3;
    if (uGlowMap.z > 0.001) {
      vec2 guv = p.xz * uGlowMap.xy;
      vec4 b = textureLod(tGlowB, guv, 0.0);
      if (b.a > 0.0004) {
        vec4 a = textureLod(tGlowA, guv, 0.0);
        float away = p.y - b.y / b.a;
        light += a.rgb * (flicker(p.xz, clamp(a.a / b.a, 0.0, 1.0), uGlowMap.w) * uGlowMap.z * 1.05 * exp(-away * away * 0.55));
      }
    }
    float keep = exp(-dens * dt);
    sum += light * through * (1.0 - keep);
    through *= keep;
  }
  gl_FragColor = vec4(sum, through);
}`;

/** Smooths the haze over 4x4 pixels without crossing edges (the distance comes from the occlusion pass). */
export const AIR_BLUR_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform sampler2D tAO;
uniform vec2 texel;
void main() {
  float mid = textureLod(tAO, vUv, 0.0).y;
  vec4 sum = vec4(0.0);
  float w = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 o = vUv + (vec2(float(x), float(y)) - 1.5) * texel;
      float k = max(1e-4, 1.0 - abs(textureLod(tAO, o, 0.0).y - mid) / (0.06 * mid + 0.1));
      sum += textureLod(tMap, o, 0.0) * k;
      w += k;
    }
  }
  gl_FragColor = sum / w;
}`;

/** For the last pass: haze near and far. */
export const AIR_FINAL = /* glsl */ `
uniform sampler2D tAir;
uniform float uReach;
${HAZE_GLSL}
`;
