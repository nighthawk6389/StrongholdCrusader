import type * as THREE from 'three';
import type { ShaderGate } from './gate';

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
  /** Combinations whose shaders are built, and how many shaders the gate knew of then. */
  private ready = new Map<string, number>();
  private busy = false;

  constructor(
    private gate: ShaderGate,
    private lights: LightSet,
  ) {}

  update(need: LightNeed): void {
    const key = lightKey(need);
    if (key === this.key) return;
    // (Nothing has been drawn yet the very first time: the gate waits for those shaders itself.)
    if (!this.now || this.ready.get(key) === this.gate.version) {
      this.key = key;
      this.now = need;
      this.apply(need);
    } else if (!this.busy) {
      this.busy = true;
      const version = this.gate.version;
      const during = (build: () => void): void => {
        this.apply(need);
        build();
        this.apply(this.now!);
      };
      void this.gate.rebuild(during).then(() => {
        this.ready.set(key, version);
        this.busy = false;
      });
    }
  }

  private apply(n: LightNeed): void {
    const { sun, night, flashes, flares, floods } = this.lights;
    sun.visible = n.sun;
    for (const l of night) l.visible = n.night;
    for (const l of flashes) l.visible = n.flashes;
    for (const l of flares) l.visible = n.flares;
    floods.forEach((l, i) => (l.visible = i < n.floods));
  }
}
