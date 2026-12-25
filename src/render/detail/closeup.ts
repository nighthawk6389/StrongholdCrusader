import * as THREE from 'three';
import type { Sim, SimEvent } from '../../sim/sim';
import type { GroundSurface } from '../ground';
import type { StructureRenderer } from '../structures';
import { CloseFort } from './fort';
import { GroundDetail } from './groundDetail';
import { fortTime, weatherBuildings } from './materials';
import { loadModels } from './models';
import { bakeSand } from './sandTexture';
import { CloseSoldiers, type CloseView } from './soldiers';

/** A soft sky-and-sand reflection for gun metal, goggles and helmets. */
function skyReflection(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vD;
      void main() {
        vec3 d = normalize(vD);
        vec3 sky = mix(vec3(0.95, 0.78, 0.55), vec3(0.24, 0.38, 0.62), smoothstep(0.0, 0.6, d.y));
        vec3 sand = mix(vec3(0.62, 0.45, 0.26), vec3(0.3, 0.21, 0.12), smoothstep(0.0, -0.7, d.y));
        vec3 c = mix(sand, sky, smoothstep(-0.03, 0.03, d.y));
        c += vec3(5.0, 3.4, 1.8) * pow(max(dot(d, normalize(vec3(-0.6, 0.35, 0.5))), 0.0), 40.0);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
  scene.add(dome);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(scene, 0.02).texture;
  pm.dispose();
  dome.geometry.dispose();
  mat.dispose();
  return tex;
}

/**
 * The detailed look while you control someone directly (high quality only): sculpted soldiers, dressed
 * walls and towers, ground litter and tracks. Models are made in the background when the match starts;
 * until they're ready the plain view is used. `k` eases 0→1 as you take control.
 */
export class CloseUp {
  readonly group = new THREE.Group();
  k = 0;
  private close: { value: number };
  private soldiers: CloseSoldiers | null = null;
  private fort: CloseFort | null = null;
  private ground: GroundDetail;
  private env: THREE.Texture | null = null;

  constructor(
    sim: Sim,
    private scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    private structures: StructureRenderer,
    ground: GroundSurface,
    scrub: THREE.InstancedMesh,
    camera: THREE.Camera,
    /** The picture goes through post-processing (an HDR target) rather than straight to the screen. */
    hdr: boolean,
  ) {
    this.close = ground.closeUp;
    ground.grit.value = bakeSand(renderer);
    this.ground = new GroundDetail(sim, scrub);
    this.group.add(this.ground.group);
    weatherBuildings(structures.bodyMat, this.close);
    loadModels((models) => {
      this.soldiers = new CloseSoldiers(sim, models);
      this.soldiers.onStep = (x, z, h, left) => this.ground.step(x, z, h, left);
      this.fort = new CloseFort(sim, models, ground.material);
      this.group.add(this.soldiers.group, this.fort.group);
      this.env = skyReflection(renderer);
      // Compile the shaders now, in the background, or the first take-over would stutter. The settings
      // have to match the real thing: same reflection map, same kind of target.
      const target = hdr ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }) : null;
      const before = renderer.getRenderTarget();
      scene.environment = this.env;
      renderer.setRenderTarget(target);
      void renderer.compileAsync(this.group, camera, scene).then(() => target?.dispose());
      renderer.setRenderTarget(before);
      scene.environment = null;
    });
  }

  get ready(): boolean {
    return this.soldiers !== null;
  }

  /** True while this unit is drawn in detail, so its plain model must not be. */
  drawsUnit = (id: number): boolean => this.k > 0 && this.soldiers !== null && this.soldiers.has(id);

  /** Shots leave from the detailed rifle's muzzle rather than from the plain model's. */
  adjust(events: SimEvent[]): SimEvent[] {
    for (const e of events) if (e.type === 'structureAdded' || e.type === 'structureRemoved' || e.type === 'upgraded') this.fort?.invalidate();
    if (this.k <= 0 || !this.soldiers) return events;
    return events.map((e) => {
      if (e.type !== 'shot' || e.unit < 0) return e;
      this.soldiers!.noteShot(e.unit);
      const m = this.soldiers!.muzzle(e.unit);
      return m ? { ...e, fromX: m.x, fromY: m.y, fromZ: m.z } : e;
    });
  }

  /** `on` = someone on the ground is being controlled. Call after the camera has moved. */
  update(on: boolean, daylight: number, v: CloseView): void {
    const want = on && this.ready ? 1 : 0;
    this.k += (want - this.k) * (1 - Math.exp(-6 * v.dt));
    if (Math.abs(want - this.k) < 0.01) this.k = want;
    this.close.value = this.k;
    fortTime.value += v.gameDt;
    this.ground.trackUnits(v.gameDt, v.visible, this.drawsUnit);
    const active = this.k > 0;
    this.scene.environment = active ? this.env : null;
    this.scene.environmentIntensity = 0.06 + 0.3 * daylight;
    if (active && this.soldiers && this.fort) {
      this.soldiers.update(v);
      this.fort.update(v.camera);
      this.ground.update(v.camera, v.gameDt);
    } else {
      this.soldiers?.clear();
      if (this.fort) this.fort.group.visible = false;
      this.ground.hide();
    }
    this.structures.standIn(active && this.fort ? (id) => this.fort!.replaces(id) : null);
  }
}
