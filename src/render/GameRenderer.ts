import * as THREE from 'three';
import type { Sim, SimEvent } from '../sim/sim';
import { Habit } from '../sim/habits';
import { breathingOut, drawing, toMouth } from './smoking';
import { CameraDirector, OtsCameraRig, RtsCameraRig } from './cameras';
import { getSettings } from '../game/settings';
import { DayNight } from './daynight';
import { floodSteps, LightRig, type LightNeed } from './lights';
import { ShaderGate } from './gate';
import { gunOf, KNEEL_CLIMB } from '../sim/guns';
import { Posture } from '../sim/units';
import { ViewCones } from './cones';
import { SpotRings } from './spots';
import { ThrownView, type ThrowAim } from './thrown';
import { Rounds } from './rounds';
import { RopeRenderer } from './ropes';
import { Sandstorm } from './storm';
import { isWeak, noGraphicsCard } from './device';
import { Governor, stepFor, STEPS } from './governor';
import { Fx } from './fx';
import { STRUCTURE_DEFS, maxHp, type Structure, type StructureKind } from '../sim/structures';
import { PlacementGhost, SelectionFrame, StructureRenderer, WallLineGhost } from './structures';
import { buildSkirt, buildTerrain, Scatter, TreeRenderer, WaterRenderer } from './terrain';
import { GroundSurface } from './ground';
import { PostFx } from './post';
import { BrushRenderer } from './brush';
import { SIGHT } from './detail/detailMaterial';
import { LodView } from './detail/lod';
import { HouseRenderer } from './houses';
import { PropRenderer } from './props';
import { SightMap } from './sight';
import { Layer, SKY, STOREY } from '../sim/map';
import { CloseUp } from './detail/closeup';
import { RICH } from './rich/look';
import { setAir } from './rich/air';
import { RichScene } from './rich/scene';
import { UNIT_TYPES } from '../sim/unitTypes';
import { UnitRenderer } from './units';

export interface Quality {
  name: 'low' | 'high';
  pixelRatio: number;
  antialias: boolean;
  shadows: boolean;
  maxFloodlights: number;
  /** Post-processing: ambient occlusion, bloom, colour grade (high quality only, can be switched off). */
  post: boolean;
  /** Detailed soldiers, walls and ground while controlling someone (high quality only, can be switched off). */
  closeUp: boolean;
  /** Size of the detailed models' surface textures. */
  surfaces: number;
  /** The "Best" setting, for strong computers: light from every lamp, haze, a real sky, camps full of things. */
  rich: boolean;
}

/** `spare`: the last start hung at high quality, so whatever is chosen, start with low this time. */
export function detectQuality(spare = false): Quality {
  const params = new URLSearchParams(location.search);
  const chosen = getSettings().quality;
  const forced = params.get('quality') ?? (spare ? 'low' : chosen === 'auto' ? null : chosen);
  const coarse = matchMedia('(pointer: coarse)').matches;
  const low = forced ? forced === 'low' : coarse || (navigator.hardwareConcurrency ?? 8) <= 4 || isWeak() || noGraphicsCard();
  const post = params.get('post') ? params.get('post') === '1' : getSettings().effects;
  const closeUp = params.get('closeup') ? params.get('closeup') === '1' : getSettings().closeUp;
  const surfaces = Number(params.get('surf')) || 1024;
  const rich = forced === 'best';
  return low
    ? { name: 'low', pixelRatio: Math.min(devicePixelRatio, 1.5), antialias: false, shadows: false, maxFloodlights: 4, post: false, closeUp: false, surfaces, rich: false }
    : { name: 'high', pixelRatio: Math.min(devicePixelRatio, 2), antialias: true, shadows: true, maxFloodlights: 8, post: post || rich, closeUp: closeUp || rich, surfaces, rich };
}

export interface FrameState {
  alpha: number;
  dt: number;
  /** Game time this frame (0 while paused; scaled by game speed). Defaults to dt. */
  gameDt?: number;
  selected: ReadonlySet<number>;
  /** Possessed unit id or -1. */
  controlled: number;
  /** Gun tower / searchlight being aimed by hand, or -1. */
  controlledStruct: number;
  events: SimEvent[];
}

/** Start with the plain world if the detailed one takes longer than this to make (ms). */
const DETAIL_PATIENCE = 15_000;

export interface Loading {
  /** 0..1 */
  progress: number;
  step: string;
  /** Everything is ready: the next frame can be shown. */
  done: boolean;
  /** Timed at full quality while loading (ms per frame), once done. */
  frameMs?: number;
}

export class GameRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly rts: RtsCameraRig;
  readonly ots: OtsCameraRig;
  readonly director: CameraDirector;
  readonly units: UnitRenderer;
  readonly ropes: RopeRenderer;
  readonly storm = new Sandstorm();
  /** Enemies' fields of view, shown while special forces are selected or under control. */
  readonly cones: ViewCones;
  private readonly spots: SpotRings;
  private readonly thrown: ThrownView;
  /** What the player is about to throw (null = nothing). */
  throwAim: ThrowAim | null = null;
  /** Shots, spread out into the rounds they stand for. */
  readonly rounds = new Rounds((i) => this.sim.units.kind[i]);
  readonly fx: Fx;
  readonly dayNight: DayNight;
  readonly terrain: THREE.Group;
  readonly ground: GroundSurface;
  readonly water: WaterRenderer;
  readonly lights: LightRig;
  /** Keeps new shaders from freezing the page. */
  readonly gate: ShaderGate;
  /** High-quality post-processing, or null (plain render). */
  readonly post: PostFx | null;
  /** The detailed direct-control look, or null when it's off. */
  readonly closeUp: CloseUp | null;
  readonly structures: StructureRenderer;
  readonly trees: TreeRenderer;
  readonly rich: RichScene | null;
  private scatter: Scatter;
  readonly props: PropRenderer;
  readonly houses: HouseRenderer;
  /** Clicking on a house with rooms: on its roof (1) or in its rooms (0)? */
  floorWanted: (house: number) => number = () => 0;
  private brush: BrushRenderer;
  /** What your side can see of the ground (the big maps only). */
  readonly sight: SightMap | null;
  /** Below the lowest ground there is. */
  private bottom = -6;
  /** For leaving out what's off screen while the plain models are in use. */
  private plainView = new LodView();
  readonly ghost: PlacementGhost;
  readonly wallGhost: WallLineGhost;
  readonly selectionFrame: SelectionFrame;
  /** Viewing team (enemies it can't see are hidden). */
  team = 1;
  /** True while looking through night-vision optics. */
  nvg = false;
  /** Player's night-vision switch (N). */
  nvgEnabled = true;

  private raycaster = new THREE.Raycaster();
  private rallyFlag = rallyFlag();
  private ndc = new THREE.Vector2();
  private eye = new THREE.Vector3();
  private look = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  /** Sim tick of the last ground-wear pass. */
  private wearTick = 0;
  private clock = 0;
  /** Draws less when frames take too long (null = always draw everything, e.g. for pictures). */
  private governor: Governor | null = new URLSearchParams(location.search).has('scale') ? null : new Governor();
  private lastFrame = 0;
  private step = STEPS[0];
  private aimBlur = 0;
  private sneaks: number[] = [];

  constructor(
    readonly canvas: HTMLCanvasElement,
    private sim: Sim,
    readonly quality: Quality,
  ) {
    // (Before anything is made: the shaders come out differently.)
    RICH.on = quality.rich;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      // (With post-processing the scene has its own multisampled target; the screen itself needs none.)
      antialias: quality.antialias && !quality.post,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(quality.pixelRatio);
    // (Asking for errors means waiting for every shader; add ?debug to see them in a released build.)
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV || new URLSearchParams(location.search).has('debug');
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
    this.scene.background = new THREE.Color(0xdcccab);

    this.ground = new GroundSurface(sim.map, quality.name);
    this.terrain = buildTerrain(sim.map, this.ground);
    this.water = new WaterRenderer(sim.map);
    const scatter = (this.scatter = new Scatter(sim.map));
    this.scene.add(this.terrain, buildSkirt(sim.map, this.ground), this.water.group, scatter.group);
    this.trees = new TreeRenderer(sim.map);
    this.props = new PropRenderer(sim.map);
    this.houses = new HouseRenderer(sim);
    this.brush = new BrushRenderer(sim.map, quality.name === 'high');
    this.scene.add(this.trees.group, this.props.group, this.houses.group, this.brush.group);
    this.sight = sim.map.relief ? new SightMap(sim.map, sim.vision, this.houses) : null;
    SIGHT.tSight.value = this.sight?.texture ?? null;
    SIGHT.uSightK.value = 0;
    SIGHT.uSightSize.value.set(sim.map.width, sim.map.height);
    for (const h of sim.map.heights) this.bottom = Math.min(this.bottom, h - 1);
    this.structures = new StructureRenderer(sim, quality.maxFloodlights);
    this.scene.add(this.structures.group);
    this.ghost = new PlacementGhost(sim);
    this.wallGhost = new WallLineGhost(sim);
    this.selectionFrame = new SelectionFrame(sim);
    this.scene.add(this.ghost.group, this.wallGhost.mesh, this.selectionFrame.group, this.rallyFlag);

    this.units = new UnitRenderer(sim, quality.shadows);
    this.scene.add(this.units.group);
    this.ropes = new RopeRenderer(sim, quality.shadows);
    this.scene.add(this.ropes.group, this.storm.group);
    this.cones = new ViewCones(sim);
    this.scene.add(this.cones.mesh);
    this.spots = new SpotRings(sim.map);
    this.scene.add(this.spots.mesh);
    this.thrown = new ThrownView(sim);
    this.scene.add(this.thrown.group);
    this.fx = new Fx(sim.map, (i) => sim.units.kind[i], quality.name === 'low');
    this.scene.add(this.fx.group);
    this.dayNight = new DayNight(this.scene, this.structures, quality.shadows);

    this.rts = new RtsCameraRig(sim.map);
    this.ots = new OtsCameraRig(sim.map);
    this.director = new CameraDirector(this.camera);
    this.post = quality.post ? new PostFx(this.renderer, this.scene, this.camera) : null;
    this.gate = new ShaderGate(this.renderer, this.scene, this.camera, () => this.post?.target ?? null);
    this.lights = new LightRig(this.gate, {
      sun: this.dayNight.sun,
      night: [this.dayNight.moon, this.dayNight.flashlight],
      flashes: [this.fx.muzzleLight, this.fx.blastLight],
      flares: this.fx.flareLights,
      floods: this.structures.lights,
    });
    this.closeUp = quality.closeUp
      ? new CloseUp(sim, this.renderer, { scene: this.scene, camera: this.camera, gate: this.gate, structures: this.structures, trees: this.trees, scatter, props: this.props, houses: this.houses, brush: this.brush, water: this.water, units: this.units, fx: this.fx, ground: this.ground, surfaces: quality.surfaces })
      : null;
    if (this.closeUp) this.scene.add(this.closeUp.group);
    this.rich = quality.rich ? new RichScene(this.renderer, sim, this) : null;
    if (this.rich) {
      this.scene.add(this.rich.group);
      this.closeUp!.onDressed = (models) => this.rich!.dress(models);
    }
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Keep the frame rate up by drawing less when it drops. */
  private keepPace(): void {
    const now = performance.now();
    const took = now - this.lastFrame;
    this.lastFrame = now;
    const g = getSettings().steady ? this.governor : null;
    if (g) g.frame(took);
    this.setStep(STEPS[g?.level ?? 0]);
  }

  private setStep(step: (typeof STEPS)[number]): void {
    if (step === this.step) return;
    this.step = step;
    if (this.post) {
      this.post.setScale(step.scale);
      this.post.skipBlur = !step.blur;
    } else {
      this.renderer.setPixelRatio(this.quality.pixelRatio * step.scale);
      this.resize();
    }
    if (this.closeUp) this.closeUp.view.bias = step.bias;
  }

  /** Which lights matter right now (`near`: looking at the world from the ground). */
  private lightNeed(near: boolean): LightNeed {
    const dark = this.dayNight.night > 0.02;
    return {
      // (On the best setting the moon takes its place.)
      sun: this.quality.rich || this.dayNight.night < 0.995,
      night: dark,
      // By day, flashes only show up close.
      flashes: dark || near,
      flares: this.sim.vision.flares.length > 0,
      floods: dark ? floodSteps(this.structures.floodlights.length, this.structures.lights.length) : 0,
    };
  }

  private load0 = 0;
  private clean = 0;
  private timing: number[] = [];
  private drawnAt = 0;

  /**
   * Get ready behind the loading screen; call once per screen frame until it says `done`. It never waits for
   * the graphics card: shaders are built in the background, everything new is drawn a little at a time, and
   * nothing more is asked of the card before it has finished the last piece. So the page, and the browser
   * around it, stay responsive however long it takes.
   */
  load(f: FrameState): Loading {
    const now = performance.now();
    const detail = this.closeUp;
    if (!this.load0) {
      this.load0 = now;
      this.dayNight.update(this.sim.cycle, this.rts.target);
      this.lights.update(this.lightNeed(f.controlled >= 0 || f.controlledStruct >= 0));
      this.gate.effort = 10;
      // (The plain versions of these are about to be replaced by the detailed ones.)
      const plain = new Set<THREE.Object3D>(detail ? [this.structures.group, this.trees.group, this.scatter.group, this.props.group, this.houses.group, this.brush.group, this.water.group] : []);
      void this.gate.prime(this.scene.children.filter((c) => !plain.has(c)));
      this.post?.prime(this.gate);
    }
    const share = (part: number): number => (detail ? 0.6 + 0.4 * part : part);
    const drawn = 1 - Math.min(1, this.gate.waiting / Math.max(1, this.gate.total));
    if (!this.gate.idle) return { progress: detail && !detail.ready ? 0.6 * detail.progress : share(0.9 * drawn), step: '', done: false };

    if (detail && !detail.ready && now - this.load0 < DETAIL_PATIENCE) {
      detail.prepare();
      this.gate.work();
      this.gate.mark();
      return { progress: 0.6 * detail.progress, step: 'Building the world', done: false };
    }

    if (this.clean >= 2 && this.drawnAt) this.timing.push(now - this.drawnAt);
    if (this.timing.length >= 3) {
      this.gate.effort = 5;
      const frameMs = this.timing.sort((a, b) => a - b)[1];
      this.governor?.start(stepFor(frameMs));
      this.lastFrame = 0;
      return { progress: 1, step: '', done: true, frameMs };
    }
    this.drawnAt = now;
    this.draw(f);
    this.gate.mark();
    this.clean = this.gate.skipped === 0 ? this.clean + 1 : 0;
    return { progress: share(0.9 * drawn), step: 'Preparing the graphics', done: false };
  }

  render(f: FrameState): void {
    this.keepPace();
    this.draw(f);
  }

  private draw(f: FrameState): void {
    this.gate.begin();
    const events = this.rounds.take(f.events, f.gameDt ?? f.dt);
    this.recoil(events, f);
    this.structures.handle(f.events);
    for (const e of f.events) if (e.type === 'treeFelled') this.trees.fell(e.index);
    const cs = f.controlledStruct >= 0 ? this.sim.structureById(f.controlledStruct) : undefined;
    this.fx.handle(this.closeUp?.adjust(events) ?? events, f.controlled, cs ? { x: cs.tx + cs.w / 2, z: cs.tz + cs.h / 2 } : null);
    const gdt = f.gameDt ?? f.dt;
    this.fx.update(f.dt, gdt, this.camera);
    this.fx.follow(this.sim);
    this.ambientFx(gdt);
    this.updateGround(f.events);

    let fov = 40;
    // Someone (or something) on the ground is in your hands: use the detailed look.
    let onGround = false;
    if (f.controlled >= 0 && this.sim.units.isAlive(f.controlled)) {
      const t = UNIT_TYPES[this.sim.units.kind[f.controlled]];
      const p = this.units.unitPosition(f.controlled, f.alpha, this.tmp);
      this.ots.mode = t.fly ? 'drone' : t.vehicle ? 'vehicle' : 'soldier';
      this.ots.update(p, this.eye, this.look);
      fov = this.ots.aiming ? 62 / t.zoom : 62;
      onGround = !t.fly;
      // (Nobody with night vision on walks about with a torch.)
      const optics = this.nvgEnabled && t.nightVision >= 0.8;
      if (!t.fly && !t.vehicle && !optics) {
        // Flashlight from just above the shoulder along the aim direction.
        this.tmp2.copy(p).add(this.ots.forward(this.look.clone()).multiplyScalar(14));
        this.tmp2.y = this.sim.map.heightAt(this.tmp2.x, this.tmp2.z);
        this.dayNight.setFlashlight(true, this.tmp.clone().setY(p.y + 1.2), this.tmp2);
      } else {
        this.dayNight.setFlashlight(false, this.eye, this.look);
      }
    } else if (cs) {
      // Stand behind the gun (or the lamp) on top of the tower.
      const def = STRUCTURE_DEFS[cs.kind];
      const cx = cs.tx + cs.w / 2;
      const cz = cs.tz + cs.h / 2;
      const p = this.tmp.set(cx, this.sim.map.heightAt(cx, cz) + (def.deckH ?? 2.3) + 0.45, cz);
      this.ots.mode = 'turret';
      this.ots.update(p, this.eye, this.look);
      fov = this.ots.aiming ? 62 / 2.2 : 62;
      onGround = true;
      this.dayNight.setFlashlight(false, this.eye, this.look);
    } else {
      this.rts.update(f.dt, this.eye, this.look);
      this.dayNight.setFlashlight(false, this.eye, this.look);
    }
    this.director.apply(f.dt, this.eye, this.look, fov);
    // Nothing is close to a camera high up; a farther near plane keeps the depths exact down there.
    const nearest = Math.min(2, Math.max(0.1, (this.camera.position.y - 7) * 0.12));
    if (Math.abs(nearest - this.camera.near) > 0.02) {
      this.camera.near = nearest;
      this.camera.updateProjectionMatrix();
    }

    // Night-vision optics when possessing a unit that has them (and they're switched on).
    const c = f.controlled;
    this.nvg =
      this.nvgEnabled && c >= 0 && this.sim.units.isAlive(c) && UNIT_TYPES[this.sim.units.kind[c]].nightVision >= 0.8 && this.dayNight.night > 0.3;
    this.dayNight.nvg = this.nvg;
    const focus = f.controlled >= 0 ? this.tmp.copy(this.director.look) : this.rts.target;
    const close = this.closeUp?.k ?? 0;
    this.dayNight.close = close;
    // In steps, so shadows don't shimmer all through a zoom.
    this.dayNight.reach = Math.min(40, Math.max(15, Math.ceil((this.rts.dist * 1.05 + 3) / 5) * 5));
    // Up close the finer shadow map sits right in front of the camera.
    if (close > 0) focus.lerp(this.tmp2.copy(this.director.look).sub(this.camera.position).setY(0).normalize().multiplyScalar(12).add(this.camera.position), close);
    this.storm.update(gdt > 0 ? f.dt : 0, this.sim.haze, 1 - this.dayNight.night);
    this.dayNight.sand = this.storm.k;
    this.dayNight.update(this.sim.cycle, focus, gdt);
    this.dayNight.followCamera(this.camera.position);
    this.lights.update(this.lightNeed(f.controlled >= 0 || !!cs));
    this.clock += f.dt;
    this.water.update(this.clock, (this.scene.fog as THREE.Fog).color);
    const fog = this.scene.fog as THREE.Fog;
    const camDist = this.camera.position.distanceTo(this.director.look);
    fog.near = camDist * 1.4 + 10;
    fog.far = camDist * 3.2 + 60;
    if (this.rich) {
      // You can see as far as the hills; the haze does the rest.
      fog.far = Math.max(fog.far, 250);
      fog.near = fog.far * 0.9;
    }
    if (this.storm.k > 0) {
      // Blowing sand closes in: not much further than a guard can see, and a little more from above.
      const k = this.storm.k;
      fog.near += (camDist * 0.7 - fog.near) * k;
      fog.far += (camDist * 1.5 + 9 - fog.far) * k;
    }

    const vision = this.sim.vision;
    this.ground.setLight(vision.light, vision.lightVersion, this.dayNight.night);
    if (this.sight) {
      this.sight.update(f.dt, this.team, this.clock <= f.dt);
      // On the ground you can see for yourself.
      const k = SIGHT.uSightK;
      k.value += ((onGround ? 0 : 1 - 0.75 * this.dayNight.night) - k.value) * (1 - Math.exp(-5 * f.dt));
    }
    this.fx.updateFlares(vision.flares, this.dayNight.night);
    this.fx.particles.setLight(this.nvg ? 1.6 : 1 - 0.82 * this.dayNight.night);
    const team = this.team;
    const u = this.sim.units;
    const owner = u.owner;
    const seen = vision.seen[team];
    // Aiming a tower's gun yourself: the crew up there would be in your face, so hide them.
    const crewed = (i: number): boolean =>
      !!cs && u.layer[i] === 1 && u.x[i] >= cs.tx && u.x[i] < cs.tx + cs.w && u.z[i] >= cs.tz && u.z[i] < cs.tz + cs.h;
    const there = (i: number): boolean => (owner[i] === team || seen[i] === 1) && !crewed(i) && !this.sim.devices.hidden(i);
    const visible = (i: number): boolean => there(i) && !this.houses.hides(i);
    this.closeUp?.update(onGround, { day: 1 - this.dayNight.night, lamps: this.dayNight.lightsOn, sunDir: this.dayNight.sunDir }, Math.min(1300, this.canvas.height * (this.post?.scale ?? 1)), {
      alpha: f.alpha,
      dt: f.dt,
      gameDt: gdt,
      camera: this.camera.position,
      controlled: f.controlled,
      aiming: this.ots.aiming,
      pitch: this.ots.pitch,
      visible,
    });
    if (!this.closeUp?.dressed) {
      this.plainView.update(this.camera, this.canvas.height, fog.far);
      for (const o of [this.trees, this.scatter, this.props, this.brush]) o.lod(this.plainView);
    }
    this.houses.update(f.dt, this.closeUp?.dressed ? this.closeUp.view : this.plainView, team, f.controlled >= 0 || !!cs, f.selected, there);
    this.aimBlur += ((onGround && this.ots.aiming ? 1 : 0) - this.aimBlur) * (1 - Math.exp(-10 * f.dt));
    const motor = this.closeUp?.vehicles ?? null;
    motor?.begin({ view: this.closeUp!.view, dt: f.dt, gameDt: gdt, alpha: f.alpha, controlled: f.controlled, aimYaw: this.ots.yaw });
    this.units.update({
      alpha: f.alpha,
      dt: f.dt,
      selected: f.selected,
      cameraQuat: this.camera.quaternion,
      cameraPos: this.camera.position,
      visible,
      skipBody: this.closeUp?.drawsUnit,
      motor,
    });
    motor?.end();
    this.ropes.update(this.sim.tick - 1 + f.alpha, team);
    this.sneaks.length = 0;
    if (f.controlled >= 0) {
      if (u.isAlive(f.controlled) && vision.sneaks(f.controlled)) this.sneaks.push(f.controlled);
    } else for (const i of f.selected) if (u.isAlive(i) && vision.sneaks(i)) this.sneaks.push(i);
    this.cones.update(f.dt, team, getSettings().cones ? this.sneaks : [], f.controlled >= 0 ? 0.4 : 0.9);
    this.thrown.handle(f.events, team);
    this.thrown.update(gdt, team, this.throwAim, f.controlled >= 0);
    this.spots.update(f.dt, this.sim.result ? [] : (this.sim.mission?.spots ?? []));
    this.renderer.toneMappingExposure = this.nvg ? 1 + 0.8 * this.dayNight.night : (this.dayNight.rich?.palette.exposure ?? 1);
    if (this.rich) {
      this.rich.update(gdt, this.closeUp!.view, this.dayNight.rich!.palette.lamps);
      setAir({ sun: this.dayNight.sun, sunDir: this.dayNight.sunDir, thick: (this.dayNight.rich!.palette.air + 1.5 * this.storm.k) * (this.nvg ? 0.25 : 1), floor: this.sim.map.heightAt(this.director.look.x, this.director.look.z), reach: Math.max(210, camDist * 7) });
    }
    if (this.post) {
      this.post.render(this.nvg ? 0 : this.dayNight.night, {
        amount: close,
        aim: this.aimBlur,
        haze: 1 - this.dayNight.night,
        sunDir: this.dayNight.sunDir,
        sunColor: this.dayNight.sun.color,
      });
    }
    else this.renderer.render(this.scene, this.camera);
    this.gate.work();
  }

  private readonly puff = new THREE.Vector3();
  private readonly tip = new THREE.Vector3();

  /**
   * Effects that run on their own: burning fuel trenches, smoke from badly damaged buildings,
   * factory chimneys and the hub's cooking fire, dust behind moving vehicles, smoke out of shot-up ones.
   */
  private ambientFx(dt: number): void {
    if (dt <= 0) return;
    const p = this.fx.particles;
    const sim = this.sim;
    const map = sim.map;
    const chance = (rate: number): boolean => Math.random() < rate * dt;
    for (const s of sim.structures) {
      if (s.kind === 'mines') continue;
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      if (sim.devices.fuses.has(s.id)) {
        const y = map.heightAt(cx, cz);
        // (Drums: next to them. A charge on something big: low down on its west side, where it was put.)
        const fx = s.kind === 'drums' ? cx + 0.3 : s.tx - 0.1;
        if (chance(40)) p.sparks(fx, y + 0.5, cz + 0.3, 1);
        if (chance(8)) p.greySmoke(fx, y + 0.5, cz + 0.3, 0.25, 1);
      }
      if (s.burn > 0) {
        const y = map.heightAt(cx, cz);
        if (chance(9)) p.flame(s.tx + Math.random(), y, s.tz + Math.random(), 1.1);
        if (chance(1.2)) p.blackSmoke(cx, y + 0.8, cz, 0.7);
        continue;
      }
      const big = s.w * s.h >= 4;
      const hurt = s.hp / maxHp(s);
      if (big && hurt < 0.45) {
        const y = map.heightAt(cx, cz) + 1.4;
        if (hurt < 0.2) {
          if (chance(10)) p.flame(cx + (Math.random() - 0.5) * s.w * 0.6, y, cz + (Math.random() - 0.5) * s.h * 0.6, 1.8);
          if (chance(3)) p.blackSmoke(cx, y + 0.6, cz, 1.1);
        } else if (chance(1.6)) {
          p.greySmoke(cx + (Math.random() - 0.5), y, cz + (Math.random() - 0.5), 1, 3.5);
        }
      }
      if (s.kind === 'arms' && s.active && s.workers.length > 0 && chance(1.4)) {
        p.greySmoke(cx - 0.9, map.heightAt(cx, cz) + 2.85, cz - 0.9, 0.7, 4);
      } else if (s.kind === 'hub' && chance(0.7)) {
        p.greySmoke(cx + 0.3, map.heightAt(cx, cz) + 0.5, cz + 0.45, 0.4, 2.5);
      }
    }
    const u = sim.units;
    const seen = sim.vision.seen[this.team];
    // Sentries with a cigarette: the glow gives them away.
    for (let i = 0; i < u.count; i++) {
      if (sim.habits.kind[i] !== Habit.Smoke || !u.alive[i] || (u.owner[i] !== this.team && seen[i] !== 1)) continue;
      const age = (sim.tick - sim.habits.since[i]) / 20;
      const up = toMouth(age);
      const [sin, cos] = [Math.sin(u.heading[i]), Math.cos(u.heading[i])];
      const y = map.heightAt(u.x[i], u.z[i]) + u.elev[i];
      const mouth = this.puff.set(u.x[i] + sin * 0.12, y + 0.94, u.z[i] + cos * 0.12);
      if (age > 2.4 && breathingOut(age) && chance(16)) p.wisp(mouth.x, mouth.y, mouth.z, sin * 0.35, cos * 0.35, 1);
      const tip = this.closeUp?.ember(i) ?? this.tip.set(mouth.x + sin * 0.08 + cos * 0.12 * (1 - up), mouth.y - 0.3 * (1 - up), mouth.z + cos * 0.08 - sin * 0.12 * (1 - up));
      p.ember(tip.x, tip.y, tip.z, age < 0.9 ? 2.4 : drawing(age) ? 1 : 0, Math.min(0.3, Math.max(0.045, 0.0045 * tip.distanceTo(this.camera.position))), dt);
      if (chance(5)) p.wisp(tip.x, tip.y + 0.03, tip.z, 0, 0, 0.6);
    }
    // Vehicles throw up dust when they drive over sand.
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.layer[i] !== 0) continue;
      const t = UNIT_TYPES[u.kind[i]];
      if (!t.vehicle || t.fly) continue;
      if (u.owner[i] !== this.team && seen[i] !== 1) continue;
      // (Shot to pieces: you can tell from the smoke.)
      if (u.hp[i] < t.hp * 0.4 && chance(5)) p.blackSmoke(u.x[i] + Math.sin(u.heading[i]) * 0.6, map.heightAt(u.x[i], u.z[i]) + 0.7, u.z[i] + Math.cos(u.heading[i]) * 0.6, 0.55);
      const dx = u.x[i] - u.px[i];
      const dz = u.z[i] - u.pz[i];
      const sp = Math.hypot(dx, dz);
      if (sp < 0.02 || !chance(14 * Math.min(1, sp / 0.12))) continue;
      const bx = u.x[i] - (dx / sp) * 0.9;
      const bz = u.z[i] - (dz / sp) * 0.9;
      p.dust(bx + (Math.random() - 0.5) * 0.6, map.heightAt(bx, bz) + 0.15, bz + (Math.random() - 0.5) * 0.6, 0.55, 0.4, 1.4);
    }
  }

  /** Scorch marks from blasts; every half second of game time, units wear the ground where they stand. */
  private updateGround(events: SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'explosion') this.ground.scorchAt(e.x, e.z, 1.5);
      else if (e.type === 'death' && UNIT_TYPES[e.kind]?.vehicle) this.ground.scorchAt(e.x, e.z, 2.2);
    }
    const sim = this.sim;
    const ticks = sim.tick - this.wearTick;
    if (ticks < 0) this.wearTick = sim.tick;
    if (ticks < 10) {
      this.ground.update(0, sim.structures);
      return;
    }
    this.wearTick = sim.tick;
    const k = Math.min(ticks, 40) / 10;
    const u = sim.units;
    const seen = sim.vision.seen[this.team];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.layer[i] !== 0) continue;
      if (u.owner[i] !== this.team && seen[i] !== 1) continue;
      const t = UNIT_TYPES[u.kind[i]];
      if (t.fly) continue;
      this.ground.wearAt(u.x[i], u.z[i], (t.vehicle ? 0.05 : 0.014) * k);
    }
    this.ground.update(ticks * 0.05, sim.structures);
  }

  /** Your own rounds throw the view about. */
  private recoil(events: readonly SimEvent[], f: FrameState): void {
    for (const e of events) {
      if (e.type !== 'shot' || !e.byHand || e.quiet) continue;
      if (f.controlled >= 0 ? e.unit !== f.controlled : f.controlledStruct < 0 || e.unit !== -1) continue;
      const gun = gunOf(e.unit < 0 ? -1 : this.sim.units.kind[e.unit]);
      if (!gun) continue;
      const low = e.unit >= 0 && this.sim.units.posture[e.unit] === Posture.Kneel ? KNEEL_CLIMB : 1;
      // (Fingers can't pull down as well as a mouse can; a scope makes the same jump look bigger.)
      const zoom = this.ots.aiming && e.unit >= 0 ? Math.sqrt(UNIT_TYPES[this.sim.units.kind[e.unit]].zoom / 1.6) : 1;
      const k = (low * (this.ots.aiming ? 0.85 : 1) * (this.touch ? 0.6 : 1)) / zoom;
      this.burstCount = performance.now() - this.lastKick < 220 ? this.burstCount + 1 : 0;
      this.lastKick = performance.now();
      // The first round jumps the most; then the gun wanders, slowly from side to side.
      const first = this.burstCount === 0 ? 1.35 : 1;
      const wander = Math.sin(this.burstCount * 0.55 + e.unit) * 0.6 + (Math.random() - 0.5) * 1.4;
      this.ots.kick(gun.climb * k * first * (0.85 + Math.random() * 0.3), gun.sway * k * wander, Math.min(0.09, gun.climb * 3.2));
    }
    this.ots.recover(f.dt);
  }
  private burstCount = 0;
  private lastKick = 0;
  private readonly touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

  /** How far from the crosshair a stray round could land, in pixels on screen. */
  spreadPixels(sigma: number, height: number): number {
    return (Math.tan(sigma) / Math.tan((this.camera.fov * Math.PI) / 360)) * (height / 2);
  }

  /** The ray through the crosshair (screen centre): camera position plus yaw/pitch. */
  aimRay(): { yaw: number; pitch: number; ex: number; ey: number; ez: number } {
    const d = this.camera.getWorldDirection(this.tmp2);
    const p = this.camera.position;
    return { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(Math.max(-1, Math.min(1, d.y))), ex: p.x, ey: p.y, ez: p.z };
  }

  /** Where the screen's four corners meet the ground (ground plane, clipped to 200 m), for the minimap. */
  viewQuad(): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    const o = this.camera.position;
    for (const [nx, ny] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const d = this.tmp2.set(nx, ny, 0.5).unproject(this.camera).sub(o).normalize();
      const t = d.y < -0.02 ? Math.min(200, (o.y - 0.2) / -d.y) : 200;
      out.push({ x: o.x + d.x * t, z: o.z + d.z * t });
    }
    return out;
  }

  /** Flag on the selected building's rally point (null hides it). */
  setRallyMarker(p: { x: number; z: number } | null): void {
    this.rallyFlag.visible = !!p;
    if (p) this.rallyFlag.position.set(p.x, this.sim.map.heightAt(p.x, p.z), p.z);
  }

  /** World ground point under a client-space pixel, or null. */
  pickGround(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    const map = this.sim.map;
    if (d.y >= -1e-4) return null;
    let t = Math.max(0, (o.y - 4) / -d.y);
    const step = 0.4;
    let prevT = t;
    for (let i = 0; i < 2000; i++, t += step) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (y < this.bottom) break;
      if (y <= map.heightAt(x, z)) {
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2;
          const my = o.y + d.y * mid;
          if (my <= map.heightAt(o.x + d.x * mid, o.z + d.z * mid)) hi = mid;
          else lo = mid;
        }
        const out = new THREE.Vector3(o.x + d.x * hi, 0, o.z + d.z * hi);
        if (out.x < 0 || out.z < 0 || out.x > map.width || out.z > map.height) return null;
        out.y = map.heightAt(out.x, out.z);
        return out;
      }
      prevT = t;
    }
    return null;
  }

  setGhost(kind: StructureKind | null, tx = 0, tz = 0, valid = false, rot = 0): void {
    this.ghost.set(kind, tx, tz, valid, rot);
  }

  /** Wall-line preview: flat [x, z, valid, ...]; empty to hide. */
  setWallGhost(tiles: number[]): void {
    this.wallGhost.set(tiles);
  }

  /**
   * Point under a client pixel, aware of wall tops: returns layer 1 when the ray hits a walkable
   * deck (wall, tower, gatehouse, stairs), the layer of the floor you're looking at in a house, otherwise the ground.
   */
  pickPoint(clientX: number, clientY: number): { x: number; y: number; z: number; layer: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const o = this.raycaster.ray.origin;
    const d = this.raycaster.ray.direction;
    const map = this.sim.map;
    if (d.y >= -1e-4) return null;
    let t = Math.max(0, (o.y - (map.relief ? SKY : 7)) / -d.y);
    for (let i = 0; i < 3000; i++, t += 0.15) {
      const x = o.x + d.x * t;
      const y = o.y + d.y * t;
      const z = o.z + d.z * t;
      if (y < this.bottom) break;
      const tx = Math.floor(x);
      const tz = Math.floor(z);
      if (!map.inBounds(tx, tz)) continue;
      const ground = map.heightAt(x, z);
      const ti = map.idx(tx, tz);
      const house = map.house[ti];
      if (house && map.houses[house - 1].plans.length > 1) {
        // Several floors: whatever you're looking at.
        const roof = map.houses[house - 1].plans.length;
        const cut = this.houses.floor(house);
        const layer = cut === roof ? 1 : cut ? Layer.Upper + cut - 1 : 0;
        const high = Math.min(cut, map.tall[ti]) * STOREY;
        if (y > ground + high) continue;
        // (The top of a lower part of it, or the roof seen from outside: into the house, unless it's the roof that's wanted.)
        if (cut === roof && !this.houses.known(house) && !this.floorWanted(house)) {
          const p = map.floorNear(house, x, z);
          return { x: p.x, y: map.heightAt(p.x, p.z), z: p.z, layer: 0 };
        }
        if (cut === roof) return { x, y: ground + map.deckH[ti], z, layer: 1 };
        const p = map.floorNear(house, x, z, layer);
        return { x: p.x, y: ground + cut * STOREY, z: p.z, layer };
      }
      if (house && !this.floorWanted(house)) {
        // Into the house: through its roof if that's on, down to the floor if it's off.
        if (y > ground + (this.houses.roofed(house) ? map.deckH[ti] : map.lid[ti] ? 0 : 0.95)) continue;
        const p = map.floorNear(house, x, z);
        return { x: p.x, y: map.heightAt(p.x, p.z), z: p.z, layer: 0 };
      }
      if (map.deck[ti] && y <= ground + map.deckH[ti]) return { x, y, z, layer: 1 };
      if (y <= ground) return { x, y: ground, z, layer: 0 };
    }
    return null;
  }

  setSelectedStructure(s: Structure | undefined): void {
    this.selectionFrame.set(s);
  }

  /** Project a world point to client pixels. Returns null if behind the camera. */
  toScreen(x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    const v = this.tmp2.set(x, y, z).project(this.camera);
    if (v.z > 1 || v.z < -1) return false;
    const rect = this.canvas.getBoundingClientRect();
    out.x = rect.left + ((v.x + 1) / 2) * rect.width;
    out.y = rect.top + ((1 - v.y) / 2) * rect.height;
    return true;
  }

  /**
   * The same, but a point that's out of view (or behind you) goes to the edge of the screen, `inset` pixels in from
   * its sides ([left, top, right, bottom]). `turn`: which way it lies from there, radians clockwise from up; null when it's in view.
   */
  toEdge(x: number, y: number, z: number, inset: readonly number[], out: { x: number; y: number; turn: number | null }): void {
    const rect = this.canvas.getBoundingClientRect();
    const [w, h] = [rect.width, rect.height];
    const v = this.tmp2.set(x, y, z).applyMatrix4(this.camera.matrixWorldInverse);
    const ahead = v.z < -0.2;
    // (Behind you: off to whichever side it is, never straight up or down.)
    if (ahead) v.applyMatrix4(this.camera.projectionMatrix);
    else v.set((v.x < 0 ? -1 : 1) * Math.max(4, Math.abs(v.x)), Math.max(-1, Math.min(1, v.y / Math.max(1, Math.abs(v.x)))), 0);
    const [px, py] = [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
    const [l, t, r, b] = [inset[0], inset[1], w - inset[2], h - inset[3]];
    if (ahead && px >= l && px <= r && py >= t && py <= b) {
      [out.x, out.y, out.turn] = [rect.left + px, rect.top + py, null];
      return;
    }
    const [cx, cy] = [(l + r) / 2, (t + b) / 2];
    const [dx, dy] = [px - cx, py - cy];
    const k = Math.min((r - l) / 2 / Math.max(1e-3, Math.abs(dx)), (b - t) / 2 / Math.max(1e-3, Math.abs(dy)));
    [out.x, out.y, out.turn] = [rect.left + cx + dx * k, rect.top + cy + dy * k, Math.atan2(dx, -dy)];
  }
}

/** A little green flag on a pole. */
function rallyFlag(): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.8, 6), new THREE.MeshBasicMaterial({ color: 0xe8e2d0 }));
  pole.position.y = 0.9;
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.42), new THREE.MeshBasicMaterial({ color: 0x7dff8a, side: THREE.DoubleSide }));
  cloth.position.set(0.36, 1.55, 0);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.48, 24), new THREE.MeshBasicMaterial({ color: 0x7dff8a, transparent: true, opacity: 0.8 }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  g.add(pole, cloth, ring);
  g.visible = false;
  return g;
}
