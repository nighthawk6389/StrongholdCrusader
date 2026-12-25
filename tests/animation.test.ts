import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Animator, FALLS, moveSet, type Wish } from '../src/render/detail/animator';
import { Crumple, groundTilt, lyingPose, restingPose } from '../src/render/detail/fallen';
import { addClip, BODY, Fade, flat, OFFSET, PARENT, readClips, settle, STRIDE, unpackQuat, type Clip } from '../src/render/detail/motion';
import motionFile from '../src/render/detail/people.motion.bin?url&inline';
import { Bone, BONES, GUN_LEFT_HAND, REST, SOLDIER_SCALE } from '../src/render/detail/soldierModel';
import { actSec, SoldierRig, type SoldierPose } from '../src/render/detail/soldierRig';
import { Act, Posture } from '../src/sim/units';
import { DRONE_KINDS, UNIT_TYPES, VEHICLES } from '../src/sim/unitTypes';
import { main, type Io } from '../tools/animation/cli';
import { build, standIn } from '../tools/animation/build';
import { Source } from '../tools/animation/load';
import { packClips, packQuat, unpack } from '../tools/animation/pack';
import { RECIPES } from '../tools/animation/recipes';
import { measureGround, retarget } from '../tools/animation/retarget';
import { mapSkeleton, plainName } from '../tools/animation/skeletons';

const NAMES = Object.keys(Bone);

const V = THREE.Vector3;
const Q = THREE.Quaternion;

const bytes = Uint8Array.from(atob(motionFile.slice(motionFile.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const clips = readClips(bytes.buffer);
const set = moveSet(clips);

/** Where every joint is, from a pose as loose numbers. */
function jointsOf(p: ArrayLike<number>, at = 0): THREE.Vector3[] {
  const pos = REST.map(() => new V());
  pos[0].set(p[at], p[at + 1], p[at + 2]);
  const q = new Q();
  for (let b = 1; b < BODY; b++) {
    const a = at + 3 + PARENT[b] * 4;
    pos[b].copy(OFFSET[b]).applyQuaternion(q.set(p[a], p[a + 1], p[a + 2], p[a + 3])).add(pos[PARENT[b]]);
  }
  return pos;
}

/** Lowest point of a boot's sole. */
function sole(p: ArrayLike<number>, left: boolean, at = 0): number {
  const b = left ? Bone.FootL : Bone.FootR;
  const o = at + 3 + b * 4;
  const q = new Q(p[o], p[o + 1], p[o + 2], p[o + 3]);
  const ankle = jointsOf(p, at)[b];
  return Math.min(...[0.155, -0.08].map((z) => new V(0, -REST[b][1], z).applyQuaternion(q).add(ankle).y));
}

const turnBetween = (a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number): number => 2 * Math.acos(Math.min(1, Math.abs(a[i] * b[j] + a[i + 1] * b[j + 1] + a[i + 2] * b[j + 2] + a[i + 3] * b[j + 3])));

const stand: SoldierPose = { x: 0, y: 0, z: 0, heading: 0, scale: 1, vx: 0, vz: 0, aim: 0, pitch: 0, sinceShot: 99, reload: -1, crouch: 0, hands: 'rifle', ground: null };

/** Run a rig for a while, moving it by its own speed; `each` sees every frame. */
function run(rig: SoldierRig, p: SoldierPose, sec: number, each?: (t: number) => void, dt = 1 / 60): void {
  for (let t = 0; t < sec - 1e-9; t += dt) {
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    if (p.actAge !== undefined) p.actAge += dt;
    if (p.ground) p.y = p.ground(p.x, p.z);
    rig.update(p, dt);
    each?.(t);
  }
}

/** Where the hands are against their places on the rifle, in metres: right, left off the handguard, left along it. */
function grip(rig: SoldierRig): { right: number; left: number; along: number } {
  const back = rig.rot[Bone.Gun].clone().invert();
  const on = (b: number): THREE.Vector3 => rig.pos[b].clone().sub(rig.pos[Bone.Gun]).applyQuaternion(back);
  // The wrists, behind the palms.
  const dir = new V(-0.62, 0.62, 0.48).normalize();
  const palm = new V().crossVectors(dir, new V(0, 0.06, 1)).normalize();
  const left = on(Bone.HandL).sub(GUN_LEFT_HAND.clone().addScaledVector(dir, -0.085).addScaledVector(palm, -0.03));
  return { right: on(Bone.HandR).distanceTo(new V(-0.03, -0.024, -0.082)), left: Math.hypot(left.x, left.y), along: left.z };
}

describe('motion file', () => {
  it('holds every clip, small enough to download on the side', () => {
    expect(bytes.length).toBeLessThan(400 * 1024);
    expect([...clips.keys()].sort()).toEqual(RECIPES.map((r) => r.name).sort());
    for (const c of clips.values()) {
      expect(c.frames).toBeGreaterThan(1);
      expect(c.data.length).toBe((c.frames + 1) * STRIDE);
      expect(c.data.every(Number.isFinite)).toBe(true);
      for (let q = 3; q < c.data.length; q += q % STRIDE === STRIDE - 4 ? 7 : 4) expect(Math.hypot(c.data[q], c.data[q + 1], c.data[q + 2], c.data[q + 3])).toBeCloseTo(1, 3);
    }
  });

  it('refuses anything else', () => {
    expect(() => readClips(new TextEncoder().encode('<!doctype html><title>404</title>').buffer as ArrayBuffer)).toThrow('not a motion file');
    expect(() => readClips(new ArrayBuffer(3))).toThrow('not a motion file');
    expect(() => readClips(bytes.buffer.slice(0, bytes.length - 2000))).toThrow('cut short');
    expect(() => moveSet(new Map([...clips].filter(([n]) => n !== 'walk' && n !== 'dig')))).toThrow('no clip for walk, dig');
  });

  it('packs rotations tightly without bending them', () => {
    const out = new Float32Array(4);
    for (let i = 0; i < 400; i++) {
      const q = new Q(Math.sin(i * 1.1), Math.cos(i * 2.3), Math.sin(i * 0.7 + 1), Math.cos(i * 1.9 + 2)).normalize();
      unpackQuat(...packQuat(q.x, q.y, q.z, q.w), out, 0);
      expect(turnBetween([q.x, q.y, q.z, q.w], 0, out, 0)).toBeLessThan(0.0015);
    }
  });

  it('goes round without a jump', () => {
    for (const c of clips.values()) {
      if (!c.loop) continue;
      // The step over the seam is no bigger than steps elsewhere in the clip.
      const step = (f: number): number => {
        const [a, b] = [jointsOf(c.data, f * STRIDE), jointsOf(c.data, (f + 1) * STRIDE)];
        return Math.max(...a.slice(0, BODY).map((v, i) => v.distanceTo(b[i])));
      };
      const all = Array.from({ length: c.frames }, (_, f) => step(f));
      const seam = all.pop()!;
      expect(seam, c.name).toBeLessThan(Math.max(0.02, 1.5 * Math.max(...all)));
      for (let k = 0; k < 3; k++) expect(c.data[c.frames * STRIDE + k]).toBe(c.data[k]);
    }
  });

  it('keeps the boots on the ground', () => {
    for (const name of ['idle1', 'idle2', 'idle3', 'ready', 'kneel', 'dig', 'halt', 'go', 'radio'] as const) {
      const c = set[name];
      for (let f = 0; f < c.frames; f++) {
        const [l, r] = [sole(c.data, true, f * STRIDE), sole(c.data, false, f * STRIDE)];
        expect(Math.min(l, r), `${name} ${f}`).toBeGreaterThan(-0.05);
        expect(Math.min(l, r), `${name} ${f}`).toBeLessThan(0.05);
      }
    }
    for (const c of clips.values()) for (let f = 0; f < c.frames; f++) for (const [b, p] of jointsOf(c.data, f * STRIDE).slice(0, BODY).entries()) expect(p.y, `${c.name} ${f} ${NAMES[b]}`).toBeGreaterThan(-0.03);
  });

  it('has a gait for every speed, with both feet stepping in turn', () => {
    const speeds = (['walk', 'jog', 'run', 'sprint'] as const).map((n) => set[n].speed);
    expect(speeds).toEqual([...speeds].sort((a, b) => a - b));
    expect(speeds[0]).toBeLessThan(1.6);
    // Nobody on foot is faster than the fastest recording, so nobody's legs have to be sped up for long.
    const fastest = Math.max(...UNIT_TYPES.filter((_, k) => ![...VEHICLES, ...DRONE_KINDS].includes(k as never)).map((t) => t.speed)) / SOLDIER_SCALE;
    expect(speeds[3]).toBeGreaterThan(fastest);
    expect(set.lowwalk.speed).toBeLessThan(set.lowrun.speed);
    for (const n of ['walk', 'jog', 'run', 'sprint', 'lowwalk', 'lowrun'] as const) {
      expect(set[n].strikes![0]).toBe(0);
      expect(Math.abs(set[n].strikes![1] - 0.5), n).toBeLessThan(0.09);
    }
  });
});

describe('mixing', () => {
  it('fades from one pose to another without a jump', () => {
    const from = flat();
    const to = flat();
    addClip(from, set.kneel, 0.5, 1, true);
    addClip(to, set.run, 0.2, 1, true);
    settle(from);
    settle(to);
    const fade = new Fade();
    fade.start(from, to, 0.3);
    const p = flat();
    let last: THREE.Vector3[] | null = null;
    for (let t = 0; t <= 20; t++) {
      p.set(to);
      fade.apply(p, t ? 1 / 60 : 0);
      const now = jointsOf(p);
      if (!last) for (const [b, v] of jointsOf(from).entries()) expect(v.distanceTo(now[b])).toBeLessThan(1e-3);
      else for (let b = 0; b < BODY; b++) expect(now[b].distanceTo(last[b])).toBeLessThan(0.12);
      last = now;
    }
    for (let k = 0; k < STRIDE; k++) expect(p[k]).toBeCloseTo(to[k], 5);
  });

  const wish: Wish = { side: 0, fwd: 0, turned: 0, posture: 0, aim: 0, low: false, work: null };
  const go = (a: Animator, w: Wish, sec: number, each?: () => void): void => {
    for (let t = 0; t < sec; t += 1 / 60) {
      a.update(w, 1 / 60, 1 / 60);
      each?.();
    }
  };

  it('moves the feet as fast as the ground', () => {
    for (const fwd of [0.8, 1.2, 1.8, 2.4, 3.3, 4.5, 6.5]) {
      for (const low of [false, true]) {
        const a = new Animator(set, 1);
        const w = { ...wish, fwd, low };
        go(a, w, 1);
        // The ball of whichever foot is on the ground travels backwards against the body at the speed he moves.
        const ball = (left: boolean): THREE.Vector3 => {
          const b = left ? Bone.FootL : Bone.FootR;
          const o = 3 + b * 4;
          return new V(0, -REST[b][1], 0.1).applyQuaternion(new Q(a.pose[o], a.pose[o + 1], a.pose[o + 2], a.pose[o + 3])).add(jointsOf(a.pose)[b]);
        };
        const slips: number[] = [];
        let last = [ball(true), ball(false)];
        go(a, w, 3, () => {
          const now = [ball(true), ball(false)];
          const k = now[0].y < now[1].y ? 0 : 1;
          if (now[k].y < 0.02 && last[k].y < 0.02) slips.push(Math.abs((now[k].z - last[k].z) * 60 + fwd));
          last = now;
        });
        slips.sort((x, y) => x - y);
        expect(slips.length, `${fwd}`).toBeGreaterThan(40);
        expect(slips[slips.length >> 1], `${fwd} ${low}`).toBeLessThan(0.12);
        expect(slips.reduce((x, y) => x + y, 0) / slips.length / fwd, `${fwd} ${low}`).toBeLessThan(0.12);
      }
    }
  });

  it('kneels, lies down and gets up again by way of recorded movement', () => {
    const a = new Animator(set, 2);
    const w: Wish = { ...wish };
    const hips = (): number => a.pose[1];
    let last: THREE.Vector3[] | null = null;
    let worst = 0;
    const each = (): void => {
      const now = jointsOf(a.pose);
      if (last) for (let b = 0; b < BODY; b++) worst = Math.max(worst, now[b].distanceTo(last[b]));
      last = now;
    };
    go(a, w, 1, each);
    expect(a.state).toBe('up');
    expect(hips()).toBeGreaterThan(0.85);
    for (const [posture, state, lo, hi] of [[Posture.Kneel, 'kneel', 0.35, 0.65], [Posture.Prone, 'prone', 0, 0.25], [Posture.Kneel, 'kneel', 0.35, 0.65], [Posture.Stand, 'up', 0.85, 1.1], [Posture.Prone, 'prone', 0, 0.25], [Posture.Stand, 'up', 0.85, 1.1]] as const) {
      w.posture = posture;
      go(a, w, 0.1, each);
      expect(a.state).toBe('shift');
      go(a, w, 2.6, each);
      expect(a.state).toBe(state);
      expect(hips()).toBeGreaterThan(lo);
      expect(hips()).toBeLessThan(hi);
      expect(a.lying > 0.9).toBe(posture === Posture.Prone);
    }
    // Nothing moves faster than about 14 m/s, so nothing jumps.
    expect(worst).toBeLessThan(0.24);
  });

  it('stands about in different ways, out of step', () => {
    const poses = [0, 1, 2, 3].map((seed) => {
      const a = new Animator(set, seed);
      go(a, wish, 1);
      return jointsOf(a.pose);
    });
    for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) expect(Math.max(...poses[i].map((p, b) => p.distanceTo(poses[j][b])))).toBeGreaterThan(0.03);
  });
});

describe('soldiers with recorded movement', () => {
  it('keeps every bone at its length and every number sane, whatever he does', () => {
    const rig = new SoldierRig(5, set);
    const p: SoldierPose = { ...stand, ground: (x, z) => 0.15 * Math.sin(x) + 0.1 * Math.cos(z * 1.3), act: 0, actAge: 0 };
    const check = (): void => {
      expect(rig.matrices.every(Number.isFinite)).toBe(true);
      for (let b = 1; b < BODY; b++) expect(Math.abs(rig.pos[b].distanceTo(rig.pos[PARENT[b]]) - OFFSET[b].length()), NAMES[b]).toBeLessThan(b === Bone.Head ? 0.05 : 0.002);
      for (let b = 0; b < BONES; b++) expect(rig.rot[b].length()).toBeCloseTo(1, 3);
    };
    let n = 0;
    for (const posture of [0, 1, 2]) {
      for (const [vx, vz] of [[0, 0], [0, 2], [2.5, 0.4], [0, -0.9]]) {
        for (const act of [0, 1, 2, 3, 4, 5]) {
          Object.assign(p, { posture, vx, vz, act, actAge: 0, aim: n % 2, reload: n % 3 ? -1 : 0.5, sinceShot: n % 4 ? 9 : 0.03, heading: p.heading + 0.4, low: n % 5 === 0, work: n % 17 === 0 ? 'fix' : null });
          run(rig, p, 0.35, check, 1 / 30);
          n++;
        }
      }
    }
  });

  it('keeps both hands on the rifle', () => {
    const cases: Partial<SoldierPose>[] = [{}, { aim: 1 }, { aim: 1, pitch: 0.4 }, { aim: 1, pitch: -0.4 }, { vz: 1.4, aim: 1 }, { vz: 2.6 }, { posture: 1 }, { posture: 1, aim: 1 }, { posture: 1, vz: 1.5 }, { posture: 2, aim: 1 }, { posture: 2 }, { posture: 2, vz: 0.5 }];
    for (const c of cases) {
      const rig = new SoldierRig(1, set);
      const p = { ...stand, ...c };
      run(rig, p, 3);
      run(rig, p, 1, () => {
        const { right, left, along } = grip(rig);
        expect(right, JSON.stringify(c)).toBeLessThan(0.005);
        expect(left, JSON.stringify(c)).toBeLessThan(0.015);
        // The left may slide back along the handguard, but not off it.
        expect(along, JSON.stringify(c)).toBeLessThan(0.005);
        expect(along, JSON.stringify(c)).toBeGreaterThan(-0.135);
      });
    }
  });

  it('points the rifle where the player aims, standing, kneeling, lying and walking', () => {
    for (const posture of [0, 1, 2]) {
      for (const [heading, pitch, v] of [[0, 0, 0], [1.2, 0.25, 0], [-2.5, -0.2, 0], [0.7, 0, 1.2]]) {
        if (posture === 2 && (v || pitch < 0)) continue;
        const rig = new SoldierRig(0, set);
        run(rig, { ...stand, posture, heading, pitch, aim: 1, vx: v }, 3);
        const d = new V(0, 0, 1).applyQuaternion(rig.rot[Bone.Gun]).applyAxisAngle(new V(0, 1, 0), heading);
        const want = new V(Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), Math.cos(heading) * Math.cos(pitch));
        expect(d.angleTo(want), `${posture} ${heading} ${pitch} ${v}`).toBeLessThan(0.09);
      }
    }
  });

  it('plays each short action once, then goes back to what he was doing', () => {
    const height = (r: SoldierRig, b: number): number => r.pos[b].y;
    for (const posture of [Posture.Stand, Posture.Kneel]) {
      for (const act of [Act.SignalGo, Act.SignalHalt, Act.Radio, Act.Throw, Act.Flinch]) {
        const [rig, idle] = [new SoldierRig(4, set), new SoldierRig(4, set)];
        const [p, q] = [{ ...stand, posture, act: 0, actAge: 0 }, { ...stand, posture }];
        run(rig, p, 2);
        run(idle, q, 2);
        Object.assign(p, { act, actAge: 0 });
        const hand = act === Act.Throw ? Bone.HandR : Bone.HandL;
        let up = 0;
        let down = 0;
        const sec = actSec(set, act);
        expect(sec).toBeGreaterThan(0.5);
        expect(sec).toBeLessThan(3.5);
        run(rig, p, sec, () => {
          up = Math.max(up, height(rig, hand) - height(idle, hand));
          down = Math.max(down, height(idle, Bone.Head) - height(rig, Bone.Head));
        });
        if (act === Act.Flinch) expect(down).toBeGreaterThan(0.08);
        else expect(up, `${act}`).toBeGreaterThan(0.25);
        // The sim leaves `act` as it is; long after, nothing of it shows.
        run(rig, p, 2);
        run(idle, q, sec + 2);
        for (const b of [Bone.HandL, Bone.HandR, Bone.Head]) expect(rig.pos[b].distanceTo(idle.pos[b])).toBeLessThan(0.02);
      }
    }
  });

  it('puts his boots on the slope', () => {
    const ground = (_x: number, z: number): number => 0.35 * z;
    const rig = new SoldierRig(0, set);
    run(rig, { ...stand, heading: Math.PI / 2, ground }, 2);
    // Standing across the slope: each ankle about as far above the ground under it as on the flat.
    const level = new SoldierRig(0, set);
    run(level, { ...stand, heading: Math.PI / 2 }, 2);
    for (const b of [Bone.FootL, Bone.FootR]) {
      const z = -rig.pos[b].x * SOLDIER_SCALE;
      expect(Math.abs(rig.pos[b].y * SOLDIER_SCALE - ground(0, z) - level.pos[b].y * SOLDIER_SCALE)).toBeLessThan(0.05);
    }
  });

  it('falls from the pose he was hit in and comes to rest on the ground', () => {
    for (const posture of [0, 1, 2]) {
      for (const [variant, names] of FALLS.entries()) {
        for (let pick = 0; pick < names.length; pick++) {
          const rig = new SoldierRig(3, set);
          run(rig, { ...stand, posture, aim: 1 }, 2.5);
          const c = new Crumple(rig, variant, 0, 0, 0, 0, 1, { set, pick });
          for (let i = 0; i < c.matrices.length; i++) expect(Math.abs(c.matrices[i] - rig.matrices[i]), `${posture} ${names[pick]}`).toBeLessThan(0.03);
          let sec = 0;
          while (c.update(1 / 60)) {
            sec += 1 / 60;
            expect(c.matrices.every(Number.isFinite)).toBe(true);
            expect(sec).toBeLessThan(4);
          }
          for (const [b, p] of c.rest.pos.entries()) {
            expect(p.y, `${names[pick]} ${NAMES[b]}`).toBeLessThan(0.45);
            expect(p.y, `${names[pick]} ${NAMES[b]}`).toBeGreaterThan(-0.02);
          }
          // Where he stops is where he then stays lying.
          const rest = restingPose(set, variant, pick);
          for (let b = 0; b < BODY; b++) expect(rest.pos[b].distanceTo(c.rest.pos[b])).toBeLessThan(1e-6);
        }
      }
    }
    const tilt = groundTilt((x) => 0.3 * x, 0, 0);
    expect(new V(1, 0, 0).applyQuaternion(tilt).y).toBeGreaterThan(0.25);
  });
});

describe('without the motion file', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('still moves, kneels and falls by sums', () => {
    const rig = new SoldierRig(3);
    const p: SoldierPose = { ...stand, posture: 1, act: Act.Radio, actAge: 0 };
    run(rig, p, 1);
    const kneeling = rig.pos[Bone.Head].y;
    run(rig, Object.assign(p, { posture: 0, vz: 2 }), 1);
    expect(rig.matrices.every(Number.isFinite)).toBe(true);
    expect(rig.pos[Bone.Head].y - kneeling).toBeGreaterThan(0.25);
    const c = new Crumple(rig, 1, 0, 0, 0, 0, 1);
    while (c.update(1 / 60));
    expect(c.rest.pos[Bone.Hips].y).toBeCloseTo(lyingPose(1).pos[Bone.Hips].y, 5);
  });

  it('gives up quietly when the file can\'t be had, and asks again later', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const answers = [() => Promise.reject(new Error('offline')), async () => new Response('nope', { status: 404 }), async () => new Response('<html>'), async () => new Response(bytes.slice())];
    const fetched = vi.fn(() => answers.shift()!());
    vi.stubGlobal('fetch', fetched);
    const { loadMoves } = await import('../src/render/detail/moves');
    for (let i = 0; i < 3; i++) expect(await loadMoves()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(3);
    const got = await loadMoves();
    expect(got!.walk.frames).toBe(set.walk.frames);
    expect(await loadMoves()).toBe(got);
    expect(fetched).toHaveBeenCalledTimes(4);
  });
});

// ------------------------------------------------------------------ importing

const RAD = 180 / Math.PI;
const n6 = (v: number): string => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(6));
const euler = (q: THREE.Quaternion): string => {
  // FBX's default order: about x first, then y, then z.
  const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
  return `${n6(e.x * RAD)},${n6(e.y * RAD)},${n6(e.z * RAD)}`;
};

/**
 * Our own clip as an FBX file built like Mixamo's: its bone names, centimetres, arms straight out in the bind
 * pose, joints with axes of their own (PreRotation), a body of other proportions, and a skin that holds the
 * bind pose while the bones themselves stand in the first frame. (We have no file from Mixamo to test with.)
 */
function fakeMixamo(c: Clip, cycles: number, o: { skin?: boolean; bones?: 'arms out' | 'first frame'; prefix?: string } = {}): ArrayBuffer {
  const prefix = o.prefix ?? 'mixamorig:';
  const side = (s: 'Left' | 'Right', x: number, arm: number, fore: number, hand: number, thigh: number, shin: number, foot: number): [string, string, number[], number, number][] => [
    [`${s}Shoulder`, 'Spine2', [x * 6, 146, 0], Bone.Chest, 0],
    [`${s}Arm`, `${s}Shoulder`, [x * 19, 146, 0], arm, x],
    [`${s}ForeArm`, `${s}Arm`, [x * 47, 146, 0], fore, x],
    [`${s}Hand`, `${s}ForeArm`, [x * 73, 146, 0], hand, x],
    [`${s}HandMiddle1`, `${s}Hand`, [x * 82, 146, 0], hand, x],
    [`${s}UpLeg`, 'Hips', [x * 9.5, 96, 0], thigh, 0],
    [`${s}Leg`, `${s}UpLeg`, [x * 9.5, 52, 0], shin, 0],
    [`${s}Foot`, `${s}Leg`, [x * 9.5, 9, 0], foot, 0],
    [`${s}ToeBase`, `${s}Foot`, [x * 9.5, 2, 13], foot, 0],
  ];
  const bones: [string, string, number[], number, number][] = [
    ['Hips', '', [0, 101, 0], Bone.Hips, 0],
    ['Spine', 'Hips', [0, 110, 0], Bone.Spine, 0],
    ['Spine1', 'Spine', [0, 121, 0], Bone.Chest, 0],
    ['Spine2', 'Spine1', [0, 133, 0], Bone.Chest, 0],
    ['Neck', 'Spine2', [0, 150, 0], Bone.Head, 0],
    ['Head', 'Neck', [0, 158, 1], Bone.Head, 0],
    ...side('Left', 1, Bone.ArmL, Bone.ForeL, Bone.HandL, Bone.ThighL, Bone.ShinL, Bone.FootL),
    ...side('Right', -1, Bone.ArmR, Bone.ForeR, Bone.HandR, Bone.ThighR, Bone.ShinR, Bone.FootR),
  ];
  const at = new Map(bones.map((b, i) => [b[0], i]));
  // Every joint turned its own way in the bind pose, as if its y ran along the limb.
  const bind = bones.map(([, , , , arm], i) => new Q().setFromEuler(new THREE.Euler(0.1 * (i % 5) - 0.2, 0.3 * (i % 3), arm ? (-arm * Math.PI) / 2 : i % 2 ? Math.PI : 0.1)));
  const local = (i: number, w: THREE.Quaternion[]): THREE.Quaternion => (bones[i][1] ? w[at.get(bones[i][1])!].clone().invert().multiply(w[i]) : w[i].clone());
  const pre = bones.map((_, i) => local(i, bind));
  const drop = Math.atan2(REST[Bone.ForeL][1] - REST[Bone.ArmL][1], REST[Bone.ForeL][0] - REST[Bone.ArmL][0]);
  const total = c.frames * cycles + 1;
  const travel = c.speed * c.sec;
  const size = (96 - 9) / ((REST[Bone.ThighL][1] - REST[Bone.FootL][1]) * 100);
  const keys = bones.map(() => ({ x: [] as number[], y: [] as number[], z: [] as number[] }));
  const hips = { x: [] as number[], y: [] as number[], z: [] as number[] };
  for (let f = 0; f < total; f++) {
    const o = (f % c.frames) * STRIDE;
    const w = bones.map(([, , , b, arm], i) => {
      const q = new Q(c.data[o + 3 + b * 4], c.data[o + 4 + b * 4], c.data[o + 5 + b * 4], c.data[o + 6 + b * 4]);
      // Ours stand with the arms half down, theirs with the arms out.
      if (arm) q.multiply(new Q().setFromAxisAngle(new V(0, 0, 1), arm * drop));
      return q.multiply(bind[i]);
    });
    for (let i = 0; i < bones.length; i++) {
      const e = new THREE.Euler().setFromQuaternion(pre[i].clone().invert().multiply(local(i, w)), 'ZYX');
      for (const k of ['x', 'y', 'z'] as const) {
        const last = keys[i][k][f - 1] ?? 0;
        const v = e[k] * RAD;
        keys[i][k].push(v + 360 * Math.round((last - v) / 360));
      }
    }
    hips.x.push(c.data[o] * 100 * size);
    hips.y.push(101 + (c.data[o + 1] - REST[Bone.Hips][1]) * 100 * size);
    // (Our gaits stay on the spot; put the ground he covers back in.)
    hips.z.push((c.data[o + 2] + travel * Math.floor(f / c.frames) + (c.speed * (f % c.frames)) / c.fps) * 100 * size);
  }
  const objects: string[] = [];
  const links: string[] = [];
  const p = (name: string, v: string): string => `\t\t\tP: "${name}", "${name}", "", "A",${v}\n`;
  let id = 1000;
  bones.forEach(([name, parent, rest], i) => {
    const up = parent ? bones[at.get(parent)!] : null;
    const off = up ? new V(rest[0] - up[2][0], rest[1] - up[2][1], rest[2] - up[2][2]).applyQuaternion(bind[at.get(parent)!].clone().invert()) : new V(hips.x[0], hips.y[0], hips.z[0]);
    const first = o.bones === 'arms out' ? '0,0,0' : `${n6(keys[i].x[0])},${n6(keys[i].y[0])},${n6(keys[i].z[0])}`;
    objects.push(`\tModel: ${i + 1}, "Model::${prefix}${name}", "LimbNode" {\n\t\tVersion: 232\n\t\tProperties70:  {\n\t\t\tP: "PreRotation", "Vector3D", "Vector", "",${euler(pre[i])}\n\t\t\tP: "RotationActive", "bool", "", "",1\n${p('Lcl Translation', `${n6(off.x)},${n6(off.y)},${n6(off.z)}`)}${p('Lcl Rotation', first)}\t\t}\n\t}\n`);
    links.push(`\tC: "OO",${i + 1},${parent ? at.get(parent)! + 1 : 0}\n`);
    for (const [prop, k] of [['R', keys[i]], ...(i ? [] : [['T', hips]])] as [string, typeof hips][]) {
      const node = id++;
      objects.push(`\tAnimationCurveNode: ${node}, "AnimCurveNode::${prop}", "" {\n\t\tProperties70:  {\n\t\t\tP: "d|X", "Number", "", "A",0\n\t\t}\n\t}\n`);
      links.push(`\tC: "OO",${node},901\n\tC: "OP",${node},${i + 1}, "Lcl ${prop === 'R' ? 'Rotation' : 'Translation'}"\n`);
      for (const axis of ['x', 'y', 'z'] as const) {
        const curve = id++;
        const times = k[axis].map((_, f) => Math.round((f / c.fps) * 46186158000));
        objects.push(`\tAnimationCurve: ${curve}, "AnimCurve::", "" {\n\t\tKeyVer: 4008\n\t\tKeyTime: *${times.length} {\n\t\t\ta: ${times.join(',')}\n\t\t} \n\t\tKeyValueFloat: *${times.length} {\n\t\t\ta: ${k[axis].map(n6).join(',')}\n\t\t} \n\t}\n`);
        links.push(`\tC: "OP",${curve},${node}, "d|${axis.toUpperCase()}"\n`);
      }
    }
  });
  objects.push('\tAnimationStack: 900, "AnimStack::mixamo.com", "" {\n\t}\n\tAnimationLayer: 901, "AnimLayer::BaseLayer", "" {\n\t}\n');
  links.push('\tC: "OO",901,900\n');
  if (o.skin !== false) {
    objects.push('\tGeometry: 800, "Geometry::", "Mesh" {\n\t\tVertices: *9 {\n\t\t\ta: 0,0,0,10,0,0,0,10,0\n\t\t} \n\t\tPolygonVertexIndex: *3 {\n\t\t\ta: 0,1,-3\n\t\t} \n\t}\n\tModel: 801, "Model::Body", "Mesh" {\n\t\tVersion: 232\n\t}\n\tDeformer: 802, "Deformer::", "Skin" {\n\t\tVersion: 101\n\t}\n');
    links.push('\tC: "OO",801,0\n\tC: "OO",800,801\n\tC: "OO",802,800\n');
    bones.forEach(([, , rest], i) => {
      const m = new THREE.Matrix4().compose(new V(rest[0], rest[1], rest[2]), bind[i], new V(1, 1, 1));
      objects.push(`\tDeformer: ${700 + i}, "SubDeformer::", "Cluster" {\n\t\tVersion: 100\n\t\tIndexes: *1 {\n\t\t\ta: ${i % 3}\n\t\t} \n\t\tWeights: *1 {\n\t\t\ta: 1\n\t\t} \n\t\tTransformLink: *16 {\n\t\t\ta: ${m.elements.map(n6).join(',')}\n\t\t} \n\t}\n`);
      links.push(`\tC: "OO",${700 + i},802\n\tC: "OO",${i + 1},${700 + i}\n`);
    });
  }
  const text = `; FBX 7.4.0 project file\n; ----------------------------------------------------\n\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n}\nGlobalSettings:  {\n\tVersion: 1000\n\tProperties70:  {\n\t\tP: "UpAxis", "int", "Integer", "",1\n\t\tP: "UnitScaleFactor", "double", "Number", "",1\n\t}\n}\n\nObjects:  {\n${objects.join('')}}\n\nConnections:  {\n${links.join('')}}\n`;
  return new TextEncoder().encode(text).buffer as ArrayBuffer;
}

const recipe = (name: string): (typeof RECIPES)[number] => RECIPES.find((r) => r.name === name)!;

describe('importing downloaded clips', () => {
  it('knows Mixamo\'s bones under all the names they get', () => {
    for (const n of ['mixamorig:LeftUpLeg', 'mixamorigLeftUpLeg', 'mixamorig7:LeftUpLeg', 'mixamorig12LeftUpLeg', 'LeftUpLeg', 'Armature|mixamorig:LeftUpLeg']) expect(plainName(n)).toBe('leftupleg');
    const names = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', ...['Left', 'Right'].flatMap((s) => ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'HandMiddle1', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].map((b) => s + b))].map((n) => `mixamorig:${n}`);
    const { kind, index } = mapSkeleton(names);
    expect(kind).toBe('mixamo');
    expect(names[index.chest]).toBe('mixamorig:Spine2');
    expect(names[index.armL]).toBe('mixamorig:LeftArm');
    expect(names[index.shinR]).toBe('mixamorig:RightLeg');
    expect(() => mapSkeleton(['Root', 'Wheel_FL', 'Wheel_FR'])).toThrow('human skeleton');
  });

  it('reads a file built like Mixamo\'s and gets the movement back', async () => {
    for (const prefix of ['mixamorig:', 'mixamorig9:']) {
      for (const name of ['walk', 'radio'] as const) {
        const c = set[name];
        const src = await Source.open('x.fbx', fakeMixamo(c, name === 'walk' ? 3 : 1, { prefix }));
        expect(src.kind).toBe('mixamo');
        const take = src.read({ fps: c.fps });
        const m = retarget(take, { facing: name === 'walk' ? 'travel' : 'start', ground: measureGround(take) });
        expect(m.frames).toBe(name === 'walk' ? c.frames * 3 + 1 : c.frames + 1);
        // Compare the whole body, limb by limb, with what went in. The importer turns people to face straight
        // ahead at the start, so first take out that one turn.
        const pose = (f: number): [THREE.Vector3[], THREE.Vector3[]] => [jointsOf(c.data, f * STRIDE), jointsOf([...m.hips.slice(f * 3, f * 3 + 3), ...m.rot.slice(f * BODY * 4, (f + 1) * BODY * 4)])];
        const [turnIn, turnOut] = pose(0).map((j) => Math.atan2(j[Bone.ThighL].z - j[Bone.ThighR].z, j[Bone.ThighL].x - j[Bone.ThighR].x));
        const turn = turnOut - turnIn;
        expect(Math.abs(turn)).toBeLessThan(0.35);
        const off: number[] = [];
        for (let f = 0; f < c.frames; f++) {
          const [x, y] = pose(f);
          for (let b = 1; b < BODY; b++) off.push(x[b].clone().sub(x[PARENT[b]]).angleTo(y[b].clone().sub(y[PARENT[b]]).applyAxisAngle(new V(0, 1, 0), turn)));
        }
        off.sort((p, q) => p - q);
        expect(off[Math.floor(off.length / 2)], name).toBeLessThan(0.001);
        expect(off[Math.floor(off.length * 0.98)], name).toBeLessThan(0.01);
      }
    }
  });

  it('asks for the skin when the arms-out pose is missing', async () => {
    // Without a skin the bones' own standing pose has to do: fine if it is arms-out, else say what to do.
    expect((await Source.open('x.fbx', fakeMixamo(set.walk, 1, { skin: false, bones: 'arms out' }))).kind).toBe('mixamo');
    await expect(Source.open('x.fbx', fakeMixamo(set.walk, 1, { skin: false }))).rejects.toThrow('With Skin');
  });

  it('cuts one stride out of a longer walk, and wants him to travel', async () => {
    const src = await Source.open('walk.fbx', fakeMixamo(set.walk, 4));
    const b = build(src, standIn(recipe('walk')));
    const { motion: m, info } = b;
    expect(m.frames / m.fps).toBeCloseTo(set.walk.sec, 1);
    expect(info.speed / set.walk.speed).toBeGreaterThan(0.93);
    expect(info.speed / set.walk.speed).toBeLessThan(1.07);
    expect(info.strikes![0]).toBe(0);
    expect(Math.abs(info.strikes![1] - 0.5)).toBeLessThan(0.1);
    const spot = { ...set.walk, speed: 0 };
    const stuck = await Source.open('walk.fbx', fakeMixamo(spot, 4));
    expect(() => build(stuck, standIn(recipe('walk')))).toThrow('In Place');
  });

  it('puts a dropped-in file into the game\'s and leaves the other clips alone', async () => {
    const files = new Map<string, ArrayBuffer>([['mixamo/Walk.fbx', fakeMixamo(set.jog, 4)], ['mixamo/radio.fbx', fakeMixamo(set.radio, 1)], ['mixamo/radio.json', new TextEncoder().encode('{"span":[0.5,2]}').buffer as ArrayBuffer], ['mixamo/moonwalk.fbx', new ArrayBuffer(1)]]);
    const log: string[] = [];
    let game: ArrayBuffer = bytes.slice().buffer;
    const io: Io = {
      read: (p) => files.get(p) ?? null,
      write: (p, d) => void files.set(p, d),
      list: (d) => [...files.keys()].filter((k) => k.startsWith(`${d}/`)).map((k) => k.slice(d.length + 1)),
      download: () => Promise.reject(new Error('no network in tests')),
      log: (l) => void log.push(l),
      game: { read: () => game, write: (d) => void (game = d) },
    };
    await main(['build'], io);
    const [now, was] = [unpack(game), unpack(bytes.slice().buffer)];
    expect([...now.keys()]).toEqual([...was.keys()]);
    for (const [name, c] of now) if (name !== 'walk' && name !== 'radio') expect(c.packed!.words, name).toEqual(was.get(name)!.packed!.words);
    expect(now.get('walk')!.info.speed / set.jog.speed).toBeCloseTo(1, 1);
    expect(now.get('radio')!.motion.frames).toBe(46);
    moveSet(readClips(game));
    expect(log.join('\n')).toMatch(/moonwalk\.fbx isn't named after a clip/);
    expect(log.join('\n')).toMatch(/walk +mixamo\/Walk\.fbx/);
    // Nothing raw left and nothing to renew: the file comes out as it went in.
    files.clear();
    game = bytes.slice().buffer;
    await main(['build'], io);
    expect(new Uint8Array(game)).toEqual(bytes);
    await expect(main(['build', 'moonwalk'], io)).rejects.toThrow('No clip called moonwalk');
    await expect(main(['fetch'], io)).rejects.toThrow('no network');
    expect(new Uint8Array(packClips([...unpack(game).values()]))).toEqual(bytes);
  });
});
