import * as THREE from 'three';
import { Bone, REST, SHIN, THIGH } from '../../src/render/detail/soldierModel';
import { BODY, OFFSET, PARENT, type Motion } from '../../src/render/detail/motion';
import { align, legRest } from './retarget';

/** Cutting, looping and tidying retargeted motion: feet that stay where they're put, nothing under the floor. */

type V3 = THREE.Vector3;
const V = THREE.Vector3;
const Q = THREE.Quaternion;

export const qAt = (m: Motion, f: number, b: number): THREE.Quaternion => new Q().fromArray(m.rot, (f * BODY + b) * 4);
const setQ = (m: Motion, f: number, b: number, q: THREE.Quaternion): void => void q.toArray(m.rot, (f * BODY + b) * 4);
export const hipsAt = (m: Motion, f: number): V3 => new V().fromArray(m.hips, f * 3);

function smooth01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

const like = (m: Motion, frames: number, fps = m.fps): Motion => ({ fps, frames, hips: new Float32Array(frames * 3), rot: new Float32Array(frames * BODY * 4) });

/** Every joint of one frame. */
export function joints(m: Motion, f: number): V3[] {
  const p: V3[] = [];
  for (let b = 0; b < BODY; b++) p.push(b === Bone.Hips ? hipsAt(m, f) : OFFSET[b].clone().applyQuaternion(qAt(m, f, PARENT[b])).add(p[PARENT[b]]));
  return p;
}

/** Pose between two frames (wrapping round for loops). */
export function between(m: Motion, t: number, loop: boolean, out: Motion, at: number): void {
  const last = m.frames - 1;
  const x = loop ? ((t % m.frames) + m.frames) % m.frames : Math.min(last, Math.max(0, t));
  const a = Math.min(last, Math.floor(x));
  const b = loop ? (a + 1) % m.frames : Math.min(last, a + 1);
  hipsAt(m, a).lerp(hipsAt(m, b), x - a).toArray(out.hips, at * 3);
  for (let j = 0; j < BODY; j++) setQ(out, at, j, qAt(m, a, j).slerp(qAt(m, b, j), x - a));
}

/** Another frame rate and/or another speed (`rate` 2 = twice as fast). */
export function resample(m: Motion, fps: number, loop: boolean, rate = 1): Motion {
  const sec = (loop ? m.frames : m.frames - 1) / m.fps / rate;
  const frames = loop ? Math.max(2, Math.round(sec * fps)) : Math.max(1, Math.round(sec * fps) + 1);
  const out = like(m, frames, loop ? frames / sec : fps);
  for (let f = 0; f < frames; f++) between(m, (f / (loop ? frames : Math.max(1, frames - 1))) * (loop ? m.frames : m.frames - 1), loop, out, f);
  return out;
}

export function slice(m: Motion, from: number, to: number): Motion {
  const a = Math.max(0, Math.round(from));
  const b = Math.min(m.frames, Math.round(to));
  return { fps: m.fps, frames: b - a, hips: m.hips.slice(a * 3, b * 3), rot: m.rot.slice(a * BODY * 4, b * BODY * 4) };
}

export function reversed(m: Motion): Motion {
  const out = like(m, m.frames);
  for (let f = 0; f < m.frames; f++) between(m, m.frames - 1 - f, false, out, f);
  return out;
}

/** Take the tremble out of captured motion: each frame becomes a weighted mean of itself and its neighbours. */
export function calm(m: Motion, passes: number, loop: boolean): Motion {
  let a = m;
  for (let k = 0; k < passes; k++) {
    const out = like(m, m.frames);
    for (let f = 0; f < m.frames; f++) {
      const p = loop ? (f + m.frames - 1) % m.frames : Math.max(0, f - 1);
      const n = loop ? (f + 1) % m.frames : Math.min(m.frames - 1, f + 1);
      hipsAt(a, f).multiplyScalar(0.5).addScaledVector(hipsAt(a, p), 0.25).addScaledVector(hipsAt(a, n), 0.25).toArray(out.hips, f * 3);
      for (let b = 0; b < BODY; b++) setQ(out, f, b, qAt(a, p, b).slerp(qAt(a, n, b), 0.5).slerp(qAt(a, f, b), 0.5));
    }
    a = out;
  }
  return a;
}

/** How different two moments look: joint positions plus how fast they're moving. */
function unlike(m: Motion, a: number, b: number): number {
  let sum = 0;
  const pose = (f: number): V3[] => {
    const h = hipsAt(m, f);
    return joints(m, f).map((p) => p.sub(new V(h.x, 0, h.z)));
  };
  const step = Math.max(1, Math.round(m.fps / 30));
  const [a0, a1, b0, b1] = [pose(a), pose(Math.min(m.frames - 1, a + step)), pose(b), pose(Math.min(m.frames - 1, b + step))];
  for (let j = 0; j < BODY; j++) {
    sum += a0[j].distanceToSquared(b0[j]);
    sum += a1[j].sub(a0[j]).distanceToSquared(b1[j].sub(b0[j])) * 9;
  }
  return Math.sqrt(sum / BODY);
}

/** The stretch between `min` and `max` seconds long whose end looks most like its start. */
export function findCycle(m: Motion, min: number, max: number): { from: number; to: number; miss: number } {
  let best = { from: 0, to: m.frames, miss: Infinity };
  const step = Math.max(1, Math.round(m.fps / 30));
  for (let a = 0; a + min * m.fps < m.frames; a += step) {
    for (let p = Math.round(min * m.fps); p <= max * m.fps && a + p < m.frames; p++) {
      const miss = unlike(m, a, a + p);
      if (miss < best.miss) best = { from: a, to: a + p, miss };
    }
  }
  return best;
}

/**
 * Cut out one cycle and make its end run into its start: what's left of the difference is spread over the
 * whole cycle. Forward (and any sideways) travel is taken out and returned as metres per second.
 */
export function makeLoop(m: Motion, from: number, to: number): { motion: Motion; speed: number } {
  const n = to - from;
  const out = like(m, n);
  const [h0, h1] = [hipsAt(m, from), hipsAt(m, to)];
  const drift = h1.clone().sub(h0);
  const back = Array.from({ length: BODY }, (_, b) => {
    const q = qAt(m, from, b).multiply(qAt(m, to, b).invert());
    return q.w < 0 ? new Q(-q.x, -q.y, -q.z, -q.w) : q;
  });
  const mean = new V();
  for (let f = 0; f < n; f++) {
    const s = f / n - 0.5;
    const h = hipsAt(m, from + f).addScaledVector(drift, -(s + 0.5)).add(new V(0, drift.y * 0.5, 0));
    mean.add(h);
    h.toArray(out.hips, f * 3);
    for (let b = 0; b < BODY; b++) {
      const part = new Q().slerp(s < 0 ? back[b].clone().invert() : back[b], Math.abs(s));
      setQ(out, f, b, part.multiply(qAt(m, from + f, b)));
    }
  }
  mean.divideScalar(n);
  for (let f = 0; f < n; f++) {
    out.hips[f * 3] -= mean.x;
    out.hips[f * 3 + 2] -= mean.z;
  }
  return { motion: out, speed: (Math.hypot(drift.x, drift.z) * m.fps) / n };
}

/** Start the loop at another frame. */
export function roll(m: Motion, by: number): Motion {
  const out = like(m, m.frames);
  for (let f = 0; f < m.frames; f++) between(m, f + by, true, out, f);
  return out;
}

/** Points on the sole, from the ankle: ball, toe tip, heel. */
export const SOLE: readonly V3[] = [new V(0, -REST[Bone.FootL][1], 0.1), new V(0, -REST[Bone.FootL][1], 0.155), new V(0, -REST[Bone.FootL][1], -0.08)];

interface Step {
  from: number;
  to: number;
}

/** When each foot carries weight: its ball close to the ground and not moving over it. `speed`: how fast the ground goes by. */
export function contacts(m: Motion, left: boolean, speed: number, loop: boolean, o: { height?: number; slide?: number } = {}): { steps: Step[]; ball: V3[] } {
  const foot = left ? Bone.FootL : Bone.FootR;
  const n = m.frames;
  const ball = Array.from({ length: n }, (_, f) => SOLE[0].clone().applyQuaternion(qAt(m, f, foot)).add(joints(m, f)[foot]));
  const low = [...ball].map((b) => b.y).sort((a, b) => a - b)[Math.floor(n * 0.08)];
  const on: boolean[] = ball.map((b, f) => {
    const a = loop ? ball[(f + n - 1) % n] : ball[Math.max(0, f - 1)];
    const c = loop ? ball[(f + 1) % n] : ball[Math.min(n - 1, f + 1)];
    const dt = (loop || (f > 0 && f < n - 1) ? 2 : 1) / m.fps;
    const vx = (c.x - a.x) / dt;
    const vz = (c.z - a.z) / dt + speed;
    return b.y < low + (o.height ?? 0.045) && Math.hypot(vx, vz) < (o.slide ?? 0.45 + speed * 0.22);
  });
  // Runs of contact; ones shorter than a blink are noise, and so are gaps that short.
  const steps: Step[] = [];
  const blink = Math.max(2, Math.round(m.fps * 0.05));
  const start = loop ? Math.max(0, on.findIndex((v, i) => v && !on[(i + n - 1) % n])) : 0;
  for (let i = 0; i < n; i++) {
    const f = loop ? (start + i) % n : i;
    if (!on[f]) continue;
    const last = steps[steps.length - 1];
    if (last && start + i - last.to <= blink) last.to = start + i;
    else steps.push({ from: start + i, to: start + i });
  }
  return { steps: steps.filter((s) => s.to - s.from >= blink), ball };
}

/** Bend one leg so its ankle reaches a point, keeping the way the knee faces. Returns false if it's out of reach. */
export function plantLeg(m: Motion, f: number, left: boolean, ankle: V3): boolean {
  const T = left ? Bone.ThighL : Bone.ThighR;
  const S = left ? Bone.ShinL : Bone.ShinR;
  const p = joints(m, f);
  const hip = p[T];
  const d = ankle.clone().sub(hip);
  const max = (THIGH + SHIN) * 0.9985;
  const reachable = d.length() <= max;
  const len = Math.min(max, Math.max(d.length(), 0.08));
  d.normalize();
  const pole = new V(0, 0, 1).applyQuaternion(qAt(m, f, T)).add(new V(0, 0, 1).applyQuaternion(qAt(m, f, S)));
  pole.addScaledVector(d, -pole.dot(d)).normalize();
  const c = (THIGH * THIGH + len * len - SHIN * SHIN) / (2 * THIGH * len);
  const a = Math.acos(Math.min(1, Math.max(-1, c)));
  const knee = hip.clone().addScaledVector(d, Math.cos(a) * THIGH).addScaledVector(pole, Math.sin(a) * THIGH);
  const end = hip.clone().addScaledVector(d, len);
  setQ(m, f, T, align(legRest[0], legRest[1], knee.clone().sub(hip), pole));
  setQ(m, f, S, align(legRest[0], legRest[1], end.sub(knee), pole));
  return reachable;
}

/**
 * Pin the feet: while a foot carries weight its ball stays on one spot of the (moving) ground, flat on it, and
 * the correction fades in and out while the foot is in the air. The hips sink a little if a leg can't reach.
 */
export function plantFeet(m: Motion, speed: number, loop: boolean, o: { height?: number; slide?: number; flat?: boolean } = {}): { left: Step[]; right: Step[] } {
  const n = m.frames;
  const plan: { left: boolean; steps: Step[]; target: V3[] }[] = [];
  for (const left of [true, false]) {
    const foot = left ? Bone.FootL : Bone.FootR;
    const { steps, ball } = contacts(m, left, speed, loop, o);
    const fix: (V3 | null)[] = new Array<V3 | null>(n).fill(null);
    const sink = (f: number): number => Math.min(...SOLE.map((s) => s.clone().applyQuaternion(qAt(m, f, foot)).y)) + joints(m, f)[foot].y;
    for (const s of steps) {
      // The spot: where the ball was, on average, in world terms.
      const spot = new V();
      for (let i = s.from; i <= s.to; i++) spot.add(new V(ball[i % n].x, 0, ball[i % n].z + ((i - s.from) / m.fps) * speed));
      spot.divideScalar(s.to - s.from + 1);
      for (let i = s.from; i <= s.to; i++) {
        const b = ball[i % n];
        fix[i % n] = new V(spot.x - b.x, -sink(i % n), spot.z - ((i - s.from) / m.fps) * speed - b.z);
      }
    }
    const target: V3[] = [];
    for (let f = 0; f < n; f++) {
      let c = fix[f];
      if (!c) {
        // In the air: between the corrections of the steps before and after.
        const look = (dir: number): { c: V3; d: number } | null => {
          for (let d = 1; d < n; d++) {
            const g = f + dir * d;
            if (!loop && (g < 0 || g >= n)) return null;
            const q = fix[((g % n) + n) % n];
            if (q) return { c: q, d };
          }
          return null;
        };
        const [a, b] = [look(-1), look(1)];
        c = a && b ? a.c.clone().lerp(b.c, smooth01(a.d / (a.d + b.d))) : (a?.c ?? b?.c ?? new V()).clone();
        // Never through the floor.
        c.y = Math.max(c.y, -sink(f));
      }
      target.push(joints(m, f)[foot].add(c));
    }
    plan.push({ left, steps, target });
  }
  // How far the hips must come down for both feet to get there.
  const need = new Array<number>(n).fill(0);
  for (let f = 0; f < n; f++) {
    const p = joints(m, f);
    for (const { left, target, steps } of plan) {
      if (!steps.some((s) => (f >= s.from && f <= s.to) || (f + n >= s.from && f + n <= s.to))) continue;
      const hip = p[left ? Bone.ThighL : Bone.ThighR];
      const t = target[f];
      const flat = Math.hypot(t.x - hip.x, t.z - hip.z);
      const reach = (THIGH + SHIN) * 0.997;
      if (flat < reach) need[f] = Math.max(need[f], hip.y - t.y - Math.sqrt(reach * reach - flat * flat));
    }
  }
  const w = Math.max(1, Math.round(m.fps * 0.12));
  const soft = need.map((_, f) => {
    let s = 0;
    let k = 0;
    for (let d = -w * 2; d <= w * 2; d++) {
      const g = loop ? (f + d + n * 4) % n : Math.min(n - 1, Math.max(0, f + d));
      // The most needed nearby, averaged, so the sinking is smooth and never too little.
      let most = 0;
      for (let e = -w; e <= w; e++) most = Math.max(most, need[loop ? (g + e + n * 4) % n : Math.min(n - 1, Math.max(0, g + e))]);
      s += most * (w * 2 + 1 - Math.abs(d));
      k += w * 2 + 1 - Math.abs(d);
    }
    return s / k;
  });
  for (let f = 0; f < n; f++) m.hips[f * 3 + 1] -= soft[f];
  for (const { left, target } of plan) for (let f = 0; f < n; f++) plantLeg(m, f, left, target[f]);
  return { left: plan[0].steps, right: plan[1].steps };
}

/** Thickness of the body around the joints that can touch the ground. */
const GIRTH: Partial<Record<number, number>> = {
  [Bone.Hips]: 0.125, [Bone.Spine]: 0.13, [Bone.Chest]: 0.15, [Bone.Head]: 0.1, [Bone.ShinL]: 0.075, [Bone.ShinR]: 0.075,
  [Bone.ForeL]: 0.05, [Bone.ForeR]: 0.05, [Bone.HandL]: 0.035, [Bone.HandR]: 0.035,
};

/** Lift the body off the ground where it would sink into it (our people wear more than the actors did). */
export function liftClear(m: Motion, loop: boolean, bones: readonly number[] = [Bone.Hips, Bone.Spine, Bone.Chest, Bone.ShinL, Bone.ShinR]): void {
  const n = m.frames;
  const need = Array.from({ length: n }, (_, f) => {
    const p = joints(m, f);
    return Math.max(0, ...bones.map((b) => GIRTH[b]! - p[b].y));
  });
  const w = Math.max(1, Math.round(m.fps * 0.08));
  for (let f = 0; f < n; f++) {
    let most = 0;
    let sum = 0;
    let k = 0;
    for (let d = -w; d <= w; d++) {
      const g = loop ? (f + d + n) % n : Math.min(n - 1, Math.max(0, f + d));
      most = 0;
      for (let e = -w; e <= w; e++) most = Math.max(most, need[loop ? (g + e + n) % n : Math.min(n - 1, Math.max(0, g + e))]);
      sum += most;
      k++;
    }
    m.hips[f * 3 + 1] += sum / k;
  }
}

/** Turn a limb bone about its upper joint so the lower joint isn't under the floor. */
export function limbsClear(m: Motion): void {
  const up = new V(0, 1, 0);
  for (let f = 0; f < m.frames; f++) {
    for (const [b, child] of [
      [Bone.ThighL, Bone.ShinL], [Bone.ThighR, Bone.ShinR], [Bone.ShinL, Bone.FootL], [Bone.ShinR, Bone.FootR],
      [Bone.ArmL, Bone.ForeL], [Bone.ArmR, Bone.ForeR], [Bone.ForeL, Bone.HandL], [Bone.ForeR, Bone.HandR],
    ]) {
      const p = joints(m, f);
      const g = GIRTH[child] ?? 0.065;
      if (p[child].y >= g) continue;
      const d = p[child].clone().sub(p[b]);
      const len = d.length();
      const y = Math.max(-0.999, Math.min(0.999, (g - p[b].y) / len));
      const flat = new V(d.x, 0, d.z);
      if (flat.lengthSq() < 1e-6) flat.set(0, 0, 1);
      const to = flat.normalize().multiplyScalar(Math.sqrt(1 - y * y)).addScaledVector(up, y);
      const q = new Q().setFromUnitVectors(d.normalize(), to);
      setQ(m, f, b, q.multiply(qAt(m, f, b)));
    }
    // Feet lying on the ground: toes no deeper than the sole of the boot.
    for (const b of [Bone.FootL, Bone.FootR]) {
      const p = joints(m, f)[b];
      const q = qAt(m, f, b);
      const toe = SOLE[1].clone().multiplyScalar(0.8).applyQuaternion(q);
      if (p.y + toe.y >= 0.01) continue;
      const d = toe.clone().normalize();
      const y = Math.max(-0.99, Math.min(0.99, (0.01 - p.y) / toe.length()));
      const flat = new V(d.x, 0, d.z);
      if (flat.lengthSq() < 1e-6) flat.set(0, 0, 1);
      const to = flat.normalize().multiplyScalar(Math.sqrt(1 - y * y)).addScaledVector(up, y);
      setQ(m, f, b, new Q().setFromUnitVectors(d, to).multiply(q));
    }
  }
}

/** Shift the whole clip so that he stands (or lies) where he should at its start and end. Points are x, z of the hips. */
export function anchor(m: Motion, start: readonly [number, number] | null, end: readonly [number, number] | null, ease: readonly [number, number] = [0, 1]): void {
  const n = m.frames;
  const [a, b] = [hipsAt(m, 0), hipsAt(m, n - 1)];
  const s = start ? [start[0] - a.x, start[1] - a.z] : null;
  const e = end ? [end[0] - b.x, end[1] - b.z] : null;
  for (let f = 0; f < n; f++) {
    const u = s && e ? smooth01((f / Math.max(1, n - 1) - ease[0]) / (ease[1] - ease[0])) : s ? 0 : 1;
    const [p, q] = [s ?? e!, e ?? s!];
    m.hips[f * 3] += p[0] + (q[0] - p[0]) * u;
    m.hips[f * 3 + 2] += p[1] + (q[1] - p[1]) * u;
  }
}

/** The middle between the feet, relative to the hips, on one frame. */
export function feetFromHips(m: Motion, f: number): [number, number] {
  const p = joints(m, f);
  return [(p[Bone.FootL].x + p[Bone.FootR].x) / 2 - p[Bone.Hips].x, (p[Bone.FootL].z + p[Bone.FootR].z) / 2 - p[Bone.Hips].z];
}

/** Largest jump between two frames, as metres a joint moves (for spotting pops). */
export function worstJump(m: Motion, loop: boolean): number {
  let worst = 0;
  for (let f = 0; f < m.frames - (loop ? 0 : 1); f++) {
    const [a, b] = [joints(m, f), joints(m, (f + 1) % m.frames)];
    for (let j = 0; j < BODY; j++) worst = Math.max(worst, a[j].distanceTo(b[j]));
  }
  return worst;
}

/** The same steps, done bent over: hips lower and trunk leaning forward, feet where they were. */
export function hunch(m: Motion, drop: number, lean: number): void {
  for (let f = 0; f < m.frames; f++) {
    const feet = joints(m, f);
    m.hips[f * 3 + 1] -= drop;
    // Weight stays over the feet: the seat goes back as the shoulders go forward.
    m.hips[f * 3 + 2] -= lean * 0.12;
    for (const [b, k] of [[Bone.Hips, 0.5], [Bone.Spine, 0.9], [Bone.Chest, 1], [Bone.Head, 0.1]] as const) {
      setQ(m, f, b, new Q().setFromAxisAngle(new V(1, 0, 0), lean * k).multiply(qAt(m, f, b)));
    }
    for (const left of [true, false]) plantLeg(m, f, left, feet[left ? Bone.FootL : Bone.FootR]);
  }
}

/** One leg of someone lying on his belly: stretched out behind (`u` = 0) up to drawn up beside him (1). */
export function lieLeg(m: Motion, f: number, left: boolean, u: number): void {
  const s = left ? 1 : -1;
  const mix = (a: V3, b: V3): V3 => a.lerp(b, u).normalize();
  const thigh = mix(new V(s * 0.2, -0.16, -1), new V(s * 0.95, -0.24, 0.12));
  const shin = mix(new V(s * 0.1, -0.02, -1), new V(-s * 0.28, -0.03, -1));
  // Kneecaps look at the ground, then outward and forward as the leg is drawn up.
  const pole = mix(new V(s * 0.25, -1, 0.1), new V(s * 0.5, -0.55, 0.9));
  setQ(m, f, left ? Bone.ThighL : Bone.ThighR, align(legRest[0], legRest[1], thigh, pole));
  setQ(m, f, left ? Bone.ShinL : Bone.ShinR, align(legRest[0], legRest[1], shin, pole));
  // On the toes behind, on the inside of the boot when drawn up.
  const toes = mix(new V(s * 0.35, -0.62, -0.75), new V(s * 0.9, -0.2, -0.3));
  const sole = mix(new V(0, 0.55, -0.8), new V(-s * 0.1, 0.35, -1)).negate();
  const z = toes.clone().normalize();
  const y = sole.addScaledVector(z, -sole.dot(z)).normalize();
  setQ(m, f, left ? Bone.FootL : Bone.FootR, new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V().crossVectors(y, z), y, z)));
}

/**
 * The army's low crawl, which nobody has recorded for us: flat on the ground in the pose of `lying`, with the
 * rhythm of someone crawling on hands and knees. Each leg is drawn up beside the body when that person's knee
 * comes forward and pushes back as it goes back; the hips and shoulders swing as theirs did.
 * Returns how fast the pushing legs would carry him.
 */
export function lowCrawl(m: Motion, lying: Motion): number {
  const n = m.frames;
  const knee = (left: boolean): number[] => {
    const z = Array.from({ length: n }, (_, f) => {
      const p = joints(m, f);
      return p[left ? Bone.ShinL : Bone.ShinR].z - p[left ? Bone.ThighL : Bone.ThighR].z;
    });
    const [lo, hi] = [Math.min(...z), Math.max(...z)];
    return z.map((v) => (v - lo) / (hi - lo));
  };
  const draw = { l: knee(true), r: knee(false) };
  const mean = (b: number): THREE.Quaternion => {
    const q = qAt(m, 0, b);
    for (let f = 1; f < n; f++) q.slerp(qAt(m, f, b), 1 / (f + 1));
    return q;
  };
  const trunk = [Bone.Hips, Bone.Spine, Bone.Chest, Bone.Head];
  const means = trunk.map(mean);
  const base = trunk.map((b) => qAt(lying, 0, b));
  const reach: number[][] = [[], []];
  for (let f = 0; f < n; f++) {
    const swing = draw.l[f] - draw.r[f];
    const h = hipsAt(lying, 0);
    m.hips[f * 3] = -0.03 * swing;
    m.hips[f * 3 + 1] = h.y + 0.02;
    m.hips[f * 3 + 2] = h.z;
    trunk.forEach((b, i) => {
      const own = qAt(m, f, b).multiply(means[i].clone().invert());
      const roll = new Q().setFromAxisAngle(new V(0, 0, 1), -0.16 * swing * (b === Bone.Hips ? 1 : b === Bone.Spine ? 0.5 : -0.25));
      const turn = new Q().setFromAxisAngle(new V(0, 1, 0), 0.14 * swing * (b === Bone.Hips ? 1 : b === Bone.Head ? 0 : -0.8));
      setQ(m, f, b, new Q().slerp(own, b === Bone.Head ? 0.2 : 0.45).multiply(turn).multiply(roll).multiply(base[i]));
    });
    for (const left of [true, false]) {
      lieLeg(m, f, left, smooth01(left ? draw.l[f] : draw.r[f]));
      reach[left ? 0 : 1].push(joints(m, f)[left ? Bone.FootL : Bone.FootR].z);
    }
  }
  // Both legs push once per round; a foot digs in for most of the way it goes back.
  const stroke = reach.reduce((sum, r) => sum + (Math.max(...r) - Math.min(...r)), 0);
  return (stroke * 0.8) / (n / m.fps);
}

/**
 * Re-time a clip so it goes like a fall: slow to give way, then ever faster, then still. Someone lying down
 * carefully (or getting up, reversed) pauses along the way; a falling body doesn't. The poses stay the same,
 * only when they happen changes: progress is measured by how far the joints have moved.
 */
export function asFall(m: Motion, sec: number, power = 1.6): Motion {
  const path = [0];
  for (let f = 1; f < m.frames; f++) {
    const [a, b] = [joints(m, f - 1), joints(m, f)];
    path.push(path[f - 1] + a.reduce((s, p, j) => s + p.distanceTo(b[j]), 0) / BODY);
  }
  const total = path[m.frames - 1];
  const frames = Math.round(sec * m.fps) + 1;
  const out = like(m, frames);
  for (let f = 0; f < frames; f++) {
    const u = f / (frames - 1);
    // Falls until 85% of the time, then settles.
    const s = (u < 0.85 ? 0.96 * Math.pow(u / 0.85, power) : 0.96 + 0.04 * smooth01((u - 0.85) / 0.15)) * total;
    let g = 0;
    while (g < m.frames - 2 && path[g + 1] < s) g++;
    const d = path[g + 1] - path[g];
    between(m, g + (d > 1e-9 ? Math.min(1, Math.max(0, (s - path[g]) / d)) : 0), false, out, f);
  }
  return calm(out, 1, false);
}

/** Someone whose arms no longer hold him: from `from` on (0..1 of the clip) he drops into how he ends up lying. */
export function giveWay(m: Motion, from: number): void {
  const end = m.frames - 1;
  const last = like(m, 1);
  between(m, end, false, last, 0);
  for (let f = 0; f < end; f++) {
    const u = (f / end - from) / (0.86 - from);
    if (u <= 0) continue;
    // The trunk goes first, faster and faster; the limbs trail behind it.
    const k = smooth01(Math.pow(Math.min(1, u), 1.3));
    for (let i = 0; i < 3; i++) m.hips[f * 3 + i] += (last.hips[i] - m.hips[f * 3 + i]) * k;
    for (let b = 0; b < BODY; b++) setQ(m, f, b, qAt(m, f, b).slerp(qAt(last, 0, b), b <= Bone.Head ? k : k * k));
  }
}
