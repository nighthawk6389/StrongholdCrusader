import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUNKER_H, FLOOR_H, HOUSES, POST_H, TANK_H } from '../../sim/land';
import { buildHouse, buildLeaf } from './houses';
import { Kit, PAINT as P } from './kit';
import { LINE_SHAPES } from './lines';
import { BOULDERS, buildBoulder } from './nature';
import { Surface as S } from './surfaces';
import { buildVehiclePart } from './vehicles';

/**
 * What stands about on the big maps: village houses, ruins, walls, wrecks, tanks and pipes. One tile is one unit
 * (2 m); models are centred on their footprint with the front toward +z, w along x, exactly as high as the rules say.
 */
type Build = (k: Kit) => void;
type V3 = [number, number, number];

const PI = Math.PI;
const at = (x: number, z: number, ry: number, k: Kit, f: () => void): void => k.at(x, 0, z, ry, f);

function wheel(k: Kit, x: number, y: number, z: number, r: number, w: number, flat = 0): void {
  k.cyl(S.Rubber, P.rubber, r, r, w, x, y - flat, z, { rx: PI / 2, seg: 14 });
  k.cyl(S.Rust, 0x6a6258, r * 0.55, r * 0.55, w + 0.012, x, y - flat, z, { rx: PI / 2, seg: 10, wear: 0.8 });
}

/** A house w by d tiles with this many floors. */
function house(k: Kit, w: number, d: number, floors: number): void {
  const high = FLOOR_H[floors];
  const [W, D] = [w - 0.12, d - 0.12];
  k.box(S.Block, 0xa08f74, W + 0.06, 0.5, D + 0.06, 0, 0, 0, { r: 0.02, wear: 0.4 });
  k.box(S.Plaster, P.plaster, W, high + 0.2, D, 0, high / 2 - 0.1, 0, { r: 0.02, wear: 0.35 });
  k.box(S.Dirt, 0xb49a70, W - 0.1, 0.03, D - 0.1, 0, high + 0.003, 0);
  k.parapet(0, high - 0.02, 0, W, D, 0.33, S.Plaster, P.plasterWarm, 0.12);
  if (floors > 1) k.box(S.Plaster, P.plasterWarm, W + 0.05, 0.08, D + 0.05, 0, FLOOR_H[1] - 0.1, 0, { r: 0.015 });
  // Beam ends poking out under the roof.
  k.sides((i) => {
    const [run, out] = i & 1 ? [D, W / 2] : [W, D / 2];
    for (let x = -run / 2 + 0.35; x < run / 2 - 0.2; x += 0.46) k.box(S.Wood, P.woodDark, 0.07, 0.07, 0.2, x, high - 0.14, out + 0.06, { wear: 0.5 });
    const n = Math.max(1, Math.round((run - 0.8) / 1.25));
    for (let f = 0; f < floors; f++) {
      const y = (f ? FLOOR_H[1] : 0) + 0.86;
      for (let j = 0; j < n; j++) {
        const x = (j - (n - 1) / 2) * ((run - 0.7) / n);
        if (f === 0 && i === 0 && j === (n > 1 ? 1 : 0)) {
          k.door(x, 0.02, out + 0.005, 0.5, 0.98, 'wood', [0x3f6a73, 0x7a4f35, 0x55683f][floors + (w % 2)]);
          k.box(S.Block, 0xa08f74, 0.78, 0.07, 0.3, x, 0.03, out + 0.16, { wear: 0.4 });
          continue;
        }
        if (k.rnd() < 0.18) continue;
        k.window(x, y, out + 0.005, 0.4, 0.5, { shutters: k.rnd() < 0.6 ? 0x4c6b70 : undefined, bars: f === 0 && k.rnd() < 0.5, frame: P.woodDark, lit: k.rnd() < 0.3 });
        k.box(S.Block, 0xb3a486, 0.56, 0.05, 0.12, x, y - 0.29, out + 0.05, { wear: 0.3 });
      }
    }
    if (i === 1) k.ac(run / 2 - 0.45, high - 0.5, out + 0.005, 0.9);
    // A stain down the wall from the roof spout.
    k.box(S.Wood, P.woodDark, 0.09, 0.07, 0.34, run / 2 - 0.3, high - 0.02, out + 0.12, { wear: 0.6 });
  });
  k.at(-W / 2 + 0.5, high, -D / 2 + 0.5, 0, () => k.waterTank(0, 0, 0, 0.24, 0.42, 0x3a3c3b));
  k.dish(W / 2 - 0.42, high, -D / 2 + 0.42, 0.22, 0.6);
  k.antenna(W / 2 - 0.3, high, -D / 2 + 0.8, 0.9);
}

/** Stairs over n tiles, high at the back (-z), with a step over whatever parapet is up there. */
function stairs(k: Kit, n: number, high: number, steel: boolean): void {
  const count = Math.round(high / 0.155);
  for (let i = 0; i < count; i++) {
    const y = (high * (i + 1)) / count;
    const z = n / 2 - (n * (i + 0.5)) / count;
    const run = n / count;
    if (steel) k.box(S.Steel, 0x6f6c62, 0.78, 0.03, run + 0.02, 0, y - 0.015, z, { wear: 0.6, r: 0.004 });
    else k.box(S.Block, 0xb09c7c, 0.86, y + 0.12, run + 0.006, 0, y / 2 - 0.06, z, { r: 0.012, wear: 0.35 });
  }
  if (steel) {
    for (const x of [-0.42, 0.42]) {
      k.beam(S.Rust, 0x6d5a48, [x, 0, n / 2], [x, high, -n / 2], 0.07);
      k.beam(S.Paint, P.yellow, [x, 0.5, n / 2], [x, high + 0.5, -n / 2], 0.035, { wear: 0.6 });
      for (let j = 0; j <= 3; j++) {
        const t = j / 3;
        k.bar(S.Paint, P.yellow, [x, high * t, n / 2 - n * t], [x, high * t + 0.5, n / 2 - n * t], 0.015, { wear: 0.6 });
      }
    }
    k.beam(S.Rust, 0x6d5a48, [-0.36, 0, 0], [-0.36, high * 0.5, 0], 0.06);
    k.beam(S.Rust, 0x6d5a48, [0.36, 0, 0], [0.36, high * 0.5, 0], 0.06);
  } else {
    k.box(S.Plaster, P.plasterWarm, 0.08, 0.34, 0.24, -0.4, high + 0.1, -n / 2, { wear: 0.3 });
    k.box(S.Plaster, P.plasterWarm, 0.08, 0.34, 0.24, 0.4, high + 0.1, -n / 2, { wear: 0.3 });
  }
  // Over the edge.
  k.box(steel ? S.Steel : S.Wood, steel ? 0x6f6c62 : P.wood, 0.7, 0.05, 0.42, 0, high + 0.33, -n / 2 - 0.12, { wear: 0.5 });
  k.box(steel ? S.Steel : S.Wood, steel ? 0x6f6c62 : P.wood, 0.7, 0.05, 0.24, 0, high + 0.17, -n / 2 - 0.42, { wear: 0.5 });
}

/** The rest of a car: body panels on a rusty floor, everything glass long gone. */
function carWreck(k: Kit, long: number, kind: 'car' | 'pickup'): void {
  const body = 0xc9c2b4;
  const L = long / 2;
  k.box(S.Rust, 0x5a3d2a, long - 0.06, 0.1, 0.74, 0, 0.17, 0, { wear: 0.8 });
  k.hull(S.Paint, body, [[-L, 0.17, -0.42], [-L, 0.17, 0.42], [-L, 0.42, 0.4], [-L, 0.42, -0.4], [L, 0.15, -0.4], [L, 0.15, 0.4], [L - 0.05, 0.37, 0.37], [L - 0.05, 0.37, -0.37], [-0.5, 0.45, 0.42], [-0.5, 0.45, -0.42], [0.45, 0.43, 0.41], [0.45, 0.43, -0.41]], { bevel: 0.03, wear: 0.85 });
  const [c0, c1] = kind === 'car' ? [-0.62, 0.36] : [-0.12, 0.42];
  // Cabin: posts and a roof, dark inside.
  k.box(S.Cloth, 0x1a1816, c1 - c0 + 0.14, 0.24, 0.68, (c0 + c1) / 2, 0.52, 0);
  k.box(S.Paint, body, c1 - c0 - 0.16, 0.035, 0.68, (c0 + c1) / 2 - 0.02, 0.69, 0, { wear: 0.9, r: 0.015 });
  for (const z of [-0.35, 0.35]) {
    k.beam(S.Paint, body, [c1 + 0.16, 0.42, z * 1.08], [c1 - 0.1, 0.69, z], 0.04, { wear: 0.8 });
    k.beam(S.Paint, body, [c0 - (kind === 'car' ? 0.16 : 0), 0.42, z * 1.08], [c0 + 0.05, 0.69, z], 0.05, { wear: 0.8 });
    k.beam(S.Paint, body, [(c0 + c1) / 2, 0.42, z * 1.08], [(c0 + c1) / 2, 0.69, z], 0.035, { wear: 0.8 });
    k.box(S.Rust, 0x4c3224, 0.5, 0.012, 0.03, -0.1, 0.33, z * 1.21, { wear: 1 });
  }
  if (kind === 'pickup') {
    k.box(S.Rust, 0x3a2a20, 0.74, 0.02, 0.66, -0.6, 0.43, 0);
    for (const z of [-0.37, 0.37]) k.box(S.Paint, body, 0.8, 0.14, 0.04, -0.6, 0.48, z, { wear: 0.8 });
    k.box(S.Paint, body, 0.04, 0.14, 0.72, -0.98, 0.48, 0, { wear: 0.8 });
    k.tyre(-0.65, 0.44, 0.05, 0.17);
  }
  for (const [x, z, f] of [[-0.62, -0.38, 0.03], [0.62, 0.38, 0.05], [-0.62, 0.38, 0], [0.62, -0.38, 0.06]]) wheel(k, x, 0.17, z, 0.17, 0.12, f);
  k.box(S.Steel, 0x55524a, 0.04, 0.08, 0.72, L - 0.01, 0.22, 0, { wear: 0.6 });
  k.ball(S.Glass, P.glass, 0.05, L - 0.03, 0.31, 0.29, { seg: 8 });
  k.ball(S.Glass, P.glass, 0.05, L - 0.03, 0.31, -0.29, { seg: 8 });
}

function blocks(k: Kit, w: number, d: number, high: number, n: number): void {
  for (let i = 0; i < n; i++) k.box(S.Block, 0xa3957c, k.vary(0.12, 0.3), k.vary(0.08, 0.16), k.vary(0.1, 0.22), k.vary(-w, w) / 2, k.vary(0.02, high), k.vary(-d, d) / 2, { ry: k.vary(0, 3), rx: k.vary(-0.4, 0.4), wear: 0.4 });
}

const pieces: Record<string, Build> = {
  car: (k) => carWreck(k, 1.95, 'car'),
  pickup: (k) => carWreck(k, 1.98, 'pickup'),

  truck(k) {
    k.box(S.Rust, 0x4a3426, 2.8, 0.12, 0.5, 0, 0.32, 0, { wear: 0.8 });
    // Cab.
    k.hull(S.Paint, 0xc4bda9, [[0.62, 0.3, -0.46], [0.62, 0.3, 0.46], [1.42, 0.3, -0.46], [1.42, 0.3, 0.46], [1.42, 0.78, 0.45], [1.42, 0.78, -0.45], [1.3, 1.18, 0.41], [1.3, 1.18, -0.41], [0.66, 1.22, 0.42], [0.66, 1.22, -0.42]], { bevel: 0.03, wear: 0.8 });
    k.box(S.Glass, 0x15181a, 0.02, 0.3, 0.72, 1.372, 0.98, 0, { rz: 0.29 });
    for (const z of [-0.447, 0.447]) k.box(S.Glass, 0x15181a, 0.42, 0.26, 0.02, 0.98, 0.95, z);
    // Load bed with ribs, some canvas left on them.
    k.box(S.Wood, P.wood, 2.02, 0.06, 0.96, -0.45, 0.44, 0, { wear: 0.6 });
    for (const z of [-0.47, 0.47]) for (const y of [0.55, 0.7]) k.box(S.Wood, P.woodDark, 2.02, 0.1, 0.035, -0.45, y, z, { wear: 0.5 });
    k.box(S.Wood, P.woodDark, 0.035, 0.28, 0.94, -1.45, 0.62, 0, { wear: 0.5 });
    for (let i = 0; i < 4; i++) k.pipe(S.Rust, 0x6b4a34, [[-1.35 + i * 0.6, 0.7, -0.45], [-1.35 + i * 0.6, 1.12, -0.42], [-1.35 + i * 0.6, 1.24, 0], [-1.35 + i * 0.6, 1.12, 0.42], [-1.35 + i * 0.6, 0.7, 0.45]], 0.018);
    k.grid(S.Canvas, P.canvas, 14, 10, (u, v, o) => {
      const a = (v - 0.5) * 2;
      o[0] = -1.38 + u * 1.25;
      o[1] = 1.26 - Math.abs(a) ** 3 * 0.45 + Math.sin(u * 9) * 0.02;
      o[2] = a * 0.46;
    }, { both: true });
    k.crate(-0.2, 0.47, 0.1, 0.4, 0.3, 0.36, 0.2);
    for (const x of [1.0, -0.5, -1.05]) for (const z of [-0.4, 0.4]) wheel(k, x, 0.24, z, 0.24, 0.16, x > 0 && z > 0 ? 0.07 : 0);
    k.box(S.Steel, 0x5a564c, 0.06, 0.14, 0.92, 1.45, 0.3, 0, { wear: 0.7 });
  },

  bus(k) {
    const body = 0xc6bda6;
    k.box(S.Rust, 0x4a3426, 4.7, 0.14, 0.8, 0, 0.26, 0, { wear: 0.8 });
    k.box(S.Paint, body, 4.86, 0.52, 0.94, 0, 0.56, 0, { r: 0.05, wear: 0.8 });
    k.box(S.Paint, body, 4.8, 0.14, 0.92, 0, 1.36, 0, { r: 0.06, wear: 0.9 });
    k.box(S.Cloth, 0x171514, 4.6, 0.52, 0.8, 0, 1.02, 0);
    k.box(S.Paint, 0x9a4b36, 4.88, 0.07, 0.95, 0, 0.62, 0, { wear: 0.9 });
    for (const z of [-0.455, 0.455]) {
      for (let i = 0; i <= 7; i++) k.box(S.Paint, body, 0.07, 0.52, 0.04, -2.38 + i * 0.68, 1.04, z, { wear: 0.8 });
      for (let i = 0; i < 7; i++) if (k.rnd() < 0.4) k.box(S.Glass, P.glass, 0.6, k.vary(0.2, 0.46), 0.015, -2.04 + i * 0.68, 0.98, z);
    }
    for (const x of [-2.41, 2.41]) for (const z of [-0.4, 0.4]) k.box(S.Paint, body, 0.05, 0.52, 0.08, x, 1.04, z, { wear: 0.8 });
    for (const x of [-1.5, 1.6]) for (const z of [-0.4, 0.4]) wheel(k, x, 0.24, z, 0.24, 0.16, z > 0 ? 0.08 : 0.03);
    k.box(S.Sheet, 0x8b7f68, 1.1, 0.12, 0.6, -0.8, 1.48, 0, { wear: 0.6 });
  },

  container(k) {
    k.box(S.Sheet, 0xd0cbc0, 2.92, 1.2, 0.94, 0, 0.7, 0, { r: 0.01, wear: 0.5 });
    // Pressed ribs, corner posts, doors at one end.
    for (const z of [-0.475, 0.475]) for (let i = 0; i < 15; i++) k.box(S.Paint, 0xd0cbc0, 0.09, 1.08, 0.035, -1.33 + i * 0.19, 0.7, z, { wear: 0.6, r: 0.008 });
    for (const x of [-1.45, 1.45]) for (const z of [-0.45, 0.45]) k.box(S.Paint, 0xb3ada0, 0.1, 1.32, 0.1, x, 0.68, z, { wear: 0.7 });
    for (const y of [0.06, 1.3]) for (const z of [-0.45, 0.45]) k.box(S.Paint, 0xb3ada0, 2.9, 0.09, 0.08, 0, y, z, { wear: 0.7 });
    for (const z of [-0.28, -0.12, 0.12, 0.28]) k.bar(S.Steel, 0x8a877e, [1.51, 0.12, z], [1.51, 1.26, z], 0.016, { wear: 0.6 });
    k.box(S.Paint, 0xb3ada0, 0.03, 1.18, 0.02, 1.49, 0.7, 0, { wear: 0.7 });
    k.box(S.Paint, P.white, 0.5, 0.16, 0.01, 0.7, 1.02, 0.496, { wear: 0.7 });
  },

  crates(k) {
    k.pallet(0, 0, 0, 0.1, 0.86, 0.8);
    k.crate(-0.18, 0.08, -0.12, 0.42, 0.34, 0.44, 0.1);
    k.crate(0.24, 0.08, 0.14, 0.36, 0.42, 0.4, -0.15, P.oliveDark);
    k.ammo(-0.2, 0.42, -0.1, 0.4);
    k.ammo(-0.18, 0.08, 0.28, 1.4);
  },

  stack(k) {
    k.pallet(0, 0, 0, 0, 0.9, 0.86);
    k.crate(-0.22, 0.08, -0.2, 0.44, 0.42, 0.42, 0.04);
    k.crate(0.22, 0.08, -0.18, 0.4, 0.42, 0.42, -0.05, P.oliveDark);
    k.crate(0.0, 0.08, 0.24, 0.5, 0.36, 0.38, 0.06);
    k.crate(-0.05, 0.5, -0.12, 0.52, 0.46, 0.44, 0.22);
    k.ammo(0.12, 0.44, 0.26, 0.2);
  },

  barrels(k) {
    for (const [x, z, c] of [[-0.24, -0.2, P.rust], [0.18, -0.24, 0x4d5b62], [0.0, 0.16, 0x7a5a2e], [0.34, 0.12, P.oliveDark]] as const) k.drum(x, 0, z, c, { wear: 0.6 });
    k.drum(-0.3, 0.02, 0.3, P.rust, { lying: 0.5, wear: 0.8 });
  },

  hay(k) {
    for (const [x, y, z, ry] of [[-0.2, 0.15, 0, 0], [0.24, 0.15, 0.02, 0.1], [0, 0.42, 0, 1.5]] as const) {
      k.box(S.Bark, 0xc2a357, 0.4, 0.28, 0.82, x, y, z, { ry, r: 0.04, wear: 0.1 });
      for (const o of [-0.2, 0.2]) k.at(x, y, z, ry, () => k.box(S.Canvas, 0x7d6536, 0.41, 0.29, 0.02, 0, 0, o));
    }
  },

  well(k) {
    k.cyl(S.Block, 0xa3957c, 0.44, 0.46, 0.44, 0, 0.22, 0, { seg: 22 });
    k.cyl(S.Rubber, 0x0c0d0d, 0.33, 0.33, 0.02, 0, 0.445, 0, { seg: 18 });
    k.ring(S.Block, 0xb3a486, 0.4, 0.05, 0, 0.44, 0, { rx: PI / 2, seg: 22 });
    for (const x of [-0.42, 0.42]) k.box(S.Wood, P.woodDark, 0.07, 1.1, 0.07, x, 0.55, 0, { wear: 0.4 });
    k.bar(S.Wood, P.wood, [-0.46, 1.02, 0], [0.46, 1.02, 0], 0.035);
    k.bar(S.Canvas, 0xb8a67c, [0, 1.0, 0], [0, 0.55, 0], 0.008);
    k.cyl(S.Rust, 0x6b6a64, 0.09, 0.07, 0.14, 0, 0.52, 0, { seg: 12 });
    k.sheetRoof(0, 1.1, 0, 1.1, 0.8, 0.12, 0x9a7a55);
  },

  stall(k) {
    for (const x of [-0.92, 0.92]) for (const z of [-0.42, 0.42]) k.box(S.Wood, P.woodDark, 0.05, z > 0 ? 1.12 : 1.32, 0.05, x, z > 0 ? 0.56 : 0.66, z, { wear: 0.4 });
    k.box(S.Wood, P.wood, 1.84, 0.05, 0.62, 0, 0.46, 0.08, { wear: 0.4 });
    k.box(S.Wood, P.woodDark, 1.84, 0.4, 0.03, 0, 0.24, 0.36, { wear: 0.5 });
    // Awning in faded stripes.
    for (let i = 0; i < 6; i++) k.grid(S.Canvas, i & 1 ? 0xc9bfa4 : 0x9a4b36, 3, 8, (u, v, o) => {
      o[0] = -0.96 + (i + u) * 0.32;
      o[1] = 1.34 - v * 0.24 - Math.sin(v * PI) * 0.07 - (v > 0.94 ? 0.06 : 0);
      o[2] = -0.46 + v * 1.02;
    }, { both: true });
    for (let i = 0; i < 5; i++) {
      k.box(S.Wood, P.wood, 0.3, 0.08, 0.36, -0.7 + i * 0.35, 0.52, 0.1, { wear: 0.3 });
      for (let j = 0; j < 5; j++) k.ball(S.Skin, [0xb5532b, 0xc79a32, 0x6b7a35, 0x8c3a2c, 0xa67c42][i], 0.05, -0.79 + i * 0.35 + (j % 3) * 0.09, 0.58, 0.02 + Math.floor(j / 3) * 0.12, { seg: 7 });
    }
    k.sack(-0.7, 0, -0.2, 0.4);
    k.sack(-0.4, 0, -0.25, 1.4);
  },

  /** A builder's skip, full of what came off the houses. */
  skip(k) {
    const [L, H, D] = [1.72, 0.56, 0.84];
    const c = 0xc9c6ba;
    k.box(S.Paint, c, L - 0.34, 0.05, D - 0.08, 0, 0.09, 0, { wear: 0.8 });
    // Long sides, slanting ends, a rim, ribs, and lugs to lift it by.
    for (const s of [-1, 1]) {
      k.box(S.Paint, c, L - 0.2, H - 0.08, 0.04, 0, 0.09 + (H - 0.08) / 2, s * (D / 2 - 0.02), { wear: 0.8 });
      k.box(S.Paint, c, 0.05, H + 0.02, D - 0.06, s * (L / 2 - 0.14), 0.09 + (H - 0.08) / 2, 0, { rz: -s * 0.36, wear: 0.8 });
      k.box(S.Paint, c, L, 0.06, 0.07, 0, H + 0.03, s * (D / 2 - 0.01), { r: 0.012, wear: 0.7 });
      k.box(S.Paint, c, 0.07, 0.06, D, s * (L / 2 - 0.03), H + 0.03, 0, { r: 0.012, wear: 0.7 });
      if (k.lod) continue;
      for (const x of [-0.45, 0, 0.45]) k.box(S.Paint, c, 0.05, H - 0.1, 0.045, x, 0.09 + (H - 0.08) / 2, s * (D / 2 + 0.012), { wear: 0.8 });
      for (const x of [-0.62, 0.62]) k.cyl(S.Rust, P.rust, 0.035, 0.035, 0.09, x, H - 0.06, s * (D / 2 + 0.04), { rx: PI / 2, seg: 10 });
    }
    k.grid(S.Dirt, 0x8d7a60, 9, 5, (u, v, o) => {
      o[0] = (u - 0.5) * (L - 0.16);
      o[1] = H - 0.1 + Math.sin(u * PI) * Math.sin(v * PI) * 0.2 + Math.sin(u * 17 + v * 9) * 0.02;
      o[2] = (v - 0.5) * (D - 0.1);
    });
    if (k.lod) return;
    for (let i = 0; i < 15; i++) k.box(i % 3 ? S.Block : S.Plaster, [0xa9825f, 0xb09c7c, 0xc4b79c][i % 3], k.vary(0.09, 0.2), k.vary(0.05, 0.1), k.vary(0.07, 0.13), k.vary(-0.62, 0.62), H + k.vary(-0.02, 0.09), k.vary(-0.25, 0.25), { rx: k.vary(-0.6, 0.6), ry: k.vary(0, 3), rz: k.vary(-0.5, 0.5), wear: 0.5 });
    k.beam(S.Wood, P.wood, [-0.3, H - 0.05, 0.1], [0.72, H + 0.3, -0.24], 0.06, { wear: 0.6 });
    k.beam(S.Wood, P.woodDark, [-0.1, H - 0.02, -0.18], [-0.86, H + 0.24, 0.2], 0.05, { wear: 0.6 });
    k.sack(0.3, H + 0.02, 0.12, 0.6);
  },

  /** A concrete tub with something green in it. */
  planter(k) {
    k.box(S.Concrete, 0xb7ab94, 0.86, 0.4, 0.86, 0, 0.2, 0, { r: 0.04, wear: 0.5 });
    k.box(S.Concrete, 0xc3b8a2, 0.92, 0.07, 0.92, 0, 0.42, 0, { r: 0.02, wear: 0.5 });
    k.box(S.Dirt, 0x5f4c36, 0.74, 0.03, 0.74, 0, 0.45, 0);
    k.leaves(0, 0.66, 0, 0.42, 0.24, 0.42, k.lod ? 60 : 200, 0.12, 0x66783f);
    k.leaves(0.12, 0.82, -0.08, 0.24, 0.16, 0.24, k.lod ? 16 : 60, 0.1, 0x74874a);
    if (k.lod) return;
    for (let i = 0; i < 9; i++) k.ball(S.Cloth, i & 1 ? 0xb5523c : 0xd8b34a, 0.03, k.vary(-0.32, 0.32), k.vary(0.74, 0.9), k.vary(-0.32, 0.32), { seg: 6 });
  },

  /** What came down off a house: blocks, plaster, a bit of a beam. */
  rubble(k) {
    k.grid(S.Dirt, 0x9a876a, 9, 9, (u, v, o) => {
      const [x, z] = [u - 0.5, v - 0.5];
      const d = Math.min(1, Math.hypot(x, z) * 2);
      o[0] = x * 1.04;
      o[1] = 0.4 * (1 - d * d) + Math.sin(u * 11 + v * 7) * 0.02 * (1 - d) - 0.02;
      o[2] = z * 1.04;
    });
    for (let i = 0; i < (k.lod ? 8 : 30); i++) {
      const a = i * 2.4;
      const r = 0.1 + 0.36 * Math.sqrt((i % 11) / 11);
      const y = 0.42 * (1 - (r * 2) ** 2) + 0.02;
      const big = i < 8;
      k.box(i % 4 === 1 ? S.Plaster : i % 4 === 3 ? S.Concrete : S.Block, [0xb09c7c, 0xc9b894, 0xa9825f, 0xa89f8e][i % 4], big ? k.vary(0.2, 0.32) : k.vary(0.07, 0.15), big ? k.vary(0.1, 0.17) : k.vary(0.05, 0.08), big ? k.vary(0.15, 0.24) : k.vary(0.06, 0.1), Math.sin(a) * r, Math.max(0.04, y), Math.cos(a) * r, { rx: k.vary(-0.5, 0.5), ry: k.vary(0, 3), rz: k.vary(-0.5, 0.5), wear: 0.5 });
    }
    k.beam(S.Wood, P.woodDark, [-0.42, 0.06, 0.24], [0.34, 0.52, -0.14], 0.07, { wear: 0.7 });
    if (!k.lod) for (const [x, z] of [[0.1, 0.1], [0.18, 0.02]]) k.bar(S.Rust, P.rust, [x, 0.2, z], [x + 0.1, 0.62, z + 0.05], 0.008);
  },

  silo(k) {
    k.cyl(S.Sheet, 0xb9b5a8, 0.88, 0.88, 3.5, 0, 1.95, 0, { seg: 26, wear: 0.4 });
    for (let i = 0; i < 6; i++) k.ring(S.Sheet, 0x9d998d, 0.885, 0.02, 0, 0.45 + i * 0.6, 0, { rx: PI / 2, seg: 26 });
    k.cyl(S.Sheet, 0xa9a598, 0.08, 0.92, 0.5, 0, 3.94, 0, { seg: 26, wear: 0.4 });
    k.cyl(S.Concrete, P.concreteDark, 0.96, 1.0, 0.24, 0, 0.1, 0, { seg: 26 });
    k.at(0, 0, 0, 0.6, () => k.ladder(0, 0, 0.92, 3.7));
    k.pipe(S.Rust, 0x7a6a55, [[0.2, 4.1, 0], [0.7, 3.9, 0.5], [0.93, 3.2, 0.5], [0.95, 0.1, 0.5]], 0.05);
  },

  stackpipe(k) {
    k.box(S.Concrete, P.concreteDark, 0.98, 0.5, 0.98, 0, 0.2, 0, { r: 0.03 });
    k.cyl(S.Sheet, 0xa8a294, 0.2, 0.26, 5.6, 0, 3.2, 0, { seg: 18, wear: 0.4 });
    for (const y of [5.0, 5.5]) k.cyl(S.Paint, 0xa24a38, 0.215, 0.22, 0.25, 0, y, 0, { seg: 18, wear: 0.5 });
    k.cyl(S.Rust, 0x2a221d, 0.24, 0.21, 0.14, 0, 6.02, 0, { seg: 18 });
    for (let i = 0; i < 3; i++) k.bar(S.Steel, 0x77736a, [0, 4.4, 0], [Math.cos(i * 2.1) * 0.46, 0.45, Math.sin(i * 2.1) * 0.46], 0.008);
    k.at(0, 0, 0, 1.2, () => k.ladder(0, 0.4, 0.27, 5));
  },

  pumpjack(k) {
    k.box(S.Concrete, P.concreteDark, 2.86, 0.14, 0.86, 0, 0.05, 0, { r: 0.02 });
    for (const z of [-0.22, 0.22]) for (const s of [-1, 1]) k.beam(S.Paint, 0xb06a35, [s * 0.32, 0.1, z * 1.3], [0, 1.18, z * 0.4], 0.07, { wear: 0.7 });
    k.at(0, 1.22, 0, 0, () => {
      k.box(S.Paint, 0xb06a35, 2.3, 0.14, 0.12, 0.05, 0, 0, { wear: 0.7 });
      // The horse's head.
      k.hull(S.Paint, 0xb06a35, [[1.1, -0.34, -0.07], [1.1, -0.34, 0.07], [1.38, -0.22, -0.07], [1.38, -0.22, 0.07], [1.42, 0.12, -0.07], [1.42, 0.12, 0.07], [1.1, 0.3, -0.07], [1.1, 0.3, 0.07]], { bevel: 0.015, wear: 0.7 });
    }, 0, -0.14);
    k.bar(S.Steel, 0x6d6a60, [1.36, 0.94, 0], [1.36, 0.1, 0], 0.014);
    k.cyl(S.Rust, 0x6b4f3a, 0.09, 0.12, 0.4, 1.36, 0.26, 0, { seg: 12 });
    for (const z of [-0.2, 0.2]) {
      k.bar(S.Paint, 0x8d5a30, [-1.0, 1.36, z * 0.5], [-0.72, 0.46, z], 0.03, { wear: 0.6 });
      k.box(S.Rust, 0x5d4636, 0.26, 0.5, 0.09, -0.72, 0.4, z * 1.35, { r: 0.05, wear: 0.7 });
    }
    k.box(S.Paint, 0x5b6250, 0.5, 0.4, 0.4, -1.12, 0.34, 0, { wear: 0.6, r: 0.03 });
    k.pipe(S.Rust, 0x6b4f3a, [[1.36, 0.36, 0.05], [1.2, 0.36, 0.34], [0.6, 0.22, 0.5], [-1.4, 0.2, 0.5]], 0.035);
  },

  mast(k) {
    k.box(S.Concrete, P.concreteDark, 0.9, 0.3, 0.9, 0, 0.1, 0, { r: 0.03 });
    const legs = [0, 1, 2].map((i) => [Math.cos(i * 2.094) * 0.24, Math.sin(i * 2.094) * 0.24]);
    for (const [x, z] of legs) k.bar(S.Paint, 0xb0553c, [x, 0.2, z], [x * 0.5, 6, z * 0.5], 0.022, { wear: 0.5 });
    for (let j = 0; j < 14; j++) {
      const [a, b] = [0.3 + j * 0.4, 0.3 + (j + 1) * 0.4];
      const f = (y: number): number => 1 - (0.5 * y) / 6;
      legs.forEach(([x, z], i) => {
        const [x2, z2] = legs[(i + 1) % 3];
        k.bar(S.Paint, j % 4 < 2 ? 0xb0553c : P.white, [x * f(a), a, z * f(a)], [x2 * f(b), b, z2 * f(b)], 0.009, { wear: 0.5 });
      });
    }
    k.dish(0.1, 4.2, 0.12, 0.3, 0.8);
    k.dish(-0.1, 3.3, -0.1, 0.22, 3.6);
    k.antenna(0, 5.9, 0, 1.1);
    k.ball(S.Lamp, 0xd0402c, 0.05, 0, 6.05, 0, { seg: 8 });
  },

  digger(k) {
    // Tracks.
    for (const z of [-0.62, 0.62]) {
      k.box(S.Rubber, 0x2a2826, 2.0, 0.36, 0.36, -0.2, 0.2, z, { r: 0.15 });
      for (let i = 0; i < 5; i++) k.cyl(S.Rust, 0x5b5046, 0.13, 0.13, 0.38, -0.95 + i * 0.38, 0.19, z, { rx: PI / 2, seg: 12 });
    }
    k.cyl(S.Steel, 0x4a4740, 0.4, 0.46, 0.18, -0.2, 0.46, 0, { seg: 18 });
    k.box(S.Paint, P.yellow, 1.5, 0.5, 1.2, -0.45, 0.8, 0, { r: 0.05, wear: 0.6 });
    k.box(S.Paint, P.yellow, 0.62, 0.62, 0.5, 0.1, 1.2, 0.34, { r: 0.04, wear: 0.6 });
    k.box(S.Glass, P.glass, 0.5, 0.36, 0.52, 0.16, 1.28, 0.34);
    k.box(S.Rust, 0x4c3a2c, 0.4, 0.16, 1.0, -1.1, 1.12, 0, { wear: 0.6 });
    // Boom, arm and bucket.
    k.beam(S.Paint, P.yellow, [0.2, 0.95, -0.15], [1.0, 1.9, -0.15], 0.18, { wear: 0.6 });
    k.beam(S.Paint, P.yellow, [0.95, 1.9, -0.15], [1.42, 0.7, -0.15], 0.14, { wear: 0.6 });
    k.bar(S.Steel, 0x9c988c, [0.5, 1.05, -0.15], [0.86, 1.62, -0.15], 0.03);
    k.hull(S.Rust, 0x6b5a48, [[1.1, 0.42, -0.45], [1.1, 0.42, 0.15], [1.5, 0.74, -0.45], [1.5, 0.74, 0.15], [1.46, 0.18, -0.45], [1.46, 0.18, 0.15], [1.2, 0.12, -0.45], [1.2, 0.12, 0.15]], { bevel: 0.02, wear: 0.7 });
  },

  hauler(k) {
    k.box(S.Paint, 0xb98f35, 2.5, 0.24, 0.7, 0, 0.52, 0, { wear: 0.6 });
    // Tipper body with a lip over the cab.
    k.hull(S.Paint, 0xc79a32, [[-1.4, 0.82, -0.8], [-1.4, 0.82, 0.8], [0.5, 0.66, -0.7], [0.5, 0.66, 0.7], [-1.46, 1.24, -0.9], [-1.46, 1.24, 0.9], [0.62, 1.36, -0.9], [0.62, 1.36, 0.9]], { bevel: 0.04, wear: 0.7 });
    k.box(S.Dirt, 0x9a8464, 1.8, 0.1, 1.5, -0.4, 1.33, 0, { rz: 0.05 });
    k.box(S.Paint, 0xc79a32, 0.8, 0.07, 1.7, 0.98, 1.36, 0, { wear: 0.7 });
    k.box(S.Paint, 0xb98f35, 0.62, 0.62, 0.72, 0.98, 0.94, 0.36, { r: 0.03, wear: 0.6 });
    k.box(S.Glass, P.glass, 0.5, 0.3, 0.74, 1.05, 1.08, 0.36);
    k.box(S.Rust, 0x4c3a2c, 0.5, 0.4, 0.6, 1.0, 0.8, -0.4, { wear: 0.6 });
    for (const [x, r] of [[0.92, 0.42], [-0.85, 0.42]]) for (const z of [-0.74, 0.74]) wheel(k, x, r, z, r, 0.34, z > 0 && x > 0 ? 0.08 : 0);
    for (let i = 0; i < 5; i++) k.ball(S.Rock, 0x9a8c78, k.vary(0.1, 0.2), k.vary(-1.1, 0.3), 1.42, k.vary(-0.5, 0.5), { seg: 7 });
  },

  fuselage(k) {
    k.grid(S.Sheet, 0xb9b8ae, 40, 24, (u, v, o) => {
      const t = u * 5.7 - 2.85;
      const nose = Math.min(1, Math.max(0.12, (2.85 - t) / 1.1)) ** 0.55;
      const tail = Math.min(1, Math.max(0.2, (t + 3.6) / 2.4)) ** 0.8;
      const r = 0.47 * Math.min(nose, tail);
      const a = v * PI * 2;
      // Holed along one side.
      const dent = Math.max(0, Math.sin(u * 23) * Math.sin(v * 9) - 0.72) * 0.35;
      o[0] = t;
      o[1] = 0.53 + (1 - tail) * 0.24 + Math.cos(a) * (r - dent);
      o[2] = Math.sin(a) * (r - dent);
    }, { both: true, wear: 0.6 });
    for (let i = 0; i < 12; i++) {
      for (const z of [-1, 1]) k.box(S.Glass, 0x14181a, 0.12, 0.13, 0.03, -1.8 + i * 0.31, 0.68, z * 0.44, { r: 0.03 });
    }
    k.box(S.Glass, P.glass, 0.34, 0.16, 0.4, 2.2, 0.84, 0, { rz: -0.5 });
    k.box(S.Paint, 0x7d8b91, 3.4, 0.05, 0.96, -0.2, 0.56, 0, { wear: 0.8 });
    blocks(k, 5, 1, 0.1, 6);
    k.box(S.Rust, 0x54453a, 0.5, 0.22, 0.2, 0.9, 0.1, 0.42, { rz: 0.2 });
  },

  wing(k) {
    k.hull(S.Sheet, 0xaaa99f, [[-1.4, 0.08, -0.7], [-0.4, 0.05, 0.9], [1.42, 0.3, -0.45], [1.3, 0.28, 0.2], [-1.4, 0.24, -0.6], [-0.4, 0.2, 0.86], [1.42, 0.37, -0.4], [1.3, 0.35, 0.18]], { bevel: 0.03, wear: 0.7 });
    k.cyl(S.Sheet, 0x8d8b82, 0.24, 0.2, 0.8, -0.2, 0.24, -0.4, { rz: PI / 2, seg: 16, wear: 0.5 });
    k.cyl(S.Rust, 0x2a2521, 0.17, 0.17, 0.82, -0.2, 0.24, -0.4, { rz: PI / 2, seg: 14 });
    blocks(k, 2, 1.4, 0.08, 4);
  },

  tail(k) {
    k.hull(S.Sheet, 0xb5b4aa, [[-0.9, 0.0, -0.05], [-0.9, 0.0, 0.05], [0.6, 0.0, -0.05], [0.6, 0.0, 0.05], [-0.9, 1.48, -0.03], [-0.9, 1.48, 0.03], [-0.3, 1.5, -0.03], [-0.3, 1.5, 0.03]], { bevel: 0.015, wear: 0.6 });
    k.box(S.Paint, 0x9a4b36, 0.66, 0.26, 0.09, -0.6, 1.18, 0, { wear: 0.8 });
    k.hull(S.Sheet, 0xa5a49a, [[-0.9, 0.35, -0.5], [-0.9, 0.35, 0.5], [0.1, 0.35, -0.12], [0.1, 0.35, 0.12], [-0.9, 0.42, -0.5], [-0.9, 0.42, 0.5], [0.1, 0.42, -0.12], [0.1, 0.42, 0.12]], { bevel: 0.01, wear: 0.6 });
  },

  tank(k) {
    k.cyl(S.Concrete, P.concreteDark, 1.96, 2.0, 0.24, 0, 0.06, 0, { seg: 40 });
    k.cyl(S.Sheet, 0xc9c5b8, 1.86, 1.86, TANK_H - 0.2, 0, TANK_H / 2 - 0.02, 0, { seg: 44, wear: 0.45 });
    for (const y of [0.7, 1.3, 1.9]) k.ring(S.Sheet, 0xa8a497, 1.862, 0.018, 0, y, 0, { rx: PI / 2, seg: 40 });
    k.cyl(S.Paint, 0x9a4b36, 1.868, 1.868, 0.22, 0, 1.62, 0, { seg: 44, wear: 0.7 });
    // Gantry round the top.
    k.box(S.Steel, 0x77736a, 3.94, 0.07, 3.94, 0, TANK_H - 0.035, 0, { wear: 0.6 });
    for (const x of [-1.85, 1.85]) for (const z of [-1.85, 1.85]) {
      k.bar(S.Rust, 0x6d5a48, [x, 0, z], [x, TANK_H, z], 0.045);
      k.bar(S.Rust, 0x6d5a48, [x, TANK_H - 0.5, z], [x * 0.72, TANK_H - 0.04, z], 0.025);
    }
    k.sides(() => {
      k.bar(S.Paint, P.yellow, [-1.95, TANK_H + 0.27, 1.95], [1.95, TANK_H + 0.27, 1.95], 0.02, { wear: 0.6 });
      k.box(S.Sheet, 0x8f8b7e, 3.9, 0.2, 0.02, 0, TANK_H + 0.1, 1.95, { wear: 0.5 });
      for (let i = 0; i < 6; i++) k.bar(S.Paint, P.yellow, [-1.95 + i * 0.78, TANK_H, 1.95], [-1.95 + i * 0.78, TANK_H + 0.27, 1.95], 0.016, { wear: 0.6 });
    });
    k.cyl(S.Steel, 0x6f6c62, 0.22, 0.22, 0.12, -0.9, TANK_H + 0.04, -0.9, { seg: 16 });
    k.pipe(S.Rust, 0x7a6a55, [[-1.2, 0.3, -1.45], [-1.7, 0.3, -1.75], [-1.95, 0.25, -1.4], [-1.98, 0.22, 1.9]], 0.07);
  },

  post(k) {
    for (const x of [-0.82, 0.82]) for (const z of [-0.82, 0.82]) k.beam(S.Wood, P.woodDark, [x * 1.08, 0, z * 1.08], [x * 0.96, POST_H, z * 0.96], 0.12, { wear: 0.4 });
    k.sides(() => {
      k.beam(S.Wood, P.wood, [-0.85, 0.2, 0.84], [0.84, 1.3, 0.8], 0.06, { wear: 0.4 });
      k.beam(S.Wood, P.wood, [0.84, 1.4, 0.8], [-0.82, 2.55, 0.78], 0.06, { wear: 0.4 });
      k.box(S.Wood, P.woodDark, 1.8, 0.08, 0.08, 0, 1.36, 0.8, { wear: 0.4 });
      k.bags(0, POST_H, 0.86, 1.84, 2);
    });
    k.box(S.Wood, P.wood, 1.98, 0.09, 1.98, 0, POST_H - 0.045, 0, { wear: 0.4 });
    k.ammo(-0.6, POST_H, -0.5, 0.4);
    k.antenna(0.8, POST_H, -0.8, 1.6);
  },

  table(k) {
    k.box(S.Wood, P.wood, 0.78, 0.035, 0.6, 0, 0.385, 0, { wear: 0.6 });
    for (const x of [-0.34, 0.34]) for (const z of [-0.25, 0.25]) k.box(S.Wood, P.woodDark, 0.045, 0.38, 0.045, x, 0.19, z, { wear: 0.5 });
    k.box(S.Cloth, 0xb7a27c, 0.5, 0.008, 0.62, 0.02, 0.405, 0, { wear: 0.5 });
    if (k.lod) return;
    k.cyl(S.Sheet, 0x9a958a, 0.05, 0.035, 0.09, -0.12, 0.45, 0.05, { seg: 12 });
    for (const [x, z] of [[0.1, 0.14], [0.2, -0.1], [-0.26, -0.14]]) k.cyl(S.Paint, 0xd8d2c2, 0.022, 0.016, 0.04, x, 0.425, z, { seg: 8 });
    // A stool pushed under it, another lying on its side.
    k.cyl(S.Wood, P.woodDark, 0.12, 0.13, 0.22, 0.12, 0.11, 0.36, { seg: 10, wear: 0.5 });
    k.cyl(S.Wood, P.woodDark, 0.12, 0.13, 0.22, -0.3, 0.12, 0.4, { rz: PI / 2, seg: 10, wear: 0.5 });
  },
  bed(k) {
    k.box(S.Steel, 0x4a4d48, 0.94, 0.03, 0.56, 0, 0.18, 0, { wear: 0.6 });
    k.box(S.Canvas, 0xb8ab90, 0.9, 0.1, 0.52, 0, 0.24, 0, { r: 0.04, wear: 0.4 });
    k.box(S.Cloth, 0x5d6a58, 0.52, 0.03, 0.55, 0.18, 0.295, 0, { r: 0.012, wear: 0.3 });
    k.box(S.Canvas, 0xd6cdb8, 0.2, 0.07, 0.36, -0.32, 0.31, 0, { r: 0.03 });
    for (const x of [-0.46, 0.46]) {
      for (const z of [-0.27, 0.27]) k.bar(S.Steel, 0x4a4d48, [x, 0, z], [x, 0.42, z], 0.014);
      k.bar(S.Steel, 0x4a4d48, [x, 0.41, -0.27], [x, 0.41, 0.27], 0.012);
    }
  },
  shelf(k) {
    // Its back is to the wall behind it (-z).
    k.at(0, 0, -0.28, 0, () => {
      for (const y of [0.04, 0.35, 0.66, 0.98]) k.box(S.Wood, P.wood, 0.92, 0.03, 0.32, 0, y, 0, { wear: 0.5 });
      for (const x of [-0.45, 0.45]) k.box(S.Wood, P.woodDark, 0.035, 1, 0.33, x, 0.5, 0, { wear: 0.5 });
      if (k.lod) return;
      for (const y of [0.055, 0.365, 0.675]) {
        for (let x = -0.36; x < 0.38; x += k.vary(0.12, 0.22)) {
          const h = k.vary(0.08, 0.2);
          if (k.rnd() < 0.5) k.cyl(S.Paint, [0x9a4b36, 0xc9b26a, 0x4c6b70, 0xb8b0a0][k.rnd() * 4 | 0], 0.045, 0.045, h, x, y + h / 2, k.vary(-0.05, 0.05), { seg: 10, wear: 0.4 });
          else k.box(S.Canvas, [0xa8946a, 0x8b7c5a, 0xb9a98a][k.rnd() * 3 | 0], 0.11, h, 0.16, x, y + h / 2, 0, { r: 0.02 });
        }
      }
    });
  },

  bunker(k) {
    k.hull(S.Cast, P.concrete, [[-1.5, 0, -1.5], [1.5, 0, -1.5], [-1.5, 0, 1.5], [1.5, 0, 1.5], [-1.42, BUNKER_H, -1.42], [1.42, BUNKER_H, -1.42], [-1.42, BUNKER_H, 1.42], [1.42, BUNKER_H, 1.42]], { bevel: 0.05, wear: 0.4 });
    k.box(S.Concrete, P.concreteDark, 2.98, 0.14, 2.98, 0, BUNKER_H - 0.05, 0, { r: 0.03, wear: 0.3 });
    k.sides((i) => {
      if (i === 0) {
        k.box(S.Steel, 0x3a3c34, 0.5, 0.7, 0.04, -0.9, 0.36, 1.48, { rx: -0.08, wear: 0.6 });
        return;
      }
      k.box(S.Rubber, 0x0d0d0c, 1.3, 0.15, 0.05, 0, 0.62, 1.45, { rx: -0.08 });
      k.box(S.Concrete, P.concreteDark, 1.5, 0.05, 0.16, 0, 0.72, 1.48, { wear: 0.2 });
      k.bags(0, BUNKER_H, 1.3, 2.7, 2);
    });
    for (const s of [-1, 1]) k.bags(s * 0.98, BUNKER_H, 1.3, 0.8, 2);
    k.bags(-1.2, 0, -1.72, 0.9, 2, 0.1);
    k.ammo(0.9, BUNKER_H, -0.8, 0.4);
    k.crate(-0.8, BUNKER_H, -0.8, 0.36, 0.24, 0.28, 0.2);
  },
};

/** Lines of things, one tile each; `out(f)` runs f turned toward each side it joins. */
const lines: Record<string, (k: Kit, mask: number) => void> = {
  mud(k, mask) {
    const arm = (len: number, z: number): void => {
      k.box(S.Plaster, 0xb99b6d, 0.3, 0.52, len, 0, 0.18, z, { r: 0.04, wear: 0.5 });
      k.box(S.Dirt, 0xa98c60, 0.34, 0.08, len, 0, 0.44, z, { r: 0.03 });
      for (let i = 0; i < 3; i++) k.ball(S.Rock, 0x9d8a6b, k.vary(0.06, 0.1), k.vary(-0.1, 0.1), 0.46, z + k.vary(-len, len) * 0.45, { sy: 0.6, seg: 7 });
    };
    if (!mask) at(0, 0, PI / 2, k, () => arm(0.9, 0));
    else joints(k, mask, () => arm(0.5, 0.25));
    k.box(S.Plaster, 0xb99b6d, 0.34, 0.54, 0.34, 0, 0.18, 0, { r: 0.05, wear: 0.5 });
  },
  tall(k, mask) {
    const arm = (z0: number, z1: number): void => {
      const n = 2;
      for (let i = 0; i < n; i++) {
        const l = (z1 - z0) / n;
        const h = k.vary(1.08, 1.3);
        k.box(S.Plaster, 0xc0a67c, 0.26, h + 0.1, l + 0.002, 0, h / 2 - 0.05, z0 + l * (i + 0.5), { r: 0.012, wear: 0.45 });
        k.box(S.Block, 0xa3957c, 0.22, 0.1, l * 0.8, 0, h + 0.02, z0 + l * (i + 0.5), { r: 0.02, wear: 0.4 });
      }
      if (k.rnd() < 0.5) k.box(S.Block, 0x9b8c72, 0.275, k.vary(0.2, 0.5), k.vary(0.15, 0.3), 0, k.vary(0.4, 0.8), (z0 + z1) / 2, { r: 0.01, wear: 0.3 });
    };
    if (!mask) at(0, 0, PI / 2, k, () => arm(-0.48, 0.48));
    else joints(k, mask, () => arm(0, 0.5));
    if (mask && mask !== 5 && mask !== 10) k.box(S.Plaster, 0xb99e74, 0.32, 1.32, 0.32, 0, 0.6, 0, { r: 0.02, wear: 0.4 });
    if (!k.lod) blocks(k, 0.9, 0.9, 0.06, 3);
  },
  window(k, mask) {
    const side = (z0: number, z1: number): void => {
      k.box(S.Plaster, 0xc0a67c, 0.26, 0.6, z1 - z0, 0, 0.24, (z0 + z1) / 2, { r: 0.012, wear: 0.45 });
      k.box(S.Block, 0xb3a486, 0.32, 0.05, z1 - z0 - 0.06, 0, 0.55, (z0 + z1) / 2, { wear: 0.3 });
    };
    if (!mask) at(0, 0, PI / 2, k, () => side(-0.48, 0.48));
    else joints(k, mask, () => {
      side(0, 0.5);
      k.box(S.Plaster, 0xc0a67c, 0.26, k.vary(0.55, 0.75), 0.13, 0, 0.86, 0.435, { r: 0.02, wear: 0.5 });
    });
    if (!k.lod) blocks(k, 0.8, 0.8, 0.05, 2);
  },
  broken(k, mask) {
    const arm = (z0: number, z1: number): void => {
      for (let i = 0; i < 3; i++) {
        const l = (z1 - z0) / 3;
        const h = k.vary(0.2, 0.62);
        k.box(S.Plaster, 0xb99e74, 0.26, h + 0.1, l + 0.002, 0, h / 2 - 0.05, z0 + l * (i + 0.5), { r: 0.02, wear: 0.6 });
      }
    };
    if (!mask) at(0, 0, PI / 2, k, () => arm(-0.46, 0.46));
    else joints(k, mask, () => arm(0, 0.5));
    for (let i = 0; i < (k.lod ? 4 : 12); i++) k.box(S.Block, i % 3 ? 0xa3957c : 0xb9a27a, k.vary(0.14, 0.34), k.vary(0.1, 0.2), k.vary(0.12, 0.26), k.vary(-0.42, 0.42), k.vary(0.0, 0.16), k.vary(-0.42, 0.42), { ry: k.vary(0, 3), rx: k.vary(-0.5, 0.5), wear: 0.4 });
    if (!k.lod) for (let i = 0; i < 3; i++) k.bar(S.Rust, 0x5b3c28, [k.vary(-0.2, 0.2), 0.1, k.vary(-0.2, 0.2)], [k.vary(-0.4, 0.4), k.vary(0.4, 0.62), k.vary(-0.4, 0.4)], 0.008);
  },
  barrier(k, mask) {
    const along = mask & 5 && !(mask & 10) ? 0 : 1;
    // The usual roadside profile: a wide foot and a narrow top.
    at(0, 0, along ? PI / 2 : 0, k, () => {
      k.hull(S.Cast, 0xb8b0a0, [[-0.2, 0, -0.485], [0.2, 0, -0.485], [-0.2, 0.09, -0.485], [0.2, 0.09, -0.485], [-0.075, 0.5, -0.485], [0.075, 0.5, -0.485], [-0.2, 0, 0.485], [0.2, 0, 0.485], [-0.2, 0.09, 0.485], [0.2, 0.09, 0.485], [-0.075, 0.5, 0.485], [0.075, 0.5, 0.485]], { bevel: 0.015, wear: 0.4 });
      for (let i = 0; i < 3; i++) k.box(S.Paint, i & 1 ? P.white : 0x9a4b36, 0.17, 0.09, 0.3, 0, 0.42, -0.32 + i * 0.32, { wear: 0.8, r: 0.01 });
      k.pipe(S.Rust, 0x54453a, [[0, 0.5, -0.2], [0, 0.56, -0.2], [0, 0.56, -0.1], [0, 0.5, -0.1]], 0.012);
    });
  },
  bags(k, mask) {
    if (!mask) k.bags(0, 0, 0, 0.96, 4);
    else {
      if (mask & 10) k.bags(mask & 10 && !(mask & 8) ? 0.25 : !(mask & 2) ? -0.25 : 0, 0, 0, (mask & 10) === 10 ? 1 : 0.5, 4);
      if (mask & 5) k.bags(0, 0, !(mask & 4) ? 0.25 : !(mask & 1) ? -0.25 : 0, (mask & 5) === 5 ? 1 : 0.5, 4, PI / 2);
    }
    if (k.lod) return;
    k.sack(0.3, 0, 0.32, 0.6, 0xa8946a, 0.8);
  },
  pipe(k, mask) {
    const y = 0.28;
    const arm = (): void => {
      k.cyl(S.Sheet, 0xa89f8c, 0.155, 0.155, 0.5, 0, y, 0.25, { rx: PI / 2, seg: 14, wear: 0.6 });
      k.cyl(S.Rust, 0x6b4f3a, 0.19, 0.19, 0.06, 0, y, 0.47, { rx: PI / 2, seg: 14 });
    };
    if (!mask) {
      at(0, 0, PI / 2, k, arm);
      at(0, 0, -PI / 2, k, arm);
    } else joints(k, mask, arm);
    k.ball(S.Sheet, 0x9d9482, 0.17, 0, y, 0, { seg: 12 });
    k.box(S.Concrete, P.concreteDark, 0.36, 0.2, 0.36, 0, 0.05, 0, { wear: 0.3 });
    if ((mask === 5 || mask === 10) && k.rnd() < 0.5) {
      k.cyl(S.Steel, 0x6f6c62, 0.03, 0.03, 0.2, 0, y + 0.22, 0, { seg: 8 });
      k.ring(S.Paint, 0x9a4b36, 0.1, 0.015, 0, y + 0.32, 0, { rx: PI / 2, seg: 14 });
    }
  },
};

function joints(k: Kit, mask: number, f: () => void): void {
  for (let s = 0; s < 4; s++) if ((mask >> s) & 1) at(0, 0, (s * PI) / 2, k, f);
}

export const LINE_STYLES = Object.keys(lines);

/** Rocks standing in the open: boulders piled up to the height the rules give them. */
function crag(lod: 0 | 1, big: boolean): THREE.BufferGeometry {
  const s = big ? 1.5 : 1;
  const parts: [number, V3, V3, number][] = big
    ? [[0, [0, 0, 0], [2.1, 3.3, 2.0], 0.4], [1, [0.85, 0, 0.6], [1.2, 1.9, 1.2], 2.1], [2, [-0.8, 0, 0.7], [1.2, 1.4, 1.1], 4], [1, [-0.3, 0, -0.95], [1.3, 1.7, 0.9], 5.1]]
    : [[1, [-0.1, 0, 0], [1.35, 2.2, 1.25], 1.1], [2, [0.55, 0, 0.45], [0.75, 1.0, 0.8], 3], [0, [-0.5, 0, -0.5], [0.8, 1.2, 0.7], 5]];
  const out = parts.map(([n, p, k, ry]) => buildBoulder(n % BOULDERS, lod).applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(...k).multiplyScalar(s > 1 ? 1 : 1))));
  return mergeGeometries(out, false)!;
}

/** A burnt-out tank: hull and a turret knocked askew. */
function hulk(lod: 0 | 1): THREE.BufferGeometry {
  const hull = buildVehiclePart('tankHull', lod).rotateY(PI / 2);
  hull.computeBoundingBox();
  const box = hull.boundingBox!;
  const k = 2.9 / (box.max.x - box.min.x);
  hull.scale(k, k, k);
  const turret = buildVehiclePart('tankTurret', lod).scale(k, k, k).rotateY(PI / 2 + 0.6);
  turret.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(-0.1, 0.62 * k, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.08, 0, -0.1)), new THREE.Vector3(1, 1, 1)));
  // On what's left of its tracks, sunk in a little.
  const tracks = buildVehiclePart('tankTrack0', lod).rotateY(PI / 2).scale(k, k, k);
  const wreck = mergeGeometries([hull, turret, tracks], false)!;
  wreck.computeBoundingBox();
  return wreck.translate(0, -0.06 - wreck.boundingBox!.min.y, 0);
}

/** The model for one kind of prop, by the name it's asked for: its kind, with the shape added for lines. */
export function buildScenery(name: string, lod: 0 | 1): THREE.BufferGeometry {
  if (name === 'leaf') return buildLeaf(lod);
  if (name.includes('|')) return buildHouse(name, lod);
  if (name === 'crag' || name === 'bigcrag') return crag(lod, name === 'bigcrag');
  if (name === 'hulk') return hulk(lod);
  const n = Number(name.slice(-1));
  const k = new Kit(lod, 5 + name.length * 11 + (Number.isNaN(n) ? 0 : n * 3), 0.3);
  const base = name.slice(0, -1);
  if (name.startsWith('house')) house(k, ...HOUSES[Number(name[5])], n);
  else if (base === 'steps') stairs(k, n, [0, BUNKER_H, FLOOR_H[1], FLOOR_H[2]][n], false);
  else if (base === 'grating') stairs(k, n, POST_H, true);
  else if (base === 'gangway') stairs(k, n, TANK_H, true);
  else if (lines[base]) lines[base](k, LINE_SHAPES[n]);
  else pieces[name](k);
  return k.done();
}
