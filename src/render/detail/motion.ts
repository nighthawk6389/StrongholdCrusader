import * as THREE from 'three';
import { Bone, REST } from './soldierModel';

/**
 * Recorded human movement for the people: the format, and reading it. Made by `tools/animation` from motion
 * capture and an open animation library; `docs/ANIMATION.md` lists where every clip comes from.
 *
 * Rotations are stored for the whole body (not relative to the parent bone), so mixing two clips is just
 * mixing numbers, and the joints then follow from the fixed bone lengths.
 */

/** Bones that clips move: all but the rifle. */
export const BODY = 16;

/** A clip as loose numbers. Lengths in metres, standing at the origin facing +z. */
export interface Motion {
  fps: number;
  frames: number;
  /** x, y, z of the hips per frame. */
  hips: Float32Array;
  /** Per frame, per bone: x, y, z, w. */
  rot: Float32Array;
}

export interface ClipInfo {
  name: string;
  fps: number;
  frames: number;
  loop: boolean;
  /** Ground covered per second when played at normal speed (0 = on the spot). */
  speed: number;
  /** When each foot comes down, 0..1 through the loop: left, right. */
  strikes?: [number, number];
  /** Named moments, in seconds. */
  marks?: Record<string, number>;
}

export const PARENT: readonly number[] = (() => {
  const p = new Array<number>(BODY + 1).fill(-1);
  p[Bone.Spine] = p[Bone.ThighL] = p[Bone.ThighR] = Bone.Hips;
  p[Bone.Chest] = Bone.Spine;
  p[Bone.Head] = p[Bone.ArmL] = p[Bone.ArmR] = Bone.Chest;
  for (const [a, b, c] of [[Bone.ArmR, Bone.ForeR, Bone.HandR], [Bone.ArmL, Bone.ForeL, Bone.HandL], [Bone.ThighR, Bone.ShinR, Bone.FootR], [Bone.ThighL, Bone.ShinL, Bone.FootL]]) {
    p[b] = a;
    p[c] = b;
  }
  return p;
})();

/** Where each joint sits on its parent. */
export const OFFSET: readonly THREE.Vector3[] = REST.map((r, b) => {
  const a = PARENT[b];
  return a === undefined || a < 0 ? new THREE.Vector3() : new THREE.Vector3(r[0] - REST[a][0], r[1] - REST[a][1], r[2] - REST[a][2]);
});

// ------------------------------------------------------------------ the file

/** First four bytes of a clip file. */
export const MAGIC = 0x314d5a47;
/** 16-bit numbers per frame: three for the hips, three per bone. */
export const WORDS = 3 + BODY * 3;
/** Numbers per frame once read: hips x, y, z, then a quaternion per bone. */
export const STRIDE = 3 + BODY * 4;

export interface ClipHead extends ClipInfo {
  /** Where its frames start, in 16-bit words after the header. */
  at: number;
  /** Range of the hips: lowest x, y, z and the size of the box they stay in. */
  lo: [number, number, number];
  size: [number, number, number];
}

/**
 * One clip, ready to play: `data` holds STRIDE numbers per frame, neighbouring quaternions on the same side.
 * One frame more than `frames`: a loop's first again, or the last once more, so there always is a next one.
 */
export interface Clip extends ClipInfo {
  data: Float32Array;
  /** Length in seconds. */
  sec: number;
}

export type Clips = Map<string, Clip>;

const ROOT = Math.SQRT1_2;

/** Three 16-bit words → a unit quaternion whose biggest part was left out (which one: the top bits of the first two). */
export function unpackQuat(a: number, b: number, c: number, out: Float32Array, o: number): void {
  const big = (a >> 15) | ((b >> 15) << 1);
  const k = (ROOT * 2) / 32767;
  const p = [(a & 32767) * k - ROOT, (b & 32767) * k - ROOT, (c & 32767) * k - ROOT];
  let sum = 0;
  for (let i = 0, j = 0; i < 4; i++) {
    if (i === big) continue;
    out[o + i] = p[j];
    sum += p[j] * p[j++];
  }
  out[o + big] = Math.sqrt(Math.max(0, 1 - sum));
}

/** Read a clip file. Throws if it isn't one. */
export function readClips(buf: ArrayBuffer): Clips {
  const v = new DataView(buf);
  if (buf.byteLength < 8 || v.getUint32(0, true) !== MAGIC) throw new Error('not a motion file');
  const len = v.getUint32(4, true);
  const heads = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, len))) as ClipHead[];
  const words = new Uint16Array(buf, 8 + len);
  const out: Clips = new Map();
  for (const { at, lo, size, ...info } of heads) {
    if ((at + info.frames * WORDS) > words.length) throw new Error('motion file is cut short');
    const data = new Float32Array((info.frames + 1) * STRIDE);
    for (let f = 0; f < info.frames; f++) {
      const w = at + f * WORDS;
      const o = f * STRIDE;
      for (let k = 0; k < 3; k++) data[o + k] = lo[k] + (words[w + k] / 65535) * size[k];
      for (let b = 0; b < BODY; b++) {
        const q = o + 3 + b * 4;
        unpackQuat(words[w + 3 + b * 3], words[w + 4 + b * 3], words[w + 5 + b * 3], data, q);
        // q and -q turn the same way: keep to the side the last frame was on, so they can be mixed.
        if (f) {
          const p = q - STRIDE;
          if (data[q] * data[p] + data[q + 1] * data[p + 1] + data[q + 2] * data[p + 2] + data[q + 3] * data[p + 3] < 0) for (let k = 0; k < 4; k++) data[q + k] = -data[q + k];
        }
      }
    }
    const end = info.frames * STRIDE;
    data.copyWithin(end, info.loop ? 0 : end - STRIDE, info.loop ? STRIDE : end);
    for (let q = end + 3; q < data.length; q += 4) {
      const p = q - STRIDE;
      if (data[q] * data[p] + data[q + 1] * data[p + 1] + data[q + 2] * data[p + 2] + data[q + 3] * data[p + 3] < 0) for (let k = 0; k < 4; k++) data[q + k] = -data[q + k];
    }
    out.set(info.name, { ...info, data, sec: (info.loop ? info.frames : Math.max(1, info.frames - 1)) / info.fps });
  }
  return out;
}

/** A body's pose as loose numbers, laid out like one frame of a clip. */
export type Flat = Float64Array;
export const flat = (): Flat => new Float64Array(STRIDE);

/** Add `w` times a clip, `at` seconds in, to `out`; `first` starts afresh. Finish with `settle`. */
export function addClip(out: Flat, c: Clip, at: number, w: number, first: boolean): void {
  let x = at * c.fps;
  if (c.loop) x -= Math.floor(x / c.frames) * c.frames;
  else x = Math.min(c.frames - 1, Math.max(0, x));
  const i = Math.min(c.frames - 1, Math.floor(x));
  const d = c.data;
  const a = i * STRIDE;
  const b = a + STRIDE;
  const wb = (x - i) * w;
  const wa = w - wb;
  if (first) {
    for (let k = 0; k < STRIDE; k++) out[k] = d[a + k] * wa + d[b + k] * wb;
    return;
  }
  out[0] += d[a] * wa + d[b] * wb;
  out[1] += d[a + 1] * wa + d[b + 1] * wb;
  out[2] += d[a + 2] * wa + d[b + 2] * wb;
  for (let q = 3; q < STRIDE; q += 4) {
    const s = out[q] * d[a + q] + out[q + 1] * d[a + q + 1] + out[q + 2] * d[a + q + 2] + out[q + 3] * d[a + q + 3] < 0 ? -1 : 1;
    const u = wa * s;
    const v = wb * s;
    out[q] += d[a + q] * u + d[b + q] * v;
    out[q + 1] += d[a + q + 1] * u + d[b + q + 1] * v;
    out[q + 2] += d[a + q + 2] * u + d[b + q + 2] * v;
    out[q + 3] += d[a + q + 3] * u + d[b + q + 3] * v;
  }
}

/** Bring the quaternions back to length one after mixing. */
export function settle(out: Flat): void {
  for (let q = 3; q < STRIDE; q += 4) {
    const k = 1 / Math.sqrt(out[q] * out[q] + out[q + 1] * out[q + 1] + out[q + 2] * out[q + 2] + out[q + 3] * out[q + 3]);
    out[q] *= k;
    out[q + 1] *= k;
    out[q + 2] *= k;
    out[q + 3] *= k;
  }
}

/**
 * Hides a jump from one pose to another: what's left of the difference fades away on top of the new motion,
 * so nothing has to play the old one any longer.
 */
export class Fade {
  private off = flat();
  private t = 1;
  private sec = 1;

  /** The body was at `from` and is now meant to be at `to`: get there in `sec` seconds. */
  start(from: Flat, to: Flat, sec: number): void {
    const o = this.off;
    for (let k = 0; k < 3; k++) o[k] = from[k] - to[k];
    for (let q = 3; q < STRIDE; q += 4) {
      const [x, y, z, w] = [-to[q], -to[q + 1], -to[q + 2], to[q + 3]];
      const [a, b, c, d] = [from[q], from[q + 1], from[q + 2], from[q + 3]];
      const s = d * w - a * x - b * y - c * z < 0 ? -1 : 1;
      o[q] = s * (d * x + a * w + b * z - c * y);
      o[q + 1] = s * (d * y - a * z + b * w + c * x);
      o[q + 2] = s * (d * z + a * y - b * x + c * w);
      o[q + 3] = s * (d * w - a * x - b * y - c * z);
    }
    this.t = 0;
    this.sec = sec;
  }

  stop(): void {
    this.t = this.sec;
  }

  apply(p: Flat, dt: number): void {
    this.t += dt;
    if (this.t >= this.sec) return;
    const u = this.t / this.sec;
    const k = 1 - u * u * (3 - 2 * u);
    const o = this.off;
    for (let i = 0; i < 3; i++) p[i] += o[i] * k;
    for (let q = 3; q < STRIDE; q += 4) turn(p, q, o[q] * k, o[q + 1] * k, o[q + 2] * k, 1 - k + o[q + 3] * k);
  }
}

/** Turn the quaternion at `q` by (x, y, z, w), which needn't have length one. */
export function turn(p: Flat, q: number, x: number, y: number, z: number, w: number): void {
  const a = p[q];
  const b = p[q + 1];
  const c = p[q + 2];
  const d = p[q + 3];
  const n = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
  p[q] = n * (w * a + x * d + y * c - z * b);
  p[q + 1] = n * (w * b - x * c + y * d + z * a);
  p[q + 2] = n * (w * c + x * b - y * a + z * d);
  p[q + 3] = n * (w * d - x * a - y * b - z * c);
}
