import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSoftware, isWeak, lastLoadHung, loadDone, loadStarted, setWeak } from '../src/render/device';
import { ShaderGate } from '../src/render/gate';
import { Governor, stepFor, STEPS } from '../src/render/governor';

/** Just enough of three.js's renderer: shaders take `finish()` to be built, and it notes what gets drawn. */
function fake() {
  const drawn: THREE.Material[] = [];
  const props = new Map<object, { programs: Map<string, object>; currentProgram: object; needsLights: boolean }>();
  let built = new Set<object>();
  const all: object[] = [];
  const renderer = {
    renderBufferDirect: (_c: unknown, _s: unknown, _g: unknown, m: THREE.Material) => void drawn.push(m),
    properties: { get: (m: object) => props.get(m) ?? {} },
    compile: (what: THREE.Object3D) =>
      what.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material;
        const p = { isReady: () => built.has(p) };
        all.push(p);
        props.set(m, { programs: new Map([...(props.get(m)?.programs ?? []), [String(all.length), p]]), currentProgram: p, needsLights: (m as THREE.MeshLambertMaterial).isMeshLambertMaterial === true });
      }),
    getRenderTarget: () => null,
    setRenderTarget: () => undefined,
    getActiveCubeFace: () => 0,
  };
  const scene = new THREE.Scene();
  const cam = new THREE.Camera();
  const gate = new ShaderGate(renderer as unknown as THREE.WebGLRenderer, scene, cam, () => null);
  const draw = (o: THREE.Mesh, m = o.material as THREE.Material, shadow = false): void =>
    renderer.renderBufferDirect(cam, shadow ? null : scene, o.geometry, m, ...([o, null] as unknown as []));
  return { gate, drawn, draw, compiled: all, finish: () => (built = new Set(all)) };
}
const box = (m: THREE.Material = new THREE.MeshLambertMaterial()): THREE.Mesh => new THREE.Mesh(new THREE.BufferGeometry(), m);

describe('new shaders never hold up the page', () => {
  it('leave a thing out until its shader is built, then draw it from then on', () => {
    const f = fake();
    const a = box();
    const frame = (): number => {
      f.gate.begin();
      f.draw(a);
      f.gate.work();
      return f.drawn.length;
    };
    expect(frame()).toBe(0); // asks for it
    expect(frame()).toBe(0); // still being built
    expect(f.compiled.length).toBe(1);
    expect(f.gate.skipped).toBe(1);
    f.finish();
    expect(frame()).toBe(1);
    expect(frame()).toBe(2);
    expect(f.compiled.length).toBe(1);
  });

  it('use only a few for the first time in one frame', () => {
    const f = fake();
    const things = Array.from({ length: 5 }, () => box());
    const frame = (): number => {
      const before = f.drawn.length;
      f.gate.begin();
      for (const t of things) f.draw(t);
      f.gate.work();
      return f.drawn.length - before;
    };
    f.gate.effort = 1000;
    frame();
    f.finish();
    expect([frame(), frame(), frame(), frame()]).toEqual([2, 4, 5, 5]);
  });

  it('build a separate one for many copies of a thing', () => {
    const f = fake();
    const m = new THREE.MeshLambertMaterial();
    f.gate.effort = 1000;
    f.gate.begin();
    f.draw(box(m));
    f.draw(new THREE.InstancedMesh(new THREE.BufferGeometry(), m, 4) as unknown as THREE.Mesh);
    f.draw(box(m));
    f.gate.work();
    expect(f.gate.total).toBe(2);
    expect(f.compiled.length).toBe(2);
  });

  it('draw shadows with one shader whatever the lights', () => {
    const f = fake();
    f.gate.begin();
    for (let k = 0; k < 3; k++) f.draw(box(), new THREE.MeshDepthMaterial(), true);
    expect(f.gate.total).toBe(1);
    f.gate.work();
    f.finish();
    f.gate.begin();
    f.draw(box(), new THREE.MeshDepthMaterial({ side: THREE.BackSide }), true);
    expect(f.drawn.length).toBe(1);
    expect((f.drawn[0] as THREE.RawShaderMaterial).isRawShaderMaterial).toBe(true);
    expect(f.drawn[0].side).toBe(THREE.BackSide);
  });

  it('get ready for other lights without touching what has none', async () => {
    const f = fake();
    f.gate.effort = 1000;
    const lit = box();
    const plain = box(new THREE.MeshBasicMaterial());
    f.gate.begin();
    f.draw(lit);
    f.draw(plain);
    f.gate.work();
    f.finish();
    let during = 0;
    let ready = false;
    const done = f.gate.rebuild((build) => (during++, build())).then(() => (ready = true));
    await new Promise((r) => setTimeout(r, 40));
    expect([during, f.compiled.length, ready]).toEqual([1, 3, false]);
    // Everything stays on screen meanwhile.
    f.gate.begin();
    f.draw(lit);
    f.draw(plain);
    expect(f.gate.skipped).toBe(0);
    f.finish();
    await done;
    expect(ready).toBe(true);
  });

  it('prime() says when things can be shown', async () => {
    const f = fake();
    let ready = false;
    const done = f.gate.prime([box(), box()]).then(() => (ready = true));
    f.gate.effort = 1000;
    f.gate.work();
    await new Promise((r) => setTimeout(r, 50));
    expect(ready).toBe(false);
    f.finish();
    await done;
    expect(ready).toBe(true);
  });
});

describe('slow machines', () => {
  it('drop straight to the lightest step when every frame takes far too long', () => {
    const g = new Governor();
    expect([g.frame(700), g.frame(900)]).toEqual([false, false]);
    expect(g.frame(650)).toBe(true);
    expect(g.level).toBe(STEPS.length - 1);
  });

  it('are not mistaken for a page that was in the background', () => {
    const g = new Governor();
    for (let k = 0; k < 10; k++) {
      expect(g.frame(60_000)).toBe(false);
      g.frame(16);
    }
    expect(g.level).toBe(0);
  });

  it('start at a step that suits them', () => {
    expect(stepFor(16.7)).toBe(0);
    expect(stepFor(25)).toBeGreaterThan(0);
    expect(stepFor(25)).toBeLessThan(STEPS.length - 1);
    expect(stepFor(200)).toBe(STEPS.length - 1);
  });

  it('know a graphics card from a stand-in', () => {
    expect(isSoftware('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe(true);
    expect(isSoftware('ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)')).toBe(true);
    expect(isSoftware('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0)')).toBe(false);
    expect(isSoftware('Apple GPU')).toBe(false);
  });
});

describe('a start that never finished', () => {
  const store = new Map<string, string>();
  const hooks: (() => void)[] = [];
  beforeEach(() => {
    store.clear();
    hooks.length = 0;
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    vi.stubGlobal('window', { addEventListener: (_: string, f: () => void) => hooks.push(f) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is noticed next time, but only at high quality', () => {
    expect(lastLoadHung()).toBe(false);
    loadStarted('high');
    expect(lastLoadHung()).toBe(true);
    loadDone();
    expect(lastLoadHung()).toBe(false);
    loadStarted('low');
    expect(lastLoadHung()).toBe(false);
  });

  it('is not the same as closing the page while it loads', () => {
    loadStarted('high');
    hooks.forEach((f) => f());
    expect(lastLoadHung()).toBe(false);
  });

  it('remembers a weak machine until the player chooses', () => {
    setWeak(true);
    expect(isWeak()).toBe(true);
    setWeak(false);
    expect(isWeak()).toBe(false);
  });
});
