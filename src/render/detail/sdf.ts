import * as THREE from 'three';

/**
 * Sculpting with distance fields. A shape is a function giving the distance to its surface (negative
 * inside); shapes blend into each other like clay (`smin`), can be bumped with noise for folds and
 * creases, and `sculpt` turns the result into a smooth mesh. This is how the close-up models get
 * organic forms (cloth, faces, sandbags) without any model files.
 */
export type Sdf = (x: number, y: number, z: number) => number;

/** Smooth union: blends the two surfaces over roughly `k` units. */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Approximate distance to an ellipsoid centred at (cx, cy, cz). */
export function ellipsoid(x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): number {
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  const pz = (z - cz) / rz;
  const k0 = Math.sqrt(px * px + py * py + pz * pz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const qx = px / rx;
  const qy = py / ry;
  const qz = pz / rz;
  return (k0 * (k0 - 1)) / Math.sqrt(qx * qx + qy * qy + qz * qz);
}

/** Capsule from a to b whose radius goes from ra to rb. */
export function limb(
  x: number,
  y: number,
  z: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  ra: number,
  rb: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const px = x - ax;
  const py = y - ay;
  const pz = z - az;
  const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - (ra + (rb - ra) * t);
}

/** Box with half sizes (hx, hy, hz) and rounded edges of radius r. */
export function roundBox(x: number, y: number, z: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r: number): number {
  const qx = Math.abs(x - cx) - hx + r;
  const qy = Math.abs(y - cy) - hy + r;
  const qz = Math.abs(z - cz) - hz + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 3D value noise, 0..1. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number): number => a + (b - a) * t;
  return l(
    l(l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux), l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux), uy),
    l(l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux), l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux), uy),
    uz,
  );
}

/** Creased noise, 0..1: soft valleys with rounded ridges, like folds in cloth. */
export function crease(x: number, y: number, z: number): number {
  const n = 1 - Math.abs(2 * noise3(x, y, z) - 1);
  return n * n;
}

const BLOCK = 4;

/**
 * Mesh the zero surface of a distance field inside `min`..`max` with naive surface nets: one vertex per
 * grid cell the surface passes through, pulled exactly onto the surface, with normals from the field.
 */
export function sculpt(f: Sdf, min: readonly number[], max: readonly number[], cell: number): THREE.BufferGeometry {
  const nx = Math.ceil((max[0] - min[0]) / cell) + 1;
  const ny = Math.ceil((max[1] - min[1]) / cell) + 1;
  const nz = Math.ceil((max[2] - min[2]) / cell) + 1;
  const field = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, k: number): number => (k * ny + j) * nx + i;
  // Only sample finely where the surface can be: skip blocks that are clearly inside or outside.
  const reach = cell * BLOCK * 0.9 * 1.7;
  for (let bk = 0; bk < nz; bk += BLOCK) {
    for (let bj = 0; bj < ny; bj += BLOCK) {
      for (let bi = 0; bi < nx; bi += BLOCK) {
        const h = (BLOCK - 1) / 2;
        const c = f(min[0] + (bi + h) * cell, min[1] + (bj + h) * cell, min[2] + (bk + h) * cell);
        const far = Math.abs(c) > reach;
        const ke = Math.min(nz, bk + BLOCK);
        const je = Math.min(ny, bj + BLOCK);
        const ie = Math.min(nx, bi + BLOCK);
        for (let k = bk; k < ke; k++) {
          for (let j = bj; j < je; j++) {
            for (let i = bi; i < ie; i++) {
              field[at(i, j, k)] = far ? c : f(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
            }
          }
        }
      }
    }
  }

  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  const vert = new Int32Array(nx * ny * nz).fill(-1);
  const e = cell * 0.5;
  const g = [0, 0, 0];
  const grad = (x: number, y: number, z: number): void => {
    g[0] = f(x + e, y, z) - f(x - e, y, z);
    g[1] = f(x, y + e, z) - f(x, y - e, z);
    g[2] = f(x, y, z + e) - f(x, y, z - e);
    const l = Math.hypot(g[0], g[1], g[2]) || 1;
    g[0] /= l;
    g[1] /= l;
    g[2] /= l;
  };
  const corner = new Float64Array(8);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          corner[c] = field[at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))];
          if (corner[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (let a = 0; a < 8; a++) {
          for (let axis = 0; axis < 3; axis++) {
            const b = a | (1 << axis);
            if (b === a || (((mask >> a) ^ (mask >> b)) & 1) === 0) continue;
            const t = corner[a] / (corner[a] - corner[b]);
            sx += (a & 1) + (axis === 0 ? t : 0);
            sy += ((a >> 1) & 1) + (axis === 1 ? t : 0);
            sz += ((a >> 2) & 1) + (axis === 2 ? t : 0);
            n++;
          }
        }
        let x = min[0] + (i + sx / n) * cell;
        let y = min[1] + (j + sy / n) * cell;
        let z = min[2] + (k + sz / n) * cell;
        grad(x, y, z);
        const d = Math.max(-cell * 0.5, Math.min(cell * 0.5, f(x, y, z)));
        x -= g[0] * d;
        y -= g[1] * d;
        z -= g[2] * d;
        grad(x, y, z);
        vert[at(i, j, k)] = pos.length / 3;
        pos.push(x, y, z);
        nor.push(g[0], g[1], g[2]);
      }
    }
  }
  // One quad across every grid edge the surface crosses.
  const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c);
    else index.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const s = field[at(i, j, k)] < 0;
        if (s !== field[at(i + 1, j, k)] < 0) quad(vert[at(i, j - 1, k - 1)], vert[at(i, j, k - 1)], vert[at(i, j, k)], vert[at(i, j - 1, k)], !s);
        if (s !== field[at(i, j + 1, k)] < 0) quad(vert[at(i - 1, j, k - 1)], vert[at(i - 1, j, k)], vert[at(i, j, k)], vert[at(i, j, k - 1)], !s);
        if (s !== field[at(i, j, k + 1)] < 0) quad(vert[at(i - 1, j - 1, k)], vert[at(i, j - 1, k)], vert[at(i, j, k)], vert[at(i - 1, j, k)], !s);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(index);
  return geo;
}

/** A box with softly rounded edges (108 triangles), indexed, with smooth normals. */
export function softBox(w: number, h: number, d: number, r: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3);
  geo.deleteAttribute('uv');
  geo.clearGroups();
  const p = geo.getAttribute('position');
  const n = geo.getAttribute('normal');
  const half = [w / 2, h / 2, d / 2];
  const rr = Math.min(r, half[0] * 0.98, half[1] * 0.98, half[2] * 0.98);
  const v = [0, 0, 0];
  const o = [0, 0, 0];
  for (let i = 0; i < p.count; i++) {
    v[0] = p.getX(i);
    v[1] = p.getY(i);
    v[2] = p.getZ(i);
    for (let a = 0; a < 3; a++) {
      const s = Math.sign(v[a]);
      const outer = Math.abs(v[a]) > 0.4;
      v[a] = s * (half[a] - rr);
      o[a] = outer ? s : 0;
    }
    const l = Math.hypot(o[0], o[1], o[2]) || 1;
    p.setXYZ(i, v[0] + (o[0] / l) * rr, v[1] + (o[1] / l) * rr, v[2] + (o[2] / l) * rr);
    // Flat faces keep their own normal; only the rim points outward diagonally.
    n.setXYZ(i, o[0] / l, o[1] / l, o[2] / l);
  }
  return geo;
}
