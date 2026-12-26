import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UnitKind } from '../unitTypes';
import { apart, ENEMY, PLAYER, Site, type MissionScript, type Point } from './common';
import type { Mission } from './mission';

const base = { x: 58, z: 70 };
const foe = { x: 84, z: 62 };
const PICKUP = { x: 26, z: 88 };
/** Where the car waits, and where it leaves the map. */
const CAR = { x: foe.x + 11, z: foe.z + 1 };
const AWAY = { x: 123, z: 62 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

/** Their battery fires at something far away this often, and drowns out everything for this long. */
const SALVO_SEC = 17;
const DIN_SEC = 3.4;

const WITH = ['nobody at his side', 'one man at his side', 'two men at his side'];

/** The battery behind the camp. */
function salvo(m: Mission, sim: Sim): void {
  const guns = m.group('battery');
  const t = (sim.tick * TICK_SEC + SALVO_SEC - 9) % SALVO_SEC;
  guns.forEach((g, k) => {
    if (Math.round((t - k * 0.9) * TICK_RATE) !== 0) return;
    sim.combat.fireShell(g, 125, k ? 40 : 84);
    sim.awareness.din = sim.tick + Math.round((DIN_SEC - k * 0.9) * TICK_RATE);
  });
  if (guns.length === 0) m.note = null;
  else if (sim.tick < sim.awareness.din) m.note = { text: 'Their guns are firing: nobody hears a shot now', good: true };
  else m.note = { text: `Their guns fire again in ${Math.ceil(SALVO_SEC - t)} s`, good: false };
}

/** The colonel makes for the car, and the car for the hills. */
function flee(m: Mission, sim: Sim): void {
  const u = sim.units;
  const c = m.vars.colonel;
  const [car] = m.group('car');
  if (!m.vars.inCar) {
    if (car === undefined) return;
    if (Math.hypot(u.x[c] - u.x[car], u.z[c] - u.z[car]) < 2) {
      m.vanish(sim, c);
      m.vars.inCar = 1;
      m.say(sim, 'He is in the car. Stop that car.');
    } else if (u.order[c] !== Order.Move && sim.tick % 10 === 0) {
      if (sim.setDestination(c, u.x[car] - 1.2, u.z[car], 0)) u.order[c] = Order.Move;
    }
  } else if (car !== undefined) {
    if (u.x[car] > AWAY.x - 3) sim.finish('defeat', 'The colonel got away.');
    else if (u.order[car] !== Order.Move && sim.tick % 10 === 0 && sim.setDestination(car, AWAY.x, AWAY.z, 0)) u.order[car] = Order.Move;
  }
}

export const longshot: MissionScript = {
  info: {
    key: 'longshot',
    title: 'The Long Shot',
    brief: 'One of three officers in that camp is the colonel. An operator finds out which. A marksman on the old tower does the rest, under cover of their own guns.',
    views: 'On foot, two specialists',
    bonus: ['No alarm before he is down', 'Nobody dies but the colonel', 'Both come home'],
    seed: 4417,
  },
  stages: [
    {
      title: 'Find out which one',
      text: 'Three men in officer’s caps, two of them doubles. Take the operator round to the telephone junction behind the camp and tap the line.',
    },
    {
      title: 'One shot',
      text: 'Switch to the marksman on the tower. Wait until their guns fire, so nobody hears it. Get the wrong man and the colonel runs for his car.',
    },
    { title: 'Get out', text: 'Both of you to the truck track in the west. They will work out where it came from sooner or later.' },
  ],
  base,
  foe,
  map: (seed) => ({
    width: 128,
    height: 128,
    seed,
    duneScale: 0.8,
    rockiness: 0.74,
    wildTrees: 14,
    clearings: [
      { ...base, r: 6 },
      { x: 71, z: 66, r: 9 },
      { ...foe, r: 14 },
      { ...PICKUP, r: 4 },
      { x: 104, z: 62, r: 6 },
    ],
    oases: [{ x: 40, z: 40, r: 4 }],
    extraOases: 1,
    oilPatches: 0,
    groves: [
      { x: 70, z: 84, r: 4 },
      { x: 92, z: 84, r: 3.5 },
      { x: 38, z: 74, r: 4 },
    ],
    outcrops: [
      { x: 76, z: 82, r: 1.8 },
      { x: 86, z: 80, r: 1.6 },
      { x: 97, z: 76, r: 1.8 },
      { x: 78, z: 44, r: 1.8 },
      { x: 90, z: 42, r: 1.7 },
      { x: 100, z: 47, r: 1.8 },
    ],
    ruins: { count: 6, x0: 30, x1: 56 },
    tint: { hue: 0.004, sat: -0.04, light: 0 },
  }),
  sneaking: { 0: 'pair', 1: 'pair' },

  setUp(m, sim) {
    const E = foe;
    const s = new Site(sim, ENEMY, E);
    const u = sim.units;
    const old = new Site(sim, 0, base);
    old.put('tower', -1, -1);
    const st = old.put('stairs', -2, 0);
    if (st) st.rot = EAST;
    s.put('house', 3, -6);
    s.put('hub', 4, 3);
    s.put('depot', 0, -8);
    s.put('generator', 7, -2);
    s.put('floodlight', -5, -5, WEST + 0.6);
    s.put('floodlight', -5, 6, WEST - 0.6);
    s.put('floodlight', 2, 0, WEST);
    s.put('floodlight', 9, 6, EAST);
    s.put('alarm', -7, 2);
    s.put('alarm', 6, -4);
    s.put('camera', 9, -7, EAST);
    s.put('drums', 8, 0);
    s.put('drums', 8, 1);
    const box = s.put('junction', 12, -9);
    for (let z = -9; z <= 9; z++) if (Math.abs(z) > 1) s.put('wire', -9, z);
    for (let x = -8; x <= 8; x++) if (Math.abs(x - 2) > 1) s.put('wire', x, 10);
    m.goal = [box!.id];

    // Three officers: one by the fire, one outside the hut, one walking up and down. Who has how many men with him is chance.
    const spots: { at: Point; face: number; beat?: Point }[] = [
      { at: { x: E.x - 3.5, z: E.z + 3.5 }, face: WEST },
      { at: { x: E.x - 1.5, z: E.z - 4.5 }, face: Math.PI + 0.8 },
      { at: { x: E.x - 6.5, z: E.z - 0.5 }, face: EAST, beat: { x: E.x + 0.5, z: E.z - 0.5 } },
    ];
    const men = [0, 1, 2];
    for (let k = 2; k > 0; k--) {
      const j = sim.rng.int(k + 1);
      [men[k], men[j]] = [men[j], men[k]];
    }
    const who = sim.rng.int(3);
    spots.forEach((p, k) => {
      const [o] = m.muster(sim, 'officers', ENEMY, p.at, p.face, [[UnitKind.Commander, 1]]);
      u.x[o] = u.px[o] = p.at.x;
      u.z[o] = u.pz[o] = p.at.z;
      sim.awareness.post(o, { ...p.at, layer: 0, face: p.face, scan: 1, beat: p.beat });
      if (k === who) {
        m.vars.colonel = o;
        m.vars.men = men[k];
      }
      for (let j = 0; j < men[k]; j++) {
        const side = j ? -1.1 : 1.1;
        const at = { x: p.at.x + (p.beat ? side : 0.3), z: p.at.z + (p.beat ? -0.9 : side) };
        const [g] = m.muster(sim, 'guards', ENEMY, at, p.face, [[UnitKind.Rifleman, 1]]);
        u.x[g] = u.px[g] = at.x;
        u.z[g] = u.pz[g] = at.z;
        if (p.beat) sim.enqueue({ type: 'follow', owner: ENEMY, ids: [g], leader: o });
        else sim.awareness.post(g, { ...at, layer: 0, face: p.face + side * 0.4, scan: 0.5 });
      }
    });
    const place = (dx: number, dz: number, face: number, scan = 0.8) => ({ x: E.x + dx, z: E.z + dz, layer: 0, face, scan });
    m.station(sim, 'guards', ENEMY, [[UnitKind.Rifleman, m.many(4)]], [place(-10, -1.5, WEST), place(-10, 2, WEST), place(10.5, 2.5, EAST), place(5.5, -8.5, Math.PI), place(2.5, 11.5, 0), place(9.5, -4, EAST)]);
    // (He turns back short of the telephone box: there's time to tap it while he's walking away.)
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x + 14, z: E.z - 5 }, { x: E.x + 14, z: E.z + 10 });
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 7, z: E.z + 14 }, { x: E.x + 9, z: E.z + 14 });
    const battery = [-7, 8].flatMap((dz) => m.muster(sim, 'battery', ENEMY, { x: E.x + 21, z: E.z + dz }, EAST, [[UnitKind.Howitzer, 1]]));
    for (const g of battery) u.deploy[g] = 1;
    // (Unless somebody has been to see the driver.)
    const car = m.has('papers') ? [] : m.muster(sim, 'car', ENEMY, CAR, EAST, [[UnitKind.ArmoredCar, 1]]);
    // The gunners have their own war, and the driver is asleep.
    sim.enqueue({ type: 'stance', owner: ENEMY, ids: [...battery, ...car], holdFire: true });

    const [shot] = m.muster(sim, 'pair', PLAYER, base, EAST, [[UnitKind.Marksman, 1]]);
    u.x[shot] = u.px[shot] = base.x + 0.2;
    u.z[shot] = u.pz[shot] = base.z;
    u.layer[shot] = u.goalLayer[shot] = 1;
    u.elev[shot] = u.pelev[shot] = sim.map.deckH[sim.map.idx(base.x, base.z)];
    m.muster(sim, 'pair', PLAYER, { x: base.x + 3, z: base.z + 3 }, EAST, [[UnitKind.Operator, 1]]);
    sim.enqueue({ type: 'stance', owner: PLAYER, ids: [...m.group('pair')], holdFire: true });
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('night') + 40;
  },

  update(m, sim) {
    const u = sim.units;
    const pair = m.group('pair');
    const c = m.vars.colonel;
    if (m.stage < 0) {
      const box = sim.structureById(m.goal[0])!;
      m.marker = { x: box.tx + 0.5, z: box.tz + 0.5 };
      m.begin(sim, 0, 'foot', [...pair].reverse(), { x: base.x + 3, z: base.z + 3 }, [pair]);
      m.say(sim, 'Marksman is on the tower. Operator, all their calls go through a box behind the camp.');
    }
    salvo(m, sim);
    if (pair.length < 2) m.settle(2, false);
    if (m.stage < 2 && m.alarm) m.settle(0, false);
    if ((m.vars.kills ?? 0) > (m.stage === 2 ? 1 : 0) && m.stage < 2 && u.alive[c]) m.settle(1, false);
    if (m.stage === 2 && (m.vars.kills ?? 0) > 1) m.settle(1, false);

    const down = m.vars.inCar ? m.group('car').length === 0 : !u.alive[c];
    if (m.stage < 2 && down) {
      m.settle(0, !m.alarm);
      m.vars.flee = 0;
      m.begin(sim, 2, 'command', [], base);
      m.marker = { ...PICKUP };
      m.say(sim, 'That was him. Both of you, west, now.');
    }
    if (m.stage === 0) {
      const tapped = !sim.structureById(m.goal[0]) || !sim.devices.works(m.goal[0]);
      if (tapped || pair.length < 2) {
        m.begin(sim, 1, 'command', [], base);
        m.marker = { x: foe.x - 4, z: foe.z };
        if (tapped) {
          m.clue = `The colonel has ${WITH[m.vars.men]}.`;
          m.say(sim, `Got it. The real one has ${WITH[m.vars.men]}. The others are for show.`);
        } else m.say(sim, 'We never got the call through. You will have to guess which one.');
      }
    }
    if (m.stage < 2) {
      const doubles = m.group('officers').length + (m.vars.inCar ? 1 : 0) < 3;
      if (!m.vars.flee && !down && (doubles || m.alarm)) {
        m.vars.flee = 1;
        sim.awareness.post(c, { x: CAR.x, z: CAR.z, layer: 0, face: EAST, scan: 1 });
        u.order[c] = Order.Idle;
        const gone = m.has('papers') ? ' He does not know yet that it is gone.' : '';
        m.say(sim, (doubles ? 'Not him. The real one is running for the car on the east side.' : 'The colonel is running for the car on the east side.') + gone);
      }
      if (m.vars.flee) {
        flee(m, sim);
        const [car] = m.group('car');
        const at = m.vars.inCar ? car : c;
        if (at !== undefined && u.alive[at]) m.marker = { x: u.x[at], z: u.z[at] };
      }
    }
    if (sim.result) return;
    if (pair.length === 0) sim.finish('defeat', m.stage === 2 ? 'The colonel is dead, but nobody came home.' : 'You lost them both.');
    else if (m.stage === 2 && m.near(sim, 'pair', PICKUP, 4.5, true) && apart(PICKUP, base) > 0) {
      m.settle(1, true);
      m.settle(2, true);
      sim.finish('victory', 'One shot, and nobody saw a thing.');
    }
  },
};
