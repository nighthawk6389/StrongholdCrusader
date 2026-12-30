/**
 * What the people who live at the garrison look like: skin, hair, hat, trousers and build. No two next to each
 * other are the same, and someone keeps their looks for as long as they live here. Shared by both ways of drawing them.
 */
import type { StructureKind } from '../sim/structures';

/** Working people wear the colour of their trade. */
export const JOB_COLORS: Partial<Record<StructureKind, number>> = {
  lumber: 0x8a5a2b,
  quarry: 0x7d8288,
  orchard: 0x5f8a3a,
  ranch: 0xa0522d,
};
export const IDLE_COLOR = 0xd8cfb8;
/** Those with nothing to do wear their own things: pale and faded, so nobody mistakes them for a trade or a side. */
const OWN = [IDLE_COLOR, 0xcdb27e, 0xa9ad86, 0xc99b86, 0xe6dcc4, 0xb9a7b4, 0xd9bd6a, 0xb0a48c];

export const HATS = ['cap', 'scarf', 'none', 'wide'] as const;
export type Hat = (typeof HATS)[number];
export interface Look {
  skin: number;
  hair: number;
  /** Painted like the skin when he shaves. */
  beard: boolean;
  hat: Hat;
  hatColor: number;
  trousers: number;
}
const look = (skin: number, hair: number, beard: boolean, hat: Hat, hatColor: number, trousers: number): Look => ({ skin, hair, beard, hat, hatColor, trousers });
export const LOOKS: Look[] = [
  look(0xb98562, 0x2a211b, true, 'cap', 0xc4b48f, 0x6a5a45),
  look(0x8a5a3c, 0x17120f, false, 'none', 0x17120f, 0x4b4f55),
  look(0xd0a07c, 0x4a3524, false, 'scarf', 0x8c4a3c, 0x7a6a50),
  look(0xa06e4a, 0x1d1714, true, 'wide', 0xd9c48f, 0x55503f),
  look(0xc79470, 0x8b8680, true, 'none', 0x8b8680, 0x5c5348),
  look(0x6d452e, 0x120e0c, false, 'cap', 0x4c5a48, 0x8a7a5c),
  look(0xb07c56, 0x2a211b, false, 'scarf', 0x4f6a6a, 0x463f3a),
  look(0xd6ab88, 0x5a3f28, false, 'wide', 0xb59a66, 0x6b6f74),
];

/** Scrambled, so people who arrive together don't come in a pattern. */
const hash = (id: number): number => (Math.imul(id + 7, 0x9e3779b1) >>> 0) / 4294967296;
export const lookOf = (id: number): number => Math.floor(hash(id) * LOOKS.length);
/** How big someone is next to a soldier. */
export const buildOf = (id: number): number => 0.89 + 0.1 * hash(id + 1013);
export const shirtOf = (id: number, job: StructureKind | null): number => (job && JOB_COLORS[job]) ?? OWN[Math.floor(hash(id + 509) * OWN.length)];

/**
 * Special-forces operators: the same body in different colours, each look with a head and a carbine of its own
 * (`operatorModel.ts`). The first three are the player's, the other three the enemy's.
 */
export interface OperatorLook {
  /** Trousers and sleeves, shirt, plate carrier, pouches, webbing, hard parts, magazines, gloves, boots. */
  cloth: number;
  shirt: number;
  carrier: number;
  pouch: number;
  strap: number;
  hard: number;
  mag: number;
  glove: number;
  boot: number;
  skin: number;
  /** Bare forearms. */
  rolled: boolean;
  /** Light stick, and the band on the tourniquet. */
  light: number;
}
export const OPERATORS: OperatorLook[] = [
  // Ours: green, tan and brown.
  { cloth: 0x8d8262, shirt: 0x5d6148, carrier: 0x565b43, pouch: 0x6c6549, strap: 0x7b6d4c, hard: 0x35352f, mag: 0x8a7650, glove: 0x4b4638, boot: 0x7a6142, skin: 0xa67655, rolled: true, light: 0xa9b84a },
  { cloth: 0x7f7a5c, shirt: 0x6f6a5a, carrier: 0x7d6a48, pouch: 0x6e5d40, strap: 0x5b5038, hard: 0x2e2d2a, mag: 0x24252a, glove: 0x7c6646, boot: 0x5f4d36, skin: 0xb98766, rolled: true, light: 0xc98a3a },
  { cloth: 0x86805f, shirt: 0x4c5141, carrier: 0x4b503c, pouch: 0x565943, strap: 0x3f4234, hard: 0x2b2c29, mag: 0x24252a, glove: 0x2c2d2a, boot: 0x83704f, skin: 0x6d452e, rolled: false, light: 0xa9b84a },
  // Theirs: black and charcoal (never quite black, or nothing of it shows).
  { cloth: 0x4f5157, shirt: 0x2d2e32, carrier: 0x2a2c30, pouch: 0x36383d, strap: 0x3f4146, hard: 0x191a1c, mag: 0x1c1c1f, glove: 0x1f2022, boot: 0x2a2826, skin: 0xb98562, rolled: false, light: 0x7c1d17 },
  { cloth: 0x3f4046, shirt: 0x26272b, carrier: 0x232428, pouch: 0x2e2f34, strap: 0x431f1f, hard: 0x161718, mag: 0x4a1916, glove: 0x1a1b1c, boot: 0x201f1e, skin: 0xb98562, rolled: false, light: 0x7c1d17 },
  { cloth: 0x55534c, shirt: 0x302f2e, carrier: 0x31302d, pouch: 0x3d3b36, strap: 0x4a4740, hard: 0x1c1c1c, mag: 0x1c1c1f, glove: 0x242220, boot: 0x342e27, skin: 0x8a5a3c, rolled: false, light: 0x7c1d17 },
];
/** Someone's look: the same for as long as he lives, and different for those who came with him. */
export const operatorLook = (owner: number, id: number): number => (id % 3) + (owner === 2 ? 3 : 0);

/** The simple figures only come in two: `[ours, theirs]`, each with the look they take their colours from and the side's colour. */
export const OPERATOR_SIDES: { look: OperatorLook; helmet: number; owner: number }[] = [
  { look: OPERATORS[0], helmet: 0x5d6147, owner: 1 },
  { look: OPERATORS[3], helmet: 0x1b1c1e, owner: 2 },
];
