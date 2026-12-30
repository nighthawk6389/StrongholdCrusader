import { phaseStartSec, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import type { Structure, StructureKind } from '../structures';
import { gatePosts, towerPosts } from '../stations';
import { Order } from '../units';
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

/** The drain: where you climb in, and where it comes out, behind a shed at the end of a lane between their west wall and the backs of the buildings. */
export const DRAIN = { x: 62, z: 77 };
const LANE = { x: 80, z: 66 };
/** Their lookout's tower, out in front of the wall. */
export const LOOKOUT = { x: 72, z: 67 };
/** For the map: from rock to rock to the drain, then up the lane to the radar; and the way out, wide of their lookout. */
export const WAY: readonly (readonly { x: number; z: number }[])[] = [
  [{ x: 37, z: 75.3 }, { x: 44, z: 75 }, { x: 53.6, z: 76.8 }, { x: 61, z: 77.3 }],
  [{ x: 82.6, z: 65.5 }, { x: 83.4, z: 53 }, { x: 86.2, z: 53 }],
  [{ x: 60, z: 75 }, { x: 59, z: 62 }, { x: 62, z: 46 }, { x: 72.5, z: 29 }],
];

/** The wind: seconds of clear air, then seconds of flying sand, over and over. */
const WIND = { easy: [13, 26], normal: [16, 23], hard: [21, 18] } as const;
const RAMP = 2.5;
/** Where the man on his rounds inside turns back, and how long he stands there looking the other way: the time to slip round the corner behind him. */
const ROUND_END = { x: 91.5, z: 53.5 };
const REST = { easy: 7, normal: 5, hard: 5 } as const;
/** Seconds after the power goes before somebody sets out to see why. */
const MISSED = { easy: 10, normal: 6, hard: 3 } as const;
/** If the man on his rounds can't go (you saw to that), somebody else does, this much later. */
const MISSING = 12;
/** And this long after he went missing, somebody comes to look for him. */
const GONE = { easy: 35, normal: 25, hard: 16 } as const;
/** Seconds after the blast before search parties go out into the storm. */
const HEAD_START = { easy: 40, normal: 24, hard: 16 } as const;
/** How far short of you they look (1 = at home, 0 = right where you are). */
const CLOSER = { easy: 0.6, normal: 0.45, hard: 0.25 } as const;
/** How long the fuse on a charge burns. */
const FUSE = { easy: 60, normal: 50, hard: 44 } as const;
/** The one on the mortar burns longer, so there's time to see to the radar as well; then both go off together. */
const PIT_FUSE = 100;
/** What's left of sight and hearing when it blows. */
const HAZE = 0.26;
const HUSH = 0.4;

function blow(m: Mission, sim: Sim): void {
  // Once the radar is down the worst of it arrives, and stays.
  const full = m.stage === 4;
  // (It's working up to it already once you're out with the fuse burning: the wind doesn't drop again.)
  const early = !!m.vars.gale;
  const [LULL, GUST] = WIND[m.difficulty];
  const into = ((sim.tick * TICK_SEC + LULL - 7) % (LULL + GUST)) - LULL;
  const k = full ? Math.min(1, m.seconds(sim) / 5) : early ? Math.min(1, ((sim.tick - m.vars.gale) * TICK_SEC) / RAMP) : Math.max(0, Math.min(1, into / RAMP, (GUST - into) / RAMP));
  sim.haze = 1 - (1 - HAZE) * k;
  sim.awareness.hush = 1 - (1 - HUSH) * k;
  const gust = full || (into > 0 && into < GUST - RAMP);
  const left = Math.ceil(into < 0 ? -into : GUST - RAMP - into);
  m.note = early && !full ? { text: 'The wind is up, and it’s staying up', good: true } : full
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
      text: 'A guard walks this lane, round the corner at the top, and back. Stay behind the shed until he has gone round that corner. Then go up to the breaker and throw it.',
      mark: 'Breaker',
    },
    {
      title: 'Blow up the radar',
      text: 'First hide by the hatch while he looks at the breaker. When he turns the corner again, go up behind the last shed. The time after that, slip into the alley beside the radar and plant a charge.',
      mark: 'Radar',
    },
    { title: 'Get out before it blows', text: 'The fuse is burning. Stay at the end of the alley until the guard has walked past. Then back down the lane and into the drain, all of you, and lie down behind the rock.', mark: 'Drain' },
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
      { x: 66, z: 81, r: 1.6 },
      { x: 64.5, z: 74.1, r: 2.3 },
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
    // Their buildings stand in a row with their backs to the west wall: that lane is the way in, and one of them walks it.
    // (No stairs in it, so nobody comes down there, and none of yours wanders up.)
    for (const [dx, dz] of [[1 - R, -5], [1 - R, 5], [-5, R - 1], [-5, 1 - R]]) sim.removeStructure(sim.structureAt(E.x + dx, E.z + dz)!);
    s.put('house', -4, -6);
    s.put('house', -4, -4);
    // (A gap here: whoever stands in the yard can look through to the lane.)
    s.put('barracks', -4, 0);
    s.put('house', -4, 3);
    s.put('house', -4, 5);
    // Sheds against the wall, with room between them to get out of the way: at the hatch, at the breaker, and near the top.
    // (The last stands off the wall a little: you can get right in behind it.)
    for (const [dx, dz] of [[-8, 3], [-8, -3], [-7, -7]]) s.put('house', dx, dz);
    // The radar is round the corner at the top of the lane, with a blind alley beside it: that's the place for a charge.
    s.put('radar', -1, -6);
    s.put('house', -2, -3);
    s.put('generator', 2, -6);
    s.put('house', 4, -6);
    s.put('house', 3, -2);
    // The mortar is round the corner at the other end.
    s.put('mortar', 0, 6);
    // Cameras on the approach, and one at the top of the lane that watches the way round to the radar.
    s.put('camera', -R - 1, -5, WEST);
    s.put('camera', -R - 1, 4, WEST);
    s.put('camera', -5, R + 1, 0);
    s.put('camera', -7, -8, EAST);
    s.put('alarm', 2, 1);
    s.put('alarm', R + 1, -3);
    s.put('alarm', 5, 5);
    s.put('breaker', -8, 0);
    const [a, b] = [s.put('hatch', DRAIN.x - E.x, DRAIN.z - E.z, 0, 0), s.put('hatch', LANE.x - E.x, LANE.z - E.z, 0, 0)];
    if (a && b) sim.devices.link(a, b);
    s.put('drums', 7, 2);
    s.put('drums', 7, 1);

    const place = (dx: number, dz: number, face: number, scan = 0.8, layer = 0) => ({ x: E.x + dx, z: E.z + dz, layer, face, scan });
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Gunner, 1]], towerPosts(sim, ENEMY, E).slice(0, 1).map((p) => ({ ...p, face: Math.atan2(p.x - E.x, p.z - E.z), scan: 0.5 })));
    // The one with the long view: from a tower out in front he sees the open ground all the way to the hills. In flying
    // sand he sees nothing. (He can't see into the lane from there: the wall is in between.)
    const up = s.put('tower', LOOKOUT.x - E.x, LOOKOUT.z - E.z);
    if (up) m.station(sim, 'garrison', ENEMY, [[UnitKind.Marksman, 1]], [{ ...centre(up), layer: 1, face: WEST + 0.3, scan: 0.5, strict: true }]);
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Rifleman, 2]], [place(2.5, -R + 0.5, Math.PI, 0.7, 1), place(R + 0.5, -4.5, EAST, 0.7, 1)]);
    // In the yard, those who matter to you first: one stands with his back to the gap, one looks down to the mortar.
    m.station(
      sim,
      'garrison',
      ENEMY,
      [[UnitKind.Rifleman, m.many(7)]],
      [place(2.5, 0.4, 1, 0.8), place(4.5, 6.5, WEST + 1.2, 1.2), ...gatePosts(sim, ENEMY, E, EAST).slice(0, 2), place(6.5, 4.5, EAST, 0.8), place(5.5, 1.5, EAST + 0.5), place(4.5, R + 2, 0, 1), place(2.5, 2.5, EAST, 0.7), place(6.5, -3.5, EAST)],
    );
    // On his rounds: up the lane, round the corner, past the radar, and back.
    m.vars.walker = m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x - 4.5, z: E.z - 2.5 }, ROUND_END, 1)[0] ?? -1;
    if (m.vars.walker >= 0) sim.habits.steady(m.vars.walker);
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
      m.say(sim, 'You’re inside, behind their buildings. One of them walks his rounds in here, so your two stay at the hatch. Watch him go round the corner, and then go.');
    } else if (m.stage === 1 && radar && dark) {
      // For good: whoever came to put them on again would walk right into you.
      if (breaker) sim.devices.wreck(breaker);
      m.marker = centre(radar);
      m.begin(sim, 2, 'command', [], base);
      m.vars.missed = sim.tick + Math.round(MISSED[m.difficulty] / TICK_SEC);
      m.say(sim, 'Their cameras are off, and they’ve noticed. He’ll come and look at that breaker. Get back behind the shed.');
    }
    // The other two stay at the hatch by themselves, and come along again when you're back there. (Call them if you want them.)
    const lead = team.find((i) => sim.units.order[i] === Order.Control);
    if (lead !== undefined && m.stage > 0 && m.stage < 4) {
      const rest = team.filter((i) => i !== lead && !sim.devices.hidden(i) && Math.hypot(x[i] - LANE.x, z[i] - LANE.z) < 4);
      const tell = (flag: string, order: number, say: (ids: number[]) => void): void => {
        const ids = rest.filter((i) => !m.vars[flag + i] && sim.units.order[i] === order);
        if (ids.length) say(ids);
        for (const i of ids) m.vars[flag + i] = 1;
      };
      if (m.stage < 3) tell('wait', Order.Follow, (ids) => sim.enqueue({ type: 'stop', owner: PLAYER, ids }));
      else if (Math.hypot(x[lead] - LANE.x, z[lead] - LANE.z) < 3) tell('come', Order.Idle, (ids) => sim.enqueue({ type: 'follow', owner: PLAYER, ids, leader: lead }));
    }
    const w = m.vars.walker;
    const walking = m.group('garrison').includes(w);
    const send = (who: number): void => {
      m.vars.missed = 0;
      if (who >= 0) sim.emit({ type: 'bark', unit: who, owner: ENEMY, text: 'The cameras are out. I’ll look at the breaker.', loud: true });
    };
    const missed = !!m.vars.missed && !!breaker && !m.alarm && sim.tick >= m.vars.missed;
    if (walking && sim.units.order[w] === Order.Patrol) {
      if (Math.hypot(x[w] - ROUND_END.x, z[w] - ROUND_END.z) > 1) m.vars.rested = 0;
      else if (!m.vars.rested) {
        m.vars.rested = 1;
        sim.awareness.lookUntil[w] = sim.tick + Math.round(REST[m.difficulty] / TICK_SEC);
        [sim.awareness.hintX[w], sim.awareness.hintZ[w]] = [ROUND_END.x + 5, ROUND_END.z + 1];
      } else if (missed && sim.tick >= sim.awareness.lookUntil[w]) {
        // The same man goes to see about the breaker, and always from the far end: whoever threw it has had time to leave.
        sim.awareness.check(w, centre(breaker!).x + 1, centre(breaker!).z);
        send(w);
      }
    } else if (missed && !walking && sim.tick >= m.vars.missed + MISSING / TICK_SEC) send(sim.awareness.sendSomebody(ENEMY, centre(breaker!).x + 1, centre(breaker!).z, 16));
    // Gone quiet, is he? After a while somebody goes to see where he has got to.
    if (!walking && !m.alarm && m.stage < 4) {
      m.vars.gone ??= sim.tick;
      if (m.vars.gone && sim.tick >= m.vars.gone + GONE[m.difficulty] / TICK_SEC) {
        m.vars.gone = 0;
        const who = sim.awareness.sendSomebody(ENEMY, foe.x - 4.5, foe.z - 3.5, 20);
        if (who >= 0) sim.emit({ type: 'bark', unit: who, owner: ENEMY, text: 'He should have been back by now. I’ll go and look.', loud: true });
      }
    }
    const fuse = radar && sim.devices.fuses.get(radar.id);
    const pit = sim.devices.fuses.get(m.goal[1]);
    if (fuse !== undefined && pit !== undefined && pit > fuse) sim.devices.fuses.set(m.goal[1], fuse);
    m.timer = m.stage < 4 && fuse !== undefined ? Math.max(0, (fuse - sim.tick) * TICK_SEC) : null;
    if (m.stage < 3 && fuse !== undefined) {
      m.marker = { x: LANE.x + 0.5, z: LANE.z + 0.5 };
      m.begin(sim, 3, 'command', [], base);
      // (No change of shift on your way back: there's enough to look out for.)
      sim.habits.shiftAt = Math.max(sim.habits.shiftAt, sim.tick + Math.round((FUSE[m.difficulty] + 10) / TICK_SEC));
      m.say(sim, 'The fuse is burning. Let him walk past, then come back down the lane. They still don’t know.');
    }
    if (m.stage === 3 && !m.vars.gale && team.length && !team.some(inside) && !team.some((i) => sim.devices.hidden(i))) m.vars.gale = sim.tick;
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
