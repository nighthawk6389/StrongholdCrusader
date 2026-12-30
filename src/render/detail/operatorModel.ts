import * as THREE from 'three';
import { crease, ellipsoid, limb, noise3, roundBox, sculpt, smin, type Sdf } from './sdf';
import { cutout, curve, dome, eggNormal, eggPoint, panel, puffy, strap, surface, type P3 } from './shapes';
import {
  ARM_X, ARM_Y, Bone, bump, clothWeights, fineness, finish, footWeights, handSdf, Mat, merged, plain, REST, rod, rough, slab, smooth, torsoWeights, tube, turned,
  type Geo, type Paint, type SoldierDetail,
} from './soldierModel';

/**
 * Special-forces operators: lean, with everything they carry strapped close. Everybody shares one body, painted
 * per person by the material (see `KIT`), and on top goes one of six looks: a head, a carbine and a few things of
 * his own. The first three looks are the player's, the other three the enemy's (`OPERATORS` in `looks.ts`).
 */

type Bones = Parameters<typeof finish>[2];
type Paints = Parameters<typeof finish>[1];

/**
 * Parts of the body whose colour depends on who wears it: a share of the team colour of -10 and below says which
 * (`OPERATORS` has the colours in the same order). The vertex colour then only holds how shaded a spot is.
 */
const part = (k: number, mat: number): Paint => ({ color: 0xffffff, mat, team: -10 - k });
const KIT = {
  camo: part(0, Mat.Camo),
  shirt: part(1, Mat.Cloth),
  carrier: part(2, Mat.Nylon),
  pouch: part(3, Mat.Nylon),
  strap: part(4, Mat.Nylon),
  hard: part(5, Mat.Hard),
  mag: part(6, Mat.Hard),
  glove: part(7, Mat.Nylon),
  boot: part(8, Mat.Nylon),
  forearm: part(9, Mat.Skin),
  light: part(10, Mat.Plain),
} as const;

const DARK: Paint = { color: 0x1c1d1e, mat: Mat.Hard };
const BLACK: Paint = { color: 0x101112, mat: Mat.Rubber };
const STEEL: Paint = { color: 0x2a2c30, mat: Mat.Metal };
const GLASS: Paint = { color: 0x0b0e14, mat: Mat.Glass };
const PATCH: Paint = { color: 0x2c2c2c, mat: Mat.Nylon, team: 0.8 };
const MARK: Paint = { color: 0x8f8a7c, mat: Mat.Nylon, team: 0.12 };
/** Added to a material: this part belongs to the night-vision goggles and swings up by day. */
export const FLIPS = 16;
export const HINGE: P3 = [0, 1.748, 0.136];

const [SX, SY] = REST[Bone.ArmL];
const KNEE = REST[Bone.ShinL][1];

// ------------------------------------------------------------------ the body in its clothes

/** How thick the arm is along its length from the shoulder joint, and the leg by height (across, front to back, and where its middle is). */
const ARM = curve([-0.06, 0.05], [-0.01, 0.062], [0.045, 0.0675], [0.11, 0.0595], [0.17, 0.0565], [0.25, 0.047], [0.29, 0.047], [0.335, 0.0495], [0.352, 0.052], [0.372, 0.045], [0.42, 0.041], [0.5, 0.0305], [0.56, 0.029]);
const LEG_X = curve([0.1, 0.056], [0.165, 0.061], [0.215, 0.06], [0.28, 0.058], [0.37, 0.063], [0.46, 0.063], [0.52, 0.067], [0.62, 0.077], [0.78, 0.088], [0.94, 0.092]);
const LEG_Z = curve([0.1, 0.06], [0.165, 0.067], [0.215, 0.064], [0.28, 0.065], [0.37, 0.072], [0.46, 0.069], [0.52, 0.073], [0.62, 0.084], [0.78, 0.096], [0.94, 0.1]);
const LEG_MID = curve([0.1, -0.012], [0.25, -0.012], [0.37, -0.016], [0.5, 0.002], [0.7, 0.006], [0.94, -0.006]);

/** Without folds: what straps and pouches lie on. */
function figure(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  if (ax > 0.24 && y > 0.95) return arm(ax, y, z);
  let d = 9;
  if (y > 0.76) {
    d = ellipsoid(x, y, z, 0, 1.335, -0.008, 0.168, 0.17, 0.112);
    d = smin(d, ellipsoid(x, y, z, 0, 1.13, 0.002, 0.143, 0.17, 0.1), 0.09);
    d = smin(d, ellipsoid(x, y, z, 0, 0.972, -0.008, 0.15, 0.1, 0.11), 0.07);
    d = smin(d, ellipsoid(ax, y, z, 0.07, 0.905, -0.04, 0.074, 0.08, 0.07), 0.05);
    d = smin(d, limb(ax, y, z, 0, 1.505, -0.015, 0.155, 1.455, -0.003, 0.05, 0.057), 0.045);
    if (ax > 0.09 && y > 1.2) d = smin(d, arm(ax, y, z), 0.045);
  }
  if (y < 0.98) {
    const rx = LEG_X(y);
    const rz = LEG_Z(y);
    const leg = (Math.hypot((ax - 0.1) / rx, (z - LEG_MID(y)) / rz) - 1) * Math.min(rx, rz) * 0.97;
    d = smin(d, y > 0.93 ? Math.hypot(Math.max(leg, 0), y - 0.93) + Math.min(leg, 0) : leg, 0.03);
  }
  return d;
}

function arm(ax: number, y: number, z: number): number {
  const t = (ax - SX) * ARM_X + (y - SY) * ARM_Y;
  const off = (ax - SX) * -ARM_Y + (y - SY) * ARM_X;
  const c = Math.min(0.56, Math.max(-0.02, t));
  return Math.hypot(off, z * 0.97, t - c) - ARM(c);
}

function bodySdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = figure(x, y, z);
  if (d > 0.05 || d < -0.05) return d;
  if (ax > 0.2 && y > 0.95) {
    const t = (ax - SX) * ARM_X + (y - SY) * ARM_Y;
    if (t > 0.38) return d + 0.0015 * (noise3(x * 30, y * 30, z * 30) - 0.5);
    // The sleeve: tight, wrinkled at the elbow and where it's pushed up.
    const amp = 0.0025 + 0.006 * bump(t - 0.27, 0.05) + 0.005 * bump(t - 0.35, 0.03) + 0.004 * bump(t - 0.02, 0.05);
    const s = x > 0 ? 7 : 31;
    return d - amp * (crease(t * 34 + z * 12 + s, (ax - y) * 6, z * 10 + s) - 0.35);
  }
  if (y < 0.9) {
    // Trousers: a pocket on the thigh, folds behind the knee, at the groin and over the boot.
    d = smin(d, roundBox(ax, y, z + (y - 0.7) * 0.08, 0.181, 0.7, 0.0, 0.016, 0.078, 0.058, 0.012), 0.01);
    d = smin(d, roundBox(ax, y, z + (y - 0.7) * 0.08, 0.184, 0.762, 0.0, 0.018, 0.02, 0.06, 0.008), 0.006);
    const back = smooth(0.02, -0.04, z);
    const amp = 0.003 + 0.008 * bump(y - (KNEE + 0.0), 0.06) * back + 0.009 * bump(y - 0.2, 0.05) + 0.007 * bump(y - 0.85, 0.05) + 0.004 * bump(y - 0.6, 0.05);
    const w = noise3(x * 6 + 9, y * 6, z * 6) * 1.6;
    d -= amp * (crease(x * 7 + 11, y * 27 + w + ax * 10 - z * 9, z * 7 + 5) - 0.35);
    // A gap between the legs, or folds that touch grow together and stretch into a web when he runs.
    return y < 0.82 ? Math.max(d, 0.016 * smooth(0, 0.03, 0.82 - y) - ax) : d;
  }
  // The shirt: pulled tight by the carrier, bunched above the belt.
  return d - (0.002 + 0.005 * bump(y - 1.06, 0.05)) * (crease(x * 7 + 11, y * 24 + ax * 8, z * 7 + 5) - 0.35);
}

function bootSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x) - 0.1;
  let d = limb(ax, y, z, 0, 0.1, -0.022, 0, 0.21, -0.016, 0.043, 0.048);
  d = smin(d, limb(ax, y * 1.12, z, 0.001, 0.07, 0.005, 0.004, 0.052, 0.105, 0.044, 0.036), 0.04);
  d = smin(d, ellipsoid(ax, y, z, 0, 0.062, -0.042, 0.039, 0.052, 0.044), 0.025);
  // Toe cap and heel cup stand out a little.
  d -= 0.003 * smooth(0.1, 0.106, z) + 0.003 * smooth(0.075, 0.068, y) * smooth(-0.03, -0.036, z);
  return Math.max(d, 0.02 - y);
}

// ------------------------------------------------------------------ putting it together

/** What throws a shadow on its surroundings: the body and everything that sticks out from it. */
let blocks: Sdf[] = [];
const solid = (x: number, y: number, z: number): number => {
  let d = figure(x, y, z);
  for (const b of blocks) d = Math.min(d, b(x, y, z));
  return d;
};

/** Darken a finished part where other things crowd it (under pouches, behind straps, between the legs). */
function shaded(g: Geo, field: Sdf): Geo {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const c = g.getAttribute('color');
  for (let i = 0; i < p.count; i++) {
    let dark = 0;
    for (const [h, w] of [[0.014, 0.5], [0.045, 0.5]]) {
      const d = field(p.getX(i) + n.getX(i) * h, p.getY(i) + n.getY(i) * h, p.getZ(i) + n.getZ(i) * h);
      dark += w * Math.min(1, Math.max(0, 1 - d / h));
    }
    const k = 1 - 0.72 * dark;
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return g;
}

/** Only the triangles whose middle is on the side asked for, with only the points they use. */
function only(g: Geo, keep: (x: number, y: number, z: number) => boolean): Geo {
  const p = g.getAttribute('position');
  const ix = g.index!.array;
  const map = new Int32Array(p.count).fill(-1);
  const from: number[] = [];
  const out: number[] = [];
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [ix[t], ix[t + 1], ix[t + 2]];
    if (!keep((p.getX(a) + p.getX(b) + p.getX(c)) / 3, (p.getY(a) + p.getY(b) + p.getY(c)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3)) continue;
    for (const v of [a, b, c]) {
      if (map[v] < 0) (map[v] = from.length), from.push(v);
      out.push(map[v]);
    }
  }
  const r = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) {
    const s = a.itemSize;
    const src = a.array;
    const arr = new Float32Array(from.length * s);
    from.forEach((v, i) => {
      for (let q = 0; q < s; q++) arr[i * s + q] = src[v * s + q];
    });
    r.setAttribute(k, new THREE.BufferAttribute(arr, s));
  }
  r.setIndex(out);
  return r;
}

/**
 * Two cloths meeting: points near the seam (where `s` = 0) are pulled onto it, so the line between the colours is
 * clean, and the two sides come apart. `way`: the direction `s` grows in, one unit long.
 */
function seam(g: Geo, s: (x: number, y: number, z: number) => number, way: (x: number) => P3, cell: number): [Geo, Geo] {
  snap(g, s, way, cell);
  return [only(g, (x, y, z) => s(x, y, z) < 0), only(g, (x, y, z) => s(x, y, z) >= 0)];
}
function snap(g: Geo, s: (x: number, y: number, z: number) => number, way: (x: number) => P3, cell: number): void {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const d = s(p.getX(i), p.getY(i), p.getZ(i));
    if (Math.abs(d) > cell * 0.7) continue;
    const w = way(p.getX(i));
    p.setXYZ(i, p.getX(i) - w[0] * d, p.getY(i) - w[1] * d, p.getZ(i) - w[2] * d);
  }
}

/** The point on his clothes nearest to this one, `gap` above them, and which way is out. */
function snug(x: number, y: number, z: number, gap: number): { p: P3; n: P3 } {
  const e = 0.004;
  let n: [number, number, number] = [0, 0, 1];
  for (let k = 0; k < 4; k++) {
    const d = figure(x, y, z);
    n = [figure(x + e, y, z) - figure(x - e, y, z), figure(x, y + e, z) - figure(x, y - e, z), figure(x, y, z + e) - figure(x, y, z - e)];
    const l = Math.hypot(...n) || 1;
    n = [n[0] / l, n[1] / l, n[2] / l];
    const m = d - gap;
    [x, y, z] = [x - n[0] * m, y - n[1] * m, z - n[2] * m];
  }
  return { p: [x, y, z], n };
}

/** A strap drawn tight along these points. */
function tight(points: P3[], w: number, thick: number, n: number, gap = 0.002, loop = false): Geo {
  const path = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), loop);
  const v = new THREE.Vector3();
  const at = new Map<number, { p: P3; n: P3 }>();
  const lie = (t: number): { p: P3; n: P3 } => {
    let s = at.get(t);
    if (!s) at.set(t, (s = (path.getPoint(t, v), snug(v.x, v.y, v.z, gap))));
    return s;
  };
  return strap(n, (t) => lie(t).p, (t) => lie(t).n, w, thick, loop);
}

/** A loop round the body or a leg (`cx`) at height `y`. */
function round(y: number, w: number, thick: number, n: number, gap: number, cx = 0, r = 0.16): Geo {
  const pts: P3[] = [];
  for (let k = 0; k < 10; k++) pts.push([cx + r * Math.sin((k / 10) * Math.PI * 2), y, r * Math.cos((k / 10) * Math.PI * 2)]);
  // (On his sides out is out, not up: keep it level.)
  const g = tight(pts, w, thick, n, gap, true);
  return g;
}

interface Builder {
  parts: Geo[];
  put(g: Geo, p: Paints, b: Bones, casts?: boolean | Sdf): void;
}

function builder(field: Sdf): Builder {
  const parts: Geo[] = [];
  return {
    parts,
    put(g, p, b, casts = false): void {
      if (rough) {
        g.computeBoundingBox();
        const box = g.boundingBox!;
        if (box.max.distanceTo(box.min) < 0.07) return;
      }
      if (casts === true) {
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        const [cx, cy, cz] = [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2];
        const [hx, hy, hz] = [(max.x - min.x) / 2, (max.y - min.y) / 2, (max.z - min.z) / 2];
        const r = Math.min(hx, hy, hz) * 0.5;
        blocks.push((x, y, z) => roundBox(x, y, z, cx, cy, cz, hx, hy, hz, r));
      } else if (casts) blocks.push(casts);
      parts.push(shaded(finish(g, p, b), field));
    },
  };
}

// ------------------------------------------------------------------ what they carry

/** Where the plates lie on chest and back. */
const chestZ = (x: number, y: number): number => 0.106 - 1.5 * x * x - 0.8 * (y - 1.33) ** 2;
const backZ = (x: number, y: number): number => -0.122 + 1.3 * x * x + 0.6 * (y - 1.33) ** 2;
/** A plate with its upper corners cut away for the arms. */
const plateHalf = (v: number): number => 0.127 - 0.048 * smooth(0.6, 1, v);

function vest(b: Builder): void {
  const { put } = b;
  const n = rough ? 2 : plain ? 4 : 8;
  const m = rough ? 1 : plain ? 2 : 4;
  type Half = (v: number) => number;
  /** Something flat on his front (or back). */
  const lay = (half: Half | number, y0: number, y1: number, lift: number, d: number, p: Paint, o: { puff?: number; x?: number; r?: number; back?: boolean; nx?: number; ny?: number } = {}): void => {
    const h = typeof half === 'number' ? (): number => half : half;
    const s = o.back ? -1 : 1;
    const z = (x: number, y: number): number => (o.back ? backZ(x, y) - lift : chestZ(x, y) + lift);
    const cx = o.x ?? 0;
    const small = h(0.5) < 0.06;
    put(panel(h, y0, y1, z, d * s, o.nx ?? (small ? Math.max(1, n >> 2) : n), o.ny ?? (small ? m >> 1 || 1 : m), o), p, torsoWeights, (x, y, zz) => {
      const v = Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
      return Math.max(Math.abs(x - cx) - h(v), Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2, s * (zz - z(x, y)) - d);
    });
  };
  const rows = (ys: number[], half: number, lift: number, back: boolean): void => {
    if (plain) return;
    for (const y of ys) lay(half, y, y + 0.02, lift, 0.0035, KIT.strap, { back, nx: 6, ny: 1, r: 0.003 });
  };

  // Plates, and the straps over the shoulders.
  lay(plateHalf, 1.13, 1.455, 0, 0.021, KIT.carrier, { r: 0.012 });
  lay(plateHalf, 1.125, 1.465, 0, 0.021, KIT.carrier, { r: 0.012, back: true });
  for (const s of [-1, 1]) {
    put(tight([[s * 0.076, 1.43, 0.125], [s * 0.086, 1.5, 0.08], [s * 0.092, 1.55, 0.01], [s * 0.088, 1.53, -0.07], [s * 0.076, 1.44, -0.15]], 0.052, 0.015, rough ? 4 : 10, 0.004), KIT.carrier, torsoWeights);
    // (A buckle on each, and the drag of the pack straps.)
    if (!rough) put(slab(0.036, 0.026, 0.011, 0.004, s * 0.079, 1.452, 0.119, -0.5), KIT.hard, torsoWeights);
    // Open webbing round his ribs.
    for (const y of rough ? [1.2] : [1.158, 1.196, 1.234]) {
      put(tight([[s * 0.1, y, 0.13], [s * 0.15, y, 0.07], [s * 0.17, y, 0], [s * 0.15, y, -0.07], [s * 0.1, y, -0.14]], rough ? 0.1 : 0.028, 0.008, rough ? 4 : plain ? 6 : 10, 0.004), KIT.strap, torsoWeights);
    }
  }

  // Front: three magazines in open pouches, their tops showing; above them a flat pocket and patches.
  lay(0.121, 1.132, 1.232, 0.02, 0.01, KIT.pouch, { r: 0.006 });
  for (const cx of [-0.079, 0, 0.079]) {
    lay(0.0355, 1.138, 1.222, 0.029, 0.024, KIT.pouch, { x: cx, puff: 0.004 });
    const z = chestZ(cx, 1.2) + 0.041;
    put(slab(0.058, 0.1, 0.021, 0.004, cx, 1.232, z, -0.04, cx * 2.6), KIT.mag, torsoWeights, true);
    put(slab(0.063, 0.014, 0.028, 0.004, cx, 1.285, z - 0.002, -0.04, cx * 2.6), KIT.hard, torsoWeights);
    if (!plain) {
      for (const k of [0, 1]) put(slab(0.05, 0.004, 0.0235, 0.001, cx, 1.25 + k * 0.014, z, -0.04, cx * 2.6), KIT.hard, torsoWeights);
      put(slab(0.016, 0.05, 0.005, 0.002, cx, 1.205, z + 0.0155, -0.1, cx * 2.6), KIT.strap, torsoWeights);
    }
  }
  if (!rough) {
    lay(0.072, 1.316, 1.372, 0.02, 0.013, KIT.pouch, { puff: 0.004 });
    rows([1.32, 1.35], 0.066, 0.036, false);
    lay(0.034, 1.392, 1.43, 0.021, 0.004, PATCH, { x: 0.04, nx: 1, ny: 1, r: 0.003 });
    lay(0.03, 1.395, 1.418, 0.021, 0.004, KIT.strap, { x: -0.042, nx: 1, ny: 1, r: 0.003 });
    // Push-to-talk box on its cable, a light stick, a pair of plastic cuffs.
    put(slab(0.03, 0.044, 0.017, 0.005, 0.089, 1.388, 0.122, -0.25, 0.2), KIT.hard, torsoWeights);
    put(tube([[0.09, 1.408, 0.127], [0.105, 1.46, 0.105], [0.1, 1.512, 0.05], [0.07, 1.54, 0.015]], 0.0036, 14), BLACK, torsoWeights);
    put(turned(rod(0.0065, 0.0065, 0.1, 0, 0, 0, 8), -0.099, 1.372, 0.117, Math.PI / 2 + 0.15, 0, 0.12), KIT.light, torsoWeights);
    for (const k of plain ? [0] : [0, 1]) put(tube([[-0.06 - k * 0.008, 1.312, 0.128], [-0.09, 1.29 - k * 0.006, 0.134], [-0.118, 1.312, 0.114], [-0.108, 1.335, 0.112]], 0.0026, 12), BLACK, torsoWeights);
  }

  // Back: a flat pack zipped to the plate, with a pocket, a patch, webbing and the drinking hose over his shoulder.
  const pack = (v: number): number => 0.106 - 0.022 * smooth(0.55, 1, v);
  lay(pack, 1.158, 1.448, 0.019, 0.034, KIT.carrier, { back: true, r: 0.016, puff: 0.014 });
  lay(0.086, 1.172, 1.274, 0.056, 0.024, KIT.pouch, { back: true, r: 0.012, puff: 0.009 });
  if (!rough) {
    lay(0.05, 1.368, 1.418, 0.059, 0.005, PATCH, { back: true, nx: 2, ny: 1, r: 0.004 });
    if (!plain) for (const [w, y, tilt] of [[0.026, 1.396, 0.6], [-0.026, 1.396, -0.6], [0, 1.379, 0]]) put(slab(w ? 0.026 : 0.05, 0.0055, 0.004, 0.001, w * 0.36, y, backZ(0, 1.39) - 0.066, 0, 0, w ? -tilt : 0), MARK, torsoWeights);
    rows([1.292, 1.33], 0.088, 0.062, true);
    if (!plain) put(tight([[-0.07, 1.262, -0.24], [0, 1.262, -0.24], [0.07, 1.262, -0.24]], 0.006, 0.002, 6, 0.0925), KIT.hard, torsoWeights);
    for (const s of [-1, 1]) {
      const z = backZ(s * 0.071, 1.3);
      put(slab(0.02, 0.262, 0.004, 0.0015, s * 0.071, 1.3, z - 0.067, 0.02), KIT.strap, torsoWeights);
      put(slab(0.03, 0.024, 0.012, 0.004, s * 0.071, 1.352, z - 0.07), KIT.hard, torsoWeights);
      put(slab(0.03, 0.024, 0.012, 0.004, s * 0.071, 1.222, z - 0.086), KIT.hard, torsoWeights);
    }
    put(tube([[-0.034, 1.44, -0.155], [-0.03, 1.476, -0.168], [0.03, 1.476, -0.168], [0.034, 1.44, -0.155]], 0.0075, 12), KIT.strap, torsoWeights);
    put(tube([[0.05, 1.43, -0.17], [0.075, 1.5, -0.13], [0.084, 1.566, -0.03], [0.086, 1.545, 0.05], [0.082, 1.485, 0.105]], 0.0062, 22), BLACK, torsoWeights);
    put(turned(rod(0.009, 0.007, 0.03, 0, 0, 0, 8), 0.081, 1.472, 0.116, 1.2), KIT.strap, torsoWeights);
  }
  // Radio beside it, with a stub and a long bent aerial.
  put(slab(0.05, 0.14, 0.036, 0.007, 0.122, 1.29, -0.148, 0, -0.35), KIT.hard, torsoWeights, true);
  if (!rough) {
    put(slab(0.054, 0.09, 0.041, 0.007, 0.122, 1.262, -0.149, 0, -0.35), KIT.pouch, torsoWeights);
    put(turned(rod(0.009, 0.009, 0.02, 0, 0, 0, 10), 0.112, 1.368, -0.146, Math.PI / 2), KIT.hard, torsoWeights);
  }
  put(tube([[0.131, 1.355, -0.155], [0.134, 1.47, -0.165], [0.139, 1.6, -0.185], [0.15, 1.72, -0.225], [0.157, 1.78, -0.26]], 0.0036, 16), BLACK, torsoWeights);

  // His sides: a pouch each, stun grenades on the right.
  put(turned(puffy(0.042, 0.105, 0.075, 5, plain ? 2 : 4), 0.166, 1.186, 0.012), KIT.pouch, torsoWeights, true);
  for (const k of [0, 1]) {
    const z = 0.022 - k * 0.047;
    put(turned(rod(0.0195, 0.0195, 0.095, 0, 0, 0, plain ? 8 : 14), -0.17, 1.19, z, Math.PI / 2), { color: 0x3b3f41, mat: Mat.Hard }, torsoWeights, true);
    if (rough) continue;
    put(turned(puffy(0.046, 0.062, 0.046, 6, plain ? 2 : 3), -0.17, 1.166, z), KIT.pouch, torsoWeights);
    put(slab(0.018, 0.018, 0.02, 0.003, -0.17, 1.246, z), STEEL, torsoWeights);
    put(slab(0.005, 0.055, 0.012, 0.001, -0.19, 1.226, z, 0, 0, -0.08), STEEL, torsoWeights);
  }
}

/** The belt and what hangs from it. */
function belt(b: Builder): void {
  const { put } = b;
  const hips = Bone.Hips;
  put(round(0.992, 0.046, 0.011, rough ? 12 : plain ? 20 : 36, 0.005), KIT.strap, hips);
  if (!rough) put(slab(0.05, 0.04, 0.012, 0.004, 0, 0.992, 0.128), KIT.hard, hips);
  /** Hang something at `az` round the belt (0 = in front, growing to his left). */
  const hang = (g: Geo, az: number, y: number, gap: number, p: Paint, casts = true, bone: Bones = hips): void => {
    const s = snug(0.2 * Math.sin(az), y, 0.2 * Math.cos(az), gap);
    g.rotateY(Math.atan2(s.n[0], s.n[2]));
    put(g.translate(s.p[0], y, s.p[2]), p, bone, casts);
  };
  const q = plain ? 2 : 4;
  // Pistol magazines, a tourniquet, the dump pouch, first aid at the back, a hand grenade.
  for (const k of [0, 1]) {
    hang(puffy(0.03, 0.066, 0.028, 6, q), 0.5 + k * 0.24, 0.988, 0.027, KIT.pouch);
    if (!rough) hang(slab(0.022, 0.03, 0.016, 0.003, 0, 0, 0), 0.5 + k * 0.24, 1.03, 0.026, KIT.hard, false);
  }
  hang(puffy(0.035, 0.092, 0.03, 4, q), -0.55, 0.985, 0.027, BLACK);
  if (!rough) hang(slab(0.037, 0.014, 0.032, 0.003, 0, 0, 0), -0.55, 1.012, 0.027, KIT.light, false);
  hang(puffy(0.115, 0.15, 0.058, 3.2, plain ? 2 : 5), 1.95, 0.945, 0.03, KIT.pouch);
  if (!rough) hang(puffy(0.122, 0.018, 0.064, 5, q), 1.95, 1.006, 0.031, KIT.strap, false);
  hang(puffy(0.145, 0.078, 0.056, 5, plain ? 2 : 5), Math.PI, 0.985, 0.032, KIT.pouch);
  if (!rough) {
    hang(slab(0.13, 0.006, 0.004, 0.0015, 0, 0, 0), Math.PI, 1.003, 0.061, KIT.hard, false);
    for (const [w, t] of [[0.026, 0.009], [0.009, 0.026]]) hang(slab(w, t, 0.005, 0.001, 0, 0, 0), Math.PI, 0.976, 0.0605, MARK, false);
  }
  hang(puffy(0.052, 0.07, 0.044, 3.4, q), -2.35, 0.985, 0.028, KIT.pouch);
  if (!rough) {
    // The pin and lever of the grenade in there.
    hang(slab(0.02, 0.018, 0.018, 0.003, 0, 0, 0), -2.35, 1.026, 0.028, STEEL, false);
    const ring = new THREE.TorusGeometry(0.012, 0.0018, 4, 12);
    ring.deleteAttribute('uv');
    hang(ring, -2.35, 1.03, 0.042, STEEL, false);
  }

  // Pistol on the right thigh, on a strap from the belt and another round the leg.
  const leg = Bone.ThighR;
  put(slab(0.008, 0.12, 0.05, 0.003, -0.178, 0.94, 0.004, 0, 0, 0.13), KIT.strap, clothWeights);
  put(cutout([[-0.034, 0.9], [0.036, 0.905], [0.042, 0.86], [0.03, 0.75], [0.012, 0.742], [-0.016, 0.745], [-0.03, 0.82]], 0.036, 0.006, -0.212), KIT.hard, leg, true);
  put(slab(0.012, 0.1, 0.074, 0.004, -0.197, 0.835, 0.0), KIT.hard, leg);
  put(cutout([[0.026, 0.932], [0.028, 0.89], [-0.012, 0.888], [-0.03, 0.892], [-0.088, 0.874], [-0.102, 0.91], [-0.036, 0.938]], 0.027, 0.005, -0.212), DARK, leg);
  put(round(0.775, 0.026, 0.005, rough ? 6 : plain ? 10 : 18, 0.003, -0.1, 0.11), KIT.strap, leg);
}

/** Knee pads, laces and soles, a watch, the cuffs and the patches on his arms. */
function limbs(b: Builder): void {
  const { put } = b;
  for (const [s, foot] of [[-1, Bone.FootR], [1, Bone.FootL]] as const) {
    // Knee pads bend with the cloth under them, or they stand off like blades when he kneels.
    const front = (x: number, y: number): number => 0.062 - 5 * (x - s * 0.1) ** 2 - 2.2 * (y - 0.485) ** 2;
    const x = s * 0.1;
    const half = (v: number): number => 0.038 + 0.014 * Math.sin(Math.min(1, v * 1.15) * Math.PI);
    put(panel(half, 0.415, 0.558, front, 0.024, rough ? 1 : plain ? 2 : 5, rough ? 1 : plain ? 2 : 5, { x, r: 0.012, puff: 0.006 }), KIT.hard, clothWeights, (px, y, z) => roundBox(px, y, z, x, 0.487, 0.062, 0.05, 0.07, 0.022, 0.015));
    if (!rough) {
      put(panel(() => 0.03, 0.452, 0.53, (px, y) => front(px, y) + 0.026, 0.007, plain ? 1 : 3, plain ? 1 : 3, { x, r: 0.006, puff: 0.002 }), KIT.strap, clothWeights);
      for (const y of [0.434, 0.542]) put(round(y, 0.02, 0.004, plain ? 9 : 16, 0.004, x, 0.09), KIT.strap, clothWeights);
      // Sole: welt, tread and heel.
      const sole: [number, number][] = [[-0.09, 0.022], [-0.076, 0.034], [-0.03, 0.034], [0.03, 0.038], [0.09, 0.047], [0.13, 0.04], [0.152, 0.018], [0.153, -0.014], [0.135, -0.036], [0.09, -0.043], [0.03, -0.035], [-0.03, -0.033], [-0.076, -0.033], [-0.09, -0.02]];
      const flat = cutout(sole.map(([z, w]) => [z, w * s] as const), 0.018, 0.004);
      flat.rotateZ(Math.PI / 2);
      put(flat.translate(x, 0.02, 0), BLACK, foot);
      for (const [z, d, w] of plain ? [[-0.057, 0.064, 0.064]] : [[-0.057, 0.06, 0.064], [0.035, 0.022, 0.07], [0.068, 0.022, 0.078], [0.1, 0.022, 0.082]]) put(slab(w, 0.014, d, 0.003, x, 0.007, z), BLACK, foot);
      if (!plain) for (let k = 0; k < 5; k++) put(slab(0.044 - k * 0.002, 0.006, 0.007, 0.002, x, 0.099 + k * 0.019, 0.06 - k * 0.0145, -0.7), KIT.strap, footWeights);
    } else put(slab(0.08, 0.026, 0.24, 0.004, x, 0.013, 0.03), BLACK, foot);
  }
  if (rough) return;
  // A watch on the inside of his left wrist.
  const at = (t: number, off: number, z: number): P3 => [SX + ARM_X * t - ARM_Y * off, SY + ARM_Y * t + ARM_X * off, z];
  const ring: P3[] = Array.from({ length: 8 }, (_, k) => at(0.475, 0.05 * Math.sin((k / 8) * Math.PI * 2), 0.05 * Math.cos((k / 8) * Math.PI * 2)));
  put(tight(ring, 0.02, 0.004, plain ? 7 : 12, 0.001, true), BLACK, Bone.ForeL);
  put(turned(slab(0.012, 0.03, 0.03, 0.004, 0, 0, 0), ...at(0.475, 0.037, 0), 0, 0, 0.61), DARK, Bone.ForeL);
  // Sleeves end in a cuff, pushed up below the elbow; the arm patches in the side's colour.
  for (const s of [-1, 1]) {
    const cuff = ring.map(([, , z], k): P3 => {
      const p = at(0.361, 0.06 * Math.sin((k / 8) * Math.PI * 2), z);
      return [s * p[0], p[1], p[2] * 1.2];
    });
    put(tight(cuff, 0.018, 0.005, plain ? 8 : 16, 0.001, true), KIT.camo, clothWeights);
    const q = at(0.082, 0.1, 0);
    const lie = snug(s * q[0], q[1], q[2], 0.002);
    put(strap(plain ? 3 : 6, (t) => snug(s * at(0.05 + 0.058 * t, 0.1, 0)[0], at(0.05 + 0.058 * t, 0.1, 0)[1], 0, 0.002).p, () => lie.n, 0.05, 0.003), PATCH, clothWeights);
  }
}

// ------------------------------------------------------------------ the body, in steps

export function operatorSteps(detail: SoldierDetail): (() => Geo)[] {
  const k = detail === 'hero' ? 1.5 : detail === 'near' ? 2.6 : 4.4;
  const level = <T,>(f: () => T): T => {
    fineness(detail !== 'hero', detail === 'far');
    try {
      return f();
    } finally {
      fineness(false, false);
    }
  };
  const wrist = REST[Bone.HandL];
  return [
    // Kit first: it shades the clothes under it.
    () =>
      level(() => {
        blocks = [];
        const b = builder(solid);
        vest(b);
        belt(b);
        limbs(b);
        return merged(b.parts);
      }),
    () => {
      const cell = 0.0098 * k;
      const g = sculpt(bodySdf, [-0.54, 0.14, -0.17], [0.54, 1.57, 0.17], cell);
      // Nothing under the plates is ever seen.
      const seen = only(g, (x, y, z) => !(Math.abs(x) < plateHalf((y - 1.13) / 0.33) - 0.035 && y > 1.165 && y < 1.42 && Math.abs(z) > 0.04));
      const along = (x: number, y: number): number => (Math.abs(x) - SX) * ARM_X + (y - SY) * ARM_Y;
      const out = (x: number): P3 => [Math.sign(x) * ARM_X, ARM_Y, 0];
      const [up, bare] = seam(seen, (x, y) => (Math.abs(x) > 0.24 && y > 0.95 ? along(x, y) - 0.362 : -1), out, cell);
      // The sleeve is set in round the shoulder and along the armpit.
      const pit = (x: number, y: number): number => (Math.abs(x) - SX) * -ARM_Y + (y - SY) * ARM_X + 0.08;
      snap(up, (x, y) => (y > 1.1 && along(x, y) > -cell ? pit(x, y) : 9), (x) => [Math.sign(x) * -ARM_Y, ARM_X, 0], cell);
      const [body, sleeves] = seam(up, (x, y) => (y > 1.1 ? Math.min(along(x, y) + 0.004, pit(x, y)) : -1), out, cell);
      const [legs, shirt] = seam(body, (_x, y) => y - 0.99, () => [0, 1, 0], cell);
      return merged([[legs, KIT.camo], [sleeves, KIT.camo], [shirt, KIT.shirt], [bare, KIT.forearm]].map(([g, p]) => shaded(finish(g as Geo, p as Paint, clothWeights), solid)));
    },
    () => level(() => finish(strap(rough ? 6 : plain ? 10 : 24, (t) => [0.064 * Math.sin(t * Math.PI * 2), 1.503 - 0.016 * Math.cos(t * Math.PI * 2), -0.021 + 0.066 * Math.cos(t * Math.PI * 2)], (t) => [Math.sin(t * Math.PI * 2), 0.25, Math.cos(t * Math.PI * 2)], (t) => 0.05 + 0.03 * bump(t - 0.5, 0.2), 0.007, true), KIT.shirt, NECK)),
    () => shaded(finish(sculpt(bootSdf, [-0.17, 0.0, -0.11], [0.17, 0.24, 0.18], 0.0082 * k), KIT.boot, footWeights), solid),
    ...([1, -1] as const).map((s) => (): Geo => {
      // Hand space → the end of the resting forearm: knuckles along the arm, palm toward the body.
      const place = (g: Geo): Geo => g.rotateZ(s > 0 ? -(Math.PI - 0.61) : Math.PI - 0.61).translate(s * wrist[0], wrist[1], wrist[2]);
      const bone = s > 0 ? Bone.HandL : Bone.HandR;
      const parts = [finish(place(sculpt(s > 0 ? (x, y, z) => handSdf(-x, y, z) : handSdf, [-0.085, -0.065, -0.06], [0.085, 0.13, 0.08], 0.0062 * k)), KIT.glove, bone)];
      if (detail !== 'far')
        level(() => {
          parts.push(finish(place(slab(0.013, 0.026, 0.086, 0.005, s * 0.02, 0.088, 0, 0, 0, s * 0.3)), KIT.hard, bone));
          parts.push(finish(place(turned(puffy(0.068, 0.022, 0.066, 5, plain ? 2 : 4), 0, -0.012, 0)), KIT.strap, bone));
        });
      return merged(parts);
    }),
  ];
}

// ------------------------------------------------------------------ heads

/** (Skin with a trace of team colour is hair to the shader.) */
const HAIR: Paint = { color: 0x261d17, mat: Mat.Skin, team: 0.02 };
const GINGER: Paint = { color: 0x4a2f1d, mat: Mat.Skin, team: 0.02 };
const EYE: Paint = { color: 0x9a8f84, mat: Mat.Skin };
const IRIS: Paint = { color: 0x1a1512, mat: Mat.Glass };
const skin = (color: number): Paint => ({ color, mat: Mat.Skin });
const cloth = (color: number, team = 0): Paint => ({ color, mat: Mat.Cloth, team });
const nylon = (color: number, team = 0): Paint => ({ color, mat: Mat.Nylon, team });
const hard = (color: number, team = 0): Paint => ({ color, mat: Mat.Hard, team });

/** Skull and jaw, with eye sockets; `beard` 0..1. */
function faceSdf(beard: number): Sdf {
  return (x, y, z) => {
    const ax = Math.abs(x);
    let d = ellipsoid(x, y, z, 0, 1.675, -0.01, 0.078, 0.099, 0.095);
    d = smin(d, ellipsoid(ax, y, z, 0.012, 1.612, 0.024, 0.052, 0.054, 0.062), 0.035);
    d = smin(d, ellipsoid(x, y, z, 0, 1.573, 0.07, 0.024, 0.017, 0.02), 0.025);
    d = smin(d, ellipsoid(ax, y, z, 0.046, 1.642, 0.057, 0.02, 0.014, 0.022), 0.02);
    d = smin(d, limb(ax, y, z, 0.008, 1.682, 0.083, 0.05, 1.681, 0.067, 0.0085, 0.008), 0.014);
    d = Math.max(d, 0.0125 - Math.hypot(ax - 0.031, y - 1.662, z - 0.092));
    d = smin(d, limb(x, y, z, 0, 1.676, 0.083, 0, 1.6415, 0.101, 0.006, 0.0085), 0.011);
    d = smin(d, ellipsoid(ax, y, z, 0.0095, 1.6385, 0.092, 0.0055, 0.006, 0.009), 0.007);
    d = smin(d, limb(ax, y, z, 0, 1.606, 0.084, 0.02, 1.605, 0.076, 0.0075, 0.005), 0.006);
    d = smin(d, limb(x, y, z, 0, 1.46, -0.022, 0, 1.6, -0.014, 0.058, 0.055), 0.03);
    if (beard > 0 && y < 1.67) {
      d -= hairy(x, y, z) * (0.004 + 0.009 * smooth(0.0, 0.07, z)) * beard * (0.8 + 0.5 * noise3(x * 70, y * 18, z * 70));
      d = smin(d, ellipsoid(x, y, z, 0, 1.556, 0.068, 0.027 * beard, 0.026 * beard, 0.021), 0.024);
    }
    return d;
  };
}
/** Where a beard grows: from in front of the ears along the jaw, round the mouth. */
function hairy(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const top = 1.622 + smooth(0.03, 0.07, ax) * 0.035;
  const lips = bump(y - 1.606, 0.0075) * smooth(0.024, 0.014, ax);
  return smooth(top + 0.007, top - 0.013, y) * smooth(1.52, 1.548, y) * smooth(-0.022, -0.004, z) * (1 - lips);
}

/** A gaiter pulled up over the nose, or (`all`) a balaclava. */
function maskSdf(all: boolean): Sdf {
  const face = faceSdf(0);
  return (x, y, z) => {
    let d = face(x, y, z) - 0.0065;
    // Taut from the nose to the chin.
    d = smin(d, limb(x, y, z, 0, 1.634, 0.092, 0, 1.585, 0.078, 0.02, 0.022), 0.025);
    const q = Math.hypot(x / 0.076, (z + 0.008) / 0.08);
    d = smin(d, Math.hypot((q - 1) * 0.078, (y - 1.518) * 0.7) - 0.018, 0.03);
    const amp = 0.003 + 0.007 * bump(y - 1.535, 0.04);
    d -= amp * (crease(x * 9 + 4, y * 42 + x * 12, z * 9) - 0.4);
    return all ? d : Math.max(d, y - 1.647 - 0.012 * smooth(0.05, 0.0, Math.abs(x)) + 0.02 * smooth(0.0, -0.06, z));
  };
}

/** His left half of a hard mask: corners, and the flat faces between them. The eyes are the last one. */
const MASK: P3[] = [
  [0, 1.716, 0.099], [0.05, 1.714, 0.088], [0.084, 1.704, 0.042], // 0 forehead
  [0, 1.688, 0.114], [0.05, 1.694, 0.103], [0.089, 1.684, 0.045], // 3 brow
  [0.012, 1.672, 0.101], [0.036, 1.68, 0.094], [0.067, 1.679, 0.077], [0.05, 1.655, 0.085], [0.02, 1.655, 0.097], // 6 round the eye
  [0, 1.67, 0.117], [0, 1.637, 0.131], [0.015, 1.634, 0.119], // 11 nose
  [0.055, 1.642, 0.101], [0.087, 1.652, 0.05], [0.061, 1.612, 0.093], // 14 cheek
  [0, 1.612, 0.124], [0.027, 1.61, 0.116], [0.05, 1.578, 0.08], [0.08, 1.606, 0.036], // 17 mouth and jaw
  [0, 1.565, 0.102], [0.025, 1.561, 0.094], [0, 1.549, 0.074], [0.046, 1.556, 0.054], // 21 chin
  [0, 1.74, 0.086], [0.05, 1.738, 0.076], [0.078, 1.722, 0.022], [0.074, 1.684, 0.022], [0.07, 1.652, 0.026], [0.062, 1.604, 0.014], [0.034, 1.552, 0.034], [0, 1.545, 0.05], // 25 edges, turned in
];
const MASK_FACES = [
  [0, 1, 4, 3], [1, 2, 5, 4], [3, 4, 7], [3, 7, 6], [3, 6, 11], [4, 5, 8], [4, 8, 7], [11, 6, 10, 13], [11, 13, 12], [10, 9, 14, 13], [9, 8, 14], [8, 5, 15], [8, 15, 14],
  [14, 15, 20, 16], [13, 14, 16, 18], [12, 13, 18, 17], [17, 18, 22, 21], [18, 16, 19, 22], [16, 20, 19], [21, 22, 23], [22, 19, 24, 23], [19, 20, 24],
  [25, 26, 1, 0], [26, 27, 2, 1], [27, 28, 5, 2], [28, 29, 15, 5], [29, 30, 20, 15], [30, 31, 24, 20], [31, 32, 23, 24],
];
const MASK_EYE = [6, 7, 8, 9, 10];
/** Flat faces, mirrored to both sides. */
function facets(points: P3[], faces: number[][]): Geo {
  const pos: number[] = [];
  const index: number[] = [];
  for (const s of [1, -1]) {
    for (const f of faces) {
      for (let k = 1; k < f.length - 1; k++) {
        const tri = s > 0 ? [f[0], f[k], f[k + 1]] : [f[0], f[k + 1], f[k]];
        // (Clockwise from outside as listed, so turned round.)
        for (const i of tri.reverse()) index.push(pos.length / 3), pos.push(points[i][0] * s, points[i][1], points[i][2]);
      }
    }
  }
  return surface(pos, null, index);
}

/** A hood drawn over a cap and a scarf, falling onto the shoulders. */
function hoodSdf(x: number, y: number, z: number): number {
  let d = ellipsoid(x, y, z, 0, 1.685, -0.014, 0.106, 0.121, 0.126);
  d = smin(d, limb(x, y, z, 0, 1.73, -0.07, 0, 1.7, -0.13, 0.05, 0.022), 0.05);
  d = smin(d, limb(x, y, z, 0, 1.6, -0.045, 0, 1.56, -0.05, 0.1, 0.1), 0.05);
  d = smin(d, ellipsoid(x, y, z, 0, 1.512, -0.015, 0.135, 0.045, 0.112), 0.035);
  const amp = 0.004 + 0.007 * bump(y - 1.54, 0.05);
  d -= amp * (crease(x * 8 + 2, y * 22 + Math.abs(x) * 16, z * 8 - y * 9) - 0.4);
  // Hollow, and open in front: the edge comes forward over the brow.
  const face = Math.hypot(x / 0.078, (y - 1.648) / 0.098) - 1;
  d = Math.max(d, -Math.max(face * 0.08, -(z - 0.0)));
  return Math.max(d, -(ellipsoid(x, y, z, 0, 1.668, -0.012, 0.087, 0.104, 0.1)));
}

const HELMET_C: P3 = [0, 1.692, -0.008];
const HELMET_R: P3 = [0.109, 0.123, 0.134];
/** The rim: level over the brow, cut high over the ears, low at the back. */
const RIM = curve([0, 0.085], [0.75, 0.07], [1.1, 0.25], [1.95, 0.27], [2.5, -0.26], [Math.PI, -0.33]);
const wrap = (az: number): number => Math.abs(((az + Math.PI) % (Math.PI * 2)) - Math.PI);
const egg = (az: number, el: number, off = 0): P3 => eggPoint(HELMET_C, HELMET_R, az, el, off);
const eggOut = (az: number, el: number): P3 => eggNormal(HELMET_R, az, el);

interface HelmetLook {
  shell: Paint;
  /** Fabric panels, and the one on top in the side's colour. */
  panel: Paint;
  mark: Paint;
  headset: Paint;
  /** No chin strap to be seen (it's under a mask). */
  bare?: boolean;
}

function helmet(b: Builder, o: HelmetLook): void {
  const { put } = b;
  const h = Bone.Head;
  const na = rough ? 12 : plain ? 20 : 40;
  put(dome(HELMET_C, HELMET_R, (az) => RIM(wrap(az)), na, rough ? 3 : plain ? 5 : 9, 0.013), o.shell, h);
  if (rough) {
    put(strap(4, (t) => overTop(0.95 + t * 1.5, 0.002), (t) => overOut(0.95 + t * 1.5), 0.07, 0.006), o.mark, h);
    put(turned(puffy(0.09, 0.06, 0.05, 5, 1), 0, 1.71, -0.145), o.panel, h);
    return;
  }
  // The rim's rubber edge.
  const edge = Array.from({ length: na + 1 }, (_, i) => Math.PI * (1 + (i / na) * 2));
  put(tube(edge.map((a) => egg(a, RIM(wrap(a)) + 0.006, 0.0005) as [number, number, number]), 0.0052, na), BLACK, h);
  for (const s of [-1, 1]) {
    // Rails over the ears, with the arms of the headset clipped to them.
    put(strap(plain ? 4 : 10, (t) => egg(s * (0.82 + t * 1.35), RIM(1.4) + 0.1 - 0.05 * Math.abs(t - 0.5), 0.0), (t) => eggOut(s * (0.82 + t * 1.35), 0.3), (t) => 0.017 + 0.008 * bump(t - 0.45, 0.3), 0.0085), DARK, h);
    put(strap(plain ? 3 : 6, (t) => egg(s * (1.02 + t * 1.3), 0.8 - 0.1 * t, -0.0055), (t) => eggOut(s * (1.02 + t * 1.3), 0.8 - 0.1 * t), 0.05, 0.0085), o.panel, h);
    put(slab(0.012, 0.05, 0.016, 0.004, s * 0.108, 1.705, 0.004), DARK, h);
    put(turned(puffy(0.026, 0.074, 0.058, 4, plain ? 2 : 4), s * 0.091, 1.66, -0.004), BLACK, h);
    put(turned(puffy(0.02, 0.062, 0.046, 3.4, plain ? 2 : 4), s * 0.106, 1.66, -0.004), o.headset, h);
    if (o.bare) continue;
    // Chin strap.
    put(tube([[s * 0.098, 1.712, 0.048], [s * 0.081, 1.655, 0.05], [s * 0.062, 1.592, 0.05], [s * 0.028, 1.556, 0.068], [0, 1.552, 0.074]], 0.0044, 12), BLACK, h);
    put(tube([[s * 0.1, 1.68, -0.058], [s * 0.084, 1.63, -0.01], [s * 0.071, 1.612, 0.05]], 0.004, 8), BLACK, h);
  }
  // Panels over the top, the last one in the side's colour.
  put(strap(plain ? 4 : 8, (t) => overTop(0.72 + t * 0.87, -0.0055), (t) => overOut(0.72 + t * 0.87), 0.05, 0.0085), o.panel, h);
  put(strap(plain ? 3 : 6, (t) => overTop(1.58 + t * 0.56, -0.0055), (t) => overOut(1.58 + t * 0.56), 0.05, 0.0095), o.mark, h);
  // Strobe, battery pack, and the cable from there to the front.
  put(turned(slab(0.026, 0.014, 0.042, 0.004, 0, 0, 0), ...overTop(2.27, 0.007), -(2.27 - Math.PI / 2)), DARK, h);
  put(turned(slab(0.012, 0.006, 0.012, 0.002, 0, 0, 0), ...overTop(2.2, 0.015), -(2.2 - Math.PI / 2)), { color: 0xffffff, mat: Mat.Glow, team: 1 }, h);
  put(turned(puffy(0.078, 0.052, 0.034, 6, plain ? 2 : 4), 0, 1.7, -0.153, 0.05), o.panel, h);
  put(slab(0.082, 0.014, 0.036, 0.003, 0, 1.712, -0.153, 0.05), DARK, h);
  put(slab(0.05, 0.026, 0.014, 0.005, 0, 1.655, -0.139, 0.2), BLACK, h);
  if (!plain) put(tube([0, 0.2, 0.4, 0.6, 0.8, 1].map((t): [number, number, number] => egg(Math.PI - 0.22 - t * 2.6, 0.12 + 0.95 * Math.sin(t * Math.PI), 0.004) as [number, number, number]), 0.0032, 26), BLACK, h);
  // Shroud on the brow.
  put(turned(slab(0.042, 0.054, 0.012, 0.004, 0, 0, 0), ...overTop(0.5, 0.003), -0.54), DARK, h);
  put(turned(slab(0.028, 0.028, 0.02, 0.003, 0, 0, 0), ...overTop(0.47, 0.012), -0.4), BLACK, h);
}
/** Along the middle of the helmet from front to back. */
const overTop = (a: number, off: number): [number, number, number] => (a < Math.PI / 2 ? eggPoint(HELMET_C, HELMET_R, 0, a, off) : eggPoint(HELMET_C, HELMET_R, Math.PI, Math.PI - a, off));
const overOut = (a: number): P3 => (a < Math.PI / 2 ? eggOut(0, a) : eggOut(Math.PI, Math.PI - a));

/** Night-vision goggles, modelled in front of the eyes: two tubes, or four spread out to see more. */
function goggles(b: Builder, four: boolean, body: Paint): void {
  const flip = (p: Paint): Paint => ({ ...p, mat: p.mat + FLIPS });
  const put = (g: Geo, p: Paint): void => b.put(g, flip(p), Bone.Head);
  if (rough) put(slab(0.03, 0.1, 0.02, 0.004, 0, 1.712, 0.15), DARK);
  put(slab(0.026, 0.034, 0.03, 0.004, 0, 1.742, 0.146), DARK);
  put(slab(0.022, 0.06, 0.016, 0.003, 0, 1.712, 0.158, -0.08), DARK);
  put(slab(0.034, 0.02, 0.034, 0.005, 0, 1.69, 0.16), body);
  put(slab(four ? 0.13 : 0.075, 0.015, 0.032, 0.005, 0, 1.68, 0.158), body);
  const seg = rough ? 6 : plain ? 8 : 16;
  for (const [x, yaw] of four ? [[0.026, 0.06], [-0.026, -0.06], [0.066, 0.5], [-0.066, -0.5]] : [[0.033, 0], [-0.033, 0]]) {
    const at = (g: Geo): Geo => g.rotateY(yaw).translate(x, 1.66, 0.162 - Math.abs(yaw) * 0.02);
    const r = four ? 0.0175 : 0.0195;
    if (rough) {
      put(at(rod(r * 1.15, r, 0.1, 0, 0, 0, seg)), body);
      continue;
    }
    put(at(rod(r * 0.92, r, 0.062, 0, 0, 0.002, seg)), body);
    put(at(rod(r * 1.16, r * 1.16, 0.022, 0, 0, 0.042, seg)), DARK);
    put(at(rod(r * 1.02, r * 1.16, 0.008, 0, 0, 0.056, seg)), DARK);
    put(at(rod(r * 0.93, r * 0.93, 0.002, 0, 0, 0.0612, seg)), GLASS);
    put(at(rod(r * 0.9, r * 1.1, 0.02, 0, 0, -0.037, seg)), BLACK);
    put(at(slab(0.012, 0.018, 0.03, 0.003, 0, 0.018, 0.0)), DARK);
  }
}

/** Along the front of the face at height `y`: glasses, goggles, their bands. */
const ringed = (y: number, rx: number, rz: number, from: number, to: number) => ({
  at: (t: number): P3 => [rx * Math.sin(from + (to - from) * t), y, -0.008 + rz * Math.cos(from + (to - from) * t)],
  out: (t: number): P3 => [Math.sin(from + (to - from) * t) / rx, 0, Math.cos(from + (to - from) * t) / rz],
});

/** Wraparound shooting glasses. */
function shades(b: Builder): void {
  const w = ringed(1.662, 0.082, 0.107, -1.12, 1.12);
  const n = plain ? 6 : 16;
  b.put(strap(n, w.at, w.out, (t) => 0.039 - 0.02 * smooth(0.3, 0.5, Math.abs(t - 0.5)) - 0.006 * bump(t - 0.5, 0.05), 0.004), { color: 0x14100c, mat: Mat.Glass }, Bone.Head);
  const top = ringed(1.681, 0.0835, 0.1085, -1.15, 1.15);
  b.put(strap(n, (t) => [top.at(t)[0], 1.6805 - 0.01 * smooth(0.25, 0.5, Math.abs(t - 0.5)), top.at(t)[2]], top.out, 0.007, 0.0045), BLACK, Bone.Head);
  for (const s of [-1, 1]) b.put(slab(0.004, 0.009, 0.08, 0.002, s * 0.0795, 1.668, 0.0), BLACK, Bone.Head);
}

/** Ballistic goggles on an elastic band. */
function ballistic(b: Builder, lens: number, band: number, far: number): void {
  const n = plain ? 6 : 14;
  const f = ringed(1.662, 0.083, 0.106, -0.98, 0.98);
  b.put(strap(n, f.at, f.out, (t) => 0.064 - 0.022 * smooth(0.36, 0.5, Math.abs(t - 0.5)), 0.017), BLACK, Bone.Head);
  const l = ringed(1.663, 0.0965, 0.1205, -0.86, 0.86);
  b.put(strap(n, l.at, l.out, (t) => 0.046 - 0.018 * smooth(0.34, 0.5, Math.abs(t - 0.5)) - 0.008 * bump(t - 0.5, 0.06), 0.005), { color: lens, mat: Mat.Glass }, Bone.Head);
  const s = ringed(1.674, 0.083 + far, 0.098 + far, 0.95, Math.PI * 2 - 0.95);
  b.put(strap(plain ? 8 : 20, s.at, s.out, 0.028, 0.004), nylon(band), Bone.Head);
}

/** Microphone on its arm. */
function mic(b: Builder): void {
  b.put(tube([[0.104, 1.64, 0.012], [0.096, 1.612, 0.05], [0.07, 1.6, 0.088], [0.03, 1.602, 0.113]], 0.0033, 14), BLACK, Bone.Head);
  b.put(turned(puffy(0.024, 0.015, 0.015, 2.6, plain ? 2 : 3), 0.022, 1.602, 0.115), BLACK, Bone.Head);
}

const NECK: Bones = (_x, y, _z, w) => {
  const h = smooth(1.5, 1.57, y);
  w[Bone.Chest] = 1 - h;
  w[Bone.Head] = h;
};
const under = (x: number, y: number, z: number): boolean => ellipsoid(x, y, z, ...HELMET_C, HELMET_R[0] - 0.006, HELMET_R[1] - 0.006, HELMET_R[2] - 0.006) < 0 && y > 1.735;

interface Finer {
  /** Cell size of what gets sculpted. */
  cell: number;
}

function face(b: Builder, o: Finer, color: number, beard: number, hair: Paint, hidden: (x: number, y: number, z: number) => boolean): void {
  const f = faceSdf(beard);
  const g = only(sculpt(f, [-0.1, 1.46, -0.12], [0.1, 1.79, 0.13], o.cell), (x, y, z) => !hidden(x, y, z));
  const bearded = (x: number, y: number, z: number): boolean => beard > 0 && (hairy(x, y, z) > 0.3 || (y < 1.575 && y > 1.52 && z > 0.05));
  const s = skin(color);
  const nape = (_x: number, y: number, z: number): boolean => z < -0.03 && y > 1.6;
  b.put(g, (x, y, z) => (bearded(x, y, z) || nape(x, y, z) ? hair : s), NECK);
}
/** Eyes narrowed under heavy lids and brows. */
function eyes(b: Builder, color: number, hair: Paint): void {
  if (rough) return;
  const lid = skin(new THREE.Color(color).multiplyScalar(0.72).getHex());
  for (const s of [-1, 1]) {
    const ball = (r: number, from: number, to: number): Geo => new THREE.SphereGeometry(r, plain ? 6 : 12, plain ? 3 : 6, 0, Math.PI * 2, from, to);
    b.put(turned(ball(0.0108, 0, Math.PI), s * 0.03, 1.6605, 0.0738), EYE, Bone.Head);
    b.put(turned(ball(0.0054, 0, Math.PI).scale(1, 1, 0.55), s * 0.0298, 1.6603, 0.0818), IRIS, Bone.Head);
    b.put(turned(ball(0.0118, 0, Math.PI * 0.5), s * 0.03, 1.6612, 0.0738, 0.26, 0, -s * 0.1), lid, Bone.Head);
    b.put(turned(ball(0.0116, Math.PI * 0.5, Math.PI * 0.5), s * 0.03, 1.6575, 0.0735, -0.12), lid, Bone.Head);
    b.put(strap(plain ? 2 : 6, (t) => [s * (0.011 + 0.04 * t), 1.6805 + 0.0045 * Math.sin(t * 2.4), 0.0925 - 0.006 * t - 0.018 * t * t], (t) => [s * 0.6 * t, 0.25, 1], (t) => 0.0085 - 0.004 * t, 0.0035), hair, Bone.Head);
  }
}

// ------------------------------------------------------------------ carbines

/** Pistol grip at the origin, muzzle towards +z, its bore and sights where the rifle's are (see `rifle` there). */
interface Carbine {
  /** Body, furniture (handguard, stock, suppressor) and magazine. */
  metal: Paint;
  fittings: Paint;
  can: Paint;
  mag: Paint;
  /** Holographic sight with a magnifier behind it, or a short telescope. */
  sight: 'holo' | 'scope';
  /** The enemy's: a stamped, square thing with a curved magazine and a folding stock. */
  square?: boolean;
}

function carbine(b: Builder, o: Carbine): void {
  const put = (g: Geo, p: Paint, small = false): void => {
    if (rough && small) return;
    b.parts.push(finish(g, p, Bone.Gun));
  };
  const seg = rough ? 5 : plain ? 8 : 14;
  const Y = 0.068;
  const { metal, fittings, can, mag } = o;
  if (o.square) {
    put(cutout([[-0.085, 0.036], [-0.085, 0.086], [-0.07, 0.094], [0.1, 0.094], [0.118, 0.084], [0.118, 0.022], [0.064, 0.018], [0.02, 0.024]], 0.036, 0.004), metal);
    put(cutout([[0.118, 0.034], [0.118, 0.096], [0.3, 0.096], [0.33, 0.086], [0.33, 0.044], [0.31, 0.034]], 0.046, 0.009), fittings);
    // Magazine: long and well curved.
    put(cutout([[0.066, 0.02], [0.122, 0.02], [0.13, -0.045], [0.153, -0.108], [0.186, -0.158], [0.142, -0.184], [0.108, -0.138], [0.08, -0.07]], 0.026, 0.005), mag);
    for (const k of [0, 1, 2]) put(slab(0.03, 0.005, 0.046, 0.001, 0, -0.04 - k * 0.038, 0.105 + k * 0.012 + k * k * 0.004, 0.2 + k * 0.14), metal, true);
    // Skeleton stock: a bar above, a strut below, a plate at the shoulder.
    put(slab(0.018, 0.02, 0.165, 0.004, 0, 0.076, -0.165), metal);
    put(slab(0.014, 0.016, 0.16, 0.003, 0, 0.03, -0.168, 0.34), metal);
    put(slab(0.03, 0.118, 0.018, 0.005, 0, 0.036, -0.252, -0.05), BLACK);
    put(slab(0.03, 0.02, 0.075, 0.006, 0, 0.09, -0.17), fittings, true);
    put(slab(0.006, 0.02, 0.05, 0.002, -0.021, 0.076, 0.02), STEEL, true);
    put(slab(0.024, 0.007, 0.012, 0.002, -0.026, 0.084, 0.052), STEEL, true);
    if (!plain) for (const s of [-1, 1]) for (let k = 0; k < 4; k++) put(slab(0.003, 0.02, 0.018, 0.001, s * 0.0235, 0.066, 0.165 + k * 0.036, 0.35), BLACK, true);
  } else {
    // Upper and lower halves, with the bolt cover, the round forward assist and the charging handle.
    put(cutout([[-0.075, 0.05], [-0.075, 0.084], [-0.068, 0.09], [0.112, 0.09], [0.118, 0.084], [0.118, 0.048]], 0.034, 0.005), metal);
    put(cutout([[-0.078, 0.03], [-0.074, 0.052], [0.118, 0.052], [0.126, 0.044], [0.128, -0.008], [0.064, -0.014], [0.06, 0.018], [-0.03, 0.016]], 0.03, 0.004), fittings);
    put(slab(0.003, 0.02, 0.06, 0.001, -0.018, 0.07, 0.048), STEEL, true);
    put(turned(rod(0.007, 0.007, 0.018, 0, 0, 0, 8), -0.02, 0.072, -0.012, 0, Math.PI / 2 + 0.4), metal, true);
    put(slab(0.034, 0.008, 0.016, 0.002, 0, 0.088, -0.07), STEEL, true);
    // Handguard: eight-sided, slotted, a rail on top.
    put(octagon(0.021, 0.0245, 0.25).translate(0, Y, 0.243), fittings);
    if (!plain) for (const s of [-1, 1]) for (let k = 0; k < 5; k++) put(slab(0.003, 0.009, 0.032, 0.002, s * 0.0208, Y, 0.145 + k * 0.046), BLACK, true);
    // Magazine: a slight curve, a floor plate, ribs.
    put(cutout([[0.068, -0.006], [0.122, -0.006], [0.128, -0.07], [0.144, -0.136], [0.089, -0.15], [0.073, -0.08]], 0.023, 0.004), mag);
    put(slab(0.027, 0.012, 0.062, 0.003, 0, -0.146, 0.118, 0.24), BLACK, true);
    if (!plain) for (const s of [-1, 1]) put(slab(0.002, 0.075, 0.01, 0.001, s * 0.012, -0.07, 0.102, -0.17), BLACK, true);
    // Collapsing stock on its tube.
    put(rod(0.0135, 0.0135, 0.13, 0, 0.07, -0.135, seg), STEEL);
    put(cutout([[-0.128, 0.09], [-0.128, 0.05], [-0.18, 0.032], [-0.222, -0.012], [-0.24, -0.028], [-0.254, -0.024], [-0.254, 0.088], [-0.24, 0.094]], 0.032, 0.006), fittings);
    put(slab(0.034, 0.122, 0.014, 0.005, 0, 0.032, -0.26, -0.03), BLACK);
    if (!plain) for (const s of [-1, 1]) put(slab(0.006, 0.02, 0.09, 0.004, s * 0.017, 0.074, -0.19), BLACK, true);
  }
  // Pistol grip, trigger and its guard.
  put(cutout([[-0.024, 0.026], [0.018, 0.022], [0.012, -0.014], [-0.012, -0.082], [-0.052, -0.072], [-0.036, -0.02]], 0.028, 0.008), o.square ? BLACK : fittings);
  put(tube([[0, 0.018, 0.016], [0, -0.012, 0.02], [0, -0.014, 0.046], [0, 0.01, 0.064]], 0.003, 8), metal, true);
  put(tube([[0, 0.016, 0.038], [0, 0.0, 0.039], [0, -0.006, 0.034]], 0.0026, 5), STEEL, true);
  // Rail along the top, barrel, suppressor.
  put(slab(0.02, 0.008, o.square ? 0.36 : 0.43, 0.002, 0, 0.097, o.square ? 0.125 : 0.15), metal);
  if (!plain) for (let k = 0; k < (o.square ? 12 : 15); k++) put(slab(0.0215, 0.005, 0.012, 0.0012, 0, 0.1015, -0.05 + k * 0.0285), metal, true);
  put(rod(0.0085, 0.0085, 0.08, 0, Y, 0.385, seg), STEEL);
  put(rod(0.0195, 0.0195, 0.165, 0, Y, 0.492, seg + 2), can);
  if (!rough) {
    put(rod(0.0165, 0.0195, 0.008, 0, Y, 0.5785, seg + 2), can);
    put(rod(0.0092, 0.0092, 0.002, 0, Y, 0.583, seg), BLACK);
    for (const z of o.square ? [0.42, 0.44, 0.46] : [0.418, 0.43]) put(rod(0.0212, 0.0212, 0.007, 0, Y, z, seg + 2), metal);
  }
  if (o.sight === 'holo') {
    // A hooded window on a riser, and the magnifier behind it.
    put(slab(0.034, 0.024, 0.062, 0.004, 0, 0.113, 0.055), DARK);
    if (rough) put(slab(0.044, 0.045, 0.045, 0.004, 0, 0.143, 0.055), DARK);
    else {
      for (const s of [-1, 1]) put(cutout([[0.03, 0.122], [0.076, 0.122], [0.076, 0.158], [0.066, 0.168], [0.044, 0.168], [0.03, 0.15]], 0.005, 0.001, s * 0.021), DARK);
      put(slab(0.046, 0.006, 0.026, 0.002, 0, 0.167, 0.055), DARK);
      put(slab(0.038, 0.036, 0.003, 0.001, 0, 0.144, 0.062), { color: 0x2a1a12, mat: Mat.Glass });
      put(slab(0.03, 0.02, 0.034, 0.003, 0, 0.114, -0.028), DARK);
      put(rod(0.0165, 0.0165, 0.066, 0, 0.143, -0.028, seg), DARK);
      put(rod(0.0195, 0.0195, 0.014, 0, 0.143, -0.002, seg), DARK);
      put(rod(0.018, 0.018, 0.014, 0, 0.143, -0.056, seg), BLACK);
      for (const z of [0.0055, -0.0635]) put(rod(0.0145, 0.0145, 0.002, 0, 0.143, z, seg), GLASS);
    }
  } else {
    put(slab(0.026, 0.026, 0.1, 0.004, 0, 0.114, 0.03), DARK);
    put(rod(0.0155, 0.0155, 0.21, 0, 0.143, 0.03, seg), DARK);
    put(rod(0.021, 0.0165, 0.05, 0, 0.143, 0.13, seg), DARK, true);
    put(rod(0.0165, 0.0215, 0.05, 0, 0.143, -0.082, seg), DARK, true);
    put(turned(rod(0.0105, 0.0105, 0.02, 0, 0, 0, 10), 0, 0.165, 0.03, Math.PI / 2), DARK, true);
    put(turned(rod(0.0105, 0.0105, 0.02, 0, 0, 0, 10), -0.022, 0.143, 0.03, 0, Math.PI / 2), DARK, true);
    put(rod(0.0185, 0.0185, 0.002, 0, 0.143, 0.1555, seg), { color: 0x241018, mat: Mat.Glass }, true);
    put(rod(0.0185, 0.0185, 0.002, 0, 0.143, -0.1075, seg), GLASS, true);
  }
  // Laser box, torch, a stubby handstop under the hand's front edge, folded sights.
  put(slab(0.046, 0.026, 0.066, 0.004, 0, 0.115, 0.315), can);
  put(rod(0.006, 0.006, 0.003, 0.012, 0.117, 0.3495, 8), GLASS, true);
  put(rod(0.0135, 0.011, 0.075, -0.032, 0.076, 0.33, seg), DARK, true);
  put(rod(0.0115, 0.0115, 0.003, -0.032, 0.076, 0.3685, seg), { color: 0x6a675c, mat: Mat.Glass }, true);
  put(tube([[0.014, 0.11, 0.28], [0.024, 0.09, 0.24], [0.024, 0.092, 0.18]], 0.0028, 8), BLACK, true);
  put(cutout([[0.292, 0.046], [0.345, 0.046], [0.332, 0.026], [0.306, -0.006], [0.288, -0.008], [0.284, 0.012]], 0.024, 0.006), BLACK);
  // Sling, hanging in a loose loop.
  put(tube([[0.018, 0.05, -0.225], [0.044, -0.05, -0.13], [0.05, -0.112, 0.05], [0.042, -0.05, 0.22], [0.022, 0.055, 0.33]], 0.0052, 26), nylon(0x2a2824));
}

/** An eight-sided bar along z with flat faces. */
function octagon(hx: number, hy: number, len: number): Geo {
  const c = hx * 0.5;
  return cutoutZ([[-hx, -hy + c], [-hx + c, -hy], [hx - c, -hy], [hx, -hy + c], [hx, hy - c], [hx - c, hy], [-hx + c, hy], [-hx, hy - c]], len);
}
function cutoutZ(points: readonly (readonly [number, number])[], len: number): Geo {
  // (Cut out as seen from the side, then turned to face along the barrel.)
  return cutout(points.map(([x, y]) => [-x, y] as const), len, plain ? 0 : 0.003).rotateY(-Math.PI / 2);
}

// ------------------------------------------------------------------ the six looks

/** What makes him who he is: head, carbine, and what only he carries. */
export function buildOperatorLook(look: number, detail: SoldierDetail): Geo {
  fineness(detail !== 'hero', detail === 'far');
  blocks = [];
  // (Only the head's own things shade each other; the body is far enough.)
  const b = builder((x, y, z) => {
    let d = 9;
    for (const f of blocks) d = Math.min(d, f(x, y, z));
    return d;
  });
  const { put } = b;
  const o: Finer = { cell: detail === 'hero' ? 0.0068 : detail === 'near' ? 0.0115 : 0.021 };
  const h = Bone.Head;
  const shell: Sdf = (x, y, z) => Math.max(ellipsoid(x, y, z, ...HELMET_C, ...HELMET_R), 1.7 - y);
  const TAN = 0x8b7a55;
  try {
    if (look === 0) {
      // Bearded, bare-faced, helmet.
      blocks.push(shell);
      face(b, o, 0xb98562, 1, HAIR, under);
      eyes(b, 0xb98562, HAIR);
      helmet(b, { shell: hard(0x5d6147), panel: nylon(0x6c6a4e), mark: PATCH, headset: hard(0x6b6549) });
      goggles(b, false, DARK);
      mic(b);
      carbine(b, { metal: hard(0x2b2b29), fittings: hard(TAN), can: hard(0x7d6e4e), mag: hard(TAN), sight: 'holo' });
    } else if (look === 1) {
      // Cap on back to front, dark glasses, red beard, headset over the cap.
      face(b, o, 0xcf9d78, 0.9, GINGER, (x, y, z) => ellipsoid(x, y, z, ...CAP_C, CAP_R[0] - 0.004, CAP_R[1] - 0.004, CAP_R[2] - 0.004) < 0 && y > 1.72);
      shades(b);
      cap(b, cloth(0x6f6a4c), PATCH);
      for (const s of [-1, 1]) {
        put(turned(puffy(0.028, 0.08, 0.062, 4, plain ? 2 : 4), s * 0.088, 1.66, -0.004), BLACK, h);
        put(turned(puffy(0.022, 0.068, 0.05, 3.4, plain ? 2 : 4), s * 0.105, 1.66, -0.004), hard(0x5c5a45), h);
      }
      put(strap(rough ? 5 : plain ? 8 : 18, (t) => [Math.cos(t * Math.PI) * 0.096, 1.692 + Math.sin(t * Math.PI) * 0.106, -0.004], (t) => [Math.cos(t * Math.PI), Math.sin(t * Math.PI), 0], 0.024, 0.008), BLACK, h);
      mic(b);
      carbine(b, { metal: hard(0x2b2b29), fittings: hard(0x34332f), can: hard(TAN), mag: hard(0x2b2b29), sight: 'scope' });
    } else if (look === 2) {
      // Gaiter up over the nose, helmet.
      blocks.push(shell);
      face(b, o, 0x6d452e, 0, HAIR, (x, y, z) => under(x, y, z) || y < 1.625);
      eyes(b, 0x6d452e, HAIR);
      put(only(sculpt(maskSdf(false), [-0.11, 1.47, -0.12], [0.11, 1.68, 0.14], o.cell * 1.15), (x, y, z) => !under(x, y, z)), cloth(0x4c4f3d), NECK);
      helmet(b, { shell: hard(TAN), panel: nylon(0x776a4c), mark: PATCH, headset: hard(0x3a3b36) });
      goggles(b, false, DARK);
      mic(b);
      carbine(b, { metal: hard(0x2b2b29), fittings: hard(0x7a6a49), can: hard(0x2b2b29), mag: hard(0x2b2b29), sight: 'holo' });
    } else if (look === 3) {
      // Theirs: balaclava, ballistic goggles, helmet.
      blocks.push(shell);
      put(only(sculpt(maskSdf(true), [-0.11, 1.47, -0.13], [0.11, 1.79, 0.14], o.cell * 1.15), (x, y, z) => !under(x, y, z)), cloth(0x18191b), NECK);
      ballistic(b, 0x2c0d08, 0x141414, 0.034);
      helmet(b, { shell: hard(0x1b1c1e), panel: nylon(0x232427), mark: PATCH, headset: hard(0x18191a) });
      goggles(b, false, DARK);
      carbine(b, { metal: hard(0x17181a), fittings: hard(0x1d1e20), can: hard(0x141517), mag: hard(0x1d1e20), sight: 'holo', square: true });
    } else if (look === 4) {
      // Theirs: a hard mask, four tubes.
      blocks.push(shell);
      put(only(sculpt(maskSdf(true), [-0.11, 1.47, -0.13], [0.11, 1.79, 0.14], o.cell * 1.3), (x, y, z) => !under(x, y, z) && !(z > 0.036 && y > 1.58)), cloth(0x141517), NECK);
      put(facets(MASK, MASK_FACES), hard(0x1f2124), h);
      put(facets(MASK, [MASK_EYE]), { color: 0x3d0a06, mat: Mat.Glass }, h);
      for (const s of [-1, 1]) {
        for (let k = 0; k < 3; k++) put(slab(0.024, 0.0045, 0.006, 0.001, s * 0.041, 1.6 - k * 0.0105, 0.1 - k * 0.0055, 0.6, s * 0.62, s * 0.2), BLACK, h);
        put(slab(0.01, 0.02, 0.08, 0.003, s * 0.083, 1.655, -0.005), BLACK, h);
      }
      helmet(b, { shell: hard(0x141517), panel: nylon(0x1c1d1f), mark: PATCH, headset: hard(0x141517), bare: true });
      goggles(b, true, hard(0x121314));
      carbine(b, { metal: hard(0x141517), fittings: hard(0x1a1b1d), can: hard(0x101112), mag: hard(0x55201b), sight: 'scope', square: true });
    } else {
      // Theirs: hood up, scarf over the face, goggles.
      put(sculpt(maskSdf(true), [-0.11, 1.5, -0.02], [0.11, 1.74, 0.14], o.cell * 1.3), cloth(0x2f2524), NECK);
      ballistic(b, 0x2c0b07, 0x101010, 0.012);
      put(sculpt(hoodSdf, [-0.16, 1.45, -0.17], [0.16, 1.84, 0.14], o.cell * 1.35), cloth(0x26262a), NECK);
      for (const s of [-1, 1]) {
        put(turned(puffy(0.026, 0.078, 0.06, 4, plain ? 2 : 4), s * 0.102, 1.662, 0.0), BLACK, h);
        put(turned(puffy(0.022, 0.066, 0.048, 3.4, plain ? 2 : 4), s * 0.118, 1.662, 0.0), hard(0x1d1e20), h);
      }
      put(strap(rough ? 5 : plain ? 8 : 18, (t) => [Math.cos(t * Math.PI) * 0.1115, 1.688 + Math.sin(t * Math.PI) * 0.1145, 0], (t) => [Math.cos(t * Math.PI), Math.sin(t * Math.PI), 0], 0.022, 0.008), BLACK, h);
      put(strap(rough ? 2 : 4, (t) => [0.026 * (t * 2 - 1), 1.8015 - 0.004 * (t * 2 - 1) ** 2, 0], (t) => [0.25 * (t * 2 - 1), 1, 0], 0.03, 0.011), PATCH, h);
      carbine(b, { metal: hard(0x17181a), fittings: hard(0x1d1e20), can: hard(0x141517), mag: hard(0x55201b), sight: 'holo', square: true });
    }
    return merged(b.parts);
  } finally {
    fineness(false, false);
  }
}

const CAP_C: P3 = [0, 1.694, -0.01];
const CAP_R: P3 = [0.0905, 0.103, 0.108];
/** A baseball cap worn back to front: the strap across the forehead, the peak down the neck. */
function cap(b: Builder, p: Paint, mark: Paint): void {
  const { put } = b;
  const h = Bone.Head;
  const low = curve([0, 0.2], [0.9, 0.12], [1.6, 0.02], [Math.PI, -0.12]);
  const at = (az: number, el: number, off = 0): P3 => eggPoint(CAP_C, CAP_R, az, el, off);
  put(dome(CAP_C, CAP_R, (az) => low(wrap(az)), rough ? 10 : plain ? 18 : 32, rough ? 3 : plain ? 4 : 8, 0.006, (az, el) => (plain ? 0 : 0.0014 * Math.abs(Math.cos(az * 3)) * Math.cos(el))), p, h);
  // The peak: a bent leaf from the back.
  const n = rough ? 4 : plain ? 6 : 14;
  const pos: number[] = [];
  const index: number[] = [];
  for (const side of [1, -1]) {
    for (let j = 0; j <= 3; j++) {
      for (let i = 0; i <= n; i++) {
        const u = (i / n) * 2 - 1;
        const root = at(Math.PI + u * 0.92, low(Math.PI - Math.abs(u) * 0.92) + 0.03);
        const reach = 0.074 * Math.sqrt(Math.max(0, 1 - u * u)) * (j / 3);
        pos.push(root[0], root[1] - reach * 0.42 - u * u * 0.012 * (j / 3) - (side < 0 ? 0.004 : 0), root[2] - reach);
      }
    }
    const from = side > 0 ? 0 : 4 * (n + 1);
    for (let j = 0; j < 3; j++) for (let i = 0; i < n; i++) {
      const a = from + j * (n + 1) + i;
      const q = [a, a + n + 1, a + n + 2, a, a + n + 2, a + 1];
      index.push(...(side > 0 ? q : q.reverse()));
    }
  }
  put(surface(pos, null, index), p, h);
  if (rough) return;
  // Button, strap over the gap in front, a small patch.
  put(turned(puffy(0.014, 0.008, 0.014, 2.5, 2), 0, CAP_C[1] + CAP_R[1], CAP_C[2]), p, h);
  put(strap(plain ? 4 : 10, (t) => at(-0.42 + t * 0.84, 0.45 - 0.0 + 0.25 * Math.sin(t * Math.PI) - 0.24, 0.002), (t) => eggNormal(CAP_R, -0.42 + t * 0.84, 0.3), 0.03, 0.0012), HAIR, h);
  put(strap(plain ? 4 : 8, (t) => at(-0.75 + t * 1.5, 0.2, -0.0005), (t) => eggNormal(CAP_R, -0.75 + t * 1.5, 0.2), 0.018, 0.0045), p, h);
  put(strap(plain ? 2 : 5, (t) => at(Math.PI - 0.27 + t * 0.54, 0.52, 0.0), (t) => eggNormal(CAP_R, Math.PI - 0.27 + t * 0.54, 0.52), 0.034, 0.003), mark, h);
}
