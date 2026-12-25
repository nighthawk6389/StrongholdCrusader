import { build, standIn, type Built } from './build';
import { Source } from './load';
import { packClips, unpack, type Made } from './pack';
import { RECIPES, SOURCES, type Recipe } from './recipes';

/** Files and the network, so that this part doesn't depend on what runs it. Paths are relative to the raw folder, or absolute. */
export interface Io {
  /** Null if there's no such file. */
  read(path: string): ArrayBuffer | null;
  write(path: string, data: ArrayBuffer): void;
  list(folder: string): string[];
  download(url: string): Promise<ArrayBuffer>;
  log(line: string): void;
  /** The game's motion file. */
  game: { read(): ArrayBuffer | null; write(data: ArrayBuffer): void };
}

const HELP = `node tools/animation/run.mjs <command>
  build [clip...]   Make the game's motion file (or only renew the clips named) from what's in motion-src/.
                    Clips whose raw file isn't there stay as they are.
  fetch             Download the open recordings the recipes use into motion-src/ (about 20 MB).
  list <file...>    Show what's in a .fbx, .bvh, .gltf or .glb, and whether its skeleton is understood.
  clips             Show every clip the game plays and where it comes from.`;

const OWN = 'mixamo';
const OWN_TYPES = /\.(fbx|bvh|glb)$/i;

/** The person's own file for a clip, with its settings, if there is one. */
function own(io: Io, name: string): { file: string; extra: Partial<Recipe> } | null {
  const file = io.list(OWN).find((f) => OWN_TYPES.test(f) && f.replace(OWN_TYPES, '').toLowerCase() === name.toLowerCase());
  if (!file) return null;
  const json = io.read(`${OWN}/${name}.json`);
  return { file: `${OWN}/${file}`, extra: json ? (JSON.parse(new TextDecoder().decode(json)) as Partial<Recipe>) : {} };
}

async function open(io: Io, path: string): Promise<Source | null> {
  const data = io.read(path);
  if (!data) return null;
  if (!/\.gltf$/i.test(path)) return Source.open(path, data);
  const bin = io.read(path.replace(/\.gltf$/i, '.bin'));
  if (!bin) throw new Error(`${path} needs its .bin next to it`);
  return Source.open(path, data, bin);
}

async function make(io: Io, only: string[]): Promise<void> {
  const unknown = only.filter((n) => !RECIPES.some((r) => r.name === n));
  if (unknown.length) throw new Error(`No clip called ${unknown.join(', ')}. There are: ${RECIPES.map((r) => r.name).join(', ')}`);
  for (const f of io.list(OWN)) {
    if (OWN_TYPES.test(f) && !RECIPES.some((r) => r.name.toLowerCase() === f.replace(OWN_TYPES, '').toLowerCase())) io.log(`! ${OWN}/${f} isn't named after a clip the game plays; see "clips" for the names`);
  }
  const old = io.game.read();
  const before = old ? unpack(old) : new Map<string, Made>();
  const opened = new Map<string, Source | null>();
  const done = new Map<string, Made['motion']>();
  const out: Made[] = [];
  const kept: string[] = [];
  for (const r of RECIPES) {
    const mine = own(io, r.name);
    const [kind, id] = r.from.split(':') as [keyof typeof SOURCES, string];
    const path = mine ? mine.file : SOURCES[kind].file(id);
    let src: Source | null = null;
    if (!only.length || only.includes(r.name)) {
      if (!opened.has(path)) opened.set(path, await open(io, path));
      src = opened.get(path)!;
    }
    let made: Made;
    if (src) {
      let b: Built;
      try {
        b = build(src, mine ? standIn(r, mine.extra) : r, !mine && kind === 'ual' ? id : undefined, done);
      } catch (e) {
        throw new Error(`${r.name} (${path}): ${(e as Error).message}`);
      }
      io.log(`${r.name.padEnd(11)} ${(mine ? path : r.from).padEnd(24)} ${b.note}`);
      made = b;
    } else {
      const c = before.get(r.name);
      if (!c) throw new Error(`${r.name}: ${path} isn't there, and the game has no older version of this clip. Run "fetch" first.`);
      kept.push(r.name);
      made = c;
    }
    done.set(r.name, made.motion);
    out.push(made);
  }
  if (kept.length) io.log(`Kept as they were: ${kept.join(', ')}`);
  const file = packClips(out);
  io.game.write(file);
  io.log(`${out.length} clips, ${(file.byteLength / 1024).toFixed(0)} KB`);
}

async function fetchOpen(io: Io): Promise<void> {
  const want = new Map<string, string>();
  for (const r of RECIPES) {
    const [kind, id] = r.from.split(':') as [keyof typeof SOURCES, string];
    want.set(SOURCES[kind].file(id), SOURCES[kind].url(id));
    if (kind === 'ual') want.set(SOURCES.ual.file(id, 'bin'), SOURCES.ual.url(id, 'bin'));
  }
  for (const [file, url] of want) {
    if (io.read(file)) continue;
    io.log(`${file} <- ${url}`);
    io.write(file, await io.download(url));
  }
}

export async function main(argv: string[], io: Io): Promise<void> {
  const [command = 'build', ...rest] = argv;
  if (command === 'build') await make(io, rest);
  else if (command === 'fetch') await fetchOpen(io);
  else if (command === 'clips') for (const r of RECIPES) io.log(`${r.name.padEnd(11)} ${(own(io, r.name)?.file ?? r.from).padEnd(26)} ${r.use}`);
  else if (command === 'list' && rest.length) {
    for (const p of rest) {
      const s = await open(io, p);
      io.log(s ? `${p}: skeleton "${s.kind}"; ${s.clips.map((c) => `${c.name} (${c.sec.toFixed(2)} s)`).join(', ')}` : `${p}: not found`);
    }
  } else io.log(HELP);
}
