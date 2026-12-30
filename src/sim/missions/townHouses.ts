import { turned } from '../land';

/**
 * Plans of houses you can go into (see `Land.hall`), a letter a tile.
 * `#` wall, `w` window, `D` door out, `+` door between rooms, `_` way through without one, `.` floor, `:` floor with
 * rugs and cushions, `,` courtyard (open to the sky), `^ v < >` a flight of steps up to the roof.
 * Furniture: `t` table and chairs, `b` bed, `s` shelves, `r` wardrobe, `u` sofa, `n` kitchen, `x` bath and basin,
 * `d` desk, `g` shop counter, `m` workbench, `l` lockers, `c` crates, `o` barrels, `k` a stack of crates;
 * in a courtyard `p` a tree in a pot and `f` a fountain.
 * Every one has at least two ways out and a way up to the roof, so there's always a back door to watch.
 */

/** Rooms round a courtyard. */
const VILLA = [
  '##w##w##D##w##w##', //
  '#b.r#..u.u..#nnn#',
  'w...+.......+...w',
  '#..b#.t.....#.t.#',
  '#+####w#+#w####+#',
  '#..#,,,,,,,#....#',
  'w..+,,p,,,,+.u..w',
  '#..#,,,,f,,#..t.#',
  '#x.#,,,,,,,#....#',
  '####,p,,,,,##+###',
  '#..w,,,,,,,w....#',
  'wb.+,,,,,,,+..b.w',
  '#r.#,,>>####.r..#',
  '##w##D#######w###',
];
/** A family's house: rooms either side of a passage, the kitchen in front, the yard door at the back. */
const TOWNHOUSE = [
  '##w##D##w##', //
  '#u..#.#nnn#',
  'w...+.+...w',
  '#.t.#.#.t.#',
  '#####.#####',
  '#b..+.+..b#',
  'w...#.#...w',
  '#r..#.#..r#',
  '#####.#####',
  '#x..+..>>##',
  '#x..#....c#',
  '##w####D###',
];
/** A guest house: small rooms along a corridor, the lobby, the dining room and the kitchen below. */
const HOTEL = [
  '##w##w##w##w##w##w#', //
  '#b.#b.#b.#x.#b.#.b#',
  'w..#..#..#..#..#..w',
  '##+##+##+##+##+#+##',
  'D.................D',
  '##__######+#####+##',
  '#....gg.#..t..#n.n#',
  'w.......+.....+...w',
  '#u...>>##t...t#.s.#',
  '#u......#.....#...#',
  '##w#D##w###w#w##D##',
];
/** Two classrooms, the staff room, the entrance hall and the store. */
const SCHOOL = [
  '##w##w####w##w###', //
  '#.d.d.d.#d.d.d..#',
  'w.......#.......w',
  '#.d.d.d.#d.d.d..#',
  '#.......#.......#',
  '###+###w###+##+##',
  'D...............D',
  '##+####__####+###',
  '#t..u#....#s...s#',
  'w....+..>>#.c...w',
  '#r..d#....#...k.#',
  '##w###D#####D####',
];
/** The doctor's: a ward of small rooms, the office, the waiting room and the medicine store. */
const CLINIC = [
  '##w###w##w####', //
  '#b.#b.#.b.#x.#',
  'w..#..#...+..w',
  '#s.#.s#b..####',
  '##+#+###+#####',
  'D............D',
  '##+###__##+###',
  '#d..#....#..s#',
  'w...#.uu.#..sw',
  '#s.r#....#nn.#',
  '##w###D###w#D#',
];
/** A shop in front, and the people who keep it living behind. */
const SHOP = [
  '##w##D###w###', //
  '#b..#.#nnn..#',
  'w...+.+...t.w',
  '#..r#.#.....#',
  '#####.###+###',
  '#x.+.......c#',
  '#####+##__###',
  '#s.........s#',
  '#s.ggggg...s#',
  'w...........w',
  '#..s..s..c..#',
  '##w##D##w#w##',
];
/** A big room with pillars and cushions, the kitchen, a garden at the back. */
const TEAHOUSE = [
  '##w##w##w##D##', //
  '#::::::::#..n#',
  'w:t::#:t:+..nw',
  '#::::::::#s.n#',
  '#:t::#:t:##+##',
  'w::::::::#..c#',
  '####_#w###..o#',
  '#,,,,,,,,+...#',
  '#,p,,f,,,#####',
  '#,,,,,,,,w..b#',
  '#<<,,,,p,+...w',
  '#,,,,,,,,#..r#',
  '###D#######w##',
];
/** A garage with a pit's worth of machines, the office, the washroom and the parts store. */
const WORKSHOP = [
  '##w##w####w##w#', //
  '#mm.mm.s#..d.u#',
  'w.......+.....w',
  '#..kk...#####+#',
  '#.......#x.+..#',
  'D.......#####.#',
  'D....kk.+.....#',
  '#.o.....#.s.c.#',
  '#.o..mm.#.s.c.D',
  '#m......#.....#',
  '##D##w####w####',
];
/** Two offices and the archive, the counter hall, the sorting room. */
const POST = [
  '##w##w###w##w###', //
  '#d..#d..#l.l.l.#',
  'w..s#..s#......w',
  '##+###+###+#####',
  'D..............D',
  '##+#####_####+##',
  '#x.#gggg...#s.s#',
  'w..#.......+...w',
  '#..#.u...u.#.c.#',
  '####.......#c..D',
  '####w##D##w##w##',
];
/** Two flats either side of a stairwell. */
const FLATS = [
  '##w###w##D##w###w##', //
  '#b..#nn.#.^#.nn#.b#',
  'w...#...#.^#...#..w',
  '#r..+..t#..#t..+.r#',
  '##+##+###..##+##+##',
  '#::::::.+..+.::::r#',
  'w:u::t:.#..#.:t::uw',
  '#:u::::.#..#.::::u#',
  '###+#####..####+###',
  '#x...+.b#..#b.+..x#',
  '#x...#.r#..#r.#..x#',
  '##w###w##D###w##w##',
];

export const PLANS = { VILLA, TOWNHOUSE, HOTEL, SCHOOL, CLINIC, SHOP, TEAHOUSE, WORKSHOP, POST, FLATS };

/** A plan, turned a quarter to the right so many times. */
export const plan = (name: keyof typeof PLANS, turn = 0): string[] => turned(PLANS[name], turn);
