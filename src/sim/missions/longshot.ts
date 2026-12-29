import { phaseStartSec, TICK_RATE, TICK_SEC } from '../clock';
import type { Sim } from '../sim';
import { Order } from '../units';
import { UNIT_TYPES, UnitKind } from '../unitTypes';
import { ENEMY, PLAYER, Site, type MissionScript, type Point, type Spot } from './common';
import { AWAY, CAMP, GUNS, layLongshot, LIE_UP, PERCHES, PICKUP } from './longshotGround';
import type { Mission } from './mission';

const base = LIE_UP;
const foe = CAMP;
/** Where the car waits. */
const CAR = { x: foe.x + 11, z: foe.z + 1 };
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

/** Their battery fires at something far away this often, and drowns out everything for this long. */
const SALVO_SEC = 17;
const DIN_SEC = 3.4;

/** What the officers stand by, in the order they're set out, and as Control puts it. */
const HAUNTS = ['the fire', 'the hut', 'the path between them'];
/** How far off a marksman can be of any use, and how long they have to have settled. */
const FAR = 33.5;
const SETTLE_SEC = 1.2;
/** Round each of the places to shoot from. */
const PERCH_R = 2.4;

/** Seconds after the shot before anybody sets out after you: if they heard it, and if they have to work it out. */
const HUNT_SEC = { heard: 9, unheard: 38 };

/** An officer in a cap has nothing on to stop a marksman's bullet: a hit that takes this much off him is the end of him. */
const FATAL = 60;

const WITH = ['nobody at his side', 'one man at his side', 'two men at his side'];

/** The battery behind the camp. */
function salvo(m: Mission, sim: Sim): void {
  const guns = m.group('battery');
  const t = (sim.tick * TICK_SEC + SALVO_SEC - 9) % SALVO_SEC;
  guns.forEach((g, k) => {
    if (Math.round((t - k * 0.9) * TICK_RATE) !== 0) return;
    sim.combat.fireShell(g, 153, k ? 100 : 58);
    sim.awareness.din = sim.tick + Math.round((DIN_SEC - k * 0.9) * TICK_RATE);
  });
  if (guns.length === 0) m.note = null;
  else if (sim.tick < sim.awareness.din) m.note = { text: 'Their guns are firing: nobody hears a shot now', good: true };
  else m.note = { text: `Their guns fire again in ${Math.ceil(SALVO_SEC - t)} s`, good: false };
}

/** Which of the officers' three places the marksman could shoot at from where he is now. */
function overlooks(m: Mission, sim: Sim, shot: number): boolean[] {
  const u = sim.units;
  return m.sites.map((p) => {
    if (Math.hypot(p.x - u.x[shot], p.z - u.z[shot]) > FAR) return false;
    return sim.map.clearLine(u.x[shot], sim.combat.shootY(shot), u.z[shot], p.x, sim.map.heightAt(p.x, p.z) + 0.6, p.z);
  });
}

/** Places to shoot from, and what the marksman can see from where he is. (Anywhere else with a view does as well.) */
function perches(m: Mission, sim: Sim, shot: number, still: boolean, good: boolean): Spot[] {
  const u = sim.units;
  const word = !good
    ? `You see ${m.vars.view ?? 0} of the 3 officers from here. Move along a little`
    : !still
      ? 'Good view: stop here'
      : m.mood === 'quiet' || m.mood === 'uneasy'
        ? 'Good view: keep still'
        : 'Good view. Wait until they calm down';
  const list = PERCHES.map((p) => m.check(sim, p, PERCH_R, [shot], 1, p.name, 'Marksman up here'));
  if (good && still && !list.some((s) => s.done)) list.push(m.check(sim, { x: u.x[shot], z: u.z[shot] }, 1.4, [shot], 1, 'Good view'));
  for (const s of list) if (s.done) [s.done, s.hint] = [good, word];
  return list;
}

/** "the fire and the hut" */
const list = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** They work out where it came from: men through the village, then along the road west, a place at a time. */
function hunt(m: Mission, sim: Sim): void {
  if (m.vars.huntAt === undefined || sim.tick < m.vars.huntAt) return;
  const u = sim.units;
  if (!m.vars.hunting) {
    m.vars.hunting = 1;
    m.vars.leg = -1;
    m.muster(sim, 'hunters', ENEMY, { x: foe.x - 13, z: foe.z + 0.5 }, WEST, [[UnitKind.Rifleman, m.many(4)]]);
    m.say(sim, m.vars.heard ? 'They heard that. A search party is coming straight for where you fired from.' : 'They’ve worked out where it came from. A search party is on its way: stay off the road.');
  }
  const men = m.group('hunters');
  if (men.length === 0) return;
  const beat = [{ x: m.vars.fromX, z: m.vars.fromZ }, { x: 62, z: 80 }, { x: base.x, z: base.z - 3 }, { x: 33, z: 84 }, { x: 20, z: 92 }];
  const at = beat[Math.max(0, m.vars.leg)];
  const there = men.some((i) => Math.hypot(u.x[i] - at.x, u.z[i] - at.z) < 5);
  // A good look round at each place, longer where the shot came from.
  if (there && !m.vars.legAt) m.vars.legAt = sim.tick;
  const looked = m.vars.legAt > 0 && sim.tick - m.vars.legAt > (m.vars.leg === 0 ? 14 : 7) * TICK_RATE;
  if (m.vars.leg >= 0 && !looked && sim.tick - m.vars.legFrom < 45 * TICK_RATE) return;
  if (m.vars.leg >= beat.length - 1) return;
  m.vars.leg++;
  m.vars.legAt = 0;
  m.vars.legFrom = sim.tick;
  const to = beat[m.vars.leg];
  sim.enqueue({ type: 'attackMove', owner: ENEMY, ids: [...men], x: to.x, z: to.z });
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
      m.say(sim, 'Haldric is in the car. Stop that car!');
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
    brief: 'One of three officers in that camp is Colonel Haldric. A marksman finds a roof to shoot from, an operator creeps round to find out which one he is, and their own guns cover the shot.',
    views: 'On foot, two specialists',
    bonus: ['No alarm before he is down', 'Nobody dies but the colonel', 'Both come home'],
    seed: 4417,
  },
  stages: [
    {
      title: 'Find a place to shoot from',
      text: 'Get the marksman up high: the tall house at the end of the village (one of theirs is on it), the hut on the bluff in the north, or the water tank in the south.',
    },
    {
      title: 'Find out which one',
      mark: 'Telephone line',
      text: 'Two of the three officers are doubles. Take the operator round behind the camp and tap the telephone line: by the river bed in the north, or the crops in the south.',
    },
    {
      title: 'One shot',
      mark: 'The officers',
      text: 'Back to the marksman. Shoot while their guns are firing, so nobody hears it. Hit the wrong man and the colonel runs for his car.',
    },
    { title: 'Get out', text: 'Both of you to the truck track in the south-west. They’ll come looking, so stay low and off the road.' },
  ],
  base,
  foe,
  map: () => layLongshot(4417),
  sneaking: { 0: 'pair', 1: 'pair', 2: 'pair' },

  setUp(m, sim) {
    const E = foe;
    const s = new Site(sim, ENEMY, E);
    const u = sim.units;
    s.put('house', 3, -6);
    s.put('hub', 4, 3);
    s.put('depot', 0, -8);
    s.put('generator', 7, -2);
    s.put('floodlight', -5, -5, WEST + 0.6);
    s.put('floodlight', -5, 6, WEST - 0.6);
    s.put('floodlight', 2, 0, WEST);
    s.put('floodlight', 1, -3, WEST - 0.5);
    s.put('alarm', -8, 5);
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
      { at: { x: E.x - 3.5, z: E.z + 2.5 }, face: WEST },
      { at: { x: E.x - 1.5, z: E.z - 4.5 }, face: Math.PI + 0.8 },
      { at: { x: E.x - 6.5, z: E.z - 0.5 }, face: EAST, beat: { x: E.x + 0.5, z: E.z - 0.5 } },
    ];
    m.sites = spots.map((p) => (p.beat ? { x: (p.at.x + p.beat.x) / 2, z: p.at.z } : { ...p.at }));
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
    // And one along the edge of the river bed, who can see into it when they look.
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 9, z: E.z - 12 }, { x: E.x + 8, z: E.z - 12 });
    // The village: a pair up and down the road, and a man on the best roof, who would rather be in bed.
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: 63, z: 80 }, { x: 86, z: 80 });
    const [tall] = PERCHES;
    m.station(sim, 'guards', ENEMY, [[UnitKind.Rifleman, 1]], [{ x: tall.x + 1, z: tall.z + 0.5, layer: 1, face: EAST, scan: 1.3 }]);
    const battery = GUNS.flatMap((g) => m.muster(sim, 'battery', ENEMY, g, EAST, [[UnitKind.Howitzer, 1]]));
    for (const g of battery) u.deploy[g] = 1;
    // (Unless somebody has been to see the driver.)
    const car = m.has('papers') ? [] : m.muster(sim, 'car', ENEMY, CAR, EAST, [[UnitKind.ArmoredCar, 1]]);
    // The gunners have their own war, and the driver is asleep.
    sim.enqueue({ type: 'stance', owner: ENEMY, ids: [...battery, ...car], holdFire: true });

    const [shot] = m.muster(sim, 'pair', PLAYER, base, EAST, [[UnitKind.Marksman, 1]]);
    m.muster(sim, 'pair', PLAYER, { x: base.x - 1, z: base.z + 2 }, EAST, [[UnitKind.Operator, 1]]);
    // (He has crept up on people before: he's as hard to make out as the operator, only slower.)
    sim.vision.quiet.add(shot);
    sim.vision.glass.add(shot);
    m.vars.shot = shot;
    m.vars.firedAt = 0;
    m.places = PERCHES.map((p) => ({ x: p.x, z: p.z }));
    sim.enqueue({ type: 'stance', owner: PLAYER, ids: [...m.group('pair')], holdFire: true });
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('night') + 40;
  },

  update(m, sim) {
    const u = sim.units;
    const pair = m.group('pair');
    const c = m.vars.colonel;
    const shot = m.vars.shot;
    const box = sim.structureById(m.goal[0]);
    const tapped = !box || !sim.devices.works(m.goal[0]);
    if (m.stage < 0) {
      m.begin(sim, 0, 'foot', [shot], base, [pair]);
      m.say(sim, 'You’re in the ruins west of the village. The marksman goes first: find somewhere high with a view of the camp.');
    }
    salvo(m, sim);
    for (const o of m.group('officers')) if (u.hp[o] <= UNIT_TYPES[UnitKind.Commander].hp - FATAL) sim.combat.damageUnit(o, 1e6, u.alive[shot] ? shot : -1, true);
    if (pair.length < 2) m.settle(2, false);
    if (m.stage < 3 && m.alarm) m.settle(0, false);
    if ((m.vars.kills ?? 0) > (m.stage === 3 ? 1 : 0) && m.stage < 3 && u.alive[c]) m.settle(1, false);
    if (m.stage === 3 && (m.vars.kills ?? 0) > 1) m.settle(1, false);
    if (u.alive[shot] && !m.vars.hunting && u.lastShot[shot] > m.vars.firedAt) {
      m.vars.firedAt = u.lastShot[shot];
      m.vars.fromX = u.x[shot];
      m.vars.fromZ = u.z[shot];
      if (u.lastShot[shot] >= sim.awareness.din) m.vars.heard = 1;
    }

    const down = m.vars.inCar ? m.group('car').length === 0 : !u.alive[c];
    if (m.stage < 3 && down) {
      m.settle(0, !m.alarm);
      m.vars.flee = 0;
      m.begin(sim, 3, 'command', [], pair.length ? { x: u.x[pair[0]], z: u.z[pair[0]] } : base);
      m.marker = { ...PICKUP };
      m.places = [];
      m.vars.fromX ??= PERCHES[0].x;
      m.vars.fromZ ??= PERCHES[0].z;
      m.vars.huntAt = sim.tick + (m.vars.heard || m.alarm ? HUNT_SEC.heard : HUNT_SEC.unheard) * TICK_RATE;
      m.say(sim, 'That was Haldric. It’s done. Both of you, back west, now.');
    }
    if (m.stage === 0) {
      // Whichever is nearest; anywhere else with a view does as well.
      if (u.alive[shot]) {
        const away = (p: Point): number => Math.hypot(p.x - u.x[shot], p.z - u.z[shot]);
        const near = PERCHES.reduce((a, b) => (away(b) < away(a) ? b : a));
        m.marker = { x: near.x, z: near.z };
        // (Pausing on the way there doesn't count.)
        const still = u.order[shot] !== Order.Move && Math.hypot(u.x[shot] - u.px[shot], u.z[shot] - u.pz[shot]) < 0.01;
        if (sim.tick % 5 === 0) m.vars.view = overlooks(m, sim, shot).filter(Boolean).length;
        const good = (m.vars.view ?? 0) >= 2;
        if (!still || !good) m.vars.still = 0;
        else if (sim.tick % 5 === 0) m.vars.still = (m.vars.still ?? 0) + 5 * TICK_SEC;
        m.spots = perches(m, sim, shot, still, good);
      }
      // (Not while they are after somebody: that would be a poor place to have to start again from.)
      const calm = m.mood === 'quiet' || m.mood === 'uneasy';
      if (tapped || !u.alive[shot] || (m.vars.still >= SETTLE_SEC && calm)) {
        const op = pair.filter((i) => i !== shot);
        if (u.alive[shot]) {
          const view = overlooks(m, sim, shot);
          const see = HAUNTS.filter((_, k) => view[k]);
          const not = HAUNTS.filter((_, k) => !view[k]);
          if (m.vars.still >= SETTLE_SEC) m.say(sim, `Good place. You have ${list(see)} from there${not.length ? `, but not ${list(not)}` : ''}. Now the operator: all their calls go through a box behind the camp.`);
        } else m.say(sim, 'We’ve lost the marksman. Operator, it’s up to you: you’ll have to get close.');
        m.begin(sim, 1, 'foot', op.length ? op : [shot], op.length ? { x: u.x[op[0]], z: u.z[op[0]] } : base);
        if (box) m.marker = { x: box.tx + 0.5, z: box.tz + 0.5 };
      }
    }
    if (m.stage === 1 && (tapped || !pair.some((i) => i !== shot))) {
      m.begin(sim, 2, 'command', u.alive[shot] ? [shot] : [], u.alive[shot] ? { x: u.x[shot], z: u.z[shot] } : base);
      m.marker = { x: foe.x - 4, z: foe.z };
      if (tapped) {
        m.clue = `The colonel has ${WITH[m.vars.men]}.`;
        m.say(sim, `Got it. The real one has ${WITH[m.vars.men]}. The others are for show.`);
      } else m.say(sim, 'We’ll never hear that call now. You’ll have to guess which one he is.');
    }
    if (m.stage < 3) {
      const doubles = m.group('officers').length + (m.vars.inCar ? 1 : 0) < 3;
      if (!m.vars.flee && !down && (doubles || m.alarm)) {
        m.vars.flee = 1;
        sim.awareness.post(c, { x: CAR.x, z: CAR.z, layer: 0, face: EAST, scan: 1 });
        u.order[c] = Order.Idle;
        const gone = m.has('papers') ? ' He doesn’t know yet that it’s gone.' : '';
        m.say(sim, (doubles ? 'Not him. The real one is running for the car on the east side.' : 'The colonel is running for the car on the east side.') + gone);
      }
      if (m.vars.flee) {
        flee(m, sim);
        const [car] = m.group('car');
        const at = m.vars.inCar ? car : c;
        if (at !== undefined && u.alive[at]) m.marker = { x: u.x[at], z: u.z[at] };
      }
    } else hunt(m, sim);
    if (sim.result) return;
    if (pair.length === 0) sim.finish('defeat', m.stage === 3 ? 'The colonel is dead, but nobody came home.' : 'You lost them both.');
    else if (m.stage === 3) {
      const out = m.check(sim, PICKUP, 4.5, pair, pair.length, 'Truck track');
      m.spots = [out];
      if (!out.done) return;
      m.settle(1, true);
      m.settle(2, true);
      sim.finish('victory', 'The colonel is dead, and you’re both gone before they know where to look.');
    }
  },
};
