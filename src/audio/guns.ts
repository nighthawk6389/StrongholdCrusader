import type { GunSound } from '../sim/guns';
import type { Clip, Library, Take as Recording } from './library';

/**
 * Gunshots: recorded ones (see library.ts), and generated ones for as long as those aren't there, worked out sample by
 * sample once and then played from memory. A shot is several things at once: the crack of
 * the bullet, the blast at the muzzle, a thump you feel, the action slamming back and forth, and the echo coming back off
 * whatever is around. The body (everything but the echo) is played for every round; the echo only after the last one, so
 * that a burst is a hammering followed by one long roll.
 */
interface Recipe {
  /** The sharp edge: how loud, and how quickly it's gone (seconds). */
  crack: number;
  crackFor: number;
  /** The blast: loudness, brightness (Hz) and length. */
  blast: number;
  blastHz: number;
  blastFor: number;
  /** The thump: loudness, falling from one pitch to another, and length. */
  thump: number;
  thumpHz: [number, number];
  thumpFor: number;
  /** The action: loudness, when it clacks, and its pitch. */
  action: number;
  clacks: number[];
  actionHz: number;
  /** The echo: loudness, length and brightness. */
  echo: number;
  echoFor: number;
  echoHz: number;
  /** How hard the whole thing is pushed (louder and rougher). */
  drive: number;
  level: number;
}

const RECIPES: Record<GunSound, Recipe> = {
  rifle: { crack: 1.3, crackFor: 0.0032, blast: 1.15, blastHz: 2760, blastFor: 0.03, thump: 0.76, thumpHz: [170, 62], thumpFor: 0.055, action: 0.11, clacks: [0.03, 0.062], actionHz: 2600, echo: 0.36, echoFor: 0.55, echoHz: 2030, drive: 2.1, level: 0.86 },
  carbine: { crack: 1.45, crackFor: 0.0028, blast: 1.2, blastHz: 3240, blastFor: 0.026, thump: 0.68, thumpHz: [190, 75], thumpFor: 0.045, action: 0.12, clacks: [0.026, 0.056], actionHz: 2900, echo: 0.34, echoFor: 0.5, echoHz: 2300, drive: 2.2, level: 0.84 },
  suppressed: { crack: 0.3, crackFor: 0.0024, blast: 0.5, blastHz: 1350, blastFor: 0.02, thump: 0.4, thumpHz: [150, 70], thumpFor: 0.03, action: 0.42, clacks: [0.022, 0.054], actionHz: 3100, echo: 0.05, echoFor: 0.18, echoHz: 950, drive: 1.1, level: 0.42 },
  mg: { crack: 1.2, crackFor: 0.0036, blast: 1.35, blastHz: 2620, blastFor: 0.038, thump: 0.78, thumpHz: [140, 52], thumpFor: 0.065, action: 0.16, clacks: [0.028, 0.05, 0.068], actionHz: 2000, echo: 0.4, echoFor: 0.7, echoHz: 1690, drive: 2.4, level: 0.95 },
  heavyMg: { crack: 1.25, crackFor: 0.004, blast: 1.6, blastHz: 2010, blastFor: 0.05, thump: 0.99, thumpHz: [118, 42], thumpFor: 0.09, action: 0.14, clacks: [0.04, 0.078], actionHz: 1500, echo: 0.46, echoFor: 0.95, echoHz: 1350, drive: 2.7, level: 1 },
  bolt: { crack: 1.7, crackFor: 0.0042, blast: 1.5, blastHz: 2980, blastFor: 0.05, thump: 0.87, thumpHz: [150, 46], thumpFor: 0.11, action: 0, clacks: [], actionHz: 2400, echo: 0.62, echoFor: 1.35, echoHz: 2030, drive: 2.6, level: 1 },
  shotgun: { crack: 0.8, crackFor: 0.004, blast: 1.8, blastHz: 1840, blastFor: 0.06, thump: 0.99, thumpHz: [125, 45], thumpFor: 0.1, action: 0, clacks: [], actionHz: 1900, echo: 0.5, echoFor: 0.9, echoHz: 1350, drive: 2.6, level: 1 },
  rocket: { crack: 0.6, crackFor: 0.006, blast: 1.7, blastHz: 1220, blastFor: 0.16, thump: 0.93, thumpHz: [105, 34], thumpFor: 0.2, action: 0, clacks: [], actionHz: 0, echo: 0.6, echoFor: 1.3, echoHz: 1220, drive: 2.2, level: 1 },
  cannon: { crack: 1.4, crackFor: 0.006, blast: 1.9, blastHz: 1080, blastFor: 0.14, thump: 1.3, thumpHz: [92, 27], thumpFor: 0.3, action: 0, clacks: [], actionHz: 0, echo: 0.8, echoFor: 2, echoHz: 1010, drive: 3, level: 1 },
};

export interface Shot {
  body: Float32Array;
  echo: Float32Array;
}

/** A one-pole lowpass, run over a buffer in place; `hz` may change along the way. */
function lowpass(b: Float32Array, rate: number, hz: (t: number) => number): void {
  let y = 0;
  let a = 0;
  for (let i = 0; i < b.length; i++) {
    if ((i & 31) === 0) a = 1 - Math.exp((-2 * Math.PI * hz(i / rate)) / rate);
    y += a * (b[i] - y);
    b[i] = y;
  }
}

/** Work out one gunshot. `far`: heard from a long way off, where only the low, blurred part arrives. */
export function makeShot(sound: GunSound, rate: number, far: boolean, rnd: () => number = Math.random): Shot {
  const r = RECIPES[sound];
  const vary = (x: number, by = 0.08): number => x * (1 + (rnd() * 2 - 1) * by);
  const bodyFor = Math.max(0.1, r.blastFor * 4.5, r.thumpFor * 3.2, ...r.clacks.map((c) => c + 0.05));
  const body = new Float32Array(Math.ceil(bodyFor * rate));
  const n = body.length;

  // Blast: noise that loses its brightness as it dies away.
  const blastHz = vary(r.blastHz);
  for (let i = 0; i < n; i++) body[i] = rnd() * 2 - 1;
  lowpass(body, rate, (t) => (far ? 0.4 : 1) * blastHz * (0.45 + 1.6 * Math.exp(-t / 0.01)));
  const blastFor = vary(r.blastFor) * (far ? 1.5 : 1);
  for (let i = 0; i < n; i++) body[i] *= r.blast * 1.9 * Math.exp(-i / rate / blastFor);

  // Thump.
  let phase = 0;
  const [f0, f1] = r.thumpHz;
  const thumpFor = vary(r.thumpFor);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (f1 + (f0 - f1) * Math.exp(-t / (thumpFor * 0.55)))) / rate;
    body[i] += r.thump * (far ? 0.7 : 1) * Math.sin(phase) * Math.exp(-t / thumpFor) * Math.min(1, t / 0.0012);
  }

  if (!far) {
    // The crack: up in a fraction of a millisecond, straight down again, and a hiss behind it.
    let last = 0;
    for (let i = 0; i < Math.min(n, rate * 0.03); i++) {
      const t = i / rate;
      const w = rnd() * 2 - 1;
      const hiss = w - last;
      last = w;
      const edge = t < 0.00022 ? 1 : t < 0.0005 ? -0.9 : 0;
      body[i] += r.crack * (edge * 0.9 + hiss * 0.75 * Math.exp(-t / r.crackFor));
    }
    // The action: small pieces of steel hitting each other.
    for (const c of r.clacks) {
      const at = Math.floor(vary(c, 0.04) * rate);
      const hz = [1, 1.47, 2.23].map((k) => vary(r.actionHz * k, 0.03));
      for (let i = 0; i < rate * 0.03 && at + i < n; i++) {
        const t = i / rate;
        let s = (rnd() * 2 - 1) * 0.8 * Math.exp(-t / 0.0012);
        for (let k = 0; k < 3; k++) s += Math.sin(2 * Math.PI * hz[k] * t) * Math.exp(-t / (0.006 / (k + 1)));
        body[at + i] += r.action * s;
      }
    }
  }

  // Pushed hard, then faded out so that nothing clicks at the end.
  const push = far ? 1.3 : r.drive;
  const norm = r.level / Math.tanh(push);
  for (let i = 0; i < n; i++) body[i] = Math.tanh(body[i] * push * 0.75) * norm * Math.min(1, (n - i) / (rate * 0.012));

  // The echo: the shot again off things near and far, dissolving into a low roll.
  const echoFor = vary(r.echoFor) * (far ? 1.35 : 1);
  const m = Math.ceil((echoFor * 2.6 + 0.12) * rate);
  const echo = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    const t = i / rate;
    echo[i] = (rnd() * 2 - 1) * (1 - Math.exp(-t / 0.018)) * Math.exp(-t / echoFor) * 1.5;
  }
  for (const [at, g] of [[0.045, 0.8], [0.093, 0.62], [0.16, 0.5], [0.27, 0.36], [0.41, 0.24]]) {
    const o = Math.floor(vary(at, 0.12) * rate);
    for (let i = 0; i < n && o + i < m; i++) echo[o + i] += body[i] * g;
  }
  lowpass(echo, rate, (t) => (far ? 0.55 : 1) * r.echoHz * (0.2 + 0.8 * Math.exp(-t / (echoFor * 0.5))));
  lowpass(echo, rate, (t) => (far ? 0.7 : 1.4) * r.echoHz * (0.25 + 0.75 * Math.exp(-t / (echoFor * 0.7))));
  let peak = 1e-6;
  for (let i = 0; i < m; i++) peak = Math.max(peak, Math.abs(echo[i]));
  const eg = (r.echo * (far ? 1.4 : 1)) / peak;
  for (let i = 0; i < m; i++) echo[i] *= eg * Math.min(1, (m - i) / (rate * 0.05));
  return { body, echo };
}

const VARIANTS = 3;
/** One shot, ready to play: the bang for every round, and what is left ringing after the last. */
export interface Take {
  body: AudioBuffer;
  echo: AudioBuffer;
  rate: number;
  gain: number;
  /** The echo begins this long after the bang (s). */
  lag: number;
}

/** Guns that go off in every fight: worked out ahead of time, a bit at a time. */
const COMMON: GunSound[] = ['rifle', 'suppressed', 'mg', 'bolt', 'carbine', 'heavyMg', 'shotgun'];

/** Which recording stands for a gun a long way off, how fast to play it, and how loud. */
const FAR: Record<GunSound, [Clip, number, number]> = {
  rifle: ['smallFar', 1.04, 1],
  carbine: ['smallFar', 1.14, 0.9],
  suppressed: ['suppressed', 0.92, 0.6],
  mg: ['smallFar', 0.94, 1.15],
  heavyMg: ['smallFar', 0.78, 1.3],
  bolt: ['smallFar', 0.86, 1.5],
  shotgun: ['smallFar', 0.82, 1.3],
  rocket: ['bigFar', 1.2, 0.9],
  cannon: ['bigFar', 0.92, 1.1],
};
/** The bang is over by the second of these; from the first on it hands over to the echo (s). */
const HANDOVER: Record<'light' | 'heavy', [number, number]> = { light: [0.05, 0.17], heavy: [0.09, 0.3] };
const LIGHT: GunSound[] = ['rifle', 'carbine', 'suppressed', 'mg'];

/** Divide a recorded shot in two that add up to the whole again. */
export function divide(d: Float32Array, from: number, rate: number, gain: number, [a, b]: [number, number]): Shot {
  const start = Math.floor(from * rate);
  const n = d.length - start;
  const body = new Float32Array(Math.min(n, Math.ceil(b * rate)));
  const echo = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const k = t <= a ? 1 : t >= b ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (t - a)) / (b - a));
    const v = d[start + i] * gain;
    if (i < body.length) body[i] = v * k;
    echo[i] = v * (1 - k);
  }
  return { body, echo };
}

/** Every gun's takes, near and far, made the first time they're needed. */
export class GunBank {
  private takes = new Map<string, Take[]>();
  private cut = new Map<string, Take[]>();
  private readonly rate: number;

  constructor(
    private ctx: AudioContext,
    private library: Library,
  ) {
    this.rate = Math.min(32000, ctx.sampleRate);
  }

  /** Generate the common ones in the background, one small piece at a time, unless their recordings get here first. */
  warm(): void {
    const jobs = COMMON.flatMap((s) => [false, true].flatMap((far) => Array.from({ length: VARIANTS }, () => ({ s, far }))));
    const next = (): void => {
      const j = jobs.shift();
      if (!j) return;
      const list = this.list(j.s, j.far);
      if (!this.recorded(j.s, j.far) && list.length < VARIANTS) list.push(this.make(j.s, j.far));
      setTimeout(next, 30);
    };
    setTimeout(next, 1500);
  }

  take(sound: GunSound, far: boolean): Take {
    const real = this.recorded(sound, far);
    if (real) return real;
    const list = this.list(sound, far);
    if (!list.length) list.push(this.make(sound, far));
    return list[Math.floor(Math.random() * list.length)];
  }

  private recorded(sound: GunSound, far: boolean): Take | null {
    const [clip, rate, gain] = far ? FAR[sound] : ([sound, 1, 1] as [Clip, number, number]);
    const all = this.library.all(clip);
    if (!all.length) return null;
    const key = sound + (far ? '-far' : '');
    let list = this.cut.get(key);
    if (!list) this.cut.set(key, (list = []));
    // (They come in one by one.)
    while (list.length < all.length) list.push(this.halves(all[list.length], LIGHT.includes(sound) ? HANDOVER.light : HANDOVER.heavy, rate, gain));
    return list[Math.floor(Math.random() * list.length)];
  }

  private halves(r: Recording, over: [number, number], rate: number, gain: number): Take {
    const s = divide(r.buffer.getChannelData(0), r.from, r.buffer.sampleRate, r.gain, over);
    return { body: this.buffer(s.body, r.buffer.sampleRate), echo: this.buffer(s.echo, r.buffer.sampleRate), rate, gain, lag: 0 };
  }

  private list(sound: GunSound, far: boolean): Take[] {
    const key = sound + (far ? '-far' : '');
    let l = this.takes.get(key);
    if (!l) this.takes.set(key, (l = []));
    return l;
  }

  private make(sound: GunSound, far: boolean): Take {
    const s = makeShot(sound, this.rate, far);
    return { body: this.buffer(s.body, this.rate), echo: this.buffer(s.echo, this.rate), rate: 1, gain: 1, lag: 0.01 };
  }

  private buffer(d: Float32Array, rate: number): AudioBuffer {
    const b = this.ctx.createBuffer(1, d.length, rate);
    b.getChannelData(0).set(d);
    return b;
  }
}
