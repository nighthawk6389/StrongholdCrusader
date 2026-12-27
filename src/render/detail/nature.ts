import * as THREE from 'three';
import { Kit } from './kit';
import { noise3 } from './sdf';
import { Surface as S } from './surfaces';

export const ACACIAS = 2;
export const PALMS = 2;
export const BOULDERS = 3;
export const RUINS = 3;
export const GRASSES = 3;
export const RUBBLES = 2;

/** One curved, tapering blade, seen from both sides. */
function blade(pos: number[], nor: number[], idx: number[], x: number, z: number, a: number, h: number, bend: number, w: number, steps: number): void {
  const [dx, dz] = [Math.cos(a), Math.sin(a)];
  const base = pos.length / 3;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = h * (t - 0.35 * bend * t * t);
    const o = h * bend * t * t;
    const half = i === steps ? 0 : (w / 2) * (1 - t * 0.55);
    for (const s of i === steps ? [0] : [-1, 1]) {
      pos.push(x + dx * o - dz * half * s, y, z + dz * o + dx * half * s);
      // Mostly upward normals: clumps then shade like the ground they stand on.
      nor.push(-dx * 0.35, 0.94, -dz * 0.35);
    }
  }
  for (let i = 0; i < steps; i++) {
    const b = base + i * 2;
    const tri = i === steps - 1 ? [[b, b + 1, b + 2]] : [[b, b + 1, b + 3], [b, b + 3, b + 2]];
    for (const [p, q, r] of tri) idx.push(p, q, r, p, r, q);
  }
}

function blades(k: Kit, color: number, f: (pos: number[], nor: number[], idx: number[]) => void): void {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  f(pos, nor, idx);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  k.add(g, S.Leaf, color, 0.05);
}

/** A tuft of grass, about half a unit across. */
export function buildGrass(variant: number, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 90 + variant * 5);
  const n = lod ? 16 : 54;
  const tall = [0.2, 0.28, 0.15][variant];
  [0x5c6b2c, 0x6f7434, 0x4c6128].forEach((c, j) =>
    blades(k, c, (p, q, r) => {
      for (let i = j; i < n; i += 3) {
        const a = k.rnd() * Math.PI * 2;
        const d = 0.24 * Math.sqrt(k.rnd());
        blade(p, q, r, Math.cos(a) * d, Math.sin(a) * d, a + k.vary(-0.9, 0.9), tall * k.vary(0.6, 1.25), k.vary(0.2, 0.75), lod ? 0.05 : 0.021, lod ? 1 : 3);
      }
    }),
  );
  return k.done();
}

/**
 * One tile of growth as high as somebody crouching or more: wild grass (0) or standing corn in rows (1). The
 * blades lean out over the edges, so tiles next to each other run together.
 */
/** `lod` 2: a few broad blades, for far off on a phone. */
export function buildBrush(kind: 0 | 1, lod: 0 | 1 | 2): THREE.BufferGeometry {
  const k = new Kit(lod ? 1 : 0, 150 + kind * 9);
  const n = [114, 27, 9][lod];
  const colors = kind ? [0x8f8440, 0x7b7d38, 0xa3924c] : [0x7d7a3c, 0x958748, 0x686b32];
  colors.forEach((c, j) =>
    blades(k, c, (p, q, r) => {
      for (let i = j; i < n; i += 3) {
        const u = (i + 0.5) / n;
        const row = kind ? Math.floor(i / (n / 3)) : 0;
        const x = kind ? (row - 1) * 0.33 + k.vary(-0.07, 0.07) : ((u * 7.13) % 1) - 0.5 + k.vary(-0.12, 0.12);
        const z = kind ? ((u * 3) % 1) - 0.5 : ((u * 3.77) % 1) - 0.5 + k.vary(-0.12, 0.12);
        const h = kind ? k.vary(0.78, 0.98) : k.vary(0.5, 1.02);
        blade(p, q, r, x, z, k.rnd() * Math.PI * 2, h, k.vary(0.12, kind ? 0.32 : 0.6), [0.03, 0.085, 0.19][lod], lod ? 1 : 2);
      }
    }),
  );
  // Ears of corn, or seed heads.
  if (!lod) {
    for (let i = 0; i < (kind ? 18 : 7); i++) {
      const [x, z, h] = [kind ? ((i % 3) - 1) * 0.33 + k.vary(-0.06, 0.06) : k.vary(-0.45, 0.45), k.vary(-0.48, 0.48), k.vary(0.82, 1.02)];
      const [dx, dz] = [k.vary(-0.1, 0.1), k.vary(-0.1, 0.1)];
      k.bar(S.Leaf, 0x9a8b4c, [x, 0, z], [x + dx, h, z + dz], 0.007, { seg: 4 });
      k.bar(S.Bark, kind ? 0xb99a4e : 0xa08a58, [x + dx, h - 0.02, z + dz], [x + dx * 1.5, h + 0.13, z + dz * 1.5], kind ? 0.02 : 0.013, { seg: 5 });
    }
  }
  return k.done();
}

/** Reeds with a few brown heads, standing in the shallows. */
export function buildReeds(lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 120);
  const n = lod ? 14 : 34;
  [0x5f6f33, 0x7d7a40, 0x4e6430].forEach((c, j) =>
    blades(k, c, (p, q, r) => {
      for (let i = j; i < n; i += 3) {
        const a = k.rnd() * Math.PI * 2;
        const d = 0.2 * Math.sqrt(k.rnd());
        blade(p, q, r, Math.cos(a) * d, Math.sin(a) * d, a + k.vary(-0.8, 0.8), k.vary(0.45, 0.85), k.vary(0.05, 0.35), lod ? 0.045 : 0.026, lod ? 2 : 4);
      }
    }),
  );
  for (let i = 0; i < 5; i++) {
    const [x, z, h] = [k.vary(-0.15, 0.15), k.vary(-0.15, 0.15), k.vary(0.6, 0.85)];
    if (!lod) k.bar(S.Leaf, 0x84803f, [x, 0, z], [x * 1.3, h, z * 1.3], 0.006);
    k.bar(S.Bark, 0x5b3a1e, [x * 1.3, h - 0.02, z * 1.3], [x * 1.35, h + 0.11, z * 1.35], lod ? 0.02 : 0.016);
  }
  return k.done();
}

/** Umbrella acacia, about 1.6 tall like the plain one. */
export function buildAcacia(variant: number, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 40 + variant * 7);
  const bark = 0x6b5440;
  const lean = k.vary(-0.12, 0.12);
  const fork: [number, number, number] = [lean, 0.55 + 0.1 * variant, k.vary(-0.08, 0.08)];
  k.limb(S.Bark, bark, [[0, -0.12, 0, 0.13], [0.01, 0.05, 0, 0.088], [lean * 0.5, 0.3, fork[2] * 0.5, 0.07], [...fork, 0.066]], { seg: 12 });
  if (!lod) for (let i = 0; i < 4; i++) {
    const a = i * 1.57 + variant;
    k.limb(S.Bark, bark, [[0, 0.07, 0, 0.05], [Math.cos(a) * 0.1, 0.01, Math.sin(a) * 0.1, 0.032], [Math.cos(a) * 0.2, -0.05, Math.sin(a) * 0.2, 0.014]], { seg: 8 });
  }
  const n = 6 + variant;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + k.vary(-0.3, 0.3);
    const r = i === 0 ? 0.12 : k.vary(0.42, 0.72);
    const y = 1.36 + k.vary(-0.08, 0.1) - r * 0.1;
    const cx = fork[0] + Math.cos(a) * r;
    const cz = fork[2] + Math.sin(a) * r;
    const mid: [number, number, number] = [fork[0] + Math.cos(a) * r * 0.42, 0.62 + (y - 0.62) * 0.62, fork[2] + Math.sin(a) * r * 0.42];
    k.limb(S.Bark, bark, [[fork[0], fork[1] - 0.05, fork[2], 0.05], [...mid, 0.03], [cx, y - 0.06, cz, 0.013]], { seg: 8 });
    if (!lod) for (let j = 0; j < 4; j++) {
      const b = a + k.vary(-1.3, 1.3);
      const q = k.vary(0.16, 0.3);
      k.bar(S.Bark, bark, [mid[0] + (cx - mid[0]) * 0.5, mid[1] + (y - mid[1]) * 0.55, mid[2] + (cz - mid[2]) * 0.5], [cx + Math.cos(b) * q, y + k.vary(-0.02, 0.05), cz + Math.sin(b) * q], 0.008);
    }
    // Flat pads of tiny leaves.
    k.leaves(cx, y, cz, k.vary(0.34, 0.44), 0.11, k.vary(0.34, 0.44), 420, 0.062, [0x66762f, 0x5d6d2c, 0x707d38][i % 3]);
  }
  k.leaves(fork[0], 1.42, fork[2], 0.5, 0.13, 0.5, 420, 0.062, 0x6b7a33);
  return k.done();
}

/** Thorny desert bush, about 0.6 across. */
export function buildBush(lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 77);
  for (const [x, y, z, r] of [[0, 0.14, 0, 0.24], [0.17, 0.1, 0.08, 0.16], [-0.14, 0.1, 0.12, 0.17], [0.03, 0.09, -0.18, 0.15]]) k.leaves(x, y, z, r, r * 0.95, r, 150, 0.05, 0x7c7a44);
  return k.done();
}

/** Date palm, crown at about 1.85. */
export function buildPalm(variant: number, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 60 + variant * 11);
  const bend = 0.16 + variant * 0.1;
  const top: [number, number, number] = [bend, 1.8, bend * 0.3];
  const at = (t: number): [number, number, number] => [bend * t * t, 1.8 * t, bend * 0.3 * t * t];
  // Trunk ringed with old leaf stubs.
  k.grid(S.Bark, 0x75593d, 20, 70, (u, v, o) => {
    const [x, y, z] = at(v);
    const a = u * Math.PI * 2;
    const ring = (v * 26 + 0.5 * Math.round(Math.sin(a * 4) * 0.4)) % 1;
    const r = (0.1 - 0.035 * v + 0.05 * Math.exp(-v * 14)) * (0.9 + (lod ? 0.1 : 0.2 * ring)) + 0.006 * Math.sin(a * 7);
    o[0] = x + Math.sin(a) * r;
    o[1] = y - 0.06;
    o[2] = z + Math.cos(a) * r;
    o[4] = 0.7 + 0.45 * ring;
  });
  k.ball(S.Bark, 0x8a6a45, 0.1, top[0], top[1] - 0.02, top[2], { sy: 1.3 });
  const fronds = lod ? 17 : 24;
  for (let f = 0; f < fronds; f++) {
    const a = f * 2.4 + variant;
    const age = f / fronds;
    // Young ones stand up in the middle, old ones hang.
    const up = 1.15 - 1.75 * age + k.vary(-0.1, 0.1);
    const L = k.vary(0.82, 1.02);
    const spine = (t: number): [number, number, number, number] => {
      const e = up - t * (1.25 + 0.4 * age);
      const h = Math.sin((up + e) / 2) * L * t;
      const w = Math.cos((up + e) / 2) * L * t;
      return [top[0] + Math.cos(a) * w, top[1] + 0.04 + h, top[2] + Math.sin(a) * w, e];
    };
    const dry = age > 0.86;
    const color = dry ? 0x8f7a48 : [0x567033, 0x4d682d, 0x607a3a][f % 3];
    if (!lod) k.pipe(S.Leaf, dry ? 0x9a8450 : 0x7d8a4a, [0, 0.33, 0.66, 1].map((t) => spine(t).slice(0, 3) as unknown as [number, number, number]), 0.007, { seg: 4 });
    const pairs = lod ? 9 : 26;
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    const sx = -Math.sin(a);
    const sz = Math.cos(a);
    for (let i = 0; i < pairs; i++) {
      const t = 0.1 + 0.9 * ((i + 0.5) / pairs);
      const [x, y, z, e] = spine(t);
      const dx = Math.cos(a) * Math.cos(e);
      const dy = Math.sin(e);
      const dz = Math.sin(a) * Math.cos(e);
      if (lod) {
        // A toothed edge: from a distance it reads as a feathered frond.
        const [x1, y1, z1] = spine(Math.min(1, t + 0.9 / pairs));
        const l = 0.24 * Math.sin(Math.min(1, t * 1.1 + 0.16) * Math.PI * 0.88) * (0.85 + 0.3 * k.rnd());
        for (const s of [-1, 1]) {
          const b = pos.length / 3;
          pos.push(x, y, z, x1, y1, z1, x1 + (sx * s + dx * 0.7) * l, y1 + (dy * 0.7 - 0.12) * l, z1 + (sz * s + dz * 0.7) * l);
          const [nx, nz] = [-Math.cos(a) * Math.sin(e) * 0.7 + sx * s * 0.25, -Math.sin(a) * Math.sin(e) * 0.7 + sz * s * 0.25];
          const nl = Math.hypot(nx, 0.8, nz);
          for (let q = 0; q < 3; q++) nor.push(nx / nl, 0.8 / nl, nz / nl);
          idx.push(b, b + 1, b + 2, b, b + 2, b + 1);
        }
        continue;
      }
      const l = 0.28 * Math.sin(Math.min(1, t * 1.15 + 0.12) * Math.PI * 0.9) * (0.9 + 0.2 * k.rnd());
      const w = 0.0145;
      for (const s of [-1, 1]) {
        // Each leaflet slants forward, out and slightly up, then droops.
        const ox = sx * s * 0.8 + dx * 0.6;
        const oy = dy * 0.6 + 0.25;
        const oz = sz * s * 0.8 + dz * 0.6;
        const b = pos.length / 3;
        const m = [x + ox * l * 0.55, y + oy * l * 0.55, z + oz * l * 0.55];
        const tip = [x + ox * l, y + oy * l * 0.55 - l * 0.12, z + oz * l];
        pos.push(x - dx * w * 0.5, y - dy * w * 0.5, z - dz * w * 0.5, x + dx * w * 0.5, y + dy * w * 0.5, z + dz * w * 0.5, m[0] - dx * w, m[1] - dy * w, m[2] - dz * w, m[0] + dx * w, m[1] + dy * w, m[2] + dz * w, tip[0], tip[1], tip[2]);
        const nx = -Math.cos(a) * Math.sin(e) * 0.7;
        const nz = -Math.sin(a) * Math.sin(e) * 0.7;
        const nl = Math.hypot(nx, 0.8, nz);
        for (let q = 0; q < 5; q++) nor.push(nx / nl, 0.8 / nl, nz / nl);
        for (const [p, q, r] of [[0, 1, 3], [0, 3, 2], [2, 3, 4]]) idx.push(b + p, b + q, b + r, b + p, b + r, b + q);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    k.add(g, S.Leaf, color, 0.05);
  }
  // Date clusters.
  if (!lod) for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + variant;
    const c = [top[0] + Math.cos(a) * 0.17, top[1] - 0.12, top[2] + Math.sin(a) * 0.17];
    k.pipe(S.Leaf, 0xa8843a, [[top[0], top[1] + 0.03, top[2]], [top[0] + Math.cos(a) * 0.13, top[1] + 0.02, top[2] + Math.sin(a) * 0.13], c as unknown as [number, number, number]], 0.007, { seg: 4 });
    for (let j = 0; j < 26; j++) k.ball(S.Skin, 0x9c5a24, 0.014, c[0] + k.vary(-0.045, 0.045), c[1] + k.vary(-0.1, 0.02), c[2] + k.vary(-0.045, 0.045), { seg: 5 });
  }
  return k.done();
}

/** Weathered boulder, radius about 0.7, flat underneath: ledges, broken corners, rounded where sand scours it. */
export function buildBoulder(variant: number, lod: 0 | 1): THREE.BufferGeometry {
  const g0 = new THREE.IcosahedronGeometry(1, lod ? 2 : 9);
  const p = g0.getAttribute('position');
  const map = new Map<string, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  const s = variant * 13.1 + 5;
  const planes = Array.from({ length: 9 }, (_, i) => {
    const v = new THREE.Vector3(noise3(i * 3.7 + s, 1.5, 0.5) - 0.5, (noise3(i * 3.7 + s, 4.5, 0.5) - 0.5) * 0.9, noise3(i * 3.7 + s, 7.5, 0.5) - 0.5).normalize();
    return { v, d: 0.62 + 0.22 * noise3(i * 5.1 + s, 2.5, 3.5) };
  });
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    let k = map.get(key);
    if (k === undefined) {
      k = pos.length / 3;
      map.set(key, k);
      let r = 1;
      for (const { v, d } of planes) {
        const c = x * v.x + y * v.y + z * v.z;
        if (c > 0.05) {
          const q = d / c;
          // Soft minimum keeps the broken edges a little rounded.
          const h = Math.max(0, 0.06 - Math.abs(r - q)) / 0.06;
          r = Math.min(r, q) - h * h * 0.015;
        }
      }
      const big = noise3(x * 1.7 + s, y * 1.7, z * 1.7) - 0.5;
      const mid = noise3(x * 4.3, y * 4.3 + s, z * 4.3) - 0.5;
      // Harder and softer layers.
      const lay = noise3(1.5, y * 7 + s + big * 2, 0.5);
      r *= 0.92 + big * 0.22 + (lod ? 0 : mid * 0.07 + (noise3(x * 11, y * 11, z * 11 + s) - 0.5) * 0.03) + (lay - 0.5) * 0.09;
      r *= 0.92;
      pos.push(x * r, y < 0 ? y * r * 0.45 : y * r, z * r);
    }
    idx.push(k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const k = new Kit(lod);
  k.add(g, S.Rock, 0xffffff);
  return k.done();
}

/** One tile of a ruined building: a broken wall stump with fallen blocks and bent rebar. Unit tall; scaled on site. */
export function buildRuin(variant: number, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 90 + variant * 5);
  const s = variant * 9.7;
  const top = (x: number): number => 0.55 + 0.5 * noise3(x * 2.6 + s, 1, 1) + 0.16 * (noise3(x * 11 + s, 2, 1) - 0.5) + (variant === 1 ? 0.25 * x : 0);
  const T = 0.11;
  for (const [z, f] of [[T, 1], [-T, -1]] as const) {
    k.grid(variant === 2 ? S.Plaster : S.Cast, variant === 2 ? 0xc2ad86 : 0xb8b2a4, 26, 12, (u, v, o) => {
      const x = (u - 0.5) * f;
      o[0] = x;
      o[1] = -0.1 + v * (top(x) + 0.1);
      o[2] = z + f * (v > 0.9 ? -0.02 : 0);
      o[3] = v > 0.85 ? 0.8 : 0;
    });
  }
  k.grid(S.Concrete, 0xa89f90, 26, 3, (u, v, o) => {
    o[0] = u - 0.5;
    o[1] = top(u - 0.5) + 0.03 * noise3(u * 18, v * 5, s);
    o[2] = (0.5 - v) * 2 * (T - 0.015);
    o[3] = 0.9;
  });
  for (const e of [-1, 1]) k.box(S.Concrete, 0xa89f90, 0.02, top(e * 0.5) + 0.05, T * 2, e * 0.495, top(e * 0.5) / 2 - 0.04, 0, { wear: 0.7 });
  for (let i = 0; i < 5; i++) {
    const x = -0.4 + i * 0.2;
    k.pipe(S.Rust, 0x6e3f24, [[x, top(x) - 0.1, 0], [x + 0.01, top(x) + 0.12, 0.01], [x + k.vary(-0.12, 0.12), top(x) + k.vary(0.18, 0.32), k.vary(-0.1, 0.1)]], 0.008);
  }
  for (let i = 0; i < 15; i++) {
    const w = k.vary(0.05, 0.24) * (i < 4 ? 1.3 : 0.7);
    k.box(i % 4 === 3 ? S.Block : S.Concrete, 0xa89f90, w, w * k.vary(0.4, 0.8), w * k.vary(0.6, 1), k.vary(-0.42, 0.42), w * 0.18, k.vary(0.16, 0.42) * (i % 3 ? 1 : -1), { rx: k.vary(-0.5, 0.5), ry: k.vary(0, 3), rz: k.vary(-0.5, 0.5), wear: 0.6, r: 0.012 });
  }
  return k.done();
}

/** What's left of a building: a low heap about two units across. */
export function buildRubble(variant: number, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 150 + variant * 7, 0.16);
  const h = (x: number, z: number): number => Math.max(0, 0.34 * (1 - Math.hypot(x, z) / 1.05)) * (0.7 + 0.6 * noise3(x * 2.3 + variant * 5, 1, z * 2.3));
  k.grid(S.Dirt, 0x9b8a6d, 28, 28, (u, v, o) => {
    const a = u * Math.PI * 2;
    const r = (1 - v) * 1.06;
    o[0] = Math.sin(a) * r;
    o[2] = Math.cos(a) * r;
    o[1] = h(o[0], o[2]) - 0.05 + 0.05 * (noise3(o[0] * 7, 3, o[2] * 7) - 0.5);
  });
  for (let i = 0; i < 40; i++) {
    const a = k.vary(0, Math.PI * 2);
    const d = Math.sqrt(k.rnd()) * (i < 8 ? 0.6 : 1.1);
    const [x, z] = [Math.cos(a) * d, Math.sin(a) * d];
    const w = i < 8 ? k.vary(0.35, 0.6) : k.vary(0.07, 0.22);
    const slab = i % 3 !== 2;
    k.box(slab ? S.Concrete : S.Block, slab ? 0xb0a692 : 0xa3957c, w, slab ? w * k.vary(0.16, 0.3) : w * 0.6, w * k.vary(0.5, 0.9), x, h(x, z) + w * 0.08, z, { rx: k.vary(-0.5, 0.5), ry: k.vary(0, 3), rz: k.vary(-0.5, 0.5), wear: 0.7, r: 0.014 });
  }
  for (let i = 0; i < 9; i++) {
    const a = k.vary(0, 6.28);
    const d = k.vary(0.1, 0.8);
    const [x, z] = [Math.cos(a) * d, Math.sin(a) * d];
    const y = h(x, z);
    k.pipe(S.Rust, 0x6e3f24, [[x, y - 0.05, z], [x + 0.04, y + 0.16, z], [x + k.vary(-0.25, 0.25), y + k.vary(0.22, 0.42), z + k.vary(-0.25, 0.25)]], 0.011);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + variant;
    k.beam(S.Wood, 0x7a5f40, [Math.cos(a) * 0.2, 0.2, Math.sin(a) * 0.2], [Math.cos(a + 0.5) * 1.0, 0.06 + 0.1 * i, Math.sin(a + 0.5) * 1.0], 0.06);
  }
  k.at(0.35, 0.3, -0.25 + variant * 0.4, 0.8 + variant, () => {
    k.grid(S.Sheet, 0x8d897d, 20, 2, (u, v, o) => {
      o[0] = (u - 0.5) * 0.8;
      o[1] = 0.02 * Math.sin(u * 50) + 0.12 * Math.sin(u * 2.6);
      o[2] = (0.5 - v) * 0.5;
    }, { both: true, wear: 0.7 });
  }, 0.25, 0.2);
  return k.done();
}
