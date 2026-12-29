import { phaseStartSec } from '../clock';
import type { Sim } from '../sim';
import { STRUCTURE_DEFS } from '../structures';
import { UnitKind } from '../unitTypes';
import { launch, press, rejoin, weakness } from './besiege';
import { attackers, crowd, fortPrize, gunTowers, lookRound, moveIn, muster, rockets, WAYS, type Way } from './camp';
import { centre, ENEMY, PLAYER, type MissionScript } from './common';
import { CAMP, FORT, layFortroad } from './fortGround';
import type { Mission } from './mission';

/**
 * The day after the siege, on the same ground: they want their road back, and what you built (and what you broke) is
 * what you have to hold it with. Every attack has a look at your walls first and comes where they're weakest.
 */

/** Seconds to put the place in order. */
const PREPARE_SEC = 150;
/** The morning goes by a little slower than usual, so that the last of them come at dusk. */
const FROM = 30;
const PACE = 0.56;

interface Wave {
  /** Seconds after the first one. */
  at: number;
  way: Way;
  /** After the fort, not the camp. */
  fort?: boolean;
  kinds: [number, number][];
  say?: string;
}

const { Rifleman, Gunner, Marksman, Engineer, AT, ArmoredCar, Tank, Howitzer } = UnitKind;

const WAVES: Wave[] = [
  { at: 0, way: 'east', fort: true, kinds: [[Rifleman, 8], [Gunner, 1], [Engineer, 2]], say: 'There’s dust on the road in the east. They want the fort first.' },
  { at: 80, way: 'north', kinds: [[Rifleman, 9], [Gunner, 1], [Engineer, 2]], say: 'They’ve come round by the river bed in the north. That way leads to your camp.' },
  { at: 175, way: 'south', kinds: [[Rifleman, 7], [Gunner, 1], [Engineer, 2], [ArmoredCar, 1]], say: 'Two groups at once. One is coming for your camp from the south, with an armored car. The other is on the road, for the fort.' },
  { at: 175, way: 'east', fort: true, kinds: [[Rifleman, 7], [AT, 1], [Engineer, 2]] },
];
/** Everything they have left, wherever you're weakest. */
const LAST_AT = 285;
const LAST: [number, number][] = [[Rifleman, 11], [Gunner, 2], [Marksman, 1], [Engineer, 3]];
const LAST_AWAY: [number, number][] = [[Rifleman, 6], [Engineer, 2]];
/** If they still haven't got anywhere by then, they go home. */
const ENOUGH_SEC = 210;

/** Which way in is the easiest of the three. */
function easiest(sim: Sim): Way {
  const all = (Object.keys(WAYS) as Way[]).map((way) => ({ way, w: weakness(sim, WAYS[way]) }));
  return (all.find((a) => a.w?.open === 'none') ?? all.find((a) => a.w?.open) ?? all[Math.floor(sim.rng.next() * all.length)]).way;
}

function send(m: Mission, sim: Sim, way: Way, kinds: [number, number][], fort: boolean): void {
  const more = crowd(sim);
  const prize = fort ? fortPrize(sim) : null;
  const ids = muster(m, sim, way, [...kinds.map(([k, n]): [number, number] => [k, n > 1 ? m.many(n * more) : n]), ...rockets(m, sim)]);
  launch(m, sim, ids, { at: prize ?? undefined });
}

export const hold: MissionScript = {
  info: {
    key: 'hold',
    title: 'They Want It Back',
    brief: 'The trucks are coming through, and Colonel Haldric wants his road back. Your camp and the fort are just as you left them. Close the holes, man the walls and hold both.',
    views: 'Command',
    bonus: ['Keep the fort as well', 'Lose no building in the camp but walls and traps', 'Lose fewer than twenty soldiers'],
    seed: 4411,
    chapter: true,
  },
  stages: [
    { title: 'Put the place in order', mark: 'Your weakest spot', text: 'The marker shows where they would get in as things stand, and it moves as you build. Close the holes, man the walls and train whoever you can pay for.' },
    { title: 'Hold the road', mark: 'The fort', text: 'Keep the HQ and your Commander safe. The fort will be attacked too: group 2 is there.' },
    { title: 'Everything they have left', mark: 'The fort', text: 'One last push, wherever you’re weakest. Keep the HQ and your Commander safe.' },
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
      [AT, 1],
      [UnitKind.Operator, 2],
    ]);
    const eco = sim.economy.player(PLAYER);
    if (m.has('stores')) eco.funds += 200;
    if (!fortPrize(sim)) m.settle(0, false);
    sim.holdClock = FROM;
    lookRound(m, sim, ['north', 'south'], fortPrize(sim));
  },

  update(m, sim) {
    sim.holdClock = Math.min(phaseStartSec('night') - 4, FROM + sim.elapsed * PACE);
    const haldric = (text: string): void => sim.emit({ type: 'taunt', owner: ENEMY, name: 'Colonel Haldric', text });
    const prize = fortPrize(sim);
    const kept = !!prize;
    m.goal = [prize?.id ?? 0];
    if (m.stage < 0) {
      m.begin(sim, 0, 'command', [], CAMP, [m.group('army'), m.group('fort')]);
      m.say(sim, kept ? 'Haldric’s people are on their way to take the road back. You have two and a half minutes, and two places to look after: your camp and the fort.' : 'Haldric’s people are on their way to take the road back. You have two and a half minutes. There’s nothing left of the fort worth holding, so look after the camp.');
    }
    if (m.stage === 0) {
      lookRound(m, sim, ['north', 'south'], kept ? prize : null);
      m.timer = Math.max(0, PREPARE_SEC - m.seconds(sim));
      if (m.ready || m.timer <= 0) {
        m.vars.sent = 0;
        m.places = [];
        m.begin(sim, 1, 'command', [], CAMP);
        haldric('That’s my road you’re standing on.');
      }
    } else {
      m.marker = kept ? centre(prize) : null;
      while (m.stage === 1 && m.vars.sent < WAVES.length && m.seconds(sim) >= WAVES[m.vars.sent].at) {
        const w = WAVES[m.vars.sent++];
        // (Gun towers get an answer.)
        const guns = !w.fort && w.at > 100 && m.difficulty !== 'easy' && gunTowers(sim) > 0;
        send(m, sim, w.way, guns ? [...w.kinds, [Howitzer, 1]] : w.kinds, !!w.fort);
        if (w.say) m.say(sim, w.say);
        if (guns) {
          m.vars.guns = 1;
          m.say(sim, 'They’ve seen your gun towers and brought a howitzer for them. A mortar pit can hit back. So can you, if you go out.');
        }
      }
      const next = m.stage === 1 ? (WAVES[m.vars.sent]?.at ?? LAST_AT) - m.seconds(sim) : 0;
      m.note = next > 0 ? { text: `More of them in ${Math.ceil(next)} s`, good: next > 40 } : null;
      if (m.stage === 1 && m.seconds(sim) >= LAST_AT) {
        const way = easiest(sim);
        const armour: [number, number][] = m.difficulty === 'easy' ? [[ArmoredCar, 1]] : m.difficulty === 'hard' ? [[Tank, 1], [ArmoredCar, 1]] : [[Tank, 1]];
        if (m.difficulty !== 'easy' && gunTowers(sim) > 0) armour.push([Howitzer, m.difficulty === 'hard' ? 2 : 1]);
        send(m, sim, way, [...LAST, ...armour], false);
        send(m, sim, way === 'north' ? 'south' : 'north', LAST_AWAY, false);
        rejoin(m, sim);
        m.begin(sim, 2, 'command', [], CAMP);
        m.say(sim, `That’s everybody they have left, and they’ve found the weak side of your camp. Most of them are coming from the ${way}.`);
      }
      press(
        m,
        sim,
        (c) => {
          m.say(sim, c.at ? 'They’re through the wall of the fort.' : 'They’re through the wall of your camp.');
        },
        () => fortPrize(sim),
      );
    }

    if (!kept && m.bonus[0] === 'open') {
      m.settle(0, false);
      m.say(sim, 'We’ve lost the fort. Whoever took it will come here next.');
    }
    if (m.losses >= 20) m.settle(2, false);
    if (!sim.economy.hqOf(PLAYER)) return sim.finish('defeat', 'Your HQ was destroyed.');
    if (sim.commanderOf(PLAYER) < 0) return sim.finish('defeat', 'Your Commander was killed.');
    if (m.stage !== 2 || m.seconds(sim) < 5) return;
    if (attackers(m) > 2 && m.seconds(sim) < ENOUGH_SEC) return;
    for (const k of [0, 1, 2]) m.settle(k, true);
    sim.finish('victory', m.bonus[0] === 'won' ? 'They’ve gone home. The road is still yours, and so is the fort.' : 'They’ve gone home. The fort is lost, but the camp held.');
  },

  lost(m, _sim, s) {
    if (Math.hypot(s.tx - CAMP.x, s.tz - CAMP.z) < 45 && !STRUCTURE_DEFS[s.kind].armored && !STRUCTURE_DEFS[s.kind].trap) m.settle(1, false);
  },
};
