import * as THREE from 'three';
import type { Sim, SimEvent } from '../../sim/sim';
import type { GroundSurface } from '../ground';
import type { StructureRenderer } from '../structures';
import type { Scatter, TreeRenderer, WaterRenderer } from '../terrain';
import type { UnitRenderer } from '../units';
import { detailMaterial, detailUniforms } from './detailMaterial';
import { CloseFort } from './fort';
import { GroundDetail } from './groundDetail';
import { LodView } from './lod';
import { CLOSE_NAMES, loadModels, WORLD_NAMES, type Models } from './models';
import { DetailVehicles } from './motor';
import { OasisDetail } from './oasis';
import { bakeSand } from './sandTexture';
import { CloseSoldiers, type CloseView } from './soldiers';
import { bakeSteps } from './surfaces';

/** A soft sky-and-sand reflection for metal, glass, goggles and helmets. */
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

/** The parts of the scene that get detailed models. */
export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  structures: StructureRenderer;
  trees: TreeRenderer;
  scatter: Scatter;
  water: WaterRenderer;
  units: UnitRenderer;
  ground: GroundSurface;
  /** The picture goes through post-processing (an HDR target) rather than straight to the screen. */
  hdr: boolean;
  /** Size of the surface textures, in pixels. */
  surfaces: number;
}

/**
 * The detailed look of the high quality setting. Detailed buildings, vehicles, trees and rocks replace the
 * plain ones in every view; while you control someone directly there are also sculpted soldiers, dressed
 * walls, ground litter and tracks (`k` eases 0→1 as you take control). Models are made on workers and
 * textures a frame at a time when the match starts; until they're ready the plain view is used.
 */
export class CloseUp {
  readonly group = new THREE.Group();
  readonly view = new LodView();
  k = 0;
  /** The detailed world is on screen. */
  dressed = false;
  private models: Models = new Map();
  private close: { value: number };
  private soldiers: CloseSoldiers | null = null;
  private fort: CloseFort | null = null;
  private motor: DetailVehicles | null = null;
  private oasis: OasisDetail | null = null;
  private ground: GroundDetail;
  private env: THREE.Texture;
  private bake: Generator<void, THREE.Texture, void> | null;

  constructor(
    private sim: Sim,
    private renderer: THREE.WebGLRenderer,
    private stage: Stage,
  ) {
    this.close = stage.ground.closeUp;
    stage.ground.grit.value = bakeSand(renderer);
    this.ground = new GroundDetail(sim, stage.scatter.scrub);
    this.group.add(this.ground.group);
    this.env = skyReflection(renderer);
    this.bake = bakeSteps(renderer, stage.surfaces);
    let world = false;
    const start = (): void => {
      if (!world || this.bake) return;
      const oasis = new OasisDetail(sim.map, this.models);
      const warm = this.samples();
      warm.add(oasis.group);
      void this.warmUp(warm).then(() => {
        this.oasis = oasis;
        this.dress();
      });
    };
    this.onBaked = start;
    loadModels(WORLD_NAMES, this.models, () => {
      world = true;
      start();
    });
    loadModels(CLOSE_NAMES, this.models, () => {
      const soldiers = new CloseSoldiers(sim, this.models);
      const fort = new CloseFort(sim, this.models, stage.ground.material);
      soldiers.onStep = (x, z, h, left) => this.ground.step(x, z, h, left);
      const warm = new THREE.Group();
      warm.add(soldiers.group, this.ground.group);
      void this.warmUp(warm).then(() => {
        this.group.add(soldiers.group, fort.group, this.ground.group);
        this.soldiers = soldiers;
        this.fort = fort;
      });
    });
  }
  private onBaked: () => void;

  /** One of every kind of thing the detailed material is used for, so all its shader versions get built. */
  private samples(): THREE.Group {
    const g = new THREE.Group();
    const geo = this.models.get('b:sensor:1')!;
    const add = (mat: THREE.Material, count: number, color = false): void => {
      const m = count ? new THREE.InstancedMesh(geo, mat, count) : new THREE.Mesh(geo, mat);
      if (color) (m as THREE.InstancedMesh).setColorAt(0, new THREE.Color(1, 1, 1));
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    };
    add(detailMaterial({}), 0);
    add(detailMaterial({ side: THREE.DoubleSide }), 0);
    add(detailMaterial({}), 1);
    add(detailMaterial({}), 1, true);
    add(detailMaterial({ local: true }), 1);
    add(detailMaterial({ local: true }), 1, true);
    return g;
  }

  /**
   * Build shaders in the background, or the first look would stutter. The settings have to match the real
   * thing: same lights, same reflection map, same kind of target.
   */
  private async warmUp(g: THREE.Group): Promise<void> {
    const { scene, camera, hdr } = this.stage;
    const target = hdr ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }) : null;
    const before = this.renderer.getRenderTarget();
    const env = scene.environment;
    scene.environment = this.env;
    this.renderer.setRenderTarget(target);
    const done = this.renderer.compileAsync(g, camera, scene);
    this.renderer.setRenderTarget(before);
    scene.environment = env;
    await done;
    target?.dispose();
  }

  private dress(): void {
    const { structures, trees, scatter, units, water, ground } = this.stage;
    structures.dress(this.models);
    trees.dress(this.models);
    scatter.dress(this.models);
    units.dress();
    water.retire();
    ground.dress();
    this.motor = new DetailVehicles(this.sim, this.models);
    this.group.add(this.motor.group, this.oasis!.group);
    this.stage.scene.environment = this.env;
    this.dressed = true;
  }

  get ready(): boolean {
    return this.soldiers !== null && this.dressed;
  }

  /** True while this unit is drawn in detail, so its plain model must not be. */
  drawsUnit = (id: number): boolean => this.k > 0 && this.soldiers !== null && this.soldiers.has(id);

  /** Draws vehicles and drones, once their models are there. */
  get vehicles(): DetailVehicles | null {
    return this.motor;
  }

  /** Shots leave from the detailed gun's muzzle rather than from the plain model's. */
  adjust(events: SimEvent[]): SimEvent[] {
    for (const e of events) if (e.type === 'structureAdded' || e.type === 'structureRemoved' || e.type === 'upgraded') this.fort?.invalidate();
    if (!this.dressed) return events;
    return events.map((e) => {
      if (e.type !== 'shot' || e.unit < 0) return e;
      let m = this.motor?.muzzle(e.unit) ?? null;
      if (this.k > 0 && this.soldiers) {
        this.soldiers.noteShot(e.unit);
        m ??= this.soldiers.muzzle(e.unit);
      }
      return m ? { ...e, fromX: m.x, fromY: m.y, fromZ: m.z } : e;
    });
  }

  /**
   * `on` = someone on the ground is being controlled. Call after the camera has moved. `height` is the
   * picture's height in pixels, which decides how much detail is worth drawing.
   */
  update(on: boolean, light: { day: number; lamps: number }, height: number, v: CloseView): void {
    if (this.bake) {
      const r = this.bake.next();
      if (r.done) {
        detailUniforms.tSurf.value = r.value;
        this.bake = null;
        this.onBaked();
      }
    }
    const want = on && this.ready ? 1 : 0;
    this.k += (want - this.k) * (1 - Math.exp(-6 * v.dt));
    if (Math.abs(want - this.k) < 0.01) this.k = want;
    this.close.value = this.k;
    this.ground.trackUnits(v.gameDt, v.visible, this.drawsUnit);
    if (this.dressed) {
      detailUniforms.uTime.value += v.gameDt;
      detailUniforms.uLamps.value = light.lamps;
      this.view.update(this.stage.camera, height);
      this.stage.structures.lod(this.view);
      this.stage.trees.lod(this.view);
      this.stage.scatter.lod(this.view);
      this.oasis!.lod(this.view, this.sim.structures.length);
      this.stage.scene.environmentIntensity = 0.06 + 0.3 * light.day;
    }
    if (this.k > 0 && this.soldiers && this.fort) {
      this.soldiers.update(v);
      this.fort.update(v.camera);
      this.ground.update(v.camera, v.gameDt);
    } else {
      this.soldiers?.clear();
      if (this.fort) this.fort.group.visible = false;
      this.ground.hide();
    }
  }
}
