import type * as THREE from 'three';
import { Kit, PAINT as P } from './kit';
import { noise3 } from './sdf';
import { Surface as S } from './surfaces';

/**
 * Things built in lines, one model per way a tile can join its neighbours, so walls turn corners and
 * ditches run on without a seam. Also the light far-off watchtower and the guns and lamps that turn.
 */

/**
 * Neighbour masks we build models for (bit k = joined on the side turned k·90° from +z); the other ten
 * are these, turned.
 */
export const LINE_SHAPES = [0b0000, 0b0001, 0b0101, 0b0011, 0b0111, 0b1111] as const;

/** Which model to use for a neighbour mask, and how many quarter turns to give it. */
export function lineShape(mask: number): { shape: number; turn: number } {
  for (let turn = 0; turn < 4; turn++) {
    // Undo the turn and see whether it's one of ours.
    const m = ((mask >> turn) | (mask << (4 - turn))) & 15;
    const shape = LINE_SHAPES.indexOf(m as (typeof LINE_SHAPES)[number]);
    if (shape >= 0) return { shape, turn };
  }
  return { shape: 0, turn: 0 };
}

const joined = (mask: number, side: number): boolean => ((mask >> (side & 3)) & 1) === 1;

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Channel dug through the tile towards every joined side, with the spoil heaped along its edges. */
function channel(k: Kit, mask: number, color: number, bottom: number, high: number): void {
  const n = k.lod ? 60 : 34;
  const clamp = (v: number, plus: number, minus: number): number => Math.min(joined(mask, plus) ? 0.5 : 0.66, Math.max(joined(mask, minus) ? -0.5 : -0.66, v));
  const away = (x: number, z: number): number => {
    let d = Math.hypot(x, z);
    if (joined(mask, 0)) d = Math.min(d, z > 0 ? Math.abs(x) : 9);
    if (joined(mask, 2)) d = Math.min(d, z < 0 ? Math.abs(x) : 9);
    if (joined(mask, 1)) d = Math.min(d, x > 0 ? Math.abs(z) : 9);
    if (joined(mask, 3)) d = Math.min(d, x < 0 ? Math.abs(z) : 9);
    return d;
  };
  k.grid(S.Dirt, color, n, k.lod ? 45 : 34, (u, v, o) => {
    const x = clamp((u - 0.5) * 1.32, 1, 3);
    const z = clamp((0.5 - v) * 1.32, 0, 2);
    // Lumpy in the middle of the tile, even at the edges, so neighbours meet exactly.
    const calm = (1 - smooth(0.3, 0.5, Math.abs(x)) * (joined(mask, x > 0 ? 1 : 3) ? 1 : 0)) * (1 - smooth(0.3, 0.5, Math.abs(z)) * (joined(mask, z > 0 ? 0 : 2) ? 1 : 0));
    const lump = (noise3(x * 4 + 9, 3, z * 4) - 0.5) * calm;
    const d = away(x, z) + lump * 0.1;
    const bank = Math.exp(-(((d - 0.45) / 0.105) ** 2)) * high * (1 + lump * 0.9);
    o[0] = x;
    o[1] = 0.012 + bank - 0.05 * smooth(0.56, 0.66, d);
    o[2] = z;
    // The bottom can't be cut into the ground, so darken it instead: it reads as deep.
    o[4] = bottom + (1 - bottom) * smooth(0.2, 0.4, d);
  });
}

type Tile = (k: Kit, mask: number) => void;

const tiles: Record<string, Tile> = {
  /** Anti-tank ditch: steep sides, a few steel spikes at the bottom. */
  ditch(k, mask) {
    channel(k, mask, 0xb08f5e, 0.13, 0.24);
    for (let i = 0; i < 7; i++) {
      const a = k.vary(0, 6.28);
      k.ball(S.Rock, 0x9a7f58, k.vary(0.02, 0.05), Math.cos(a) * 0.44, 0.17, Math.sin(a) * 0.44, { sy: 0.7, seg: 7 });
    }
    for (const [x, z] of [[-0.1, -0.28], [0.08, 0.05], [-0.04, 0.34]]) k.beam(S.Rust, 0x5f4433, [x, 0, z], [x + 0.18, 0.32, z + 0.05], 0.045);
  },

  /** Ditch filled with fuel, ready to burn. */
  trench(k, mask) {
    channel(k, mask, 0x9a7d54, 0.22, 0.17);
    const oil = (x: number, z: number, w: number, d: number): void => k.box(S.Glass, 0x0b0908, w, 0.012, d, x, 0.03, z, { r: 0.001 });
    oil(0, 0, 0.56, 0.56);
    for (let s = 0; s < 4; s++) if (joined(mask, s)) k.at(0, 0, 0, (s * Math.PI) / 2, () => oil(0, 0.39, 0.56, 0.22));
    k.ring(S.Rust, 0x7a4632, 0.14, 0.014, 0.12, 0.05, 0.1, { rx: Math.PI / 2, seg: 18 });
  },

  /** Wall block: cast concrete with a plinth, a lip and joints on every open side, and a worn walkway. */
  wall(k, mask) {
    k.box(S.Cast, P.concrete, 1, 1.75, 1, 0, 0.625, 0, { r: 0.0008 });
    k.box(S.Concrete, 0xa59b87, 1, 0.05, 1, 0, 1.522, 0, { r: 0.0008, wear: 0.25 });
    for (let s = 0; s < 4; s++) {
      if (joined(mask, s)) continue;
      // Run on round outside corners.
      const l = joined(mask, s + 3) ? 0 : 1;
      const r = joined(mask, s + 1) ? 0 : 1;
      k.at(0, 0, 0, (s * Math.PI) / 2, () => {
        const run = (out: number): [number, number] => [1 + (l + r) * out, ((r - l) * out) / 2];
        const [lw, lx] = run(0.06);
        k.box(S.Concrete, P.concreteDark, lw, 0.12, 0.24, lx, 1.498, 0.44, { r: 0.016, wear: 0.18 });
        const [pw, px] = run(0.035);
        k.box(S.Cast, P.concreteDark, pw, 0.5, 0.06, px, 0, 0.505, { r: 0.014, wear: 0.1 });
        for (const x of [-0.5, 0.5]) k.box(S.Concrete, 0x8d8371, 0.09, 1.24, 0.05, x * 0.94, 0.84, 0.5, { r: 0.012, wear: 0.15 });
      });
    }
  },
};

/** Kinds with one model per shape. */
export const SHAPED = Object.keys(tiles);

export function buildLine(kind: string, shape: number, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(kind === 'wall' ? 0 : lod, 7 + shape * 3 + kind.length);
  tiles[kind](k, LINE_SHAPES[shape]);
  return k.done();
}

/** Watchtower or gun tower for the overview; up close the full model takes over. */
export function buildFarTower(gun: boolean): THREE.BufferGeometry {
  const k = new Kit(1, 3, 0.1);
  k.box(S.Cast, P.concreteDark, 1.62, 0.36, 1.62, 0, 0, 0);
  k.box(S.Cast, P.concrete, 1.44, 1.4, 1.44, 0, 0.72, 0);
  k.box(S.Concrete, P.concreteDark, 1.54, 0.09, 1.54, 0, 1.43, 0);
  k.box(S.Paint, 0x55564f, 0.5, 0.94, 0.03, 0, 0.66, 0.728, { wear: 0.4 });
  for (const x of [-0.75, 0.75]) for (const z of [-0.75, 0.75]) k.box(S.Cast, P.concreteDark, 0.19, 2.86, 0.19, x, 1.17, z);
  k.sides((s) => {
    if (s) k.box(S.Rubber, 0x0d0b0a, 0.52, 0.1, 0.02, 0, 1.02, 0.722);
    k.bar(S.Paint, 0x55564f, [-0.7, 1.52, 0.75], [0.7, 2.46, 0.75], 0.018, { wear: 0.5 });
    k.bar(S.Paint, 0x55564f, [0.7, 1.52, 0.78], [-0.7, 2.46, 0.78], 0.018, { wear: 0.5 });
    // Sandbags round the parapet.
    for (let r = 0; r < 4; r++) {
      const n = r % 2 ? 5 : 6;
      for (let i = 0; i < n; i++) k.box(S.Canvas, [0xa8946a, 0x9c8a63, 0xb09c74][(i + r) % 3], 0.31, 0.1, 0.18, (i - (n - 1) / 2) * 0.327, 2.795 + r * 0.1, 0.9, { ry: k.vary(-0.08, 0.08) });
    }
  });
  k.box(S.Concrete, P.concreteDark, 2.06, 0.22, 2.06, 0, 2.63, 0, { wear: 0.12 });
  if (gun) {
    k.cyl(S.Paint, 0x55564f, 0.075, 0.11, 0.72, 0, 3.1, 0, { wear: 0.4 });
    k.flag(0.72, 2.75, -0.72);
  } else {
    for (const x of [-0.86, 0.86]) for (const z of [-0.86, 0.86]) k.box(S.Wood, 0x8a6c48, 0.065, 1.2, 0.065, x, 3.3, z);
    k.box(S.Sheet, 0x8d8778, 2.3, 0.03, 2.26, 0, 3.915, 0, { wear: 0.35 });
    for (const [x, z, w, ry] of [[0, 0.97, 1.95, 0], [-0.97, 0, 1.5, Math.PI / 2]]) k.box(S.Canvas, 0x7d7450, w, 0.36, 0.03, x, 3.72, z, { ry });
    k.flag(0, 3.9, 0);
  }
  return k.done();
}

/** Heavy machine gun on a gun tower, on its pivot, facing +z. */
export function buildTowerGun(lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 5, 0.1);
  const G = 0x2c2d2a;
  k.box(S.Steel, G, 0.12, 0.15, 0.56, 0, 0, 0.02, { wear: 0.35, r: 0.012 });
  k.box(S.Paint, 0x4f5640, 0.14, 0.05, 0.3, 0, 0.095, -0.02, { wear: 0.4 });
  k.bar(S.Steel, 0x232421, [0, 0.02, 0.28], [0, 0.02, 0.98], 0.021, { seg: 14 });
  k.bar(S.Steel, G, [0, 0.02, 0.28], [0, 0.02, 0.56], 0.036, { seg: 14, wear: 0.3 });
  if (!lod) for (let i = 0; i < 7; i++) k.ring(S.Steel, G, 0.036, 0.006, 0, 0.02, 0.32 + i * 0.035, { seg: 14 });
  k.bar(S.Steel, G, [0, 0.02, 0.94], [0, 0.02, 1.05], 0.034, { seg: 14 });
  // Shield with a sight slot.
  for (const s of [-1, 1]) {
    k.box(S.Paint, 0x5a6048, 0.2, 0.36, 0.016, s * 0.15, 0.09, 0.34, { ry: s * 0.22, wear: 0.5 });
    k.box(S.Paint, 0x4b5139, 0.03, 0.34, 0.02, s * 0.06, 0.09, 0.36, { wear: 0.5 });
    // Spade grips.
    k.bar(S.Steel, G, [s * 0.05, 0.03, -0.26], [s * 0.05, 0.03, -0.36], 0.01);
    k.bar(S.Wood, 0x3a2f26, [s * 0.05, -0.04, -0.36], [s * 0.05, 0.1, -0.36], 0.017);
  }
  k.box(S.Paint, 0x565c3c, 0.13, 0.17, 0.23, 0.16, -0.03, 0.02, { wear: 0.45 });
  k.pipe(S.Steel, 0x8f7c3a, [[0.15, 0.07, 0.02], [0.11, 0.1, 0.02], [0.06, 0.05, 0.02]], 0.022, { seg: 6 });
  k.box(S.Paint, 0x4f5640, 0.05, 0.16, 0.16, 0, -0.14, 0.02, { wear: 0.5 });
  return k.done();
}

/** Searchlight drum on its yoke, facing +z. */
export function buildSearchHead(lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, 6, 0.1);
  const C = 0x565b50;
  k.cyl(S.Paint, C, 0.36, 0.34, 0.42, 0, 0, 0.04, { rx: Math.PI / 2, seg: 30, wear: 0.45 });
  k.cyl(S.Paint, C, 0.34, 0.2, 0.16, 0, 0, -0.24, { rx: Math.PI / 2, seg: 30, wear: 0.45 });
  k.ring(S.Steel, 0x3b3e38, 0.355, 0.022, 0, 0, 0.25, { seg: 34, wear: 0.4 });
  if (!lod) {
    for (let i = 0; i < 5; i++) k.box(S.Paint, 0x3b3e38, 0.012, 0.012 + 0.62 * Math.sqrt(1 - ((i - 2) / 2.7) ** 2), 0.012, (i - 2) * 0.12, 0, 0.29);
    for (let i = 0; i < 4; i++) k.box(S.Paint, 0x3b3e38, 0.3, 0.02, 0.02, 0, 0.35, -0.1 + i * 0.06, { rx: 0.4 });
  }
  for (const s of [-1, 1]) {
    k.box(S.Paint, 0x43473f, 0.045, 0.5, 0.12, s * 0.41, -0.14, 0, { wear: 0.5 });
    k.cyl(S.Steel, 0x3b3e38, 0.055, 0.055, 0.05, s * 0.42, 0, 0, { rz: Math.PI / 2, seg: 14 });
  }
  k.box(S.Paint, 0x43473f, 0.86, 0.05, 0.14, 0, -0.38, 0, { wear: 0.5 });
  k.cyl(S.Paint, 0x43473f, 0.1, 0.14, 0.14, 0, -0.46, 0, { seg: 18, wear: 0.5 });
  return k.done();
}
