import * as THREE from 'three';
import { Tile, type GameMap } from '../sim/map';
import type { Structure } from '../sim/structures';
import { COLORS } from './palette';
import { SIGHT, SIGHT_PARS } from './detail/detailMaterial';
import { SAND_TILE } from './detail/sandTexture';
import { NOISE_LOOKUP, noiseUniform } from './noise';
import { addGlow, RICH, richKey } from './rich/look';

/**
 * The ground's look. Each tile's surface (sand, rock, grass, oil, rubble, water bed) goes into a
 * small data texture, one texel per tile. The shader blends neighbouring tiles bilinearly, breaks the
 * edges up with world-space noise and draws the fine detail (sand ripples, rock cracks, grass clumps,
 * oil sheen) procedurally, so there are no image files and no tile grid. A second texture holds what
 * changes during a match: worn paths where units walk, packed dirt around buildings and scorch marks
 * from explosions.
 */

/** Texels per tile in the wear texture (finer than the tiles, so paths and scorch marks look round). */
const WEAR_RES = 2;
/** The same for roads, yards and tall grass. */
const KIND_RES = 2;

/** What share of the ground round each dot of the finer grid is of some kind (a little over a tile across). */
function soften(map: GameMap, is: (tile: number) => number): Float32Array {
  const [w, h] = [map.width * KIND_RES, map.height * KIND_RES];
  let a = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = is(Math.floor(Math.floor(i / w) / KIND_RES) * map.width + Math.floor((i % w) / KIND_RES));
  const K = [0.12, 0.22, 0.32, 0.22, 0.12];
  for (const step of [1, w]) {
    const b = new Float32Array(w * h);
    for (let i = 0; i < a.length; i++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += K[k + 2] * a[Math.min(a.length - 1, Math.max(0, i + k * step))];
      b[i] = s;
    }
    a = b;
  }
  return a;
}

const GROUND_PARS = /* glsl */ `
${NOISE_LOOKUP}
varying vec3 vGPos;
uniform sampler2D gSurf;
uniform sampler2D gWear;
uniform vec2 gSize;
uniform vec3 gSand;
uniform vec3 gSandLo;
uniform vec3 gWet;
uniform vec3 gRock;
uniform vec3 gRockLo;
uniform vec3 gFert;
uniform vec3 gFertDry;
uniform vec3 gOil;
uniform vec3 gRuin;
uniform vec3 gBed;
uniform vec3 gDirt;
uniform vec3 gScorch;
uniform sampler2D gLight;
uniform float gLightK;
uniform float gClose;
uniform sampler2D gGrit;
#ifdef G_RELIEF
uniform sampler2D gKind;
uniform float gPaved;
uniform vec3 gBrush;
varying float vGUp;
${SIGHT_PARS}
#endif
vec2 gSlope = vec2(0.0);

float gNoise(vec2 p) { return lookNoise(p); }
float gFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < G_OCT; i++) {
    s += a * gNoise(p);
    p = p * 2.03 + vec2(17.1, 5.3);
    a *= 0.5;
  }
  return s / (1.0 - a);
}
/** Hard-ish edge where a blended weight crosses one half, wobbled by noise so tile edges disappear. */
float gEdge(float w, float n, float soft) {
  return smoothstep(0.5 - soft, 0.5 + soft, w + (n - 0.5) * 0.7);
}

vec3 groundColor(vec2 p, float y, out float h) {
  vec2 uv = p / gSize;
  vec4 s = texture2D(gSurf, uv);
  vec4 w = texture2D(gWear, uv);
  // Past the map edge the ground turns into plain open desert.
  vec2 o = max(max(-p, p - gSize), 0.0);
  float inside = 1.0 - smoothstep(1.0, 7.0, length(o));
  s *= inside;
  w *= inside;

  float pix = length(fwidth(p));
  float fineFade = 1.0 - smoothstep(0.06, 0.22, pix);
  float macro = gNoise(p * 0.045) * 0.6 + gNoise(p * 0.13 + 7.0) * 0.4;
  float mid = gFbm(p * 0.55);
  float fine = mix(0.5, gNoise(p * 3.1), fineFade);

  // Sand: two tones in broad patches, lighter on dune crests, wind ripples and grain.
  vec3 col = mix(gSandLo, gSand, smoothstep(0.2, 0.8, macro));
  col *= 1.0 + clamp(y, -2.0, 2.5) * 0.028;
  // Ripples come and go in wind-swept patches rather than covering everything.
  float ripFade = (1.0 - smoothstep(0.035, 0.11, pix)) * smoothstep(0.35, 0.75, gNoise(p * 0.06 + 20.0));
  float rip = sin(dot(p, vec2(0.83, 0.56)) * 5.6 + mid * 4.0 + macro * 3.0);
  col *= 1.0 - 0.03 * smoothstep(0.1, 1.0, rip) * ripFade;
  col *= 0.965 + 0.07 * fine;
  h = rip * 0.02 * ripFade;

#ifdef G_RICH
  // More going on, seen from above: pale hardpan, darker gravel, scattered stones, and grit everywhere.
  col = mix(vec3(dot(col, vec3(0.3, 0.55, 0.15))), col, 0.88) * vec3(1.0, 0.975, 0.955);
  {
    float pan = smoothstep(0.56, 0.74, gFbm(p * 0.19 + 60.0));
    col = mix(col, vec3(0.67, 0.55, 0.385) * (0.92 + 0.16 * mid), pan * 0.55);
    float gravel = smoothstep(0.5, 0.68, gFbm(p * 0.27 + 90.0)) * (1.0 - pan);
    float grain = gNoise(p * 5.3 + 2.0);
    col = mix(col, vec3(0.42, 0.315, 0.21) * (0.7 + 0.6 * grain), gravel * 0.5);
    float far = 1.0 - gClose;
    vec4 g1 = texture2D(gGrit, p / (SAND_TILE * 1.9));
    vec4 g2 = texture2D(gGrit, mat2(0.8, 0.6, -0.6, 0.8) * p / (SAND_TILE * 5.7) + 0.2);
    col *= 1.0 + far * ((g1.a - 0.42) * 0.9 + (g2.a - 0.42) * 0.75);
    gSlope += far * ((g1.rg - 0.5) * 1.3 + (g2.rg - 0.5) * 0.9);
    // Stones: a dark side and a light side.
    float st = gNoise(p * 3.7 + 15.0);
    float sl = gNoise(p * 3.7 + 15.0 + vec2(0.35, 0.2));
    float stone = smoothstep(0.735, 0.775, st) * (0.4 + 0.6 * gravel);
    col = mix(col, vec3(0.5, 0.42, 0.33) * (1.0 + 2.4 * (sl - st)), stone * far * 0.85);
  }
#endif

#ifdef G_BUMP
  // Standing on it: grit, clods and wind ripples from the baked sand texture, laid twice at different
  // angles and sizes so no repeat shows, plus broad darker and lighter patches.
  if (gClose > 0.01) {
    vec2 u1 = p / SAND_TILE;
    vec2 u2 = mat2(0.8, 0.6, -0.6, 0.8) * p / (SAND_TILE * 2.7) + 0.37;
    vec4 t1 = texture2D(gGrit, u1);
    vec4 t2 = texture2D(gGrit, u2);
    vec2 s2 = (t2.rg - 0.5) * mat2(0.8, 0.6, -0.6, 0.8);
    gSlope = ((t1.rg - 0.5) * 2.5 + s2 * 1.6) * gClose;
    float tone = (t1.a - 0.42) * 1.15 + (t2.a - 0.42) * 0.7;
    vec3 rough = col * (1.0 + tone) * (0.86 + 0.3 * t1.b);
    float broad = gFbm(p * 0.8 + 40.0);
    rough = mix(rough, rough * vec3(0.8, 0.76, 0.72), smoothstep(0.5, 0.68, broad) * 0.7);
    // Less yellow than from above: the low sun already warms it.
    rough *= vec3(1.03, 0.945, 0.9);
    col = mix(col, rough, gClose);
    h *= 1.0 - gClose;
  }
#endif

  // Damp sand around the water, then the muddy bed itself.
  col = mix(col, gWet, smoothstep(0.0, 0.7, w.r) * 0.55);
  col = mix(col, gBed, gEdge(w.r, mid, 0.2));

  // Oil: a dark soaked halo, then the seep with an oily sheen.
  float oilRaw = s.b;
  col = mix(col, gOil * 1.5, smoothstep(0.0, 0.55, oilRaw) * 0.4);
  float oil = gEdge(oilRaw, mid, 0.12);
  vec3 oilC = gOil * (0.8 + 0.4 * fine) + vec3(0.035, 0.036, 0.045) * smoothstep(0.55, 0.85, gNoise(p * 1.7 + 3.0));
  col = mix(col, oilC, oil);

  // Grass around oases: dry at the fringe, lush in the middle, in clumps.
  float fert = gEdge(s.g, gNoise(p * 0.9 + 11.0), 0.2);
  if (fert > 0.001) {
    vec3 grass = mix(gFertDry, gFert, smoothstep(0.35, 0.75, mid + (s.g - 0.6) * 0.8));
    float clump = gNoise(p * 5.0);
    grass *= mix(1.0, 0.8 + 0.34 * clump, fineFade);
    col = mix(col, grass, fert);
    h += fert * clump * 0.06 * fineFade;
  }

#ifdef G_RELIEF
  // Roads: packed dirt with loose edges, or worn asphalt with sand blown over it. Yards: swept earth and rubble.
  vec4 kind = texture2D(gKind, uv) * inside;
  // The ground between tall stalks, and the shade they throw.
  float grown = smoothstep(0.2, 0.8, kind.b + (mid - 0.5) * 0.6);
  col = mix(col, gBrush * (0.72 + 0.4 * gNoise(p * 2.6)), grown * 0.72);
  float yardE = gEdge(kind.g, mid, 0.16);
  col = mix(col, mix(gDirt, gRuin, 0.45) * (0.8 + 0.22 * gNoise(p * 2.7) + 0.12 * fine), yardE * 0.85);
  float roadE = smoothstep(0.5 - mix(0.26, 0.09, gPaved), 0.5 + mix(0.26, 0.09, gPaved), kind.r + (mid - 0.5) * mix(0.42, 0.12, gPaved));
  if (roadE > 0.001) {
    vec3 track = gDirt * (0.98 + 0.16 * gNoise(p * 1.7 + 9.0));
    float rut = gNoise(p * vec2(0.9, 0.9) + 31.0);
    track *= mix(1.0, 0.9 + 0.16 * rut, 0.8);
    float seam = smoothstep(0.0, 0.03, abs(gNoise(p * 0.8 + 3.0) - 0.5)) * smoothstep(0.0, 0.02, abs(gNoise(p * 1.9 + 13.0) - 0.47));
#ifdef G_RICH
    // Crushed stone along the edge; the surface bleached, cracked and half buried.
    float verge = smoothstep(0.1, 0.4, kind.r + (mid - 0.5) * 0.35);
    col = mix(col, vec3(0.57, 0.465, 0.33) * (0.8 + 0.4 * gNoise(p * 6.1)), verge * 0.55);
    // (The road itself is drawn on top.)
    roadE *= 0.3;
#endif
    vec3 tar = vec3(0.178, 0.16, 0.138) * (0.86 + 0.3 * gNoise(p * 2.1) + 0.12 * fine) * mix(0.86, 1.0, mix(1.0, seam, fineFade));
    float sandy = smoothstep(0.56, 0.9, gFbm(p * 0.31 + 50.0) + (1.0 - kind.r) * 0.42);
    tar = mix(tar, col * 0.92, sandy * 0.62);
    col = mix(col, mix(track, tar, gPaved), roadE * mix(0.8, 1.0, gPaved));
    h *= 1.0 - roadE;
  }
  gSlope *= 1.0 - max(roadE, yardE) * 0.7;
#endif

  // Ruins: broken concrete and gravel.
  float ruin = gEdge(s.a, mid, 0.15);
  if (ruin > 0.001) col = mix(col, gRuin * (0.84 + 0.26 * gNoise(p * 4.0)), ruin);

  // Rock: two tones, layered strata and dark cracks.
  float rock = gEdge(s.r, mid, 0.14);
#ifdef G_RELIEF
  // Bare rock wherever the ground is too steep for anything to lie on it.
  rock = max(rock, smoothstep(0.3, 0.44, (1.0 - vGUp) + (mid - 0.5) * 0.16) * (1.0 - roadE));
#endif
  if (rock > 0.001) {
#ifdef G_RELIEF
    // Down a cliff face the pattern has to follow the height, or it would smear.
    vec2 rp = p + vec2(y * 0.9, -y * 0.7) * smoothstep(0.1, 0.5, 1.0 - vGUp);
#else
    vec2 rp = p;
#endif
    float rn = gFbm(rp * 0.9 + 3.7);
    vec3 rk = mix(gRockLo, gRock, smoothstep(0.25, 0.75, rn));
    float crack = smoothstep(0.0, 0.045, abs(gNoise(rp * 1.8) - 0.5));
    rk *= mix(0.7, 1.0, mix(1.0, crack, fineFade));
    rk *= 0.94 + 0.1 * sin(y * 9.0 + rn * 4.0);
#ifdef G_RELIEF
    // Beds of harder and softer stone, seen edge on.
    float face = smoothstep(0.25, 0.5, 1.0 - vGUp);
    float bed = gNoise(vec2(y * 2.6 + rn * 0.7, 3.0 + dot(p, vec2(0.03, 0.02))));
    rk *= mix(1.0, 0.72 + 0.5 * bed, face);
    rk *= 1.0 - 0.28 * face * smoothstep(0.42, 0.5, abs(fract(y * 1.45 + rn * 0.5) - 0.5));
#endif
#ifdef G_RICH
    rk = mix(vec3(dot(rk, vec3(0.3, 0.55, 0.15))), rk, 0.7) * 1.12 * mix(1.22, 1.0, mix(1.0, crack, fineFade));
    crack = mix(crack, 1.0, 0.7);
#endif
    col = mix(col, rk, rock);
#ifdef G_RELIEF
    h += rock * (rn * 0.4 - (1.0 - crack) * 0.08) * (1.0 - smoothstep(0.02, 0.07, pix + face * 0.035));
#else
    h += rock * (rn * 0.4 - (1.0 - crack) * 0.08 * fineFade);
#endif
  }

  // Worn paths and packed earth around buildings.
  float dirt = smoothstep(0.15, 0.7, w.g + (fine - 0.5) * 0.2 + (mid - 0.5) * 0.45) * (1.0 - rock);
  vec3 dirtC = gDirt * (0.9 + 0.18 * gNoise(p * 2.3 + 5.0));
  col = mix(col, dirtC, dirt * 0.75);
  h *= 1.0 - dirt * 0.7;
  gSlope *= (1.0 - 0.45 * dirt) * (1.0 - rock) * (1.0 - oil) * (1.0 - smoothstep(0.0, 0.6, w.r));

  // Scorch marks.
  float sc = smoothstep(0.12, 0.8, w.b + (mid - 0.5) * 0.55);
  col = mix(col, gScorch * (0.8 + 0.4 * fine), sc * 0.88);
  return col;
}

/** Bump the shading normal by a height field (screen-space derivatives; view space). */
vec3 gPerturb(vec3 pos, vec3 n, float hgt) {
  vec3 sx = dFdx(pos);
  vec3 sy = dFdy(pos);
  vec3 r1 = cross(sy, n);
  vec3 r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2);
  return normalize(abs(det) * n - grad);
}
`;

function tinted(hex: number, map: GameMap): THREE.Color {
  return new THREE.Color(hex).offsetHSL(map.tint.hue, map.tint.sat, map.tint.light);
}

export class GroundSurface {
  readonly material: THREE.MeshLambertMaterial;
  private wearTex: THREE.DataTexture;
  private wearData: Uint8Array;
  /** Accumulated foot and wheel traffic per wear texel, 0..1. */
  private tread: Float32Array;
  /** Packed earth around structures, 0..1 (rebuilt when structures change). */
  private apron: Float32Array;
  private scorch: Float32Array;
  private ww: number;
  private wh: number;
  private dirty = true;
  private uploadIn = 0;
  private apronSig = '';
  private lightTex: THREE.DataTexture;
  private lightData: Uint8Array;
  private lightBlur: Float32Array;
  private lightVersion = -1;
  private lightK = { value: 0 };
  private lightSize: { width: number; height: number };
  private colors: Record<'gFert' | 'gFertDry' | 'gBed' | 'gWet', { value: THREE.Color }>;
  /** 0..1 while someone is being controlled up close: shared with everything that gets extra detail then. */
  readonly closeUp = { value: 0 };
  /** Close-up sand texture (baked by the close-up view; unused without it). */
  readonly grit: { value: THREE.Texture | null } = { value: null };
  /** Water, wear and scorch marks (rgb), for what else is drawn flat on the ground. */
  readonly wear: { value: THREE.Texture | null } = { value: null };
  /** The big maps: roads, yards and tall grass. */
  private kindTex: THREE.DataTexture | null = null;
  private kindData: Uint8Array | null = null;
  private brushVersion = 0;

  constructor(
    private map: GameMap,
    detail: 'low' | 'high',
  ) {
    const { width: w, height: h } = map;
    this.lightSize = { width: w, height: h };
    const surf = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const t = map.tiles[i];
      surf[i * 4] = t === Tile.Rock || t === Tile.Cliff ? 255 : 0;
      surf[i * 4 + 1] = t === Tile.Fertile ? 255 : 0;
      surf[i * 4 + 2] = t === Tile.Oil ? 255 : 0;
      surf[i * 4 + 3] = t === Tile.Ruin ? 255 : 0;
    }
    const surfTex = dataTexture(surf, w, h);
    if (map.relief) {
      // Two dots a tile, softened, so that a road at an angle has straight sides rather than steps.
      const [kw, kh] = [w * KIND_RES, h * KIND_RES];
      const kind = new Uint8Array(kw * kh * 4);
      const spread = soften(map, (i) => (map.tiles[i] === Tile.Road ? 1 : 0));
      for (let i = 0; i < kw * kh; i++) {
        const t = Math.floor(Math.floor(i / kw) / KIND_RES) * w + Math.floor((i % kw) / KIND_RES);
        kind[i * 4] = Math.round(255 * spread[i]);
        kind[i * 4 + 1] = map.tiles[t] === Tile.Yard ? 255 : 0;
      }
      this.kindTex = dataTexture(kind, kw, kh);
      this.kindData = kind;
      this.markBrush();
    }

    this.ww = w * WEAR_RES;
    this.wh = h * WEAR_RES;
    const n = this.ww * this.wh;
    this.wearData = new Uint8Array(n * 4);
    this.tread = new Float32Array(n);
    this.apron = new Float32Array(n);
    this.scorch = new Float32Array(n);
    for (let wz = 0; wz < this.wh; wz++) {
      for (let wx = 0; wx < this.ww; wx++) {
        const t = map.tiles[Math.floor(wz / WEAR_RES) * w + Math.floor(wx / WEAR_RES)];
        this.wearData[(wz * this.ww + wx) * 4] = t === Tile.Water ? 255 : 0;
      }
    }
    this.wearTex = dataTexture(this.wearData, this.ww, this.wh);
    this.wear.value = this.wearTex;

    this.lightData = new Uint8Array(w * h * 4);
    this.lightBlur = new Float32Array(w * h);
    this.lightTex = dataTexture(this.lightData, w, h);

    this.material = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const uniforms = {
      gSurf: { value: surfTex },
      gWear: { value: this.wearTex },
      gSize: { value: new THREE.Vector2(w, h) },
      gSand: { value: tinted(0xdcbc80, map) },
      gSandLo: { value: tinted(0xc9a56c, map) },
      gWet: { value: tinted(0xa98c5c, map) },
      gRock: { value: tinted(COLORS.rock[2], map) },
      gRockLo: { value: tinted(0x765a44, map) },
      gFert: { value: new THREE.Color(0x5f8a35) },
      gFertDry: { value: new THREE.Color(0x9c9a52) },
      gOil: { value: tinted(0x2f2924, map) },
      gRuin: { value: tinted(0xa19b8e, map) },
      gBed: { value: new THREE.Color(COLORS.waterBed) },
      gDirt: { value: tinted(0xbe9d68, map) },
      gScorch: { value: new THREE.Color(0x2c2520) },
      gLight: { value: this.lightTex },
      gLightK: this.lightK,
      gKind: { value: this.kindTex },
      gPaved: { value: map.paved },
      gBrush: { value: tinted(0x6f6a38, map) },
    };
    const high = detail === 'high';
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms, { gClose: this.closeUp, gGrit: this.grit, tNoise: noiseUniform, ...SIGHT });
      shader.defines = { ...(shader.defines ?? {}), G_OCT: high ? 4 : 2, SAND_TILE: SAND_TILE.toFixed(1), ...(high ? { G_BUMP: 1 } : {}), ...(map.relief ? { G_RELIEF: 1 } : {}), ...(RICH.on ? { G_RICH: 1 } : {}) };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGPos;\n#ifdef G_RELIEF\nvarying float vGUp;\n#endif')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#ifdef G_RELIEF\nvGUp = normal.y;\n#endif');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + GROUND_PARS)
        .replace(
          '#include <color_fragment>',
          '#include <color_fragment>\nfloat gH = 0.0;\ndiffuseColor.rgb = groundColor(vGPos.xz, vGPos.y, gH);',
        )
        .replace(
          '#include <normal_fragment_begin>',
          '#include <normal_fragment_begin>\n#ifdef G_BUMP\nnormal = gPerturb(-vViewPosition, normal, gH * 0.7);\n' +
            (RICH.on ? 'if (true)' : 'if (gClose > 0.01)') + ' normal = normalize(normal - (viewMatrix * vec4(gSlope.x, 0.0, gSlope.y, 0.0)).xyz);\n#endif',
        )
        .replace(
          '#include <opaque_fragment>',
          // Night light pools from floodlights, searchlights, flares and fires (the sim's light grid).
          'float gL = texture2D(gLight, vGPos.xz / gSize).r * ' + (RICH.on ? '0.5' : '2.0') + ' * gLightK;\n' +
            'outgoingLight += (diffuseColor.rgb * vec3(1.05, 0.95, 0.8) + vec3(0.05, 0.04, 0.02)) * gL;\n' +
            // Ground nobody on your side has in view lies in shade.
            '#ifdef G_RELIEF\noutgoingLight = inShade(outgoingLight, vGPos.xz);\n#endif\n' +
            '#include <opaque_fragment>',
        );
      addGlow(shader);
    };
    const program = `ground-${detail}${map.relief ? '-relief' : ''}${richKey()}`;
    this.material.customProgramCacheKey = () => program;
    this.colors = uniforms;
  }

  private markBrush(): void {
    const { map } = this;
    const d = this.kindData!;
    this.brushVersion = map.brushVersion;
    const s = soften(map, (i) => (map.brush[i] ? 1 : 0));
    for (let i = 0; i < s.length; i++) d[i * 4 + 2] = Math.round(255 * s[i]);
  }

  /** Quieter, more natural colours around the oases, to go with real grass and clear water. */
  dress(): void {
    this.colors.gFert.value.setHex(0x64672f);
    this.colors.gFertDry.value.setHex(0x9c8750);
    this.colors.gBed.value.setHex(0x5e5638);
    this.colors.gWet.value.setHex(0x8a7248);
  }

  /**
   * Artificial light on the ground at night. The per-tile grid is softened (3×3) before upload and then
   * filtered on the GPU, so pools have round, smooth edges instead of steps.
   */
  setLight(light: Float32Array, version: number, night: number): void {
    this.lightK.value = night > 0.03 ? 0.8 * night : 0;
    if (version === this.lightVersion || night <= 0.03) return;
    this.lightVersion = version;
    const { width: w, height: h } = this.lightSize;
    const b = this.lightBlur;
    for (let z = 0; z < h; z++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let wt = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const zz = z + dz;
          if (zz < 0 || zz >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const k = (dx === 0 ? 2 : 1) * (dz === 0 ? 2 : 1);
            sum += light[zz * w + xx] * k;
            wt += k;
          }
        }
        b[z * w + x] = sum / wt;
      }
    }
    const d = this.lightData;
    for (let i = 0; i < b.length; i++) d[i * 4] = Math.min(255, b[i] * 127.5);
    this.lightTex.needsUpdate = true;
  }

  /** Packed earth around buildings and along walls (not around mines: that would give them away). */
  private stampAprons(structures: readonly Structure[]): void {
    const a = this.apron;
    a.fill(0);
    const R = WEAR_RES;
    for (const s of structures) {
      if (s.kind === 'mines') continue;
      const pad = s.w * s.h >= 4 ? 3.2 : 1.8;
      const x0 = Math.max(0, Math.floor((s.tx - pad) * R));
      const z0 = Math.max(0, Math.floor((s.tz - pad) * R));
      const x1 = Math.min(this.ww - 1, Math.ceil((s.tx + s.w + pad) * R));
      const z1 = Math.min(this.wh - 1, Math.ceil((s.tz + s.h + pad) * R));
      for (let wz = z0; wz <= z1; wz++) {
        const pz = (wz + 0.5) / R;
        const dz = Math.max(s.tz - pz, 0, pz - (s.tz + s.h));
        for (let wx = x0; wx <= x1; wx++) {
          const px = (wx + 0.5) / R;
          const dx = Math.max(s.tx - px, 0, px - (s.tx + s.w));
          const d = Math.hypot(dx, dz) / pad;
          const v = d >= 1 ? 0 : 1 - d * d;
          const i = wz * this.ww + wx;
          if (v > a[i]) a[i] = v;
        }
      }
    }
    this.dirty = true;
  }

  /** Units leave a trace where they walk: over a match, busy routes wear into paths. */
  wearAt(x: number, z: number, amount: number): void {
    const wx = Math.floor(x * WEAR_RES);
    const wz = Math.floor(z * WEAR_RES);
    if (wx < 0 || wz < 0 || wx >= this.ww || wz >= this.wh) return;
    const t = this.tread;
    const i = wz * this.ww + wx;
    t[i] = Math.min(1, t[i] + amount);
    // Spread a little to the neighbours so the path has width.
    const side = amount * 0.35;
    if (wx > 0) t[i - 1] = Math.min(1, t[i - 1] + side);
    if (wx < this.ww - 1) t[i + 1] = Math.min(1, t[i + 1] + side);
    if (wz > 0) t[i - this.ww] = Math.min(1, t[i - this.ww] + side);
    if (wz < this.wh - 1) t[i + this.ww] = Math.min(1, t[i + this.ww] + side);
    this.dirty = true;
  }

  /** Blacken the ground around a blast. */
  scorchAt(x: number, z: number, radius: number): void {
    const R = WEAR_RES;
    const x0 = Math.max(0, Math.floor((x - radius) * R));
    const z0 = Math.max(0, Math.floor((z - radius) * R));
    const x1 = Math.min(this.ww - 1, Math.ceil((x + radius) * R));
    const z1 = Math.min(this.wh - 1, Math.ceil((z + radius) * R));
    for (let wz = z0; wz <= z1; wz++) {
      for (let wx = x0; wx <= x1; wx++) {
        const d = Math.hypot((wx + 0.5) / R - x, (wz + 0.5) / R - z) / radius;
        if (d >= 1) continue;
        const i = wz * this.ww + wx;
        this.scorch[i] = Math.min(1, Math.max(this.scorch[i], 1.15 * (1 - d * d)));
      }
    }
    this.dirty = true;
  }

  /**
   * `seconds` of game time passed. Refreshes building aprons when structures change, fades scorch
   * marks over a few minutes and uploads the texture at most twice a second.
   */
  update(dt: number, structures: readonly Structure[]): void {
    const { map } = this;
    if (this.kindTex && this.brushVersion !== map.brushVersion) {
      this.markBrush();
      this.kindTex.needsUpdate = true;
    }
    let sig = String(structures.length);
    const last = structures[structures.length - 1];
    if (last) sig += ':' + last.id;
    if (sig !== this.apronSig) {
      this.apronSig = sig;
      this.stampAprons(structures);
    }
    this.uploadIn -= dt;
    if (this.uploadIn > 0) return;
    const step = 0.5 - this.uploadIn;
    this.uploadIn = 0.5;
    const sc = this.scorch;
    const fade = step / 240;
    let any = false;
    for (let i = 0; i < sc.length; i++) {
      if (sc[i] > 0) {
        sc[i] = Math.max(0, sc[i] - fade);
        any = true;
      }
    }
    if (!this.dirty && !any) return;
    this.dirty = false;
    const d = this.wearData;
    const t = this.tread;
    const a = this.apron;
    for (let i = 0, p = 1; i < t.length; i++, p += 4) {
      d[p] = Math.min(255, Math.max(t[i], a[i] * 0.85) * 255);
      d[p + 1] = Math.min(255, sc[i] * 255);
    }
    this.wearTex.needsUpdate = true;
  }
}

function dataTexture(data: Uint8Array, w: number, h: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
