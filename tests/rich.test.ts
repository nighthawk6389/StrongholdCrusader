import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createMission } from '../src/sim/missions';
import { packModel, unpackModel, CAMP_NAMES } from '../src/render/detail/models';
import { layClutter } from '../src/render/rich/clutter';
import { lampsOf } from '../src/render/rich/lamps';
import { roadLines } from '../src/render/rich/ruts';
import { hourAt, Palette } from '../src/render/rich/palette';
import { sanitize } from '../src/game/settings';

describe('the Best graphics setting', () => {
  const { sim } = createMission('fort', 'normal');
  const { things, spans } = layClutter(sim);

  it('fills a camp with things, the same ones every time', () => {
    const count: Record<string, number> = {};
    for (const t of things) count[t.name] = (count[t.name] ?? 0) + 1;
    console.log('things', things.length, 'cables', spans.length, JSON.stringify(count));
    expect(things.length).toBeGreaterThan(40);
    expect(layClutter(sim).things).toEqual(things);
  });

  it('never puts them in a building, and keeps doors, gates and stairs free', () => {
    for (const t of things) {
      const s = sim.structureAt(Math.floor(t.x + Math.sin(t.turn) * 0.35), Math.floor(t.z + Math.cos(t.turn) * 0.35));
      expect(s, `${t.name} at ${t.x}, ${t.z}`).toBeUndefined();
      if (t.name === 'duck' || t.name === 'pole' || t.name === 'banner') continue;
      for (const b of sim.structures) {
        const d = Math.hypot(b.tx + b.w / 2 - t.x, b.tz + b.h / 2 - t.z);
        if (b.kind === 'gate') expect(d).toBeGreaterThan(1.5);
        if (b.w * b.h >= 4 && b.kind !== 'gate') expect(Math.hypot(b.doorX - t.x, b.doorZ - t.z)).toBeGreaterThan(1);
      }
    }
  });

  it('finds the roads', () => {
    const lines = roadLines(sim.map);
    const long = lines.map((l) => l.length * 1.5);
    console.log('roads', long.join(' '), 'paved', sim.map.paved);
    expect(Math.max(...long)).toBeGreaterThan(40);
  });

  it('knows which models give light, and which of them burn', () => {
    const of = (n: string): ReturnType<typeof lampsOf> => lampsOf(unpackModel(packModel(n)));
    expect(of('c:brazier:0').some((l) => l.fire === 1)).toBe(true);
    expect(of('c:crates:0')).toHaveLength(0);
    const hq = of('b:hq:0');
    console.log('hq lamps', hq.length, 'house', of('b:house:0').length);
    expect(hq.length).toBeGreaterThan(4);
    expect(hq.length).toBeLessThan(60);
    // Windows shine outward.
    for (const l of hq) if (l.nx || l.nz) expect(l.nx * l.x + l.nz * l.z).toBeGreaterThan(0);
  });

  it('has every model it needs, not too heavy', () => {
    let near = 0;
    for (const n of CAMP_NAMES) {
      const tris = packModel(n).index.length / 3;
      expect(tris, n).toBeGreaterThan(0);
      expect(tris, n).toBeLessThan(n.endsWith(':1') ? 900 : 9000);
      near = Math.max(near, tris);
    }
    console.log('heaviest', near);
  });

  it('goes smoothly round the clock', () => {
    const p = new Palette();
    const at = (phase: 'day' | 'dusk' | 'night' | 'dawn', phaseT: number, hour: number): THREE.Color => {
      p.set({ phase, phaseT, hour });
      return p.sky.clone().multiplyScalar(p.fill);
    };
    const row = [at('day', 0.99, 19.9), at('dusk', 0, 20), at('dusk', 0.4, 20), at('dusk', 0.75, 20), at('dusk', 1, 20), at('night', 0, 20), at('night', 1, 5), at('dawn', 0, 5), at('dawn', 1, 6), at('day', 0, 6)];
    const jump = (a: THREE.Color, b: THREE.Color): number => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
    for (const [i, j] of [[0, 1], [4, 5], [6, 7], [8, 9]]) expect(jump(row[i], row[j])).toBeLessThan(0.03);
    expect(hourAt({ phase: 'day', phaseT: 0.5, hour: 12 })).toBe(0);
  });

  it('is a setting that is kept', () => {
    expect(sanitize({ quality: 'best' }).quality).toBe('best');
    expect(sanitize({ quality: 'ultra' }).quality).toBe('auto');
  });
});
