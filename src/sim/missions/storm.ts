import { phaseStartSec, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import type { Structure, StructureKind } from '../structures';
import { doorPosts, gatePosts, towerPosts } from '../stations';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';
import type { Mission } from './mission';

const base = { x: 36, z: 75 };
const foe = { x: 88, z: 60 };
/** Where the helicopter waits. */
const PICKUP = { x: 74, z: 26 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
const R = 9;

/** The drain: where you climb in, and where it comes out, in a lane between their west wall and the backs of the buildings. */
export const DRAIN = { x: 62, z: 77 };
const LANE = { x: 80, z: 64 };
/** Their lookout's tower, out in front of the wall. */
export const LOOKOUT = { x: 72, z: 67 };
/** For the map: from rock to rock to the drain, then up the lane to the radar; and the way out, wide of their lookout. */
export const WAY: readonly (readonly { x: number; z: number }[])[] = [
  [{ x: 37, z: 75.3 }, { x: 44, z: 75 }, { x: 53.6, z: 76.8 }, { x: 61, z: 77.3 }],
  [{ x: 81.5, z: 64 }, { x: 81.5, z: 57.5 }],
  [{ x: 60, z: 75 }, { x: 59, z: 62 }, { x: 62, z: 46 }, { x: 72.5, z: 29 }],
];

/** The wind: seconds of clear air, then seconds of flying sand, over and over. */
const WIND = { easy: [13, 26], normal: [16, 23], hard: [21, 18] } as const;
const RAMP = 2.5;
/** Seconds after the blast before search parties go out into the storm. */
const HEAD_START = { easy: 45, normal: 32, hard: 20 } as const;
/** How far short of you they look (1 = at home, 0 = right where you are). */
const CLOSER = { easy: 0.6, normal: 0.5, hard: 0.25 } as const;
/** How long the fuse on a charge burns. */
const FUSE = { easy: 26, normal: 21, hard: 17 } as const;
/** The one on the mortar burns longer, so there's time to see to the radar as well; then both go off together. */
const PIT_FUSE = 100;
/** What's left of sight and hearing when it blows. */
const HAZE = 0.26;
const HUSH = 0.4;

function blow(m: Mission, sim: Sim): void {
  // Once the radar is down the worst of it arrives, and stays.
  const full = m.stage === 4;
  const [LULL, GUST] = WIND[m.difficulty];
  const into = ((sim.tick * TICK_SEC + LULL - 7) % (LULL + GUST)) - LULL;
  const k = full ? Math.min(1, m.seconds(sim) / 5) : Math.max(0, Math.min(1, into / RAMP, (GUST - into) / RAMP));
  sim.haze = 1 - (1 - HAZE) * k;
  sim.awareness.hush = 1 - (1 - HUSH) * k;
  const gust = full || (into > 0 && into < GUST - RAMP);
  const left = Math.ceil(into < 0 ? -into : GUST - RAMP - into);
  m.note = full
    ? k < 0.95
      ? { text: 'Here comes the storm. Stay down a moment longer', good: false }
      : { text: 'The storm is on top of them. Go.', good: true }
    : gust
      ? { text: `The wind is up: move. ${left} s`, good: true }
      : { text: into < 0 ? `Clear air: stay behind something. Wind in ${left} s` : 'The wind is dropping: get down', good: false };
}

export const storm: MissionScript = {
  info: {
    key: 'storm',
    title: 'Eye of the Storm',
    brief: 'While that radar turns, no truck can move and nothing can fly. Cross the open sand when the wind blows, get in through the drain, and blow it up.',
    views: 'On foot, squad of three',
    bonus: ['Destroy the radar before the alarm goes up', 'Destroy their mortar pit as well', 'All three walk out'],
    seed: 8128,
  },
  stages: [
    {
      title: 'Get to the drain',
      text: 'A lookout in the tower sees this whole desert, except when the sand blows. Wait for the wind, then run for the drain. If it drops, get down behind a rock.',
      mark: 'Drain',
    },
    {
      title: 'Switch off the cameras',
      text: 'You’re in a lane behind their buildings. Stay low and nobody looks in. Go up to the breaker on the wall and throw it: that switches off every camera.',
      mark: 'Breaker',
    },
    {
      title: 'Blow up the radar',
      text: 'The radar is further up the lane, on the right. Stay on this side of it, out of sight of the yard. Get right up against it and plant a charge.',
      mark: 'Radar',
    },
    { title: 'Get out before it blows', text: 'The fuse is burning. Stay low and go back down the lane into the drain, all of you. Then get down behind the rock and wait for the bang.', mark: 'Drain' },
    { title: 'Walk out on the wind', text: 'They know now, but nobody can see ten steps in this. Go north to the helicopter, all of you, and stay well west of the station. Don’t stop to fight.' },
  ],
  base,
  foe,
  map: (seed) => ({
    width: 128,
    height: 128,
    seed,
    duneScale: 1.3,
    rockiness: 0.76,
    wildTrees: 6,
    clearings: [
      { ...base, r: 4 },
      { ...foe, r: 14 },
      { ...PICKUP, r: 5 },
    ],
    oases: [{ x: 30, z: 30, r: 3.5 }],
    extraOases: 1,
    oilPatches: 0,
    groves: [{ x: 60, z: 96, r: 4 }],
    // Something to lie behind every dozen steps.
    outcrops: [
      { x: 46.4, z: 73, r: 1.9 },
      { x: 51, z: 69, r: 1.6 },
      { x: 56, z: 75.4, r: 1.7 },
      { x: 56, z: 64, r: 1.8 },
      { x: 67, z: 77.8, r: 1.9 },
      { x: 64.6, z: 73.8, r: 2.4 },
      { x: 68, z: 63, r: 1.7 },
      { x: 67, z: 82, r: 1.9 },
      { x: 60, z: 69, r: 1.6 },
      { x: 66, z: 52, r: 1.8 },
      { x: 74, z: 44, r: 1.8 },
      { x: 80, z: 38, r: 1.7 },
      { x: 78, z: 82, r: 1.6 },
    ],
    tint: { hue: -0.01, sat: 0.08, light: -0.02 },
  }),
  sneaking: { 0: 'team', 1: 'team', 2: 'team', 3: 'team' },

  setUp(m, sim) {
    const E = foe;
    const s = new Site(sim, ENEMY, E);
    s.ring(R, ['east'], [1]);
    // Their buildings stand in a row with their backs to the west wall, the radar among them: that lane is the way in.
    // (No stairs in it, so nobody comes down there, and none of yours wanders up.)
    for (const [dx, dz] of [[1 - R, -5], [1 - R, 5], [-5, R - 1]]) sim.removeStructure(sim.structureAt(E.x + dx, E.z + dz)!);
    s.put('house', -4, -6);
    s.put('radar', -4, -4);
    s.put('house', -4, -1);
    s.put('house', -4, 1);
    s.put('barracks', -4, 3);
    s.put('house', -4, 6);
    s.put('generator', 4, -7);
    s.put('house', 3, -2);
    // The mortar is round the corner at the other end of it.
    s.put('mortar', 0, 6);
    // Cameras on the approach, and one in the lane, its back to you, that watches the way to the radar.
    s.put('camera', -R - 1, -5, WEST);
    s.put('camera', -R - 1, 4, WEST);
    s.put('camera', -5, R + 1, 0);
    s.put('camera', -6, -1, Math.PI);
    s.put('alarm', 2, 1);
    s.put('alarm', R + 1, -3);
    s.put('alarm', 5, 5);
    s.put('breaker', -8, 1);
    const [a, b] = [s.put('hatch', DRAIN.x - E.x, DRAIN.z - E.z, 0, 0), s.put('hatch', LANE.x - E.x, LANE.z - E.z, 0, 0)];
    if (a && b) sim.devices.link(a, b);
    s.put('drums', 7, 2);
    s.put('drums', 7, 1);

    const place = (dx: number, dz: number, face: number, scan = 0.8, layer = 0) => ({ x: E.x + dx, z: E.z + dz, layer, face, scan });
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Gunner, 1]], towerPosts(sim, ENEMY, E).slice(0, 1));
    // The one with the long view: from a tower out in front he sees the open ground all the way to the hills. In flying
    // sand he sees nothing. (He can't see into the lane from there: the wall is in between.)
    const up = s.put('tower', LOOKOUT.x - E.x, LOOKOUT.z - E.z);
    if (up) m.station(sim, 'garrison', ENEMY, [[UnitKind.Marksman, 1]], [{ ...centre(up), layer: 1, face: WEST + 0.3, scan: 0.5, strict: true }]);
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Rifleman, 2]], [place(2.5, -R + 0.5, Math.PI, 0.7, 1), place(R + 0.5, -4.5, EAST, 0.7, 1)]);
    m.station(
      sim,
      'garrison',
      ENEMY,
      [[UnitKind.Rifleman, m.many(6)]],
      [...gatePosts(sim, ENEMY, E, EAST).slice(0, 2), place(1.5, -2.5, 0, 1), place(2.5, 2.5, Math.PI, 0.7), ...doorPosts(sim, ENEMY).slice(0, 1), place(-0.5, 0.5, EAST, 0.8), place(4.5, R + 2, 0, 1), place(5.5, 1.5, Math.PI)],
    );
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x - 14, z: E.z - 12 }, { x: E.x - 14, z: E.z + (m.difficulty === 'hard' ? 9 : 4) });
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x - 4, z: E.z + 13 }, { x: E.x + 11, z: E.z + 13 });
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x + 5.5, z: E.z - 13 }, { x: E.x - 9, z: E.z - 13 }, 1);
    m.muster(sim, 'team', PLAYER, base, EAST, [[UnitKind.Operator, 3]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('day') + 225;
  },

  update(m, sim) {
    const team = m.group('team');
    const { x, z } = sim.units;
    const inside = (i: number): boolean => !sim.devices.hidden(i) && Math.max(Math.abs(x[i] - foe.x - 0.5), Math.abs(z[i] - foe.z - 0.5)) < R;
    if (m.stage < 0) {
      const only = (kind: StructureKind): Structure => sim.structures.find((s) => s.kind === kind)!;
      m.goal = [only('radar').id, only('mortar').id, only('breaker').id];
      sim.devices.slow.set(m.goal[0], FUSE[m.difficulty]);
      sim.devices.slow.set(m.goal[1], PIT_FUSE);
      m.marker = { x: DRAIN.x + 0.5, z: DRAIN.z + 0.5 };
      m.begin(sim, 0, 'foot', team, base);
      m.say(sim, 'There’ll be gusts for a while, and then the real storm. Run for the drain when it blows, and lie still when it stops.');
    }
    blow(m, sim);
    if (m.alarm && m.stage < 4) m.settle(0, false);
    if (team.length < 3) m.settle(2, false);
    if (!sim.structureById(m.goal[1]) || sim.structureById(m.goal[1])!.owner === PLAYER) m.settle(1, true);
    const radar = sim.structureById(m.goal[0]);
    const breaker = sim.structureById(m.goal[2]);
    const dark = sim.devices.dark(ENEMY) || !breaker || !sim.structures.some((s) => s.owner === ENEMY && s.kind === 'camera' && s.powered);
    if (m.stage === 0 && radar && team.some(inside)) {
      if (breaker) m.marker = centre(breaker);
      m.begin(sim, 1, 'command', [], base);
      m.say(sim, 'You’re inside, behind their buildings. Switch off the cameras first. It’s at the end of that lane.');
    } else if (m.stage === 1 && radar && dark) {
      // For good: whoever came to put them on again would walk right into you.
      if (breaker) sim.devices.wreck(breaker);
      m.marker = centre(radar);
      m.begin(sim, 2, 'command', [], base);
      m.say(sim, 'Their cameras are off. Now the radar, the big thing with the dish. Put a charge on the side facing you.');
    }
    const fuse = radar && sim.devices.fuses.get(radar.id);
    const pit = sim.devices.fuses.get(m.goal[1]);
    if (fuse !== undefined && pit !== undefined && pit > fuse) sim.devices.fuses.set(m.goal[1], fuse);
    m.timer = m.stage < 4 && fuse !== undefined ? Math.max(0, (fuse - sim.tick) * TICK_SEC) : null;
    if (m.stage < 3 && fuse !== undefined) {
      m.marker = { x: LANE.x + 0.5, z: LANE.z + 0.5 };
      m.begin(sim, 3, 'command', [], base);
      m.say(sim, 'The fuse is burning. Out of there, back down the drain. Quietly: they still don’t know.');
    }
    if (m.stage < 4 && !radar) {
      m.settle(0, !m.alarm);
      m.begin(sim, 4, 'command', [], base);
      m.say(sim, 'The radar is off the air. There’s a helicopter landing for you in the north. Go while the storm hides you.');
      // Nobody slept through that. Everybody runs to the fire, and only then do they think of looking further off.
      sim.devices.raise(ENEMY, foe.x, foe.z, foe.x, foe.z - 4);
      m.alarm = true;
      const run = m.group('garrison').filter((i) => sim.units.layer[i] === 0);
      if (run.length) sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: run, x: foe.x - 1, z: foe.z - 2 });
    }
    // Out the way you came, and then to the helicopter.
    if (m.stage === 4) m.marker = team.some(inside) ? { x: LANE.x + 0.5, z: LANE.z + 0.5 } : { ...PICKUP };
    if (team.length === 0) sim.finish('defeat', 'Nobody came back from the station.');
    else if (m.stage === 4) {
      const pickup = m.check(sim, PICKUP, 7, team, team.length, 'Helicopter');
      m.spots = [pickup];
      if (pickup.done) {
        m.settle(1, false);
        m.settle(2, true);
        sim.finish('victory', 'The radar is gone and so are you.');
      } else if (m.seconds(sim) > HEAD_START[m.difficulty] && Math.round(m.seconds(sim) * 20) % 240 === 0) {
        // Search parties, half blind.
        const u = sim.units;
        // (They look closer to home than you are.)
        const k = CLOSER[m.difficulty];
        const near = { x: u.x[team[0]] + (foe.x - u.x[team[0]]) * k, z: u.z[team[0]] + (foe.z - u.z[team[0]]) * k };
        const out = m.group('garrison').filter((i) => u.layer[i] === 0).slice(0, m.many(5));
        const off = (): number => (sim.rng.next() - 0.5) * 24;
        if (out.length) sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: out, x: near.x + off(), z: near.z + off() });
      }
    }
  },
};
