import { COUNTRY, COUNTRY_KEYS, layCountry, type CountryKey, type MapSize } from './country';
import { generateDesertMap, type DesertMapSpec, type GameMap } from './map';

/**
 * The classic skirmish maps (the big ones are in `country.ts`). Every one is mirrored west–east so both commanders start with the same ground:
 * bases sit at (28, 64) and (100, 64) on a 128×128 map. Only the west half is described here.
 */
export type ClassicKey = 'basin' | 'dunes' | 'pass' | 'oilfields' | 'ruins' | 'flats';
export type MapKey = ClassicKey | CountryKey;

export interface MapInfo {
  key: ClassicKey;
  name: string;
  blurb: string;
  spec(seed: number, bases: { x: number; z: number }[]): DesertMapSpec;
}

const clearings = (bases: { x: number; z: number }[]) => bases.map((b) => ({ x: b.x, z: b.z, r: 15 }));

export const MAPS: Record<ClassicKey, MapInfo> = {
  basin: {
    key: 'basin',
    name: 'Oasis Basin',
    blurb: 'Balanced: a central oasis, palm groves and rock outcrops on both sides.',
    spec: (seed, bases) => ({
      width: 128,
      height: 128,
      seed,
      mirror: true,
      clearings: clearings(bases),
      oases: [
        { x: 46, z: 38, r: 3.5 },
        { x: 64, z: 64, r: 4.5 },
      ],
      extraOases: 1,
      oilPatches: 1,
      oil: [{ x: 20, z: 90 }],
      outcrops: [{ x: 14, z: 46, r: 2.2 }],
      groves: [
        { x: 10, z: 86, r: 5 },
        { x: 44, z: 88, r: 4 },
        { x: 14, z: 36, r: 4 },
      ],
    }),
  },
  dunes: {
    key: 'dunes',
    name: 'Dune Sea',
    blurb: 'Rolling open dunes with little cover. Timber is scarce; water and oil are not.',
    spec: (seed, bases) => ({
      width: 128,
      height: 128,
      seed: seed + 101,
      mirror: true,
      duneScale: 1.7,
      rockiness: 0.7,
      wildTrees: 2,
      clearings: clearings(bases),
      oases: [
        { x: 40, z: 34, r: 3 },
        { x: 40, z: 96, r: 3 },
        { x: 64, z: 64, r: 4 },
      ],
      extraOases: 1,
      oilPatches: 1,
      oil: [
        { x: 50, z: 60 },
        { x: 22, z: 100 },
      ],
      groves: [{ x: 12, z: 88, r: 4.5 }],
      outcrops: [{ x: 16, z: 40, r: 2.2 }],
      tint: { hue: 0.008, sat: 0.06, light: 0.04 },
    }),
  },
  pass: {
    key: 'pass',
    name: 'Rocky Pass',
    blurb: 'Two rock ridges split the map. Three passes are the only ways through: hold them.',
    spec: (seed, bases) => ({
      width: 128,
      height: 128,
      seed: seed + 202,
      mirror: true,
      rockiness: 0.6,
      clearings: clearings(bases),
      ridges: [
        {
          x: 54,
          w: 4,
          gaps: [
            [16, 26],
            [58, 70],
            [102, 112],
          ],
        },
      ],
      oases: [
        { x: 64, z: 64, r: 4 },
        { x: 38, z: 96, r: 3 },
        { x: 36, z: 32, r: 3 },
      ],
      extraOases: 0,
      oilPatches: 0,
      oil: [{ x: 42, z: 46 }],
      outcrops: [{ x: 40, z: 82, r: 2 }],
      groves: [
        { x: 12, z: 30, r: 5 },
        { x: 14, z: 98, r: 5 },
      ],
      tint: { hue: -0.012, sat: 0.05, light: -0.03 },
    }),
  },
  oilfields: {
    key: 'oilfields',
    name: 'Oil Fields',
    blurb: 'Seeps everywhere and little farmland: fuel for armor, but food is tight.',
    spec: (seed, bases) => ({
      width: 128,
      height: 128,
      seed: seed + 303,
      mirror: true,
      clearings: clearings(bases),
      oases: [
        { x: 64, z: 64, r: 3.5 },
        { x: 30, z: 100, r: 3 },
      ],
      extraOases: 0,
      oilPatches: 1,
      oil: [
        { x: 48, z: 48 },
        { x: 48, z: 80 },
        { x: 58, z: 26 },
        { x: 58, z: 102 },
        { x: 24, z: 32 },
      ],
      groves: [
        { x: 10, z: 86, r: 5 },
        { x: 18, z: 30, r: 4 },
      ],
      outcrops: [{ x: 14, z: 64 - 22, r: 2.2 }],
      tint: { hue: -0.02, sat: -0.1, light: -0.05 },
    }),
  },
  ruins: {
    key: 'ruins',
    name: 'Ruined Town',
    blurb: 'A bombed-out town fills the middle: broken walls for cover and concrete to salvage.',
    spec: (seed, bases) => ({
      width: 128,
      height: 128,
      seed: seed + 404,
      mirror: true,
      rockiness: 0.72,
      clearings: clearings(bases),
      oases: [
        { x: 64, z: 64, r: 3.5 },
        { x: 36, z: 34, r: 3 },
        { x: 36, z: 94, r: 3 },
      ],
      extraOases: 0,
      oilPatches: 1,
      oil: [{ x: 20, z: 90 }],
      groves: [
        { x: 10, z: 84, r: 5 },
        { x: 14, z: 30, r: 4 },
      ],
      outcrops: [{ x: 16, z: 46, r: 2 }],
      ruins: { count: 16, x0: 38, x1: 63 },
      tint: { hue: 0.004, sat: -0.06, light: 0 },
    }),
  },
  flats: {
    key: 'flats',
    name: 'Salt Flats',
    blurb: 'A dead-flat salt pan with nowhere to hide. Water, wood and stone lie out on the north and south edges.',
    spec: (seed, bases) => ({
      width: 128,
      height: 128,
      seed: seed + 505,
      mirror: true,
      duneScale: 0.25,
      rockiness: 0.8,
      wildTrees: 2,
      clearings: clearings(bases),
      oases: [
        { x: 30, z: 16, r: 3.5 },
        { x: 30, z: 112, r: 3.5 },
        { x: 64, z: 64, r: 3 },
      ],
      extraOases: 0,
      oilPatches: 0,
      oil: [
        { x: 46, z: 64 },
        { x: 50, z: 22 },
      ],
      groves: [
        { x: 10, z: 14, r: 5 },
        { x: 12, z: 114, r: 5 },
        { x: 44, z: 104, r: 3 },
      ],
      outcrops: [
        { x: 20, z: 24, r: 3 },
        { x: 20, z: 104, r: 3 },
        { x: 44, z: 40, r: 2 },
      ],
      ruins: { count: 3, x0: 40, x1: 60 },
      tint: { hue: 0.01, sat: -0.22, light: 0.1 },
    }),
  },
};

export const MAP_KEYS = Object.keys(MAPS) as ClassicKey[];

export function isCountryKey(k: string | null | undefined): k is CountryKey {
  return !!k && (COUNTRY_KEYS as string[]).includes(k);
}

export function isMapKey(k: string | null | undefined): k is MapKey {
  return !!k && ((MAP_KEYS as string[]).includes(k) || isCountryKey(k));
}

/** What a map is called, and what to expect of it. */
export function mapInfo(key: MapKey): { name: string; blurb: string } {
  return isCountryKey(key) ? COUNTRY[key] : MAPS[key];
}

export interface Ground {
  map: GameMap;
  bases: [{ x: number; z: number }, { x: number; z: number }];
}

/** The ground for a match between two bases, and where they go. */
export function layGround(key: MapKey, seed: number, size: MapSize): Ground {
  if (isCountryKey(key)) return layCountry(key, seed, size);
  const bases: Ground['bases'] = [
    { x: 28, z: 64 },
    { x: 100, z: 64 },
  ];
  return { map: generateDesertMap(MAPS[key].spec(seed, bases)), bases };
}

/** Hold the Line and Sandbox have ground of their own besides the big maps. */
export type GroundKey = MapKey | 'open';

export const OPEN_DESERT = { name: 'Open Desert', blurb: 'Oases, palm groves and open sand between you and them. Smaller, and quick to learn.' };

/** The ground for any battle that isn't a mission, and where the two sides go. */
export function groundFor(key: GroundKey, seed: number, size: MapSize): Ground {
  if (key !== 'open') return layGround(key, seed, size);
  const bases: Ground['bases'] = [
    { x: 28, z: 64 },
    { x: 100, z: 70 },
  ];
  const map = generateDesertMap({
    width: 128,
    height: 128,
    seed,
    clearings: [
      { ...bases[0], r: 15 },
      { ...bases[1], r: 10 },
    ],
    oases: [
      { x: 47, z: 38, r: 3.5 },
      { x: 64, z: 66, r: 4.5 },
      { x: 86, z: 96, r: 3 },
    ],
    extraOases: 2,
    oilPatches: 3,
    groves: [
      { x: 10, z: 86, r: 5 },
      { x: 44, z: 88, r: 4 },
      { x: 112, z: 50, r: 4 },
    ],
  });
  return { map, bases };
}
