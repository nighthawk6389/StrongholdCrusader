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
