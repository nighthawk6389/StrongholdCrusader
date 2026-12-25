/**
 * What goes into the game's motion file, clip by clip: which take, which part of it, and how to treat it.
 * A Mixamo (or any other) file named after a clip, e.g. `motion-src/mixamo/walk.fbx`, takes its place.
 */

/** Where the open recordings come from. Licences and credits: docs/ANIMATION.md. */
export const SOURCES = {
  cmu: {
    file: (take: string): string => `cmu/${take}.bvh`,
    url: (take: string): string => `https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/09a07f54f3bbb58797325f009282d0b2048a2871/data/${take.split('_')[0].padStart(3, '0')}/${take}.bvh`,
  },
  ual: {
    file: (_clip: string, ext = 'gltf'): string => `ual/AnimationLibrary_Godot_Standard.${ext}`,
    url: (_clip: string, ext = 'gltf'): string => `https://raw.githubusercontent.com/J-Ponzo/gltf-universal-animation-library/e24c23cf2a1323488a3faa226ea7ea21f644b73e/glTF/AnimationLibrary_Godot_Standard.${ext}`,
  },
} as const;

export interface Recipe {
  name: string;
  /** `cmu:<take>` = CMU motion capture, `ual:<clip>` = Universal Animation Library. */
  from: string;
  /** Part of the take, in seconds. */
  span?: readonly [number, number];
  /** A loop, played once, or a single held pose. */
  kind: 'loop' | 'once';
  /** Loops: look for one cycle this long, in seconds. Without it the whole span is the loop. */
  cycle?: readonly [number, number];
  facing: 'travel' | 'start' | 'end' | 'both' | 'mean';
  /** Extra turn to the left, radians, and nod of the head (+ = down). */
  yaw?: number;
  nod?: number;
  reverse?: boolean;
  mirror?: boolean;
  /** Playback speed baked in. */
  rate?: number;
  /** Frames per second in the file (30). */
  fps?: number;
  /** Pin the feet to the ground while they carry weight. */
  feet?: boolean | { height?: number; slide?: number };
  /** Keep the body and the limbs above the ground (lying, crawling, falling). */
  low?: boolean;
  /** Where the hips (h) or the middle of the feet (f) are at the start and the end, metres sideways and ahead. */
  start?: readonly ['h' | 'f', number, number];
  end?: readonly ['h' | 'f', number, number];
  /** When, in fractions of the clip, the shift between the two happens. */
  ease?: [number, number];
  /** Bend him over by this much: metres off the hips, radians of lean. */
  hunch?: readonly [number, number];
  /** Remake a hands-and-knees crawl as a low crawl, in the pose of this other clip. */
  lowCrawl?: string;
  /** Lying on his belly: stretch the legs out behind him. */
  legsFlat?: boolean;
  /** Re-time it as a fall that takes this many seconds. */
  fall?: number;
  /** From this fraction of the clip on his arms give way and he drops flat. */
  limp?: number;
  /** The file may hold several strides: use one of them. */
  oneStride?: boolean;
  /** What it's for (the table in docs/ANIMATION.md). */
  use: string;
}

/** Shorthand for what most clips on the spot have in common. */
const still = { facing: 'mean', feet: true, start: ['f', 0, 0] } as const;
const gait = { kind: 'loop', facing: 'travel', feet: true } as const;
const lying = { kind: 'once', facing: 'both', low: true } as const;

export const RECIPES: Recipe[] = [
  { name: 'walk', from: 'cmu:35_01', span: [0.2, 3.5], cycle: [0.9, 1.4], ...gait, use: 'walking' },
  { name: 'jog', from: 'cmu:35_17', span: [0.1, 1.45], cycle: [0.6, 0.85], ...gait, use: 'jogging' },
  { name: 'run', from: 'cmu:16_46', span: [0.1, 3], cycle: [0.55, 0.85], ...gait, use: 'running' },
  { name: 'sprint', from: 'cmu:102_10', span: [0.05, 3], cycle: [0.45, 0.75], ...gait, use: 'sprinting' },
  { name: 'lowwalk', from: 'cmu:136_09', span: [4.5, 9], cycle: [0.9, 1.9], ...gait, use: 'walking bent low' },
  { name: 'lowrun', from: 'cmu:35_17', span: [0.1, 1.45], cycle: [0.6, 0.85], hunch: [0.17, 0.46], ...gait, use: 'running bent low (the jog, lowered by the tool)' },

  { name: 'idle1', from: 'cmu:139_02', span: [0.4, 7.6], kind: 'loop', cycle: [4, 6.5], ...still, use: 'standing, shifting weight' },
  { name: 'idle2', from: 'cmu:111_28', span: [0.4, 8], kind: 'loop', cycle: [3, 5], ...still, use: 'standing, looking about' },
  { name: 'idle3', from: 'ual:Idle_Loop', kind: 'loop', ...still, use: 'standing, breathing' },
  { name: 'ready', from: 'cmu:140_07', span: [0.6, 10], kind: 'loop', cycle: [3, 5], ...still, use: 'standing ready to move or shoot' },

  { name: 'kneelDown', from: 'ual:Fixing_Kneeling', span: [0, 0.95], kind: 'once', ...still, facing: 'end', use: 'standing to kneeling' },
  { name: 'kneel', from: 'ual:Fixing_Kneeling', span: [1.0, 4.1], kind: 'loop', ...still, use: 'kneeling; with the hands too: working on the ground' },
  { name: 'kneelUp', from: 'ual:Fixing_Kneeling', span: [4.15, 5.17], kind: 'once', ...still, use: 'kneeling to standing' },
  { name: 'getDown', from: 'cmu:77_17', span: [1.6, 5.0], ...lying, reverse: true, feet: true, start: ['f', 0, 0], end: ['h', 0, 0.2], use: 'standing to lying (getting up, played backwards)' },
  { name: 'prone', from: 'cmu:77_16', span: [1.3, 1.75], ...lying, facing: 'start', start: ['h', 0, 0.2], legsFlat: true, use: 'lying (legs stretched out by the tool)' },
  { name: 'crawl', from: 'cmu:133_01', span: [4.6, 7.6], kind: 'loop', cycle: [0.8, 2], facing: 'travel', low: true, lowCrawl: 'prone', use: 'crawling (hands-and-knees crawl, flattened by the tool)' },
  { name: 'getUp', from: 'cmu:140_01', span: [1.2, 5.1], ...lying, feet: true, start: ['h', 0, 0.2], end: ['f', 0, 0], use: 'lying to standing' },

  { name: 'go', from: 'cmu:14_25', span: [3.35, 5.35], kind: 'once', mirror: true, ...still, use: 'signal: move up (left arm)' },
  { name: 'halt', from: 'cmu:143_25', span: [0.4, 2.0], kind: 'once', ...still, use: 'signal: hold (left arm)' },
  { name: 'radio', from: 'cmu:80_25', span: [2.4, 5.4], kind: 'once', ...still, use: 'talking on the radio (left arm)' },
  { name: 'throw', from: 'cmu:113_24', span: [6.2, 7.9], kind: 'once', ...still, facing: 'start', use: 'throwing (upper body)' },
  { name: 'duck', from: 'cmu:139_09', span: [5.05, 5.75], kind: 'once', ...still, facing: 'start', use: 'flinching (trunk and head)' },

  { name: 'fallBack1', from: 'ual:Death01', kind: 'once', facing: 'start', low: true, start: ['f', 0, 0], use: 'killed: buckles and falls back' },
  { name: 'fallBack2', from: 'cmu:90_18', span: [0.45, 1.7], kind: 'once', facing: 'start', low: true, start: ['f', 0, 0], use: 'killed: thrown on the back' },
  { name: 'fallFront1', from: 'cmu:77_17', span: [0.5, 4.8], ...lying, reverse: true, fall: 1.0, limp: 0.3, start: ['f', 0, 0], use: 'killed: down on the face (getting up, backwards and re-timed)' },
  { name: 'fallFront2', from: 'cmu:140_02', span: [0.5, 5.3], ...lying, reverse: true, fall: 1.1, limp: 0.35, start: ['f', 0, 0], use: 'killed: down on the face (getting up, backwards and re-timed)' },
  { name: 'fallSide1', from: 'cmu:140_03', span: [0.6, 6.2], ...lying, facing: 'end', reverse: true, fall: 1.35, start: ['f', 0, 0], use: 'killed: sits down and rolls over (getting up, backwards and re-timed)' },
  { name: 'fallSide2', from: 'cmu:140_04', span: [0.6, 6.2], ...lying, facing: 'end', reverse: true, fall: 1.25, start: ['f', 0, 0], use: 'killed: sinks down on the side (getting up, backwards and re-timed)' },

  { name: 'dig', from: 'cmu:80_05', span: [1.2, 8.6], kind: 'loop', cycle: [1.5, 3.2], ...still, use: 'civilians at work' },
];
