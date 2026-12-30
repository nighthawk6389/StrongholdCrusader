import { home, scatter } from '../country';
import { Land, type Spot } from '../land';
import type { GameMap } from '../map';
import { plan } from './townHouses';

/**
 * The ground for House to House: an old quarter of narrow streets with ten big houses to go into, the open ground to
 * the east of it, and the fort beyond that.
 */

const WIDE = 132;
const DEEP = 118;

export const FORT: Spot = { x: 118, z: 58 };
export const START: Spot = { x: 96, z: 58 };
/** Where they mean to get at the fort's wall, and by what way: straight across, or a long way round either side of it. */
export const WAYS_IN: readonly (Spot & { name: string; by: readonly Spot[] })[] = [
  { x: 109, z: 54, name: 'straight at the gate', by: [{ x: 90, z: 54 }] },
  { x: 111, z: 48.5, name: 'from the north', by: [{ x: 92, z: 44 }] },
  { x: 111, z: 67.5, name: 'from the south', by: [{ x: 92, z: 71 }] },
  { x: 119, z: 48.5, name: 'a long way round in the north', by: [{ x: 90, z: 24 }, { x: 108, z: 31 }] },
  { x: 119, z: 67.5, name: 'a long way round in the south', by: [{ x: 90, z: 95 }, { x: 108, z: 86 }] },
];

export function layQuarter(seed: number): GameMap {
  const L = new Land(WIDE, DEEP, seed);
  L.roll(1.1, 60, 0.25);
  L.hill(11, 22, 14, 2.4);
  L.hill(12, 98, 15, 2.6);
  L.hill(64, 7, 14, 2);
  L.hill(74, 111, 14, 2.2);
  // The town stands on level ground, more or less.
  L.flat(22, 24, 66, 70, 8);
  L.base(FORT, 9);
  L.road([{ x: -2, z: 58.5 }, { x: 10, z: 58.5 }, { x: 23, z: 58.5 }], 1.6);
  L.road([{ x: 86, z: 58.5 }, { x: 98, z: 58.5 }, { x: 109, z: 58.5 }], 1.6);
  // Streets: a main one from end to end, a lane behind either row, and two across.
  L.pave(22, 57, 66, 3);
  L.pave(22, 40, 66, 2);
  L.pave(22, 75, 46, 2);
  L.pave(43, 24, 3, 70);
  L.pave(65, 24, 3, 70);

  // Houses to go into, from the north-west to the south-east.
  L.hall('Guest house', 24, 28, plan('HOTEL'));
  L.hall('School', 47, 27, plan('SCHOOL'));
  L.hall('Corner shop', 69, 27, plan('SHOP'), [2, 7]);
  L.hall('Tailor', 25, 44, plan('TOWNHOUSE'));
  L.hall('Merchant', 47, 43, plan('VILLA'));
  L.hall('Post office', 69, 45, plan('POST'), [2, 7]);
  L.hall('Garage', 26, 61, plan('WORKSHOP'), [0, 7]);
  L.hall('Flats', 69, 61, plan('FLATS', 1));
  L.hall('Doctor', 27, 79, plan('CLINIC'), [2, 4]);
  L.hall('Tea house', 48, 78, plan('TEAHOUSE'));

  // Houses that are locked up.
  for (const [x, z, size, turn, floors] of [
    [38, 44, 0, 0, 2],
    [38, 50, 1, 1, 1],
    [84, 29, 0, 0, 1],
    [83, 35, 1, 0, 2],
    [83, 62, 0, 0, 1],
    [82, 68, 1, 1, 2],
    [83, 76, 0, 0, 1],
    [70, 84, 4, 0, 1],
    [78, 83, 3, 0, 2],
    [24, 92, 1, 0, 1],
  ]) {
    home(L, x, z, size, turn, floors, 0, 0);
  }
  L.shell(33, 92, 7, 6);

  // The market square: stalls, a well, and nowhere much to hide.
  L.piece('well', 55, 67, 0);
  for (const [x, z, turn] of [[48, 63, 0], [54, 62, 0], [60, 64, 1], [48, 70, 1], [57, 72, 0]]) L.piece('stall', x, z, turn);
  L.bit('crates', 51, 63);
  L.bit('barrels', 59, 69);
  L.bit('hay', 47, 67);
  L.bit('stack', 52, 72);

  // Things in the streets to get behind.
  for (const [kind, x, z, turn] of [['car', 33, 57, 0], ['pickup', 50, 59, 0], ['car', 61, 57, 0], ['bus', 74, 59, 0], ['car', 43, 47, 1], ['pickup', 65, 65, 1], ['car', 45, 33, 1], ['car', 67, 77, 1], ['truck', 67, 33, 1], ['car', 43, 86, 1], ['car', 56, 41, 0], ['pickup', 30, 75, 0]] as const) L.piece(kind, x, z, turn, 0, true);
  for (const [x, z] of [[40, 59], [46, 57], [58, 59], [66, 57], [69, 59], [82, 57], [44, 43], [66, 42], [44, 65], [66, 71], [44, 76], [62, 76], [85, 60], [36, 41], [74, 41], [43, 71], [67, 88], [45, 80], [24, 58]]) L.bit(L.pick(['crates', 'barrels', 'stack', 'crates']), x, z);
  // Yard walls between the houses, with gaps.
  L.line('mud', 37, 43, 42, 43, 0.2);
  L.line('mud', 38, 55, 42, 55, 0.3);
  L.line('tall', 23, 42, 23, 56, 0.25);
  L.line('mud', 82, 27, 82, 38, 0.3);
  L.line('mud', 69, 42, 84, 42, 0.35);
  L.line('mud', 82, 61, 82, 80, 0.35);
  L.line('tall', 47, 75, 64, 75, 0.3);
  L.line('mud', 46, 78, 46, 91, 0.3);
  L.line('mud', 63, 78, 63, 91, 0.3);
  L.line('mud', 24, 77, 41, 77, 0.35);
  L.line('mud', 42, 61, 42, 73, 0.3);
  L.line('mud', 69, 82, 82, 82, 0.3);
  L.line('mud', 24, 26, 42, 26, 0.35);
  for (const [x, z] of [[37, 47], [41, 53], [84, 40], [81, 65], [84, 72], [47, 73], [63, 62], [42, 90], [23, 75], [64, 84]]) L.tree(x, z, 0);

  // Between the town and the fort: low walls, a few rocks and thin grass. Not much, and that's the point.
  for (const [x, z] of [[98, 47], [100, 68], [97, 75]]) L.piece('crag', x, z, 0);
  L.line('broken', 97, 50, 97, 54, 0.2);
  L.line('broken', 98, 63, 98, 67, 0.2);
  L.line('barrier', 103, 55, 103, 55);
  L.line('barrier', 103, 61, 103, 61);
  // A way round behind the town in the north, along an old ditch, and one through the scrub in the south.
  L.channel([{ x: 76, z: 21 }, { x: 90, z: 24 }, { x: 108, z: 31 }, { x: 116, z: 41 }], 1.3, 0.9);
  L.grove(102, 88, 6, 1, 0.3);
  L.piece('hulk', 100, 40, 0);
  L.piece('car', 102, 79, 0);
  // (Nothing grows in the streets.)
  L.bare(54, 58, 36);
  scatter(L, { brush: 0.35, rocks: 0.45, trees: 0.4 });
  L.finish(START, [FORT, { x: 6, z: 58 }, ...WAYS_IN, ...WAYS_IN.flatMap((w) => w.by)]);
  L.map.tint = { hue: -0.006, sat: -0.02, light: -0.01 };
  return L.map;
}
