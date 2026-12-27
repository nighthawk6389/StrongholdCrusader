import type { SoundKind } from './AudioEngine';
import type { Clip } from './library';

/** One recording in a sound: how fast to play it, how loud, and how long after the start (s). */
export interface Layer {
  clip: Clip;
  rate?: number;
  gain?: number;
  after?: number;
}

/** Sounds there are recordings for. All others are generated (as these are, until the recordings have arrived). */
export const RECORDED: Partial<Record<SoundKind, Layer[]>> = {
  explosion: [{ clip: 'explosion' }],
  bigExplosion: [{ clip: 'bigExplosion' }],
  mortar: [{ clip: 'mortar' }],
  crumble: [{ clip: 'crumble' }],
  rockfall: [{ clip: 'crumble', rate: 0.6, gain: 1.7 }, { clip: 'bigFar', rate: 0.7, gain: 0.8 }, { clip: 'crumble', rate: 0.82, gain: 1, after: 0.7 }],
  glass: [{ clip: 'glass' }],
  thud: [{ clip: 'thud' }],
  magOut: [{ clip: 'magOut' }],
  magIn: [{ clip: 'magIn' }],
  bolt: [{ clip: 'rack' }],
  pump: [{ clip: 'pump' }],
  dry: [{ clip: 'dry' }],
  lighter: [{ clip: 'lighter' }],
  snore: [{ clip: 'snore' }],
  build: [{ clip: 'build' }],
  starter: [{ clip: 'starter' }],
  stepSand: [{ clip: 'stepSand' }],
  stepHard: [{ clip: 'stepHard' }],
  casing: [{ clip: 'casing' }],
  dog: [{ clip: 'dog' }],
};

/** The same from a long way off: only the rumble gets here. */
export const FROM_AFAR: Partial<Record<SoundKind, Layer[]>> = {
  explosion: [{ clip: 'bigFar', gain: 1.1 }],
  bigExplosion: [{ clip: 'bigFar', rate: 0.78, gain: 1.5 }],
};
