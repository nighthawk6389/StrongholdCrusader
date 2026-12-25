import * as THREE from 'three';
import { FALLS, meet, type MoveSet } from './animator';
import { addClip, BODY, Fade, flat, OFFSET, PARENT as BODY_PARENT, settle, type Clip } from './motion';
import { Bone, BONES, REST, SOLDIER_SCALE } from './soldierModel';

const V = THREE.Vector3;
const Q = THREE.Quaternion;
type P3 = readonly [number, number, number];

/** Ways to lie: face down, on the back, on the side. */
export const LYING = 3;
/** Seconds from the hit until he lies still. */
export const FALL_SEC = 0.6;
/** Where the hips come to rest, in metres in front of (or behind) where he stood. */
const REACH = 0.5;

/** (The rifle hangs on nothing.) */
const PARENT: readonly number[] = BODY_PARENT;

export interface Pose {
  pos: THREE.Vector3[];
  rot: THREE.Quaternion[];
}

/** Put a joint where its parent's rotation carries it. */
function carry(p: Pose, b: number): void {
  const a = PARENT[b];
  p.pos[b].copy(OFFSET[b]).applyQuaternion(p.rot[a]).add(p.pos[a]);
}

interface Lie {
  /** Turn of the whole body from standing, as three.js YXZ angles after the roll around his length. */
  pitch: number;
  roll: number;
  hips: number;
  chest: P3;
  head: P3;
  /** Points (metres, hips over the origin) each elbow and wrist, knee and ankle reaches for; then how the foot turns. */
  armR: [P3, P3];
  armL: [P3, P3];
  legR: [P3, P3, P3];
  legL: [P3, P3, P3];
  gun: { at: P3; yaw: number };
}

const H = Math.PI / 2;
const LIES: Lie[] = [
  {
    pitch: H - 0.06, roll: 0.12, hips: 0.15, chest: [0.04, 0, 0.06], head: [-0.12, 1.0, 0],
    armR: [[-0.46, 0.06, 0.6], [-0.38, 0.05, 0.88]],
    armL: [[0.44, 0.06, 0.36], [0.52, 0.05, 0.08]],
    legR: [[-0.17, 0.09, -0.47], [-0.22, 0.1, -0.9], [1.1, -0.35, 0]],
    legL: [[0.44, 0.09, -0.27], [0.3, 0.08, -0.68], [0.9, 0.9, 0]],
    gun: { at: [-0.62, 0.035, 0.5], yaw: 0.5 },
  },
  {
    pitch: -H + 0.4, roll: 0.1, hips: 0.15, chest: [-0.05, 0.08, 0], head: [-0.42, 0.5, 0.1],
    armR: [[-0.46, 0.13, -0.4], [-0.66, 0.05, -0.24]],
    armL: [[0.38, 0.16, -0.28], [0.12, 0.3, -0.12]],
    legR: [[-0.2, 0.36, 0.34], [-0.26, 0.09, 0.62], [0.35, -0.3, 0]],
    legL: [[0.22, 0.1, 0.46], [0.36, 0.09, 0.86], [0.35, 0.8, 0]],
    gun: { at: [-0.72, 0.035, 0.12], yaw: 2.8 },
  },
  {
    pitch: H - 0.1, roll: 1.15, hips: 0.17, chest: [0.12, 0, 0], head: [0.2, 0.15, 0.25],
    armR: [[0.2, 0.05, 0.6], [0.46, 0.045, 0.7]],
    armL: [[0.32, 0.22, 0.36], [0.46, 0.05, 0.2]],
    legR: [[0.3, 0.1, -0.3], [0.05, 0.08, -0.64], [0.6, 0, 0]],
    legL: [[0.4, 0.17, -0.18], [0.22, 0.1, -0.54], [0.7, 0, 0]],
    gun: { at: [0.72, 0.035, 0.42], yaw: 1.2 },
  },
];

/** A lying pose in the soldier's own frame: he stood at the origin facing +z. */
export function lyingPose(variant: number): Pose {
  const l = LIES[variant];
  const p: Pose = { pos: REST.map(() => new V()), rot: REST.map(() => new Q()) };
  const local = (r: P3): THREE.Quaternion => new Q().setFromEuler(new THREE.Euler(r[0], r[1], r[2], 'YXZ'));
  const z0 = variant === 1 ? -REACH : REACH;
  p.pos[Bone.Hips].set(0, l.hips, 0);
  p.rot[Bone.Hips].setFromAxisAngle(new V(0, 0, 1), l.roll).multiply(new Q().setFromAxisAngle(new V(1, 0, 0), l.pitch));
  const half: P3 = [l.chest[0] / 2, l.chest[1] / 2, l.chest[2] / 2];
  for (const [b, r] of [[Bone.Spine, half], [Bone.Chest, half], [Bone.Head, l.head]] as const) {
    carry(p, b);
    p.rot[b].copy(p.rot[PARENT[b]]).multiply(local(r));
  }
  const limb = (upper: number, lower: number, end: number, to: readonly P3[], turn: P3): void => {
    for (const [b, next, target] of [[upper, lower, to[0]], [lower, end, to[1]]] as const) {
      carry(p, b);
      const from = p.rot[PARENT[b]];
      const rest = new V(REST[next][0] - REST[b][0], REST[next][1] - REST[b][1], REST[next][2] - REST[b][2]).normalize().applyQuaternion(from);
      const dir = new V(...target).sub(p.pos[b]).normalize();
      p.rot[b].setFromUnitVectors(rest, dir).multiply(from);
    }
    carry(p, end);
    p.rot[end].copy(p.rot[lower]).multiply(local(turn));
  };
  limb(Bone.ArmR, Bone.ForeR, Bone.HandR, l.armR, [0.1, 0, 0]);
  limb(Bone.ArmL, Bone.ForeL, Bone.HandL, l.armL, [0.1, 0, 0]);
  limb(Bone.ThighR, Bone.ShinR, Bone.FootR, l.legR, l.legR[2]);
  limb(Bone.ThighL, Bone.ShinL, Bone.FootL, l.legL, l.legL[2]);
  // The rifle lies flat on its side.
  p.pos[Bone.Gun].set(...l.gun.at);
  p.rot[Bone.Gun].setFromEuler(new THREE.Euler(0, l.gun.yaw, H, 'YXZ'));
  for (const v of p.pos) v.z += z0;
  return p;
}

const tmp = { m: new THREE.Matrix4(), t: new THREE.Matrix4(), one: new V(1, 1, 1) };

/** Skinning matrices for a pose, placed in the world by `world`. */
export function poseMatrices(p: Pose, world: THREE.Matrix4, out: Float32Array): void {
  for (let b = 0; b < BONES; b++) {
    tmp.m.compose(p.pos[b], p.rot[b], tmp.one);
    tmp.m.multiply(tmp.t.makeTranslation(-REST[b][0], -REST[b][1], -REST[b][2])).premultiply(world);
    tmp.m.toArray(out, b * 16);
  }
}

/** How early each part gives way: knees first, the head and arms last. */
const GIVE: readonly number[] = (() => {
  const g = new Array<number>(BONES).fill(1.5);
  for (const b of [Bone.ThighR, Bone.ThighL, Bone.ShinR, Bone.ShinL, Bone.FootR, Bone.FootL]) g[b] = 0.9;
  for (const b of [Bone.Head, Bone.HandR, Bone.HandL]) g[b] = 2.2;
  return g;
})();
/** Thickness of the body around each joint, so nothing sinks into the ground on the way down. */
const GIRTH: Partial<Record<number, number>> = { [Bone.Head]: 0.1, [Bone.Chest]: 0.12, [Bone.Hips]: 0.12, [Bone.ShinR]: 0.06, [Bone.ShinL]: 0.06, [Bone.FootR]: 0.07, [Bone.FootL]: 0.07, [Bone.HandR]: 0.03, [Bone.HandL]: 0.03 };

/** A pose played from a clip into joints. The rifle isn't in it. */
class Player {
  private f = flat();
  private fade = new Fade();
  constructor(private clip: Clip) {}

  /** Join the clip at `at` seconds, coming from the pose `from`. */
  join(from: Pose, at: number, sec: number): void {
    const now = flat();
    from.pos[Bone.Hips].toArray(now);
    for (let b = 0; b < BODY; b++) from.rot[b].toArray(now, 3 + b * 4);
    addClip(this.f, this.clip, at, 1, true);
    settle(this.f);
    this.fade.start(now, this.f, sec);
  }

  show(p: Pose, at: number, dt: number): void {
    addClip(this.f, this.clip, at, 1, true);
    settle(this.f);
    this.fade.apply(this.f, dt);
    p.pos[Bone.Hips].fromArray(this.f);
    for (let b = 0; b < BODY; b++) {
      p.rot[b].fromArray(this.f, 3 + b * 4);
      if (PARENT[b] >= 0) carry(p, b);
    }
  }
}

/** Seconds until a hand that was hit lets go of the rifle. */
const HOLD = 0.22;

const fallClip = (set: MoveSet, variant: number, pick: number): Clip => set[FALLS[variant][pick % FALLS[variant].length]];

/** How someone ends up lying after a recorded fall, with the rifle where it dropped. */
export function restingPose(set: MoveSet, variant: number, pick: number): Pose {
  const p: Pose = { pos: REST.map(() => new V()), rot: REST.map(() => new Q()) };
  const c = fallClip(set, variant, pick);
  new Player(c).show(p, c.sec, 9);
  dropGun(p, p.pos[Bone.HandR].x, p.pos[Bone.HandR].z, 1.2 + pick);
  return p;
}

/** Lay the rifle on its side near a point, clear of the body lying there. */
function dropGun(p: Pose, x: number, z: number, yaw: number): void {
  for (let i = 0; i < 12; i++) {
    let near = 0.26;
    let [dx, dz] = [0, 0];
    for (let b = 0; b < BODY; b++) {
      const d = Math.hypot(x - p.pos[b].x, z - p.pos[b].z);
      if (d < near) [near, dx, dz] = [d, x - p.pos[b].x, z - p.pos[b].z];
    }
    if (near >= 0.26) break;
    const l = Math.max(1e-3, Math.hypot(dx, dz));
    x += (dx / l) * (0.27 - near) + (l < 0.01 ? -0.1 : 0);
    z += (dz / l) * (0.27 - near);
  }
  p.pos[Bone.Gun].set(x, 0.035, z);
  p.rot[Bone.Gun].setFromEuler(new THREE.Euler(0, yaw, H, 'YXZ'));
}

/** Leans something lying at a point of the map with the ground there. */
export function groundTilt(ground: (x: number, z: number) => number, x: number, z: number, out = new Q()): THREE.Quaternion {
  const r = 0.4;
  const n = new V(ground(x - r, z) - ground(x + r, z), 2 * r, ground(x, z - r) - ground(x, z + r)).normalize();
  // Someone half over an edge still lies fairly flat.
  if (n.y < 0.8) n.set(0, 1, 0);
  return out.setFromUnitVectors(new V(0, 1, 0), n);
}

/** What makes a fall look recorded rather than worked out, and where it goes. */
export interface FallHow {
  set: MoveSet;
  /** Which of the recorded falls of this kind. */
  pick: number;
  /** World distance he still travels on the way down. */
  dx?: number;
  dz?: number;
  /** Height of the ground he ends up on, and its lean. */
  toY?: number;
  tilt?: THREE.Quaternion;
}

/** One soldier going down, from the pose he was hit in to lying still. */
export class Crumple {
  readonly matrices = new Float32Array(BONES * 16);
  private from: Pose;
  private to: Pose;
  private now: Pose = { pos: REST.map(() => new V()), rot: REST.map(() => new Q()) };
  private world = new THREE.Matrix4();
  private t = 0;
  /** Seconds until he lies still. */
  readonly sec: number;
  private player: Player | null = null;
  private start = 0;
  private sunk = 0;
  private held = new V();
  private grip = new Q();
  private let = { pos: new V(), rot: new Q(), done: false };
  private yaw = new Q();
  private at = new V();
  private size = new V();

  /** Without `how` (no recordings), he goes down by sums. */
  constructor(
    hit: Pose,
    variant: number,
    private x: number,
    private y: number,
    private z: number,
    heading: number,
    scale: number,
    private how: FallHow | null = null,
  ) {
    this.from = { pos: hit.pos.map((v) => v.clone()), rot: hit.rot.map((q) => q.clone()) };
    this.yaw.setFromAxisAngle(new V(0, 1, 0), heading);
    this.size.setScalar(SOLDIER_SCALE * scale);
    this.world.compose(new V(x, y, z), this.yaw, this.size);
    if (how) {
      const c = fallClip(how.set, variant, how.pick);
      // Kneeling or lying already: join the fall where the body is that low.
      const hips = hit.pos[Bone.Hips].y;
      this.start = hips > 0.8 ? 0 : hips < 0.4 ? c.sec : Math.min(meet(c, hips), c.sec * 0.42);
      this.sec = Math.max(0.5, c.sec - this.start);
      this.to = restingPose(how.set, variant, how.pick);
      // Where the rifle will be when his hand opens decides where it lands.
      const blend = hips > 0.8 ? 0.3 : 0.42;
      this.player = new Player(c);
      this.player.join(this.from, this.start, blend);
      this.grip = this.from.rot[Bone.HandR].clone().invert();
      this.held = this.from.pos[Bone.Gun].clone().sub(this.from.pos[Bone.HandR]).applyQuaternion(this.grip);
      this.grip.multiply(this.from.rot[Bone.Gun]);
      this.player.show(this.now, this.start + HOLD, HOLD);
      this.inHand();
      const { x: gx, z: gz } = this.now.pos[Bone.Gun];
      const ahead = new V(0, 0, 1).applyQuaternion(this.now.rot[Bone.Gun]);
      dropGun(this.to, gx, gz, Math.atan2(ahead.x, ahead.z));
      this.player.join(this.from, this.start, blend);
    } else {
      this.sec = FALL_SEC;
      this.to = lyingPose(variant);
    }
    this.update(0);
  }

  /** How he ends up lying. */
  get rest(): Pose {
    return this.to;
  }

  /** The rifle goes along with the right hand. */
  private inHand(): void {
    const { pos, rot } = this.now;
    pos[Bone.Gun].copy(this.held).applyQuaternion(rot[Bone.HandR]).add(pos[Bone.HandR]);
    rot[Bone.Gun].multiplyQuaternions(rot[Bone.HandR], this.grip);
  }

  /** The recorded way down, joined from the pose he was hit in. */
  private play(player: Player, how: FallHow, dt: number): boolean {
    const { to, now } = this;
    const u = Math.min(1, this.t / this.sec);
    player.show(now, this.start + Math.min(this.t, this.sec), dt);
    // The rifle stays in his hand for a moment, then drops.
    const { let: loose } = this;
    if (this.t < HOLD) this.inHand();
    else {
      if (!loose.done) {
        this.inHand();
        loose.pos.copy(now.pos[Bone.Gun]);
        loose.rot.copy(now.rot[Bone.Gun]);
        loose.done = true;
      }
      const drop = Math.sqrt(Math.max(0.02, 2 * (loose.pos.y - 0.035)) / 9.8);
      const g = Math.min(1, (this.t - HOLD) / drop);
      now.pos[Bone.Gun].lerpVectors(loose.pos, to.pos[Bone.Gun], g);
      now.pos[Bone.Gun].y = loose.pos.y + (0.035 - loose.pos.y) * g * g;
      now.rot[Bone.Gun].slerpQuaternions(loose.rot, to.rot[Bone.Gun], g);
    }
    let under = 0;
    for (const b in GIRTH) under = Math.max(under, 0.7 * GIRTH[b]! - now.pos[b].y);
    // (Someone on a knee starts out lower than that: lift him bit by bit, not all at once.)
    if (this.t === 0) this.sunk = Math.max(0, under);
    under -= this.sunk * Math.max(0, 1 - this.t / 0.3);
    if (under > 0 && u < 1) for (let b = 0; b < BODY; b++) now.pos[b].y += under * (1 - u);
    // Carried on by his own speed, onto ground that may be higher, lower or on a slope.
    const s = u * (2 - u);
    this.at.set(this.x + (how.dx ?? 0) * s, this.y + ((how.toY ?? this.y) - this.y) * s, this.z + (how.dz ?? 0) * s);
    const turn = new Q();
    if (how.tilt) turn.slerp(how.tilt, u * u);
    this.world.compose(this.at, turn.multiply(this.yaw), this.size);
    poseMatrices(now, this.world, this.matrices);
    return u < 1;
  }

  /** Returns false once he lies still. */
  update(dt: number): boolean {
    this.t += dt;
    if (this.player) return this.play(this.player, this.how!, dt);
    const u = Math.min(1, this.t / FALL_SEC);
    const { from, to, now } = this;
    const slide = u * u * (3 - 2 * u);
    now.pos[Bone.Hips].lerpVectors(from.pos[Bone.Hips], to.pos[Bone.Hips], slide);
    now.pos[Bone.Hips].y = from.pos[Bone.Hips].y + (to.pos[Bone.Hips].y - from.pos[Bone.Hips].y) * Math.pow(u, 1.7);
    for (let b = 0; b < BONES; b++) {
      now.rot[b].slerpQuaternions(from.rot[b], to.rot[b], Math.pow(u, GIVE[b]));
      if (PARENT[b] >= 0) carry(now, b);
    }
    now.pos[Bone.Gun].lerpVectors(from.pos[Bone.Gun], to.pos[Bone.Gun], slide);
    now.pos[Bone.Gun].y = from.pos[Bone.Gun].y + (to.pos[Bone.Gun].y - from.pos[Bone.Gun].y) * u * u;
    let under = 0;
    for (const b in GIRTH) under = Math.max(under, GIRTH[b]! - now.pos[b].y);
    under *= 1 - u;
    for (let b = 0; b < BONES; b++) if (b !== Bone.Gun) now.pos[b].y += under;
    poseMatrices(now, this.world, this.matrices);
    return u < 1;
  }
}
