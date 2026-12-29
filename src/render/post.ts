import * as THREE from 'three';
import type { ShaderGate } from './gate';
import { AIR_BLUR_FRAGMENT, AIR_FINAL, AIR_FRAGMENT, airPassUniforms } from './rich/air';
import { RICH } from './rich/look';

/**
 * Final look on high quality: soft ambient occlusion where things meet the ground and each other, glow
 * around lamps, muzzle flashes and the sun, then tone mapping, a gentle colour grade and a vignette.
 *
 * Built as one small pipeline instead of a chain of generic passes, because full-screen work is what
 * costs most here:
 *  - the scene is drawn once, multisampled, keeping its depth; everything else is derived from that
 *    (occlusion, blur and haze all read the depth, so nothing is ever drawn a second time);
 *  - occlusion, blur and glow run at half resolution or less;
 *  - one last pass at full resolution puts it all together, and can also sharpen a picture that was
 *    drawn at a lower resolution to keep the frame rate up (`scale`).
 */

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH_GLSL = /* glsl */ `
uniform sampler2D tDepth;
uniform float near;
uniform float far;
float toZ(float d) { return near * far / (far - d * (far - near)); }
float zAt(vec2 uv) { return toZ(textureLod(tDepth, uv, 0.0).x); }
`;

/** Ground-truth style ambient occlusion from the depth alone; r = light left over, g = distance. */
const AO_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform vec2 texel;     // one full-resolution pixel
uniform vec2 tanHalf;   // half the view's width and height at distance 1
uniform float radius;
${DEPTH_GLSL}
const float PI = 3.14159265;
vec3 viewAt(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * tanHalf * z, -z); }
// (Half-resolution pixels sit on the corners between depth pixels: use real pixel centres, or rounding
// decides which neighbour is read and leaves faint bands.)
vec2 snap(vec2 uv) { return (floor(uv / texel) + 0.5) * texel; }
void main() {
  vec2 at = snap(vUv + texel * 0.25);
  float z = zAt(at);
  if (z > far * 0.6) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  vec3 P = viewAt(at, z);
  // Surface direction from whichever neighbour on each side is closer in depth.
  float zl = zAt(at - vec2(texel.x, 0.0));
  float zr = zAt(at + vec2(texel.x, 0.0));
  float zd = zAt(at - vec2(0.0, texel.y));
  float zu = zAt(at + vec2(0.0, texel.y));
  vec3 dx = abs(zl - z) < abs(zr - z) ? P - viewAt(at - vec2(texel.x, 0.0), zl) : viewAt(at + vec2(texel.x, 0.0), zr) - P;
  vec3 dy = abs(zd - z) < abs(zu - z) ? P - viewAt(at - vec2(0.0, texel.y), zd) : viewAt(at + vec2(0.0, texel.y), zu) - P;
  vec3 N = normalize(cross(dx, dy));
  vec3 V = normalize(-P);
  // A 4x4 pattern of directions and offsets, which the blur afterwards averages out exactly.
  ivec2 px = ivec2(gl_FragCoord.xy);
  float spin = float((((px.x + px.y) & 3) << 2) + (px.x & 3)) / 16.0;
  float jitter = float((px.y - px.x) & 3) / 4.0;
  vec2 reach = min(vec2(0.22), radius / (z * tanHalf * 2.0));
  float ao = 0.0;
  for (int s = 0; s < SLICES; s++) {
    float phi = (float(s) + spin) * PI / float(SLICES);
    vec2 w = vec2(cos(phi), sin(phi));
    vec3 dirV = vec3(w, 0.0);
    vec3 ortho = dirV - dot(dirV, V) * V;
    vec3 axis = normalize(cross(ortho, V));
    vec3 pn = N - axis * dot(N, axis);
    float len = length(pn) + 1e-5;
    float cosN = clamp(dot(pn, V) / len, 0.0, 1.0);
    float n = sign(dot(ortho, pn)) * acos(cosN);
    vec2 hor = vec2(-1.0);
    for (int k = 0; k < STEPS; k++) {
      float t = (float(k) + jitter + 0.25) / float(STEPS);
      vec2 o = w * reach * t * t + w * texel * 1.5;
      for (int side = 0; side < 2; side++) {
        vec2 uv = snap(at + (side == 0 ? -o : o));
        vec3 d = viewAt(uv, zAt(uv)) - P;
        float l = length(d);
        float c = mix(-1.0, dot(d, V) / l, clamp(1.6 - 1.6 * l / radius, 0.0, 1.0));
        if (side == 0) hor.x = max(hor.x, c);
        else hor.y = max(hor.y, c);
      }
    }
    float h0 = n + max(-acos(hor.x) - n, -PI * 0.5);
    float h1 = n + min(acos(hor.y) - n, PI * 0.5);
    ao += len * 0.25 * (2.0 * cosN + 2.0 * (h0 + h1) * sin(n) - cos(2.0 * h0 - n) - cos(2.0 * h1 - n));
  }
  gl_FragColor = vec4(clamp(ao / float(SLICES), 0.0, 1.0), z, 0.0, 1.0);
}`;

/** 4x4 average that doesn't cross edges. */
const AO_BLUR_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tAO;
uniform vec2 texel;
void main() {
  vec2 mid = textureLod(tAO, vUv, 0.0).xy;
  float sum = 0.0;
  float w = 0.0;
  for (int y = 0; y < 4; y++) {
    for (int x = 0; x < 4; x++) {
      vec2 s = textureLod(tAO, vUv + (vec2(float(x), float(y)) - 1.5) * texel, 0.0).xy;
      float k = max(1e-4, 1.0 - abs(s.y - mid.y) / (0.04 * mid.y + 0.05));
      sum += s.x * k;
      w += k;
    }
  }
  gl_FragColor = vec4(sum / w, mid.y, 0.0, 1.0);
}`;

/** How out of focus a distance is, 0..1 (signed: near things negative). */
const FOCUS_GLSL = /* glsl */ `
uniform float amount;
uniform float aim;
float focusAt(float z) {
  // The sky stays crisp (stars would turn into discs).
  float bg = smoothstep(16.0, 85.0, z) * 0.75 * step(z, far * 0.97);
  float fg = (1.0 - smoothstep(0.7, 1.9, z)) * aim;
  return (fg > bg ? -fg : bg) * amount;
}
`;

/** Half-resolution lens blur: rgb = blurred picture, a = how much of it to use. */
const BLUR_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform vec2 texel;
uniform float lines;
${DEPTH_GLSL}
${FOCUS_GLSL}
void main() {
  float z = zAt(vUv);
  float own = focusAt(z);
  float r = abs(own);
  vec3 sum = min(textureLod(tScene, vUv, 0.0).rgb, vec3(12.0));
  float w = 1.0;
  float cover = r;
  float reach = 4.2 / 720.0 * lines;
  float px = max(r, aim * amount * 0.6) * reach;
  if (px > 0.35) {
    for (int i = 1; i < 20; i++) {
      float a = float(i) * 2.39996;
      vec2 o = vec2(cos(a), sin(a)) * sqrt(float(i) / 19.0) * px * texel;
      float sz = zAt(vUv + o);
      float f = focusAt(sz);
      // Sharp things in front must not smear outward; blurred things in front must.
      float k = sz < z * 0.8 ? abs(f) : r > 0.02 ? 1.0 : 0.0;
      if (f < 0.0) cover += abs(f) / 19.0 * 1.4;
      sum += min(textureLod(tScene, vUv + o, 0.0).rgb, vec3(12.0)) * k;
      w += k;
    }
  }
  gl_FragColor = vec4(sum / w, clamp(cover * 2.2, 0.0, 1.0));
}`;

/** First glow step: keep what's brighter than the threshold, at half size. */
const BRIGHT_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform vec2 texel;
uniform float threshold;
vec3 tap(vec2 o) {
  vec3 c = min(textureLod(tScene, vUv + o * texel, 0.0).rgb, vec3(24.0));
  float l = max(c.r, max(c.g, c.b));
  // Tame single bright pixels, which would flicker as you move.
  return c * max(0.0, l - threshold) / max(l, 1e-4) / (1.0 + l * 0.12);
}
void main() {
  gl_FragColor = vec4((tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.25, 1.0);
}`;

const DOWN_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 texel;
void main() {
  vec3 c = texture2D(tMap, vUv).rgb * 4.0;
  c += texture2D(tMap, vUv + vec2(-1.0, -1.0) * texel).rgb + texture2D(tMap, vUv + vec2(1.0, -1.0) * texel).rgb;
  c += texture2D(tMap, vUv + vec2(-1.0, 1.0) * texel).rgb + texture2D(tMap, vUv + vec2(1.0, 1.0) * texel).rgb;
  gl_FragColor = vec4(c / 8.0, 1.0);
}`;

const UP_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMap;
uniform vec2 texel;
uniform float weight;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(tMap, vUv + vec2(-2.0, 0.0) * texel).rgb + texture2D(tMap, vUv + vec2(2.0, 0.0) * texel).rgb;
  c += texture2D(tMap, vUv + vec2(0.0, -2.0) * texel).rgb + texture2D(tMap, vUv + vec2(0.0, 2.0) * texel).rgb;
  c += (texture2D(tMap, vUv + vec2(-1.0, -1.0) * texel).rgb + texture2D(tMap, vUv + vec2(1.0, -1.0) * texel).rgb) * 2.0;
  c += (texture2D(tMap, vUv + vec2(-1.0, 1.0) * texel).rgb + texture2D(tMap, vUv + vec2(1.0, 1.0) * texel).rgb) * 2.0;
  gl_FragColor = vec4(c / 12.0 * weight, 1.0);
}`;

/** Everything together, once per screen pixel. */
const FINAL_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tAO;
uniform sampler2D tBlur;
uniform sampler2D tGlow;
uniform vec2 texel;
uniform vec2 aoTexel;
uniform float aoAmount;
uniform float glow;
uniform float vignette;
uniform float night;
uniform float sharpen;
uniform float haze;
uniform float lens;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec2 tanHalf;
uniform mat4 camWorld;
${DEPTH_GLSL}
#ifdef RICH_AIR
${AIR_FINAL}
#endif
/** Compress before mixing neighbours, so bright pixels don't dominate. */
vec3 squash(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
vec3 unsquash(vec3 c) { return c / max(1e-3, 1.0 - max(c.r, max(c.g, c.b))); }
void main() {
  vec3 c = textureLod(tScene, vUv, 0.0).rgb;
  if (sharpen > 0.0) {
    // Contrast-adaptive sharpening: brings back edges after drawing at a lower resolution.
    vec3 m = squash(c);
    vec3 n = squash(textureLod(tScene, vUv + vec2(0.0, texel.y), 0.0).rgb);
    vec3 s = squash(textureLod(tScene, vUv - vec2(0.0, texel.y), 0.0).rgb);
    vec3 e = squash(textureLod(tScene, vUv + vec2(texel.x, 0.0), 0.0).rgb);
    vec3 w = squash(textureLod(tScene, vUv - vec2(texel.x, 0.0), 0.0).rgb);
    vec3 lo = min(m, min(min(n, s), min(e, w)));
    vec3 hi = max(m, max(max(n, s), max(e, w)));
    vec3 k = -sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-4), 0.0, 1.0)) * sharpen * 0.2;
    c = unsquash(clamp((m + (n + s + e + w) * k) / (1.0 + 4.0 * k), 0.0, 0.995));
  }
  float z = zAt(vUv);
  if (lens > 0.0) {
    vec4 b = textureLod(tBlur, vUv, 0.0);
    c = mix(c, b.rgb, b.a);
  }
  // Occlusion was worked out at half size: take the neighbours that belong to this surface.
  vec2 g = vUv / aoTexel - 0.5;
  vec2 f = fract(g);
  vec2 o = (floor(g) + 0.5) * aoTexel;
  float ao = 0.0;
  float aw = 0.0;
#ifdef RICH_AIR
  vec4 air = vec4(0.0);
#endif
  for (int i = 0; i < 4; i++) {
    vec2 q = vec2(float(i & 1), float(i >> 1));
    vec2 a = textureLod(tAO, o + q * aoTexel, 0.0).xy;
    vec2 l = mix(1.0 - f, f, q);
    float k = l.x * l.y * max(2e-3, 1.0 - abs(a.y - z) / (0.05 * z + 0.05)) + 1e-5;
    ao += a.x * k;
    aw += k;
#ifdef RICH_AIR
    air += textureLod(tAir, o + q * aoTexel, 0.0) * k;
#endif
  }
  float shut = ao / aw;
#ifdef RICH_AIR
  // Light still gets into corners by bouncing about, taking on the colour of what it hits.
  vec3 tone = clamp(c / (max(c.r, max(c.g, c.b)) + 0.05), 0.0, 1.0);
  c *= mix(vec3(1.0), pow(vec3(shut), vec3(1.35) - 0.5 * tone), aoAmount);
#else
  c *= mix(1.0, shut, aoAmount);
#endif
#ifdef RICH_AIR
  {
    vec3 dir = mat3(camWorld) * vec3((vUv * 2.0 - 1.0) * tanHalf, -1.0);
    float len = length(dir);
    dir /= len;
    if (z < far * 0.97) {
      float off = z * len / uReach;
      c = mix(c, hazeAt(vec3(dir.x, max(dir.y, 0.0), dir.z)), 1.0 - exp(-off * off * 2.2));
    }
    air /= aw;
    c = c * air.a + air.rgb;
  }
#else
  if (haze > 0.0 && z < far * 0.97) {
    // Dusty air that glows toward the sun. Subtle: enemies out there must stay visible.
    vec3 dir = normalize(mat3(camWorld) * vec3((vUv * 2.0 - 1.0) * tanHalf, -1.0));
    float s = max(dot(dir, sunDir), 0.0);
    float air = 1.0 - exp(-min(z, 160.0) * 0.011);
    c += sunColor * air * haze * (0.015 + 0.05 * pow(s, 4.0) + 0.06 * pow(s, 24.0));
  }
#endif
  c += textureLod(tGlow, vUv, 0.0).rgb * glow;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  c = gl_FragColor.rgb;
#ifdef RICH_AIR
  c = grade(c, night);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
#else
  // A touch more contrast and colour.
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.07 - night * 0.12);
  // Warm highlights, slightly cool shadows (cooler still at night).
  c += vec3(0.025, 0.01, -0.02) * smoothstep(0.45, 1.0, l);
  c += vec3(-0.012, -0.002, 0.018 + night * 0.02) * (1.0 - smoothstep(0.0, 0.35, l));
#endif
  vec2 d = vUv - 0.5;
  c *= 1.0 - dot(d, d) * vignette;
  // A hair of grain hides banding in the sky.
  c += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** How strongly the close-up lens applies, and the light it catches. */
export interface Lens {
  amount: number;
  aim: number;
  /** Dusty glow (0 at night). */
  haze: number;
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
}

/** The look of the "Best" setting: rich but never harsh, warm lights against cool shadows. */
const GRADE = /* glsl */ `
vec3 grade(vec3 c, float night) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // In the dark the eye loses colour and sees blue; whatever a lamp lights keeps its own.
  float cold = night * (1.0 - smoothstep(0.12, 0.5, l)) * (1.0 - smoothstep(0.0, 0.16, c.r - c.b));
  c = mix(c, l * vec3(0.74, 0.96, 1.42), cold * 0.55);
  vec3 s = c * c * (3.0 - 2.0 * c);
  c = mix(c, s, 0.16);
  // Pale colours gain more than strong ones.
  float most = max(c.r, max(c.g, c.b));
  float least = min(c.r, min(c.g, c.b));
  c = mix(vec3(l), c, 1.0 + 0.14 * (1.0 - (most - least)));
  c += vec3(0.022, 0.008, -0.02) * smoothstep(0.4, 1.0, l);
  c += vec3(-0.01, 0.002, 0.022) * (1.0 - smoothstep(0.0, 0.4, l)) * smoothstep(0.0, 0.05, l);
  return c;
}
`;

const GLOW_LEVELS = 5;
const MIN_SCALE = 0.55;

type Uniforms = Record<string, THREE.IUniform>;

export class PostFx {
  /** Resolution the scene is drawn at, relative to the screen (see AdaptiveScale). */
  scale = 1;
  /** Leave out the lens blur (the slowest machines). */
  skipBlur = false;
  private color: THREE.WebGLRenderTarget;
  private aoRaw: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget;
  private blur: THREE.WebGLRenderTarget;
  private glow: THREE.WebGLRenderTarget[] = [];
  /** The "Best" setting: light caught in the haze. */
  private airRaw: THREE.WebGLRenderTarget | null = null;
  private air: THREE.WebGLRenderTarget | null = null;
  private airMat: THREE.ShaderMaterial | null = null;
  private airBlurMat: THREE.ShaderMaterial | null = null;
  private aoMat: THREE.ShaderMaterial;
  private aoBlurMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private brightMat: THREE.ShaderMaterial;
  private downMat: THREE.ShaderMaterial;
  private upMat: THREE.ShaderMaterial;
  private finalMat: THREE.ShaderMaterial;
  private quad: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private quadCam = new THREE.Camera();
  private w = 1;
  private h = 1;
  private depth = { tDepth: { value: null as THREE.Texture | null }, near: { value: 0.1 }, far: { value: 400 } };
  private tanHalf = { value: new THREE.Vector2(1, 1) };
  private camWorld = { value: new THREE.Matrix4() };

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {
    const rt = (opts: THREE.RenderTargetOptions = {}): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, ...opts });
    this.color = rt({ depthBuffer: true, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
    this.aoRaw = rt({ format: THREE.RGFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.ao = this.aoRaw.clone();
    this.blur = rt();
    for (let i = 0; i < GLOW_LEVELS; i++) this.glow.push(rt());
    this.depth.tDepth.value = this.color.depthTexture;

    const mat = (fragmentShader: string, uniforms: Uniforms, defines: Record<string, number> = {}): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({ vertexShader: QUAD_VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: true });
    const v2 = (): THREE.IUniform => ({ value: new THREE.Vector2() });
    const scene2 = { value: this.color.texture };
    this.aoMat = mat(AO_FRAGMENT, { ...this.depth, texel: v2(), tanHalf: this.tanHalf, radius: { value: 1.2 } }, { SLICES: 2, STEPS: 4 });
    this.aoBlurMat = mat(AO_BLUR_FRAGMENT, { tAO: { value: this.aoRaw.texture }, texel: v2() });
    this.blurMat = mat(BLUR_FRAGMENT, { ...this.depth, tScene: scene2, texel: v2(), lines: { value: 720 }, amount: { value: 0 }, aim: { value: 0 } });
    this.brightMat = mat(BRIGHT_FRAGMENT, { tScene: scene2, texel: v2(), threshold: { value: 1.25 } });
    this.downMat = mat(DOWN_FRAGMENT, { tMap: { value: null }, texel: v2() });
    this.upMat = mat(UP_FRAGMENT, { tMap: { value: null }, texel: v2(), weight: { value: 1 } });
    this.upMat.blending = THREE.AdditiveBlending;
    this.upMat.transparent = true;
    this.finalMat = mat(FINAL_FRAGMENT, {
      ...this.depth,
      tScene: scene2,
      tAO: { value: this.ao.texture },
      tBlur: { value: this.blur.texture },
      tGlow: { value: this.glow[0].texture },
      texel: v2(),
      aoTexel: v2(),
      aoAmount: { value: 1 },
      glow: { value: 0.3 },
      vignette: { value: 0.55 },
      night: { value: 0 },
      sharpen: { value: 0 },
      haze: { value: 0 },
      lens: { value: 0 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
      tanHalf: this.tanHalf,
      camWorld: this.camWorld,
      ...(RICH.on ? { tAir: { value: null }, ...airPassUniforms } : {}),
    }, RICH.on ? { RICH_AIR: 1 } : {});
    if (RICH.on) {
      this.finalMat.fragmentShader = this.finalMat.fragmentShader.replace('/** Compress before', `${GRADE}\n/** Compress before`);
      this.airRaw = rt();
      this.air = rt();
      this.airMat = mat(AIR_FRAGMENT(DEPTH_GLSL), { ...this.depth, ...airPassUniforms, texel: v2(), tanHalf: this.tanHalf, camWorld: this.camWorld }, { AIR_STEPS: 16 });
      this.airBlurMat = mat(AIR_BLUR_FRAGMENT, { tMap: { value: this.airRaw.texture }, tAO: { value: this.aoRaw.texture }, texel: v2() });
      this.finalMat.uniforms.tAir.value = this.air.texture;
    }
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri, this.finalMat as THREE.Material);
    this.quad.frustumCulled = false;
  }

  /** The kind of target the scene is drawn into (for compiling shaders ahead of time). */
  get target(): THREE.WebGLRenderTarget {
    return this.color;
  }

  /** Have the shaders built ahead of the first picture. */
  prime(gate: ShaderGate): void {
    const passes: [THREE.Material, THREE.WebGLRenderTarget | null][] = [
      [this.aoMat, this.aoRaw],
      [this.aoBlurMat, this.ao],
      [this.blurMat, this.blur],
      [this.brightMat, this.glow[0]],
      [this.downMat, this.glow[1]],
      [this.upMat, this.glow[0]],
      [this.finalMat, null],
    ];
    if (this.airMat) passes.push([this.airMat, this.airRaw], [this.airBlurMat!, this.air]);
    for (const [m, to] of passes) gate.primePass(m, this.quad, this.quadCam, to);
  }

  setSize(w: number, h: number): void {
    const pr = this.renderer.getPixelRatio();
    this.w = Math.max(1, Math.round(w * pr));
    this.h = Math.max(1, Math.round(h * pr));
    this.allocate();
  }

  /** Change the drawing resolution; cheap to call with the same value. */
  setScale(s: number): void {
    const v = Math.min(1, Math.max(MIN_SCALE, s));
    if (Math.abs(v - this.scale) < 0.005) return;
    this.scale = v;
    this.allocate();
  }

  private allocate(): void {
    const w = Math.max(2, Math.round(this.w * this.scale));
    const h = Math.max(2, Math.round(this.h * this.scale));
    this.color.setSize(w, h);
    const hw = Math.ceil(w / 2);
    const hh = Math.ceil(h / 2);
    this.aoRaw.setSize(hw, hh);
    this.ao.setSize(hw, hh);
    this.blur.setSize(hw, hh);
    this.airRaw?.setSize(hw, hh);
    this.air?.setSize(hw, hh);
    for (let i = 0; i < GLOW_LEVELS; i++) this.glow[i].setSize(Math.max(1, hw >> i), Math.max(1, hh >> i));
    const full = (m: THREE.ShaderMaterial, tw = w, th = h): void => void (m.uniforms.texel.value as THREE.Vector2).set(1 / tw, 1 / th);
    full(this.aoMat);
    full(this.aoBlurMat, hw, hh);
    if (this.airMat) full(this.airMat);
    if (this.airBlurMat) full(this.airBlurMat, hw, hh);
    full(this.blurMat);
    full(this.brightMat);
    full(this.finalMat);
    this.blurMat.uniforms.lines.value = h;
    (this.finalMat.uniforms.aoTexel.value as THREE.Vector2).set(1 / hw, 1 / hh);
  }

  private draw(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quad, this.quadCam);
  }

  /** `night` 0..1: lights glow more after dark, when they're the brightest things around. */
  render(night: number, lens?: Lens): void {
    const r = this.renderer;
    const cam = this.camera;
    this.depth.near.value = cam.near;
    this.depth.far.value = cam.far;
    this.tanHalf.value.set(1 / cam.projectionMatrix.elements[0], 1 / cam.projectionMatrix.elements[5]);

    r.setRenderTarget(this.color);
    r.render(this.scene, cam);

    const autoClear = r.autoClear;
    r.autoClear = false;
    this.draw(this.aoMat, this.aoRaw);
    this.draw(this.aoBlurMat, this.ao);
    this.camWorld.value.copy(cam.matrixWorld);
    if (this.airMat) {
      this.draw(this.airMat, this.airRaw);
      this.draw(this.airBlurMat!, this.air);
    }

    const amount = lens?.amount ?? 0;
    const f = this.finalMat.uniforms;
    const blur = amount > 0 && !this.skipBlur;
    if (blur) {
      this.blurMat.uniforms.amount.value = amount;
      this.blurMat.uniforms.aim.value = lens!.aim;
      this.draw(this.blurMat, this.blur);
    }
    f.lens.value = blur ? 1 : 0;
    f.haze.value = (lens?.haze ?? 0) * amount;
    if (lens) {
      (f.sunDir.value as THREE.Vector3).copy(lens.sunDir);
      (f.sunColor.value as THREE.Color).copy(lens.sunColor);
    }

    this.brightMat.uniforms.threshold.value = 1.25 - 0.45 * night;
    this.draw(this.brightMat, this.glow[0]);
    for (let i = 1; i < GLOW_LEVELS; i++) {
      const from = this.glow[i - 1];
      this.downMat.uniforms.tMap.value = from.texture;
      (this.downMat.uniforms.texel.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
      this.draw(this.downMat, this.glow[i]);
    }
    for (let i = GLOW_LEVELS - 1; i > 0; i--) {
      const from = this.glow[i];
      this.upMat.uniforms.tMap.value = from.texture;
      (this.upMat.uniforms.texel.value as THREE.Vector2).set(0.5 / from.width, 0.5 / from.height);
      this.upMat.uniforms.weight.value = 0.85;
      this.draw(this.upMat, this.glow[i - 1]);
    }

    f.glow.value = 0.34 + 0.24 * night;
    f.aoAmount.value = 1 - 0.4 * night;
    f.night.value = night;
    f.sharpen.value = 0.25 + 0.75 * Math.min(1, (1 - this.scale) * 3);
    this.draw(this.finalMat, null);
    r.autoClear = autoClear;
  }
}
