import * as THREE from 'three';
import { NOISE_LOOKUP, noiseUniform } from '../noise';
import type { Palette } from './palette';

/** Shared by the sky and the haze, so distant ground fades into exactly what is behind it. */
export const airUniforms = {
  uHaze: { value: new THREE.Color() },
  uGlow: { value: new THREE.Color() },
  uSunWay: { value: new THREE.Vector3(0, 1, 0) },
};

export const HAZE_GLSL = /* glsl */ `
uniform vec3 uHaze;
uniform vec3 uGlow;
uniform vec3 uSunWay;
/** The colour of the far distance in this direction. */
vec3 hazeAt(vec3 d) {
  vec2 a = normalize(d.xz + vec2(1e-5));
  vec2 b = normalize(uSunWay.xz + vec2(1e-5));
  float s = max(dot(a, b), 0.0);
  float low = 1.0 - smoothstep(0.0, 0.55, max(d.y, 0.0));
  return uHaze * (0.78 + 0.22 * s) + uGlow * (0.22 * pow(s, 3.0) + 0.42 * pow(s, 14.0)) * low;
}
`;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vDir;
${NOISE_LOOKUP}
${HAZE_GLSL}
uniform vec3 uMiddle;
uniform vec3 uZenith;
uniform vec3 uSun;
uniform vec3 uLit;
uniform vec3 uShade;
uniform float uCover;
uniform float uStars;
uniform float uMoon;
uniform float uTime;
uniform float uPlain;

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * lookNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return s / 0.97;
}
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }

/** How thick the cloud is at a spot on the ceiling. */
float cloud(vec2 q) {
  vec2 w = q + vec2(fbm(q * 0.7 + 3.0), fbm(q * 0.7 + 11.0)) * 0.55;
  float n = fbm(w * 1.15);
  return smoothstep(1.0 - uCover, 1.0 - uCover + 0.34, n);
}

/** A row of hills: how high it reaches in this direction. */
float ridge(float a, float n, float seed) {
  float s = 0.0;
  float k = 0.55;
  vec2 p = vec2(a * n, seed);
  for (int i = 0; i < 5; i++) {
    float v = 1.0 - abs(2.0 * lookNoise(p) - 1.0);
    s += k * v * v;
    p = p * 2.07 + vec2(3.7, 1.3);
    k *= 0.47;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 far = hazeAt(d);
  vec3 col = mix(far, uMiddle, smoothstep(0.0, 0.26, h));
  col = mix(col, uZenith, smoothstep(0.16, 0.85, h));
  float s = max(dot(d, uSunWay), 0.0);
  if (uPlain < 0.5) {
    // The sun, or the moon with its seas.
    if (uMoon < 0.5) {
      col += uGlow * (0.5 * pow(s, 8.0) + 0.9 * pow(s, 60.0));
      col += uSun * smoothstep(0.99955, 0.99985, s) * 26.0;
    } else {
      col += uGlow * (0.35 * pow(s, 18.0) + 0.7 * pow(s, 220.0));
      float disc = smoothstep(0.99962, 0.99974, s);
      col += vec3(0.95, 0.97, 1.0) * disc * (1.5 + 1.1 * lookNoise(d * 95.0 + 2.0));
    }
    if (uStars > 0.01) {
      vec3 q = d * 210.0;
      vec3 c = floor(q);
      float r = hash3(c);
      if (r > 0.9935) {
        vec3 f = fract(q) - 0.5;
        float tw = 0.75 + 0.25 * sin(uTime * (2.0 + 5.0 * fract(r * 311.0)) + r * 90.0);
        col += mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), fract(r * 733.0)) * (1.0 - smoothstep(0.02, 0.2, length(f))) * tw * 1.9 * fract(r * 97.0) * uStars * smoothstep(0.03, 0.3, h);
      }
      // The Milky Way.
      float band = 1.0 - smoothstep(0.0, 0.34, abs(dot(d, normalize(vec3(0.5, 0.42, -0.62)))));
      col += vec3(0.05, 0.06, 0.1) * band * band * (0.4 + 1.2 * lookNoise(d * 7.0) * lookNoise(d * 19.0)) * uStars * smoothstep(0.05, 0.4, h);
    }
    // Clouds on a high ceiling, with their edges turned to the sun alight.
    if (d.y > 0.012) {
      vec2 q = d.xz / (d.y + 0.13) * 0.85 + vec2(uTime * 0.0022, uTime * 0.0011);
      float c = cloud(q);
      if (c > 0.004) {
        vec2 sun = normalize(uSunWay.xz + 1e-5);
        float toward = cloud(q + sun * 0.13);
        float body = fbm(q * 3.1 + 5.0);
        float bright = clamp(0.62 + (c - toward) * 1.15 + (body - 0.5) * 0.7, 0.0, 1.0);
        vec3 cc = mix(uShade, uLit, bright * bright * (3.0 - 2.0 * bright));
        cc += uGlow * pow(s, 7.0) * (1.0 - c) * 1.6;
        cc = mix(far, cc, smoothstep(0.02, 0.22, d.y));
        col = mix(col, cc, c * smoothstep(0.012, 0.1, d.y) * 0.93);
      }
    }
    // Hills on the horizon, one behind the other, paler the further off.
    float az = atan(d.z, d.x);
    float lum = dot(uSun, vec3(0.3, 0.5, 0.2));
    vec2 sunFlat = normalize(uSunWay.xz + 1e-5);
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float n = 5.0 + 3.0 * fi;
      float tall = 0.105 - 0.03 * fi;
      float top = ridge(az, n, 2.0 + 9.0 * fi) * tall + 0.004;
      if (d.y >= top) continue;
      float e = 0.004;
      float slope = (ridge(az + e, n, 2.0 + 9.0 * fi) - ridge(az - e, n, 2.0 + 9.0 * fi)) / (2.0 * e) * 0.12;
      vec2 side = vec2(-sin(az), cos(az));
      float light = clamp(0.5 + dot(sunFlat, side) * -slope * 1.2 + 0.25 * lookNoise(vec2(az * 60.0, d.y * 130.0)), 0.0, 1.0);
      vec3 rock = mix(uShade * 0.62, uLit * 0.55 + uSun * 0.1, light * 0.6) * mix(vec3(0.95, 0.8, 0.74), vec3(1.0), 0.4);
      // (Haze lies in the valleys.)
      float off = mix(0.78, 0.46, fi / 2.0) + 0.32 * (1.0 - smoothstep(0.0, top, d.y));
      col = mix(rock, far, clamp(off, 0.0, 1.0));
    }
  }
  if (d.y < 0.0) col = far;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Evening clouds, stars, a real moon and hills all round. */
export class RichSky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...airUniforms,
        tNoise: noiseUniform,
        uMiddle: { value: new THREE.Color() },
        uZenith: { value: new THREE.Color() },
        uSun: { value: new THREE.Color() },
        uLit: { value: new THREE.Color() },
        uShade: { value: new THREE.Color() },
        uCover: { value: 0.5 },
        uStars: { value: 0 },
        uMoon: { value: 0 },
        uTime: { value: 0 },
        uPlain: { value: 0 },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(340, 48, 24), mat);
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
  }

  /** `plain`: nothing but the haze (a sandstorm, or night-vision optics). */
  update(p: Palette, sun: THREE.Vector3, time: number, plain: boolean): void {
    airUniforms.uHaze.value.copy(p.haze);
    airUniforms.uGlow.value.copy(p.glow);
    airUniforms.uSunWay.value.copy(sun);
    const u = this.mesh.material.uniforms;
    (u.uMiddle.value as THREE.Color).copy(p.middle);
    (u.uZenith.value as THREE.Color).copy(p.zenith);
    (u.uSun.value as THREE.Color).copy(p.sun);
    (u.uLit.value as THREE.Color).copy(p.lit);
    (u.uShade.value as THREE.Color).copy(p.shade);
    u.uCover.value = p.cover;
    u.uStars.value = p.stars;
    u.uMoon.value = p.moon ? 1 : 0;
    u.uTime.value = time;
    u.uPlain.value = plain ? 1 : 0;
  }
}
