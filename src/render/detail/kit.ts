import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise3 } from './sdf';
import { Surface } from './surfaces';

type Geo = THREE.BufferGeometry;
type V3 = readonly [number, number, number];

/** Paints used all over the place. */
export const PAINT = {
  concrete: 0xb3a893,
  concreteDark: 0x978c7a,
  plaster: 0xc9b58e,
  plasterWarm: 0xc2a377,
  block: 0xa89c86,
  olive: 0x5f6748,
  oliveDark: 0x474d37,
  sand: 0xb09a6c,
  steel: 0x55564f,
  dark: 0x26272a,
  wood: 0x94744c,
  woodDark: 0x6b5238,
  sheet: 0x9a968a,
  canvas: 0x857a54,
  yellow: 0xc79a32,
  red: 0x9c3a2a,
  white: 0xd8d2c4,
  glass: 0x223038,
  rubber: 0x1d1c1b,
  rust: 0x6e3f24,
  asphalt: 0x5c5850,
  grey: 0x7f7f7a,
} as const;

export interface Turn {
  rx?: number;
  ry?: number;
  rz?: number;
  /** Edge radius. */
  r?: number;
  wear?: number;
  seg?: number;
}

/**
 * A box with bevelled edges in 44 triangles: the faces keep straight normals and the narrow bevels
 * blend between them, so edges catch the light as if they were rounded.
 */
export function bevelBox(w: number, h: number, d: number, r: number): Geo {
  const half = [w / 2, h / 2, d / 2];
  const rr = Math.min(r, half[0] * 0.95, half[1] * 0.95, half[2] * 0.95);
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const id = (sx: number, sy: number, sz: number, a: number): number => ((sx > 0 ? 1 : 0) + (sy > 0 ? 2 : 0) + (sz > 0 ? 4 : 0)) * 3 + a;
  for (let c = 0; c < 8; c++) {
    const s = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1];
    for (let a = 0; a < 3; a++) {
      for (let k = 0; k < 3; k++) {
        pos.push(s[k] * (k === a ? half[k] : half[k] - rr));
        nor.push(k === a ? s[k] : 0);
      }
    }
  }
  const tri = (a: number, b: number, c: number): void => {
    const p = (i: number, k: number): number => pos[i * 3 + k];
    const u = [0, 1, 2].map((k) => p(b, k) - p(a, k));
    const v = [0, 1, 2].map((k) => p(c, k) - p(a, k));
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    // The box is centred on the origin: outward is away from it.
    const out = [0, 1, 2].reduce((sum, k) => sum + n[k] * (p(a, k) + p(b, k) + p(c, k)), 0);
    if (out >= 0) idx.push(a, b, c);
    else idx.push(a, c, b);
  };
  const quad = (a: number, b: number, c: number, e: number): void => {
    tri(a, b, c);
    tri(a, c, e);
  };
  const at = (a: number, sa: number, b: number, sb: number, c: number, sc: number, face: number): number => {
    const s = [0, 0, 0];
    s[a] = sa;
    s[b] = sb;
    s[c] = sc;
    return id(s[0], s[1], s[2], face);
  };
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3;
    const c = (a + 2) % 3;
    for (const s of [-1, 1]) {
      quad(at(a, s, b, -1, c, -1, a), at(a, s, b, 1, c, -1, a), at(a, s, b, 1, c, 1, a), at(a, s, b, -1, c, 1, a));
      for (const t of [-1, 1]) quad(at(a, s, b, t, c, -1, a), at(a, s, b, t, c, 1, a), at(a, s, b, t, c, 1, b), at(a, s, b, t, c, -1, b));
    }
  }
  for (let c = 0; c < 8; c++) tri(c * 3, c * 3 + 1, c * 3 + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Assembles a model from parts, each with a surface, a colour and some wear. With `lod` 1 it leaves out
 * small parts and simplifies the rest, so every model comes with a light version for the distance.
 */
export class Kit {
  private parts: Geo[] = [];
  private m = new THREE.Matrix4();
  private col = new THREE.Color();
  private seed: number;

  constructor(
    readonly lod: 0 | 1 = 0,
    seed = 1,
    /** The light version leaves out parts smaller than this. */
    private drop = 0.26,
  ) {
    this.seed = seed * 7919 + 13;
  }

  /** Repeatable random number 0..1. */
  rnd(): number {
    this.seed = (Math.imul(this.seed, 1103515245) + 12345) & 0x7fffffff;
    return (this.seed >>> 8) / 0x7fffff;
  }

  /** Between a and b. */
  vary(a: number, b: number): number {
    return a + (b - a) * this.rnd();
  }

  /** Everything built inside `f` is placed relative to this spot, turned by ry. */
  at(x: number, y: number, z: number, ry: number, f: () => void, rx = 0, rz = 0): void {
    const before = this.m.clone();
    this.m.multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1)));
    f();
    this.m.copy(before);
  }

  add(g: Geo, surf: number, color: number, wear: number | Float32Array = 0, shade?: Float32Array): void {
    const n = g.getAttribute('position').count;
    this.col.setHex(color);
    const col = new Float32Array(n * 3);
    const mat = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const k = shade ? shade[i] : 1;
      col[i * 3] = this.col.r * k;
      col[i * 3 + 1] = this.col.g * k;
      col[i * 3 + 2] = this.col.b * k;
      mat[i * 2] = surf;
      mat[i * 2 + 1] = typeof wear === 'number' ? wear : wear[i];
    }
    if (!g.index) g.setIndex(Array.from({ length: n }, (_, i) => i));
    g.deleteAttribute('uv');
    g.clearGroups();
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 2));
    g.applyMatrix4(this.m);
    this.parts.push(g);
  }

  private tooSmall(...d: number[]): boolean {
    return this.lod === 1 && Math.max(...d) < this.drop;
  }

  private place(g: Geo, x: number, y: number, z: number, o: Turn): Geo {
    if (o.rx || o.ry || o.rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ')));
    return g.translate(x, y, z);
  }

  /** Box centred at (x, y, z). */
  box(surf: number, color: number, w: number, h: number, d: number, x: number, y: number, z: number, o: Turn = {}): void {
    if (this.tooSmall(w, h, d)) return;
    const g = this.lod ? new THREE.BoxGeometry(w, h, d) : bevelBox(w, h, d, o.r ?? Math.min(0.012, Math.min(w, h, d) * 0.22));
    this.add(this.place(g, x, y, z, o), surf, color, o.wear ?? 0);
  }

  /** Standing cylinder (or cone) centred at (x, y, z). */
  cyl(surf: number, color: number, rt: number, rb: number, h: number, x: number, y: number, z: number, o: Turn = {}): void {
    if (this.tooSmall(rt * 2, rb * 2, h)) return;
    const seg = this.lod ? Math.min(o.seg ?? 16, this.drop < 0.2 ? 10 : 7) : (o.seg ?? 16);
    this.add(this.place(new THREE.CylinderGeometry(rt, rb, h, seg), x, y, z, o), surf, color, o.wear ?? 0);
  }

  ball(surf: number, color: number, r: number, x: number, y: number, z: number, o: Turn & { sy?: number } = {}): void {
    if (this.tooSmall(r * 2)) return;
    const g = new THREE.SphereGeometry(r, this.lod ? 8 : (o.seg ?? 16), this.lod ? 5 : 10);
    if (o.sy) g.scale(1, o.sy, 1);
    this.add(this.place(g, x, y, z, o), surf, color, o.wear ?? 0);
  }

  /** Round bar between two points. */
  bar(surf: number, color: number, a: V3, b: V3, r: number, o: Turn = {}): void {
    const A = new THREE.Vector3(...a);
    const B = new THREE.Vector3(...b);
    const l = A.distanceTo(B);
    if (this.lod && (l < this.drop * 1.5 || r < this.drop * 0.046)) return;
    const g = new THREE.CylinderGeometry(r, r, l, this.lod ? 4 : (o.seg ?? (r < 0.02 ? 6 : 10)), 1, r < 0.03);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
    this.add(g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2), surf, color, o.wear ?? 0);
  }

  /** Square beam between two points. */
  beam(surf: number, color: number, a: V3, b: V3, w: number, o: Turn = {}): void {
    const A = new THREE.Vector3(...a);
    const B = new THREE.Vector3(...b);
    const l = A.distanceTo(B);
    if (this.tooSmall(l)) return;
    const g = this.lod ? new THREE.BoxGeometry(w, l, w) : bevelBox(w, l, w, w * 0.12);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
    this.add(g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2), surf, color, o.wear ?? 0);
  }

  /** Pipe, hose or cable through some points. */
  pipe(surf: number, color: number, pts: V3[], r: number, o: Turn = {}): void {
    if (this.lod && r < 0.03) return;
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    this.add(new THREE.TubeGeometry(c, pts.length * (this.lod ? 2 : 6), r, this.lod ? 4 : (o.seg ?? (r < 0.02 ? 5 : 9))), surf, color, o.wear ?? 0);
  }

  ring(surf: number, color: number, r: number, tube: number, x: number, y: number, z: number, o: Turn = {}): void {
    if (this.tooSmall(r * 2)) return;
    this.add(this.place(new THREE.TorusGeometry(r, tube, this.lod ? 4 : 8, this.lod ? 8 : (o.seg ?? 20)), x, y, z, o), surf, color, o.wear ?? 0);
  }

  /** Surface from a grid: f(u, v) with u, v in 0..1 fills in a point, then wear and shade if wanted. Two-sided when `both`. */
  grid(surf: number, color: number, nu: number, nv: number, f: (u: number, v: number, out: number[]) => void, o: { both?: boolean; wear?: number } = {}): void {
    if (this.lod) {
      nu = Math.max(2, Math.round(nu / 4));
      nv = Math.max(1, Math.round(nv / 3));
    }
    const pos: number[] = [];
    const wear = new Float32Array((nu + 1) * (nv + 1));
    const shade = new Float32Array((nu + 1) * (nv + 1));
    const p = [0, 0, 0, 0, 1];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        p[3] = o.wear ?? 0;
        p[4] = 1;
        f(i / nu, j / nv, p);
        pos.push(p[0], p[1], p[2]);
        wear[j * (nu + 1) + i] = p[3];
        shade[j * (nu + 1) + i] = p[4];
      }
    }
    const make = (flip: boolean): Geo => {
      const idx: number[] = [];
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const a = j * (nu + 1) + i;
          const b = a + nu + 1;
          if (flip) idx.push(a, b + 1, a + 1, a, b, b + 1);
          else idx.push(a, a + 1, b + 1, a, b + 1, b);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };
    this.add(make(false), surf, color, wear, shade);
    if (o.both) this.add(make(true), surf, color, wear, shade);
  }

  /** Flag on a pole standing at (x, y, z). */
  flag(x: number, y: number, z: number, h = 1.0, w = 0.62): void {
    this.cyl(Surface.Steel, PAINT.grey, 0.013, 0.018, h, x, y + h / 2, z, { seg: 8 });
    this.ball(Surface.Steel, PAINT.yellow, 0.022, x, y + h + 0.01, z, { seg: 8 });
    this.grid(Surface.Flag, 0xffffff, 16, 6, (u, v, o) => {
      o[0] = x + 0.014 + u * w;
      o[1] = y + h - 0.03 - (1 - v) * w * 0.58;
      o[2] = z;
      o[3] = u;
    }, { both: true });
  }

  /** Wall panel in the owner's colours, facing +z. */
  badge(x: number, y: number, z: number, w: number, h: number): void {
    this.box(Surface.TeamPaint, 0xffffff, w, h, 0.02, x, y, z, { wear: 0.35 });
  }

  /** Window in a wall facing +z; the glass glows at night when `lit`. */
  window(x: number, y: number, z: number, w: number, h: number, o: { lit?: boolean; bars?: boolean; shutters?: number; frame?: number; panes?: number } = {}): void {
    const fr = o.frame ?? PAINT.woodDark;
    this.box(Surface.Glass, PAINT.glass, w, h, 0.012, x, y, z + 0.003, { wear: o.lit === false ? 0 : 1, r: 0.001 });
    if (this.lod) return;
    const t = 0.028;
    for (const s of [-1, 1]) {
      this.box(Surface.Paint, fr, t, h + t, 0.05, x + (s * w) / 2, y, z, { wear: 0.5 });
      this.box(Surface.Paint, fr, w + t, t, 0.05, x, y + (s * h) / 2, z, { wear: 0.5 });
    }
    const n = o.panes ?? 2;
    for (let i = 1; i < n; i++) this.box(Surface.Paint, fr, 0.014, h, 0.026, x - w / 2 + (w * i) / n, y, z, { wear: 0.5 });
    this.box(Surface.Paint, fr, w, 0.012, 0.024, x, y + h * 0.18, z, { wear: 0.5 });
    this.box(Surface.Concrete, PAINT.concreteDark, w + 0.12, 0.035, 0.09, x, y - h / 2 - 0.03, z + 0.015, { wear: 0.2 });
    if (o.bars) {
      for (let i = 0; i < 5; i++) this.bar(Surface.Rust, PAINT.rust, [x - w / 2 + (w * (i + 0.5)) / 5, y - h / 2, z + 0.045], [x - w / 2 + (w * (i + 0.5)) / 5, y + h / 2, z + 0.045], 0.006);
      for (const s of [-0.3, 0.3]) this.bar(Surface.Rust, PAINT.rust, [x - w / 2, y + s * h, z + 0.045], [x + w / 2, y + s * h, z + 0.045], 0.006);
    }
    if (o.shutters !== undefined) {
      for (const s of [-1, 1]) {
        const ry = s * (0.25 + this.rnd() * 0.5);
        this.at(x + s * (w / 2 + 0.02), y, z + 0.03, ry, () => {
          this.box(Surface.Paint, o.shutters!, w / 2, h + 0.03, 0.018, (s * w) / 4, 0, 0, { wear: 0.6 });
          for (let i = 0; i < 6; i++) this.box(Surface.Paint, o.shutters!, w / 2 - 0.05, 0.02, 0.026, (s * w) / 4, -h * 0.4 + (i * h * 0.8) / 5, 0, { rx: 0.5, wear: 0.7 });
        });
      }
    }
  }

  /** Door in a wall facing +z, standing on y. */
  door(x: number, y: number, z: number, w: number, h: number, style: 'steel' | 'wood', color: number): void {
    const surf = style === 'wood' ? Surface.Wood : Surface.Paint;
    this.box(surf, color, w, h, 0.03, x, y + h / 2, z, { wear: 0.5 });
    if (this.lod) return;
    for (const s of [-1, 1]) this.box(Surface.Paint, PAINT.oliveDark, 0.04, h + 0.03, 0.06, x + s * (w / 2 + 0.015), y + h / 2, z + 0.005, { wear: 0.55 });
    this.box(Surface.Paint, PAINT.oliveDark, w + 0.07, 0.04, 0.06, x, y + h + 0.015, z + 0.005, { wear: 0.55 });
    this.box(Surface.Concrete, PAINT.concreteDark, w + 0.14, 0.05, 0.16, x, y + 0.012, z + 0.05, { wear: 0.3 });
    if (style === 'steel') {
      for (const s of [0.28, 0.72]) this.box(Surface.Paint, color, w - 0.1, h * 0.32, 0.012, x, y + h * s, z + 0.017, { wear: 0.45 });
      for (const s of [0.18, 0.84]) this.box(Surface.Steel, PAINT.steel, 0.05, 0.03, 0.02, x - w / 2 + 0.03, y + h * s, z + 0.02, { wear: 0.5 });
    } else {
      for (const s of [0.2, 0.8]) this.box(Surface.Wood, PAINT.woodDark, w - 0.04, 0.05, 0.016, x, y + h * s, z + 0.02);
    }
    this.box(Surface.Steel, PAINT.steel, 0.02, 0.07, 0.03, x + w / 2 - 0.06, y + h * 0.48, z + 0.03, { wear: 0.2 });
  }

  /** Roller shutter door facing +z. `open` 0..1 leaves a dark gap below. */
  roller(x: number, y: number, z: number, w: number, h: number, color: number, open = 0): void {
    if (open > 0) this.box(Surface.Rubber, 0x0a0a0a, w, h * open, 0.01, x, y + (h * open) / 2, z + 0.002);
    const slats = this.lod ? 1 : Math.round((h * (1 - open)) / 0.07);
    const sh = (h * (1 - open)) / slats;
    for (let i = 0; i < slats; i++) this.box(Surface.Paint, color, w, sh * 0.94, 0.028, x, y + h * open + sh * (i + 0.5), z, { wear: 0.5, r: 0.012 });
    for (const s of [-1, 1]) this.box(Surface.Paint, PAINT.oliveDark, 0.05, h + 0.02, 0.07, x + s * (w / 2 + 0.02), y + h / 2, z + 0.01, { wear: 0.6 });
    this.box(Surface.Paint, PAINT.oliveDark, w + 0.14, 0.13, 0.13, x, y + h + 0.06, z + 0.03, { wear: 0.5, r: 0.02 });
  }

  /** Air conditioner hanging on a wall facing +z. */
  ac(x: number, y: number, z: number, s = 1): void {
    this.box(Surface.Paint, PAINT.white, 0.34 * s, 0.24 * s, 0.15 * s, x, y, z + 0.1 * s, { wear: 0.6, r: 0.012 });
    if (this.lod) return;
    this.ring(Surface.Paint, 0x3c3d3b, 0.085 * s, 0.006, x - 0.05 * s, y, z + 0.178 * s, { seg: 18 });
    for (let i = 0; i < 4; i++) this.box(Surface.Steel, 0x2a2b2b, 0.15 * s, 0.02 * s, 0.004, x - 0.05 * s, y, z + 0.177 * s, { rz: (i * Math.PI) / 4 });
    for (const t of [-1, 1]) this.bar(Surface.Rust, PAINT.rust, [x + t * 0.12 * s, y - 0.13 * s, z], [x + t * 0.12 * s, y - 0.13 * s, z + 0.18 * s], 0.008);
    this.pipe(Surface.Rubber, 0x2a2a28, [[x + 0.12 * s, y - 0.1 * s, z + 0.05], [x + 0.15 * s, y - 0.25 * s, z + 0.03], [x + 0.15 * s, y - 0.5 * s, z + 0.012]], 0.009);
  }

  /** Oil drum. */
  drum(x: number, y: number, z: number, color: number, o: { lying?: number; wear?: number } = {}): void {
    const r = 0.145;
    const h = 0.44;
    const w = o.wear ?? 0.55;
    const put = (): void => {
      this.cyl(Surface.Paint, color, r, r, h, 0, h / 2, 0, { seg: 18, wear: w });
      if (this.lod) return;
      for (const t of [0.012, 0.34, 0.66, 0.988]) this.ring(Surface.Paint, color, r + 0.002, 0.008, 0, h * t, 0, { rx: Math.PI / 2, wear: w });
      this.cyl(Surface.Steel, PAINT.steel, 0.022, 0.022, 0.015, 0.07, h + 0.004, 0.03, { seg: 8 });
    };
    if (o.lying !== undefined) this.at(x, y + r, z, o.lying, () => this.at(-h / 2, 0, 0, 0, put, 0, -Math.PI / 2));
    else this.at(x, y, z, this.rnd() * 6, put);
  }

  /** Wooden crate with battens. */
  crate(x: number, y: number, z: number, w: number, h: number, d: number, ry = 0, color: number = PAINT.wood): void {
    this.at(x, y, z, ry, () => {
      this.box(Surface.Wood, color, w - 0.02, h - 0.02, d - 0.02, 0, h / 2, 0, { r: 0.004 });
      if (this.lod) return;
      const t = 0.035;
      for (const s of [-1, 1]) {
        for (const e of [-1, 1]) {
          this.box(Surface.Wood, PAINT.woodDark, t, h, 0.014, s * (w / 2 - t / 2), h / 2, e * (d / 2), { r: 0.003 });
          this.box(Surface.Wood, PAINT.woodDark, w, t, 0.014, 0, h / 2 + s * (h / 2 - t / 2), e * (d / 2 + 0.002), { r: 0.003 });
          this.box(Surface.Wood, PAINT.woodDark, 0.014, t, d, s * (w / 2), h / 2 + e * (h / 2 - t / 2), 0, { r: 0.003 });
        }
      }
      this.box(Surface.Wood, PAINT.woodDark, Math.hypot(w, h) - 0.1, t, 0.012, 0, h / 2, d / 2 + 0.001, { rz: Math.atan2(h, w), r: 0.003 });
    });
  }

  /** Steel ammunition box. */
  ammo(x: number, y: number, z: number, ry = 0, color: number = PAINT.olive): void {
    if (this.lod) return;
    this.at(x, y, z, ry, () => {
      this.box(Surface.Paint, color, 0.25, 0.15, 0.13, 0, 0.075, 0, { wear: 0.4, r: 0.01 });
      this.box(Surface.Paint, color, 0.256, 0.025, 0.136, 0, 0.148, 0, { wear: 0.6, r: 0.006 });
      this.box(Surface.Steel, PAINT.steel, 0.02, 0.06, 0.012, 0.13, 0.12, 0, { wear: 0.4 });
      this.box(Surface.Paint, PAINT.yellow, 0.12, 0.018, 0.002, 0, 0.07, 0.066, { wear: 0.5 });
    });
  }

  /** Tyre lying flat, or upright facing sideways when `up`. */
  tyre(x: number, y: number, z: number, r = 0.17, up?: number): void {
    const g = new THREE.TorusGeometry(r * 0.72, r * 0.28, this.lod ? 5 : 10, this.lod ? 9 : 22);
    if (up === undefined) g.rotateX(Math.PI / 2);
    else g.rotateY(up);
    this.add(g.translate(x, y + (up === undefined ? r * 0.28 : r), z), Surface.Rubber, PAINT.rubber);
  }

  pallet(x: number, y: number, z: number, ry = 0, w = 0.6, d = 0.5): void {
    if (this.lod) {
      this.box(Surface.Wood, PAINT.wood, w, 0.07, d, x, y + 0.035, z, { ry });
      return;
    }
    this.at(x, y, z, ry, () => {
      for (const s of [-1, 0, 1]) this.box(Surface.Wood, PAINT.woodDark, w, 0.045, 0.045, 0, 0.022, s * (d / 2 - 0.025), { r: 0.004 });
      for (let i = 0; i < 6; i++) this.box(Surface.Wood, PAINT.wood, w / 7.4, 0.014, d, -w / 2 + w / 15 + (i * (w - w / 7.4)) / 5, 0.053, 0, { r: 0.003 });
    });
  }

  /** Runs `f` once for each of the four sides, turned so that side faces +z. */
  sides(f: (side: number) => void): void {
    for (let i = 0; i < 4; i++) this.at(0, 0, 0, (i * Math.PI) / 2, () => f(i));
  }

  /** Solid with flat faces spanned by some corner points, its edges bevelled by `bevel`: armour plate. */
  hull(surf: number, color: number, pts: readonly V3[], o: { bevel?: number; wear?: number } = {}): void {
    const b = this.lod ? 0 : (o.bevel ?? 0.012);
    const c = new THREE.Vector3();
    for (const p of pts) c.add(new THREE.Vector3(...p));
    c.divideScalar(pts.length);
    const v: THREE.Vector3[] = [];
    for (const [x, y, z] of pts) {
      if (!b) {
        v.push(new THREE.Vector3(x, y, z));
        continue;
      }
      // Pull each corner back along one axis at a time.
      const dx = Math.sign(c.x - x) * b;
      const dy = Math.sign(c.y - y) * b;
      const dz = Math.sign(c.z - z) * b;
      v.push(new THREE.Vector3(x, y + dy, z + dz), new THREE.Vector3(x + dx, y, z + dz), new THREE.Vector3(x + dx, y + dy, z));
    }
    this.add(new ConvexGeometry(v), surf, color, o.wear ?? 0);
  }

  /** Low parapet round a flat roof (w along x, d along z), with coping stones. */
  parapet(x: number, y: number, z: number, w: number, d: number, h: number, surf: number, color: number, t = 0.09): void {
    for (const s of [-1, 1]) {
      this.box(surf, color, w, h, t, x, y + h / 2, z + s * (d / 2 - t / 2));
      this.box(surf, color, t, h, d - t * 2, x + s * (w / 2 - t / 2), y + h / 2, z);
      this.box(Surface.Concrete, PAINT.concreteDark, w + 0.05, 0.04, t + 0.05, x, y + h + 0.018, z + s * (d / 2 - t / 2), { wear: 0.2 });
      this.box(Surface.Concrete, PAINT.concreteDark, t + 0.05, 0.04, d - t * 2, x + s * (w / 2 - t / 2), y + h + 0.018, z, { wear: 0.2 });
    }
  }

  /** Gravel yard or concrete pad under a building, a little uneven at the rim. */
  pad(w: number, d: number, h: number, surf: number, color: number): void {
    this.box(surf, color, w, h + 0.3, d, 0, h / 2 - 0.15, 0, { r: 0.03 });
  }

  /** Trodden earth round a building: slightly raised, with a ragged edge that runs out into the sand. */
  yard(w: number, d: number, color = 0xb08d5c, h = 0.035): void {
    this.grid(Surface.Dirt, color, 30, 30, (u, v, o) => {
      const a = (u - 0.5) * 2;
      const b = (0.5 - v) * 2;
      const n = noise3(a * 3.1 + w * 7, 2, b * 3.1 + d);
      const e = Math.max(Math.abs(a), Math.abs(b)) + (n - 0.5) * 0.12;
      const rim = Math.min(1, Math.max(0, (0.98 - e) / 0.12));
      o[0] = (a * w) / 2;
      o[1] = -0.06 + (0.06 + h) * Math.sqrt(rim) + 0.012 * noise3(a * 9, 5, b * 9) * rim;
      o[2] = (b * d) / 2;
    });
  }

  /** Smooth rounded shape along a path whose thickness changes: limbs, necks, animals. Points are x, y, z, radius. */
  limb(surf: number, color: number, pts: readonly (readonly [number, number, number, number])[], o: { seg?: number; flat?: number } = {}): void {
    const c = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const nv = this.lod ? pts.length : pts.length * 5;
    const frames = c.computeFrenetFrames(nv, false);
    const at = new THREE.Vector3();
    const rad = (t: number): number => {
      const f = t * (pts.length - 1);
      const i = Math.min(pts.length - 2, Math.floor(f));
      const s = f - i;
      return pts[i][3] + (pts[i + 1][3] - pts[i][3]) * s * s * (3 - 2 * s);
    };
    const nu = this.lod ? 6 : (o.seg ?? 14);
    const pos: number[] = [];
    const idx: number[] = [];
    // Two extra rings at each end close it with a round cap.
    const rings: [number, number, number][] = [[0, 0.02, -0.7], [0, 0.72, -0.62]];
    for (let j = 0; j <= nv; j++) rings.push([j, 1, 0]);
    rings.push([nv, 0.72, 0.62], [nv, 0.02, 0.7]);
    for (const [j, k, push] of rings) {
      const t = j / nv;
      c.getPoint(t, at);
      const r = rad(t);
      const N = frames.normals[j];
      const B = frames.binormals[j];
      const T = frames.tangents[j];
      for (let i = 0; i < nu; i++) {
        const a = (i / nu) * Math.PI * 2;
        const cs = Math.cos(a) * r * k;
        const sn = Math.sin(a) * r * k * (o.flat ?? 1);
        pos.push(at.x + N.x * cs + B.x * sn + T.x * push * r, at.y + N.y * cs + B.y * sn + T.y * push * r, at.z + N.z * cs + B.z * sn + T.z * push * r);
      }
    }
    for (let j = 0; j < rings.length - 1; j++) {
      for (let i = 0; i < nu; i++) {
        const a = j * nu + i;
        const b = j * nu + ((i + 1) % nu);
        idx.push(a, b, b + nu, a, b + nu, a + nu);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.add(g, surf, color);
  }

  /** Row of sandbags along x. */
  bags(x: number, y: number, z: number, len: number, rows: number, ry = 0): void {
    this.at(x, y, z, ry, () => {
      if (this.lod) {
        this.box(Surface.Canvas, 0xa8946a, len, rows * 0.1, 0.19, 0, rows * 0.05, 0);
        return;
      }
      const n = Math.max(1, Math.round(len / 0.32));
      for (let j = 0; j < rows; j++) {
        const m = j % 2 ? Math.max(1, n - 1) : n;
        for (let i = 0; i < m; i++) this.sack(-((m - 1) * len) / n / 2 + (i * len) / n + this.vary(-0.012, 0.012), j * 0.096, this.vary(-0.015, 0.015), this.vary(-0.1, 0.1), [0xa8946a, 0x9c8a63, 0xb09c74][(i + j) % 3], 1.02);
      }
    });
  }

  /** Ladder up a wall facing +z. */
  ladder(x: number, y: number, z: number, h: number): void {
    if (this.lod) return;
    for (const s of [-0.12, 0.12]) this.bar(Surface.Rust, PAINT.rust, [x + s, y, z], [x + s, y + h, z], 0.012);
    for (let i = 0.12; i < h; i += 0.2) this.bar(Surface.Rust, PAINT.rust, [x - 0.12, y + i, z], [x + 0.12, y + i, z], 0.008);
  }

  /** Filled sack slumped on the ground. */
  sack(x: number, y: number, z: number, ry = 0, color = 0xa8946a, s = 1): void {
    const g = new THREE.SphereGeometry(1, this.lod ? 7 : 14, this.lod ? 4 : 8);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const [a, b, c] = [p.getX(i), p.getY(i), p.getZ(i)];
      const e = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), 0.62);
      const n = 1 + 0.12 * (noise3(a * 2 + x * 9, b * 2, c * 2 + z * 9) - 0.5);
      p.setXYZ(i, e(a) * 0.17 * n * s, (e(b) * 0.055 + 0.052) * n * s, e(c) * 0.1 * n * s);
    }
    g.computeVertexNormals();
    this.add(g.rotateY(ry).translate(x, y, z), Surface.Canvas, color);
  }

  /** Plastic or steel water tank on short legs. */
  waterTank(x: number, y: number, z: number, r = 0.24, h = 0.5, color: number = 0x3a3c3b): void {
    this.cyl(Surface.Paint, color, r, r, h, x, y + 0.1 + h / 2, z, { seg: 22, wear: 0.2 });
    this.cyl(Surface.Paint, color, r * 0.35, r, 0.09, x, y + 0.145 + h, z, { seg: 22, wear: 0.2 });
    if (this.lod) return;
    this.cyl(Surface.Paint, color, r * 0.3, r * 0.3, 0.05, x, y + 0.2 + h, z, { seg: 14, wear: 0.2 });
    for (let i = 0; i < 4; i++) this.ring(Surface.Paint, color, r, 0.012, x, y + 0.15 + (h * i) / 4 + 0.03, z, { rx: Math.PI / 2, seg: 24, wear: 0.2 });
    for (const a of [0.8, 2.4, 3.9, 5.5]) this.box(Surface.Rust, PAINT.rust, 0.03, 0.12, 0.03, x + Math.cos(a) * r * 0.75, y + 0.05, z + Math.sin(a) * r * 0.75);
    this.pipe(Surface.Rust, PAINT.steel, [[x + r, y + 0.16, z], [x + r + 0.08, y + 0.15, z], [x + r + 0.09, y + 0.02, z]], 0.014);
  }

  /** Satellite dish on a stub mast. */
  dish(x: number, y: number, z: number, r: number, ry: number): void {
    this.cyl(Surface.Steel, PAINT.grey, 0.018, 0.022, 0.28, x, y + 0.14, z, { seg: 8, wear: 0.4 });
    this.at(x, y + 0.3, z, ry, () => {
      this.grid(Surface.Paint, PAINT.white, 18, 5, (u, v, o) => {
        const a = u * Math.PI * 2;
        const q = v * r;
        o[0] = Math.cos(a) * q;
        o[1] = -Math.sin(a) * q;
        o[2] = 0.05 + (q * q) / (r * 2.4);
      }, { both: true, wear: 0.4 });
      this.bar(Surface.Steel, PAINT.grey, [0, -r * 0.7, 0.18 * r], [0, 0, r * 0.95], 0.007);
      this.box(Surface.Paint, PAINT.grey, 0.03, 0.03, 0.05, 0, 0, r * 0.95);
    }, -0.6);
  }

  antenna(x: number, y: number, z: number, h: number): void {
    this.cyl(Surface.Steel, PAINT.grey, 0.006, 0.014, h, x, y + h / 2, z, { seg: 6 });
    if (this.lod) return;
    for (let i = 0; i < 4; i++) {
      const yy = y + h * (0.62 + 0.1 * i);
      const w = 0.17 - i * 0.03;
      this.bar(Surface.Steel, PAINT.grey, [x - w, yy, z], [x + w, yy, z], 0.005);
    }
  }

  /** Lamp over a door, facing +z. */
  wallLamp(x: number, y: number, z: number): void {
    if (this.lod) return;
    this.bar(Surface.Steel, PAINT.dark, [x, y, z], [x, y + 0.02, z + 0.1], 0.008);
    this.cyl(Surface.Paint, PAINT.oliveDark, 0.02, 0.055, 0.045, x, y + 0.005, z + 0.11, { seg: 12 });
    this.ball(Surface.Lamp, 0xffd9a0, 0.024, x, y - 0.018, z + 0.11, { seg: 8 });
  }

  /** Corrugated sheet roof: w along x, d along z, falling by `drop` toward +z. */
  sheetRoof(x: number, y: number, z: number, w: number, d: number, drop: number, color: number = PAINT.sheet, wear = 0.3): void {
    const n = Math.round(w / 0.09);
    const f = (dy: number) => (u: number, v: number, o: number[]): void => {
      const X = (u - 0.5) * w;
      o[0] = x + X;
      o[1] = y - v * drop + (this.lod ? 0 : 0.014 * Math.sin(u * n * Math.PI * 2)) + dy + 0.02 * (noise3(X * 1.7 + x, v * 2, z) - 0.5);
      o[2] = z + (v - 0.5) * d;
    };
    const steps = this.lod ? 8 : n * 6;
    // (u runs along x and v toward the viewer, so the first side faces down.)
    this.grid(Surface.Sheet, color, steps, 3, f(0), { both: true, wear });
  }

  /** Row of leaves scattered on a ball: a bush or a tree crown. */
  leaves(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, count: number, size: number, color: number): void {
    const n = this.lod ? Math.round(count / 6) : count;
    const s = this.lod ? size * 2.3 : size;
    const pos: number[] = [];
    const nor: number[] = [];
    const wear: number[] = [];
    const idx: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const q = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const th = this.rnd() * Math.PI * 2;
      const yy = this.rnd() * 1.7 - 0.7;
      const rr = Math.sqrt(Math.max(0, 1 - yy * yy));
      const deep = Math.pow(this.rnd(), 0.45);
      q.set(Math.cos(th) * rr, yy, Math.sin(th) * rr);
      const p = [cx + q.x * rx * deep, cy + q.y * ry * deep, cz + q.z * rz * deep];
      a.set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5).normalize();
      b.copy(a).cross(q).normalize();
      a.addScaledVector(q, 0.7).normalize();
      const L = s * (0.7 + 0.7 * this.rnd());
      const W = L * 0.42;
      const nx = q.x * 0.8;
      const ny = q.y * 0.6 + 0.45;
      const nz = q.z * 0.8;
      const nl = Math.hypot(nx, ny, nz);
      const k = pos.length / 3;
      for (const [u, v] of [[0, 0], [0.5, 1], [1, 0], [0.5, -1]]) {
        pos.push(p[0] + a.x * L * u + b.x * W * v, p[1] + a.y * L * u + b.y * W * v, p[2] + a.z * L * u + b.z * W * v);
        nor.push(nx / nl, ny / nl, nz / nl);
        wear.push(1 - deep);
      }
      idx.push(k, k + 1, k + 2, k, k + 2, k + 3, k, k + 2, k + 1, k, k + 3, k + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    this.add(g, Surface.Leaf, color, new Float32Array(wear));
  }

  done(): Geo {
    const g = mergeGeometries(this.parts, false);
    if (!g) throw new Error('parts do not match');
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return g;
  }
}
