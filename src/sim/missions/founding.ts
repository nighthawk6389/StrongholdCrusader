import { stockUp } from '../castle';
import { phaseStartSec, TICK_RATE } from '../clock';
import type { Sim } from '../sim';
import { campPosts, manPosts } from '../stations';
import { maxHp, Res, STRUCTURE_DEFS, type StructureKind } from '../structures';
import { UnitKind, UNIT_TYPES } from '../unitTypes';
import { launch, press, retreat } from './besiege';
import { HIDE_R } from '../vision';
import { ENEMY, PLAYER, Site, type MissionScript, type Point } from './common';
import { buildFort, DROWSY } from './fort';
import { CAMP, FORT, layFortroad, RING, SPOTS } from './fortGround';
import type { Mission } from './mission';

/**
 * Where it all begins: a piece of desert down the road from the fort, an HQ and a few crates. Build a camp that can
 * turn scrap into night-ops kits and people into operators, keep the fort's patrols out of it, and get two of them to
 * a hiding place before the night is too far gone. What you've built is the camp you fight from, those you've trained
 * are your operators, and where you hide them is where they set out from that night.
 */

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;
const { Rifleman, Gunner, Marksman, Engineer, Operator } = UnitKind;

/** Seconds until it's too late, and how much of that is night. */
const LIMIT = { easy: 1020, normal: 900, hard: 780 };
const NIGHT = 200;
/** The day begins just after sunrise; the night has only just begun when it ends (the next chapter goes on from there). */
const SUNRISE = 24;
const DARK = phaseStartSec('night');
const LATE = 16;

/** What you begin with. */
const CRATES = {
  easy: { funds: 260, timber: 60, concrete: 25 },
  normal: { funds: 200, timber: 45, concrete: 15 },
  hard: { funds: 160, timber: 36, concrete: 10 },
};

/** This many of them have to be there. */
const PAIR = 2;

/**
 * Whoever comes to see where the smoke is from. They have nothing with them that opens a wall. Each lot comes at a set
 * hour, or sooner once your operators are in place: whoever is quick needn't wait for them.
 */
const RAIDS: { at: number; kinds: [number, number][] }[] = [
  { at: 240, kinds: [[Rifleman, 2]] },
  { at: 410, kinds: [[Rifleman, 4]] },
  { at: 580, kinds: [[Rifleman, 5], [Gunner, 1]] },
];
/** Between one lot and the next, at least. */
const BREATH = 105;
/** They haven't got all day: after this long they go home. */
const STAY = 95;
/** Outside their west gate. */
const GATE: Point = { x: 111, z: 86 };

/** Night-ops kits, among the things an arms factory can make. */
const KIT = STRUCTURE_DEFS.arms.recipes!.findIndex((r) => r.output === Res.NVKit);

const mine = (sim: Sim, ...kinds: StructureKind[]): boolean => sim.structures.some((s) => s.owner === PLAYER && kinds.includes(s.kind));

function operators(sim: Sim): number[] {
  const u = sim.units;
  const out: number[] = [];
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && u.kind[i] === Operator) out.push(i);
  return out;
}

/** The next link missing between an empty piece of desert and two operators, in a sentence (null: it's all there). */
function missing(sim: Sim): string | null {
  const p = sim.economy.player(PLAYER);
  if (!mine(sim, 'lumber')) return 'Start with a lumber camp by the trees: everything here is built with timber.';
  if (!mine(sim, 'orchard', 'ranch')) return 'People have to eat: an orchard on the green ground by the water, or a goat ranch anywhere.';
  if (!mine(sim, 'scrapyard')) return 'A scrap yard brings in steel, and kits are made of steel.';
  if (!mine(sim, 'arms')) return 'Now an arms factory.';
  if (!p.stock[Res.NVKit] && !sim.structures.some((s) => s.owner === PLAYER && s.kind === 'arms' && s.recipe === KIT)) return 'Open the arms factory and have it make night-ops kits.';
  if (!mine(sim, 'armory')) return 'The kits need an armory to go into.';
  if (!mine(sim, 'barracks')) return 'Last, a barracks to train them in.';
  return null;
}

/** What's holding up the training. */
function waiting(sim: Sim, have: number): string {
  const p = sim.economy.player(PLAYER);
  const one = have === 1 ? 'One is ready. ' : '';
  if (!p.stock[Res.NVKit]) return `${one}${p.stock[Res.Steel] < 3 ? 'The factory is waiting for steel: three for each kit.' : 'The factory is working on a kit.'}`;
  const why = sim.economy.recruitBlocker(PLAYER, Operator);
  return why ? `${one}There’s a kit in the armory, but: ${why.toLowerCase()}.` : `${one}There’s a kit in the armory. Open the barracks and train an operator.`;
}

export const founding: MissionScript = {
  info: {
    key: 'founding',
    title: 'Breaking Ground',
    brief: 'An empty piece of desert down the road from the first fort. Build a camp, train two operators in it, and hide them near the fort before the night is too far gone.',
    views: 'Command',
    bonus: ['Have two operators in place before dark', 'Let nobody see them on the way', 'Lose no building to the people from the fort'],
    seed: 4411,
    chapter: true,
  },
  stages: [
    { title: 'Build a camp', text: 'You need timber, food and steel, then an arms factory, an armory and a barracks. They’ll come and look before long, so put a wall round it too.' },
    { title: 'Train two operators', text: 'Each takes a night-ops kit, some money and somebody who has nothing else to do.' },
    {
      title: 'Get them into place',
      text: 'Tonight they go in from where they hide: the river bed is nearest to the stores, the ruined house to the west gate, the farm to the generator. On the way anybody can see them. Lying still in one of those places, nobody will.',
    },
    {
      title: 'Until it’s dark',
      text: 'Your operators stay where they are. Look after the camp: it’s the one you fight from tomorrow, and everything you build now will still be there.',
    },
  ],
  base: CAMP,
  foe: FORT,
  map: layFortroad,
  builds: 'base',
  siege: true,
  hides: SPOTS,

  setUp(m, sim) {
    const s = new Site(sim, PLAYER, CAMP);
    s.put('hq', -2, -2);
    s.put('hub', -7, 2);
    s.put('house', -8, -8);
    s.put('depot', 3, -8);
    s.put('rations', 3, 5);
    // A few crates, and that's all there is until something is made here.
    stockUp(sim, PLAYER);
    const eco = sim.economy.player(PLAYER);
    const c = CRATES[m.difficulty];
    [eco.funds, eco.stock[Res.Timber], eco.stock[Res.Concrete], eco.stock[Res.Steel], eco.stock[Res.Rifle]] = [c.funds, c.timber, c.concrete, 0, 0];
    if (m.kit.includes('supplies')) {
      eco.funds += 250;
      eco.stock[Res.Concrete] += 40;
      eco.stock[Res.Steel] += 30;
    }
    sim.economy.recount();
    sim.economy.spawnArrivals(PLAYER, 9);
    sim.spawnUnit(UnitKind.Commander, PLAYER, CAMP.x + 3.5, CAMP.z + 0.5, EAST);
    m.muster(sim, 'army', PLAYER, { x: CAMP.x + 9, z: CAMP.z }, EAST, [[Rifleman, 6], [Gunner, 1], [Marksman, 1], [Engineer, 1]]);

    // Old Sarge at home. It isn't his turn yet: people on the walls, and two lots walking the ground in between.
    buildFort(sim);
    // (Nobody rings for the whole garrison because of two people in a field.)
    for (const b of sim.structures.filter((x) => x.owner === ENEMY && x.kind === 'alarm')) sim.removeStructure(b);
    Object.assign(sim.vision.wits, DROWSY[m.difficulty]);
    sim.economy.player(ENEMY).mains = 20;
    const ids = m.muster(sim, 'garrison', ENEMY, { x: FORT.x - 5, z: FORT.z + 1 }, WEST, [[Gunner, 3], [Marksman, 2], [Rifleman, m.many(12)]]);
    // (Nobody walks round the outside: what's out there is the two lots below.)
    manPosts(sim, ids, campPosts(sim, ENEMY, FORT, RING, WEST).filter((p) => !p.beat));
    const pair = m.difficulty === 'easy' ? 1 : 2;
    m.patrol(sim, 'rounds', Rifleman, { x: 112, z: 85 }, { x: 82, z: 85.5 }, pair);
    m.patrol(sim, 'rounds', Rifleman, { x: 136, z: 101.5 }, { x: 111, z: 101.5 }, pair);
    if (m.difficulty === 'hard') m.patrol(sim, 'rounds', Rifleman, { x: 122, z: 70 }, { x: 107, z: 69 }, 2);
    sim.holdClock = SUNRISE;
    sim.defender = PLAYER;
  },

  action(m) {
    return m.stage === 3 && m.vars.placed && m.vars.calm ? 'End the day here' : null;
  },

  act(m) {
    if (m.vars.placed && m.vars.calm) m.ready = true;
  },

  lost(m, _sim, { kind }) {
    const def = STRUCTURE_DEFS[kind];
    if (!def.trap && !def.armored && kind !== 'stairs') m.settle(2, false);
  },

  update(m, sim) {
    const u = sim.units;
    const limit = LIMIT[m.difficulty];
    const dusk = limit - NIGHT;
    const t = sim.elapsed;
    sim.holdClock = t < dusk ? SUNRISE + ((DARK - SUNRISE) * t) / dusk : Math.min(DARK + LATE, DARK + (LATE * (t - dusk)) / NIGHT);
    const sarge = (text: string): void => sim.emit({ type: 'taunt', owner: ENEMY, name: 'Old Sarge', text });
    const ops = operators(sim);

    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], CAMP, [m.group('army')]);
      m.say(sim, 'This is the place. There’s wood to the north, water to the south and scrap everywhere. Start with timber and food, and get a wall up before they come to look.');
    }
    const next = missing(sim);
    if (m.stage === 0 && (!next || ops.length)) {
      m.begin(sim, 1, 'command', [], CAMP);
      m.say(sim, 'That’s everything you need. Now train two operators in the barracks.');
    }
    if (m.stage === 1 && ops.length >= PAIR) {
      m.begin(sim, 2, 'command', ops, { x: u.x[ops[0]], z: u.z[ops[0]] }, [m.group('army'), ops]);
      m.say(sim, 'Your two operators are ready. They’re group 2. Keep them off the road, and pick the hiding place that suits what you want to break tonight.');
    }
    m.timer = Math.max(0, limit - t);
    if (m.stage === 0) m.clue = next ?? '';
    if (m.stage === 1) m.clue = next ?? waiting(sim, ops.length);

    raid(m, sim, sarge);
    keepOff(m, sim);

    // In place? (Whichever spot has two of them.)
    const near = SPOTS.map((p) => m.check(sim, p, HIDE_R, ops, PAIR, p.name));
    const k = near.findIndex((s) => s.done);
    m.vars.placed = k + 1;
    if (k >= 0 && t < dusk) m.settle(0, true);
    if (m.stage === 2 && k >= 0) {
      m.begin(sim, 3, 'command', [], SPOTS[k], [m.group('army'), ops]);
      m.say(sim, SPOTS[k].say);
    }
    if (m.stage >= 2) {
      // The nearest one first.
      const from = ops.length ? { x: u.x[ops[0]], z: u.z[ops[0]] } : CAMP;
      const by = [...SPOTS].sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
      [m.marker, m.places] = k >= 0 ? [SPOTS[k], m.stage === 3 ? [] : SPOTS.filter((_, j) => j !== k)] : [by[0], by.slice(1)];
      m.spots = m.stage === 3 && k >= 0 ? [near[k]] : near;
      const left = dusk - t;
      m.clue = ops.length < PAIR ? `You need two of them, and ${ops.length ? 'one is' : 'both are'} gone. ${next ?? waiting(sim, ops.length)}` : k < 0 && m.stage === 3 ? 'They’ve left their hiding place. Two of them have to be there when the day ends.' : '';
      m.note = m.vars.placed
        ? { text: m.vars.calm ? 'All quiet: you can end the day' : 'They’re in place', good: true }
        : left > 0 && left < 150
          ? { text: `Dark in ${Math.ceil(left)} s`, good: false }
          : near.some((s) => s.inside.length > 0)
            ? { text: 'One of them is there. It takes two', good: false }
            : null;
    }
    if (t >= dusk) m.settle(0, false);
    // Seen: by anybody at all, once they've left the camp.
    if (m.bonus[1] === 'open' && ops.some((i) => Math.hypot(u.x[i] - CAMP.x, u.z[i] - CAMP.z) > 30 && sim.vision.suspicion(i) >= 1)) {
      m.settle(1, false);
      m.say(sim, 'They’ve seen one of your operators. From now on they know somebody is out there.');
    }

    if (!sim.economy.hqOf(PLAYER)) return sim.finish('defeat', 'Your HQ was destroyed.');
    if (sim.commanderOf(PLAYER) < 0) return sim.finish('defeat', 'Your Commander was killed.');
    if (t < limit && !m.ready) return;
    if (!m.vars.placed) {
      if (t >= limit) sim.finish('defeat', ops.length >= PAIR ? 'The night is half over, and nobody is in place.' : 'The night is half over, and there’s nobody to send.');
      m.ready = false;
      return;
    }
    for (const k of [1, 2]) m.settle(k, true);
    m.vars.spot = m.vars.placed - 1;
    sim.finish('victory', `The camp stands, and two operators are lying ${SPOTS[m.vars.spot].where}, waiting for the dark.`);
  },
};

/** A few at a time, down the road from the fort. */
function raid(m: Mission, sim: Sim, sarge: (text: string) => void): void {
  const n = m.vars.raids ?? 0;
  const soon = m.stage === 3 && sim.elapsed - (m.vars.raidAt ?? 0) >= BREATH && m.seconds(sim) > 12;
  if (n < RAIDS.length && (soon || sim.elapsed >= RAIDS[n].at)) {
    m.vars.raids = n + 1;
    m.vars.raidAt = sim.elapsed;
    const ids = m.muster(sim, 'raid', ENEMY, GATE, WEST, RAIDS[n].kinds.map(([k, c]): [number, number] => [k, m.many(c)]));
    launch(m, sim, ids);
    if (n === 0) {
      sarge('Smoke on my road? Somebody go and see who is cooking.');
      m.say(sim, 'A few of them are coming down the road to have a look. They’re riflemen, without engineers, so they can’t do anything about a wall.');
    } else m.say(sim, n === 1 ? 'More of them on the road. Word has got around about you.' : 'That’s a lot of people on the road, and they’re in a hurry.');
  }
  press(m, sim);
  if (sim.elapsed - (m.vars.raidAt ?? 0) > STAY) for (const c of m.columns) if (c.phase !== 'out') retreat(sim, c);
  if (m.stage === 3 && !m.vars.calm && m.vars.raids === RAIDS.length && !m.columns.length) {
    m.vars.calm = 1;
    m.say(sim, 'That was the last of them for today. End the day whenever you like, or make use of the light and go on building.');
  }
}

/** Today is not the day for the fort: it can't fall, and whoever tries with an army finds more and more of them. */
function keepOff(m: Mission, sim: Sim): void {
  const hq = sim.economy.hqOf(ENEMY);
  if (hq) hq.hp = maxHp(hq);
  if (sim.tick % TICK_RATE !== 0 || sim.elapsed < (m.vars.angry ?? 0)) return;
  const u = sim.units;
  let n = 0;
  for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && u.kind[i] !== Operator && UNIT_TYPES[u.kind[i]].armed && Math.hypot(u.x[i] - FORT.x, u.z[i] - FORT.z) < 30) n++;
  if (n < 4) return;
  m.vars.angry = sim.elapsed + 45;
  m.say(sim, 'Don’t attack the fort today. There are far more of them in there than you have. Bring your people home, tomorrow is soon enough.');
  const ids = m.muster(sim, 'more', ENEMY, { x: 156, z: 87 }, WEST, [[Rifleman, m.many(8)], [Gunner, 2], [UnitKind.AT, 1]]);
  sim.enqueue({ type: 'attackMove', owner: ENEMY, ids, x: FORT.x - 14, z: FORT.z });
}
