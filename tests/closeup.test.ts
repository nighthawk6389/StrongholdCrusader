import { describe, expect, it } from 'vitest';
import { buildBag, buildPanel, buildTower, PANEL_OUT, towerBags, wallBags } from '../src/render/detail/fortModel';
import { MODEL_NAMES, packModel, unpackModel } from '../src/render/detail/models';
import { sculpt, softBox } from '../src/render/detail/sdf';
import { BONES, SOLDIER_SCALE } from '../src/render/detail/soldierModel';
import { SoldierRig, type SoldierPose } from '../src/render/detail/soldierRig';

const stand: SoldierPose = { x: 10, y: 1, z: 20, heading: 0, scale: 1, vx: 0, vz: 0, aim: 0, pitch: 0, sinceShot: 9, reload: -1, crouch: 0, ground: null };

/** Highest and lowest skinned vertex, and any that stray, for a posed model. */
function posed(model: ReturnType<typeof unpackModel>, m: Float32Array): { lo: number; hi: number; reach: number } {
  const p = model.getAttribute('position');
  const si = model.getAttribute('skinIndex');
  const sw = model.getAttribute('skinWeight');
  let lo = Infinity;
  let hi = -Infinity;
  let reach = 0;
  for (let i = 0; i < p.count; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 4; k++) {
      const w = sw.array[i * 4 + k];
      if (!w) continue;
      const o = si.array[i * 4 + k] * 16;
      const [px, py, pz] = [p.getX(i), p.getY(i), p.getZ(i)];
      x += w * (m[o] * px + m[o + 4] * py + m[o + 8] * pz + m[o + 12]);
      y += w * (m[o + 1] * px + m[o + 5] * py + m[o + 9] * pz + m[o + 13]);
      z += w * (m[o + 2] * px + m[o + 6] * py + m[o + 10] * pz + m[o + 14]);
    }
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
    reach = Math.max(reach, Math.hypot(x - 10, z - 20));
  }
  return { lo, hi, reach };
}

describe('close-up models', () => {
  it('sculpts a closed, outward-facing surface', () => {
    const g = sculpt((x, y, z) => Math.hypot(x, y, z) - 0.5, [-0.7, -0.7, -0.7], [0.7, 0.7, 0.7], 0.1);
    const p = g.getAttribute('position');
    const idx = g.index!.array;
    let volume = 0;
    const edges = new Map<string, number>();
    for (let t = 0; t < idx.length; t += 3) {
      const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
      const v = (i: number): number[] => [p.getX(i), p.getY(i), p.getZ(i)];
      const [A, B, C] = [v(a), v(b), v(c)];
      volume += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
      for (const [i, j] of [[a, b], [b, c], [c, a]]) edges.set(`${i},${j}`, (edges.get(`${i},${j}`) ?? 0) + 1);
    }
    expect(volume).toBeGreaterThan(0.48);
    expect(volume).toBeLessThan(0.55);
    // Every edge is shared by exactly two triangles, running opposite ways: no holes, nothing inside out.
    for (const [k, n] of edges) {
      expect(n).toBe(1);
      const [i, j] = k.split(',');
      expect(edges.get(`${j},${i}`)).toBe(1);
    }
  });

  it('rounds boxes without changing their size', () => {
    const g = softBox(1, 2, 3, 0.1);
    g.computeBoundingBox();
    const s = g.boundingBox!;
    expect(s.max.x - s.min.x).toBeCloseTo(1, 5);
    expect(s.max.y - s.min.y).toBeCloseTo(2, 5);
    expect(s.max.z - s.min.z).toBeCloseTo(3, 5);
  });

  it('keeps walls and towers on the outlines the game plays with', () => {
    const panel = buildPanel(0);
    panel.computeBoundingBox();
    expect(panel.boundingBox!.max.z).toBeLessThan(0.5 + PANEL_OUT + 0.04);
    expect(panel.boundingBox!.max.y).toBeLessThan(1.55);
    for (const gun of [false, true]) {
      const t = buildTower(gun);
      t.computeBoundingBox();
      const b = t.boundingBox!;
      expect(Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z)).toBeLessThan(1.45);
    }
    // Sandbags sit on the deck, leaving room to stand behind them.
    for (const b of towerBags().filter((s) => s.y > 1)) expect(Math.max(Math.abs(b.x), Math.abs(b.z))).toBeGreaterThan(0.8);
    for (const b of wallBags(5, true)) expect(b.z).toBeGreaterThan(0.35);
    expect(buildBag(0).index!.count / 3).toBeLessThan(700);
  });

  it('survives the trip from the worker', () => {
    for (const name of MODEL_NAMES.filter((n) => !n.startsWith('soldier'))) {
      const g = unpackModel(packModel(name));
      const p = g.getAttribute('position');
      expect(p.count).toBeGreaterThan(20);
      expect(Array.from(p.array).every(Number.isFinite)).toBe(true);
      expect(Math.max(...Array.from(g.index!.array.slice(0, 5000)))).toBeLessThan(p.count);
    }
  });
});

describe('close-up soldier', () => {
  const model = unpackModel(packModel('soldierNear'));

  it('stands on the ground at the size the game shoots at, in every pose', () => {
    const poses: Partial<SoldierPose>[] = [{}, { aim: 1 }, { aim: 1, pitch: 0.5 }, { aim: 1, pitch: -0.5 }, { reload: 0.5 }, { vx: 2.2 }, { vz: -2.2, aim: 1 }, { vx: 1.5, vz: 1.5, heading: 2 }];
    for (const extra of poses) {
      const rig = new SoldierRig(3);
      const p = { ...stand, ...extra };
      for (let t = 0; t < 40; t++) {
        rig.update(p, 0.05);
        expect(rig.matrices.every(Number.isFinite)).toBe(true);
      }
      const { lo, hi, reach } = posed(model, rig.matrices);
      expect(lo).toBeGreaterThan(1 - 0.07);
      expect(lo).toBeLessThan(1 + 0.12);
      // (The radio antenna reaches above the helmet.)
      expect(hi).toBeGreaterThan(1 + 0.9);
      expect(hi).toBeLessThan(1 + 1.25);
      expect(reach).toBeLessThan(0.95);
    }
  });

  it('aims where the player aims', () => {
    for (const [heading, pitch] of [[0, 0], [1.2, 0.3], [-2.5, -0.35]]) {
      const rig = new SoldierRig();
      for (let t = 0; t < 60; t++) rig.update({ ...stand, heading, pitch, aim: 1 }, 0.05);
      // The rifle bone's +z axis is the barrel.
      const o = 16 * 16;
      const d = [rig.matrices[o + 8], rig.matrices[o + 9], rig.matrices[o + 10]].map((v) => v / SOLDIER_SCALE);
      expect(d[0]).toBeCloseTo(Math.sin(heading) * Math.cos(pitch), 1);
      expect(d[1]).toBeCloseTo(Math.sin(pitch), 1);
      expect(d[2]).toBeCloseTo(Math.cos(heading) * Math.cos(pitch), 1);
      expect(rig.matrices.length).toBe(BONES * 16);
    }
  });

  it('plants his feet: a boot on the ground stays put while he walks', () => {
    const rig = new SoldierRig();
    const v = 2;
    const p = { ...stand, heading: Math.PI / 2, vx: v };
    for (let t = 0; t < 60; t++) rig.update(p, 0.02);
    const steps: number[] = [];
    for (let t = 0; t < 200; t++) {
      p.x += v * 0.02;
      rig.update(p, 0.02);
      for (const s of rig.steps) steps.push(s.x);
    }
    // 8 units covered: evenly spaced prints, all moving forward.
    expect(steps.length).toBeGreaterThan(8);
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i] - steps[i - 1]).toBeGreaterThan(0.3);
      expect(steps[i] - steps[i - 1]).toBeLessThan(1.1);
    }
  });

  it('freezes in place while the game is paused', () => {
    const rig = new SoldierRig(1);
    for (let t = 0; t < 40; t++) rig.update(stand, 0.05);
    const before = Array.from(rig.matrices);
    rig.update(stand, 0.05, 0);
    rig.matrices.forEach((m, i) => expect(m).toBeCloseTo(before[i], 2));
  });
});
