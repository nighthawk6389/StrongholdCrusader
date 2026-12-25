#!/usr/bin/env node
// Turns downloaded motion files into the game's own. What it can do: node tools/animation/run.mjs help
// How to add clips of your own: docs/ANIMATION.md
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const raw = process.env.MOTION_SRC ? resolve(process.env.MOTION_SRC) : join(root, 'motion-src');
const ours = join(root, 'src/render/detail/people.motion.bin');
const game = process.env.MOTION_OUT ? resolve(process.env.MOTION_OUT) : ours;
const load = (path) => {
  try {
    const b = readFileSync(path);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};
const save = (path, data) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, new Uint8Array(data));
};
const at = (path) => (isAbsolute(path) ? path : join(raw, path));

const { module } = await runnerImport(join(root, 'tools/animation/cli.ts'), { root, configFile: false, logLevel: 'error' });
const [command, ...rest] = process.argv.slice(2);
// Files named on the command line are relative to where you are, not to the raw folder.
const argv = [...(command ? [command] : []), ...(command === 'list' ? rest.map((p) => resolve(p)) : rest)];
try {
  await module.main(argv, {
    read: (p) => load(at(p)),
    write: (p, d) => save(at(p), d),
    list: (p) => {
      try {
        return readdirSync(at(p));
      } catch {
        return [];
      }
    },
    download: async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} for ${url}`);
      return r.arrayBuffer();
    },
    log: (line) => console.log(line),
    // Writing somewhere else for the first time: start from the game's file.
    game: { read: () => load(game) ?? load(ours), write: (d) => save(game, d) },
  });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
