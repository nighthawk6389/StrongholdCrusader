import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { floodSteps, lightKey } from '../src/render/lights';
import { Governor, STEPS } from '../src/render/governor';
import { LINE_SHAPES, lineShape } from '../src/render/detail/lines';
import { LodField, LodView, type FieldItem } from '../src/render/detail/lod';
import { buildModel, packModel, unpackModel, WORLD_NAMES } from '../src/render/detail/models';

/** Run a governor on a machine that needs `cost(scale)` ms per frame (never faster than the screen's 60 Hz). */
function play(g: Governor, seconds: number, cost: (scale: number) => number): void {
  for (let t = 0; t < seconds * 1000; ) {
    const ms = Math.max(16.7, cost(STEPS[g.level].scale));
    g.frame(ms);
    t += ms;
  }
}

describe('keeping it smooth', () => {
  it('leaves a fast machine alone', () => {
    const g = new Governor();
    play(g, 60, () => 9);
    expect(g.level).toBe(0);
  });

  it('draws less until a slow graphics card keeps up, and stays there', () => {
    const g = new Governor();
    const cost = (s: number): number => 30 * s * s;
    play(g, 12, cost);
    expect(Math.max(16.7, cost(STEPS[g.level].scale))).toBeLessThan(21.5);
    // It may try a step up now and then, but not all the time.
    let slow = 0;
    for (let i = 0; i < 6000; i++) {
      const ms = Math.max(16.7, cost(STEPS[g.level].scale));
      if (ms > 21.5) slow++;
      g.frame(ms);
    }
    expect(slow / 6000).toBeLessThan(0.08);
  });

  it('goes back to full quality once the rush is over', () => {
    const g = new Governor();
    play(g, 10, (s) => 40 * s * s);
    expect(g.level).toBeGreaterThan(1);
    play(g, 60, (s) => 12 * s * s);
    expect(g.level).toBe(0);
  });

  it('does not make the picture worse when the processor is the slow part', () => {
    const g = new Governor();
    let blurry = 0;
    for (let i = 0; i < 2000; i++) {
      g.frame(34);
      if (g.level > 0) blurry++;
    }
    expect(blurry / 2000).toBeLessThan(0.25);
  });

  it('ignores hitches and pauses', () => {
    const g = new Governor();
    for (let i = 0; i < 3000; i++) g.frame(i % 40 === 0 ? 120 : i % 500 === 0 ? 5000 : 16.7);
    expect(g.level).toBe(0);
  });
});

describe('lights', () => {
  it('needs few different sets of shaders', () => {
    const keys = new Set<string>();
    for (let n = 0; n <= 40; n++) keys.add(lightKey({ sun: true, night: true, flashes: true, flares: false, floods: floodSteps(n, 8) }));
    expect(keys.size).toBe(3);
    for (let n = 0; n <= 40; n++) expect(floodSteps(n, 8)).toBeGreaterThanOrEqual(Math.min(n, 8));
  });
});

describe('detailed world', () => {
  it('has a light version of every model that is much cheaper than the full one', () => {
    const tris = (n: string): number => buildModel(n).index!.count / 3;
    for (const full of WORLD_NAMES.filter((n) => n.endsWith(':0'))) {
      const light = full.replace(/0$/, '1');
      if (!WORLD_NAMES.includes(light)) continue;
      const [a, b] = [tris(full), tris(light)];
      expect(b, light).toBeGreaterThan(3);
      if (a > 2000) expect(b, light).toBeLessThan(a * 0.4);
      expect(b, light).toBeLessThan(4600);
    }
  });

  it('comes back from the worker unharmed, standing on the ground', () => {
    for (const name of WORLD_NAMES) {
      const g = unpackModel(packModel(name));
      const p = g.getAttribute('position');
      expect(Array.from(p.array).every(Number.isFinite), name).toBe(true);
      expect(g.getAttribute('aMat').count, name).toBe(p.count);
      let top = 0;
      for (const i of g.index!.array) top = Math.max(top, i);
      expect(top, name).toBeLessThan(p.count);
      if (name.startsWith('b:')) {
        g.computeBoundingBox();
        expect(g.boundingBox!.min.y, name).toBeLessThan(0.1);
        expect(g.boundingBox!.min.y, name).toBeGreaterThan(-1.2);
      }
    }
  });

  it('joins walls and ditches whatever their neighbours', () => {
    const turn = (mask: number, by: number): number => ((mask << by) | (mask >> (4 - by))) & 15;
    for (let mask = 0; mask < 16; mask++) {
      const { shape, turn: t } = lineShape(mask);
      expect(turn(LINE_SHAPES[shape], t)).toBe(mask);
    }
  });

  it('draws near things in full, far things lightly, and hidden or off-screen things not at all', () => {
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 400);
    cam.position.set(0, 2, 0);
    cam.lookAt(0, 0, -20);
    const view = new LodView();
    view.update(cam, 600);
    const box = new THREE.BoxGeometry();
    const mat = new THREE.MeshBasicMaterial();
    const field = new LodField([[box, box]], [mat, mat], 60, { least: 3 });
    const at = (x: number, z: number, hidden = false): FieldItem => ({ variant: 0, r: 1, matrix: new THREE.Matrix4().makeTranslation(x, 0, z), hidden });
    field.set([at(0, -5), at(0, -40), at(0, -6, true), at(0, 60), at(0, -300)]);
    field.update(view);
    const [near, far] = field.group.children as THREE.InstancedMesh[];
    expect([near.count, far.count]).toEqual([1, 1]);
    // On a struggling machine the light version takes over sooner.
    view.bias = 3;
    view.update(cam, 600);
    field.update(view);
    expect([near.count, far.count]).toEqual([0, 2]);
    field.hide(0);
    field.update(view);
    expect([near.count, far.count]).toEqual([0, 1]);
  });
});
