import * as THREE from 'three';
import type { Sim } from '../../sim/sim';
import { UNIT_TYPES, UnitKind } from '../../sim/unitTypes';
import { COMMANDER_TINT, TEAM_COLORS } from '../palette';
import { soldierMaterial } from './materials';
import { BONES } from './soldierModel';
import { SoldierRig, type SoldierPose } from './soldierRig';

/** Soldiers within this distance of the camera get the detailed model (the closest few the finest one). */
const RANGE = 22;
const HERO_RANGE = 5;
const MAX_HERO = 3;
const MAX_NEAR = 12;

const VARIANT: Record<number, number> = {
  [UnitKind.Rifleman]: 0,
  [UnitKind.Commander]: 0,
  [UnitKind.Gunner]: 1,
  [UnitKind.Marksman]: 2,
  [UnitKind.Engineer]: 3,
  [UnitKind.Operator]: 4,
  [UnitKind.AT]: 5,
};

/** One body on screen: the skinned model, the gear on top and the bones they share. */
class Body {
  readonly mesh: THREE.SkinnedMesh;
  readonly gear: THREE.SkinnedMesh;
  private source: Float32Array | null = null;

  constructor(geo: THREE.BufferGeometry, anyGear: THREE.BufferGeometry, mat: THREE.Material) {
    const skeleton = new THREE.Skeleton(Array.from({ length: BONES }, () => new THREE.Bone()));
    // The rig computes finished skinning matrices, so the bones themselves are never used.
    skeleton.update = () => {
      if (this.source) skeleton.boneMatrices!.set(this.source);
      if (skeleton.boneTexture) skeleton.boneTexture.needsUpdate = true;
    };
    this.mesh = new THREE.SkinnedMesh(geo, mat);
    this.gear = new THREE.SkinnedMesh(anyGear, mat);
    for (const m of [this.mesh, this.gear]) {
      m.bind(skeleton, new THREE.Matrix4());
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      m.visible = false;
    }
  }

  show(rig: SoldierRig, mat: THREE.Material, gear: THREE.BufferGeometry | null): void {
    this.source = rig.matrices;
    this.mesh.material = mat;
    this.mesh.visible = true;
    this.gear.visible = gear !== null;
    if (gear) {
      this.gear.geometry = gear;
      this.gear.material = mat;
    }
  }

  hide(): void {
    this.mesh.visible = this.gear.visible = false;
  }
}

interface Actor {
  rig: SoldierRig;
  /** Seconds since the last shot. */
  shot: number;
  kind: number;
  owner: number;
}

export interface CloseView {
  alpha: number;
  /** Real seconds, and game seconds (0 while paused). */
  dt: number;
  gameDt: number;
  camera: THREE.Vector3;
  controlled: number;
  aiming: boolean;
  pitch: number;
  visible: (id: number) => boolean;
}

/** Draws the soldiers near the camera with the detailed, fully animated model. */
export class CloseSoldiers {
  readonly group = new THREE.Group();
  /** Called when a detailed soldier's boot touches the ground. */
  onStep: ((x: number, z: number, heading: number, left: boolean) => void) | null = null;
  private heroes: Body[] = [];
  private near: Body[] = [];
  private actors = new Map<number, Actor>();
  private mats = new Map<string, THREE.Material>();
  private order: { id: number; d: number }[] = [];
  private pose: SoldierPose = {
    x: 0, y: 0, z: 0, heading: 0, scale: 1, vx: 0, vz: 0, aim: 0, pitch: 0, sinceShot: 9, reload: -1, crouch: 0, ground: null,
  };

  constructor(
    private sim: Sim,
    private models: Map<string, THREE.BufferGeometry>,
  ) {
    const mat = this.material(1, 0);
    const gear = models.get('gear1')!;
    for (let i = 0; i < MAX_HERO; i++) this.heroes.push(new Body(models.get('soldierHero')!, gear, mat));
    for (let i = 0; i < MAX_NEAR; i++) this.near.push(new Body(models.get('soldierNear')!, gear, mat));
    for (const b of [...this.heroes, ...this.near]) this.group.add(b.mesh, b.gear);
  }

  private material(owner: number, kind: number): THREE.Material {
    const cmd = kind === UnitKind.Commander;
    const op = kind === UnitKind.Operator;
    const key = `${owner}:${cmd ? 'c' : op ? 'o' : ''}`;
    let m = this.mats.get(key);
    if (!m) {
      m = soldierMaterial((cmd ? COMMANDER_TINT[owner] : TEAM_COLORS[owner]) ?? 0xaaaaaa, op ? 0.45 : 1);
      this.mats.set(key, m);
    }
    return m;
  }

  /** True while this unit is drawn here (so the plain model should be skipped). */
  has(id: number): boolean {
    return this.actors.has(id);
  }

  /** World position of a detailed soldier's muzzle, or null. */
  muzzle(id: number): THREE.Vector3 | null {
    return this.actors.get(id)?.rig.muzzle ?? null;
  }

  noteShot(id: number): void {
    const a = this.actors.get(id);
    if (a) a.shot = 0;
  }

  clear(): void {
    this.actors.clear();
    this.group.visible = false;
  }

  update(v: CloseView): void {
    this.group.visible = true;
    const u = this.sim.units;
    const map = this.sim.map;
    const list = this.order;
    list.length = 0;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || VARIANT[u.kind[i]] === undefined || !v.visible(i)) continue;
      const d = Math.hypot(u.x[i] - v.camera.x, u.z[i] - v.camera.z);
      // A little slack, so nobody flickers between models at the edge.
      if (i === v.controlled) list.push({ id: i, d: -1 });
      else if (d < RANGE + (this.actors.has(i) ? 1.5 : 0)) list.push({ id: i, d });
    }
    list.sort((a, b) => a.d - b.d);
    if (list.length > MAX_HERO + MAX_NEAR) list.length = MAX_HERO + MAX_NEAR;
    for (const id of this.actors.keys()) if (!list.some((e) => e.id === id)) this.actors.delete(id);

    let hero = 0;
    let near = 0;
    for (const { id, d } of list) {
      const kind = u.kind[id];
      let a = this.actors.get(id);
      const fresh = !a || a.kind !== kind || a.owner !== u.owner[id];
      if (!a || fresh) {
        a = { rig: new SoldierRig(id), shot: 9, kind, owner: u.owner[id] };
        this.actors.set(id, a);
      }
      const p = this.pose;
      const t = UNIT_TYPES[kind];
      p.x = u.px[id] + (u.x[id] - u.px[id]) * v.alpha;
      p.z = u.pz[id] + (u.z[id] - u.pz[id]) * v.alpha;
      const elev = u.pelev[id] + (u.elev[id] - u.pelev[id]) * v.alpha;
      p.y = map.heightAt(p.x, p.z) + elev;
      let dh = u.heading[id] - u.pheading[id];
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      p.heading = u.pheading[id] + dh * v.alpha;
      p.scale = kind === UnitKind.Commander ? 1.15 : 1;
      p.vx = (u.x[id] - u.px[id]) * 20;
      p.vz = (u.z[id] - u.pz[id]) * 20;
      a.shot += v.gameDt;
      p.sinceShot = a.shot;
      p.reload = u.reload[id] > 0 ? 1 - u.reload[id] / t.reloadSec : -1;
      p.crouch = u.plantTimer[id] > 0 ? 1 : 0;
      p.ground = elev < 0.05 ? this.ground : null;
      if (id === v.controlled) {
        p.aim = v.aiming || a.shot < 1.2 ? 1 : 0;
        p.pitch = v.pitch;
      } else {
        const tgt = u.target[id];
        const engaged = tgt >= 0 && u.alive[tgt] === 1;
        p.aim = engaged || u.targetStruct[id] >= 0 || a.shot < 1.5 ? 1 : 0;
        p.pitch = 0;
        if (engaged) {
          const ty = map.heightAt(u.x[tgt], u.z[tgt]) + u.elev[tgt];
          p.pitch = Math.atan2(ty - p.y, Math.max(1, Math.hypot(u.x[tgt] - p.x, u.z[tgt] - p.z)));
        }
      }
      if (p.reload >= 0) p.aim = 0;
      // Someone who just came into range starts settled in his pose rather than easing into it.
      if (fresh) for (let k = 0; k < 20; k++) a.rig.update(p, 0.05, 0.02);
      a.rig.update(p, v.dt, v.gameDt);
      if (this.onStep && p.ground) for (const s of a.rig.steps) this.onStep(s.x, s.z, s.heading, s.left);

      const body = hero < MAX_HERO && d < HERO_RANGE ? this.heroes[hero++] : near < MAX_NEAR ? this.near[near++] : hero < MAX_HERO ? this.heroes[hero++] : null;
      const g = VARIANT[kind];
      body?.show(a.rig, this.material(u.owner[id], kind), g ? this.models.get(`gear${g}`)! : null);
    }
    for (; hero < MAX_HERO; hero++) this.heroes[hero].hide();
    for (; near < MAX_NEAR; near++) this.near[near].hide();
  }

  private ground = (x: number, z: number): number => this.sim.map.heightAt(x, z);
}
