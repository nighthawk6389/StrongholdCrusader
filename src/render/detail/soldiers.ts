import * as THREE from 'three';
import type { Sim } from '../../sim/sim';
import { UNIT_TYPES, UnitKind } from '../../sim/unitTypes';
import { COMMANDER_TINT, TEAM_COLORS } from '../palette';
import { IDLE_COLOR, JOB_COLORS } from '../units';
import { Crowd } from './crowd';
import { Crumple, lyingPose, LYING, poseMatrices, type Pose } from './fallen';
import type { LodView } from './lod';
import { PEOPLE } from './models';
import { BONES, SOLDIER_SCALE } from './soldierModel';
import { SoldierRig, type SoldierPose } from './soldierRig';

/** Pixels per unit from which people get the sculpted model, the better one and the finest one. */
const SCULPTED = 26;
const NEAR = 120;
const HERO = 330;
const MAX_HERO = 3;
const MAX_NEAR = 14;
/** The living and the falling; the rest of the crowd's places are for the fallen. */
const MAX_UP = 120;

/** What each kind wears over the common model. */
const GEAR: Record<number, string | null> = {
  [UnitKind.Rifleman]: null,
  [UnitKind.Commander]: null,
  [UnitKind.Civilian]: null,
  [UnitKind.Gunner]: 'gear1',
  [UnitKind.Marksman]: 'gear2',
  [UnitKind.Engineer]: 'gear3',
  [UnitKind.Operator]: 'gear4',
  [UnitKind.AT]: 'gear5',
};

const scaleOf = (kind: number): number => (kind === UnitKind.Commander ? 1.15 : kind === UnitKind.Civilian ? 0.95 : 1);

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

/** Someone lying on the ground. */
export interface Fallen {
  variant: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  owner: number;
  kind: number;
}

/**
 * Draws everyone who is big enough on screen with the sculpted, fully animated model: around you in direct
 * control, and from above once you zoom in.
 */
export class CloseSoldiers {
  readonly crowd: Crowd;
  /** Called when a sculpted soldier's boot touches the ground. */
  onStep: ((x: number, z: number, heading: number, left: boolean) => void) | null = null;
  private actors = new Map<number, Actor>();
  /** Hit a moment ago and still going down. */
  private crumples: { fall: Crumple; x: number; y: number; z: number; owner: number; kind: number }[] = [];
  private order: { id: number; px: number }[] = [];
  private lying: Pose[] = Array.from({ length: LYING }, (_, i) => lyingPose(i));
  private still = new Float32Array(BONES * 16);
  private pose: SoldierPose = {
    x: 0, y: 0, z: 0, heading: 0, scale: 1, vx: 0, vz: 0, aim: 0, pitch: 0, sinceShot: 9, reload: -1, crouch: 0, hands: 'rifle', ground: null,
  };
  private col = new THREE.Color();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private a = new THREE.Vector3();
  private s = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private hero = 0;
  private near = 0;

  constructor(
    private sim: Sim,
    models: Map<string, THREE.BufferGeometry>,
    private view: LodView,
  ) {
    this.crowd = new Crowd(models, [...PEOPLE, 'gear1', 'gear2', 'gear3', 'gear4', 'gear5']);
  }

  /** True while this unit is drawn here (so the plain model should be skipped). */
  has(id: number): boolean {
    return this.actors.has(id);
  }

  /** World position of a sculpted soldier's muzzle, or null. */
  muzzle(id: number): THREE.Vector3 | null {
    return this.actors.get(id)?.rig.muzzle ?? null;
  }

  noteShot(id: number): void {
    const a = this.actors.get(id);
    if (a) a.shot = 0;
  }

  /** Someone was killed: let him crumple from the pose he's in. False if he isn't drawn here. */
  drop(id: number, variant: number): boolean {
    const a = this.actors.get(id);
    if (!a) return false;
    this.actors.delete(id);
    const u = this.sim.units;
    const [x, z] = [u.x[id], u.z[id]];
    const y = this.sim.map.heightAt(x, z) + u.elev[id];
    this.crumples.push({ fall: new Crumple(a.rig, variant, x, y, z, u.heading[id], scaleOf(a.kind)), x, y, z, owner: a.owner, kind: a.kind });
    return true;
  }

  /** Put someone in the picture with the model that suits their size on screen. */
  private draw(matrices: Float32Array, owner: number, kind: number, px: number, job = -1): void {
    const civ = kind === UnitKind.Civilian;
    let level = 'Far';
    if (px > HERO && !civ && this.hero < MAX_HERO) this.hero++, (level = 'Hero');
    else if (px > NEAR && this.near < MAX_NEAR) this.near++, (level = 'Near');
    if (civ) {
      const b = job >= 0 ? this.sim.structureById(job) : undefined;
      this.col.setHex((b && JOB_COLORS[b.kind]) ?? IDLE_COLOR);
    } else this.col.setHex((kind === UnitKind.Commander ? COMMANDER_TINT[owner] : TEAM_COLORS[owner]) ?? 0xaaaaaa);
    this.crowd.add([(civ ? 'civilian' : 'soldier') + level, GEAR[kind] ?? null], matrices, this.col, kind === UnitKind.Operator ? 0.45 : 1);
  }

  /** Everyone on their feet and everyone going down. Follow with `lay` for the fallen, then `end`. */
  update(v: CloseView): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const list = this.order;
    this.crowd.begin();
    this.hero = this.near = 0;
    list.length = 0;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || GEAR[u.kind[i]] === undefined || !v.visible(i)) continue;
      if (i === v.controlled) {
        list.push({ id: i, px: 1e9 });
        continue;
      }
      const y = map.heightAt(u.x[i], u.z[i]) + u.elev[i];
      const px = this.view.scale(u.x[i], y + 0.5, u.z[i]);
      // A little slack, so nobody flickers between models at the edge.
      if (px > (this.actors.has(i) ? SCULPTED * 0.9 : SCULPTED) && this.view.sees(u.x[i], y, u.z[i], 0)) list.push({ id: i, px });
    }
    list.sort((a, b) => b.px - a.px);
    if (list.length > MAX_UP) list.length = MAX_UP;
    const keep = new Set(list.map((e) => e.id));
    for (const id of this.actors.keys()) if (!keep.has(id)) this.actors.delete(id);

    for (const { id, px } of list) {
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
      p.scale = scaleOf(kind);
      p.hands = kind !== UnitKind.Civilian ? 'rifle' : u.carry[id] >= 0 ? 'load' : 'free';
      p.vx = (u.x[id] - u.px[id]) * 20;
      p.vz = (u.z[id] - u.pz[id]) * 20;
      a.shot += v.gameDt;
      p.sinceShot = a.shot;
      p.reload = p.hands === 'rifle' && u.reload[id] > 0 ? 1 - u.reload[id] / t.reloadSec : -1;
      p.crouch = u.plantTimer[id] > 0 ? 1 : 0;
      p.ground = elev < 0.05 ? this.ground : null;
      p.pitch = 0;
      if (p.hands !== 'rifle') p.aim = 0;
      else if (id === v.controlled) {
        p.aim = v.aiming || a.shot < 1.2 ? 1 : 0;
        p.pitch = v.pitch;
      } else {
        const tgt = u.target[id];
        const engaged = tgt >= 0 && u.alive[tgt] === 1;
        p.aim = engaged || u.targetStruct[id] >= 0 || a.shot < 1.5 ? 1 : 0;
        if (engaged) {
          const ty = map.heightAt(u.x[tgt], u.z[tgt]) + u.elev[tgt];
          p.pitch = Math.atan2(ty - p.y, Math.max(1, Math.hypot(u.x[tgt] - p.x, u.z[tgt] - p.z)));
        }
      }
      if (p.reload >= 0) p.aim = 0;
      // Someone who just came into range starts settled in his pose rather than easing into it.
      if (fresh) a.rig.update(p, 100, 0);
      a.rig.update(p, v.dt, v.gameDt);
      if (this.onStep && p.ground) for (const s of a.rig.steps) this.onStep(s.x, s.z, s.heading, s.left);
      this.draw(a.rig.matrices, u.owner[id], kind, px, kind === UnitKind.Civilian ? u.job[id] : -1);
    }
    for (let k = this.crumples.length - 1; k >= 0; k--) {
      const c = this.crumples[k];
      if (c.fall.update(v.gameDt)) this.draw(c.fall.matrices, c.owner, c.kind, this.view.scale(c.x, c.y, c.z));
      else this.crumples.splice(k, 1);
    }
  }

  /** Someone lying still. False if they're too small on screen, or there are too many, to be drawn here. */
  lay = (f: Fallen, was: boolean): boolean => {
    const px = this.view.scale(f.x, f.y, f.z);
    if (this.crowd.full || px < (was ? SCULPTED * 0.9 : SCULPTED)) return false;
    if (!this.view.sees(f.x, f.y, f.z, 0)) return true;
    this.m.compose(this.a.set(f.x, f.y, f.z), this.q.setFromAxisAngle(this.up, f.yaw), this.s.setScalar(SOLDIER_SCALE * scaleOf(f.kind)));
    poseMatrices(this.lying[f.variant], this.m, this.still);
    this.draw(this.still, f.owner, f.kind, px);
    return true;
  };

  end(): void {
    this.crowd.end();
  }

  /** How many are drawn here (tests and measuring). */
  get count(): number {
    return this.actors.size;
  }

  private ground = (x: number, z: number): number => this.sim.map.heightAt(x, z);
}
