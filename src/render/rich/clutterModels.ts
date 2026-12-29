import type * as THREE from 'three';
import { Kit, PAINT } from '../detail/kit';
import { Surface } from '../detail/surfaces';

/** Fire in a drum or a ring of stones (a lamp with wear 1 counts as a fire). */
function embers(k: Kit, y: number, r: number): void {
  for (let i = 0; i < 7; i++) {
    const a = k.rnd() * Math.PI * 2;
    const d = Math.sqrt(k.rnd()) * r;
    k.ball(Surface.Lamp, [0xff6a1a, 0xff8a2a, 0xff4a10][i % 3], r * k.vary(0.2, 0.34), Math.cos(a) * d, y + k.vary(-0.01, 0.02), Math.sin(a) * d, { seg: 7, sy: 0.6, wear: 1 });
  }
}

function jerrycan(k: Kit, x: number, y: number, z: number, ry: number, color: number): void {
  k.at(x, y, z, ry, () => {
    k.box(Surface.Paint, color, 0.17, 0.225, 0.08, 0, 0.113, 0, { wear: 0.45, r: 0.018 });
    if (k.lod) return;
    for (const s of [-0.026, 0, 0.026]) k.box(Surface.Paint, color, 0.09, 0.014, 0.012, -0.01, 0.246, s, { wear: 0.6, r: 0.004 });
    k.cyl(Surface.Steel, PAINT.steel, 0.02, 0.02, 0.03, 0.066, 0.236, 0, { seg: 8, rz: -0.6 });
    for (const s of [-1, 1]) k.box(Surface.Paint, color, 0.012, 0.18, 0.004, 0, 0.115, s * 0.041, { rz: 0.62, wear: 0.6 }), k.box(Surface.Paint, color, 0.012, 0.18, 0.004, 0, 0.115, s * 0.041, { rz: -0.62, wear: 0.6 });
  });
}

/** Canvas thrown over a heap: w along x, d along z. */
function sheet(k: Kit, w: number, d: number, h: number, color: number): void {
  k.grid(Surface.Canvas, color, 22, 16, (u, v, o) => {
    const a = (u - 0.5) * 2;
    const b = (0.5 - v) * 2;
    const e = Math.max(Math.abs(a), Math.abs(b));
    const lump = 0.86 + 0.14 * Math.sin(a * 4.2 + 1) * Math.cos(b * 3.1);
    const fall = e < 0.72 ? 1 : Math.max(0, 1 - (e - 0.72) / 0.28);
    const fold = 0.025 * Math.sin(a * 19 + b * 17) * (1 - fall);
    o[0] = (a * w) / 2 * (0.9 + 0.1 * e) + fold;
    o[1] = h * lump * Math.sqrt(fall) + 0.004;
    o[2] = (b * d) / 2 * (0.9 + 0.1 * e) + fold;
  });
}

/**
 * Things that lie about in a camp. Each stands on y = 0 with its back to a wall at z = 0 and reaches out
 * toward +z (about half a unit deep), centred on x.
 */
export const CLUTTER: Record<string, (k: Kit) => void> = {
  crates: (k) => {
    k.crate(-0.3, 0, 0.27, 0.46, 0.36, 0.4, 0.06);
    k.crate(0.2, 0, 0.25, 0.4, 0.3, 0.36, -0.1, 0xa07c50);
    k.crate(-0.22, 0.36, 0.26, 0.36, 0.27, 0.32, 0.22, 0x87683f);
    k.crate(0.56, 0, 0.22, 0.26, 0.2, 0.26, 0.35);
    k.ammo(0.22, 0.3, 0.25, 0.4);
    k.ammo(0.6, 0.2, 0.22, 1.2);
  },
  ammo: (k) => {
    k.pallet(0, 0, 0.3, 0, 0.8, 0.5);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - (i === 2 ? 2 : 0); j++) k.box(Surface.Wood, i % 2 ? 0x59623f : 0x66704a, 0.24, 0.13, 0.42, -0.26 + i * 0.26, 0.135 + j * 0.135, 0.3 + k.vary(-0.02, 0.02), { r: 0.006, wear: 0.3 });
    if (!k.lod) for (let i = 0; i < 3; i++) k.box(Surface.Paint, PAINT.yellow, 0.16, 0.02, 0.003, -0.26 + i * 0.26, 0.14, 0.515, { wear: 0.5 });
    k.ammo(0.5, 0, 0.34, 0.7);
    k.ammo(0.55, 0, 0.16, 1.3, PAINT.oliveDark);
  },
  drums: (k) => {
    k.drum(-0.36, 0, 0.18, 0x3f5f70);
    k.drum(-0.04, 0, 0.17, PAINT.red, { wear: 0.7 });
    k.drum(-0.2, 0, 0.46, PAINT.olive);
    k.drum(0.4, 0, 0.34, PAINT.rust, { lying: 1.2, wear: 0.9 });
  },
  cans: (k) => {
    for (let i = 0; i < 4; i++) jerrycan(k, -0.42 + i * 0.13, 0, 0.15 + k.vary(0, 0.03), Math.PI / 2 + k.vary(-0.12, 0.12), i === 2 ? PAINT.red : PAINT.olive);
    jerrycan(k, 0.18, 0, 0.32, 0.5, PAINT.oliveDark);
    k.drum(0.44, 0, 0.18, PAINT.olive);
    k.pipe(Surface.Rubber, 0x1f1f1e, [[0.44, 0.46, 0.18], [0.36, 0.42, 0.34], [0.24, 0.06, 0.42], [0.02, 0.015, 0.4], [-0.14, 0.015, 0.34]], 0.014);
  },
  tyres: (k) => {
    for (let i = 0; i < 3; i++) k.tyre(-0.22 + k.vary(-0.02, 0.02), i * 0.1, 0.22 + k.vary(-0.02, 0.02), 0.19);
    k.at(0.2, 0, 0.12, 0, () => k.tyre(0, 0, 0, 0.19, 0), -0.24);
    k.tyre(0.36, 0, 0.36, 0.17);
    k.bar(Surface.Rust, PAINT.rust, [0.5, 0.01, 0.1], [0.62, 0.01, 0.5], 0.012);
  },
  pallets: (k) => {
    for (let i = 0; i < 4; i++) k.pallet(-0.16, i * 0.064, 0.3, k.vary(-0.08, 0.08));
    k.at(0.36, 0, 0.08, 0, () => k.pallet(0, 0, 0, 0, 0.6, 0.5), Math.PI / 2 - 0.22);
  },
  tarp: (k) => {
    k.at(0, 0, 0.32, 0, () => {
      sheet(k, 1.15, 0.72, 0.36, PAINT.canvas);
      if (k.lod) return;
      for (const x of [-0.3, 0.02, 0.33]) k.pipe(Surface.Cloth, 0xb9a77d, [[x, 0.02, -0.34], [x + 0.01, 0.33, -0.14], [x, 0.35, 0.12], [x + 0.01, 0.02, 0.36]], 0.008);
      for (const [x, z] of [[-0.5, 0.26], [0.5, 0.24], [0.48, -0.2]]) k.ball(Surface.Concrete, 0x8c8068, 0.06, x, 0.05, z, { seg: 7, sy: 0.7 });
    });
  },
  tarpBlue: (k) => {
    k.at(0, 0, 0.3, 0.1, () => {
      sheet(k, 0.9, 0.62, 0.42, 0x3d6076);
      k.tyre(0.05, 0.36, 0.02, 0.15);
    });
    k.sack(0.56, 0, 0.2, 0.4);
  },
  bags: (k) => {
    k.bags(0, 0, 0.42, 1.25, 4);
    k.bags(-0.58, 0, 0.2, 0.36, 3, Math.PI / 2);
    k.ammo(0.2, 0, 0.16, 0.2);
    k.box(Surface.Wood, PAINT.wood, 0.4, 0.03, 0.18, 0.1, 0.42, 0.42, { ry: 0.1 });
  },
  bench: (k) => {
    k.box(Surface.Wood, PAINT.wood, 0.9, 0.035, 0.24, 0, 0.24, 0.2);
    for (const s of [-0.36, 0.36]) k.box(Surface.Wood, PAINT.woodDark, 0.04, 0.24, 0.2, s, 0.12, 0.2);
    k.crate(0.66, 0, 0.26, 0.3, 0.26, 0.3, 0.2);
    k.cyl(Surface.Steel, PAINT.grey, 0.024, 0.024, 0.06, 0.66, 0.29, 0.24, { seg: 10 });
    k.box(Surface.Cloth, 0x5a6147, 0.26, 0.06, 0.16, -0.24, 0.29, 0.2, { ry: 0.3, r: 0.02 });
  },
  cabinet: (k) => {
    k.box(Surface.Concrete, PAINT.concreteDark, 0.62, 0.06, 0.34, 0, 0.03, 0.2);
    k.box(Surface.Paint, 0x6c7a72, 0.54, 0.62, 0.24, 0, 0.37, 0.19, { wear: 0.45, r: 0.012 });
    if (!k.lod) {
      k.box(Surface.Paint, 0x5e6b64, 0.24, 0.54, 0.012, -0.13, 0.37, 0.315, { wear: 0.5 });
      k.box(Surface.Paint, 0x5e6b64, 0.24, 0.54, 0.012, 0.13, 0.37, 0.315, { wear: 0.5 });
      k.box(Surface.Paint, PAINT.yellow, 0.09, 0.08, 0.004, -0.13, 0.5, 0.324, { wear: 0.3 });
      k.box(Surface.Lamp, 0xffb060, 0.02, 0.02, 0.01, 0.2, 0.62, 0.32);
      k.pipe(Surface.Rubber, 0x1c1c1c, [[0.2, 0.1, 0.3], [0.34, 0.02, 0.42], [0.62, 0.016, 0.36], [0.9, 0.016, 0.5]], 0.016);
      k.pipe(Surface.Rubber, 0x24221e, [[-0.18, 0.1, 0.3], [-0.3, 0.02, 0.46], [-0.66, 0.016, 0.3]], 0.014);
    }
    k.bar(Surface.Steel, PAINT.grey, [0.2, 0.68, 0.08], [0.2, 1.5, 0.05], 0.018);
  },
  spool: (k) => {
    k.at(-0.14, 0.27, 0.3, 0.25, () => {
      for (const s of [-1, 1]) k.cyl(Surface.Wood, PAINT.wood, 0.27, 0.27, 0.035, 0, 0, s * 0.15, { rx: Math.PI / 2, seg: 22 });
      k.cyl(Surface.Rubber, 0x25211d, 0.17, 0.17, 0.27, 0, 0, 0, { rx: Math.PI / 2, seg: 18 });
      if (!k.lod) for (let i = 0; i < 6; i++) k.ring(Surface.Rubber, 0x1b1a19, 0.175, 0.018, 0, 0, -0.11 + i * 0.044, { seg: 18 });
    });
    k.ring(Surface.Rubber, 0x2c2a26, 0.17, 0.02, 0.36, 0.02, 0.3, { rx: Math.PI / 2 });
    k.ring(Surface.Rubber, 0x2c2a26, 0.15, 0.02, 0.37, 0.05, 0.29, { rx: Math.PI / 2 });
  },
  bins: (k) => {
    k.cyl(Surface.Steel, 0x7c8280, 0.15, 0.13, 0.36, -0.2, 0.18, 0.2, { wear: 0.5 });
    k.cyl(Surface.Steel, 0x858b88, 0.16, 0.16, 0.025, -0.17, 0.375, 0.2, { wear: 0.5, rz: 0.12 });
    k.ball(Surface.Canvas, 0x2a2b2b, 0.17, 0.12, 0.12, 0.22, { sy: 0.8 });
    k.ball(Surface.Canvas, 0x343330, 0.14, 0.36, 0.1, 0.18, { sy: 0.8 });
    k.box(Surface.Wood, 0xa88c62, 0.24, 0.13, 0.2, 0.26, 0.065, 0.42, { ry: 0.5 });
    if (!k.lod) for (let i = 0; i < 5; i++) k.cyl(Surface.Rust, PAINT.rust, 0.022, 0.022, 0.05, k.vary(-0.4, 0.5), 0.024, k.vary(0.36, 0.6), { rx: Math.PI / 2, ry: k.rnd() * 3, seg: 8 });
  },
  planks: (k) => {
    for (let i = 0; i < 6; i++) k.beam(Surface.Wood, i % 2 ? PAINT.wood : 0xa88a5e, [-0.4 + i * 0.12, 0, 0.3 + k.vary(-0.03, 0.05)], [-0.36 + i * 0.12 + k.vary(-0.04, 0.04), 1.15 + k.vary(-0.16, 0.12), 0.05], 0.05);
    for (let i = 0; i < 4; i++) k.box(Surface.Wood, i % 2 ? PAINT.woodDark : PAINT.wood, 1.0 + k.vary(-0.1, 0.1), 0.045, 0.09, 0.05, 0.024 + (i > 2 ? 0.046 : 0), 0.4 + (i % 3) * 0.1, { ry: k.vary(-0.05, 0.05) });
  },
  rubble: (k) => {
    for (let i = 0; i < 9; i++) {
      const s = k.vary(0.07, 0.2);
      k.box(i % 3 ? Surface.Concrete : Surface.Block, i % 2 ? PAINT.concrete : PAINT.concreteDark, s * 1.5, s, s * 1.1, k.vary(-0.6, 0.6), s * 0.35, k.vary(0.1, 0.5), { ry: k.rnd() * 3, rx: k.vary(-0.4, 0.4), rz: k.vary(-0.4, 0.4), wear: 0.5 });
    }
    if (!k.lod) for (let i = 0; i < 3; i++) k.pipe(Surface.Rust, PAINT.rust, [[-0.2 + i * 0.2, 0.05, 0.2], [-0.15 + i * 0.2, 0.2, 0.26], [-0.05 + i * 0.2, 0.3, 0.34]], 0.008);
  },
  sign: (k) => {
    for (const s of [-0.22, 0.22]) k.bar(Surface.Steel, PAINT.grey, [s, 0, 0.1], [s, 0.86, 0.1], 0.016);
    k.box(Surface.Paint, PAINT.white, 0.62, 0.34, 0.016, 0, 0.72, 0.12, { wear: 0.5 });
    k.box(Surface.Paint, PAINT.red, 0.62, 0.09, 0.02, 0, 0.845, 0.12, { wear: 0.4 });
    if (!k.lod) for (const [y, w] of [[0.75, 0.46], [0.69, 0.38], [0.63, 0.42]]) k.box(Surface.Paint, 0x2d2c2a, w, 0.028, 0.004, 0, y, 0.13, { wear: 0.5 });
  },
  brazier: (k) => {
    k.at(0, 0, 0.3, 0, () => {
      k.cyl(Surface.Rust, 0x54331f, 0.15, 0.14, 0.42, 0, 0.23, 0, { seg: 18 });
      for (const y of [0.13, 0.42]) k.ring(Surface.Rust, 0x4a2c1b, 0.152, 0.01, 0, y, 0, { rx: Math.PI / 2 });
      if (!k.lod) for (let i = 0; i < 8; i++) k.box(Surface.Lamp, 0xff7a22, 0.035, 0.05, 0.012, Math.sin((i * Math.PI) / 4) * 0.146, 0.2, Math.cos((i * Math.PI) / 4) * 0.146, { ry: (i * Math.PI) / 4, wear: 1 });
      embers(k, 0.42, 0.12);
      for (let i = 0; i < 4; i++) k.bar(Surface.Wood, 0x2b1c12, [k.vary(-0.1, 0.1), 0.38, k.vary(-0.1, 0.1)], [k.vary(-0.12, 0.12), 0.58, k.vary(-0.12, 0.12)], 0.02);
    });
    k.crate(0.52, 0, 0.36, 0.28, 0.24, 0.28, 0.5);
    for (let i = 0; i < 4; i++) k.bar(Surface.Wood, i % 2 ? PAINT.woodDark : 0x7a5d3e, [-0.62, 0.035 + (i > 2 ? 0.06 : 0), 0.18 + (i % 3) * 0.075], [-0.26, 0.035 + (i > 2 ? 0.06 : 0), 0.16 + (i % 3) * 0.08], 0.034, { seg: 8 });
  },
  campfire: (k) => {
    for (let i = 0; i < 10; i++) k.ball(Surface.Concrete, i % 2 ? 0x7d705b : 0x91836a, k.vary(0.05, 0.075), Math.cos((i * Math.PI) / 5) * 0.27, 0.035, Math.sin((i * Math.PI) / 5) * 0.27, { seg: 7, sy: 0.8 });
    k.cyl(Surface.Dirt, 0x1d1814, 0.24, 0.25, 0.02, 0, 0.012, 0, { seg: 16 });
    embers(k, 0.05, 0.15);
    for (let i = 0; i < 5; i++) k.bar(Surface.Wood, 0x2f2015, [Math.cos(i * 1.26) * 0.2, 0.03, Math.sin(i * 1.26) * 0.2], [Math.cos(i * 1.26) * 0.02, 0.27, Math.sin(i * 1.26) * 0.02], 0.024, { seg: 7 });
    k.at(0.62, 0, 0.1, 1.4, () => k.bar(Surface.Wood, PAINT.woodDark, [-0.36, 0.08, 0], [0.36, 0.08, 0.02], 0.08, { seg: 12 }));
    k.at(-0.4, 0, 0.5, 0.75, () => k.bar(Surface.Wood, 0x74583c, [-0.34, 0.075, 0], [0.34, 0.075, 0.01], 0.075, { seg: 12 }));
    k.crate(-0.3, 0, -0.55, 0.3, 0.24, 0.28, 0.4);
  },
  laundry: (k) => {
    for (const s of [-1, 1]) k.bar(Surface.Wood, PAINT.woodDark, [s * 0.95, 0, 0.4], [s * 0.95, 0.98, 0.4], 0.02);
    k.pipe(Surface.Cloth, 0xcabd9c, [[-0.95, 0.95, 0.4], [0, 0.86, 0.4], [0.95, 0.95, 0.4]], 0.006);
    const cloth = [0xc9c0ab, 0x7a4b3e, 0x4f6a7a, 0xb79a58, 0x6d7454];
    let x = -0.78;
    for (let i = 0; i < 5; i++) {
      const w = k.vary(0.2, 0.34);
      const h = k.vary(0.26, 0.46);
      const at = x + w / 2;
      const top = 0.95 - 0.09 * (1 - (at / 0.95) ** 2);
      k.grid(Surface.Cloth, cloth[i], 8, 6, (u, v, o) => {
        o[0] = at + (u - 0.5) * w;
        o[1] = top - (1 - v) * h;
        o[2] = 0.4 + 0.03 * Math.sin(u * 9 + i) * (1 - v) + 0.05 * (1 - v);
      }, { both: true });
      x += w + 0.05;
    }
  },
  net: (k) => {
    // Camouflage netting on poles over a few boxes.
    for (const s of [-1, 1]) k.bar(Surface.Wood, PAINT.woodDark, [s * 0.8, 0, 0.86], [s * 0.76, 0.92, 0.82], 0.02);
    k.grid(Surface.Leaf, 0x6d6a42, 26, 14, (u, v, o) => {
      const a = (u - 0.5) * 2;
      o[0] = a * 0.98;
      o[1] = 1.06 - 0.15 * (1 - v) - 0.13 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI) + 0.03 * Math.sin(u * 31) * Math.cos(v * 23);
      o[2] = 0.03 + (1 - v) * 0.98;
      o[4] = 0.6 + 0.5 * Math.abs(Math.sin(u * 17 + 3) * Math.cos(v * 13 + u * 5));
    }, { both: true });
    k.crate(-0.3, 0, 0.4, 0.42, 0.3, 0.36, 0.1);
    k.crate(0.28, 0, 0.36, 0.36, 0.26, 0.34, -0.2, 0xa07c50);
    k.ammo(0.3, 0.26, 0.36, 0.3);
  },
  duck: (k) => {
    // Duckboards in front of a door.
    for (const s of [-0.3, 0.3]) k.box(Surface.Wood, PAINT.woodDark, 0.04, 0.02, 1.0, s, 0.012, 0.5);
    for (let i = 0; i < 8; i++) if (i !== 5) k.box(Surface.Wood, i % 3 ? PAINT.wood : 0x84683f, 0.74 + k.vary(-0.05, 0.03), 0.016, 0.095, k.vary(-0.02, 0.02), 0.03, 0.06 + i * 0.125, { ry: k.vary(-0.05, 0.05), r: 0.003 });
  },
  banner: (k) => {
    k.bar(Surface.Steel, PAINT.dark, [-0.3, 1.42, 0.07], [0.3, 1.42, 0.07], 0.012);
    for (const s of [-0.24, 0.24]) k.bar(Surface.Steel, PAINT.dark, [s, 1.42, 0], [s, 1.42, 0.07], 0.01);
    k.grid(Surface.TeamCanvas, 0xffffff, 14, 16, (u, v, o) => {
      const a = (u - 0.5) * 2;
      const tail = v < 0.16 ? (0.16 - v) * (1 - Math.abs(a)) * 0.9 : 0;
      o[0] = a * 0.25 * (1 - 0.05 * Math.sin(v * 7));
      o[1] = 0.36 + v * 1.05 + tail;
      o[2] = 0.075 + 0.018 * Math.sin(a * 7 + v * 2) * (1 - v) + 0.02 * (1 - v);
    }, { both: true });
    k.box(Surface.Paint, 0xd8c79a, 0.2, 0.2, 0.004, 0, 1.0, 0.112, { rz: Math.PI / 4, wear: 0.4 });
    k.box(Surface.TeamPaint, 0xffffff, 0.12, 0.12, 0.004, 0, 1.0, 0.116, { rz: Math.PI / 4, wear: 0.3 });
  },
  pole: (k) => {
    k.cyl(Surface.Wood, PAINT.woodDark, 0.03, 0.042, 2.3, 0, 1.15, 0, { seg: 10 });
    k.box(Surface.Wood, PAINT.woodDark, 0.34, 0.035, 0.035, 0, 2.16, 0);
    if (k.lod) return;
    for (const s of [-0.13, 0.13]) k.cyl(Surface.Paint, 0x8fa6a0, 0.018, 0.022, 0.05, s, 2.2, 0, { seg: 8 });
    k.box(Surface.Paint, PAINT.grey, 0.1, 0.15, 0.07, 0, 1.2, 0.05, { wear: 0.5 });
  },
};

export const CLUTTER_NAMES = Object.keys(CLUTTER);

/** Size of a thing's seed, so each looks the same every time. */
export function buildClutter(name: string, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 40 + CLUTTER_NAMES.indexOf(name), 0.12);
  CLUTTER[name](k);
  return k.done();
}
