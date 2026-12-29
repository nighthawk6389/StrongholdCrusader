import * as THREE from 'three';

/** Where we're looking from this frame, for choosing model versions and leaving out what's off screen. */
export class LodView {
  readonly eye = new THREE.Vector3();
  /** Screen pixels a one-unit thing covers at a distance of one unit. */
  pixels = 1000;
  /** Goes up whenever the camera has moved enough for the lists to be worth redoing. */
  version = 0;
  /** >1 switches to the light versions sooner (set when frames come out slow). */
  bias = 1;
  private frustum = new THREE.Frustum();
  private m = new THREE.Matrix4();
  private at = new THREE.Vector3(1e9, 0, 0);
  private dir = new THREE.Vector3();
  private now = new THREE.Vector3();
  private px = 0;
  private far = Infinity;

  /** `far`: how deep into the picture anything can be made out (the fog has closed by then). */
  update(camera: THREE.PerspectiveCamera, height: number, far = Infinity): void {
    camera.updateMatrixWorld();
    this.eye.copy(camera.position);
    this.pixels = height / (2 * Math.tan((camera.fov * Math.PI) / 360));
    camera.getWorldDirection(this.now);
    const step = Math.max(0.4, this.eye.y * 0.03);
    const px = this.pixels / this.bias;
    if (this.eye.distanceTo(this.at) < step && this.now.dot(this.dir) > 0.9994 && Math.abs(px / this.px - 1) < 0.05 && !(Math.abs(far / this.far - 1) > 0.04)) return;
    this.at.copy(this.eye);
    this.dir.copy(this.now);
    this.px = px;
    this.far = far;
    this.version++;
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  }

  /** Could something at this point, or its shadow, be on screen? */
  sees(x: number, y: number, z: number, r: number): boolean {
    // Generous: shadows fall into the picture from outside it, and we don't re-check on every small move.
    const reach = -(r + 5);
    if ((x - this.at.x) * this.dir.x + (y - this.at.y) * this.dir.y + (z - this.at.z) * this.dir.z > this.far - reach) return false;
    for (const p of this.frustum.planes) if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < reach) return false;
    return true;
  }

  /** Pixels per unit at a point: how much detail is worth drawing there. */
  scale(x: number, y: number, z: number): number {
    return this.pixels / this.bias / Math.max(0.5, Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z));
  }
}

export interface FieldItem {
  /** Which model. */
  variant: number;
  matrix: THREE.Matrix4;
  color?: THREE.Color;
  /** Rough size. */
  r: number;
  hidden?: boolean;
}

/**
 * Many copies of a few models (trees, boulders, wall tiles) spread over the map. Only those that can be
 * seen are sent to the graphics card, near ones as the full model and far ones as the light version.
 */
export class LodField {
  readonly group = new THREE.Group();
  private items: FieldItem[] = [];
  private meshes: THREE.InstancedMesh[][] = [];
  private seen = -1;
  private dirty = true;
  private least: number;

  constructor(
    /** Per variant: the full model, then the light one (or the same one twice). */
    private models: [THREE.BufferGeometry, THREE.BufferGeometry][],
    /** For the full models and for the light ones. */
    private materials: [THREE.Material, THREE.Material],
    /** Pixels per unit above which the full model is used. */
    private near: number,
    private opts: { cast?: boolean; farCast?: boolean; least?: number } = {},
  ) {
    // Below this many pixels per unit it isn't drawn at all.
    this.least = opts.least ?? 0;
  }

  set(items: FieldItem[]): void {
    this.items = items;
    this.dirty = true;
    const colored = items.some((i) => i.color);
    this.models.forEach(([a, b], v) => {
      const need = items.reduce((n, i) => n + (i.variant === v ? 1 : 0), 0);
      const old = this.meshes[v];
      if (old && old[0].instanceMatrix.count >= need) return;
      for (const m of old ?? []) {
        this.group.remove(m);
        m.dispose();
      }
      this.meshes[v] = [a, b].map((g, lod) => {
        const im = new THREE.InstancedMesh(g, this.materials[lod], Math.max(4, Math.ceil(need * 1.25)));
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (colored) im.setColorAt(0, new THREE.Color(1, 1, 1));
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = (this.opts.cast ?? true) && (lod === 0 || (this.opts.farCast ?? true));
        im.receiveShadow = true;
        this.group.add(im);
        return im;
      });
    });
  }

  /** The full model of everything in it, and where it stands. */
  sources(out: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]): void {
    for (const it of this.items) if (!it.hidden) out.push({ geometry: this.models[it.variant][0], matrix: it.matrix });
  }

  hide(index: number): void {
    if (this.items[index]) this.items[index].hidden = true;
    this.dirty = true;
  }

  /** Some items' `hidden` changed. */
  touch(): void {
    this.dirty = true;
  }

  update(view: LodView): void {
    if (!this.dirty && this.seen === view.version) return;
    this.dirty = false;
    this.seen = view.version;
    for (const pair of this.meshes) for (const m of pair) m.count = 0;
    const shown: { it: FieldItem; px: number }[] = [];
    for (const it of this.items) {
      if (it.hidden) continue;
      const e = it.matrix.elements;
      if (!view.sees(e[12], e[13], e[14], it.r)) continue;
      const px = view.scale(e[12], e[13], e[14]);
      if (px < this.least) continue;
      shown.push({ it, px });
    }
    // Nearest first: whatever ends up behind them is then never coloured in.
    shown.sort((a, b) => b.px - a.px);
    for (const { it, px } of shown) {
      const m = this.meshes[it.variant][px > this.near ? 0 : 1];
      if (it.color) m.setColorAt(m.count, it.color);
      m.setMatrixAt(m.count++, it.matrix);
    }
    for (const pair of this.meshes) {
      for (const m of pair) {
        m.visible = m.count > 0;
        if (!m.count) continue;
        for (const [a, size] of [[m.instanceMatrix, 16], [m.instanceColor, 3]] as const) {
          if (!a) continue;
          a.clearUpdateRanges();
          a.addUpdateRange(0, m.count * size);
          a.needsUpdate = true;
        }
      }
    }
  }

  dispose(): void {
    for (const pair of this.meshes) for (const m of pair) m.dispose();
    this.group.removeFromParent();
  }
}
