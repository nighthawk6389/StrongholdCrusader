import * as THREE from 'three';
import { soldierMaterial, soldierShadow } from './materials';
import { BONES } from './soldierModel';

/** People drawn at once with the sculpted model, standing or fallen. */
export const CROWD = 160;
/** Three texels per bone: the rows of its matrix. */
const WIDTH = BONES * 3;

interface Layer {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  row: THREE.InstancedBufferAttribute;
  tint: THREE.InstancedBufferAttribute;
  n: number;
}

/**
 * Many posed people in one draw call per model. Everyone's skinning matrices sit in one texture, a row
 * each, and every model (body or gear) that person wears reads the same row.
 */
export class Crowd {
  readonly group = new THREE.Group();
  /** 0..1: stronger team colours, for telling sides apart from above. */
  readonly bold = { value: 0 };
  /** 0..1: the operators' night-vision goggles, from swung up to over the eyes. */
  readonly goggles = { value: 0 };
  private data = new Float32Array(CROWD * WIDTH * 4);
  private tex: THREE.DataTexture;
  private layers = new Map<string, Layer>();
  private rows = 0;

  constructor(models: Map<string, THREE.BufferGeometry>, names: string[]) {
    this.tex = new THREE.DataTexture(this.data, WIDTH, CROWD, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    const bones = { value: this.tex };
    const mat = soldierMaterial(bones, this.bold, this.goggles);
    const shadow = soldierShadow(bones, this.goggles);
    for (const name of names) {
      const src = models.get(name)!;
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = src.index;
      for (const [k, a] of Object.entries(src.attributes)) geo.setAttribute(k, a);
      const row = new THREE.InstancedBufferAttribute(new Float32Array(CROWD), 1).setUsage(THREE.DynamicDrawUsage);
      const tint = new THREE.InstancedBufferAttribute(new Float32Array(CROWD * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aRow', row);
      geo.setAttribute('aTint', tint);
      geo.instanceCount = 0;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.customDepthMaterial = shadow;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      this.layers.set(name, { mesh, geo, row, tint, n: 0 });
    }
  }

  begin(): void {
    this.rows = 0;
    for (const l of this.layers.values()) l.n = 0;
  }

  get full(): boolean {
    return this.rows >= CROWD;
  }

  /** `matrices`: column-major skinning matrices, 16 floats per bone. `shade` darkens the clothes; for civilians it's 2 and up, their looks, for operators 20 and up. */
  add(models: readonly (string | null)[], matrices: Float32Array, tint: THREE.Color, shade: number): void {
    if (this.full) return;
    const r = this.rows++;
    const d = this.data;
    let o = r * WIDTH * 4;
    for (let b = 0; b < BONES; b++) {
      const s = b * 16;
      for (let k = 0; k < 3; k++, o += 4) {
        d[o] = matrices[s + k];
        d[o + 1] = matrices[s + 4 + k];
        d[o + 2] = matrices[s + 8 + k];
        d[o + 3] = matrices[s + 12 + k];
      }
    }
    for (const name of models) {
      if (!name) continue;
      const l = this.layers.get(name)!;
      l.row.setX(l.n, r);
      l.tint.setXYZW(l.n++, tint.r, tint.g, tint.b, shade);
    }
  }

  end(): void {
    if (this.rows) this.tex.needsUpdate = true;
    for (const { mesh, geo, row, tint, n } of this.layers.values()) {
      geo.instanceCount = n;
      mesh.visible = n > 0;
      if (n) row.needsUpdate = tint.needsUpdate = true;
    }
  }
}
