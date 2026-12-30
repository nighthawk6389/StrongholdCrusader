import { describe, expect, it } from 'vitest';
import { buildModel, OPERATOR_NAMES } from '../src/render/detail/models';
import { FLIPS } from '../src/render/detail/operatorModel';
import { BONES } from '../src/render/detail/soldierModel';
import { figureGear } from '../src/render/detail/figures';
import { operatorLook, OPERATORS } from '../src/render/looks';

const tris = (name: string): number => buildModel(name).index!.count / 3;

describe('special-forces operators', () => {
  it('keep their look, share it with nobody next to them, and never wear the other side\'s', () => {
    for (let id = 0; id < 30; id++) {
      const [ours, theirs] = [operatorLook(1, id), operatorLook(2, id)];
      expect(operatorLook(1, id)).toBe(ours);
      expect(ours).toBeLessThan(3);
      expect(theirs).toBeGreaterThanOrEqual(3);
      expect(theirs).toBeLessThan(OPERATORS.length);
      expect(new Set([0, 1, 2].map((k) => operatorLook(1, id + k))).size).toBe(3);
    }
  });

  it('are made of sound models at every distance', () => {
    for (const name of OPERATOR_NAMES) {
      const g = buildModel(name);
      const [p, n, c, mat, bone, weight] = ['position', 'normal', 'color', 'aMat', 'skinIndex', 'skinWeight'].map((k) => g.getAttribute(k));
      for (const a of [p, n, c, mat, weight]) expect((a.array as Float32Array).every(Number.isFinite), name).toBe(true);
      let [short, loose, wrong, flips] = [0, 0, 0, 0];
      for (let i = 0; i < p.count; i++) {
        if (Math.hypot(n.getX(i), n.getY(i), n.getZ(i)) < 0.9) short++;
        if (Math.abs(weight.getX(i) + weight.getY(i) + weight.getZ(i) + weight.getW(i) - 1) > 0.01) loose++;
        if (Math.max(bone.getX(i), bone.getY(i), bone.getZ(i), bone.getW(i)) >= BONES) wrong++;
        if (mat.getX(i) >= FLIPS) flips++;
      }
      expect([short, loose, wrong], name).toEqual([0, 0, 0]);
      // Everyone in a helmet has goggles on it.
      expect(flips > 0, name).toBe(/^ops.*[0234]$/.test(name));
    }
  }, 30_000);

  it('cost no more to draw than any other soldier', () => {
    for (const level of ['Far', 'Near', 'Hero']) {
      const body = tris(`operator${level}`);
      const most = tris(`soldier${level}`);
      for (let i = 0; i < OPERATORS.length; i++) expect(body + tris(`ops${level}${i}`), `${level} ${i}`).toBeLessThan(most * 1.05);
    }
  }, 30_000);

  it('have a simple figure for either side', () => {
    const g = figureGear();
    for (const i of [4, 7]) expect(g[i].index!.count / 3).toBeLessThan(1600);
  });
});
