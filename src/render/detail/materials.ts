import * as THREE from 'three';
import { HATS, LOOKS, OPERATORS } from '../looks';
import { Mat } from './soldierModel';
import { FLIPS, HINGE } from './operatorModel';
import { NOISE_LOOKUP, noiseUniform } from '../noise';
import { shadowMaterial } from '../shadowShaders';
import { richKey } from '../rich/look';
import { addSky } from './sky';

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

/** Reads a person's bones from the crowd's texture (see `Crowd`) and moves the point with them. */
const BONE_PARS = /* glsl */ `
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute float aRow;
uniform highp sampler2D tBones;
vec4 bone0, bone1, bone2;
void readBones() {
  bone0 = bone1 = bone2 = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    float w = skinWeight[k];
    if (w <= 0.0) continue;
    int x = int(skinIndex[k] + 0.5) * 3;
    int y = int(aRow + 0.5);
    bone0 += w * texelFetch(tBones, ivec2(x, y), 0);
    bone1 += w * texelFetch(tBones, ivec2(x + 1, y), 0);
    bone2 += w * texelFetch(tBones, ivec2(x + 2, y), 0);
  }
}
`;
const boneMove = (p: string): string => `transformed = vec3(dot(bone0, vec4(${p}, 1.0)), dot(bone1, vec4(${p}, 1.0)), dot(bone2, vec4(${p}, 1.0)));`;

/**
 * Civilians: which of the looks someone has comes in on top of their tint's fourth number (2 and up), and which
 * part of them this is in `aMat.y` below zero (see `Part`). Their hat is one shape, pulled into the kind they wear.
 */
const LOOK_PARTS = 5;
const LOOK_GLSL = /* glsl */ `
uniform vec4 uLooks[${LOOKS.length * LOOK_PARTS}];
vec4 lookPart(float part) { return uLooks[int(aTint.a - 1.5) * ${LOOK_PARTS} + int(part + 0.5) - 1]; }
vec3 hatShape(vec3 p, float hat) {
  float low = smoothstep(1.735, 1.695, p.y);
  if (hat > 2.5) {
    p.z = min(p.z, 0.105);
    p.xz *= 1.0 + 0.85 * low;
  } else if (hat > 1.5) {
    // Bareheaded: a head of hair, close at the sides and down to the neck at the back.
    p.z = min(p.z, 0.072);
    p.y -= 0.075 * low * smoothstep(0.03, -0.06, p.z);
    p.xz *= 0.97;
  } else if (hat > 0.5) {
    p.z = min(p.z, 0.088);
    p.y -= 0.15 * low * smoothstep(0.03, -0.05, p.z);
  }
  return p;
}
`;
/** The looks as numbers for the graphics card: skin, hair, beard, hat (with its kind), trousers. */
function lookColors(): THREE.Vector4[] {
  const c = new THREE.Color();
  const v = (hex: number, w = 0): THREE.Vector4 => (c.setHex(hex), new THREE.Vector4(c.r, c.g, c.b, w));
  return LOOKS.flatMap((l) => [v(l.skin), v(l.hair), v(l.beard ? l.hair : l.skin), v(l.hatColor, HATS.indexOf(l.hat)), v(l.trousers)]);
}

/**
 * Operators: their tint's fourth number is 20 and up, their look, and `aMat.y` of -10 and below says which part of
 * the body this is (`KIT` in `operatorModel.ts`): its colour, what it's made of, and how much of the
 * team colour shows from above (up close there's only a hint of it, and patches).
 * The goggles hang in front of the eyes at night and swing up on their hinge by day.
 */
const KIT_PARTS = 11;
const KIT_GLSL = /* glsl */ `
uniform vec4 uKit[${OPERATORS.length * KIT_PARTS}];
vec4 kitPart(float part) { return uKit[int(aTint.a - 19.5) * ${KIT_PARTS} + int(part + 0.5)]; }
`;
const SWING_GLSL = /* glsl */ `
uniform float uGoggles;
const vec3 HINGE = vec3(${HINGE.map((v) => v.toFixed(4)).join(', ')});
vec3 swing(vec3 p) {
  float a = (1.0 - uGoggles) * 2.35;
  float s = sin(a);
  float c = cos(a);
  return vec3(p.x, p.y * c + p.z * s, p.z * c - p.y * s);
}
// They slide up their arm first, to sit close to the helmet.
vec3 stowed(vec3 p) { return HINGE + swing(p - HINGE + vec3(0.0, (1.0 - uGoggles) * 0.034, 0.0)); }
`;
function kitColors(): THREE.Vector4[] {
  const c = new THREE.Color();
  const v = (hex: number, mat: number, team = 0): THREE.Vector4 => (c.setHex(hex), new THREE.Vector4(c.r, c.g, c.b, mat + team));
  return OPERATORS.flatMap((o) => [
    v(o.cloth, Mat.Camo),
    v(o.shirt, Mat.Cloth, 0.3),
    v(o.carrier, Mat.Nylon, 0.5),
    v(o.pouch, Mat.Nylon, 0.3),
    v(o.strap, Mat.Nylon, 0.25),
    v(o.hard, Mat.Hard),
    v(o.mag, Mat.Hard),
    v(o.glove, Mat.Nylon),
    v(o.boot, Mat.Nylon),
    o.rolled ? v(o.skin, Mat.Skin) : v(o.cloth, Mat.Camo),
    v(o.light, Mat.Plain),
  ]);
}

type Bones = { value: THREE.Texture };

/** What the crowd draws into the shadow map. */
export function soldierShadow(bones: Bones, goggles: { value: number }): THREE.Material {
  const pars = `in vec2 aMat;\n${SWING_GLSL}\n${BONE_PARS.replace(/^attribute/gm, 'in')}`;
  return shadowMaterial(pars, `readBones();\nvec3 worn = position;\nif (aMat.x > ${FLIPS - 0.5}) worn = stowed(position);\n${boneMove('worn')}`, { tBones: bones, uGoggles: goggles });
}

/**
 * Material for the sculpted people: camouflage and weave on cloth, webbing texture on nylon, dust rising
 * from the boots, worn edges on hard parts, gloss on glasses. Each person's tint colours the parts marked
 * for it; `bold` makes that stronger.
 */
export function soldierMaterial(bones: Bones, bold: { value: number }, goggles: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const looks = { value: lookColors() };
  const kit = { value: kitColors() };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tNoise = noiseUniform;
    shader.uniforms.tBones = bones;
    shader.uniforms.uBold = bold;
    shader.uniforms.uLooks = looks;
    shader.uniforms.uKit = kit;
    shader.uniforms.uGoggles = goggles;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 aMat;\nattribute vec4 aTint;\nvarying vec3 vMat;\nvarying vec3 vRest;\nvarying vec4 vTint;\n${BONE_PARS}\n${LOOK_GLSL}\n${KIT_GLSL}\n${SWING_GLSL}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
bool operator_ = aTint.a > 19.0;
bool goggles = aMat.x > ${FLIPS - 0.5};
vMat = vec3(goggles ? aMat.x - ${FLIPS}.0 : aMat.x, max(aMat.y, 0.0), operator_ ? 1.0 : 0.0);
if (aMat.y < -9.5) {
  vec4 k = kitPart(-aMat.y - 10.0);
  vColor.rgb *= k.rgb;
  vMat.xy = vec2(floor(k.a), fract(k.a));
} else if (aMat.y < -0.5) vColor.rgb = lookPart(-aMat.y).rgb;
else if (aTint.a > 1.5 && !operator_ && aMat.y > 0.9) vColor.rgb = aTint.rgb * 0.8;`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nreadBones();\nif (goggles) objectNormal = swing(objectNormal);\nobjectNormal = vec3(dot(bone0.xyz, objectNormal), dot(bone1.xyz, objectNormal), dot(bone2.xyz, objectNormal));')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRest = position;\nvTint = vec4(aTint.rgb, aTint.a > 1.5 ? 1.0 : aTint.a);\nvec3 worn = position;\nif (aMat.y < -3.5 && aMat.y > -4.5) worn = hatShape(position, lookPart(4.0).w);\nif (goggles) worn = stowed(position);\n${boneMove('worn')}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vMat;\nvarying vec3 vRest;\nvarying vec4 vTint;\nuniform float uBold;\nuniform float uGoggles;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float mKind = floor(vMat.x + 0.5);
// Work clothes: cloth without the camouflage.
bool mPlain = mKind > 6.5 && mKind < 7.5;
bool mCamo = mKind > 7.5 && mKind < 8.5;
bool mGlow = mKind > 8.5;
bool mCloth = mKind < 0.5 || mPlain || mCamo;
bool mNylon = mKind > 0.5 && mKind < 1.5;
bool mSkin = mKind > 1.5 && mKind < 2.5;
bool mHard = mKind > 2.5 && mKind < 3.5;
bool mMetal = mKind > 3.5 && mKind < 4.5;
bool mGlass = mKind > 5.5 && mKind < 6.5;
float mPix = length(fwidth(vRest));
float mFine = 1.0 - smoothstep(0.0012, 0.0045, mPix);
float mFolds = 1.0 - smoothstep(0.006, 0.016, mPix);
float mTeam = vMat.z > 0.5 ? vMat.y * (vMat.y > 0.6 ? 1.0 : mix(0.05, 1.0, uBold)) : mix(vMat.y, min(1.0, vMat.y * 1.45), uBold);
float mH = 0.0;
{
  vec3 c = diffuseColor.rgb;
  float big = dFbm(vRest * 11.0);
  float mid = dNoise(vRest * 47.0);
  if (mCamo) {
    // Operators: crisp patches in three tones, stretched sideways, with small sharp flecks on top.
    vec3 q = vRest * vec3(13.0, 27.0, 13.0);
    float soft = 0.012 + mPix * 3.0;
    float a = dFbm(q + 3.0);
    float b = dFbm(q * 1.31 + 19.0);
    float d = dFbm(q * 1.9 + 41.0);
    c = mix(c, c * vec3(0.63, 0.68, 0.56), smoothstep(0.5 - soft, 0.5 + soft, a));
    c = mix(c, c * vec3(1.32, 1.24, 1.12), smoothstep(0.56 - soft, 0.56 + soft, b));
    c = mix(c, diffuseColor.rgb * vec3(0.42, 0.37, 0.33), smoothstep(0.61 - soft, 0.61 + soft, d));
  } else if (vMat.z < 0.5 && !mPlain && (mCloth || (mNylon && vMat.y < 0.9 && vMat.y > 0.4))) {
    // Desert camouflage: soft-edged darker and lighter blotches.
    float a = dFbm(vRest * vec3(15.0, 21.0, 15.0) + 3.0);
    float b = dFbm(vRest * vec3(23.0, 31.0, 23.0) + 19.0);
    float s = mCloth ? 1.0 : 0.55;
    c = mix(c, c * vec3(0.66, 0.6, 0.52), smoothstep(0.54, 0.6, a) * 0.8 * s);
    c = mix(c, c * vec3(1.3, 1.27, 1.2), smoothstep(0.58, 0.64, b) * 0.6 * s);
  }
  // Team colour goes over the camouflage so its pattern still shows.
  float lum = dot(c, vec3(0.3, 0.59, 0.11));
  vec3 tc = vMat.y > 0.9 ? vTint.rgb * 0.8 : vTint.rgb * (0.35 + lum * 1.9);
  c = mix(mix(c, vec3(lum), mTeam * 0.8), tc, mTeam);
  if (vMat.z < 0.5 && (mCloth || mNylon)) c *= vMat.y > 0.9 ? sqrt(vTint.a) : vTint.a;
  c *= 0.86 + 0.28 * big;
  if (mCloth || mNylon) {
    float weave = mCloth ? sin(vRest.x * 1900.0) * sin(vRest.y * 1900.0) * 0.5 : sin(vRest.y * 1150.0 + sin(vRest.x * 900.0));
    c *= 1.0 + (mCloth ? 0.06 : 0.03) * weave * mFine;
    mH = (dNoise(vRest * 62.0) * 0.0016 + dNoise(vRest * 130.0) * 0.0006) + weave * 0.00018 * mFine;
  } else if (mSkin) {
    c *= vec3(1.0, 0.94 + 0.08 * mid, 0.92 + 0.1 * mid);
    c = mix(c, c * vec3(0.72, 0.62, 0.55), smoothstep(1.645, 1.6, vRest.y) * 0.5);
    // Hair runs in strands.
    float hair = smoothstep(0.004, 0.016, vMat.y);
    float strand = dNoise(vRest * vec3(260.0, 34.0, 260.0));
    c *= 1.0 + hair * (strand - 0.45) * 1.5;
    mH = hair * strand * 0.0025;
  } else if (mHard || mMetal) {
    float scuff = smoothstep(0.62, 0.8, dFbm(vRest * 60.0));
    c = mix(c, c * 1.7 + 0.03, scuff * 0.55);
  }
  // Dust: heavy on the boots, thinning up the legs, and settled wherever it can lie.
  float dust = (1.0 - smoothstep(0.02, 0.62, vRest.y)) * 0.55 + 0.1;
  dust *= smoothstep(0.25, 0.75, big + mid * 0.25);
  // (The rifle is modelled at ground level, so height says nothing about how dusty it is.)
  if (mHard || mMetal) dust = 0.12 * big;
  else if (mKind > 4.5 && !mCloth) dust *= 0.45;
  // (Operators look after their things.)
  dust *= 1.0 - (0.86 - 0.36 * smoothstep(0.02, 0.2, lum)) * vMat.z;
  if (!mGlass && !mGlow) c = mix(c, vec3(0.62, 0.5, 0.33), clamp(dust, 0.0, 0.7));
  diffuseColor.rgb = c;
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = mGlass ? 0.12 : mMetal ? 0.38 : mHard ? 0.52 : mSkin ? 0.58 : mNylon ? 0.82 : 0.95;`,
      )
      // The strobe on our helmets, lit at night (theirs would rather not be seen).
      .replace('#include <emissivemap_fragment>', 'if (mGlow && vTint.b > vTint.r) totalEmissiveRadiance += vTint.rgb * uGoggles * 2.5;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mMetal ? 0.75 : 0.0;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = dBump(-vViewPosition, normal, mH * mFolds);')
      .replace(
        '#include <opaque_fragment>',
        // Cloth fuzz catches the light at grazing angles.
        `if (mCloth || mNylon) {
  float fz = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
  outgoingLight += diffuseColor.rgb * fz * 0.35 * reflectedLight.indirectDiffuse;
}
#include <opaque_fragment>`,
      );
    addSky(shader, true);
  };
  const program = `crowd${richKey()}`;
  mat.customProgramCacheKey = () => program;
  return mat;
}
