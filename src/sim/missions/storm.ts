import { phaseStartSec, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import { doorPosts, gatePosts, towerPosts, wallPosts } from '../stations';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';
import type { Mission } from './mission';

const base = { x: 42, z: 74 };
const foe = { x: 88, z: 60 };
/** Where the helicopter waits. */
const PICKUP = { x: 74, z: 26 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
const R = 9;

/** The wind: seconds of clear air, then seconds of flying sand, over and over. */
const LULL = 21;
const GUST = 18;
const RAMP = 2.5;
/** What's left of sight and hearing when it blows. */
const HAZE = 0.26;
const HUSH = 0.4;

function blow(m: Mission, sim: Sim): void {
  // Once the radar is down the worst of it arrives, and stays.
  const full = m.stage === 2;
  const into = ((sim.tick * TICK_SEC + LULL - 7) % (LULL + GUST)) - LULL;
  const k = full ? Math.min(1, m.seconds(sim) / 6) : Math.max(0, Math.min(1, into / RAMP, (GUST - into) / RAMP));
  sim.haze = 1 - (1 - HAZE) * k;
  sim.awareness.hush = 1 - (1 - HUSH) * k;
  const gust = full || (into > 0 && into < GUST - RAMP);
  const left = Math.ceil(into < 0 ? -into : GUST - RAMP - into);
  m.note = full
    ? { text: 'The storm is on top of them. Go.', good: true }
    : gust
      ? { text: `The wind is up: move. ${left} s`, good: true }
      : { text: into < 0 ? `Clear air: stay behind something. Wind in ${left} s` : 'The wind is dropping: get down', good: false };
}

export const storm: MissionScript = {
  info: {
    key: 'storm',
    title: 'Eye of the Storm',
    brief: 'While that radar turns, no truck can move and nothing can fly. Cross the open sand when the wind blows, lie low when it drops, and blow it up.',
    views: 'On foot, squad of three',
    bonus: ['Destroy the radar before the alarm goes up', 'Destroy their mortar pit as well', 'All three walk out'],
    seed: 8128,
  },
  stages: [
    {
      title: 'Cross the sand',
      text: 'They see for miles until the wind picks up: go from rock to rock with the gusts. A drain in the south-west comes up inside. The breaker by the south wall puts out their cameras.',
    },
    { title: 'Blind them', text: 'You’re in. Plant a charge against the radar. There’s a mortar pit in the south-east corner, if you have the time.' },
    { title: 'Walk out on the wind', text: 'The storm is here and nobody can see ten steps. Get everyone to the helicopter in the north.' },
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
      { x: 49, z: 71, r: 1.7 },
      { x: 55, z: 79, r: 1.6 },
      { x: 56, z: 64, r: 1.8 },
      { x: 62, z: 73, r: 1.7 },
      { x: 68, z: 63, r: 1.7 },
      { x: 67, z: 82, r: 1.9 },
      { x: 70, z: 74, r: 1.5 },
      { x: 66, z: 52, r: 1.8 },
      { x: 74, z: 44, r: 1.8 },
      { x: 80, z: 38, r: 1.7 },
      { x: 78, z: 82, r: 1.6 },
    ],
    tint: { hue: -0.01, sat: 0.08, light: -0.02 },
  }),
  sneaking: { 0: 'team', 1: 'team' },

  setUp(m, sim) {
    const E = foe;
    const s = new Site(sim, ENEMY, E);
    s.ring(R, ['east'], [2]);
    s.put('radar', -2, -6);
    s.put('generator', 4, -7);
    s.put('house', 3, -2);
    s.put('barracks', -7, -2);
    s.put('mortar', 4, 4);
    // Cameras on the approach, and one on the radar.
    s.put('camera', -R - 1, -5, WEST);
    s.put('camera', -R - 1, 4, WEST);
    s.put('camera', -5, R + 1, 0);
    s.put('camera', 2, -5, WEST);
    s.put('alarm', 2, 1);
    s.put('alarm', R + 1, -3);
    s.put('alarm', -4, 3);
    s.put('breaker', 3, R + 1);
    const [a, b] = [s.put('hatch', -26, 17, 0, 0), s.put('hatch', -8, 7, 0, 0)];
    if (a && b) sim.devices.link(a, b);
    s.put('drums', 7, 2);
    s.put('drums', 7, 1);

    const place = (dx: number, dz: number, face: number, scan = 0.8, layer = 0) => ({ x: E.x + dx, z: E.z + dz, layer, face, scan });
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Gunner, 1]], towerPosts(sim, ENEMY, E).slice(0, 1));
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Rifleman, 2]], [...wallPosts(sim, ENEMY, E, WEST, 6).slice(0, 1), ...wallPosts(sim, ENEMY, E, 0, 6).slice(0, 1)]);
    m.station(
      sim,
      'garrison',
      ENEMY,
      [[UnitKind.Rifleman, m.many(6)]],
      [...gatePosts(sim, ENEMY, E, EAST).slice(0, 2), place(0.4, -2.3, 0, 1.2), place(2.5, 4.5, Math.PI, 0.9), ...doorPosts(sim, ENEMY).slice(0, 1), place(-3.5, 0.5, EAST, 1), place(4.5, R + 2, 0, 1), place(5.5, 1.5, Math.PI)],
    );
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x - 14, z: E.z - 12 }, { x: E.x - 14, z: E.z + 11 });
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x - 4, z: E.z + 13 }, { x: E.x + 11, z: E.z + 13 });
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x + 5.5, z: E.z - 13 }, { x: E.x - 9, z: E.z - 13 }, 1);
    m.muster(sim, 'team', PLAYER, base, EAST, [[UnitKind.Operator, 3]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('day') + 225;
  },

  update(m, sim) {
    const team = m.group('team');
    if (m.stage < 0) {
      const radar = sim.structures.find((s) => s.kind === 'radar')!;
      const pit = sim.structures.find((s) => s.kind === 'mortar')!;
      m.goal = [radar.id, pit.id];
      m.marker = centre(radar);
      m.begin(sim, 0, 'foot', team, base);
      m.say(sim, 'There’ll be gusts for a while, and then the real storm. Move when it blows, and lie still when it stops.');
    }
    blow(m, sim);
    if (m.alarm && m.stage < 2) m.settle(0, false);
    if (team.length < 3) m.settle(2, false);
    if (!sim.structureById(m.goal[1]) || sim.structureById(m.goal[1])!.owner === PLAYER) m.settle(1, true);
    if (m.stage === 0 && m.group('team').some((i) => !sim.devices.hidden(i) && Math.max(Math.abs(sim.units.x[i] - foe.x - 0.5), Math.abs(sim.units.z[i] - foe.z - 0.5)) < R)) {
      m.begin(sim, 1, 'command', [], base);
      m.say(sim, 'You’re inside. Put a charge on the radar, the big thing with the dish.');
    }
    if (m.stage < 2 && !sim.structureById(m.goal[0])) {
      m.settle(0, !m.alarm);
      m.begin(sim, 2, 'command', [], base);
      m.marker = { ...PICKUP };
      m.say(sim, 'The radar is off the air. A helicopter is landing to the north for you. Get out while the storm hides you.');
      // Nobody slept through that.
      sim.devices.raise(ENEMY, foe.x, foe.z, foe.x, foe.z - 4);
      m.alarm = true;
    }
    if (team.length === 0) sim.finish('defeat', 'Nobody came back from the station.');
    else if (m.stage === 2) {
      const pickup = m.check(sim, PICKUP, 5, team, team.length, 'Helicopter');
      m.spots = [pickup];
      if (pickup.done) {
        m.settle(1, false);
        m.settle(2, true);
        sim.finish('victory', 'The radar is gone and so are you.');
      } else if (Math.round(m.seconds(sim) * 20) % 240 === 0) {
        // Search parties, half blind.
        const u = sim.units;
        const lead = team[0];
        const out = m.group('garrison').filter((i) => u.layer[i] === 0).slice(0, m.many(5));
        const off = (): number => (sim.rng.next() - 0.5) * 18;
        if (out.length) sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: out, x: u.x[lead] + off(), z: u.z[lead] + off() });
      }
    }
  },
};
