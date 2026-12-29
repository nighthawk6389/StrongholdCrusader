import { rankedName, rankFor } from '../sim/service';
import { castleMeans } from '../sim/missions/camp';
import { RADIO } from '../sim/missions/common';
import { readiness } from '../sim/missions/fort';
import { UnitKind } from '../sim/unitTypes';
import { castleRows } from './castleReport';
import { SPOTS } from '../sim/missions/fortGround';
import { DAYS_EAST, leaderOf, missionOf, type Campaign, type DayKey } from './campaign';

/**
 * Nine Days East, in the words of the people in it.
 *
 * What holds it together, so that every scene can lean on it: Port Merrin, a town on the coast, is cut off. One road
 * leads there through the desert, Colonel Haldric has closed it to starve the town out, and there's food for nine more
 * days. Major Quill follows with a column of a hundred and twenty trucks of it. You go ahead and open the road: first
 * the fort (Old Sarge holds it for Haldric), then the ridge, the radar, the fortress, the colonel himself, and the last
 * fort before the town. Your castle matters all the way through because the trucks stand behind its walls. Captain Vale
 * is the scout who goes ahead of everybody: there from the second scene on, caught on the fourth day.
 *
 * Every scene says three things, in this order: what came of yesterday, what's in the way now, and what you do about it.
 */
export const CAMPAIGN_TITLE = 'Nine Days East';
export const CAMPAIGN_BLURB =
  'Port Merrin has food for nine more days, and an army sits on the only road there. A hundred and twenty trucks are waiting behind you, and your squad goes ahead to clear the way. Build a camp from nothing, break into a fort at night and besiege it in the morning, then hold what you have built when they want it back. What you build stays built, what you break stays broken, and whoever falls is gone.';

/** How long the town can still wait: said on every day of the campaign. */
export function foodLeft(c: Campaign): string {
  const left = Math.min(DAYS_EAST, DAYS_EAST + 2 - c.day);
  return left < 1 ? 'The road to Port Merrin is open' : left === 1 ? 'Last day of food in Port Merrin' : `Port Merrin has food for ${left} more days`;
}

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

/** Has so much been put by for the siege that Old Sarge gets ready for it, tanks and all? */
const wellOff = (c: Campaign): boolean => !!c.castle && readiness(castleMeans(c.castle), c.difficulty, c.edge.includes('burnt')) > 1;

/** What's said before the day begins. */
export function scene(c: Campaign): Scene {
  const key = missionOf(c);
  if (!key) return ending(c);
  const lead = leaderOf(c);
  const me = lead ? rankedName(lead.who, rankFor(lead.xp)) : 'Your squad';
  const has = (k: Campaign['edge'][number]): boolean => c.edge.includes(k);
  const quill = (text: string): Line => ({ who: RADIO, text });
  const squad = (text: string): Line => ({ who: me, text });
  const captain = (text: string): Line => ({ who: 'Captain Vale', text });
  // (From the day they're caught until somebody has brought them back in one piece, the major speaks for them.)
  const vale = (text: string): Line => (has('captain') ? captain(text) : quill(text));
  const fell = c.last?.lost ?? [];
  const dead = fell.filter((l) => l.how === 'killed');
  const gone = fell.filter((l) => l.how === 'missing');
  const two = c.squad.filter((m) => m.kind === UnitKind.Operator);
  const mourn: Line[] = [];
  if (dead.length) mourn.push(squad(`We buried ${names(dead)} ${key === 'eve' ? 'this evening' : 'this morning'}.${dead.length === 1 ? '' : ' That’s too many.'}`));
  if (gone.length) mourn.push(quill(`Nobody saw what happened to ${names(gone)}. We’re listening on every channel we have.`));

  const say: Record<DayKey, () => Scene> = {
    founding: () => ({
      title: 'Garrison Zero',
      lines: [
        quill('This is Major Quill. I’m two days behind you with a hundred and twenty trucks, and every one of them is full of food.'),
        squad('Who’s it for?'),
        quill('Port Merrin, on the coast. Forty thousand people live there, and there’s one road in. Colonel Haldric has closed it. He wants their harbor, and he’s going to starve them until they hand it over. They have food for nine more days.'),
        squad('And we’re supposed to open that road with a handful of rifles and a patch of sand?'),
        quill('Then build something on the sand. My map calls the place Garrison Zero, because there’s nothing there. By tonight I want a camp with a wall round it. Haldric’s first fort is half an hour up the road, and tomorrow you’ll attack it from that camp.'),
        quill('But first I want two people inside that fort tonight, in the dark, to make tomorrow easier. You have nobody who can do that yet. So train two operators today, and hide them close to the fort before it gets too late.'),
        squad('What if they see us building?'),
        quill('They will. They’ll come and have a look. That’s what the wall is for.'),
      ],
    }),
    eve: () => ({
      title: 'Two people in the dark',
      lines: [
        ...mourn,
        quill(c.last?.key === 'founding' && has('volunteers') ? 'This morning that was a patch of sand. Now it’s a camp, and they came to knock it down and couldn’t touch it. Well done.' : 'This morning that was a patch of sand. Now it’s a camp. Well done.'),
        quill(`${two.length ? `${names(two, 2)} ${two.length === 1 ? 'is' : 'are'} lying ${SPOTS[c.spot ?? 0].where}, close to the fort, waiting for it to get dark` : 'Two operators are lying close to the fort, waiting for it to get dark'}.${has('unseen') ? ' Nobody has any idea they’re there.' : ''} Captain Vale, our scout, has been watching that place for three days. Captain?`),
        captain('The man in charge is called Old Sarge. He’s been building walls for forty years, and nobody has ever got through one. His generator is by the south wall, his stores are in the north, and the gate you’ll want tomorrow is the one facing west.'),
        squad('So what can two people do about all that?'),
        captain('Break things. Switch off the generator and he has no lights tomorrow. Hide a charge in the west gate and it opens when you say so. Burn the stores and he has less to fight with.'),
        quill('Do one of them or do all three. Whatever you break tonight is still broken in the morning. Just don’t let them raise the alarm, or he’ll send for more men.'),
      ],
    }),
    fort: () => {
      const broken = [has('dark') && 'his generator is broken', has('charge') && 'there’s a charge in his west gate that goes off when you say so', has('burnt') && 'his stores burned until three in the morning'].filter((t): t is string => !!t);
      const open = !c.castle || castleRows(c.castle, false).some((r) => r.key === 'camp' && !r.good);
      return {
        title: 'Good morning, Old Sarge',
        lines: [
          ...mourn,
          quill(broken.length ? `${mourn.length ? 'It wasn’t for nothing' : 'That was a good night’s work'}: ${broken.length < 2 ? broken[0] : `${broken.slice(0, -1).join(', ')}, and ${broken[broken.length - 1]}`}.` : 'So nothing in that fort is broken. Then we do this the hard way.'),
          ...(c.night?.alarm ? [quill('They did raise the alarm, though, and more men came up the road before dawn.')] : []),
          quill(`Today we take it. ${open ? 'You fight from the camp you built, though I’d do something about that wall' : 'You fight from the camp you built, and it has a good wall round it'}. A few of my trucks drove through the night, so you have something to start with. The rest of the column gets to you tomorrow morning, and the tanks are with it.`),
          squad('Do we wait for the tanks?'),
          quill('If you can take the fort without them, do. Old Sarge won’t wait. He’ll come for your camp as soon as it’s dark, so keep some people on your own wall.'),
          ...(wellOff(c) ? [captain('One more thing. I’ve been watching him watch you. He’s seen how much you’ve put by, and he can guess what you want to buy with it. He has tanks out in front of the west gate now, and somebody was digging in the road.')] : []),
          ...(has('volunteers') ? [quill('And word gets around. Some people from the farms have heard about the camp nobody could touch. They’ve come to join you, and they brought their own rifles.')] : []),
          ...(has('burnt') ? [] : [quill('If you can take his stores in one piece, do. A hundred and twenty drivers eat a lot.')]),
        ],
      };
    },
    hold: () => {
      const holes = c.castle ? castleRows(c.castle).find((r) => r.key === 'fort' && !r.good) : null;
      return {
        title: 'The colonel has heard',
        lines: [
          ...mourn,
          quill('The fort is ours, and so is the road. My first trucks are driving past your wall right now. Thank you, all of you.'),
          squad('So now we get some sleep?'),
          quill('Not yet. It takes all day to bring a hundred and twenty trucks up that road, and Colonel Haldric has heard about last night. He’s sending everybody he can spare. If he gets the road back today, he gets the trucks as well.'),
          squad('What do we hold it with?'),
          quill(`With what’s there: your camp and the fort, just as you left them${holes ? ', holes and all' : ''}.${has('stores') ? ' You have Old Sarge’s stores to spend, too.' : ''}`),
          squad(holes ? 'We made those holes ourselves. If I’d known, I would have knocked.' : 'Good thing we were careful with that wall.'),
          quill('They’ll look for your weakest spot before they come. So go and find it before they do.'),
        ],
      };
    },
    convoy: () => ({
      title: 'Somebody is feeding them',
      lines: [
        ...mourn,
        quill(has('road') ? 'They went home without the road. Every truck is safe behind your walls.' : 'They went home without the road. The fort is a sorry sight, but every truck is safe in your camp.'),
        squad('Then let’s drive on.'),
        quill('We can’t. The next stretch goes through the ridge, and that’s Haldric’s back door. Every night a convoy brings him new men and supplies. As long as that goes on, he can replace everybody he loses, and we can’t.'),
        squad('There are two ways through that ridge, and a convoy can only use one.'),
        quill('Then you choose which. Stop it tonight. And one of the trucks is their command post, so try to take that one in one piece. I’d like to know where their patrols walk.'),
        captain('While you’re doing that, I’ll go and see what’s behind the ridge. I’ll be back at noon tomorrow, with a map.'),
      ],
    }),
    homecoming: () => ({
      title: 'Captain Vale is late',
      lines: [
        ...mourn,
        quill('Captain Vale said noon. That was six hours ago.'),
        quill('We’ve just heard their radio. They’ve caught one of our officers, and they’re holding them in one of three camps behind the ridge. They didn’t say which one.'),
        squad('Does the captain know which way the trucks are going?'),
        quill('Every turn of it. But I’d be sending you if they didn’t.'),
        quill(has('schedule') ? 'That command truck was worth the trouble. It had every patrol they walk in it, hour by hour, and now it’s all on your maps.' : 'Without that command truck, we know no more about their patrols than we did yesterday.'),
        quill('Find the right camp from the air first. Then go in at night, and quietly. And bring everybody home. Anybody we leave behind out there, we may never find again.'),
      ],
    }),
    vigil: () => ({
      title: 'Lights out',
      lines: [
        ...(has('captain')
          ? [captain('Thank you for coming to get me. I owe you all a drink, but it’ll have to wait until tomorrow. I sat in that camp for a day and listened, and they’re coming tonight.')]
          : [quill('Captain Vale is alive, but it was a rough way out, and the captain will be in bed for a while. They told us one thing before they fell asleep, and it’s about tonight.')]),
        ...mourn,
        vale('Haldric knows the trucks are standing in your castle. If they burn, Port Merrin has nothing to wait for, and he doesn’t have to fight at all.'),
        vale('And he’s learned from you. First they’ll put out your lights. Then somebody opens a gate from the inside, and the rest of them are waiting for that in the dark.'),
        squad('That was our idea.'),
        vale('It was a good one. They’re bringing two howitzers as well, so you can’t just sit behind the wall. At some point somebody has to go out there and deal with them.'),
        ...(has('road') ? [quill('At least there’ll be no tank. Nothing on tracks gets past the fort.')] : []),
        ...(has('shortages') ? [quill('And because that convoy never arrived, there are fewer of them.')] : []),
        quill('People here have been busy while you were away. Whatever was damaged has been mended. Whatever was gone is still gone.'),
      ],
    }),
    storm: () => ({
      title: 'Good weather for it',
      lines: [
        vale('That was the last time we sit and wait for them. The trucks have to move, because Port Merrin has food for four more days.'),
        ...(has('guns') ? [quill('Your engineers are taking those two howitzers apart. They think they can make one good one out of them.')] : []),
        ...mourn,
        vale('What stops us is a radar station north of the road. It sees everything for thirty miles. If a truck moves, their guns know where. If a helicopter takes off, it gets shot down.'),
        squad('Then we go tonight, when it’s dark.'),
        vale('A radar sees in the dark. The people guarding it don’t see through sand, though, and there’s a storm coming this afternoon.'),
        squad('You want us to walk up to a radar station in broad daylight.'),
        vale('In broad daylight, with half the desert in the air. Move when it blows. When the wind drops, lie still.'),
      ],
    }),
    blackout: () => ({
      title: 'Behind the walls',
      lines: [
        ...mourn,
        quill(has('skies') ? 'No radar and no mortar. The trucks are rolling, the first helicopters are in, and your wounded are on their way to a real hospital.' : 'The radar is gone, and the trucks are rolling. The mortar next to it still works, though, so the helicopters are keeping their distance.'),
        vale('They won’t roll far. A day from the coast, the road runs right under the walls of Haldric’s fortress. He gives all his orders from in there, and we can’t drive round it.'),
        squad('They say it’s so bright you can read a newspaper by it a mile away.'),
        vale(`Then switch it off. Two of you go over the wall and see to the power. As soon as it’s dark, everybody else goes in.${has('guns') ? ' And take that howitzer of yours along.' : ''}`),
      ],
    }),
    longshot: () => ({
      title: 'Nobody home',
      lines: [
        ...mourn,
        quill('The fortress is ours, but Haldric wasn’t in it. He left the night before, with two men dressed up to look like him.'),
        quill(has('papers') ? 'They left in such a hurry that they forgot their papers. One of them is a bill from the colonel’s driver, who hasn’t been paid for months. So we paid it. There won’t be a car waiting for him.' : 'They burned their papers before we got to them. All we know is where he went.'),
        vale('He’s in a camp beside the last stretch of road. His guns are there too, and they fire at anything that drives. The trucks can’t move until that stops, and it won’t stop while he’s there to give the order.'),
        squad('How many of us do you need?'),
        vale('Two. There’s an empty village on the rise west of the camp. A marksman finds a good roof, and an operator finds out which of the three men is Haldric.'),
        squad('How?'),
        vale('By telephone. Their line runs through a box behind the camp. Listen in, and you’ll know which one to look for. Then you have one shot.'),
      ],
    }),
    turncoat: () => ({
      title: 'The last day',
      lines: [
        ...mourn,
        quill('The guns have stopped. The trucks are an hour from Port Merrin, and this morning they ate the last of their bread there.'),
        quill(has('leaderless') ? 'Haldric is dead, and nobody out there knows who gives the orders now. Let’s use that while it lasts.' : 'Haldric is dead. His people know very well who did it, and they’re angry.'),
        vale('There’s one fort left between us and the town. They’re packing up to leave it, but there’s a cage in there with eight of ours, and they don’t mean to take prisoners along.'),
        ...(c.lost.some((l) => l.how === 'missing') ? [quill(`We think some of them are yours: ${names(c.lost.filter((l) => l.how === 'missing'))}.`)] : []),
        squad('Then we’re all going.'),
        vale(`Yes, all of you. Two go in quietly and open the cage. The rest come over the wall as soon as the guns in there are ours. Then hold the fort until the helicopters come${has('skies') ? ', and with the radar and the mortar gone they won’t wait for daylight.' : ' at first light.'}`),
        quill('Do that, and there’s nobody left on the road but us.'),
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
  const lines: Line[] = [{ who: RADIO, text: 'The first truck drove into Port Merrin at twenty past six this morning. There were people standing along the road all the way to the harbor.' }];
  if (found.length) lines.push({ who: RADIO, text: `And ${names(found)} walked out of that cage alive. I’d already written the letter${found.length === 1 ? '' : 's'} home. I’ve torn ${found.length === 1 ? 'it' : 'them'} up.` });
  if (dead.length === 0) lines.push({ who: me, text: 'Nine days, and everybody is here. Count again if you like. I did.' });
  else if (dead.length <= 3) lines.push({ who: me, text: `We’d like to make a stop on the way back. For ${names(dead)}.` });
  else lines.push({ who: me, text: `There were more of us when this started. ${names(dead, 4)}. Write that down somewhere it won’t get lost.` });
  lines.push({ who: 'Captain Vale', text: stars >= 24 ? 'I’ve read a lot of reports. Nobody is going to believe this one.' : stars >= 12 ? 'It wasn’t pretty, but the job is done and the town is eating. Go home.' : 'We got there in the end, and that’s the part they’ll remember. Go home.' });
  lines.push({ who: RADIO, text: 'One last thing. My map still says Garrison Zero. What do I write there now?' });
  lines.push({ who: me, text: 'Leave it. We know what it means.' });
  return { title: 'The road is open', lines };
}

