import * as THREE from 'three';
import { addGlow, RICH } from '../rich/look';
import { airUniforms, HAZE_GLSL } from '../rich/sky';

/**
 * Light bounced from the sky and the sand, and reflections of them, for metal, glass, water and cloth.
 * A formula rather than a reflection map: reading a map well takes over a dozen texture reads per pixel.
 */
export const skyUniforms = {
  /** Strength and tint (follows the time of day). */
  uSky: { value: new THREE.Color(0.36, 0.36, 0.36) },
  uSkySun: { value: new THREE.Vector3(-0.6, 0.35, 0.5).normalize() },
  /** The "Best" setting: what's overhead, and the sun's own colour, right now. */
  uSkyTop: { value: new THREE.Color() },
  uSkyShine: { value: new THREE.Color() },
};

const DAY = new THREE.Color(0.36, 0.35, 0.34);
const NIGHT = new THREE.Color(0.035, 0.045, 0.075);

export function setSky(day: number, sunDir: THREE.Vector3): void {
  if (RICH.on) return;
  skyUniforms.uSky.value.copy(NIGHT).lerp(DAY, day);
  skyUniforms.uSkySun.value.copy(sunDir);
}

/** Needs `viewMatrix`; put after `#include <common>`. */
export const SKY_PARS = /* glsl */ `
uniform vec3 uSky;
uniform vec3 uSkySun;
/** What a mirror pointing at d would show; softer the rougher it is. */
vec3 skyMirror(vec3 d, float rough) {
  float s = 0.03 + rough * rough * 0.9;
  vec3 sky = mix(vec3(0.95, 0.78, 0.55), vec3(0.24, 0.38, 0.62), smoothstep(-s, 0.6 + s, d.y));
  vec3 sand = mix(vec3(0.62, 0.45, 0.26), vec3(0.3, 0.21, 0.12), smoothstep(s, -0.7 - s, d.y));
  vec3 c = mix(sand, sky, smoothstep(-s, s, d.y));
  float p = mix(60.0, 3.0, rough);
  return c + vec3(5.0, 3.4, 1.8) * pow(max(dot(d, uSkySun), 0.0), p) * (p / 60.0);
}
/** All the light that reaches a matt surface facing n. */
vec3 skyLight(vec3 n) {
  vec3 c = mix(vec3(0.42, 0.3, 0.18), vec3(0.56, 0.56, 0.58), n.y * 0.5 + 0.5);
  return (c + vec3(0.3, 0.2, 0.11) * max(dot(n, uSkySun), 0.0)) * PI;
}
`;

/** The same two for the "Best" setting, in the colours of the sky as it is at that moment. */
const RICH_PARS = /* glsl */ `
${HAZE_GLSL}
uniform vec3 uSky;
uniform vec3 uSkyTop;
uniform vec3 uSkyShine;
vec3 skyMirror(vec3 d, float rough) {
  float s = 0.03 + rough * rough * 0.9;
  vec3 sky = mix(hazeAt(d), uSkyTop, smoothstep(-s, 0.5 + s, d.y));
  vec3 sand = uHaze * vec3(0.42, 0.33, 0.25) * mix(1.0, 0.6, smoothstep(s, -0.7 - s, d.y));
  float p = mix(90.0, 3.0, rough);
  return mix(sand, sky, smoothstep(-s, s, d.y)) + uSkyShine * pow(max(dot(d, uSunWay), 0.0), p) * (p / 60.0) * 1.6;
}
vec3 skyLight(vec3 n) {
  float side = max(dot(n, normalize(vec3(uSunWay.x, 0.12, uSunWay.z))), 0.0);
  return (uHaze * 0.06 + uGlow * 0.07 * side * side) * PI;
}
`;

const MATT = /* glsl */ `#include <lights_fragment_maps>
iblIrradiance += skyLight(inverseTransformDirection(normal, viewMatrix)) * uSky OPEN_SKY;`;

/** Add sky light to a material's fragment shader (`shiny`: a standard material, which also mirrors it). */
export function addSky(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }, shiny: boolean, gain = 1): void {
  Object.assign(shader.uniforms, skyUniforms, RICH.on ? airUniforms : {});
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + (RICH.on ? '#define OPEN_SKY * openSky\n' + RICH_PARS : '#define OPEN_SKY\n' + SKY_PARS))
    .replace(
      '#include <lights_fragment_maps>',
      shiny ? `${MATT}\nradiance += skyMirror(inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix), material.roughness) * uSky * ${gain.toFixed(2)} OPEN_SKY;` : MATT,
    );
  addGlow(shader);
}
