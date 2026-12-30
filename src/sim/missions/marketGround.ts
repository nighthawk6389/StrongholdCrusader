import { home, scatter } from '../country';
import { Land, type Spot } from '../land';
import type { GameMap } from '../map';
import { plan } from './townHouses';

/**
 * The ground for Long Street: a market town with one road through it from the west to the east, houses to go into on
 * both sides of it, a lane behind each row, and narrow streets down to the south, where the trucks wait.
 */

const SIDE = 112;

/** Where the charges are buried: in front of the Bakery, and at the other end by the Saddler. */
export const CHARGES: readonly [Spot, Spot] = [{ x: 63, z: 54 }, { x: 34, z: 54 }];
export const START: Spot = { x: 49, z: 67 };
/** Where the trucks wait for you afterwards. */
export const PICKUP: Spot = { x: 48, z: 99 };
/** The road through the town. */
export const ROAD: readonly Spot[] = [{ x: 21, z: 54 }, { x: CHARGES[0].x, z: 54 }, { x: 78, z: 54 }, { x: 107, z: 54 }];
export const WEST_END: Spot = { x: 5, z: 54 };
/** Some of them get between you and the trucks first: where they come from, and where they stop. */
export const CUT_OFF: readonly [Spot, Spot] = [{ x: 84, z: 101 }, { x: 48, z: 88 }];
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
  L.flat(20, 28, 66, 66, 8);
  L.flat(40, 93, 16, 12, 5);
  L.road([{ x: -2, z: 54 }, { x: 10, z: 54 }, { x: 21, z: 53.8 }], 1.7);
  L.road([{ x: 83, z: 53.8 }, { x: 96, z: 54 }, { x: 114, z: 54 }], 1.7);
  L.road([{ x: 48, z: 92 }, { x: 48, z: 102 }, { x: 47, z: 114 }], 1.4);
  // Long Street, the lane behind each row of houses, the alleys across, and the market square.
  L.pave(20, 51, 64, 6);
  L.pave(20, 38, 64, 3);
  L.pave(20, 66, 64, 3);
  L.pave(41, 28, 2, 24);
  L.pave(54, 28, 2, 24);
  L.pave(43, 56, 2, 12);
  L.pave(55, 56, 2, 12);
  L.pave(66, 38, 3, 30);
  L.pave(69, 44, 14, 21);
  // Down to the trucks.
  L.pave(47, 69, 2, 25);
  L.pave(62, 69, 2, 24);
  L.pave(34, 69, 2, 24);
  L.pave(34, 80, 30, 2);
  L.pave(34, 91, 30, 2);

  // Houses to go into. The north side of Long Street, from the west to the east.
  L.hall('Saddler', 22, 45, plan('WORKSHOP'), [2, 4]);
  L.hall('Chemist', 33, 44, plan('SHOP'), [2, 3]);
  L.hall('Hotel', 43, 43, plan('SCHOOL'), [2, 4]);
  L.hall('Bakery', 56, 44, plan('TEAHOUSE'), [2, 3]);
  // The south side.
  L.hall('Smithy', 23, 57, plan('WORKSHOP', 2), [0, 4]);
  L.hall('Grocer', 34, 57, plan('SHOP'), [0, 3]);
  L.hall('Tea house', 45, 57, plan('TEAHOUSE', 2), [0, 3]);
  L.hall('Cobbler', 58, 57, plan('TOWNHOUSE'), [0, 3]);
  // Behind them.
  L.hall('Weaver', 30, 31, plan('SHOP'), [2, 3]);
  L.hall('Potter', 37, 70, plan('TOWNHOUSE'), [0, 3]);
  L.hall('Carpenter', 51, 70, plan('WORKSHOP', 2), [0, 4]);

  // Houses that are locked up.
  for (const [x, z, size, turn, floors] of [
    [22, 32, 2, 0, 1],
    [44, 32, 3, 0, 2],
    [58, 31, 2, 0, 1],
    [71, 37, 1, 0, 2],
    [77, 38, 0, 0, 1],
    [71, 67, 3, 0, 1],
    [78, 67, 1, 0, 2],
    [23, 70, 3, 0, 1],
    [66, 71, 1, 1, 1],
    [37, 83, 2, 0, 1],
    [51, 83, 3, 0, 1],
    [57, 83, 0, 0, 1],
    [66, 82, 2, 0, 1],
    [25, 82, 1, 0, 1],
    [37, 76, 0, 0, 1],
    [57, 94, 1, 0, 1],
  ]) {
    home(L, x, z, size, turn, floors, 0, 0);
  }
  L.shell(66, 30, 6, 5);

  // Market day never came: the stalls are still standing.
  L.piece('well', 75, 59, 0);
  for (const [x, z, turn] of [[71, 47, 0], [75, 46, 0], [79, 48, 1], [71, 61, 1], [79, 60, 0]]) L.piece('stall', x, z, turn);
  L.bit('crates', 73, 49);
  L.bit('barrels', 78, 57);
  L.bit('hay', 72, 58);

  // Things to get behind, at the side of the street, in the lanes and on the way out. (The road itself stays open.)
  for (const [kind, x, z, turn] of [['car', 45, 51, 0], ['pickup', 37, 56, 0], ['car', 30, 39, 0], ['car', 60, 39, 0], ['car', 39, 67, 0], ['car', 62, 74, 1], ['pickup', 48, 78, 1], ['bus', 41, 92, 0], ['car', 35, 87, 1]] as const) L.piece(kind, x, z, turn, 0, true);
  for (const [x, z] of [[31, 51], [54, 51], [57, 56], [32, 56], [42, 41], [55, 40], [50, 38], [35, 40], [58, 68], [46, 66], [30, 67], [68, 60], [67, 47], [47, 84], [49, 89], [55, 81], [42, 80], [63, 87], [35, 78], [52, 91]]) L.bit(L.pick(['crates', 'barrels', 'stack', 'crates']), x, z);
  // Yard walls between the houses, with gaps.
  L.line('mud', 31, 41, 40, 41, 0.3);
  L.line('mud', 57, 42, 64, 42, 0.3);
  L.line('mud', 36, 65, 42, 65, 0.3);
  L.line('mud', 58, 65, 64, 65, 0.25);
  L.line('mud', 45, 70, 45, 78, 0.25);
  L.line('mud', 50, 82, 50, 89, 0.3);
  L.line('mud', 60, 70, 60, 79, 0.3);
  L.line('mud', 36, 82, 36, 90, 0.3);
  L.line('broken', 40, 94, 44, 94, 0.2);
  L.line('broken', 52, 95, 55, 95, 0.2);
  for (const [x, z] of [[70, 55], [82, 46], [82, 62], [46, 73], [59, 76], [33, 42], [27, 42], [41, 88], [66, 78]]) L.tree(x, z, 0);
  for (const [x, z] of [[37, 98], [60, 101], [88, 48], [90, 60], [14, 47], [15, 62]]) L.piece('crag', x, z, 0);
  L.grove(70, 98, 7, 1, 0.35);

  // (Nothing grows in the streets.)
  L.bare(51, 58, 33);
  scatter(L, { brush: 0.35, rocks: 0.45, trees: 0.4 });
  L.finish(START, [...ROAD, WEST_END, PICKUP, ...ENTRIES, ...CUT_OFF]);
  L.map.tint = { hue: 0.004, sat: 0.03, light: 0.012 };
  return L.map;
}
