import * as THREE from 'three';
import type { StructureKind } from '../../sim/structures';
import { Kit, PAINT as P } from './kit';
import { noise3 } from './sdf';
import { Surface as S } from './surfaces';

/** The things on the map you can do something with (see sim/devices.ts), and their moving parts. */

const CABINET = 0x6f7a74;

/** A lump of rock about `r` across, standing on y = 0. */
function rock(k: Kit, r: number, x: number, y: number, z: number, seed: number, tall = 1): void {
  const g = new THREE.IcosahedronGeometry(1, k.lod ? 1 : 5);
  const p = g.getAttribute('position');
  const planes = Array.from({ length: 8 }, (_, i) => {
    const v = new THREE.Vector3(noise3(i * 3.7 + seed, 1.5, 0.5) - 0.5, noise3(i * 3.7 + seed, 4.5, 0.5) - 0.5, noise3(i * 3.7 + seed, 7.5, 0.5) - 0.5).normalize();
    return { v, d: 0.6 + 0.24 * noise3(i * 5.1 + seed, 2.5, 3.5) };
  });
  const map = new Map<string, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const [a, b, c] = [p.getX(i), p.getY(i), p.getZ(i)];
    const key = `${a.toFixed(3)},${b.toFixed(3)},${c.toFixed(3)}`;
    let n = map.get(key);
    if (n === undefined) {
      n = pos.length / 3;
      map.set(key, n);
      let q = 1;
      for (const { v, d } of planes) {
        const t = a * v.x + b * v.y + c * v.z;
        if (t > 0.05) q = Math.min(q, d / t);
      }
      q *= 0.94 + (noise3(a * 2 + seed, b * 2, c * 2) - 0.5) * 0.2 + (k.lod ? 0 : (noise3(a * 7, b * 7 + seed, c * 7) - 0.5) * 0.08);
      pos.push(a * q * r, Math.max(-0.12, b * q * r * tall), c * q * r);
    }
    idx.push(n);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  out.translate(x, y, z);
  k.add(out, S.Rock, 0xb58f6a);
}

/** Yellow warning plate with a black bolt. */
function boltSign(k: Kit, x: number, y: number, z: number, s: number): void {
  k.box(S.Paint, P.yellow, s, s, 0.006, x, y, z, { rz: Math.PI / 4, wear: 0.35, r: 0.004 });
  k.box(S.Paint, P.dark, s * 0.16, s * 0.5, 0.004, x + s * 0.05, y + s * 0.14, z + 0.004, { rz: -0.45 });
  k.box(S.Paint, P.dark, s * 0.16, s * 0.5, 0.004, x - s * 0.05, y - s * 0.14, z + 0.004, { rz: -0.45 });
}

export const deviceModels: Partial<Record<StructureKind, (k: Kit) => void>> = {
  /** Siren on a post with the alarm box at hand height. */
  alarm(k) {
    k.box(S.Concrete, P.concreteDark, 0.42, 0.2, 0.42, 0, 0.05, 0, { wear: 0.3, r: 0.02 });
    k.cyl(S.Paint, 0x7a7d76, 0.035, 0.045, 1.95, 0, 1.05, 0, { seg: 14, wear: 0.5 });
    k.box(S.Paint, 0xb02a1e, 0.24, 0.32, 0.13, 0, 0.78, 0.08, { wear: 0.35, r: 0.015 });
    k.box(S.Paint, 0x8a2018, 0.26, 0.03, 0.17, 0, 0.955, 0.09, { wear: 0.3 });
    k.box(S.Paint, P.white, 0.17, 0.1, 0.006, 0, 0.87, 0.148, { wear: 0.3 });
    k.box(S.Paint, P.dark, 0.12, 0.012, 0.004, 0, 0.885, 0.153);
    k.box(S.Paint, P.dark, 0.09, 0.012, 0.004, 0, 0.86, 0.153);
    // Pull handle.
    k.box(S.Paint, P.dark, 0.05, 0.1, 0.012, 0, 0.72, 0.15);
    k.bar(S.Steel, 0xc8c4b4, [-0.045, 0.69, 0.175], [0.045, 0.69, 0.175], 0.01);
    k.bar(S.Steel, 0xc8c4b4, [0, 0.69, 0.175], [0, 0.72, 0.15], 0.007);
    // Horns and a cage lamp on top.
    for (const s of [-1, 1]) {
      k.cyl(S.Paint, 0x9a978c, 0.13, 0.03, 0.22, s * 0.16, 1.82, 0, { rz: -s * Math.PI / 2, seg: 22, wear: 0.45 });
      k.ring(S.Paint, 0x9a978c, 0.13, 0.01, s * 0.27, 1.82, 0, { ry: Math.PI / 2, seg: 22, wear: 0.5 });
      k.cyl(S.Rubber, 0x15130f, 0.1, 0.1, 0.01, s * 0.25, 1.82, 0, { rz: Math.PI / 2, seg: 18 });
    }
    k.box(S.Paint, P.dark, 0.1, 0.12, 0.1, 0, 1.82, 0, { wear: 0.3 });
    k.cyl(S.Paint, P.dark, 0.06, 0.07, 0.05, 0, 2.03, 0, { seg: 16, wear: 0.3 });
    k.pipe(S.Rubber, 0x1c1b19, [[0.08, 0.96, 0.08], [0.07, 1.2, 0.05], [0.045, 1.5, 0.04], [0.03, 1.77, 0.03]], 0.011);
    k.pipe(S.Rubber, 0x1c1b19, [[-0.05, 0.62, 0.08], [-0.07, 0.4, 0.06], [-0.1, 0.16, 0.12], [-0.3, 0.02, 0.2]], 0.011);
  },

  /** Electrical cabinet: two doors (one ajar), a big switch, insulators and a hum you can almost hear. */
  breaker(k) {
    k.box(S.Concrete, P.concreteDark, 0.86, 0.2, 0.62, 0, 0.02, 0, { wear: 0.3, r: 0.02 });
    k.box(S.Paint, CABINET, 0.74, 0.86, 0.42, 0, 0.55, -0.02, { wear: 0.45, r: 0.015 });
    k.box(S.Paint, 0x5b645f, 0.82, 0.04, 0.52, 0, 1.0, 0.0, { wear: 0.4 });
    for (const s of [-1, 1]) {
      k.box(S.Paint, CABINET, 0.34, 0.76, 0.02, s * 0.18, 0.55, 0.195, { wear: 0.5 });
      for (let i = 0; i < 5; i++) k.box(S.Paint, 0x4f5853, 0.2, 0.014, 0.02, s * 0.18, 0.25 + i * 0.03, 0.208, { rx: 0.6 });
      for (const y of [0.32, 0.78]) k.cyl(S.Steel, P.steel, 0.012, 0.012, 0.06, s * 0.352, y, 0.205, { seg: 8 });
      k.cyl(S.Plaster, 0xd8d2c0, 0.03, 0.045, 0.1, s * 0.2, 1.06, -0.08, { seg: 14 });
      k.ring(S.Plaster, 0xd8d2c0, 0.045, 0.012, s * 0.2, 1.05, -0.08, { rx: Math.PI / 2, seg: 14 });
      k.pipe(S.Rubber, 0x1a1917, [[s * 0.2, 1.1, -0.08], [s * 0.24, 1.22, -0.2], [s * 0.34, 1.12, -0.36], [s * 0.4, 0.4, -0.42], [s * 0.42, 0.02, -0.44]], 0.014);
    }
    boltSign(k, -0.18, 0.7, 0.21, 0.15);
    for (let i = 0; i < 3; i++) k.cyl(S.Lamp, i === 1 ? 0xffb050 : 0x7fe08a, 0.014, 0.014, 0.01, 0.1 + i * 0.06, 0.84, 0.208, { rx: Math.PI / 2, seg: 10 });
    k.box(S.Paint, P.dark, 0.13, 0.2, 0.02, 0.17, 0.62, 0.21, { wear: 0.3 });
  },

  /** Telephone junction: green street box beside a pole with cross-arms. */
  junction(k) {
    k.box(S.Concrete, P.concreteDark, 0.6, 0.14, 0.42, 0.08, 0.02, 0.05, { wear: 0.3 });
    k.box(S.Paint, 0x5d7a62, 0.5, 0.68, 0.3, 0.08, 0.42, 0.05, { wear: 0.5, r: 0.018 });
    k.box(S.Paint, 0x4b6350, 0.55, 0.05, 0.36, 0.08, 0.78, 0.05, { wear: 0.5 });
    k.box(S.Paint, 0x5d7a62, 0.44, 0.58, 0.014, 0.08, 0.42, 0.205, { wear: 0.55 });
    k.box(S.Steel, P.steel, 0.02, 0.07, 0.02, 0.24, 0.44, 0.216);
    k.box(S.Paint, P.white, 0.14, 0.09, 0.004, 0.02, 0.58, 0.214, { wear: 0.4 });
    k.pipe(S.Paint, P.dark, [[-0.02, 0.56, 0.218], [0.0, 0.6, 0.218], [0.04, 0.6, 0.218], [0.06, 0.56, 0.218]], 0.007);
    // Pole.
    k.cyl(S.Bark, 0x7a624a, 0.05, 0.065, 2.7, -0.34, 1.32, -0.12, { seg: 14 });
    for (const y of [2.35, 2.52]) {
      k.beam(S.Wood, P.woodDark, [-0.34, y, -0.42], [-0.34, y, 0.18], 0.05, { wear: 0.4 });
      for (const z of [-0.38, -0.24, 0, 0.14]) {
        k.cyl(S.Plaster, 0xcfd6c8, 0.016, 0.022, 0.05, -0.34, y + 0.05, z, { seg: 10 });
      }
    }
    k.pipe(S.Rubber, 0x1a1917, [[-0.3, 2.45, -0.1], [-0.28, 1.6, -0.06], [-0.26, 0.9, -0.04], [-0.17, 0.5, 0.02]], 0.012);
    for (const [z, d] of [[-0.38, 1], [0.14, 1], [-0.24, -1], [0, -1]] as const) k.pipe(S.Rubber, 0x1a1917, [[-0.34, 2.42, z], [-0.34 + d * 1.2, 2.2, z * 1.2], [-0.34 + d * 2.6, 2.02, z * 1.4], [-0.34 + d * 4, 2.1, z * 1.5]], 0.006);
  },

  /** Fuel drums on a tray. */
  drums(k) {
    k.box(S.Dirt, 0x3b3128, 0.96, 0.03, 0.96, 0, 0, 0);
    k.pallet(-0.2, 0.02, -0.2, 0.05, 0.6, 0.6);
    const red = 0xa8301e;
    for (const [x, z, y, c] of [[-0.35, -0.35, 0.12, red], [-0.04, -0.36, 0.12, red], [-0.36, -0.04, 0.12, 0x9a4a22], [-0.04, -0.05, 0.12, red], [0.31, 0.02, 0.01, red], [0.24, 0.33, 0.01, 0x9a4a22]] as const) k.drum(x, y, z, c, { wear: 0.5 });
    k.drum(-0.24, 0.01, 0.32, red, { lying: 0.35, wear: 0.65 });
    // Flame sign on a stake, hand pump.
    k.bar(S.Steel, P.steel, [0.42, 0, -0.4], [0.42, 0.72, -0.4], 0.012);
    k.box(S.Paint, P.yellow, 0.19, 0.19, 0.008, 0.42, 0.68, -0.388, { rz: Math.PI / 4, wear: 0.4 });
    k.box(S.Paint, 0xa8301e, 0.05, 0.1, 0.006, 0.42, 0.68, -0.382, { rz: 0.2 });
    k.box(S.Paint, 0xa8301e, 0.04, 0.07, 0.006, 0.4, 0.665, -0.381, { rz: 0.7 });
    k.cyl(S.Steel, P.steel, 0.016, 0.016, 0.24, -0.05, 0.66, -0.05, { seg: 10 });
    k.bar(S.Steel, P.steel, [-0.05, 0.76, -0.05], [0.08, 0.72, -0.05], 0.01);
  },

  /** Prison cage, 2 x 2: bars, a sheet roof, bunks; the door is a part of its own on the south side. */
  cell(k) {
    k.pad(1.92, 1.92, 0.08, S.Concrete, P.concreteDark);
    const [h, r] = [1.42, 0.9];
    for (const x of [-r, r]) for (const z of [-r, r]) k.beam(S.Paint, P.steel, [x, 0.06, z], [x, h, z], 0.07, { wear: 0.6 });
    k.sides((side) => {
      for (const y of [0.13, 0.78, h - 0.03]) if (side || y > 1) k.beam(S.Paint, P.steel, [-r, y, r], [r, y, r], 0.045, { wear: 0.6 });
      for (let i = 1; i < 12; i++) {
        const x = -r + (i * 2 * r) / 12;
        // (Leave the doorway open.)
        if (side === 0 && x > -0.34 && x < 0.34) continue;
        k.bar(S.Steel, 0x4e4a42, [x, 0.1, r], [x, h, r], 0.014, { wear: 0.6 });
      }
      if (side === 0) {
        for (const s of [-1, 1]) {
          k.beam(S.Paint, P.steel, [s * 0.36, 0.06, r], [s * 0.36, h, r], 0.05, { wear: 0.6 });
          for (const y of [0.13, 0.78]) k.beam(S.Paint, P.steel, [s * 0.36, y, r], [s * r, y, r], 0.045, { wear: 0.6 });
        }
      }
    });
    k.sheetRoof(0, h + 0.05, 0, 2.02, 2.02, 0.12, 0x7d7a70, 0.7);
    for (const s of [-1, 1]) {
      k.box(S.Wood, P.woodDark, 0.42, 0.04, 1.3, s * 0.6, 0.34, -0.12, { wear: 0.5 });
      k.box(S.Canvas, 0x8b8468, 0.4, 0.06, 1.24, s * 0.6, 0.39, -0.12);
      k.box(S.Canvas, 0x6a6650, 0.32, 0.07, 0.2, s * 0.6, 0.45, -0.62);
      for (const z of [-0.72, 0.48]) k.box(S.Steel, P.steel, 0.4, 0.3, 0.03, s * 0.6, 0.18, z, { wear: 0.6 });
    }
    k.cyl(S.Sheet, P.sheet, 0.1, 0.08, 0.16, 0, 0.16, -0.7, { seg: 16, wear: 0.5 });
    k.box(S.Paint, P.white, 0.34, 0.16, 0.012, 0.63, 1.12, 0.93, { wear: 0.5 });
    k.box(S.Paint, 0xa8301e, 0.26, 0.03, 0.006, 0.63, 1.15, 0.938);
    k.box(S.Paint, P.dark, 0.2, 0.02, 0.006, 0.63, 1.09, 0.938);
  },

  /** Way into a tunnel: a concrete collar with a rusty lid leaning open and a ladder down. */
  hatch(k) {
    k.box(S.Lamp, 0x030302, 0.64, 0.02, 0.64, 0, 0.1, 0);
    k.sides(() => k.box(S.Cast, P.concrete, 0.86, 0.15, 0.13, 0, 0.05, 0.365, { r: 0.02, wear: 0.4 }));
    for (const s of [-1, 1]) k.bar(S.Rust, 0x7a4a2c, [s * 0.14, -0.05, -0.27], [s * 0.14, 0.34, -0.29], 0.014);
    for (const y of [0.06, 0.17, 0.28]) k.bar(S.Rust, 0x7a4a2c, [-0.14, y, -0.28], [0.14, y, -0.28], 0.011);
    k.at(0, 0.12, -0.34, 0, () => {
      k.box(S.Rust, 0x6c4630, 0.66, 0.035, 0.64, 0, 0, 0.3, { wear: 0.6 });
      for (const s of [-1, 0, 1]) k.box(S.Rust, 0x5b3a28, 0.035, 0.03, 0.6, s * 0.24, 0.03, 0.3, { wear: 0.6 });
      k.bar(S.Steel, P.steel, [-0.08, 0.06, 0.52], [0.08, 0.06, 0.52], 0.012);
    }, -1.95);
    for (let i = 0; i < 6; i++) k.ball(S.Rock, 0xb09070, k.vary(0.03, 0.07), k.vary(-0.5, 0.5), 0.02, 0.48 + k.vary(-0.04, 0.03), { seg: 7 });
  },

  /** Air defence radar, 3 x 3: a trailer on jacks with its cabin; the dish turns on its own. */
  radar(k) {
    k.yard(2.92, 2.92, 0xa88a60);
    k.box(S.Paint, P.dark, 1.3, 0.12, 2.3, 0, 0.42, 0, { wear: 0.5 });
    for (const x of [-0.6, 0.6]) {
      k.tyre(x, 0, 0.35, 0.2, Math.PI / 2);
      k.tyre(x, 0, -0.1, 0.2, Math.PI / 2);
      for (const z of [-1.05, 1.05]) {
        k.beam(S.Paint, P.steel, [x, 0.42, z], [x * 1.75, 0.38, z * 1.12], 0.08, { wear: 0.5 });
        k.cyl(S.Steel, P.steel, 0.03, 0.03, 0.4, x * 1.75, 0.2, z * 1.12, { seg: 12 });
        k.box(S.Paint, P.steel, 0.24, 0.04, 0.24, x * 1.75, 0.03, z * 1.12, { wear: 0.5 });
      }
    }
    // Cabin with cooling grilles, a door and steps.
    k.box(S.Paint, P.olive, 1.26, 0.92, 1.2, 0, 0.94, -0.52, { wear: 0.4, r: 0.02 });
    k.box(S.Paint, P.oliveDark, 1.32, 0.05, 1.26, 0, 1.42, -0.52, { wear: 0.4 });
    k.badge(0.35, 1.1, 0.086, 0.34, 0.2);
    k.door(-0.32, 0.5, 0.08, 0.42, 0.78, 'steel', P.oliveDark);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 7; i++) k.box(S.Paint, P.oliveDark, 0.02, 0.03, 0.7, s * 0.636, 0.72 + i * 0.07, -0.52, { rz: s * 0.6 });
      k.box(S.Paint, P.sand, 0.2, 0.32, 0.3, s * 0.74, 0.78, -0.85, { wear: 0.5 });
    }
    // Deck, pedestal and generator set up front.
    k.box(S.Steel, 0x6c6c66, 1.26, 0.03, 1.0, 0, 0.49, 0.6, { wear: 0.5 });
    k.cyl(S.Paint, P.olive, 0.26, 0.34, 0.7, 0, 0.84, 0.62, { seg: 26, wear: 0.45 });
    k.cyl(S.Paint, P.dark, 0.3, 0.3, 0.08, 0, 1.22, 0.62, { seg: 26, wear: 0.4 });
    k.pipe(S.Rubber, 0x1a1917, [[0.2, 0.6, 0.62], [0.4, 0.52, 0.5], [0.42, 0.56, 0.12], [0.36, 0.7, 0.09]], 0.026);
    k.at(1.12, 0.03, 0.55, 0, () => {
      k.box(S.Paint, 0x8a8b52, 0.42, 0.36, 0.7, 0, 0.24, 0, { wear: 0.5 });
      for (let i = 0; i < 5; i++) k.box(S.Paint, P.dark, 0.3, 0.018, 0.02, 0, 0.14 + i * 0.045, 0.355, { rx: 0.6 });
      k.pipe(S.Rust, P.rust, [[0.1, 0.4, -0.2], [0.1, 0.62, -0.2], [0.16, 0.7, -0.2]], 0.024);
      k.pipe(S.Rubber, 0x1a1917, [[-0.2, 0.2, 0.1], [-0.4, 0.04, 0.1], [-0.55, 0.3, 0.1]], 0.02);
    });
    k.antenna(-0.5, 1.45, -1.0, 1.3);
    k.bags(-1.1, 0.03, -0.4, 1.7, 3, Math.PI / 2);
    k.ammo(-1.05, 0.03, 1.0, 0.4);
  },

  /** A pinnacle with charges strapped round its foot and a red flag. */
  charges(k) {
    rock(k, 0.62, 0.02, 0.5, -0.04, 3.3, 1.7);
    rock(k, 0.4, -0.3, 0.12, 0.26, 8.1);
    rock(k, 0.34, 0.34, 0.1, 0.24, 14.7);
    k.at(0, 0.52, 0.5, 0, () => {
      for (const [x, y] of [[-0.16, 0], [0, 0.03], [0.16, -0.01]] as const) {
        k.box(S.Canvas, 0x9c8a4e, 0.13, 0.2, 0.09, x, y, 0, { wear: 0.3 });
        k.box(S.Paint, P.dark, 0.14, 0.025, 0.095, x, y, 0);
      }
      k.box(S.Paint, P.dark, 0.09, 0.06, 0.03, 0, 0.05, 0.06, { wear: 0.3 });
      k.box(S.Lamp, 0xff4a36, 0.02, 0.02, 0.008, 0.02, 0.06, 0.078, { r: 0.002 });
    }, -0.25);
    k.pipe(S.Rubber, 0xb03020, [[0.02, 0.55, 0.58], [0.16, 0.3, 0.6], [0.3, 0.06, 0.62], [0.6, 0.03, 0.55], [0.9, 0.03, 0.62]], 0.01);
    k.bar(S.Wood, P.woodDark, [0.42, 0, 0.5], [0.44, 0.95, 0.5], 0.012);
    k.box(S.Cloth, 0xb8281c, 0.24, 0.15, 0.008, 0.56, 0.86, 0.5, { rz: -0.12 });
  },

  /** One tile of a rock fall. */
  rubble(k) {
    rock(k, 0.52, 0.08, 0.22, 0.04, 21.3, 1.1);
    rock(k, 0.36, -0.34, 0.12, -0.24, 5.9);
    rock(k, 0.3, 0.3, 0.08, -0.36, 40.2);
    rock(k, 0.26, -0.26, 0.08, 0.34, 31.6);
    for (let i = 0; i < 9; i++) k.ball(S.Rock, 0xb09070, k.vary(0.05, 0.13), k.vary(-0.55, 0.55), 0.04, k.vary(-0.55, 0.55), { seg: 7, sy: 0.8 });
  },

  /** Camera mast; the head turns on its own. */
  camera(k) {
    k.box(S.Concrete, P.concreteDark, 0.4, 0.18, 0.4, 0, 0.05, 0, { wear: 0.3, r: 0.02 });
    k.cyl(S.Paint, 0x7d817a, 0.03, 0.045, 2.25, 0, 1.2, 0, { seg: 14, wear: 0.45 });
    k.box(S.Paint, P.white, 0.15, 0.22, 0.09, 0, 0.95, 0.07, { wear: 0.4 });
    k.box(S.Lamp, 0x6fe07f, 0.016, 0.016, 0.006, 0.04, 1.02, 0.117, { r: 0.001 });
    k.pipe(S.Rubber, 0x1c1b19, [[0.02, 1.06, 0.07], [0.04, 1.6, 0.045], [0.035, 2.2, 0.03]], 0.009);
    k.cyl(S.Paint, P.dark, 0.05, 0.05, 0.05, 0, 2.33, 0, { seg: 14, wear: 0.3 });
  },
};

/** Moving parts, each with its origin where it turns. */
export const deviceParts: Record<string, (k: Kit) => void> = {
  /** Half of a gatehouse's sliding steel gate, shut, on the +x side: ribbed plates and a warning band. */
  gateLeaf(k) {
    k.box(S.Paint, P.oliveDark, 0.74, 1.5, 0.06, 0.375, 0.79, 0, { wear: 0.6, r: 0.01 });
    for (const f of [-1, 1]) {
      for (const x of [0.06, 0.28, 0.5, 0.7]) k.box(S.Paint, P.oliveDark, 0.05, 1.48, 0.04, x, 0.79, f * 0.045, { wear: 0.65 });
      for (const y of [0.12, 0.62, 1.46]) k.box(S.Paint, P.oliveDark, 0.72, 0.055, 0.045, 0.375, y, f * 0.045, { wear: 0.65 });
      for (let i = 0; i < 6; i++) k.box(S.Paint, i % 2 ? P.dark : P.yellow, 0.118, 0.12, 0.01, 0.075 + i * 0.12, 1.12, f * 0.068, { wear: 0.6, r: 0.002 });
    }
  },

  /** Hinged on its left edge, which is at x = 0; closed it runs along +x. */
  cageDoor(k) {
    const [w, h] = [0.68, 1.26];
    for (const x of [0.02, w - 0.02]) k.beam(S.Paint, P.steel, [x, 0, 0], [x, h, 0], 0.04, { wear: 0.6 });
    for (const y of [0.02, 0.64, h - 0.02]) k.beam(S.Paint, P.steel, [0, y, 0], [w, y, 0], 0.04, { wear: 0.6 });
    for (let i = 1; i < 6; i++) k.bar(S.Steel, 0x4e4a42, [(i * w) / 6, 0, 0], [(i * w) / 6, h, 0], 0.014, { wear: 0.6 });
    k.box(S.Paint, P.dark, 0.13, 0.17, 0.07, w - 0.08, 0.64, 0, { wear: 0.5 });
    k.box(S.Paint, P.yellow, 0.06, 0.07, 0.035, w - 0.06, 0.52, 0.05, { wear: 0.5 });
    k.ring(S.Steel, 0x9a9a94, 0.022, 0.006, w - 0.06, 0.57, 0.05, { seg: 12 });
  },

  /** Curved mesh reflector on its frame, looking along +z. */
  radarDish(k) {
    k.cyl(S.Paint, P.dark, 0.16, 0.2, 0.14, 0, 0.07, 0, { seg: 22, wear: 0.4 });
    k.beam(S.Paint, P.steel, [0, 0.1, 0], [0, 0.62, -0.12], 0.1, { wear: 0.5 });
    const curve = (u: number): [number, number] => [(u - 0.5) * 2.3, 0.34 * (2 * (u - 0.5)) ** 2 - 0.16];
    k.at(0, 0.72, 0, 0, () => {
      k.grid(S.Paint, 0xb9b8ab, 24, 5, (u, v, o) => {
        const [x, z] = curve(u);
        o[0] = x;
        o[1] = (v - 0.5) * 0.86;
        o[2] = z + 0.1 * (2 * (v - 0.5)) ** 2;
        o[3] = 0.35;
      }, { both: true });
      for (let i = 0; i <= 8; i++) {
        const [x, z] = curve(i / 8);
        k.bar(S.Steel, P.steel, [x, -0.44, z + 0.08], [x, 0, z - 0.02], 0.012);
        k.bar(S.Steel, P.steel, [x, 0, z - 0.02], [x, 0.44, z + 0.08], 0.012);
      }
      for (const y of [-0.44, 0.44]) for (let i = 0; i < 8; i++) {
        const [[a, b], [c, d]] = [curve(i / 8), curve((i + 1) / 8)];
        k.bar(S.Paint, P.steel, [a, y, b + 0.1], [c, y, d + 0.1], 0.016);
      }
      // Feed horn on its arms.
      for (const s of [-1, 1]) k.bar(S.Steel, P.steel, [s * 0.35, -0.36, -0.02], [s * 0.04, -0.06, 0.74], 0.014);
      k.bar(S.Steel, P.steel, [0, 0.4, -0.04], [0, 0.0, 0.74], 0.014);
      k.box(S.Paint, P.dark, 0.12, 0.12, 0.16, 0, -0.02, 0.76, { wear: 0.3 });
      k.box(S.TeamPaint, 0xffffff, 0.5, 0.2, 0.014, 0, 0, -0.19, { wear: 0.4 });
    }, -0.12);
  },

  /** Looks along +z. */
  cameraHead(k) {
    k.box(S.Paint, P.white, 0.11, 0.11, 0.3, 0, 0.06, 0.03, { wear: 0.35, r: 0.014 });
    k.box(S.Paint, 0xb8b4a8, 0.15, 0.014, 0.4, 0, 0.13, 0.06, { wear: 0.35 });
    k.cyl(S.Paint, P.dark, 0.045, 0.045, 0.05, 0, 0.055, 0.19, { rx: Math.PI / 2, seg: 16 });
    k.cyl(S.Glass, 0x182838, 0.034, 0.034, 0.012, 0, 0.055, 0.218, { rx: Math.PI / 2, seg: 16 });
    k.box(S.Lamp, 0xff3a2a, 0.018, 0.018, 0.006, 0.038, 0.095, 0.184, { r: 0.002 });
    k.cyl(S.Paint, P.dark, 0.03, 0.03, 0.08, 0, -0.02, 0, { seg: 12 });
  },
};
export const DEVICE_PARTS = Object.keys(deviceParts);

export function buildDevicePart(name: string, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, name.length * 13, 0.1);
  deviceParts[name](k);
  return k.done();
}
