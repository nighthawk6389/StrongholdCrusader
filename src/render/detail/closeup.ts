import * as THREE from 'three';
import type { Sim, SimEvent } from '../../sim/sim';
import { STRUCTURE_DEFS } from '../../sim/structures';
import type { GroundSurface } from '../ground';
import type { ShaderGate } from '../gate';
import type { BrushRenderer } from '../brush';
import { houseNames, type HouseRenderer } from '../houses';
import { propModels, type PropRenderer } from '../props';
import type { StructureRenderer } from '../structures';
import type { Scatter, TreeRenderer, WaterRenderer } from '../terrain';
import type { UnitRenderer } from '../units';
import type { Fx } from '../fx';
import { BattleDetail } from './battle';
import { detailMaterial, detailUniforms } from './detailMaterial';
import { CloseFort } from './fort';
import { GroundDetail } from './groundDetail';
import { LodView } from './lod';
import { RICH } from '../rich/look';
import { CAMP_NAMES, CLOSE_NAMES, countryNames, loadModels, OPERATOR_NAMES, WORLD_NAMES, type Models } from './models';
import { DetailVehicles } from './motor';
import { OasisDetail } from './oasis';
import { bakeSand } from './sandTexture';
import { setSky } from './sky';
import { loadMoves } from './moves';
import { CloseSoldiers, type CloseView } from './soldiers';
import { bakeSteps } from './surfaces';

/** The parts of the scene that get detailed models. */
export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  gate: ShaderGate;
  structures: StructureRenderer;
  trees: TreeRenderer;
  scatter: Scatter;
  props: PropRenderer;
  houses: HouseRenderer;
  brush: BrushRenderer;
  water: WaterRenderer;
  units: UnitRenderer;
  fx: Fx;
  ground: GroundSurface;
  /** Size of the surface textures, in pixels. */
  surfaces: number;
}

/**
 * The detailed look of the high quality setting. Detailed buildings, vehicles, trees and rocks replace the
 * plain ones in every view, and people get the sculpted model wherever they're big enough on screen; while
 * you control someone directly there are also dressed walls, ground litter and tracks (`k` eases 0→1 as
 * you take control). Models are made on workers and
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
  private battle: BattleDetail | null = null;
  private ground: GroundDetail;
  private bake: Generator<void, void, void> | null;

  constructor(
    private sim: Sim,
    renderer: THREE.WebGLRenderer,
    private stage: Stage,
  ) {
    this.close = stage.ground.closeUp;
    this.ground = new GroundDetail(sim, stage.scatter.scrub);
    this.group.add(this.ground.group);
    this.bake = this.textures(renderer);
    // These can be built while the models are being made.
    void stage.gate.prime([this.samples()]);
    let world = false;
    this.names = [...WORLD_NAMES, ...countryNames([...propModels(sim.map), ...houseNames(sim.map)]), ...(RICH.on ? CAMP_NAMES : [])];
    const start = (): void => {
      if (!world || this.bake) return;
      const oasis = new OasisDetail(sim.map, this.models);
      const battle = new BattleDetail(sim, this.models);
      // Build the shaders in the background, or the first look would stutter.
      void stage.gate.prime([oasis.group, battle.group]).then(() => {
        this.oasis = oasis;
        this.battle = battle;
        this.dress();
      });
    };
    this.onBaked = start;
    loadModels(this.names, this.models, () => {
      world = true;
      start();
    });
    // People need both of these, made side by side.
    let half = false;
    const people = (): void => {
      if (!half) return void (half = true);
      const soldiers = new CloseSoldiers(sim, this.models, this.view);
      const fort = new CloseFort(sim, this.models, stage.ground.material);
      soldiers.onStep = (x, z, h, left) => this.ground.step(x, z, h, left);
      soldiers.onFoot = (id, x, z, hard) => this.onFoot?.(id, x, z, hard);
      void stage.gate.prime([soldiers.crowd.group, this.ground.group]).then(() => {
        this.group.add(soldiers.crowd.group, fort.group, this.ground.group);
        this.soldiers = soldiers;
        this.fort = fort;
      });
      // Until the recorded movement is there (or if it never comes) they move by sums.
      void loadMoves().then((set) => set && soldiers.animate(set));
    };
    loadModels(CLOSE_NAMES, this.models, people);
    loadModels(OPERATOR_NAMES, this.models, people);
  }
  /** Somebody's boot comes down (for the sound of it). */
  onFoot: ((id: number, x: number, z: number, hard: boolean) => void) | null = null;
  /** The detailed world has just taken the plain one's place. */
  onDressed: ((models: Models) => void) | null = null;
  private onBaked: () => void;
  /** The models this map's world is made of. */
  private names: string[];
  private dir = new THREE.Vector3();

  /** One of every kind of thing the detailed material is used for, so all its shader versions get built. */
  private samples(): THREE.Group {
    const g = new THREE.Group();
    const geo = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aMat', 2]] as const) geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(size * 3), size));
    const add = (mat: THREE.Material, count: number, color = false): void => {
      const m = count ? new THREE.InstancedMesh(geo, mat, count) : new THREE.Mesh(geo, mat);
      if (color) (m as THREE.InstancedMesh).setColorAt(0, new THREE.Color(1, 1, 1));
      m.castShadow = m.receiveShadow = true;
      g.add(m);
    };
    for (const far of [false, true]) {
      add(detailMaterial({ far }), 0);
      add(detailMaterial({ far, side: THREE.DoubleSide }), 0);
      add(detailMaterial({ far }), 1);
      add(detailMaterial({ far }), 1, true);
      add(detailMaterial({ far, local: true }), 1);
    }
    add(detailMaterial({ far: true, local: true }), 1, true);
    return g;
  }

  private dress(): void {
    const { structures, trees, scatter, units, water, ground, fx } = this.stage;
    structures.dress(this.models);
    trees.dress(this.models);
    scatter.dress(this.models);
    this.stage.props.dress(this.models);
    this.stage.houses.dress(this.models);
    this.stage.brush.dress(this.models);
    units.dress();
    water.retire();
    ground.dress();
    const motor = new DetailVehicles(this.sim, this.models);
    this.motor = motor;
    this.battle!.act = (id, f) => this.soldiers?.drop(id, f) ?? 0;
    this.battle!.shoulder = (f) => this.soldiers?.shoulder(f);
    fx.dress(this.battle!, (id) => motor.wreck(id));
    this.group.add(motor.group, this.oasis!.group, this.battle!.group);
    this.dressed = true;
    this.onDressed?.(this.models);
  }

  get ready(): boolean {
    return this.soldiers !== null && this.dressed;
  }

  /** 0..1: how much of the detailed world has been made. */
  get progress(): number {
    return (this.models.size / (this.names.length + CLOSE_NAMES.length + OPERATOR_NAMES.length)) * 0.7 + (this.bake ? 0 : 0.2) + (this.dressed ? 0.05 : 0) + (this.soldiers ? 0.05 : 0);
  }

  /** Do the next bit of work that has to happen on the page itself. */
  prepare(): void {
    if (!this.bake || !this.bake.next().done) return;
    this.bake = null;
    this.onBaked();
  }

  /** Draws the surface textures, a step at a time. */
  private *textures(renderer: THREE.WebGLRenderer): Generator<void, void, void> {
    this.stage.ground.grit.value = yield* bakeSand(renderer);
    detailUniforms.tSurf.value = yield* bakeSteps(renderer, this.stage.surfaces);
  }

  /** True while this unit is drawn in detail, so its plain model must not be. */
  drawsUnit = (id: number): boolean => this.soldiers !== null && this.soldiers.has(id);

  /** Draws vehicles and drones, once their models are there. */
  get vehicles(): DetailVehicles | null {
    return this.motor;
  }

  /** Where the end of a detailed soldier's cigarette is, or null. */
  ember(id: number): THREE.Vector3 | null {
    return this.soldiers?.ember(id) ?? null;
  }

  /** Shots leave from the detailed gun's muzzle rather than from the plain model's. */
  adjust(events: SimEvent[]): SimEvent[] {
    for (const e of events) if (e.type === 'structureAdded' || e.type === 'structureRemoved' || e.type === 'upgraded') this.fort?.invalidate();
    if (!this.dressed) return events;
    for (const e of events) {
      if (e.type !== 'structureDestroyed') continue;
      const { w, h } = STRUCTURE_DEFS[e.kind];
      if (e.kind === 'wall' || w * h >= 4) this.battle!.heap(e.x, e.z, w, h);
    }
    return events.map((e) => {
      if (e.type !== 'shot' || e.unit < 0) return e;
      let m = this.motor?.muzzle(e.unit) ?? null;
      if (this.soldiers) {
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
  update(on: boolean, light: { day: number; lamps: number; sunDir: THREE.Vector3 }, height: number, v: CloseView): void {
    this.prepare();
    const want = on && this.ready ? 1 : 0;
    this.k += (want - this.k) * (1 - Math.exp(-6 * v.dt));
    if (Math.abs(want - this.k) < 0.01) this.k = want;
    // The sand shows its grain when you zoom in from above, too.
    const { camera } = this.stage;
    const far = Math.max(1, camera.position.y / Math.max(0.25, -camera.getWorldDirection(this.dir).y));
    const zoomed = height / (2 * Math.tan((camera.fov * Math.PI) / 360)) / far;
    this.close.value = Math.max(this.k, 0.85 * THREE.MathUtils.smoothstep(zoomed, 38, 85));
    this.ground.trackUnits(v.gameDt, v.visible, this.drawsUnit);
    if (this.dressed) {
      detailUniforms.uTime.value += v.gameDt;
      detailUniforms.uLamps.value = light.lamps;
      this.view.update(this.stage.camera, height, (this.stage.scene.fog as THREE.Fog | null)?.far);
      this.stage.structures.lod(this.view, v.gameDt);
      if (this.soldiers) {
        this.soldiers.crowd.bold.value = 1 - this.k;
        // Goggles come down over the eyes at dusk and go up again at dawn.
        const { goggles } = this.soldiers.crowd;
        const down = light.day < 0.45 ? 1 : light.day > 0.55 ? 0 : Math.round(goggles.value);
        goggles.value += (down - goggles.value) * (1 - Math.exp(-5 * v.dt));
        this.soldiers.update(v);
      }
      this.battle!.update(v.dt, v.gameDt, v.alpha, (x, y, z) => this.view.scale(x, y, z) > 55, v.camera, this.soldiers?.lay ?? null);
      this.soldiers?.end();
      this.stage.trees.lod(this.view);
      this.stage.scatter.lod(this.view);
      this.stage.props.lod(this.view);
      this.stage.brush.lod(this.view);
      this.oasis!.lod(this.view, this.sim.structures.length);
      setSky(light.day, light.sunDir);
    }
    if (this.k > 0 && this.fort) {
      this.fort.update(v.camera);
      this.ground.update(v.camera, v.gameDt);
    } else {
      if (this.fort) this.fort.group.visible = false;
      this.ground.hide();
    }
  }
}
