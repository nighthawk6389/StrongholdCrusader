import { BODY, MAGIC, readClips, STRIDE, WORDS, type ClipHead, type ClipInfo, type Motion } from '../../src/render/detail/motion';

/** A quaternion as three 16-bit words: the biggest of its four parts is left out, as it follows from the others. */
export function packQuat(x: number, y: number, z: number, w: number): [number, number, number] {
  const q = [x, y, z, w];
  let big = 0;
  for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[big])) big = i;
  const s = (q[big] < 0 ? -1 : 1) / Math.hypot(x, y, z, w);
  const n = q.filter((_, i) => i !== big).map((v) => Math.round(Math.min(1, Math.max(0, (v * s) / Math.SQRT2 + 0.5)) * 32767));
  return [n[0] | ((big & 1) << 15), n[1] | ((big >> 1) << 15), n[2]];
}

/** A clip exactly as it is in an existing file. */
export interface Packed {
  head: ClipHead;
  words: Uint16Array;
}
/** A clip on its way into the file: made just now, or taken over from an older file to the letter. */
export interface Made {
  info: Omit<ClipInfo, 'frames' | 'fps'>;
  motion: Motion;
  packed?: Packed;
}

/** Everything the game needs, in one file. */
export function packClips(clips: readonly Made[]): ArrayBuffer {
  const heads: ClipHead[] = [];
  const words: number[] = [];
  const short = (v: number, d = 4): number => Number(v.toFixed(d));
  for (const { info, motion: m, packed } of clips) {
    if (packed) {
      heads.push({ ...packed.head, at: words.length });
      for (const w of packed.words) words.push(w);
      continue;
    }
    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < m.frames * 3; i++) {
      lo[i % 3] = Math.min(lo[i % 3], m.hips[i]);
      hi[i % 3] = Math.max(hi[i % 3], m.hips[i]);
    }
    const base = lo.map((v) => short(v - 0.0005)) as [number, number, number];
    const size = hi.map((v, k) => short(v - base[k] + 0.001)) as [number, number, number];
    heads.push({ ...info, fps: short(m.fps), frames: m.frames, speed: short(info.speed), at: words.length, lo: base, size });
    for (let f = 0; f < m.frames; f++) {
      for (let k = 0; k < 3; k++) words.push(Math.round(Math.min(1, Math.max(0, (m.hips[f * 3 + k] - base[k]) / size[k])) * 65535));
      for (let b = 0; b < BODY; b++) {
        const o = (f * BODY + b) * 4;
        words.push(...packQuat(m.rot[o], m.rot[o + 1], m.rot[o + 2], m.rot[o + 3]));
      }
    }
  }
  if (words.length % WORDS) throw new Error('bad frame size');
  let text = JSON.stringify(heads);
  while (new TextEncoder().encode(text).length % 4) text += ' ';
  const head = new TextEncoder().encode(text);
  const buf = new ArrayBuffer(8 + head.length + words.length * 2);
  const v = new DataView(buf);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, head.length, true);
  new Uint8Array(buf, 8).set(head);
  new Uint16Array(buf, 8 + head.length).set(words);
  return buf;
}

/** Open an existing file so that its clips can go into a new one. */
export function unpack(file: ArrayBuffer): Map<string, Made> {
  const len = new DataView(file).getUint32(4, true);
  const heads = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, len))) as ClipHead[];
  const all = new Uint16Array(file, 8 + len);
  const clips = readClips(file);
  return new Map(
    heads.map((head) => {
      const { name, loop, speed, strikes, frames, fps, data } = clips.get(head.name)!;
      const motion: Motion = { fps, frames, hips: new Float32Array(frames * 3), rot: new Float32Array(frames * BODY * 4) };
      for (let f = 0; f < frames; f++) {
        motion.hips.set(data.subarray(f * STRIDE, f * STRIDE + 3), f * 3);
        motion.rot.set(data.subarray(f * STRIDE + 3, (f + 1) * STRIDE), f * BODY * 4);
      }
      return [name, { info: { name, loop, speed, ...(strikes ? { strikes } : {}) }, motion, packed: { head, words: all.slice(head.at, head.at + frames * WORDS) } }];
    }),
  );
}
