import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claimSlot, clearCheckpoint, clearGame, newInstanceId, ownsSlot, readCheckpoint, readGame, readMeta, writeCheckpoint, writeGame, type StageBegin, type StoredGame } from '../src/game/saveSlot';
import { missionSetup } from '../src/game/missionProgress';
import { loadSim, saveSim } from '../src/sim/save';
import { createScenario } from '../src/sim/scenario';

/** A minimal in-memory localStorage. */
function fakeStorage(room = Infinity): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => {
      const used = [...m].reduce((a, [key, x]) => a + (key === k ? 0 : x.length), 0);
      if (used + v.length > room) throw new Error('QuotaExceededError');
      m.set(k, String(v));
    },
  };
}

const game = (label: string): StoredGame => ({
  meta: { mode: 'sandbox', difficulty: 'normal', seed: 1, label, savedAt: Date.now() },
  save: {} as StoredGame['save'],
  view: { x: 0, z: 0, yaw: 0, dist: 30, speed: 1 },
});

describe('save slot ownership', () => {
  const g = globalThis as { localStorage?: Storage };
  let before: Storage | undefined;
  beforeEach(() => {
    before = g.localStorage;
    g.localStorage = fakeStorage();
  });
  afterEach(() => {
    g.localStorage = before;
  });

  it('only the copy of the game played last may write; touching an old copy takes the slot back', () => {
    const oldTab = newInstanceId();
    const newTab = newInstanceId();
    expect(oldTab).not.toBe(newTab);
    // Nobody has claimed it yet (an older version's save): anyone may write.
    expect(ownsSlot(oldTab)).toBe(true);
    claimSlot(oldTab);
    writeGame(game('first'));
    // A new game starts in another tab and takes over.
    claimSlot(newTab);
    writeGame(game('second'));
    expect(ownsSlot(oldTab)).toBe(false);
    expect(ownsSlot(newTab)).toBe(true);
    // The player goes back to the old tab and plays it: now that one is saved.
    claimSlot(oldTab);
    expect(ownsSlot(newTab)).toBe(false);
    expect(readMeta()?.label).toBe('second');
  });

  it('clearing the slot keeps the owner, so an old tab cannot sneak its game in afterwards', () => {
    const oldTab = newInstanceId();
    const current = newInstanceId();
    claimSlot(current);
    writeGame(game('current'));
    clearGame();
    expect(readMeta()).toBeNull();
    expect(ownsSlot(oldTab)).toBe(false);
  });
});

describe('mission checkpoints', () => {
  const g = globalThis as { localStorage?: Storage };
  let before: Storage | undefined;
  beforeEach(() => {
    before = g.localStorage;
    g.localStorage = fakeStorage();
  });
  afterEach(() => {
    g.localStorage = before;
  });

  const setup = missionSetup('blackout', 'normal');
  const begin: StageBegin = { type: 'mission', stage: 1, view: 'command', units: [], groups: [], x: 1, z: 2 };
  const at = (label: string): StoredGame => ({ ...game(label), meta: { ...game(label).meta, mode: 'mission', seed: setup.seed, mission: 'blackout' }, begin });

  it('belong to one mission at one difficulty, and outlive the game they came from', () => {
    expect(readCheckpoint(setup)).toBeNull();
    writeCheckpoint(at('stage two'));
    expect(readCheckpoint(setup)?.begin.stage).toBe(1);
    expect(readCheckpoint(missionSetup('blackout', 'hard'))).toBeNull();
    expect(readCheckpoint(missionSetup('storm', 'normal'))).toBeNull();
    // Lost: the game is over and gone, the checkpoint isn't.
    writeGame(at('later on'));
    clearGame();
    expect(readCheckpoint(setup)?.meta.label).toBe('stage two');
    clearCheckpoint();
    expect(readCheckpoint(setup)).toBeNull();
  });

  it('put back in the slot, they remember how the stage begins', () => {
    writeCheckpoint(at('stage two'));
    writeGame(readCheckpoint(setup)!);
    expect(readGame()?.begin).toEqual(begin);
    // An ordinary save has nothing to begin.
    writeGame({ ...at('later on'), begin: undefined });
    expect(readGame()?.begin).toBeUndefined();
  });

  it('make way when there is no room for both', () => {
    g.localStorage = fakeStorage(1500);
    const big = (n: number): StoredGame => ({ ...at('x'), save: 'y'.repeat(n) as unknown as StoredGame['save'] });
    expect(writeCheckpoint(big(700))).toBe(true);
    expect(writeGame(big(900))).toBe(true);
    expect(readGame()).not.toBeNull();
    expect(readCheckpoint(setup)).toBeNull();
    // And one too big to keep just isn't kept.
    expect(writeCheckpoint(big(5000))).toBe(false);
    expect(readGame()).not.toBeNull();
  });

  it('a mission taken back to the start of a stage plays on exactly as it did', () => {
    const { sim } = createScenario('mission', 1, 'normal', { mission: 'blackout' });
    const until = (n: number): void => {
      for (let t = 0; t < n; t++) sim.step();
    };
    until(20);
    sim.damageStructure(sim.structures.find((s) => s.owner === 2 && s.kind === 'generator')!, 1e9);
    while (sim.mission!.stage < 1) sim.step();
    const save = JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'normal', { mission: 'blackout' })));
    until(200);
    const again = loadSim(save).sim;
    expect(again.mission!.stage).toBe(1);
    for (let t = 0; t < 200; t++) again.step();
    expect(again.hash()).toBe(sim.hash());
  });
});
