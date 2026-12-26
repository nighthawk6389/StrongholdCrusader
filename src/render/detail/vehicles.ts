import type * as THREE from 'three';
import { Kit, PAINT as P } from './kit';
import { Surface as S } from './surfaces';

/**
 * Detailed vehicles and drones in game units, facing +z, split into the pieces that move on their own:
 * hull, turret, wheels (centred on their axle, which runs along x) and tracks. Sizes match the plain
 * models, which match what the game counts as a hit.
 */

const OLIVE = 0x5f6748;
const LIGHT = 0x6b7352;
const DARK = 0x33362c;
const GUN = 0x34362f;

type Part = (k: Kit) => void;

/** Where the wheels sit: x (right side; mirrored), y, z, radius. */
export interface WheelSpot {
  x: number;
  y: number;
  z: number;
  r: number;
}

export interface VehicleSpec {
  hull: string;
  turret?: { part: string; x: number; y: number; z: number };
  wheel: string;
  wheels: WheelSpot[];
  /** Track pieces come in phases of one link, shown in turn as the vehicle rolls. */
  tracks?: string;
}

export const TRACK_PHASES = 4;
const LINK = 0.088;

const tankWheels: WheelSpot[] = [
  ...[-0.62, -0.37, -0.12, 0.13, 0.38, 0.63].map((z) => ({ x: 0.62, y: 0.13, z, r: 0.115 })),
];
const dozerWheels: WheelSpot[] = [-0.62, -0.36, -0.1, 0.16, 0.42].map((z) => ({ x: 0.6, y: 0.13, z, r: 0.115 }));

export const VEHICLE_SPECS: VehicleSpec[] = [
  { hull: 'carHull', turret: { part: 'carTurret', x: 0, y: 0.98, z: -0.1 }, wheel: 'carWheel', wheels: [{ x: 0.42, y: 0.2, z: 0.52, r: 0.2 }, { x: 0.42, y: 0.2, z: -0.52, r: 0.2 }] },
  { hull: 'tankHull', turret: { part: 'tankTurret', x: 0, y: 0.64, z: -0.12 }, wheel: 'roadWheel', wheels: tankWheels, tracks: 'tankTrack' },
  { hull: 'howitzer', wheel: 'gunWheel', wheels: [{ x: 0.5, y: 0.32, z: 0.1, r: 0.32 }] },
  { hull: 'breacherHull', wheel: 'roadWheel', wheels: dozerWheels, tracks: 'dozerTrack' },
  { hull: 'truckHull', wheel: 'carWheel', wheels: [0.86, -0.42, -0.86].map((z) => ({ x: 0.4, y: 0.2, z, r: 0.2 })) },
];

function bolts(k: Kit, x: number, y: number, z: number, n: number, dx: number, dy: number, dz: number, axis: 'x' | 'y' | 'z'): void {
  if (k.lod) return;
  for (let i = 0; i < n; i++) k.cyl(S.Steel, 0x4a4d42, 0.008, 0.008, 0.008, x + dx * i, y + dy * i, z + dz * i, { seg: 6, rz: axis === 'x' ? Math.PI / 2 : 0, rx: axis === 'z' ? Math.PI / 2 : 0 });
}

/** One side's track: links round the sprocket, idler and along the ground. x is the track's centre. */
function track(k: Kit, x: number, zf: number, zb: number, rEnd: number, yEnd: number, w: number, phase: number): void {
  // Path: bottom run, up round the front, top run, down round the back.
  const bottom = 0.022;
  const arcs: [number, number][] = [];
  const add = (z: number, y: number): void => void arcs.push([z, y]);
  add(zb + 0.16, bottom);
  add(zf - 0.16, bottom);
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2.6 + (i / 12) * (Math.PI / 2.6 + Math.PI / 2);
    add(zf - rEnd + Math.cos(a) * rEnd, yEnd + Math.sin(a) * rEnd);
  }
  for (let i = 1; i < 8; i++) add(zf - rEnd + ((zb + rEnd - (zf - rEnd)) * i) / 8, yEnd + rEnd - 0.014 * Math.sin((i / 8) * Math.PI * 3) ** 2);
  for (let i = 0; i <= 12; i++) {
    const a = Math.PI / 2 + (i / 12) * (Math.PI / 2.6 + Math.PI / 2);
    add(zb + rEnd + Math.cos(a) * rEnd, yEnd + Math.sin(a) * rEnd);
  }
  arcs.push(arcs[0]);
  let total = 0;
  const len: number[] = [0];
  for (let i = 1; i < arcs.length; i++) len.push((total += Math.hypot(arcs[i][0] - arcs[i - 1][0], arcs[i][1] - arcs[i - 1][1])));
  const at = (d: number): [number, number, number] => {
    d = ((d % total) + total) % total;
    let i = 1;
    while (len[i] < d) i++;
    const t = (d - len[i - 1]) / (len[i] - len[i - 1] || 1);
    const [a, b] = [arcs[i - 1], arcs[i]];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[1] - a[1], b[0] - a[0])];
  };
  const n = Math.round(total / LINK);
  const pitch = total / n;
  for (let i = 0; i < n; i++) {
    const [z, y, a] = at((i + phase / TRACK_PHASES) * pitch);
    k.at(x, y, z, 0, () => {
      k.box(S.Rust, 0x4a4138, w, 0.022, pitch * 0.86, 0, 0, 0, { r: 0.006, wear: 0.4 });
      if (k.lod) return;
      k.box(S.Rust, 0x5a4f42, w * 0.96, 0.02, pitch * 0.22, 0, -0.016, 0, { r: 0.005 });
      k.box(S.Rust, 0x3f3830, 0.018, 0.035, pitch * 0.4, 0, 0.024, 0, { r: 0.005 });
    }, -a);
  }
}

const parts: Record<string, Part> = {
  /** Armoured patrol car: angled hull, bull bar, stowage, spare wheel. */
  carHull(k) {
    for (const s of [-1, 1]) {
      k.box(S.Paint, DARK, 0.07, 0.09, 1.4, s * 0.2, 0.24, 0, { wear: 0.5 });
      for (const z of [0.52, -0.52]) {
        // Flared arches.
        k.grid(S.Paint, OLIVE, 18, 4, (u, v, o) => {
          const a = 0.05 + u * (Math.PI - 0.1);
          const r = 0.245 + 0.012 * Math.sin(v * Math.PI);
          o[0] = s * (0.36 + 0.155 * (s > 0 ? v : 1 - v));
          o[1] = 0.2 + Math.sin(a) * r - 0.02 * Math.max(0, (s > 0 ? v : 1 - v) - 0.8) * 5;
          o[2] = z + Math.cos(a) * r;
        }, { both: true, wear: 0.4 });
        k.bar(S.Steel, 0x2e302a, [0, 0.22, z], [s * 0.36, 0.2, z], 0.035);
        k.bar(S.Steel, 0x8a4a2a, [s * 0.27, 0.22, z + 0.06], [s * 0.24, 0.45, z + 0.04], 0.022);
      }
    }
    k.hull(S.Paint, OLIVE, [[-0.36, 0.3, 0.78], [0.36, 0.3, 0.78], [-0.42, 0.3, -0.76], [0.42, 0.3, -0.76], [-0.45, 0.5, 0.72], [0.45, 0.5, 0.72], [-0.45, 0.52, -0.77], [0.45, 0.52, -0.77], [-0.4, 0.62, 0.7], [0.4, 0.62, 0.7], [-0.42, 0.68, -0.74], [0.42, 0.68, -0.74]], { wear: 0.35, bevel: 0.015 });
    k.hull(S.Paint, OLIVE, [[-0.41, 0.62, 0.34], [0.41, 0.62, 0.34], [-0.42, 0.64, -0.5], [0.42, 0.64, -0.5], [-0.31, 0.94, 0.16], [0.31, 0.94, 0.16], [-0.33, 0.95, -0.42], [0.33, 0.95, -0.42]], { wear: 0.35, bevel: 0.014 });
    // Armoured glass front and sides, doors with hinges, handles and mirrors.
    const rake = Math.atan2(0.18, 0.32);
    for (const s of [-1, 1]) {
      k.box(S.Paint, DARK, 0.33, 0.23, 0.02, s * 0.175, 0.785, 0.252, { rx: -rake, wear: 0.3 });
      k.box(S.Glass, P.glass, 0.28, 0.17, 0.02, s * 0.175, 0.787, 0.257, { rx: -rake });
      k.at(s * 0.372, 0.78, 0, s * Math.PI / 2, () => {
        for (const z of [0.06, -0.3]) {
          k.box(S.Paint, DARK, 0.25, 0.2, 0.02, -s * z, 0.01, 0.003, { rx: -0.31, wear: 0.3 });
          k.box(S.Glass, P.glass, 0.19, 0.13, 0.02, -s * z, 0.013, 0.009, { rx: -0.31 });
        }
      });
      for (const z of [0.22, -0.13, -0.48]) k.box(S.Paint, DARK, 0.012, 0.34, 0.012, s * 0.442, 0.5, z, { wear: 0.6 });
      for (const z of [0.18, -0.17]) for (const y of [0.42, 0.58]) k.box(S.Steel, 0x4a4d42, 0.022, 0.03, 0.05, s * 0.452, y, z);
      k.box(S.Steel, 0x2a2b28, 0.02, 0.018, 0.07, s * 0.46, 0.53, -0.07);
      k.box(S.TeamPaint, 0xffffff, 0.012, 0.13, 0.24, s * 0.452, 0.53, -0.62, { wear: 0.45 });
      k.bar(S.Steel, 0x2a2b28, [s * 0.36, 0.64, 0.38], [s * 0.54, 0.76, 0.42], 0.009);
      k.box(S.Paint, DARK, 0.09, 0.12, 0.03, s * 0.54, 0.79, 0.42);
      // Jerrycans and rolled kit along the sides.
      k.box(S.Paint, P.sand, 0.07, 0.2, 0.14, s * 0.475, 0.74, -0.62, { wear: 0.4, r: 0.018 });
      // Head lamps behind guards.
      k.cyl(S.Paint, DARK, 0.05, 0.05, 0.05, s * 0.28, 0.5, 0.76, { rx: Math.PI / 2, seg: 16 });
      k.cyl(S.Lamp, 0xf0e8d0, 0.04, 0.04, 0.012, s * 0.28, 0.5, 0.79, { rx: Math.PI / 2, seg: 16 });
      k.box(S.Lamp, 0xc03020, 0.05, 0.03, 0.012, s * 0.34, 0.55, -0.775);
    }
    k.box(S.TeamPaint, 0xffffff, 0.34, 0.012, 0.18, 0, 0.652, 0.52, { rx: 0.02, wear: 0.45 });
    // Bonnet louvres, grille, bull bar, winch, tow hooks.
    for (let i = 0; i < 6; i++) k.box(S.Paint, DARK, 0.2, 0.012, 0.02, 0, 0.44 + i * 0.022, 0.775, { rx: 0.5 });
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) k.box(S.Paint, LIGHT, 0.09, 0.012, 0.02, s * 0.27, 0.652, 0.42 + i * 0.045, { rx: -0.5, wear: 0.4 });
    for (const y of [0.34, 0.48, 0.6]) k.bar(S.Steel, GUN, [-0.36, y, 0.87], [0.36, y, 0.87], 0.018, { wear: 0.4 });
    for (const x of [-0.36, -0.13, 0.13, 0.36]) k.bar(S.Steel, GUN, [x, 0.3, 0.86], [x, 0.62, 0.86], 0.018, { wear: 0.4 });
    for (const x of [-0.2, 0.2]) k.box(S.Steel, GUN, 0.05, 0.05, 0.12, x, 0.33, 0.81, { wear: 0.4 });
    k.cyl(S.Steel, 0x6a6a62, 0.035, 0.035, 0.18, 0, 0.36, 0.82, { rz: Math.PI / 2, seg: 14 });
    // Roof: hatch ring, stowage rack with bedrolls and boxes, aerials; spare wheel and a shovel at the back.
    k.ring(S.Paint, DARK, 0.19, 0.018, 0, 0.955, -0.1, { rx: Math.PI / 2, seg: 28, wear: 0.5 });
    k.box(S.Paint, OLIVE, 0.7, 0.03, 0.28, 0, 0.7, -0.62, { wear: 0.4 });
    for (const [x, c] of [[-0.19, 0x7a7048], [0.05, 0x5b5a3a], [0.25, 0x8a7a55]] as const) k.cyl(S.Canvas, c, 0.06, 0.06, 0.22, x, 0.775, -0.62, { rz: Math.PI / 2, seg: 14 });
    k.cyl(S.Rubber, P.rubber, 0.17, 0.17, 0.1, 0.12, 0.46, -0.83, { rx: Math.PI / 2, seg: 24 });
    k.cyl(S.Paint, OLIVE, 0.085, 0.085, 0.106, 0.12, 0.46, -0.83, { rx: Math.PI / 2, seg: 16, wear: 0.4 });
    k.box(S.Paint, DARK, 0.74, 0.08, 0.06, 0, 0.3, -0.79, { wear: 0.5 });
    k.bar(S.Wood, P.wood, [-0.3, 0.34, -0.79], [-0.3, 0.62, -0.79], 0.011);
    k.box(S.Steel, 0x4a4a45, 0.1, 0.12, 0.012, -0.3, 0.6, -0.795);
    k.bar(S.Steel, 0x1b1c1a, [-0.34, 0.68, -0.7], [-0.37, 1.55, -0.78], 0.004);
    k.bar(S.Rust, 0x5b4a40, [0.44, 0.3, -0.2], [0.46, 0.3, -0.72], 0.022);
    bolts(k, -0.36, 0.635, 0.69, 8, 0.103, 0, 0, 'y');
  },

  /** Supply truck: bonneted cab, canvas tilt over hoops, crates showing at the tailboard. */
  truckHull(k) {
    for (const s of [-1, 1]) {
      k.box(S.Paint, DARK, 0.07, 0.1, 2.3, s * 0.2, 0.3, -0.05, { wear: 0.5 });
      for (const z of [0.86, -0.42, -0.86]) k.bar(S.Steel, 0x2e302a, [0, 0.22, z], [s * 0.36, 0.2, z], 0.035);
      // Front wings, running boards, mudguards, fuel tank and spare.
      k.grid(S.Paint, OLIVE, 18, 4, (u, v, o) => {
        const a = 0.05 + u * (Math.PI - 0.1);
        o[0] = s * (0.3 + 0.18 * (s > 0 ? v : 1 - v));
        o[1] = 0.22 + Math.sin(a) * 0.255;
        o[2] = 0.86 + Math.cos(a) * 0.27;
      }, { both: true, wear: 0.45 });
      k.box(S.Paint, DARK, 0.16, 0.03, 0.42, s * 0.4, 0.28, 0.36, { wear: 0.6 });
      k.box(S.Rubber, 0x24231f, 0.13, 0.2, 0.012, s * 0.4, 0.26, -1.12);
      k.cyl(S.Paint, OLIVE, 0.1, 0.1, 0.36, s * 0.38, 0.28, 0.02, { rx: Math.PI / 2, seg: 20, wear: 0.5 });
      k.cyl(S.Paint, DARK, 0.055, 0.055, 0.05, s * 0.33, 0.52, 1.15, { rx: Math.PI / 2, seg: 16 });
      k.cyl(S.Lamp, 0xf0e8d0, 0.044, 0.044, 0.012, s * 0.33, 0.52, 1.18, { rx: Math.PI / 2, seg: 16 });
      k.box(S.Lamp, 0xc03020, 0.05, 0.03, 0.012, s * 0.4, 0.4, -1.17);
      k.bar(S.Steel, 0x2a2b28, [s * 0.38, 0.84, 0.5], [s * 0.54, 0.92, 0.54], 0.009);
      k.box(S.Paint, DARK, 0.09, 0.13, 0.03, s * 0.54, 0.95, 0.54);
      // Doors.
      k.box(S.Glass, P.glass, 0.012, 0.19, 0.24, s * 0.4, 0.92, 0.32);
      k.box(S.Paint, DARK, 0.012, 0.012, 0.36, s * 0.412, 0.8, 0.32, { wear: 0.5 });
      for (const z of [0.13, 0.5]) k.box(S.Paint, DARK, 0.012, 0.4, 0.012, s * 0.41, 0.62, z, { wear: 0.6 });
      k.box(S.TeamPaint, 0xffffff, 0.012, 0.14, 0.24, s * 0.412, 0.6, 0.31, { wear: 0.4 });
    }
    // Bonnet, grille, bumper.
    k.hull(S.Paint, OLIVE, [[-0.25, 0.34, 1.16], [0.25, 0.34, 1.16], [-0.32, 0.34, 0.56], [0.32, 0.34, 0.56], [-0.23, 0.68, 1.12], [0.23, 0.68, 1.12], [-0.3, 0.78, 0.56], [0.3, 0.78, 0.56]], { wear: 0.35, bevel: 0.018 });
    for (let i = 0; i < 7; i++) k.box(S.Paint, DARK, 0.022, 0.26, 0.02, -0.15 + i * 0.05, 0.5, 1.165, { wear: 0.4 });
    k.box(S.Paint, DARK, 0.9, 0.1, 0.06, 0, 0.32, 1.23, { wear: 0.6 });
    k.box(S.TeamPaint, 0xffffff, 0.28, 0.01, 0.2, 0, 0.752, 0.82, { rx: 0.17, wear: 0.4 });
    // Cab.
    k.hull(S.Paint, OLIVE, [[-0.4, 0.34, 0.58], [0.4, 0.34, 0.58], [-0.4, 0.34, 0.08], [0.4, 0.34, 0.08], [-0.4, 0.8, 0.58], [0.4, 0.8, 0.58], [-0.36, 1.1, 0.46], [0.36, 1.1, 0.46], [-0.37, 1.1, 0.09], [0.37, 1.1, 0.09]], { wear: 0.35, bevel: 0.016 });
    for (const s of [-1, 1]) k.box(S.Glass, P.glass, 0.31, 0.22, 0.014, s * 0.175, 0.94, 0.535, { rx: -0.38 });
    k.box(S.Paint, LIGHT, 0.7, 0.03, 0.4, 0, 1.115, 0.27, { wear: 0.4 });
    // Load bed with slatted sides and the canvas over it.
    k.box(S.Wood, P.woodDark, 0.92, 0.06, 1.24, 0, 0.42, -0.58, { wear: 0.6 });
    for (const s of [-1, 1]) for (const y of [0.52, 0.64]) k.box(S.Wood, P.wood, 0.03, 0.09, 1.24, s * 0.45, y, -0.58, { wear: 0.6 });
    k.grid(S.Canvas, 0x7f7852, 22, 26, (u, v, o) => {
      const a = (u - 0.5) * 2;
      const e = Math.abs(a);
      const sag = 0.012 * Math.cos(v * Math.PI * 10);
      const side = Math.max(0, (e - 0.62) / 0.38);
      o[0] = Math.sign(a) * Math.min(0.465, e * 0.76) * (1 + sag * (side > 0 ? 1 : 0));
      o[1] = side > 0 ? 1.17 - side * 0.55 : 1.3 - 0.13 * (e / 0.62) ** 2.4 + sag;
      o[2] = -1.21 + v * 1.25;
    }, { both: true });
    k.grid(S.Canvas, 0x746d4a, 10, 6, (u, v, o) => {
      const a = (u - 0.5) * 2;
      o[0] = a * 0.46;
      o[1] = 0.7 + v * (0.58 - 0.12 * a * a);
      o[2] = 0.035;
    }, { both: true });
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) k.bar(S.Rubber, 0x2b2822, [s * 0.468, 0.95, -1.15 + i * 0.29], [s * 0.468, 0.6, -1.15 + i * 0.29], 0.006);
    k.box(S.Wood, P.wood, 0.9, 0.2, 0.03, 0, 0.56, -1.2, { wear: 0.6 });
    k.crate(-0.2, 0.46, -0.98, 0.34, 0.3, 0.26, 0.05, P.olive);
    k.crate(0.2, 0.46, -0.95, 0.32, 0.4, 0.3, -0.06);
    k.crate(-0.17, 0.76, -0.95, 0.3, 0.2, 0.24, -0.1);
    bolts(k, -0.36, 0.82, 0.585, 8, 0.103, 0, 0, 'y');
  },

  /** Open machine-gun turret: shield, gun, belt box. Origin on the ring. */
  carTurret(k) {
    k.cyl(S.Paint, DARK, 0.175, 0.185, 0.04, 0, 0.0, 0, { seg: 28, wear: 0.5 });
    for (const s of [-1, 1]) {
      k.box(S.Paint, OLIVE, 0.17, 0.21, 0.014, s * 0.115, 0.12, 0.15, { ry: s * 0.25, rx: -0.12, wear: 0.45 });
      k.box(S.Paint, OLIVE, 0.014, 0.19, 0.24, s * 0.2, 0.11, 0.02, { wear: 0.45 });
      k.box(S.Glass, P.glass, 0.07, 0.05, 0.018, s * 0.115, 0.165, 0.155, { ry: s * 0.25, rx: -0.12 });
    }
    k.cyl(S.Steel, GUN, 0.022, 0.035, 0.1, 0, 0.06, 0.05, { seg: 12 });
    k.box(S.Steel, GUN, 0.055, 0.075, 0.27, 0, 0.13, 0.04, { wear: 0.3, r: 0.01 });
    k.bar(S.Steel, 0x262724, [0, 0.135, 0.17], [0, 0.135, 0.52], 0.013, { seg: 12 });
    k.bar(S.Steel, 0x2c2d2a, [0, 0.135, 0.17], [0, 0.135, 0.36], 0.021, { seg: 12 });
    k.bar(S.Steel, 0x262724, [0, 0.135, 0.5], [0, 0.135, 0.56], 0.019, { seg: 12 });
    for (const s of [-1, 1]) k.bar(S.Wood, 0x3a3430, [s * 0.035, 0.12, -0.1], [s * 0.04, 0.17, -0.13], 0.012);
    k.box(S.Paint, 0x565c3c, 0.09, 0.1, 0.15, 0.09, 0.09, 0.05, { wear: 0.4 });
    k.pipe(S.Steel, 0x8b7a3a, [[0.06, 0.15, 0.05], [0.045, 0.165, 0.05], [0.02, 0.15, 0.05]], 0.014);
    k.box(S.Paint, DARK, 0.06, 0.035, 0.05, -0.05, 0.19, 0.0);
  },

  carWheel(k) {
    k.cyl(S.Rubber, P.rubber, 0.19, 0.19, 0.12, 0, 0, 0, { rz: Math.PI / 2, seg: 34 });
    for (const s of [-1, 1]) k.ring(S.Rubber, P.rubber, 0.168, 0.026, s * 0.044, 0, 0, { ry: Math.PI / 2, seg: 34 });
    if (!k.lod) for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      for (const s of [-1, 1]) k.box(S.Rubber, 0x232220, 0.058, 0.018, 0.024, s * 0.034, Math.cos(a) * 0.194, Math.sin(a) * 0.194, { rx: a, ry: s * 0.35, r: 0.004 });
    }
    k.cyl(S.Paint, OLIVE, 0.105, 0.12, 0.03, 0.05, 0, 0, { rz: Math.PI / 2, seg: 22, wear: 0.5 });
    k.cyl(S.Paint, OLIVE, 0.045, 0.05, 0.05, 0.062, 0, 0, { rz: -Math.PI / 2, seg: 16, wear: 0.5 });
    if (!k.lod) for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      k.cyl(S.Steel, 0x6a6a62, 0.009, 0.009, 0.014, 0.068, Math.cos(a) * 0.075, Math.sin(a) * 0.075, { rz: Math.PI / 2, seg: 6 });
    }
  },

  /** Main battle tank hull without tracks. */
  tankHull(k) {
    k.hull(S.Paint, OLIVE, [[-0.46, 0.16, 0.78], [0.46, 0.16, 0.78], [-0.46, 0.16, -0.86], [0.46, 0.16, -0.86], [-0.46, 0.4, 1.0], [0.46, 0.4, 1.0], [-0.46, 0.58, -0.96], [0.46, 0.58, -0.96], [-0.46, 0.6, 0.52], [0.46, 0.6, 0.52]], { wear: 0.35 });
    // Sponsons over the tracks and the fenders in front.
    k.hull(S.Paint, OLIVE, [[-0.78, 0.44, 0.6], [0.78, 0.44, 0.6], [-0.78, 0.44, -0.96], [0.78, 0.44, -0.96], [-0.7, 0.61, 0.5], [0.7, 0.61, 0.5], [-0.72, 0.62, -0.94], [0.72, 0.62, -0.94]], { wear: 0.35 });
    for (const s of [-1, 1]) {
      k.box(S.Paint, OLIVE, 0.32, 0.018, 0.46, s * 0.62, 0.435, 0.78, { rx: 0.14, wear: 0.5 });
      k.box(S.Rubber, 0x24231f, 0.3, 0.12, 0.014, s * 0.62, 0.33, 1.0);
      // Side skirts in panels, one a bit bent.
      for (let i = 0; i < 5; i++) {
        k.box(S.Paint, i % 2 ? OLIVE : LIGHT, 0.018, 0.21, 0.33, s * 0.785, 0.36, 0.62 - i * 0.345, { rz: s * (i === 1 ? 0.07 : 0.02), wear: 0.5 });
        bolts(k, s * 0.796, 0.44, 0.72 - i * 0.345, 3, 0, 0, -0.1, 'x');
      }
      // Reactive armour blocks on the glacis, lights, tow hooks, exhausts, stowage boxes.
      for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) k.box(S.Paint, LIGHT, 0.135, 0.045, 0.16, s * (0.08 + i * 0.148), 0.565 - j * 0.07, 0.65 + j * 0.175, { rx: 0.39, wear: 0.45, r: 0.01 });
      k.cyl(S.Paint, DARK, 0.045, 0.045, 0.06, s * 0.55, 0.5, 0.93, { rx: Math.PI / 2, seg: 14 });
      k.cyl(S.Lamp, 0xf0e8d0, 0.036, 0.036, 0.01, s * 0.55, 0.5, 0.965, { rx: Math.PI / 2, seg: 14 });
      k.bar(S.Steel, GUN, [s * 0.48, 0.42, 0.98], [s * 0.48, 0.58, 0.98], 0.008);
      k.bar(S.Steel, GUN, [s * 0.62, 0.42, 0.98], [s * 0.62, 0.58, 0.98], 0.008);
      k.bar(S.Steel, GUN, [s * 0.48, 0.58, 0.98], [s * 0.62, 0.58, 0.98], 0.008);
      k.ring(S.Steel, GUN, 0.035, 0.012, s * 0.3, 0.3, 0.94, { rx: 0.4, seg: 14 });
      k.box(S.Paint, OLIVE, 0.2, 0.09, 0.36, s * 0.66, 0.66, -0.36, { wear: 0.45 });
      for (const z of [-0.48, -0.24]) k.box(S.Steel, 0x4a4d42, 0.014, 0.04, 0.03, s * 0.765, 0.68, z);
      k.box(S.TeamPaint, 0xffffff, 0.012, 0.1, 0.3, s * 0.796, 0.37, 0.28, { wear: 0.5 });
      // Sprocket and idler.
      for (const z of [0.86, -0.86]) {
        k.cyl(S.Paint, OLIVE, 0.12, 0.12, 0.2, s * 0.62, 0.26, z, { rz: Math.PI / 2, seg: 20, wear: 0.6 });
        k.cyl(S.Steel, GUN, 0.05, 0.06, 0.24, s * 0.62, 0.26, z, { rz: Math.PI / 2, seg: 14, wear: 0.4 });
        if (!k.lod) for (let i = 0; i < 6; i++) k.cyl(S.Rubber, 0x1c1b18, 0.02, 0.02, 0.21, s * 0.62, 0.26 + Math.cos(i * 1.047) * 0.075, z + Math.sin(i * 1.047) * 0.075, { rz: Math.PI / 2, seg: 8 });
      }
      for (const z of [-0.4, 0.05, 0.5]) k.cyl(S.Rubber, P.rubber, 0.04, 0.04, 0.16, s * 0.62, 0.33, z, { rz: Math.PI / 2, seg: 12 });
    }
    // Engine deck grilles, tow cable, shovel, spare links, fuel drums at the rear.
    for (let j = 0; j < 2; j++) {
      k.box(S.Paint, DARK, 0.4, 0.014, 0.34, -0.22 + j * 0.44, 0.625, -0.76, { wear: 0.5 });
      for (let i = 0; i < 9; i++) k.box(S.Paint, OLIVE, 0.38, 0.018, 0.018, -0.22 + j * 0.44, 0.636, -0.9 + i * 0.035, { rx: 0.5, wear: 0.5 });
    }
    k.pipe(S.Steel, 0x55524a, [[-0.5, 0.63, 0.4], [-0.56, 0.64, 0.1], [-0.54, 0.64, -0.2], [-0.5, 0.64, -0.55], [-0.3, 0.64, -0.62], [0.2, 0.64, -0.62]], 0.012);
    for (const s of [-1, 1]) {
      k.cyl(S.Paint, OLIVE, 0.115, 0.115, 0.4, s * 0.25, 0.56, -1.06, { rz: Math.PI / 2, seg: 22, wear: 0.55 });
      for (const t of [-0.12, 0.12]) k.ring(S.Paint, OLIVE, 0.117, 0.008, s * 0.25 + t, 0.56, -1.06, { ry: Math.PI / 2, seg: 22, wear: 0.6 });
      k.box(S.Lamp, 0xb02a1c, 0.05, 0.03, 0.012, s * 0.42, 0.42, -0.955);
    }
    if (!k.lod) for (let i = 0; i < 4; i++) k.box(S.Rust, 0x4a4138, 0.2, 0.03, 0.07, 0, 0.27 + i * 0.075, 0.87 + i * 0.03, { rx: -1.15, wear: 0.5 });
    k.cyl(S.Paint, DARK, 0.1, 0.1, 0.02, -0.0, 0.615, 0.42, { seg: 20, wear: 0.4 });
  },

  /** Tank turret, origin at the ring's centre on the hull roof. */
  tankTurret(k) {
    const f = 0.46;
    k.cyl(S.Paint, DARK, 0.36, 0.38, 0.05, 0, 0.0, 0, { seg: 34, wear: 0.4 });
    k.hull(S.Paint, OLIVE, [[-0.32, 0.03, f - 0.06], [0.32, 0.03, f - 0.06], [-0.44, 0.03, 0.06], [0.44, 0.03, 0.06], [-0.4, 0.03, -0.46], [0.4, 0.03, -0.46], [-0.22, 0.13, f + 0.04], [0.22, 0.13, f + 0.04], [-0.26, 0.29, f - 0.2], [0.26, 0.29, f - 0.2], [-0.42, 0.16, 0.06], [0.42, 0.16, 0.06], [-0.34, 0.33, -0.05], [0.34, 0.33, -0.05], [-0.36, 0.31, -0.46], [0.36, 0.31, -0.46]], { wear: 0.35, bevel: 0.014 });
    // Wedge armour on the cheeks, gun mantlet with a canvas boot.
    for (const s of [-1, 1]) {
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) k.box(S.Paint, LIGHT, 0.15, 0.1, 0.05, s * (0.2 + i * 0.125), 0.1 + j * 0.105, 0.46 - i * 0.11 - j * 0.05, { ry: s * 0.68, rx: -0.42, wear: 0.45, r: 0.012 });
      // Smoke dischargers.
      for (let i = 0; i < 4; i++) k.at(s * 0.42, 0.2, 0.04 - i * 0.065, s * 0.7, () => k.cyl(S.Paint, DARK, 0.022, 0.022, 0.09, 0, 0, 0, { rx: 1.1, seg: 12, wear: 0.4 }));
      k.box(S.TeamPaint, 0xffffff, 0.012, 0.13, 0.3, s * 0.405, 0.17, -0.28, { rz: s * 0.24, wear: 0.45 });
      k.bar(S.Steel, GUN, [s * 0.36, 0.33, -0.14], [s * 0.36, 0.33, -0.36], 0.009);
    }
    k.hull(S.Paint, OLIVE, [[-0.13, 0.07, f], [0.13, 0.07, f], [-0.13, 0.27, f - 0.08], [0.13, 0.27, f - 0.08], [-0.09, 0.09, f + 0.12], [0.09, 0.09, f + 0.12], [-0.09, 0.25, f + 0.1], [0.09, 0.25, f + 0.1]], { wear: 0.35 });
    k.cyl(S.Canvas, 0x5b5438, 0.085, 0.105, 0.09, 0, 0.19, f + 0.14, { rx: Math.PI / 2, seg: 18 });
    // Barrel with thermal sleeve, fume extractor and muzzle reference.
    const y = 0.2;
    k.bar(S.Paint, 0x4b4f3e, [0, y, f + 0.12], [0, y, 1.92], 0.041, { seg: 20, wear: 0.3 });
    for (const [a, b] of [[0.62, 0.86], [0.89, 1.1], [1.42, 1.6], [1.63, 1.82]]) k.bar(S.Paint, OLIVE, [0, y, a], [0, y, b], 0.052, { seg: 20, wear: 0.4 });
    k.bar(S.Paint, OLIVE, [0, y, 1.14], [0, y, 1.38], 0.072, { seg: 22, wear: 0.4 });
    k.bar(S.Rubber, 0x0c0b0a, [0, y, 1.915], [0, y, 1.923], 0.03, { seg: 16 });
    k.box(S.Paint, DARK, 0.03, 0.025, 0.05, 0, y + 0.05, 1.88);
    k.bar(S.Steel, GUN, [0.13, 0.17, f], [0.13, 0.17, f + 0.18], 0.012);
    // Commander's cupola with vision blocks and a machine gun; loader's hatch; sights.
    k.cyl(S.Paint, OLIVE, 0.125, 0.14, 0.07, 0.17, 0.35, -0.16, { seg: 22, wear: 0.4 });
    k.cyl(S.Paint, LIGHT, 0.11, 0.115, 0.02, 0.17, 0.395, -0.16, { seg: 22, wear: 0.5 });
    if (!k.lod) for (let i = 0; i < 8; i++) k.box(S.Glass, 0x182430, 0.05, 0.03, 0.02, 0.17 + Math.sin(i * 0.785) * 0.132, 0.36, -0.16 + Math.cos(i * 0.785) * 0.132, { ry: i * 0.785 });
    k.cyl(S.Paint, OLIVE, 0.11, 0.115, 0.025, -0.17, 0.33, -0.14, { seg: 22, wear: 0.45 });
    k.box(S.Paint, OLIVE, 0.13, 0.11, 0.13, 0.17, 0.32, 0.13, { wear: 0.4 });
    k.box(S.Glass, 0x182430, 0.09, 0.06, 0.012, 0.17, 0.33, 0.196);
    k.at(0.17, 0.44, -0.02, 0.0, () => {
      k.bar(S.Steel, GUN, [0, -0.05, -0.04], [0, 0.04, 0], 0.014);
      k.box(S.Steel, GUN, 0.045, 0.06, 0.22, 0, 0.065, 0, { wear: 0.3 });
      k.bar(S.Steel, 0x262724, [0, 0.07, 0.1], [0, 0.07, 0.4], 0.011);
      k.box(S.Paint, 0x565c3c, 0.07, 0.08, 0.12, -0.06, 0.05, 0);
    });
    // Bustle rack stuffed with kit, aerials.
    for (const yy of [0.08, 0.18, 0.28]) k.pipe(S.Steel, GUN, [[-0.38, yy, -0.46], [-0.38, yy, -0.62], [-0.3, yy, -0.68], [0.3, yy, -0.68], [0.38, yy, -0.62], [0.38, yy, -0.46]], 0.009);
    for (const x of [-0.3, 0, 0.3]) k.bar(S.Steel, GUN, [x, 0.08, -0.68], [x, 0.28, -0.68], 0.008);
    k.box(S.Paint, 0x565c3c, 0.2, 0.14, 0.13, -0.22, 0.16, -0.57, { wear: 0.4 });
    k.cyl(S.Canvas, 0x7a7048, 0.062, 0.062, 0.32, 0.12, 0.15, -0.58, { rz: Math.PI / 2, seg: 14 });
    k.cyl(S.Canvas, 0x5b5a3a, 0.05, 0.05, 0.3, 0.12, 0.25, -0.56, { rz: Math.PI / 2, seg: 14 });
    k.bar(S.Steel, 0x1b1c1a, [-0.3, 0.32, -0.4], [-0.34, 1.15, -0.5], 0.004);
    k.bar(S.Steel, 0x1b1c1a, [0.32, 0.32, -0.42], [0.35, 0.95, -0.5], 0.004);
    k.flag(-0.33, 0.28, -0.66, 0.78, 0.24);
  },

  roadWheel(k) {
    for (const s of [-1, 1]) {
      k.cyl(S.Rubber, P.rubber, 0.112, 0.112, 0.07, s * 0.05, 0, 0, { rz: Math.PI / 2, seg: 26 });
      k.cyl(S.Paint, OLIVE, 0.085, 0.085, 0.074, s * 0.05, 0, 0, { rz: Math.PI / 2, seg: 22, wear: 0.55 });
    }
    k.cyl(S.Paint, OLIVE, 0.03, 0.036, 0.03, 0.095, 0, 0, { rz: -Math.PI / 2, seg: 14, wear: 0.5 });
    if (!k.lod) for (let i = 0; i < 6; i++) k.cyl(S.Rubber, 0x1c1b18, 0.014, 0.014, 0.006, 0.09, Math.cos(i * 1.047) * 0.058, Math.sin(i * 1.047) * 0.058, { rz: Math.PI / 2, seg: 8 });
  },

  /** Towed howitzer, barrel raised for a lob. */
  howitzer(k) {
    k.bar(S.Paint, DARK, [-0.46, 0.32, 0.1], [0.46, 0.32, 0.1], 0.045, { wear: 0.5 });
    k.box(S.Paint, OLIVE, 0.42, 0.16, 0.3, 0, 0.36, 0.08, { wear: 0.4 });
    // Split trail with spades.
    for (const s of [-1, 1]) {
      k.beam(S.Paint, OLIVE, [s * 0.12, 0.32, 0.02], [s * 0.36, 0.1, -1.08], 0.085, { wear: 0.5 });
      k.box(S.Paint, OLIVE, 0.26, 0.2, 0.03, s * 0.37, 0.05, -1.12, { rx: 0.25, wear: 0.6 });
      k.bar(S.Steel, GUN, [s * 0.28, 0.3, -0.72], [s * 0.34, 0.34, -0.9], 0.012);
      // Cradle trunnions and elevating gear.
      k.box(S.Paint, LIGHT, 0.045, 0.42, 0.24, s * 0.15, 0.6, 0.02, { wear: 0.4 });
      k.cyl(S.Steel, GUN, 0.05, 0.05, 0.04, s * 0.185, 0.7, 0.02, { rz: Math.PI / 2, seg: 16 });
      // Shield halves with bolted straps and a team stripe.
      k.box(S.Paint, OLIVE, 0.33, 0.52, 0.018, s * 0.3, 0.62, 0.27, { rx: -0.22, ry: s * 0.16, wear: 0.5 });
      k.box(S.TeamPaint, 0xffffff, 0.24, 0.1, 0.008, s * 0.3, 0.72, 0.305, { rx: -0.22, ry: s * 0.16, wear: 0.5 });
      for (const y of [0.46, 0.8]) k.box(S.Paint, LIGHT, 0.3, 0.03, 0.012, s * 0.3, y, 0.31 - (y - 0.46) * 0.22, { rx: -0.22, ry: s * 0.16, wear: 0.5 });
    }
    k.ring(S.Steel, GUN, 0.075, 0.008, -0.24, 0.56, -0.12, { ry: Math.PI / 2, seg: 18 });
    k.bar(S.Steel, GUN, [-0.24, 0.63, -0.12], [-0.3, 0.63, -0.12], 0.01);
    k.box(S.Paint, DARK, 0.06, 0.12, 0.08, 0.24, 0.76, -0.04);
    // Barrel assembly on its cradle.
    k.at(0, 0.7, 0.02, 0, () => {
      k.box(S.Paint, OLIVE, 0.18, 0.12, 0.98, 0, -0.03, 0.16, { wear: 0.4 });
      k.bar(S.Paint, LIGHT, [0, 0.13, -0.2], [0, 0.13, 0.52], 0.045, { seg: 16, wear: 0.4 });
      k.box(S.Steel, GUN, 0.18, 0.18, 0.24, 0, 0.05, -0.34, { wear: 0.4, r: 0.02 });
      k.box(S.Steel, 0x6a6a62, 0.12, 0.12, 0.05, 0.03, 0.05, -0.47, { wear: 0.2 });
      k.bar(S.Paint, 0x474b3c, [0, 0.05, -0.3], [0, 0.05, 1.66], 0.052, { seg: 22, wear: 0.4 });
      k.bar(S.Paint, 0x474b3c, [0, 0.05, -0.3], [0, 0.05, 0.6], 0.068, { seg: 22, wear: 0.4 });
      // Muzzle brake.
      k.bar(S.Steel, GUN, [0, 0.05, 1.6], [0, 0.05, 1.82], 0.078, { seg: 20, wear: 0.4 });
      for (const z of [1.66, 1.75]) k.box(S.Rubber, 0x0c0b0a, 0.17, 0.05, 0.035, 0, 0.05, z);
      k.bar(S.Rubber, 0x0c0b0a, [0, 0.05, 1.815], [0, 0.05, 1.824], 0.045, { seg: 16 });
    }, -0.55);
    // Shells on a mat.
    if (!k.lod) for (let i = 0; i < 3; i++) {
      k.cyl(S.Paint, OLIVE, 0.045, 0.045, 0.22, 0.1 - i * 0.1, 0.05, -0.62, { rx: Math.PI / 2, seg: 14, wear: 0.3 });
      k.cyl(S.Steel, 0x8b7a4a, 0.012, 0.045, 0.1, 0.1 - i * 0.1, 0.05, -0.46, { rx: Math.PI / 2, seg: 14 });
    }
  },

  gunWheel(k) {
    k.ring(S.Rubber, P.rubber, 0.27, 0.05, 0, 0, 0, { ry: Math.PI / 2, seg: 36 });
    if (!k.lod) for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      k.box(S.Rubber, 0x232220, 0.085, 0.016, 0.026, 0, Math.cos(a) * 0.316, Math.sin(a) * 0.316, { rx: a, ry: i % 2 ? 0.4 : -0.4, r: 0.004 });
    }
    k.cyl(S.Paint, OLIVE, 0.22, 0.22, 0.05, 0, 0, 0, { rz: Math.PI / 2, seg: 28, wear: 0.5 });
    k.cyl(S.Paint, DARK, 0.17, 0.2, 0.07, 0.01, 0, 0, { rz: -Math.PI / 2, seg: 28, wear: 0.4 });
    k.cyl(S.Paint, OLIVE, 0.06, 0.07, 0.12, 0.02, 0, 0, { rz: -Math.PI / 2, seg: 18, wear: 0.5 });
    if (!k.lod) for (let i = 0; i < 8; i++) k.cyl(S.Rubber, 0x12110f, 0.024, 0.024, 0.072, 0.012, Math.cos(i * 0.785) * 0.13, Math.sin(i * 0.785) * 0.13, { rz: Math.PI / 2, seg: 10 });
  },

  /** Combat engineer vehicle: dozer blade, crane arm, armoured cab. */
  breacherHull(k) {
    k.hull(S.Paint, OLIVE, [[-0.44, 0.16, 0.6], [0.44, 0.16, 0.6], [-0.44, 0.16, -0.84], [0.44, 0.16, -0.84], [-0.44, 0.5, 0.76], [0.44, 0.5, 0.76], [-0.44, 0.74, 0.4], [0.44, 0.74, 0.4], [-0.44, 0.74, -0.9], [0.44, 0.74, -0.9]], { wear: 0.4 });
    k.hull(S.Paint, OLIVE, [[-0.74, 0.42, 0.62], [0.74, 0.42, 0.62], [-0.74, 0.42, -0.9], [0.74, 0.42, -0.9], [-0.68, 0.62, 0.52], [0.68, 0.62, 0.52], [-0.68, 0.62, -0.88], [0.68, 0.62, -0.88]], { wear: 0.4 });
    k.hull(S.Paint, LIGHT, [[-0.44, 0.72, -0.06], [0.2, 0.72, -0.06], [-0.44, 0.72, -0.68], [0.2, 0.72, -0.68], [-0.4, 1.1, -0.14], [0.16, 1.1, -0.14], [-0.4, 1.1, -0.64], [0.16, 1.1, -0.64]], { wear: 0.4 });
    for (const x of [-0.26, 0.02]) {
      k.box(S.Paint, DARK, 0.23, 0.17, 0.02, x, 0.95, -0.09, { rx: -0.2, wear: 0.3 });
      k.box(S.Glass, P.glass, 0.19, 0.13, 0.02, x, 0.95, -0.084, { rx: -0.2 });
      if (!k.lod) for (let i = 0; i < 4; i++) k.bar(S.Steel, GUN, [x - 0.075 + i * 0.05, 0.88, -0.05], [x - 0.075 + i * 0.05, 1.02, -0.08], 0.006);
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 4; i++) k.box(S.Paint, i % 2 ? OLIVE : LIGHT, 0.018, 0.2, 0.36, s * 0.76, 0.35, 0.42 - i * 0.375, { wear: 0.55 });
      k.box(S.TeamPaint, 0xffffff, 0.012, 0.11, 0.6, s * 0.772, 0.38, -0.3, { wear: 0.5 });
      for (const z of [0.6, -0.72]) {
        k.cyl(S.Paint, OLIVE, 0.12, 0.12, 0.2, s * 0.6, 0.25, z, { rz: Math.PI / 2, seg: 20, wear: 0.6 });
        k.cyl(S.Steel, GUN, 0.05, 0.06, 0.24, s * 0.6, 0.25, z, { rz: Math.PI / 2, seg: 14, wear: 0.4 });
      }
      // Push arms with hydraulic rams.
      k.beam(S.Paint, DARK, [s * 0.5, 0.3, 0.45], [s * 0.45, 0.24, 0.98], 0.09, { wear: 0.6 });
      k.bar(S.Paint, OLIVE, [s * 0.3, 0.6, 0.55], [s * 0.34, 0.5, 0.78], 0.034, { wear: 0.4 });
      k.bar(S.Steel, 0xb0b0a8, [s * 0.34, 0.5, 0.78], [s * 0.37, 0.42, 0.96], 0.02, { wear: 0.0 });
      k.cyl(S.Lamp, 0xf0e8d0, 0.036, 0.036, 0.02, s * 0.36, 0.66, 0.6, { rx: Math.PI / 2, seg: 14 });
      k.cyl(S.Lamp, 0xffb040, 0.03, 0.035, 0.05, s * 0.2 - 0.12, 1.14, -0.55, { seg: 14 });
      k.box(S.Paint, OLIVE, 0.18, 0.12, 0.4, s * 0.6, 0.68, -0.55, { wear: 0.45 });
    }
    // Curved blade: yellow paint worn to bright steel at the cutting edge, with hazard stripes.
    k.grid(S.Paint, 0xb0872c, 20, 12, (u, v, o) => {
      const a = -0.85 + v * 1.5;
      o[0] = (u - 0.5) * 1.5;
      o[1] = 0.31 + Math.sin(a) * 0.33;
      o[2] = 1.33 - Math.cos(a) * 0.32 + 0.05 * Math.abs(u - 0.5);
      o[3] = 0.4 + 0.6 * (1 - v) ** 2;
    }, { both: true });
    k.box(S.Steel, 0x8a8a82, 1.52, 0.06, 0.03, 0, 0.05, 1.13, { rx: -0.6, wear: 0.4 });
    for (let i = 0; i < 6; i++) k.box(S.Paint, DARK, 0.03, 0.5, 0.05, -0.65 + i * 0.26, 0.3, 0.98, { wear: 0.6 });
    k.box(S.Paint, DARK, 1.48, 0.06, 0.05, 0, 0.36, 0.97, { wear: 0.6 });
    for (let i = 0; i < 10; i++) k.box(S.Paint, i % 2 ? 0x24241f : 0xc79a32, 0.15, 0.05, 0.015, -0.675 + i * 0.15, 0.565, 1.07, { wear: 0.5, r: 0.002 });
    // Crane arm folded over the deck.
    k.cyl(S.Paint, DARK, 0.11, 0.13, 0.12, 0.33, 0.8, 0.12, { seg: 18, wear: 0.5 });
    k.beam(S.Paint, 0xb8902f, [0.33, 0.86, 0.16], [0.33, 1.2, -0.78], 0.1, { wear: 0.5 });
    k.beam(S.Paint, 0xb8902f, [0.33, 1.18, -0.78], [0.33, 0.92, -0.3], 0.07, { wear: 0.5 });
    k.bar(S.Steel, 0xb0b0a8, [0.4, 0.9, 0.05], [0.4, 1.08, -0.42], 0.018);
    k.bar(S.Paint, DARK, [0.4, 0.88, 0.1], [0.4, 0.98, -0.18], 0.03);
    k.ring(S.Steel, GUN, 0.035, 0.01, 0.33, 0.87, -0.3, { seg: 14 });
    // Roof gun, exhaust, engine grille, aerial, charges in a rack.
    k.at(-0.12, 1.14, -0.36, 0, () => {
      k.cyl(S.Paint, DARK, 0.09, 0.1, 0.03, 0, -0.02, 0, { seg: 20 });
      k.bar(S.Steel, GUN, [0, 0, 0], [0, 0.07, 0.02], 0.014);
      k.box(S.Steel, GUN, 0.045, 0.055, 0.2, 0, 0.09, 0.02);
      k.bar(S.Steel, 0x262724, [0, 0.095, 0.1], [0, 0.095, 0.38], 0.011);
    });
    k.bar(S.Rust, 0x5b4a40, [-0.52, 0.62, -0.78], [-0.52, 0.98, -0.8], 0.032);
    for (let i = 0; i < 8; i++) k.box(S.Paint, DARK, 0.42, 0.016, 0.016, -0.12, 0.75, -0.72 - i * 0.022, { rx: 0.5, wear: 0.4 });
    k.bar(S.Steel, 0x1b1c1a, [-0.36, 1.1, -0.6], [-0.4, 1.75, -0.68], 0.004);
  },

  /** Recon quadcopter without its spinning rotors. */
  recon(k) {
    const A = 0.22;
    k.hull(S.TeamPaint, 0xffffff, [[-0.07, -0.02, 0.17], [0.07, -0.02, 0.17], [-0.09, -0.03, -0.15], [0.09, -0.03, -0.15], [-0.055, 0.04, 0.12], [0.055, 0.04, 0.12], [-0.07, 0.05, -0.12], [0.07, 0.05, -0.12]], { wear: 0.2, bevel: 0.012 });
    k.box(S.Paint, 0x2b2c2a, 0.09, 0.04, 0.2, 0, 0.055, -0.02, { wear: 0.2, r: 0.012 });
    for (const x of [-A, A]) {
      for (const z of [-A, A]) {
        k.beam(S.Paint, 0x353633, [Math.sign(x) * 0.05, 0.0, Math.sign(z) * 0.07], [x, 0.01, z], 0.026, { wear: 0.2 });
        k.cyl(S.Paint, 0x232422, 0.028, 0.032, 0.045, x, 0.03, z, { seg: 14 });
        k.cyl(S.Steel, 0x9a9a94, 0.012, 0.012, 0.03, x, 0.06, z, { seg: 8 });
        k.bar(S.Paint, 0x353633, [x, 0, z], [x * 1.04, -0.11, z * 1.04], 0.007);
        k.box(S.Lamp, z > 0 ? 0x6fe07f : 0xff5a3a, 0.012, 0.012, 0.012, x, 0.0, z + Math.sign(z) * 0.034);
      }
    }
    // Gimbal camera.
    k.cyl(S.Paint, 0x2b2c2a, 0.03, 0.03, 0.03, 0, -0.04, 0.11, { seg: 14 });
    k.ball(S.Paint, 0x2b2c2a, 0.045, 0, -0.08, 0.12, {});
    k.cyl(S.Glass, 0x182838, 0.024, 0.026, 0.02, 0, -0.085, 0.163, { rx: Math.PI / 2, seg: 14 });
    k.bar(S.Steel, 0x1c1c1a, [0.03, 0.06, -0.12], [0.05, 0.17, -0.17], 0.004);
  },

  /** Strike drone: a small cruciform-tailed dart with a warhead. */
  strike(k) {
    k.limb(S.Paint, 0x575d45, [[0, 0, -0.32, 0.034], [0, 0, -0.18, 0.05], [0, 0, 0.08, 0.055], [0, 0, 0.26, 0.05]]);
    k.limb(S.TeamPaint, 0xffffff, [[0, 0, 0.25, 0.051], [0, 0, 0.34, 0.05]]);
    k.limb(S.Paint, 0x3a3b36, [[0, 0, 0.33, 0.049], [0, 0, 0.42, 0.036], [0, 0, 0.47, 0.016]]);
    k.cyl(S.Glass, 0x182838, 0.016, 0.022, 0.02, 0, -0.03, 0.44, { rx: Math.PI / 2 + 0.4, seg: 12 });
    const wing = (x0: number, x1: number, z0: number, z1: number, c0: number, c1: number, y: number): void => {
      k.hull(S.Paint, 0x4b513e, [[x0, y - 0.009, z0 + c0], [x0, y + 0.009, z0 + c0 * 0.6], [x0, y, z0 - c0 * 0.4], [x1, y - 0.004, z1 + c1], [x1, y + 0.004, z1 + c1 * 0.6], [x1, y, z1 - c1 * 0.4]], { bevel: 0.002, wear: 0.35 });
    };
    for (const s of [-1, 1]) {
      wing(s * 0.03, s * 0.44, 0.05, -0.02, 0.1, 0.06, 0.015);
      wing(s * 0.02, s * 0.17, -0.26, -0.3, 0.06, 0.04, 0.015);
      k.box(S.TeamPaint, 0xffffff, 0.03, 0.012, 0.09, s * 0.43, 0.015, -0.01, { wear: 0.3 });
    }
    k.hull(S.Paint, 0x4b513e, [[-0.006, 0.02, -0.18], [0.006, 0.02, -0.18], [0, 0.02, -0.31], [-0.004, 0.16, -0.27], [0.004, 0.16, -0.27], [0, 0.16, -0.33]], { bevel: 0.002, wear: 0.35 });
    k.cyl(S.Steel, 0x2c2d2a, 0.022, 0.026, 0.05, 0, 0, -0.35, { rx: Math.PI / 2, seg: 12 });
  },
};

export const VEHICLE_PARTS: string[] = [
  ...Object.keys(parts),
  ...['tankTrack', 'dozerTrack'].flatMap((t) => Array.from({ length: TRACK_PHASES }, (_, i) => `${t}${i}`)),
];

export function buildVehiclePart(name: string, lod: 0 | 1): THREE.BufferGeometry {
  const k = new Kit(lod, name.length * 17 + name.charCodeAt(0), 0.12);
  const phase = Number(name.slice(-1));
  if (name.startsWith('tankTrack')) for (const s of [-1, 1]) track(k, s * 0.62, 1.0, -1.0, 0.15, 0.26, 0.26, phase);
  else if (name.startsWith('dozerTrack')) for (const s of [-1, 1]) track(k, s * 0.6, 0.76, -0.88, 0.15, 0.25, 0.26, phase);
  else parts[name](k);
  return k.done();
}
