import table from './clips.json';

/**
 * The recorded sounds (made by tools/sound/cut.py, credited in credits.json). They're fetched in the background once the
 * game is on screen and handed out by name. Until one has arrived, or if it never does, `take` gives null and the caller
 * plays the generated sound instead.
 */
export type Clip = keyof typeof table;

interface Entry {
  /** For each take: what to multiply it by to play it at its proper level. */
  gain: number[];
  /** Sounds that go on: how long one round is (s). */
  loop?: number;
}
export const CLIPS = table as Record<Clip, Entry>;

const files = import.meta.glob('./rec/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
export const clipUrl = (clip: Clip, take = 0): string => files[`./rec/${clip}${CLIPS[clip].loop ? '' : take + 1}.mp3`];

export interface Take {
  buffer: AudioBuffer;
  gain: number;
  /** Where in the buffer it begins: encoders put a sliver of silence in front. */
  from: number;
}

/** What's wanted first: whatever you hear in the first seconds of a battle. */
const FIRST: readonly Clip[] = ['rifle', 'stepSand', 'wind', 'suppressed', 'smallFar', 'mg', 'explosion', 'bigFar', 'stepHard', 'magOut', 'magIn', 'rack', 'bolt', 'carbine', 'heavyMg'];
const AT_ONCE = 4;

/** Some browsers only know the older form of this call. */
const decode = (ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> =>
  new Promise((ok, no) => {
    ctx.decodeAudioData(data, ok, no)?.catch(no);
  });

/** The first moment there's anything to hear. */
export function leadIn(d: Float32Array, rate: number): number {
  const n = Math.min(d.length, Math.floor(rate * 0.07));
  for (let i = 0; i < n; i++) if (Math.abs(d[i]) > 0.012) return Math.max(0, i / rate - 0.001);
  return 0;
}

/** Whether to fetch sound at all: not for someone counting megabytes. */
export function plenty(): boolean {
  const net = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !net?.saveData && !/2g/.test(net?.effectiveType ?? '');
}

export class Library {
  private takes = new Map<Clip, Take[]>();
  private last = new Map<Clip, number>();
  private loading: Promise<boolean> | null = null;

  /** Fetch everything, a few files at a time. True once it's all there. (Decoding needs no permission to make a sound.) */
  load(): Promise<boolean> {
    return (this.loading ??= this.fetchAll().catch(() => false));
  }

  private async fetchAll(): Promise<boolean> {
    const Ctor = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!Ctor) return false;
    const ctx = new Ctor(1, 1, 44100);
    const rest = (Object.keys(CLIPS) as Clip[]).filter((c) => !FIRST.includes(c));
    const jobs = [...FIRST, ...rest].flatMap((clip) => CLIPS[clip].gain.map((gain, k) => ({ clip, gain, url: clipUrl(clip, k) })));
    let failed = 0;
    const work = async (): Promise<void> => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        try {
          const r = await fetch(j.url);
          if (!r.ok) throw new Error(`${r.status} for ${j.url}`);
          const buffer = await decode(ctx, await r.arrayBuffer());
          const list = this.takes.get(j.clip) ?? [];
          list.push({ buffer, gain: j.gain, from: CLIPS[j.clip].loop ? 0 : leadIn(buffer.getChannelData(0), buffer.sampleRate) });
          this.takes.set(j.clip, list);
        } catch {
          // No network: don't knock on seventy doors to hear the same thing.
          if (++failed >= 3) jobs.length = 0;
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    if (failed) console.warn('Some recorded sounds are missing; generated ones stand in for them.');
    return !failed;
  }

  has(clip: Clip): boolean {
    return this.takes.has(clip);
  }

  /** One of its takes, not the same one twice in a row. */
  take(clip: Clip): Take | null {
    const list = this.takes.get(clip);
    if (!list) return null;
    const was = this.last.get(clip) ?? -1;
    let k = Math.floor(Math.random() * (list.length > 1 && was >= 0 ? list.length - 1 : list.length));
    if (list.length > 1 && was >= 0 && k >= was) k++;
    k = Math.min(k, list.length - 1);
    this.last.set(clip, k);
    return list[k];
  }

  all(clip: Clip): readonly Take[] {
    return this.takes.get(clip) ?? [];
  }
}
