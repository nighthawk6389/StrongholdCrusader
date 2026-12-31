import { describe, expect, it } from 'vitest';
import { createMission } from '../src/sim/missions';
import { design, RECIPES, sound, TALL } from '../src/sim/missions/design';
import { layQuarter, MAIN, START } from '../src/sim/missions/quarterGround';
import type { GameMap } from '../src/sim/map';
import { Rng } from '../src/sim/rng';

const look = (m: GameMap): string => m.houses.map((h) => `${h.name} ${h.x0} ${h.z0}\n${h.plans.map((p) => p.join('\n')).join('\n\n')}`).join('\n');

describe('the old quarter', () => {
  it('is another town for every number, and the same one for the same number', () => {
    const towns = [1, 2, 3].map((k) => look(layQuarter(k * 7919)));
    expect(new Set(towns).size).toBe(3);
    expect(look(layQuarter(7919))).toBe(towns[0]);
  });

  it('is different every time the mission is played, and the same from a save', () => {
    const [a, b, again] = [1, 2, 1].map((luck) => look(createMission('quarter', 'normal', undefined, luck).sim.map));
    expect(a).not.toBe(b);
    expect(again).toBe(a);
    // (The other town is laid out by hand and stays as it is.)
    expect(look(createMission('market', 'normal', undefined, 1).sim.map)).toBe(look(createMission('market', 'normal', undefined, 2).sim.map));
  });

  it('has nine houses, one of them tall, some with two floors, no two alike', () => {
    for (const k of [11, 12, 13, 14, 15]) {
      const m = layQuarter(k * 7919);
      const floors = m.houses.map((h) => h.plans.length);
      expect(m.houses).toHaveLength(9);
      expect(floors.filter((n) => n === 3 || n === 4)).toHaveLength(1);
      expect(floors.filter((n) => n === 2).length).toBeGreaterThan(1);
      expect(new Set(m.houses.map((h) => h.plans[0].join('/'))).size).toBe(9);
      expect(new Set(m.houses.map((h) => h.name)).size).toBe(9);
    }
  });

  it('every room of every house can be walked to, on every floor', () => {
    for (const k of [21, 22]) {
      const { sim } = createMission('quarter', 'easy', undefined, k);
      const [i] = sim.mission!.group('red');
      for (const h of sim.map.houses) for (const r of h.rooms) expect(sim.setDestination(i, r.x, r.z, r.layer), `${h.name} ${r.layer}`).toBe(true);
    }
  });

  it('there is something to get behind all along the main street', () => {
    for (const k of [31, 32, 33]) {
      const m = layQuarter(k * 7919);
      let [near, all] = [0, 0];
      for (let x = MAIN.x0 + 4; x < MAIN.x1; x += 2) {
        all++;
        const z = Math.floor(MAIN.z);
        let ok = false;
        for (let dz = -5; dz <= 5 && !ok; dz++) for (let dx = -5; dx <= 5 && !ok; dx++) ok = Math.hypot(dx, dz) <= 5 && m.top[m.idx(x + dx, z + dz)] > 0;
        if (ok) near++;
      }
      expect(near / all).toBeGreaterThan(0.95);
      expect(m.walkable(START.x, START.z, 0, 1)).toBe(true);
    }
  });

  it('draws houses that hold together, small and tall', () => {
    const rng = new Rng(77);
    let drawn = 0;
    for (const r of [...RECIPES, ...TALL]) {
      for (let n = 0; n < 6; n++) {
        const d = design(rng, r, n % 4);
        if (!d) continue;
        drawn++;
        expect(sound(d.plans), r.name).toBe(true);
      }
    }
    expect(drawn).toBeGreaterThan(80);
  });
});
