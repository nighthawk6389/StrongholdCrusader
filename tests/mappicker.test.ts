import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_PICK, keepPick, lastPick } from '../src/game/lastPick';
import { setupFromParams, setupQuery } from '../src/game/setup';
import { pictureOf } from '../src/render/mapPreview';
import { SIZE_TILES } from '../src/sim/country';
import { groundFor, layGround } from '../src/sim/maps';
import { createScenario } from '../src/sim/scenario';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
});

describe('choosing the ground', () => {
  it('remembers the last skirmish, and puts nonsense right', () => {
    expect(lastPick()).toEqual(FIRST_PICK);
    const pick = { opponent: 'varga', map: 'canyons', size: 'huge', difficulty: 'hard' } as const;
    keepPick(pick);
    expect(lastPick()).toEqual(pick);
    store.set('siege-skirmish', JSON.stringify({ opponent: 'nobody', map: 'atlantis', size: 'tiny', difficulty: 9 }));
    expect(lastPick()).toEqual(FIRST_PICK);
    store.set('siege-skirmish', '{oops');
    expect(lastPick()).toEqual(FIRST_PICK);
  });

  it('shows the very layout you then fight on', () => {
    const picture = pictureOf({ key: 'valley', seed: 77, size: 'large' });
    const { sim, playerBase, enemyBase } = createScenario('skirmish', 77, 'normal', { map: 'valley', size: 'large' });
    expect([picture.width, picture.height]).toEqual([SIZE_TILES.large, SIZE_TILES.large]);
    expect(picture.bases).toEqual([playerBase, enemyBase]);
    expect(picture.pixels.length).toBe(sim.map.width * sim.map.height * 4);
    expect(layGround('valley', 77, 'large').map.tiles).toEqual(groundFor('valley', 77, 'large').map.tiles);
  });

  it('plays Hold the Line and Sandbox on the big maps, and on their own desert otherwise', () => {
    for (const mode of ['hold', 'sandbox'] as const) {
      const big = createScenario(mode, 5, 'normal', { map: 'quarry', size: 'huge' });
      expect(big.sim.map.width).toBe(SIZE_TILES.huge);
      expect(big.sim.map.relief).toBe(true);
      expect(big.enemyBase.x).toBeGreaterThan(big.playerBase.x + 60);
      const own = createScenario(mode, 5, 'normal', { map: 'basin' });
      expect(own.sim.map.relief).toBe(false);
      expect(own.playerBase).toEqual(groundFor('open', 5, 'large').bases[0]);
      const setup = { mode, difficulty: 'normal', seed: 5, opponent: 'sarge', map: 'quarry', size: 'huge', trail: null } as const;
      expect(setupFromParams(new URLSearchParams(setupQuery(setup)))).toEqual(setup);
    }
  });

  it('knows which roofs have a way up', () => {
    const { map } = groundFor('oldtown', 5, 'large');
    const roofs = map.props.filter((p) => p.kind.startsWith('house')).map((p) => map.idx(Math.floor(p.x), Math.floor(p.z)));
    expect(roofs.some((i) => map.climbable(i))).toBe(true);
    expect(map.climbable(map.idx(Math.floor(map.width * 0.18), 5))).toBe(false);
  });
});
