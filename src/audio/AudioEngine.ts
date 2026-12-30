/**
 * All sound goes through here. Guns, explosions, footsteps, engines, wind and music are recordings (library.ts, score.ts;
 * who made them: credits.json); radio, interface and odds and ends are synthesized with WebAudio, and so is everything
 * else for as long as its recording isn't there, so the game never waits for a sound and never goes silent without a
 * network. Sounds are placed relative to the camera (stereo pan + distance falloff), and voices are capped.
 */

import type { GunSound } from '../sim/guns';
import { GunBank } from './guns';
import { Hums, startLoop, type Hum } from './hums';
import { CLIPS, Library, plenty } from './library';
import { FROM_AFAR, RECORDED } from './recorded';
import { Score, type Scene } from './score';

export interface Listener {
  x: number;
  z: number;
  /** Ground-plane "right" direction of the camera (unit vector). */
  rx: number;
  rz: number;
  /** Distance at which sounds are at half volume. */
  range: number;
}

export type SoundKind =
  | 'explosion'
  | 'bigExplosion'
  | 'mortar'
  | 'whistle'
  | 'build'
  | 'crumble'
  | 'whoosh'
  | 'drone'
  | 'click'
  | 'alert'
  | 'radio'
  | 'squelch'
  | 'squelchUrgent'
  | 'victory'
  | 'defeat'
  | 'hire'
  | 'rope'
  | 'cloth'
  | 'scuffle'
  | 'thud'
  | 'clink'
  | 'pea'
  | 'lighter'
  | 'snore'
  | 'snap'
  | 'shout'
  | 'mutter'
  | 'whiz'
  | 'hitTick'
  | 'headTick'
  | 'magOut'
  | 'magIn'
  | 'bolt'
  | 'pump'
  | 'dry'
  | 'siren'
  | 'breaker'
  | 'cut'
  | 'glass'
  | 'fuse'
  | 'lock'
  | 'gate'
  | 'door'
  | 'flashbang'
  | 'line'
  | 'rockfall'
  | 'starter'
  | 'stepSand'
  | 'stepHard'
  | 'casing'
  | 'dog';

interface Voice {
  end: number;
}

const MAX_VOICES = 28;
/** Minimum gap between two sounds of the same kind (ms): a firefight shouldn't be a wall of noise. */
const MIN_GAP: Partial<Record<SoundKind, number>> = { explosion: 50, mortar: 60, whistle: 120, build: 60, squelch: 900, squelchUrgent: 500, shout: 260, mutter: 400, whiz: 45, hitTick: 40, dry: 150, stepSand: 30, stepHard: 30, dog: 1800 };
/** Nobody misses these when there's a lot going on. */
const MINOR: ReadonlySet<SoundKind> = new Set<SoundKind>(['stepSand', 'stepHard', 'casing', 'cloth', 'dog']);
/** Not much time passes before a blast is heard, but it isn't none either (s per tile). */
const TRAVEL = 0.0045;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private noise!: AudioBuffer;
  private voices: Voice[] = [];
  private last = new Map<SoundKind, number>();
  private guns: GunBank | null = null;
  /** Who fired last and when, so that a burst keeps an even beat and only its last echo is left ringing. */
  private lastRound = new Map<number, { at: number; echo: GainNode; vol: number }>();
  private gunVoices: number[] = [];
  private library = new Library();
  private hums: Hums | null = null;
  private score: Score | null = null;
  /** Generated music, for when the real thing can't be had. */
  private music: MusicDirector | null = null;
  private volumes = { master: 0.8, sfx: 0.9, music: 0.5 };
  /** 0..1: how much fighting there is near you lately (drives the combat music layer). */
  intensity = 0;

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Fetch the recordings (once; in the background). Generated sounds do until they're here. */
  load(): void {
    if (plenty()) void this.library.load();
  }

  /** Browsers only allow audio after a user gesture: call this from one. Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx) {
      // (Phones also have a state for "a call came in", which older definitions don't know.)
      if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') void this.ctx.resume().catch(() => undefined);
      this.score?.bless();
      return;
    }
    const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) as
      | typeof AudioContext
      | undefined;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    // A dozen guns at once shouldn't tear the speakers: loud moments are pressed down together.
    const press = ctx.createDynamicsCompressor();
    press.threshold.value = -16;
    press.knee.value = 10;
    press.ratio.value = 5;
    press.attack.value = 0.002;
    press.release.value = 0.14;
    this.sfxBus.connect(press).connect(this.master);
    this.guns = new GunBank(ctx, this.library);
    this.guns.warm();
    this.hums = new Hums(ctx, this.library, this.sfxBus);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    // One second of white noise, reused by every noisy sound.
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.applyVolumes();
    if (plenty()) {
      this.score = new Score(ctx, this.musicBus);
      this.score.bless();
    }
  }

  setVolumes(v: { master: number; sfx: number; music: number }): void {
    this.volumes = { ...v };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.volumes.master, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.volumes.sfx, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.volumes.music * (this.music ? 0.55 : 0.95), t, 0.05);
  }

  /** Wind in your ears: 0 = none, 1 = you can hardly hear yourself think. */
  setWind(k: number): void {
    const ctx = this.ctx;
    if (!ctx || (!this.wind && k < 0.02)) return;
    if (!this.wind) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.sfxBus);
      // A low roar, and a thin whistle on top that comes and goes.
      const pitch: AudioParam[] = [];
      for (const [f, q, g, rate] of [[260, 0.5, 0.5, 0.7], [820, 5, 0.22, 1]]) {
        const src = ctx.createBufferSource();
        src.buffer = this.noise;
        src.loop = true;
        src.playbackRate.value = rate;
        const b = ctx.createBiquadFilter();
        b.type = 'bandpass';
        b.frequency.value = f;
        b.Q.value = q;
        const v = ctx.createGain();
        v.gain.value = g;
        src.connect(b).connect(v).connect(gain);
        src.start();
        pitch.push(b.frequency);
      }
      this.wind = { gain, pitch, next: 0 };
    }
    const t = ctx.currentTime;
    if (t < this.wind.next) return;
    this.wind.next = t + 0.4;
    this.wind.gain.gain.setTargetAtTime(k * (0.75 + Math.random() * 0.35), t, 0.5);
    this.wind.pitch[0].setTargetAtTime(200 + 180 * k + Math.random() * 90, t, 0.7);
    this.wind.pitch[1].setTargetAtTime(600 + 500 * k + Math.random() * 380, t, 0.8);
  }
  private wind: { gain: GainNode; pitch: AudioParam[]; next: number } | null = null;

  /** The air around you: `wind` and `night` 0..1 (crickets and the like). Recorded; nothing until it's there. */
  setAir(wind: number, night: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    if (!this.air) {
      const [w, c] = [this.library.all('wind')[0], this.library.all('crickets')[0]];
      if (!w || !c) return;
      const layer = (buffer: AudioBuffer, gain: number, loop: number, rate: number, pan: number, out: AudioNode): void => {
        const g = ctx.createGain();
        g.gain.value = gain;
        let to: AudioNode = out;
        if (ctx.createStereoPanner) {
          const p = ctx.createStereoPanner();
          p.pan.value = pan;
          p.connect(out);
          to = p;
        }
        g.connect(to);
        startLoop(ctx, buffer, loop, rate, g);
      };
      const bus = (): GainNode => {
        const g = ctx.createGain();
        g.gain.value = 0;
        g.connect(this.sfxBus);
        return g;
      };
      this.air = { wind: bus(), night: bus() };
      // Twice, at different places and not quite the same speed: one for each ear.
      for (const [rate, pan] of [[1, -0.8], [0.93, 0.8]]) {
        layer(w.buffer, w.gain * 0.75, CLIPS.wind.loop!, rate, pan, this.air.wind);
        layer(c.buffer, c.gain * 0.75, CLIPS.crickets.loop!, rate, pan, this.air.night);
      }
    }
    this.air.wind.gain.setTargetAtTime(wind, t, 1.2);
    this.air.night.gain.setTargetAtTime(night, t, 1.5);
  }
  private air: { wind: GainNode; night: GainNode } | null = null;

  /** Everything that's running near you right now: engines, generators, fires. Call it a few times a second. */
  setHums(list: readonly Hum[], listener: Listener): void {
    if (this.ready) this.hums?.set(list, listener);
  }

  /** Pause all sound (tab hidden / game left) and bring it back. */
  setSuspended(on: boolean): void {
    if (!this.ctx) return;
    this.score?.suspend(on);
    if (on && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
    if (!on && this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
  }

  /** Per frame: music follows the time of day and the fighting. */
  update(dt: number, scene: Omit<Scene, 'heat'>): void {
    this.intensity = Math.max(0, this.intensity - dt * 0.08);
    if (!this.ready) return;
    if (this.score && !this.score.dead) this.score.update(dt, { ...scene, heat: this.intensity }, this.volumes.music * this.volumes.master > 0);
    else if (scene.place === 'field') {
      if (!this.music) {
        this.music = new MusicDirector(this.ctx!, this.musicBus, this.noise);
        this.applyVolumes();
      }
      this.music.update(scene.daylight, scene.paused || scene.over ? 0 : this.intensity);
    }
  }

  /**
   * Play a sound. With a position (and the listener) it's placed in the stereo field and fades with
   * distance; without one it plays centred (UI sounds). Returns false if it was culled.
   */
  play(kind: SoundKind, at?: { x: number; z: number }, listener?: Listener, gain = 1, extra = 0): boolean {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return false;
    const now = ctx.currentTime;
    const ms = now * 1000;
    const gap = MIN_GAP[kind] ?? 0;
    if (gap && ms - (this.last.get(kind) ?? -1e9) < gap) return false;
    this.voices = this.voices.filter((v) => v.end > now);
    if (this.voices.length >= (MINOR.has(kind) ? MAX_VOICES / 2 : MAX_VOICES) && kind !== 'click' && kind !== 'alert') return false;
    let vol = gain;
    let pan = 0;
    let away = 0;
    if (at && listener) {
      const dx = at.x - listener.x;
      const dz = at.z - listener.z;
      const d = Math.hypot(dx, dz);
      if (d > listener.range * 5) return false;
      away = d;
      vol *= 1 / (1 + (d / listener.range) ** 2);
      pan = Math.max(-1, Math.min(1, (dx * listener.rx + dz * listener.rz) / (listener.range * 1.4)));
      if (vol < 0.02) return false;
    }
    this.last.set(kind, ms);
    const out = ctx.createGain();
    out.gain.value = vol;
    let node: AudioNode = out;
    if (pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      out.connect(p);
      node = p;
    }
    node.connect(this.sfxBus);
    const afar = away > (listener?.range ?? 0) * 1.3 ? FROM_AFAR[kind] : undefined;
    const len = this.playback(afar ?? RECORDED[kind], out, now + (FROM_AFAR[kind] ? Math.min(0.3, away * TRAVEL) : 0)) ?? this.synth(kind, out, now, extra);
    this.voices.push({ end: now + len });
    // Let the graph be collected once it's done.
    setTimeout(() => {
      try {
        node.disconnect();
        out.disconnect();
      } catch {
        /* already gone */
      }
    }, (len + 0.3) * 1000);
    return true;
  }

  /** Play the recording(s) of a sound; null if there are none, or not yet. Otherwise how long it takes (s). */
  private playback(layers: (typeof RECORDED)[SoundKind], out: AudioNode, t: number): number | null {
    if (!layers || !layers.every((l) => this.library.has(l.clip))) return null;
    const ctx = this.ctx!;
    let len = 0;
    for (const l of layers) {
      const take = this.library.take(l.clip)!;
      const src = ctx.createBufferSource();
      src.buffer = take.buffer;
      // No two are ever quite the same.
      const rate = (l.rate ?? 1) * (0.95 + Math.random() * 0.1);
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      g.gain.value = take.gain * (l.gain ?? 1);
      src.connect(g).connect(out);
      const at = t + (l.after ?? 0);
      src.start(at, take.from);
      len = Math.max(len, at - ctx.currentTime + (take.buffer.duration - take.from) / rate);
    }
    return len;
  }

  /**
   * Gunfire: one round for each of `offsets` (seconds from now), `every` apart, and one echo at the end. `who` tells
   * shooters apart; `mine`: the gun in your own hands, close to the ear and never left out.
   */
  gun(sound: GunSound, at: { x: number; z: number }, listener: Listener, offsets: readonly number[], every: number, who: number, mine: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.guns || ctx.state !== 'running' || !offsets.length) return;
    const now = ctx.currentTime;
    const dx = at.x - listener.x;
    const dz = at.z - listener.z;
    const d = mine ? 0 : Math.hypot(dx, dz);
    const loud = sound === 'suppressed' ? 0.45 : 1.7;
    const reach = listener.range * loud;
    const vol = (mine ? 0.62 : 0.55) / (1 + (d / reach) ** 2);
    if (vol < 0.02) return;
    this.gunVoices = this.gunVoices.filter((t) => t > now);
    const crowded = this.gunVoices.length > (mine ? 60 : vol > 0.2 ? 34 : 18);
    if (crowded && !mine) return;
    // Sound takes its time over long distances, and only the dull part of it arrives.
    const travel = Math.min(0.25, d * 0.0045);
    const far = d > reach * 0.9;

    const bus = ctx.createGain();
    bus.gain.value = vol;
    let node: AudioNode = bus;
    const pan = Math.max(-1, Math.min(1, (dx * listener.rx + dz * listener.rz) / (listener.range * 1.4)));
    if (!mine && Math.abs(pan) > 0.02 && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      bus.connect(p);
      node = p;
    }
    node.connect(this.sfxBus);

    const before = this.lastRound.get(who);
    let when = now + travel + offsets[0];
    // The picture stutters a little from frame to frame; the ear would notice, so a held trigger keeps its beat.
    if (before && every > 0 && Math.abs(before.at + every - when) < 0.05 && before.at + every > now) when = before.at + every;
    const start = when - offsets[0];
    let end = when;
    let take = this.guns.take(sound, far);
    let rate = 1;
    const gainOf = (gain: number): AudioNode => {
      if (gain === 1) return bus;
      const g = ctx.createGain();
      g.gain.value = gain;
      g.connect(bus);
      return g;
    };
    for (const o of offsets) {
      const t = start + o;
      const src = ctx.createBufferSource();
      take = this.guns.take(sound, far);
      src.buffer = take.body;
      src.playbackRate.value = rate = take.rate * (0.97 + Math.random() * 0.06);
      src.connect(gainOf(take.gain));
      src.start(t);
      end = t + src.buffer.duration / rate;
      this.gunVoices.push(end);
    }
    const last = start + offsets[offsets.length - 1];
    if (before && last - before.at < 0.4) before.echo.gain.setTargetAtTime(0.12, when, 0.02);
    const echo = ctx.createGain();
    const ring = ctx.createBufferSource();
    // The rest of the very round that was heard last.
    ring.buffer = take.echo;
    ring.playbackRate.value = rate;
    ring.connect(echo).connect(gainOf(take.gain));
    ring.start(last + take.lag);
    end = Math.max(end, last + ring.buffer.duration / rate + 0.05);
    this.gunVoices.push(last + 0.3);
    this.lastRound.set(who, { at: last, echo, vol });
    if (this.lastRound.size > 80) for (const [k, v] of this.lastRound) if (v.at < now - 2) this.lastRound.delete(k);
    ring.onended = () => {
      node.disconnect();
      bus.disconnect();
    };
  }

  // ------------------------------------------------------------------ recipes

  private synth(kind: SoundKind, out: GainNode, t: number, extra: number): number {
    switch (kind) {
      case 'whiz':
        // A round going past your head: the snap, then the air closing behind it.
        this.burst(out, t, 5200, 0.8, 0.018, 0.9, 'highpass');
        this.sweepBand(out, t + 0.012, 3400, 1300, 0.13, 0.22);
        return 0.2;
      case 'hitTick':
        this.burst(out, t, 1500, 2.5, 0.03, 0.35);
        return 0.05;
      case 'headTick':
        this.burst(out, t, 1300, 2, 0.03, 0.35);
        this.tone(out, t, 'triangle', 2100, 1900, 0.09, 0.2);
        return 0.12;
      case 'magOut':
        this.clack(out, t, 1700, 0.3);
        this.sweepBand(out, t + 0.05, 900, 500, 0.12, 0.1);
        return 0.25;
      case 'magIn':
        this.clack(out, t, 1300, 0.32);
        this.clack(out, t + 0.07, 2100, 0.36);
        return 0.2;
      case 'bolt':
        this.clack(out, t, 2300, 0.3);
        this.clack(out, t + 0.11, 1900, 0.4);
        return 0.25;
      case 'pump':
        this.sweepBand(out, t, 1100, 700, 0.09, 0.14);
        this.clack(out, t + 0.07, 1500, 0.42);
        this.clack(out, t + 0.21, 1800, 0.46);
        return 0.35;
      case 'dry':
        this.clack(out, t, 2700, 0.22);
        return 0.06;
      case 'explosion':
        this.sweep(out, t, 1800, 160, 1.0, 0.85);
        this.tone(out, t, 'sine', 75, 28, 0.7, 0.9);
        return 1.2;
      case 'bigExplosion':
        this.sweep(out, t, 1400, 90, 1.6, 1);
        this.tone(out, t, 'sine', 60, 22, 1.1, 1);
        return 1.8;
      case 'mortar':
        this.burst(out, t, 500, 0.7, 0.16, 0.6, 'lowpass');
        this.tone(out, t, 'sine', 230, 90, 0.13, 0.5);
        return 0.25;
      case 'whistle': {
        // A falling whistle over the shell's flight (extra = seconds).
        const T = Math.max(0.5, Math.min(4, extra));
        const o = this.ctx!.createOscillator();
        const g = this.ctx!.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(1700, t);
        o.frequency.exponentialRampToValueAtTime(520, t + T);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.08, t + T * 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + T);
        o.connect(g).connect(out);
        o.start(t);
        o.stop(t + T + 0.05);
        return T;
      }
      case 'build':
        this.tone(out, t, 'triangle', 320, 300, 0.09, 0.45);
        this.tone(out, t + 0.1, 'triangle', 460, 440, 0.09, 0.4);
        return 0.25;
      case 'crumble':
        this.sweep(out, t, 900, 120, 0.9, 0.6);
        for (let k = 0; k < 4; k++) this.burst(out, t + 0.08 + k * 0.11, 1200 - k * 150, 1.5, 0.05, 0.3);
        return 1;
      case 'whoosh':
        this.sweepBand(out, t, 300, 1600, 0.7, 0.5);
        return 0.8;
      case 'drone':
        this.tone(out, t, 'sawtooth', 170, 260, 0.45, 0.12);
        return 0.5;
      case 'click':
        this.tone(out, t, 'sine', 1100, 900, 0.03, 0.18);
        return 0.05;
      case 'alert':
        this.tone(out, t, 'sine', 660, 660, 0.11, 0.25);
        this.tone(out, t + 0.13, 'sine', 880, 880, 0.14, 0.25);
        return 0.3;
      case 'radio':
        this.burst(out, t, 1800, 2.5, 0.16, 0.25, 'bandpass');
        this.tone(out, t + 0.17, 'square', 1250, 1250, 0.05, 0.06);
        return 0.25;
      case 'squelch':
        // Key down, a breath of static, key up.
        this.tone(out, t, 'square', 900, 700, 0.012, 0.05);
        this.burst(out, t + 0.012, 2100, 1.4, 0.09, 0.1, 'bandpass');
        this.burst(out, t + 0.15, 3200, 2.2, 0.035, 0.12, 'bandpass');
        return 0.22;
      case 'squelchUrgent':
        // The same, louder, with a short double tone so that it carries over gunfire.
        this.tone(out, t, 'square', 1150, 1150, 0.04, 0.07);
        this.tone(out, t + 0.07, 'square', 1450, 1450, 0.05, 0.07);
        this.burst(out, t + 0.12, 1900, 1.6, 0.13, 0.16, 'bandpass');
        this.burst(out, t + 0.3, 3200, 2.2, 0.04, 0.16, 'bandpass');
        return 0.38;
      case 'rope': {
        // Swung round, let go, and the hook biting on the far side of the parapet.
        for (let k = 0; k < 2; k++) this.sweepBand(out, t + k * 0.2, 350, 900, 0.18, 0.16);
        for (const [at, f, g] of [[0.98, 2900, 0.2], [1.04, 2300, 0.12], [1.13, 3300, 0.09]]) {
          this.tone(out, t + at, 'triangle', f, f * 0.97, 0.16, g);
          this.burst(out, t + at, 4200, 3, 0.03, g);
        }
        return 1.4;
      }
      case 'cloth':
        this.sweepBand(out, t, 500, 1100, 0.25, 0.16);
        return 0.3;
      case 'scuffle':
        // Cloth on cloth, boots on sand, and somebody trying to shout through a sleeve.
        for (let k = 0; k < 5; k++) this.sweepBand(out, t + k * 0.17 + Math.random() * 0.05, 420 + Math.random() * 300, 900 + Math.random() * 500, 0.16, 0.2 - k * 0.025);
        this.voice(out, t + 0.06, 138, 0.16, 0.14);
        this.voice(out, t + 0.34, 122, 0.22, 0.09);
        return 1;
      case 'thud':
        this.burst(out, t, 150, 0.9, 0.12, 0.7, 'lowpass');
        this.sweepBand(out, t + 0.05, 700, 350, 0.3, 0.16);
        return 0.4;
      case 'pea': {
        // A sergeant's whistle: a rattling note, twice.
        for (const [at, d] of [[0, 0.16], [0.24, 0.42]]) {
          const o = this.ctx!.createOscillator();
          const trill = this.ctx!.createOscillator();
          const depth = this.ctx!.createGain();
          const g = this.ctx!.createGain();
          o.type = 'triangle';
          o.frequency.value = 2650;
          trill.type = 'square';
          trill.frequency.value = 34;
          depth.gain.value = 190;
          trill.connect(depth).connect(o.frequency);
          g.gain.setValueAtTime(0.0001, t + at);
          g.gain.exponentialRampToValueAtTime(0.16, t + at + 0.02);
          g.gain.setValueAtTime(0.16, t + at + d - 0.05);
          g.gain.exponentialRampToValueAtTime(0.0001, t + at + d);
          o.connect(g).connect(out);
          o.start(t + at);
          trill.start(t + at);
          o.stop(t + at + d);
          trill.stop(t + at + d);
        }
        return 0.8;
      }
      case 'lighter':
        this.clack(out, t, 3400, 0.35);
        this.burst(out, t + 0.12, 5200, 0.8, 0.05, 0.3);
        this.burst(out, t + 0.34, 5200, 0.8, 0.05, 0.34);
        this.burst(out, t + 0.38, 1100, 0.5, 0.28, 0.12);
        this.clack(out, t + 1.1, 2700, 0.4);
        return 1.3;
      case 'snore':
        this.sweepBand(out, t, 210, 330, 0.95, 0.3);
        this.sweepBand(out, t + 1.35, 520, 260, 0.8, 0.1);
        return 2.3;
      case 'clink':
        // A stone: once on something hard, then a couple of hops.
        for (const [at, g] of [[0, 0.75], [0.13, 0.4], [0.22, 0.2], [0.28, 0.1]]) {
          this.clack(out, t + at, 2300 + Math.random() * 700, g);
          this.tone(out, t + at, 'triangle', 3100 + Math.random() * 500, 2700, 0.05, g * 0.35);
        }
        return 0.4;
      case 'snap':
        this.burst(out, t, 2600, 1.1, 0.05, 0.5);
        this.sweepBand(out, t + 0.03, 1200, 300, 0.4, 0.22);
        return 0.5;
      case 'shout':
      case 'mutter': {
        // Two or three syllables of a voice too far off to make out: a buzzing throat through two formants.
        const loud = kind === 'shout';
        const n = 2 + Math.floor(Math.random() * 2);
        const pitch = (loud ? 165 : 112) * (0.9 + Math.random() * 0.25);
        let at = t;
        for (let k = 0; k < n; k++) {
          const d = (loud ? 0.13 : 0.1) * (0.8 + Math.random() * 0.6);
          this.voice(out, at, pitch * (k === n - 1 ? 0.86 : 1 + Math.random() * 0.12), d, loud ? 0.5 : 0.22);
          at += d + 0.03;
        }
        return at - t + 0.1;
      }
      case 'siren': {
        // A hand-cranked one: winds up, wails, and runs down (extra = seconds).
        const T = extra || 9;
        const o = this.ctx!.createOscillator();
        const f = this.ctx!.createBiquadFilter();
        const g = this.ctx!.createGain();
        o.type = 'sawtooth';
        f.type = 'lowpass';
        f.frequency.value = 1500;
        o.frequency.setValueAtTime(130, t);
        o.frequency.exponentialRampToValueAtTime(560, t + 1.6);
        for (let k = 1.6, up = false; k < T - 2; k += 1.3, up = !up) o.frequency.linearRampToValueAtTime(up ? 560 : 430, t + k + 1.3);
        o.frequency.exponentialRampToValueAtTime(110, t + T);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.2, t + 0.9);
        g.gain.setValueAtTime(0.2, t + T - 2);
        g.gain.exponentialRampToValueAtTime(0.0001, t + T);
        o.connect(f).connect(g).connect(out);
        o.start(t);
        o.stop(t + T + 0.05);
        return T;
      }
      case 'breaker':
        this.clack(out, t, 900, 0.6);
        this.tone(out, t + 0.03, 'sawtooth', 110, 38, 0.7, 0.22);
        return 0.8;
      case 'cut':
        this.burst(out, t, 4200, 2, 0.02, 0.4);
        this.clack(out, t + 0.05, 2600, 0.3);
        this.burst(out, t + 0.12, 5200, 0.7, 0.16, 0.18);
        return 0.35;
      case 'glass':
        this.burst(out, t, 3600, 0.8, 0.05, 0.6);
        for (let k = 0; k < 7; k++) this.tone(out, t + 0.02 + Math.random() * 0.32, 'triangle', 2600 + Math.random() * 3600, 2400, 0.06 + Math.random() * 0.08, 0.1);
        return 0.6;
      case 'fuse':
        // A match, then hissing until it goes (extra = seconds).
        this.sweepBand(out, t, 900, 3000, 0.25, 0.4);
        this.sweepBand(out, t + 0.2, 4200, 6400, Math.max(1, extra || 4.6), 0.13);
        return 0.3 + (extra || 4.6);
      case 'lock':
        for (let k = 0; k < 3; k++) this.clack(out, t + k * 0.09, 1300 + k * 500, 0.35);
        this.tone(out, t + 0.34, 'sawtooth', 190, 320, 0.5, 0.05);
        return 0.9;
      case 'door':
        // The latch, a creak, and wood against the wall.
        this.clack(out, t, 1500, 0.4);
        this.sweepBand(out, t + 0.04, 640 + Math.random() * 160, 980, 0.26, 0.1);
        this.burst(out, t + 0.3, 210, 1, 0.1, 0.45, 'lowpass');
        return 0.5;
      case 'flashbang':
        // A crack more than a boom, and the ringing after it.
        this.burst(out, t, 3200, 0.5, 0.09, 1);
        this.burst(out, t, 320, 0.7, 0.3, 1, 'lowpass');
        this.tone(out, t + 0.05, 'sine', 3900, 3850, 1.5, 0.05);
        return 1.7;
      case 'gate':
        // A motor takes the strain, chains rattle, and steel runs along its rail until it hits the stop.
        this.clack(out, t, 700, 0.4);
        this.tone(out, t + 0.08, 'sawtooth', 58, 82, 1.7, 0.16);
        this.sweepBand(out, t + 0.1, 420, 760, 1.6, 0.22);
        for (let k = 0; k < 9; k++) this.clack(out, t + 0.16 + k * 0.17 + Math.random() * 0.04, 1500 + Math.random() * 900, 0.12);
        this.burst(out, t + 1.8, 190, 1.2, 0.22, 0.7, 'lowpass');
        this.clack(out, t + 1.8, 480, 0.5);
        return 2.1;
      case 'line':
        // Somebody else's voices, down a telephone line.
        for (let k = 0; k < 5; k++) this.voice(out, t + k * 0.17, 210 + Math.random() * 60, 0.11, 0.16);
        this.burst(out, t, 2400, 1.2, 0.9, 0.05);
        return 1;
      case 'rockfall':
        this.sweep(out, t, 700, 60, 2.6, 1);
        for (let k = 0; k < 11; k++) this.burst(out, t + 0.1 + k * 0.17 + Math.random() * 0.1, 260 + Math.random() * 700, 1.1, 0.12, 0.55, 'lowpass');
        return 2.8;
      case 'starter':
        for (let k = 0; k < 4; k++) this.tone(out, t + k * 0.13, 'sawtooth', 75, 58, 0.11, 0.25);
        this.tone(out, t + 0.55, 'sawtooth', 48, 72, 0.9, 0.3);
        return 1.5;
      case 'stepSand':
      case 'stepHard':
      case 'casing':
      case 'dog':
        // (Only recorded.)
        return 0;
      case 'hire':
        this.tone(out, t, 'triangle', 523, 523, 0.12, 0.3);
        this.tone(out, t + 0.12, 'triangle', 784, 784, 0.18, 0.3);
        return 0.35;
      case 'victory':
        [523, 659, 784, 1047].forEach((f, k) => this.tone(out, t + k * 0.16, 'triangle', f, f, k === 3 ? 0.9 : 0.2, 0.35));
        return 1.5;
      case 'defeat':
        [392, 349, 311, 262].forEach((f, k) => this.tone(out, t + k * 0.22, 'triangle', f, f * 0.98, k === 3 ? 1.1 : 0.25, 0.32));
        return 1.9;
    }
  }

  /** Two pieces of steel meeting. */
  private clack(out: AudioNode, t: number, freq: number, peak: number): void {
    this.burst(out, t, freq * 1.6, 1.2, 0.022, peak);
    for (const k of [1, 1.53, 2.31]) this.tone(out, t, 'triangle', freq * k, freq * k * 0.98, 0.028 / k, peak * 0.22);
  }

  /** Filtered noise with a fast attack and an exponential decay. */
  private burst(out: AudioNode, t: number, freq: number, q: number, decay: number, peak: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq * (0.92 + Math.random() * 0.16);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }

  /** Noise through a lowpass whose cutoff falls (explosions). */
  private sweep(out: AudioNode, t: number, from: number, to: number, decay: number, peak: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(out);
    src.start(t);
    src.stop(t + decay + 0.05);
  }

  /** Noise through a bandpass that rises (fire catching). */
  private sweepBand(out: AudioNode, t: number, from: number, to: number, dur: number, peak: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.9;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  /** One syllable: a sawtooth throat and two resonances of a mouth. */
  private voice(out: AudioNode, t: number, pitch: number, dur: number, peak: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(pitch * 1.06, t);
    o.frequency.linearRampToValueAtTime(pitch * 0.92, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + dur * 0.2);
    g.gain.setValueAtTime(peak, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    const mouth = [[520, 760][Math.floor(Math.random() * 2)], [1150, 1650][Math.floor(Math.random() * 2)]];
    mouth.forEach((f, k) => {
      const b = ctx.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = f;
      b.Q.value = 6;
      const v = ctx.createGain();
      v.gain.value = k ? 0.55 : 1;
      o.connect(b).connect(v).connect(g);
    });
    g.connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** An oscillator gliding from one pitch to another with a decay envelope. */
  private tone(out: AudioNode, t: number, type: OscillatorType, from: number, to: number, decay: number, peak: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + decay + 0.02);
  }
}

/**
 * Music made up on the spot, for when there's no network or none to spare: a slow pad (major by day, minor and darker at night) and a combat pulse that
 * swells with the fighting, plus sparse plucked notes on quiet days. All generated live.
 */
class MusicDirector {
  private pad: OscillatorNode[] = [];
  private padGain: GainNode;
  private filter: BiquadFilterNode;
  private pulseGain: GainNode;
  private nextBeat = 0;
  private beat = 0;
  private nextPluck = 0;
  private delay: DelayNode;

  constructor(
    private ctx: AudioContext,
    out: AudioNode,
    private noise: AudioBuffer,
  ) {
    const t = ctx.currentTime;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 700;
    this.filter.Q.value = 0.7;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padGain.gain.setTargetAtTime(0.16, t, 3);
    this.filter.connect(this.padGain).connect(out);
    // A2, E3, C#4/C4 (third flips with day and night), plus a slow-beating detuned twin of the root.
    for (const [f, det] of [
      [110, 0],
      [110, 7],
      [164.81, 0],
      [277.18, 0],
    ] as [number, number][]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      const g = ctx.createGain();
      g.gain.value = f > 200 ? 0.18 : 0.3;
      o.connect(g).connect(this.filter);
      o.start(t);
      this.pad.push(o);
    }
    // Slow filter breathing.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const depth = ctx.createGain();
    depth.gain.value = 180;
    lfo.connect(depth).connect(this.filter.frequency);
    lfo.start(t);

    this.pulseGain = ctx.createGain();
    this.pulseGain.gain.value = 0;
    this.pulseGain.connect(out);

    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 0.42;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    this.delay.connect(fb).connect(this.delay);
    this.delay.connect(out);
    this.nextBeat = t + 0.5;
    this.nextPluck = t + 4;
  }

  update(daylight: number, intensity: number): void {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const night = 1 - daylight;
    this.pad[3].frequency.setTargetAtTime(night > 0.5 ? 261.63 : 277.18, t, 1.5);
    this.filter.frequency.setTargetAtTime(380 + daylight * 520 + intensity * 400, t, 2);
    this.pulseGain.gain.setTargetAtTime(Math.min(1, intensity * 1.4) * 0.5, t, 0.8);
    // Combat pulse: kick on the beat, a muted tom on the off-beat, scheduled just ahead.
    while (this.nextBeat < t + 0.25) {
      const bt = this.nextBeat;
      this.drum(bt, this.beat % 2 === 0 ? 95 : 150, this.beat % 2 === 0 ? 0.9 : 0.35);
      if (this.beat % 4 === 3) this.hat(bt + 0.25);
      this.beat++;
      this.nextBeat += 0.5 - Math.min(0.12, intensity * 0.12);
    }
    // Quiet days: an occasional plucked note from the pentatonic scale, echoing.
    if (t >= this.nextPluck) {
      this.nextPluck = t + 3 + Math.random() * 5;
      if (daylight > 0.5 && intensity < 0.3) {
        const scale = [220, 246.94, 277.18, 329.63, 369.99, 440, 493.88];
        this.pluck(t + 0.05, scale[Math.floor(Math.random() * scale.length)]);
      } else if (daylight <= 0.5 && intensity < 0.3 && Math.random() < 0.5) {
        const scale = [220, 261.63, 293.66, 329.63, 392];
        this.pluck(t + 0.05, scale[Math.floor(Math.random() * scale.length)] / 2);
      }
    }
  }

  private drum(t: number, f: number, peak: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.4, t + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g).connect(this.pulseGain);
    o.start(t);
    o.stop(t + 0.25);
  }

  private hat(t: number): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 6000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(f).connect(g).connect(this.pulseGain);
    src.start(t);
    src.stop(t + 0.06);
  }

  private pluck(t: number, f: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    o.connect(g);
    g.connect(this.delay);
    g.connect(this.padGain);
    o.start(t);
    o.stop(t + 1.7);
  }
}

/** The one engine the whole app shares (UI clicks need it too). */
export const audio = new AudioEngine();
