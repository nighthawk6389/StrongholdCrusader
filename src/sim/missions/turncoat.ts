import { phaseStartSec } from '../clock';
import { doorPosts, gatePosts, towerPosts, wallPosts } from '../stations';
import { Order, Posture } from '../units';
import { UnitKind } from '../unitTypes';
import { centre, ENEMY, PLAYER, Site, type MissionScript } from './common';
import type { Mission } from './mission';

const base = { x: 62, z: 88 };
const foe = { x: 88, z: 60 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
const R = 10;
const HOLD_SEC = 170;
/** With nothing left out there that can hit a helicopter, they needn't wait for the light. */
const HOLD_SEC_SOON = 130;
/** When each attack sets off, and what's in it. */
const WAVES: { at: number; kinds: [number, number][]; say: string }[] = [
  { at: 14, kinds: [[UnitKind.Rifleman, 9], [UnitKind.Gunner, 1]], say: 'Infantry from the west. You have their guns now, so use them.' },
  { at: 62, kinds: [[UnitKind.Rifleman, 8], [UnitKind.Engineer, 3], [UnitKind.ArmoredCar, 1]], say: 'Here comes the second group, with engineers. Don’t let them reach the wall.' },
  { at: 112, kinds: [[UnitKind.Rifleman, 9], [UnitKind.Gunner, 2], [UnitKind.Engineer, 2], [UnitKind.ArmoredCar, 2]], say: 'That’s everybody they have left, all at once.' },
];

/** Eight people: those lost on earlier days of a campaign first, then others. */
function prisoners(m: Mission): number[] {
  const others: number[] = [...Array<number>(5).fill(UnitKind.Rifleman), UnitKind.Gunner, UnitKind.Marksman, UnitKind.Engineer];
  const ours = m.missing.slice(0, others.length).map((v) => v.kind);
  for (const k of ours) others.splice(Math.max(0, others.indexOf(k)), 1);
  return [...ours, ...others];
}

export const turncoat: MissionScript = {
  info: {
    key: 'turncoat',
    title: 'Turncoat Guns',
    brief: 'The last fort before the town, with eight of ours locked up in it. Get in, let them out, turn the fort’s own guns round, and hold it until morning.',
    views: 'On foot, gun tower, command',
    bonus: ['Open the cage before the alarm goes up', 'Take all three of their guns', 'Six of the eight prisoners live'],
    seed: 2718,
  },
  stages: [
    {
      title: 'Open the cage',
      text: 'The cage is in the north-east corner of the fort. There’s a drain under the south wall, a breaker outside the north wall, and two alarm boxes inside.',
    },
    {
      title: 'Turn the guns round',
      text: 'The prisoners are group 2, armed with what they could grab. Clear a gun tower or the mortar pit, then send somebody to it to turn it on them. Two will do; three is better.',
    },
    { title: 'Hold until morning', text: 'Man the gun towers (select one and take control to fire it yourself) and keep the command post standing until the helicopters come.' },
  ],
  base,
  foe,
  map: (seed) => ({
    width: 128,
    height: 128,
    seed,
    rockiness: 0.75,
    wildTrees: 8,
    clearings: [
      { ...foe, r: 16 },
      { ...base, r: 4 },
      { x: 60, z: 60, r: 9 },
    ],
    oases: [{ x: 46, z: 40, r: 3.5 }],
    extraOases: 1,
    oilPatches: 0,
    oil: [
      { x: 70, z: 44 },
      { x: 108, z: 84 },
    ],
    groves: [{ x: 74, z: 98, r: 4 }],
    outcrops: [
      { x: 68, z: 80, r: 1.7 },
      { x: 76, z: 82, r: 1.8 },
      { x: 86, z: 79, r: 1.6 },
      { x: 97, z: 80, r: 1.8 },
      { x: 110, z: 66, r: 1.8 },
      { x: 108, z: 50, r: 1.7 },
      { x: 92, z: 40, r: 1.8 },
    ],
    tint: { hue: -0.02, sat: -0.1, light: -0.05 },
  }),
  sneaking: { 0: 'operators' },

  setUp(m, sim) {
    const E = foe;
    const s = new Site(sim, ENEMY, E);
    s.ring(R, ['west'], [0, 2]);
    s.put('hq', -1, -2);
    s.put('cell', 6, -8);
    s.put('mortar', 5, 4);
    s.put('barracks', -7, -7);
    s.put('generator', 6, 0);
    s.put('floodlight', -8, -4, WEST);
    s.put('floodlight', -8, 4, WEST);
    s.put('floodlight', 4, -5, Math.PI);
    s.put('searchlight', 0, 7, 0);
    s.put('alarm', -7, 1);
    s.put('alarm', 4, -2);
    s.put('breaker', -3, -R - 1);
    s.put('camera', 8, 8, WEST);
    s.put('drums', -5, 7);
    s.put('drums', -4, 7);
    const [a, b] = [s.put('hatch', -14, 20, 0, 0), s.put('hatch', 2, 8, 0, 0)];
    if (a && b) sim.devices.link(a, b);
    const place = (dx: number, dz: number, face: number, scan = 0.8) => ({ x: E.x + dx, z: E.z + dz, layer: 0, face, scan });
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Gunner, 2]], towerPosts(sim, ENEMY, E).slice(0, 2));
    m.station(sim, 'garrison', ENEMY, [[UnitKind.Rifleman, 2]], [...wallPosts(sim, ENEMY, E, WEST, 6).slice(0, 1), ...wallPosts(sim, ENEMY, E, Math.PI, 6).slice(0, 1)]);
    m.station(
      sim,
      'garrison',
      ENEMY,
      [[UnitKind.Rifleman, m.many(6)]],
      [...gatePosts(sim, ENEMY, E, WEST).slice(0, 2), place(5, -5.8, WEST, 1.2), ...doorPosts(sim, ENEMY).slice(0, 1), place(3.8, 3.5, WEST, 1.2), place(-3.5, 4.5, 0, 1.2), place(-3.5, -4.5, EAST), place(7.5, 2.5, Math.PI)],
    );
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x - 9, z: E.z + 14 }, { x: E.x + 10, z: E.z + 14 });
    m.patrol(sim, 'garrison', UnitKind.Rifleman, { x: E.x + 9, z: E.z - 14 }, { x: E.x - 10, z: E.z - 14 });
    m.muster(sim, 'operators', PLAYER, base, EAST, [[UnitKind.Operator, 2]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('night') + 70;
  },

  update(m, sim) {
    const u = sim.units;
    const ops = m.group('operators');
    if (m.stage < 0) {
      const cell = sim.structures.find((s) => s.kind === 'cell')!;
      m.goal = [cell.id, ...sim.structures.filter((s) => s.owner === ENEMY && (s.kind === 'guntower' || s.kind === 'mortar')).map((s) => s.id)];
      m.marker = centre(cell);
      m.begin(sim, 0, 'foot', ops, base);
      m.say(sim, 'There are eight of ours in a cage in the north-east corner. Let them out, and they’ll fight with you.');
    }
    const [cage, ...guns] = m.goal;
    const left = guns.map((id) => sim.structureById(id)).filter((s) => !!s);
    const taken = left.filter((s) => s.owner === PLAYER).length;
    if (m.stage === 0) {
      if (m.alarm) m.settle(0, false);
      const cell = sim.structureById(cage);
      if (!cell || !sim.devices.works(cage)) {
        m.settle(0, !m.alarm);
        const at = { x: foe.x + 5.5, z: foe.z - 5.5 };
        const found = m.missing.length;
        const men = m.muster(sim, 'prisoners', PLAYER, at, WEST, prisoners(m).map((k): [number, number] => [k, 1]));
        for (const i of men) {
          sim.vision.quiet.add(i);
          u.posture[i] = Posture.Kneel;
        }
        const lead = ops.find((i) => u.order[i] === Order.Control) ?? ops[0];
        if (lead !== undefined) sim.enqueue({ type: 'follow', owner: PLAYER, ids: men, leader: lead });
        sim.emit({ type: 'device', what: 'freed', kind: 'cell', id: cage, owner: PLAYER, x: at.x, z: at.z });
        m.begin(sim, 1, 'command', [], base, [ops, men]);
        m.say(sim, found ? 'They’re out, and there are faces you know among them. Now for the guns.' : 'They’re out, and they’ve found some rifles. Now for the guns.');
      } else if (ops.length === 0) sim.finish('defeat', 'Nobody reached the prisoners.');
    } else if (m.stage === 1) {
      const need = Math.min(2, left.length);
      const next = left.filter((s) => s.owner !== PLAYER).sort((p, q) => m.count(sim, ENEMY, centre(p), 6) - m.count(sim, ENEMY, centre(q), 6) || p.id - q.id)[0];
      m.marker = next ? centre(next) : null;
      m.note = { text: `Guns turned round: ${taken} of ${need}`, good: taken > 0 };
      if (taken >= need) {
        // With two of its guns gone the rest of the fort is theirs in name only.
        for (const s of [...sim.structures]) if (s.owner === ENEMY && Math.max(Math.abs(centre(s).x - foe.x - 0.5), Math.abs(centre(s).z - foe.z - 0.5)) <= R + 2 && !guns.includes(s.id) && s.id !== cage) sim.devices.capture(s, PLAYER);
        sim.economy.player(PLAYER).mains = 20;
        sim.economy.allocatePower();
        const hq = sim.economy.hqOf(PLAYER);
        m.marker = hq ? centre(hq) : null;
        const men = m.group('prisoners');
        sim.vision.quiet.clear();
        // A campaign ends with everybody who's left.
        const friends = m.waiting.length ? m.muster(sim, 'friends', PLAYER, { x: foe.x + 1, z: foe.z + 5 }, WEST, m.waiting.map((v): [number, number] => [v.kind, 1])) : [];
        m.begin(sim, 2, 'command', [...ops, ...men, ...friends], foe, friends.length ? [ops, men, friends] : [ops, men]);
        m.vars.sent = 0;
        m.say(sim, friends.length ? 'The guns are yours, and the rest of your squad is over the wall. Now they want their fort back. Hold on until the helicopters come.' : 'The guns are yours. Now they want their fort back. Hold on until the helicopters come.');
      }
    } else {
      m.timer = Math.max(0, (m.has('skies') ? HOLD_SEC_SOON : HOLD_SEC) - m.seconds(sim));
      const waves = m.has('leaderless') ? WAVES.length - 1 : WAVES.length;
      const more = 1 + 0.03 * m.group('friends').length;
      const n = m.vars.sent;
      if (n < waves && m.seconds(sim) >= WAVES[n].at) {
        m.vars.sent++;
        const w = WAVES[n];
        const ids = m.muster(sim, 'attack', ENEMY, { x: foe.x - 34, z: foe.z + [0, -10, 6][n] }, EAST, w.kinds.map(([k, c]): [number, number] => [k, c > 2 ? Math.round(m.many(c) * more) : c]));
        sim.combat.startAssault(ids, PLAYER);
        m.say(sim, w.say);
      }
      // First light creeps up on them.
      if (m.timer < 40) sim.holdClock = phaseStartSec('dawn') + 24 * (1 - m.timer / 40);
      const done = m.timer <= 0 || (m.vars.sent >= waves && m.group('attack').length === 0);
      if (!sim.economy.hqOf(PLAYER)) sim.finish('defeat', 'They took the command post back.');
      else if (done) {
        m.settle(1, taken >= 3);
        m.settle(2, m.group('prisoners').length >= 6);
        sim.finish('victory', 'First light, and the fort is still yours.');
      }
    }
    if (m.stage > 0 && m.group('prisoners').length < 6) m.settle(2, false);
    if (m.stage > 0 && taken >= 3) m.settle(1, true);
    if (m.stage > 0 && left.length < 3) m.settle(1, false);
    if (m.stage > 0 && !sim.result && !m.anyone(sim)) sim.finish('defeat', 'You lost them all.');
  },
};
