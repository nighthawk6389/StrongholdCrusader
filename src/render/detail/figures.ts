import type * as THREE from 'three';
import { Kit } from './kit';
import { Surface as S } from './surfaces';

/**
 * People as seen from the overhead view: about 500 triangles each, in the same pieces as the plain ones
 * (a team-tinted part, gear per soldier type, legs that swing), so they animate the same way.
 */

const SKIN = 0xb98562;
const SAND = 0xa08a63;
const SAND_DARK = 0x7d6c4c;
const BOOT = 0x5f4a30;
const GUN = 0x24252a;

/** Hip joint, matching the plain model. */
const HIP_Y = 0.46;

function kit(seed: number): Kit {
  return new Kit(1, seed, 0.012);
}

/** What takes the team's colour: vest, helmet, shoulder pads, pouches. */
export function figureTeam(): THREE.BufferGeometry {
  const k = kit(1);
  const T = 0xe6e6e6;
  k.limb(S.Cloth, T, [[0, 0.5, 0, 0.125], [0, 0.6, 0.005, 0.135], [0, 0.72, 0.005, 0.15], [0, 0.815, 0, 0.12]], { flat: 0.74 });
  for (const x of [-0.075, 0, 0.075]) k.box(S.Cloth, 0xb8b8b8, 0.062, 0.095, 0.05, x, 0.6, 0.115);
  for (const s of [-1, 1]) k.ball(S.Cloth, T, 0.066, s * 0.165, 0.805, 0, { sy: 0.8 });
  // Helmet: dome with a rim and a front mount.
  k.ball(S.Cloth, T, 0.119, 0, 0.99, -0.005, { sy: 0.92 });
  k.cyl(S.Cloth, 0xcfcfcf, 0.121, 0.127, 0.035, 0, 0.965, -0.004);
  k.box(S.Cloth, 0x777777, 0.045, 0.04, 0.02, 0, 1.02, 0.112);
  return k.done();
}

function arms(k: Kit, cloth: number, glove: number, right: [number, number, number], left: [number, number, number]): void {
  for (const [s, h] of [[-1, right], [1, left]] as const) {
    const elbow: [number, number, number] = [s * 0.215, 0.66, h[2] * 0.42];
    k.limb(S.Cloth, cloth, [[s * 0.165, 0.79, 0, 0.056], [...elbow, 0.047], [h[0] + (elbow[0] - h[0]) * 0.2, h[1] - 0.005, h[2] - 0.04, 0.036]]);
    k.ball(S.Cloth, glove, 0.036, h[0], h[1], h[2]);
  }
}

function head(k: Kit, wrap: number | null = SAND_DARK): void {
  k.ball(S.Skin, SKIN, 0.084, 0, 0.915, 0.012, { sy: 1.15 });
  k.cyl(S.Skin, SKIN, 0.045, 0.05, 0.07, 0, 0.84, 0);
  if (wrap !== null) k.cyl(S.Cloth, wrap, 0.062, 0.085, 0.05, 0, 0.838, 0);
}

function rifle(k: Kit, x: number, y: number, len: number, o: { scope?: boolean; can?: boolean } = {}): void {
  k.box(S.Steel, GUN, 0.03, 0.055, 0.2, x, y, 0.2);
  k.box(S.Steel, 0x3a352c, 0.032, 0.045, 0.16, x, y, 0.37);
  k.box(S.Steel, 0x3a352c, 0.026, 0.06, 0.13, x, y - 0.008, 0.04);
  k.bar(S.Steel, GUN, [x, y + 0.008, 0.42], [x, y + 0.008, len], 0.009);
  k.box(S.Steel, GUN, 0.022, 0.1, 0.045, x, y - 0.065, 0.24, { rx: 0.25 });
  k.box(S.Steel, GUN, 0.02, 0.03, 0.06, x, y + 0.045, 0.2);
  if (o.scope) k.bar(S.Steel, 0x111214, [x, y + 0.062, 0.1], [x, y + 0.062, 0.32], 0.018);
  if (o.can) k.bar(S.Steel, 0x2a2b2c, [x, y + 0.008, len - 0.16], [x, y + 0.008, len + 0.02], 0.018);
}

function pack(k: Kit, w: number, h: number, d: number, color: number): void {
  k.box(S.Cloth, color, w, h, d, 0, 0.69, -0.11 - d / 2);
  k.box(S.Cloth, color, w * 0.8, h * 0.45, d * 0.5, 0, 0.64, -0.11 - d * 1.2);
  k.cyl(S.Canvas, 0x8d8262, 0.035, 0.035, w * 1.05, 0, 0.69 - h / 2 - 0.03, -0.14, { rz: Math.PI / 2 });
}

/** Gear per soldier type: rifleman, machine gunner, marksman, engineer, operator, AT specialist, commander. */
export function figureGear(): THREE.BufferGeometry[] {
  const make = (seed: number, f: (k: Kit) => void): THREE.BufferGeometry => {
    const k = kit(seed);
    f(k);
    return k.done();
  };
  const hold = (k: Kit, cloth = SAND, glove = 0x4a4434): void => arms(k, cloth, glove, [0.04, 0.72, 0.15], [0.09, 0.735, 0.38]);
  return [
    make(2, (k) => {
      head(k);
      hold(k);
      pack(k, 0.23, 0.26, 0.1, 0x6d6246);
      rifle(k, 0.075, 0.76, 0.66);
    }),
    make(3, (k) => {
      head(k);
      hold(k);
      pack(k, 0.27, 0.3, 0.13, 0x59553c);
      k.box(S.Steel, GUN, 0.05, 0.085, 0.34, 0.08, 0.75, 0.2);
      k.bar(S.Steel, GUN, [0.08, 0.76, 0.36], [0.08, 0.76, 0.86], 0.015);
      k.box(S.Steel, 0x2d2e2b, 0.045, 0.05, 0.2, 0.08, 0.755, 0.46);
      k.box(S.Paint, 0x565c3c, 0.1, 0.11, 0.11, 0.1, 0.66, 0.24);
      for (const s of [-1, 1]) k.bar(S.Steel, GUN, [0.08, 0.74, 0.74], [0.08 + s * 0.05, 0.66, 0.6], 0.007);
      k.pipe(S.Steel, 0x9a8238, [[-0.13, 0.8, 0.09], [0, 0.72, 0.15], [0.13, 0.6, 0.1]], 0.03);
    }),
    make(4, (k) => {
      head(k, 0x5d6240);
      hold(k, 0x7c7a50);
      pack(k, 0.2, 0.22, 0.09, 0x5d6240);
      rifle(k, 0.075, 0.77, 0.9, { scope: true });
      // Scrim over the shoulders and helmet.
      k.leaves(0, 1.03, -0.02, 0.13, 0.07, 0.13, 120, 0.035, 0x6d7046);
      k.leaves(0, 0.82, -0.08, 0.19, 0.08, 0.1, 150, 0.04, 0x6d7046);
    }),
    make(5, (k) => {
      head(k);
      hold(k);
      pack(k, 0.27, 0.3, 0.14, 0xb5622a);
      rifle(k, 0.075, 0.76, 0.56);
      k.bar(S.Wood, 0x8a6c48, [-0.09, 0.52, -0.27], [-0.09, 0.98, -0.25], 0.013);
      k.box(S.Steel, 0x6a6a62, 0.1, 0.11, 0.015, -0.09, 0.98, -0.25);
      k.cyl(S.Steel, 0xc8a34a, 0.05, 0.05, 0.05, 0.11, 0.55, -0.2, { rx: Math.PI / 2 });
    }),
    make(6, (k) => {
      // Operator: dark kit, night-vision goggles, silencer.
      k.ball(S.Cloth, 0x23241f, 0.087, 0, 0.915, 0.012, { sy: 1.15 });
      k.cyl(S.Cloth, 0x23241f, 0.05, 0.085, 0.07, 0, 0.84, 0);
      hold(k, 0x37382f, 0x1c1c1a);
      k.box(S.Cloth, 0x2b2c26, 0.24, 0.2, 0.05, 0, 0.7, 0.115);
      k.box(S.Cloth, 0x26271f, 0.18, 0.2, 0.07, 0, 0.68, -0.14);
      for (const s of [-1, 1]) {
        k.bar(S.Steel, 0x1a1b1a, [s * 0.032, 0.96, 0.08], [s * 0.032, 0.955, 0.17], 0.02);
        k.cyl(S.Lamp, 0x4fff86, 0.016, 0.016, 0.008, s * 0.032, 0.955, 0.174, { rx: Math.PI / 2 });
      }
      rifle(k, 0.075, 0.76, 0.6, { scope: true, can: true });
    }),
    make(7, (k) => {
      head(k);
      arms(k, SAND, 0x4a4434, [0.13, 0.86, 0.16], [0.17, 0.86, 0.34]);
      pack(k, 0.24, 0.26, 0.1, 0x59603f);
      // Launcher on the shoulder, two rockets on the back.
      k.bar(S.Paint, 0x4a5636, [0.15, 0.94, -0.42], [0.15, 0.94, 0.5], 0.045);
      for (const z of [-0.42, 0.5]) k.cyl(S.Paint, 0x2f3329, 0.058, 0.058, 0.06, 0.15, 0.94, z, { rx: Math.PI / 2 });
      k.box(S.Steel, 0x232421, 0.04, 0.07, 0.1, 0.21, 0.96, 0.14);
      for (const x of [-0.08, 0.02]) {
        k.bar(S.Paint, 0x4a5636, [x, 0.5, -0.27], [x + 0.03, 0.92, -0.27], 0.022);
        k.cyl(S.Paint, 0x7a6b34, 0.004, 0.034, 0.1, x + 0.035, 0.97, -0.27);
      }
    }),
    make(8, (k) => {
      head(k, 0xb5a272);
      hold(k);
      // Commander: map case, radio with a long whip aerial and a gold pennant.
      k.box(S.Paint, 0x4d5238, 0.2, 0.26, 0.09, 0, 0.7, -0.16);
      k.box(S.Paint, 0x2f3226, 0.16, 0.05, 0.095, 0, 0.8, -0.16);
      k.bar(S.Steel, 0x1c1d1a, [-0.08, 0.82, -0.17], [-0.1, 1.55, -0.24], 0.006);
      k.box(S.Cloth, 0xd9a93a, 0.012, 0.09, 0.16, -0.1, 1.48, -0.32);
      k.box(S.Canvas, 0x9b8558, 0.05, 0.15, 0.17, -0.17, 0.53, 0.0);
      k.box(S.Cloth, 0xe0b84a, 0.07, 0.02, 0.08, -0.165, 0.87, 0);
      k.box(S.Cloth, 0xe0b84a, 0.07, 0.02, 0.08, 0.165, 0.87, 0);
      rifle(k, 0.075, 0.76, 0.56, { scope: true });
    }),
  ];
}

/** One leg, hanging from the hip joint at the origin. */
export function figureLeg(): THREE.BufferGeometry {
  const k = kit(9);
  k.limb(S.Cloth, SAND, [[0, 0.04, 0, 0.075], [0.003, -0.1, 0.012, 0.068], [0.003, -0.21, 0.02, 0.052], [0, -0.34, 0, 0.045]]);
  k.box(S.Cloth, SAND_DARK, 0.075, 0.075, 0.035, 0.003, -0.205, 0.062);
  k.limb(S.Rubber, BOOT, [[0, -0.33, -0.004, 0.047], [0, 0.036 - HIP_Y, 0.0, 0.043]]);
  k.limb(S.Rubber, BOOT, [[0, 0.036 - HIP_Y, 0.0, 0.043], [0, 0.03 - HIP_Y, 0.075, 0.036]]);
  k.box(S.Cloth, SAND_DARK, 0.03, 0.09, 0.08, 0.075, -0.09, 0.005);
  return k.done();
}

/** Civilian: a loose shirt (tinted by job) and everything that isn't shirt. */
export function figureCivilian(): { shirt: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const a = kit(10);
  a.limb(S.Cloth, 0xffffff, [[0, 0.42, 0, 0.128], [0, 0.56, 0.004, 0.122], [0, 0.7, 0.004, 0.132], [0, 0.8, 0, 0.098]], { flat: 0.76 });
  for (const s of [-1, 1]) a.limb(S.Cloth, 0xf2f2f2, [[s * 0.14, 0.785, 0, 0.055], [s * 0.19, 0.67, 0.01, 0.05]]);
  const b = kit(11);
  for (const s of [-1, 1]) {
    b.limb(S.Skin, SKIN, [[s * 0.187, 0.68, 0.01, 0.036], [s * 0.2, 0.57, 0.04, 0.031], [s * 0.175, 0.49, 0.1, 0.026]]);
    b.ball(S.Skin, SKIN, 0.032, s * 0.17, 0.475, 0.115);
  }
  head(b, 0xb7a987);
  // Headscarf held by a cord.
  b.ball(S.Cloth, 0xd9cfb4, 0.1, 0, 0.955, -0.008, { sy: 0.92 });
  b.limb(S.Cloth, 0xd9cfb4, [[0, 0.95, -0.05, 0.075], [0, 0.85, -0.075, 0.07], [0, 0.76, -0.075, 0.055]]);
  b.ring(S.Cloth, 0x2a2622, 0.094, 0.011, 0, 0.99, -0.008, { rx: Math.PI / 2 });
  b.cyl(S.Cloth, 0x5b4630, 0.105, 0.112, 0.04, 0, 0.49, 0.002);
  return { shirt: a.done(), head: b.done() };
}
