import { phaseStartSec, TICK_RATE } from '../clock';
import { MAPS } from '../maps';
import type { Sim } from '../sim';
import type { Structure } from '../structures';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';
import type { Mission } from './mission';

const base = { x: 24, z: 64 };
const foe = { x: 96, z: 64 };
const CAMPS = [{ x: 74, z: 30 }, foe, { x: 74, z: 98 }];
/** For each of them, the trees the team waits in: well out of sight of anybody, on the side facing home. */
const TREES = [{ x: 45, z: 26, r: 4.5 }, { x: 67, z: 56, r: 4.5 }, { x: 45, z: 88, r: 4.5 }]; // prettier-ignore
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

/** How close the drone has to come to tell what a camp is. Outside the reach of the guards at its entrance (12), or flying straight there costs you the drone. */
const LOOK = 14;

/** Point the drone's pilot at the nearest camp not looked at yet. */
function point(m: Mission, sim: Sim, drone: number | undefined): void {
  if (drone === undefined) return;
  const u = sim.units;
  const left = m.sites.filter((_, k) => !m.goal.includes(k));
  const far = (s: { x: number; z: number }): number => Math.hypot(u.x[drone] - s.x, u.z[drone] - s.z);
  m.marker = { ...left.reduce((a, b) => (far(b) < far(a) ? b : a)) };
}

function launch(m: Mission, sim: Sim, bay: Structure): void {
  const c = centre(bay);
  const id = sim.spawnUnit(UnitKind.ReconDrone, PLAYER, c.x, c.z, EAST);
  sim.units.home[id] = bay.id;
  m.groups.drone = [id];
}

export const homecoming: MissionScript = {
  info: {
    key: 'homecoming',
    title: 'Homecoming',
    brief: 'Captain Vale has been caught. Find the camp from the air, break the captain out on foot, and cover the way home from above.',
    views: 'Drone, on foot, command',
    bonus: ['Find the camp with the first drone', 'Reach the captain before the alarm goes up', 'Everyone comes home'],
    seed: 7340,
  },
  stages: [
    { title: 'Find Captain Vale', text: 'Fly the drone over the three camps. The captain is being held in one of them.' },
    { title: 'Break the captain out', text: 'Your team is waiting in the trees, well away from the camp. Get to the cage unseen and break the lock. The camp has an alarm box and a breaker for the lights: both can be dealt with quietly.' },
    { title: 'Get the captain home', text: 'Bring Captain Vale back to the drone bay in the west. The team is group 1, the covering force is group 2.' },
  ],
  base,
  foe,
  map: (seed) => {
    const spec = MAPS.basin.spec(seed, [base, ...CAMPS]);
    return { ...spec, groves: [...(spec.groves ?? []), ...TREES], mirror: false };
  },
  sneaking: { 1: 'team' },

  setUp(m, sim) {
    const home = new Site(sim, PLAYER, base);
    home.put('dronebay', -6, -3);
    home.put('generator', -6, 2);
    m.sites = CAMPS.map((c) => ({ ...c }));
    m.vars.site = sim.rng.int(CAMPS.length);
    CAMPS.forEach((c, k) => {
      const s = new Site(sim, ENEMY, c);
      const here = k === m.vars.site;
      s.put('floodlight', -3, -3, WEST);
      s.put('generator', 2, 2);
      // Low camp walls with an open entrance facing west.
      s.fence(5, 'west');
      const place = (dx: number, dz: number, face: number, scan = 0.8) => ({ x: c.x + dx, z: c.z + dz, layer: 0, face, scan });
      if (here) {
        s.put('cell', 1, -2);
        s.put('alarm', -2, 3);
        s.put('breaker', 4, 0);
        // Two at the entrance, one by the cage, one by the fire, a lookout at the back.
        m.station(sim, 'guards', ENEMY, [[UnitKind.Rifleman, m.many(5)]], [place(-6.2, -1.6, WEST), place(-6.2, 2.6, WEST), place(0.2, -1.5, WEST, 1.3), place(-1, 1.5, 0, 1.6), place(3.5, -3.5, EAST), place(3.5, 1.5, Math.PI), place(-3.5, 0.5, WEST)]);
        m.patrol(sim, 'guards', UnitKind.Rifleman, { x: c.x - 8, z: c.z - 6 }, { x: c.x - 8, z: c.z + 7 });
        m.patrol(sim, 'guards', UnitKind.Rifleman, { x: c.x + 7, z: c.z + 6 }, { x: c.x + 7, z: c.z - 6 }, 1);
      } else {
        s.put('house', 1, -1);
        m.station(sim, 'idle', ENEMY, [[UnitKind.Rifleman, 2]], [place(-6.2, 1.5, WEST), place(-1, 1.5, WEST, 1.4)]);
      }
    });
    // The other camps don't waste rounds on a drone.
    sim.enqueue({ type: 'stance', owner: ENEMY, ids: [...m.group('idle')], holdFire: true });
    m.muster(sim, 'camp', PLAYER, { x: base.x - 3, z: base.z }, EAST, [[UnitKind.Rifleman, 2]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('night') + 60;
  },

  update(m, sim) {
    const u = sim.units;
    const camp = m.sites[m.vars.site];
    if (m.stage < 0) {
      const bay = sim.structures.find((s) => s.owner === PLAYER && s.kind === 'dronebay')!;
      launch(m, sim, bay);
      point(m, sim, m.group('drone')[0]);
      m.begin(sim, 0, 'drone', m.group('drone'), centre(bay));
      m.say(sim, 'Three camps, and Captain Vale is in one of them. Fly over and look for a cage with guards around it.');
    }
    if (m.stage === 0) {
      const drones = m.group('drone');
      point(m, sim, drones[0]);
      const over = (c: { x: number; z: number }): boolean => m.check(sim, c, LOOK, drones, 1, '').done;
      m.spots = m.sites.filter((_, k) => !m.goal.includes(k)).map((c) => m.check(sim, c, LOOK, drones, 1, 'Camp', 'Fly over it'));
      let found = over(camp);
      m.sites.forEach((s, k) => {
        if (k === m.vars.site || m.goal.includes(k) || !over(s)) return;
        m.goal.push(k);
        m.say(sim, 'Two men and a fire. The captain isn’t there. Try the next one.');
      });
      if (found) m.settle(0, !m.vars.lost);
      if (!found && drones.length === 0) {
        m.settle(0, false);
        const bay = sim.structures.find((s) => s.owner === PLAYER && s.kind === 'dronebay');
        if (!m.vars.lost && bay) {
          m.vars.lost = 1;
          launch(m, sim, bay);
          m.begin(sim, 0, 'drone', m.group('drone'), centre(bay));
          m.say(sim, 'They shot down the drone. The second one is up, and it’s the last we have.');
        } else {
          found = true;
          m.say(sim, 'Both drones are gone, but we heard them talking about it on the radio. We know which camp it is. Your team is in the trees to the west of it.');
        }
      }
      if (found) {
        const cell = sim.structures.find((s) => s.owner === ENEMY && s.kind === 'cell');
        m.marker = cell ? centre(cell) : { ...camp };
        const at = TREES[m.vars.site];
        const team = m.muster(sim, 'team', PLAYER, at, Math.atan2(camp.x - at.x, camp.z - at.z), [[UnitKind.Operator, 4]]);
        m.begin(sim, 1, 'foot', team, at);
        if (m.bonus[0] !== 'lost') m.say(sim, 'There’s the cage. Four operators are in the trees to the west, well out of sight. Take your time, and don’t let anybody see you.');
      }
    } else if (m.stage === 1) {
      if (m.alarm) m.settle(1, false);
      const team = m.group('team');
      const cell = sim.structures.find((s) => s.kind === 'cell');
      const open = !cell || !sim.devices.works(cell.id);
      if (open && team.length) {
        const near = team.reduce((a, b) => (Math.hypot(u.x[b] - camp.x, u.z[b] - camp.z) < Math.hypot(u.x[a] - camp.x, u.z[a] - camp.z) ? b : a));
        m.settle(1, !m.alarm);
        const [officer] = m.muster(sim, 'officer', PLAYER, { x: u.x[near], z: u.z[near] }, WEST, [[UnitKind.Commander, 1]]);
        sim.enqueue({ type: 'follow', owner: PLAYER, ids: [officer], leader: near });
        const cover = m.muster(sim, 'cover', PLAYER, { x: camp.x * 0.62 + base.x * 0.38, z: camp.z * 0.62 + base.z * 0.38 }, EAST, [
          [UnitKind.Rifleman, 8],
          [UnitKind.Gunner, 2],
          [UnitKind.Marksman, 2],
        ]);
        m.marker = { ...base };
        const party = [...team, officer];
        m.begin(sim, 2, 'command', party, { x: u.x[near], z: u.z[near] }, [party, cover]);
        m.say(sim, 'You have the captain! The other two camps have heard, and they’re coming. Get everybody home, to the west.');
        // The hunt: a party from each of the other camps.
        sim.enqueue({ type: 'stance', owner: ENEMY, ids: [...m.group('idle')], holdFire: false });
        m.sites.forEach((s, k) => {
          if (k === m.vars.site) return;
          m.muster(sim, 'hunters', ENEMY, { x: s.x + 9, z: s.z }, WEST, [
            [UnitKind.Rifleman, m.many(5)],
            [UnitKind.Gunner, 1],
          ]);
        });
      } else if (team.length === 0) sim.finish('defeat', 'The team never reached Captain Vale.');
    } else {
      const [officer] = m.group('officer');
      const home = m.check(sim, base, 4, m.group('officer'), 1, 'Home', 'Bring the captain here');
      m.spots = [home];
      if (officer === undefined) sim.finish('defeat', 'Captain Vale was killed.');
      else if (home.done) {
        m.settle(2, m.losses === 0);
        sim.finish('victory', 'Captain Vale is home.');
      } else if ((sim.tick - m.since) % (5 * TICK_RATE) === 0) {
        for (const g of ['guards', 'hunters', 'idle']) m.sendAt(sim, g, u.x[officer], u.z[officer]);
      }
      if (m.losses > 0) m.settle(2, false);
    }
  },
};
