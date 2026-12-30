import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { softBox } from './sdf';

/**
 * Crisp shapes for kit that is sewn, moulded or milled: curved panels, stuffed pouches, webbing that follows
 * the body, and parts cut to an outline. Far fewer triangles than sculpting, and sharp where it should be.
 */
type Geo = THREE.BufferGeometry;
export type P3 = readonly [number, number, number];

/** A smooth curve through pairs of (place, value), looked up from a table. */
export function curve(...at: [number, number][]): (t: number) => number {
  const N = 96;
  const lo = at[0][0];
  const hi = at[at.length - 1][0];
  const v = new Float64Array(N + 2);
  for (let k = 0, i = 0; k <= N + 1; k++) {
    const t = lo + ((hi - lo) * Math.min(k, N)) / N;
    while (i < at.length - 2 && t > at[i + 1][0]) i++;
    const [a, b] = [at[i], at[i + 1]];
    const f = (t - a[0]) / (b[0] - a[0]);
    v[k] = a[1] + (b[1] - a[1]) * f * f * (3 - 2 * f);
  }
  return (t) => {
    const k = Math.min(N, Math.max(0, ((t - lo) / (hi - lo)) * N));
    const i = Math.floor(k);
    return v[i] + (v[i + 1] - v[i]) * (k - i);
  };
}

/** Build from points, normals and triangles, turning every triangle to the side its corners' normals point. */
export function surface(pos: number[], nor: number[] | null, index: number[]): Geo {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  if (!nor) {
    g.computeVertexNormals();
    return g;
  }
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  const p = pos;
  const ix = index;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
    const [ux, uy, uz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const [vx, vy, vz] = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const dot = (uy * vz - uz * vy) * (nor[a] + nor[b] + nor[c]) + (uz * vx - ux * vz) * (nor[a + 1] + nor[b + 1] + nor[c + 1]) + (ux * vy - uy * vx) * (nor[a + 2] + nor[b + 2] + nor[c + 2]);
    if (dot < 0) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  }
  g.setIndex(ix);
  return g;
}

/** Two triangles for every cell of a grid of points, `w` to a row. */
function grid(w: number, h: number, from = 0): number[] {
  const out: number[] = [];
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const a = from + j * w + i;
      out.push(a, a + 1, a + w + 1, a, a + w + 1, a + w);
    }
  }
  return out;
}

/** A stuffed bag, `n` cells to a side. `p`: 2 = a ball, 4 = a cushion, 8 = nearly a box. */
export function puffy(w: number, h: number, d: number, p: number, n: number): Geo {
  if (n < 2) return softBox(w * 0.95, h * 0.95, d * 0.95, 0.001);
  const g = new THREE.BoxGeometry(2, 2, 2, n, n, n);
  g.deleteAttribute('uv');
  g.clearGroups();
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const s = [w / 2, h / 2, d / 2];
  const v = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    v[0] = pos.getX(i);
    v[1] = pos.getY(i);
    v[2] = pos.getZ(i);
    let sum = 0;
    for (let a = 0; a < 3; a++) {
      // (More cells where it curves: towards the edges.)
      v[a] = Math.sign(v[a]) * Math.abs(v[a]) ** 0.55;
      sum += Math.abs(v[a]) ** p;
    }
    const k = sum ** (-1 / p);
    const m = v.map((c, a) => (Math.sign(c) * (Math.abs(c) * k) ** (p - 1)) / s[a]);
    const l = Math.hypot(m[0], m[1], m[2]) || 1;
    pos.setXYZ(i, v[0] * k * s[0], v[1] * k * s[1], v[2] * k * s[2]);
    nor.setXYZ(i, m[0] / l, m[1] / l, m[2] / l);
  }
  return g;
}

/**
 * A sewn or moulded panel lying on a curved surface: `half(v)` its half width from bottom (v = 0) to top, `z` where
 * the surface is, `d` how thick (below zero: it lies on his back), `puff` how far the middle bulges out.
 */
export function panel(half: (v: number) => number, y0: number, y1: number, z: (x: number, y: number) => number, d: number, nx: number, ny: number, o: { r?: number; puff?: number; x?: number } = {}): Geo {
  const { r = 0.006, puff = 0, x: cx = 0 } = o;
  const edge = (n: number, size: number): [number, number][] => {
    // Along one side: the foot of the wall, the turned edge, then across.
    const k = Math.min(0.45, r / size);
    const out: [number, number][] = [[-1, 0], [-1 + k * 0.3, 0.62]];
    for (let i = 0; i <= n; i++) out.push([-1 + k + ((2 - 2 * k) * i) / n, 1]);
    out.push([1 - k * 0.3, 0.62], [1, 0]);
    return out;
  };
  const us = edge(nx, half(0.5));
  const vs = edge(ny, (y1 - y0) / 2);
  const pos: number[] = [];
  for (const [v, hv] of vs) {
    const y = y0 + (y1 - y0) * (v * 0.5 + 0.5);
    for (const [u, hu] of us) {
      const x = cx + u * half(v * 0.5 + 0.5);
      const lift = Math.min(hu, hv);
      pos.push(x, y, z(x, y) + d * lift + Math.sign(d) * puff * lift * (1 - u * u) * (1 - v * v));
    }
  }
  const ix = grid(us.length, vs.length);
  if (d < 0) for (let t = 0; t < ix.length; t += 3) [ix[t + 1], ix[t + 2]] = [ix[t + 2], ix[t + 1]];
  return surface(pos, null, ix);
}

/** Webbing along a path (t = 0..1), lying on whatever `out` points away from, its edges turned down. */
export function strap(n: number, at: (t: number) => P3, out: (t: number) => P3, w: number | ((t: number) => number), thick: number, loop = false): Geo {
  const pos: number[] = [];
  const nor: number[] = [];
  const d = new THREE.Vector3();
  const o = new THREE.Vector3();
  const s = new THREE.Vector3();
  const e = 0.5 / n;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = at(t);
    const [a, b] = loop ? [at((t - e + 1) % 1), at((t + e) % 1)] : [at(Math.max(0, t - e)), at(Math.min(1, t + e))];
    d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    o.set(...out(t));
    o.addScaledVector(d, -o.dot(d)).normalize();
    s.crossVectors(d, o);
    const hw = (typeof w === 'number' ? w : w(t)) / 2;
    const c = Math.min(thick * 0.8, hw * 0.4);
    for (const [k, lift, ns, no] of [[-hw, 0, -0.95, 0.3], [c - hw, 1, -0.5, 0.86], [hw - c, 1, 0.5, 0.86], [hw, 0, 0.95, 0.3]]) {
      pos.push(p[0] + s.x * k + o.x * thick * lift, p[1] + s.y * k + o.y * thick * lift, p[2] + s.z * k + o.z * thick * lift);
      nor.push(s.x * ns + o.x * no, s.y * ns + o.y * no, s.z * ns + o.z * no);
    }
  }
  return surface(pos, nor, grid(4, n + 1));
}

/** Something cut to an outline seen from his left side (z, y), `w` wide. */
export function cutout(points: readonly (readonly [number, number])[], w: number, bevel: number, x = 0): Geo {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const b = Math.min(bevel, w * 0.45);
  const g = new THREE.ExtrudeGeometry(shape, { depth: w - 2 * b, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 1 });
  g.deleteAttribute('uv');
  g.clearGroups();
  g.translate(0, 0, -(w - 2 * b) / 2);
  g.rotateY(-Math.PI / 2);
  return mergeVertices(g, 1e-5).translate(x, 0, 0);
}

/**
 * Part of an egg shape (centre `c`, radii `r`), from the line `low(az)` up to the top: helmets, caps, hoods.
 * `az` is 0 in front and grows towards his left. `lip`: how far the edge is turned in.
 */
export function dome(c: P3, r: P3, low: (az: number) => number, na: number, ne: number, lip: number, bulge: (az: number, el: number) => number = () => 0): Geo {
  const pos: number[] = [];
  const nor: number[] = [];
  const at = (az: number, el: number, off: number, flip: number): void => {
    const [x, y, z] = eggPoint(c, r, az, el, off);
    const n = eggNormal(r, az, el);
    pos.push(x, y, z);
    nor.push(n[0] * flip, n[1] * flip - (flip < 0 ? 0.3 : 0), n[2] * flip);
  };
  for (let j = -2; j <= ne; j++) {
    for (let i = 0; i <= na; i++) {
      const az = (i / na) * Math.PI * 2;
      const e0 = low(az);
      if (j < 0) at(az, e0 + (j === -2 ? 0.3 : 0.02), -lip, -1);
      else {
        const el = e0 + (Math.PI / 2 - e0) * (j / ne);
        at(az, el, bulge(az, el), 1);
      }
    }
  }
  const w = na + 1;
  return surface(pos, nor, [...grid(w, 2), ...grid(w, ne + 1, w * 2)]);
}

export function eggPoint(c: P3, r: P3, az: number, el: number, off = 0): [number, number, number] {
  const ce = Math.cos(el);
  const n = eggNormal(r, az, el);
  return [c[0] + r[0] * ce * Math.sin(az) + n[0] * off, c[1] + r[1] * Math.sin(el) + n[1] * off, c[2] + r[2] * ce * Math.cos(az) + n[2] * off];
}

export function eggNormal(r: P3, az: number, el: number): [number, number, number] {
  const ce = Math.cos(el);
  const n: [number, number, number] = [(ce * Math.sin(az)) / r[0], Math.sin(el) / r[1], (ce * Math.cos(az)) / r[2]];
  const l = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}
