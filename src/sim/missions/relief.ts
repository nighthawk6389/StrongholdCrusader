import { TICK_RATE } from '../clock';
import { MAPS } from '../maps';
import { towerPosts } from '../stations';
import { Res, STRUCTURE_DEFS } from '../structures';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';

const base = { x: 48, z: 64 };
const foe = { x: 104, z: 64 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
/** Seconds to get ready. */
const PREPARE_SEC = 90;
/** When each attack sets off, in seconds after the first. */
const ATTACKS = [0, 75, 160];

export const relief: MissionScript = {
  info: {
    key: 'relief',
    title: 'Hold for Relief',
    brief: 'Dig in, man the gun yourself while three attacks break on your wall, then turn the relief column on their guns.',
    views: 'Command, gun tower, armor',
    bonus: ['Fire the gun tower yourself for 15 seconds', 'Lose no building but walls and traps', 'Silence both howitzers within three minutes'],
    seed: 6021,
  },
  stages: [
    { title: 'Dig in', mark: 'They come from here', text: 'They come from the east. Build, lay mines, man the walls and put someone on the gun tower. The fuel drums out there burn well: one round is enough.' },
    { title: 'Hold the outpost', text: 'Keep the HQ standing. Select the gun tower and take control to fire it yourself.' },
    { title: 'Silence the guns', mark: 'Howitzer', text: 'The relief column is here. Two howitzers are shelling you from the east: destroy them both.' },
  ],
  base,
  foe,
  map: (seed) => MAPS.dunes.spec(seed, [base, foe]),
  builds: 'base',

  setUp(m, sim) {
    const P = base;
    const s = new Site(sim, PLAYER, P);
    s.put('hq', -2, -2);
    s.ring(8, ['east', 'west'], [1]);
    s.put('generator', -6, 4);
    s.put('depot', -6, -6);
    s.put('armory', 2, -6);
    s.put('house', 3, 4);
    s.put('floodlight', 6, -3, EAST);
    s.put('floodlight', 6, 3, EAST);
    // Left behind on the road by whoever was here before.
    for (const [x, z] of [[19, -4], [20, -4], [19, 5], [20, 6], [27, 1]]) s.put('drums', x, z, 0, 0);
    const eco = sim.economy.player(PLAYER);
    eco.active = true;
    eco.funds = 450;
    eco.stock[Res.Timber] = 60;
    eco.stock[Res.Concrete] = 60;
    eco.stock[Res.Steel] = 30;
    eco.stock[Res.Fuel] = 10;
    eco.stock[Res.Produce] = 60;
    if (m.kit.includes('supplies')) {
      eco.funds += 250;
      eco.stock[Res.Concrete] += 40;
      eco.stock[Res.Steel] += 30;
    }
    sim.spawnUnit(UnitKind.Commander, PLAYER, P.x - 3.5, P.z + 0.5, EAST);
    m.muster(sim, 'garrison', PLAYER, { x: P.x + 4, z: P.z }, EAST, [
      [UnitKind.Rifleman, 10],
      [UnitKind.Gunner, 2],
      [UnitKind.Engineer, 2],
      [UnitKind.AT, 2],
    ]);
    m.station(sim, 'garrison', PLAYER, [[UnitKind.Rifleman, 1]], towerPosts(sim, PLAYER, P).slice(0, 1));
    sim.defender = PLAYER;
  },

  update(m, sim) {
    const u = sim.units;
    const west = { x: base.x - 26, z: base.z };
    if (m.stage < 0) {
      m.marker = { x: base.x + 12, z: base.z };
      m.begin(sim, 0, 'command', [], base);
      m.say(sim, 'The relief column is on the road, but the enemy will get to you first. You have ninety seconds.');
    }
    if (m.stage === 0) {
      m.timer = Math.max(0, PREPARE_SEC - m.seconds(sim));
      if (m.ready || m.timer <= 0) {
        m.marker = null;
        m.begin(sim, 1, 'command', [], base);
        m.vars.sent = 0;
      }
    } else if (m.stage === 1) {
      if (m.vars.sent < ATTACKS.length && m.seconds(sim) >= ATTACKS[m.vars.sent]) {
        const n = m.vars.sent++;
        const kinds: [number, number][][] = [
          [[UnitKind.Rifleman, m.many(8)]],
          [
            [UnitKind.Rifleman, m.many(9)],
            [UnitKind.Gunner, m.many(2)],
          ],
          [
            [UnitKind.Rifleman, m.many(10)],
            [UnitKind.Gunner, m.many(2)],
            [UnitKind.Engineer, m.many(3)],
            [UnitKind.ArmoredCar, 1],
          ],
        ];
        const ids = m.muster(sim, 'attack', ENEMY, foe, WEST, kinds[n]);
        sim.combat.startAssault(ids, PLAYER);
        m.say(sim, ['Here they come. East side.', 'Second attack forming up. Machine guns with them.', 'Last push, with engineers and a car. Hold that wall.'][n]);
      }
      if (m.vars.sent >= ATTACKS.length && (m.group('attack').length <= 2 || m.seconds(sim) > ATTACKS[2] + 150)) {
        const guns = [-16, 16].flatMap((dz) => m.muster(sim, 'guns', ENEMY, { x: base.x + 34, z: base.z + dz }, WEST, [[UnitKind.Howitzer, 1]]));
        for (const g of guns) {
          // Dug in around the gun: some out in front, the rocket team behind them, someone watching the back.
          const at = { x: u.x[g], z: u.z[g] };
          const place = (dx: number, dz: number, face = WEST) => ({ x: at.x + dx, z: at.z + dz, layer: 0, face, scan: 0.7 });
          m.station(
            sim,
            'gunguard',
            ENEMY,
            [
              [UnitKind.Rifleman, m.many(4)],
              [UnitKind.AT, 1],
            ],
            [place(-4.5, -2), place(-4.5, 2), place(-1, -4, Math.PI), place(-1, 4, 0), place(3, 0.5, EAST), place(-3, 0)],
          );
        }
        const column = m.muster(sim, 'column', PLAYER, west, EAST, [
          [UnitKind.Tank, 2],
          [UnitKind.ArmoredCar, 1],
          [UnitKind.Rifleman, 6],
          [UnitKind.Marksman, 1],
        ]);
        m.begin(sim, 2, 'command', column, west, [m.group('garrison'), column]);
        m.say(sim, 'The relief column is at your west gate: two tanks and an armored car. The enemy guns are north-east and south-east of you.');
      }
    } else {
      const guns = m.group('guns');
      m.marker = guns.length ? { x: u.x[guns[0]], z: u.z[guns[0]] } : null;
      // Keep them firing at whatever still stands nearest.
      if ((sim.tick - m.since) % (15 * TICK_RATE) === 0) {
        for (const g of guns) {
          const near = sim.structures
            .filter((s) => s.owner === PLAYER && !STRUCTURE_DEFS[s.kind].trap && s.kind !== 'hq')
            .map((s) => ({ s, d: Math.hypot(centre(s).x - u.x[g], centre(s).z - u.z[g]) }))
            .sort((a, b) => a.d - b.d || a.s.id - b.s.id)[0];
          const s = near?.s ?? sim.economy.hqOf(PLAYER);
          if (s) sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: [g], structure: s.id });
        }
      }
      if (guns.length === 0) {
        m.settle(0, false);
        m.settle(1, true);
        m.settle(2, m.seconds(sim) <= 180);
        sim.finish('victory', 'Both guns are silent. The outpost held.');
        return;
      }
      if (m.seconds(sim) > 180) m.settle(2, false);
    }
    // Hands on the gun.
    if (m.stage >= 1 && sim.structures.some((s) => s.owner === PLAYER && s.kind === 'guntower' && s.manualUntil > sim.tick)) {
      m.vars.gun = (m.vars.gun ?? 0) + 1;
      if (m.vars.gun >= 15 * TICK_RATE) m.settle(0, true);
    }
    if (!sim.economy.hqOf(PLAYER)) sim.finish('defeat', 'Your HQ was destroyed.');
    else if (sim.commanderOf(PLAYER) < 0) sim.finish('defeat', 'Your Commander was killed.');
  },
};
