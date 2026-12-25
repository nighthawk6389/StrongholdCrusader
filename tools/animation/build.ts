import { BODY, type ClipInfo, type Motion } from '../../src/render/detail/motion';
import { anchor, asFall, calm, contacts, feetFromHips, findCycle, giveWay, hipsAt, hunch, lieLeg, liftClear, limbsClear, lowCrawl, makeLoop, plantFeet, resample, reversed, roll, worstJump } from './clean';
import type { Source } from './load';
import type { Recipe } from './recipes';
import { measureGround, retarget, type Ground } from './retarget';

/** Frames per second the work is done at; the file gets fewer. */
const WORK = 60;

const grounds = new WeakMap<Source, Map<string, Ground>>();

function groundOf(src: Source, clip: string | undefined): Ground {
  let m = grounds.get(src);
  if (!m) grounds.set(src, (m = new Map()));
  let g = m.get(clip ?? '');
  // (CMU files start with an artificial arms-out frame, which measureGround skips.)
  if (!g) m.set(clip ?? '', (g = measureGround(src.read({ clip, fps: 30 }))));
  return g;
}

/**
 * The recipe for someone's own file (Mixamo or other) standing in for one of ours: what the clip is for stays,
 * what was particular to our take goes. `extra`: settings of their own, from a .json next to the file.
 */
export function standIn(r: Recipe, extra: Partial<Recipe> = {}): Recipe {
  const { name, kind, use, low, start, end } = r;
  // Falls start where he stands and may end anywhere; everything else stays on the spot or travels.
  const facing = r.facing === 'travel' ? 'travel' : kind === 'loop' ? 'mean' : r.fall || low ? 'start' : r.facing;
  return { name, kind, use, facing, from: '', ...(r.feet ? { feet: true } : {}), ...(low ? { low } : {}), ...(start ? { start } : {}), ...(end ? { end } : {}), oneStride: r.facing === 'travel', ...extra };
}

export interface Built {
  info: Omit<ClipInfo, 'frames' | 'fps'>;
  motion: Motion;
  /** For the log. */
  note: string;
}

/** The first whole stride: from the left foot coming down until it does so again. Null if there's just the one. */
function stride(m: Motion): { from: number; to: number } | null {
  const sec = m.frames / m.fps;
  const speed = Math.hypot(m.hips[(m.frames - 1) * 3] - m.hips[0], m.hips[(m.frames - 1) * 3 + 2] - m.hips[2]) / sec;
  if (speed < 0.25) throw new Error('He walks on the spot. Export it so that he travels (Mixamo: leave "In Place" off).');
  const still = { ...m, hips: m.hips.slice() };
  for (let f = 0; f < m.frames; f++) still.hips[f * 3 + 2] -= (speed * f) / m.fps;
  const at = contacts(still, true, speed, false).steps.map((s) => s.from).filter((f) => f > 0);
  if (at.length < 2 || at[1] - at[0] < 0.3 * m.fps) return null;
  // Only one left step seen from its beginning, or a file that is one cycle already: use all of it.
  return (at[1] - at[0]) / m.frames > 0.85 ? null : { from: at[0], to: at[1] };
}

/** Follow one recipe. `clip` names the clip inside the file, if it holds several. */
export function build(src: Source, r: Recipe, clip?: string, done: ReadonlyMap<string, Motion> = new Map()): Built {
  const loop = r.kind === 'loop';
  const take = src.read({ clip, from: r.span?.[0], to: r.span?.[1], fps: WORK });
  let m = retarget(take, { facing: r.facing, yaw: r.yaw, nod: r.nod, mirror: r.mirror, ground: groundOf(src, clip) });
  const notes: string[] = [];
  m = calm(m, src.kind === 'cmu' ? 2 : 0, false);
  if (r.reverse) m = reversed(m);
  if (r.fall) m = asFall(m, r.fall);
  if (r.limp !== undefined) giveWay(m, r.limp);
  let speed = 0;
  let strikes: [number, number] | undefined;
  if (loop) {
    const c = r.cycle ? findCycle(m, ...r.cycle) : { ...((r.oneStride && stride(m)) || { from: 0, to: m.frames - 1 }), miss: 0 };
    const cut = makeLoop(m, c.from, c.to);
    m = cut.motion;
    speed = cut.speed > 0.25 ? cut.speed : 0;
    notes.push(`cycle ${(c.from / WORK).toFixed(2)}+${((c.to - c.from) / WORK).toFixed(2)}s seam ${(c.miss * 100).toFixed(1)}cm speed ${speed.toFixed(2)}`);
  } else if (r.start || r.end) {
    const at = (f: number, a: NonNullable<Recipe['start']>): [number, number] => {
      if (a[0] === 'h') return [a[1], a[2]];
      const o = feetFromHips(m, f);
      return [a[1] - o[0], a[2] - o[1]];
    };
    anchor(m, r.start ? at(0, r.start) : null, r.end ? at(m.frames - 1, r.end) : null, r.ease);
  }
  if (r.lowCrawl) {
    speed = lowCrawl(m, done.get(r.lowCrawl)!);
    notes.push(`low crawl at ${speed.toFixed(2)}`);
  }
  if (r.legsFlat) for (let f = 0; f < m.frames; f++) for (const left of [true, false]) lieLeg(m, f, left, 0);
  if (r.low) liftClear(m, loop);
  if (r.feet) {
    const o = typeof r.feet === 'object' ? r.feet : {};
    const steps = plantFeet(m, speed, loop, o);
    if (speed && steps.left.length && steps.right.length) {
      // Loops start as the left foot comes down.
      const by = steps.left[0].from % m.frames;
      strikes = [0, (((steps.right[0].from - by) % m.frames) + m.frames) % m.frames / m.frames];
      m = roll(m, by);
      notes.push(`steps L${steps.left.length} R${steps.right.length} right at ${strikes[1].toFixed(2)}`);
    }
  }
  if (r.hunch) hunch(m, ...r.hunch);
  if (loop && !speed && r.start?.[0] === 'f') {
    let x = 0;
    let z = 0;
    for (let f = 0; f < m.frames; f++) {
      const o = feetFromHips(m, f);
      const h = hipsAt(m, f);
      x += (h.x + o[0]) / m.frames;
      z += (h.z + o[1]) / m.frames;
    }
    for (let f = 0; f < m.frames; f++) {
      m.hips[f * 3] += r.start[1] - x;
      m.hips[f * 3 + 2] += r.start[2] - z;
    }
  }
  if (r.low) limbsClear(m);
  m = resample(m, r.fps ?? 30, loop, r.rate ?? 1);
  if (m.rot.length !== m.frames * BODY * 4 || !m.rot.every(Number.isFinite)) throw new Error(`${r.name}: broken numbers`);
  notes.push(`${m.frames} frames, largest step ${(worstJump(m, loop) * 100).toFixed(1)}cm`);
  return { info: { name: r.name, loop, speed: speed * (r.rate ?? 1), ...(strikes ? { strikes } : {}) }, motion: m, note: notes.join(', ') };
}
