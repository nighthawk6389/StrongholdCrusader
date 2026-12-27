import { describe, expect, it } from 'vitest';
import { COUNTRY, COUNTRY_KEYS, layCountry, SIZE_TILES, type MapSize } from '../src/sim/country';
import { Block, Tile, TOP_STEP, type GameMap } from '../src/sim/map';
import { isMapKey, layGround, MAP_KEYS } from '../src/sim/maps';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario } from '../src/sim/scenario';

/** Ground tiles reachable on foot from a point. */
function reach(map: GameMap, x: number, z: number): Uint8Array {
  const w = map.width;
  const seen = new Uint8Array(w * map.height);
  const stack = [map.idx(x, z)];
  seen[stack[0]] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    for (const n of [i + 1, i - 1, i + w, i - w]) {
      if (n < 0 || n >= seen.length || seen[n] || Math.abs((n % w) - (i % w)) > 1 || map.blocked[n] !== Block.Free) continue;
      seen[n] = 1;
      stack.push(n);
    }
  }
  return seen;
}

function near(map: GameMap, b: { x: number; z: number }, r: number, f: (i: number) => boolean): number {
  let n = 0;
  for (let z = Math.max(0, b.z - r); z < Math.min(map.height, b.z + r); z++) for (let x = Math.max(0, b.x - r); x < Math.min(map.width, b.x + r); x++) if (Math.hypot(x - b.x, z - b.z) < r && f(map.idx(x, z))) n++;
  return n;
}

const CASES: [MapSize, number][] = [
  ['large', 1337],
  ['large', 7],
  ['large', 90210],
  ['huge', 42],
];

describe.each(COUNTRY_KEYS)('%s', (key) => {
  it.each(CASES)('%s, seed %i: fair, open and full of places to hide', (size, seed) => {
    const { map, bases } = layCountry(key, seed, size);
    const W = SIZE_TILES[size];
    expect([map.width, map.height]).toEqual([W, W]);
    const seen = reach(map, bases[0].x, bases[0].z);
    expect(seen[map.idx(bases[1].x, bases[1].z)]).toBe(1);
    // Nowhere walkable is cut off.
    let open = 0;
    let stranded = 0;
    for (let i = 0; i < W * W; i++) {
      if (map.blocked[i] !== Block.Free) continue;
      open++;
      if (!seen[i]) stranded++;
    }
    expect(stranded).toBe(0);
    expect(open / W / W).toBeGreaterThan(0.75);

    for (const b of bases) {
      // Flat, empty ground to build on.
      expect(near(map, b, 16, (i) => map.blocked[i] !== Block.Free || map.brush[i] === 1)).toBe(0);
      const h = map.heightAt(b.x, b.z);
      for (let a = 0; a < 6.3; a += 0.4) expect(Math.abs(map.heightAt(b.x + Math.cos(a) * 15, b.z + Math.sin(a) * 15) - h)).toBeLessThan(0.3);
      // Something of everything within a short haul, and reachable.
      const by = (i: number): boolean => [i, i + 1, i - 1, i + W, i - W].some((n) => seen[n] === 1);
      expect(near(map, b, 48, (i) => map.tiles[i] === Tile.Rock && by(i))).toBeGreaterThan(6);
      expect(near(map, b, 48, (i) => map.tiles[i] === Tile.Fertile && seen[i] === 1)).toBeGreaterThan(40);
      expect(near(map, b, 48, (i) => map.tiles[i] === Tile.Oil && seen[i] === 1)).toBeGreaterThan(8);
      expect(map.trees.filter((t) => Math.hypot(t.x - b.x, t.z - b.z) < 48).length).toBeGreaterThan(25);
    }

    // Wherever you are out there, there's something to get behind or into within a short dash.
    const shelter = (i: number): boolean => map.brush[i] === 1 || (map.blocked[i] !== Block.Free && map.top[i] * TOP_STEP >= 0.4);
    let safe = 0;
    let looked = 0;
    for (let z = 8; z < W - 8; z += 5) {
      for (let x = 8; x < W - 8; x += 5) {
        if (map.blocked[map.idx(x, z)] !== Block.Free || bases.some((b) => Math.hypot(b.x - x, b.z - z) < 26)) continue;
        looked++;
        if (near(map, { x, z }, 8, shelter) > 0) safe++;
      }
    }
    expect(safe / looked).toBeGreaterThan(0.85);
    // And places to look down from.
    expect(map.lookouts.length).toBeGreaterThan(size === 'huge' ? 12 : 7);
    expect(map.lookouts.some((l) => l.layer === 1)).toBe(true);
  });

  it('is the same every time for one seed, and different for another', () => {
    const [a, b, c] = [layCountry(key, 5, 'large').map, layCountry(key, 5, 'large').map, layCountry(key, 6, 'large').map];
    expect(b.heights).toEqual(a.heights);
    expect(b.top).toEqual(a.top);
    expect(b.props).toEqual(a.props);
    expect(c.top).not.toEqual(a.top);
  });

  it('has roofs you can walk up to', () => {
    const { map, bases } = layCountry(key, 11, 'large');
    const seen = reach(map, bases[0].x, bases[0].z);
    // Up every flight of steps there's a deck higher than the step itself.
    let climbs = 0;
    for (let i = 0; i < map.stairs.length; i++) {
      if (!map.stairs[i]) continue;
      expect(map.deck[i]).toBe(1);
      if (seen[i] && [i + 1, i - 1, i + map.width, i - map.width].some((n) => map.deck[n] && map.deckH[n] > map.deckH[i])) climbs++;
    }
    expect(climbs).toBeGreaterThan(4);
    // With room to walk straight onto them.
    const flights = map.props.map((p) => [/^(?:steps|grating|gangway)(\d)$/.exec(p.kind), p] as const).filter(([m]) => m);
    const clear = flights.filter(([m, p]) => {
      const [dx, dz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][p.turn];
      const out = (Number(m![1]) + 1) / 2;
      return seen[map.idx(Math.floor(p.x + dx * out), Math.floor(p.z + dz * out))];
    });
    expect(clear.length / flights.length).toBeGreaterThan(0.95);
    // And most houses have a way up.
    const houses = map.props.filter((p) => p.kind.startsWith('house')).map((p) => map.idx(Math.floor(p.x), Math.floor(p.z)));
    expect(houses.filter((i) => map.climbable(i)).length / houses.length).toBeGreaterThan(0.6);
  });
});

describe('big maps in a match', () => {
  it('names and links', () => {
    for (const k of [...COUNTRY_KEYS, ...MAP_KEYS]) expect(isMapKey(k)).toBe(true);
    expect(new Set(COUNTRY_KEYS.map((k) => COUNTRY[k].name)).size).toBe(COUNTRY_KEYS.length);
  });

  it('leaves the classic maps as they were', () => {
    for (const k of MAP_KEYS) {
      const { map, bases } = layGround(k, 1337, 'large');
      expect(map.relief).toBe(false);
      expect(map.top.some((v) => v > 0)).toBe(false);
      expect(bases).toEqual([
        { x: 28, z: 64 },
        { x: 100, z: 64 },
      ]);
    }
  });

  it.each(['skirmish', 'hold', 'sandbox'] as const)('%s: saves and carries on exactly the same', (mode) => {
    const { sim } = createScenario(mode, 21, 'normal', { map: 'oldtown', size: 'large' });
    for (let t = 0; t < 700; t++) sim.step();
    sim.map.clearBrush(96, 96, 30);
    const back = loadSim(JSON.parse(JSON.stringify(saveSim(sim, mode, 21, 'normal', { map: 'oldtown', size: 'large' })))).sim;
    expect(back.map.brush).toEqual(sim.map.brush);
    expect(back.map.top).toEqual(sim.map.top);
    expect(back.map.props.length).toBe(sim.map.props.length);
    expect(back.hash()).toBe(sim.hash());
    for (let t = 0; t < 400; t++) {
      sim.step();
      back.step();
    }
    expect(back.hash()).toBe(sim.hash());
  });
});
