import * as THREE from 'three';
import type { StructureKind } from '../../sim/structures';
import { defenceModels } from './defences';
import { deviceModels } from './deviceModels';
import { Kit, PAINT as P } from './kit';
import { noise3 } from './sdf';
import { Surface as S } from './surfaces';

/**
 * Detailed buildings, in game units, centred on their footprint with the front toward +z. They keep the
 * outline of the plain models (what the game's rules expect); everything else is added on top.
 */
type Build = (k: Kit) => void;

const economy: Partial<Record<StructureKind, Build>> = {
  /** Command post: a cast concrete bunker with a glazed operations room on the roof. */
  hq(k) {
    k.box(S.Concrete, P.concreteDark, 3.96, 0.42, 3.96, 0, 0.0, 0, { r: 0.03 });
    k.box(S.Cast, P.concrete, 3.76, 1.5, 3.76, 0, 0.75, 0, { r: 0.03 });
    k.box(S.Concrete, P.concreteDark, 3.94, 0.12, 3.94, 0, 1.53, 0, { r: 0.025 });
    k.parapet(0, 1.58, 0, 3.86, 3.86, 0.2, S.Cast, P.concrete);
    for (const x of [-1.86, 1.86]) for (const z of [-1.86, 1.86]) k.box(S.Cast, P.concreteDark, 0.3, 1.56, 0.3, x, 0.76, z, { r: 0.03 });
    k.sides((i) => {
      k.box(S.TeamPaint, 0xffffff, 3.3, 0.13, 0.03, 0, 1.36, 1.885, { wear: 0.4 });
      if (i === 0) return;
      for (const x of [-1.25, -0.42, 0.42, 1.25]) {
        k.window(x, 0.95, 1.88, 0.5, 0.3, { bars: true, frame: P.oliveDark });
        k.box(S.Concrete, P.concreteDark, 0.66, 0.05, 0.16, x, 1.17, 1.93, { wear: 0.2 });
      }
      if (i !== 2) k.ac(-0.83, 0.55, 1.88);
      k.pipe(S.Rubber, 0x24231f, [[1.62, 1.5, 1.9], [1.62, 0.8, 1.895], [1.6, 0.1, 1.9]], 0.014);
      k.pipe(S.Steel, P.grey, [[1.7, 1.55, 1.91], [1.7, 0.9, 1.91], [1.7, 0.05, 1.93]], 0.03);
    });
    // Entrance: blast porch, double steel door, steps, sandbags and a guard's lamp.
    for (const s of [-1, 1]) {
      k.window(s * 1.25, 0.95, 1.88, 0.5, 0.3, { bars: true, frame: P.oliveDark });
      k.box(S.Cast, P.concreteDark, 0.14, 1.22, 0.3, s * 0.62, 0.6, 2.0, { r: 0.02 });
      k.door(s * 0.235, 0.16, 1.89, 0.45, 0.9, 'steel', P.olive);
    }
    k.box(S.Cast, P.concreteDark, 1.5, 0.12, 0.42, 0, 1.24, 1.97, { r: 0.02 });
    k.box(S.TeamPaint, 0xffffff, 0.94, 0.16, 0.02, 0, 1.245, 2.182, { wear: 0.3 });
    k.box(S.Concrete, P.concreteDark, 1.1, 0.16, 0.26, 0, 0.08, 2.0, { wear: 0.3 });
    k.wallLamp(-0.62, 1.0, 2.15);
    k.wallLamp(0.62, 1.0, 2.15);
    k.box(S.Paint, P.white, 0.28, 0.2, 0.015, 0.94, 0.62, 1.89, { wear: 0.4 });
    // Operations room with slanted glass all round.
    k.at(-0.4, 1.58, -0.4, 0, () => {
      k.box(S.Cast, P.concrete, 2.36, 0.5, 2.36, 0, 0.25, 0, { r: 0.025 });
      k.box(S.Paint, P.oliveDark, 2.2, 0.42, 2.2, 0, 0.7, 0, { wear: 0.3 });
      k.box(S.Concrete, P.concreteDark, 2.62, 0.12, 2.62, 0, 0.98, 0, { r: 0.03 });
      k.box(S.Asphalt, 0x6b655b, 2.4, 0.05, 2.4, 0, 1.045, 0);
      k.sides(() => {
        k.box(S.Concrete, P.concreteDark, 2.44, 0.05, 0.1, 0, 0.51, 1.17, { wear: 0.2 });
        for (let i = 0; i < 5; i++) k.box(S.Glass, P.glass, 0.4, 0.36, 0.012, -0.88 + i * 0.44, 0.71, 1.135, { rx: 0.16, wear: 1, r: 0.001 });
        for (let i = 0; i < 6; i++) k.box(S.Paint, P.olive, 0.045, 0.42, 0.05, -1.1 + i * 0.44, 0.71, 1.14, { rx: 0.16, wear: 0.4 });
      });
      k.dish(0.7, 1.06, 0.55, 0.33, 0.5);
      k.dish(-0.75, 1.06, -0.7, 0.24, 2.4);
      k.antenna(-0.85, 1.06, 0.8, 1.35);
      k.antenna(0.85, 1.06, -0.85, 1.0);
      k.box(S.Paint, P.white, 0.5, 0.26, 0.36, -0.1, 1.2, -0.2, { wear: 0.4, r: 0.02 });
      k.cyl(S.Paint, 0x3c3d3b, 0.12, 0.12, 0.02, -0.1, 1.335, -0.2, { seg: 18 });
      k.pipe(S.Rubber, 0x24231f, [[-0.85, 1.08, 0.8], [-0.4, 1.075, 0.5], [0.3, 1.075, 0.6], [0.7, 1.08, 0.55]], 0.012);
    });
    // On the lower roof: ladder, sandbagged post, water tank, crates and the flag.
    k.waterTank(1.35, 1.58, -1.35, 0.26, 0.42, 0x3f4a3c);
    k.bags(1.2, 1.8, 1.72, 1.1, 2);
    k.bags(-1.2, 1.8, 1.72, 1.1, 2);
    k.crate(1.4, 1.58, 0.3, 0.34, 0.24, 0.26, 0.3);
    k.ammo(1.38, 1.82, 0.32, 0.5);
    k.ammo(1.42, 1.58, -0.05, -0.3);
    k.at(0, 0, 0, Math.PI / 2, () => k.ladder(1.35, 0, 1.96, 1.85));
    k.flag(1.4, 1.58, 1.4, 2.3, 0.95);
    // At the foot.
    k.bags(-1.2, 0.0, 2.12, 0.95, 3);
    k.bags(1.35, 0.0, 2.12, 0.7, 2);
    k.drum(2.1, 0, -1.2, P.olive);
    k.drum(2.12, 0, -0.85, P.rust);
  },

  /** The hub: two canvas shelters round a cooking fire. */
  hub(k) {
    k.yard(1.92, 1.92);
    const tent = (x: number, z: number, r: number, h: number, ry: number, color: number): void => {
      k.at(x, 0.03, z, ry, () => {
        const n = 8;
        k.grid(S.Canvas, color, 64, 10, (u, v, o) => {
          const a = u * Math.PI * 2;
          const seg = Math.abs(((u * n) % 1) - 0.5) * 2;
          const rr = r * (1 - v) ** 0.8 * (1 - 0.1 * (1 - seg) * (1 - v)) + 0.03;
          o[0] = Math.sin(a) * rr;
          o[1] = h * Math.pow(v, 0.86) - 0.035 * (1 - seg * seg) * Math.sin(v * Math.PI);
          o[2] = Math.cos(a) * rr;
        }, { both: true });
        k.cyl(S.Wood, P.woodDark, 0.016, 0.02, h + 0.14, 0, (h + 0.14) / 2, 0, { seg: 8 });
        // Entrance: a dark slit with rolled flaps, and guy ropes.
        k.box(S.Canvas, 0x2a2418, 0.24, h * 0.55, 0.012, 0, h * 0.27, r * 0.76, { rx: -0.62 });
        for (const s of [-1, 1]) k.pipe(S.Canvas, color, [[s * 0.15, 0.02, r * 0.94], [s * 0.11, h * 0.3, r * 0.72], [s * 0.03, h * 0.58, r * 0.42]], 0.022);
        for (let i = 0; i < n; i++) {
          const a = ((i + 0.5) / n) * Math.PI * 2 + 0.4;
          k.bar(S.Canvas, 0xcfc4a4, [Math.sin(a) * r * 0.7, h * 0.3, Math.cos(a) * r * 0.7], [Math.sin(a) * r * 1.28, 0.0, Math.cos(a) * r * 1.28], 0.004);
          k.box(S.Wood, P.woodDark, 0.018, 0.08, 0.018, Math.sin(a) * r * 1.28, 0.02, Math.cos(a) * r * 1.28);
        }
      });
    };
    tent(-0.42, -0.38, 0.5, 0.92, 0.7, 0xc9b58c);
    tent(0.5, -0.48, 0.4, 0.76, -0.5, 0xb3a076);
    // Fire pit with stones, logs, a pot on a tripod.
    for (let i = 0; i < 11; i++) {
      const a = (i / 11) * Math.PI * 2;
      k.ball(S.Rock, 0x77695a, k.vary(0.05, 0.075), 0.3 + Math.cos(a) * 0.25, 0.06, 0.45 + Math.sin(a) * 0.25, { sy: 0.75, seg: 8 });
    }
    k.cyl(S.Rubber, 0x15110e, 0.2, 0.22, 0.03, 0.3, 0.05, 0.45, { seg: 14 });
    for (let i = 0; i < 5; i++) k.bar(S.Bark, 0x3a2a1c, [0.3 + Math.cos(i * 1.26) * 0.18, 0.07, 0.45 + Math.sin(i * 1.26) * 0.18], [0.3, 0.17, 0.45], 0.022);
    for (let i = 0; i < 3; i++) k.bar(S.Rust, 0x3a2a22, [0.3 + Math.cos(i * 2.1 + 0.5) * 0.27, 0.03, 0.45 + Math.sin(i * 2.1 + 0.5) * 0.27], [0.3, 0.72, 0.45], 0.009);
    k.bar(S.Steel, P.dark, [0.3, 0.7, 0.45], [0.3, 0.52, 0.45], 0.004);
    k.cyl(S.Steel, 0x1b1a18, 0.1, 0.08, 0.13, 0.3, 0.44, 0.45, { seg: 16 });
    k.ring(S.Steel, 0x1b1a18, 0.1, 0.008, 0.3, 0.505, 0.45, { rx: Math.PI / 2 });
    // Benches, carpets, jerrycans, crates.
    for (const [x, z, ry] of [[-0.3, 0.55, 1.4], [0.42, 0.88, 0.1]] as const) {
      k.at(x, 0.03, z, ry, () => {
        k.box(S.Wood, P.wood, 0.62, 0.035, 0.15, 0, 0.2, 0);
        for (const s of [-0.24, 0.24]) k.box(S.Wood, P.woodDark, 0.04, 0.19, 0.13, s, 0.1, 0);
      });
    }
    k.box(S.Cloth, 0x8a3a30, 0.42, 0.012, 0.28, -0.72, 0.045, 0.4, { ry: 0.2 });
    k.box(S.Cloth, 0xc79a52, 0.3, 0.014, 0.16, -0.72, 0.047, 0.4, { ry: 0.2 });
    k.crate(-0.75, 0.03, 0.78, 0.26, 0.2, 0.22, 0.4);
    k.box(S.Paint, P.olive, 0.1, 0.24, 0.18, 0.86, 0.15, 0.1, { ry: 0.3, wear: 0.5, r: 0.02 });
    k.box(S.Paint, 0x9c3a2a, 0.1, 0.24, 0.18, 0.84, 0.15, -0.08, { ry: -0.1, wear: 0.5, r: 0.02 });
    k.flag(0.8, 0.02, 0.8, 1.95, 0.6);
  },

  /** Family house: rendered walls, shutters, a roof terrace with washing and a water tank. */
  house(k) {
    k.box(S.Block, P.block, 1.86, 0.4, 1.86, 0, 0.0, 0, { r: 0.02 });
    k.box(S.Plaster, P.plaster, 1.78, 1.16, 1.78, 0, 0.58, 0, { r: 0.018 });
    k.box(S.Concrete, P.concreteDark, 1.94, 0.08, 1.94, 0, 1.18, 0, { r: 0.015 });
    k.parapet(0, 1.21, 0, 1.86, 1.86, 0.17, S.Plaster, P.plaster, 0.07);
    k.door(0.4, 0.06, 0.895, 0.4, 0.78, 'wood', 0x7a4f35);
    k.box(S.Sheet, 0x8f8a7d, 0.66, 0.015, 0.36, 0.4, 0.99, 1.05, { rx: 0.22, wear: 0.4 });
    for (const s of [-1, 1]) k.bar(S.Rust, P.rust, [0.4 + s * 0.28, 0.78, 0.9], [0.4 + s * 0.28, 0.95, 1.2], 0.009);
    k.window(-0.42, 0.72, 0.89, 0.42, 0.36, { shutters: 0x3f6d72, frame: P.woodDark });
    k.wallLamp(0.06, 0.88, 0.89);
    k.sides((i) => {
      if (i === 0) return;
      if (i === 2) {
        k.window(0, 0.75, 0.89, 0.34, 0.3, { shutters: 0x3f6d72 });
        k.ac(0.55, 0.85, 0.89, 0.9);
        k.pipe(S.Steel, P.grey, [[-0.7, 1.2, 0.92], [-0.7, 0.6, 0.915], [-0.7, 0.03, 0.94]], 0.025);
      } else {
        for (const x of [-0.42, 0.42]) k.window(x, 0.74, 0.89, 0.36, 0.34, { bars: i === 1, frame: P.woodDark, shutters: i === 3 ? 0x3f6d72 : undefined });
      }
    });
    // Rebar left sticking out for the floor that never got built, like everywhere.
    for (const [x, z] of [[-0.82, -0.82], [0.82, 0.82], [0.82, -0.82]]) for (let i = 0; i < 4; i++) k.bar(S.Rust, P.rust, [x + (i % 2) * 0.05 - 0.025, 1.3, z + (i >> 1) * 0.05 - 0.025], [x + (i % 2) * 0.07 - 0.02, 1.62 + 0.06 * i, z + (i >> 1) * 0.05 - 0.03], 0.006);
    k.box(S.Plaster, P.plasterWarm, 0.66, 0.56, 0.56, -0.5, 1.48, -0.5);
    k.box(S.Concrete, P.concreteDark, 0.74, 0.05, 0.64, -0.5, 1.78, -0.5);
    k.at(-0.5, 1.21, -0.22, 0, () => k.door(0, 0, 0, 0.3, 0.48, 'steel', 0x5d7a78));
    k.waterTank(0.5, 1.21, -0.45, 0.22, 0.36, 0x2b2f31);
    k.dish(0.1, 1.21, -0.72, 0.17, 0.6);
    // Washing line.
    k.bar(S.Rust, P.rust, [-0.8, 1.25, 0.6], [-0.8, 1.78, 0.6], 0.01);
    k.bar(S.Rust, P.rust, [0.8, 1.25, 0.6], [0.8, 1.78, 0.6], 0.01);
    k.bar(S.Canvas, 0xd0c8b0, [-0.8, 1.74, 0.6], [0.8, 1.74, 0.6], 0.003);
    const cloth = [0xb7564a, 0xe0d8c4, 0x47698a, 0xc79a52, 0xe0d8c4];
    cloth.forEach((c, i) => {
      const w = 0.2 + 0.07 * (i % 2);
      const x = -0.62 + i * 0.3;
      k.grid(S.Cloth, c, 8, 6, (u, v, o) => {
        o[0] = x + (u - 0.5) * w;
        o[1] = 1.735 - (1 - v) * (0.26 + 0.05 * (i % 3));
        o[2] = 0.6 + 0.02 * Math.sin(u * 9 + i) * (1 - v) + 0.02 * (1 - v);
      }, { both: true });
    });
    // Yard clutter.
    k.box(S.Wood, P.wood, 0.5, 0.03, 0.18, -0.48, 0.26, 1.04);
    for (const s of [-0.2, 0.2]) k.box(S.Wood, P.woodDark, 0.04, 0.25, 0.15, -0.48 + s, 0.13, 1.04);
    k.cyl(S.Rust, 0xa86a48, 0.09, 0.065, 0.16, 0.76, 0.08, 1.02, { seg: 14 });
    k.leaves(0.76, 0.26, 1.02, 0.12, 0.13, 0.12, 90, 0.05, 0x5f7a35);
    k.cyl(S.Rust, 0xa86a48, 0.075, 0.055, 0.13, 0.92, 0.06, 0.92, { seg: 14 });
    k.leaves(0.92, 0.2, 0.92, 0.09, 0.1, 0.09, 60, 0.04, 0x6d8038);
  },

  /** Street market: patched awnings on poles over stalls heaped with goods. */
  market(k) {
    k.yard(2.94, 2.94);
    const pole = (x: number, z: number, h: number): void => k.bar(S.Wood, P.woodDark, [x, 0, z], [x, h, z], 0.032);
    for (const x of [-1.3, 0, 1.3]) {
      pole(x, -1.3, 1.62);
      pole(x, 1.3, 1.36);
      k.beam(S.Wood, P.woodDark, [x, 1.5, -1.32], [x, 1.24, 1.32], 0.045);
    }
    for (const [z, y] of [[-1.3, 1.6], [0, 1.47], [1.3, 1.34]] as const) k.beam(S.Wood, P.woodDark, [-1.38, y, z], [1.38, y, z], 0.045);
    // Three strips of cloth, sagging between the beams; the middle one in the owner's colour.
    [[0xb5553a, S.Canvas], [0xffffff, S.TeamCanvas], [0xc79a4a, S.Canvas]].forEach(([c, surf], i) => {
      const x0 = -1.42 + i * 0.95;
      k.grid(surf, c, 18, 34, (u, v, o) => {
        const z = 1.52 - v * 3.0;
        const y = 1.36 + (0.28 * v * 3.0) / 2.6;
        const sag = Math.abs(Math.sin(((z + 1.3) / 1.3) * Math.PI)) * 0.09 * (z < 1.3 && z > -1.3 ? 1 : 0);
        const drop = z > 1.32 ? (z - 1.32) * 1.1 : 0;
        o[0] = x0 + u * 0.93;
        o[1] = y + 0.01 - sag * Math.sin(u * Math.PI) ** 0.5 - drop + 0.012 * Math.sin(u * 14 + z * 3);
        o[2] = z - drop * 0.3;
      }, { both: true });
    });
    // Stalls: trestle tables with boxes of fruit, spice bowls, cloth bales.
    const fruit = [0xc8702a, 0x8f3a2c, 0x6f8a35, 0xcfa23a, 0x7a3f52];
    const stall = (x: number, z: number, ry: number, w: number, kind: number): void =>
      k.at(x, 0.04, z, ry, () => {
        k.box(S.Wood, P.wood, w, 0.04, 0.5, 0, 0.44, 0);
        for (const s of [-1, 1]) for (const t of [-1, 1]) k.box(S.Wood, P.woodDark, 0.045, 0.44, 0.045, s * (w / 2 - 0.06), 0.22, t * 0.2);
        k.box(S.Cloth, [0x8a3a30, 0x47698a, 0xc79a52][kind % 3], w + 0.01, 0.26, 0.012, 0, 0.34, 0.256);
        if (k.lod) {
          k.box(S.Canvas, fruit[kind % 5], w * 0.9, 0.1, 0.4, 0, 0.5, 0);
          return;
        }
        const n = Math.floor(w / 0.3);
        for (let i = 0; i < n; i++) {
          const bx = -w / 2 + (w * (i + 0.5)) / n;
          if (kind === 1) {
            k.cyl(S.Rust, 0x9a6a48, 0.12, 0.08, 0.07, bx, 0.495, 0.08, { seg: 14 });
            k.cyl(S.Rock, [0xc7772a, 0x9c2f22, 0xb89a2e, 0x6d5a30][i % 4], 0.01, 0.11, 0.09, bx, 0.57, 0.08, { seg: 14 });
            k.sack(bx, 0.46, -0.14, 1.5, 0xb5a27c, 0.7);
          } else {
            k.box(S.Wood, P.wood, w / n - 0.03, 0.09, 0.4, bx, 0.5, 0, { rx: 0.12, r: 0.004 });
            for (let j = 0; j < 26; j++) k.ball(S.Skin, fruit[(i + kind) % 5], 0.03, bx + k.vary(-0.1, 0.1), 0.555 + k.vary(0, 0.025), k.vary(-0.16, 0.16), { seg: 6 });
          }
        }
      });
    stall(-0.72, -0.75, 0.0, 1.15, 0);
    stall(0.75, -0.75, 0.0, 1.05, 1);
    stall(-0.8, 0.72, 0.0, 1.0, 2);
    k.at(0.72, 0.04, 0.75, 0.2, () => {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) k.cyl(S.Cloth, [0x8a3a30, 0x47698a, 0xd0c4a4, 0x5d6e3f, 0xc79a52, 0x7a3f52][i * 3 + j - (i === 2 ? 1 : 0)] ?? 0x8a3a30, 0.085, 0.085, 0.6, (j - (2 - i) / 2) * 0.18, 0.09 + i * 0.15, 0, { rx: Math.PI / 2, seg: 14 });
    });
    k.sack(0.1, 0.04, -0.2, 0.4);
    k.sack(0.2, 0.04, -0.02, 1.2);
    k.sack(0.14, 0.14, -0.1, 0.2);
    k.crate(1.15, 0.04, 0.2, 0.34, 0.28, 0.3, 0.2);
    k.crate(1.12, 0.32, 0.2, 0.26, 0.2, 0.24, -0.2);
    k.crate(-1.2, 0.04, 0.05, 0.32, 0.26, 0.3, 0.1);
    for (let i = 0; i < 4; i++) k.cyl(S.Rust, 0xa86a48, 0.05, 0.075, 0.24, -0.35 + i * 0.17, 0.16, 1.32, { seg: 12 });
    // String of bulbs along the front.
    for (let i = 0; i < 9; i++) k.ball(S.Lamp, 0xffcf8a, 0.022, -1.25 + i * 0.31, 1.24 - 0.05 * Math.sin((i % 4.5) * 0.7), 1.36, { seg: 8 });
    k.pipe(S.Rubber, 0x1c1b19, [[-1.3, 1.3, 1.36], [-0.65, 1.23, 1.36], [0, 1.3, 1.36], [0.65, 1.23, 1.36], [1.3, 1.3, 1.36]], 0.005);
    k.badge(0, 1.62, 1.36, 0.72, 0.2);
  },

  /** Storage yard behind blast walls. */
  depot(k) {
    k.pad(2.92, 2.92, 0.05, S.Asphalt, P.asphalt);
    const wall = (x: number, z: number, ry: number): void => {
      k.at(x, 0.05, z, ry, () => {
        for (let i = 0; i < 4; i++) {
          k.box(S.Cast, P.concrete, 0.69, 0.5, 0.07, -1.06 + i * 0.706, 0.27, 0, { r: 0.012 });
          k.box(S.Concrete, P.concreteDark, 0.69, 0.1, 0.2, -1.06 + i * 0.706, 0.05, 0, { r: 0.02 });
          for (const s of [-0.18, 0.18]) k.ring(S.Rust, P.rust, 0.03, 0.006, -1.06 + i * 0.706 + s, 0.535, 0, { ry: Math.PI / 2, seg: 10 });
        }
      });
    };
    wall(0, -1.38, 0);
    wall(-1.38, 0, Math.PI / 2);
    wall(1.38, 0, -Math.PI / 2);
    k.pallet(-0.8, 0.05, -0.72, 0.03, 0.66, 0.62);
    k.pallet(-0.1, 0.05, -0.75, -0.04, 0.66, 0.62);
    k.crate(-0.8, 0.12, -0.72, 0.58, 0.52, 0.56, 0.03);
    k.crate(-0.12, 0.12, -0.75, 0.56, 0.5, 0.56, -0.05);
    k.crate(-0.5, 0.64, -0.72, 0.56, 0.46, 0.52, 0.08);
    k.crate(-0.75, 0.05, -0.1, 0.4, 0.3, 0.34, 0.5);
    // Tarpaulin over a stack, roped down.
    const heap = (x: number, z: number, w: number, d: number, h: number): void => {
      k.grid(S.Canvas, 0x5f6b4a, 26, 22, (u, v, o) => {
        const a = (u - 0.5) * 2;
        const b = (0.5 - v) * 2;
        const e = Math.max(Math.abs(a), Math.abs(b));
        const top = 1 - Math.pow(Math.max(0, (e - 0.62) / 0.38), 0.55);
        o[0] = x + (a * w) / 2 + 0.02 * Math.sin(b * 11);
        o[1] = 0.055 + h * top * (0.9 + 0.2 * noise3(a * 2.2 + 4, 1, b * 2.2)) + 0.015 * Math.sin(a * 17 + b * 5) * top;
        o[2] = z + (b * d) / 2 + 0.02 * Math.sin(a * 13);
      }, { both: false });
      for (const s of [-0.25, 0.25]) k.pipe(S.Canvas, 0xcfc4a4, [[x + s * w, 0.06, z + d / 2], [x + s * w, h * 0.98, z + d * 0.33], [x + s * w, h * 1.06, z], [x + s * w, h * 0.98, z - d * 0.33], [x + s * w, 0.06, z - d / 2]], 0.008);
    };
    heap(0.72, 0.62, 1.15, 0.85, 0.5);
    for (const [x, z, c] of [[0.7, -0.98, P.olive], [1.03, -0.98, P.olive], [0.7, -0.64, P.rust], [1.03, -0.62, 0x35506e], [0.86, -0.3, P.olive]] as const) k.drum(x, 0.05, z, c);
    k.drum(-0.3, 0.05, 1.05, 0x35506e, { lying: 0.3 });
    for (let i = 0; i < 3; i++) k.tyre(-0.95, 0.05 + i * 0.095, 0.85, 0.19);
    k.sack(-0.4, 0.05, 0.35, 0.3);
    k.sack(-0.36, 0.05, 0.13, 0.1);
    k.sack(-0.38, 0.15, 0.24, 0.5);
    k.ammo(0.15, 0.05, 0.15, 0.4);
    k.ammo(0.18, 0.05, 0.36, 0.2);
  },

  /** Field kitchen and bakery. */
  rations(k) {
    k.box(S.Block, P.block, 2.84, 0.36, 2.64, 0, 0.0, -0.1);
    k.box(S.Plaster, 0xbfae8c, 2.76, 1.32, 2.56, 0, 0.66, -0.1, { r: 0.018 });
    // Shallow pitched sheet roof with a ridge.
    k.sheetRoof(0, 1.62, 0.63, 3.0, 1.5, 0.24, 0x74806a, 0.35);
    k.at(0, 0, -0.2, Math.PI, () => k.sheetRoof(0, 1.62, 0.63, 3.0, 1.5, 0.24, 0x74806a, 0.35));
    k.bar(S.Rust, P.steel, [-1.5, 1.63, -0.1], [1.5, 1.63, -0.1], 0.035);
    for (const s of [-1, 1]) k.box(S.Plaster, 0xbfae8c, 0.06, 0.26, 1.5, s * 1.35, 1.4, -0.1);
    k.roller(-0.15, 0.04, 1.185, 1.05, 0.86, 0x6e7a6a, 0.62);
    k.window(-1.02, 0.86, 1.18, 0.36, 0.34, { shutters: 0x5b6b4a });
    k.door(0.95, 0.04, 1.185, 0.42, 0.86, 'wood', 0x6d5138);
    k.box(S.Canvas, 0xb5834a, 1.5, 0.02, 0.6, -0.15, 1.06, 1.46, { rx: 0.35 });
    k.badge(0.35, 1.22, 1.2, 0.5, 0.15);
    k.sides((i) => {
      if (i === 0) return;
      const z = i === 2 ? 1.38 : 1.38;
      const off = i === 1 ? 0.1 : i === 3 ? -0.1 : 0;
      for (const x of [-0.7, 0.55]) k.window(x + off, 0.85, z, 0.4, 0.32, { bars: true });
      if (i === 1) k.ac(-0.1, 1.0, z);
    });
    // Two flues, a clay oven beside the door, sacks of flour, crates of vegetables, a counter.
    for (const [x, h] of [[1.05, 0.75], [0.75, 0.6]] as const) {
      k.cyl(S.Rust, 0x5b5a55, 0.08, 0.08, h, x, 1.5 + h / 2, -0.75, { seg: 14 });
      k.cyl(S.Rust, 0x5b5a55, 0.03, 0.13, 0.08, x, 1.56 + h, -0.75, { seg: 14 });
    }
    k.box(S.Wood, P.wood, 1.0, 0.04, 0.22, -0.15, 0.5, 1.28);
    for (let i = 0; i < 6; i++) k.ball(S.Skin, 0xb88446, 0.05, -0.52 + i * 0.14, 0.54, 1.28, { sy: 0.6, seg: 8 });
    for (const [x, y, z, r] of [[-1.12, 0, 1.36, 0.1], [-0.8, 0, 1.38, -0.2], [-0.96, 0.1, 1.36, 0.3], [-1.1, 0, 1.6, 0.5]]) k.sack(x, y, z, r, 0xc9bd9e);
    k.crate(1.2, 0, 1.42, 0.4, 0.22, 0.3, 0.1);
    for (let j = 0; j < 22; j++) k.ball(S.Skin, [0xc8702a, 0x6f8a35][j % 2], 0.04, 1.2 + k.vary(-0.14, 0.14), 0.24 + k.vary(0, 0.03), 1.42 + k.vary(-0.1, 0.1), { seg: 6 });
    k.drum(1.55, 0, 0.8, 0x35506e);
    k.waterTank(-0.9, 1.38, -1.1, 0.2, 0.34);
  },

  /** Open sawmill with a log pile. */
  lumber(k) {
    k.yard(1.92, 1.92);
    k.at(-0.28, 0.03, -0.46, 0, () => {
      for (const x of [-0.62, 0.62]) for (const [z, h] of [[-0.42, 1.12], [0.42, 0.9]]) k.box(S.Wood, P.woodDark, 0.075, h, 0.075, x, h / 2, z);
      for (const [z, h] of [[-0.42, 1.1], [0.42, 0.88]]) k.box(S.Wood, P.woodDark, 1.42, 0.07, 0.06, 0, h, z);
      k.sheetRoof(0, 1.17, 0, 1.56, 1.16, 0.28, 0x8a7f70, 0.75);
      for (let i = 0; i < 9; i++) k.box(S.Wood, i % 3 ? P.wood : P.woodDark, 0.13, 0.98 - 0.05 * (i % 2), 0.022, -0.56 + i * 0.14, 0.5, -0.45);
      for (let i = 0; i < 5; i++) k.box(S.Wood, P.wood, 0.022, 0.8, 0.15, -0.65, 0.42, -0.36 + i * 0.165);
      // Stacked planks inside.
      for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) k.box(S.Wood, i % 2 ? 0xb0905e : 0xa5834f, 0.9, 0.035, 0.13, -0.05 + k.vary(-0.03, 0.03), 0.05 + j * 0.05, -0.24 + i * 0.14);
    });
    // Saw bench with its blade and a half-cut log.
    k.at(0.52, 0.03, -0.3, 0, () => {
      k.box(S.Paint, 0x4f5f58, 0.5, 0.05, 0.72, 0, 0.36, 0, { wear: 0.6 });
      for (const s of [-1, 1]) for (const t of [-1, 1]) k.box(S.Paint, 0x4f5f58, 0.045, 0.36, 0.045, s * 0.2, 0.18, t * 0.3, { wear: 0.6 });
      k.cyl(S.Steel, 0x9a9a94, 0.17, 0.17, 0.01, 0.02, 0.42, 0, { rz: Math.PI / 2, seg: 28 });
      k.box(S.Paint, P.yellow, 0.16, 0.16, 0.22, -0.02, 0.22, 0.02, { wear: 0.5 });
      k.cyl(S.Bark, 0x7a5a3a, 0.085, 0.085, 0.7, -0.09, 0.47, -0.25, { rx: Math.PI / 2, seg: 14 });
    });
    const log = (x: number, y: number, z: number, r: number, l: number): void => {
      k.cyl(S.Bark, 0x74563a, r, r * 1.06, l, x, y, z, { rz: Math.PI / 2, seg: 14 });
      for (const s of [-1, 1]) k.cyl(S.Wood, 0xc0a06a, r * 0.93, r * 0.93, 0.012, x + (s * l) / 2, y, z, { rz: Math.PI / 2, seg: 14 });
    };
    for (const [y, z] of [[0.14, 0.34], [0.14, 0.58], [0.14, 0.82], [0.35, 0.46], [0.35, 0.7], [0.56, 0.58]]) log(0.28 + k.vary(-0.05, 0.05), y, z, 0.115 + k.vary(-0.01, 0.01), 1.24);
    for (const x of [-0.2, 0.72]) for (const z of [0.2, 0.97]) k.box(S.Wood, P.woodDark, 0.05, 0.4, 0.05, x, 0.22, z);
    // Sawdust, a stump with an axe, offcuts.
    k.ball(S.Rock, 0xc9a874, 0.24, 0.62, 0.02, 0.02, { sy: 0.35 });
    k.cyl(S.Bark, 0x74563a, 0.13, 0.15, 0.2, -0.62, 0.12, 0.55, { seg: 14 });
    k.cyl(S.Wood, 0xc0a06a, 0.12, 0.12, 0.012, -0.62, 0.225, 0.55, { seg: 14 });
    k.bar(S.Wood, P.wood, [-0.6, 0.26, 0.56], [-0.42, 0.55, 0.62], 0.012);
    k.box(S.Steel, P.steel, 0.1, 0.05, 0.015, -0.61, 0.255, 0.555, { rz: 0.9 });
    for (let i = 0; i < 7; i++) k.box(S.Wood, 0xb0905e, k.vary(0.1, 0.22), 0.03, 0.05, k.vary(-0.8, -0.3), 0.045, k.vary(0.2, 0.9), { ry: k.vary(0, 3) });
  },

  /** Stone quarry: cut blocks, a mixer and a derrick crane. */
  quarry(k) {
    k.yard(2.94, 2.94, 0xa58c68);
    const block = (x: number, y: number, z: number, ry = 0, w = 0.58): void => k.box(S.Rock, 0xb0a187, w, 0.46, 0.56, x, y + 0.23, z, { ry, r: 0.025 });
    block(-0.95, 0.04, -0.95, 0.03);
    block(-0.32, 0.04, -0.98, -0.04);
    block(-0.64, 0.51, -0.95, 0.06);
    block(-0.95, 0.04, -0.3, 0.1);
    block(-0.35, 0.04, -0.35, 0.5, 0.42);
    // Spoil heap.
    for (let i = 0; i < 46; i++) {
      const a = k.rnd() * 6.28;
      const r = Math.sqrt(k.rnd()) * 0.62;
      k.ball(S.Rock, [0xa8977a, 0x978569, 0xb5a588][i % 3], k.vary(0.06, 0.15), -0.75 + Math.cos(a) * r, 0.04 + (0.62 - r) * 0.42, 0.72 + Math.sin(a) * r * 0.85, { sy: 0.8, seg: 7, ry: a });
    }
    // Drum mixer on a frame.
    k.at(0.72, 0.04, 0.68, -0.2, () => {
      const c = 0xc77b2e;
      k.at(0, 0.72, 0, 0, () => {
        k.cyl(S.Paint, c, 0.34, 0.34, 0.34, 0, 0, 0, { seg: 26, wear: 0.55 });
        k.cyl(S.Paint, c, 0.19, 0.34, 0.3, 0, 0.32, 0, { seg: 26, wear: 0.55 });
        k.cyl(S.Paint, c, 0.34, 0.2, 0.18, 0, -0.26, 0, { seg: 26, wear: 0.55 });
        k.cyl(S.Rubber, 0x15130f, 0.165, 0.165, 0.01, 0, 0.468, 0, { seg: 20 });
        k.ring(S.Steel, P.steel, 0.35, 0.02, 0, 0, 0, { rx: Math.PI / 2, seg: 30, wear: 0.5 });
      }, 0, 0.85);
      for (const s of [-1, 1]) {
        k.beam(S.Paint, 0x4b5a66, [-0.32, 0, s * 0.36], [0, 0.72, s * 0.39], 0.05, { wear: 0.6 });
        k.beam(S.Paint, 0x4b5a66, [0.32, 0, s * 0.36], [0, 0.72, s * 0.39], 0.05, { wear: 0.6 });
        k.tyre(-0.34, 0, s * 0.42, 0.12, 0);
      }
      k.box(S.Paint, c, 0.26, 0.28, 0.24, 0.42, 0.38, 0, { wear: 0.6 });
      k.ring(S.Steel, P.dark, 0.13, 0.012, 0.12, 0.72, 0.45, { seg: 20 });
    });
    // Lattice crane with a block on the hook.
    const cr = P.yellow;
    const lat = (a: THREE.Vector3, b: THREE.Vector3, w: number, n: number): void => {
      const d = b.clone().sub(a).normalize();
      const u = new THREE.Vector3(0, 0, 1).cross(d).normalize().multiplyScalar(w / 2);
      const v = d.clone().cross(u).normalize().multiplyScalar(w / 2);
      const pt = (t: number, i: number): [number, number, number] => {
        const q = a.clone().lerp(b, t).addScaledVector(u, i === 0 || i === 3 ? 1 : -1).addScaledVector(v, i < 2 ? 1 : -1);
        return [q.x, q.y, q.z];
      };
      for (let i = 0; i < 4; i++) {
        k.bar(S.Paint, cr, pt(0, i), pt(1, i), 0.014, { wear: 0.6 });
        if (!k.lod) for (let j = 0; j < n; j++) k.bar(S.Paint, cr, pt(j / n, (i + (j % 2)) % 4), pt((j + 1) / n, (i + ((j + 1) % 2)) % 4), 0.008, { wear: 0.6 });
      }
    };
    lat(new THREE.Vector3(1.05, 0.04, -1.05), new THREE.Vector3(1.05, 2.62, -1.05), 0.16, 12);
    lat(new THREE.Vector3(1.3, 2.5, -1.05), new THREE.Vector3(-0.7, 2.5, -1.05), 0.13, 10);
    k.box(S.Concrete, P.concreteDark, 0.42, 0.16, 0.42, 1.05, 0.1, -1.05);
    k.box(S.Concrete, P.concreteDark, 0.22, 0.26, 0.24, 1.28, 2.42, -1.05);
    k.bar(S.Steel, P.dark, [-0.55, 2.45, -1.05], [-0.55, 1.45, -1.05], 0.007);
    k.box(S.Paint, P.yellow, 0.09, 0.13, 0.06, -0.55, 1.42, -1.05, { wear: 0.5 });
    for (const s of [-0.22, 0.22]) k.bar(S.Steel, P.dark, [-0.55, 1.36, -1.05], [-0.55 + s, 1.17, -1.05], 0.005);
    k.box(S.Rock, 0xb0a187, 0.5, 0.2, 0.36, -0.55, 1.07, -1.05, { r: 0.02 });
    k.sack(0.25, 0.04, 1.2, 0.2, 0xb9b3a4);
    k.sack(0.28, 0.04, 1.0, 0.0, 0xb9b3a4);
    k.sack(0.26, 0.14, 1.1, 0.3, 0xb9b3a4);
  },

  /** Citrus grove with irrigation and a tool shed. */
  orchard(k) {
    k.yard(2.95, 2.95, 0x7a5f3c);
    for (let r = 0; r < 3; r++) {
      // Ploughed furrows between the rows.
      for (let f = 0; f < 5; f++) k.cyl(S.Rock, 0x6b5233, 0.05, 0.05, 2.8, 0, 0.02, -1.35 + r * 0.95 + f * 0.17, { rz: Math.PI / 2, seg: 8 });
      k.pipe(S.Rubber, 0x1a1917, [[-1.4, 0.07, -0.78 + r * 0.95], [0, 0.075, -0.8 + r * 0.95], [1.4, 0.07, -0.78 + r * 0.95]], 0.012);
      for (let c = 0; c < 3; c++) {
        if (r === 2 && c === 2) continue;
        const x = -0.95 + c * 0.95 + k.vary(-0.05, 0.05);
        const z = -0.95 + r * 0.95 + k.vary(-0.05, 0.05);
        const h = k.vary(0.62, 0.76);
        k.pipe(S.Bark, 0x6b543c, [[x, 0, z], [x + 0.03, 0.2, z - 0.02], [x - 0.01, 0.45, z + 0.01]], 0.045);
        for (let i = 0; i < 5; i++) {
          const a = i * 1.26 + r;
          k.pipe(S.Bark, 0x6b543c, [[x, 0.32, z], [x + Math.cos(a) * 0.12, 0.48, z + Math.sin(a) * 0.12], [x + Math.cos(a) * 0.24, 0.66, z + Math.sin(a) * 0.24]], 0.018);
        }
        k.leaves(x, h, z, 0.4, 0.34, 0.4, 620, 0.075, [0x4d6b28, 0x557430, 0x46642a][(r + c) % 3]);
        for (let i = 0; i < 9; i++) {
          const a = k.rnd() * 6.28;
          const v = k.vary(-0.5, 0.35);
          k.ball(S.Skin, 0xd97f1e, 0.034, x + Math.cos(a) * 0.37, h + v * 0.34, z + Math.sin(a) * 0.37, { seg: 8 });
        }
      }
    }
    k.at(0.97, 0.03, 0.97, 0, () => {
      k.box(S.Wood, P.wood, 0.7, 0.6, 0.6, 0, 0.3, 0);
      k.sheetRoof(0, 0.72, 0, 0.86, 0.8, 0.14, 0x8a8578, 0.6);
      k.door(0, 0, 0.305, 0.3, 0.5, 'wood', P.woodDark);
      k.crate(-0.5, 0, 0.1, 0.26, 0.15, 0.3, 0.1);
      for (let j = 0; j < 14; j++) k.ball(S.Skin, 0xd97f1e, 0.034, -0.5 + k.vary(-0.09, 0.09), 0.165 + k.vary(0, 0.02), 0.1 + k.vary(-0.1, 0.1), { seg: 7 });
      k.box(S.Paint, 0x35506e, 0.2, 0.22, 0.24, -0.46, 0.11, -0.22, { wear: 0.5 });
    });
  },

  /** Goat pen with a mud-brick byre. */
  ranch(k) {
    k.yard(2.95, 2.95, 0xa3845a);
    k.sides(() => {
      for (let i = 0; i < 6; i++) k.bar(S.Bark, 0x7f6548, [-1.42 + i * 0.568, 0, 1.42], [-1.42 + i * 0.568 + k.vary(-0.02, 0.02), 0.5 + k.vary(0, 0.05), 1.42], 0.028);
      for (const y of [0.16, 0.31, 0.45]) k.bar(S.Bark, 0x8f7452, [-1.42, y + k.vary(-0.02, 0.02), 1.43], [1.42, y + k.vary(-0.02, 0.02), 1.43], 0.018);
    });
    k.at(-0.85, 0.03, -0.85, 0, () => {
      k.box(S.Plaster, 0xa5774e, 1.0, 0.76, 0.86, 0, 0.38, 0, { r: 0.03 });
      k.box(S.Rubber, 0x15110d, 0.34, 0.5, 0.012, 0.12, 0.27, 0.432);
      k.box(S.Wood, P.woodDark, 0.44, 0.05, 0.06, 0.12, 0.55, 0.44);
      for (let i = 0; i < 6; i++) k.bar(S.Bark, 0x7f6548, [-0.45 + i * 0.18, 0.77, -0.52], [-0.45 + i * 0.18, 0.74, 0.58], 0.024);
      // Thatch.
      for (let i = 0; i < 60; i++) k.box(S.Wood, 0xbfa468, 0.018, 0.01, k.vary(0.7, 1.15), -0.54 + i * 0.0183, 0.8 + k.vary(0, 0.05), k.vary(-0.05, 0.05), { rx: 0.03, ry: k.vary(-0.08, 0.08), r: 0.002 });
      k.box(S.Wood, 0xa98f58, 1.12, 0.04, 1.12, 0, 0.785, 0);
    });
    const goat = (x: number, z: number, ry: number, c: number, graze: boolean): void =>
      k.at(x, 0.03, z, ry, () => {
        // Barrel of the body, neck, head, horns, ears, legs, tail.
        k.limb(S.Cloth, c, [[0, 0.33, 0.19, 0.075], [0, 0.31, 0.12, 0.1], [0, 0.29, 0.0, 0.112], [0, 0.29, -0.12, 0.112], [0, 0.31, -0.21, 0.08]], { flat: 0.9, seg: 16 });
        const hy = graze ? 0.13 : 0.47;
        const hz = graze ? 0.36 : 0.3;
        k.limb(S.Cloth, c, [[0, 0.33, 0.13, 0.075], [0, (0.35 + hy) / 2 + 0.01, 0.235, 0.052], [0, hy, hz - 0.02, 0.042]]);
        k.at(0, hy, hz, 0, () => {
          k.limb(S.Cloth, c, [[0, 0.005, -0.02, 0.045], [0, -0.005, 0.03, 0.042], [0, -0.025, 0.09, 0.026]]);
          for (const s of [-1, 1]) {
            k.pipe(S.Bark, 0x4a3d30, [[s * 0.02, 0.04, -0.01], [s * 0.035, 0.09, -0.035], [s * 0.05, 0.1, -0.085]], 0.009);
            k.ball(S.Cloth, c, 0.02, s * 0.06, 0.005, -0.015, { sy: 0.5, seg: 8 });
          }
          k.bar(S.Cloth, c, [0, -0.05, 0.05], [0, -0.1, 0.045], 0.007);
        }, graze ? 1.0 : 0.25);
        for (const s of [-1, 1]) for (const t of [-0.17, 0.13]) {
          k.limb(S.Cloth, c, [[s * 0.055, 0.27, t, 0.042], [s * 0.058, 0.14, t + (t < 0 ? -0.018 : 0.008), 0.018], [s * 0.055, 0.03, t, 0.013]], { seg: 9 });
          k.cyl(S.Bark, 0x2c241d, 0.015, 0.018, 0.03, s * 0.055, 0.015, t + 0.004, { seg: 8 });
        }
        k.bar(S.Cloth, c, [0, 0.36, -0.23], [0, 0.4, -0.28], 0.016);
      });
    goat(0.4, 0.1, 0.5, 0xe6dfcd, true);
    goat(0.95, -0.5, 2.6, 0x7a5a3e, false);
    goat(-0.2, 0.85, -1.2, 0xd8ceb6, false);
    goat(0.3, -0.95, 1.4, 0x3a302a, true);
    // Trough, hay bales, a bucket.
    k.box(S.Wood, P.wood, 0.7, 0.03, 0.22, 0.1, 0.08, 0.52);
    for (const s of [-1, 1]) k.box(S.Wood, P.wood, 0.7, 0.14, 0.022, 0.1, 0.14, 0.52 + s * 0.11, { rx: s * 0.2 });
    k.box(S.Glass, 0x35443f, 0.66, 0.01, 0.2, 0.1, 0.17, 0.52);
    for (const [x, y, z, r] of [[0.95, 0.03, 0.95, 0.1], [0.62, 0.03, 1.08, 0.5], [0.85, 0.26, 1.0, 0.3]]) k.box(S.Wood, 0xc7ab62, 0.44, 0.23, 0.26, x, y + 0.115, z, { ry: r, r: 0.03 });
    k.cyl(S.Steel, P.grey, 0.07, 0.055, 0.12, 0.55, 0.09, 0.4, { seg: 14 });
  },

  /** Guard dogs' kennel behind wire mesh. */
  kennel(k) {
    k.yard(1.92, 1.92);
    k.sides(() => {
      for (const x of [-0.93, 0, 0.93]) k.bar(S.Steel, P.grey, [x, 0, 0.93], [x, 0.62, 0.93], 0.018);
      for (const y of [0.05, 0.6]) k.bar(S.Steel, P.grey, [-0.93, y, 0.93], [0.93, y, 0.93], 0.01);
      if (!k.lod) for (let i = -9; i < 18; i++) for (const s of [-1, 1]) {
        // Chain link: slanted wires clipped to the frame.
        const x0 = -0.93 + (i * 1.86) / 18;
        const a = s > 0 ? x0 : 0 - x0;
        const lo = Math.max(-0.93, Math.min(0.93, a));
        const hi = Math.max(-0.93, Math.min(0.93, a + s * 0.55));
        if (Math.abs(hi - lo) < 0.02) continue;
        k.bar(S.Steel, 0x8d8f8a, [lo, 0.05 + Math.abs(lo - a), 0.93], [hi, 0.05 + Math.abs(hi - a), 0.93], 0.0028, { seg: 3 });
      }
    });
    k.at(-0.45, 0.03, -0.45, 0, () => {
      k.box(S.Wood, 0x8a5f3a, 0.6, 0.4, 0.6, 0, 0.22, 0);
      k.box(S.Rubber, 0x120e0b, 0.22, 0.28, 0.012, 0, 0.17, 0.302);
      for (const s of [-1, 1]) k.box(S.Wood, P.woodDark, 0.44, 0.025, 0.74, s * 0.17, 0.52, 0, { rz: -s * 0.55 });
      k.box(S.Wood, 0x8a5f3a, 0.34, 0.16, 0.56, 0, 0.46, 0);
    });
    const dog = (x: number, z: number, ry: number, c: number, dark: number, sit: boolean): void =>
      k.at(x, 0.03, z, ry, () => {
        const lift = sit ? 0.5 : 0;
        k.at(0, 0.27, 0, 0, () => {
          k.limb(S.Cloth, c, [[0, 0.01, 0.18, 0.06], [0, -0.005, 0.11, 0.088], [0, 0.0, 0.0, 0.078], [0, 0.005, -0.12, 0.07], [0, 0.01, -0.18, 0.05]], { seg: 16, flat: 0.86 });
          k.limb(S.Cloth, dark, [[0, 0.045, 0.12, 0.052], [0, 0.036, 0.0, 0.052], [0, 0.032, -0.14, 0.044]], { flat: 1.15 });
          k.limb(S.Cloth, dark, [[0, 0.02, -0.18, 0.022], [0, 0.0, -0.27, 0.024], [0, 0.03, -0.35, 0.012]]);
        }, -lift);
        const ny = 0.32 + lift * 0.1;
        k.limb(S.Cloth, c, [[0, ny - 0.03, 0.14, 0.066], [0, ny + 0.06, 0.2, 0.05], [0, ny + 0.14, 0.24, 0.042]]);
        k.at(0, ny + 0.16, 0.26, 0, () => {
          k.limb(S.Cloth, c, [[0, 0.0, -0.03, 0.044], [0, 0.0, 0.015, 0.043], [0, -0.012, 0.045, 0.03]]);
          k.limb(S.Cloth, dark, [[0, -0.012, 0.04, 0.03], [0, -0.016, 0.075, 0.022], [0, -0.018, 0.108, 0.017]]);
          for (const s of [-1, 1]) k.cyl(S.Cloth, dark, 0.002, 0.02, 0.055, s * 0.03, 0.055, -0.01, { seg: 6 });
        });
        k.ring(S.TeamCanvas, 0xffffff, 0.05, 0.009, 0, ny + 0.07, 0.2, { rx: 1.0 });
        for (const s of [-1, 1]) {
          k.limb(S.Cloth, c, [[s * 0.05, 0.27, 0.13, 0.034], [s * 0.05, 0.13, 0.145, 0.018], [s * 0.05, 0.015, 0.155, 0.017]], { seg: 9 });
          if (sit) k.limb(S.Cloth, c, [[s * 0.06, 0.15, -0.13, 0.05], [s * 0.075, 0.09, -0.03, 0.036], [s * 0.07, 0.015, 0.02, 0.018]], { seg: 9 });
          else k.limb(S.Cloth, c, [[s * 0.05, 0.25, -0.14, 0.045], [s * 0.052, 0.13, -0.19, 0.02], [s * 0.05, 0.015, -0.165, 0.017]], { seg: 9 });
        }
      });
    dog(0.3, 0.25, 0.6, 0xa0774a, 0x2a211a, false);
    dog(0.5, -0.45, -0.4, 0x6e5236, 0x211a15, true);
    k.cyl(S.Steel, P.grey, 0.08, 0.06, 0.05, -0.15, 0.06, 0.3, { seg: 14 });
    k.cyl(S.Steel, P.grey, 0.08, 0.06, 0.05, -0.35, 0.06, 0.38, { seg: 14 });
    k.badge(0, 0.45, 0.96, 0.32, 0.18);
  },

  /** Scrap heap with a magnet crane. */
  scrapyard(k) {
    k.yard(2.95, 2.95, 0x8f7755);
    const heap = (x: number, z: number, r: number, h: number, n: number): void => {
      for (let i = 0; i < n; i++) {
        const a = k.rnd() * 6.28;
        const q = Math.sqrt(k.rnd()) * r;
        const y = 0.05 + (1 - q / r) * h * k.vary(0.5, 1);
        const surf = [S.Rust, S.Sheet, S.Paint, S.Rust][i % 4];
        const c = [P.rust, P.sheet, [0x35506e, 0x8a3a2c, 0x5f6748, 0xa08a4a][i % 4], 0x7b5a3c][i % 4];
        const px = x + Math.cos(a) * q;
        const pz = z + Math.sin(a) * q;
        const t = { rx: k.vary(-0.9, 0.9), ry: k.vary(0, 3), rz: k.vary(-0.9, 0.9), wear: 0.8 };
        if (i % 9 === 0) k.cyl(S.Rust, P.rust, 0.022, 0.022, k.vary(0.4, 0.9), px, y + 0.05, pz, { ...t, rx: k.vary(-1.5, 1.5) });
        else if (i % 11 === 0) k.tyre(px, y, pz, 0.17);
        else k.box(surf, c, k.vary(0.14, 0.5), k.vary(0.02, 0.16), k.vary(0.12, 0.36), px, y, pz, t);
      }
    };
    heap(-0.75, -0.75, 0.62, 0.62, 80);
    heap(0.15, 0.25, 0.36, 0.26, 26);
    // Burnt-out car.
    k.at(0.68, 0.03, -0.82, -0.35, () => {
      const c = 0x6b4a38;
      k.box(S.Rust, c, 0.62, 0.2, 1.34, 0, 0.24, 0, { r: 0.05 });
      k.box(S.Rust, c, 0.58, 0.04, 0.5, 0, 0.53, -0.08, { r: 0.02 });
      for (const s of [-1, 1]) {
        k.beam(S.Rust, c, [s * 0.27, 0.33, 0.32], [s * 0.26, 0.53, 0.16], 0.035);
        k.beam(S.Rust, c, [s * 0.27, 0.33, -0.44], [s * 0.26, 0.53, -0.32], 0.035);
        k.beam(S.Rust, c, [s * 0.28, 0.33, -0.05], [s * 0.27, 0.53, -0.06], 0.03);
        for (const t of [-0.42, 0.42]) k.cyl(S.Rust, 0x4a352a, 0.09, 0.09, 0.08, s * 0.3, 0.1, t, { rz: Math.PI / 2, seg: 14 });
      }
      k.box(S.Rubber, 0x17130f, 0.5, 0.05, 0.66, 0, 0.345, -0.06);
      k.box(S.Rust, c, 0.56, 0.02, 0.36, 0.03, 0.39, 0.46, { rx: 0.22, wear: 0.5 });
    });
    k.drum(-0.95, 0.03, 0.55, P.rust, { lying: 0.2, wear: 0.9 });
    k.drum(-0.9, 0.03, 0.95, 0x35506e, { lying: -0.1, wear: 0.9 });
    k.drum(-0.92, 0.3, 0.76, P.olive, { lying: 0.05, wear: 0.9 });
    // Crane: post, boom, magnet with a bent plate stuck to it.
    k.cyl(S.Concrete, P.concreteDark, 0.24, 0.26, 0.16, 1.1, 0.08, 0.9, { seg: 16 });
    k.cyl(S.Paint, P.yellow, 0.055, 0.075, 2.35, 1.1, 1.2, 0.9, { seg: 14, wear: 0.65 });
    k.beam(S.Paint, P.yellow, [1.35, 2.34, 0.9], [-0.28, 2.34, 0.9], 0.09, { wear: 0.65 });
    k.beam(S.Paint, P.yellow, [1.1, 1.75, 0.9], [0.45, 2.32, 0.9], 0.05, { wear: 0.65 });
    k.box(S.Paint, 0x4b4f4a, 0.26, 0.2, 0.2, 1.36, 2.2, 0.9, { wear: 0.6 });
    k.bar(S.Steel, P.dark, [-0.2, 2.3, 0.9], [-0.2, 1.75, 0.9], 0.009);
    k.cyl(S.Paint, 0x3c3e3a, 0.2, 0.24, 0.09, -0.2, 1.7, 0.9, { seg: 22, wear: 0.5 });
    k.box(S.Sheet, P.sheet, 0.36, 0.02, 0.26, -0.18, 1.62, 0.92, { rx: 0.3, rz: 0.2, wear: 0.7 });
    // Bale press.
    k.at(0.98, 0.03, 0.05, 0, () => {
      k.box(S.Paint, 0x3f5a52, 0.66, 0.36, 0.56, 0, 0.2, 0, { wear: 0.6 });
      for (const s of [-1, 1]) k.box(S.Paint, 0x3f5a52, 0.07, 0.72, 0.09, s * 0.29, 0.62, 0, { wear: 0.6 });
      k.box(S.Paint, P.yellow, 0.66, 0.12, 0.2, 0, 0.98, 0, { wear: 0.6 });
      k.cyl(S.Steel, 0x9a9a94, 0.04, 0.04, 0.36, 0, 0.76, 0, { seg: 12 });
      k.box(S.Paint, P.dark, 0.46, 0.05, 0.4, 0, 0.58, 0, { wear: 0.6 });
    });
    k.box(S.Rust, 0x7b5a3c, 0.32, 0.28, 0.3, 0.4, 0.17, 1.1, { ry: 0.3, wear: 0.6 });
    k.box(S.Rust, 0x6d6a66, 0.3, 0.26, 0.3, 0.02, 0.16, 1.18, { ry: -0.2, wear: 0.6 });
  },
};

export const BUILDERS: Partial<Record<StructureKind, Build>> = { ...economy, ...defenceModels, ...deviceModels };

/** Kinds that have a detailed model here (walls and watchtowers are dressed separately: see fort.ts). */
export const BUILDING_KINDS = Object.keys(BUILDERS) as StructureKind[];

export function buildBuilding(kind: StructureKind, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, kind.length * 31 + kind.charCodeAt(0));
  BUILDERS[kind]!(k);
  return k.done();
}
