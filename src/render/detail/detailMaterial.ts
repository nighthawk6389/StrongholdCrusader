import * as THREE from 'three';
import { noiseUniform } from '../noise';
import { NOISE_GLSL } from './materials';
import { RICH, richKey } from '../rich/look';
import { addSky } from './sky';
import { Surface, TILE } from './surfaces';

/** What your side has in view (the big maps): everything else lies in shade. */
export const SIGHT = {
  tSight: { value: null as THREE.Texture | null },
  uSightK: { value: 0 },
  uSightSize: { value: new THREE.Vector2(1, 1) },
};
export const SIGHT_PARS = /* glsl */ `
uniform sampler2D tSight;
uniform float uSightK;
uniform vec2 uSightSize;
vec3 inShade(vec3 c, vec2 at) {
  if (uSightK < 0.01) return c;
  float k = (1.0 - smoothstep(0.12, 0.7, texture2D(tSight, clamp(at / uSightSize, 0.0, 1.0)).r)) * uSightK;
  return c * mix(vec3(1.0), vec3(0.66, 0.68, 0.76), k);
}
`;

/** Shared by all detailed materials. */
export const detailUniforms = {
  tSurf: { value: null as THREE.Texture | null },
  /** Seconds, for flags in the wind. */
  uTime: { value: 0 },
  /** 0 by day, 1 when lamps are on. */
  uLamps: { value: 0 },
  tNoise: noiseUniform,
  ...SIGHT,
};

/** Per surface: texture layer (-1 none), roughness, metalness, relief strength. */
const LOOK: [number, number, number, number][] = [];
LOOK[Surface.Concrete] = [0, 0.93, 0, 1];
LOOK[Surface.Plaster] = [1, 0.95, 0, 1];
LOOK[Surface.Paint] = [2, 0.55, 0.05, 1];
LOOK[Surface.Rust] = [3, 0.92, 0.1, 1.2];
LOOK[Surface.Sheet] = [4, 0.6, 0.25, 1];
LOOK[Surface.Wood] = [5, 0.88, 0, 1.1];
LOOK[Surface.Canvas] = [6, 0.97, 0, 1];
LOOK[Surface.Bark] = [7, 0.96, 0, 1.2];
LOOK[Surface.Rock] = [8, 0.94, 0, 1.1];
LOOK[Surface.Asphalt] = [9, 0.95, 0, 1];
LOOK[Surface.Block] = [10, 0.95, 0, 1];
LOOK[Surface.Cloth] = [11, 0.96, 0, 1];
LOOK[Surface.Glass] = [-1, 0.08, 0.1, 0];
LOOK[Surface.Flag] = [11, 0.95, 0, 0.6];
LOOK[Surface.Rubber] = [9, 0.9, 0, 0.25];
LOOK[Surface.TeamPaint] = [2, 0.55, 0.05, 1];
LOOK[Surface.TeamCanvas] = [6, 0.97, 0, 1];
LOOK[Surface.Lamp] = [-1, 0.4, 0, 0];
LOOK[Surface.Cast] = [0, 0.93, 0, 1];
LOOK[Surface.Skin] = [-1, 0.6, 0, 0];
LOOK[Surface.Steel] = [2, 0.38, 0.75, 0.8];
LOOK[Surface.Leaf] = [-1, 0.75, 0, 0];
LOOK[Surface.Dirt] = [9, 0.98, 0, 0.7];

const n = LOOK.length;
const list = (type: string, v: (string | number)[]): string => `${type}[${v.length}](${v.join(', ')})`;
const f = (v: number): string => (Number.isInteger(v) ? v.toFixed(1) : String(v));

const TABLES = /* glsl */ `
const int D_LAYER[${n}] = ${list('int', LOOK.map((l) => l[0]))};
const vec3 D_LOOK[${n}] = ${list('vec3', LOOK.map((l) => `vec3(${f(l[1])}, ${f(l[2])}, ${f(l[3])})`))};
const float D_TILE[${n}] = ${list('float', LOOK.map((l) => f(l[0] < 0 ? 1 : TILE[l[0]])))};
`;

const VERTEX_PARS = /* glsl */ `
attribute vec2 aMat;
uniform float uTime;
varying vec2 vMat;
varying vec3 vDP;
varying vec3 vDN;
varying float vFoot;
#ifdef LOCAL_SPACE
varying vec3 vDX;
varying vec3 vDY;
#endif
`;

/** Texture space is the world for things that stay put, and the model's own space for things that move. */
const VERTEX = /* glsl */ `
vMat = aMat;
if (abs(aMat.x - ${Surface.Flag}.0) < 0.5) {
  float fw = uTime * 5.0 - aMat.y * 7.0 + modelMatrix[3].x;
  transformed.z += sin(fw) * 0.07 * aMat.y;
  transformed.y += cos(fw * 0.7) * 0.02 * aMat.y - aMat.y * aMat.y * 0.05;
} else if (abs(aMat.x - ${Surface.Leaf}.0) < 0.5) {
  // Crowns sway slowly, leaves flutter.
  vec2 at = modelMatrix[3].xz;
#ifdef USE_INSTANCING
  at += instanceMatrix[3].xz;
#endif
  float ph = at.x * 0.7 + at.y * 0.5;
  float up = max(position.y - 0.3, 0.0);
  transformed.x += (sin(uTime * 1.1 + ph) * 0.014 + sin(uTime * 2.7 + ph * 2.0) * 0.005) * up + sin(uTime * 6.0 + position.z * 31.0 + position.y * 17.0) * 0.004;
  transformed.z += cos(uTime * 0.9 + ph * 1.3) * 0.009 * up;
}
#ifdef LOCAL_SPACE
vDP = position;
vDN = normal;
vFoot = position.y;
mat3 dBasis = mat3(modelViewMatrix);
#ifdef USE_INSTANCING
dBasis = dBasis * mat3(instanceMatrix);
#endif
vDX = normalize(dBasis[0]);
vDY = normalize(dBasis[1]);
#else
vec4 dp = vec4(transformed, 1.0);
vec3 dn = normal;
#ifdef USE_INSTANCING
dp = instanceMatrix * dp;
dn = mat3(instanceMatrix) * dn;
#endif
vFoot = dp.y;
dp = modelMatrix * dp;
#ifdef USE_INSTANCING
vFoot += modelMatrix[3].y - (modelMatrix * instanceMatrix)[3].y;
#endif
vDP = dp.xyz;
vDN = mat3(modelMatrix) * dn;
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray tSurf;
uniform vec3 uTeam;
uniform float uLamps;
uniform vec3 uDust;
uniform float uLift;
uniform float uDusty;
uniform float uClean;
uniform float uBurnt;
varying vec2 vMat;
varying vec3 vDP;
varying vec3 vDN;
varying float vFoot;
#ifdef LOCAL_SPACE
varying vec3 vDX;
varying vec3 vDY;
#endif
${NOISE_GLSL}
${TABLES}
vec3 dGrad = vec3(0.0);
float dRough = 0.9;
float dMetal = 0.0;
vec3 dGlow = vec3(0.0);
`;

const FRAGMENT = /* glsl */ `
{
  int kind = int(vMat.x + 0.5);
  float wear = vMat.y;
  int layer = D_LAYER[kind];
  vec3 look = D_LOOK[kind];
  dRough = look.x;
  dMetal = look.y;
  vec3 c = diffuseColor.rgb;
  vec3 n = normalize(vDN);
  // Project the texture from the three axes, using only those that matter here.
  vec4 t = vec4(0.5);
#ifdef FAR
  if (layer >= 0) {
    vec3 p = vDP / D_TILE[kind];
    vec3 w = abs(n);
    mat3 q = mat3(p, dFdx(p), dFdy(p));
    if (w.x > w.z && w.x >= w.y) q = mat3(q[0].zyx, q[1].zyx, q[2].zyx);
    else if (w.y > w.z) q = mat3(q[0].xzy, q[1].xzy, q[2].xzy);
    t = textureGrad(tSurf, vec3(q[0].xy, float(layer)), q[1].xy, q[2].xy);
  }
#else
  if (layer >= 0) {
    vec3 p = vDP / D_TILE[kind];
    vec3 px = dFdx(p);
    vec3 py = dFdy(p);
    vec3 b = n * n;
    b *= b;
    b *= b;
    // Relative to the strongest: on an exact diagonal all three are tiny, and one must always be left.
    b = max(b - 0.05 * max(b.x, max(b.y, b.z)), 0.0);
    b /= b.x + b.y + b.z;
    t = vec4(0.0);
    float l = float(layer);
    if (b.x > 0.0) { vec4 s = textureGrad(tSurf, vec3(p.zy, l), px.zy, py.zy); t += s * b.x; dGrad.zy += (s.rg - 0.5) * b.x; }
    if (b.y > 0.0) { vec4 s = textureGrad(tSurf, vec3(p.xz, l), px.xz, py.xz); t += s * b.y; dGrad.xz += (s.rg - 0.5) * b.y; }
    if (b.z > 0.0) { vec4 s = textureGrad(tSurf, vec3(p.xy, l), px.xy, py.xy); t += s * b.z; dGrad.xy += (s.rg - 0.5) * b.z; }
    dGrad *= 2.5 * look.z;
  }
#endif
  // Broad, slow variation, so no two walls look the same.
  float big = lookNoise(vDP * 1.1 + 3.0) * 0.6 + lookNoise(vDP * 2.9) * 0.4;
  float mid = lookNoise(vDP * 7.0 + 9.0);
  float side = 1.0 - smoothstep(0.55, 0.85, abs(n.y));
  float dip = 0.62 + 0.76 * t.b;
  if (kind == ${Surface.Paint} || kind == ${Surface.TeamPaint} || kind == ${Surface.Steel}) {
    if (kind == ${Surface.TeamPaint}) c = uTeam;
    // t.a = how worn; more wear brings out primer, then rust.
    float lv = t.a + (wear - 0.35) * 0.55 + (big - 0.5) * 0.3;
    float bare = smoothstep(0.62, 0.7, lv);
    float rust = smoothstep(0.72, 0.9, lv + (mid - 0.5) * 0.2);
    c *= 0.82 + 0.36 * big;
    c = mix(c, kind == ${Surface.Steel} ? c * 1.6 + 0.02 : c * 0.55 + 0.05, bare * 0.8);
    c = mix(c, mix(vec3(0.2, 0.085, 0.04), vec3(0.4, 0.19, 0.085), mid), rust * 0.85);
    dRough = mix(dRough, 0.93, rust);
    dMetal *= 1.0 - rust;
    // Rust weeps down from chips.
    float weep = lookNoise(vec3(vDP.x * 16.0, vDP.y * 1.1, vDP.z * 16.0)) * side;
    c = mix(c, c * vec3(0.72, 0.52, 0.4), smoothstep(0.62, 0.85, weep) * (0.25 + 0.6 * wear));
    c *= dip;
  } else if (kind == ${Surface.Sheet}) {
    float lv = t.a + (wear - 0.3) * 0.7 + (big - 0.5) * 0.35;
    float rust = smoothstep(0.42, 0.72, lv);
    c = mix(c * (0.8 + 0.35 * big), mix(vec3(0.19, 0.08, 0.042), vec3(0.4, 0.2, 0.09), mid), rust * 0.9) * dip;
    dRough = mix(dRough, 0.95, rust);
    dMetal *= 1.0 - rust;
  } else if (kind == ${Surface.Rust}) {
    c *= mix(vec3(0.62, 0.5, 0.42), vec3(1.35, 1.2, 1.05), t.a) * (0.75 + 0.5 * big) * dip;
  } else if (kind == ${Surface.Glass}) {
    float grime = smoothstep(0.35, 0.8, big * 0.6 + mid * 0.4);
    c = mix(c, uDust * 0.6, 0.12 + 0.35 * grime);
    dRough = 0.06 + 0.5 * grime;
    dGlow = vec3(1.0, 0.62, 0.3) * wear * uLamps * 0.9;
  } else if (kind == ${Surface.Lamp}) {
    dGlow = c * (0.12 + 3.2 * uLamps);
  } else if (kind == ${Surface.Skin}) {
    c *= 0.88 + 0.2 * mid;
  } else if (kind == ${Surface.Leaf}) {
    // Leaves: each a little different, darker deep inside the crown (the wear value).
    c *= (0.7 + 0.6 * lookNoise(vDP * 23.0)) * (1.0 - 0.6 * wear) * (0.85 + 0.3 * big);
  } else {
    if (kind == ${Surface.Flag} || kind == ${Surface.TeamCanvas}) c = uTeam * (0.75 + 0.3 * big);
    float tone = 1.0 + (t.a - 0.5) * 1.5;
    if (kind == ${Surface.Plaster}) c = mix(vec3(0.42, 0.33, 0.24), c, smoothstep(0.24, 0.4, t.a));
    if (kind == ${Surface.Rubber}) tone = 1.0 + (t.a - 0.5) * 0.4;
    if (kind == ${Surface.Dirt}) tone = 0.9 + (t.a - 0.5) * 0.5 + (mid - 0.5) * 0.25;
    c *= max(tone, 0.12) * dip * (0.78 + 0.44 * big);
    if (kind == ${Surface.Cast}) {
      // Lift lines and tie holes left by the formwork, with a little rust under some.
      vec2 uv = vec2(abs(n.x) > abs(n.z) ? vDP.z : vDP.x, vDP.y);
      vec2 cell = vec2(uv.x * 2.0, uv.y / 0.36);
      float ln = abs(fract(cell.y + 0.5) - 0.5) * 0.36;
      float line = (1.0 - smoothstep(0.003, 0.009, ln)) * side;
      vec2 tq = (fract(cell) - 0.5) * vec2(0.5, 0.36);
      float hole = (1.0 - smoothstep(0.011, 0.016, length(tq))) * side;
      float rid = dHash(vec3(floor(cell), 5.0));
      float rust = step(0.72, rid) * (1.0 - smoothstep(0.004, 0.022, abs(tq.x + (mid - 0.5) * 0.02))) * smoothstep(0.02, -0.12, tq.y) * side;
      c = mix(c, vec3(0.34, 0.17, 0.08), rust * 0.5);
      c *= 1.0 - 0.42 * line - 0.6 * hole;
      dGrad.y += (fract(cell.y + 0.5) > 0.5 ? 1.0 : -1.0) * line * 0.5;
    }
    if (kind == ${Surface.Concrete} || kind == ${Surface.Cast} || kind == ${Surface.Plaster} || kind == ${Surface.Block}) {
      // Rain streaks from the top; broken edges show pale, gritty aggregate.
      vec2 su = vec2((n.x * vDP.z - n.z * vDP.x) * 13.0 + 40.0, vDP.y * 0.7);
#ifdef FAR
      float streak = lookNoise(su) * 0.5;
#else
      float streak = lookNoise(su) * lookNoise(su * vec2(2.9, 1.6) + 7.0);
#endif
      c *= 1.0 - side * smoothstep(0.28, 0.6, streak) * 0.42 * smoothstep(0.1, 1.3, vFoot);
      c = mix(c, vec3(0.52, 0.45, 0.36) * (0.55 + 0.9 * t.a), wear * 0.6);
    }
  }
  // Blown sand sticks to the foot of things and settles wherever it can lie.
  if (kind != ${Surface.Lamp} && kind != ${Surface.Flag}) {
#ifdef FAR
    float speck = 0.5;
#else
    float speck = lookNoise(vDP * 31.0) * 0.6 + lookNoise(vDP * 83.0) * 0.4;
#endif
    float rough = (speck - 0.5) * 0.7 + (0.5 - t.b) * 0.5;
    float d = (1.0 - smoothstep(0.0, 0.34, vFoot + uLift + (mid - 0.5) * 0.22 + rough * 0.3)) * 0.8;
    d = max(d, uDusty * (0.6 + 0.8 * big + rough));
#ifdef RICH
    // (A thin even film, thicker in the hollows and in long soft drifts, rather than in blots.)
    float film = 0.2 + 0.34 * smoothstep(0.3, 0.9, lookNoise(vDP * vec3(0.9, 1.0, 2.6) + 5.0)) + 0.5 * (0.5 - t.b) + 0.16 * (speck - 0.5);
    d = max(d, (1.0 - uClean) * smoothstep(0.55, 0.95, n.y) * clamp(film, 0.0, 0.6));
#else
    d = max(d, (1.0 - uClean) * smoothstep(0.45, 0.85, n.y) * smoothstep(0.42, 0.66, mid * 0.45 + big * 0.55 + rough * 0.5) * 0.62);
#endif
    if (kind == ${Surface.Glass} || kind == ${Surface.Leaf}) d *= 0.4;
    if (kind == ${Surface.Canvas} || kind == ${Surface.TeamCanvas} || kind == ${Surface.Cloth}) d *= 0.45;
    if (kind == ${Surface.Dirt}) d = 0.35 + 0.4 * big;
    c = mix(c, uDust * (0.85 + 0.3 * t.a), d);
    dRough = mix(dRough, 0.97, d);
    dMetal *= 1.0 - d;
  }
  if (uBurnt > 0.5) {
    c = mix(vec3(0.022, 0.02, 0.018), vec3(0.13, 0.06, 0.03), smoothstep(0.5, 0.75, big * 0.7 + mid * 0.3)) * (0.7 + 0.6 * t.a);
    dRough = 0.95;
    dMetal = 0.0;
    dGlow = vec3(0.0);
  }
  diffuseColor.rgb = c;
}
`;

export interface DetailOptions {
  team?: number;
  /** Things that move carry their texture with them. */
  local?: boolean;
  /** Height of the part's origin above the ground (sand only sticks near the ground). */
  lift?: number;
  /** Dust everywhere, 0..1: wheels and tracks. */
  dusty?: number;
  /** No sand settling on top: things that fly. */
  clean?: boolean;
  side?: THREE.Side;
  /** Cheaper shading for things seen from afar: no gloss, no relief, no fine grit. */
  far?: boolean;
  /** Gutted by fire. */
  burnt?: boolean;
  /** Melts away right in front of the camera (branches, when the camera backs into a tree). */
  parts?: boolean;
}

const cache = new Map<string, THREE.Material>();

/** The material for every detailed model part: what it looks like comes from the `aMat` attribute. */
export function detailMaterial(o: DetailOptions = {}): THREE.Material {
  const key = [o.far ? 1 : 0, o.burnt ? 1 : 0, o.team ?? 0, o.local ? 1 : 0, o.clean ? 1 : 0, o.lift ?? 0, o.dusty ?? 0, o.side ?? 0, o.parts ? 1 : 0, richKey()].join('|');
  const hit = cache.get(key);
  if (hit) return hit;
  const side = o.side ?? THREE.FrontSide;
  const mat = o.far
    ? new THREE.MeshLambertMaterial({ vertexColors: true, side })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side });
  const uTeam = { value: new THREE.Color(o.team ?? 0xaaaaaa) };
  const uDust = { value: new THREE.Color(0.62, 0.47, 0.29) };
  mat.defines = { ...mat.defines, ...(o.local ? { LOCAL_SPACE: 1 } : {}), ...(o.far ? { FAR: 1 } : {}), ...(o.parts ? { PARTS: 1 } : {}), ...(RICH.on ? { RICH: 1 } : {}) };
  const own = { uTeam, uDust, uLift: { value: o.lift ?? 0 }, uDusty: { value: o.dusty ?? 0 }, uClean: { value: o.clean ? 1 : 0 }, uBurnt: { value: o.burnt ? 1 : 0 } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, detailUniforms, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERTEX_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAGMENT_PARS + (o.local ? '' : SIGHT_PARS))
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#ifdef PARTS
{
  float near = (length(vViewPosition) - 1.1) / 1.5;
  if (near < 1.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) > near) discard;
}
#endif
#include <color_fragment>\n` + FRAGMENT,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = dRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = dMetal;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
#ifndef FAR
{
  vec3 dn = normalize(vDN);
  vec3 g = dGrad - dot(dGrad, dn) * dn;
#ifdef LOCAL_SPACE
  g = vDX * g.x + vDY * g.y + cross(vDX, vDY) * g.z;
#else
  g = (viewMatrix * vec4(g, 0.0)).xyz;
#endif
  normal = normalize(normal - g);
}
#endif`,
      )
      .replace('#include <opaque_fragment>', (o.local ? '' : 'outgoingLight = inShade(outgoingLight, vDP.xz);\n') + '#include <opaque_fragment>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += dGlow;');
    addSky(shader, !o.far);
  };
  // One program for all teams; only the switches above make a different one.
  const program = `detail${o.local ? '-local' : ''}${o.far ? '-far' : ''}${o.parts ? '-parts' : ''}${richKey()}`;
  mat.customProgramCacheKey = () => program;
  cache.set(key, mat);
  return mat;
}
