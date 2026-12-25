import type { StructureKind } from '../../sim/structures';
import type { Kit } from './kit';
import { PAINT as P } from './kit';
import { noise3 } from './sdf';
import { Surface as S } from './surfaces';

/** Four-legged steel mast with bracing: half width at the foot and top, height. */
function mast(k: Kit, half: number, h: number, color: number, levels: number): void {
  for (const x of [-half, half]) {
    for (const z of [-half, half]) {
      k.beam(S.Paint, color, [x, 0, z], [x, h, z], 0.1, { wear: 0.55 });
      k.box(S.Concrete, P.concreteDark, 0.3, 0.16, 0.3, x, 0.06, z, { wear: 0.3 });
    }
  }
  k.sides(() => {
    for (let i = 0; i < levels; i++) {
      const y0 = 0.12 + ((h - 0.15) * i) / levels;
      const y1 = 0.12 + ((h - 0.15) * (i + 1)) / levels;
      k.bar(S.Paint, color, [-half, y0, half], [half, y1, half], 0.016, { wear: 0.55 });
      k.bar(S.Paint, color, [half, y0, half + 0.02], [-half, y1, half + 0.02], 0.016, { wear: 0.55 });
      k.beam(S.Paint, color, [-half, y1, half], [half, y1, half], 0.05, { wear: 0.55 });
    }
  });
}

/** Earth bank running along x across one tile, with something in the channel between its two shoulders. */
function channel(k: Kit, color: number, depthShade: number, high: number): void {
  k.grid(S.Dirt, color, 18, 26, (u, v, o) => {
    const x = u - 0.5;
    const z = 0.62 - v * 1.24;
    const a = Math.abs(z);
    // Same height at both ends of the tile, so neighbours join up.
    const n = noise3(((x + 0.5) % 1) * 0 + Math.sin(x * Math.PI * 2) * 0.8 + 3, z * 5, Math.cos(x * Math.PI * 2) * 0.8);
    const bank = Math.exp(-(((a - 0.42) / 0.1) ** 2)) * high * (0.75 + 0.5 * n);
    const inside = a < 0.36 ? 1 : 0;
    o[0] = x;
    o[1] = 0.012 + bank + (a > 0.56 ? -0.05 : 0);
    o[2] = z;
    o[4] = inside ? depthShade + (1 - depthShade) * Math.max(0, (a - 0.2) / 0.16) ** 2 : 1;
  });
}

export const defenceModels: Partial<Record<StructureKind, (k: Kit) => void>> = {
  /** Gatehouse built along x (3 long). */
  gate(k) {
    k.box(S.Asphalt, P.asphalt, 1.62, 0.3, 1.5, 0, -0.12, 0);
    for (const s of [-1, 1]) {
      k.box(S.Concrete, P.concreteDark, 0.78, 0.44, 1.18, s * 1.15, 0.02, 0, { r: 0.03 });
      k.box(S.Cast, P.concrete, 0.7, 1.9, 1.1, s * 1.15, 0.95, 0, { r: 0.025 });
      for (const f of [-1, 1]) {
        k.at(s * 1.15, 0, 0, f > 0 ? 0 : Math.PI, () => {
          // Firing slit under a hood, a colour plate, hazard stripes at bumper height.
          k.box(S.Rubber, 0x0d0b0a, 0.36, 0.09, 0.02, 0, 1.2, 0.548);
          k.box(S.Concrete, P.concreteDark, 0.48, 0.05, 0.13, 0, 1.28, 0.59, { wear: 0.2 });
          k.badge(0, 1.52, 0.56, 0.42, 0.24);
          for (let i = 0; i < 5; i++) k.box(S.Paint, i % 2 ? P.dark : P.yellow, 0.12, 0.13, 0.012, -0.25 + i * 0.125, 0.42, 0.553, { wear: 0.7, r: 0.002 });
          k.wallLamp(s * f * -0.2, 1.72, 0.55);
        });
        k.bags(s * 1.15, 0, f * 0.76, 0.66, f > 0 ? 3 : 2);
      }
      // Hinge posts and buffers.
      k.box(S.Paint, P.steel, 0.09, 1.62, 0.16, s * 0.77, 0.81, 0, { wear: 0.6 });
    }
    // Bridge over the gateway, with railings and sandbags facing out.
    k.box(S.Cast, P.concrete, 3.06, 0.3, 1.14, 0, 1.87, 0, { r: 0.025 });
    k.box(S.Concrete, P.concreteDark, 3.12, 0.07, 1.2, 0, 2.02, 0, { r: 0.02 });
    for (const x of [-0.5, 0, 0.5]) k.box(S.Paint, P.steel, 0.08, 0.1, 1.1, x, 1.68, 0, { wear: 0.6 });
    for (const f of [-1, 1]) {
      for (let i = 0; i < 7; i++) k.bar(S.Steel, P.steel, [-1.44 + i * 0.48, 2.04, f * 0.55], [-1.44 + i * 0.48, 2.36, f * 0.55], 0.014, { wear: 0.5 });
      for (const y of [2.2, 2.35]) k.bar(S.Steel, P.steel, [-1.46, y, f * 0.55], [1.46, y, f * 0.55], 0.012, { wear: 0.5 });
    }
    k.bags(0, 2.05, 0.47, 1.5, 2);
    // Sliding steel gate: ribbed plates, a warning band, a wicket door.
    for (const s of [-1, 1]) {
      k.box(S.Paint, P.oliveDark, 0.74, 1.5, 0.06, s * 0.375, 0.79, 0, { wear: 0.6, r: 0.01 });
      for (const f of [-1, 1]) {
        for (const x of [0.06, 0.28, 0.5, 0.7]) k.box(S.Paint, P.oliveDark, 0.05, 1.48, 0.04, s * x, 0.79, f * 0.045, { wear: 0.65 });
        for (const y of [0.12, 0.62, 1.46]) k.box(S.Paint, P.oliveDark, 0.72, 0.055, 0.045, s * 0.375, y, f * 0.045, { wear: 0.65 });
        for (let i = 0; i < 6; i++) k.box(S.Paint, i % 2 ? P.dark : P.yellow, 0.118, 0.12, 0.01, s * 0.375 - 0.3 + i * 0.12, 1.12, f * 0.068, { wear: 0.6, r: 0.002 });
      }
    }
    k.bar(S.Steel, P.steel, [-0.78, 1.6, 0.09], [0.78, 1.6, 0.09], 0.02, { wear: 0.6 });
    k.box(S.Paint, 0x4b5a50, 0.16, 0.24, 0.1, 0.86, 1.0, 0.6, { wear: 0.4 });
  },

  /** Concrete flight rising toward +z. */
  stairs(k) {
    k.box(S.Concrete, P.concreteDark, 0.94, 0.3, 0.98, 0, -0.1, 0);
    const n = 8;
    for (let i = 0; i < n; i++) {
      const h = (1.52 * (i + 1)) / n;
      const d = 0.95 / n;
      k.box(S.Cast, P.concrete, 0.8, h, d + 0.012, 0, h / 2, -0.475 + d * (i + 0.5), { r: 0.012 });
      k.box(S.Steel, P.steel, 0.78, 0.018, 0.022, 0, h - 0.004, -0.475 + d * i + 0.004, { wear: 0.6 });
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        k.box(S.Cast, P.concreteDark, 0.07, 0.2 + 1.5 * t, 0.26, s * 0.43, 0.1 + 0.75 * t, -0.4 + 0.2 * i, { r: 0.012 });
        k.bar(S.Steel, P.steel, [s * 0.43, 0.2 + 1.5 * t, -0.4 + 0.2 * i], [s * 0.43, 0.62 + 1.5 * t, -0.4 + 0.2 * i], 0.012, { wear: 0.5 });
      }
      k.bar(S.Steel, P.steel, [s * 0.43, 0.62, -0.42], [s * 0.43, 2.12, 0.42], 0.016, { wear: 0.5 });
      k.bar(S.Steel, P.steel, [s * 0.43, 0.42, -0.42], [s * 0.43, 1.92, 0.42], 0.01, { wear: 0.5 });
    }
  },

  /** Steel assault ramp leaning on a wall toward +z. */
  ramp(k) {
    k.at(0, 0.42, -0.02, 0, () => {
      k.box(S.Paint, 0x8d8f78, 0.9, 0.05, 1.3, 0, 0, 0, { wear: 0.8 });
      for (let i = 0; i < 7; i++) k.box(S.Paint, P.steel, 0.86, 0.035, 0.04, 0, 0.035, -0.54 + i * 0.18, { wear: 0.8 });
      for (const s of [-1, 1]) {
        k.box(S.Paint, 0x6a6e5c, 0.055, 0.17, 1.32, s * 0.45, 0.05, 0, { wear: 0.6 });
        k.box(S.TeamPaint, 0xffffff, 0.012, 0.09, 0.5, s * 0.482, 0.06, 0.25, { wear: 0.5 });
        k.box(S.Paint, P.steel, 0.09, 0.2, 0.05, s * 0.34, -0.06, 0.66, { wear: 0.6 });
      }
      k.box(S.TeamPaint, 0xffffff, 0.84, 0.09, 0.05, 0, 0.03, -0.655, { wear: 0.5 });
    }, -0.66);
    for (const s of [-1, 1]) {
      k.beam(S.Paint, 0x4a4e42, [s * 0.38, 0, 0.42], [s * 0.38, 0.78, 0.42], 0.09, { wear: 0.6 });
      k.bar(S.Steel, P.steel, [s * 0.38, 0.1, 0.42], [s * 0.38, 0.42, -0.02], 0.02, { wear: 0.6 });
      k.tyre(s * 0.42, 0, -0.42, 0.11, Math.PI / 2);
    }
    k.bar(S.Steel, P.steel, [-0.38, 0.35, 0.42], [0.38, 0.35, 0.42], 0.02, { wear: 0.6 });
  },

  /** Landing pad with charging racks. */
  dronebay(k) {
    k.pad(1.95, 1.95, 0.1, S.Asphalt, 0x55524c);
    k.box(S.Concrete, P.concrete, 1.98, 0.06, 0.05, 0, 0.09, 0.97, { wear: 0.3 });
    k.ring(S.Paint, P.white, 0.56, 0.014, 0.12, 0.1, 0.12, { rx: Math.PI / 2, seg: 48, wear: 0.7 });
    for (const s of [-1, 1]) k.box(S.Paint, P.white, 0.085, 0.012, 0.6, 0.12 + s * 0.2, 0.103, 0.12, { wear: 0.8, r: 0.002 });
    k.box(S.Paint, P.white, 0.36, 0.012, 0.085, 0.12, 0.103, 0.12, { wear: 0.8, r: 0.002 });
    for (const [x, z] of [[-0.85, 0.85], [0.88, 0.85], [0.88, -0.6]]) {
      k.cyl(S.Paint, P.dark, 0.035, 0.045, 0.05, x, 0.12, z, { seg: 10 });
      k.ball(S.Lamp, 0x8affa0, 0.024, x, 0.155, z, { seg: 8 });
    }
    // Rack of batteries, workbench and a flight case.
    k.at(-0.66, 0.1, -0.7, 0, () => {
      k.box(S.Paint, P.olive, 0.56, 0.78, 0.4, 0, 0.39, 0, { wear: 0.4 });
      k.box(S.Paint, P.oliveDark, 0.6, 0.05, 0.44, 0, 0.8, 0, { wear: 0.4 });
      for (let j = 0; j < 4; j++) {
        k.box(S.Paint, P.dark, 0.48, 0.12, 0.02, 0, 0.17 + j * 0.16, 0.2, { wear: 0.3 });
        for (let i = 0; i < 5; i++) k.box(S.Lamp, i + j === 3 ? 0xff7a4a : 0x6fe07f, 0.02, 0.012, 0.006, -0.18 + i * 0.09, 0.2 + j * 0.16, 0.212, { r: 0.001 });
      }
      k.badge(0, 0.72, 0.205, 0.3, 0.09);
    });
    k.at(0.3, 0.1, -0.76, 0, () => {
      k.box(S.Wood, P.wood, 0.8, 0.035, 0.32, 0, 0.42, 0);
      for (const s of [-1, 1]) for (const t of [-1, 1]) k.bar(S.Steel, P.steel, [s * 0.36, 0, t * 0.13], [s * 0.36, 0.41, t * 0.13], 0.014);
      k.box(S.Paint, P.dark, 0.24, 0.16, 0.02, -0.18, 0.53, -0.06, { rx: -0.25 });
      k.box(S.Lamp, 0x7ab8d8, 0.21, 0.13, 0.004, -0.18, 0.532, -0.047, { rx: -0.25, r: 0.001 });
      k.box(S.Paint, P.dark, 0.24, 0.016, 0.13, -0.18, 0.446, 0.05);
      k.box(S.Paint, 0x565c3c, 0.2, 0.1, 0.16, 0.2, 0.49, 0, { wear: 0.4 });
      for (const s of [-1, 1]) k.bar(S.Steel, 0x2a2a28, [0.2 + s * 0.1, 0.54, 0.02], [0.2 + s * 0.17, 0.58, 0.1], 0.006);
    });
    // Camouflage net on poles over the bench.
    for (const [x, z, h] of [[-0.95, -0.95, 1.15], [0.9, -0.95, 1.1], [-0.95, -0.35, 1.02], [0.9, -0.38, 0.98]] as const) k.bar(S.Steel, P.steel, [x, 0.08, z], [x, h, z], 0.014);
    k.grid(S.Canvas, 0x737a50, 34, 12, (u, v, o) => {
      const hx = Math.abs(u - 0.5) * 2;
      o[0] = -1.0 + u * 1.95;
      o[1] = 1.13 - 0.14 * v - 0.08 * (1 - hx * hx) + 0.03 * noise3(u * 14, v * 8, 2);
      o[2] = -1.0 + (1 - v) * 0.66 + 0.02 * Math.sin(u * 25);
      o[4] = 0.7 + 0.6 * noise3(u * 9, v * 5, 7);
    }, { both: true });
    k.box(S.Paint, P.dark, 0.44, 0.14, 0.3, -0.62, 0.17, 0.35, { ry: 0.3, wear: 0.4 });
    k.box(S.Paint, P.dark, 0.44, 0.12, 0.3, -0.62, 0.3, 0.35, { ry: 0.3, wear: 0.4 });
    k.antenna(0.88, 0.1, -0.85, 1.25);
    k.badge(0.4, 0.2, 0.985, 0.5, 0.14);
  },

  /** Diesel generator set. */
  generator(k) {
    k.pad(1.92, 1.92, 0.08, S.Concrete, P.concreteDark);
    k.at(-0.15, 0.08, -0.22, 0, () => {
      const c = 0x6d7453;
      for (const s of [-1, 1]) k.box(S.Paint, P.dark, 1.42, 0.08, 0.1, 0, 0.04, s * 0.36, { wear: 0.6 });
      k.box(S.Paint, c, 1.4, 0.82, 0.88, 0, 0.49, 0, { wear: 0.45, r: 0.02 });
      k.box(S.Paint, P.oliveDark, 1.46, 0.05, 0.94, 0, 0.925, 0, { wear: 0.5, r: 0.015 });
      k.box(S.TeamPaint, 0xffffff, 1.38, 0.07, 0.01, 0, 0.82, 0.442, { wear: 0.45, r: 0.002 });
      k.sides((i) => {
        if (i % 2) {
          // Radiator grilles at both ends.
          for (let j = 0; j < 9; j++) k.box(S.Steel, 0x2a2b29, 0.62, 0.03, 0.03, 0, 0.2 + j * 0.065, 0.705, { rx: 0.6 });
          return;
        }
        for (const x of [-0.46, 0, 0.46]) {
          k.box(S.Paint, c, 0.4, 0.58, 0.015, x, 0.44, 0.445, { wear: 0.5 });
          for (let j = 0; j < 5; j++) k.box(S.Paint, P.oliveDark, 0.26, 0.018, 0.02, x, 0.28 + j * 0.045, 0.455, { rx: 0.6, wear: 0.5 });
          k.box(S.Steel, P.steel, 0.025, 0.06, 0.02, x + 0.16, 0.5, 0.458);
        }
      });
      k.box(S.Paint, P.dark, 0.3, 0.2, 0.02, 0, 0.62, 0.456, { wear: 0.2 });
      for (const x of [-0.08, 0, 0.08]) k.cyl(S.Lamp, 0xd8e0c8, 0.025, 0.025, 0.006, x, 0.65, 0.468, { rx: Math.PI / 2, seg: 12 });
      k.box(S.Paint, P.yellow, 0.14, 0.12, 0.004, -0.46, 0.62, 0.456, { wear: 0.4 });
      k.cyl(S.Rust, 0x5b4a40, 0.055, 0.055, 0.6, 0.5, 1.22, -0.22, { seg: 14 });
      k.cyl(S.Rust, 0x5b4a40, 0.085, 0.085, 0.3, 0.5, 1.2, -0.22, { seg: 16 });
      k.pipe(S.Rust, 0x5b4a40, [[0.5, 1.5, -0.22], [0.5, 1.6, -0.22], [0.58, 1.68, -0.22]], 0.05);
      for (const s of [-1, 1]) k.ring(S.Steel, P.steel, 0.05, 0.01, s * 0.55, 0.98, 0, { seg: 12 });
    });
    // Fuel tank on saddles, hoses, cable drum.
    k.at(0.42, 0.08, 0.6, 0, () => {
      k.cyl(S.Paint, 0x9a4630, 0.24, 0.24, 0.86, 0, 0.42, 0, { rz: Math.PI / 2, seg: 26, wear: 0.6 });
      for (const s of [-1, 1]) {
        k.ball(S.Paint, 0x9a4630, 0.24, s * 0.43, 0.42, 0, { rz: Math.PI / 2, sy: 0.35, wear: 0.6 });
        k.box(S.Paint, P.steel, 0.07, 0.26, 0.4, s * 0.27, 0.13, 0, { wear: 0.6 });
        k.ring(S.Steel, P.steel, 0.245, 0.01, s * 0.27, 0.42, 0, { ry: Math.PI / 2 });
      }
      k.cyl(S.Steel, P.steel, 0.05, 0.05, 0.06, 0.05, 0.68, 0, { seg: 14 });
      k.pipe(S.Rubber, 0x191816, [[-0.42, 0.3, -0.1], [-0.55, 0.12, -0.2], [-0.5, 0.12, -0.45], [-0.45, 0.2, -0.42]], 0.018);
    });
    k.at(-0.62, 0.08, 0.62, 0.5, () => {
      for (const s of [-1, 1]) k.cyl(S.Wood, P.wood, 0.22, 0.22, 0.03, 0, 0.22, s * 0.12, { rx: Math.PI / 2, seg: 22 });
      k.cyl(S.Rubber, 0x1c1b19, 0.16, 0.16, 0.22, 0, 0.22, 0, { rx: Math.PI / 2, seg: 20 });
      for (let i = 0; i < 5; i++) k.ring(S.Rubber, 0x22211e, 0.16, 0.016, 0, 0.22, -0.08 + i * 0.04, { seg: 20 });
    });
    k.pipe(S.Rubber, 0x1c1b19, [[-0.5, 0.1, 0.45], [-0.3, 0.095, 0.35], [-0.1, 0.1, 0.3]], 0.018);
  },

  /** Searchlight mast (the lamp itself is a separate, turning part). */
  searchlight(k) {
    mast(k, 0.6, 2.56, 0x5d6355, 3);
    k.box(S.Paint, P.steel, 1.6, 0.06, 1.6, 0, 2.6, 0, { wear: 0.6 });
    for (let i = 0; i < 9; i++) k.box(S.Steel, 0x6c6c66, 1.56, 0.022, 0.1, 0, 2.64, -0.72 + i * 0.18, { wear: 0.5 });
    k.sides((i) => {
      for (const x of [-0.76, 0, 0.76]) k.bar(S.Paint, P.yellow, [x, 2.64, 0.77], [x, 3.0, 0.77], 0.014, { wear: 0.6 });
      if (i !== 1) for (const y of [2.82, 3.0]) k.bar(S.Paint, P.yellow, [-0.76, y, 0.77], [0.76, y, 0.77], 0.012, { wear: 0.6 });
    });
    k.at(0, 0, 0, Math.PI / 2, () => k.ladder(0, 0, 0.7, 2.75));
    k.badge(0, 2.6, 0.81, 0.5, 0.14);
    k.cyl(S.Paint, P.steel, 0.12, 0.16, 0.14, 0, 2.71, 0, { seg: 18, wear: 0.5 });
    k.box(S.Paint, 0x4b5a50, 0.3, 0.42, 0.2, 0.3, 0.35, 0.62, { wear: 0.4 });
    k.pipe(S.Rubber, 0x1c1b19, [[0.3, 0.55, 0.6], [0.55, 1.0, 0.63], [0.58, 2.0, 0.63], [0.45, 2.62, 0.5], [0.1, 2.67, 0.1]], 0.014);
  },

  /** Ground radar and camera on a guyed mast. */
  sensor(k) {
    k.box(S.Concrete, P.concreteDark, 0.52, 0.18, 0.52, 0, 0.07, 0, { wear: 0.2, r: 0.02 });
    k.cyl(S.Paint, 0x6d7263, 0.035, 0.05, 1.5, 0, 0.9, 0, { seg: 14, wear: 0.4 });
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094 + 0.5;
      k.bar(S.Steel, P.grey, [0, 1.3, 0], [Math.cos(a) * 0.44, 0.02, Math.sin(a) * 0.44], 0.004);
    }
    k.ball(S.Paint, P.white, 0.17, 0, 1.76, 0, { wear: 0.3, seg: 24 });
    k.cyl(S.Paint, P.dark, 0.13, 0.09, 0.08, 0, 1.6, 0, { seg: 20, wear: 0.3 });
    k.box(S.Paint, P.dark, 0.13, 0.1, 0.2, 0.12, 1.32, 0.06, { wear: 0.3 });
    k.cyl(S.Glass, 0x101820, 0.035, 0.035, 0.02, 0.12, 1.32, 0.165, { rx: Math.PI / 2, seg: 14 });
    k.box(S.Paint, P.olive, 0.24, 0.32, 0.14, 0, 0.5, 0.09, { wear: 0.4 });
    k.box(S.Lamp, 0x6fe07f, 0.02, 0.02, 0.006, 0.07, 0.6, 0.163, { r: 0.001 });
    k.at(-0.02, 1.05, -0.05, Math.PI, () => {
      k.box(S.Paint, P.steel, 0.4, 0.28, 0.02, 0, 0, 0.12, { rx: -0.7, wear: 0.2 });
      k.box(S.Glass, 0x16233c, 0.37, 0.25, 0.008, 0, 0.012, 0.132, { rx: -0.7 });
    });
  },

  /** Floodlight mast; the lit panel is added by the game (it follows power and night). */
  floodlight(k) {
    k.box(S.Concrete, P.concreteDark, 0.52, 0.24, 0.52, 0, 0.09, 0, { wear: 0.3, r: 0.02 });
    k.cyl(S.Paint, 0x6a6d64, 0.04, 0.075, 2.95, 0, 1.6, 0, { seg: 16, wear: 0.5 });
    k.cyl(S.Paint, 0x6a6d64, 0.12, 0.13, 0.03, 0, 0.225, 0, { seg: 16, wear: 0.5 });
    for (let i = 0; i < 4; i++) k.cyl(S.Steel, P.steel, 0.014, 0.014, 0.04, Math.cos(i * 1.57 + 0.78) * 0.095, 0.25, Math.sin(i * 1.57 + 0.78) * 0.095, { seg: 6 });
    k.box(S.Paint, 0x4b5a50, 0.16, 0.26, 0.1, 0, 0.75, 0.09, { wear: 0.4 });
    k.pipe(S.Rubber, 0x1c1b19, [[0.02, 0.85, 0.1], [0.05, 1.5, 0.06], [0.05, 2.6, 0.05], [0.03, 3.0, 0.02]], 0.009);
    for (let i = 0; i < 8; i++) k.bar(S.Steel, P.steel, [i % 2 ? -0.09 : 0.09, 1.1 + i * 0.2, 0], [i % 2 ? 0 : 0, 1.1 + i * 0.2, 0], 0.008);
    // Lamp housing with cooling fins and a yoke.
    k.at(0, 3.1, 0.12, 0, () => {
      k.box(S.Paint, P.dark, 0.5, 0.3, 0.07, 0, 0, 0, { wear: 0.3, r: 0.015 });
      for (let i = 0; i < 9; i++) k.box(S.Paint, P.dark, 0.012, 0.26, 0.08, -0.2 + i * 0.05, 0, -0.07, { wear: 0.3 });
      for (const s of [-1, 1]) k.box(S.Steel, P.steel, 0.02, 0.05, 0.24, s * 0.262, 0, -0.06, { wear: 0.4 });
      k.box(S.Paint, P.dark, 0.54, 0.015, 0.14, 0, 0.158, 0.05, { wear: 0.3 });
    }, 0.35);
    k.box(S.Steel, P.steel, 0.56, 0.04, 0.05, 0, 3.02, 0, { wear: 0.4 });
  },

  /** Arms factory: sawtooth roof, loading door, chimney. */
  arms(k) {
    k.box(S.Concrete, P.concreteDark, 2.88, 0.4, 2.68, 0, 0.0, -0.1);
    k.box(S.Block, 0x9b9184, 2.8, 1.36, 2.6, 0, 0.68, -0.1, { r: 0.018 });
    k.box(S.Concrete, P.concreteDark, 2.88, 0.09, 2.68, 0, 1.38, -0.1);
    // Three sawteeth: glazed upright side facing back, sheet slope facing the front.
    for (let i = 0; i < 3; i++) {
      const z = -1.28 + i * 0.86;
      k.sheetRoof(0, 1.8, z + 0.46, 2.84, 0.86, 0.36, 0x85806f, 0.45);
      k.box(S.Paint, P.oliveDark, 2.76, 0.36, 0.03, 0, 1.61, z + 0.02, { wear: 0.4 });
      k.at(0, 0, z, Math.PI, () => {
        for (let j = 0; j < 6; j++) k.box(S.Glass, P.glass, 0.4, 0.26, 0.01, -1.1 + j * 0.44, 1.62, 0.002, { wear: 1, r: 0.001 });
      });
      for (const s of [-1, 1]) k.grid(S.Sheet, 0x85806f, 4, 1, (u, v, o) => {
        o[0] = s * 1.39;
        o[1] = 1.42 + (1 - v) * 0.37 * (1 - u);
        o[2] = z + 0.03 + u * 0.84;
      }, { both: true, wear: 0.4 });
    }
    k.roller(0.6, 0.04, 1.205, 1.0, 0.94, 0x55584c, 0.3);
    k.door(-0.32, 0.04, 1.205, 0.38, 0.84, 'steel', P.olive);
    k.box(S.TeamPaint, 0xffffff, 2.7, 0.12, 0.02, 0, 1.2, 1.21, { wear: 0.45 });
    k.wallLamp(0.02, 1.02, 1.2);
    k.window(-0.92, 0.82, 1.2, 0.5, 0.36, { bars: true, frame: P.steel, panes: 3 });
    k.sides((i) => {
      if (i === 0) return;
      const z = i === 2 ? 1.4 : 1.4;
      const off = i === 1 ? 0.1 : i === 3 ? -0.1 : 0;
      for (const x of [-0.85, 0, 0.85]) k.window(x + off, 0.9, z, 0.5, 0.34, { frame: P.steel, panes: 3 });
      k.pipe(S.Steel, P.grey, [[1.22 + off, 1.35, z + 0.03], [1.22 + off, 0.7, z + 0.03], [1.22 + off, 0.04, z + 0.06]], 0.03);
      if (i === 1) k.ac(0.5, 0.45, z, 1.1);
    });
    // Chimney with bands and a ladder.
    k.cyl(S.Block, 0x9a6f58, 0.17, 0.23, 1.45, -0.9, 2.08, -0.9, { seg: 20 });
    k.ring(S.Rust, P.rust, 0.19, 0.012, -0.9, 2.35, -0.9, { rx: Math.PI / 2 });
    k.ring(S.Rust, P.rust, 0.21, 0.012, -0.9, 1.95, -0.9, { rx: Math.PI / 2 });
    k.cyl(S.Rubber, 0x16130f, 0.13, 0.13, 0.02, -0.9, 2.81, -0.9, { seg: 18 });
    k.ladder(-0.9, 1.6, -0.68, 1.1);
    // Loading area: crates, shells on a pallet, drums.
    k.crate(-1.0, 0, 1.42, 0.52, 0.36, 0.34, 0.05, 0x6f7450);
    k.crate(-0.98, 0.36, 1.42, 0.5, 0.2, 0.3, -0.06, 0x6f7450);
    k.pallet(1.34, 0, 1.4, 0.1, 0.42, 0.36);
    if (!k.lod) for (let i = 0; i < 12; i++) {
      const x = 1.2 + (i % 4) * 0.09;
      const z = 1.3 + Math.floor(i / 4) * 0.1;
      k.cyl(S.Paint, P.olive, 0.036, 0.036, 0.2, x, 0.16, z, { seg: 12, wear: 0.3 });
      k.cyl(S.Steel, 0x8b7a4a, 0.008, 0.036, 0.09, x, 0.305, z, { seg: 12 });
    }
    k.drum(1.62, 0, 0.7, P.olive);
    k.drum(1.6, 0, 0.36, 0x9a4630);
  },

  /** Armoury: a low ammunition bunker banked with earth. */
  armory(k) {
    k.box(S.Cast, P.concrete, 2.74, 1.2, 2.74, 0, 0.6, 0, { r: 0.03 });
    k.box(S.Concrete, P.concreteDark, 2.96, 0.16, 2.96, 0, 1.24, 0, { r: 0.03 });
    // Earth over the roof and against three sides, held by sandbags.
    k.grid(S.Dirt, 0xb0925f, 30, 30, (u, v, o) => {
      const x = (u - 0.5) * 2.8;
      const z = (0.5 - v) * 2.8;
      const e = Math.max(Math.abs(x), Math.abs(z)) / 1.4;
      o[0] = x;
      o[1] = 1.32 + 0.17 * (1 - Math.pow(e, 4)) * (0.6 + 0.8 * noise3(x * 1.6, 2, z * 1.6));
      o[2] = z;
    });
    k.sides((i) => {
      if (i === 0) return;
      k.grid(S.Dirt, 0xb0925f, 24, 10, (u, v, o) => {
        const x = (u - 0.5) * 3.0;
        const n = noise3(x * 1.8 + i * 5, v * 3, 4);
        const end = Math.min(1, (1.5 - Math.abs(x)) / 0.35);
        const h = (0.78 + 0.16 * n) * end;
        o[0] = x;
        o[1] = v * h;
        o[2] = 1.38 + (1 - v) * (0.34 + 0.12 * n) * Math.max(end, 0.05);
      });
      k.bags(0, 1.32, 1.36, 2.7, 1);
      for (const x of [-0.7, 0.7]) {
        k.cyl(S.Steel, P.steel, 0.05, 0.05, 0.3, x, 1.5, 0.7, { seg: 12, wear: 0.4 });
        k.cyl(S.Steel, P.steel, 0.02, 0.09, 0.06, x, 1.68, 0.7, { seg: 12, wear: 0.4 });
      }
    });
    // Blast door in a deep frame between wing walls.
    for (const s of [-1, 1]) {
      k.box(S.Cast, P.concreteDark, 0.16, 1.16, 0.34, s * 0.72, 0.58, 1.48, { r: 0.02 });
      k.box(S.Paint, P.olive, 0.52, 0.9, 0.06, s * 0.265, 0.49, 1.395, { wear: 0.45 });
      for (const y of [0.22, 0.5, 0.78]) k.box(S.Paint, P.oliveDark, 0.48, 0.05, 0.03, s * 0.265, y, 1.435, { wear: 0.55 });
      k.ring(S.Steel, P.steel, 0.07, 0.009, s * 0.09, 0.56, 1.46, { seg: 16 });
      k.bags(s * 1.12, 0, 1.52, 0.66, 5);
    }
    k.box(S.Cast, P.concreteDark, 1.62, 0.14, 0.36, 0, 1.13, 1.48, { r: 0.02 });
    k.badge(0, 1.13, 1.67, 0.7, 0.1);
    for (let i = 0; i < 8; i++) k.box(S.Paint, i % 2 ? P.dark : P.yellow, 0.13, 0.05, 0.01, -0.455 + i * 0.13, 0.99, 1.4, { wear: 0.5, r: 0.002 });
    k.wallLamp(0, 1.06, 1.63);
    k.box(S.Paint, P.white, 0.16, 0.16, 0.01, -0.72, 0.75, 1.656, { rz: 0.785, wear: 0.3 });
    // Ammunition stacked outside.
    k.crate(-1.05, 0.0, 1.86, 0.62, 0.2, 0.26, 0.04, 0x66704a);
    k.crate(-1.05, 0.2, 1.86, 0.6, 0.18, 0.25, -0.03, 0x66704a);
    k.crate(1.08, 0.0, 1.84, 0.62, 0.2, 0.26, -0.05, 0x66704a);
    k.ammo(0.95, 0.2, 1.84, 0.1);
    k.ammo(1.22, 0.2, 1.85, -0.2);
  },

  /** Barracks hut with a parade yard. */
  barracks(k) {
    k.box(S.Concrete, P.concreteDark, 2.94, 0.36, 1.86, 0, 0.0, -0.5);
    k.box(S.Plaster, 0xb5a27a, 2.84, 1.12, 1.76, 0, 0.56, -0.5, { r: 0.018 });
    k.sheetRoof(0, 1.42, 0.01, 3.06, 1.1, 0.26, 0x66714c, 0.35);
    k.at(0, 0, -1.0, Math.PI, () => k.sheetRoof(0, 1.42, 0.01, 3.06, 1.1, 0.26, 0x66714c, 0.35));
    k.bar(S.Rust, P.steel, [-1.53, 1.43, -0.5], [1.53, 1.43, -0.5], 0.035);
    for (const s of [-1, 1]) k.grid(S.Plaster, 0xb5a27a, 6, 2, (u, v, o) => {
      o[0] = s * 1.4;
      o[1] = 1.1 + (1 - v) * 0.3 * (1 - Math.abs(u - 0.5) * 2);
      o[2] = -1.36 + u * 1.74;
    }, { both: true });
    k.door(0, 0.16, 0.385, 0.42, 0.82, 'steel', P.olive);
    k.box(S.Concrete, P.concreteDark, 0.8, 0.16, 0.3, 0, 0.07, 0.52, { wear: 0.3 });
    k.badge(0, 1.09, 0.39, 0.64, 0.13);
    k.wallLamp(0.32, 0.95, 0.38);
    for (const x of [-1.05, -0.55, 0.62, 1.1]) k.window(x, 0.74, 0.382, 0.3, 0.34, { frame: P.oliveDark });
    k.at(0, 0, -0.5, 0, () => k.sides((i) => {
      if (i === 0) return;
      const z = i === 2 ? 0.88 : 1.42;
      const xs = i === 2 ? [-1.0, -0.35, 0.35, 1.0] : [-0.4, 0.4];
      for (const x of xs) k.window(x, 0.74, z, 0.32, 0.34, { frame: P.oliveDark });
      if (i === 1) k.ac(0, 0.45, z, 0.9);
    }));
    // Yard: raked gravel, kerb stones, pull-up bar, tyres, boots by the step, flag.
    k.at(0, 0, 0.95, 0, () => k.yard(2.95, 1.1, 0xb0956c));
    for (let i = 0; i < 12; i++) k.ball(S.Plaster, 0xd8d0be, 0.045, -1.4 + i * 0.255, 0.05, 1.42, { sy: 0.8, seg: 7 });
    for (const x of [-1.25, -0.45]) k.bar(S.Steel, P.steel, [x, 0, 1.15], [x, 1.02, 1.15], 0.022, { wear: 0.5 });
    k.bar(S.Steel, 0x8a8a84, [-1.25, 1.0, 1.15], [-0.45, 1.0, 1.15], 0.016, { wear: 0.3 });
    k.box(S.Wood, P.wood, 0.7, 0.03, 0.16, 0.72, 0.24, 0.62);
    for (const s of [-0.28, 0.28]) k.box(S.Wood, P.woodDark, 0.04, 0.22, 0.14, 0.72 + s, 0.13, 0.62);
    for (let i = 0; i < 3; i++) for (const s of [-0.03, 0.03]) k.box(S.Cloth, 0x3a3026, 0.035, 0.07, 0.09, 0.52 + i * 0.17 + s, 0.29, 0.62, { r: 0.012 });
    k.bags(1.32, 0.03, 0.7, 0.36, 3, Math.PI / 2);
    k.tyre(-1.3, 0.03, 0.7, 0.17);
    k.tyre(-1.3, 0.13, 0.7, 0.17);
    k.ammo(0.3, 0.03, 0.75, 0.3);
    k.flag(1.3, 0.02, 1.2, 2.2, 0.68);
  },

  /** Pumpjack with a storage tank. */
  derrick(k) {
    k.pad(1.92, 1.92, 0.08, S.Concrete, P.concreteDark);
    const red = 0x8f3f2c;
    for (const s of [-1, 1]) k.box(S.Paint, P.steel, 0.1, 0.12, 1.8, s * 0.2, 0.14, 0, { wear: 0.6 });
    // Samson post, walking beam, horse head, bridle, polished rod, wellhead.
    for (const s of [-1, 1]) {
      k.beam(S.Paint, P.steel, [s * 0.3, 0.18, 0.1], [s * 0.05, 1.46, -0.05], 0.08, { wear: 0.6 });
      k.beam(S.Paint, P.steel, [s * 0.3, 0.18, -0.4], [s * 0.05, 1.46, -0.1], 0.08, { wear: 0.6 });
      k.bar(S.Paint, P.steel, [s * 0.22, 0.6, 0.05], [s * 0.22, 0.6, -0.3], 0.02, { wear: 0.6 });
    }
    k.at(0, 1.54, -0.07, 0, () => {
      k.box(S.Paint, red, 0.13, 0.16, 1.72, 0, 0, 0.08, { wear: 0.5 });
      for (const y of [-0.085, 0.085]) k.box(S.Paint, red, 0.17, 0.025, 1.72, 0, y, 0.08, { wear: 0.5 });
      // Horse head: an arc-faced plate.
      for (let i = 0; i < 9; i++) {
        const a = -0.75 + i * 0.19;
        k.box(S.Paint, red, 0.12, 0.13, 0.3, 0, -0.08 + Math.sin(a) * 0.36, 0.86 + Math.cos(a) * 0.22 - 0.1, { rx: -a, wear: 0.5 });
      }
      k.cyl(S.Steel, P.steel, 0.07, 0.07, 0.28, 0, -0.1, 0, { rz: Math.PI / 2, seg: 16 });
    }, 0.1);
    for (const s of [-1, 1]) k.bar(S.Steel, P.dark, [s * 0.04, 1.25, 1.02], [s * 0.02, 0.85, 0.96], 0.006);
    k.cyl(S.Steel, 0xa0a09a, 0.012, 0.012, 0.55, 0, 0.68, 0.96, { seg: 8 });
    k.cyl(S.Paint, 0x8a8f3a, 0.07, 0.09, 0.3, 0, 0.23, 0.92, { seg: 16, wear: 0.6 });
    k.cyl(S.Paint, 0x8a8f3a, 0.11, 0.11, 0.03, 0, 0.32, 0.92, { seg: 16, wear: 0.6 });
    k.bar(S.Paint, 0x8a8f3a, [-0.2, 0.24, 0.92], [0.2, 0.24, 0.92], 0.03, { wear: 0.6 });
    k.ring(S.Paint, 0x9c3a2a, 0.06, 0.009, -0.22, 0.24, 0.92, { ry: Math.PI / 2, seg: 14 });
    // Counterweight crank, gearbox and motor.
    for (const s of [-1, 1]) {
      k.at(s * 0.22, 0.62, -0.72, 0, () => {
        k.box(S.Paint, P.dark, 0.05, 0.62, 0.13, 0, -0.1, 0, { wear: 0.4 });
        k.cyl(S.Paint, 0xb58a2e, 0.18, 0.18, 0.08, 0, -0.26, 0, { rz: Math.PI / 2, seg: 22, wear: 0.5 });
        k.beam(S.Paint, P.steel, [0, 0.16, 0], [-s * 0.12, 0.98, 0.0], 0.045, { wear: 0.5 });
      }, 0.5);
    }
    k.box(S.Paint, P.olive, 0.28, 0.4, 0.34, 0, 0.5, -0.72, { wear: 0.5 });
    k.box(S.Paint, P.olive, 0.24, 0.24, 0.3, 0, 0.26, -0.72, { wear: 0.5 });
    k.cyl(S.Paint, 0x35506e, 0.11, 0.11, 0.28, -0.42, 0.28, -0.72, { rz: Math.PI / 2, seg: 18, wear: 0.4 });
    // Tank with a ladder and pipework.
    k.cyl(S.Paint, 0x3f4a42, 0.35, 0.35, 0.8, 0.62, 0.48, 0.52, { seg: 30, wear: 0.6 });
    k.cyl(S.Paint, 0x3f4a42, 0.05, 0.36, 0.08, 0.62, 0.92, 0.52, { seg: 30, wear: 0.6 });
    for (const y of [0.12, 0.48, 0.86]) k.ring(S.Paint, 0x3f4a42, 0.352, 0.012, 0.62, y, 0.52, { rx: Math.PI / 2, seg: 30, wear: 0.6 });
    k.box(S.TeamPaint, 0xffffff, 0.3, 0.18, 0.02, 0.62, 0.62, 0.862, { wear: 0.4 });
    k.pipe(S.Rust, 0x6a5a4c, [[0.12, 0.22, 0.92], [0.25, 0.16, 0.92], [0.34, 0.14, 0.8], [0.36, 0.2, 0.66]], 0.028);
    k.box(S.TeamPaint, 0xffffff, 0.46, 0.2, 0.025, -0.62, 0.42, 0.9, { wear: 0.4 });
    for (const s of [-0.18, 0.18]) k.bar(S.Steel, P.steel, [-0.62 + s, 0.05, 0.89], [-0.62 + s, 0.5, 0.89], 0.012);
    k.drum(-0.7, 0.08, 0.35, P.rust);
    k.drum(-0.72, 0.08, 0.02, P.olive);
  },

  /** Vehicle workshop: an arched steel hangar with a yard. */
  motorpool(k) {
    k.pad(2.92, 2.92, 0.06, S.Asphalt, P.asphalt);
    const W = 1.3;
    const z0 = -1.38;
    const z1 = 0.78;
    const arc = (a: number): [number, number] => [Math.cos(a) * W * (Math.abs(Math.cos(a)) > 0.92 ? 1 : 1), 0.62 + Math.sin(a) * 1.1];
    k.grid(S.Sheet, 0x858c74, 60, 56, (u, v, o) => {
      // Straight walls below, a half ellipse above, ribbed along its length.
      const t = u * 1.3 - 0.15;
      const rib = k.lod ? 0 : 0.012 * Math.sin(v * 24 * Math.PI * 2);
      if (t < 0 || t > 1) {
        o[0] = (t < 0 ? -1 : 1) * (W + rib);
        o[1] = 0.62 * (1 - Math.min(1, (t < 0 ? -t : t - 1) / 0.15)) + 0.04;
      } else {
        const [x, y] = arc(Math.PI * (1 - t));
        o[0] = x * (1 + rib / W);
        o[1] = y + rib;
      }
      o[2] = z1 + (z0 - z1) * v;
    }, { both: true, wear: 0.35 });
    // End walls follow the arch.
    for (const [z, s] of [[z1 - 0.03, 1], [z0 + 0.03, -1]] as const) {
      for (let i = 0; i < 12; i++) {
        const x = -1.19 + (i * 2.38) / 11;
        const y = 0.62 + 1.1 * Math.sqrt(Math.max(0, 1 - ((Math.abs(x) + 0.09) / W) ** 2));
        const door = s > 0 && Math.abs(x) < 0.76 ? 1.18 : 0.04;
        if (y > door) k.box(S.Paint, 0x6d745c, 0.216, y - door, 0.03, x, (y + door) / 2, z, { wear: 0.45, r: 0.006 });
      }
      k.pipe(S.Paint, P.oliveDark, Array.from({ length: 13 }, (_, i) => { const [x, y] = arc((Math.PI * i) / 12); return [x, y, z + s * 0.03] as const; }), 0.028, { wear: 0.5 });
    }
    // Open sliding doors, a dark interior with work lights and a jacked-up truck chassis.
    k.box(S.Rubber, 0x1a1815, 1.56, 1.14, 0.02, 0, 0.6, -0.6);
    k.box(S.Asphalt, 0x3d3a35, 1.56, 0.02, 1.4, 0, 0.075, 0.1);
    k.at(0.1, 0.06, 0.2, 0.05, () => {
      for (const s of [-1, 1]) k.box(S.Paint, P.dark, 0.05, 0.08, 1.1, s * 0.16, 0.3, 0, { wear: 0.5 });
      k.box(S.Paint, P.olive, 0.6, 0.34, 0.3, 0, 0.5, 0.42, { wear: 0.45 });
      k.box(S.Glass, P.glass, 0.5, 0.16, 0.01, 0, 0.58, 0.576);
      for (const s of [-1, 1]) for (const t of [-0.36, 0.32]) k.tyre(s * 0.32, 0.02, t, 0.15, Math.PI / 2);
    });
    for (const s of [-1, 1]) {
      k.box(S.Paint, 0x5b624b, 0.44, 1.14, 0.03, s * 1.02, 0.62, 0.82, { wear: 0.5 });
      for (const y of [0.2, 0.62, 1.04]) k.box(S.Paint, 0x4b513e, 0.42, 0.04, 0.03, s * 1.02, y, 0.842, { wear: 0.6 });
    }
    k.box(S.Paint, P.steel, 2.5, 0.05, 0.07, 0, 1.24, 0.83, { wear: 0.5 });
    k.box(S.TeamPaint, 0xffffff, 1.3, 0.16, 0.02, 0, 1.38, 0.8, { wear: 0.4 });
    for (const x of [-0.4, 0.4]) k.box(S.Lamp, 0xffe2b0, 0.3, 0.03, 0.05, x, 1.13, 0.4);
    k.window(-0.62, 1.45, z1, 0.0, 0.0, { lit: false });
    k.cyl(S.Rust, 0x5b5a55, 0.06, 0.06, 0.4, -0.6, 1.72, -0.9, { seg: 12 });
    k.cyl(S.Rust, 0x5b5a55, 0.02, 0.1, 0.06, -0.6, 1.94, -0.9, { seg: 12 });
    // Fuel pump, tool cart, tyres, drums, engine on a stand.
    k.at(1.12, 0.06, 1.16, 0, () => {
      k.box(S.Concrete, P.concreteDark, 0.4, 0.06, 0.36, 0, 0.03, 0);
      k.box(S.Paint, 0xb8902f, 0.25, 0.6, 0.2, 0, 0.36, 0, { wear: 0.5, r: 0.02 });
      k.box(S.Glass, 0x1a2226, 0.17, 0.1, 0.008, 0, 0.55, 0.102, { wear: 0.6 });
      k.box(S.Paint, P.dark, 0.05, 0.13, 0.04, 0.145, 0.42, 0.03);
      k.pipe(S.Rubber, 0x191816, [[0.14, 0.5, 0.03], [0.26, 0.4, 0.06], [0.24, 0.16, 0.08], [0.13, 0.2, 0.06]], 0.013);
    });
    k.at(-0.95, 0.06, 1.15, 0.2, () => {
      k.box(S.Paint, 0x9c3226, 0.32, 0.36, 0.22, 0, 0.24, 0, { wear: 0.4 });
      for (let i = 0; i < 4; i++) k.box(S.Steel, 0x8f8f88, 0.24, 0.012, 0.01, 0, 0.13 + i * 0.075, 0.114);
      k.box(S.Steel, P.steel, 0.1, 0.03, 0.04, 0.05, 0.435, 0, { ry: 0.4 });
    });
    for (let i = 0; i < 4; i++) k.tyre(-1.3, 0.06 + i * 0.095, 1.28, 0.17);
    k.tyre(-1.02, 0.03, 1.4, 0.17, 0.2);
    k.drum(0.62, 0.06, 1.28, P.olive);
    k.drum(0.45, 0.06, 1.02, 0x35506e);
  },

  /** Two buried anti-tank mines and a warning sign. */
  mines(k) {
    for (const [x, z, r] of [[-0.22, -0.18, 0.5], [0.22, 0.2, 1.7]]) {
      k.at(x, 0, z, r, () => {
        k.grid(S.Dirt, 0xa88654, 20, 6, (u, v, o) => {
          const a = u * Math.PI * 2;
          const q = 0.14 + (1 - v) * 0.26;
          o[0] = Math.sin(a) * q * (1 + 0.1 * Math.sin(a * 3 + x * 9));
          o[1] = 0.05 * Math.sin(v * Math.PI) ** 0.8 - (v < 0.1 ? 0.01 : 0);
          o[2] = Math.cos(a) * q;
        });
        k.cyl(S.Paint, 0x5b6244, 0.15, 0.155, 0.045, 0, 0.025, 0, { seg: 26, wear: 0.5 });
        k.cyl(S.Paint, 0x4b5139, 0.065, 0.075, 0.02, 0, 0.055, 0, { seg: 18, wear: 0.6 });
        k.ring(S.Paint, 0x4b5139, 0.115, 0.006, 0, 0.048, 0, { rx: Math.PI / 2, seg: 24, wear: 0.5 });
        k.box(S.Paint, 0x4b5139, 0.09, 0.012, 0.02, 0.09, 0.052, 0, { wear: 0.5 });
      });
    }
    k.bar(S.Wood, P.woodDark, [0.38, 0, -0.38], [0.385, 0.36, -0.385], 0.012);
    k.box(S.Paint, 0xa8322a, 0.19, 0.13, 0.008, 0.385, 0.33, -0.372, { rz: 0.07, wear: 0.5 });
    k.box(S.Paint, P.white, 0.05, 0.055, 0.004, 0.385, 0.34, -0.366, { rz: 0.07, wear: 0.4 });
  },

  /** Anti-tank ditch. */
  ditch(k) {
    channel(k, 0xb08f5e, 0.14, 0.2);
    for (let i = 0; i < 9; i++) k.ball(S.Rock, 0x9a7f58, k.vary(0.02, 0.05), k.vary(-0.45, 0.45), 0.14, (i % 2 ? 1 : -1) * k.vary(0.36, 0.5), { sy: 0.7, seg: 7 });
    for (const x of [-0.36, 0.05, 0.4]) k.beam(S.Rust, 0x5f4433, [x, 0.0, -0.1], [x + 0.03, 0.34, 0.2], 0.045);
  },

  /** Ditch filled with fuel, ready to burn. */
  trench(k) {
    channel(k, 0x9a7d54, 0.25, 0.14);
    k.box(S.Glass, 0x0b0908, 1.0, 0.012, 0.6, 0, 0.03, 0, { r: 0.001 });
    k.pipe(S.Rust, 0x5b4a40, [[-0.5, 0.17, 0.42], [-0.15, 0.18, 0.43], [0.15, 0.175, 0.42], [0.5, 0.17, 0.42]], 0.02);
    k.pipe(S.Rust, 0x5b4a40, [[0.1, 0.17, 0.42], [0.1, 0.18, 0.34], [0.1, 0.08, 0.28]], 0.016);
    k.ring(S.Paint, 0x9c3a2a, 0.045, 0.007, -0.2, 0.225, 0.43, { rx: Math.PI / 2, seg: 14 });
  },

  /** Coils of razor wire between pickets, along x. */
  wire(k) {
    for (const x of [-0.42, 0.42]) {
      k.beam(S.Rust, 0x5b4636, [x, -0.05, 0], [x + 0.01, 0.56, 0.01], 0.03);
      k.bar(S.Rust, 0x5b4636, [x, 0.5, 0], [x, 0, 0.26], 0.007);
    }
    const coil = (r: number, y: number, z: number, turns: number, color: number, ph: number): void => {
      const pts: [number, number, number][] = [];
      const n = turns * (k.lod ? 6 : 12);
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * turns * Math.PI * 2 + ph;
        pts.push([-0.5 + i / n, y + Math.sin(a) * r, z + Math.cos(a) * r * 0.95]);
      }
      for (let i = 0; i < n; i++) k.bar(S.Steel, color, pts[i], pts[i + 1], k.lod ? 0.013 : 0.0045, { seg: 3 });
      if (!k.lod) for (let i = 1; i < n; i += 1) {
        const [x, py, pz] = pts[i];
        const d = 0.022;
        k.box(S.Steel, 0xa5a7a0, d * 1.6, 0.003, d * 0.7, x, py, pz, { rx: i * 1.3, ry: i * 0.9, r: 0.0005 });
      }
    };
    coil(0.23, 0.25, -0.03, 5, 0x8d8f88, 0);
    coil(0.18, 0.22, 0.12, 4, 0x7d7f78, 1.7);
    for (const y of [0.3, 0.5]) k.bar(S.Steel, 0x8d8f88, [-0.5, y, 0], [0.5, y, 0], 0.004, { seg: 3 });
  },

  /** Mortar pit in a ring of sandbags, with a counter-battery radar. */
  mortar(k) {
    k.yard(1.94, 1.94);
    for (let r = 0; r < 4; r++) {
      const n = 15;
      for (let i = 0; i < n; i++) {
        const a = ((i + (r % 2) * 0.5) / n) * Math.PI * 2;
        // Gap at the back to get in.
        if (Math.abs(Math.atan2(Math.sin(a - Math.PI), Math.cos(a - Math.PI))) < 0.32) continue;
        if (k.lod) {
          if (r === 3) k.box(S.Canvas, 0xa8946a, 0.36, 0.4, 0.2, Math.sin(a) * 0.8, 0.22, Math.cos(a) * 0.8, { ry: a });
        } else k.sack(Math.sin(a) * (0.82 - r * 0.012), 0.03 + r * 0.095, Math.cos(a) * (0.82 - r * 0.012), a + k.vary(-0.08, 0.08), [0xa8946a, 0x9c8a63, 0xb09c74][i % 3]);
      }
    }
    // Tube, bipod, baseplate, sight.
    k.cyl(S.Paint, 0x3b4034, 0.24, 0.27, 0.04, 0, 0.07, -0.14, { seg: 24, wear: 0.6 });
    for (let i = 0; i < 6; i++) k.box(S.Paint, 0x3b4034, 0.03, 0.035, 0.22, Math.sin(i * 1.047) * 0.13, 0.095, -0.14 + Math.cos(i * 1.047) * 0.13, { ry: i * 1.047, wear: 0.6 });
    k.bar(S.Steel, 0x3c4038, [0, 0.1, -0.14], [0, 0.98, 0.3], 0.062, { seg: 20, wear: 0.4 });
    k.bar(S.Steel, 0x2a2c27, [0, 0.93, 0.275], [0, 0.99, 0.305], 0.07, { seg: 20, wear: 0.4 });
    k.bar(S.Rubber, 0x0d0c0b, [0, 0.985, 0.302], [0, 0.992, 0.306], 0.05, { seg: 18 });
    k.bar(S.Steel, 0x3c4038, [0, 0.4, 0.01], [0, 0.46, 0.04], 0.072, { seg: 20 });
    for (const s of [-1, 1]) k.bar(S.Steel, 0x4a4e42, [s * 0.02, 0.68, 0.17], [s * 0.26, 0.06, 0.48], 0.016, { wear: 0.4 });
    k.bar(S.Steel, 0x4a4e42, [-0.16, 0.3, 0.36], [0.16, 0.3, 0.36], 0.009);
    k.box(S.Paint, P.dark, 0.04, 0.09, 0.05, 0.09, 0.72, 0.12);
    // Bombs ready in an open crate and leaning on the wall.
    k.at(-0.45, 0.04, -0.3, 0.5, () => {
      k.box(S.Wood, 0x6f7450, 0.4, 0.13, 0.3, 0, 0.065, 0);
      if (!k.lod) for (let i = 0; i < 4; i++) {
        k.cyl(S.Paint, P.olive, 0.034, 0.034, 0.16, -0.13 + i * 0.087, 0.15, 0, { rx: Math.PI / 2, seg: 12, wear: 0.3 });
        k.cyl(S.Steel, P.yellow, 0.01, 0.034, 0.05, -0.13 + i * 0.087, 0.15, 0.105, { rx: Math.PI / 2, seg: 12 });
        k.cyl(S.Steel, 0x8f8f88, 0.022, 0.022, 0.06, -0.13 + i * 0.087, 0.15, -0.11, { rx: Math.PI / 2, seg: 8 });
      }
    });
    k.ammo(0.45, 0.04, -0.36, -0.5);
    // Radar mast.
    k.cyl(S.Steel, P.grey, 0.02, 0.028, 1.4, 0.62, 0.72, -0.62, { seg: 12, wear: 0.4 });
    k.at(0.62, 1.42, -0.62, 0.3, () => {
      k.box(S.Paint, P.white, 0.44, 0.24, 0.04, 0, 0, 0.04, { rx: -0.3, wear: 0.4 });
      for (let i = 0; i < 4; i++) k.box(S.Paint, 0x9c998e, 0.42, 0.008, 0.01, 0, -0.08 + i * 0.053, 0.062, { rx: -0.3 });
    });
    k.box(S.TeamPaint, 0xffffff, 0.44, 0.13, 0.02, -0.56, 0.52, 0.6, { ry: -0.75, wear: 0.4 });
    for (const s of [-1, 1]) k.bar(S.Wood, P.woodDark, [-0.56 + s * 0.14, 0.05, 0.58 - s * 0.13 * -1], [-0.56 + s * 0.14, 0.56, 0.58 - s * 0.13 * -1], 0.014);
  },

  /** Contractors' office: two containers under a shade roof, a sign and a pickup. */
  contracts(k) {
    k.pad(2.92, 2.92, 0.05, S.Asphalt, P.asphalt);
    k.at(-0.25, 0.05, -0.55, 0, () => {
      const c = 0xc9c2b0;
      k.box(S.Paint, c, 2.2, 1.12, 1.5, 0, 0.6, 0, { wear: 0.35, r: 0.02 });
      k.sides((i) => {
        const w = i % 2 ? 1.5 : 2.2;
        const z = i % 2 ? 1.1 : 0.75;
        const n = Math.round(w / 0.09);
        if (!k.lod) for (let j = 1; j < n; j++) k.box(S.Paint, c, 0.045, 0.98, 0.022, -w / 2 + (w * j) / n, 0.6, z + 0.004, { wear: 0.4, r: 0.008 });
        for (const y of [0.06, 1.13]) k.box(S.Paint, 0x4b5057, w + 0.05, 0.08, 0.05, 0, y, z + 0.005, { wear: 0.5 });
        for (const s of [-1, 1]) k.box(S.Paint, 0x4b5057, 0.07, 1.14, 0.05, s * (w / 2), 0.6, z + 0.005, { wear: 0.5 });
      });
      k.door(0, 0.08, 0.775, 0.42, 0.86, 'steel', 0x3f4a55);
      k.window(-0.72, 0.72, 0.775, 0.46, 0.32, { frame: P.dark });
      k.window(0.72, 0.72, 0.775, 0.46, 0.32, { frame: P.dark });
      k.at(0, 0, 0, Math.PI, () => {
        k.window(-0.5, 0.72, 0.775, 0.4, 0.3, { frame: P.dark });
        k.ac(0.5, 0.75, 0.77, 1.1);
      });
      k.box(S.Concrete, P.concreteDark, 0.7, 0.08, 0.3, 0, 0.02, 0.92, { wear: 0.3 });
      // Shade roof on posts.
      for (const x of [-1.12, 1.12]) k.bar(S.Steel, P.steel, [x, 0, 1.12], [x, 1.42, 1.12], 0.025, { wear: 0.5 });
      k.sheetRoof(0, 1.46, 0.16, 2.44, 2.06, 0.1, 0x6f757c, 0.25);
      // Sign.
      k.box(S.Paint, 0x1f2328, 1.36, 0.3, 0.04, 0, 1.52, 1.2, { wear: 0.25 });
      k.box(S.TeamPaint, 0xffffff, 1.16, 0.09, 0.012, 0, 1.52, 1.224, { wear: 0.3 });
      k.box(S.Paint, P.white, 1.2, 0.012, 0.01, 0, 1.445, 1.224);
      k.box(S.Paint, P.white, 1.2, 0.012, 0.01, 0, 1.6, 1.224);
      k.dish(0.8, 1.42, -0.5, 0.26, 0.4);
      k.antenna(-0.85, 1.4, -0.5, 0.9);
    });
    k.flag(1.15, 0.05, -1.1, 2.3, 0.66);
    k.crate(1.15, 0.05, -0.45, 0.42, 0.34, 0.4, 0.2, 0x4a4c48);
    k.ammo(1.15, 0.39, -0.45, 0.5, 0x3a3c39);
    // Armed pickup.
    k.at(0.88, 0.05, 0.72, 0.0, () => {
      const c = 0x4b4d46;
      k.box(S.Paint, c, 0.6, 0.16, 1.28, 0, 0.27, 0, { wear: 0.35, r: 0.03 });
      k.box(S.Paint, c, 0.56, 0.13, 0.36, 0, 0.4, 0.44, { wear: 0.35, r: 0.03 });
      k.box(S.Glass, P.glass, 0.5, 0.2, 0.42, 0, 0.55, 0.08, { r: 0.05 });
      k.box(S.Paint, c, 0.5, 0.03, 0.36, 0, 0.665, 0.05, { wear: 0.35, r: 0.012 });
      for (const s of [-1, 1]) {
        k.beam(S.Paint, c, [s * 0.25, 0.44, 0.28], [s * 0.23, 0.65, 0.2], 0.03);
        k.beam(S.Paint, c, [s * 0.25, 0.44, -0.12], [s * 0.23, 0.65, -0.11], 0.035);
        k.box(S.Paint, c, 0.035, 0.16, 0.5, s * 0.28, 0.42, -0.38, { wear: 0.4 });
        k.box(S.Lamp, 0xe8e2d0, 0.09, 0.05, 0.012, s * 0.2, 0.37, 0.642, { r: 0.004 });
        for (const t of [-0.4, 0.4]) {
          k.tyre(s * 0.29, 0, t, 0.14, Math.PI / 2);
          k.cyl(S.Steel, 0x7a7a74, 0.065, 0.065, 0.05, s * 0.3, 0.14, t, { rz: Math.PI / 2, seg: 14 });
        }
      }
      k.box(S.Paint, c, 0.56, 0.16, 0.03, 0, 0.42, -0.63, { wear: 0.4 });
      k.box(S.Paint, P.dark, 0.6, 0.07, 0.05, 0, 0.22, 0.66, { wear: 0.4 });
      k.cyl(S.Steel, P.steel, 0.03, 0.05, 0.34, 0, 0.5, -0.36, { seg: 12 });
      k.box(S.Steel, 0x232422, 0.07, 0.09, 0.32, 0, 0.72, -0.34);
      k.bar(S.Steel, 0x1b1b1a, [0, 0.73, -0.2], [0, 0.75, 0.24], 0.014);
      k.ammo(0.12, 0.35, -0.42, 1.5);
    });
  },
};
