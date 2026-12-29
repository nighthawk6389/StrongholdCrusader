import { phaseStartSec } from '../clock';
import { MAPS } from '../maps';
import { doorPosts, gatePosts, towerPosts, wallPosts } from '../stations';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';

const base = { x: 92, z: 38 };
const foe = { x: 92, z: 66 };
const WEST = -Math.PI / 2;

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
      text: 'Stay out of their sight. Throw a rope over the wall, get to the generator and shut it down or blow it up. If they notice you, stop whoever runs for the alarm box.',
    },
    {
      title: 'Take the fortress',
      mark: 'Their HQ',
      text: 'The assault force is yours. Blow the wall where it’s weakest, then destroy the HQ or kill their Commander.',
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
    sim.spawnUnit(UnitKind.Commander, ENEMY, E.x - 1.5, E.z + 7.5, WEST);
    const towers = towerPosts(sim, ENEMY, E).filter((p) => p.x < E.x);
    const walls = wallPosts(sim, ENEMY, E, WEST, 5);
    m.station(sim, 'towers', ENEMY, [[UnitKind.Gunner, 2]], towers);
    m.station(sim, 'towers', ENEMY, [[UnitKind.Rifleman, 2]], walls);
    const yard = { x: E.x - 5.5, z: E.z + 2.5, layer: 0, face: WEST, scan: 1.2 };
    m.station(sim, 'guards', ENEMY, [[UnitKind.Rifleman, m.many(6)]], [...gatePosts(sim, ENEMY, E, WEST).slice(0, 2), ...doorPosts(sim, ENEMY).slice(0, 2), yard, { ...yard, x: E.x + 2.5, z: E.z + 6.5, face: 0 }, { ...yard, x: E.x + 7.5, z: E.z + 1.5, face: Math.PI / 2 }]);
    // One pair walks the ground north of the wall, one the south side, one the yard.
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 9, z: E.z - 14 }, { x: E.x + 9, z: E.z - 14 });
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x + 8, z: E.z + 14 }, { x: E.x - 8, z: E.z + 14 });
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 5, z: E.z - 4 }, { x: E.x + 8, z: E.z - 3 });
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
      // Anything goes: an operator who gets their Commander ends it on the spot.
    } else if (!m.vars.relief && m.seconds(sim) > 300) {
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
    const won = !sim.economy.hqOf(ENEMY) ? 'You destroyed the enemy HQ.' : sim.commanderOf(ENEMY) < 0 ? 'The enemy Commander is dead.' : null;
    if (won) {
      m.settle(0, !m.alarm);
      m.settle(1, true);
      m.settle(2, true);
      sim.finish('victory', won);
    } else if (m.stage === 1 && !m.anyone(sim)) sim.finish('defeat', 'The assault force was wiped out.');
  },
};
