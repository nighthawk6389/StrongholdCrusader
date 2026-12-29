import { rankedName, rankFor } from '../sim/service';
import { UnitKind } from '../sim/unitTypes';
import { castleRows } from './castleReport';
import { SPOTS } from '../sim/missions/fortGround';
import { leaderOf, missionOf, type Campaign, type DayKey } from './campaign';

/** Nine Days East, in the words of the people in it. */
export const CAMPAIGN_TITLE = 'Nine Days East';
export const CAMPAIGN_BLURB =
  'One squad, one story, one castle. Build a camp from nothing and train operators in it, send them into a fort at night, besiege it in the morning, then hold what you have built when they come to take it back. What you build stays built and what you break stays broken. Whoever falls is gone, and every day changes the next.';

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
  const two = c.squad.filter((m) => m.kind === UnitKind.Operator);
  const mourn: Line[] = [];
  if (dead.length) mourn.push(squad(dead.length === 1 ? `We buried ${names(dead)} this morning.` : `We buried ${names(dead)} this morning. That is too many.`));
  if (gone.length) mourn.push(control(`Nobody saw what became of ${names(gone)}. We are listening on every channel we have.`));

  const say: Record<DayKey, () => Scene> = {
    founding: () => ({
      title: 'Nothing here yet',
      lines: [
        control('This is it. An HQ, a few crates, and as much sand as you can carry.'),
        squad('Lovely spot. What is wrong with it?'),
        control('The neighbors. One road runs through this desert, and Colonel Haldric has put a fort on it, half an hour from where you are standing. Our column has to come past there the day after tomorrow.'),
        squad('So we take the fort.'),
        control('Not today, and not with nine of you. Today you build a camp: wood, food, steel, and a wall, because they will see your smoke. And by tonight I need two operators who can get into that fort in the dark.'),
        squad('We do not have any operators.'),
        control('That is what the camp is for. Train two, and hide them somewhere close before the night is too far gone. And build it well. You will be fighting from it for a while.'),
      ],
    }),
    eve: () => ({
      title: 'A fort on the only road',
      lines: [
        ...mourn,
        control(c.last?.key === 'founding' && has('volunteers') ? 'This morning there was nothing there but sand. Now it is a camp, and they could not touch it. Good work.' : 'This morning there was nothing there but sand. Now it is a camp. Good work.'),
        control(`${two.length ? `And ${names(two, 2)} ${two.length === 1 ? 'is' : 'are'} lying ${SPOTS[c.spot ?? 0].where}, waiting for the lights to go out over there` : 'And the two of them are out there, waiting for the lights to go out'}.${has('unseen') ? ' Nobody has any idea.' : ''}`),
        control('The man who holds that fort is known as Old Sarge. In forty years nobody has got through a wall of his. Tomorrow you will have to. So tonight the two of them go in and have a look around.'),
        squad('Only a look?'),
        control('There is a generator, a west gate and a store full of everything he needs. It would be a shame if something happened to them.'),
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
          control(`${!c.castle ? 'A camp half an hour down the road' : castleRows(c.castle, false).some((r) => r.key === 'camp' && !r.good) ? 'The camp you built, though I would do something about that wall' : 'The camp you built, with a wall all round it'}. The first trucks came in overnight, and there is whoever you can train. The head of the column gets to you tomorrow morning, with armor.`),
          ...(has('burnt') ? [] : [control('One more thing. If you can take his stores in one piece, do. We will be hungry later.')]),
          squad('And he just sits there and lets us build?'),
          control(has('volunteers') ? 'No. But you have some people who came to see the camp nobody could touch, and they brought their rifles.' : 'No. He will be over as soon as it is dark, so look after your own walls too.'),
        ],
      };
    },
    hold: () => {
      const holes = c.castle ? castleRows(c.castle).find((r) => r.key === 'fort' && !r.good) : null;
      return {
        title: 'They want it back',
        lines: [
          ...mourn,
          control('The road is open, and the column is on its way through. That was well done.'),
          squad('So now we get some sleep.'),
          control('Not yet. Colonel Haldric is sending everybody he can spare to take that road back. Somebody has to hold it until the column is past the ridge.'),
          squad('Hold it with what?'),
          control(`With what you built. Your camp and the fort are just as you left them${holes ? ', holes and all' : ''}.${has('stores') ? ' And you have his stores to spend.' : ''}`),
          squad(holes ? 'We made those holes ourselves. If I had known, I would have knocked.' : 'Then it was worth being careful with that wall.'),
          control('They will have a good look before they come, and they will come where you are weakest. So have a look first.'),
        ],
      };
    },
    convoy: () => ({
      title: 'Somebody is feeding them',
      lines: [
        ...mourn,
        control(has('road') ? 'They went home without the road, and without the fort. The column is through.' : 'They went home without the road. The fort is a sorry sight, but the column is through.'),
        control('They will be back as soon as they have the people for it. New ones come in every night, with a convoy through the ridge and a tank to keep it company.'),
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
    vigil: () => ({
      title: 'Lights out',
      lines: [
        ...(has('captain')
          ? [vale('I owe you all a drink. Make it tomorrow. I sat in that camp long enough to hear what they have planned for tonight.')]
          : [control('The captain is alive. The way out was rough on them, and they will be in a hospital bed for a while.'), control('But they told us one thing before they fell asleep. It is about tonight.')]),
        ...mourn,
        vale('They are coming for your castle again, and they have learned from you. First the lights, then somebody opens a gate from the inside, and everybody else waits for that in the dark.'),
        squad('That was our idea.'),
        vale('It was a good one. They are bringing two howitzers as well, so sitting behind the wall all night will not do.'),
        ...(has('road') ? [control('No tank, though. Nothing on tracks gets past the fort.')] : []),
        ...(has('shortages') ? [control('And since that convoy never arrived, there are fewer of them.')] : []),
        control('Your people have been busy while you were out. What was damaged has been mended. What was gone is still gone.'),
      ],
    }),
    storm: () => ({
      title: 'The weather',
      lines: [
        has('captain') ? vale('That was the last time we sit and wait for them. I have made you a plan, which is more than I had.') : control('They will not try that again soon. So now it is our turn.'),
        ...(has('guns') ? [control('Your engineers are taking those two howitzers apart. They think there is one good one in there.')] : []),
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
        vale(`So turn them off. Then take everybody we have and go in.${has('guns') ? ' And take that howitzer of yours along.' : ''}`),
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
  if (dead.length === 0) lines.push({ who: me, text: 'Nine days, and everybody is here. Count again if you like. I did.' });
  else if (dead.length <= 3) lines.push({ who: me, text: `We would like to stop at the ridge on the way back. For ${names(dead)}.` });
  else lines.push({ who: me, text: `There were more of us when this started. ${names(dead, 4)}. Write that down somewhere.` });
  lines.push({ who: 'Captain Vale', text: stars >= 24 ? 'I have read a lot of reports. Nobody is going to believe this one.' : stars >= 12 ? 'It was not pretty. It was the job, and it is done. Go home.' : 'We got there in the end, and that is the part they will remember. Go home.' });
  return { title: 'The road is open', lines };
}

