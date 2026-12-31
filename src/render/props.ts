import * as THREE from 'three';
import { LINES } from '../sim/land';
import type { GameMap, Prop } from '../sim/map';
import { detailMaterial } from './detail/detailMaterial';
import { lineShape } from './detail/lines';
import { LodField, type FieldItem, type LodView } from './detail/lod';
import type { Models } from './detail/models';
import type { LampSource } from './rich/lamps';
import { COLORS } from './palette';
import { buildScenery } from './detail/scenery';

/** Rough size of the bigger things (what's this far outside the picture needn't be drawn). */
const REACH: Record<string, number> = { bus: 2.6, fuselage: 3.2, tank: 3.2, silo: 2.6, stackpipe: 4, mast: 4.5, bigcrag: 2.4, post: 2.6, bunker: 2.4, truck: 1.7, container: 1.7 };

/** Which model a prop uses, and how many quarter turns it gets. */
function modelOf(p: Prop): { name: string; turn: number } {
  if (LINES[p.kind] === undefined) return { name: p.kind, turn: p.turn };
  const { shape, turn } = lineShape(p.join ?? 0);
  return { name: `${p.kind}${shape}`, turn };
}

/** Names of the models this map needs. */
export function propModels(map: GameMap): string[] {
  return [...new Set(map.props.map((p) => modelOf(p).name))].sort();
}

/** Faded paints that wrecks and walls come in. */
const SHADES: [number, number, number][] = [
  [1, 1, 1],
  [0.44, 0.56, 0.66],
  [0.74, 0.36, 0.26],
  [0.56, 0.64, 0.44],
  [1.02, 0.86, 0.6],
  [0.5, 0.5, 0.5],
  [0.9, 0.86, 0.78],
];
const PAINTED = new Set(['car', 'pickup', 'truck', 'bus', 'container', 'stall', 'skip']);

/** Houses, ruins, wrecks and walls that stand on the map from the start. */
export class PropRenderer {
  readonly group = new THREE.Group();
  private items: FieldItem[] = [];
  private names: string[];
  private field: LodField | null = null;

  constructor(map: GameMap) {
    this.names = propModels(map);
    if (!this.names.length) return;
    const index = new Map(this.names.map((n, i) => [n, i]));
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const rock = new THREE.Color(COLORS.rockMesh).offsetHSL(map.tint.hue, map.tint.sat, map.tint.light);
    for (const p of map.props) {
      const { name, turn } = modelOf(p);
      const line = LINES[p.kind] !== undefined;
      const crag = p.kind.endsWith('crag');
      // Rocks lie any way round; everything else is square to the tiles.
      q.setFromAxisAngle(up, (turn * Math.PI) / 2 + (crag ? p.v * 6 : 0));
      const y = map.heightAt(Math.min(p.x, map.width - 0.01), Math.min(p.z, map.height - 0.01));
      const color = new THREE.Color();
      if (crag) color.copy(rock).offsetHSL((p.v - 0.5) * 0.02, (p.v - 0.5) * 0.06, (p.v - 0.5) * 0.08);
      else if (p.kind === 'hulk') color.setRGB(0.4, 0.27, 0.19); // burnt out: nobody should take it for a live one
      else if (PAINTED.has(p.kind)) color.setRGB(...SHADES[Math.floor(p.v * 997) % SHADES.length]);
      else color.setRGB(1, 1, 1).multiplyScalar(0.88 + 0.22 * ((p.v * 31) % 1));
      if (p.kind.startsWith('house')) color.multiply(new THREE.Color(...([[1, 0.97, 0.92], [1.06, 1.05, 1.02], [0.94, 0.86, 0.78], [1.02, 0.95, 0.82]] as const)[Math.floor(p.v * 401) % 4]));
      this.items.push({
        variant: index.get(name)!,
        r: line ? 0.9 : (REACH[p.kind] ?? (p.kind.startsWith('house') ? 4 : 1.8)),
        matrix: new THREE.Matrix4().compose(new THREE.Vector3(p.x, y, p.z), q, new THREE.Vector3(1, 1, 1)),
        color,
      });
    }
    // Plain versions: the light models, in flat colours.
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.use(this.names.map((n) => { const g = buildScenery(n, 1); return [g, g]; }), [plain, plain], 0);
  }

  private use(models: [THREE.BufferGeometry, THREE.BufferGeometry][], mats: [THREE.Material, THREE.Material], near: number): void {
    if (this.field) {
      this.group.remove(this.field.group);
      this.field.dispose();
    }
    this.field = new LodField(models, mats, near);
    this.field.set(this.items);
    this.group.add(this.field.group);
  }

  /** Swap in the detailed ones. */
  dress(models: Models): void {
    if (!this.names.length) return;
    this.use(this.names.map((n) => [models.get(`p:${n}:0`)!, models.get(`p:${n}:1`)!]), [detailMaterial({}), detailMaterial({ far: true })], 44);
  }

  /** Houses with a light on. */
  lampSources(out: LampSource[]): void {
    this.field?.sources(out);
  }

  lod(view: LodView): void {
    this.field?.update(view);
  }
}
