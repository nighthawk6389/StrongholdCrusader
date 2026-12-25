import * as THREE from 'three';

/** What has to shine right now. */
export interface LightNeed {
  sun: boolean;
  /** Moon and flashlight. */
  night: boolean;
  /** Muzzle flashes and blasts lighting up their surroundings. */
  flashes: boolean;
  flares: boolean;
  /** Real spotlights for floodlights. */
  floods: number;
}

export interface LightSet {
  sun: THREE.Light;
  night: THREE.Light[];
  flashes: THREE.Light[];
  flares: THREE.Light[];
  floods: THREE.Light[];
}

export const lightKey = (n: LightNeed): string => [n.sun, n.night, n.flashes, n.flares].map(Number).join('') + n.floods;

/** Round up, so building one more floodlight rarely calls for new shaders. */
export const floodSteps = (count: number, max: number): number => (count <= 0 ? 0 : count <= max / 2 ? Math.ceil(max / 2) : max);

/**
 * Every light in the scene is worked out for every pixel, even while it's switched off: leaving out the
 * ones that can't matter (floodlights at noon, the sun at midnight) saves a good part of each frame. But
 * the graphics card needs a different shader for each combination, and building those takes a moment, so
 * a new combination is built in the background first and only then switched to.
 */
export class LightRig {
  private key = '';
  private now: LightNeed | null = null;
  private ready = new Set<string>();
  private busy = false;
  private target: THREE.WebGLRenderTarget | null;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.Camera,
    private lights: LightSet,
    /** The picture is drawn into an HDR target (that also takes a different shader). */
    hdr: boolean,
  ) {
    this.target = hdr ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }) : null;
  }

  update(need: LightNeed): void {
    const key = lightKey(need);
    if (key === this.key) return;
    // The very first frame has to build its shaders anyway.
    if (!this.now || this.ready.has(key)) {
      this.ready.add(key);
      this.key = key;
      this.now = need;
      this.apply(need);
    } else if (!this.busy) {
      this.busy = true;
      void this.build(this.scene, need).then(() => {
        this.ready.add(key);
        this.busy = false;
      });
    }
  }

  /** Get the shaders of something new ready for the current lights before it's shown. */
  async prepare(what: THREE.Object3D): Promise<void> {
    if (this.now) await this.build(what, this.now);
    // The other combinations haven't seen the new materials yet.
    this.ready = new Set([this.key]);
  }

  private apply(n: LightNeed): void {
    const { sun, night, flashes, flares, floods } = this.lights;
    sun.visible = n.sun;
    for (const l of night) l.visible = n.night;
    for (const l of flashes) l.visible = n.flashes;
    for (const l of flares) l.visible = n.flares;
    floods.forEach((l, i) => (l.visible = i < n.floods));
  }

  private async build(what: THREE.Object3D, need: LightNeed): Promise<void> {
    const r = this.renderer;
    const before = r.getRenderTarget();
    this.apply(need);
    r.setRenderTarget(this.target);
    r.compile(what, this.camera, this.scene);
    r.setRenderTarget(before);
    if (this.now) this.apply(this.now);
    const programs = [...((r.info.programs ?? []) as unknown as { isReady?: () => boolean }[])];
    while (programs.some((p) => p.isReady && !p.isReady())) await new Promise((done) => setTimeout(done, 25));
  }
}
