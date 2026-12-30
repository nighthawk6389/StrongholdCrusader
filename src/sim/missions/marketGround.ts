import { home, scatter } from '../country';
import { Land, type Spot } from '../land';
import type { GameMap } from '../map';
import { plan } from './townHouses';

/**
 * The ground for Long Street: a market town with one road through it from the west to the east, houses to go into on
 * both sides of it, a lane behind each row, and narrow streets down to the south, where the trucks wait.
 */

const SIDE = 112;

/** Where the charges are buried: in front of the Bakery, and at the other end by the Garage. */
export const CHARGES: readonly [Spot, Spot] = [{ x: 63, z: 54 }, { x: 34, z: 54 }];
export const START: Spot = { x: 53, z: 73 };
/** Where the trucks wait for you afterwards. */
export const PICKUP: Spot = { x: 50, z: 101 };
/** The road through the town. */
export const ROAD: readonly Spot[] = [{ x: 21, z: 54 }, { x: CHARGES[0].x, z: 54 }, { x: 80, z: 54 }, { x: 107, z: 54 }];
export const WEST_END: Spot = { x: 5, z: 54 };
/** Some of them get between you and the trucks first: where they come from, and where they stop. */
export const CUT_OFF: readonly [Spot, Spot] = [{ x: 86, z: 103 }, { x: 50, z: 91 }];
/** Where more of them turn up once it has started, the soonest first. */
export const ENTRIES: readonly (Spot & { name: string })[] = [
  { x: 48, z: 9, name: 'from the north' },
  { x: 104, z: 54, name: 'from the east' },
  { x: 6, z: 54, name: 'from the west' },
  { x: 5, z: 83, name: 'round the south-west' },
];

export function layMarket(seed: number): GameMap {
  const L = new Land(SIDE, SIDE, seed);
  L.roll(1.1, 58, 0.25);
  L.hill(10, 24, 14, 2.6);
  L.hill(100, 18, 15, 2.8);
  L.hill(98, 88, 15, 2.4);
  L.hill(74, 5, 12, 2);
  // The town stands on level ground, more or less.
  L.flat(18, 20, 72, 74, 8);
  L.flat(40, 95, 20, 12, 5);
  L.road([{ x: -2, z: 54 }, { x: 10, z: 54 }, { x: 19, z: 53.8 }], 1.7);
  L.road([{ x: 89, z: 53.8 }, { x: 98, z: 54 }, { x: 114, z: 54 }], 1.7);
  L.road([{ x: 50, z: 94 }, { x: 50, z: 104 }, { x: 48, z: 114 }], 1.4);
  // Long Street, the lane behind each row of houses, the alleys across, and the market square.
  L.pave(18, 51, 72, 6);
  L.pave(18, 36, 72, 3);
  L.pave(18, 71, 72, 4);
  L.pave(37, 20, 3, 32);
  L.pave(59, 20, 3, 32);
  L.pave(35, 57, 3, 16);
  L.pave(52, 57, 3, 16);
  L.pave(66, 57, 3, 16);
  L.pave(75, 38, 14, 14);
  L.pave(69, 57, 20, 15);
  // Down to the trucks.
  L.pave(49, 74, 4, 22);
  L.pave(32, 74, 2, 20);
  L.pave(72, 74, 2, 20);
  L.pave(32, 90, 42, 2);

  // Houses to go into. The north side of Long Street, from the west to the east, their front rooms on the road.
  L.hall('Garage', 22, 40, plan('WORKSHOP'), [3, 3]);
  L.hall('Hotel', 40, 40, plan('HOTEL'), [2, 5]);
  L.hall('Bakery', 62, 39, plan('SHOP'), [2, 4]);
  // The south side.
  L.hall('Smithy', 20, 57, plan('WORKSHOP', 2), [0, 4]);
  L.hall('Tea house', 38, 57, plan('TEAHOUSE'), [0, 6]);
  L.hall('Cobbler', 55, 57, plan('TOWNHOUSE'), [0, 2]);
  // Behind them.
  L.hall('Doctor', 22, 24, plan('CLINIC'), [1, 4]);
  L.hall('Flats', 40, 23, plan('FLATS'), [0, 4]);
  L.hall('Potter', 35, 76, plan('TOWNHOUSE', 2), [1, 4]);
  L.hall('Weaver', 55, 76, plan('SHOP', 2), [3, 5]);

  // Houses that are locked up.
  for (const [x, z, size, turn, floors] of [
    [63, 25, 3, 0, 1],
    [71, 25, 1, 0, 2],
    [76, 32, 0, 0, 1],
    [82, 41, 1, 1, 2],
    [84, 27, 2, 0, 1],
    [83, 64, 2, 1, 1],
    [84, 75, 1, 0, 1],
    [76, 76, 3, 0, 2],
    [20, 76, 3, 0, 1],
    [23, 83, 1, 0, 2],
    [36, 93, 2, 0, 1],
    [57, 93, 3, 0, 1],
    [66, 93, 1, 0, 1],
    [77, 85, 2, 0, 1],
  ]) {
    home(L, x, z, size, turn, floors, 0, 0);
  }
  L.shell(68, 30, 6, 5);

  // Market day never came: the stalls are still standing.
  L.piece('well', 76, 63, 0);
  for (const [x, z, turn] of [[78, 42, 0], [79, 47, 0], [72, 60, 0], [80, 60, 1], [72, 67, 1], [79, 68, 0]]) L.piece('stall', x, z, turn);
  L.bit('crates', 77, 45);
  L.bit('barrels', 75, 67);
  L.bit('hay', 73, 63);

  // Things to get behind, at the side of the street, in the lanes and on the way out. (The road itself stays open.)
  for (const [kind, x, z, turn] of [['car', 50, 51, 0], ['pickup', 42, 56, 0], ['car', 29, 37, 0], ['car', 65, 37, 0], ['car', 43, 72, 0], ['car', 70, 73, 0], ['pickup', 50, 84, 1], ['bus', 42, 91, 0], ['car', 33, 84, 1], ['car', 60, 30, 1]] as const) L.piece(kind, x, z, turn, 0, true);
  for (const [x, z] of [[30, 51], [57, 51], [59, 56], [30, 56], [38, 44], [60, 43], [47, 37], [35, 36], [62, 74], [47, 74], [31, 72], [67, 62], [36, 63], [53, 62], [76, 50], [49, 79], [52, 88], [61, 91], [38, 90], [73, 86], [33, 78], [54, 95], [46, 96]]) L.bit(L.pick(['crates', 'barrels', 'stack', 'crates']), x, z);
  // Yard walls between the houses, with gaps.
  L.line('mud', 21, 38, 36, 38, 0.35);
  L.line('mud', 62, 36, 74, 36, 0.35);
  L.line('mud', 20, 70, 34, 70, 0.3);
  L.line('mud', 56, 70, 65, 70, 0.3);
  L.line('mud', 48, 76, 48, 88, 0.3);
  L.line('mud', 34, 89, 46, 89, 0.35);
  L.line('broken', 42, 97, 46, 97, 0.2);
  L.line('broken', 54, 98, 58, 98, 0.2);
  for (const [x, z] of [[76, 55], [87, 47], [87, 60], [38, 31], [60, 26], [36, 67], [66, 68], [46, 86], [70, 83], [34, 33]]) L.tree(x, z, 0);
  for (const [x, z] of [[38, 101], [63, 102], [94, 47], [95, 61], [12, 47], [13, 62]]) L.piece('crag', x, z, 0);
  L.grove(73, 101, 7, 1, 0.35);

  // (Nothing grows in the streets.)
  L.bare(53, 58, 36);
  scatter(L, { brush: 0.35, rocks: 0.45, trees: 0.4 });
  L.finish(START, [...ROAD, WEST_END, PICKUP, ...ENTRIES, ...CUT_OFF]);
  L.map.tint = { hue: 0.004, sat: 0.03, light: 0.012 };
  return L.map;
}
