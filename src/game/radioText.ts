import type { RadioMessage } from '../sim/radio';

/** Rough strength, the way you'd say it with your head down. */
export function strength(foot: number, armor: number): string {
  const n =
    foot === 0 ? '' : foot === 1 ? 'one' : foot === 2 ? 'two' : foot < 5 ? 'three or four' : foot < 8 ? 'six or so' : foot < 13 ? 'ten or so' : foot < 21 ? 'more than a dozen' : 'twenty plus';
  if (!armor) return n;
  const v = armor === 1 ? 'armour' : `${armor} vehicles`;
  return n ? `${n} with ${v}` : v;
}

/** The words for a radio message. Everything it can mention is in the message. */
export function radioText(m: RadioMessage): string {
  const d = m.data;
  const pick = (...ways: string[]): string => ways[m.variant % ways.length];
  switch (m.key) {
    case 'ack':
      return acknowledge(m, pick);
    case 'hold':
      return 'Holding here. Nobody leaves their spot.';
    case 'free':
      return 'Free to move again.';
    case 'contact':
      return `Contact, ${d.dir}, ${strength(d.foot ?? 0, d.armor ?? 0)}.`;
    case 'takingFire':
      return pick(`Taking fire from the ${d.dir}. Can’t see them.`, `Shots from the ${d.dir}, nobody in sight.`);
    case 'needAntiTank':
      return pick('Armour on us and nothing to stop it. Need anti-tank here.', 'Need anti-tank up here, now.');
    case 'needPeople':
      return pick('Too many for us. Send reinforcements.', 'We’re outnumbered. Need more people here.');
    case 'needMortar':
      return 'They’re up on the walls. Need mortars or armour on them.';
    case 'needRelief':
      return 'Everyone’s hit. We won’t last here without relief.';
    case 'losses':
      return d.left === 1 ? 'I’m the last one standing here.' : `Down to ${d.left === 2 ? 'two' : 'three'}. Need people.`;
    case 'heavyLosses':
      return d.most ? `Most of the group is down, ${d.left} left. Get us help or get us out.` : `A third of us are down. ${d.left} still fighting. Need people.`;
    case 'leaderDown':
      return d.chief ? 'Leader’s down. I have command of the group.' : pick('Leader’s down. I have the team.', 'We lost our leader. Taking over.');
    case 'newChief':
      return `${d.from} is gone. ${m.call} has command.`;
    case 'arrived':
      return pick('In position.', 'Set.', 'We’re here. Watching our front.');
    case 'clear':
      return pick('Clear.', 'Nothing left moving.', 'Quiet again here.');
    case 'flank':
      return d.first ? `${d.first}, go ${d.side}. We’ll keep their heads down.` : `Two of us going ${d.side}, ${d.dir} side. Rest, keep firing.`;
    case 'fallBack':
      return pick('Can’t hold this. Pulling back in bounds.', 'Falling back, one half at a time. Cover us.');
    case 'fellBack':
      return 'Back in cover. Holding here.';
    case 'reload':
      return pick('Gun’s reloading, cover it.', 'Changing belts.');
    case 'breach': {
      const where = d.dir ? `${d.dir} ${d.what}` : d.what;
      return d.own ? `They’re through the ${where}!` : `Breach! The ${where} is open.`;
    }
  }
}

function acknowledge(m: RadioMessage, pick: (...ways: string[]) => string): string {
  const { order, plan, first, second, teams } = m.data;
  switch (order) {
    case 'follow':
      return pick('On you.', 'Right behind you.');
    case 'attack':
      return pick('Going after them.', 'Target seen. Moving on it.');
    case 'structure':
      return pick('On our way to that building.', 'Building marked. Moving on it.');
    case 'patrol':
      return pick('Taking the patrol.', 'Walking the route.');
    case 'assault':
      return pick('Going for their headquarters.', 'All in. Headquarters is the goal.');
  }
  const advance = order === 'attackMove';
  const verb = advance ? 'advancing' : 'moving';
  switch (plan) {
    case 'run':
      return pick('Running, no stops.', 'At the double.', 'Straight there, no cover.');
    case 'teams':
      return (teams ?? 0) > 2 ? `All ${teams} teams ${verb}. ${first} leads, ${second || 'the rest'} covering.` : `${first} ${verb}, ${second} covering.`;
    case 'halves':
      return pick(`Half ${verb}, half covering.`, 'Leapfrogging up in pairs.');
    case 'alone':
      return pick('Going cover to cover.', 'Alone, so I’m taking it cover to cover.');
    default:
      return advance ? pick('Copy. Advancing.', 'Pushing out.') : pick('Copy. Moving out.', 'On our way.', 'Understood, moving.');
  }
}
