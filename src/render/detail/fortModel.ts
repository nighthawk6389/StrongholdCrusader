import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { crease, noise3, sculpt, softBox } from './sdf';
import { Surface } from './surfaces';

/**
 * Close-up fortifications, in game units. The wall parts are add-ons that cover the exposed faces of the
 * plain wall blocks (so deck heights and cover stay exactly as the game expects); towers are complete
 * replacements with the same outline.
 */

type Geo = THREE.BufferGeometry;

const FortMat = { Concrete: Surface.Cast, Steel: Surface.Paint, Burlap: Surface.Canvas, Wood: Surface.Wood, Sheet: Surface.Sheet, Flag: Surface.Flag } as const;

const CONCRETE = 0xb3a893;
const CONCRETE_DARK = 0x978c7a;
const STEEL = 0x55564f;
const WOOD = 0x8a6c48;
const SHEET = 0x8d8778;
const CANVAS = 0x7d7450;

const c = new THREE.Color();

function finish(g: Geo, kind: number, color: number, wear: number | Float32Array = 0): Geo {
  const n = g.getAttribute('position').count;
  c.setHex(color);
  const col = new Float32Array(n * 3);
  const mat = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    mat[i * 2] = kind;
    mat[i * 2 + 1] = typeof wear === 'number' ? wear : wear[i];
  }
  g.deleteAttribute('uv');
  g.clearGroups();
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aMat', new THREE.BufferAttribute(mat, 2));
  return g;
}

function merged(parts: Geo[]): Geo {
  const g = mergeGeometries(parts, false);
  if (!g) throw new Error('fort parts do not match');
  for (const p of parts) p.dispose();
  return g;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Grid surface from a function of (i, j) → point; also returns per-vertex wear. */
function sheet(nu: number, nv: number, f: (i: number, j: number, out: number[]) => void): { g: Geo; wear: Float32Array } {
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const wear = new Float32Array((nu + 1) * (nv + 1));
  const o = [0, 0, 0, 0];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      o[3] = 0;
      f(i, j, o);
      const k = j * (nu + 1) + i;
      pos[k * 3] = o[0];
      pos[k * 3 + 1] = o[1];
      pos[k * 3 + 2] = o[2];
      wear[k] = o[3];
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + nu + 1;
      idx.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { g, wear };
}

/** Spacing with extra lines near both ends, where the bevels are. */
function rows(a: number, b: number, n: number, edge: number): number[] {
  const out = [a, a + edge * 0.35, a + edge];
  for (let k = 1; k < n; k++) out.push(a + edge + ((b - a - edge * 2) * k) / n);
  out.push(b - edge, b - edge * 0.35, b);
  return out;
}

export const PANELS = 3;
export const COPINGS = 2;
export const BAGS = 3;
/** How far panels and coping stand out from the wall block (used to close outside corners). */
export const PANEL_OUT = 0.045;
export const COPING_OUT = 0.085;

/** Cast panel covering one wall face: x −0.5..0.5, facing +z, wall block face at z = 0.5. */
export function buildPanel(variant: number): Geo {
  const xs = rows(-0.5, 0.5, 14, 0.02);
  const ys = rows(-0.25, 1.46, 20, 0.02);
  const s = variant * 17.3 + 2;
  const { g, wear } = sheet(xs.length - 1, ys.length - 1, (i, j, o) => {
    const x = xs[i];
    const y = ys[j];
    const edge = Math.min(0.5 - Math.abs(x), 1.46 - y);
    const bevel = smooth(0, 0.016, edge);
    const plinth = 0.022 * (1 - smooth(0.17, 0.2, y));
    // Chips along the edges, and a few spalled patches.
    const n = noise3(x * 11 + s, y * 11, s);
    const chip = smooth(0.54, 0.74, n + 0.24 * (1 - smooth(0.0, 0.09, edge)) - 0.16);
    const patch = smooth(0.74, 0.83, noise3(x * 4.2 + s * 3, y * 4.2 + s, 7));
    const hit = Math.max(chip * (1 - smooth(0.05, 0.14, edge)), patch * 0.8);
    const wob = (noise3(x * 3 + s, y * 3, 1) - 0.5) * 0.008;
    o[0] = x;
    o[1] = y;
    o[2] = 0.5 + 0.004 + (PANEL_OUT - 0.004 + plinth) * bevel + wob * bevel - hit * 0.034 * bevel;
    o[3] = hit;
  });
  return finish(g, FortMat.Concrete, CONCRETE, wear);
}

/** Coping stone along the top edge of one wall face. */
export function buildCoping(variant: number): Geo {
  // Profile from under the overhang, over the edge, to the walkway.
  const prof: [number, number][] = [
    [0.5, 1.425],
    [0.565, 1.425],
    [0.5 + COPING_OUT, 1.442],
    [0.5 + COPING_OUT, 1.49],
    [0.5 + COPING_OUT, 1.538],
    [0.568, 1.562],
    [0.5, 1.566],
    [0.36, 1.566],
    [0.34, 1.55],
  ];
  const xs = rows(-0.5, 0.5, 26, 0.012);
  const s = variant * 9.1 + 4;
  const { g, wear } = sheet(xs.length - 1, prof.length - 1, (i, j, o) => {
    const x = xs[i];
    const [pz, py] = prof[j];
    const rim = j >= 2 && j <= 6 ? 1 : 0;
    const joint = 1 - smooth(0, 0.01, 0.5 - Math.abs(x));
    const n = noise3(x * 8 + s, py * 15, s);
    const hit = rim * smooth(0.56, 0.75, n);
    o[0] = x;
    o[1] = py - hit * 0.03 * (j >= 4 ? 1 : -0.3) - joint * 0.006 * rim;
    o[2] = pz - hit * 0.035 - joint * 0.01 * rim;
    o[3] = hit;
  });
  return finish(g, FortMat.Concrete, CONCRETE_DARK, wear);
}

/** One filled sandbag lying along x, centred on its underside. */
export function buildBag(variant: number, cell = 0.029): Geo {
  const s = variant * 5.7 + 1;
  const W = 0.17;
  const H = 0.062;
  const D = 0.098;
  const g = sculpt(
    (x, y0, z) => {
      const y = y0 - H * 0.92;
      const u = x / W;
      // Pinched and tied at the ends, sagging in the middle.
      const pinch = 1 - 0.32 * smooth(0.6, 1.05, Math.abs(u));
      const sag = 0.012 * (1 - u * u) * (noise3(s, x * 9, 2) - 0.2);
      const k = Math.pow(Math.pow(Math.abs(u), 3.4) + Math.pow(Math.abs((y + sag) / (H * pinch)), 2.5) + Math.pow(Math.abs(z / (D * pinch)), 2.6), 1 / 2.8);
      const d = (k - 1) * H * 0.95;
      return d - 0.007 * (crease(x * 14 + s, y * 22, z * 14 + s) - 0.4) * smooth(0.2, 0.9, Math.abs(u) + 0.25);
    },
    [-0.2, -0.02, -0.13],
    [0.2, 0.15, 0.13],
    cell,
  );
  return finish(g, FortMat.Burlap, [0xa8946a, 0x9c8a63, 0xb09c74][variant % 3]);
}

function at(g: Geo, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Geo {
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return g.translate(x, y, z);
}

/** A bar between two points. */
function bar(a: [number, number, number], b: [number, number, number], r: number, seg = 8): Geo {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(r, r, A.distanceTo(B), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
  return g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
}

/** Watchtower (or gun tower), sandbags and all. */
export function buildTower(gun: boolean): Geo {
  const P: Geo[] = [];
  const con = (g: Geo, dark = false, wear = 0): void => void P.push(finish(g, FortMat.Concrete, dark ? CONCRETE_DARK : CONCRETE, wear));
  const steel = (g: Geo, wear = 0): void => void P.push(finish(g, FortMat.Steel, STEEL, wear));
  const wood = (g: Geo): void => void P.push(finish(g, FortMat.Wood, WOOD));

  // Bunker at the foot: plinth, walls, lip, a steel door and firing slits under concrete hoods.
  con(at(softBox(1.62, 0.36, 1.62, 0.03), 0, 0.0, 0), true);
  con(at(softBox(1.44, 1.4, 1.44, 0.025), 0, 0.72, 0));
  con(at(softBox(1.54, 0.09, 1.54, 0.02), 0, 1.43, 0), true);
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2;
    const side = (g: Geo, x: number, y: number, z: number): Geo => at(g, x, y, z).rotateY(ry);
    if (k === 0) {
      steel(side(softBox(0.5, 0.94, 0.03, 0.008), 0, 0.66, 0.728));
      steel(side(softBox(0.58, 0.05, 0.05, 0.01), 0, 1.16, 0.735), 0.6);
      for (const sx of [-1, 1]) steel(side(softBox(0.05, 1.0, 0.05, 0.01), sx * 0.275, 0.66, 0.735), 0.6);
      for (const y of [0.4, 0.66, 0.92]) steel(side(softBox(0.46, 0.035, 0.012, 0.004), 0, y, 0.746), 0.2);
      for (const y of [0.35, 0.97]) steel(side(softBox(0.09, 0.05, 0.03, 0.008), -0.2, y, 0.75), 0.8);
      steel(side(softBox(0.03, 0.13, 0.035, 0.01), 0.18, 0.68, 0.757), 0.3);
    } else {
      P.push(finish(side(new THREE.BoxGeometry(0.52, 0.1, 0.02), 0, 1.02, 0.722), FortMat.Steel, 0x0b0a09));
      con(side(softBox(0.66, 0.05, 0.12, 0.014), 0, 1.105, 0.755), true, 0.2);
      con(side(softBox(0.62, 0.04, 0.06, 0.012), 0, 0.945, 0.74), true, 0.35);
    }
  }
  // Legs, with steel shoes, cross-bracing and beams under the deck.
  for (const x of [-0.75, 0.75]) {
    for (const z of [-0.75, 0.75]) {
      con(at(softBox(0.19, 2.86, 0.19, 0.022), x, 1.17, z), true);
      steel(at(softBox(0.22, 0.1, 0.22, 0.01), x, 2.5, z), 0.7);
      steel(at(softBox(0.21, 0.06, 0.21, 0.01), x, 1.5, z), 0.7);
    }
  }
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2;
    steel(bar([-0.7, 1.52, 0.75], [0.7, 2.46, 0.75], 0.016).rotateY(ry), 0.5);
    steel(bar([0.7, 1.52, 0.78], [-0.7, 2.46, 0.78], 0.016).rotateY(ry), 0.5);
    steel(at(softBox(0.09, 0.09, 0.02, 0.004), 0, 1.99, 0.766).rotateY(ry), 0.5);
  }
  for (const x of [-0.42, 0, 0.42]) steel(at(softBox(0.07, 0.11, 1.86, 0.008), x, 2.51, 0), 0.5);
  con(at(softBox(2.03, 0.18, 2.03, 0.026), 0, 2.65, 0));
  con(at(softBox(2.07, 0.05, 2.07, 0.014), 0, 2.72, 0), true, 0.12);

  // Boards behind the sandbags.
  for (let k = 0; k < 4; k++) {
    const ry = (k * Math.PI) / 2;
    for (let r = 0; r < 3; r++) {
      const w = 1.62 + (noise3(k * 3.1, r * 2.3, 1) - 0.5) * 0.08;
      wood(at(softBox(w, 0.105, 0.028, 0.006), 0, 2.81 + r * 0.115, 0.775, 0, 0, (noise3(k, r, 9) - 0.5) * 0.02).rotateY(ry));
    }
    for (const x of [-0.55, 0.55]) wood(at(softBox(0.06, 0.42, 0.04, 0.006), x, 2.94, 0.745).rotateY(ry));
  }

  // Ladder up the +x side.
  for (const z of [-0.36, -0.08]) steel(bar([1.065, 0, z], [1.065, 3.0, z], 0.015), 0.4);
  for (let y = 0.2; y < 2.95; y += 0.24) steel(bar([1.065, y, -0.36], [1.065, y, -0.08], 0.011, 6), 0.4);
  // Cable stapled to a leg, junction box, ammunition crates and a fuel can at the foot.
  P.push(finish(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[-0.86, 0, 0.7], [-0.865, 0.9, 0.72], [-0.86, 1.8, 0.7], [-0.875, 2.55, 0.74], [-0.8, 2.75, 0.8]].map((p) => new THREE.Vector3(p[0], p[1], p[2]))), 24, 0.01, 5), FortMat.Steel, 0x1c1b19));
  steel(at(softBox(0.03, 0.2, 0.15, 0.008), -0.862, 1.3, 0.74), 0.2);
  wood(at(softBox(0.36, 0.17, 0.2, 0.01), 0.5, 0.19, 0.9, 0, 0.12));
  wood(at(softBox(0.33, 0.16, 0.19, 0.01), 0.53, 0.35, 0.9, 0, -0.1));
  P.push(finish(at(softBox(0.09, 0.26, 0.19, 0.025), 0.82, 0.22, 0.93, 0, 0.4), FortMat.Steel, 0x59603f));

  if (!gun) {
    // Roof: poles, rafters, a sagging corrugated sheet and a strip of canvas for shade.
    for (const x of [-0.86, 0.86]) for (const z of [-0.86, 0.86]) wood(at(softBox(0.065, 1.2, 0.065, 0.008), x, 3.3, z, 0, 0.1));
    for (const z of [-0.86, 0, 0.86]) wood(at(softBox(2.1, 0.07, 0.05, 0.008), 0, 3.855, z));
    const nu = 104;
    const roof = sheet(nu, 6, (i, j, o) => {
      const x = (i / nu - 0.5) * 2.3;
      const z = (0.5 - j / 6) * 2.26;
      const lift = 0.03 * smooth(0.7, 1.15, Math.abs(x)) * noise3(x * 2 + 5, z * 2, 3);
      o[0] = x;
      o[1] = 3.915 + 0.016 * Math.sin((x * Math.PI * 2) / 0.088) + lift - 0.012 * Math.cos(z * 3);
      o[2] = z;
    });
    P.push(finish(roof.g, FortMat.Sheet, SHEET));
    for (const [ry, w, seed] of [
      [0, 1.95, 1],
      [-Math.PI / 2, 1.5, 6],
    ] as const) {
      const flap = sheet(30, 6, (i, j, o) => {
        const u = i / 30 - 0.5;
        const v = 1 - j / 6;
        const drop = 0.3 + 0.13 * noise3(u * 7 + seed, 0, 1) + 0.05 * Math.cos(u * 19);
        o[0] = u * w;
        o[1] = 3.86 - v * drop;
        o[2] = 0.97 + 0.028 * Math.sin(u * 34 + seed) * v + 0.04 * v * noise3(u * 9, v * 2, seed);
      });
      flap.g.rotateY(ry);
      flap.g.computeVertexNormals();
      P.push(finish(flap.g, FortMat.Burlap, CANVAS));
    }
    flag(P, 0, 3.9, 0);
  } else {
    // Pintle post for the machine gun, ammunition boxes on the deck.
    steel(at(new THREE.CylinderGeometry(0.075, 0.11, 0.72, 14), 0, 3.1, 0), 0.4);
    steel(at(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 18), 0, 2.76, 0), 0.6);
    for (const [x, z, r] of [[-0.45, 0.4, 0.3], [-0.42, 0.2, -0.1], [0.5, -0.45, 0.7]]) P.push(finish(at(softBox(0.24, 0.17, 0.13, 0.012), x, 2.835, z, 0, r), FortMat.Steel, 0x565c3c));
    flag(P, 0.72, 2.75, -0.72);
  }
  const bags = Array.from({ length: BAGS }, (_, i) => buildBag(i, 0.047));
  for (const b of towerBags()) {
    if (gun && b.y < 1) continue;
    const g = bags[b.v].clone();
    const shade = 0.72 + 0.5 * noise3(b.x * 7.1, b.y * 9, b.z * 7.1);
    const col = g.getAttribute('color').array as Float32Array;
    for (let i = 0; i < col.length; i++) col[i] *= shade;
    P.push(at(g, 0, 0, 0, 0, 0, b.rz).rotateY(b.ry).translate(b.x, b.y, b.z));
  }
  return merged(P);
}

function flag(P: Geo[], x: number, y: number, z: number): void {
  P.push(finish(bar([x, y, z], [x, y + 1.0, z], 0.014), FortMat.Steel, STEEL, 0.2));
  const f = sheet(16, 7, (i, j, o) => {
    const u = i / 16;
    o[0] = x + 0.012 + u * 0.62;
    o[1] = y + 0.6 + (j / 7) * 0.36;
    o[2] = z;
    o[3] = u;
  });
  P.push(finish(f.g, FortMat.Flag, 0xffffff, f.wear));
}

export interface BagSpot {
  x: number;
  y: number;
  z: number;
  ry: number;
  rz: number;
  v: number;
}

/** Sandbags stacked along a line on +z, in staggered courses, then turned to the given side. */
function course(out: BagSpot[], side: number, half: number, z: number, y: number, count: number, rowsN: number, seed: number): void {
  const cs = Math.cos((side * Math.PI) / 2);
  const sn = Math.sin((side * Math.PI) / 2);
  const step = (half * 2) / count;
  for (let r = 0; r < rowsN; r++) {
    const n = r % 2 ? count - 1 : count;
    for (let k = 0; k < n; k++) {
      const h = noise3(seed + side * 5.1, r * 3.7 + 0.5, k * 2.3 + 0.5);
      const x = -half + step * (k + (r % 2 ? 1 : 0.5)) + (h - 0.5) * 0.03;
      const zz = z + (noise3(k * 1.7, seed, r) - 0.5) * 0.035;
      out.push({ x: x * cs + zz * sn, y: y + r * 0.1, z: -x * sn + zz * cs, ry: (side * Math.PI) / 2 + (h - 0.5) * 0.22, rz: (h - 0.5) * 0.09, v: Math.floor(h * 97) % BAGS });
    }
  }
}

/** Where a tower's sandbags lie: the parapet, and a breastwork round part of the foot. */
function towerBags(): BagSpot[] {
  const out: BagSpot[] = [];
  for (let s = 0; s < 4; s++) course(out, s, 0.98, 0.9, 2.745, 6, 4, 3);
  course(out, 2, 0.95, 0.93, 0.0, 6, 3, 11);
  course(out, 3, 0.95, 0.93, 0.0, 6, 2, 17);
  return out;
}

/** Sandbags on top of one wall tile, along its +z edge. */
export function wallBags(seed: number, tall: boolean): BagSpot[] {
  const out: BagSpot[] = [];
  course(out, 0, 0.5, 0.42, 1.55, 3, tall ? 2 : 1, seed);
  if (tall) out.push({ x: -0.5, y: 1.65, z: 0.42, ry: 0.05, rz: 0.03, v: 1 });
  return out;
}

/** A small stone, a few centimetres to a boulder's size depending on scale. */
export function buildStone(variant: number, detail: number): Geo {
  const g0 = new THREE.IcosahedronGeometry(1, detail);
  g0.deleteAttribute('uv');
  g0.deleteAttribute('normal');
  const p = g0.getAttribute('position');
  // Weld the corners so it shades smoothly.
  const map = new Map<string, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  const s = variant * 7.7 + 3;
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    let k = map.get(key);
    if (k === undefined) {
      k = pos.length / 3;
      map.set(key, k);
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      // Facets: flatten against a few random planes, then roughen.
      let r = 1;
      for (let a = 0; a < 7; a++) {
        const nx = noise3(a * 3.3 + s, 1.5, 0.5) * 2 - 1;
        const ny = noise3(a * 3.3 + s, 4.5, 0.5) * 2 - 1;
        const nz = noise3(a * 3.3 + s, 7.5, 0.5) * 2 - 1;
        const l = Math.hypot(nx, ny, nz) || 1;
        const d = (x * nx + y * ny + z * nz) / l;
        if (d > 0.01) r = Math.min(r, 0.76 / d);
      }
      r *= 0.94 + 0.12 * noise3(x * 2.5 + s, y * 2.5, z * 2.5);
      pos.push(x * r, y * r * 0.72, z * r * 0.86);
    }
    idx.push(k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
