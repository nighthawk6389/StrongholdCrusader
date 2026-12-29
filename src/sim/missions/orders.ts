import type { Castle } from '../castle';
import type { Veteran } from '../service';

/**
 * What a campaign brings to a mission: who sets out, what they carry, and what earlier days have won them. The battle
 * itself is the same one you can play on its own; these only lean on it here and there.
 */
export interface CampaignOrders {
  /** Your named squad: they take the places of the first soldiers of their kind. */
  men: Veteran[];
  /** Lost in enemy country and never found: some of the prisoners on the last day. */
  missing: Veteran[];
  /** Everybody else in the story, at home or fallen: no stranger shares their name. */
  others: number[];
  kit: KitKey[];
  edge: EdgeKey[];
  /** How the night before a siege went. */
  night?: Night | null;
  /** What you've built, as you left it. */
  castle?: Castle | null;
  /** Where the two who go into the fort at night are hiding (one of SPOTS). */
  spot?: number | null;
}

/** Of those taken down in the night, this many at most are missed in the morning. */
export const MISSED = 5;

/** What the other side noticed of a night inside their walls. */
export interface Night {
  /** Guards taken out. */
  kills: number;
  /** The alarm went off. */
  alarm: boolean;
}

export const KITS = ['plates', 'soles', 'gloves', 'charges', 'dressings', 'supplies'] as const;
export type KitKey = (typeof KITS)[number];

export const EDGES = ['early', 'unseen', 'volunteers', 'stores', 'schedule', 'shortages', 'captain', 'skies', 'papers', 'leaderless', 'dark', 'charge', 'burnt', 'road', 'guns'] as const;
export type EdgeKey = (typeof EDGES)[number];

/** What your soldiers wear and carry, as multipliers on what every soldier does. */
export interface Outfit {
  owner: number;
  /** Damage taken. */
  armour: number;
  /** How far off they're heard. */
  tread: number;
  /** How long it takes to put a guard down. */
  grip: number;
}

export const PLAIN: Outfit = { owner: 0, armour: 1, tread: 1, grip: 1 };

export function outfitFor(owner: number, kit: readonly KitKey[]): Outfit {
  const plates = kit.includes('plates');
  return {
    owner,
    armour: plates ? 0.78 : 1,
    tread: (plates ? 1.15 : 1) * (kit.includes('soles') ? 0.72 : 1),
    grip: kit.includes('gloves') ? 0.65 : 1,
  };
}
