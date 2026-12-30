import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetTips, TIP_SEC, TIPS, Tips, type TipFacts } from '../src/game/tips';
import { TUTORIAL_STEPS, Tutorial, type TutorialContext } from '../src/game/tutorial';
import { buildOf, IDLE_COLOR, JOB_COLORS, LOOKS, lookOf, shirtOf } from '../src/render/looks';
import { TICK_RATE } from '../src/sim/clock';
import { createScenario, PLAYER } from '../src/sim/scenario';
import { UnitKind } from '../src/sim/unitTypes';
import { frontDoor, pageOf, PAGES } from '../src/ui/menuPages';

const facts = (f: Partial<TipFacts> = {}): TipFacts => ({
  mode: 'skirmish',
  view: 'rts',
  played: 10,
  phase: 'day',
  builds: true,
  idle: 0,
  workplaces: 5,
  foodSeconds: 9999,
  morale: 60,
  funds: 300,
  walls: 20,
  manned: 4,
  floodlights: 2,
  generatorOk: true,
  selected: 0,
  kinds: new Set(),
  building: null,
  playing: null,
  followers: 0,
  watched: false,
  attacked: false,
  theirGate: false,
  myGateOpen: false,
  myPowerOut: false,
  calls: 0,
  enemiesNear: false,
  country: false,
  houses: false,
  flash: 0,
  frag: 0,
  heard: false,
  inGrass: false,
  aloft: false,
  ...f,
});

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});

describe('the front page', () => {
  it('has one button that takes you where you most likely want to go', () => {
    expect(frontDoor({ saved: false, campaign: false, played: false })).toBe('training');
    expect(frontDoor({ saved: false, campaign: false, played: true })).toBe('begin');
    expect(frontDoor({ saved: false, campaign: true, played: true })).toBe('campaign');
    expect(frontDoor({ saved: true, campaign: true, played: true })).toBe('continue');
  });

  it('gives every page its own address, and anything else is the front page', () => {
    for (const p of Object.keys(PAGES)) expect(pageOf(`#${p}`)).toBe(p);
    for (const h of ['', '#', '#nowhere', '#toString']) expect(pageOf(h)).toBeNull();
  });
});

describe('tips', () => {
  const wait = (t: Tips, f: TipFacts, sec: number): string | null => {
    for (let s = 0; s < sec && !t.current; s += 0.2) t.update(f, 0.2);
    return t.current?.id ?? null;
  };

  it('come one at a time, when they help, and never twice', () => {
    const t = new Tips();
    const f = facts({ idle: 8, workplaces: 0, selected: 3 });
    t.update(f, 0.2);
    expect(t.current).toBeNull(); // not in the first seconds
    expect(wait(t, f, 6)).toBe('orders');
    for (let s = 0; s <= TIP_SEC; s += 0.2) t.update(f, 0.2);
    expect(t.current).toBeNull(); // it goes by itself, and it stays quiet for a while
    t.update(f, 1);
    expect(t.current).toBeNull();
    expect(wait(t, f, 20)).toBe('work');
    t.dismiss();
    expect(new Tips()).toBeTruthy();
    expect(wait(new Tips(), f, 40)).toBeNull(); // and the next game knows which you've had
  });

  it('say nothing to someone who already does it, and all come back when asked', () => {
    const t = new Tips();
    const busy = facts({ walls: 20, manned: 6, workplaces: 6 });
    expect(wait(t, busy, 60)).toBeNull();
    // (The walls fall empty later: they know how it works.)
    expect(wait(t, facts({ walls: 20, manned: 0 }), 20)).toBeNull();
    forgetTips();
    expect(wait(t, facts({ walls: 20, manned: 0 }), 20)).toBe('man');
  });

  it('leave the training to its own card and missions to their briefing', () => {
    const f = { idle: 8, workplaces: 0 };
    expect(wait(new Tips(), facts({ ...f, mode: 'tutorial' }), 30)).toBeNull();
    expect(wait(new Tips(), facts({ ...f, mode: 'mission' }), 30)).toBeNull();
    expect(wait(new Tips(), facts({ ...f, mode: 'mission', attacked: true }), 30)).toBe('attacked');
  });

  it('go when you step into a soldier, and fit on the card', () => {
    const t = new Tips();
    expect(wait(t, facts({ selected: 1 }), 10)).toBe('orders');
    expect(t.update(facts({ view: 'control', playing: UnitKind.Rifleman }), 0.2)).toBe(true);
    expect(t.current).toBeNull();
    expect(new Set(TIPS.map((x) => x.id)).size).toBe(TIPS.length);
    for (const x of TIPS) for (const text of [x.desktop, x.touch ?? '']) expect(text.length).toBeLessThan(170);
    // Nobody on a phone is told to press a key or click.
    for (const x of TIPS) expect(x.touch ?? x.desktop, x.id).not.toMatch(/click|press |right button|\bEsc\b/i);
  });
});

describe('training', () => {
  const ctx = (): TutorialContext => ({
    sim: createScenario('tutorial').sim,
    player: PLAYER,
    cameraMoved: true,
    selectedSoldiers: 3,
    controlling: false,
    moraleOpen: false,
    recruited: 0,
    moved: true,
  });

  it('puts you in a soldier with something to shoot before it says a word about building', () => {
    const at = (id: string): number => TUTORIAL_STEPS.findIndex((s) => s.id === id);
    expect(at('control')).toBeLessThan(5);
    expect(at('shoot')).toBe(at('control') + 1);
    expect(at('back')).toBeLessThan(at('lumber'));

    const c = ctx();
    const t = new Tutorial();
    const next = (): string | undefined => {
      for (let k = 0; k < 40; k++) t.update(c, 0.2);
      return t.step?.id;
    };
    expect(next()).toBe('control'); // (looked around, picked soldiers and sent them somewhere)
    c.controlling = true;
    expect(next()).toBe('shoot');
    expect(next()).toBe('shoot'); // until they blow up
    for (const s of c.sim.structures.filter((x) => x.kind === 'drums')) c.sim.damageStructure(s, s.hp + 1);
    c.sim.step();
    expect(next()).toBe('back');
    c.controlling = false;
    expect(next()).toBe('lumber');
  });
});

describe('people of the garrison', () => {
  it('each look their own way, and keep it', () => {
    const some = Array.from({ length: 24 }, (_, i) => i + 10);
    expect(new Set(some.map(lookOf)).size).toBe(LOOKS.length);
    expect(new Set(some.map((i) => shirtOf(i, null))).size).toBeGreaterThan(4);
    for (const i of some) {
      expect(buildOf(i)).toBeGreaterThan(0.88);
      expect(buildOf(i)).toBeLessThan(1);
      // Next to each other, never twins.
      expect([lookOf(i), shirtOf(i, null)]).not.toEqual([lookOf(i + 1), shirtOf(i + 1, null)]);
    }
    expect(shirtOf(12, 'quarry')).toBe(JOB_COLORS.quarry);
    expect(some.map((i) => shirtOf(i, 'depot'))).toContain(IDLE_COLOR);
  });

  it("don't stand about in one heap", () => {
    let heaps = 0;
    let far = 0;
    for (const seed of [1337, 1, 2, 3]) {
      const { sim } = createScenario('skirmish', seed, 'easy');
      const u = sim.units;
      const idle = (): number[] => Array.from({ length: u.count }, (_, i) => i).filter((i) => u.alive[i] && u.owner[i] === PLAYER && u.kind[i] === UnitKind.Civilian);
      const crowded = (): number => {
        const ids = idle();
        return ids.filter((i) => ids.filter((j) => j !== i && Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j]) < 0.55).length >= 2).length;
      };
      expect(idle().length).toBe(8);
      expect(crowded()).toBe(0);
      const hub = sim.structures.find((s) => s.owner === PLAYER && s.kind === 'hub')!;
      for (let k = 0; k < 90; k++) {
        for (let t = 0; t < TICK_RATE; t++) sim.step();
        sim.drainEvents();
        heaps += crowded();
        for (const i of idle()) if (Math.hypot(u.x[i] - hub.doorX, u.z[i] - hub.doorZ) > 18) far++;
      }
    }
    expect(heaps / 4).toBeLessThan(20);
    expect(far).toBe(0);
  });
});
