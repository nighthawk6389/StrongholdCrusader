import { UnitKind } from './unitTypes';

/** Which recipe the sound of a gun is made from (see audio/guns.ts). */
export type GunSound = 'rifle' | 'carbine' | 'suppressed' | 'mg' | 'heavyMg' | 'bolt' | 'shotgun' | 'rocket' | 'cannon';

/**
 * How a weapon handles. Damage, range and magazine are in UNIT_TYPES; this is what makes a machine gun feel different
 * from a carbine: how fast it cycles, how it climbs, and how the computer's soldiers let it off.
 */
export interface Gun {
  name: string;
  sound: GunSound;
  /** Rounds a minute while the trigger is held. */
  rpm: number;
  /** Can be switched between automatic and single shots. */
  auto: boolean;
  /** How far one round throws the view: up, and to either side (radians). */
  climb: number;
  sway: number;
  /** What each round adds to the spread, and where that ends (radians). */
  bloom: number;
  bloomMax: number;
  /** Shot pellets per round (1 = a bullet). */
  pellets: number;
  /** Rounds the computer's soldiers send for each time they fire (only how it looks and sounds). */
  burst: [number, number];
  /** Belt-fed guns: this many of those run into one long burst, `beat` ticks apart, and then the gunner lets go for a moment. */
  string: number;
  beat: number;
}

const base: Gun = { name: '', sound: 'rifle', rpm: 700, auto: true, climb: 0.0068, sway: 0.0032, bloom: 0.0016, bloomMax: 0.02, pellets: 1, burst: [2, 4], string: 1, beat: 0 };

export const GUNS: Partial<Record<number, Gun>> = {
  [UnitKind.Rifleman]: { ...base, name: 'Assault rifle' },
  [UnitKind.Commander]: { ...base, name: 'Carbine', sound: 'carbine', rpm: 800, climb: 0.0056, sway: 0.0032, burst: [3, 3] },
  [UnitKind.Gunner]: { ...base, name: 'Machine gun', sound: 'mg', rpm: 720, climb: 0.0074, sway: 0.0052, bloom: 0.0012, bloomMax: 0.022, burst: [2, 2], string: 5, beat: 3 },
  [UnitKind.Marksman]: { ...base, name: 'Bolt-action rifle', sound: 'bolt', rpm: 48, auto: false, climb: 0.05, sway: 0.01, bloom: 0.02, bloomMax: 0.03, burst: [1, 1] },
  [UnitKind.Engineer]: { ...base, name: 'Pump shotgun', sound: 'shotgun', rpm: 78, auto: false, climb: 0.042, sway: 0.012, bloom: 0.012, bloomMax: 0.02, pellets: 9, burst: [1, 1] },
  [UnitKind.Operator]: { ...base, name: 'Suppressed carbine', sound: 'suppressed', rpm: 750, climb: 0.0044, sway: 0.002, bloom: 0.0012, bloomMax: 0.014, burst: [2, 3] },
  [UnitKind.ArmoredCar]: { ...base, name: 'Heavy machine gun', sound: 'heavyMg', rpm: 520, climb: 0.0035, sway: 0.0028, bloom: 0.001, bloomMax: 0.012, burst: [1, 2], string: 5, beat: 3 },
  [UnitKind.Tank]: { ...base, name: 'Main gun', sound: 'cannon', rpm: 20, auto: false, climb: 0.02, sway: 0, bloom: 0, burst: [1, 1] },
  [UnitKind.AT]: { ...base, name: 'Rocket launcher', sound: 'rocket', rpm: 40, auto: false, climb: 0.03, sway: 0.008, bloom: 0, burst: [1, 1] },
  [UnitKind.Breacher]: { ...base, name: 'Hull machine gun', sound: 'mg', rpm: 600, climb: 0.003, sway: 0.0025, bloom: 0.001, bloomMax: 0.012, burst: [3, 3] },
};

/** The gun in a gun tower. */
export const TOWER_GUN: Gun = { ...base, name: 'Tower gun', sound: 'heavyMg', rpm: 540, climb: 0.0038, sway: 0.003, bloom: 0, burst: [2, 2], string: 6, beat: 4 };

/** Nothing here handles like a gun (drones, howitzers, people without one). */
export const gunOf = (kind: number): Gun | null => (kind < 0 ? TOWER_GUN : (GUNS[kind] ?? null));

/** Down on a knee, a gun sits steadier: spread and climb are multiplied by these. */
export const KNEEL_SPREAD = 0.65;
export const KNEEL_CLIMB = 0.6;
