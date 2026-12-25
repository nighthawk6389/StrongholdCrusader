import { moveSet, type MoveSet } from './animator';
import { readClips } from './motion';
import motionUrl from './people.motion.bin?url';

let loading: Promise<MoveSet | null> | null = null;

async function load(): Promise<MoveSet> {
  const r = await fetch(motionUrl);
  if (!r.ok) throw new Error(`${r.status} for ${motionUrl}`);
  return moveSet(readClips(await r.arrayBuffer()));
}

/** The recorded movement for people, fetched the first time it's asked for. Null if it can't be had; asking again tries again. */
export function loadMoves(): Promise<MoveSet | null> {
  loading ??= load().catch((e: unknown) => {
    console.warn('No recorded movement:', e);
    loading = null;
    return null;
  });
  return loading;
}
