import * as THREE from 'three';
import { Surface } from '../detail/surfaces';

/** Something that gives light: where it is, which way it shines (nowhere in particular: 0, 0, 0), its colour and reach. */
export interface Lamp {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  r: number;
  g: number;
  b: number;
  reach: number;
  /** 0 steady, 1 a fire. */
  fire: number;
}

/** A model that stands somewhere. */
export interface LampSource {
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

const WINDOW = [1.0, 0.5, 0.19] as const;
/** Panes and bulbs closer together than this count as one light. */
const JOIN = 0.8;

const cache = new WeakMap<THREE.BufferGeometry, Lamp[]>();

/** The lights in a detailed model: its lamps and its lit windows, found by what they are made of. */
export function lampsOf(g: THREE.BufferGeometry): Lamp[] {
  const hit = cache.get(g);
  if (hit) return hit;
  const mat = g.getAttribute('aMat');
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  const idx = g.index;
  interface Sum { x: number; y: number; z: number; nx: number; ny: number; nz: number; a: number; glass: boolean; fire: boolean; r: number; g: number; b: number }
  const sums: Sum[] = [];
  if (mat && idx && pos && col) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const n = new THREE.Vector3();
    const faces: { p: THREE.Vector3; n: THREE.Vector3; area: number; i: number; glass: boolean }[] = [];
    for (let t = 0; t < idx.count; t += 3) {
      const i = idx.getX(t);
      const kind = Math.round(mat.getX(i));
      const glass = kind === Surface.Glass;
      if (!(kind === Surface.Lamp || (glass && mat.getY(i) > 0.5))) continue;
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, idx.getX(t + 1));
      c.fromBufferAttribute(pos, idx.getX(t + 2));
      n.copy(b).sub(a).cross(c.clone().sub(a));
      const area = n.length() / 2;
      if (area < 1e-7) continue;
      n.divideScalar(area * 2);
      a.add(b).add(c).divideScalar(3);
      // A pane has two sides and thin edges: only the side that looks out gives light.
      if (glass && (area < 1e-3 || n.x * a.x + n.z * a.z <= 0)) continue;
      faces.push({ p: a.clone(), n: n.clone(), area, i, glass });
    }
    // Biggest first, so that small bits join them rather than the other way round.
    faces.sort((p, q) => q.area - p.area);
    for (const { p: at, n: way, area, i, glass } of faces) {
      let s = sums.find((q) => q.glass === glass && Math.hypot(q.x / q.a - at.x, q.y / q.a - at.y, q.z / q.a - at.z) < JOIN && (!glass || (q.nx * way.x + q.ny * way.y + q.nz * way.z) / q.a > 0.6));
      if (!s) sums.push((s = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, a: 0, glass, fire: !glass && mat.getY(i) > 0.5, r: col.getX(i), g: col.getY(i), b: col.getZ(i) }));
      s.x += at.x * area;
      s.y += at.y * area;
      s.z += at.z * area;
      s.nx += way.x * area;
      s.ny += way.y * area;
      s.nz += way.z * area;
      s.a += area;
    }
  }
  const out = sums.map((s): Lamp => {
    const at = { x: s.x / s.a, y: s.y / s.a, z: s.z / s.a };
    // (The flames stand above the coals.)
    if (s.fire) return { ...at, y: at.y + 0.32, nx: 0, ny: 0, nz: 0, r: 3.4, g: 1.25, b: 0.3, reach: 9, fire: 1 };
    if (!s.glass) return { ...at, nx: 0, ny: 0, nz: 0, r: s.r * 1.7, g: s.g * 1.35, b: s.b * 0.95, reach: 6.5, fire: 0 };
    const l = Math.hypot(s.nx, s.ny, s.nz) || 1;
    const [nx, ny, nz] = [s.nx / l, s.ny / l, s.nz / l];
    const k = 1.5 * Math.min(1.6, Math.sqrt(s.a / 0.12));
    // (A little out from the wall, or the wall would stand in its own light.)
    return { x: at.x + nx * 0.22, y: at.y, z: at.z + nz * 0.22, nx, ny, nz, r: WINDOW[0] * k, g: WINDOW[1] * k, b: WINDOW[2] * k, reach: 5.5, fire: 0 };
  });
  cache.set(g, out);
  return out;
}

const p = new THREE.Vector3();
const n = new THREE.Vector3();

/** The same lamps where the model stands. */
export function placeLamps(src: LampSource, out: Lamp[]): void {
  for (const l of lampsOf(src.geometry)) {
    p.set(l.x, l.y, l.z).applyMatrix4(src.matrix);
    n.set(l.nx, l.ny, l.nz);
    if (l.nx || l.ny || l.nz) n.transformDirection(src.matrix);
    out.push({ ...l, x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y, nz: n.z });
  }
}
