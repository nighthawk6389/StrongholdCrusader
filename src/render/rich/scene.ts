import * as THREE from 'three';
import type { Sim } from '../../sim/sim';
import type { LodView } from '../detail/lod';
import type { Models } from '../detail/models';
import type { GroundSurface } from '../ground';
import type { Particles } from '../particles';
import type { HouseRenderer } from '../houses';
import type { PropRenderer } from '../props';
import type { StructureRenderer } from '../structures';
import { Clutter } from './clutter';
import { LampField } from './lampField';
import { placeLamps, type Lamp, type LampSource } from './lamps';
import { Ruts } from './ruts';

interface World {
  structures: StructureRenderer;
  props: PropRenderer;
  houses: HouseRenderer;
  ground: GroundSurface;
  fx: { particles: Particles };
}

/** Look again this often whether anything changed (s). */
const CHECK = 0.4;

/** What the "Best" setting adds to a match: the light of its lamps and everything that lies about in a camp. */
export class RichScene {
  readonly group = new THREE.Group();
  readonly field: LampField;
  clutter: Clutter | null = null;
  private ruts: Ruts;
  private sig = '';
  private wait = 0;
  /** Fires, and how far each is due for its next flame. */
  private fires: { at: THREE.Vector3; due: number; size: number }[] = [];
  private trodden = new Set<number>();

  constructor(
    renderer: THREE.WebGLRenderer,
    private sim: Sim,
    private world: World,
  ) {
    this.group.name = 'rich';
    this.field = new LampField(renderer, sim);
    this.ruts = new Ruts(sim, world.ground);
    this.group.add(this.ruts.mesh);
  }

  /** The models are there. */
  dress(models: Models): void {
    this.clutter = new Clutter(this.sim, models);
    this.group.add(this.clutter.group);
    this.sig = '';
  }

  /** `burn`: how brightly lamps and fires burn, 0..1. */
  update(dt: number, view: LodView, burn: number): void {
    this.clutter?.update(view);
    if (burn > 0.2) this.flames(dt, view);
    this.wait -= dt;
    if (this.wait > 0 && this.sig) return;
    this.wait = CHECK;
    let sig = `${this.world.structures.outfit} ${this.clutter ? 1 : 0}`;
    for (const s of this.sim.structures) if (s.kind === 'floodlight') sig += s.powered ? 1 : 0;
    if (sig === this.sig) return;
    this.sig = sig;
    this.clutter?.lay();
    this.ruts.lay(this.clutter?.stains ?? []);
    this.tread();
    this.field.bake(this.lamps());
  }

  private flames(dt: number, view: LodView): void {
    const p = this.world.fx.particles;
    for (const f of this.fires) {
      const px = view.scale(f.at.x, f.at.y, f.at.z);
      if (px < 9 || !view.sees(f.at.x, f.at.y, f.at.z, 1)) continue;
      f.due -= dt * 26;
      while (f.due < 0) {
        f.due += 1;
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * 0.09 * f.size;
        p.tongue(f.at.x + Math.cos(a) * r, f.at.y, f.at.z + Math.sin(a) * r, f.size);
        if (px > 25 && Math.random() < 0.05) p.sparks(f.at.x, f.at.y + 0.15, f.at.z, 1);
        if (Math.random() < 0.03) p.wisp(f.at.x, f.at.y + 0.6 * f.size, f.at.z, 0, 0, 2.4);
      }
    }
  }

  /** People have gone back and forth here long before you came: paths between doors and gates. */
  private tread(): void {
    const { structures, map } = this.sim;
    const hubs = structures.filter((s) => s.kind === 'hub' || s.kind === 'hq');
    for (const s of structures) {
      if (this.trodden.has(s.id) || !(s.kind === 'gate' || s.w * s.h >= 4)) continue;
      this.trodden.add(s.id);
      const from = s.kind === 'gate' ? { x: s.tx + s.w / 2, z: s.tz + s.h / 2 } : { x: s.doorX, z: s.doorZ };
      for (const h of hubs) {
        if (h === s || h.owner !== s.owner) continue;
        const d = Math.hypot(h.doorX - from.x, h.doorZ - from.z);
        if (d > 26) continue;
        const bend = Math.sin(s.id * 7.3) * 0.12 * d;
        for (let t = 0; t <= 1; t += 0.35 / d) {
          const b = Math.sin(t * Math.PI) * bend;
          const x = from.x + (h.doorX - from.x) * t - ((h.doorZ - from.z) / d) * b;
          const z = from.z + (h.doorZ - from.z) * t + ((h.doorX - from.x) / d) * b;
          if (map.inBounds(Math.floor(x), Math.floor(z))) this.world.ground.wearAt(x, z, 0.4);
        }
      }
    }
  }

  private lamps(): Lamp[] {
    const out: Lamp[] = [];
    const from: LampSource[] = [];
    this.world.structures.lampSources(from);
    this.world.props.lampSources(from);
    this.world.houses.lampSources(from);
    this.clutter?.lamps(out, from);
    for (const s of from) placeLamps(s, out);
    this.fires = (this.clutter?.fires ?? []).map((at) => ({ at, due: 0, size: 1 }));
    for (const s of this.sim.structures) {
      if (s.kind !== 'hub') continue;
      const at = new THREE.Vector3(s.tx + s.w / 2 + 0.3, this.sim.map.heightAt(s.tx + s.w / 2, s.tz + s.h / 2) + 0.12, s.tz + s.h / 2 + 0.45);
      this.fires.push({ at, due: 0, size: 1.2 });
      out.push({ x: at.x, y: at.y + 0.4, z: at.z, nx: 0, ny: 0, nz: 0, r: 3.4, g: 1.25, b: 0.3, reach: 9, fire: 1 });
    }
    // Floodlights spill some of their light round their own foot.
    for (const f of this.world.structures.floodlights) {
      if (!this.sim.structureById(f.id)?.powered) continue;
      const d = f.to.clone().sub(f.from).setY(0).normalize();
      out.push({ x: f.from.x + d.x * 0.5, y: f.from.y - 0.1, z: f.from.z + d.z * 0.5, nx: d.x * 0.7, ny: -0.7, nz: d.z * 0.7, r: 3.4, g: 2.3, b: 1.3, reach: 8, fire: 0 });
    }
    return out;
  }
}
