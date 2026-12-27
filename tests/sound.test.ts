import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Conductor, type Scene } from '../src/audio/score';
import { divide } from '../src/audio/guns';
import { CLIPS, leadIn, type Clip } from '../src/audio/library';
import { FROM_AFAR, RECORDED } from '../src/audio/recorded';
import credits from '../src/audio/credits.json';

const dir = 'src/audio/';
const kb = (folder: string): number => readdirSync(dir + folder).reduce((n, f) => n + statSync(dir + folder + f).size, 0) / 1024;

describe('recorded sounds', () => {
  it('has a file for every take, a level for every file, and nothing left over', () => {
    const want = (Object.keys(CLIPS) as Clip[]).flatMap((c) => CLIPS[c].gain.map((_, k) => `${c}${CLIPS[c].loop ? '' : k + 1}.mp3`));
    expect(readdirSync(dir + 'rec').sort()).toEqual(want.sort());
    for (const c of Object.values(CLIPS)) for (const g of c.gain) expect(g).toBeGreaterThan(0.02), expect(g).toBeLessThan(3);
  });

  it('only asks for recordings there are', () => {
    for (const layers of [...Object.values(RECORDED), ...Object.values(FROM_AFAR)]) for (const l of layers) expect(CLIPS[l.clip], l.clip).toBeDefined();
  });

  it('stays small', () => {
    expect(kb('rec/')).toBeLessThan(1300);
    expect(kb('music/')).toBeLessThan(12_000);
    for (const f of readdirSync(dir + 'music/')) expect(statSync(dir + 'music/' + f).size / 1024, f).toBeLessThan(2500);
  });

  it('credits every recording that went into it, and every piece of music', () => {
    const cut = readFileSync('tools/sound/cut.py', 'utf8');
    const used = new Set([...cut.matchAll(/(?:shot|piece|loop|raw)\((\d{4,6})/g)].map((m) => Number(m[1])));
    expect(used.size).toBeGreaterThan(30);
    expect(credits.recordings.list.map((r) => r.id).sort((a, b) => a - b)).toEqual([...used].sort((a, b) => a - b));
    for (const r of credits.recordings.list) expect(r.by && r.title && r.url).toBeTruthy();
    for (const m of credits.music.list) expect(existsSync(`${dir}music/${m.file}.mp3`), m.file).toBe(true);
    expect(credits.music.list.length).toBe(readdirSync(dir + 'music').length);
  });
});

describe('a recorded gun', () => {
  it('comes apart into bang and echo that make the whole shot again', () => {
    const rate = 1000;
    const d = Float32Array.from({ length: 800 }, (_, i) => Math.sin(i * 0.7) * Math.exp(-i / 200));
    const { body, echo } = divide(d, 0.02, rate, 0.5, [0.05, 0.2]);
    expect(body.length).toBe(200);
    expect(echo[0]).toBe(0);
    for (let i = 0; i < echo.length; i++) expect((body[i] ?? 0) + echo[i]).toBeCloseTo(d[i + 20] * 0.5, 5);
  });

  it('starts at the bang, not at the silence in front of it', () => {
    const d = new Float32Array(4410);
    d.fill(0.5, 1323);
    expect(leadIn(d, 44100)).toBeCloseTo(0.029, 3);
    expect(leadIn(new Float32Array(4410), 44100)).toBe(0);
  });
});

describe('the music', () => {
  const day: Scene = { place: 'field', daylight: 1, heat: 0, mission: false, paused: false, over: false };
  /** Let time pass; what was played (null = faded out). */
  const run = (c: Conductor, sec: number, s: Scene): (string | null)[] => {
    const out: (string | null)[] = [];
    for (let t = 0; t < sec; t += 0.1) {
      const cue = c.step(0.1, s);
      if (cue) out.push(cue.play);
    }
    return out;
  };

  it('begins soon, and leaves a long quiet after a piece', () => {
    const c = new Conductor(() => 0.5);
    expect(run(c, 10, day)).toEqual(['day']);
    c.ended();
    expect(run(c, 60, day)).toEqual([]);
    expect(run(c, 30, day)).toEqual(['day']);
  });

  it('goes straight into battle music, keeps it up through lulls, and calms down again', () => {
    const c = new Conductor(() => 0);
    run(c, 10, day);
    expect(run(c, 2, { ...day, heat: 0.6 })).toEqual([null, 'battle1']);
    expect(run(c, 10, { ...day, heat: 0.05 })).toEqual([]);
    c.ended();
    expect(run(c, 1, { ...day, heat: 0.3 })).toEqual(['battle2']);
    expect(run(c, 30, day)).toEqual([null, 'day']);
  });

  it('is not set off by a few shots', () => {
    const c = new Conductor();
    run(c, 10, day);
    expect(run(c, 30, { ...day, heat: 0.3 })).toEqual([]);
  });

  it('knows night from day without wavering at dusk, and keeps its own piece for missions and the menu', () => {
    const c = new Conductor();
    run(c, 5, day);
    expect(run(c, 10, { ...day, daylight: 0.45 })).toEqual([]);
    expect(run(c, 10, { ...day, daylight: 0.3 })).toEqual([null, 'night']);
    expect(run(c, 10, { ...day, daylight: 0.45 })).toEqual([]);
    expect(run(new Conductor(), 5, { ...day, mission: true })).toEqual(['sneak']);
    expect(run(new Conductor(), 1, { ...day, place: 'menu' })).toEqual(['menu']);
  });

  it('drops the battle music once it is won or lost', () => {
    const c = new Conductor();
    run(c, 5, { ...day, heat: 1 });
    expect(c.playing).toBe('battle1');
    expect(run(c, 1, { ...day, heat: 1, over: true })).toEqual([null]);
  });
});
