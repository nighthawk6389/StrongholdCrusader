import * as THREE from 'three';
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
}

const V = THREE.Vector3;
const Q = THREE.Quaternion;
const UP = new V(0, 1, 0);

function smooth01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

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
 * Poses one soldier: feet planted by the distance he has covered (so they don't slide), knees and
 * elbows solved from where the feet and hands have to be, hands locked to the rifle.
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
  private world = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private t = new THREE.Matrix4();
  private v = Array.from({ length: 12 }, () => new V());
  private q = Array.from({ length: 4 }, () => new Q());
  private e = new THREE.Euler();

  private armR = new Aligner(new V(-ARM_X, ARM_Y, 0), new V(0, 0, 1));
  private armL = new Aligner(new V(ARM_X, ARM_Y, 0), new V(0, 0, 1));
  private leg = new Aligner(new V(0, -1, 0), new V(0, 0, 1));

  /** `seed` keeps soldiers out of step with each other. */
  constructor(seed = 0) {
    this.phase = (seed * 0.37) % 1;
    this.breath = (seed * 1.73) % 10;
  }

  /** `dt` real seconds (easing between poses), `gameDt` game seconds (walking, breathing; 0 while paused). */
  update(p: SoldierPose, dt: number, gameDt = dt): void {
    const S = SOLDIER_SCALE * p.scale;
    const [v0, v1, , v3, , v5, v6, , v8] = this.v;
    const { pos, rot } = this;
    this.steps.length = 0;
    const ease = (from: number, to: number, rate: number): number => from + (to - from) * (1 - Math.exp(-rate * dt));

    // Movement in his own frame, metres per second.
    const sin = Math.sin(p.heading);
    const cos = Math.cos(p.heading);
    const side = (p.vx * cos - p.vz * sin) / S;
    const fwd = (p.vx * sin + p.vz * cos) / S;
    const speed = Math.hypot(side, fwd);
    this.move = ease(this.move, speed > 0.15 ? 1 : 0, 9);
    this.aim = ease(this.aim, p.aim, 11);
    this.crouch = ease(this.crouch, p.crouch, 8);
    if (speed > 0.15) {
      this.dirX = ease(this.dirX, side / speed, 10);
      this.dirZ = ease(this.dirZ, fwd / speed, 10);
    }
    const mv = this.move;
    const aim = smooth01(this.aim);
    const run = smooth01((speed - 1.6) / 2.6);
    const stride = Math.min(2.5, 0.75 + speed * 0.36);
    if (speed > 0.15) this.phase += (speed * gameDt) / stride;
    this.breath += gameDt;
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
    if (p.hands === 'rifle') this.holdRifle(p, ph, run, mv, aim, kick, br);
    else {
      for (const left of [false, true]) {
        const s = left ? 1 : -1;
        const swing = Math.cos(ph * TAU + (left ? 0 : Math.PI)) * (0.17 + 0.12 * run) * mv;
        const load = p.hands === 'load';
        const wrist = load ? v5.set(s * 0.15, -0.2, 0.31) : v5.set(s * (0.25 + 0.01 * br), -0.33 + 0.14 * run * mv + Math.abs(swing) * 0.12, 0.05 + swing);
        wrist.applyQuaternion(chest).add(pos[Bone.Chest]);
        const dir = load ? v8.set(-s * 0.55, 0.1, 0.8).normalize() : v8.set(-s * 0.08, -1, 0.25 + swing).normalize();
        this.arm(left, wrist, v6.set(s * 0.5, load ? -0.8 : -0.1, -0.9), dir, v3.set(0, load ? 0.9 : 0.1, load ? 0.2 : 1));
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

    // To the world.
    this.world.compose(v0.set(p.x, p.y, p.z), this.q[0].setFromAxisAngle(UP, p.heading), v1.setScalar(S));
    for (let b = 0; b < BONES; b++) {
      this.m.compose(pos[b], rot[b], v1.set(1, 1, 1));
      this.m.multiply(this.t.makeTranslation(-REST[b][0], -REST[b][1], -REST[b][2]));
      this.m.premultiply(this.world);
      this.m.toArray(this.matrices, b * 16);
    }
    this.muzzle.copy(GUN_MUZZLE).applyQuaternion(rot[Bone.Gun]).add(pos[Bone.Gun]).applyMatrix4(this.world);
  }

  /** Rifle low or at the shoulder, and both hands where they belong on it. */
  private holdRifle(p: SoldierPose, ph: number, run: number, mv: number, aim: number, kick: number, br: number): void {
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
    // Shouldered: butt in the right shoulder pocket, sights level with the eye.
    this.e.set(-p.pitch - kick * 0.035, br * 0.004, 0, 'YXZ');
    const aimQ = this.q[1].setFromEuler(this.e);
    const eye = v1.set(-0.012, 0.098, 0.1).applyQuaternion(rot[Bone.Head]).add(pos[Bone.Head]);
    const held = v2.set(0, -0.143, 0.215 - kick * 0.03).applyQuaternion(aimQ).add(eye);
    pos[Bone.Gun].lerpVectors(low, held, aim);
    rot[Bone.Gun].slerpQuaternions(lowQ, aimQ, aim);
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
    this.arm(false, rWrist, v6.set(-0.75, -0.8 + 0.25 * aim, -0.35), rDir, gripAxis);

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
    this.arm(true, lWrist, v6.set(0.7, -0.95, 0.05), lDir, lAxis);
  }

  /** Place a joint where its parent's rotation carries it. */
  private child(b: number, parent: number): void {
    const r = REST[b];
    const pr = REST[parent];
    this.pos[b].set(r[0] - pr[0], r[1] - pr[1], r[2] - pr[2]).applyQuaternion(this.rot[parent]).add(this.pos[parent]);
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
    pos[U].z += 0.03;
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
