import { HOUSES, Land, PIECES, SIDE, type Spot } from './land';
import { Tile, type GameMap } from './map';
import { fbm, hash2 } from './rng';

/**
 * The big maps: real country, laid out from a seed. First the lie of the land, then the two bases and what they live
 * off, then the places worth fighting over and the roads between them, and last everything there is to hide behind.
 * Not mirrored: each side gets the same resources, but its own hills and villages.
 */
export type CountryKey = 'borderland' | 'oldtown' | 'canyons' | 'valley' | 'refinery' | 'quarry' | 'airfield';
export type MapSize = 'large' | 'huge';

export const SIZE_TILES: Record<MapSize, number> = { large: 192, huge: 256 };

export interface Country {
  map: GameMap;
  bases: [Spot, Spot];
}

type SiteKind =
  | 'town'
  | 'hamlet'
  | 'farm'
  | 'plant'
  | 'wells'
  | 'outpost'
  | 'battlefield'
  | 'ruins'
  | 'crags'
  | 'hilltop'
  | 'mesa'
  | 'airfield'
  | 'pit'
  | 'oasis';

interface Site extends Spot {
  kind: SiteKind;
  r: number;
}

/** How much room each kind of place takes. */
const ROOM: Record<SiteKind, [number, number]> = {
  town: [19, 25],
  hamlet: [12, 14],
  farm: [13, 16],
  plant: [14, 17],
  wells: [10, 12],
  outpost: [11, 13],
  battlefield: [12, 15],
  ruins: [10, 13],
  crags: [9, 12],
  hilltop: [12, 15],
  mesa: [10, 14],
  airfield: [30, 30],
  pit: [26, 30],
  oasis: [9, 11],
};

interface Recipe {
  name: string;
  blurb: string;
  tint: { hue: number; sat: number; light: number };
  /** Asphalt roads (1) or dirt tracks (0). */
  paved: number;
  /** Swells: how high, how far apart, and how bumpy. */
  roll: [number, number, number];
  shape?(c: Ctx): void;
  /** In the middle, and always there. */
  heart: SiteKind[];
  /** Everywhere else, in turn. */
  about: SiteKind[];
  /** 0..1: tall grass and scrub, loose rock, wild trees. */
  brush: number;
  rocks: number;
  trees: number;
}

interface Ctx {
  L: Land;
  /** Side of the map, and how many times the size of a large one. */
  W: number;
  scale: number;
  bases: [Spot, Spot];
  sites: Site[];
}

export const COUNTRY: Record<CountryKey, Recipe> = {
  borderland: {
    name: 'Borderland',
    blurb: 'A bit of everything: villages, farms, hills, wells and old battlefields, never the same twice.',
    tint: { hue: 0, sat: 0, light: 0 },
    paved: 1,
    roll: [2.1, 62, 0.45],
    shape: (c) => {
      const kind = c.L.whole(0, 2);
      if (kind === 0) stream(c);
      else wadis(c, kind);
      c.L.somewhere(Math.round(3 * c.scale), 20, 20, c.W - 20, c.W - 20, (x, z) => clearOfBases(c, x, z, 34) && (c.L.hill(x, z, c.L.range(14, 22), c.L.range(2, 3.6)), true));
    },
    heart: [],
    about: ['town', 'hilltop', 'farm', 'plant', 'ruins', 'outpost', 'hamlet', 'mesa', 'battlefield', 'wells', 'oasis', 'crags', 'farm', 'hamlet', 'hilltop', 'ruins', 'battlefield', 'crags'],
    brush: 0.5,
    rocks: 0.5,
    trees: 0.5,
  },
  oldtown: {
    name: 'Old Town',
    blurb: 'Street fighting: a walled town of alleys, courtyards and climbable roofs, with orchards round it.',
    tint: { hue: 0.004, sat: -0.04, light: 0.02 },
    paved: 0,
    roll: [1.3, 70, 0.35],
    shape: (c) => wadis(c, 1),
    heart: ['town'],
    about: ['farm', 'hamlet', 'hilltop', 'ruins', 'town', 'farm', 'outpost', 'oasis', 'hamlet', 'battlefield', 'hilltop', 'ruins', 'farm', 'crags'],
    brush: 0.45,
    rocks: 0.35,
    trees: 0.5,
  },
  canyons: {
    name: 'Red Canyons',
    blurb: 'Flat-topped rock and dry river beds. Whoever holds the tops sees everything; the beds are the way round.',
    tint: { hue: -0.022, sat: 0.12, light: -0.05 },
    paved: 0,
    roll: [2.2, 58, 0.5],
    shape: (c) => {
      wadis(c, 3);
      const { L, W } = c;
      L.somewhere(Math.round(13 * c.scale), 10, 10, W - 10, W - 10, (x, z) => {
        const r = L.range(7, 15);
        if (!clearOfBases(c, x, z, r + 26) || c.sites.some((s) => Math.hypot(s.x - x, s.z - z) < r + s.r + 4)) return false;
        const long = L.range(1, 1.6);
        L.mesa(x, z, r * long, r, L.range(0, Math.PI), L.range(2.4, 4.6));
        const a = L.range(0, Math.PI * 2);
        L.wayUp(x, z, r, a);
        if (L.chance(0.6)) L.wayUp(x, z, r, a + L.range(2, 4));
        c.sites.push({ kind: 'mesa', x, z, r: Math.round(r * 0.75) });
        return true;
      });
    },
    heart: ['ruins'],
    about: ['crags', 'outpost', 'hamlet', 'crags', 'battlefield', 'oasis', 'wells', 'ruins', 'crags', 'hamlet', 'outpost'],
    brush: 0.35,
    rocks: 1,
    trees: 0.3,
  },
  valley: {
    name: 'Green Valley',
    blurb: 'A river runs between you, with few ways over. Crops and orchards to creep through on both banks.',
    tint: { hue: 0.02, sat: 0.02, light: -0.03 },
    paved: 0,
    roll: [1.7, 66, 0.35],
    shape: (c) => {
      stream(c);
      const { L, W } = c;
      for (const side of [0.3, 0.7]) {
        L.somewhere(Math.round(2 * c.scale), W * (side - 0.12), 14, W * (side + 0.12), W - 14, (x, z) => clearOfBases(c, x, z, 34) && (L.hill(x, z, L.range(13, 20), L.range(2, 3.4)), true));
      }
    },
    heart: ['town'],
    about: ['farm', 'farm', 'hamlet', 'hilltop', 'farm', 'ruins', 'farm', 'hilltop', 'outpost', 'hamlet', 'farm', 'battlefield', 'farm', 'hilltop'],
    brush: 0.95,
    rocks: 0.25,
    trees: 1,
  },
  refinery: {
    name: 'The Refinery',
    blurb: 'Fuel tanks, pipes and stacks of containers. Tight lanes, high gangways, and oil for both sides.',
    tint: { hue: -0.012, sat: -0.1, light: -0.04 },
    paved: 1,
    roll: [1.4, 72, 0.4],
    shape: (c) => wadis(c, 1),
    heart: ['plant', 'plant'],
    about: ['wells', 'plant', 'hamlet', 'wells', 'outpost', 'hilltop', 'battlefield', 'wells', 'plant', 'ruins', 'hilltop', 'wells', 'crags', 'farm'],
    brush: 0.3,
    rocks: 0.45,
    trees: 0.3,
  },
  quarry: {
    name: 'The Quarry',
    blurb: 'A great stepped pit in the middle, spoil heaps round it. Fight down the terraces, or hold the rim.',
    tint: { hue: -0.004, sat: -0.12, light: 0.04 },
    paved: 0,
    roll: [1.7, 60, 0.5],
    heart: ['pit'],
    about: ['hilltop', 'plant', 'crags', 'hamlet', 'hilltop', 'ruins', 'outpost', 'hilltop', 'crags', 'battlefield', 'farm', 'wells', 'hilltop'],
    brush: 0.35,
    rocks: 1,
    trees: 0.4,
  },
  airfield: {
    name: 'Dead Airfield',
    blurb: 'Long open runways where marksmen rule, broken aircraft, blast walls and trenches to cross them by.',
    tint: { hue: 0.006, sat: -0.06, light: 0.03 },
    paved: 1,
    roll: [1.2, 76, 0.35],
    shape: (c) => wadis(c, 2),
    heart: ['airfield'],
    about: ['outpost', 'battlefield', 'hamlet', 'hilltop', 'outpost', 'ruins', 'battlefield', 'plant', 'farm', 'hilltop', 'crags', 'outpost'],
    brush: 0.55,
    rocks: 0.35,
    trees: 0.35,
  },
};

export const COUNTRY_KEYS = Object.keys(COUNTRY) as CountryKey[];

export function layCountry(key: CountryKey, seed: number, size: MapSize): Country {
  const recipe = COUNTRY[key];
  const W = SIZE_TILES[size];
  const L = new Land(W, W, (seed + COUNTRY_KEYS.indexOf(key) * 7919) | 0);
  const at = (side: number): Spot => ({ x: Math.round(W * side), z: Math.round(W * L.range(0.32, 0.68)) });
  const c: Ctx = { L, W, scale: (W / 192) ** 2, bases: [at(0.18), at(0.82)], sites: [] };
  L.roll(...recipe.roll);
  recipe.shape?.(c);
  // Somewhere level to build, before anything else is put there.
  for (const b of c.bases) L.base(b, 17);
  const homes = c.bases.map((b) => homestead(c, b));

  place(c, recipe);
  for (const s of c.sites) groundwork(c, s);
  const roads = network(c);
  for (const s of c.sites) build(c, s);
  L.parapets();
  roads.forEach((r, k) => roadside(c, r, k));
  scatter(L, recipe);
  L.finish(c.bases[0], [c.bases[1], ...homes.flat(), ...c.sites]);
  L.map.tint = recipe.tint;
  L.map.paved = recipe.paved;
  return { map: L.map, bases: c.bases };
}

function clearOfBases(c: Ctx, x: number, z: number, r: number): boolean {
  return c.bases.every((b) => Math.hypot(b.x - x, b.z - z) > r);
}

// ------------------------------------------------------------------ water

/** Dry river beds winding from edge to edge: the way to get about unseen. */
function wadis(c: Ctx, n: number): void {
  const { L, W } = c;
  for (let k = 0; k < Math.round(n * Math.sqrt(c.scale)); k++) {
    const across = L.chance(0.6);
    const at = W * ((k + 0.5) / n) * 0.8 + W * 0.1 + L.range(-W, W) * 0.06;
    const pts: Spot[] = [];
    for (let i = 0; i <= 6; i++) {
      const along = (W * i) / 6;
      const off = clampTo(at + L.range(-1, 1) * W * 0.1, 12, W - 12);
      pts.push(across ? { x: along, z: off } : { x: off, z: along });
    }
    L.channel(pts, L.range(2.2, 3.6), L.range(1.15, 1.7));
  }
}

/** A river from top to bottom between the two sides, with a few places to wade across. */
function stream(c: Ctx): void {
  const { L, W } = c;
  const pts: Spot[] = [];
  let x = W * L.range(0.44, 0.56);
  for (let i = 0; i <= 7; i++) {
    pts.push({ x, z: (W * i) / 7 });
    x = clampTo(x + L.range(-1, 1) * W * 0.09, W * 0.38, W * 0.62);
  }
  L.river(pts, L.range(3, 4.2));
  const line = L.curve(pts, 1.5);
  const n = Math.round(3 * Math.sqrt(c.scale));
  for (let k = 0; k < n; k++) L.ford(line[Math.floor(((k + L.range(0.25, 0.75)) / n) * line.length)], 4);
}

function clampTo(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// ------------------------------------------------------------------ what each side lives off

/** Water and farmland, timber, stone and oil, all within a short haul of home. Returns where they are. */
function homestead(c: Ctx, b: Spot): Spot[] {
  const { L } = c;
  const taken: (Spot & { r: number })[] = [];
  const find = (r0: number, r1: number, r: number, f: (x: number, z: number) => void): void => {
    let best: Spot | null = null;
    let bestAt = Infinity;
    for (let k = 0; k < 90; k++) {
      const a = L.range(0, Math.PI * 2);
      const d = L.range(r0, r1);
      const x = Math.round(b.x + Math.cos(a) * d);
      const z = Math.round(b.z + Math.sin(a) * d);
      if (x < r + 5 || z < r + 5 || x > c.W - r - 5 || z > c.W - r - 5) continue;
      if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r)) continue;
      let up = 0;
      let wet = 0;
      for (let q = 0; q < 8; q++) {
        const [px, pz] = [x + Math.cos(q * 0.785) * r, z + Math.sin(q * 0.785) * r];
        up = Math.max(up, Math.abs(L.at(px, pz) - L.at(x, z)));
        if (L.map.tileAt(Math.floor(px), Math.floor(pz)) === Tile.Water) wet++;
      }
      // Close, level, dry, and preferably not on the enemy's side of home.
      const score = d * 0.12 + up * 2 + wet * 6;
      if (score < bestAt) {
        bestAt = score;
        best = { x, z };
      }
    }
    if (!best) return;
    taken.push({ ...best, r });
    f(best.x, best.z);
  };
  find(25, 38, 9, (x, z) => {
    L.pond(x, z, L.range(2.4, 3.2));
    L.patch(x + L.range(-2, 2), z + L.range(-2, 2), 7.5, Tile.Fertile);
    for (let k = 0; k < 14; k++) {
      const a = L.range(0, Math.PI * 2);
      L.tree(Math.floor(x + Math.cos(a) * L.range(3, 6)), Math.floor(z + Math.sin(a) * L.range(3, 6)), 0);
    }
  });
  find(23, 34, 7, (x, z) => {
    L.soften(x, z, 5, 4, 0.7);
    L.grove(x, z, 6, 1, 0.5);
    L.keep(x, z, 5);
  });
  find(23, 34, 6, (x, z) => {
    L.soften(x, z, 6, 4, 0.9);
    L.patch(x, z, 2.4, Tile.Rock);
    L.patch(x + L.range(-3, 3), z + L.range(-3, 3), 1.6, Tile.Rock);
    L.keep(x, z, 5);
  });
  find(25, 40, 6, (x, z) => {
    L.disc(x, z, 4, 3);
    L.patch(x, z, 3.1, Tile.Oil);
    L.keep(x, z, 5);
  });
  find(27, 42, 7, (x, z) => {
    L.grove(x, z, 5.5, L.chance(0.5) ? 0 : 1, 0.45);
    L.keep(x, z, 4);
  });
  return taken;
}

// ------------------------------------------------------------------ where things are

function place(c: Ctx, recipe: Recipe): void {
  const { L, W } = c;
  const size = (kind: SiteKind): number => Math.round(L.range(...ROOM[kind]) * (kind === 'town' && !recipe.heart.includes('town') ? 0.85 : 1));
  const fits = (x: number, z: number, r: number, gap: number): boolean =>
    x > r + 5 && z > r + 5 && x < W - r - 5 && z < W - r - 5 && clearOfBases(c, x, z, r + 21) && c.sites.every((s) => Math.hypot(s.x - x, s.z - z) > (s.r + r) * gap + 3) && !wet(c, x, z, r);
  recipe.heart.forEach((kind, k) => {
    const r = size(kind);
    for (let t = 0; t < 60; t++) {
      const reach = 0.03 + t * 0.006 + k * 0.08;
      const x = Math.round(W * (0.5 + L.range(-reach, reach)));
      const z = Math.round(W * (0.5 + L.range(-reach, reach) * 1.6));
      // The middle of the map comes first: whatever was in the way (a mesa, say) goes round it.
      if (!clearOfBases(c, x, z, r + 21) || (t < 45 && (wet(c, x, z, r) || !fits(x, z, r, 1)))) continue;
      c.sites.push({ kind, x, z, r });
      return;
    }
  });
  const want = Math.round((recipe.heart.includes('airfield') || recipe.heart.includes('pit') ? 9 : 11) * c.scale);
  let kind = 0;
  for (let k = 0; k < want * 30 && kind < want; k++) {
    const next = recipe.about[kind % recipe.about.length];
    const r = Math.round(size(next) * (k > want * 15 ? 0.85 : 1));
    const x = Math.round(L.range(12, W - 12));
    const z = Math.round(L.range(12, W - 12));
    if (!fits(x, z, r, k > want * 12 ? 0.9 : 1)) continue;
    c.sites.push({ kind: next, x, z, r });
    kind++;
  }
}

function wet(c: Ctx, x: number, z: number, r: number): boolean {
  for (let a = 0; a < 6.28; a += 0.5) for (const k of [0.35, 0.8]) if (c.L.map.tileAt(clampTo(Math.floor(x + Math.cos(a) * r * k), 0, c.W - 1), clampTo(Math.floor(z + Math.sin(a) * r * k), 0, c.W - 1)) === Tile.Water) return true;
  return false;
}

/** What the ground itself is like there, before the roads come. */
function groundwork(c: Ctx, s: Site): void {
  const { L } = c;
  switch (s.kind) {
    case 'town':
      return L.soften(s.x, s.z, s.r, 9, 0.88);
    case 'plant':
    case 'airfield':
      return L.soften(s.x, s.z, s.r, 8, 0.95);
    case 'hamlet':
    case 'farm':
    case 'ruins':
      return L.soften(s.x, s.z, s.r, 7, 0.7);
    case 'outpost':
    case 'wells':
      return L.soften(s.x, s.z, s.r, 6, 0.5);
    case 'hilltop': {
      const high = L.range(2.6, 4);
      L.hill(s.x, s.z, s.r * 1.25, high);
      L.disc(s.x, s.z, 4, 4);
      L.map.lookouts.push({ x: s.x, z: s.z, layer: 0 });
      return;
    }
    case 'mesa': {
      if (L.at(s.x, s.z) - L.at(s.x + s.r + 6, s.z) < 1.4) {
        L.mesa(s.x, s.z, s.r * 0.85, s.r * 0.65, L.range(0, 3), L.range(2.2, 3.4));
        const a = L.range(0, 6.28);
        L.wayUp(s.x, s.z, s.r * 0.75, a);
        L.wayUp(s.x, s.z, s.r * 0.75, a + L.range(2, 4));
      }
      L.map.lookouts.push({ x: s.x, z: s.z, layer: 0 });
      return;
    }
    case 'pit':
      return L.pit(s.x, s.z, s.r * 0.84, 4.6, 3);
    case 'oasis':
      return L.pond(s.x, s.z, s.r * 0.36);
  }
}

/** Roads from each base to the nearest places, and on from there, with a second way round here and there. */
function network(c: Ctx): Spot[][] {
  const { L } = c;
  const edge = (s: Site, to: Spot): Spot => {
    // Past the pond, round the rock, up to the edge of the pit: not through the middle of it.
    if (s.kind !== 'oasis' && s.kind !== 'mesa' && s.kind !== 'pit' && s.kind !== 'crags') return s;
    const d = Math.hypot(to.x - s.x, to.z - s.z) || 1;
    return { x: s.x + ((to.x - s.x) / d) * s.r, z: s.z + ((to.z - s.z) / d) * s.r };
  };
  const nodes: Site[] = [...c.bases.map((b) => ({ ...b, kind: 'hamlet' as const, r: 13 })), ...c.sites];
  const joined = new Set([0]);
  const ways: [number, number][] = [];
  const gap = (a: number, b: number): number => Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z) + (nodes[a].kind === 'mesa' || nodes[b].kind === 'mesa' ? 25 : 0);
  while (joined.size < nodes.length) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (const a of joined) {
      for (let b = 0; b < nodes.length; b++) {
        if (joined.has(b) || (a === 0 && b === 1) || gap(a, b) >= bestD) continue;
        bestD = gap(a, b);
        best = [a, b];
      }
    }
    if (!best) break;
    joined.add(best[1]);
    ways.push(best);
  }
  // A second way out of each base, and round the middle.
  const extra = (a: number): void => {
    const known = ways.filter((w) => w.includes(a)).map(([p, q]) => (p === a ? q : p));
    const way = (b: number): number => Math.atan2(nodes[b].z - nodes[a].z, nodes[b].x - nodes[a].x);
    const other = nodes
      .map((_, b) => b)
      .filter((b) => b > 1 && b !== a && !known.includes(b) && known.every((k) => Math.abs(Math.atan2(Math.sin(way(b) - way(k)), Math.cos(way(b) - way(k)))) > 0.7))
      .sort((p, q) => gap(a, p) - gap(a, q))[0];
    if (other !== undefined && gap(a, other) < c.W * 0.5) ways.push([a, other]);
  };
  extra(0);
  extra(1);
  for (let k = 0; k < 2 + Math.round(2 * c.scale); k++) extra(2 + L.rng.int(nodes.length - 2));
  // The main road first (wider), then the tracks.
  return ways
    .sort((p, q) => gap(...q) - gap(...p))
    .filter(([a, b]) => nodes[a].kind !== 'mesa' || nodes[b].kind !== 'mesa')
    .map(([a, b], k) => L.track(a < 2 ? gateOf(nodes[a], nodes[b]) : edge(nodes[a], nodes[b]), b < 2 ? gateOf(nodes[b], nodes[a]) : edge(nodes[b], nodes[a]), k < ways.length / 3 ? 1.7 : 1.15));
}

/** Where the road leaves a base, on the side it's going. */
function gateOf(b: Spot, to: Spot): Spot {
  const d = Math.hypot(to.x - b.x, to.z - b.z) || 1;
  return { x: b.x + ((to.x - b.x) / d) * 15, z: b.z + ((to.z - b.z) / d) * 15 };
}

// ------------------------------------------------------------------ the places themselves

function build(c: Ctx, s: Site): void {
  switch (s.kind) {
    case 'town':
      return town(c, s);
    case 'hamlet':
      return hamlet(c, s);
    case 'farm':
      return farm(c, s);
    case 'plant':
      return plant(c, s);
    case 'wells':
      return wells(c, s);
    case 'outpost':
      return outpost(c, s);
    case 'battlefield':
      return battlefield(c, s);
    case 'ruins':
      return ruins(c, s);
    case 'crags':
      return crags(c, s);
    case 'hilltop':
      return hilltop(c, s);
    case 'mesa':
      return mesaTop(c, s);
    case 'airfield':
      return airfield(c, s);
    case 'pit':
      return pitFloor(c, s);
    case 'oasis':
      return oasis(c, s);
  }
}

/** A place inside a round of ground. */
function within(L: Land, s: Site, k = 1): Spot {
  const a = L.range(0, Math.PI * 2);
  const d = Math.sqrt(L.rng.next()) * s.r * k;
  return { x: Math.floor(s.x + Math.cos(a) * d), z: Math.floor(s.z + Math.sin(a) * d) };
}

function some(L: Land, s: Site, n: number, f: (x: number, z: number) => boolean, k = 1): number {
  let done = 0;
  for (let t = 0; t < n * 25 && done < n; t++) {
    const p = within(L, s, k);
    if (f(p.x, p.z)) done++;
  }
  return done;
}

/** A house with its near corner here, steps up to the roof if there's room for them. */
export function home(L: Land, tx: number, tz: number, size: number, turn: number, floors: number, climb: number, margin = 1): boolean {
  const [a, b] = HOUSES[size];
  const [w, h] = turn & 1 ? [b, a] : [a, b];
  if (!L.open(tx - margin, tz - margin, w + margin * 2, h + margin * 2, 0.7)) return false;
  // Anywhere along any side with room for the steps and somebody at the foot of them.
  const n = floors + 2;
  const ways: { x: number; z: number; dx: number; dz: number }[] = [];
  if (L.chance(climb)) {
    for (const [dx, dz] of SIDE) {
      for (let k = 1; k < (dx ? h : w) - 1; k++) {
        const x = dx > 0 ? tx + w - 1 : dx < 0 ? tx : tx + k;
        const z = dz > 0 ? tz + h - 1 : dz < 0 ? tz : tz + k;
        const [ex, ez] = [x + dx * n, z + dz * n];
        if (L.open(Math.min(x + dx, ex), Math.min(z + dz, ez), dx ? n : 1, dz ? n : 1, 0.7)) ways.push({ x, z, dx, dz });
      }
    }
  }
  L.house(tx, tz, size, turn, floors, ways.length ? L.pick(ways) : null);
  return true;
}

const CLUTTER = ['crates', 'barrels', 'crates', 'stack', 'hay'];

/** Streets and blocks. */
function town(c: Ctx, s: Site): void {
  const { L } = c;
  const cuts = (from: number, to: number): [number, number][] => {
    const out: [number, number][] = [];
    for (let p = from + L.whole(0, 3); p < to; ) {
      const wide = L.chance(0.4) ? 3 : 2;
      out.push([p, wide]);
      p += wide + L.whole(9, 13);
    }
    return out;
  };
  const xs = cuts(s.x - s.r, s.x + s.r);
  const zs = cuts(s.z - s.r, s.z + s.r);
  const inside = (x: number, z: number): boolean => Math.hypot(x - s.x, z - s.z) < s.r;
  for (const [x, w] of xs) for (let z = s.z - Math.floor(s.r); z < s.z + s.r; z++) if (inside(x, z)) L.pave(x, z, w, 1);
  for (const [z, w] of zs) for (let x = s.x - Math.floor(s.r); x < s.x + s.r; x++) if (inside(x, z)) L.pave(x, z, 1, w);
  let squares = 0;
  for (let i = 0; i < xs.length; i++) {
    for (let j = 0; j < zs.length; j++) {
      const x0 = xs[i][0] + xs[i][1];
      const z0 = zs[j][0] + zs[j][1];
      const w = (xs[i + 1]?.[0] ?? x0 + 10) - x0;
      const h = (zs[j + 1]?.[0] ?? z0 + 10) - z0;
      const off = Math.hypot(x0 + w / 2 - s.x, z0 + h / 2 - s.z) / s.r;
      if (off > 1.02) continue;
      const r = L.rng.next();
      if (off > 0.78 && r < 0.4) garden(L, x0, z0, w, h);
      else if (r < 0.24 && L.open(x0, z0, w, h, 0.8)) L.shell(x0, z0, Math.min(w, 11), Math.min(h, 10));
      else if (r < 0.36 && squares < 2) {
        squares++;
        square(L, x0, z0, w, h);
      } else homes(L, x0, z0, w, h, off < 0.55 ? 0.55 : 0.25);
    }
  }
  // Barricades, and what was left standing in the streets.
  const n = Math.round(s.r * 0.75);
  some(L, s, n, (x, z) => L.isRoad(x, z) && streetWreck(L, x, z));
}

/** Something in the road that still leaves room to get by. */
function streetWreck(L: Land, x: number, z: number): boolean {
  const along = L.isRoad(x + 3, z) && L.isRoad(x - 2, z) ? 0 : 1;
  const [dx, dz] = along ? [1, 0] : [0, 1];
  // Only against one side of the street.
  const left = !L.isRoad(x - dx, z - dz);
  if (!left || !L.isRoad(x + dx, z + dz)) return false;
  const kind = L.pick(['car', 'car', 'pickup', 'barrier', 'bags', 'crates', 'barrels', 'truck']);
  if (kind === 'barrier' || kind === 'bags') {
    // Out from the wall, half across.
    if (!L.isRoad(x + dx * 2, z + dz * 2)) return false;
    L.block(kind, x, z);
    return true;
  }
  return L.piece(kind, x, z, along, 0, true);
}

function homes(L: Land, x0: number, z0: number, w: number, h: number, tall: number): void {
  // Round the edge of the block first, facing the street, then whatever fits in the yard.
  for (let k = 0; k < 14; k++) {
    const size = L.rng.int(HOUSES.length);
    const side = L.rng.int(4);
    const [a, b] = side & 1 ? [HOUSES[size][1], HOUSES[size][0]] : HOUSES[size];
    if (a > w || b > h) continue;
    const x = side === 1 ? x0 + w - a : side === 3 ? x0 : x0 + L.rng.int(w - a + 1);
    const z = side === 0 ? z0 + h - b : side === 2 ? z0 : z0 + L.rng.int(h - b + 1);
    home(L, x, z, size, side, L.chance(tall) ? 2 : 1, 0.9, 0);
  }
  L.yard(x0, z0, w, h, L.chance(0.5) ? 'tall' : 'mud', [L.rng.int(4), L.rng.int(4)], 0.12);
  for (let k = 0; k < 3; k++) {
    const [x, z] = [x0 + 1 + L.rng.int(Math.max(1, w - 2)), z0 + 1 + L.rng.int(Math.max(1, h - 2))];
    if (L.isFree(x, z)) L.chance(0.35) ? L.tree(x, z, 0) : L.bit(L.pick(CLUTTER), x, z);
  }
}

/** The market. */
function square(L: Land, x0: number, z0: number, w: number, h: number): void {
  L.piece('well', x0 + (w >> 1), z0 + (h >> 1), 0);
  for (let z = z0 + 1; z < z0 + h - 1; z += 3) for (let x = x0 + 1; x < x0 + w - 2; x += 4) if (L.chance(0.65)) L.piece('stall', x, z, 0);
  for (let k = 0; k < 4; k++) {
    const [x, z] = [x0 + L.rng.int(w), z0 + L.rng.int(h)];
    if (L.isFree(x, z)) L.chance(0.5) ? L.tree(x, z, 0) : L.bit(L.pick(CLUTTER), x, z);
  }
}

/** Fruit trees and long grass behind a wall. */
function garden(L: Land, x0: number, z0: number, w: number, h: number): void {
  for (let z = z0 + 1; z < z0 + h - 1; z++) {
    for (let x = x0 + 1; x < x0 + w - 1; x++) {
      if (!L.paint(x, z, Tile.Fertile)) continue;
      if (x % 3 === 0 && z % 3 === 0) L.tree(x, z, L.chance(0.3) ? 0 : 1);
      else if (L.chance(0.45)) L.grass(x, z);
    }
  }
  L.yard(x0, z0, w, h, 'mud', [L.rng.int(4), L.rng.int(4), L.rng.int(4)], 0.18);
}

function hamlet(c: Ctx, s: Site): void {
  const { L } = c;
  L.piece('well', Math.floor(s.x) + 2, Math.floor(s.z) + 2, 0);
  some(L, s, L.whole(5, 7), (x, z) => {
    const size = L.rng.int(HOUSES.length);
    if (!home(L, x, z, size, L.rng.int(4), L.chance(0.25) ? 2 : 1, 0.85, 1)) return false;
    if (L.chance(0.7)) {
      const [w, h] = [L.whole(8, 11), L.whole(7, 10)];
      L.yard(x - 2, z - 2, w, h, L.chance(0.7) ? 'mud' : 'tall', [L.rng.int(4), L.rng.int(4)], 0.2);
    }
    return true;
  }, 0.85);
  if (L.chance(0.6)) some(L, s, 1, (x, z) => L.open(x, z, 7, 6, 0.8) && (L.shell(x, z, 7, 6), true));
  some(L, s, 1, (x, z) => L.open(x, z, 9, 8) && (garden(L, x, z, 9, 8), true));
  some(L, s, 3, (x, z) => L.piece(L.pick(['car', 'pickup', 'truck']), x, z, L.rng.int(2)));
  some(L, s, 6, (x, z) => L.isFree(x, z) && (L.bit(L.pick(CLUTTER), x, z), true));
  some(L, s, 5, (x, z) => L.isFree(x, z) && (L.tree(x, z, 0), true));
}

/** One field: standing crops with paths between the rows (`upright`: running north to south), fruit trees, or stubble. */
export function field(L: Land, x0: number, z0: number, w: number, h: number, kind: 'crop' | 'orchard' | 'cut', upright: boolean): void {
  for (let z = z0; z < z0 + h; z++) {
    for (let x = x0; x < x0 + w; x++) {
      L.paint(x, z, Tile.Fertile, true);
      const line = upright ? x - x0 : z - z0;
      if (kind === 'crop' && line % 5 !== 4) L.grass(x, z);
      else if (kind === 'orchard' && (x - x0) % 3 === 1 && (z - z0) % 3 === 1) L.tree(x, z, 1);
      else if (kind === 'cut' && L.chance(0.07)) L.bit('hay', x, z);
      else if (kind === 'orchard' && L.chance(0.2)) L.grass(x, z);
    }
  }
}

/** Fields in strips, a house and a barn. */
function farm(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, 1, (x, z) => home(L, x, z, 4, L.rng.int(4), 1, 1, 1), 0.4);
  some(L, s, 2, (x, z) => home(L, x, z, L.whole(0, 2), L.rng.int(4), L.chance(0.3) ? 2 : 1, 0.8, 1), 0.6);
  const rows = L.chance(0.5);
  some(L, s, 8, (x0, z0) => {
    const [w, h] = [L.whole(8, 14), L.whole(6, 11)];
    if (!L.open(x0, z0, w, h, 0.6)) return false;
    field(L, x0, z0, w, h, L.pick(['crop', 'crop', 'orchard', 'cut', 'crop']), rows);
    // A wall along two sides of it, here and there fallen down.
    if (L.chance(0.75)) {
      L.line('mud', x0 - 1, z0 - 1, x0 + w, z0 - 1, 0.2);
      if (L.chance(0.6)) L.line('mud', x0 - 1, z0, x0 - 1, z0 + h, 0.2);
    }
    return true;
  });
  some(L, s, 4, (x, z) => L.isFree(x, z) && (L.bit(L.pick(['hay', 'hay', 'crates', 'barrels']), x, z), true));
  some(L, s, 2, (x, z) => L.piece(L.pick(['pickup', 'truck']), x, z, L.rng.int(2)));
}

/** Tanks, pipes and a container yard inside a wall. */
function plant(c: Ctx, s: Site): void {
  const { L } = c;
  const [x0, z0] = [s.x - Math.floor(s.r * 0.8), s.z - Math.floor(s.r * 0.8)];
  const side = Math.floor(s.r * 1.6);
  L.yard(x0, z0, side, side, 'tall', [0, 1, 2, 3, L.rng.int(4)], 0.06);
  some(L, s, L.whole(2, 4), (x, z) => L.tank(x, z), 0.75);
  some(L, s, L.whole(1, 2), (x, z) => home(L, x, z, L.whole(1, 4), L.rng.int(4), 2, 1, 1), 0.75);
  // Containers in rows with lanes between them, some stacked two high.
  some(L, s, 2, (x, z) => {
    const across = L.rng.int(2);
    const [w, h] = across ? [6, 11] : [11, 6];
    if (!L.open(x, z, w, h, 0.7)) return false;
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        if (L.chance(0.2)) continue;
        const [px, pz] = across ? [x + b * 2, z + a * 4] : [x + a * 4, z + b * 2];
        L.piece('container', px, pz, across);
      }
    }
    return true;
  }, 0.8);
  some(L, s, 1, (x, z) => L.piece('stackpipe', x, z, 0, 1), 0.7);
  some(L, s, 2, (x, z) => L.piece('silo', x, z, 0, 1), 0.8);
  some(L, s, 1, (x, z) => L.post(x, z, L.rng.int(4)));
  // Pipes out to the wells: something to lie behind all the way.
  for (let k = 0; k < 3; k++) {
    const p = within(L, s, 0.6);
    const [dx, dz] = SIDE[L.rng.int(4)];
    const n = L.whole(8, 16);
    L.line('pipe', p.x, p.z, p.x + dx * n, p.z + dz * n, 0.08);
  }
  some(L, s, 9, (x, z) => L.isFree(x, z) && (L.bit(L.pick(['barrels', 'crates', 'stack', 'barrels']), x, z), true));
  some(L, s, 3, (x, z) => L.piece(L.pick(['truck', 'truck', 'pickup', 'car']), x, z, L.rng.int(2)));
}

function wells(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, L.whole(2, 4), (x, z) => {
    if (!L.open(x - 2, z - 2, 7, 5, 0.7)) return false;
    L.piece('pumpjack', x, z, 0);
    L.patch(x + 1, z + 2, 2.2, Tile.Oil, false);
    return true;
  });
  some(L, s, 1, (x, z) => L.tank(x, z));
  some(L, s, 1, (x, z) => home(L, x, z, 0, L.rng.int(4), 1, 1, 1));
  some(L, s, 1, (x, z) => L.piece('stackpipe', x, z, 0, 1));
  for (let k = 0; k < 4; k++) {
    const p = within(L, s, 0.7);
    const [dx, dz] = SIDE[L.rng.int(4)];
    const n = L.whole(6, 12);
    L.line('pipe', p.x, p.z, p.x + dx * n, p.z + dz * n, 0.06);
  }
  some(L, s, 6, (x, z) => L.isFree(x, z) && (L.bit(L.pick(['barrels', 'crates', 'barrels']), x, z), true));
  some(L, s, 2, (x, z) => L.piece(L.pick(['truck', 'pickup']), x, z, L.rng.int(2)));
}

/** Trenches, bunkers and wire-cutters' ground. */
function outpost(c: Ctx, s: Site): void {
  const { L } = c;
  const a = L.range(0, Math.PI);
  const [ux, uz] = [Math.cos(a), Math.sin(a)];
  const zig: Spot[] = [];
  for (let k = -3; k <= 3; k++) zig.push({ x: s.x + ux * k * s.r * 0.28 - uz * (k & 1 ? 2.4 : -1.2), z: s.z + uz * k * s.r * 0.28 + ux * (k & 1 ? 2.4 : -1.2) });
  L.trench(zig);
  // One back from the middle.
  L.trench([zig[3], { x: zig[3].x - uz * 5, z: zig[3].z + ux * 5 }, { x: zig[3].x - uz * 9 + ux * 3, z: zig[3].z + ux * 9 + uz * 3 }]);
  some(L, s, 2, (x, z) => L.bunker(x, z, L.rng.int(4)));
  some(L, s, 3, (x, z) => L.nest(x, z, L.rng.int(4)));
  some(L, s, 1, (x, z) => L.post(x, z, L.rng.int(4)));
  for (let k = 0; k < 2; k++) {
    const p = within(L, s, 0.9);
    const from = L.range(0, 6.28);
    if (L.open(p.x - 4, p.z - 4, 8, 8)) {
      L.berm(p.x, p.z, 3.6, from, from + 4.2);
      if (L.chance(0.6)) L.piece('hulk', p.x - 1, p.z - 1, L.rng.int(2));
      L.keep(p.x, p.z, 4.5);
    }
  }
  for (let k = 0; k < 3; k++) {
    const p = within(L, s);
    const [dx, dz] = SIDE[L.rng.int(2)];
    L.line('barrier', p.x, p.z, p.x + dx * 4, p.z + dz * 4, 0.1);
  }
  some(L, s, 1, (x, z) => L.piece('mast', x, z, 0, 1));
  some(L, s, 6, (x, z) => L.isFree(x, z) && (L.bit(L.pick(['crates', 'stack', 'barrels']), x, z), true));
}

function battlefield(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, L.whole(8, 12), (x, z) => {
    if (!L.isFree(x, z)) return false;
    L.crater(x + 0.5, z + 0.5, L.range(1.8, 3.2));
    return true;
  });
  const a = L.range(0, Math.PI);
  const line = (off: number): Spot[] => [-0.8, -0.4, 0, 0.4, 0.8].map((k, i) => ({ x: s.x + Math.cos(a) * s.r * k - Math.sin(a) * (off + (i & 1 ? 2 : -1)), z: s.z + Math.sin(a) * s.r * k + Math.cos(a) * (off + (i & 1 ? 2 : -1)) }));
  L.trench(line(-s.r * 0.35));
  if (L.chance(0.6)) L.trench(line(s.r * 0.4));
  some(L, s, L.whole(4, 6), (x, z) => L.piece(L.pick(['hulk', 'hulk', 'truck', 'pickup', 'hulk']), x, z, L.rng.int(4)));
  some(L, s, 2, (x, z) => L.nest(x, z, L.rng.int(4)));
  if (L.chance(0.5)) some(L, s, 1, (x, z) => L.open(x, z, 8, 7, 0.8) && (L.shell(x, z, 8, 7), true));
  some(L, s, 1, (x, z) => L.bunker(x, z, L.rng.int(4)));
  for (let k = 0; k < 5; k++) {
    const p = within(L, s);
    const [dx, dz] = SIDE[L.rng.int(2)];
    const n = L.whole(3, 6);
    L.line(L.pick(['broken', 'barrier', 'bags']), p.x, p.z, p.x + dx * n, p.z + dz * n, 0.2);
  }
}

function ruins(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, L.whole(3, 5), (x, z) => {
    const [w, h] = [L.whole(6, 11), L.whole(6, 9)];
    if (!L.open(x - 1, z - 1, w + 2, h + 2, 0.8)) return false;
    L.shell(x, z, w, h);
    return true;
  }, 0.9);
  some(L, s, 1, (x, z) => home(L, x, z, L.whole(0, 3), L.rng.int(4), 2, 1, 1));
  for (let k = 0; k < 8; k++) {
    const p = within(L, s, 1.1);
    const [dx, dz] = SIDE[L.rng.int(2)];
    const n = L.whole(3, 8);
    L.line(L.pick(['broken', 'tall', 'broken', 'window']), p.x, p.z, p.x + dx * n, p.z + dz * n, 0.25);
  }
  some(L, s, 8, (x, z) => L.paint(x, z, Tile.Ruin, true));
  some(L, s, 26, (x, z) => L.isFree(x, z) && (L.grass(x, z), true), 1.1);
}

/** Standing rock with paths between. */
function crags(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, L.whole(3, 5), (x, z) => L.piece('bigcrag', x, z, L.rng.int(4), 1));
  some(L, s, L.whole(6, 9), (x, z) => L.piece('crag', x, z, L.rng.int(4)));
  some(L, s, 14, (x, z) => L.paint(x, z, Tile.Rock, true));
  some(L, s, 40, (x, z) => L.isFree(x, z) && (L.grass(x, z), true), 1.15);
  some(L, s, 5, (x, z) => L.isFree(x, z) && (L.tree(x, z, 1), true));
}

/** Something to hold on top of it, and things to creep up behind on the way. */
function hilltop(c: Ctx, s: Site): void {
  const { L } = c;
  const top: Site = { ...s, r: 5 };
  const what = L.rng.int(4);
  if (what === 0) some(L, top, 1, (x, z) => L.post(x, z, L.rng.int(4)));
  else if (what === 1) some(L, top, 1, (x, z) => L.bunker(x, z, L.rng.int(4)));
  else if (what === 2) some(L, top, 1, (x, z) => home(L, x, z, 3, L.rng.int(4), 2, 1, 1));
  else some(L, top, 1, (x, z) => L.open(x, z, 7, 6, 0.9) && (L.shell(x, z, 7, 6), true));
  some(L, top, 2, (x, z) => L.nest(x, z, L.rng.int(4)), 1.3);
  if (L.chance(0.4)) some(L, top, 1, (x, z) => L.piece('mast', x, z, 0, 1));
  some(L, s, 6, (x, z) => L.piece('crag', x, z, L.rng.int(4)));
  some(L, s, 12, (x, z) => L.paint(x, z, Tile.Rock, true));
  some(L, s, 40, (x, z) => L.isFree(x, z) && (L.grass(x, z), true), 1.2);
}

function mesaTop(c: Ctx, s: Site): void {
  const { L } = c;
  const top: Site = { ...s, r: s.r * 0.6 };
  if (L.chance(0.6)) some(L, top, 1, (x, z) => L.nest(x, z, L.rng.int(4)));
  if (L.chance(0.35)) some(L, top, 1, (x, z) => L.bunker(x, z, L.rng.int(4)));
  some(L, top, 3, (x, z) => L.piece('crag', x, z, L.rng.int(4)));
  some(L, top, 5, (x, z) => L.paint(x, z, Tile.Rock, true));
  // Fallen rock at the foot.
  some(L, s, 8, (x, z) => Math.hypot(x - s.x, z - s.z) > s.r && L.paint(x, z, Tile.Rock, true), 1.7);
  some(L, s, 26, (x, z) => L.isFree(x, z) && (L.grass(x, z), true), 1.8);
}

function oasis(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, 34, (x, z) => (L.tree(x, z, 0), true), 0.95);
  for (let k = 0; k < 90; k++) {
    const p = within(L, s, 1.05);
    L.grass(p.x, p.z);
  }
  some(L, s, 2, (x, z) => home(L, x, z, L.whole(0, 2), L.rng.int(4), 1, 0.7, 1), 1.25);
  some(L, s, 3, (x, z) => L.isFree(x, z) && L.piece('crag', x, z, L.rng.int(4)), 1.2);
}

/** Terraces: machines, spoil and blocks of cut stone. */
function pitFloor(c: Ctx, s: Site): void {
  const { L } = c;
  some(L, s, 2, (x, z) => L.piece('digger', x, z, L.rng.int(4), 1));
  some(L, s, 4, (x, z) => L.piece('hauler', x, z, L.rng.int(4), 1));
  some(L, s, 8, (x, z) => L.piece('crag', x, z, L.rng.int(4)));
  some(L, s, 40, (x, z) => L.paint(x, z, Tile.Rock, true));
  some(L, s, 12, (x, z) => L.isFree(x, z) && (L.bit(L.pick(['stack', 'crates', 'barrels']), x, z), true));
  some(L, s, 3, (x, z) => Math.hypot(x - s.x, z - s.z) > s.r * 0.9 && home(L, x, z, L.whole(1, 4), L.rng.int(4), L.whole(1, 2), 1, 1), 1.25);
  some(L, s, 2, (x, z) => Math.hypot(x - s.x, z - s.z) > s.r * 0.9 && L.post(x, z, L.rng.int(4)), 1.25);
  for (let k = 0; k < 10; k++) {
    const p = within(L, s, 1.1);
    const [dx, dz] = SIDE[L.rng.int(2)];
    L.line(L.pick(['barrier', 'broken', 'barrier']), p.x, p.z, p.x + dx * 4, p.z + dz * 4, 0.15);
  }
  L.bare(s.x, s.z, s.r * 0.86);
}

function airfield(c: Ctx, s: Site): void {
  const { L, W } = c;
  // The runway runs top to bottom, across everybody's way, with a taxiway beside it.
  const long = Math.round(Math.min(W * 0.36, s.r * 1.9));
  const x0 = s.x - 3;
  const z0 = s.z - (long >> 1);
  L.pave(x0, z0, 7, long);
  L.pave(x0 + 14, z0 + 5, 3, long - 10);
  for (const at of [0.18, 0.5, 0.82]) L.pave(x0 + 7, z0 + Math.round(long * at), 7, 3);
  for (let k = 0; k < 7; k++) {
    const [x, z] = [x0 + L.rng.int(7), z0 + L.rng.int(long)];
    L.crater(x + 0.5, z + 0.5, L.range(1.6, 2.6));
  }
  // Aircraft in their blast walls, or what's left of them.
  const bay = (x: number, z: number): void => {
    if (!L.open(x - 5, z - 4, 11, 9)) return;
    const from = L.range(0, 6.28);
    L.berm(x, z, 5, from, from + 4);
    if (L.piece('fuselage', x - 3, z, 0)) {
      L.piece('wing', x - 2, z - 2, 0);
      if (L.chance(0.7)) L.piece('wing', x - 1, z + 1, 2);
      if (L.chance(0.6)) L.piece('tail', x + 3, z + 2, L.rng.int(4));
    }
    L.keep(x, z, 5);
  };
  for (let z = z0 + 6; z < z0 + long - 4; z += L.whole(11, 14)) {
    bay(x0 + 24, z);
    if (L.chance(0.6)) bay(x0 - 9, z + 3);
  }
  // Out on the runway itself: wrecks and slabs, or nobody would ever cross it.
  for (let k = 0; k < 9; k++) {
    const [x, z] = [x0 + L.rng.int(5), z0 + 2 + L.rng.int(long - 4)];
    const kind = L.pick(['fuselage', 'truck', 'hulk', 'pickup', 'tail', 'crates', 'stack']);
    L.piece(kind, x, z, PIECES[kind].w > 4 ? 1 : L.rng.int(2), 0, true);
  }
  some(L, s, 12, (x, z) => {
    if (!L.isFree(x, z)) return false;
    const [dx, dz] = SIDE[L.rng.int(2)];
    L.line('barrier', x, z, x + dx * 4, z + dz * 4, 0.1);
    return true;
  });
  some(L, s, 3, (x, z) => L.open(x - 1, z - 1, 13, 11, 0.8) && (L.shell(x, z, 11, 9), true), 1.05);
  some(L, s, 2, (x, z) => home(L, x, z, 3, L.rng.int(4), 2, 1, 1));
  some(L, s, 2, (x, z) => L.post(x, z, L.rng.int(4)), 1.05);
  some(L, s, 2, (x, z) => L.tank(x, z), 1.05);
  some(L, s, 3, (x, z) => L.bunker(x, z, L.rng.int(4)), 1.05);
  some(L, s, 4, (x, z) => L.nest(x, z, L.rng.int(4)), 1.05);
  const t = L.range(0.2, 0.8);
  L.trench([
    { x: x0 - 12, z: z0 + long * t - 4 },
    { x: x0 - 6, z: z0 + long * t + 2 },
    { x: x0 - 3, z: z0 + long * t - 3 },
  ]);
  some(L, s, 60, (x, z) => L.isFree(x, z) && (L.grass(x, z), true), 1.1);
}

// ------------------------------------------------------------------ along the roads and in between

/** Checkpoints, breakdowns and roadside walls. */
function roadside(c: Ctx, line: Spot[], k: number): void {
  const { L } = c;
  for (let i = 18; i < line.length - 18; i += L.whole(12, 26)) {
    const p = line[i];
    const q = line[i + 1];
    if (!clearOfBases(c, p.x, p.z, 26)) continue;
    const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
    const [nx, nz] = [-(q.z - p.z) / l, (q.x - p.x) / l];
    const out = L.chance(0.5) ? 1 : -1;
    const beside = (d: number): Spot => ({ x: Math.round(p.x + nx * out * d), z: Math.round(p.z + nz * out * d) });
    const along = Math.abs(nx) > Math.abs(nz) ? 1 : 0;
    const what = L.rng.next();
    if (what < 0.35) {
      const s = beside(L.range(3, 4.5));
      L.piece(L.pick(['car', 'pickup', 'truck', 'hulk', 'bus', 'car']), s.x, s.z, along);
    } else if (what < 0.6) {
      const s = beside(3);
      const n = L.whole(4, 9);
      L.line(L.pick(['mud', 'broken', 'mud', 'barrier']), s.x, s.z, s.x + (along ? 0 : n), s.z + (along ? n : 0), 0.18);
    } else if (what < 0.75) {
      const s = beside(5);
      L.nest(s.x, s.z, along ? L.pick([0, 2]) : L.pick([1, 3]));
    } else if (what < 0.85 && k % 2 === 0) {
      const s = beside(6);
      if (L.post(s.x, s.z, L.rng.int(4))) {
        const b = beside(3);
        L.line('barrier', b.x, b.z, b.x + (along ? 0 : 3), b.z + (along ? 3 : 0));
      }
    }
  }
}

/** Rock, scrub, trees and old walls over whatever is still empty. */
export function scatter(L: Land, recipe: Pick<Recipe, 'brush' | 'rocks' | 'trees'>): void {
  const W = L.w;
  const area = (W * W) / 1000;
  const seed = L.seed;
  // Stony stretches and open ones, rather than the same everywhere.
  const stony = (x: number, z: number): boolean => fbm(x * 0.035, z * 0.035, seed + 211, 2) + L.rng.next() * 0.3 > 0.62;
  const anywhere = (n: number, f: (x: number, z: number) => boolean): number => L.somewhere(Math.round(n * area), 5, 5, W - 5, W - 5, (x, z) => stony(x, z) && f(x, z), 8);
  anywhere(0.35 + recipe.rocks * 0.7, (x, z) => L.piece('crag', x, z, L.rng.int(4)));
  anywhere(0.12 + recipe.rocks * 0.3, (x, z) => L.piece('bigcrag', x, z, L.rng.int(4), 1));
  anywhere(1 + recipe.rocks * 1.5, (x, z) => {
    if (!L.paint(x, z, Tile.Rock, true)) return false;
    for (let k = 0; k < 3; k++) if (L.chance(0.5)) L.paint(x + L.whole(-1, 1), z + L.whole(-1, 1), Tile.Rock, true);
    return true;
  });
  anywhere(0.7, (x, z) => {
    if (!L.isFree(x, z)) return false;
    const [dx, dz] = SIDE[L.rng.int(2)];
    const n = L.whole(4, 10);
    L.line(L.pick(['mud', 'mud', 'broken']), x, z, x + dx * n, z + dz * n, 0.2);
    if (L.chance(0.4)) L.line('broken', x + dx * n, z + dz * n, x + dx * n + dz * 4, z + dz * n + dx * 4, 0.2);
    return true;
  });
  anywhere(0.25, (x, z) => L.piece(L.pick(['hulk', 'pickup', 'car', 'truck']), x, z, L.rng.int(4)));
  anywhere(0.3, (x, z) => L.isFree(x, z) && (L.crater(x + 0.5, z + 0.5, L.range(1.6, 2.8)), true));
  anywhere(0.12, (x, z) => L.nest(x, z, L.rng.int(4)));
  // Folds in the ground: banks you can walk round either end of.
  anywhere(0.35, (x, z) => {
    if (!L.open(x - 5, z - 5, 10, 10) || L.map.rivers.some((r) => r.pts.some((p) => Math.hypot(p.x - x, p.z - z) < r.r + 8))) return false;
    const a = L.range(0, 6.28);
    const r = L.range(5, 9);
    L.berm(x - Math.cos(a) * r, z - Math.sin(a) * r, r, a - 0.6, a + 0.6, L.range(0.8, 1.2));
    return true;
  });
  const thick = 0.74 - recipe.brush * 0.2;
  const wild = 0.78 - recipe.trees * 0.12;
  for (let z = 3; z < W - 3; z++) {
    for (let x = 3; x < W - 3; x++) {
      if (!L.isFree(x, z)) continue;
      const h = hash2(x, z, seed + 19);
      const b = fbm(x * 0.075, z * 0.075, seed + 151, 3);
      // Thicker where water runs: in the bottoms and by the river.
      const low = L.at(x + 0.5, z + 0.5) < (L.at(x + 5, z) + L.at(x - 4, z) + L.at(x, z + 5) + L.at(x, z - 4)) / 4 - 0.25 ? 0.07 : 0;
      if (b + low > thick && h < 0.9) L.grass(x, z);
      else if (b > thick - 0.13 && h < 0.03) {
        // Tufts thinning out round the edges of it.
        for (let k = 0; k < 4; k++) L.grass(x + (k & 1), z + (k >> 1));
      }
      if (h > 0.8 && fbm(x * 0.06, z * 0.06, seed + 77, 3) > wild) L.tree(x, z, 1);
      else if (h > 0.996) L.tree(x, z, 1);
    }
  }
}
