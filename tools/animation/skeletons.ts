/**
 * Which joint of a downloaded skeleton is which part of the body. Names are compared after stripping
 * separators and case, so `mixamorig:LeftUpLeg`, `mixamorig7LeftUpLeg` and `LeftUpLeg` are all the same.
 */

/** The joints we read from any source. L = the actor's own left. */
export const JOINTS = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'armL', 'foreL', 'handL', 'knuckleL',
  'armR', 'foreR', 'handR', 'knuckleR',
  'thighL', 'shinL', 'footL', 'toeL',
  'thighR', 'shinR', 'footR', 'toeR',
] as const;
export type Joint = (typeof JOINTS)[number];

/** Without these there's nothing to work from; the others have stand-ins. */
export const NEEDED: readonly Joint[] = ['hips', 'chest', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];

export interface SkeletonKind {
  name: string;
  names: Partial<Record<Joint, readonly string[]>>;
}

const sides = (f: (side: 'Left' | 'Right', s: 'L' | 'R') => Partial<Record<Joint, readonly string[]>>): Partial<Record<Joint, readonly string[]>> => ({
  ...f('Left', 'L'),
  ...f('Right', 'R'),
});

/** Mixamo, and everything else that uses the same names without its prefix. */
const MIXAMO: SkeletonKind = {
  name: 'mixamo',
  names: {
    hips: ['Hips'],
    spine: ['Spine'],
    chest: ['Spine2', 'Spine1'],
    neck: ['Neck'],
    head: ['Head'],
    ...sides((side, s) => ({
      [`arm${s}`]: [`${side}Arm`],
      [`fore${s}`]: [`${side}ForeArm`],
      [`hand${s}`]: [`${side}Hand`],
      [`knuckle${s}`]: [`${side}HandMiddle1`, `${side}HandIndex1`],
      [`thigh${s}`]: [`${side}UpLeg`],
      [`shin${s}`]: [`${side}Leg`],
      [`foot${s}`]: [`${side}Foot`],
      [`toe${s}`]: [`${side}ToeBase`],
    })),
  },
};

/** The CMU motion capture database in its BVH conversion: its "Neck" sits between the shoulder blades. */
const CMU: SkeletonKind = {
  name: 'cmu',
  names: {
    ...MIXAMO.names,
    chest: ['Spine1'],
    neck: ['Neck1'],
    ...sides((side, s) => ({ [`knuckle${s}`]: [`${side}FingerBase`] })),
  },
};

/** The Universal Animation Library (Blender "Rigify" deform bones). */
const RIGIFY: SkeletonKind = {
  name: 'rigify',
  names: {
    hips: ['DEF-hips', 'DEF-spine'],
    spine: ['DEF-spine.001'],
    chest: ['DEF-spine.003', 'DEF-spine.002'],
    neck: ['DEF-neck'],
    head: ['DEF-head'],
    ...sides((_, s) => ({
      [`arm${s}`]: [`DEF-upper_arm.${s}`],
      [`fore${s}`]: [`DEF-forearm.${s}`],
      [`hand${s}`]: [`DEF-hand.${s}`],
      [`knuckle${s}`]: [`DEF-f_middle.01.${s}`],
      [`thigh${s}`]: [`DEF-thigh.${s}`],
      [`shin${s}`]: [`DEF-shin.${s}`],
      [`foot${s}`]: [`DEF-foot.${s}`],
      [`toe${s}`]: [`DEF-toe.${s}`],
    })),
  },
};

/** The names used by game engines' stock mannequins (and that library's FBX version). */
const MANNEQUIN: SkeletonKind = {
  name: 'mannequin',
  names: {
    hips: ['pelvis'],
    spine: ['spine_01'],
    chest: ['spine_03', 'spine_02'],
    neck: ['neck_01'],
    head: ['head'],
    ...sides((side, S) => {
      const s = side[0].toLowerCase();
      return {
        [`arm${S}`]: [`upperarm_${s}`],
        [`fore${S}`]: [`lowerarm_${s}`],
        [`hand${S}`]: [`hand_${s}`],
        [`knuckle${S}`]: [`middle_01_${s}`],
        [`thigh${S}`]: [`thigh_${s}`],
        [`shin${S}`]: [`calf_${s}`],
        [`foot${S}`]: [`foot_${s}`],
        [`toe${S}`]: [`ball_${s}`],
      };
    }),
  },
};

export const SKELETONS: readonly SkeletonKind[] = [RIGIFY, MANNEQUIN, CMU, MIXAMO];

/** `mixamorig:LeftArm`, `mixamorig2LeftArm`, `mixamorigLeftArm` and `LeftArm` → `leftarm`. */
export function plainName(name: string): string {
  return name.replace(/^.*mixamorig\d*:?/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

/** Find the body's joints among a file's bone names. Throws, naming what's missing, if it isn't a person. */
export function mapSkeleton(names: readonly string[]): { kind: string; index: Record<Joint, number> } {
  const at = new Map<string, number>();
  names.forEach((n, i) => {
    const p = plainName(n);
    if (!at.has(p)) at.set(p, i);
  });
  let best: { kind: string; index: Record<Joint, number>; missing: Joint[]; found: number } | null = null;
  // "LFingerBase"-style names only occur in the CMU files; everything else falls through to Mixamo's.
  const kinds = at.has('lowerback') ? [CMU] : SKELETONS.filter((k) => k !== CMU);
  for (const k of kinds) {
    const index = {} as Record<Joint, number>;
    let found = 0;
    for (const j of JOINTS) {
      index[j] = -1;
      for (const n of k.names[j] ?? []) {
        const i = at.get(plainName(n));
        if (i === undefined) continue;
        index[j] = i;
        found++;
        break;
      }
    }
    const missing = NEEDED.filter((j) => index[j] < 0);
    if (!best || found > best.found) best = { kind: k.name, index, missing, found };
  }
  if (!best || best.missing.length) throw new Error(`This doesn't look like a human skeleton we know. Missing: ${best?.missing.join(', ')}. Bones in the file: ${names.slice(0, 40).join(', ')}`);
  return best;
}
