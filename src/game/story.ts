import { rankedName, rankFor } from '../sim/service';
import { leaderOf, missionOf, type Campaign, type DayKey } from './campaign';

/** Seven Days East, in the words of the people in it. */
export const CAMPAIGN_TITLE = 'Seven Days East';
export const CAMPAIGN_BLURB =
  'One squad, one story. Break into a fort at night, besiege it in the morning, and go on from there. Whoever falls is gone, the wounded sit a day out, and what you pull off on one day changes the next.';

export interface Line {
  who: string;
  text: string;
}

export interface Scene {
  title: string;
  lines: Line[];
}

const names = (all: { who: number; xp: number }[], max = 3): string => {
  const some = all.slice(0, max).map((m) => rankedName(m.who, rankFor(m.xp)));
  const rest = all.length - some.length;
  if (rest > 0) some.push(`${rest} more`);
  return some.length < 2 ? (some[0] ?? '') : `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]}`;
};

/** What's said before the day begins. */
export function scene(c: Campaign): Scene {
  const key = missionOf(c);
  if (!key) return ending(c);
  const lead = leaderOf(c);
  const me = lead ? rankedName(lead.who, rankFor(lead.xp)) : 'Your squad';
  const has = (k: Campaign['edge'][number]): boolean => c.edge.includes(k);
  const control = (text: string): Line => ({ who: 'Control', text });
  const squad = (text: string): Line => ({ who: me, text });
  const vale = (text: string): Line => (has('captain') ? { who: 'Captain Vale', text } : control(text));
  const fell = c.last?.lost ?? [];
  const dead = fell.filter((l) => l.how === 'killed');
  const gone = fell.filter((l) => l.how === 'missing');
  const mourn: Line[] = [];
  if (dead.length) mourn.push(squad(dead.length === 1 ? `We buried ${names(dead)} this morning.` : `We buried ${names(dead)} this morning. That is too many.`));
  if (gone.length) mourn.push(control(`Nobody saw what became of ${names(gone)}. We are listening on every channel we have.`));

  const say: Record<DayKey, () => Scene> = {
    eve: () => ({
      title: 'A fort on the only road',
      lines: [
        control('Evening. The short version: one road runs through this desert, and Colonel Haldric has put a fort on it. Our column has to come past there the day after tomorrow.'),
        control('The man who holds it for him is known as Old Sarge. In forty years nobody has got through a wall of his.'),
        squad('And we are the ones to do it.'),
        control('Tomorrow. Tonight two of you go in and have a look around. There is a generator, a west gate and a store full of everything he needs. It would be a shame if something happened to them.'),
        squad('To which one?'),
        control('You decide, once you are inside. Whatever you break tonight is still broken tomorrow. Just do not let them ring for help.'),
      ],
    }),
    fort: () => {
      const broken = [has('dark') && 'he spends tonight in the dark', has('charge') && 'there is a charge in his west gate, and you say when', has('burnt') && 'his stores burned until three in the morning'].filter((t): t is string => !!t);
      return {
        title: 'Good morning, Old Sarge',
        lines: [
          ...mourn,
          control(broken.length ? `${mourn.length ? 'It was not for nothing' : "Not a bad night's work"}: ${broken.length < 2 ? broken[0] : `${broken.slice(0, -1).join(', ')}, and ${broken[broken.length - 1]}`}.` : 'So the fort is just as it was. Then we do it the long way.'),
          ...(c.night?.alarm ? [control('They did ring for help, though. More men came up the road before dawn.')] : []),
          squad('What do we have?'),
          control('A camp half an hour down the road, some money, and whoever you can train. The head of the column gets to you tomorrow morning, with armor.'),
          ...(has('burnt') ? [] : [control('One more thing. If you can take his stores in one piece, do. We will be hungry later.')]),
          squad('And he just sits there and lets us build?'),
          control('No. So build a wall as well.'),
        ],
      };
    },
    convoy: () => ({
      title: 'Somebody is feeding them',
      lines: [
        ...mourn,
        control(has('stores') ? 'The fort is ours, and so is everything Old Sarge had put by. Take what you need.' : 'The fort is ours. There is nothing left in it to eat, so tonight you make do.'),
        control('Nobody holds a place like that on his own. A convoy comes through the ridge at night, with a tank to keep it company.'),
        squad('There are two passes. They can only use one at a time.'),
        control('And one of the trucks is their command post. Bring me that one in one piece. Captain Vale has gone ahead to look at what is behind the ridge, and would love something to read.'),
      ],
    }),
    homecoming: () => ({
      title: 'Captain Vale is late',
      lines: [
        ...mourn,
        control('Captain Vale should have been back at noon.'),
        control(has('schedule') ? 'Your command truck was worth the trouble. It has every patrol they walk, hour by hour. It is all on your maps now.' : 'And without that command truck we know no more about them than we did.'),
        control('We picked up their radio an hour ago. They are holding an officer in one of three camps out east.'),
        squad('Then we go and get the captain.'),
        control('At night, and quietly. Be careful out there. Anybody you leave behind, we may never find.'),
      ],
    }),
    storm: () => ({
      title: 'The weather',
      lines: [
        has('captain')
          ? { who: 'Captain Vale', text: 'I owe you all a drink. Until then I have made you a plan, which is more than I had.' }
          : control('The captain is alive. The way out was rough on them, and they will be in a hospital bed for a while.'),
        ...mourn,
        vale('There is a radar station north of here. As long as it turns, nothing of ours can fly. This afternoon a storm comes through.'),
        squad('You want us to walk up to a radar station in broad daylight.'),
        vale('In broad daylight with half the desert in the air. Better than night, if you keep still whenever the wind drops.'),
      ],
    }),
    blackout: () => ({
      title: 'Behind the walls',
      lines: [
        ...mourn,
        control(has('skies') ? 'No radar, no mortar. The first helicopters are in, and your wounded are out.' : 'The radar is gone, but the mortar next to it is not, and my pilots have noticed.'),
        vale('That leaves the fortress. Haldric runs all of this from behind those walls.'),
        squad('They say you can read a newspaper by the lights on it from a mile off.'),
        vale('So turn them off. Then take everybody we have and go in.'),
      ],
    }),
    longshot: () => ({
      title: 'Nobody home',
      lines: [
        ...mourn,
        control('The fortress is ours. Haldric was not in it. He left the night before, with two men dressed as himself.'),
        control(has('papers') ? "They ran so fast that they left their papers. One is a bill from the colonel's driver, unpaid. We paid it. There will be no car." : 'They burned every paper in the building before we got to it. All we know is where he went.'),
        vale('He is in a camp in front of their guns. There is a village on the rise to the west of it, with nobody left in it. I need two people, a good roof, and one shot.'),
        squad('At which of the three?'),
        vale('That is what the telephone is for.'),
      ],
    }),
    turncoat: () => ({
      title: "Everyone who's left",
      lines: [
        ...mourn,
        control(has('leaderless') ? 'Haldric is dead, and out there nobody knows yet who gives the orders now. Let us use that.' : 'Haldric is dead, and they know very well who did it.'),
        vale('One fort is still theirs, with eight of ours in the cage. They are packing up, and they do not mean to take prisoners along.'),
        ...(c.lost.some((l) => l.how === 'missing') ? [control(`We think some of them are yours. ${names(c.lost.filter((l) => l.how === 'missing'))}.`)] : []),
        squad('Then we are all going.'),
        vale(`Two of you go in and open the cage. The rest come over the wall as soon as the guns are ours. Then you hold it until the helicopters come${has('skies') ? ', and they will not wait for the light.' : ' at first light.'}`),
      ],
    }),
  };
  return say[key]();
}

function ending(c: Campaign): Scene {
  const lead = leaderOf(c);
  const me = lead ? rankedName(lead.who, rankFor(lead.xp)) : 'Your squad';
  const found = c.last?.found ?? [];
  const dead = c.lost;
  const stars = c.stars.reduce((n, b) => n + (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1), 0);
  const lines: Line[] = [{ who: 'Control', text: 'That was the last of them. The road is open from here to the coast.' }];
  if (found.length) lines.push({ who: 'Control', text: `And ${names(found)} walked out of that cage on ${found.length === 1 ? 'their own two feet' : 'their own feet'}. I had already written the letter${found.length === 1 ? '' : 's'}.` });
  if (dead.length === 0) lines.push({ who: me, text: 'Seven days, and everybody is here. Count again if you like. I did.' });
  else if (dead.length <= 3) lines.push({ who: me, text: `We would like to stop at the ridge on the way back. For ${names(dead)}.` });
  else lines.push({ who: me, text: `There were more of us when this started. ${names(dead, 4)}. Write that down somewhere.` });
  lines.push({ who: 'Captain Vale', text: stars >= 18 ? 'I have read a lot of reports. Nobody is going to believe this one.' : stars >= 9 ? 'It was not pretty. It was the job, and it is done. Go home.' : 'We got there in the end, and that is the part they will remember. Go home.' });
  return { title: 'The road is open', lines };
}

