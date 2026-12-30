import * as THREE from 'three';
import type { Sim } from '../../sim/sim';
import { DIR_X, DIR_Z } from '../../sim/flowfield';
import { UNIT_TYPES, UnitKind } from '../../sim/unitTypes';
import { Task } from '../../sim/units';
import { COMMANDER_TINT, TEAM_COLORS } from '../palette';
import { buildOf, lookOf, operatorLook, shirtOf } from '../looks';
import type { MoveSet } from './animator';
import { Crowd } from './crowd';
import { Crumple, groundTilt, lyingPose, LYING, poseMatrices, restingPose, type Pose } from './fallen';
import type { LodView } from './lod';
import { OPERATOR_NAMES, PEOPLE } from './models';
import { Bone, BONES, SOLDIER_SCALE } from './soldierModel';
import { SoldierRig, type GripPose, type SoldierPose, type RopePose } from './soldierRig';

/** Pixels per unit from which people get the sculpted model, the better one and the finest one. */
const SCULPTED = 26;
const NEAR = 120;
const HERO = 330;
const MAX_HERO = 3;
const MAX_NEAR = 14;
/** The living and the falling; the rest of the crowd's places are for the fallen. */
const MAX_UP = 120;
/** Below this many pixels per unit people move at half the frame rate (they only slide along in between). */
const HALF_RATE = 48;

/** What each kind wears over the common model (operators have a model of their own). */
const GEAR: Record<number, string | null> = {
  [UnitKind.Rifleman]: null,
  [UnitKind.Commander]: 'gear6',
  [UnitKind.Civilian]: null,
  [UnitKind.Gunner]: 'gear1',
  [UnitKind.Marksman]: 'gear2',
  [UnitKind.Engineer]: 'gear3',
  [UnitKind.Operator]: null,
  [UnitKind.AT]: 'gear5',
};

const scaleOf = (kind: number, id: number): number => (kind === UnitKind.Commander ? 1.15 : kind === UnitKind.Civilian ? buildOf(id) : 1);

interface Actor {
  rig: SoldierRig;
  /** Seconds since the last shot. */
  shot: number;
  kind: number;
  owner: number;
  /** Hasn't been posed yet. */
  fresh: boolean;
  /** Where the last pose was placed, and the time gone by since. */
  x: number;
  y: number;
  z: number;
  dt: number;
  gameDt: number;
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
  /** Which unit it was (0 if not known): civilians keep their looks. */
  who: number;
  kind: number;
  /** Which of the recorded ways to fall like this. */
  pick: number;
  /** Taken by the collar: how far the shoulders are off the ground (radians), and where the hips are and the head points in the pose. */
  lift?: number;
  hips?: { x: number; z: number; head: number };
  /** How exactly he came to lie, once that has been worked out, and how the ground leans there. */
  pose?: Pose;
  tilt?: THREE.Quaternion;
}

/**
 * Draws everyone who is big enough on screen with the sculpted, fully animated model: around you in direct
 * control, and from above once you zoom in.
 */
export class CloseSoldiers {
  readonly crowd: Crowd;
  /** Called when a sculpted soldier's boot touches the ground. */
  onStep: ((x: number, z: number, heading: number, left: boolean) => void) | null = null;
  /** The same for the ears, wherever it is; `hard` = up on a deck. */
  onFoot: ((id: number, x: number, z: number, hard: boolean) => void) | null = null;
  private actors = new Map<number, Actor>();
  /** Hit a moment ago and still going down. */
  private crumples: { fall: Crumple; x: number; y: number; z: number; owner: number; kind: number; id: number }[] = [];
  private order: { id: number; px: number }[] = [];
  private lying: Pose[] = Array.from({ length: LYING }, (_, i) => lyingPose(i));
  private still = new Float32Array(BONES * 16);
  private resting = new Map<number, Pose>();
  /** Recorded movement, once it's there. */
  private set: MoveSet | null = null;
  private frame = 0;
  private pose: SoldierPose = {
    x: 0, y: 0, z: 0, heading: 0, scale: 1, vx: 0, vz: 0, aim: 0, pitch: 0, sinceShot: 9, reload: -1, crouch: 0, hands: 'rifle', ground: null,
    posture: 0, act: 0, actAge: 0, low: false, work: null, rope: null, grip: null, tow: null,
  };
  private hang: RopePose = { h: 0, over: 0, way: 1, edge: 1.5, wall: 0.24 };
  private gripped: GripPose = { holding: true, k: 0, gap: 0.24 };
  private towed = { x: 0, z: 0 };
  private col = new THREE.Color();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private turn = new THREE.Quaternion();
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
    this.crowd = new Crowd(models, [...PEOPLE, ...OPERATOR_NAMES, 'gear1', 'gear2', 'gear3', 'gear5', 'gear6']);
  }

  /** The recordings have arrived: everyone moves by them from now on. */
  animate(set: MoveSet): void {
    this.set = set;
    for (const [id, a] of this.actors) {
      a.rig = new SoldierRig(id, set);
      a.fresh = true;
    }
  }

  /** True while this unit is drawn here (so the plain model should be skipped). */
  has(id: number): boolean {
    return this.actors.has(id);
  }

  /** World position of the end of a sculpted soldier's cigarette, or null. */
  ember(id: number): THREE.Vector3 | null {
    const e = this.actors.get(id)?.rig.ember;
    return e && e.y !== 0 ? e : null;
  }

  /** World position of a sculpted soldier's muzzle, or null. */
  muzzle(id: number): THREE.Vector3 | null {
    return this.actors.get(id)?.rig.muzzle ?? null;
  }

  noteShot(id: number): void {
    const a = this.actors.get(id);
    if (a) a.shot = 0;
  }

  /**
   * Someone was killed: let him go down from the pose he's in, and note in `f` where and how he ends up.
   * Returns the seconds that takes, or 0 if he isn't drawn here.
   */
  drop(id: number, f: Fallen): number {
    const a = this.actors.get(id);
    if (!a) return 0;
    this.actors.delete(id);
    const u = this.sim.units;
    const { map } = this.sim;
    const [x, z] = [u.x[id], u.z[id]];
    const y = map.heightAt(x, z) + u.elev[id];
    const { set } = this;
    let how = null;
    if (set) {
      // Whoever was running is carried on a little, unless that takes him off a wall.
      const k = u.elev[id] > 0.05 ? 0 : 20 * 0.16;
      const [dx, dz] = [(x - u.px[id]) * k, (z - u.pz[id]) * k];
      f.x = x + dx;
      f.z = z + dz;
      f.y = map.heightAt(f.x, f.z) + u.elev[id];
      f.tilt = this.lean(f);
      how = { set, pick: f.pick, dx, dz, toY: f.y, tilt: f.tilt };
    }
    const fall = new Crumple(a.rig, f.variant, x, y, z, u.heading[id], scaleOf(a.kind, id), how);
    if (set) f.pose = fall.rest;
    this.crumples.push({ fall, x: f.x, y, z: f.z, owner: a.owner, kind: a.kind, id });
    return fall.sec;
  }

  /** How the ground leans where someone lies (level on a wall). */
  private lean(f: Fallen): THREE.Quaternion {
    return f.y > this.sim.map.heightAt(f.x, f.z) + 0.05 ? new THREE.Quaternion() : groundTilt(this.ground, f.x, f.z);
  }

  /** Put someone in the picture with the model that suits their size on screen. */
  private draw(matrices: Float32Array, owner: number, kind: number, px: number, id: number, job = -1): void {
    const civ = kind === UnitKind.Civilian;
    let level = 'Far';
    if (px > HERO && !civ && this.hero < MAX_HERO) this.hero++, (level = 'Hero');
    else if (px > NEAR && this.near < MAX_NEAR) this.near++, (level = 'Near');
    if (civ) {
      const b = job >= 0 ? this.sim.structureById(job) : undefined;
      this.col.setHex(shirtOf(id, b?.kind ?? null));
    } else this.col.setHex((kind === UnitKind.Commander ? COMMANDER_TINT[owner] : TEAM_COLORS[owner]) ?? 0xaaaaaa);
    if (kind === UnitKind.Operator) {
      const look = operatorLook(owner, id);
      this.crowd.add([`operator${level}`, `ops${level}${look}`], matrices, this.col, 20 + look);
    } else this.crowd.add([(civ ? 'civilian' : 'soldier') + level, GEAR[kind] ?? null], matrices, this.col, civ ? 2 + lookOf(id) : 1);
  }

  /** Everyone on their feet and everyone going down. Follow with `lay` for the fallen, then `end`. */
  update(v: CloseView): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const list = this.order;
    this.frame++;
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
      if (!a || a.kind !== kind || a.owner !== u.owner[id]) {
        a = { rig: new SoldierRig(id, this.set), shot: 9, kind, owner: u.owner[id], fresh: true, x: 0, y: 0, z: 0, dt: 0, gameDt: 0 };
        this.actors.set(id, a);
      }
      const p = this.pose;
      const t = UNIT_TYPES[kind];
      p.x = u.px[id] + (u.x[id] - u.px[id]) * v.alpha;
      p.z = u.pz[id] + (u.z[id] - u.pz[id]) * v.alpha;
      const elev = u.pelev[id] + (u.elev[id] - u.pelev[id]) * v.alpha;
      p.y = map.heightAt(p.x, p.z) + elev;
      a.shot += v.gameDt;
      a.dt += v.dt;
      a.gameDt += v.gameDt;
      if (!a.fresh && px < HALF_RATE && ((this.frame + id) & 1) && v.dt < 0.03) {
        const m = a.rig.matrices;
        const [dx, dy, dz] = [p.x - a.x, p.y - a.y, p.z - a.z];
        for (let o = 12; o < m.length; o += 16) {
          m[o] += dx;
          m[o + 1] += dy;
          m[o + 2] += dz;
        }
        a.rig.muzzle.x += dx;
        a.rig.muzzle.y += dy;
        a.rig.muzzle.z += dz;
        [a.x, a.y, a.z] = [p.x, p.y, p.z];
        this.draw(m, u.owner[id], kind, px, id, u.job[id]);
        continue;
      }
      [a.x, a.y, a.z] = [p.x, p.y, p.z];
      let dh = u.heading[id] - u.pheading[id];
      dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      p.heading = u.pheading[id] + dh * v.alpha;
      p.scale = scaleOf(kind, id);
      p.hands = kind !== UnitKind.Civilian ? 'rifle' : u.carry[id] >= 0 ? 'load' : 'free';
      p.vx = (u.x[id] - u.px[id]) * 20;
      p.vz = (u.z[id] - u.pz[id]) * 20;
      p.sinceShot = a.shot;
      p.reload = p.hands === 'rifle' && u.reload[id] > 0 ? 1 - u.reload[id] / t.reloadSec : -1;
      const planting = u.plantTimer[id] > 0;
      p.crouch = planting ? 1 : 0;
      p.posture = u.posture[id];
      p.act = u.act[id];
      p.actAge = (this.sim.tick - 1 + v.alpha - u.actTick[id]) / 20;
      p.low = u.suppressed[id] > 0;
      const busy = kind === UnitKind.Civilian && (u.task[id] === Task.Working || u.task[id] === Task.Chopping);
      p.work = planting ? 'fix' : busy && p.hands === 'free' ? 'dig' : null;
      p.ground = elev < 0.05 ? this.ground : null;
      p.rope = this.roped(id, elev, p.x, p.z);
      p.grip = this.inGrip(id, v.alpha);
      p.tow = this.towing(id, p.x, p.z);
      const { habits } = this.sim;
      p.habit = habits.kind[id];
      p.habitAge = (this.sim.tick - 1 + v.alpha - habits.since[id]) / 20;
      p.talking = habits.speaking(id);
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
      if (p.reload >= 0 || p.tow) p.aim = 0;
      // Someone who just came into range starts settled in his pose rather than easing into it.
      if (a.fresh) a.rig.update(p, 100, 0);
      a.rig.update(p, a.dt, a.gameDt);
      a.fresh = false;
      a.dt = a.gameDt = 0;
      for (const s of a.rig.steps) {
        if (p.ground) this.onStep?.(s.x, s.z, s.heading, s.left);
        this.onFoot?.(id, s.x, s.z, !p.ground);
      }
      this.draw(a.rig.matrices, u.owner[id], kind, px, id, u.job[id]);
    }
    for (let k = this.crumples.length - 1; k >= 0; k--) {
      const c = this.crumples[k];
      if (c.fall.update(v.gameDt)) this.draw(c.fall.matrices, c.owner, c.kind, this.view.scale(c.x, c.y, c.z), c.id);
      else this.crumples.splice(k, 1);
    }
  }

  /** Somebody taking somebody down, seen from either side of it. */
  private inGrip(id: number, alpha: number): GripPose | null {
    const { hands, units: u } = this.sim;
    const holding = hands.grab[id] !== 0;
    if (!holding && !hands.held[id]) return null;
    const by = holding ? id : hands.held[id] - 1;
    const of = holding ? hands.grab[id] - 1 : id;
    const p = this.gripped;
    p.holding = holding;
    p.k = Math.min(1, (hands.progress(by)?.k ?? 0) + (alpha - 1) * 0.04);
    p.gap = Math.min(0.3, Math.hypot(u.x[of] - u.x[by], u.z[of] - u.z[by]));
    return p;
  }

  /** Where the collar of the body somebody drags is. */
  private towing(id: number, x: number, z: number): { x: number; z: number } | null {
    const b = this.sim.hands.drag[id] ? this.sim.hands.dragging(id) : null;
    if (!b) return null;
    const { units: u } = this.sim;
    const [dx, dz] = [b.x - u.x[id], b.z - u.z[id]];
    const k = Math.max(0.2, 1 - (0.5 * SOLDIER_SCALE) / Math.max(0.1, Math.hypot(dx, dz)));
    this.towed.x = x + dx * k;
    this.towed.z = z + dz * k;
    return this.towed;
  }

  /** Get a body ready for being dragged: where it bends, and the rifle laid across it. */
  shoulder = (f: Fallen): void => {
    const from = f.pose ?? (this.set ? this.rest(this.set, f) : this.lying[f.variant]);
    const p: Pose = { pos: from.pos.map((v) => v.clone()), rot: from.rot.map((q) => q.clone()) };
    const [h, c, n] = [p.pos[Bone.Hips], p.pos[Bone.Chest], p.pos[Bone.Head]];
    const head = Math.atan2(n.x - h.x, n.z - h.z);
    p.pos[Bone.Gun].set((h.x + c.x) / 2, Math.max(h.y, c.y) + 0.16, (h.z + c.z) / 2);
    p.rot[Bone.Gun].setFromEuler(new THREE.Euler(0, head + 0.35, Math.PI / 2, 'YXZ'));
    f.pose = p;
    f.hips = { x: h.x * SOLDIER_SCALE, z: h.z * SOLDIER_SCALE, head };
  };

  /** How someone on a rope hangs there, or null. */
  private roped(id: number, elev: number, x: number, z: number): RopePose | null {
    const { ropes } = this.sim;
    if (!ropes.on[id]) return null;
    const r = ropes.byId(ropes.on[id]);
    if (!r) return null;
    const p = this.hang;
    p.h = elev;
    p.over = ropes.over[id];
    p.way = ropes.way[id];
    p.edge = r.top - elev;
    p.wall = (r.x - x) * DIR_X[r.dir] + (r.z - z) * DIR_Z[r.dir];
    return p;
  }

  /** Someone lying still. False if they're too small on screen, or there are too many, to be drawn here. */
  lay = (f: Fallen, was: boolean): boolean => {
    const px = this.view.scale(f.x, f.y, f.z);
    if (this.crowd.full || px < (was ? SCULPTED * 0.9 : SCULPTED)) return false;
    if (!this.view.sees(f.x, f.y, f.z, 0)) return true;
    this.q.setFromAxisAngle(this.up, f.yaw);
    if (this.set) this.q.premultiply((f.tilt ??= this.lean(f)));
    if (f.lift && f.hips) {
      const h = f.yaw + f.hips.head;
      this.q.premultiply(this.turn.setFromAxisAngle(this.a.set(-Math.cos(h), 0, Math.sin(h)), f.lift));
    }
    this.m.compose(this.a.set(f.x, f.y, f.z), this.q, this.s.setScalar(SOLDIER_SCALE * scaleOf(f.kind, f.who)));
    poseMatrices(f.pose ?? (this.set ? this.rest(this.set, f) : this.lying[f.variant]), this.m, this.still);
    this.draw(this.still, f.owner, f.kind, px, f.who);
    return true;
  };

  /** How someone lies whose fall wasn't seen up close. */
  private rest(set: MoveSet, f: Fallen): Pose {
    const key = f.variant * 100 + (f.pick % 2);
    let p = this.resting.get(key);
    if (!p) this.resting.set(key, (p = restingPose(set, f.variant, f.pick % 2)));
    return p;
  }

  end(): void {
    this.crowd.end();
  }

  /** How many are drawn here (tests and measuring). */
  get count(): number {
    return this.actors.size;
  }

  private ground = (x: number, z: number): number => this.sim.map.heightAt(x, z);
}
