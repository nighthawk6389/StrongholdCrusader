import * as THREE from 'three';
import type { StructureKind } from '../../sim/structures';
import { BUILDING_KINDS, buildBuilding } from './buildings';
import { buildDevicePart, DEVICE_PARTS } from './deviceModels';
import { BAGS, buildBag, buildCoping, buildPanel, buildTower, COPINGS, PANELS } from './fortModel';
import { buildFarTower, buildLine, buildSearchHead, buildTowerGun, LINE_SHAPES, SHAPED } from './lines';
import { ACACIAS, BOULDERS, buildAcacia, buildBoulder, buildBrush, buildBush, buildGrass, buildPalm, buildReeds, buildRubble, buildRuin, GRASSES, PALMS, RUBBLES, RUINS } from './nature';
import { buildScenery } from './scenery';
import { buildGear, civilianSteps, merged, type SoldierDetail, soldierSteps } from './soldierModel';
import { buildOperatorLook, operatorSteps } from './operatorModel';
import { buildVehiclePart, VEHICLE_PARTS } from './vehicles';
import { OPERATORS } from '../looks';
import { buildClutter, CLUTTER_NAMES } from '../rich/clutterModels';

const each = (n: number, f: (i: number) => string[]): string[] => Array.from({ length: n }, (_, i) => f(i)).flat();
const both = (name: string): string[] => [`${name}:0`, `${name}:1`];

/** The detailed world: buildings, defences, vehicles, trees and rocks, each as a full and a light model. */
export const WORLD_NAMES: string[] = [
  ...BUILDING_KINDS.flatMap((k) => both(`b:${k}`)),
  ...SHAPED.flatMap((k) => each(LINE_SHAPES.length, (i) => (k === 'wall' ? [`l:${k}${i}:0`] : both(`l:${k}${i}`)))),
  ...['tower', 'guntower', 'towergun', 'searchhead', ...DEVICE_PARTS].flatMap(both),
  ...each(ACACIAS, (i) => both(`acacia${i}`)),
  ...each(PALMS, (i) => both(`palm${i}`)),
  ...each(BOULDERS, (i) => both(`rock${i}`)),
  ...each(RUINS, (i) => both(`ruin${i}`)),
  ...each(GRASSES, (i) => both(`grass${i}`)),
  ...both('reeds'),
  ...each(RUBBLES, (i) => both(`rubble${i}`)),
  'bush:1',
  ...VEHICLE_PARTS.flatMap((p) => both(`v:${p}`)),
];

/** What a map of open country needs on top of that: its houses and wrecks (by name), and the tall grass. */
export function countryNames(props: string[]): string[] {
  return props.length ? [...both('brush0'), ...both('brush1'), ...props.flatMap((p) => both(`p:${p}`))] : [];
}

/** What lies about in a camp (the "Best" setting only). */
export const CAMP_NAMES: string[] = CLUTTER_NAMES.flatMap((n) => both(`c:${n}`));

/** The sculpted people, finest last because they take longest to make. */
export const PEOPLE = ['soldierFar', 'civilianFar', 'civilianNear', 'soldierNear', 'soldierHero'];

/** Special-forces operators: one body, and for each look a head and a carbine. */
export const OPERATOR_NAMES: string[] = ['Far', 'Near', 'Hero'].flatMap((l) => [`operator${l}`, ...each(OPERATORS.length, (i) => [`ops${l}${i}`])]);

/** Only needed when you look closely. */
export const CLOSE_NAMES: string[] = [
  ...each(PANELS, (i) => [`panel${i}`]),
  ...each(COPINGS, (i) => [`coping${i}`]),
  ...each(BAGS, (i) => [`bag${i}`]),
  'gear1',
  'gear2',
  'gear3',
  'gear5',
  'gear6',
  ...PEOPLE,
];

export function buildModel(name: string): THREE.BufferGeometry {
  const parts = name.split(':');
  const lod = Number(parts[parts.length - 1]) as 0 | 1;
  if (parts[0] === 'b') return buildBuilding(parts[1] as StructureKind, lod);
  if (parts[0] === 'v') return buildVehiclePart(parts[1], lod);
  if (parts[0] === 'p') return buildScenery(parts[1], lod);
  if (parts[0] === 'c') return buildClutter(parts[1], lod);
  const n = Number(parts[parts[0] === 'l' ? 1 : 0].slice(-1));
  if (parts[0] === 'l') return buildLine(parts[1].slice(0, -1), n, lod);
  if (DEVICE_PARTS.includes(parts[0])) return buildDevicePart(parts[0], lod);
  const is = (s: string): boolean => name.startsWith(s);
  if (is('towergun')) return buildTowerGun(lod);
  if (is('tower') || is('guntower')) return lod ? buildFarTower(is('gun')) : buildTower(is('gun'));
  if (is('searchhead')) return buildSearchHead(lod);
  if (is('acacia')) return buildAcacia(n, lod);
  if (is('palm')) return buildPalm(n, lod);
  if (is('rock')) return buildBoulder(n, lod);
  if (is('rubble')) return buildRubble(n, lod);
  if (is('grass')) return buildGrass(n, lod);
  if (is('reeds')) return buildReeds(lod);
  if (is('bush')) return buildBush(lod);
  if (is('brush')) return buildBrush(n as 0 | 1, lod);
  if (is('ruin')) return buildRuin(n, lod);
  if (is('panel')) return buildPanel(n);
  if (is('coping')) return buildCoping(n);
  if (is('bag')) return buildBag(n);
  if (is('gear')) return buildGear(n);
  if (is('soldier')) return merged(soldierSteps(name.slice(7).toLowerCase() as SoldierDetail).map((f) => f()));
  if (is('operator')) return merged(operatorSteps(name.slice(8).toLowerCase() as SoldierDetail).map((f) => f()));
  if (is('ops')) return buildOperatorLook(n, name.slice(3, -1).toLowerCase() as SoldierDetail);
  if (is('civilian')) return merged(civilianSteps(name.slice(8).toLowerCase() as 'near' | 'far').map((f) => f()));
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

export type Models = Map<string, THREE.BufferGeometry>;

/**
 * Build these models on a worker so the game never stutters, adding them to `out`; `done` fires once
 * they're all there. Without workers (very old browsers) it builds one per timer tick on the main thread.
 * Returns a function that gives up.
 */
export function loadModels(names: string[], out: Models, done: () => void): () => void {
  let left = names.length;
  let stopped = false;
  let worker: Worker | null = null;
  const add = (d: ModelData): void => {
    if (stopped || out.has(d.name)) return;
    out.set(d.name, unpackModel(d));
    if (--left > 0) return;
    worker?.terminate();
    done();
  };
  const inline = (): void => {
    const todo = names.filter((n) => !out.has(n));
    const next = (): void => {
      const n = todo.shift();
      if (!n || stopped) return;
      add(packModel(n));
      setTimeout(next, 30);
    };
    next();
  };
  try {
    worker = new Worker(new URL('./modelWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<ModelData>) => add(e.data);
    worker.onerror = () => {
      worker?.terminate();
      worker = null;
      inline();
    };
    worker.postMessage(names);
  } catch {
    inline();
  }
  return () => {
    stopped = true;
    worker?.terminate();
  };
}
