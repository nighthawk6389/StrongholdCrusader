import { CYCLE_SEC, phaseStartSec, TICK_RATE } from '../clock';
import type { Sim } from '../sim';
import { STRUCTURE_DEFS, type StructureKind } from '../structures';
import { UnitKind } from '../unitTypes';
import { launch, press, rejoin } from './besiege';
import { attackers, crowd, fortPrize, lookRound, moveIn, muster, rockets, type Way } from './camp';
import { centre, ENEMY, PLAYER, type MissionScript, type Point } from './common';
import { CAMP, FORT, layFortroad } from './fortGround';
import type { Mission } from './mission';

/**
 * Your castle again, some days on, and this time they come at night, the way you came to theirs: somebody goes for the
 * lights, somebody goes for a gate, and the rest wait outside until it opens. Then the big guns, which no wall helps
 * against: you have to go out and get them.
 */

/** Seconds of evening light to get ready in. */
const PREPARE_SEC = 120;
/** From nightfall to first light. */
const NIGHT_SEC = 360;
const DARK = phaseStartSec('night');

const { Rifleman, Gunner, Marksman, Engineer, Operator, AT, Tank, Howitzer } = UnitKind;

/** When things happen, in seconds after nightfall. */
const GATE_AT = 38;
const FORT_AT = 60;
const GUNS_AT = 130;
const SECOND_AT = 180;
const LAST_AT = 255;
/** How long you have to silence the guns for the star. */
const GUNS_SEC = 150;
/** A shell every so often. */
const SHELL_SEC = 14;

/** Where they can put a gun: near enough to hit the camp, far enough to be a walk. */
const SITES: Point[] = [
  { x: 72, z: 84 },
  { x: 62, z: 116 },
  { x: 68, z: 66 },
  { x: 40, z: 126 },
];

/** Those who come for the lights, and those who come for the gate. */
const THIEVES = { easy: 1, normal: 2, hard: 3 };

function send(m: Mission, sim: Sim, way: Way, kinds: [number, number][], opts: { fort?: boolean; inside?: number } = {}): void {
  const more = crowd(sim) * (m.has('shortages') ? 0.75 : 1);
  const prize = opts.fort ? fortPrize(sim) : null;
  const ids = muster(m, sim, way, [...kinds.map(([k, n]): [number, number] => [k, n > 1 ? m.many(n * more) : n]), ...rockets(m, sim)]);
  const inside = opts.inside ? muster(m, sim, way, [[Operator, opts.inside]]) : [];
  launch(m, sim, ids, { at: prize ?? undefined, inside });
}

/** What the lights hang on, first the easy way. */
const POWER: StructureKind[] = ['breaker', 'generator', 'floodlight', 'searchlight', 'guntower'];

/** Two people with silenced rifles and no interest in anything but the lights. Afterwards they join whoever is fighting. */
function sabotage(m: Mission, sim: Sim): void {
  const ids = m.group('thieves');
  if (!ids.length || sim.tick % 40 !== 0) return;
  const next = POWER.flatMap((kind) => sim.structures.filter((s) => s.owner === PLAYER && s.kind === kind && Math.hypot(s.tx - CAMP.x, s.tz - CAMP.z) < 45));
  const did = m.vars.robbed ?? 0;
  if (!next.length || did >= 3 || m.seconds(sim) > 170) {
    m.columns.push({ ids: [...ids], at: 0, wall: 0, ox: 0, oz: 0, route: [], leg: 0, phase: 'in', from: { x: 14, z: 132 }, still: { x: 0, z: 0, since: sim.elapsed }, since: sim.elapsed, angle: 0, size: ids.length, inside: [], guns: [] });
    sim.combat.startAssault([...ids], PLAYER);
    m.groups.thieves = [];
    return;
  }
  const s = next[did % next.length];
  if (m.vars.after !== s.id) {
    m.vars.after = s.id;
    m.vars.afterSince = sim.tick;
    if (s.kind === 'breaker') sim.enqueue({ type: 'useDevice', owner: ENEMY, ids: [...ids], id: s.id });
    else sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: [...ids], structure: s.id });
  } else if ((s.kind === 'breaker' && sim.devices.blackout.has(PLAYER)) || sim.tick - m.vars.afterSince > 75 * TICK_RATE) m.vars.robbed = did + 1;
}

export const vigil: MissionScript = {
  info: {
    key: 'vigil',
    title: 'Nobody Sleeps',
    brief: 'The food trucks are standing in your castle, and tonight they come to burn them. First the lights, then a gate, then heavy guns. Hold until it gets light.',
    views: 'Command',
    bonus: ['Silence both guns within two and a half minutes', 'Let nobody open a gate of yours', 'Lose fewer than twenty soldiers'],
    seed: 4411,
    chapter: true,
  },
  stages: [
    { title: 'Last light', mark: 'Your weakest spot', text: 'The marker shows where they would get in as things stand. Light the walls, put somebody next to the generator and the gates, and keep a few soldiers ready to go out.' },
    { title: 'Somebody is out there', text: 'They send special forces first, for your lights and for a gate. Everybody else is waiting for that gate to open.' },
    { title: 'The guns', mark: 'Howitzer', text: 'Two howitzers are shelling you, and no wall stops that. Go out and destroy them.' },
    { title: 'Until it gets light', text: 'One last push before the sun is up. Keep the HQ and your Commander safe.' },
  ],
  base: CAMP,
  foe: FORT,
  map: layFortroad,
  builds: 'base',
  siege: true,

  setUp(m, sim) {
    moveIn(m, sim, [
      [Rifleman, 10],
      [Gunner, 2],
      [Marksman, 2],
      [Engineer, 2],
      [AT, 2],
      [Operator, 4],
    ]);
    sim.holdClock = DARK - PREPARE_SEC * 0.45;
    lookRound(m, sim, ['north', 'south'], fortPrize(sim));
  },

  update(m, sim) {
    const u = sim.units;
    const hard = m.difficulty === 'hard';
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], CAMP, [m.group('army'), m.group('fort')]);
      m.say(sim, 'It’ll be dark in two minutes, and their radio has gone quiet. They’re on their way.');
    }
    if (m.stage === 0) {
      lookRound(m, sim, ['north', 'south'], fortPrize(sim));
      m.timer = Math.max(0, PREPARE_SEC - m.seconds(sim));
      sim.holdClock = DARK - m.timer * 0.45;
      if (m.ready || m.timer <= 0) {
        m.vars.dark = sim.elapsed;
        m.marker = null;
        m.places = [];
        m.begin(sim, 1, 'command', [], CAMP);
        m.muster(sim, 'thieves', ENEMY, { x: 14, z: 132 }, 0, [[Operator, THIEVES[m.difficulty]]]);
        m.say(sim, 'It’s dark. Watch your lights and your gates: that’s where they’ll start.');
      }
      return check(m, sim);
    }

    const t = sim.elapsed - m.vars.dark;
    const left = NIGHT_SEC - t;
    sim.holdClock = t < NIGHT_SEC ? DARK + (CYCLE_SEC - DARK) * (t / NIGHT_SEC) : CYCLE_SEC + 5;
    m.note = left > 0 ? { text: `First light in ${Math.ceil(left)} s`, good: left < 90 } : null;
    sabotage(m, sim);
    if (!m.vars.gate && t > GATE_AT) {
      m.vars.gate = 1;
      send(m, sim, 'north', [[Rifleman, 9], [Gunner, 2], [Engineer, 2]], { inside: THIEVES[m.difficulty] });
    }
    if (!m.vars.fort && t > FORT_AT) {
      m.vars.fort = 1;
      if (m.difficulty !== 'easy' && fortPrize(sim)) {
        send(m, sim, 'east', [[Rifleman, 6], [Engineer, 2]], { fort: true });
        m.say(sim, 'They’re at the fort as well.');
      }
    }
    if (m.stage === 1 && t > GUNS_AT) {
      const free = SITES.filter((p) => m.count(sim, PLAYER, p, 20) === 0);
      for (const at of [...free, ...SITES.filter((p) => !free.includes(p))].slice(0, 2)) {
        const face = Math.atan2(CAMP.x - at.x, CAMP.z - at.z);
        const [g] = m.muster(sim, 'guns', ENEMY, at, face, [[Howitzer, 1]]);
        if (g === undefined) continue;
        const post = (a: number, d: number) => ({ x: at.x + Math.sin(face + a) * d, z: at.z + Math.cos(face + a) * d, layer: 0, face: face + a, scan: 0.7 });
        m.station(sim, 'gunguard', ENEMY, [[Rifleman, m.many(3)], [AT, 1]], [post(0.4, 5), post(-0.4, 5), post(1.5, 4), post(-1.5, 4), post(3.1, 4)]);
      }
      m.vars.guns = sim.tick;
      m.begin(sim, 2, 'command', [], CAMP);
      m.say(sim, 'That was a howitzer. There are two of them out there, and they can do this all night. Somebody has to go and stop them.');
    }
    if (!m.vars.second && t > SECOND_AT) {
      m.vars.second = 1;
      send(m, sim, 'south', [[Rifleman, 8], [Gunner, 1], [Engineer, 2]]);
    }
    const guns = m.group('guns');
    if (m.stage >= 2) shell(m, sim);
    if (m.stage === 2 && t > LAST_AT) {
      // (With the fort in your hands, nothing on tracks gets past it.)
      const armour: [number, number][] = m.has('road') || m.difficulty === 'easy' ? [] : [[Tank, 1]];
      send(m, sim, 'east', [[Rifleman, 9], [Gunner, 2], [Marksman, 1], [Engineer, hard ? 3 : 2], ...armour]);
      send(m, sim, 'north', [[Rifleman, 6], [Engineer, 2]]);
      rejoin(m, sim);
      m.begin(sim, 3, 'command', [], CAMP);
      m.say(sim, m.has('road') ? 'Here comes the last of them. On foot: nothing on tracks gets past the fort.' : 'Here comes the last of them, with a tank.');
    }
    if (m.stage >= 2) {
      if (guns.length) {
        m.marker = { x: u.x[guns[0]], z: u.z[guns[0]] };
        m.places = guns.slice(1).map((i) => ({ x: u.x[i], z: u.z[i] }));
        if (sim.tick - m.vars.guns > GUNS_SEC * TICK_RATE) m.settle(0, false);
      } else if (!m.vars.silent) {
        m.vars.silent = 1;
        m.marker = null;
        m.places = [];
        m.settle(0, true);
        m.say(sim, 'Both guns are quiet. Come back in before somebody shuts the gate.');
      }
    }
    press(
      m,
      sim,
      (c, how) => {
        if (how === 'gate') m.say(sim, 'A gate is open, and none of us opened it. They’re coming in!');
        else m.say(sim, c.at ? 'They’re through the wall of the fort.' : 'They’re through the wall of your camp.');
      },
      () => fortPrize(sim),
    );
    for (const id of sim.devices.gates.keys()) if (sim.structureById(id)?.owner === PLAYER) m.settle(1, false);
    if (check(m, sim)) return;
    const done = m.stage === 3 && m.seconds(sim) > 5 && attackers(m) <= 2 && !guns.length;
    if (!done && left > 0) return;
    for (const k of [1, 2]) m.settle(k, true);
    m.settle(0, false);
    sim.finish('victory', done ? 'There’s nobody left out there. You held it through the night.' : 'It’s getting light, and they’re leaving. You held it through the night.');
  },
};

/** Lost, or nothing yet. */
function check(m: Mission, sim: Sim): boolean {
  if (m.losses >= 20) m.settle(2, false);
  if (!sim.economy.hqOf(PLAYER)) sim.finish('defeat', 'Your HQ was destroyed.');
  else if (sim.commanderOf(PLAYER) < 0) sim.finish('defeat', 'Your Commander was killed.');
  return !!sim.result;
}

/** The guns keep at it: whatever stands nearest, walls or not. */
function shell(m: Mission, sim: Sim): void {
  if ((sim.tick - m.vars.guns) % (SHELL_SEC * TICK_RATE) !== 0) return;
  const u = sim.units;
  for (const g of m.group('guns')) {
    const s = sim.structures
      .filter((b) => b.owner === PLAYER && !STRUCTURE_DEFS[b.kind].trap && b.kind !== 'hq')
      .map((b) => ({ b, d: Math.hypot(centre(b).x - u.x[g], centre(b).z - u.z[g]) }))
      .sort((a, b) => a.d - b.d || a.b.id - b.b.id)[0]?.b;
    if (s) sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: [g], structure: s.id });
  }
}
