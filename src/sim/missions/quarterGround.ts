import { home, scatter } from '../country';
import { Land, type Spot } from '../land';
import type { GameMap } from '../map';
import { plan } from './townHouses';

/**
 * The ground for House to House: an old quarter of narrow streets, with a dozen houses to go into, the open
 * ground to the east of it, and the fort beyond that.
 */

const SIDE = 112;

export const FORT: Spot = { x: 102, z: 56 };
export const START: Spot = { x: 83, z: 56 };
/** Where they mean to get at the fort's wall, and by what way: straight across, or a long way round either side of it. */
export const WAYS_IN: readonly (Spot & { name: string; by: readonly Spot[] })[] = [
  { x: 93, z: 52, name: 'straight at the gate', by: [{ x: 81, z: 52 }] },
  { x: 95, z: 46.5, name: 'from the north', by: [{ x: 82, z: 42 }] },
  { x: 95, z: 65.5, name: 'from the south', by: [{ x: 82, z: 69 }] },
  { x: 103, z: 46.5, name: 'a long way round in the north', by: [{ x: 80, z: 27 }, { x: 94, z: 31 }] },
  { x: 103, z: 65.5, name: 'a long way round in the south', by: [{ x: 80, z: 87 }, { x: 94, z: 82 }] },
];

export function layQuarter(seed: number): GameMap {
  const L = new Land(SIDE, SIDE, seed);
  L.roll(1.1, 60, 0.25);
  L.hill(12, 22, 14, 2.4);
  L.hill(14, 92, 15, 2.6);
  L.hill(60, 8, 14, 2);
  L.hill(66, 104, 14, 2.2);
  // The town stands on level ground, more or less.
  L.flat(24, 26, 56, 60, 8);
  L.base(FORT, 9);
  L.road([{ x: -2, z: 57 }, { x: 12, z: 57 }, { x: 25, z: 56.5 }], 1.5);
  L.road([{ x: 79, z: 56.5 }, { x: 86, z: 56.5 }, { x: 93, z: 56.5 }], 1.5);
  // Streets: a main one from end to end, two behind it, and three across.
  L.pave(24, 55, 56, 3);
  L.pave(24, 41, 56, 2);
  L.pave(24, 70, 56, 2);
  L.pave(38, 28, 2, 57);
  L.pave(53, 28, 3, 57);
  L.pave(68, 28, 2, 57);

  // Houses to go into, from the west to the east.
  L.hall('Dyer', 28, 34, plan('WORKSHOP'), [2, 4]);
  L.hall('Tinsmith', 29, 48, plan('SHOP'), [3, 2]);
  L.hall('School', 41, 33, plan('SCHOOL'), [2, 4]);
  L.hall('Tea house', 42, 48, plan('TEAHOUSE'), [2, 3]);
  L.hall('Doctor', 43, 72, plan('COTTAGE'), [0, 4]);
  L.hall('Carpenter', 58, 35, plan('COTTAGE', 2), [2, 2]);
  L.hall('Tailor', 57, 47, plan('SHOP', 0), [2, 3]);
  L.hall('Bakery', 58, 58, plan('SHOP', 2), [0, 4]);
  L.hall('Post office', 56, 72, plan('SCHOOL', 2), [0, 6]);
  L.hall('Corner shop', 71, 47, plan('SHOP', 1), [2, 3]);
  L.hall('Garage', 70, 59, plan('WORKSHOP', 2), [0, 6]);
  L.hall('Weaver', 71, 73, plan('TEAHOUSE', 1), [0, 3]);

  // Houses that are locked up.
  for (const [x, z, size, turn, floors] of [
    [28, 60, 4, 0, 2],
    [33, 65, 0, 0, 1],
    [27, 73, 2, 0, 1],
    [34, 77, 3, 0, 1],
    [27, 28, 1, 0, 1],
    [33, 28, 3, 0, 2],
    [71, 33, 1, 1, 1],
    [74, 37, 1, 0, 2],
    [66, 30, 0, 0, 1],
    [58, 29, 2, 0, 1],
    [51, 78, 0, 0, 1],
    [40, 79, 3, 0, 2],
    [47, 29, 1, 0, 1],
    [64, 64, 1, 0, 1],
  ]) {
    home(L, x, z, size, turn, floors, 0, 0);
  }
  L.shell(28, 79, 6, 6);

  // The market square: stalls, a well, and nowhere much to hide.
  L.piece('well', 46, 63, 0);
  for (const [x, z, turn] of [[42, 60, 0], [46, 59, 0], [50, 61, 1], [42, 66, 1], [48, 67, 0]]) L.piece('stall', x, z, turn);
  L.bit('crates', 44, 60);
  L.bit('barrels', 49, 65);
  L.bit('hay', 41, 63);

  // Things in the streets to get behind.
  for (const [kind, x, z, turn] of [['car', 35, 55, 0], ['pickup', 47, 57, 0], ['car', 60, 55, 0], ['bus', 72, 56, 0], ['car', 38, 45, 1], ['pickup', 55, 64, 1], ['car', 54, 37, 1], ['car', 68, 66, 1], ['truck', 69, 42, 1], ['car', 53, 81, 1]] as const) L.piece(kind, x, z, turn, 0, true);
  for (const [x, z] of [[40, 56], [52, 54], [56, 57], [66, 54], [67, 58], [78, 54], [55, 43], [41, 43], [66, 41], [39, 69], [57, 70], [66, 71], [70, 57], [77, 58]]) L.bit(L.pick(['crates', 'barrels', 'stack', 'crates']), x, z);
  // Yard walls between the houses, with gaps.
  L.line('mud', 28, 45, 37, 45, 0.25);
  L.line('tall', 40, 46, 44, 46, 0.1);
  L.line('mud', 56, 43, 66, 43, 0.3);
  L.line('mud', 65, 48, 65, 53, 0.2);
  L.line('mud', 41, 69, 41, 77, 0.2);
  L.line('mud', 56, 67, 66, 67, 0.3);
  L.line('tall', 65, 59, 65, 62);
  L.line('mud', 79, 32, 79, 40, 0.2);
  L.line('mud', 80, 72, 80, 83, 0.2);
  L.line('mud', 70, 44, 78, 44, 0.3);
  L.line('mud', 27, 70, 27, 84, 0.3);
  for (const [x, z] of [[41, 45], [64, 45], [66, 74], [79, 57], [36, 72], [63, 41], [47, 84], [79, 46]]) L.tree(x, z, 0);

  // Between the town and the fort: low walls, a few rocks and thin grass. Not much, and that's the point.
  for (const [x, z] of [[85, 46], [87, 66], [84, 72]]) L.piece('crag', x, z, 0);
  L.line('broken', 84, 49, 84, 53, 0.2);
  L.line('broken', 85, 61, 85, 65, 0.2);
  L.line('barrier', 88, 54, 88, 54);
  L.line('barrier', 88, 59, 88, 59);
  // A way round behind the town in the north, along an old ditch, and one through the scrub in the south.
  L.channel([{ x: 66, z: 24 }, { x: 80, z: 27 }, { x: 94, z: 31 }, { x: 101, z: 40 }], 1.3, 0.9);
  L.grove(88, 84, 6, 1, 0.3);
  L.piece('hulk', 86, 40, 0);
  L.piece('car', 88, 76, 0);
  // (Nothing grows in the streets.)
  L.bare(52, 56, 31);
  scatter(L, { brush: 0.35, rocks: 0.45, trees: 0.4 });
  L.finish(START, [FORT, { x: 6, z: 57 }, ...WAYS_IN, ...WAYS_IN.flatMap((w) => w.by)]);
  L.map.tint = { hue: -0.006, sat: -0.02, light: -0.01 };
  return L.map;
}
