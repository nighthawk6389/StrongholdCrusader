/**
 * The music: which piece is right for the moment (Conductor), and two players to fade from one into the next (Score).
 * Pieces are fetched when they're first wanted and never hold anything up. Credits: credits.json.
 */
import credits from './credits.json';

const files = import.meta.glob('./music/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export type Mood = 'menu' | 'day' | 'night' | 'sneak' | 'battle';
export type Track = 'menu' | 'day' | 'night' | 'sneak' | 'battle1' | 'battle2';
export const trackUrl = (t: Track): string => files[`./music/${t}.mp3`];

const PIECES: Record<Mood, readonly Track[]> = { menu: ['menu'], day: ['day'], night: ['night'], sneak: ['sneak'], battle: ['battle1', 'battle2'] };
/** The menu has nothing else to listen to. */
const LEVEL: Record<Track, number> = { menu: 1.5, day: 1, night: 1, sneak: 0.9, battle1: 1, battle2: 1 };

/** What's going on, as far as the music is concerned. */
export interface Scene {
  place: 'menu' | 'field';
  /** 0 (night) .. 1 (day). */
  daylight: number;
  /** 0..1: how much shooting there has been lately. */
  heat: number;
  /** A mission: a few soldiers who'd rather not be noticed. */
  mission: boolean;
  /** Waiting (menu open, briefing): whatever plays goes on playing. */
  paused: boolean;
  /** Won or lost. */
  over: boolean;
}

/** Start this piece, or (null) let the one that's playing die away; over so many seconds. */
export interface Cue {
  play: Track | null;
  fade: number;
}

/** A fight is on above the first of these, and over below the second, but never sooner than this many seconds. */
const HOT = 0.4;
const COOL = 0.12;
const FIGHT_SEC = 20;

/** Decides what to play and when. Quiet pieces leave long stretches with only the wind; a battle has music throughout. */
export class Conductor {
  mood: Mood | null = null;
  playing: Track | null = null;
  private wait = 0;
  private fight = false;
  private held = 0;
  private dark = false;
  /** Battle pieces so far. */
  private turn = 0;

  constructor(private random: () => number = Math.random) {}

  step(dt: number, s: Scene): Cue | null {
    const mood = this.read(dt, s);
    if (mood !== this.mood) {
      const from = this.mood;
      this.mood = mood;
      // Straight into a fight; a while to catch your breath after one.
      this.wait = mood === 'battle' ? 0.5 : from === 'battle' ? 12 : from === null ? (mood === 'menu' ? 0.2 : 3) : 5;
      if (!this.playing) return null;
      this.playing = null;
      return { play: null, fade: mood === 'battle' ? 1.5 : from === 'battle' ? (s.over ? 2 : 6) : 5 };
    }
    if (this.playing) return null;
    this.wait -= dt;
    if (this.wait > 0) return null;
    const list = PIECES[mood];
    this.playing = list[(mood === 'battle' ? this.turn++ : 0) % list.length];
    return { play: this.playing, fade: mood === 'battle' ? 0.3 : 3 };
  }

  /** The piece is over (or never came): silence for a while, unless there's a fight on. */
  ended(): void {
    this.playing = null;
    this.wait = this.mood === 'battle' ? 0 : this.mood === 'menu' ? 8 : 45 + this.random() * 50;
  }

  /** Nothing is playing any more; begin afresh when asked again. */
  reset(): void {
    this.playing = null;
    this.mood = null;
  }

  private read(dt: number, s: Scene): Mood {
    if (s.place === 'menu') return 'menu';
    if (!s.paused) {
      this.held += dt;
      if (!this.fight && s.heat > HOT) [this.fight, this.held] = [true, 0];
      else if (this.fight && s.heat < COOL && this.held > FIGHT_SEC) this.fight = false;
    }
    if (s.over) this.fight = false;
    if (this.fight) return 'battle';
    if (s.mission) return 'sneak';
    // Dusk takes a while: once it's night it stays night until it's properly light again.
    this.dark = this.dark ? s.daylight < 0.55 : s.daylight < 0.35;
    return this.dark ? 'night' : 'day';
  }
}

/** One player. The element does the decoding as it goes; a whole piece unpacked would take 80 MB. */
interface Deck {
  el: HTMLAudioElement;
  gain: GainNode;
  /** May be started without a tap (phones want each player to have been started by one, once). */
  free: boolean;
  /** Meant to be sounding right now. */
  on: boolean;
}

/** A tenth of a second of nothing, to start a player with. */
let nothing = '';
function silence(): string {
  if (nothing) return nothing;
  const n = 800;
  const b = new DataView(new ArrayBuffer(44 + n));
  const text = (at: number, s: string): void => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  b.setUint32(4, 36 + n, true);
  text(8, 'WAVEfmt ');
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true);
  b.setUint32(28, 8000, true);
  b.setUint16(32, 1, true);
  b.setUint16(34, 8, true);
  text(36, 'data');
  b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  return (nothing = URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' })));
}

export class Score {
  readonly conductor = new Conductor();
  /** It can't be had (no network, or the browser won't): somebody else will have to make the music. */
  dead = false;
  private decks: Deck[];
  private at = 0;
  private got = new Map<Track, Promise<string>>();
  private failures = 0;
  private age = 0;
  private away = false;

  constructor(
    private ctx: AudioContext,
    out: AudioNode,
  ) {
    this.decks = [0, 1].map(() => {
      const el = new Audio();
      el.preload = 'auto';
      const gain = ctx.createGain();
      gain.gain.value = 0;
      ctx.createMediaElementSource(el).connect(gain).connect(out);
      const deck: Deck = { el, gain, free: false, on: false };
      el.addEventListener('ended', () => {
        if (!deck.on) return;
        deck.on = false;
        this.conductor.ended();
      });
      return deck;
    });
  }

  /** Call from a tap or key press: from then on the players may start by themselves. */
  bless(): void {
    for (const d of this.decks) {
      if (d.free || d.on) continue;
      d.el.src = silence();
      d.el.play().then(
        () => (d.free = true),
        () => undefined,
      );
    }
  }

  update(dt: number, scene: Scene, audible: boolean): void {
    if (this.dead || this.away) return;
    if (!audible) {
      // Turned all the way down: don't fetch what nobody hears.
      if (this.conductor.playing) this.hush(0.3);
      this.conductor.reset();
      return;
    }
    this.age += dt;
    // Have the battle music at hand before there's a battle.
    if (scene.place === 'field' && this.age > 20 && !this.got.has('battle1')) void this.fetch('battle1').catch(() => undefined);
    const cue = this.conductor.step(dt, scene);
    if (!cue) return;
    if (cue.play) void this.start(cue.play, cue.fade);
    else this.hush(cue.fade);
  }

  /** The page is out of sight (true), or back. */
  suspend(on: boolean): void {
    this.away = on;
    for (const d of this.decks) {
      if (!d.on) continue;
      if (on) d.el.pause();
      else void d.el.play().catch(() => undefined);
    }
  }

  private async start(track: Track, fade: number): Promise<void> {
    try {
      const url = await this.fetch(track);
      if (this.conductor.playing !== track) return; // things have moved on
      this.hush(fade);
      const d = this.decks[(this.at ^= 1)];
      d.on = true;
      d.el.src = url;
      const t = this.ctx.currentTime;
      d.gain.gain.cancelScheduledValues(t);
      d.gain.gain.setValueAtTime(0, t);
      d.gain.gain.linearRampToValueAtTime(LEVEL[track], t + Math.max(0.05, fade));
      if (this.away) return; // (starts when you're back)
      await d.el.play();
      d.free = true;
      this.failures = 0;
      // Phones and media keys show what's playing.
      const name = credits.music.list.find((m) => m.file === track)?.title;
      if (name && navigator.mediaSession && typeof MediaMetadata !== 'undefined') navigator.mediaSession.metadata = new MediaMetadata({ title: name, artist: credits.music.by, album: 'Garrison Zero' });
    } catch (e) {
      if (this.conductor.playing !== track) return;
      this.decks[this.at].on = false;
      // Not allowed yet: the next tap will see to it. Anything else: once more, and then leave it.
      if ((e as Error).name === 'NotAllowedError') this.conductor.reset();
      else if (++this.failures >= 2) this.dead = true;
      else this.conductor.reset();
    }
  }

  private hush(fade: number): void {
    const t = this.ctx.currentTime;
    for (const d of this.decks) {
      if (!d.on) continue;
      d.on = false;
      const g = d.gain.gain;
      const now = g.value;
      g.cancelScheduledValues(t);
      g.setValueAtTime(now, t);
      g.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => {
        if (!d.on) d.el.pause();
      }, fade * 1000 + 100);
    }
  }

  /** The whole file at once: seeking and stalling are then nobody's problem, and it's there without a network next time. */
  private fetch(track: Track): Promise<string> {
    let p = this.got.get(track);
    if (!p) {
      p = fetch(trackUrl(track))
        .then((r) => {
          if (!r.ok) throw new Error(`${r.status} for the music`);
          return r.blob();
        })
        .then((b) => URL.createObjectURL(b.type.startsWith('audio/') ? b : new Blob([b], { type: 'audio/mpeg' })));
      p.catch(() => this.got.delete(track));
      this.got.set(track, p);
    }
    return p;
  }
}
