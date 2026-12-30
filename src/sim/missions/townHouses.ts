import { turned } from '../land';

/**
 * Plans of houses you can go into (see `Land.hall`): `#` wall, `w` window, `D` door out, `+` door between rooms, `.` floor;
 * `t` table, `b` bed, `s` shelf, `c` crates, `o` barrels, `k` a stack of crates. Every one has two ways out, so there's
 * always a back door to watch.
 */
const COTTAGE = [
  '##w#D##', //
  '#b.#..#',
  'w..+..w',
  '#s.#.t#',
  '##D#w##',
];
const SHOP = [
  '##w##D##', //
  '#s.#...#',
  'w..+..b#',
  '#..#...w',
  '#..##+##',
  '#c.t...w',
  '##D##w##',
];
const TEAHOUSE = [
  '##w##w##D#', //
  '#..t.....#',
  'w.....t..w',
  '#.t....###',
  '#......+.#',
  'w..c...#s#',
  '##D##w####',
];
const SCHOOL = [
  '##w###w####', //
  '#...#...#b#',
  'w.t.+.t.#.w',
  '#...#...#.#',
  '##+###+##+#',
  'D.........D',
  '#.s...c...#',
  '###w###w###',
];
const WORKSHOP = [
  '###w##w##', //
  '#k.....c#',
  'D.......D',
  '#.o..k..#',
  '#.......w',
  '##w##D###',
];

const PLANS = { COTTAGE, SHOP, TEAHOUSE, SCHOOL, WORKSHOP };

/** A plan, turned a quarter to the right so many times. */
export const plan = (name: keyof typeof PLANS, turn = 0): string[] => turned(PLANS[name], turn);
