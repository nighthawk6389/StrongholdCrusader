import { field, home, scatter } from '../country';
import { Land, type Spot } from '../land';
import { Tile, type GameMap } from '../map';

/**
 * The ground for the first chapter: Old Sarge's fort on the only road west, and the place where your camp goes up the
 * morning after. The same ground both times, by night on foot and by day from above. North of the road a dry river bed
 * runs from the hills to the back of the fort; south of it a ditch, a farm and orchards; half-way a village nobody
 * lives in any more.
 */

const SIDE = 176;

export const FORT: Spot = { x: 128, z: 86 };
export const CAMP: Spot = { x: 38, z: 90 };
/** Half the side of the fort's walls (what the computer commander expects). */
export const RING = 11;
/** Where the two of them are dropped off, and where they're fetched: the bend in the river bed. */
export const LIE_UP: Spot = { x: 88, z: 52 };

/** Where two people can hide within reach of the fort, and what each place is good for. */
export interface Hide extends Spot {
  name: string;
  where: string;
  good: string;
  say: string;
}
export const SPOTS: readonly Hide[] = [
  {
    ...LIE_UP,
    name: 'The river bed',
    where: 'in the river bed',
    good: 'A long way out and well hidden. It comes out on the north side of the fort, by the stores.',
    say: 'The river bed it is. It takes you all the way to the north side of the fort, and the stores are just behind that wall.',
  },
  {
    x: 95.5,
    z: 75.5,
    name: 'The ruined house',
    where: 'in the ruined house',
    good: 'The nearest of the three, right in front of the west gate. The gunners on the towers look this way.',
    say: 'The ruined house. That is close, and right in front of their west gate. Mind the gunners on the towers.',
  },
  {
    x: 96.5,
    z: 108.5,
    name: 'The farm',
    where: 'by the farm',
    good: 'Fields and orchards almost as far as the south wall, and the generator is right behind it.',
    say: 'The farm. There is something growing almost as far as the south wall, and their generator is right behind it.',
  },
];

export function layFortroad(seed: number): GameMap {
  const L = new Land(SIDE, SIDE, seed);
  L.roll(1.7, 64, 0.4);
  L.hill(66, 34, 18, 2.8);
  L.hill(152, 46, 16, 2.6);
  L.hill(82, 120, 15, 2.2);
  L.hill(158, 128, 15, 2.4);
  L.hill(22, 140, 17, 2.6);
  // The river bed: behind the hills, past the village, and close along the north side of the fort.
  L.channel([{ x: -2, z: 44 }, { x: 22, z: 50 }, { x: 46, z: 56 }, { x: 68, z: 55 }, { x: 88, z: 52 }, { x: 104, z: 58 }, { x: 118, z: 65 }, { x: 134, z: 66 }, { x: 150, z: 62 }, { x: 178, z: 66 }], 2.7, 1.5);
  // The ditch that waters the orchards, south of the fort.
  L.channel([{ x: 78, z: 104 }, { x: 94, z: 107 }, { x: 110, z: 106 }, { x: 126, z: 108 }, { x: 142, z: 106 }, { x: 156, z: 109 }], 1.3, 1.05);
  L.base(CAMP, 17);
  L.base(FORT, 16);

  living(L);
  L.road([{ x: -2, z: 92 }, { x: 10, z: 92 }, { x: 22, z: 91 }], 1.7);
  L.road([{ x: 54, z: 90 }, { x: 66, z: 87 }, { x: 82, z: 84 }, { x: 98, z: 84 }, { x: 114, z: 86 }], 1.7);
  L.road([{ x: 143, z: 86 }, { x: 158, z: 88 }, { x: 178, z: 86 }], 1.7);
  village(L);
  farmland(L);

  // Cover on the way in: broken walls and scrap a stone's throw from the walls, nothing any closer.
  for (const [x, z] of [[106, 74], [103, 96], [112, 101], [146, 72], [110, 66]]) L.piece('crag', x, z, 0);
  L.line('broken', 104, 78, 104, 82, 0.2);
  L.line('broken', 106, 90, 106, 95, 0.2);
  L.line('barrier', 110, 82, 110, 83);
  L.line('barrier', 110, 89, 110, 90);
  L.piece('truck', 100, 88, 1);
  L.piece('car', 92, 81, 0);
  for (const z of [80, 81, 91, 92]) L.block('bags', 113, z);
  thicket(L, 121, 70, 2.6, 0.7);
  thicket(L, 135, 70.5, 2.6, 0.7);
  thicket(L, 118, 104, 3.2, 0.75);
  thicket(L, 134, 103.5, 3, 0.7);
  // The bed itself is overgrown: that's the way round.
  for (let z = 4; z < SIDE - 4; z++) {
    for (let x = 4; x < SIDE - 4; x++) {
      const low = L.at(x + 0.5, z + 0.5) - (L.at(x, z + 5) + L.at(x + 1, z - 4) + L.at(x + 5, z) + L.at(x - 4, z)) / 4;
      if (low < -0.3 && L.isFree(x, z) && L.chance(0.45)) L.grass(x, z);
    }
  }
  scatter(L, { brush: 0.5, rocks: 0.45, trees: 0.5 });
  L.finish(CAMP, [FORT, LIE_UP]);
  L.map.tint = { hue: 0.002, sat: 0, light: 0 };
  L.map.paved = 1;
  return L.map;
}

/** Water and farmland, timber, stone and oil: the same for both, within a short haul of home. */
function living(L: Land): void {
  const pond = (x: number, z: number): void => {
    L.pond(x, z, 2.9);
    L.patch(x + 1, z - 1, 7.5, Tile.Fertile);
    for (let k = 0; k < 14; k++) {
      const a = L.range(0, Math.PI * 2);
      L.tree(Math.floor(x + Math.cos(a) * L.range(3, 6)), Math.floor(z + Math.sin(a) * L.range(3, 6)), 0);
    }
  };
  const rock = (x: number, z: number): void => {
    L.soften(x, z, 6, 4, 0.9);
    L.patch(x, z, 2.4, Tile.Rock);
    L.patch(x + 2, z - 2, 1.6, Tile.Rock);
    L.keep(x, z, 5);
  };
  const oil = (x: number, z: number): void => {
    L.disc(x, z, 4, 3);
    L.patch(x, z, 3.1, Tile.Oil);
    L.keep(x, z, 5);
  };
  const wood = (x: number, z: number, kind: 0 | 1): void => {
    L.soften(x, z, 5, 4, 0.7);
    L.grove(x, z, 6, kind, 0.5);
    L.keep(x, z, 4);
  };
  pond(30, 118);
  wood(22, 68, 1);
  wood(54, 113, 0);
  rock(48, 68);
  oil(14, 106);
  pond(146, 114);
  wood(152, 74, 1);
  wood(122, 124, 0);
  rock(160, 98);
  oil(163, 78);
}

/** Half-way: a few houses with roofs you can shoot from, on both sides of the road. */
function village(L: Land): void {
  for (const [x, z, size, turn, floors] of [
    [74, 75, 2, 0, 1],
    [83, 74, 3, 0, 2],
    [73, 90, 1, 0, 1],
    [82, 90, 2, 0, 1],
    [90, 91, 1, 0, 1],
    [70, 82, 0, 0, 1],
  ]) {
    home(L, x, z, size, turn, floors, 1, 1);
  }
  L.shell(91, 72, 7, 6);
  L.piece('well', 80, 80, 0);
  L.piece('pickup', 88, 88, 1);
  L.line('mud', 72, 73, 72, 78, 0.15);
  L.line('mud', 80, 98, 90, 98, 0.2);
  L.line('broken', 98, 76, 98, 80, 0.25);
  for (const [x, z] of [[79, 78], [81, 88], [89, 79], [76, 96]]) L.bit(L.pick(['crates', 'barrels', 'crates', 'hay']), x, z);
  for (const [x, z] of [[78, 71], [88, 97], [70, 96], [95, 90]]) L.tree(x, z, 0);
}

/** Orchards and crops along the ditch: the other way round. */
function farmland(L: Land): void {
  home(L, 98, 113, 2, 0, 1, 1, 1);
  field(L, 92, 100, 10, 5, 'crop', false);
  field(L, 106, 110, 8, 11, 'orchard', true);
  field(L, 118, 111, 12, 8, 'crop', false);
  field(L, 84, 109, 11, 8, 'crop', false);
  L.line('mud', 105, 109, 116, 109, 0.3);
  L.line('mud', 117, 111, 117, 119, 0.25);
}

function thicket(L: Land, x: number, z: number, r: number, thick: number): void {
  for (let tz = Math.floor(z - r); tz <= z + r; tz++) for (let tx = Math.floor(x - r); tx <= x + r; tx++) if (Math.hypot(tx + 0.5 - x, tz + 0.5 - z) < r && L.isFree(tx, tz) && L.chance(thick)) L.grass(tx, tz);
}
