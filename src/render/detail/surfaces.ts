import * as THREE from 'three';

/**
 * What a detailed model's parts are made of (first component of `aMat`; the second is wear, 0..1).
 * The first twelve have a layer in the baked texture set; the rest are plain or variants.
 */
export const Surface = {
  Concrete: 0,
  Plaster: 1,
  Paint: 2,
  Rust: 3,
  Sheet: 4,
  Wood: 5,
  Canvas: 6,
  Bark: 7,
  Rock: 8,
  Asphalt: 9,
  Block: 10,
  Cloth: 11,
  Glass: 12,
  Flag: 13,
  Rubber: 14,
  /** Paint and canvas in the owner's colour. */
  TeamPaint: 15,
  TeamCanvas: 16,
  /** Lamps and windows that light up after dark. */
  Lamp: 17,
  /** Concrete with formwork lines and rain streaks (walls and bunkers). */
  Cast: 18,
  Skin: 19,
  /** Bare machined steel: gun barrels, rails, tracks. */
  Steel: 20,
  Leaf: 21,
  /** Trodden earth, the colour of the sand around it. */
  Dirt: 22,
} as const;

export const LAYERS = 12;
/** World units one repeat covers, per layer (1 unit = 2 m). */
export const TILE = [1.2, 1.5, 0.9, 0.7, 1.1, 0.9, 0.34, 0.55, 2.4, 1.3, 1.0, 0.3];

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform int kind;
uniform float tile;
vec2 h2(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// Everything repeats after n cells, so the textures tile without a seam.
float noise(vec2 uv, vec2 n) {
  vec2 p = uv * n;
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = h2(mod(i, n)).x;
  float b = h2(mod(i + vec2(1.0, 0.0), n)).x;
  float c = h2(mod(i + vec2(0.0, 1.0), n)).x;
  float d = h2(mod(i + vec2(1.0, 1.0), n)).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float noise(vec2 uv, float n) { return noise(uv, vec2(n)); }
float fbm(vec2 uv, float n) { return noise(uv, n) * 0.5 + noise(uv + 0.31, n * 2.0) * 0.27 + noise(uv + 0.67, n * 4.0) * 0.15 + noise(uv + 0.13, n * 8.0) * 0.08; }
float fbm(vec2 uv, vec2 n) { return noise(uv, n) * 0.5 + noise(uv + 0.31, n * 2.0) * 0.27 + noise(uv + 0.67, n * 4.0) * 0.15 + noise(uv + 0.13, n * 8.0) * 0.08; }
float ridge(float n) { return 1.0 - abs(2.0 * n - 1.0); }
/** Rounded grains: height of the tallest one here, and its random shade. */
vec2 grains(vec2 uv, float n, float density) {
  vec2 p = uv * n;
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 best = vec2(0.0, 0.5);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 c = mod(i + o, n);
    vec2 r = h2(c + 17.0);
    vec2 s = h2(c + 71.0);
    if (s.x > density) continue;
    vec2 d = o + 0.15 + 0.7 * r - f;
    float rad = 0.2 + 0.3 * fract(s.x * 37.0);
    float hh = 1.0 - dot(d, d) / (rad * rad);
    if (hh > 0.0) { hh = sqrt(hh) * rad; if (hh > best.x) best = vec2(hh, fract(s.y * 91.0)); }
  }
  return best;
}
/** Cells: x = distance to the nearest border, y = the cell's random number. */
vec2 cells(vec2 uv, vec2 n) {
  vec2 p = uv * n;
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d1 = 9.0;
  float d2 = 9.0;
  float id = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(float(x), float(y));
    vec2 r = h2(mod(i + o, n) + 5.0);
    vec2 d = o + 0.12 + 0.76 * r - f;
    float l = dot(d, d);
    if (l < d1) { d2 = d1; d1 = l; id = fract(r.x * 57.0 + r.y * 13.0); }
    else if (l < d2) d2 = l;
  }
  return vec2(sqrt(d2) - sqrt(d1), id);
}
/** Meandering hairline cracks, only in some places. */
float cracks(vec2 uv, float n, float amount) {
  vec2 q = uv + (vec2(noise(uv, n * 3.0), noise(uv + 0.5, n * 3.0)) - 0.5) * 0.35 / n;
  float c = 1.0 - smoothstep(0.0, 0.035, cells(q, vec2(n)).x);
  return c * smoothstep(1.0 - amount, 1.15 - amount, noise(uv + 0.77, 3.0) * 0.6 + noise(uv, 7.0) * 0.4);
}
/** Height in world units, and tone around 0.5 (for paint: how much has chipped and rusted). */
vec2 surface(vec2 uv) {
  float h = 0.0;
  float t = 0.5;
  if (kind == 0) {
    float big = fbm(uv, 4.0);
    float sand = noise(uv, 330.0);
    vec2 pit = grains(uv, 70.0, 0.16);
    vec2 pin = grains(uv + 0.4, 170.0, 0.3);
    float cr = cracks(uv, 3.0, 0.5);
    float trowel = fbm(uv + 0.2, vec2(5.0, 28.0));
    h = big * 0.006 + trowel * 0.0025 + sand * 0.0007 - pit.x * 0.012 - pin.x * 0.0035 - cr * 0.004;
    t = 0.5 + (big - 0.5) * 0.62 + (trowel - 0.5) * 0.3 + (sand - 0.5) * 0.16 - pit.x * 0.7 - pin.x * 0.35 - cr * 0.3;
  } else if (kind == 1) {
    float big = fbm(uv, 3.0);
    float stroke = fbm(uv + vec2(noise(uv, 5.0), noise(uv + 0.4, 5.0)) * 0.05, vec2(14.0, 34.0));
    float grit = noise(uv, 300.0);
    float gone = smoothstep(0.57, 0.6, fbm(uv + 0.37, 5.0) + 0.05 * noise(uv, 90.0));
    float cr = cracks(uv + 0.2, 4.0, 0.55) * (1.0 - gone);
    vec2 g = grains(uv, 100.0, 0.5);
    h = stroke * 0.006 + grit * 0.0008 - cr * 0.005 - gone * (0.011 - g.x * 0.008);
    t = 0.56 + (big - 0.5) * 0.4 + (stroke - 0.5) * 0.24 + (grit - 0.5) * 0.1 - cr * 0.34 - gone * (0.2 - (g.y - 0.5) * 0.14);
  } else if (kind == 2) {
    float worn = fbm(uv, 5.0) * 0.6 + noise(uv, 60.0) * 0.25 + noise(uv, 150.0) * 0.15;
    float chip = smoothstep(0.66, 0.7, worn);
    float scratch = 0.0;
    for (int i = 0; i < 3; i++) {
      float a = float(i);
      vec2 q = i == 1 ? uv.yx : uv;
      float line = abs(noise(q + a * 0.21, vec2(3.0, 70.0)) - 0.5);
      scratch = max(scratch, (1.0 - smoothstep(0.0, 0.012, line)) * smoothstep(0.62, 0.8, noise(q + a * 0.37, vec2(6.0, 24.0))));
    }
    float orange = noise(uv, 190.0);
    h = -chip * 0.0016 - scratch * 0.0005 + orange * 0.0002 + chip * noise(uv, 240.0) * 0.001;
    t = clamp(worn * 0.55 + chip * 0.5 + scratch * 0.22, 0.0, 1.0);
  } else if (kind == 3) {
    float big = fbm(uv, 5.0);
    float mid = fbm(uv + 0.3, 22.0);
    float flake = smoothstep(0.5, 0.56, fbm(uv + 0.6, 9.0));
    h = mid * 0.0045 + flake * 0.0018 + noise(uv, 300.0) * 0.0009;
    t = 0.5 + (big - 0.5) * 0.8 + (mid - 0.5) * 0.5 - flake * 0.12;
  } else if (kind == 4) {
    float n = 12.0;
    float w = 0.5 + 0.5 * cos(uv.x * n * 6.28318);
    float run = fbm(uv, vec2(24.0, 3.0));
    float spot = fbm(uv + 0.5, 7.0);
    float lap = smoothstep(0.012, 0.0, abs(fract(uv.y * 2.0) - 0.5) - 0.004);
    h = w * 0.02 + noise(uv, 200.0) * 0.0004 - lap * 0.003;
    t = clamp(0.18 + smoothstep(0.42, 0.72, run * 0.6 + spot * 0.5) * 0.75 + (0.5 - w) * 0.12 + lap * 0.25, 0.0, 1.0);
  } else if (kind == 5) {
    float rows = 7.0;
    float r = floor(uv.y * rows);
    vec2 rnd = h2(vec2(r, 3.0));
    float x = fract(uv.x + rnd.x);
    float v = fract(uv.y * rows);
    float edge = min(v, 1.0 - v) / rows;
    float butt = min(x, 1.0 - x);
    float gap = 1.0 - smoothstep(0.0015, 0.005, min(edge, butt));
    float wav = noise(uv + rnd.x, vec2(4.0, rows * 2.0));
    float grain = noise(vec2(uv.x, uv.y + wav * 0.012), vec2(9.0, 210.0)) * 0.55 + noise(uv, vec2(22.0, 420.0)) * 0.45;
    float split = smoothstep(0.66, 0.74, noise(uv + 0.4, vec2(5.0, 130.0)));
    vec2 nq = vec2(min(abs(x - 0.04), abs(x - 0.96)), min(abs(v - 0.25), abs(v - 0.75)) / rows);
    float nail = 1.0 - smoothstep(0.004, 0.006, length(nq));
    vec2 kn = cells(uv, vec2(4.0, rows));
    float knot = step(0.86, kn.y) * smoothstep(0.55, 0.8, kn.x);
    h = grain * 0.0022 - gap * 0.012 - split * 0.002 + smoothstep(0.0, 0.012, edge) * 0.002 - nail * 0.001;
    t = 0.5 + (rnd.y - 0.5) * 0.42 + (grain - 0.5) * 0.42 - gap * 0.42 - split * 0.16 - nail * 0.3 - knot * 0.22;
  } else if (kind == 6) {
    float n = 96.0;
    vec2 q = uv * n;
    float over = mod(floor(q.x) + floor(q.y), 2.0);
    vec2 f = fract(q) - 0.5;
    float yarn = over > 0.5 ? cos(f.y * 3.0) * (0.75 + 0.25 * cos(f.x * 6.0)) : cos(f.x * 3.0) * (0.75 + 0.25 * cos(f.y * 6.0));
    float fold = ridge(fbm(uv, 3.0));
    float slub = noise(uv, vec2(12.0, 96.0)) * 0.5 + noise(uv, vec2(96.0, 12.0)) * 0.5;
    h = yarn * 0.0006 + fold * fold * 0.006;
    t = 0.5 + (yarn - 0.6) * 0.3 + (slub - 0.5) * 0.34 + (fbm(uv + 0.2, 4.0) - 0.5) * 0.3;
  } else if (kind == 7) {
    vec2 q = uv + vec2(noise(uv, vec2(6.0, 3.0)) - 0.5, 0.0) * 0.12;
    vec2 c = cells(q, vec2(9.0, 3.0));
    vec2 c2 = cells(q + 0.3, vec2(22.0, 8.0));
    float fib = noise(uv, vec2(80.0, 9.0));
    float plate = smoothstep(0.0, 0.26, c.x);
    h = plate * 0.012 + smoothstep(0.0, 0.2, c2.x) * 0.003 + fib * 0.002;
    t = 0.3 + plate * 0.24 + (c.y - 0.5) * 0.2 + (fib - 0.5) * 0.26 + (fbm(uv, 4.0) - 0.5) * 0.2;
  } else if (kind == 8) {
    vec2 q = uv + vec2(noise(uv, 3.0), noise(uv + 0.4, 3.0)) * 0.09;
    float layer = fbm(q, vec2(3.0, 16.0));
    float big = fbm(uv, 3.0);
    float gritty = fbm(uv + 0.6, 34.0);
    float cr = cracks(uv, 4.0, 0.85);
    float step1 = smoothstep(0.42, 0.5, layer) * 0.5 + smoothstep(0.55, 0.6, layer) * 0.5;
    h = big * 0.075 + step1 * 0.026 + gritty * 0.02 - cr * 0.03;
    t = 0.5 + (big - 0.5) * 0.5 + (layer - 0.5) * 0.55 + (gritty - 0.5) * 0.45 - cr * 0.26;
  } else if (kind == 9) {
    vec2 g = grains(uv, 150.0, 0.85);
    vec2 g2 = grains(uv + 0.2, 60.0, 0.22);
    float cr = cracks(uv, 3.0, 0.6);
    float stain = smoothstep(0.52, 0.72, fbm(uv + 0.45, 4.0));
    h = g.x * 0.006 + g2.x * 0.008 - cr * 0.008 + fbm(uv, 5.0) * 0.006;
    t = 0.46 + (g.y - 0.5) * 0.36 + (g2.y - 0.5) * 0.3 * step(0.02, g2.x) - cr * 0.24 - stain * 0.18 + (fbm(uv + 0.8, 6.0) - 0.5) * 0.24;
  } else if (kind == 10) {
    float rows = 5.0;
    float r = floor(uv.y * rows);
    float x = uv.x * 2.5 * 0.8 + mod(r, 2.0) * 0.5;
    // Two blocks per repeat, every other course shifted by half a block.
    float bx = fract(x);
    float by = fract(uv.y * rows);
    vec2 rnd = h2(vec2(mod(floor(x), 2.0), r) + 9.0);
    vec2 e = vec2(min(bx, 1.0 - bx) / 2.0, min(by, 1.0 - by) / rows);
    float wob = (noise(uv, 40.0) - 0.5) * 0.007;
    float face = smoothstep(0.007, 0.013, min(e.x, e.y) + wob);
    vec2 g = grains(uv, 90.0, 0.45);
    float broken = smoothstep(0.62, 0.68, fbm(uv + 0.15, 8.0));
    h = face * (0.009 + rnd.x * 0.003 - broken * 0.006) - g.x * 0.004 + noise(uv, 260.0) * 0.001;
    t = mix(0.66, 0.5 + (rnd.y - 0.5) * 0.3, face) + (fbm(uv, 6.0) - 0.5) * 0.4 - g.x * 0.3 + (noise(uv, 260.0) - 0.5) * 0.14 - broken * 0.08;
  } else {
    vec2 q = uv * 130.0;
    float twill = sin((q.x + q.y) * 3.14159) * 0.5 + 0.5;
    float fold = ridge(fbm(uv + 0.1, 3.0));
    float fold2 = ridge(fbm(uv + 0.6, vec2(5.0, 3.0)));
    h = twill * 0.0003 + pow(fold, 3.0) * 0.006 + pow(fold2, 3.0) * 0.004;
    t = 0.5 + (twill - 0.5) * 0.14 + (fbm(uv, 7.0) - 0.5) * 0.3 + (fold * fold - 0.4) * 0.12;
  }
  return vec2(h, t);
}
void main() {
  float e = 1.0 / SIZE;
  vec2 s = surface(vUv);
  vec2 sx = surface(vUv + vec2(e, 0.0));
  vec2 sy = surface(vUv + vec2(0.0, e));
  vec2 sl = surface(vUv - vec2(e, 0.0));
  vec2 sd = surface(vUv - vec2(0.0, e));
  vec2 slope = vec2(sx.x - sl.x, sy.x - sd.x) / (2.0 * e * tile);
  // How much lower than its surroundings: darkens gaps, pits and joints.
  float dip = (s.x * 4.0 - sx.x - sy.x - sl.x - sd.x) / (e * tile);
  gl_FragColor = vec4(clamp(slope * 0.4 + 0.5, 0.0, 1.0), clamp(0.5 + dip * 0.35, 0.0, 1.0), clamp(s.y, 0.0, 1.0));
}`;

/**
 * All surface textures, drawn on the graphics card into one texture array the first time they're
 * needed: rg = slope, b = crevices, a = tone. With mipmaps they're cheap, crisp up close and calm in
 * the distance, and no image file is ever downloaded.
 */
export function bakeSurfaces(renderer: THREE.WebGLRenderer, size = 1024): THREE.Texture {
  const steps = bakeSteps(renderer, size);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** The same, one texture per `next()`, so the work can be spread over several frames. */
export function* bakeSteps(renderer: THREE.WebGLRenderer, size = 1024): Generator<void, THREE.Texture, void> {
  const target = new THREE.WebGLArrayRenderTarget(size, size, LAYERS, { depthBuffer: false });
  const tex = target.texture;
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  (tex as THREE.Texture & { mipmapsAutoUpdate: boolean }).mipmapsAutoUpdate = false;
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    defines: { SIZE: size.toFixed(1) },
    uniforms: { kind: { value: 0 }, tile: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: FRAGMENT,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const cam = new THREE.Camera();
  for (let i = 0; i < LAYERS; i++) {
    const before = renderer.getRenderTarget();
    mat.uniforms.kind.value = i;
    mat.uniforms.tile.value = TILE[i];
    if (i === LAYERS - 1) (tex as THREE.Texture & { mipmapsAutoUpdate: boolean }).mipmapsAutoUpdate = true;
    renderer.setRenderTarget(target, i);
    renderer.render(quad, cam);
    renderer.setRenderTarget(before);
    yield;
  }
  quad.geometry.dispose();
  mat.dispose();
  return tex;
}
