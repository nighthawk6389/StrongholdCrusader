import { placeCore, rebuildCastle, stockUp } from '../castle';
import { CYCLE_SEC, phaseStartSec, TICK_RATE } from '../clock';
import { AiCommander } from '../ai';
import type { Sim } from '../sim';
import { campPosts, doorPosts, fittingPosts, gatePosts, manPosts, towerPosts, wallPosts } from '../stations';
import { Res, type Structure } from '../structures';
import { Order } from '../units';
import { UnitKind } from '../unitTypes';
import { means } from './camp';
import { centre, ENEMY, PLAYER, Site, type MissionScript, type Point } from './common';
import { CAMP, FORT, LIE_UP, layFortroad, RING, SPOTS } from './fortGround';
import type { Mission } from './mission';
import { MISSED } from './orders';

/**
 * The rest of the first chapter (see founding.ts for how it begins), in two halves on the same ground: the night, on
 * foot inside Old Sarge's fort, and the siege of it the day after, from the camp you've built. Whatever was done to the
 * fort in the night is still done to it in the morning.
 */

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

const inFort = (x: number, z: number): boolean => Math.max(Math.abs(x - FORT.x - 0.5), Math.abs(z - FORT.z - 0.5)) < RING - 0.5;

interface Fort {
  generator: Structure;
  depot: Structure;
  /** The one that looks down the road at you. */
  gate: Structure;
}

/** The fort as it stands on both days (where the computer commander would have put everything). */
export function buildFort(sim: Sim): Fort {
  const s = new Site(sim, ENEMY, FORT);
  placeCore(sim, ENEMY, FORT.x, FORT.z, true);
  s.ring(RING, ['east', 'west', 'north', 'south']);
  const r = RING - 3;
  s.put('breaker', 5, -7);
  s.put('alarm', -3, 1);
  s.put('floodlight', -r, -5, WEST);
  s.put('floodlight', -r, 5, WEST);
  s.put('searchlight', -r, 2, WEST);
  s.put('floodlight', r, 0, EAST);
  s.put('floodlight', 0, -r, Math.PI);
  s.put('floodlight', 0, r, 0);
  const of = (kind: Structure['kind']): Structure => sim.structures.find((b) => b.owner === ENEMY && b.kind === kind)!;
  return { generator: of('generator'), depot: of('depot'), gate: sim.structures.find((b) => b.owner === ENEMY && b.kind === 'gate' && b.tx === FORT.x - RING)! };
}

// ------------------------------------------------------------------ the night before

/** From ten in the evening to first light. */
const NIGHT_SEC = { easy: 600, normal: 510, hard: 420 };
/** Who is up at that hour: on the walls, at their posts inside, and in each lot on its rounds. It's the first mission of the story, so not many. */
const WATCH = {
  easy: { wall: 0, inside: 3, rounds: 1, yard: 0, scan: 0.35 },
  normal: { wall: 1, inside: 4, rounds: 1, yard: 1, scan: 0.45 },
  hard: { wall: 2, inside: 7, rounds: 2, yard: 1, scan: 0.7 },
};
/** They've sat behind that wall for years and nothing ever came over it: a good deal less sharp than elsewhere. */
export const DROWSY = {
  easy: { keen: 0.5, reach: 0.75 },
  normal: { keen: 0.7, reach: 0.85, checks: 1.1, think: 1.6 },
  hard: { keen: 1.1, reach: 1, checks: 0.75, think: 0.9 },
};
/** In place before it was dark: they set out sooner. */
const EARLY_SEC = 90;
/** What a steady wind leaves of the noise you make. */
const WIND = 0.55;
const FROM = phaseStartSec('night') + 19;
/** Long enough to be back over the wall. */
const LONG_FUSE = 60;

export const eve: MissionScript = {
  info: {
    key: 'eve',
    title: 'A Look Around',
    brief: 'Two operators, one night, inside the fort you’ll have to take tomorrow. Whatever you break tonight stays broken.',
    views: 'On foot',
    bonus: ['Put their generator out of action', 'Hide a charge in the west gate', 'Burn their stores'],
    seed: 4411,
    chapter: true,
  },
  stages: [
    { title: 'Into the fort', mark: 'The fort', text: 'The river bed goes round the north side of the fort, the ditch and the orchards to the south side. Throw a rope over the wall where nobody is looking.' },
    {
      title: 'Break what you can',
      text: 'The generator, the west gate, the stores: each one makes tomorrow easier. Do as many as you dare, in any order, then go back to where you were hiding. First light is at five.',
    },
    { title: 'Back into hiding', text: 'Time to go. Over the wall and back to where you started from.' },
  ],
  base: LIE_UP,
  foe: FORT,
  map: layFortroad,
  hides: SPOTS,
  sneaking: { 0: 'operators', 1: 'operators', 2: 'operators' },

  setUp(m, sim) {
    const fort = buildFort(sim);
    // They start from where they were hiding, and that's where they go back to.
    const lair = SPOTS[m.spot];
    Object.assign(m.base, { x: lair.x, z: lair.z });
    const E = FORT;
    const s = new Site(sim, ENEMY, E);
    // Fuel for the trucks, stacked against the stores.
    const fuel = [[-3, -8], [-3, -7], [-7, -6]].flatMap(([x, z]) => s.put('drums', x, z, 0, ENEMY)?.id ?? []);
    s.put('alarm', 7, 4);
    m.goal = [fort.generator.id, fort.gate.id, fort.depot.id, ...fuel];
    sim.devices.rigs.set(fort.gate.id, false);
    sim.devices.fuseSec = LONG_FUSE;
    sim.ropes.stay = 15 * TICK_RATE;
    const yard = (dx: number, dz: number, face: number, scan = 1.2) => ({ x: E.x + dx, z: E.z + dz, layer: 0, face, scan });
    // (Nobody saw anything during the day: one fewer on the wall, and one fewer in the yard.)
    const n = { ...WATCH[m.difficulty] };
    if (m.has('unseen')) [n.wall, n.inside] = [Math.max(0, n.wall - 1), n.inside - 1];
    const wall = (face: number) => wallPosts(sim, ENEMY, E, face, 6).slice(0, 1).map((p) => ({ ...p, scan: n.scan }));
    m.station(sim, 'guards', ENEMY, [[UnitKind.Gunner, 2]], towerPosts(sim, ENEMY, E).filter((p) => p.x < E.x).map((p) => ({ ...p, face: WEST, scan: n.scan })));
    m.station(sim, 'guards', ENEMY, [[UnitKind.Rifleman, n.wall]], [...wall(0), ...wall(WEST)]);
    const inner = fittingPosts(sim, ENEMY, E);
    const near = (p: Point) => inner.filter((q) => q.layer === 0).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    const [gen, gate, depot] = [fort.generator, fort.gate, fort.depot].map(centre);
    m.station(
      sim,
      'guards',
      ENEMY,
      [[UnitKind.Rifleman, n.inside]],
      [
        // (Backs to what they guard: the one by the generator looks north, the one by the stores and the one at the gate south.)
        yard(gen.x - E.x + 0.5, gen.z - E.z - 2.4, Math.PI, 0.9),
        yard(depot.x - E.x, depot.z - E.z + 3.6, 0, 0.9),
        gatePosts(sim, ENEMY, E, WEST)[0],
        yard(gate.x - E.x + 1, gate.z - E.z + 2.8, 0, 0.9),
        gatePosts(sim, ENEMY, E, WEST)[1],
        ...doorPosts(sim, ENEMY).slice(0, 1),
        near({ x: E.x + 5, z: E.z - 7 }),
        yard(8.5, 3.5, EAST),
        yard(-3.5, 5.5, WEST),
      ],
    );
    // (Too far from the wall to notice every rope that hangs there for a moment.) One lot walks the ground between the wall and the river bed, one the south side, one along the south wall inside.
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 13, z: E.z - 16 }, { x: E.x + 13, z: E.z - 16 }, n.rounds);
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x + 13, z: E.z + 16.5 }, { x: E.x - 13, z: E.z + 16.5 }, n.rounds);
    m.patrol(sim, 'guards', UnitKind.Rifleman, { x: E.x - 7.5, z: E.z + 8.7 }, { x: E.x + 8.5, z: E.z + 8.7 }, n.yard);
    m.muster(sim, 'operators', PLAYER, lair, EAST, [[UnitKind.Operator, 2]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = FROM;
    sim.awareness.hush = WIND;
    Object.assign(sim.vision.wits, DROWSY[m.difficulty]);
  },

  update(m, sim) {
    const u = sim.units;
    const ops = m.group('operators');
    const lair = m.base;
    if (m.stage < 0) {
      m.marker = { x: FORT.x + 0.5, z: FORT.z + 0.5 };
      m.begin(sim, 0, 'foot', ops, lair);
      const way = ['The river bed runs all the way round to the north side of the fort.', 'The west gate is straight ahead, and so are the gunners above it. Go round.', 'Stay in the fields and you come out right under the south wall.'][m.spot];
      m.say(sim, `${way} Be back here before first light. Nobody can come in to get you.`);
    }
    // The night goes by.
    const night = NIGHT_SEC[m.difficulty] + (m.has('early') ? EARLY_SEC : 0);
    const gone = sim.elapsed / night;
    sim.holdClock = gone < 1 ? FROM + (CYCLE_SEC - FROM) * gone : CYCLE_SEC + Math.min(26, sim.elapsed - night);

    // What's done is done.
    const [gen, gate, depot, ...fuel] = m.goal;
    const did = (k: number, line: string): void => {
      if (m.bonus[k] !== 'open') return;
      m.settle(k, true);
      m.vars.deeds = (m.vars.deeds ?? 0) + 1;
      m.say(sim, line);
    };
    if (!sim.structureById(gen) || !sim.devices.works(gen)) {
      if (m.bonus[0] === 'open') {
        sim.economy.player(ENEMY).mains = 0;
        sim.economy.allocatePower();
      }
      did(0, 'Lights out. Bring a piece of it home with you, and they will not get that going again before tomorrow night is over.');
    }
    if (sim.devices.rigs.get(gate)) did(1, 'Charge is in the hinges and nobody will look there. Tomorrow you say when.');
    // (Whichever of the drums it was: the fire takes the lot.)
    const stores = sim.structureById(depot);
    if (stores && fuel.some((id) => !sim.structureById(id))) sim.damageStructure(stores, 1e6, true);
    if (!sim.structureById(depot)) {
      // (Everybody hears that. It's only a warning to them if they knew before.)
      if (m.bonus[2] === 'open' && !m.alarm) m.vars.late = 1;
      did(2, 'We can see that from here. That was everything they had to eat and to shoot with.');
    }

    const deeds = m.vars.deeds ?? 0;
    const lead = ops.find((i) => u.order[i] === Order.Control) ?? ops[0];
    const from = lead === undefined ? lair : { x: u.x[lead], z: u.z[lead] };
    const open = m.goal
      .filter((_, k) => m.bonus[k] === 'open')
      .map((id) => sim.structureById(id))
      .filter((s): s is Structure => !!s)
      .map(centre)
      .sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
    if (m.stage === 0 && (deeds || ops.some((i) => u.layer[i] === 0 && inFort(u.x[i], u.z[i])))) m.begin(sim, 1, 'command', [], FORT);
    if (m.stage === 1 && (deeds === 3 || m.alarm)) m.begin(sim, 2, 'command', [], lair);
    if (m.stage === 1) [m.marker, m.places] = [open[0] ?? lair, [...open.slice(1), lair]];
    if (m.stage === 2) [m.marker, m.places] = [lair, open];

    const fuse = Math.min(...[...sim.devices.fuses.values()].map((at) => (at - sim.tick) / TICK_RATE));
    const rest = night - sim.elapsed;
    m.note = Number.isFinite(fuse)
      ? { text: `The stores go up in ${Math.ceil(fuse)} s, or as soon as you’re ${ops.length > 1 ? 'both ' : ''}back`, good: fuse < 8 }
      : rest < 120
        ? { text: rest > 0 ? `First light in ${Math.ceil(rest)} s` : 'It’s getting light: they can see you', good: false }
        : null;

    if (ops.length === 0) return sim.finish('defeat', deeds ? 'Neither of them came back. What they did in there still counts.' : 'Neither of them came back.');
    // Everybody home, and nothing left that's about to go off: they leave, unless you walk away again.
    for (const i of ops) if (Math.hypot(u.x[i] - lair.x, u.z[i] - lair.z) > 14) m.vars[`out${i}`] = 1;
    const out = m.check(sim, lair, 6, ops, ops.length, 'Way out');
    m.spots = m.stage >= 1 ? [out] : [];
    // (Nobody has to sit there watching a fuse burn down.)
    const burning = Number.isFinite(fuse);
    if (out.done && burning) for (const [id, at] of sim.devices.fuses) sim.devices.fuses.set(id, Math.min(at, sim.tick + 10));
    const early = deeds === 0 && !m.alarm && rest >= 0;
    if (out.done && (early || burning)) [out.done, out.hint] = [burning, burning ? 'Everybody is out: there it goes' : 'Not yet: break something first'];
    const home = out.done && !burning;
    if (!home) m.vars.home = 0;
    else {
      m.vars.home ||= sim.tick;
      // (One who has only been waiting there gets longer to decide. Once the stores are gone there's nothing left to go back for.)
      const left = (m.bonus[2] !== 'open' ? 4 : ops.some((i) => m.vars[`out${i}`]) ? 6 : 20) - (sim.tick - m.vars.home) / TICK_RATE;
      m.note = { text: `Leaving in ${Math.max(0, Math.ceil(left))} s. Walk away if you’re not done`, good: true };
      out.hint = `Leaving in ${Math.max(0, Math.ceil(left))} s`;
      if (left > 0) return;
      const quiet = m.alarm ? '' : ' They still don’t know that anybody was there.';
      sim.finish('victory', `${['You got out, but the fort is as it was.', 'One thing less to worry about tomorrow.', 'Two things less to worry about tomorrow.', 'All three. They’ll have a bad morning.'][deeds]}${quiet}`);
    }
  },
};

// ------------------------------------------------------------------ the siege

/** Seconds from the start until it's dark for the second time. */
const START = 45;
const SECOND_NIGHT = CYCLE_SEC + phaseStartSec('night') - START;
/** What comes in overnight, on top of what's in your stores: at least so much is there in the morning, and full stores (twice that) get nothing more. */
const TRUCKS = {
  funds: [250, 450],
  stock: [[Res.Timber, 60, 120], [Res.Concrete, 60, 80], [Res.Steel, 14, 24], [Res.Rifle, 4, 6], [Res.Produce, 20, 50]] as const, // prettier-ignore
};
const load = (have: number, n: number, least: number): number => Math.max(have, least, Math.min(have + n, least * 2));
/** What a camp may have put by without Old Sarge losing any sleep over it, what each step beyond that is, and how many he can do something about. */
const MODEST = 1500;
const STEP = 350;
const STEPS = { easy: 3, normal: 9, hard: 11 };
/** How ready he is for you, going by what you've put by. (Whoever burned his stores burned half of that too.) */
export const readiness = (means: number, difficulty: keyof typeof STEPS, burnt: boolean): number =>
  Math.min(STEPS[difficulty], Math.max(0, Math.floor((means - MODEST) / STEP))) >> (burnt ? 1 : 0);
/** Riflemen who come along because nobody could touch your camp. */
const VOLUNTEERS = 4;

export const fort: MissionScript = {
  info: {
    key: 'fort',
    title: 'The Fort on the Road',
    brief: 'The same fort your people were in last night, by day. Build an army in your camp down the road and take it from Old Sarge.',
    views: 'Command',
    bonus: ['Take the fort before the second night', 'Take their stores in one piece', 'Lose fewer than twenty soldiers'],
    seed: eve.info.seed,
    chapter: true,
  },
  stages: [
    { title: 'Raise an army', mark: 'Their HQ', text: 'Build, train soldiers and see to your own walls: they’ll come for you too. The fort is east along the road. To win, destroy its HQ or kill their Commander.' },
    { title: 'The first night', mark: 'Their HQ', text: 'Darkness hides an army as well as a man. Destroy the HQ in the fort, or kill their Commander.' },
    { title: 'Take the fort', mark: 'Their HQ', text: 'The column has reached your camp, and its tanks are yours to use. Destroy the HQ in the fort, or kill their Commander.' },
  ],
  base: CAMP,
  foe: FORT,
  map: layFortroad,
  builds: 'base',
  battle: 'sarge',

  setUp(m, sim) {
    // Yours.
    const P = CAMP;
    const eco = sim.economy.player(PLAYER);
    if (m.castle) {
      // The camp you built yesterday, and what the first trucks have brought in overnight.
      rebuildCastle(sim, PLAYER, m.castle);
      eco.funds = load(eco.funds, TRUCKS.funds[0], TRUCKS.funds[1]);
      for (const [r, n, least] of TRUCKS.stock) eco.stock[r] = load(eco.stock[r], n, least);
    } else {
      placeCore(sim, PLAYER, P.x, P.z, false);
      const s = new Site(sim, PLAYER, P);
      s.put('breaker', -6, -7);
      s.put('floodlight', 4, 3, EAST);
      s.put('floodlight', -5, -1, WEST);
      stockUp(sim, PLAYER, { timber: 60, concrete: 60, funds: 250 });
      eco.stock[Res.Rifle] = 6;
      eco.stock[Res.Steel] = 24;
    }
    if (m.kit.includes('supplies')) {
      eco.funds += 250;
      eco.stock[Res.Concrete] += 40;
      eco.stock[Res.Steel] += 30;
    }
    sim.economy.recount();
    sim.economy.spawnArrivals(PLAYER, Math.max(10, Math.min(m.castle?.people ?? 0, eco.housing)));
    m.muster(sim, 'boss', PLAYER, { x: P.x - 3.5, z: P.z + 0.5 }, EAST, [[UnitKind.Commander, 1]]);
    // (Those you trained yesterday keep watch at the camp.)
    if (m.castle?.troops.length) manPosts(sim, m.muster(sim, 'camp', PLAYER, { x: P.x + 3, z: P.z + 3 }, EAST, m.castle.troops), campPosts(sim, PLAYER, P, RING, EAST));
    m.muster(sim, 'army', PLAYER, { x: P.x + 11, z: P.z }, EAST, [
      [UnitKind.Rifleman, 10 + (m.has('volunteers') ? VOLUNTEERS : 0)],
      [UnitKind.Gunner, 2],
      [UnitKind.Marksman, 2],
      [UnitKind.Engineer, 2],
      [UnitKind.AT, 1],
      [UnitKind.Operator, 2],
    ]);

    // Theirs, less whatever it lost in the night.
    const { generator, depot, gate } = buildFort(sim);
    m.goal = [depot.id, gate.id, generator.id];
    const [dark, charge, burnt] = [m.has('dark'), m.has('charge'), m.has('burnt')];
    const foe = sim.economy.player(ENEMY);
    stockUp(sim, ENEMY, burnt ? undefined : { timber: 100, concrete: 60, funds: { easy: 0, normal: 250, hard: 500 }[m.difficulty] });
    if (burnt) {
      // (Something to eat until the timber for new ones arrives: see `update`.)
      foe.funds = 200;
      foe.stock[Res.Produce] = 60;
      foe.stock[Res.Timber] = 0;
      foe.stock[Res.Concrete] = 20;
      foe.stock[Res.Steel] = 0;
      foe.stock[Res.Rifle] = 2;
      sim.removeStructure(depot);
      m.settle(1, false);
    } else {
      foe.stock[Res.Rifle] = m.many(4);
      foe.stock[Res.MG] = 1;
      foe.stock[Res.Steel] = 30;
    }
    sim.economy.spawnArrivals(ENEMY, 12);
    sim.spawnUnit(UnitKind.Commander, ENEMY, FORT.x + 3.5, FORT.z + 0.5, WEST);
    // He has watched you fill your stores all day, and he can guess what comes out of them: rockets, mines on the road, tanks
    // of his own. All of that is for the fort: he doesn't send it out when he comes for your camp.
    const ready = readiness(means(sim), m.difficulty, burnt);
    m.vars.ready = ready;
    if (ready) mineRoad(sim, ready > 2 ? 2 : 1);
    if (ready > 3) new Site(sim, ENEMY, FORT).put('mortar', -5, 4);
    const men = Math.max(6, m.many(12) - Math.min(MISSED, m.night?.kills ?? 0)) + (m.night?.alarm ? m.many(6) : 0);
    const kinds: [number, number][] = [[UnitKind.Gunner, 2], [UnitKind.Marksman, 1], [UnitKind.Engineer, 2], [UnitKind.Rifleman, men]];
    if (!burnt && m.difficulty !== 'easy') kinds.push([UnitKind.AT, 1]);
    const ids = m.muster(sim, 'garrison', ENEMY, { x: FORT.x - 5, z: FORT.z + 1 }, WEST, kinds);
    if (ready) {
      ids.push(...m.muster(sim, 'garrison', ENEMY, { x: FORT.x - 5, z: FORT.z - 4 }, WEST, [[UnitKind.AT, ready], [UnitKind.Rifleman, ready]]));
      // (Tanks are what stops tanks: they wait in front of the west gate.)
      const tanks = ready > 1 ? m.muster(sim, 'garrison', ENEMY, { x: FORT.x - 15, z: FORT.z - 3 }, WEST, [[UnitKind.Tank, Math.min(3, ready >> 1)]]) : [];
      for (const i of [...ids.slice(-2 * ready), ...tanks]) commander(sim)?.homeGuard.add(i);
    }
    manPosts(sim, ids, campPosts(sim, ENEMY, FORT, RING, WEST));
    if (m.difficulty !== 'easy') m.muster(sim, 'garrison', ENEMY, { x: FORT.x - 16, z: FORT.z + 5 }, WEST, [[UnitKind.ArmoredCar, 1]]);
    if (dark) {
      // Not a lamp in the place until they've mended it, whatever else they have.
      sim.devices.out.set(generator.id, (CYCLE_SEC - START + 20) * TICK_RATE);
      foe.mains = 0;
    }
    if (charge) sim.devices.rigs.set(gate.id, true);
    if (burnt) commander(sim)?.wait(90);
    sim.startSec = START;
    sim.defender = PLAYER;
  },

  action(m, sim) {
    const gate = sim.structureById(m.goal[1]);
    return gate && sim.devices.rigs.get(gate.id) ? 'Blow their west gate' : null;
  },

  act(m, sim) {
    const gate = sim.structureById(m.goal[1]);
    if (!gate || !sim.devices.rigs.get(gate.id)) return;
    sim.devices.blow(gate, PLAYER);
    m.vars.blown = sim.tick;
    m.say(sim, 'There goes the west gate. In you go!');
  },

  update(m, sim) {
    const hq = sim.economy.hqOf(ENEMY);
    m.marker = hq ? centre(hq) : null;
    const dark = m.has('dark');
    const foe = sim.economy.player(ENEMY);
    if (dark && foe.mains === 0 && sim.elapsed > CYCLE_SEC - START + 20) foe.mains = null;
    const sarge = (text: string): void => sim.emit({ type: 'taunt', owner: ENEMY, name: 'Old Sarge', text });
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], CAMP);
      m.clue = [nightWork(m), m.vars.ready ? `He saw how much you’ve put by: expect rockets on the walls and mines on the road${m.vars.ready > 1 ? ', and tanks in front of the west gate. Send infantry with rockets ahead of your own' : ''}.` : ''].filter(Boolean).join(' ');
      m.say(sim, m.castle ? 'Morning. My first trucks came in overnight. The rest of the column is a day behind, so until then it’s you and whoever you can train.' : 'Your camp is up. The column is a day behind you, so until then it’s you and whoever you can train.');
    }
    // He has noticed.
    if (!m.vars.noticed && sim.elapsed > 22) {
      m.vars.noticed = 1;
      if (m.vars.ready > 2) sarge('I counted your trucks yesterday, kid. You went shopping, so I went shopping too.');
      else if (dark) sarge('Somebody had the lid off my generator last night. That was you, kid, wasn’t it?');
      else if (m.has('burnt')) sarge('My coffee was in those stores, kid. All of it.');
      else if (m.night?.alarm) sarge('Your people were in my yard last night. So I sent for a few more of mine.');
    }
    if (m.has('burnt') && !m.vars.timber && sim.elapsed > 45) {
      m.vars.timber = 1;
      foe.stock[Res.Timber] += 70;
    }
    if (m.vars.blown && !m.vars.cursed && sim.tick - m.vars.blown > 70) {
      m.vars.cursed = 1;
      sarge('My gate! Who hangs a charge in a gate? That’s just rude.');
    }
    if (m.stage === 0 && sim.cycle.phase === 'night') {
      m.begin(sim, 1, 'command', [], CAMP);
      m.clue = dark ? 'Their floodlights and searchlight are dead: nobody on that wall sees you until you’re close.' : 'Their lights are on. Stay out of the beams, or shoot the lamps out.';
      m.say(sim, dark ? 'It’s dark, and thanks to you it stays dark over there. If you want to go in, this is the night for it.' : 'It’s dark. Their searchlights are on, so watch where you walk.');
    }
    if (m.stage === 1 && sim.cycle.day > 0) {
      const west = { x: 8, z: 92 };
      const kinds: Record<Mission['difficulty'], [number, number][]> = {
        easy: [[UnitKind.Tank, 2], [UnitKind.Rifleman, 10], [UnitKind.Engineer, 2]],
        normal: [[UnitKind.Tank, 1], [UnitKind.ArmoredCar, 1], [UnitKind.Rifleman, 8], [UnitKind.Engineer, 2]],
        hard: [[UnitKind.Tank, 1], [UnitKind.Rifleman, 6], [UnitKind.Engineer, 1]],
      };
      const ids = m.muster(sim, 'column', PLAYER, west, EAST, kinds[m.difficulty]);
      sim.enqueue({ type: 'move', owner: PLAYER, ids, x: CAMP.x - 14, z: CAMP.z + 2 });
      m.begin(sim, 2, 'command', [], CAMP, [m.group('army'), ids]);
      m.say(sim, 'Morning. The head of the column has reached your camp, and the tanks are with it. They’re group 2. Now go and get that fort.');
    }

    // The three goals.
    const depot = sim.structureById(m.goal[0]);
    if (!depot) m.settle(1, false);
    if (sim.elapsed >= SECOND_NIGHT) m.settle(0, false);
    if (m.losses >= 20) m.settle(2, false);

    if (!sim.economy.hqOf(PLAYER)) return sim.finish('defeat', 'Your HQ was destroyed.');
    if (sim.commanderOf(PLAYER) < 0) return sim.finish('defeat', 'Your Commander was killed.');
    const won = !hq ? 'Their HQ is down. The fort is yours, and so is the road.' : sim.commanderOf(ENEMY) < 0 ? 'Their Commander is dead. The fort is yours, and so is the road.' : null;
    if (!won) return;
    for (const k of [0, 1, 2]) m.settle(k, true);
    sim.finish('victory', won);
  },
};

/** Mines across the road and the ground beside it, in front of the west gate. */
function mineRoad(sim: Sim, rows: number): void {
  const s = new Site(sim, ENEMY, FORT);
  for (let k = 0; k < rows; k++) for (let dz = -6; dz <= 6; dz++) if ((dz + k) % 2 === 0) s.put('mines', -RING - 9 - 3 * k, dz);
}

const commander = (sim: Sim): AiCommander | undefined => sim.controllers.find((c): c is AiCommander => c instanceof AiCommander);

/** What the night has done for today, in a few words. */
function nightWork(m: Mission): string {
  const did = [m.has('dark') && 'their generator is broken', m.has('charge') && 'there is a charge in their west gate', m.has('burnt') && 'their stores are ashes'].filter((t): t is string => !!t);
  if (!did.length) return '';
  const text = did.length < 2 ? did[0] : `${did.slice(0, -1).join(', ')} and ${did[did.length - 1]}`;
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
