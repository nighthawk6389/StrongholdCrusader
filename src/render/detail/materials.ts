import * as THREE from 'three';

/** Noise shared by the close-up shaders. */
export const NOISE_GLSL = /* glsl */ `
float dHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float dNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(dHash(i), dHash(i + vec3(1, 0, 0)), f.x), mix(dHash(i + vec3(0, 1, 0)), dHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(dHash(i + vec3(0, 0, 1)), dHash(i + vec3(1, 0, 1)), f.x), mix(dHash(i + vec3(0, 1, 1)), dHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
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

/** Surface kinds of the fortification models (first component of `aMat`; the second is wear, 0..1). */
export const FortMat = { Concrete: 0, Steel: 1, Burlap: 2, Wood: 3, Sheet: 4, Flag: 5 } as const;

const CONCRETE_GLSL = /* glsl */ `
/** Weathered cast concrete. uv in world units (v = height above the foot for walls). Returns shade; h = relief. */
vec3 dConcrete(vec3 base, vec3 p, vec2 uv, float up, float foot, float wear, float fine, out float h) {
  float big = dFbm(p * 1.3);
  float mid = dFbm(p * 5.0 + 9.0);
  vec3 c = base * (0.8 + 0.42 * big) * (0.9 + 0.2 * mid);
  h = 0.0;
  float wall = 1.0 - up;
  // Lift lines and tie holes left by the formwork.
  float ln = abs(fract(uv.y / 0.36 + 0.5) - 0.5) * 0.36;
  float line = (1.0 - smoothstep(0.003, 0.009, ln)) * wall;
  vec2 tq = vec2(fract(uv.x * 2.0) - 0.5, fract(uv.y / 0.36) - 0.5) * vec2(0.5, 0.36);
  float hole = (1.0 - smoothstep(0.011, 0.016, length(tq))) * wall;
  // Rain streaks running down from the top, rust under some of the tie holes.
  float streak = dNoise(vec3(uv.x * 13.0, uv.y * 0.7, 3.0)) * dNoise(vec3(uv.x * 37.0, uv.y * 1.1, 8.0));
  c *= 1.0 - wall * smoothstep(0.28, 0.6, streak) * 0.42 * smoothstep(0.1, 1.3, foot);
  float rid = dHash(vec3(floor(uv.x * 2.0), floor(uv.y / 0.36), 5.0));
  float rust = step(0.72, rid) * (1.0 - smoothstep(0.004, 0.022, abs(tq.x + (mid - 0.5) * 0.02))) * smoothstep(0.02, -0.12, tq.y) * wall;
  c = mix(c, vec3(0.34, 0.17, 0.08), rust * 0.5);
  // Hairline cracks.
  float cr = abs(dFbm(p * 2.1 + 31.0) - 0.5);
  float crack = (1.0 - smoothstep(0.0006, 0.0034, cr)) * smoothstep(0.58, 0.74, dNoise(p * 0.8 + 4.0)) * 0.7;
  // Air bubbles and pitting.
  float pit = smoothstep(0.74, 0.84, dNoise(p * 58.0)) * fine;
  c *= 1.0 - 0.45 * line - 0.6 * hole - 0.45 * crack - 0.3 * pit;
  // Broken edges show pale, gritty aggregate.
  float grit = dNoise(p * 90.0);
  c = mix(c, vec3(0.52, 0.45, 0.36) * (0.7 + 0.6 * grit), wear * 0.6);
  // Blown sand sticks to the foot of the wall and settles on top.
  float sand = (1.0 - smoothstep(0.0, 0.42, foot + (mid - 0.5) * 0.35)) * 0.75;
  sand = max(sand, up * smoothstep(0.42, 0.62, mid) * 0.65);
  c = mix(c, vec3(0.62, 0.47, 0.29), sand);
  h = mid * 0.008 - line * 0.006 - hole * 0.012 - crack * 0.006 - pit * 0.003 + wear * grit * 0.008;
  return c;
}
vec2 dWallUv(vec3 p, vec3 n) {
  return abs(n.y) > 0.7 ? p.xz : abs(n.x) > abs(n.z) ? vec2(p.z, p.y) : vec2(p.x, p.y);
}
`;

/** Flags in the wind (a flag's wear value is the distance from the pole). */
export const FLAG_WAVE = /* glsl */ `
if (aMat.x > 4.5) {
  float fw = uTime * 5.0 - aMat.y * 7.0 + modelMatrix[3].x;
  transformed.z += sin(fw) * 0.07 * aMat.y;
  transformed.y += cos(fw * 0.7) * 0.02 * aMat.y - aMat.y * aMat.y * 0.05;
}
`;

/** Shared by all fortification materials: seconds, for flags in the wind. */
export const fortTime = { value: 0 };

/** Walls, towers and sandbags up close: worn concrete, rusty steel, burlap, planks, corrugated sheet, flags. */
export function fortMaterial(team: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  const uTeam = { value: new THREE.Color(team) };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTeam = uTeam;
    shader.uniforms.uTime = fortTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aMat;\nuniform float uTime;\nvarying vec2 vMat;\nvarying vec3 vFP;\nvarying vec3 vFN;\nvarying float vFoot;',
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vMat = aMat;
${FLAG_WAVE}vec4 fp = vec4(transformed, 1.0);
vec3 fn = objectNormal;
#ifdef USE_INSTANCING
fp = instanceMatrix * fp;
fn = mat3(instanceMatrix) * fn;
#endif
vFoot = fp.y + modelMatrix[3].y;
fp = modelMatrix * fp;
vFP = fp.xyz;
vFN = normalize(mat3(modelMatrix) * fn);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec2 vMat;\nvarying vec3 vFP;\nvarying vec3 vFN;\nvarying float vFoot;\nuniform vec3 uTeam;\n${NOISE_GLSL}${CONCRETE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float fKind = floor(vMat.x + 0.5);
float fPix = length(fwidth(vFP));
float fFine = 1.0 - smoothstep(0.003, 0.014, fPix);
float fH = 0.0;
float fRough = 0.95;
{
  vec3 c = diffuseColor.rgb;
  vec3 p = vFP;
  float big = dFbm(p * 3.0);
  if (fKind < 0.5) {
    vec3 n = normalize(vFN);
    c = dConcrete(c, p, dWallUv(p, n), smoothstep(0.6, 0.85, n.y), vFoot, vMat.y, fFine, fH);
  } else if (fKind < 1.5) {
    float r = dFbm(p * 14.0);
    float rust = smoothstep(0.45, 0.62, r + vMat.y * 0.2);
    c = mix(c * (0.8 + 0.4 * big), mix(vec3(0.23, 0.1, 0.05), vec3(0.4, 0.2, 0.09), dNoise(p * 60.0)), rust * 0.8);
    fRough = mix(0.5, 0.95, rust);
    fH = rust * dNoise(p * 90.0) * 0.003;
  } else if (fKind < 2.5) {
    float weave = sin(p.x * 420.0 + p.z * 420.0) * sin(p.y * 520.0);
    c *= (0.72 + 0.5 * big) * (1.0 + 0.12 * weave * fFine);
    c = mix(c, c * vec3(0.6, 0.55, 0.5), smoothstep(0.55, 0.7, dFbm(p * 7.0 + 3.0)) * 0.6);
    fH = dNoise(p * 38.0) * 0.006 + weave * 0.0007 * fFine;
  } else if (fKind < 3.5) {
    float grain = dNoise(p * vec3(9.0, 70.0, 9.0)) * 0.6 + dNoise(p * vec3(30.0, 160.0, 30.0)) * 0.4;
    c *= (0.62 + 0.6 * grain) * (0.8 + 0.4 * big);
    fH = grain * 0.004;
  } else if (fKind < 4.5) {
    float r = dFbm(p * vec3(6.0, 6.0, 2.0) + 2.0);
    float rust = smoothstep(0.42, 0.66, r);
    c = mix(c * (0.75 + 0.45 * big), mix(vec3(0.2, 0.085, 0.045), vec3(0.42, 0.2, 0.09), dNoise(p * 25.0)), rust * 0.9);
    fRough = mix(0.55, 0.95, rust);
  } else {
    c = uTeam * (0.75 + 0.3 * big);
    c *= 1.0 - 0.35 * smoothstep(0.55, 0.75, dFbm(p * 9.0));
    fH = dNoise(p * 24.0) * 0.004;
  }
  if (fKind > 0.5 && fKind < 4.5) {
    float up = smoothstep(0.35, 0.8, vFN.y);
    float d = max(up * 0.45, 0.6 * (1.0 - smoothstep(0.0, 0.35, vFoot))) * smoothstep(0.3, 0.7, big);
    c = mix(c, vec3(0.62, 0.47, 0.29), d);
  }
  diffuseColor.rgb = c;
}`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = fRough;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = dBump(-vViewPosition, normal, fH);');
  };
  mat.customProgramCacheKey = () => 'closeup-fort';
  return mat;
}

/**
 * Weather the plain building material when seen up close: stains, streaks and settled dust, so the
 * buildings without a detailed model don't look like clean plastic next to those that have one.
 * `close` fades it in (0 leaves the overview exactly as it was).
 */
export function weatherBuildings(mat: THREE.MeshLambertMaterial, close: { value: number }): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uClose = close;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFP;\nvarying vec3 vFN;\nvarying float vFoot;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vec4 fp = vec4(transformed, 1.0);
vec3 fn = objectNormal;
vFoot = transformed.y;
#ifdef USE_INSTANCING
fp = instanceMatrix * fp;
fn = mat3(instanceMatrix) * fn;
#endif
vFP = (modelMatrix * fp).xyz;
vFN = normalize(mat3(modelMatrix) * fn);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vFP;\nvarying vec3 vFN;\nvarying float vFoot;\nuniform float uClose;\n${NOISE_GLSL}${CONCRETE_GLSL}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float fH = 0.0;
if (uClose > 0.01) {
  vec3 n = normalize(vFN);
  float fine = 1.0 - smoothstep(0.003, 0.014, length(fwidth(vFP)));
  vec3 c = dConcrete(diffuseColor.rgb, vFP, dWallUv(vFP, n), smoothstep(0.6, 0.85, n.y), vFoot, 0.0, fine, fH);
  diffuseColor.rgb = mix(diffuseColor.rgb, c, uClose);
}`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (uClose > 0.01) normal = dBump(-vViewPosition, normal, fH * uClose);');
  };
  mat.customProgramCacheKey = () => 'weathered-building';
}
