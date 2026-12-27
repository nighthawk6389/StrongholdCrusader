import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { crease, ellipsoid, limb, noise3, roundBox, sculpt, smin, softBox, type Sdf } from './sdf';

/**
 * The close-up soldier, modelled in metres (feet at y = 0, facing +z, his right hand on -x) in a relaxed
 * A-pose and scaled into the game's units when drawn. Cloth, skin and pouches are sculpted; straps,
 * buckles and the rifle are built from rounded boxes and tubes.
 */

/** Metres → game units (the game's soldiers are 1.09 units tall). */
export const SOLDIER_SCALE = 0.6;

export const Bone = {
  Hips: 0,
  Spine: 1,
  Chest: 2,
  Head: 3,
  ArmR: 4,
  ForeR: 5,
  HandR: 6,
  ArmL: 7,
  ForeL: 8,
  HandL: 9,
  ThighR: 10,
  ShinR: 11,
  FootR: 12,
  ThighL: 13,
  ShinL: 14,
  FootL: 15,
  Gun: 16,
} as const;
export const BONES = 17;

export const UPPER_ARM = 0.28;
export const FOREARM = 0.26;
export const THIGH = 0.43;
export const SHIN = 0.41;
/** Rest direction of the arms (his left; mirror x for the right). */
export const ARM_X = Math.sin(0.61);
export const ARM_Y = -Math.cos(0.61);

/** Joint positions at rest. */
export const REST: readonly (readonly [number, number, number])[] = (() => {
  const s: [number, number, number] = [0.19, 1.45, 0];
  const e: [number, number, number] = [s[0] + ARM_X * UPPER_ARM, s[1] + ARM_Y * UPPER_ARM, 0];
  const w: [number, number, number] = [e[0] + ARM_X * FOREARM, e[1] + ARM_Y * FOREARM, 0];
  const h: [number, number, number] = [0.095, 0.93, 0];
  const k: [number, number, number] = [0.1, 0.93 - THIGH, 0];
  const a: [number, number, number] = [0.1, 0.93 - THIGH - SHIN, 0];
  const m = (p: [number, number, number]): [number, number, number] => [-p[0], p[1], p[2]];
  return [[0, 0.97, 0], [0, 1.1, 0], [0, 1.28, 0], [0, 1.56, 0], m(s), m(e), m(w), s, e, w, m(h), m(k), m(a), h, k, a, [0, 0, 0]];
})();

/** What a surface is made of: picks its texture and shine in the shader. */
const Mat = { Cloth: 0, Nylon: 1, Skin: 2, Hard: 3, Metal: 4, Rubber: 5, Glass: 6, Plain: 7 } as const;

interface Paint {
  color: number;
  mat: number;
  /** How much of the team colour shows, 0..1. */
  team?: number;
}

const UNIFORM: Paint = { color: 0xa08a63, mat: Mat.Cloth, team: 0.1 };
const VEST: Paint = { color: 0x6f6547, mat: Mat.Nylon, team: 0.56 };
const POUCH: Paint = { color: 0x7b7050, mat: Mat.Nylon, team: 0.46 };
const PACK: Paint = { color: 0x766a49, mat: Mat.Nylon, team: 0.54 };
const STRAP: Paint = { color: 0x4d4732, mat: Mat.Nylon, team: 0.25 };
const BADGE: Paint = { color: 0xffffff, mat: Mat.Nylon, team: 1 };
const MATROLL: Paint = { color: 0x8d8262, mat: Mat.Cloth };
const HELMET: Paint = { color: 0x8f7f5a, mat: Mat.Cloth, team: 0.46 };
const SCARF: Paint = { color: 0x84795a, mat: Mat.Cloth };
const SKIN: Paint = { color: 0xb98562, mat: Mat.Skin };
const HAIR: Paint = { color: 0x2a211b, mat: Mat.Skin };
const SHIRT: Paint = { color: 0xffffff, mat: Mat.Plain, team: 1 };
const TROUSERS: Paint = { color: 0x6a5a45, mat: Mat.Plain };
const CAP: Paint = { color: 0xc4b48f, mat: Mat.Plain };
const GLOVE: Paint = { color: 0x4a4434, mat: Mat.Nylon };
const BOOT: Paint = { color: 0x7d6240, mat: Mat.Nylon };
const SOLE: Paint = { color: 0x2c2822, mat: Mat.Rubber };
const HARD: Paint = { color: 0x2b2a27, mat: Mat.Hard };
const TANHARD: Paint = { color: 0x8b7a55, mat: Mat.Hard };
const STEEL: Paint = { color: 0x24252a, mat: Mat.Metal };
const GLASS: Paint = { color: 0x0c0f14, mat: Mat.Glass };

type Geo = THREE.BufferGeometry;

const tmpColor = new THREE.Color();

/** Paint a part and fix it to one bone (or weight it by position when `bone` is a function). */
function finish(g: Geo, paint: Paint | ((x: number, y: number, z: number) => Paint), bone: number | ((x: number, y: number, z: number, out: number[]) => void)): Geo {
  const p = g.getAttribute('position');
  const n = p.count;
  const col = new Float32Array(n * 3);
  const mat = new Float32Array(n * 2);
  const si = new Uint16Array(n * 4);
  const sw = new Float32Array(n * 4);
  const w = new Array<number>(BONES).fill(0);
  for (let i = 0; i < n; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const pt = typeof paint === 'function' ? paint(x, y, z) : paint;
    tmpColor.setHex(pt.color);
    col[i * 3] = tmpColor.r;
    col[i * 3 + 1] = tmpColor.g;
    col[i * 3 + 2] = tmpColor.b;
    mat[i * 2] = pt.mat;
    mat[i * 2 + 1] = pt.team ?? 0;
    if (typeof bone === 'number') {
      si[i * 4] = bone;
      sw[i * 4] = 1;
      continue;
    }
    w.fill(0);
    bone(x, y, z, w);
    // Keep the four strongest.
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      let best = 0;
      for (let b = 1; b < BONES; b++) if (w[b] > w[best]) best = b;
      si[i * 4 + k] = best;
      sw[i * 4 + k] = Math.max(0, w[best]);
      sum += sw[i * 4 + k];
      w[best] = -1;
    }
    for (let k = 0; k < 4; k++) sw[i * 4 + k] /= sum || 1;
  }
  g.deleteAttribute('uv');
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aMat', new THREE.BufferAttribute(mat, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  return g;
}

function turned(g: Geo, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Geo {
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return g.translate(x, y, z);
}

/** Set while building the lighter model: small hard parts become plain boxes. */
let plain = false;
/** Set while building the roughest model: the rifle's smallest parts are left out. */
let rough = false;

function slab(w: number, h: number, d: number, r: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Geo {
  let g: Geo;
  if (plain) {
    g = new THREE.BoxGeometry(w, h, d);
    g.deleteAttribute('uv');
    g.clearGroups();
  } else g = softBox(w, h, d, r);
  return turned(g, x, y, z, rx, ry, rz);
}

/** A round bar along z. */
function rod(rFront: number, rBack: number, len: number, x: number, y: number, z: number, seg = 14, rx = 0, ry = 0, rz = 0): Geo {
  const g = new THREE.CylinderGeometry(rFront, rBack, len, seg);
  g.deleteAttribute('uv');
  g.clearGroups();
  g.rotateX(Math.PI / 2);
  return turned(g, x, y, z, rx, ry, rz);
}

function tube(points: [number, number, number][], r: number, seg = 24): Geo {
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), plain ? seg >> 1 : seg, r, plain ? 4 : 6);
  g.deleteAttribute('uv');
  return g;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function bump(d: number, w: number): number {
  return Math.exp(-(d * d) / (w * w));
}

// ------------------------------------------------------------------ weights

/** Torso weights by height. */
function torsoWeights(_x: number, y: number, _z: number, w: number[]): void {
  const s = smooth(1.0, 1.12, y);
  const c = smooth(1.12, 1.3, y);
  w[Bone.Hips] = 1 - s;
  w[Bone.Spine] = s * (1 - c);
  w[Bone.Chest] = s * c;
}

/** The uniform: torso, sleeves and trousers blend into each other at the joints. */
function clothWeights(x: number, y: number, z: number, w: number[]): void {
  const left = x > 0;
  const ax = Math.abs(x);
  const [sx, sy] = REST[Bone.ArmL];
  // Along the arm, from the shoulder joint.
  const t = (ax - sx) * ARM_X + (y - sy) * ARM_Y;
  const off = Math.abs((ax - sx) * -ARM_Y + (y - sy) * ARM_X);
  const arm = y > 0.95 ? smooth(-0.05, 0.085, t) * smooth(0.12, 0.175, ax) * (1 - smooth(0.085, 0.14, off)) : 0;
  torsoWeights(x, y, z, w);
  if (arm > 0) {
    const fore = smooth(UPPER_ARM - 0.05, UPPER_ARM + 0.05, t);
    const hand = smooth(UPPER_ARM + FOREARM - 0.015, UPPER_ARM + FOREARM + 0.03, t);
    for (const b of [Bone.Hips, Bone.Spine, Bone.Chest]) w[b] *= 1 - arm;
    w[left ? Bone.ArmL : Bone.ArmR] = arm * (1 - fore);
    w[left ? Bone.ForeL : Bone.ForeR] = arm * fore * (1 - hand);
    w[left ? Bone.HandL : Bone.HandR] = arm * fore * hand;
    return;
  }
  const leg = 1 - smooth(0.82, 0.98, y);
  if (leg > 0) {
    // Between the legs, share so the seat of the trousers stretches rather than tears.
    const seam = y > 0.8 ? 0.035 : 0.004;
    const side = smooth(-seam, seam, x);
    const knee = REST[Bone.ShinL][1];
    const shin = 1 - smooth(knee - 0.055, knee + 0.055, y);
    for (const b of [Bone.Hips, Bone.Spine, Bone.Chest]) w[b] *= 1 - leg;
    w[Bone.ThighL] = leg * side * (1 - shin);
    w[Bone.ShinL] = leg * side * shin;
    w[Bone.ThighR] = leg * (1 - side) * (1 - shin);
    w[Bone.ShinR] = leg * (1 - side) * shin;
  }
}

/** Boots bend at the ankle. */
function footWeights(x: number, y: number, _z: number, w: number[]): void {
  const shin = smooth(0.11, 0.19, y);
  w[x > 0 ? Bone.FootL : Bone.FootR] = 1 - shin;
  w[x > 0 ? Bone.ShinL : Bone.ShinR] = shin;
}

// ------------------------------------------------------------------ sculpted parts

const K = REST[Bone.ShinL];
const EL = REST[Bone.ForeL];
const WR = REST[Bone.HandL];
const SH = REST[Bone.ArmL];

function uniformSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = ellipsoid(x, y, z, 0, 1.31, -0.005, 0.178, 0.2, 0.118);
  d = smin(d, ellipsoid(x, y, z, 0, 1.1, 0, 0.152, 0.17, 0.108), 0.08);
  d = smin(d, ellipsoid(x, y, z, 0, 0.97, -0.012, 0.17, 0.115, 0.122), 0.08);
  d = smin(d, limb(ax, y, z, 0, 1.49, -0.01, SH[0] - 0.02, SH[1] + 0.005, 0, 0.055, 0.068), 0.05);
  // Sleeve with a gathered cuff.
  let arm = limb(ax, y, z, SH[0], SH[1], 0, EL[0], EL[1], EL[2], 0.071, 0.056);
  arm = smin(arm, limb(ax, y, z, EL[0], EL[1], EL[2], WR[0], WR[1], WR[2], 0.056, 0.041), 0.02);
  d = smin(d, arm, 0.045);
  // Trousers: baggy at the thigh, cargo pocket, bloused over the boot.
  let leg = limb(ax, y, z, 0.098, 0.92, -0.005, K[0], K[1], K[2] + 0.004, 0.1, 0.072);
  leg = smin(leg, limb(ax, y, z, K[0], K[1], K[2], 0.1, 0.27, -0.006, 0.072, 0.068), 0.03);
  leg = smin(leg, ellipsoid(ax, y, z, 0.1, 0.262, -0.004, 0.077, 0.055, 0.08), 0.03);
  leg = smin(leg, roundBox(ax, y, z, 0.186, 0.68, -0.004, 0.018, 0.09, 0.07, 0.016), 0.014);
  d = smin(d, leg, 0.035);
  // Folds: long wrinkles across the limbs, deepest where cloth bunches up.
  let amp = 0.004 + 0.009 * bump(y - (K[1] - 0.02), 0.09) + 0.012 * bump(y - 0.29, 0.06) + 0.007 * bump(y - 0.87, 0.07);
  if (ax > 0.2 && y > 0.95) {
    const t = (ax - SH[0]) * ARM_X + (y - SH[1]) * ARM_Y;
    amp = 0.004 + 0.009 * bump(t - UPPER_ARM, 0.075) + 0.006 * bump(t - 0.06, 0.05) + 0.005 * bump(t - 0.5, 0.05);
    const across = (ax - SH[0]) * -ARM_Y + (y - SH[1]) * ARM_X;
    const s = x > 0 ? 7 : 31;
    return d - amp * (crease(t * 21 + z * 9 + s, across * 7 + 3, z * 8 + s) - 0.35);
  }
  const w = noise3(x * 5 + 9, y * 5, z * 5) * 1.6;
  d -= amp * (crease(x * 8 + 11, y * 20 + w + ax * 9, z * 8 + 5) - 0.35);
  // A gap between the legs, or folds that touch grow together and stretch into a web when he runs. Wider than a
  // cell of the 'near' model, so that it can't fall between two samples.
  if (y < 0.82) d = Math.max(d, 0.016 * smooth(0, 0.03, 0.82 - y) - ax);
  return d;
}

/** Plate carrier: front and back plates, cummerbund and shoulder straps. */
function carrierSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = roundBox(x, y, z - Math.abs(x) * -0.12, 0, 1.31, 0.118, 0.142, 0.158, 0.024, 0.022);
  d = Math.min(d, roundBox(x, y, z + Math.abs(x) * -0.12, 0, 1.31, -0.122, 0.145, 0.165, 0.024, 0.022));
  // Cummerbund: an elliptical band round the ribs.
  const e = Math.hypot(x / 0.186, z / 0.132);
  const band = Math.max(Math.abs((e - 1) * 0.15) - 0.011, Math.abs(y - 1.205) - 0.082);
  d = smin(d, band, 0.012);
  // Straps over the shoulders.
  const sx = (ax - 0.092) * 0.5;
  const st = Math.min(
    limb(sx, y, z, 0, 1.44, 0.108, 0, 1.522, 0.03, 0.016, 0.017),
    limb(sx, y, z, 0, 1.522, 0.03, 0, 1.522, -0.045, 0.017, 0.017),
    limb(sx, y, z, 0, 1.522, -0.045, 0, 1.44, -0.112, 0.017, 0.016),
  );
  return smin(d, st, 0.012) - 0.0025 * (noise3(x * 14, y * 14, z * 14) - 0.5);
}

/** A stuffed pouch: rounded box that bulges in the middle. */
function pouch(x: number, y: number, z: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number): number {
  const b = 0.007 * bump((x - cx) / hx, 0.8) * bump((y - cy) / hy, 0.9);
  return roundBox(x, y, z, cx, cy, cz, hx, hy, hz, Math.min(hx, hy, hz) * 0.75) - b;
}

const FRONT_Z = 0.166;

function pouchesSdf(x: number, y: number, z: number): number {
  let d = 9;
  for (const cx of [-0.088, 0, 0.088]) {
    d = Math.min(d, pouch(x, y, z, cx, 1.19, FRONT_Z, 0.038, 0.07, 0.022));
    // Flap over the top.
    d = Math.min(d, pouch(x, y, z, cx, 1.248, FRONT_Z + 0.006, 0.041, 0.022, 0.025));
  }
  d = Math.min(d, pouch(x, y, z, 0.185, 1.2, 0.045, 0.026, 0.06, 0.045));
  d = Math.min(d, pouch(x, y, z, 0.165, 1.24, -0.085, 0.03, 0.085, 0.032));
  d = Math.min(d, pouch(x, y, z, -0.19, 1.19, 0.0, 0.028, 0.055, 0.055));
  // Belt kit.
  d = Math.min(d, pouch(x, y, z, 0.165, 1.0, -0.07, 0.035, 0.05, 0.04));
  d = Math.min(d, pouch(x, y, z, -0.1, 1.0, -0.142, 0.055, 0.05, 0.03));
  d = Math.min(d, pouch(x, y, z, 0.075, 1.005, -0.142, 0.045, 0.045, 0.028));
  return d - 0.003 * (crease(x * 17 + 3, y * 17, z * 17) - 0.4);
}

function packSdf(x: number, y: number, z: number): number {
  // Main bag, slumping a little toward the bottom.
  const slump = 0.012 * smooth(1.4, 1.18, y);
  let d = roundBox(x, y, z + slump, 0, 1.3, -0.212, 0.128 + slump, 0.172, 0.058, 0.045);
  d = smin(d, roundBox(x, y, z, 0, 1.215, -0.284, 0.098, 0.075, 0.026, 0.024), 0.012);
  // Lid.
  d = smin(d, ellipsoid(x, y, z, 0, 1.452, -0.212, 0.125, 0.045, 0.076), 0.02);
  // Side pockets with a bottle in one.
  d = smin(d, pouch(x, y, z, 0.142, 1.21, -0.21, 0.02, 0.065, 0.04), 0.012);
  d = smin(d, limb(x, y, z, -0.15, 1.17, -0.21, -0.15, 1.3, -0.21, 0.033, 0.033), 0.012);
  return d - 0.007 * (crease(x * 9 + 2, y * 13 + 4, z * 9) - 0.4) * smooth(-0.1, -0.2, z);
}

function rollSdf(x: number, y: number, z: number): number {
  const a = Math.atan2(y - 1.075, z + 0.205);
  const r = Math.hypot(y - 1.075, z + 0.205);
  const rr = 0.056 + 0.004 * Math.sin(r * 420 + a) * smooth(0.12, 0.15, Math.abs(x));
  const pinch = 0.009 * (bump(Math.abs(x) - 0.085, 0.016));
  return Math.max(r - rr + pinch - 0.003 * crease(x * 24, a * 2, 1), Math.abs(x) - 0.155) * 0.9;
}

function headSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = ellipsoid(x, y, z, 0, 1.672, -0.008, 0.079, 0.1, 0.096);
  d = smin(d, ellipsoid(x, y, z, 0, 1.61, 0.028, 0.06, 0.068, 0.066), 0.04);
  d = smin(d, limb(x, y, z, 0, 1.654, 0.094, 0, 1.618, 0.112, 0.009, 0.014), 0.018);
  d = smin(d, limb(ax, y, z, 0.012, 1.682, 0.084, 0.048, 1.68, 0.072, 0.01, 0.009), 0.016);
  d = smin(d, ellipsoid(ax, y, z, 0.043, 1.63, 0.062, 0.022, 0.018, 0.02), 0.02);
  d = smin(d, limb(x, y, z, 0, 1.45, -0.02, 0, 1.6, -0.01, 0.062, 0.058), 0.03);
  return d;
}

/** Neck scarf, bunched up over the chin. */
function scarfSdf(x: number, y: number, z: number): number {
  const wob = 0.012 * Math.sin(Math.atan2(x, z) * 2 + 0.6);
  const q = Math.hypot(x / 0.098, (z - 0.012) / 0.1);
  let d = Math.hypot((q - 1) * 0.094, (y - 1.522 - wob) * 0.8) - 0.027;
  d = smin(d, Math.hypot((q - 0.86) * 0.094, (y - 1.562 + wob) * 0.85) - 0.02, 0.014);
  // Pulled up over the mouth.
  const cover = Math.max(ellipsoid(x, y, z, 0, 1.606, 0.028, 0.069, 0.066, 0.079), y - 1.618 - x * 0.1, -z);
  d = smin(d, cover, 0.014);
  return d - 0.009 * (crease(x * 13 + 4, y * 24 + x * 14, z * 13) - 0.4);
}

function helmetSdf(x: number, y: number, z: number): number {
  const outer = ellipsoid(x, y, z, 0, 1.705, -0.008, 0.122, 0.127, 0.146);
  const inner = ellipsoid(x, y, z, 0, 1.684, -0.008, 0.098, 0.108, 0.12);
  // Rim: level over the brow, cut up over the ears, lower at the nape.
  const front = smooth(0.02, 0.09, z);
  const back = smooth(-0.03, -0.1, z);
  const rim = 1.676 + 0.012 * front - 0.05 * back;
  let d = Math.max(outer, -inner, rim - y);
  d = Math.max(d, outer) - 0.0035;
  return d - 0.0035 * (crease(x * 13, y * 13 + 8, z * 13) - 0.4);
}

function bootSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x) - 0.1;
  let d = limb(ax, y, z, 0, 0.1, -0.02, 0, 0.27, -0.012, 0.052, 0.056);
  d = smin(d, ellipsoid(ax, y, z, 0.002, 0.068, 0.045, 0.05, 0.05, 0.115), 0.045);
  d = smin(d, ellipsoid(ax, y, z, 0, 0.065, -0.035, 0.046, 0.055, 0.056), 0.03);
  // Laces and creases across the instep.
  d -= 0.0035 * Math.sin(y * 190 + z * 120) * bump(z - 0.045, 0.045) * smooth(0.08, 0.12, y);
  return Math.max(d - 0.003 * crease(x * 20, y * 26, z * 20), 0.024 - y);
}

function soleSdf(x: number, y: number, z: number): number {
  const ax = Math.abs(x) - 0.1;
  const w = 0.043 + 0.011 * smooth(-0.02, 0.07, z) - 0.02 * smooth(0.12, 0.17, z);
  const flat = Math.max(Math.abs(ax) - w, Math.abs(z - 0.035) - 0.128);
  const heel = z < -0.02 ? 0 : 0.006;
  const tread = 0.004 * (Math.sin(z * 210) > 0.2 ? 1 : 0);
  return Math.max(flat, y - 0.024, heel + tread - y) - 0.003;
}

/** Gloved fist closed round a bar: in hand space (wrist at the origin, knuckles along +y, bar along z). */
function handSdf(x: number, y: number, z: number): number {
  let d = roundBox(x, y, z, -0.006, 0.045, 0, 0.015, 0.045, 0.041, 0.014);
  d = smin(d, limb(x, y, z, 0, -0.018, 0, -0.002, 0.02, 0, 0.028, 0.029), 0.02);
  for (let k = 0; k < 4; k++) {
    const fz = -0.032 + k * 0.0215;
    const r = 0.0112 - (k === 0 ? 0.0012 : 0);
    let f = limb(x, y, z, 0, 0.088, fz, 0.037, 0.106, fz, r, r);
    f = Math.min(f, limb(x, y, z, 0.037, 0.106, fz, 0.058, 0.08, fz, r, r * 0.95));
    f = Math.min(f, limb(x, y, z, 0.058, 0.08, fz, 0.047, 0.055, fz, r * 0.95, r * 0.85));
    d = smin(d, f, 0.008);
  }
  let th = limb(x, y, z, 0.004, 0.03, 0.036, 0.034, 0.058, 0.052, 0.014, 0.0125);
  th = Math.min(th, limb(x, y, z, 0.034, 0.058, 0.052, 0.055, 0.084, 0.045, 0.0125, 0.011));
  return smin(d, th, 0.014);
}

// ------------------------------------------------------------------ hard parts

/** Webbing rows, buckles, radio, headset, goggles: small hard bits on the vest, pack and helmet. */
function kit(): Geo[] {
  const out: Geo[] = [];
  const chest = (g: Geo, p: Paint): void => void out.push(finish(g, p, torsoWeights));
  const head = (g: Geo, p: Paint): void => void out.push(finish(g, p, Bone.Head));
  // Webbing on the back plate sides and front.
  for (let r = 0; r < 3; r++) chest(slab(0.25, 0.022, 0.006, 0.003, 0, 1.33 + r * 0.04, 0.143), STRAP);
  // Pack: compression straps, buckles, grab handle, team panel.
  for (const sx of [-1, 1]) {
    chest(slab(0.02, 0.3, 0.006, 0.003, sx * 0.075, 1.32, -0.2745, 0.03), STRAP);
    chest(slab(0.03, 0.022, 0.014, 0.004, sx * 0.075, 1.36, -0.277), HARD);
    chest(slab(0.016, 0.022, 0.1, 0.005, sx * 0.139, 1.36, -0.21), STRAP);
    // Shoulder straps of the pack down the front.
    chest(slab(0.034, 0.17, 0.01, 0.004, sx * 0.098, 1.42, 0.147, -0.06), STRAP);
    chest(slab(0.038, 0.02, 0.014, 0.004, sx * 0.098, 1.365, 0.153), HARD);
    // Straps holding the sleeping mat.
    chest(slab(0.022, 0.118, 0.12, 0.05, sx * 0.085, 1.076, -0.206), STRAP);
  }
  chest(slab(0.2, 0.02, 0.006, 0.003, 0, 1.292, -0.279, 0.05), STRAP);
  chest(tube([[-0.03, 1.49, -0.2], [-0.025, 1.52, -0.2], [0.025, 1.52, -0.2], [0.03, 1.49, -0.2]], 0.006, 12), STRAP);
  chest(slab(0.13, 0.078, 0.008, 0.004, 0, 1.385, -0.274), BADGE);
  // Zip on the lower pocket.
  chest(slab(0.15, 0.007, 0.006, 0.002, 0, 1.252, -0.313), HARD);
  // Radio with a whip antenna.
  chest(slab(0.036, 0.075, 0.03, 0.006, 0.166, 1.35, -0.085), HARD);
  chest(tube([[0.176, 1.38, -0.09], [0.18, 1.55, -0.1], [0.186, 1.72, -0.125], [0.19, 1.84, -0.17]], 0.0032, 16), HARD);
  chest(tube([[0.16, 1.385, -0.075], [0.15, 1.47, -0.07], [0.12, 1.54, -0.06], [0.112, 1.63, -0.02]], 0.004, 16), HARD);
  // Belt and buckle.
  {
    const g = new THREE.TorusGeometry(1, 0.13, 6, 40);
    g.deleteAttribute('uv');
    g.rotateX(Math.PI / 2);
    g.scale(0.168, 0.19, 0.126);
    chest(g.translate(0, 1.035, -0.006), STRAP);
    g.computeVertexNormals();
  }
  chest(slab(0.05, 0.036, 0.014, 0.005, 0, 1.035, 0.137), HARD);
  // Holster on the right thigh, knee pads.
  out.push(finish(slab(0.03, 0.15, 0.07, 0.014, -0.202, 0.8, 0.012, 0.06, 0, -0.03), HARD, Bone.ThighR));
  out.push(finish(slab(0.026, 0.07, 0.038, 0.01, -0.204, 0.885, -0.008, 0.35), HARD, Bone.ThighR));
  for (const [b, sx] of [
    [Bone.ShinR, -1],
    [Bone.ShinL, 1],
  ] as const) {
    out.push(finish(slab(0.1, 0.13, 0.03, 0.014, sx * 0.1, 0.49, 0.07), TANHARD, b));
    out.push(finish(slab(0.062, 0.07, 0.024, 0.011, sx * 0.1, 0.495, 0.084), HARD, b));
    const g = new THREE.TorusGeometry(0.076, 0.007, 5, 20);
    g.deleteAttribute('uv');
    out.push(finish(turned(g, sx * 0.1, 0.45, 0, Math.PI / 2), STRAP, b));
  }
  // Helmet: rails, front mount, headset, goggles strap, team band, chin strap.
  for (const sx of [-1, 1]) {
    head(slab(0.012, 0.022, 0.13, 0.005, sx * 0.121, 1.705, 0.0, 0.05), HARD);
    head(turned(rod(0.036, 0.038, 0.03, 0, 0, 0, 16), sx * 0.098, 1.645, -0.004, 0, Math.PI / 2), HARD);
    head(turned(rod(0.028, 0.03, 0.03, 0, 0, 0, 16), sx * 0.108, 1.645, -0.004, 0, Math.PI / 2), TANHARD);
    head(tube([[sx * 0.1, 1.69, 0.045], [sx * 0.078, 1.62, 0.045], [sx * 0.035, 1.572, 0.062], [0, 1.56, 0.072]], 0.0042, 12), STRAP);
  }
  head(slab(0.04, 0.045, 0.014, 0.004, 0, 1.768, 0.119, -0.45), HARD);
  head(slab(0.028, 0.022, 0.03, 0.004, 0, 1.778, 0.128, -0.3), HARD);
  head(tube([[0.098, 1.62, 0.02], [0.092, 1.6, 0.07], [0.052, 1.602, 0.112]], 0.0035, 12), HARD);
  {
    // Coloured band round the helmet: tells friend from foe at a glance.
    const pts: [number, number, number][] = [];
    for (let k = 0; k <= 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      pts.push([Math.sin(a) * 0.1225, 1.722 - 0.012 * Math.cos(a) * -1, -0.008 + Math.cos(a) * 0.1465]);
    }
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.slice(0, -1).map((p) => new THREE.Vector3(...p)), true), 48, 0.006, 6, true);
    g.deleteAttribute('uv');
    // Flatten into a strap.
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const c = 1.722 + 0.012 * ((p.getZ(i) + 0.008) / 0.1465);
      p.setY(i, c + (p.getY(i) - c) * 2.1);
    }
    g.computeVertexNormals();
    head(g, BADGE);
  }
  // Goggles: a lens that wraps round the face in a soft frame, on an elastic strap.
  for (const [w, h, d, z, p] of [
    [0.15, 0.062, 0.03, 0.098, HARD],
    [0.132, 0.045, 0.03, 0.105, GLASS],
  ] as const) {
    const g = new THREE.CylinderGeometry(w * 0.56, w * 0.56, h, 18, 3, false, -1.15, 2.3);
    g.deleteAttribute('uv');
    g.clearGroups();
    const v = g.getAttribute('position');
    for (let i = 0; i < v.count; i++) {
      // Pinch toward the temples, and notch over the nose.
      const x = v.getX(i);
      const k = 1 - 0.35 * smooth(0.6, 1, Math.abs(x) / (w * 0.5));
      const nose = v.getY(i) < 0 ? 0.55 + 0.45 * smooth(0, 0.028, Math.abs(x)) : 1;
      v.setY(i, v.getY(i) * k * nose);
    }
    g.computeVertexNormals();
    head(g.translate(0, 1.664, z - w * 0.56 + d * 0.5), p);
  }
  return out;
}

/** Arm patches in the team colour. */
function patches(): Geo[] {
  return ([1, -1] as const).map((s) => {
    const t = 0.1;
    // A piece of a tube, so it wraps round the sleeve.
    const g = new THREE.CylinderGeometry(0.0745, 0.0745, 0.07, 10, 1, true, -0.5, 1);
    g.deleteAttribute('uv');
    g.rotateY(s * (Math.PI / 2));
    g.rotateZ(s * 0.61);
    g.translate(s * (SH[0] + ARM_X * t), SH[1] + ARM_Y * t, 0);
    return finish(g, BADGE, s > 0 ? Bone.ArmL : Bone.ArmR);
  });
}

/** The rifle in its own space: pistol grip at the origin, muzzle toward +z. */
export const GUN_LEFT_HAND = new THREE.Vector3(0, 0.05, 0.235);
export const GUN_MAG = new THREE.Vector3(0, -0.13, 0.095);
export const GUN_MUZZLE = new THREE.Vector3(0, 0.068, 0.565);

function rifle(): Geo[] {
  const out: Geo[] = [];
  const add = (g: Geo, p: Paint): void => {
    g.computeBoundingBox();
    const b = g.boundingBox!;
    if (rough && b.max.distanceTo(b.min) < 0.075) return;
    out.push(finish(g, p, Bone.Gun));
  };
  add(slab(0.036, 0.05, 0.215, 0.007, 0, 0.066, 0.04), HARD);
  add(slab(0.03, 0.034, 0.15, 0.006, 0, 0.03, 0.045), HARD);
  add(slab(0.03, 0.05, 0.062, 0.006, 0, 0.012, 0.093), HARD);
  // Ejection port and bolt handle.
  add(slab(0.003, 0.018, 0.055, 0.001, -0.019, 0.073, 0.05), STEEL);
  add(slab(0.03, 0.008, 0.012, 0.003, 0, 0.088, -0.06), STEEL);
  // Handguard with rail teeth.
  add(slab(0.042, 0.048, 0.25, 0.012, 0, 0.068, 0.27), TANHARD);
  for (const y of [0.096]) {
    add(slab(0.018, 0.007, 0.45, 0.002, 0, y, 0.165), HARD);
    for (let k = 0; k < 15; k++) add(slab(0.022, 0.006, 0.013, 0.0015, 0, y + 0.0045, -0.045 + k * 0.0295), HARD);
  }
  for (const sx of [-1, 1]) for (let k = 0; k < 4; k++) add(slab(0.003, 0.012, 0.034, 0.0014, sx * 0.0212, 0.068, 0.185 + k * 0.055), HARD);
  // Barrel, gas block, flash hider.
  add(rod(0.0085, 0.0085, 0.16, 0, 0.068, 0.46), STEEL);
  add(slab(0.022, 0.03, 0.026, 0.004, 0, 0.074, 0.41), STEEL);
  add(rod(0.0125, 0.0125, 0.045, 0, 0.068, 0.545, 12), STEEL);
  for (let k = 0; k < 3; k++) add(rod(0.0145, 0.0145, 0.004, 0, 0.068, 0.53 + k * 0.012, 12), STEEL);
  // Curved magazine.
  add(slab(0.024, 0.07, 0.056, 0.005, 0, -0.028, 0.094, -0.07), TANHARD);
  add(slab(0.024, 0.065, 0.055, 0.005, 0, -0.086, 0.104, -0.19), TANHARD);
  add(slab(0.026, 0.05, 0.056, 0.005, 0, -0.133, 0.118, -0.29), TANHARD);
  // Pistol grip and trigger guard.
  add(slab(0.029, 0.1, 0.042, 0.011, 0, -0.03, -0.018, 0.28), HARD);
  add(tube([[0, 0.012, 0.012], [0, -0.012, 0.016], [0, -0.014, 0.045], [0, 0.008, 0.062]], 0.003, 10), HARD);
  add(tube([[0, 0.012, 0.035], [0, -0.002, 0.036], [0, -0.008, 0.031]], 0.0026, 6), STEEL);
  // Stock.
  add(rod(0.014, 0.014, 0.17, 0, 0.066, -0.145), STEEL);
  add(slab(0.034, 0.042, 0.15, 0.012, 0, 0.066, -0.175), TANHARD);
  add(slab(0.03, 0.1, 0.05, 0.01, 0, 0.036, -0.235, -0.12), TANHARD);
  add(slab(0.032, 0.125, 0.018, 0.007, 0, 0.038, -0.262, -0.05), SOLE);
  // Optic on a riser.
  add(slab(0.03, 0.022, 0.06, 0.004, 0, 0.112, 0.045), HARD);
  add(slab(0.042, 0.044, 0.068, 0.01, 0, 0.143, 0.045), HARD);
  add(slab(0.028, 0.03, 0.071, 0.006, 0, 0.144, 0.045), GLASS);
  add(slab(0.012, 0.014, 0.02, 0.004, -0.024, 0.143, 0.045), HARD);
  // Light/laser box, folded front sight, short foregrip.
  add(slab(0.036, 0.026, 0.066, 0.006, 0, 0.117, 0.325), TANHARD);
  add(slab(0.018, 0.026, 0.014, 0.003, 0, 0.113, 0.272), HARD);
  add(slab(0.022, 0.05, 0.03, 0.009, 0, 0.024, 0.315, 0.2), HARD);
  // Sling, hanging in a loose loop.
  add(tube([[0.02, 0.055, -0.21], [0.045, -0.05, -0.12], [0.05, -0.115, 0.06], [0.042, -0.05, 0.25], [0.024, 0.06, 0.36]], 0.0058, 28), STRAP);
  return out;
}

/**
 * What sets each kind of soldier apart, worn on top of the common model. Index matches the unit
 * renderer's gear variants: 1 machine gunner, 2 marksman, 3 engineer, 4 operator, 5 anti-tank,
 * 6 officer.
 */
export function buildGear(variant: number): Geo {
  const out: Geo[] = [];
  const gun = (g: Geo, p: Paint): void => void out.push(finish(g, p, Bone.Gun));
  const chest = (g: Geo, p: Paint): void => void out.push(finish(g, p, torsoWeights));
  const head = (g: Geo, p: Paint): void => void out.push(finish(g, p, Bone.Head));
  const bipod = (z: number): void => {
    for (const sx of [-1, 1]) gun(rod(0.006, 0.006, 0.2, sx * 0.03, 0.035, z - 0.07, 8, 0.18, sx * -0.1), STEEL);
  };
  if (variant === 1) {
    // Belt box, heavy barrel with a carry handle, bipod.
    gun(slab(0.09, 0.115, 0.13, 0.014, 0.012, -0.06, 0.11), POUCH);
    gun(rod(0.015, 0.017, 0.3, 0, 0.068, 0.5), STEEL);
    gun(slab(0.05, 0.022, 0.12, 0.006, 0, 0.1, 0.36), HARD);
    gun(tube([[0, 0.1, 0.34], [0.02, 0.15, 0.35], [0.02, 0.15, 0.44], [0, 0.1, 0.45]], 0.007, 12), HARD);
    bipod(0.46);
  } else if (variant === 2) {
    // Long barrel with a suppressor, telescopic sight.
    gun(rod(0.01, 0.011, 0.34, 0, 0.068, 0.6), STEEL);
    gun(rod(0.02, 0.02, 0.2, 0, 0.068, 0.84, 16), HARD);
    gun(rod(0.017, 0.017, 0.2, 0, 0.152, 0.05, 16), HARD);
    gun(rod(0.027, 0.018, 0.07, 0, 0.152, 0.17, 16), HARD);
    gun(rod(0.023, 0.023, 0.05, 0, 0.152, -0.06, 16), HARD);
    gun(rod(0.024, 0.024, 0.003, 0, 0.152, 0.206, 16), GLASS);
    bipod(0.42);
  } else if (variant === 3) {
    // A pump shotgun: fat barrel, the tube under it, and the ribbed forend that works the action.
    gun(rod(0.0165, 0.0165, 0.3, 0, 0.072, 0.47, 14), STEEL);
    gun(rod(0.0145, 0.0145, 0.32, 0, 0.034, 0.42, 14), STEEL);
    gun(rod(0.017, 0.017, 0.018, 0, 0.034, 0.585, 12), HARD);
    gun(rod(0.031, 0.031, 0.14, 0, 0.036, 0.33, 14), HARD);
    for (let k = 0; k < 5; k++) gun(rod(0.034, 0.034, 0.008, 0, 0.036, 0.28 + k * 0.025, 14), HARD);
    // Folding shovel and a tool roll on the pack, chest torch.
    chest(turned(rod(0.011, 0.011, 0.5, 0, 0, 0, 10), 0.165, 1.27, -0.285, Math.PI / 2 - 0.12), MATROLL);
    chest(slab(0.13, 0.17, 0.012, 0.005, 0.165, 1.05, -0.3, 0.1), STEEL);
    chest(turned(rod(0.04, 0.04, 0.22, 0, 0, 0, 14), 0, 1.5, -0.24, 0, Math.PI / 2), { color: 0xc77a2a, mat: Mat.Nylon });
    chest(slab(0.03, 0.06, 0.03, 0.006, -0.1, 1.42, 0.16), HARD);
  } else if (variant === 4) {
    // Night-vision tubes flipped up on the helmet, suppressor.
    for (const sx of [-1, 1]) {
      head(turned(rod(0.02, 0.017, 0.09, 0, 0, 0, 14), sx * 0.032, 1.822, 0.125, -0.75), HARD);
      head(turned(rod(0.017, 0.017, 0.004, 0, 0, 0, 14), sx * 0.032, 1.854, 0.159, -0.75), GLASS);
    }
    head(slab(0.09, 0.02, 0.03, 0.006, 0, 1.802, 0.112, -0.4), HARD);
    head(slab(0.07, 0.05, 0.03, 0.008, 0, 1.745, -0.152, 0.25), HARD);
    gun(rod(0.019, 0.019, 0.17, 0, 0.068, 0.63, 16), HARD);
  } else if (variant === 5) {
    // Launcher slung across the pack.
    chest(turned(rod(0.047, 0.047, 0.86, 0, 0, 0, 18), 0.02, 1.33, -0.34, 0, Math.PI / 2, 0.95), TANHARD);
    for (const k of [-1, 1]) {
      chest(turned(rod(0.057, 0.057, 0.05, 0, 0, k * 0.42, 18), 0.02, 1.33, -0.34, 0, Math.PI / 2, 0.95), HARD);
      chest(turned(rod(0.052, 0.052, 0.03, 0, 0, k * 0.16, 18), 0.02, 1.33, -0.34, 0, Math.PI / 2, 0.95), STRAP);
    }
  } else if (variant === 6) {
    // An officer's peaked cap, wide enough to go over the helmet.
    const round = (profile: [number, number][], p: Paint): void => {
      const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 28);
      g.deleteAttribute('uv');
      g.scale(1, 1, 1.17);
      // (Higher in front.)
      const v = g.getAttribute('position');
      for (let i = 0; i < v.count; i++) if (v.getY(i) > 1.77) v.setY(i, v.getY(i) + 0.11 * v.getZ(i));
      g.computeVertexNormals();
      head(g.translate(0, 0, -0.008), p);
    };
    round([[0.129, 1.682], [0.132, 1.72], [0.133, 1.768]], { color: 0x5c211b, mat: Mat.Nylon });
    round([[0.133, 1.764], [0.155, 1.79], [0.168, 1.812], [0.164, 1.832], [0.13, 1.85], [0.06, 1.858], [0.0005, 1.859]], { color: 0xd3bf8c, mat: Mat.Nylon });
    head(slab(0.19, 0.01, 0.095, 0.004, 0, 1.679, 0.185, 0.42), HARD);
    head(slab(0.042, 0.042, 0.012, 0.005, 0, 1.732, 0.152), { color: 0xd9a93a, mat: Mat.Metal });
  }
  return merged(out);
}

/** Fully detailed, for a few steps away, or for seeing dozens from above. */
export type SoldierDetail = 'hero' | 'near' | 'far';

/** One soldier as a list of build steps, so the work can be spread over several frames. */
export function soldierSteps(detail: SoldierDetail): (() => Geo)[] {
  const k = detail === 'hero' ? 1.5 : detail === 'near' ? 2.6 : 4.4;
  const sculpted =
    (f: Sdf, min: number[], max: number[], cell: number, p: Paint | ((x: number, y: number, z: number) => Paint), b: Parameters<typeof finish>[2]) =>
    (): Geo =>
      finish(sculpt(f, min, max, cell * k), p, b);
  const hand = (s: 1 | -1) => (): Geo => {
    // Hand space → the end of the resting forearm: knuckles along the arm, palm toward the body.
    const g = sculpt(s > 0 ? (x, y, z) => handSdf(-x, y, z) : handSdf, [-0.085, -0.065, -0.06], [0.085, 0.13, 0.08], 0.0058 * k);
    g.rotateZ(s > 0 ? -(Math.PI - 0.61) : Math.PI - 0.61);
    g.translate(s * WR[0], WR[1], WR[2]);
    return finish(g, GLOVE, s > 0 ? Bone.HandL : Bone.HandR);
  };
  return [
    sculpted(uniformSdf, [-0.56, 0.18, -0.17], [0.56, 1.56, 0.17], 0.0105, UNIFORM, clothWeights),
    sculpted(carrierSdf, [-0.22, 1.08, -0.18], [0.22, 1.56, 0.18], 0.0095, VEST, torsoWeights),
    sculpted(pouchesSdf, [-0.25, 0.92, -0.2], [0.25, 1.36, 0.22], 0.0085, POUCH, torsoWeights),
    sculpted(packSdf, [-0.21, 1.09, -0.34], [0.2, 1.52, -0.12], 0.0095, PACK, torsoWeights),
    sculpted(rollSdf, [-0.18, 1.0, -0.29], [0.18, 1.15, -0.13], 0.0075, MATROLL, torsoWeights),
    sculpted(headSdf, [-0.1, 1.46, -0.12], [0.1, 1.79, 0.14], 0.0085, SKIN, Bone.Head),
    sculpted(scarfSdf, [-0.16, 1.44, -0.14], [0.16, 1.66, 0.16], 0.0085, SCARF, (_x, y, _z, w) => {
      const h = smooth(1.5, 1.58, y);
      w[Bone.Chest] = 1 - h;
      w[Bone.Head] = h;
    }),
    sculpted(helmetSdf, [-0.14, 1.6, -0.17], [0.14, 1.86, 0.16], 0.0082, HELMET, Bone.Head),
    sculpted(bootSdf, [-0.18, 0.0, -0.11], [0.18, 0.34, 0.18], 0.0088, BOOT, footWeights),
    sculpted(soleSdf, [-0.18, -0.02, -0.12], [0.18, 0.05, 0.19], 0.0088, SOLE, footWeights),
    hand(1),
    hand(-1),
    () => {
      plain = detail !== 'hero';
      rough = detail === 'far';
      const parts = rough ? rifle() : [...kit(), ...patches(), ...rifle()];
      plain = rough = false;
      return merged(parts);
    },
  ];
}

/** Cloth cap, pulled down at the back. */
function capSdf(x: number, y: number, z: number): number {
  const outer = ellipsoid(x, y, z, 0, 1.7, -0.012, 0.094, 0.092, 0.112);
  const rim = 1.7 - 0.045 * smooth(0.0, -0.08, z);
  const peak = Math.max(ellipsoid(x, y, z, 0, 1.704, 0.085, 0.07, 0.012, 0.075), -z);
  return smin(Math.max(outer, rim - y), peak, 0.01) - 0.003 * crease(x * 15, y * 15, z * 15);
}

/** Beard, brows and hair, painted on. */
function facePaint(x: number, y: number, z: number): Paint {
  const ax = Math.abs(x);
  if (z < -0.03 && y > 1.6) return HAIR;
  if (z > 0.02 && y < 1.622 && y > 1.545 && !(ax < 0.022 && y > 1.606)) return HAIR;
  if (z > 0.06 && y > 1.682 && y < 1.7 && ax > 0.012 && ax < 0.055) return HAIR;
  return SKIN;
}

/**
 * Parts of a civilian that differ from one to the next: painted plain here, and coloured per person by the
 * material (a share of the team colour below zero says which part it is; see `Part`).
 */
export const Part = { Skin: -1, Hair: -2, Beard: -3, Hat: -4, Trousers: -5 } as const;
const varied = (p: Paint, part: number): Paint => ({ ...p, team: part });
const C_SKIN = varied(SKIN, Part.Skin);
const C_HAIR = varied(HAIR, Part.Hair);
const C_BEARD = varied(HAIR, Part.Beard);
const C_HAT = varied(CAP, Part.Hat);
const C_TROUSERS = varied(TROUSERS, Part.Trousers);

/** Like `facePaint`, with hair on top too: not everyone wears a hat. */
function civilianFace(x: number, y: number, z: number): Paint {
  if (y > 1.722 - 0.02 * smooth(0.02, -0.03, z)) return C_HAIR;
  const p = facePaint(x, y, z);
  return p === SKIN ? C_SKIN : y < 1.63 && z > 0.02 ? C_BEARD : C_HAIR;
}

/** Someone who works at the garrison: shirt in the colour of their job, cap, no gun. */
export function civilianSteps(detail: 'near' | 'far'): (() => Geo)[] {
  const k = detail === 'near' ? 2.6 : 4.4;
  const near = detail === 'near';
  const sculpted = (f: Sdf, min: number[], max: number[], cell: number, p: Parameters<typeof finish>[1], b: Parameters<typeof finish>[2]) => (): Geo => finish(sculpt(f, min, max, cell), p, b);
  const hand = (s: 1 | -1) => (): Geo => {
    const g = sculpt(s > 0 ? (x, y, z) => handSdf(-x, y, z) : handSdf, [-0.085, -0.065, -0.06], [0.085, 0.13, 0.08], 0.0062 * k);
    g.rotateZ(s > 0 ? -(Math.PI - 0.61) : Math.PI - 0.61);
    g.translate(s * WR[0], WR[1], WR[2]);
    return finish(g, C_SKIN, s > 0 ? Bone.HandL : Bone.HandR);
  };
  return [
    sculpted(uniformSdf, [-0.56, 0.18, -0.17], [0.56, 1.56, 0.17], 0.0105 * k, (_x, y) => (y > 0.93 ? SHIRT : C_TROUSERS), clothWeights),
    sculpted(headSdf, [-0.1, 1.46, -0.12], [0.1, 1.79, 0.14], near ? 0.0095 : 0.024, civilianFace, Bone.Head),
    sculpted(capSdf, [-0.12, 1.62, -0.15], [0.12, 1.82, 0.18], near ? 0.012 : 0.026, C_HAT, Bone.Head),
    sculpted(bootSdf, [-0.18, 0.0, -0.11], [0.18, 0.34, 0.18], 0.0088 * k, BOOT, footWeights),
    hand(1),
    hand(-1),
    ...(near ? [-1, 1].map((s) => (): Geo => finish(turned(new THREE.SphereGeometry(0.0095, 8, 6), s * 0.031, 1.667, 0.079), GLASS, Bone.Head)) : []),
  ];
}

export function merged(parts: Geo[]): Geo {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('soldier parts do not match');
  for (const p of parts) p.dispose();
  return g;
}

/** Everything at once (tests). */
export function buildSoldier(detail: SoldierDetail): Geo {
  return merged(soldierSteps(detail).map((f) => f()));
}
