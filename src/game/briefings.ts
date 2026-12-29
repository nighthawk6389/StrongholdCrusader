import { ENEMY } from '../sim/missions/common';
import { SPOTS } from '../sim/missions/fortGround';
import type { Difficulty } from '../sim/ai';
import type { MissionKey } from '../sim/missions';
import type { Sim } from '../sim/sim';
import { STRUCTURE_DEFS } from '../sim/structures';
import { Order } from '../sim/units';
import { UnitKind } from '../sim/unitTypes';

/**
 * What you're told before a mission: how things stand, who you have, what to look out for, and a map with everything
 * that is known. The stages themselves are part of the mission; this is the talk beforehand.
 */
export interface BriefingText {
  /** How things stand and why you're going. */
  situation: string;
  have: string[];
  watch: string[];
  /** Ways of doing it. */
  tips: string[];
  /** It's about not being seen: explain the tools for that. */
  quiet: boolean;
}

export const BRIEFINGS: Record<MissionKey, BriefingText> = {
  blackout: {
    situation:
      'Their fortress is lit up like a stadium, and an attack over open ground into that light would be a slaughter. So two operators go in first, at night, over the north wall, and turn the lights off. Then the main force comes out of the dark from the west.',
    have: [
      'First: two operators with silenced rifles, ropes, night vision and a charge each',
      'Then: 16 riflemen, 3 machine gunners, 3 marksmen, 2 rocket soldiers, 4 engineers with charges, and a tank',
    ],
    watch: [
      'Two alarm boxes inside the walls. Whoever finds you runs for one of them',
      'Pairs on their rounds north and south of the wall, and one pair in the yard',
      'Machine gunners up on the western towers',
      'Five minutes into the assault, help for them arrives from the east',
    ],
    tips: [
      'Wait for the pair on the north side to walk away from you, then put a rope over the wall in the north-east corner. The generator is just inside',
      'Switching the generator off by hand is quieter than blowing it up',
    ],
    quiet: true,
  },
  founding: {
    situation:
      'You have an HQ, a few crates and a handful of people in the middle of nowhere, half an hour down the road from the fort. By tonight there has to be a camp here, and two operators in it who can get into that fort. Nobody sends you any: you train them yourself. Then you hide them near the fort, so that they can go in as soon as it is dark.',
    have: [
      'An HQ, an arrivals hub, one house and two small stores, with nine people who will do any job you build for them',
      '6 riflemen, a machine gunner, a marksman and an engineer',
      'Wood to the north and south-east, water and green ground to the south, rock to the north-east. Scrap is everywhere',
    ],
    watch: [
      'They will see your smoke. The first few come down the road before long, and each time there are more of them',
      'They bring nothing that opens a wall. But they shoot whoever is outside it, and whatever stands outside it',
      'Guards walk the road west of the fort and the fields south of it. By day they see a long way, but nobody finds whoever lies still in one of the three hiding places',
      'The clock runs out in the middle of the night. No two operators in place by then, and the day is lost',
      'The fort itself is not for today. There are far too many of them in there',
    ],
    tips: [
      'An operator takes a night-ops kit, 60 funds and somebody with nothing else to do. A kit takes three pieces of steel',
      'So this is the order: timber, food, a scrap yard for steel, an arms factory set to night-ops kits, an armory, a barracks',
      'The card in the corner always says what is still missing',
      'Leave two people without a job, or there is nobody to train. More houses bring more people',
      'A wall round the camp is worth it twice: they come for you today, and tomorrow you fight a whole siege from in here',
      'River bed: the long way round, well hidden, ends up by the stores. Ruined house: close, right in front of the west gate. Farm: fields all the way to the generator',
    ],
    quiet: false,
  },
  eve: {
    situation:
      'Tomorrow you take this fort. Tonight you decide what it will be like. The fort stands on the road, with a gate on every side, and tomorrow you will come from the west. Three things in there are worth your time: the generator, the west gate and the stores. Do one and go home, or stay for all three.',
    have: ['Two operators with silenced rifles, ropes, night vision and a charge each. They start where you hid them', 'One more charge, small enough to hide in the hinges of a gate', 'The night: it gets light at five'],
    watch: [
      'Two alarm boxes in the yard. If one of them rings, more men come up the road before morning',
      'Guards on their rounds outside the north and south walls. Let them go past before you climb',
      'Machine gunners on the western towers. They look down the road',
      'If you are still inside when it gets light, everybody can see you',
    ],
    tips: [
      'Two ways in: the river bed comes out right under the north wall, the ditch and the orchards lead to the south side. Take whichever is nearer to where you are',
      'There is a wind tonight, so they hear only half of what they otherwise would, and most of them have their backs to what they are guarding',
      'Generator: switch it off by hand. Then every lamp in the fort is out, the ones on the west gate too, so it pays to start here',
      'Gate: you hide the charge from the inside, behind the barracks. Nothing happens to it until you say so tomorrow',
      'Stores: set a fuse to the fuel drums beside them. It burns for a minute, or until you are both back where you started, and then nobody in the fort is asleep any more. So keep that for last',
      'Every guard you take down tonight is one less on the wall tomorrow',
    ],
    quiet: true,
  },
  fort: {
    situation:
      'It is morning, and Old Sarge knows exactly where your camp is. You have until dark to build and train in peace, more or less. Then comes the first night, and in the morning the head of the column with armor. You win when their HQ is down or their Commander is dead. You lose if either happens to you.',
    have: [
      'The camp as you left it last night, and whoever you trained in it',
      'Money, materials and a few rifles from the first trucks',
      '10 riflemen, 2 machine gunners, 2 marksmen, 2 engineers, a rocket soldier and 2 operators',
      'On the second morning: a tank or two, and more soldiers',
    ],
    watch: [
      'His first attack comes around nightfall, and he brings engineers. A wall slows them down; it does not stop them',
      'If your HQ falls or your Commander dies, it is over',
    ],
    tips: [
      'Food, a quarry and a scrap yard come first, if you do not have them yet. Without them the barracks soon stands still',
      'The village half-way has roofs that look a long way down the road',
      'If his generator is broken, the first night is your best chance: the whole west wall is dark',
      'If there is a charge in the west gate, bring everybody close first. The hole is only a surprise once',
      'If there is none, your two operators can still climb in at night and open a gate from the inside',
      'His stores are in the north-west corner. Take them whole and you will have more to work with on the days after',
    ],
    quiet: false,
  },
  hold: {
    situation:
      'It is the same ground as yesterday, and everything on it is yours: the camp you built and the fort you took, just as you left them. What you knocked down is a hole in your own wall now. You have two and a half minutes to put things in order. Then they come from three sides, and before each attack they have a good look at where you are weakest.',
    have: [
      'Everything you built yesterday, with what was in your stores',
      '10 riflemen, 2 machine gunners, 2 marksmen, 2 engineers, a rocket soldier and 2 operators at the camp (group 1)',
      'Whoever else came through yesterday: half of them at the camp, half in the fort (group 2)',
    ],
    watch: [
      'The first attack is for the fort. The second comes round by the river bed, for your camp, and after that they come in twos',
      'If you have gun towers, they bring a howitzer for them',
      'The last attack is the biggest, and it comes in where you are weakest',
      'If the fort falls, whoever took it joins the last attack',
      'You lose if there is no HQ left, or if your Commander dies',
    ],
    tips: [
      'The marker shows where they would get in as things stand. Build there and it moves on to the next weak spot. It is on the map here too',
      'You can build in the fort as well. Two pieces of wall and a gate close most holes',
      'No wall at all on a side is worse than a thin one. A single wall already makes them stop and blow it up, right in front of your guns',
      'Mines and wire are cheap. Put them outside the spot you cannot close',
      'If you cannot hold both, hold the camp',
    ],
    quiet: false,
  },
  vigil: {
    situation:
      'Your castle again, some days on. What was damaged has been mended, what was gone is still gone, and your people have kept working. Tonight they do to you what you did to Old Sarge: special forces for the lights and for a gate, and an army waiting outside in the dark. Then come two howitzers, which no wall helps against. Hold until first light.',
    have: [
      'Your castle, with everything your people have made in the meantime',
      '10 riflemen, 2 machine gunners, 2 marksmen, 2 engineers, 2 rocket soldiers and 4 operators at the camp (group 1)',
      'The garrison: half at the camp, half in the fort (group 2)',
    ],
    watch: [
      'Special forces come over the wall. Anybody in their way goes down without a sound',
      'The breaker and the generator are what your lights hang on, and they know it',
      'The howitzers stop somewhere out in the dark, a good way from your walls',
      'You lose if there is no HQ left, or if your Commander dies',
    ],
    tips: [
      'Two soldiers next to the breaker and two inside each gate are worth more than ten in the barracks',
      'An alarm box wakes everybody at once. Sensors and kennels notice people no lamp shows',
      'Keep your operators and a few riflemen by the east gate for the guns. Two charges each will do it',
      'A mortar pit fires back at howitzers by itself',
      'Whoever has the fort has the road: if you kept it yesterday, there is no tank tonight',
    ],
    quiet: false,
  },
  relief: {
    situation:
      'Your outpost sits on the only road west, and they want it before our relief column gets here. You have ninety seconds to dig in. Then they come three times, harder each time. When the column arrives, their howitzers open up from the east, and somebody has to go out and silence them.',
    have: [
      'Your Commander, 10 riflemen, 2 machine gunners, 2 engineers and 2 rocket soldiers, behind a wall with one gun tower',
      'Funds and materials to build with',
      'At the end: 2 tanks, an armored car, 6 riflemen and a marksman',
    ],
    watch: [
      'All three attacks come from the east',
      'The third brings engineers, who blow holes in walls, and an armored car',
      'Lose the HQ and the mission is over',
    ],
    tips: [
      'Soldiers on the walls see and shoot further, and are hard to hit',
      'Mines and wire in front of the east gate; the drums on the road go up at a single shot when somebody walks past them',
      'Take over the gun tower yourself when the second attack comes',
    ],
    quiet: false,
  },
  homecoming: {
    situation:
      'They have one of our officers in one of three camps, and we do not know which. Find out from the air, send four operators in on foot, and bring the officer home. The moment the cage opens, the other two camps will come after you.',
    have: ['A recon drone, and one spare', 'Then: four operators, dropped off just west of the camp', 'For the way back: 8 riflemen, 2 machine gunners and 2 marksmen, waiting half-way'],
    watch: [
      'Guards shoot at the drone: keep it high and moving',
      'The camp has one alarm box, and pairs walking round it on both sides',
      'The officer has to live. So stay between them and whoever is behind you',
    ],
    tips: [
      'The way into the camp is on the west side and guarded. The low walls at the back can be climbed',
      'Pull the breaker and the camp goes dark: then only those close by can see you',
      'On the way home, let the covering force hold the hunters up while the team keeps walking',
    ],
    quiet: true,
  },
  storm: {
    situation:
      'A radar station in open desert, in broad daylight. They can see for miles, except when the wind blows: then nobody sees ten steps. Cross the sand in the gusts, get inside, blow up the radar, and walk out when the real storm arrives.',
    have: ['Three operators with a charge each', 'The wind: about twenty seconds of clear air, then a gust nearly as long. The clock is on the mission card'],
    watch: [
      'Cameras on the west and south walls. They see what they face, and raise the guards',
      'Three alarm boxes, one of them outside the east gate',
      'Pairs walking the west, north and south sides, and a gun tower on the south-west corner',
    ],
    tips: [
      'Move while it blows; when it drops, get down behind a rock and wait',
      'The drain in the south-west comes up inside the walls',
      'The breaker by the south wall puts the cameras out',
      'Their mortar pit in the south-east corner is a bonus goal: use a charge on it as well',
    ],
    quiet: true,
  },
  convoy: {
    situation:
      'A supply convoy comes through tonight with a tank behind it. There are two passes through the ridge and they like the northern one. Close it and they must take the southern one, past an old fuel stop. You have two and a half minutes to choose your ground.',
    have: ['8 riflemen, 2 machine gunners, 2 marksmen, 2 rocket soldiers and 2 engineers', 'Enough for some mines, wire and ditches (Build menu)'],
    watch: [
      'An armored car leads, then three trucks full of men, and a tank last (no tank on Easy, a second car on Hard)',
      'They stop as soon as something is hit, and the men jump out and fight',
      'If the road is shut in front of them they turn round and take the other pass. If both are shut they get out and fill in a ditch',
    ],
    tips: [
      'Rocket soldiers for the car and the tank, machine guns for the men from the trucks',
      'The rock above the north pass is rigged: send a soldier to set it off, before they come or on top of them',
      'The middle truck is the command post. Take it in one piece: clear the men round it and walk up to it',
    ],
    quiet: false,
  },
  longshot: {
    situation:
      'A colonel is in that camp tonight, with two doubles in the same cap. Shoot the wrong man and he is gone. The marksman finds somewhere with a view: the village west of the camp is empty, there is a hut on the bluff to the north, and a water tank in the fields to the south. The operator taps the telephone line behind the camp to learn which man is which. Then one shot, while their own guns drown it out.',
    have: ['One marksman and one operator, in the ruins west of the village. Switch between them whenever you like', 'Three good places to shoot from. Any other roof with a view will do as well'],
    watch: [
      'One of theirs is on the best roof in the village, and a pair walks up and down the road below it',
      'Two alarm boxes, and a camera that faces east from the back of the camp',
      'A pair walks along the back, close to the telephone box, another along the south side, and one looks into the river bed in the north',
      'If the alarm goes up, or a double dies, the colonel runs for the car on the east side',
      'After the shot they send men to look for you, sooner if they heard it',
    ],
    tips: [
      'The tall house is closest, but you have to deal with the man on it. The hut and the tank cost nothing but distance',
      'Two hidden ways round for the operator: the dry river bed in the north, the ditch and the crops in the south. Go slowly in long grass and crouch near people',
      'The call tells you how many men the real one has at his side. Count them through the scope',
      'Their howitzers fire about every seventeen seconds. Shoot then, and nobody hears it',
    ],
    quiet: true,
  },
  turncoat: {
    situation:
      'Eight of ours are locked up inside an enemy fort. Two operators get in and open the cage. After that you are ten people in the middle of a fort with three heavy guns in it, and the plan is to turn those guns round and hold the place until the helicopters come at first light.',
    have: ['Two operators with silenced rifles and ropes', 'Then: the eight prisoners, armed with what they can grab', 'And every gun you manage to take'],
    watch: [
      'Two alarm boxes inside, and a camera in the south-east corner that watches the drain',
      'Pairs on their rounds north and south of the walls',
      'Two gun towers, on the western corners, and a mortar pit',
      'When the guns are yours they come back for the fort: three attacks, all from the west',
    ],
    tips: [
      'The drain in the south comes up inside; the north wall is the other way in, over a rope',
      'The breaker outside the north wall puts out the lights and the camera',
      'The guards by the cage go down quietly from behind. Hide them before the pair comes by',
    ],
    quiet: true,
  },
};

// ------------------------------------------------------------------ the map

export type MarkKind = 'you' | 'goal' | 'away' | 'alarm' | 'breaker' | 'tunnel' | 'camera' | 'gun' | 'fuel' | 'rock' | 'phone' | 'maybe' | 'force' | 'perch' | 'weak' | 'hide';

export interface Mark {
  kind: MarkKind;
  x: number;
  z: number;
}

/** A way they walk (or drive, or attack). */
export interface Route {
  kind: 'rounds' | 'road' | 'attack';
  points: { x: number; z: number }[];
}

export interface BriefingMap {
  marks: Mark[];
  routes: Route[];
  /** Buildings and walls: tile rectangles. */
  blocks: { x: number; z: number; w: number; h: number; mine: boolean | null }[];
  /** The part of the map worth showing, in tiles. */
  view: { x: number; z: number; w: number; h: number };
  /** Something isn't on it on purpose. */
  note: string | null;
}

export const MARKS: Record<MarkKind, { letter: string; name: string }> = {
  you: { letter: '', name: 'You' },
  goal: { letter: '★', name: 'Objective' },
  away: { letter: '➜', name: 'Way out' },
  alarm: { letter: 'A', name: 'Alarm box' },
  breaker: { letter: 'B', name: 'Breaker (lights, cameras)' },
  tunnel: { letter: 'T', name: 'Drain, both ends' },
  camera: { letter: 'C', name: 'Camera' },
  gun: { letter: 'G', name: 'Heavy gun' },
  fuel: { letter: 'F', name: 'Fuel drums' },
  rock: { letter: 'R', name: 'Rigged rock' },
  phone: { letter: 'L', name: 'Telephone line' },
  maybe: { letter: '?', name: 'Could be here' },
  force: { letter: '▲', name: 'More of yours, later' },
  perch: { letter: 'S', name: 'Good place to shoot from' },
  weak: { letter: '!', name: 'Your weakest spots' },
  hide: { letter: 'H', name: 'Good place to hide' },
};

export const ROUTE_NAMES: Record<Route['kind'], string> = { rounds: 'Guards on their rounds', road: 'Their road', attack: 'Where they attack from' };

const KINDS: Partial<Record<string, MarkKind>> = { alarm: 'alarm', breaker: 'breaker', hatch: 'tunnel', camera: 'camera', guntower: 'gun', mortar: 'gun', drums: 'fuel', charges: 'rock', junction: 'phone' };

/** The ways to your castle: along the road, down the river bed and up from the south. */
const APPROACH: Route[] = [
  { kind: 'attack', points: [{ x: 168, z: 87 }, { x: 143, z: 86 }] },
  { kind: 'attack', points: [{ x: 10, z: 47 }, { x: 24, z: 51 }, { x: 34, z: 70 }] },
  { kind: 'attack', points: [{ x: 60, z: 160 }, { x: 46, z: 112 }] },
];

/** Things only the mission itself knows: where help comes in, which way out. */
const EXTRA: Record<MissionKey, { marks?: (Mark & { until?: number })[]; routes?: Route[] }> = {
  blackout: { marks: [{ kind: 'force', x: 62, z: 70, until: 1 }] },
  relief: {
    routes: [
      { kind: 'attack', points: [{ x: 98, z: 64 }, { x: 60, z: 64 }] },
    ],
  },
  founding: { marks: SPOTS.map((s) => ({ kind: 'hide' as const, x: s.x, z: s.z })), routes: [{ kind: 'attack', points: [{ x: 111, z: 86 }, { x: 55, z: 88 }] }] },
  eve: {},
  fort: {},
  hold: { routes: APPROACH },
  vigil: { routes: APPROACH },
  homecoming: {},
  storm: { marks: [{ kind: 'away', x: 74, z: 26 }] },
  convoy: {
    routes: [
      { kind: 'road', points: [{ x: 108, z: 63 }, { x: 88, z: 62 }, { x: 78, z: 42 }, { x: 66, z: 39.5 }, { x: 52, z: 42 }, { x: 28, z: 56 }, { x: 12, z: 62 }] },
      { kind: 'road', points: [{ x: 108, z: 65 }, { x: 88, z: 66 }, { x: 80, z: 90 }, { x: 66, z: 91.5 }, { x: 52, z: 88 }, { x: 28, z: 72 }, { x: 12, z: 66 }] },
    ],
  },
  longshot: { marks: [{ kind: 'away', x: 15, z: 108 }] },
  turncoat: {
    routes: [
      { kind: 'attack', points: [{ x: 55, z: 60 }, { x: 72, z: 60 }] },
    ],
  },
};

/** Where their patrols walk. */
export function patrolRounds(sim: Sim): Route[] {
  const u = sim.units;
  const routes: Route[] = [];
  for (let i = 0; i < u.count; i++) {
    if (!u.alive[i] || u.owner[i] !== ENEMY || u.kind[i] === UnitKind.Commander) continue;
    const p = sim.awareness.posts.get(i);
    const line = p?.beat ? [{ x: p.x, z: p.z }, p.beat] : u.order[i] === Order.Patrol ? [{ x: u.patrolX[i], z: u.patrolZ[i] }, { x: u.goalX[i], z: u.goalZ[i] }] : null;
    if (!line) continue;
    const mid = [(line[0].x + line[1].x) / 2, (line[0].z + line[1].z) / 2];
    if (routes.some((r) => Math.hypot((r.points[0].x + r.points[1].x) / 2 - mid[0], (r.points[0].z + r.points[1].z) / 2 - mid[1]) < 3)) continue;
    routes.push({ kind: 'rounds', points: line });
  }
  return routes;
}

/** Everything known about the ground, at this point of the mission. `you`: whoever you control, or where you start. */
export function briefingMap(sim: Sim, key: MissionKey, difficulty: string, player: number, you: { x: number; z: number }): BriefingMap {
  const m = sim.mission!;
  const u = sim.units;
  const stage = Math.max(0, m.stage);
  const marks: Mark[] = [];
  const routes: Route[] = [];
  const add = (kind: MarkKind, x: number, z: number, apart = 2.6): void => {
    if (!marks.some((o) => o.kind === kind && Math.hypot(o.x - x, o.z - z) < apart)) marks.push({ kind, x, z });
  };
  // Which camp it is stays open until the drone has found it.
  const guessing = key === 'homecoming' && stage === 0;
  const blocks: BriefingMap['blocks'] = [];
  for (const s of sim.structures) {
    const foe = s.owner === ENEMY;
    if (foe && guessing) continue;
    const def = STRUCTURE_DEFS[s.kind];
    if (s.kind === 'mines' && s.owner !== player && !sim.traps.knows(player, s)) continue;
    if (!def.trap || s.owner === player) blocks.push({ x: s.tx, z: s.tz, w: s.w, h: s.h, mine: s.owner === player ? true : foe ? false : null });
    const kind = KINDS[s.kind];
    if (kind && !(kind === 'gun' && s.owner === player)) add(kind, s.tx + s.w / 2, s.tz + s.h / 2, kind === 'fuel' ? 7 : 2.6);
  }
  for (const x of EXTRA[key].marks ?? []) if (x.until === undefined || stage < x.until) add(x.kind, x.x, x.z);
  if (guessing) for (const c of m.sites) add('maybe', c.x, c.z);
  else if (key === 'longshot' && stage < 3) {
    for (const i of m.group('officers')) add('maybe', u.x[i], u.z[i]);
  }
  // (Three things to do in any order, and a way out: all of them are on the map from the start. Or three places to hide.)
  const free = key === 'eve' || key === 'founding';
  if (key === 'eve') add('away', m.base.x, m.base.z);
  // (Before an attack on your castle: where it would come in.)
  const siege = (key === 'hold' || key === 'vigil') && stage === 0;
  if (!free) for (const p of m.places) add(siege ? 'weak' : 'perch', p.x, p.z);
  const target = free ? null : m.status(sim).marker;
  if (siege && target) add('weak', target.x, target.z);
  if (target && !guessing && !siege && !(key === 'convoy' && stage === 0) && !marks.some((o) => (o.kind === 'away' || o.kind === 'perch') && Math.hypot(o.x - target.x, o.z - target.z) < 3)) {
    marks.push({ kind: key === 'homecoming' && stage === 2 ? 'away' : 'goal', x: target.x, z: target.z });
  } else if (!target && (free || m.stage < 0)) for (const g of goals(sim, key)) add('goal', g.x, g.z);

  // What you're after is marked as that, whatever else it is.
  const goal = marks.filter((o) => o.kind === 'goal');
  for (let k = marks.length - 1; k >= 0; k--) if (marks[k].kind !== 'goal' && marks[k].kind !== 'maybe' && goal.some((g) => Math.hypot(g.x - marks[k].x, g.z - marks[k].z) < 1.2)) marks.splice(k, 1);

  const rounds = (difficulty !== 'hard' || m.has('schedule')) && !guessing;
  if (rounds) routes.push(...patrolRounds(sim));
  routes.push(...(EXTRA[key].routes ?? []));
  marks.push({ kind: 'you', x: you.x, z: you.z });

  // Everything marked, and some ground around it.
  const xs = [...marks, ...routes.flatMap((r) => r.points)];
  const { map } = sim;
  let x0 = Math.min(...xs.map((p) => p.x)) - 7;
  let x1 = Math.max(...xs.map((p) => p.x)) + 7;
  let z0 = Math.min(...xs.map((p) => p.z)) - 7;
  let z1 = Math.max(...xs.map((p) => p.z)) + 7;
  const widen = (a: number, b: number, want: number, most: number): [number, number] => {
    const size = Math.min(most, Math.max(b - a, want));
    const at = Math.min(Math.max((a + b) / 2 - size / 2, 0), most - size);
    return [at, at + size];
  };
  const [w, h] = [Math.max(x1 - x0, 44), Math.max(z1 - z0, 34)];
  [x0, x1] = widen(x0, x1, Math.max(w, h * 1.25), map.width);
  [z0, z1] = widen(z0, z1, Math.max(h, (x1 - x0) / 1.7), map.height);
  return {
    marks,
    routes,
    blocks,
    view: { x: x0, z: z0, w: x1 - x0, h: z1 - z0 },
    note: guessing ? 'Three camps, one officer. The drone will tell.' : !rounds && (BRIEFINGS[key].quiet || key === 'founding') ? 'On Hard, the map does not show where their patrols walk.' : null,
  };
}

/** What it's about, before the mission has said so itself (it hasn't begun yet). */
function goals(sim: Sim, key: MissionKey): { x: number; z: number }[] {
  if (key === 'eve') {
    const m = sim.mission!;
    return m.goal.slice(0, 3).flatMap((id, k) => {
      const s = m.bonus[k] === 'open' ? sim.structureById(id) : null;
      return s ? [{ x: s.tx + s.w / 2, z: s.tz + s.h / 2 }] : [];
    });
  }
  const kind = { blackout: 'generator', storm: 'radar', longshot: null, turncoat: 'cell', relief: 'hq', founding: null, eve: null, fort: 'hq', hold: null, vigil: null, homecoming: null, convoy: null }[key];
  const s = kind && sim.structures.find((o) => o.kind === kind && (key === 'relief' || o.owner === ENEMY));
  return s ? [{ x: s.tx + s.w / 2, z: s.tz + s.h / 2 }] : [];
}

/** What the difficulty you picked means for getting past them. */
export const LEVELS: Record<Difficulty, string> = {
  easy: 'Easy: fewer guards, slow to believe their own eyes. A stone fools them every time you let a little time go by.',
  normal: 'Normal: a guard who half sees or hears something comes over to look, and wakes the others when they find you.',
  hard: 'Hard: more guards with sharper eyes, who come to look at the smallest thing and take longer to calm down.',
};
