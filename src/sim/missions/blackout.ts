import { phaseStartSec, TICK_SEC } from '../clock';
import { MAPS } from '../maps';
import { doorPosts, gatePosts, towerPosts, wallPosts } from '../stations';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';

const base = { x: 92, z: 38 };
const foe = { x: 92, z: 66 };
const WEST = -Math.PI / 2;
/** Seconds after the siren (while your two are still at it) before help is there, and how often somebody puts up a flare once it's dark. */
const HELP = { easy: 55, normal: 40, hard: 28 } as const;
const FLARES = { easy: 45, normal: 32, hard: 26 } as const;

export const blackout: MissionScript = {
  info: {
    key: 'blackout',
    title: 'Blackout',
    brief: 'Colonel Haldric’s fortress, lit up like a stadium. Slip over the wall with two operators, kill the power, then lead the assault through the dark.',
    views: 'On foot, then command',
    bonus: ['Cut the power before the alarm goes up', 'Both operators come home', 'Lose fewer than eight soldiers'],
    seed: 5150,
  },
  stages: [
    {
      title: 'Kill the power',
      text: 'Stay out of their sight. Throw a rope over the wall, get to the generator and shut it down or blow it up. Don’t start shooting: they’ll put up flares, and help is close by.',
    },
    {
      title: 'Take the fortress',
      mark: 'Their HQ',
      text: 'The assault force is yours. Blow the wall where it’s weakest, then destroy the HQ. They’ll put up flares, so keep moving, and stay out of the light.',
    },
  ],
  base,
  foe,
  map: (seed) => MAPS.ruins.spec(seed, [base, foe]),
  sneaking: { 0: 'operators' },

  setUp(m, sim) {
    const E = foe;
    const s = new Site(sim, ENEMY, E);
    s.put('hq', -2, -2);
    s.ring(10, ['west'], [0]);
    s.put('generator', 6, -8);
    s.put('barracks', 4, 4);
    s.put('house', -6, -7);
    s.put('depot', -7, 5);
    s.put('floodlight', -4, 4, WEST);
    s.put('floodlight', -8, -4, WEST);
    s.put('floodlight', -8, 4, WEST);
    s.put('floodlight', -3, -8, Math.PI);
    s.put('floodlight', 2, 8, 0);
    s.put('searchlight', 1, -8, Math.PI);
    s.put('alarm', 3, 1);
    s.put('alarm', -7, -1);
    s.put('drums', 8, -4);
    s.put('drums', 8, -5);
    const towers = towerPosts(sim, ENEMY, E).filter((p) => p.x < E.x);
    const walls = wallPosts(sim, ENEMY, E, WEST, 5);
    m.station(sim, 'towers', ENEMY, [[UnitKind.Gunner, 2]], towers);
    m.station(sim, 'towers', ENEMY, [[UnitKind.Rifleman, 2]], walls);
    // A little more on the north wall, watching the open ground to the north-west: the corner by the generator is still the quiet way in.
    if (m.difficulty !== 'easy') m.station(sim, 'towers', ENEMY, [[UnitKind.Rifleman, m.difficulty === 'hard' ? 2 : 1]], [{ x: E.x - 5, z: E.z - 9.5, layer: 1, face: -2.6, scan: 0.5 }]);
    const yard = { x: E.x - 5.5, z: E.z + 2.5, layer: 0, face: WEST, scan: 1.2 };
    m.station(sim, 'guards', ENEMY, [[UnitKind.Rifleman, m.many(6)]], [...gatePosts(sim, ENEMY, E, WEST).slice(0, 2), ...doorPosts(sim, ENEMY).slice(0, 2), yard, { ...yard, x: E.x + 2.5, z: E.z + 6.5, face: 0 }, { ...yard, x: E.x + 7.5, z: E.z + 1.5, face: Math.PI / 2 }]);
    // One pair walks the ground north of the wall, one the south side, one the yard.
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 10, z: E.z - 14 }, { x: E.x + 9, z: E.z - 14 });
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x + 8, z: E.z + 14 }, { x: E.x - 8, z: E.z + 14 });
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 5, z: E.z - 4 }, { x: E.x + 5, z: E.z - 3 });
    m.muster(sim, 'operators', PLAYER, base, Math.PI / 2, [[UnitKind.Operator, 2]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('night') + 60;
  },

  update(m, sim) {
    const ops = m.group('operators');
    if (m.stage < 0) {
      const gen = sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!;
      m.goal = [gen.id];
      m.marker = centre(gen);
      m.begin(sim, 0, 'foot', ops, base);
      m.say(sim, 'Your two operators are in place. The generator is in the north-east corner, just inside the wall. Everybody else is waiting for it to get dark.');
    }
    if (m.stage === 0) {
      if (m.alarm) m.settle(0, false);
      const out = !sim.structureById(m.goal[0]) || !sim.devices.works(m.goal[0]);
      if (out) {
        sim.economy.player(ENEMY).mains = 0;
        sim.economy.allocatePower();
        m.settle(0, !m.alarm);
      }
      // The siren brings people from outside as well.
      if (m.alarm && !m.vars.siren) {
        m.vars.siren = sim.tick;
        m.say(sim, 'They’ve called for help, and it isn’t far off. Get to that generator, or get out of sight.');
      } else if (m.alarm && !m.vars.help && sim.tick > m.vars.siren + HELP[m.difficulty] / TICK_SEC) {
        m.vars.help = 1;
        const at = ops.length ? { x: sim.units.x[ops[0]], z: sim.units.z[ops[0]] } : base;
        const ids = m.muster(sim, 'guards', ENEMY, { x: foe.x + 28, z: foe.z - 18 }, WEST, [[UnitKind.Rifleman, m.many(4)], ...(m.difficulty === 'easy' ? [] : [[UnitKind.ArmoredCar, 1] as [number, number]])]);
        sim.enqueue({ type: 'attackMove', owner: ENEMY, ids, x: at.x + (sim.rng.next() - 0.5) * 8, z: Math.min(at.z, foe.z - 13) });
      }
      if (out || ops.length === 0) {
        if (!out) {
          m.settle(0, false);
          m.say(sim, 'We’ve lost the operators. The attack has to go in with the lights on.');
        } else m.say(sim, 'The lights are out! The assault force is moving up, and it’s yours to command.');
        if (ops.length < 2) m.settle(1, false);
        const at = { x: foe.x - 30, z: foe.z + 4 };
        const force = m.muster(sim, 'force', PLAYER, at, Math.PI / 2, [
          [UnitKind.Rifleman, 16],
          [UnitKind.Gunner, 3],
          [UnitKind.Engineer, 4],
          [UnitKind.Marksman, 3],
          [UnitKind.AT, 2],
          [UnitKind.Tank, 1],
          ...(m.has('guns') ? [[UnitKind.Howitzer, 1] as [number, number]] : []),
        ]);
        const hq = sim.economy.hqOf(ENEMY);
        m.marker = hq ? centre(hq) : null;
        m.begin(sim, 1, 'command', force, at, [ops, force]);
      }
    } else {
      // They know what the dark means. Nobody goes back to talking about boats, and whoever they can make out gets a flare overhead.
      sim.awareness.shaken.add(ENEMY);
      if (sim.tick - (m.vars.flare ?? 0) > FLARES[m.difficulty] / TICK_SEC && sim.tick % 10 === 0) {
        const { units: u, vision } = sim;
        const near = [...ops, ...m.group('force')].filter((i) => vision.isSeen(ENEMY, i) && Math.hypot(u.x[i] - foe.x, u.z[i] - foe.z) < 26 && vision.lightAt(u.x[i], u.z[i]) < 0.5);
        if (near.length && sim.awareness.light(ENEMY, u.x[near[0]], u.z[near[0]])) m.vars.flare = sim.tick;
      }
    }
    if (m.stage === 1 && !m.vars.relief && m.seconds(sim) > 300) {
      m.vars.relief = 1;
      m.say(sim, 'Help is coming for them from the east. Finish this before it gets here.');
      const ids = m.muster(sim, 'relief', ENEMY, { x: foe.x + 22, z: foe.z }, WEST, [
        [UnitKind.Rifleman, m.many(6)],
        [UnitKind.ArmoredCar, 1],
      ]);
      sim.enqueue({ type: 'attackMove', owner: ENEMY, ids, x: foe.x - 14, z: foe.z });
    }
    if (ops.length < 2) m.settle(1, false);
    if (m.losses >= 8) m.settle(2, false);
    if (!sim.economy.hqOf(ENEMY)) {
      m.settle(0, !m.alarm);
      m.settle(1, true);
      m.settle(2, true);
      sim.finish('victory', 'You destroyed the enemy HQ.');
    } else if (m.stage === 1 && !m.anyone(sim)) sim.finish('defeat', 'The assault force was wiped out.');
  },
};
