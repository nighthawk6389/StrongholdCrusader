import type { Listener } from './AudioEngine';
import { CLIPS, type Clip, type Library } from './library';

/** Something that goes on making a noise: an engine, a generator, a fire. */
export interface Hum {
  /** Tells it apart from the others, from one moment to the next. */
  id: number;
  clip: Clip | 'rotor';
  x: number;
  z: number;
  gain: number;
  rate: number;
  /** Distance at which it's down to half (tiles). */
  range: number;
}

interface Running {
  src: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode | null;
  clip: Hum['clip'];
}

/** This many at once; past that only the loudest are heard. */
const MOST = 6;
/** Loop files carry a little more than one round at both ends, so where exactly the loop is cut doesn't matter. */
const LOOP_IN = 0.1;

/** Start a recording that goes round and round, somewhere along the way. */
export function startLoop(ctx: AudioContext, buffer: AudioBuffer, loop: number, rate: number, out: AudioNode): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.loopStart = LOOP_IN;
  src.loopEnd = LOOP_IN + loop;
  src.playbackRate.value = rate;
  src.connect(out);
  src.start(0, LOOP_IN + Math.random() * loop);
  return src;
}

/** The loudest few of everything that's running near you. */
export class Hums {
  private on = new Map<number, Running>();
  private rotor: AudioBuffer | null = null;

  constructor(
    private ctx: AudioContext,
    private library: Library,
    private out: AudioNode,
  ) {}

  /** What there is to hear right now (call it a few times a second). */
  set(list: readonly Hum[], L: Listener): void {
    const { ctx } = this;
    const t = ctx.currentTime;
    const near = list
      .map((h) => {
        const d = Math.hypot(h.x - L.x, h.z - L.z);
        return { h, vol: h.gain / (1 + (d / h.range) ** 2) };
      })
      // (Those already running get a head start, so two alike don't take turns.)
      .filter((n) => n.vol > (this.on.has(n.h.id) ? 0.012 : 0.02) && (n.h.clip === 'rotor' || this.library.has(n.h.clip)))
      .sort((a, b) => b.vol * (this.on.has(b.h.id) ? 1.3 : 1) - a.vol * (this.on.has(a.h.id) ? 1.3 : 1))
      .slice(0, MOST);
    const keep = new Set(near.map((n) => n.h.id));
    for (const [id, r] of this.on) {
      if (keep.has(id) && near.find((n) => n.h.id === id)!.h.clip === r.clip) continue;
      this.on.delete(id);
      r.gain.gain.setTargetAtTime(0, t, 0.12);
      r.src.stop(t + 0.7);
    }
    for (const { h, vol } of near) {
      const r = this.on.get(h.id) ?? this.begin(h);
      const pan = Math.max(-1, Math.min(1, ((h.x - L.x) * L.rx + (h.z - L.z) * L.rz) / (h.range * 1.4)));
      r.gain.gain.setTargetAtTime(vol, t, 0.15);
      r.src.playbackRate.setTargetAtTime(h.rate, t, 0.25);
      r.pan?.pan.setTargetAtTime(pan * 0.85, t, 0.1);
    }
  }

  private begin(h: Hum): Running {
    const { ctx } = this;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) gain.connect(pan).connect(this.out);
    else gain.connect(this.out);
    let src: AudioBufferSourceNode;
    if (h.clip === 'rotor') src = startLoop(ctx, (this.rotor ??= rotor(ctx)), 2, h.rate, gain);
    else {
      const take = this.library.all(h.clip)[0];
      const level = ctx.createGain();
      level.gain.value = take.gain;
      level.connect(gain);
      src = startLoop(ctx, take.buffer, CLIPS[h.clip].loop!, h.rate, level);
    }
    src.onended = () => (pan ?? gain).disconnect();
    const r = { src, gain, pan, clip: h.clip };
    this.on.set(h.id, r);
    return r;
  }
}

/** A small drone: four propellers, no two at quite the same speed. */
function rotor(ctx: AudioContext): AudioBuffer {
  const rate = 32000;
  const n = Math.round(rate * 2.2);
  const b = ctx.createBuffer(1, n, rate);
  const d = b.getChannelData(0);
  // (Whole numbers of turns in two seconds, so that it goes round without a seam.)
  for (const f of [181, 187.5, 194, 202.5]) {
    for (let h = 1; h <= 14; h++) {
      const a = 0.05 / h ** (h % 2 ? 0.8 : 0.6);
      const w = (2 * Math.PI * f * h) / rate;
      const p = h * h * 1.7 + f;
      for (let i = 0; i < n; i++) d[i] += Math.sin(w * i + p) * a;
    }
  }
  return b;
}
