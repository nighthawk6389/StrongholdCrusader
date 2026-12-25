import * as THREE from 'three';
import { BAGS, buildBag, buildCoping, buildPanel, buildTower, COPINGS, PANELS } from './fortModel';
import { buildGear, merged, soldierSteps } from './soldierModel';

/** Everything the close-up view needs, built from code. The soldiers take longest, so they come last. */
export const MODEL_NAMES = [
  ...Array.from({ length: PANELS }, (_, i) => `panel${i}`),
  ...Array.from({ length: COPINGS }, (_, i) => `coping${i}`),
  ...Array.from({ length: BAGS }, (_, i) => `bag${i}`),
  'tower',
  'guntower',
  'gear1',
  'gear2',
  'gear3',
  'gear4',
  'gear5',
  'soldierNear',
  'soldierHero',
] as const;

export function buildModel(name: string): THREE.BufferGeometry {
  const n = Number(name.slice(-1));
  if (name.startsWith('panel')) return buildPanel(n);
  if (name.startsWith('coping')) return buildCoping(n);
  if (name.startsWith('bag')) return buildBag(n);
  if (name.startsWith('gear')) return buildGear(n);
  if (name === 'tower') return buildTower(false);
  if (name === 'guntower') return buildTower(true);
  if (name === 'soldierHero') return merged(soldierSteps('hero').map((f) => f()));
  if (name === 'soldierNear') return merged(soldierSteps('near').map((f) => f()));
  throw new Error(`unknown model ${name}`);
}

/** A geometry as plain arrays, so a worker can hand it over without copying. */
export interface ModelData {
  name: string;
  index: Uint16Array | Uint32Array;
  attributes: { name: string; array: Float32Array | Uint16Array; size: number }[];
}

export function packModel(name: string): ModelData {
  const g = buildModel(name);
  return {
    name,
    index: g.index!.array as Uint16Array | Uint32Array,
    attributes: Object.entries(g.attributes).map(([k, a]) => ({ name: k, array: a.array as Float32Array | Uint16Array, size: a.itemSize })),
  };
}

export function unpackModel(d: ModelData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setIndex(new THREE.BufferAttribute(d.index, 1));
  for (const a of d.attributes) g.setAttribute(a.name, new THREE.BufferAttribute(a.array, a.size));
  g.computeBoundingSphere();
  return g;
}

/**
 * Build all models on a worker so the game never stutters; `done` fires once with everything.
 * Without workers (very old browsers) it builds one model per timer tick on the main thread.
 */
export function loadModels(done: (models: Map<string, THREE.BufferGeometry>) => void): void {
  const out = new Map<string, THREE.BufferGeometry>();
  const add = (d: ModelData): void => {
    out.set(d.name, unpackModel(d));
    if (out.size === MODEL_NAMES.length) done(out);
  };
  const inline = (): void => {
    const left = MODEL_NAMES.filter((n) => !out.has(n));
    const next = (): void => {
      const n = left.shift();
      if (!n) return;
      add(packModel(n));
      setTimeout(next, 60);
    };
    next();
  };
  try {
    const w = new Worker(new URL('./modelWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<ModelData>) => {
      add(e.data);
      if (out.size === MODEL_NAMES.length) w.terminate();
    };
    w.onerror = () => {
      w.terminate();
      inline();
    };
  } catch {
    inline();
  }
}
