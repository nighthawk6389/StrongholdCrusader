import { toMouth } from '../smoking';
import * as THREE from 'three';
import { Act } from '../../sim/units';
import { Animator, type ClipName, type MoveSet } from './animator';
import { addClip, BODY, flat, settle, type Flat } from './motion';
import {
  ARM_X,
  ARM_Y,
  Bone,
  BONES,
  FOREARM,
  GUN_LEFT_HAND,
  GUN_MAG,
  GUN_MUZZLE,
  REST,
  SHIN,
  SOLDIER_SCALE,
  THIGH,
  UPPER_ARM,
} from './soldierModel';

/** What the soldier is doing this frame. Distances in game units, angles in radians. */
export interface SoldierPose {
  /** World position of the feet, and the way he faces. */
  x: number;
  y: number;
  z: number;
  heading: number;
  scale: number;
  /** World velocity, units per second. */
  vx: number;
  vz: number;
  /** 0 = weapon held low, 1 = shouldered and aiming. */
  aim: number;
  /** Aim angle above the horizon. */
  pitch: number;
  /** Seconds since the last shot. */
  sinceShot: number;
  /** Reload progress 0..1, or -1. */
  reload: number;
  /** 0 = standing, 1 = down on a knee. */
  crouch: number;
  /** Armed: hands on the rifle. Otherwise the arms swing, or hold a load out in front. */
  hands: 'rifle' | 'free' | 'load';
  /** Ground height at a world point (feet adapt to slopes), or null on a flat deck. */
  ground: ((x: number, z: number) => number) | null;
  /** The rest only shows with recorded movement. How he holds himself (`Posture` in the sim), 0 = standing. */
  posture?: number;
  /** A short action (`Act` in the sim) and the seconds since it began. */
  act?: number;
  actAge?: number;
  /** Keeping his head down. */
  low?: boolean;
  /** Busy with both hands: digging, or kneeling at something on the ground with the rifle laid down. */
  work?: 'dig' | 'fix' | null;
  /** On a rope against a wall, facing it. */
  rope?: RopePose | null;
  /** An arm round somebody's neck from behind, or the neck in question. */
  grip?: GripPose | null;
  /** Where the shoulders of the body he's dragging are (world). */
  tow?: { x: number; z: number } | null;
  /** What a bored sentry is up to (`Habit` in the sim), for how many seconds, and whether he's the one talking. */
  habit?: number;
  habitAge?: number;
  talking?: boolean;
}

export interface GripPose {
  holding: boolean;
  /** How far along, 0..1. */
  k: number;
  /** Between the two of them, in game units. */
  gap: number;
}

/** Heights and distances in game units. */
export interface RopePose {
  /** How far up his feet are, how far over the edge he is (0..1), and which way he's going. */
  h: number;
  over: number;
  way: number;
  /** The edge above his feet, and the wall in front of them. */
  edge: number;
  wall: number;
}

const TRUNK = [Bone.Spine, Bone.Chest, Bone.Head];
const RIGHT_ARM = [Bone.ArmR, Bone.ForeR, Bone.HandR];
const LEFT_ARM = [Bone.ArmL, Bone.ForeL, Bone.HandL];
/** Right, left. */
const LEG = [[Bone.ThighR, Bone.ShinR, Bone.FootR], [Bone.ThighL, Bone.ShinL, Bone.FootL]];

/** Where the mesh has each joint. */
const RX = Float64Array.from(REST, (r) => r[0]);
const RY = Float64Array.from(REST, (r) => r[1]);
const RZ = Float64Array.from(REST, (r) => r[2]);

const V = THREE.Vector3;
const Q = THREE.Quaternion;
const UP = new V(0, 1, 0);

function smooth01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Up at once, held, and gone again: how much of a short action shows after `t` of its `sec` seconds. */
const envelope = (t: number, sec: number, rise: number, fall: number): number => (t < 0 || t >= sec ? 0 : Math.min(smooth01(t / rise), smooth01((sec - t) / fall)));

/** The recording for each short action, and the seconds it takes to come and go. */
const ACTS: Record<number, { clip: ClipName; rise: number; fall: number }> = {
  [Act.SignalGo]: { clip: 'go', rise: 0.2, fall: 0.35 },
  [Act.SignalHalt]: { clip: 'halt', rise: 0.2, fall: 0.35 },
  [Act.Radio]: { clip: 'radio', rise: 0.3, fall: 0.4 },
  [Act.Throw]: { clip: 'throw', rise: 0.16, fall: 0.35 },
  [Act.Flinch]: { clip: 'duck', rise: 0.09, fall: 0.4 },
};
/** Seconds each action shows for. */
export const actSec = (set: MoveSet, act: number): number => (act === Act.Flinch ? 0.75 : ACTS[act] ? set[ACTS[act].clip].sec : 0);

/** Rotation taking the orthonormal pair (d0, p0) onto (d, p); p only needs to be roughly square to d. */
class Aligner {
  private m = new THREE.Matrix4();
  private a = new V();
  private b = new V();
  private c = new V();
  private rest = new Q();
  constructor(d0: THREE.Vector3, p0: THREE.Vector3) {
    this.basis(d0, p0, this.rest);
    this.rest.invert();
  }
  private basis(d: THREE.Vector3, p: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    this.a.copy(d).normalize();
    this.b.copy(p).addScaledVector(this.a, -p.dot(this.a));
    if (this.b.lengthSq() < 1e-8) this.b.set(this.a.y, -this.a.x, 0.01);
    this.b.normalize();
    this.c.crossVectors(this.a, this.b);
    this.m.makeBasis(this.a, this.b, this.c);
    return out.setFromRotationMatrix(this.m);
  }
  set(d: THREE.Vector3, p: THREE.Vector3, out: THREE.Quaternion): void {
    this.basis(d, p, out).multiply(this.rest);
  }
}

/**
 * Poses one soldier. With a set of recorded clips, body and legs come from those and the rest is laid on top:
 * hands locked to the rifle, rifle on the target, boots on the slope. Without, everything is worked out:
 * feet planted by the distance he has covered (so they don't slide), knees and elbows solved from where the
 * feet and hands have to be.
 */
export class SoldierRig {
  /** Skinning matrices for the mesh, world space, 16 floats per bone. */
  readonly matrices = new Float32Array(BONES * 16);
  /** World position of the rifle's muzzle. */
  readonly muzzle = new V();
  /** Feet that touched down this frame: world x, z, heading and side. */
  readonly steps: { x: number; z: number; heading: number; left: boolean }[] = [];

  private phase: number;
  private breath: number;
  private move = 0;
  private aim = 0;
  private crouch = 0;
  private dirX = 0;
  private dirZ = 1;
  private down = [true, true];

  /** Joints in his own frame, in metres. */
  readonly pos = REST.map(() => new V());
  readonly rot = REST.map(() => new Q());
  private v = Array.from({ length: 12 }, () => new V());
  private q = Array.from({ length: 4 }, () => new Q());
  private e = new THREE.Euler();

  private armR = new Aligner(new V(-ARM_X, ARM_Y, 0), new V(0, 0, 1));
  private armL = new Aligner(new V(ARM_X, ARM_Y, 0), new V(0, 0, 1));
  private leg = new Aligner(new V(0, -1, 0), new V(0, 0, 1));

  private anim: Animator | null;
  private heading = NaN;
  /** How upright he keeps himself on a knee, and how far he has propped himself up lying down. */
  private tall = 0;
  private prop = 0;
  /** 1 = the rifle lies on the ground. */
  private laid = 0;
  /** Lean of the whole body on the ground he lies on. */
  private tilt = new Q();
  private acted: Flat = flat();

  /** How much of him is on the rope, and the pose he had before that. */
  private hang = 0;
  /** The same for an arm round a neck, and for a hand on a body's collar. */
  private clinch = 0;
  private hauls = 0;
  private was = { pos: REST.map(() => new V()), rot: REST.map(() => new Q()) };

  /** `seed` keeps soldiers out of step with each other. */
  constructor(
    seed = 0,
    private set: MoveSet | null = null,
  ) {
    this.phase = (seed * 0.37) % 1;
    this.breath = (seed * 1.73) % 10;
    this.anim = set && new Animator(set, seed);
  }

  /** `dt` real seconds (easing between poses), `gameDt` game seconds (walking, breathing; 0 while paused). */
  update(p: SoldierPose, dt: number, gameDt = dt): void {
    this.steps.length = 0;
    this.breath += gameDt;
    if (this.anim) this.play(p, this.anim, dt, gameDt);
    else this.walk(p, dt, gameDt);
    this.hang += ((p.rope ? 1 : 0) - this.hang) * (1 - Math.exp(-(p.rope ? 9 : 6) * dt));
    if (this.hang > 0.004) this.rope(p.rope ?? this.last, SOLDIER_SCALE * p.scale);
    this.clinch += ((p.grip ? 1 : 0) - this.clinch) * (1 - Math.exp(-(p.grip ? 14 : 7) * dt));
    if (this.clinch > 0.004) this.grapple(p.grip ?? this.lastGrip, SOLDIER_SCALE * p.scale);
    this.hauls += ((p.tow ? 1 : 0) - this.hauls) * (1 - Math.exp(-8 * dt));
    if (p.tow && this.hauls > 0.004) this.haul(p, p.tow, SOLDIER_SCALE * p.scale);
    this.idle(p, dt);
    this.place(p);
  }

  /** How far each habit shows: smoking, talking, asleep. */
  private readonly idles = [0, 0, 0, 0];
  private says = 0;
  /** The burning end of his cigarette, in the world. */
  readonly ember = new THREE.Vector3();

  /** Bored: a cigarette in the left hand, a word with the other one, or the chin on the chest. */
  private idle(p: SoldierPose, dt: number): void {
    const { pos, rot, idles } = this;
    const [v0, v1, v2, v3, v4] = this.v;
    const armed = p.hands === 'rifle' && p.aim < 0.5;
    for (let h = 1; h < 4; h++) idles[h] += ((p.habit === h && armed ? 1 : 0) - idles[h]) * (1 - Math.exp(-4 * dt));
    this.says += ((p.talking ? 1 : 0) - this.says) * (1 - Math.exp(-6 * dt));
    const [, smoke, chat, doze] = idles;
    if (smoke + chat + doze < 0.01) return;
    const t = this.breath;
    // Asleep on his feet: the head sinks, and every so often he catches himself.
    const sink = (t % 6.5) / 6.5;
    const down = sink < 0.94 ? 0.3 + 0.42 * smooth01(sink * 1.4) : 0.72 - 0.42 * smooth01((sink - 0.94) / 0.06);
    const bow = doze * down + smoke * 0.12 + chat * (0.05 + 0.07 * this.says * Math.sin(t * 5.1));
    const turn = chat * 0.12 * Math.sin(t * 1.3) + smoke * 0.2 * Math.sin(t * 0.7);
    rot[Bone.Head].multiply(this.q[2].setFromEuler(this.e.set(bow, turn, doze * 0.14 + chat * 0.05 * Math.sin(t * 0.9), 'YXZ')));
    const k = Math.max(smoke, chat * this.says);
    if (k < 0.01) return;
    const mouth = v0.set(0.02, 0.05, 0.13).applyQuaternion(rot[Bone.Head]).add(pos[Bone.Head]);
    const wrist = v1.set(0.23, 1.02, 0.2);
    if (smoke >= chat) {
      const up = toMouth(p.habitAge ?? 0);
      const tip = this.ember.copy(v2.set(0, -0.01, 0.13).applyQuaternion(rot[Bone.Head])).add(mouth);
      wrist.lerp(mouth.add(v2.set(0.07, -0.07, 0.05)), up);
      // Between the fingers on the way, between the lips at the end of it.
      tip.lerp(v2.set(wrist.x - 0.05, wrist.y + 0.06, wrist.z + 0.13), 1 - up);
      const S = SOLDIER_SCALE * p.scale;
      const [sin, cos] = [Math.sin(p.heading), Math.cos(p.heading)];
      tip.set(p.x + S * (tip.x * cos + tip.z * sin), p.y + S * tip.y, p.z + S * (tip.z * cos - tip.x * sin));
    } else wrist.set(0.2 + 0.06 * Math.sin(t * 3.1), 1.17 + 0.07 * Math.sin(t * 4.3), 0.3 + 0.04 * Math.sin(t * 2.3));
    const bones = [Bone.ArmL, Bone.ForeL, Bone.HandL];
    for (const b of bones) {
      this.was.pos[b].copy(pos[b]);
      this.was.rot[b].copy(rot[b]);
    }
    this.arm(true, wrist, v2.set(0.7, -0.75, -0.2), v3.set(-0.55, 0.75, 0.35).normalize(), v4.set(0, 0.2, 1));
    for (const b of bones) {
      pos[b].lerpVectors(this.was.pos[b], v0.copy(pos[b]), k);
      rot[b].slerpQuaternions(this.was.rot[b], this.q[2].copy(rot[b]), k);
    }
  }

  private last: RopePose = { h: 0, over: 0, way: 1, edge: 1.5, wall: 0.24 };

  /** Hand over hand, boots on the wall, rifle on his back; at the edge he presses himself up and swings a leg over. */
  private rope(r: RopePose, S: number): void {
    const { pos, rot, was } = this;
    const [v0, v1, v2, v3, v4] = this.v;
    if (r !== this.last) Object.assign(this.last, r);
    for (let b = 0; b < BONES; b++) {
      was.pos[b].copy(pos[b]);
      was.rot[b].copy(rot[b]);
    }
    const wall = r.wall / S;
    const edge = r.edge / S;
    const o = smooth01(r.over);
    const on = 1 - o;
    const down = r.way < 0;
    // One pull of an arm is worth this much height, in metres.
    const PULL = 0.62;
    const ph = r.h / S / PULL;
    const cyc = ph * Math.PI * 2;
    const press = Math.sin(Math.min(1, o * 1.15) * Math.PI);

    // Trunk: leaning back off the wall on the way, over the edge with the chest down on top of it.
    pos[Bone.Hips].set(Math.sin(cyc) * 0.03 * on, 0.8 + 0.02 * Math.cos(cyc * 2) * on + 0.13 * o, (down ? -0.16 : -0.06) * on + 0.02 * o);
    rot[Bone.Hips].setFromEuler(this.e.set((down ? 0.05 : -0.05) * on + 0.55 * press, Math.sin(cyc) * 0.1 * on, 0, 'YXZ'));
    rot[Bone.Spine].setFromEuler(this.e.set((down ? -0.22 : -0.1) * on + 0.75 * press, Math.sin(cyc) * -0.06 * on, 0, 'YXZ'));
    rot[Bone.Chest].setFromEuler(this.e.set((down ? -0.25 : -0.08) * on + 0.8 * press, Math.sin(cyc) * 0.16 * on, 0, 'YXZ'));
    this.child(Bone.Spine, Bone.Hips);
    this.child(Bone.Chest, Bone.Spine);
    this.child(Bone.Head, Bone.Chest);
    // Looking up at where he's going, or down past his boots.
    rot[Bone.Head].setFromEuler(this.e.set(down ? 0.5 * on : -0.55 * on + 0.1 * press, down ? 0.45 * on : 0, 0, 'YXZ'));

    for (const left of [false, true]) {
      const s = left ? 1 : -1;
      const f = (((ph + (left ? 0.5 : 0)) % 1) + 1) % 1;
      // Holding on while the body goes past, then reaching for the next hold.
      const HOLD = 0.62;
      const along = f < HOLD ? f / HOLD : 1 - smooth01((f - HOLD) / (1 - HOLD));
      const free = f < HOLD ? 0 : Math.sin(((f - HOLD) / (1 - HOLD)) * Math.PI);
      const wrist = v0;
      if (down && !left) wrist.set(-0.17, 0.86, 0.02);
      else wrist.set(s * (0.02 + 0.05 * free), (down ? 1.5 : 1.86) - along * PULL * HOLD, wall - 0.1 - 0.1 * free);
      // On the edge he's pressing down with both hands, until he's up.
      wrist.lerp(v1.set(s * 0.2, Math.max(0.5, edge + 0.06), wall + 0.1), smooth01(r.over * 5) * (1 - smooth01((r.over - 0.75) / 0.25)));
      this.arm(left, wrist, v2.set(s * 0.8, -0.7, -0.35), v3.set(-s * 0.25, 0.75, 0.6).normalize(), v4.set(0, 1, 0.1));

      // Boots flat against the wall, one step per pull; over the edge the right leg goes first.
      const g = (f + 0.25) % 1;
      const step = g < HOLD ? g / HOLD : 1 - smooth01((g - HOLD) / (1 - HOLD));
      const lift = g < HOLD ? 0 : Math.sin(((g - HOLD) / (1 - HOLD)) * Math.PI);
      const foot = v0.set(s * 0.13, (down ? 0.5 : 0.62) - step * PULL * HOLD, wall - 0.13 - 0.09 * lift);
      const swing = smooth01((r.over - (left ? 0.45 : 0.1)) / 0.5);
      foot.lerp(v1.set(s * 0.12, 0.09 + Math.sin(swing * Math.PI) * 0.45, left ? 0.1 : -0.08), swing);
      this.legTo(left, foot, s, -1.05 * (1 - swing), 0);
    }

    // The rifle hangs across his back.
    rot[Bone.Gun].copy(rot[Bone.Chest]).multiply(this.q[2].setFromEuler(this.e.set(Math.PI / 2 - 0.12, 0, 0.6, 'ZYX')));
    pos[Bone.Gun].copy(v0.set(0.08, 0.02, -0.21).applyQuaternion(rot[Bone.Chest])).add(pos[Bone.Chest]);

    const k = smooth01(this.hang);
    for (let b = 0; b < BONES; b++) {
      pos[b].lerpVectors(was.pos[b], v0.copy(pos[b]), k);
      rot[b].slerpQuaternions(was.rot[b], this.q[2].copy(rot[b]), k);
    }
  }

  private lastGrip: GripPose = { holding: true, k: 0, gap: 0.24 };

  /** An arm across the throat from behind, the other hand locking it; and whoever is on the inside of that, fighting it. */
  private grapple(r: GripPose, S: number): void {
    const { pos, rot, was } = this;
    const [v0, v1, v2, v3, v4] = this.v;
    if (r !== this.lastGrip) Object.assign(this.lastGrip, r);
    for (let b = 0; b < BONES; b++) {
      was.pos[b].copy(pos[b]);
      was.rot[b].copy(rot[b]);
    }
    const gap = r.gap / S;
    const k = smooth01(r.k);
    // He goes on struggling, less and less.
    const jerk = Math.sin(this.breath * 23) * (1 - k * k);
    const sag = 0.24 * k;
    if (r.holding) {
      pos[Bone.Hips].set(0.03 + jerk * 0.012, 0.88 - sag * 0.55, -0.05);
      rot[Bone.Hips].setFromEuler(this.e.set(-0.04, 0.16 + jerk * 0.05, 0, 'YXZ'));
      rot[Bone.Spine].setFromEuler(this.e.set(0.06 - 0.1 * k, 0.1, 0, 'YXZ'));
      rot[Bone.Chest].setFromEuler(this.e.set(0.1 - 0.12 * k, 0.05 + jerk * 0.05, 0, 'YXZ'));
    } else {
      pos[Bone.Hips].set(jerk * 0.03, 0.9 - sag, 0.06 + 0.05 * k);
      rot[Bone.Hips].setFromEuler(this.e.set(-0.1 - 0.12 * k, jerk * 0.14, 0, 'YXZ'));
      rot[Bone.Spine].setFromEuler(this.e.set(-0.16 - 0.1 * k, jerk * 0.1, 0, 'YXZ'));
      rot[Bone.Chest].setFromEuler(this.e.set(-0.2 - 0.06 * k, jerk * -0.12, jerk * 0.05, 'YXZ'));
    }
    this.child(Bone.Spine, Bone.Hips);
    this.child(Bone.Chest, Bone.Spine);
    this.child(Bone.Head, Bone.Chest);
    rot[Bone.Head].setFromEuler(r.holding ? this.e.set(0.12, -0.35, 0.18, 'YXZ') : this.e.set(-0.42 + 0.5 * k * k, jerk * 0.2, -0.12, 'YXZ'));

    const throat = 1.44 - sag;
    if (r.holding) {
      // Right forearm across the throat; the left hand behind the head, pushing.
      this.arm(false, v0.set(0.15, throat, gap + 0.1), v2.set(-0.85, -0.35, 0.45), v3.set(0.9, 0.1, -0.35).normalize(), v4.set(0, 1, 0.1));
      this.arm(true, v1.set(0.06, throat + 0.12, gap - 0.13), v2.set(0.9, -0.5, 0.1), v3.set(-0.55, 0.75, 0.3).normalize(), v4.set(0, 0.2, 1));
    } else {
      // Both hands at the arm round his neck, then they drop.
      const drop = 0.42 * smooth01((r.k - 0.6) / 0.4);
      for (const left of [false, true]) {
        const s = left ? 1 : -1;
        this.arm(left, v0.set(s * (0.1 + drop * 0.45), throat - 0.03 - drop + jerk * 0.02 * s, 0.16), v2.set(s * 0.9, -0.55, 0.25), v3.set(-s * 0.5, 0.8 - drop * 3, 0.1).normalize(), v4.set(0, 0.1, 1));
      }
    }
    for (const left of [false, true]) {
      const s = left ? 1 : -1;
      if (r.holding) this.legTo(left, v0.set(s * 0.17, 0.09, left ? 0.16 : -0.26), s, 0, s * 0.25);
      else {
        // Heels digging in, then sliding away.
        const kick = Math.max(0, Math.sin(this.breath * 13 + (left ? 0 : 2))) * (1 - k);
        this.legTo(left, v0.set(s * 0.13, 0.09 + kick * 0.07, 0.1 + 0.34 * k + kick * 0.1), s, -0.35 * k - kick * 0.3, s * 0.15);
      }
    }
    // The rifle hangs on its sling: across the back, or down the front.
    const holding = r.holding;
    rot[Bone.Gun].copy(rot[Bone.Chest]).multiply(this.q[2].setFromEuler(this.e.set(Math.PI / 2 - 0.12, 0, holding ? 0.6 : -0.5, 'ZYX')));
    pos[Bone.Gun].copy(v0.set(holding ? 0.08 : -0.12, holding ? 0.02 : -0.22, holding ? -0.21 : 0.2).applyQuaternion(rot[Bone.Chest])).add(pos[Bone.Chest]);

    const f = smooth01(this.clinch);
    for (let b = 0; b < BONES; b++) {
      pos[b].lerpVectors(was.pos[b], v0.copy(pos[b]), f);
      rot[b].slerpQuaternions(was.rot[b], this.q[2].copy(rot[b]), f);
    }
  }

  /** The left hand on the collar of somebody lying on the ground, wherever that is. */
  private haul(p: SoldierPose, to: { x: number; z: number }, S: number): void {
    const { pos } = this;
    const [v0, v1, v2, v3] = this.v;
    const [sin, cos] = [Math.sin(p.heading), Math.cos(p.heading)];
    const [dx, dz] = [(to.x - p.x) / S, (to.z - p.z) / S];
    const at = v0.set(dx * cos - dz * sin, 0.34, dx * sin + dz * cos);
    const k = smooth01(this.hauls);
    const hand = v1.copy(pos[Bone.HandL]).lerp(at, k);
    const back = at.z < 0;
    this.arm(true, hand, v2.set(0.9, back ? 0.2 : -0.3, back ? 0.5 : -0.4), v3.subVectors(hand, pos[Bone.ArmL]).normalize(), this.v[4].set(0, 1, 0.1));
  }

  /** Body and legs from the recordings; weapon, aim, actions and slopes on top. */
  private play(p: SoldierPose, anim: Animator, dt: number, gameDt: number): void {
    const S = SOLDIER_SCALE * p.scale;
    const { pos, rot } = this;
    const [v0, v1] = this.v;
    const ease = (from: number, to: number, rate: number): number => from + (to - from) * (1 - Math.exp(-rate * dt));
    const sin = Math.sin(p.heading);
    const cos = Math.cos(p.heading);
    const wish = this.wish;
    wish.side = (p.vx * cos - p.vz * sin) / S;
    wish.fwd = (p.vx * sin + p.vz * cos) / S;
    const dh = Number.isNaN(this.heading) ? 0 : p.heading - this.heading;
    wish.turned = Math.atan2(Math.sin(dh), Math.cos(dh));
    this.heading = p.heading;
    wish.posture = p.posture ?? 0;
    wish.low = p.low ?? false;
    wish.work = p.work ?? null;
    const armed = p.hands === 'rifle';
    const rifle = armed && !p.work;

    // A short action takes over an arm or the trunk; signalling or throwing, the rifle comes off the target.
    const set = this.set!;
    const kind = p.act ? ACTS[p.act] : undefined;
    const age = p.actAge ?? 0;
    const act = kind ? envelope(age, actSec(set, p.act!), kind.rise, kind.fall) : 0;
    const flinch = p.act === Act.Flinch ? act : 0;
    const gesture = act - flinch;
    if (act > 0) {
      addClip(this.acted, set[kind!.clip], flinch ? Math.min(age * 1.2, 0.6) : age, 1, true);
      settle(this.acted);
    }
    wish.aim = p.aim * (1 - gesture);
    this.aim = ease(this.aim, wish.aim, 11);
    const aim = smooth01(this.aim);
    anim.update(wish, dt, gameDt);
    const o = anim.pose;
    pos[Bone.Hips].set(o[0], o[1], o[2]);
    for (let b = 0; b < BODY; b++) rot[b].set(o[3 + b * 4], o[4 + b * 4], o[5 + b * 4], o[6 + b * 4]);

    const lying = anim.lying;
    const mv = smooth01(anim.moving);
    const down = anim.state === 'prone' && mv < 0.5;
    const br = Math.sin(this.breath * 1.7);
    const kick = p.sinceShot < 0.4 ? Math.exp(-p.sinceShot * 17) : 0;
    this.tall = ease(this.tall, rifle && anim.state === 'kneel' ? 0.85 : 0, 8);
    this.prop = ease(this.prop, rifle && down ? 1 - 0.8 * flinch : 0, 7);

    // Feet still where they were before he turned: the hips go halfway.
    const lag = (anim.lag[0] + anim.lag[1]) / 2;
    if (Math.abs(lag) > 0.005) {
      this.turn(Bone.Hips, lag * 0.55);
      this.turn(Bone.Spine, lag * 0.25);
    }

    // Trunk.
    if (rifle) {
      // With both hands on a rifle the shoulders swing less than when the arms are free.
      const f = v0.set(0, 0, 1).applyQuaternion(rot[Bone.Chest]);
      const swing = Math.atan2(f.x, f.z) * (1 - lying);
      this.turn(Bone.Chest, -0.5 * swing);
      this.turn(Bone.Spine, -0.25 * swing);
      const w = Math.max(aim, this.tall) * (1 - lying);
      if (w > 0.004) {
        const bladed = 0.14 + 0.36 * aim;
        const lean = 0.06 + 0.1 * aim + 0.05 * mv;
        this.lean(Bone.Spine, lean * 0.6 - p.pitch * 0.25 * aim, -bladed * 0.75, 0, w);
        this.lean(Bone.Chest, lean + br * 0.008 - p.pitch * 0.55 * aim - kick * 0.03, -bladed, 0.02 * aim, w);
        this.lean(Bone.Head, 0.04 + 0.1 * aim - p.pitch * (0.5 + 0.4 * aim), 0, -0.17 * aim, w);
      }
      if (this.prop > 0.004) {
        // On the elbows behind the rifle.
        const k = this.prop * lying;
        this.lean(Bone.Spine, 1.27 - p.pitch * 0.15, 0, 0, k);
        this.lean(Bone.Chest, 0.98 + br * 0.006 - p.pitch * 0.35 - kick * 0.02, -0.06, 0, k);
        this.lean(Bone.Head, 0.12 - p.pitch * 0.9, 0, -0.12 * aim, k);
      }
    }
    if (flinch) {
      for (const b of TRUNK) this.mix(b, this.acted, 0.75 * flinch * (1 - lying));
      pos[Bone.Hips].y -= 0.15 * flinch * (1 - lying);
    } else if (gesture && p.act === Act.Throw) {
      // Wind up and follow through from the hips, whatever the legs are doing.
      const q = this.q[3].set(-this.acted[3], -this.acted[4], -this.acted[5], this.acted[6]).premultiply(rot[Bone.Hips]);
      for (const b of TRUNK) this.mix(b, this.acted, gesture * (1 - lying), q);
    }
    if (this.hauls > 0.004 && p.tow) {
      // Bent low, and twisted towards what he's pulling.
      const [dx, dz] = [p.tow.x - p.x, p.tow.z - p.z];
      const side = Math.atan2(dx * cos - dz * sin, dx * sin + dz * cos);
      const k = 0.75 * smooth01(this.hauls);
      this.lean(Bone.Spine, 0.42, Math.max(-0.5, Math.min(0.9, side * 0.35)), 0, k);
      this.lean(Bone.Chest, 0.55, Math.max(-0.7, Math.min(1.2, side * 0.5)), 0, k);
    }
    // Eyes on the way ahead, not on his boots.
    const look = v0.set(0, 0, 1).applyQuaternion(rot[Bone.Head]);
    const most = rifle && anim.state !== 'shift' ? 0.16 : 0.5;
    const nod = Math.asin(Math.min(1, Math.max(-1, -look.y))) - most;
    if (nod > 0 && !flinch) rot[Bone.Head].premultiply(this.q[0].setFromAxisAngle(v1.set(-look.z, 0, look.x).normalize(), nod));

    this.child(Bone.Spine, Bone.Hips);
    this.child(Bone.Chest, Bone.Spine);
    this.child(Bone.Head, Bone.Chest);
    pos[Bone.Head].addScaledVector(v0.set(-0.028, 0, 0.03).applyQuaternion(rot[Bone.Head]), aim);

    this.boots(p, anim, S, sin, cos, flinch > 0);

    // Arms.
    if (rifle) this.holdRifle(p, anim.phase, smooth01((Math.hypot(wish.side, wish.fwd) - 1.6) / 2.6), mv, aim, kick, br, lying);
    else if (p.hands === 'load') this.carryLoad();
    else {
      for (const b of [Bone.ArmR, Bone.ArmL]) this.child(b, Bone.Chest);
      this.forearms(true);
      this.forearms(false);
    }
    // He puts the rifle down beside him once he's low enough, and picks it up again before getting up.
    this.laid = ease(this.laid, armed && p.work && pos[Bone.Hips].y < 0.6 ? 1 : 0, 9);
    if (armed && (p.work || this.laid > 0.005)) {
      const k = smooth01(this.laid);
      if (!rifle) this.holdRifle(p, anim.phase, 0, mv, 0, 0, br, 0);
      pos[Bone.Gun].lerp(v0.set(-0.42, 0.045, 0.2), k);
      rot[Bone.Gun].slerp(this.q[3].setFromEuler(this.e.set(0, 0.25, Math.PI / 2, 'YXZ')), k);
      for (const left of [false, true]) {
        for (const b of left ? LEFT_ARM : RIGHT_ARM) this.mix(b, anim.pose, k);
        this.forearms(left);
      }
    }
    if (gesture) {
      const left = p.act !== Act.Throw;
      const q = this.q[3];
      const c = 3 + Bone.Chest * 4;
      q.set(-this.acted[c], -this.acted[c + 1], -this.acted[c + 2], this.acted[c + 3]).premultiply(rot[Bone.Chest]);
      for (const b of left ? LEFT_ARM : RIGHT_ARM) this.mix(b, this.acted, gesture, q);
      this.forearms(left);
    }

    // Lying on a slope, the whole body leans with it.
    this.tilt.identity();
    if (p.ground && lying > 0.02) {
      const g = p.ground;
      const at = (x: number, z: number): number => (g(p.x + (x * cos + z * sin) * S, p.z + (-x * sin + z * cos) * S) - p.y) / S;
      const pitch = Math.atan((at(0, -0.7) - at(0, 0.9)) / 1.6);
      const roll = Math.atan((at(0.35, 0.1) - at(-0.35, 0.1)) / 0.7);
      this.tilt.setFromEuler(this.e.set(pitch * lying, 0, roll * lying, 'YXZ'));
    }
  }

  private wish = { side: 0, fwd: 0, turned: 0, posture: 0, aim: 0, low: false, work: null as 'dig' | 'fix' | null };

  /** Legs as recorded, unless the ground, a turn or a lowered body asks for something else. */
  private boots(p: SoldierPose, anim: Animator, S: number, sin: number, cos: number, bent: boolean): void {
    const { pos, rot } = this;
    const ankles = this.ankles;
    const down = 1 - anim.lying;
    const rise = this.rise;
    rise[0] = rise[1] = 0;
    // Where the recording has the feet: from the hips as they were, before a flinch lowered them.
    const now = pos[Bone.Hips].y;
    pos[Bone.Hips].y = anim.pose[1];
    for (let k = 0; k < 2; k++) {
      const T = LEG[k][0];
      const N = LEG[k][1];
      const A = LEG[k][2];
      const lag = anim.lag[k];
      if (Math.abs(lag) > 0.005) for (const b of LEG[k]) this.turn(b, lag);
      this.child(T, Bone.Hips);
      this.child(N, T);
      this.child(A, N);
      ankles[k].copy(pos[A]);
      if (p.ground && down > 0.02) {
        const x = pos[A].x;
        const z = pos[A].z;
        const g = (p.ground(p.x + (x * cos + z * sin) * S, p.z + (-x * sin + z * cos) * S) - p.y) / S;
        rise[k] = Math.max(-0.3, Math.min(0.3, g)) * down;
      }
      if (anim.landed[k]) {
        const { x, z } = pos[A];
        const f = this.v[0].set(0, 0, 0.035).applyQuaternion(rot[A]);
        this.steps.push({ x: p.x + ((x + f.x) * cos + (z + f.z) * sin) * S, z: p.z + (-(x + f.x) * sin + (z + f.z) * cos) * S, heading: p.heading, left: k === 1 });
      }
    }
    // Hips go with the lower foot, or with both when he's on a knee.
    const hips = anim.state === 'kneel' ? (rise[0] + rise[1]) / 2 : Math.min(rise[0], rise[1]);
    pos[Bone.Hips].y = now + hips;
    if (hips) for (const b of TRUNK) pos[b].y += hips;
    for (let k = 0; k < 2; k++) {
      const T = LEG[k][0];
      const N = LEG[k][1];
      const A = LEG[k][2];
      const up = rise[k] + anim.lift[k];
      if (!bent && Math.abs(up - hips) < 0.006 && Math.abs(anim.lag[k]) < 0.005) {
        if (hips) for (const b of LEG[k]) pos[b].y += hips;
        continue;
      }
      const to = ankles[k];
      to.y += up;
      this.child(T, Bone.Hips);
      const pole = this.v[1].set(0, 0, 1).applyQuaternion(rot[T]);
      this.reach(pos[T], to, pole, THIGH, SHIN, pos[N]);
      pos[A].copy(to);
      this.leg.set(this.v[10].subVectors(pos[N], pos[T]), pole, rot[T]);
      this.leg.set(this.v[10].subVectors(pos[A], pos[N]), pole, rot[N]);
    }
  }
  private ankles = [new V(), new V()];
  private rise = [0, 0];

  private turn(b: number, a: number): void {
    this.rot[b].premultiply(this.q[2].setFromAxisAngle(UP, a));
  }

  /** Bring a bone towards an attitude given as turns about x, y and z. */
  private lean(b: number, x: number, y: number, z: number, k: number): void {
    this.rot[b].slerp(this.q[2].setFromEuler(this.e.set(x, y, z, 'YXZ')), Math.min(1, k));
  }

  /** Bring a bone towards a recorded pose, carried along by `by`. */
  private mix(b: number, from: Flat, k: number, by?: THREE.Quaternion): void {
    const o = 3 + b * 4;
    const q = this.q[2].set(from[o], from[o + 1], from[o + 2], from[o + 3]);
    if (by) q.premultiply(by);
    this.rot[b].slerp(q, k);
  }

  private forearms(left: boolean): void {
    this.child(left ? Bone.ForeL : Bone.ForeR, left ? Bone.ArmL : Bone.ArmR);
    this.child(left ? Bone.HandL : Bone.HandR, left ? Bone.ForeL : Bone.ForeR);
  }

  /** Into the world. */
  private place(p: SoldierPose): void {
    const S = SOLDIER_SCALE * p.scale;
    const { pos, rot, matrices: out } = this;
    const w = this.q[0].setFromAxisAngle(UP, p.heading);
    if (this.anim) w.multiply(this.tilt);
    const wx = w.x;
    const wy = w.y;
    const wz = w.z;
    const ww = w.w;
    for (let b = 0; b < BONES; b++) {
      // World turn and scale of the bone, and the shift that takes the joint from where the mesh has it to where it is now.
      const r = rot[b];
      const x = ww * r.x + wx * r.w + wy * r.z - wz * r.y;
      const y = ww * r.y - wx * r.z + wy * r.w + wz * r.x;
      const z = ww * r.z + wx * r.y - wy * r.x + wz * r.w;
      const q = ww * r.w - wx * r.x - wy * r.y - wz * r.z;
      const x2 = 2 * S * x;
      const y2 = 2 * S * y;
      const z2 = 2 * S * z;
      const m0 = S - y * y2 - z * z2;
      const m1 = x * y2 + q * z2;
      const m2 = x * z2 - q * y2;
      const m4 = x * y2 - q * z2;
      const m5 = S - x * x2 - z * z2;
      const m6 = y * z2 + q * x2;
      const m8 = x * z2 + q * y2;
      const m9 = y * z2 - q * x2;
      const m10 = S - x * x2 - y * y2;
      // The joint in the world.
      const j = pos[b];
      const tx = 2 * (wy * j.z - wz * j.y);
      const ty = 2 * (wz * j.x - wx * j.z);
      const tz = 2 * (wx * j.y - wy * j.x);
      const rx = RX[b];
      const ry = RY[b];
      const rz = RZ[b];
      const o = b * 16;
      out[o] = m0;
      out[o + 1] = m1;
      out[o + 2] = m2;
      out[o + 4] = m4;
      out[o + 5] = m5;
      out[o + 6] = m6;
      out[o + 8] = m8;
      out[o + 9] = m9;
      out[o + 10] = m10;
      out[o + 12] = p.x + (j.x + ww * tx + wy * tz - wz * ty) * S - m0 * rx - m4 * ry - m8 * rz;
      out[o + 13] = p.y + (j.y + ww * ty + wz * tx - wx * tz) * S - m1 * rx - m5 * ry - m9 * rz;
      out[o + 14] = p.z + (j.z + ww * tz + wx * ty - wy * tx) * S - m2 * rx - m6 * ry - m10 * rz;
      out[o + 15] = 1;
    }
    this.muzzle.copy(GUN_MUZZLE).applyQuaternion(rot[Bone.Gun]).add(pos[Bone.Gun]).applyQuaternion(w).multiplyScalar(S);
    this.muzzle.x += p.x;
    this.muzzle.y += p.y;
    this.muzzle.z += p.z;
  }

  /** Movement worked out from scratch: used until the recordings are there, or if they never come. */
  private walk(p: SoldierPose, dt: number, gameDt: number): void {
    const S = SOLDIER_SCALE * p.scale;
    const [v0, , , v3, , v5, v6, , v8] = this.v;
    const { pos, rot } = this;
    const ease = (from: number, to: number, rate: number): number => from + (to - from) * (1 - Math.exp(-rate * dt));

    // Movement in his own frame, metres per second.
    const sin = Math.sin(p.heading);
    const cos = Math.cos(p.heading);
    const side = (p.vx * cos - p.vz * sin) / S;
    const fwd = (p.vx * sin + p.vz * cos) / S;
    const speed = Math.hypot(side, fwd);
    this.move = ease(this.move, speed > 0.15 ? 1 : 0, 9);
    this.aim = ease(this.aim, p.aim, 11);
    this.crouch = ease(this.crouch, Math.max(p.crouch, p.posture ? 1 : 0), 8);
    if (speed > 0.15) {
      this.dirX = ease(this.dirX, side / speed, 10);
      this.dirZ = ease(this.dirZ, fwd / speed, 10);
    }
    const mv = this.move;
    const aim = smooth01(this.aim);
    const run = smooth01((speed - 1.6) / 2.6);
    const stride = Math.min(2.5, 0.75 + speed * 0.36);
    if (speed > 0.15) this.phase += (speed * gameDt) / stride;
    const ph = this.phase % 1;
    const TAU = Math.PI * 2;
    const br = Math.sin(this.breath * 1.7);

    // Hips.
    const bob = Math.cos(ph * TAU * 2) * (0.018 + 0.022 * run) * mv;
    const sway = Math.sin(ph * TAU) * 0.02 * mv;
    const drop = 0.035 + 0.045 * run * mv + 0.02 * aim + 0.33 * this.crouch;
    pos[Bone.Hips].set(sway + 0.015 * aim, REST[Bone.Hips][1] - drop + bob, -0.02 * this.crouch);
    const bladed = 0.5 * aim + 0.12 * (1 - mv);
    this.e.set(0.05 + 0.1 * run * mv, -bladed * 0.45 + Math.sin(ph * TAU) * 0.13 * mv * (1 - aim * 0.7), Math.cos(ph * TAU) * 0.03 * mv, 'YXZ');
    rot[Bone.Hips].setFromEuler(this.e);

    // Spine and chest: lean into the run, counter-twist, square the shoulders to the rifle.
    const kick = p.sinceShot < 0.4 ? Math.exp(-p.sinceShot * 17) : 0;
    const lean = 0.05 + 0.2 * run * mv * (1 - 0.4 * aim) + 0.07 * aim + 0.12 * this.crouch;
    this.e.set(lean * 0.6 - p.pitch * 0.25 * aim, -bladed * 0.75 - Math.sin(ph * TAU) * 0.07 * mv, 0, 'YXZ');
    rot[Bone.Spine].setFromEuler(this.e);
    this.e.set(lean + br * 0.008 - p.pitch * 0.55 * aim - kick * 0.03, -bladed - Math.sin(ph * TAU) * 0.13 * mv * (1 - aim * 0.7), 0.02 * aim, 'YXZ');
    rot[Bone.Chest].setFromEuler(this.e);
    this.child(Bone.Spine, Bone.Hips);
    this.child(Bone.Chest, Bone.Spine);
    pos[Bone.Chest].y += br * 0.0015;

    // Head: eyes on where he's aiming; tucked onto the stock when he does.
    this.child(Bone.Head, Bone.Chest);
    this.e.set(0.04 + 0.1 * aim - p.pitch * (0.5 + 0.4 * aim) + 0.05 * run * mv, 0.02 * Math.sin(this.breath * 0.37) * (1 - aim), -0.17 * aim, 'YXZ');
    rot[Bone.Head].setFromEuler(this.e);
    pos[Bone.Head].x -= 0.028 * aim;
    pos[Bone.Head].z += 0.03 * aim;

    const chest = rot[Bone.Chest];
    if (p.hands === 'rifle') this.holdRifle(p, ph, run, mv, aim, kick, br, 0);
    else if (p.hands === 'load') this.carryLoad();
    else {
      for (const left of [false, true]) {
        const s = left ? 1 : -1;
        const swing = Math.cos(ph * TAU + (left ? 0 : Math.PI)) * (0.17 + 0.12 * run) * mv;
        const wrist = v5.set(s * (0.25 + 0.01 * br), -0.33 + 0.14 * run * mv + Math.abs(swing) * 0.12, 0.05 + swing);
        wrist.applyQuaternion(chest).add(pos[Bone.Chest]);
        const dir = v8.set(-s * 0.08, -1, 0.25 + swing).normalize();
        this.arm(left, wrist, v6.set(s * 0.5, -0.1, -0.9), dir, v3.set(0, 0.1, 1));
      }
    }

    // Legs.
    const stance = 0.62 - 0.26 * run;
    const yawBack = -bladed * 0.3;
    for (const left of [false, true]) {
      const f = (ph + (left ? 0.5 : 0)) % 1;
      const sx = left ? 1 : -1;
      // Standing: feet apart, left foot forward when shooting or kneeling.
      const ahead = (left ? 0.13 : -0.13) * (0.35 + 0.9 * aim + 1.1 * this.crouch);
      const sxStand = sx * (0.105 + 0.03 * aim);
      let lift = 0;
      let along = 0;
      let footPitch = 0;
      const half = (stride * stance) / 2;
      const onGround = f < stance;
      if (onGround) {
        const t = f / stance;
        along = half * (1 - 2 * t);
        footPitch = -0.22 * (1 - smooth01(t / 0.2)) * (1 - run) + 0.62 * smooth01((t - 0.68) / 0.32);
        lift = 0.055 * smooth01((t - 0.68) / 0.32);
      } else {
        const t = (f - stance) / (1 - stance);
        along = half * (-1 + 2 * smooth01(t));
        lift = Math.sin(t * Math.PI) * (0.1 + 0.2 * run) + 0.055 * (1 - t);
        footPitch = 0.62 + 0.35 * run - (0.84 + 0.35 * run) * smooth01(t * 1.05);
      }
      const k = left ? 1 : 0;
      if (onGround && !this.down[k] && mv > 0.5) this.steps.push({ x: 0, z: 0, heading: 0, left });
      const landed = onGround && !this.down[k] && mv > 0.5;
      this.down[k] = onGround;
      const ankle = v0.set(
        sxStand * (1 - 0.35 * mv) + this.dirX * along * mv,
        REST[Bone.FootL][1] + lift * mv,
        ahead * (1 - mv) + this.dirZ * along * mv - 0.015,
      );
      // Kneeling: the right knee goes to the ground, toes tucked behind.
      let kneel = 0;
      if (!left) {
        kneel = this.crouch * (1 - mv);
        ankle.z -= 0.28 * kneel;
        ankle.y += 0.05 * kneel;
      }
      // Follow the slope.
      if (p.ground) {
        const wx = p.x + (ankle.x * cos + ankle.z * sin) * S;
        const wz = p.z + (-ankle.x * sin + ankle.z * cos) * S;
        ankle.y += Math.max(-0.2, Math.min(0.25, (p.ground(wx, wz) - p.y) / S));
      }
      if (landed) {
        const st = this.steps[this.steps.length - 1];
        const tz = ankle.z + 0.035;
        st.x = p.x + (ankle.x * cos + tz * sin) * S;
        st.z = p.z + (-ankle.x * sin + tz * cos) * S;
        st.heading = p.heading;
      }
      this.legTo(left, ankle, sx, footPitch * mv + 0.85 * kneel, yawBack + sx * 0.12);
    }
  }

  /** Both arms round something held out in front. */
  private carryLoad(): void {
    const [, , , v3, , v5, v6, , v8] = this.v;
    for (const left of [false, true]) {
      const s = left ? 1 : -1;
      const wrist = v5.set(s * 0.15, -0.2, 0.31).applyQuaternion(this.rot[Bone.Chest]).add(this.pos[Bone.Chest]);
      this.arm(left, wrist, v6.set(s * 0.5, -0.8, -0.9), v8.set(-s * 0.55, 0.1, 0.8).normalize(), v3.set(0, 0.9, 0.2));
    }
  }

  /** Rifle low or at the shoulder, and both hands where they belong on it. */
  private holdRifle(p: SoldierPose, ph: number, run: number, mv: number, aim: number, kick: number, br: number, lying: number): void {
    const [v0, v1, v2, v3, v4, v5, v6, v7, v8, v9] = this.v;
    const { pos, rot } = this;
    const TAU = Math.PI * 2;
    const chest = rot[Bone.Chest];
    // Rifle: held low across the body, or shouldered.
    const low = v0.set(-0.115, -0.115 + br * 0.003, 0.25).applyQuaternion(chest).add(pos[Bone.Chest]);
    low.x += Math.sin(ph * TAU) * 0.018 * mv;
    low.y += Math.cos(ph * TAU * 2 + 0.6) * 0.014 * mv;
    this.e.set(0.62 - 0.16 * mv * run, 0.56 + 0.14 * mv * run, 0.22, 'YXZ');
    const lowQ = this.q[0].setFromEuler(this.e);
    if (lying > 0) {
      // Down on the ground: across the forearms, clear of the sand, moving with the elbows.
      const flat = v1.set(-0.1 + Math.sin(ph * TAU) * 0.05 * mv, 0.02, 0.24 + Math.cos(ph * TAU * 2) * 0.03 * mv).add(pos[Bone.Chest]);
      flat.y = Math.max(0.13, Math.min(flat.y, 0.2));
      low.lerp(flat, lying);
      lowQ.slerp(this.q[2].setFromEuler(this.e.set(-0.06, 0.95, 0.75, 'YXZ')), lying);
    }
    // Shouldered: butt in the right shoulder pocket, sights level with the eye.
    this.e.set(-p.pitch - kick * 0.035, br * 0.004, 0, 'YXZ');
    const aimQ = this.q[1].setFromEuler(this.e);
    const eye = v1.set(-0.012, 0.098, 0.1).applyQuaternion(rot[Bone.Head]).add(pos[Bone.Head]);
    const held = v2.set(0, -0.143, 0.215 - kick * 0.03).applyQuaternion(aimQ).add(eye);
    // Behind it on his elbows it always points ahead.
    const up = Math.max(aim, this.prop * lying);
    pos[Bone.Gun].lerpVectors(low, held, up);
    rot[Bone.Gun].slerpQuaternions(lowQ, aimQ, up);
    if (p.reload >= 0) {
      // Tip the rifle to get at the magazine well.
      const r = Math.sin(Math.min(1, Math.max(0, p.reload)) * Math.PI);
      const tip = this.q[2].setFromEuler(this.e.set(-0.3 * r, 0.1 * r, 0.55 * r));
      rot[Bone.Gun].multiply(tip);
      pos[Bone.Gun].y -= 0.05 * r;
    }
    const gun = rot[Bone.Gun];

    // Hands on the rifle: right on the grip, left under the handguard (or fetching a magazine).
    const gripAxis = v3.set(0, 0.96, 0.28).applyQuaternion(gun);
    const rDir = v4.set(0.35, -0.12, 0.93).applyQuaternion(gun).normalize();
    const rWrist = v5.set(-0.03, -0.024, -0.082).applyQuaternion(gun).add(pos[Bone.Gun]);
    this.arm(false, rWrist, v6.set(-0.75, -0.8 + 0.25 * aim * (1 - lying) - 0.5 * lying, -0.35 * (1 - lying)), rDir, gripAxis);

    const lHold = v7.copy(GUN_LEFT_HAND);
    const lDir = v8.set(-0.62, 0.62, 0.48).normalize();
    if (p.reload >= 0) {
      // Magazine out, down to a pouch, back in.
      const r = p.reload;
      const toMag = smooth01(r / 0.18) * (1 - smooth01((r - 0.82) / 0.18));
      const toPouch = smooth01((r - 0.25) / 0.17) * (1 - smooth01((r - 0.52) / 0.2));
      lHold.lerp(GUN_MAG, toMag);
      lHold.applyQuaternion(gun).add(pos[Bone.Gun]);
      lHold.lerp(v9.set(0.05, -0.1, 0.22).applyQuaternion(chest).add(pos[Bone.Chest]), toPouch);
    } else {
      lHold.applyQuaternion(gun).add(pos[Bone.Gun]);
    }
    lDir.applyQuaternion(gun);
    const lAxis = v3.set(0, 0.06, 1).applyQuaternion(gun);
    // From the held bar back to the wrist, along the hand and off the palm.
    const palm = v9.crossVectors(lDir, lAxis).normalize();
    const lWrist = v5.copy(lHold).addScaledVector(lDir, -0.085).addScaledVector(palm, -0.03);
    if (p.reload < 0) {
      // Out of reach: he holds it a little closer to himself.
      const z = v8.set(0, 0, 1).applyQuaternion(gun);
      const far = v7.subVectors(lWrist, pos[Bone.ArmL]);
      const over = far.lengthSq() - ((UPPER_ARM + FOREARM) * 0.996) ** 2;
      const b = far.dot(z);
      if (over > 0 && b > 0) lWrist.addScaledVector(z, -Math.min(0.13, b - Math.sqrt(Math.max(0, b * b - over))));
      lDir.set(-0.62, 0.62, 0.48).normalize().applyQuaternion(gun);
    }
    this.arm(true, lWrist, v6.set(0.7, -0.95 - 0.35 * lying, 0.05), lDir, lAxis);
  }

  /** Place a joint where its parent's rotation carries it. */
  private child(b: number, parent: number): void {
    this.pos[b].set(RX[b] - RX[parent], RY[b] - RY[parent], RZ[b] - RZ[parent]).applyQuaternion(this.rot[parent]).add(this.pos[parent]);
  }

  /** Two-bone reach: writes the middle joint and returns the (possibly shortened) end. */
  private reach(a: THREE.Vector3, target: THREE.Vector3, pole: THREE.Vector3, l1: number, l2: number, mid: THREE.Vector3): void {
    const d = this.v[10].subVectors(target, a);
    let len = d.length();
    const max = (l1 + l2) * 0.998;
    if (len > max) {
      target.copy(a).addScaledVector(d, max / len);
      d.multiplyScalar(max / len);
      len = max;
    }
    len = Math.max(len, Math.abs(l1 - l2) + 0.01);
    d.normalize();
    const c = (l1 * l1 + len * len - l2 * l2) / (2 * l1 * len);
    const ang = Math.acos(Math.min(1, Math.max(-1, c)));
    const n = this.v[11].copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
    mid.copy(a).addScaledVector(d, Math.cos(ang) * l1).addScaledVector(n, Math.sin(ang) * l1);
  }

  private arm(left: boolean, wrist: THREE.Vector3, pole: THREE.Vector3, handDir: THREE.Vector3, barAxis: THREE.Vector3): void {
    const { pos, rot } = this;
    const U = left ? Bone.ArmL : Bone.ArmR;
    const F = left ? Bone.ForeL : Bone.ForeR;
    const H = left ? Bone.HandL : Bone.HandR;
    const al = left ? this.armL : this.armR;
    this.child(U, Bone.Chest);
    // Shoulders come forward to help reach the rifle.
    pos[U].add(this.v[11].set(0, 0, 0.03).applyQuaternion(rot[Bone.Chest]));
    this.reach(pos[U], wrist, pole, UPPER_ARM, FOREARM, pos[F]);
    pos[H].copy(wrist);
    // The crook of the elbow faces away from the pole.
    const d1 = this.v[10].subVectors(pos[F], pos[U]);
    const inner = this.v[11].copy(pole).negate();
    al.set(d1, inner, rot[U]);
    d1.subVectors(pos[H], pos[F]);
    al.set(d1, inner, rot[F]);
    al.set(handDir, barAxis, rot[H]);
  }

  private legTo(left: boolean, ankle: THREE.Vector3, sx: number, pitch: number, toe: number): void {
    const { pos, rot } = this;
    const T = left ? Bone.ThighL : Bone.ThighR;
    const N = left ? Bone.ShinL : Bone.ShinR;
    const A = left ? Bone.FootL : Bone.FootR;
    this.child(T, Bone.Hips);
    const pole = this.v[1].set(sx * 0.12 + Math.sin(toe) * 0.5, 0, 1);
    this.reach(pos[T], ankle, pole, THIGH, SHIN, pos[N]);
    pos[A].copy(ankle);
    const d = this.v[10].subVectors(pos[N], pos[T]);
    this.leg.set(d, pole, rot[T]);
    d.subVectors(pos[A], pos[N]);
    this.leg.set(d, pole, rot[N]);
    rot[A].setFromEuler(this.e.set(pitch, toe, 0, 'YXZ'));
  }
}
