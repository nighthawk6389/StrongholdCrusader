import { home, scatter } from '../country';
import { Land, PIECES, type Spot } from '../land';
import { Block, type GameMap } from '../map';
import { design, RECIPES, TALL, type Recipe } from './design';

/**
 * The ground for House to House: an old quarter of narrow streets with houses to go into, one of them taller than all
 * the rest, the open ground to the east of it, and the fort beyond that. Every seed is another town: where its streets
 * run, what stands where, and what each house is like inside.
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

/** Where its main street runs. */
export const MAIN = { z: 58.5, x0: 22, x1: 89 };
/** How many houses there are to go into, with the tall one. */
const HOUSES = 9;
/** Whoever crosses a street or a yard is never further than this from something to get behind (tiles). */
const COVERED = 3.4;
const KERB = ['planter', 'planter', 'crates', 'barrels', 'stack', 'rubble'];
const STREET = ['rubble', 'rubble', 'crates', 'stack', 'bags', 'bags', 'barrier', 'hay'];

/** The ground between four streets. */
interface Lot {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Which side of it is on a street people use (0 = +z, 1 = -x, 2 = -z, 3 = +x: see `design`). */
  fronts: number[];
}

/** Everything in town can be walked to: each house, each of its doors, and the way out to the east. */
function whole(map: GameMap): boolean {
  const seen = new Uint8Array(map.width * map.height);
  const queue = [map.idx(Math.floor(START.x), Math.floor(START.z))];
  seen[queue[0]] = 1;
  for (const i of queue) {
    for (const d of [1, -1, map.width, -map.width]) {
      const n = i + d;
      if (n < 0 || n >= seen.length || seen[n] || map.blocked[n] !== Block.Free) continue;
      seen[n] = 1;
      queue.push(n);
    }
  }
  return map.houses.length === HOUSES && map.houses.some((h) => h.plans.length > 2) && map.houses.every(
    (h) => h.steps !== null && h.doors.every((d) => seen[map.idx(Math.floor(d.x + d.dx), Math.floor(d.z + d.dz))]) && h.floor.every((f) => f.layer > 0 || seen[map.idx(Math.floor(f.x), Math.floor(f.z))]),
  );
}

export function layQuarter(seed: number): GameMap {
  // (Now and then something ends up in front of a door: then it's another town.)
  for (let n = 0; ; n++) {
    const map = lay(seed + n * 104729);
    if (n > 12 || whole(map)) return map;
  }
}

/** For checking on: did the first try at this one work out? */
export const soundTown = (seed: number): boolean => whole(lay(seed));

function lay(seed: number): GameMap {
  const L = new Land(WIDE, DEEP, seed);
  L.roll(1.1, 60, 0.25);
  L.hill(11, 22, 14, 2.4);
  L.hill(12, 98, 15, 2.6);
  L.hill(64, 7, 14, 2);
  L.hill(74, 111, 14, 2.2);
  // The town stands on level ground, more or less.
  L.flat(22, 24, 67, 70, 8);
  L.base(FORT, 9);
  L.road([{ x: -2, z: 58.5 }, { x: 10, z: 58.5 }, { x: 23, z: 58.5 }], 1.6);
  L.road([{ x: 86, z: 58.5 }, { x: 98, z: 58.5 }, { x: 109, z: 58.5 }], 1.6);
  // Streets: a main one from end to end, a lane behind either row of houses, and two across.
  const [north, south] = [39 + L.rng.int(3), 74 + L.rng.int(3)];
  const [west, east] = [42 + L.rng.int(4), 64 + L.rng.int(4)];
  L.pave(22, 57, 66, 3);
  L.pave(22, north, 66, 2);
  L.pave(22, south, 66, 2);
  L.pave(west, 24, 3, 70);
  L.pave(east, 24, 3, 70);

  const cols = [[23, west - 1], [west + 3, east - 1], [east + 3, 88]];
  const rows = [[25, north - 1], [north + 2, 56], [60, south - 1], [south + 2, 93]];
  const lots: Lot[][] = rows.map(([z0, z1], r) => cols.map(([x0, x1]) => ({ x0, z0, x1, z1, fronts: r === 0 ? [0] : r === 3 ? [2] : r === 1 ? [0, 0, 2] : [2, 2, 0] })));
  const taken = new Set<Lot>();
  const take = (lot: Lot): Lot => {
    taken.add(lot);
    return lot;
  };
  const used = new Set<string>();

  /** Put a house up on a lot, to its street, and make something of what's left of the ground. */
  const build = (lot: Lot, r: Recipe, floors?: number): boolean => {
    const [w, h] = [lot.x1 - lot.x0 + 1, lot.z1 - lot.z0 + 1];
    const front = L.pick(lot.fronts);
    const d = design(L.rng, floors ? { ...r, floors: [Math.min(r.floors[1], Math.max(r.floors[0], floors)), Math.min(r.floors[1], Math.max(r.floors[0], floors))] } : r, front, { w: w - 2, h: h - 1 });
    if (!d) return false;
    const [dw, dh] = [d.plans[0][0].length, d.plans[0].length];
    // Right on the street, or a step or two back from it; anywhere along it.
    const back = Math.min(h - dh, L.rng.int(3));
    const x = lot.x0 + 1 + L.rng.int(Math.max(1, w - 1 - dw));
    const z = front === 2 ? lot.z0 + back : lot.z1 - dh + 1 - back;
    L.tower(d.name, x, z, d.plans);
    used.add(d.name);
    side(lot, lot.x0, x - 1);
    side(lot, x + dw, lot.x1);
    // Behind it: a yard, more often than not.
    const [z0, z1] = front === 2 ? [z + dh, lot.z1] : [lot.z0, z - 1];
    if (z1 - z0 >= 1 && L.chance(0.6)) L.line(L.pick(['mud', 'tall', 'broken']), x, front === 2 ? z1 : z0, x + dw - 1, front === 2 ? z1 : z0, 0.3);
    return true;
  };
  /** What stands beside a house, between it and the end of the lot. */
  const side = (lot: Lot, x0: number, x1: number): void => {
    const wide = x1 - x0 + 1;
    if (wide >= 5 && L.chance(0.75)) {
      const [size, turn] = wide >= 6 && L.chance(0.5) ? L.pick([[1, 0], [3, 0]] as const) : L.pick([[0, 0], [1, 1]] as const);
      const z = L.whole(lot.z0 + 1, lot.z1 - 5);
      home(L, x0 + 1 + L.rng.int(Math.max(1, wide - 5)), z, size, turn, 1 + L.rng.int(2), 0, 0);
    }
    if (wide >= 3) for (const z of [lot.z0 + 2, lot.z1 - 2]) if (L.chance(0.6)) L.line(L.pick(['mud', 'broken', 'mud', 'tall']), x0, z, x1, z, 0.35);
    if (wide >= 2 && L.chance(0.7)) L.tree(L.whole(x0, x1), L.whole(lot.z0 + 1, lot.z1 - 1), 0);
  };

  // The tall one, somewhere along the main street, where there's most to see from it.
  const heart = [lots[1][1], lots[2][1], lots[1][2], lots[2][2]];
  build(take(L.pick(heart)), L.pick(TALL));
  // The market square, on the main street as well.
  const square = take(L.pick([...lots[1], ...lots[2]].filter((l) => !taken.has(l))));
  // Then the other houses: about half of them have an upper floor.
  const rest = shuffle(L, lots.flat().filter((l) => !taken.has(l)));
  const levels = shuffle(L, [1, 1, 1, 2, 2, 2, 2, 1]);
  const recipes = shuffle(L, [...RECIPES]);
  for (const lot of rest) {
    if (L.map.houses.length >= HOUSES) break;
    const r = recipes.find((q) => !used.has(q.name));
    if (r && build(lot, r, levels[L.map.houses.length - 1])) taken.add(lot);
    else if (r) recipes.push(...recipes.splice(recipes.indexOf(r), 1));
  }
  // Whatever is left has small houses that are locked up on it, and what's left of a bigger one.
  for (const lot of rest.filter((l) => !taken.has(l))) {
    if (L.chance(0.7)) L.shell(lot.x0 + 1 + L.rng.int(3), lot.z0 + 2, L.whole(7, 9), L.whole(6, 8));
    L.somewhere(4, lot.x0 + 1, lot.z0 + 1, lot.x1 - 3, lot.z1 - 3, (x, z) => home(L, x, z, L.rng.int(5), L.rng.int(2), 1 + L.rng.int(2), 0, 1), 12);
  }

  // The square: stalls, a well, and not much of a wall anywhere.
  const [mx, mz] = [(square.x0 + square.x1) >> 1, (square.z0 + square.z1) >> 1];
  L.pave(square.x0, square.z0, square.x1 - square.x0 + 1, square.z1 - square.z0 + 1);
  L.bit('well', mx, mz);
  L.somewhere(6, square.x0 + 1, square.z0 + 1, square.x1 - 2, square.z1 - 2, (x, z) => Math.hypot(x - mx, z - mz) > 3 && L.piece('stall', x, z, L.rng.int(2), 1, true));

  // Vehicles at the side of the streets, and here and there across one.
  const along = (n: number, x0: number, x1: number, z0: number, z1: number, turn: number): void => {
    L.somewhere(n, x0, z0, x1 + 1, z1 + 1, (x, z) => {
      const kind = L.pick(['car', 'car', 'pickup', 'car', 'truck', 'skip', 'skip', 'pickup', 'bus']);
      const { w, h } = PIECES[kind];
      const [a, b] = turn ? [h, w] : [w, h];
      const [cx, cz] = turn ? [L.pick([x0, x1 - a + 1]), z] : [x, L.pick([z0, z1 - b + 1])];
      return clearOf(L, cx, cz, a, b) && L.piece(kind, cx, cz, turn, 0, true);
    });
  };
  along(6, 25, 84, 57, 59, 0);
  along(3, 25, 84, north, north + 1, 0);
  along(3, 25, 84, south, south + 1, 0);
  along(4, west, west + 2, 26, 90, 1);
  along(4, east, east + 2, 26, 90, 1);
  // Barricades: sandbags or concrete most of the way across.
  const across = (x: number, z: number, dx: number, dz: number, n: number): void => {
    const gap = L.rng.int(n);
    const style = L.pick(['bags', 'bags', 'barrier']);
    for (let k = 0; k < n; k++) {
      const [a, b] = [x + dx * k, z + dz * k];
      if (k !== gap && clearOf(L, a, b, 1, 1)) L.block(style, a, b);
    }
  };
  for (let n = 0; n < 4; n++) across(L.whole(28, 84), 57, 0, 1, 3);
  for (const x of [west, east]) for (let n = 0; n < 2; n++) across(x, L.whole(28, 90), 1, 0, 3);
  // Sandbags at corners, two sides of them, to fight from.
  for (const x of [west - 1, west + 3, east - 1, east + 3]) {
    for (const z of [north - 1, 56, 60, south - 1]) {
      if (!L.chance(0.45)) continue;
      const [dx, dz] = [x === west - 1 || x === east - 1 ? -1 : 1, z === north - 1 || z === 56 ? -1 : 1];
      for (const [a, b] of [[x, z], [x + dx, z], [x, z + dz]]) if (L.map.blocked[L.map.idx(a, b)] === Block.Free && !L.map.house[L.map.idx(a, b)] && clearOf(L, a, b, 1, 1)) L.block('bags', a, b);
    }
  }
  L.line('tall', 22, 42, 22, 56, 0.25);
  L.line('mud', 89, 27, 89, 38, 0.3);
  L.line('mud', 89, 62, 89, 80, 0.35);

  // Between the town and the fort: low walls, a few rocks and thin grass. Not much, and that's the point.
  for (const [x, z] of [[98, 47], [100, 68], [97, 75]]) L.piece('crag', x, z, 0);
  L.line('broken', 97, 50, 97, 54, 0.2);
  L.line('broken', 98, 63, 98, 67, 0.2);
  L.line('barrier', 103, 55, 103, 55);
  L.line('barrier', 103, 61, 103, 61);
  L.line('bags', 92, 54, 92, 56);
  L.line('bags', 92, 60, 92, 62);
  // A way round behind the town in the north, along an old ditch, and one through the scrub in the south.
  L.channel([{ x: 76, z: 21 }, { x: 90, z: 24 }, { x: 108, z: 31 }, { x: 116, z: 41 }], 1.3, 0.9);
  L.grove(102, 88, 6, 1, 0.3);
  L.piece('hulk', 100, 40, 0);
  L.piece('car', 102, 79, 0);

  // And everywhere in town something to get behind, a few steps from wherever you are.
  const spots: [number, number][] = [];
  for (let z = 25; z < 94; z++) for (let x = 23; x < 90; x++) spots.push([x, z]);
  shuffle(L, spots);
  // (Most of it stands along the houses, where people put things. What's in the middle of the street was dragged there.)
  const beside = (x: number, z: number): boolean => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => L.map.blocked[L.map.idx(x + dx, z + dz)] !== Block.Free);
  for (const [x, z] of spots) if (beside(x, z) && bare(L, x, z) && clearOf(L, x, z, 1, 1)) L.bit(L.pick(KERB), x, z);
  for (const [x, z] of spots) {
    if (!bare(L, x, z) || !clearOf(L, x, z, 1, 1)) continue;
    const kind = L.pick(STREET);
    if (kind !== 'bags' && kind !== 'barrier') {
      L.bit(kind, x, z);
      continue;
    }
    // Two or three in a row, across the way or along it.
    const [dx, dz] = L.pick([[1, 0], [0, 1]]);
    for (let k = 0; k < 2 + L.rng.int(2); k++) if (clearOf(L, x + dx * k, z + dz * k, 1, 1)) L.block(kind, x + dx * k, z + dz * k);
  }
  // (Nothing grows in the streets.)
  L.bare(55, 58, 36);
  scatter(L, { brush: 0.35, rocks: 0.45, trees: 0.4 });
  L.finish(START, [FORT, { x: 6, z: 58 }, ...WAYS_IN, ...WAYS_IN.flatMap((w) => w.by)]);
  L.map.tint = { hue: -0.006, sat: -0.02, light: -0.01 };
  return L.map;
}

/** Put a list in any order (the list itself), and hand it back. */
function shuffle<T>(L: Land, list: T[]): T[] {
  for (let k = list.length - 1; k > 0; k--) {
    const n = L.rng.int(k + 1);
    [list[k], list[n]] = [list[n], list[k]];
  }
  return list;
}

/** Would something here leave every door free, and room to get by? */
function clearOf(L: Land, x0: number, z0: number, w: number, h: number): boolean {
  const { map } = L;
  for (let z = z0; z < z0 + h; z++) for (let x = x0; x < x0 + w; x++) if (map.blocked[map.idx(x, z)] !== Block.Free || map.house[map.idx(x, z)] || map.stairs[map.idx(x, z)]) return false;
  for (const house of map.houses) for (const d of house.doors) if (d.x + d.dx * 1.5 > x0 - 1 && d.x + d.dx * 1.5 < x0 + w + 1 && d.z + d.dz * 1.5 > z0 - 1 && d.z + d.dz * 1.5 < z0 + h + 1) return false;
  // Round it: what's in the way is all on one side, so nobody has to go the long way.
  const ring: number[] = [];
  for (let x = x0 - 1; x <= x0 + w; x++) ring.push(map.blocked[map.idx(x, z0 - 1)]);
  for (let z = z0; z < z0 + h; z++) ring.push(map.blocked[map.idx(x0 + w, z)]);
  for (let x = x0 + w; x >= x0 - 1; x--) ring.push(map.blocked[map.idx(x, z0 + h)]);
  for (let z = z0 + h - 1; z >= z0; z--) ring.push(map.blocked[map.idx(x0 - 1, z)]);
  let turns = 0;
  ring.forEach((b, k) => (turns += b !== Block.Free && ring[(k + 1) % ring.length] === Block.Free ? 1 : 0));
  return turns < 2 && ring.some((b) => b === Block.Free);
}

/** Out in the open in town, with nothing to get behind for a few steps round? */
function bare(L: Land, x: number, z: number): boolean {
  const { map } = L;
  if (map.house[map.idx(x, z)] || map.blocked[map.idx(x, z)] !== Block.Free) return false;
  const r = Math.ceil(COVERED);
  for (let b = z - r; b <= z + r; b++) {
    for (let a = x - r; a <= x + r; a++) {
      const i = map.idx(a, b);
      // (The walls of a house only cover one side of you.)
      if (map.blocked[i] === Block.Free || map.house[i] || map.deck[i] || Math.hypot(a - x, b - z) > COVERED) continue;
      return false;
    }
  }
  return true;
}
