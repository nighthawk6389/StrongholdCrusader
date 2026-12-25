import * as THREE from 'three';
import { NOISE_LOOKUP, noiseUniform } from '../noise';

/** Noise shared by the close-up shaders. */
export const NOISE_GLSL = /* glsl */ `
${NOISE_LOOKUP}
float dHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float dNoise(vec3 p) { return lookNoise(p); }
float dFbm(vec3 p) {
  return dNoise(p) * 0.53 + dNoise(p * 2.07 + 5.1) * 0.27 + dNoise(p * 4.13 + 1.7) * 0.2;
}
/** Tilt the shading normal by a height field (heights in world units). */
vec3 dBump(vec3 pos, vec3 n, float h) {
  vec3 sx = dFdx(pos);
  vec3 sy = dFdy(pos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - g);
}
`;

/**
 * Skinned soldier material: camouflage and weave on cloth, webbing texture on nylon, dust rising from
 * the boots, worn edges on hard parts, gloss on glasses. `team` tints the parts marked for it.
 */
export function soldierMaterial(team: number, shade = 1): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const uTeam = { value: new THREE.Color(team) };
  const uShade = { value: shade };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTeam = uTeam;
    shader.uniforms.tNoise = noiseUniform;
    shader.uniforms.uShade = uShade;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMat;\nvarying vec2 vMat;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;\nvRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vMat;\nvarying vec3 vRest;\nuniform vec3 uTeam;\nuniform float uShade;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float mKind = floor(vMat.x + 0.5);
bool mCloth = mKind < 0.5;
bool mNylon = mKind > 0.5 && mKind < 1.5;
bool mSkin = mKind > 1.5 && mKind < 2.5;
bool mHard = mKind > 2.5 && mKind < 3.5;
bool mMetal = mKind > 3.5 && mKind < 4.5;
bool mGlass = mKind > 5.5;
float mPix = length(fwidth(vRest));
float mFine = 1.0 - smoothstep(0.0012, 0.0045, mPix);
float mH = 0.0;
{
  vec3 c = diffuseColor.rgb;
  float big = dFbm(vRest * 11.0);
  float mid = dNoise(vRest * 47.0);
  if (mCloth || (mNylon && vMat.y < 0.9 && vMat.y > 0.4)) {
    // Desert camouflage: soft-edged darker and lighter blotches.
    float a = dFbm(vRest * vec3(15.0, 21.0, 15.0) + 3.0);
    float b = dFbm(vRest * vec3(23.0, 31.0, 23.0) + 19.0);
    float s = mCloth ? 1.0 : 0.55;
    c = mix(c, c * vec3(0.66, 0.6, 0.52), smoothstep(0.54, 0.6, a) * 0.8 * s);
    c = mix(c, c * vec3(1.3, 1.27, 1.2), smoothstep(0.58, 0.64, b) * 0.6 * s);
  }
  // Team colour goes over the camouflage so its pattern still shows.
  float lum = dot(c, vec3(0.3, 0.59, 0.11));
  vec3 tc = vMat.y > 0.9 ? uTeam * 0.8 : uTeam * (0.35 + lum * 1.9);
  c = mix(mix(c, vec3(lum), vMat.y * 0.8), tc, vMat.y);
  if (mCloth || mNylon) c *= vMat.y > 0.9 ? sqrt(uShade) : uShade;
  c *= 0.86 + 0.28 * big;
  if (mCloth || mNylon) {
    float weave = mCloth ? sin(vRest.x * 1900.0) * sin(vRest.y * 1900.0) * 0.5 : sin(vRest.y * 1150.0 + sin(vRest.x * 900.0));
    c *= 1.0 + (mCloth ? 0.06 : 0.03) * weave * mFine;
    mH = (dNoise(vRest * 62.0) * 0.0016 + dNoise(vRest * 130.0) * 0.0006) + weave * 0.00018 * mFine;
  } else if (mSkin) {
    c *= vec3(1.0, 0.94 + 0.08 * mid, 0.92 + 0.1 * mid);
    c = mix(c, c * vec3(0.72, 0.62, 0.55), smoothstep(1.645, 1.6, vRest.y) * 0.5);
  } else if (mHard || mMetal) {
    float scuff = smoothstep(0.62, 0.8, dFbm(vRest * 60.0));
    c = mix(c, c * 1.7 + 0.03, scuff * 0.55);
  }
  // Dust: heavy on the boots, thinning up the legs, and settled wherever it can lie.
  float dust = (1.0 - smoothstep(0.02, 0.62, vRest.y)) * 0.55 + 0.1;
  dust *= smoothstep(0.25, 0.75, big + mid * 0.25);
  // (The rifle is modelled at ground level, so height says nothing about how dusty it is.)
  if (mHard || mMetal) dust = 0.12 * big;
  else if (mKind > 4.5) dust *= 0.45;
  if (!mGlass) c = mix(c, vec3(0.62, 0.5, 0.33), clamp(dust, 0.0, 0.7));
  diffuseColor.rgb = c;
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = mGlass ? 0.12 : mMetal ? 0.38 : mHard ? 0.52 : mSkin ? 0.58 : mNylon ? 0.82 : 0.95;`,
      )
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mMetal ? 0.75 : 0.0;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = dBump(-vViewPosition, normal, mH);')
      .replace(
        '#include <opaque_fragment>',
        // Cloth fuzz catches the light at grazing angles.
        `if (mCloth || mNylon) {
  float fz = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
  outgoingLight += diffuseColor.rgb * fz * 0.35 * reflectedLight.indirectDiffuse;
}
#include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'closeup-soldier';
  return mat;
}
