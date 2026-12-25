import * as THREE from 'three';
import { ARM_X, ARM_Y, Bone, FOREARM, REST, SHIN, THIGH, UPPER_ARM } from '../../src/render/detail/soldierModel';
import { BODY, type Motion } from '../../src/render/detail/motion';
import type { Take } from './load';
import type { Joint } from './skeletons';

/**
 * From someone else's skeleton to ours. The limbs copy the *directions* of the actor's limbs, so a pose looks
 * the same on a body with other proportions; the trunk, head and feet copy how far they've turned from
 * standing straight. Sizes come from the length of the legs.
 */

type V3 = THREE.Vector3;
const V = THREE.Vector3;
const Q = THREE.Quaternion;
const UP = new V(0, 1, 0);

export interface RetargetOptions {
  /** Which way is forward: the way he travels, or the way he faces at the start, the end, or both (turning evenly in between). */
  facing: 'travel' | 'start' | 'end' | 'both' | 'mean';
  /** Extra turn to the left, radians. */
  yaw?: number;
  /** Added to the head's nod, radians (+ looks down). */
  nod?: number;
  /** Swap left and right. */
  mirror?: boolean;
  /** How the actor's feet and hips sit above the ground, measured on a longer stretch of the take. */
  ground: Ground;
}

/** What a take tells us about the floor and the actor's shoes. */
export interface Ground {
  /** Height of a planted ankle. */
  ankle: number;
  /** Per foot: our foot's axes within the actor's foot joint. */
  footL: THREE.Quaternion;
  footR: THREE.Quaternion;
}

const vec = (a: Float64Array, f: number, out = new V()): V3 => out.set(a[f * 3], a[f * 3 + 1], a[f * 3 + 2]);
const quat = (a: Float64Array, f: number, out = new Q()): THREE.Quaternion => out.set(a[f * 4], a[f * 4 + 1], a[f * 4 + 2], a[f * 4 + 3]).normalize();

function smooth01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Rotation whose axes are d (first) and p (roughly second). */
function basis(d: V3, p: V3): THREE.Quaternion {
  const a = d.clone().normalize();
  const b = p.clone().addScaledVector(a, -p.dot(a));
  if (b.lengthSq() < 1e-9) b.set(a.y, -a.x, 0.01).addScaledVector(a, -b.dot(a));
  b.normalize();
  return new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(a, b, new V().crossVectors(a, b)));
}

/** Turns the pair (d0, p0), as our model rests, onto (d, p). */
export function align(d0: V3, p0: V3, d: V3, p: V3): THREE.Quaternion {
  return basis(d, p).multiply(basis(d0, p0).invert());
}

export const legRest = [new V(0, -1, 0), new V(0, 0, 1)] as const;
const armRest = (left: boolean): readonly [V3, V3] => [new V(left ? ARM_X : -ARM_X, ARM_Y, 0), new V(0, 0, 1)];

/** Find the floor and how the feet sit in the shoes, from the frames where a foot stands still. */
export function measureGround(t: Take): Ground {
  const low: number[] = [];
  for (let f = 1; f < t.frames; f++) low.push(Math.min(t.pos.footL[f * 3 + 1], t.pos.footR[f * 3 + 1]));
  if (!low.length) low.push(t.pos.footL[1]);
  low.sort((a, b) => a - b);
  // (The very lowest frames are noise, or a foot stretched out flat.)
  const ankle = low[Math.floor(low.length * 0.12)];
  const leg = t.rest.pos.thighL.distanceTo(t.rest.pos.shinL) + t.rest.pos.shinL.distanceTo(t.rest.pos.footL);
  const shoe = (foot: 'footL' | 'footR', toe: 'toeL' | 'toeR', shin: 'shinL' | 'shinR'): THREE.Quaternion => {
    const up = new V();
    const ahead = new V();
    let n = 0;
    const take = (rot: THREE.Quaternion, dir: V3): void => {
      const inv = rot.clone().invert();
      up.add(UP.clone().applyQuaternion(inv));
      ahead.add(dir.applyQuaternion(inv));
      n++;
    };
    const p = t.pos[foot];
    for (let f = 2; f < t.frames - 1; f++) {
      const moved = Math.hypot(p[(f + 1) * 3] - p[(f - 1) * 3], p[(f + 1) * 3 + 1] - p[(f - 1) * 3 + 1], p[(f + 1) * 3 + 2] - p[(f - 1) * 3 + 2]) * t.fps * 0.5;
      const above = vec(t.pos[shin], f).sub(vec(p, f));
      if (moved > leg * 0.12 || p[f * 3 + 1] > ankle + leg * 0.035 || above.y / above.length() < 0.8) continue;
      take(quat(t.rot[foot], f), vec(t.pos[toe], f).sub(vec(p, f)));
    }
    if (n < 3) take(t.rest.rot[foot], t.rest.pos[toe].clone().sub(t.rest.pos[foot]));
    // Our foot: y up when planted, z toward the toes. As a rotation from our axes to the joint's.
    const y = up.normalize();
    const z = ahead.addScaledVector(y, -ahead.dot(y)).normalize();
    return new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V().crossVectors(y, z), y, z));
  };
  return { ankle, footL: shoe('footL', 'toeL', 'shinL'), footR: shoe('footR', 'toeR', 'shinR') };
}

/** Which way the body faces: square to the hips and shoulders when upright, along the spine when lying down. */
function facing(t: Take, f: number): number {
  const across = vec(t.pos.thighL, f).sub(vec(t.pos.thighR, f)).normalize();
  across.add(vec(t.pos.armL, f).sub(vec(t.pos.armR, f)).normalize());
  const spine = vec(t.pos.neck, f).sub(vec(t.pos.hips, f)).normalize();
  const ahead = new V().crossVectors(across, UP);
  // Lying down, the head points the way he "faces" if he's on his front.
  const flat = smooth01((Math.hypot(spine.x, spine.z) - 0.75) / 0.2);
  const front = new V().crossVectors(across, spine).y < 0 ? 1 : -1;
  ahead.normalize().multiplyScalar(1 - flat).addScaledVector(new V(spine.x, 0, spine.z).normalize(), flat * front);
  return Math.atan2(ahead.x, ahead.z);
}

const OTHER: Partial<Record<Joint, Joint>> = {};
for (const j of ['arm', 'fore', 'hand', 'knuckle', 'thigh', 'shin', 'foot', 'toe'] as const) {
  OTHER[`${j}L`] = `${j}R`;
  OTHER[`${j}R`] = `${j}L`;
}

/** The same take in a mirror. */
export function mirrored(t: Take): Take {
  const flipPos = (a: Float64Array): Float64Array => a.map((v, i) => (i % 3 === 0 ? -v : v));
  const flipRot = (a: Float64Array): Float64Array => a.map((v, i) => (i % 4 === 1 || i % 4 === 2 ? -v : v));
  const out: Take = { ...t, pos: { ...t.pos }, rot: { ...t.rot }, rest: { pos: { ...t.rest.pos }, rot: { ...t.rest.rot } } };
  for (const j of Object.keys(t.pos) as Joint[]) {
    const o = OTHER[j] ?? j;
    out.pos[o] = flipPos(t.pos[j]);
    out.rot[o] = flipRot(t.rot[j]);
    const p = t.rest.pos[j];
    const q = t.rest.rot[j];
    out.rest.pos[o] = new V(-p.x, p.y, p.z);
    out.rest.rot[o] = new Q(q.x, -q.y, -q.z, q.w);
  }
  return out;
}

export function mirrorGround(g: Ground): Ground {
  const m = (q: THREE.Quaternion): THREE.Quaternion => new Q(q.x, -q.y, -q.z, q.w);
  return { ankle: g.ankle, footL: m(g.footR), footR: m(g.footL) };
}

/** Our body in the actor's pose, frame by frame. The hips keep their travel, in our metres. */
export function retarget(take: Take, o: RetargetOptions): Motion {
  const t = o.mirror ? mirrored(take) : take;
  const g = o.mirror ? mirrorGround(o.ground) : o.ground;
  const n = t.frames;
  const leg = (s: 'L' | 'R'): number => t.rest.pos[`thigh${s}`].distanceTo(t.rest.pos[`shin${s}`]) + t.rest.pos[`shin${s}`].distanceTo(t.rest.pos[`foot${s}`]);
  const k = (THIGH + SHIN) / ((leg('L') + leg('R')) / 2);
  // How the actor faces when standing with the arms out.
  const rl = t.rest.pos.thighL.clone().sub(t.rest.pos.thighR);
  const restYaw = Math.atan2(-rl.z, rl.x);
  const restTurn = new Q().setFromAxisAngle(UP, restYaw);

  const yaws: number[] = [];
  for (let f = 0; f < n; f++) {
    let y = facing(t, f);
    if (f) y += Math.round((yaws[f - 1] - y) / (2 * Math.PI)) * 2 * Math.PI;
    yaws.push(y);
  }
  const avg = (a: number, b: number): number => yaws.slice(a, b).reduce((s, y) => s + y, 0) / (b - a);
  const few = Math.max(1, Math.min(n, Math.round(t.fps * 0.15)));
  const ends = [avg(0, few), avg(n - few, n)];
  const travel = Math.atan2(t.pos.hips[(n - 1) * 3] - t.pos.hips[0], t.pos.hips[(n - 1) * 3 + 2] - t.pos.hips[2]);
  const turnAt = (f: number): number => {
    const base = o.facing === 'travel' ? travel : o.facing === 'start' ? ends[0] : o.facing === 'end' ? ends[1] : o.facing === 'mean' ? avg(0, n) : ends[0] + (ends[1] - ends[0]) * smooth01(n > 1 ? f / (n - 1) : 0);
    return -base + (o.yaw ?? 0);
  };

  const m: Motion = { fps: t.fps, frames: n, hips: new Float32Array(n * 3), rot: new Float32Array(n * BODY * 4) };
  const out = (f: number, b: number, q: THREE.Quaternion): void => void q.normalize().toArray(m.rot, (f * BODY + b) * 4);
  const origin = new V((t.pos.hips[0]), 0, t.pos.hips[2]);
  for (let f = 0; f < n; f++) {
    const turn = new Q().setFromAxisAngle(UP, turnAt(f));
    const at = (j: Joint): V3 => vec(t.pos[j], f).sub(origin).applyQuaternion(turn);
    const turned = (j: Joint): THREE.Quaternion => turn.clone().multiply(quat(t.rot[j], f)).multiply(t.rest.rot[j].clone().invert()).multiply(restTurn);

    const hipMid = at('thighL').add(at('thighR')).multiplyScalar(0.5);
    const hips = turned('hips');
    // From the middle of the hip joints up to our hip bone.
    const p = new V(hipMid.x * k, REST[Bone.FootL][1] + (hipMid.y - g.ankle) * k, hipMid.z * k).add(new V(0, REST[Bone.Hips][1] - REST[Bone.ThighL][1], 0).applyQuaternion(hips));
    p.toArray(m.hips, f * 3);
    out(f, Bone.Hips, hips);
    out(f, Bone.Spine, t.has.spine ? turned('spine') : hips.clone().slerp(turned('chest'), 0.5));
    out(f, Bone.Chest, turned('chest'));
    out(f, Bone.Head, turned('head').multiply(new Q().setFromAxisAngle(new V(1, 0, 0), o.nod ?? 0)));

    for (const s of ['L', 'R'] as const) {
      const left = s === 'L';
      const x = new V(left ? 1 : -1, 0, 0);
      const ahead = new V(0, 0, 1);
      // Arms: bent ones tell us themselves which way the elbow faces.
      const [sh, el, wr] = [at(`arm${s}`), at(`fore${s}`), at(`hand${s}`)];
      const d1 = el.clone().sub(sh);
      const d2 = wr.clone().sub(el);
      const bend = smooth01((d1.angleTo(d2) - 0.2) / 0.5);
      const crook = sh.clone().add(wr).multiplyScalar(0.5).sub(el).normalize().multiplyScalar(bend).addScaledVector(ahead.clone().applyQuaternion(turned(`arm${s}`)), 1 - bend);
      const [a0, a1] = armRest(left);
      const fore = align(a0, a1, d2, crook);
      out(f, left ? Bone.ArmL : Bone.ArmR, align(a0, a1, d1, crook));
      out(f, left ? Bone.ForeL : Bone.ForeR, fore);
      const hq = turned(`hand${s}`);
      const hand = align(a0, a1, x.clone().applyQuaternion(hq), ahead.clone().applyQuaternion(hq));
      // Captured wrists are mostly noise: follow them only part of the way.
      out(f, left ? Bone.HandL : Bone.HandR, fore.clone().slerp(hand, t.kind === 'cmu' ? 0.35 : 0.8));
      // Legs.
      const [hp, kn, an] = [at(`thigh${s}`), at(`shin${s}`), at(`foot${s}`)];
      const l1 = kn.clone().sub(hp);
      const l2 = an.clone().sub(kn);
      const kb = smooth01((l1.angleTo(l2) - 0.15) / 0.35);
      const pole = kn.clone().sub(hp.clone().add(an).multiplyScalar(0.5)).normalize().multiplyScalar(kb).addScaledVector(ahead.clone().applyQuaternion(turned(`thigh${s}`)), 1 - kb);
      out(f, left ? Bone.ThighL : Bone.ThighR, align(legRest[0], legRest[1], l1, pole));
      out(f, left ? Bone.ShinL : Bone.ShinR, align(legRest[0], legRest[1], l2, pole));
      out(f, left ? Bone.FootL : Bone.FootR, turn.clone().multiply(quat(t.rot[`foot${s}`], f)).multiply(left ? g.footL : g.footR));
    }
  }
  return m;
}

export const LIMB = { UPPER_ARM, FOREARM, THIGH, SHIN };
