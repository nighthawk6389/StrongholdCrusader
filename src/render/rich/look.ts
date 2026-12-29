import * as THREE from 'three';

/**
 * The "Best" graphics setting, for computers with a good graphics card: lamps, lit windows and fires throw
 * light on whatever is near them, buildings shade the ground between them, there is haze in the air, a real
 * evening sky with hills on the horizon, and the camps are full of things. Everything here only changes what
 * is drawn, never what happens in the game.
 */
export const RICH = { on: false };

/** Tells the shaders of this setting from the ordinary ones. */
export const richKey = (): string => (RICH.on ? '-rich' : '');

/** Light from lamps, and shade between buildings, over the whole map (see `LampField`). */
export const glowUniforms = {
  /** Light that arrives here, and how much of it comes from fires. */
  tGlowA: { value: null as THREE.Texture | null },
  /** Where it comes from: the lamps' offset and height, times their share, and the share. */
  tGlowB: { value: null as THREE.Texture | null },
  /** How much of the sky can be seen from here, and how high the ground (or roof) is. */
  tGlowC: { value: null as THREE.Texture | null },
  /** One over the map's size, how brightly the lamps burn, and the time. */
  uGlowMap: { value: new THREE.Vector4(1, 1, 0, 0) },
};

export const FLICKER_GLSL = /* glsl */ `
float flicker(vec2 at, float share, float t) {
  float p = dot(floor(at * 0.12), vec2(3.1, 5.7));
  return 1.0 + share * (sin(t * 9.0 + p) * 0.1 + sin(t * 15.7 + p * 2.0) * 0.08 + sin(t * 3.1 + p * 0.7) * 0.09);
}
`;

const PARS = /* glsl */ `
uniform sampler2D tGlowA;
uniform sampler2D tGlowB;
uniform sampler2D tGlowC;
uniform vec4 uGlowMap;
${FLICKER_GLSL}
`;

const BODY = /* glsl */ `
float openSky = 1.0;
{
  vec3 at = (vec4(-vViewPosition, 0.0) * viewMatrix).xyz + cameraPosition;
  vec3 gn = inverseTransformDirection(normal, viewMatrix);
  // (A wall is lit by what reaches the ground in front of it.)
  vec2 guv = (at.xz + gn.xz * 0.34) * uGlowMap.xy;
  vec2 sv = textureLod(tGlowC, guv, 0.0).rg;
  openSky = mix(sv.r, 1.0, clamp((at.y - sv.g) / 2.4, 0.0, 1.0));
  irradiance *= openSky;
  if (uGlowMap.z > 0.001) {
    vec4 b = textureLod(tGlowB, guv, 0.0);
    if (b.a > 0.0004) {
      vec4 a = textureLod(tGlowA, guv, 0.0);
      vec3 to = vec3(b.x, b.y - at.y * b.a, b.z) / b.a;
      float nd = dot(gn, to / max(length(to), 0.1));
      float lit = max(0.0, nd * 0.72 + 0.28);
      vec3 e = a.rgb * (flicker(at.xz, clamp(a.a / b.a, 0.0, 1.0), uGlowMap.w) * lit * uGlowMap.z);
      // (Where many lamps meet it gets brighter more and more slowly.)
      irradiance += e * (PI / (1.0 + 0.62 * dot(e, vec3(0.3, 0.5, 0.2))));
    }
  }
}
#include <lights_fragment_maps>`;

/** Give a lit material the light of lamps and the shade between buildings (the "Best" setting only). */
export function addGlow(shader: { fragmentShader: string; uniforms: Record<string, THREE.IUniform> }): void {
  if (!RICH.on) return;
  Object.assign(shader.uniforms, glowUniforms);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + PARS).replace('#include <lights_fragment_maps>', BODY);
}

/** For plain lit materials that have no shader changes of their own. */
export function glowing<T extends THREE.Material>(mat: T, name: string): T {
  const before = mat.onBeforeCompile.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    addGlow(shader);
  };
  const key = RICH.on ? `${name}-rich` : name;
  mat.customProgramCacheKey = () => key;
  return mat;
}
