import * as THREE from 'three';
import { OPERATOR_SIDES, type Look } from '../looks';
import { TEAM_COLORS } from '../palette';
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

function rifle(k: Kit, x: number, y: number, len: number, o: { scope?: boolean } = {}): void {
  k.box(S.Steel, GUN, 0.03, 0.055, 0.2, x, y, 0.2);
  k.box(S.Steel, 0x3a352c, 0.032, 0.045, 0.16, x, y, 0.37);
  k.box(S.Steel, 0x3a352c, 0.026, 0.06, 0.13, x, y - 0.008, 0.04);
  k.bar(S.Steel, GUN, [x, y + 0.008, 0.42], [x, y + 0.008, len], 0.009);
  k.box(S.Steel, GUN, 0.022, 0.1, 0.045, x, y - 0.065, 0.24, { rx: 0.25 });
  k.box(S.Steel, GUN, 0.02, 0.03, 0.06, x, y + 0.045, 0.2);
  if (o.scope) k.bar(S.Steel, 0x111214, [x, y + 0.062, 0.1], [x, y + 0.062, 0.32], 0.018);
}

function pack(k: Kit, w: number, h: number, d: number, color: number): void {
  k.box(S.Cloth, color, w, h, d, 0, 0.69, -0.11 - d / 2);
  k.box(S.Cloth, color, w * 0.8, h * 0.45, d * 0.5, 0, 0.64, -0.11 - d * 1.2);
  k.cyl(S.Canvas, 0x8d8262, 0.035, 0.035, w * 1.05, 0, 0.69 - h / 2 - 0.03, -0.14, { rz: Math.PI / 2 });
}

/** A kit colour with this much of the side's colour in it. */
export function sideTone(hex: number, owner: number, k: number): number {
  return new THREE.Color(hex).lerp(new THREE.Color(TEAM_COLORS[owner] ?? 0xffffff), k).getHex();
}

/** A special-forces operator but for the legs: lean, with a slim carrier, a cut-away helmet, goggles swung up and a short carbine. */
function operator(k: Kit, { look: o, helmet, owner }: (typeof OPERATOR_SIDES)[number]): void {
  const theirs = owner === 2;
  const kit = sideTone(o.carrier, owner, 0.3);
  k.limb(S.Cloth, o.shirt, [[0, 0.49, 0, 0.1], [0, 0.6, 0.002, 0.103], [0, 0.72, 0.0, 0.126], [0, 0.82, 0, 0.09]], { flat: 0.72 });
  for (const s of [-1, 1]) k.ball(S.Cloth, o.shirt, 0.056, s * 0.148, 0.79, 0);
  // Carrier: plates front and back, straps, magazines, a flat pack with the side's patch.
  k.box(S.Cloth, kit, 0.185, 0.21, 0.045, 0, 0.72, 0.088);
  k.box(S.Cloth, kit, 0.185, 0.23, 0.04, 0, 0.72, -0.092);
  k.box(S.Cloth, kit, 0.24, 0.07, 0.17, 0, 0.645, 0);
  for (const s of [-1, 1]) k.box(S.Cloth, kit, 0.04, 0.03, 0.19, s * 0.068, 0.838, 0);
  for (const x of [-0.058, 0, 0.058]) k.box(S.Cloth, o.pouch, 0.05, 0.085, 0.035, x, 0.655, 0.122);
  k.box(S.Cloth, sideTone(o.pouch, owner, 0.25), 0.14, 0.18, 0.04, 0, 0.73, -0.128);
  k.box(S.Cloth, sideTone(0x202020, owner, 0.85), 0.08, 0.045, 0.012, 0, 0.785, -0.15);
  for (const s of [-1, 1]) k.box(S.Cloth, sideTone(0x202020, owner, 0.75), 0.016, 0.05, 0.05, s * 0.2, 0.755, 0.03, { rz: s * 0.4 });
  k.bar(S.Steel, 0x151515, [0.1, 0.74, -0.1], [0.12, 1.06, -0.13], 0.005);
  // Belt with its pouches, a pistol on the right.
  k.cyl(S.Cloth, o.strap, 0.112, 0.114, 0.04, 0, 0.485, 0);
  for (const [x, z] of [[0.115, -0.03], [0.05, -0.105], [-0.06, -0.1]]) k.box(S.Cloth, o.pouch, 0.055, 0.07, 0.05, x, 0.47, z);
  k.box(S.Paint, o.hard, 0.03, 0.12, 0.05, -0.135, 0.41, 0.0);
  // Head: beard or balaclava under a helmet cut high over the headset.
  k.ball(S.Skin, theirs ? 0x18191b : o.skin, 0.076, 0, 0.915, 0.008, { sy: 1.15 });
  k.cyl(S.Cloth, theirs ? 0x18191b : o.shirt, 0.045, 0.06, 0.07, 0, 0.84, 0);
  if (theirs) k.box(S.Glass, 0x2c0d08, 0.1, 0.036, 0.03, 0, 0.93, 0.076);
  else k.ball(S.Cloth, 0x261d17, 0.06, 0, 0.873, 0.03, { sy: 0.85 });
  k.ball(S.Paint, helmet, 0.1, 0, 0.985, -0.008, { sy: 0.82 });
  k.box(S.Paint, helmet, 0.15, 0.07, 0.05, 0, 0.955, -0.072);
  k.box(S.Cloth, sideTone(0x202020, owner, 0.85), 0.05, 0.02, 0.11, 0, 1.06, -0.03, { rx: -0.12 });
  for (const s of [-1, 1]) k.box(S.Paint, o.hard, 0.03, 0.06, 0.05, s * 0.09, 0.93, -0.004);
  k.box(S.Paint, o.hard, 0.03, 0.03, 0.05, 0, 1.03, 0.095, { rx: -0.6 });
  for (const s of [-1, 1]) k.bar(S.Paint, 0x1a1b1a, [s * 0.026, 1.035, 0.145], [s * 0.026, 1.095, 0.1], 0.018);
  arms(k, o.cloth, o.glove, [0.04, 0.72, 0.15], [0.09, 0.735, 0.36]);
  // Carbine with a suppressor and a sight.
  const gun = theirs ? 0x17181a : 0x2b2b29;
  const fit = theirs ? 0x1d1e20 : 0x8b7a55;
  k.box(S.Steel, gun, 0.026, 0.05, 0.14, 0.075, 0.76, 0.17);
  k.box(S.Paint, fit, 0.03, 0.036, 0.15, 0.075, 0.765, 0.31);
  k.box(S.Paint, fit, 0.022, 0.06, 0.1, 0.075, 0.75, 0.035);
  k.box(S.Paint, fit, 0.018, 0.1, 0.036, 0.075, 0.69, 0.205, { rx: -0.2 });
  k.box(S.Steel, 0x151617, 0.026, 0.036, 0.09, 0.075, 0.808, 0.15);
  k.bar(S.Paint, fit, [0.075, 0.767, 0.4], [0.075, 0.767, 0.52], 0.015);
}

/** Gear per soldier type: rifleman, machine gunner, marksman, engineer, our operator (all of him), AT specialist, commander, their operator. */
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
    make(6, (k) => operator(k, OPERATOR_SIDES[0])),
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
      // A peaked cap over the helmet.
      k.cyl(S.Cloth, 0x5c211b, 0.137, 0.132, 0.055, 0, 0.99, -0.002);
      k.cyl(S.Cloth, 0xd3bf8c, 0.178, 0.14, 0.05, 0, 1.042, -0.002);
      k.cyl(S.Cloth, 0xd3bf8c, 0.12, 0.177, 0.034, 0, 1.084, -0.002);
      k.box(S.Paint, 0x17171a, 0.17, 0.012, 0.085, 0, 0.958, 0.162, { rx: 0.35 });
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
    make(9, (k) => operator(k, OPERATOR_SIDES[1])),
  ];
}

/** The rifle of someone lying down, pointing along +z. */
export function figureRifle(): THREE.BufferGeometry {
  const k = kit(8);
  rifle(k, 0, 0, 0.62);
  return k.done();
}

/** The colour of the trousers under it (operators' legs are the same ones, dyed). */
export const FIGURE_TROUSERS = SAND;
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

/** Civilians: a loose shirt (tinted by job or person) and, for each of the looks, everything that isn't shirt. */
export function figureCivilian(looks: readonly Look[]): { shirt: THREE.BufferGeometry; heads: THREE.BufferGeometry[] } {
  const a = kit(10);
  a.limb(S.Cloth, 0xffffff, [[0, 0.42, 0, 0.128], [0, 0.56, 0.004, 0.122], [0, 0.7, 0.004, 0.132], [0, 0.8, 0, 0.098]], { flat: 0.76 });
  for (const s of [-1, 1]) a.limb(S.Cloth, 0xf2f2f2, [[s * 0.14, 0.785, 0, 0.055], [s * 0.19, 0.67, 0.01, 0.05]]);
  const heads = looks.map((l, i) => {
    const b = kit(11 + i * 100);
    for (const s of [-1, 1]) {
      b.limb(S.Skin, l.skin, [[s * 0.187, 0.68, 0.01, 0.036], [s * 0.2, 0.57, 0.04, 0.031], [s * 0.175, 0.49, 0.1, 0.026]]);
      b.ball(S.Skin, l.skin, 0.032, s * 0.17, 0.475, 0.115);
    }
    b.ball(S.Skin, l.skin, 0.084, 0, 0.915, 0.012, { sy: 1.15 });
    b.cyl(S.Skin, l.skin, 0.045, 0.05, 0.07, 0, 0.84, 0);
    if (l.beard) b.ball(S.Cloth, l.hair, 0.062, 0, 0.874, 0.044, { sy: 0.8 });
    if (l.hat === 'scarf') {
      // Held by a cord, hanging down the neck.
      b.ball(S.Cloth, l.hatColor, 0.1, 0, 0.955, -0.008, { sy: 0.92 });
      b.limb(S.Cloth, l.hatColor, [[0, 0.95, -0.05, 0.075], [0, 0.85, -0.075, 0.07], [0, 0.76, -0.075, 0.055]]);
      b.ring(S.Cloth, 0x2a2622, 0.094, 0.011, 0, 0.99, -0.008, { rx: Math.PI / 2 });
    } else {
      b.ball(S.Cloth, l.hair, 0.088, 0, 0.94, -0.012, { sy: 1.02 });
      if (l.hat === 'cap') {
        b.ball(S.Cloth, l.hatColor, 0.096, 0, 0.972, -0.004, { sy: 0.72 });
        b.box(S.Cloth, l.hatColor, 0.12, 0.014, 0.09, 0, 0.972, 0.115, { rx: 0.12 });
      } else if (l.hat === 'wide') {
        b.cyl(S.Cloth, l.hatColor, 0.17, 0.185, 0.016, 0, 0.985, 0);
        b.cyl(S.Cloth, l.hatColor, 0.078, 0.095, 0.075, 0, 1.025, 0);
      }
    }
    b.cyl(S.Cloth, 0x5b4630, 0.105, 0.112, 0.04, 0, 0.49, 0.002);
    return b.done();
  });
  return { shirt: a.done(), heads };
}

/** Someone who has fallen, stretched out along z with the head at +z: 0 face down, 1 on the back, 2 on the side. */
export function figureFallen(variant: number): { team: THREE.BufferGeometry; rest: THREE.BufferGeometry; gear: THREE.BufferGeometry } {
  const a = kit(20 + variant);
  const T = 0xe6e6e6;
  const [tw, y] = [variant === 2 ? 0.05 : 0, variant === 2 ? 0.155 : 0.125];
  a.limb(S.Cloth, T, [[0, y - 0.01, 0, 0.12], [0, y, 0.12, 0.135], [tw, y + 0.01, 0.26, 0.148], [tw, y, 0.35, 0.115]], { flat: variant === 2 ? 1.05 : 0.8 });
  a.ball(S.Cloth, T, 0.119, tw + 0.05, 0.12, 0.5, { sy: 0.92, rx: 1.2, rz: 0.3 });
  const b = kit(30 + variant);
  b.ball(S.Skin, SKIN, 0.082, tw + 0.045, 0.1, 0.465);
  const g = kit(40 + variant);
  const leg = (s: number, knee: [number, number, number], foot: [number, number, number]): void => {
    b.limb(S.Cloth, SAND, [[s * 0.075, y - 0.01, -0.02, 0.078], [knee[0], knee[1], knee[2], 0.056], [foot[0], foot[1], foot[2], 0.046]]);
    b.limb(S.Rubber, BOOT, [[foot[0], foot[1], foot[2], 0.046], [foot[0] + s * 0.05, foot[1] + 0.01, foot[2] - 0.06, 0.04]]);
  };
  const arm = (s: number, elbow: [number, number, number], hand: [number, number, number]): void => {
    b.limb(S.Cloth, SAND, [[s * 0.15 + tw, y, 0.31, 0.055], [elbow[0], elbow[1], elbow[2], 0.045], [hand[0], hand[1], hand[2], 0.035]]);
    b.ball(S.Cloth, 0x4a4434, 0.036, hand[0], hand[1], hand[2]);
  };
  if (variant === 0) {
    leg(-1, [-0.13, 0.07, -0.24], [-0.09, 0.05, -0.46]);
    leg(1, [0.24, 0.07, -0.16], [0.17, 0.05, -0.38]);
    arm(-1, [-0.27, 0.05, 0.42], [-0.2, 0.04, 0.6]);
    arm(1, [0.27, 0.05, 0.2], [0.25, 0.04, 0.02]);
    g.box(S.Cloth, 0x6d6246, 0.23, 0.11, 0.26, 0, 0.27, 0.2, { rx: 0.06 });
  } else if (variant === 1) {
    leg(-1, [-0.1, 0.2, -0.2], [-0.12, 0.045, -0.36]);
    leg(1, [0.12, 0.06, -0.25], [0.2, 0.05, -0.46]);
    arm(-1, [-0.33, 0.05, 0.28], [-0.46, 0.04, 0.4]);
    arm(1, [0.24, 0.12, 0.18], [0.07, 0.235, 0.17]);
    for (const x of [-0.075, 0, 0.075]) g.box(S.Cloth, 0x6d6246, 0.062, 0.05, 0.095, x, 0.235, 0.1);
  } else {
    leg(-1, [0.17, 0.1, -0.16], [0.02, 0.06, -0.34]);
    leg(1, [0.1, 0.06, -0.24], [-0.06, 0.045, -0.4]);
    arm(-1, [0.17, 0.17, 0.2], [0.3, 0.045, 0.24]);
    arm(1, [0.26, 0.05, 0.36], [0.38, 0.04, 0.5]);
    g.box(S.Cloth, 0x6d6246, 0.11, 0.23, 0.26, -0.15, 0.17, 0.2, { rz: 0.15 });
  }
  // The rifle lies where it dropped.
  g.at([-0.36, 0.42, 0.52][variant], 0.028, [0.36, 0.0, 0.1][variant], [0.5, -0.3, 1.1][variant], () => {
    g.box(S.Steel, GUN, 0.055, 0.03, 0.36, 0, 0, 0);
    g.bar(S.Steel, GUN, [0.008, 0, 0.18], [0.008, 0, 0.42], 0.01);
    g.box(S.Steel, 0x3a352c, 0.06, 0.026, 0.13, -0.01, 0, -0.22);
    g.box(S.Steel, GUN, 0.1, 0.022, 0.045, -0.07, 0, 0.03);
  });
  return { team: a.done(), rest: b.done(), gear: g.done() };
}

/** What a worker carries: a slatted crate, tinted by what's in it. */
export function figureLoad(): THREE.BufferGeometry {
  const k = kit(50);
  k.box(S.Wood, 0xd8d0c4, 0.27, 0.19, 0.21, 0, 0, 0);
  for (const y of [-0.075, 0, 0.075]) {
    for (const s of [-1, 1]) {
      k.box(S.Wood, 0xffffff, 0.3, 0.058, 0.014, 0, y, s * 0.112);
      k.box(S.Wood, 0xffffff, 0.014, 0.058, 0.23, s * 0.143, y, 0);
    }
  }
  for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(S.Wood, 0xb8a890, 0.03, 0.23, 0.03, x * 0.14, 0, z * 0.11);
  for (const x of [-0.09, 0, 0.09]) k.box(S.Wood, 0xffffff, 0.08, 0.014, 0.24, x, 0.106, 0);
  return k.done();
}
