import { field, home, scatter } from '../country';
import { Land, type Spot } from '../land';
import type { GameMap } from '../map';

/**
 * The ground for The Long Shot: a floodlit camp in a valley, an empty village on the rise to the west of it, fields
 * and a ditch to the south, a dry river bed under a bluff to the north, and a road through the middle.
 */

const SIDE = 160;

export const CAMP: Spot = { x: 106, z: 78 };
/** Where the two of them lie up, and the truck track they go home by. */
export const LIE_UP: Spot = { x: 49, z: 86 };
export const PICKUP: Spot = { x: 15, z: 108 };
/** Where the road leaves the map. */
export const AWAY: Spot = { x: 156, z: 78 };
/** The guns behind the camp. */
export const GUNS: readonly Spot[] = [
  { x: 128, z: 70 },
  { x: 128, z: 88 },
];

/** Places to shoot from: the best roof in the village, the hut on the bluff, the water tank in the fields. */
export const PERCHES: readonly (Spot & { key: 'roof' | 'bluff' | 'tank'; name: string })[] = [
  { key: 'roof', name: 'Tall house', x: 78, z: 75 },
  { key: 'bluff', name: 'Hut on the bluff', x: 90.5, z: 51.5 },
  { key: 'tank', name: 'Water tank', x: 92, z: 104 },
];

export function layLongshot(seed: number): GameMap {
  const L = new Land(SIDE, SIDE, seed);
  L.roll(1.5, 62, 0.35);
  // The village stands a little higher than the camp, and there are hills to the south-west to walk round.
  L.hill(74, 76, 19, 1.3);
  L.hill(38, 110, 15, 2.4);
  L.hill(30, 66, 13, 1.8);
  L.hill(140, 112, 16, 2.6);
  L.hill(142, 44, 15, 2.8);
  const bluff = PERCHES[1];
  L.mesa(bluff.x - 2, bluff.z - 1.5, 10, 7.5, 0.3, 3.4);
  L.wayUp(bluff.x - 2, bluff.z - 1.5, 8.5, Math.PI * 1.12);
  // The dry river bed: from the west, between the bluff and the village, and round behind the camp.
  L.channel([{ x: -2, z: 70 }, { x: 20, z: 74 }, { x: 40, z: 70 }, { x: 58, z: 63 }, { x: 74, z: 62 }, { x: 90, z: 64 }, { x: 104, z: 60 }, { x: 118, z: 61 }, { x: 132, z: 57 }, { x: 146, z: 60 }, { x: 162, z: 55 }], 2.6, 1.5);
  // The ditch that waters the fields.
  L.channel([{ x: 50, z: 95 }, { x: 64, z: 98 }, { x: 80, z: 98 }, { x: 96, z: 97 }, { x: 110, z: 99 }, { x: 122, z: 98 }, { x: 134, z: 101 }], 1.2, 1.05);
  L.base(CAMP, 13);
  for (const g of GUNS) L.disc(g.x, g.z, 3, 3);

  L.road([{ x: -2, z: 92 }, { x: 16, z: 91 }, { x: 34, z: 82 }, { x: 52, z: 79 }, { x: 68, z: 80 }, { x: 84, z: 79 }, { x: 97, z: 78 }], 1.5);
  L.road([{ x: 116, z: 79 }, { x: 128, z: 79 }, { x: 142, z: 77 }, { x: 162, z: 78 }], 1.5);
  L.road([{ x: -2, z: 113 }, { x: PICKUP.x, z: PICKUP.z }, { x: 24, z: 99 }, { x: 30, z: 85 }], 1.1);

  village(L);
  // Up on the bluff: a shepherd's hut, its steps on the side away from the camp.
  L.house(89, 50, 0, 0, 1, { x: 89, z: 51, dx: -1, dz: 0 });
  L.piece('bigcrag', 82, 47, 1);
  for (const [x, z] of [[85, 53], [93, 47], [86, 45]]) L.piece('crag', x, z, 0);
  farmland(L);

  // Behind the camp: cover between the ditch and the telephone box, and banks of earth round the guns.
  for (const g of GUNS) {
    L.berm(g.x, g.z, 4.6, -2, 2, 0.8);
    L.keep(g.x, g.z, 4);
    L.bit('stack', g.x - 4, g.z + 2);
    L.bit('stack', g.x - 4, g.z - 2);
  }
  for (const [x, z] of [[123, 94], [122, 84], [125, 65]]) L.piece('crag', x, z, 1);
  L.line('broken', 119, 95, 124, 95, 0.25);
  L.line('barrier', 122, 75, 122, 77);
  L.line('barrier', 122, 81, 122, 83);
  L.piece('truck', 121, 68, 1);
  L.piece('container', 124, 74, 1);
  thicket(L, 121, 66, 4.5, 0.8);
  thicket(L, 125, 97, 5, 0.75);
  thicket(L, 124, 90, 4, 0.6);

  // Bags either side of the west gate.
  for (const z of [73, 74, 75, 82, 83, 84]) L.block('bags', 94, z);
  // Where the truck waits: palms, and an old wall to sit behind.
  L.grove(PICKUP.x + 1, PICKUP.z - 5, 6, 0, 0.35);
  L.line('mud', 18, 111, 24, 111, 0.15);

  // Low ground is overgrown: that's the way round.
  for (let z = 4; z < SIDE - 4; z++) {
    for (let x = 4; x < SIDE - 4; x++) {
      const low = L.at(x + 0.5, z + 0.5) - (L.at(x, z + 5) + L.at(x + 1, z - 4) + L.at(x + 5, z) + L.at(x - 4, z)) / 4;
      if (low < -0.3 && L.isFree(x, z) && L.chance(0.5)) L.grass(x, z);
    }
  }
  // The last stretch from the south: long grass along the back of the camp, with gaps to cross between.
  for (const [x, z, r] of [[124, 91.5, 2.6], [124.5, 84, 2.4], [124, 77.5, 2.4], [122.5, 72, 1.9]]) thicket(L, x, z, r, 0.85);
  scatter(L, { brush: 0.55, rocks: 0.45, trees: 0.5 });
  L.finish(LIE_UP, [CAMP, PICKUP, { x: AWAY.x - 3, z: AWAY.z }, ...GUNS, { x: 118, z: 71 }]);
  L.map.tint = { hue: 0.004, sat: -0.04, light: 0 };
  return L.map;
}

/** Houses along both sides of the road, walls between them, and a square with what the market left behind. */
function village(L: Land): void {
  // The tall one at the east end: its steps are round the back.
  L.house(76, 73, 3, 0, 2, { x: 76, z: 74, dx: -1, dz: 0 });
  for (const [x, z, size, turn, floors] of [
    [56, 72, 1, 0, 1],
    [64, 71, 2, 0, 1],
    [57, 84, 3, 0, 1],
    [66, 85, 2, 0, 2],
    [74, 84, 1, 0, 1],
    [81, 84, 0, 0, 1],
    [70, 67, 0, 0, 1],
    [62, 91, 1, 0, 1],
  ]) {
    home(L, x, z, size, turn, floors, 1, 1);
  }
  L.shell(43, 79, 7, 6);
  L.shell(82, 66, 7, 5);
  L.piece('well', 71, 76, 0);
  for (const [x, z] of [[62, 76], [66, 76], [63, 83]]) L.piece('stall', x, z, 0);
  L.piece('car', 60, 82, 0);
  L.piece('pickup', 72, 82, 1);
  L.piece('car', 87, 82, 0);
  L.line('mud', 54, 70, 54, 76, 0.1);
  L.line('mud', 54, 70, 62, 70, 0.1);
  L.line('mud', 73, 90, 86, 90, 0.15);
  L.line('mud', 86, 85, 86, 89, 0.15);
  L.line('tall', 81, 72, 81, 74);
  L.line('mud', 88, 73, 88, 76, 0.1);
  L.line('broken', 89, 82, 89, 87, 0.2);
  for (const [x, z] of [[69, 74], [83, 76], [79, 82], [65, 89], [60, 87]]) L.bit(L.pick(['crates', 'barrels', 'crates', 'hay']), x, z);
  for (const [x, z] of [[68, 72], [73, 71], [55, 78], [80, 88], [71, 88], [52, 88], [47, 88]]) L.tree(x, z, 0);
}

/** Strips of crops on both sides of the ditch, a farmhouse and the water tank. */
function farmland(L: Land): void {
  L.tank(90, 102);
  home(L, 74, 106, 2, 0, 1, 1, 1);
  field(L, 56, 101, 14, 8, 'crop', false);
  field(L, 72, 91, 13, 5, 'crop', false);
  field(L, 87, 90, 11, 5, 'crop', false);
  field(L, 80, 101, 8, 11, 'orchard', true);
  field(L, 96, 101, 13, 9, 'crop', false);
  field(L, 100, 93, 12, 3, 'crop', false);
  field(L, 111, 101, 12, 9, 'crop', false);
  field(L, 96, 112, 14, 7, 'cut', true);
  L.line('mud', 71, 100, 79, 100, 0.2);
  L.line('mud', 95, 100, 95, 110, 0.2);
  L.line('mud', 110, 101, 110, 110, 0.25);
  L.piece('pickup', 72, 111, 0);
}

function thicket(L: Land, x: number, z: number, r: number, thick: number): void {
  for (let tz = Math.floor(z - r); tz <= z + r; tz++) for (let tx = Math.floor(x - r); tx <= x + r; tx++) if (Math.hypot(tx + 0.5 - x, tz + 0.5 - z) < r && L.isFree(tx, tz) && L.chance(thick)) L.grass(tx, tz);
}
