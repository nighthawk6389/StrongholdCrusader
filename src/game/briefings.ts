import { ENEMY } from '../sim/missions/common';
import { SPOTS } from '../sim/missions/fortGround';
import { CHARGES, PICKUP } from '../sim/missions/marketGround';
import { WAYS_IN } from '../sim/missions/quarterGround';
import { LOOKOUT, WAY } from '../sim/missions/storm';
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
      'Colonel Haldric gives his orders from a fortress that’s lit up like a stadium, and the road to Port Merrin runs right under its walls. Anybody who attacks over open ground in that light gets shot. So two operators climb over the north wall first and turn the lights off. Then everybody else comes out of the dark from the west.',
    have: [
      'First: two operators with silenced rifles, ropes, night vision and a charge each',
      'Then: 16 riflemen, 3 machine gunners, 3 marksmen, 2 rocket soldiers, 4 engineers with charges, and a tank',
    ],
    watch: [
      'There are two alarm boxes inside the walls. Whoever finds you runs for one of them',
      'Guards walk in pairs north and south of the wall, and one more pair is in the yard',
      'Machine gunners stand up on the western towers',
      'One silent shot leaves them guessing. When a second man drops in front of them, they work out where it’s coming from and put a flare up over you',
      'Once the siren goes, help is on its way from the east, even before the assault',
      'Five minutes into the assault, more help for them arrives from the east',
    ],
    tips: [
      'Wait until the pair on the north side walks away from you, then put a rope over the wall in the north-east corner. The generator is just inside',
      'Lie low on top of the wall for a moment. From up there you can see the pair in the yard, and they walk almost as far as the generator',
      'Switching the generator off by hand is quieter than blowing it up',
      'If you do have to shoot, pick somebody nobody else is looking at, and don’t stay where you shot from',
    ],
    quiet: true,
  },
  founding: {
    situation:
      'You’re half an hour down the road from Haldric’s first fort, with an HQ, a few crates and a handful of people. Tomorrow you’ll attack the fort from here, so by tonight this has to be a camp. It also has to train two operators and get them to a hiding place near the fort, so that they can go in when it’s dark and make tomorrow easier.',
    have: [
      'An HQ, an arrivals hub, a house, two small stores, and nine people who will do any job you build for them',
      '6 riflemen, a machine gunner, a marksman and an engineer',
      'Wood to the north and south-east, water and green ground to the south, rock to the north-east, and scrap everywhere',
    ],
    watch: [
      'They’ll see your smoke. The first few come down the road before long, and every time there are more of them',
      'They can’t break through a wall yet, but they shoot at anything outside it',
      'Guards walk the road west of the fort and the fields south of it. They see a long way by day, but they won’t find anybody who lies still in one of the three hiding places',
      'You have until the middle of the night. If two operators aren’t in place by then, you’ve lost',
      'Don’t attack the fort today. There are far too many of them in there',
    ],
    tips: [
      'An operator costs a night-ops kit, 60 funds and one person without a job. A kit costs three pieces of steel',
      'So build in this order: timber, food, a scrap yard for steel, an arms factory set to night-ops kits, an armory, a barracks',
      'The card in the corner always says what’s still missing',
      'Keep two people without a job, or there’s nobody to train. More houses bring more people',
      'Put a wall round the camp. It keeps them out today, and tomorrow you fight a whole siege from in here',
      'The river bed is the long way round, well hidden, and ends near the stores. The ruined house is close, right in front of the west gate. From the farm, fields lead all the way to the generator',
    ],
    quiet: false,
  },
  eve: {
    situation:
      'Tomorrow you have to take this fort, and tonight you can make that a lot easier. Tomorrow’s attack comes from the west, along the road. Three things in there are worth breaking before then: the generator, the west gate and the stores. Do one and go home, or stay for all three.',
    have: ['Two operators with silenced rifles, ropes, night vision and a charge each. They start where you hid them', 'One more charge, small enough to hide in the hinges of a gate', 'The dark, until it gets light at five'],
    watch: [
      'There are two alarm boxes in the yard. If one of them rings, more men come up the road before morning',
      'Guards walk outside the north and south walls. Let them go past before you climb',
      'Machine gunners stand on the western towers and look down the road',
      'If you’re still inside when it gets light, everybody can see you',
    ],
    tips: [
      'There are two good ways in. The river bed leads to the north wall; the ditch and the orchards lead to the south wall. Take the one that’s closer to where you are',
      'It’s windy tonight, so the guards hear only half as far as usual',
      'Generator: switch it off by hand, and every lamp in the fort goes out, the ones on the west gate too. That makes the rest easier, so it’s a good place to start',
      'Gate: hide the charge from the inside, behind the barracks. Nothing happens to it until you say so tomorrow',
      'Stores: set a fuse on the fuel drums beside them. They go up after a minute, or as soon as you’re both back where you started, and that wakes the whole fort. So do this one last',
      'Every guard you take out tonight is one less on the wall tomorrow',
    ],
    quiet: true,
  },
  fort: {
    situation:
      'Old Sarge knows where your camp is now, and he’ll come for it as soon as it’s dark. Until then you have a day to build and train. Tomorrow morning the rest of the column gets here, with tanks. You win if you destroy the HQ in his fort or kill their Commander. You lose if that happens to you.',
    have: [
      'The camp as you left it last night, and whoever you trained in it',
      'What was in your stores, topped up with some money, materials and rifles from the first trucks',
      '10 riflemen, 2 machine gunners, 2 marksmen, 2 engineers, a rocket soldier and 2 operators',
      'On the second morning: a tank or two, and more soldiers',
    ],
    watch: [
      'He keeps an eye on what you put by. The more you’ve saved up, the more rockets, mines and tanks are waiting at his gate',
      'His first attack comes around nightfall, and he brings engineers. A wall slows them down, but it doesn’t stop them',
      'If your HQ falls or your Commander dies, you’ve lost',
    ],
    tips: [
      'If you don’t have food, a quarry and a scrap yard yet, build those first. The barracks can’t train anybody without them',
      'Don’t send tanks up the road alone. Engineers find the mines, and infantry deals with the soldiers who carry rockets',
      'The village half-way has roofs with a long view down the road',
      'If his generator is broken, the first night is your best chance: the whole west wall is dark',
      'If there’s a charge in the west gate, bring everybody close before you set it off. It only surprises them once',
      'If there isn’t, your two operators can still climb in at night and open a gate from the inside',
      'His stores are in the north-west corner. Take them in one piece, and you’ll have more to work with on the days after',
    ],
    quiet: false,
  },
  hold: {
    situation:
      'The food trucks are driving through, and Colonel Haldric wants the road back before they’re past. You hold it with what’s there: the camp you built and the fort you took, just as you left them. If you knocked down a wall yesterday, that’s a hole in your own wall today. You have two and a half minutes to put things in order. Then they come from three sides.',
    have: [
      'Everything you built yesterday, and what was in your stores',
      '10 riflemen, 2 machine gunners, 2 marksmen, 2 engineers, a rocket soldier and 2 operators at the camp (group 1)',
      'Whoever else came through yesterday: half of them at the camp, half in the fort (group 2)',
    ],
    watch: [
      'The first attack is on the fort. The second comes round by the river bed to your camp. After that, they attack both at once',
      'If you have gun towers, they bring a howitzer to deal with them. If you have tanks, they bring rockets',
      'The last attack is the biggest, and it comes in where you’re weakest',
      'If the fort falls, whoever took it joins the last attack',
      'You lose if you have no HQ left, or if your Commander dies',
    ],
    tips: [
      'The marker shows where they would get in right now. Build there, and it moves on to the next weak spot',
      'You can build in the fort too. Two pieces of wall and a gate close most holes',
      'Even a single wall helps a lot: they have to stop and blow it up, right in front of your guns',
      'Mines and wire are cheap. Put them outside any hole you can’t close',
      'If you can’t hold both, hold the camp',
    ],
    quiet: false,
  },
  vigil: {
    situation:
      'A hundred and twenty trucks of food are standing in your castle, and tonight Haldric’s people come to burn them. They’ve learned from you: special forces go for your lights and then for a gate, and an army waits outside in the dark for that gate to open. After that they bring up two howitzers, and no wall helps against those. Hold until first light.',
    have: [
      'Your castle, with the damage mended and everything your people have made since',
      '10 riflemen, 2 machine gunners, 2 marksmen, 2 engineers, 2 rocket soldiers and 4 operators at the camp (group 1)',
      'The garrison: half at the camp, half in the fort (group 2)',
    ],
    watch: [
      'Special forces come over the wall, and they kill without a sound',
      'All your lights hang on the generator and the breaker, and they know it',
      'The howitzers stop somewhere out in the dark, a good way from your walls',
      'You lose if you have no HQ left, or if your Commander dies',
    ],
    tips: [
      'Put two soldiers next to the breaker and two inside each gate. They’re worth more there than ten in the barracks',
      'An alarm box wakes everybody at once. Sensors and kennels notice people that no lamp shows',
      'Keep your operators and a few riflemen by the east gate, ready to go out for the guns. Two charges on each gun will do it',
      'A mortar pit fires back at howitzers by itself',
      'If you still have the fort, no tank gets past it tonight',
    ],
    quiet: false,
  },
  relief: {
    situation:
      'Your outpost sits on the only road west. A relief column is on its way to you, but the enemy will get there first. You have ninety seconds to dig in. Then they attack three times, harder each time. When the column arrives, their howitzers open up from the east, and somebody has to go out and silence them.',
    have: [
      'Your Commander, 10 riflemen, 2 machine gunners, 2 engineers and 2 rocket soldiers, behind a wall with one gun tower',
      'Funds and materials to build with',
      'At the end: 2 tanks, an armored car, 6 riflemen and a marksman',
    ],
    watch: [
      'All three attacks come from the east',
      'The third brings an armored car, and engineers who blow holes in walls',
      'If you lose the HQ, you’ve lost',
    ],
    tips: [
      'Soldiers on the walls see and shoot further, and they’re hard to hit',
      'Put mines and wire in front of the east gate. The fuel drums on the road blow up when you shoot them, so wait until somebody walks past',
      'Take control of the gun tower yourself when the second attack comes',
    ],
    quiet: false,
  },
  homecoming: {
    situation:
      'They’ve caught Captain Vale, who knows every turn the food trucks are going to take. The captain is in one of three camps behind the ridge, and we don’t know which one. Find out from the air, then go in on foot at night and bring the captain home. As soon as that cage opens, the other two camps will come after you.',
    have: ['A recon drone, and one spare', 'Then: four operators, waiting in the trees west of the camp, well out of sight', 'For the way back: 8 riflemen, 2 machine gunners and 2 marksmen, waiting half-way'],
    watch: [
      'Guards shoot at the drone, so keep it high and moving',
      'The camp has one alarm box, and pairs of guards walk round it on both sides',
      'Captain Vale has to live. Keep your people between the captain and whoever is chasing you',
    ],
    tips: [
      'Take your time in the trees: watch where the guards walk before you leave them',
      'The way into the camp is on the west side, and it’s guarded. You can climb over the low walls at the back',
      'Pull the breaker and the camp goes dark. Then only people close by can see you',
      'On the way home, let the covering force hold up the hunters while the team keeps walking',
    ],
    quiet: true,
  },
  storm: {
    situation:
      'A radar station in the open desert sees everything that moves on the road, so the food trucks can’t go anywhere while it’s running. Their lookout can see for miles, except when the wind blows sand in his face. So you cross in the wind, crawl in through an old drain, get past the guard who walks the lane inside, put a charge on the radar, and walk home in the storm.',
    have: ['Three operators with a charge each', 'The wind: it blows for about twenty seconds, then the air is clear for about as long. The mission card counts it down'],
    watch: [
      'A lookout in the tower in front of the station. He sees you a long way off in clear air, and only a few steps away in the wind',
      'One guard walks the lane where the drain comes out: down to the gap, back up, round the corner, past the radar, and a short stop at the far end. Then the same again, all day',
      'Four cameras: two on the west wall, one on the south wall, and one at the top of the lane',
      'Guards in the yard, who can look into the lane through one gap halfway up. Pairs walking round the outside. Three alarm boxes, and whoever finds you runs for one',
    ],
    tips: [
      'Wait for the wind, then run for the drain. If you don’t make it in one go, lie down behind the rock halfway',
      'Go alone inside: the other two wait at the hatch. Stay crouched, and only move when the guard has just gone round the corner at the top. You have about fifteen seconds. If you’re late, get in behind the nearest shed and wait for the next round',
      'First round: up to the breaker, throw it, and back behind the shed by the hatch. He’ll come to see why the cameras are off. Let him look and leave',
      'Next round: up the lane and in behind the last shed. The round after that: follow him round the corner and into the alley beside the radar, right to the end. Plant the charge there',
      'He walks past the end of the alley twice. When he has gone past to the right, go back the way you came, through the drain, and lie down behind the rock before it blows',
      'After the bang the real storm comes. Give it a few seconds, then go north in a wide curve, well away from the lookout',
      'For the mortar: it’s round the corner at the bottom of the lane. Do it with a second operator, before the radar. Both charges go off together',
    ],
    quiet: true,
  },
  convoy: {
    situation:
      'Every night a convoy brings Haldric new men and supplies, through one of two passes in the ridge. Tonight you stop it. They like the northern pass because it’s shorter. If you close it, they have to take the southern one, past an old fuel stop. The trucks stop for nobody: they’ll try to drive straight through you. You have two and a half minutes to choose your ground.',
    have: ['8 riflemen, 2 machine gunners, 2 marksmen, 2 rocket soldiers and 2 engineers', 'Enough for some mines, wire and ditches (Build menu)'],
    watch: [
      'An armored car drives in front, then the trucks full of men, and a tank at the back (no tank on Easy, a second car on Hard)',
      'They keep driving under fire. A truck only stops when it’s too badly shot up to go on, and then the men inside jump out and fight',
      'If two trucks get past you, you’ve lost',
      'If the road is shut, they turn round and take the other pass. If both are shut, they get out and fill in the ditch',
    ],
    tips: [
      'Pick a place where you can fire at the road for a long time, not just at one corner of it',
      'Mines do a lot of damage to trucks. So does the rock above the north pass: it’s rigged, so send a soldier to set it off, before they come or on top of them',
      'Rocket soldiers for the car and the tank, machine guns for the men from the trucks',
      'The marked truck is the command post. When it has stopped, clear the men around it and send somebody to it',
    ],
    quiet: false,
  },
  longshot: {
    situation:
      'Haldric’s guns are shelling the last stretch of road, and they won’t stop while he’s there to give the order. He’s in that camp tonight, with two men dressed up to look like him. Shoot the wrong one and he’s gone. So a marksman finds a roof with a view, while an operator taps the telephone line behind the camp and finds out which one is Haldric. Then you have one shot, and their own guns will drown out the noise.',
    have: ['One marksman and one operator, in the ruins west of the village. Switch between them whenever you like', 'Three good places to shoot from: the village west of the camp, a hut on the bluff to the north, and a water tank in the fields to the south. Any other roof with a view will do as well'],
    watch: [
      'One of theirs is on the best roof in the village, and a pair walks up and down the road below it',
      'There are two alarm boxes, and a camera that faces east from the back of the camp',
      'One pair walks along the back, close to the telephone box, another along the south side, and one looks into the river bed in the north',
      'If the alarm goes up, or one of the doubles dies, Haldric runs for the car on the east side',
      'After the shot they send men to look for you, and sooner if they heard it',
    ],
    tips: [
      'The tall house is closest, but you have to deal with the man on it. The hut and the tank are empty, but further away',
      'The operator can go round by the dry river bed in the north, or by the ditch and the crops in the south. Go slowly in long grass, and crouch near people',
      'The call tells you how many men the real Haldric has with him. Count them through the scope',
      'Their howitzers fire about every seventeen seconds. If you shoot then, nobody hears it',
    ],
    quiet: true,
  },
  quarter: {
    situation:
      'The fort at the edge of the old quarter is nearly empty tonight: its garrison is out on the road. Their special forces know that. This afternoon they took the old quarter, and they’re dug in there, in the houses, on the stairs and on the roofs. When it’s dark the rest of them come through the town, and then it’s a short run to the fort. You have two teams just as good as theirs, and plenty of time. Clear the town before the light goes.',
    have: [
      'Two teams of four operators, with silenced rifles, night vision, flashbangs and grenades',
      'Two marksmen, already up on a roof at your end of town. They cover the streets below and tell you what they see',
      'Fifteen minutes of light on Easy, thirteen on Normal, eleven on Hard',
    ],
    watch: [
      'There are eight of them on Easy, eleven on Normal and fourteen on Hard, in teams of two to four. They’re as hard to see as your own people',
      'They hold the houses: in the part of a room you can’t see from the door, at the top of the stairs, behind walls and crates outside. They shoot when two of yours are where they want them, and throw a grenade if your people stand close together',
      'They don’t run. When it goes badly they fall back one room or one floor, turn round and wait for you again',
      'If a fight goes on for long, another team comes round the side to help. On Normal one of them is a marksman up on a roof, on Hard there are two: get into cover when somebody falls and you didn’t see why',
      'Every team still there when it’s dark lets more of them in from the west. Then all of them run for the fort, from every side. Three of them inside, and you’ve lost it',
    ],
    tips: [
      'The town is a different one every time, so look at it from above first. Page Up and Page Down (or the buttons beside the map) show the floors of a tall house',
      'Leave the marksmen where they are for as long as they can see something, then move them to the next high roof',
      'Never send everybody into a house. One team goes in, the other watches the street or comes in from another side',
      'Use what’s in the street. Walls, cars, crates and planters stop bullets, and your people get down behind them when you stop',
      'Stand still now and then. People who stand still hear steps and doors, and a pale blue ring shows you about where',
      'Heard somebody behind a wall? A grenade first (G), and then go and look. A flashbang (T) if you mean to go in',
      'On the stairs, take a soldier yourself. Your people shoot well, but they don’t think round corners',
    ],
    quiet: false,
  },
  market: {
    situation:
      'They’re moving everything they have left in the valley, and there’s only one road for it: Long Street, straight through the market town. The people who live there left a week ago. You have twenty people, three rocket launchers, and two big charges under the road, one at each end. In under three minutes the first engine will turn the corner, and by then everybody should be behind a window.',
    have: ['Eight riflemen and two gunners, in two squads, with a grenade for every rifleman', 'Three rocket soldiers and an engineer', 'Four operators with grenades and flashbangs, and two marksmen', 'Two charges under the road, and enough steel for a few mines'],
    watch: [
      'The column: armoured cars at both ends, trucks full of soldiers, and a tank in the middle. More of everything on Hard',
      'Whoever is out in the street when they come gets seen, and then the surprise is gone',
      'The tank can push the wreckage aside. That takes it about half a minute',
      'Riflemen, gunners, a marksman and special forces get out of the trucks and come into the houses after you',
      'If three vehicles get out of the town, you’ve lost',
      'Once the column is finished, more of them come from every side',
    ],
    tips: [
      'Right-click a house to send people in, or its steps to send them up onto the roof. They find themselves a window or a place at the edge. Nobody notices them there, and they hold their fire',
      'Once the street is shut, the tank goes for the wreckage at the far end, in the east. Have the rockets on the roofs there, the Bakery and the Cobbler: from above they hit it where the armor is thinnest',
      'Then tell the rockets what to shoot at. The tank first, or it clears the way for all the others',
      'Spring it with the button on the card, or with Enter. A shot of your own does it as well, but the charges stay buried until you press the button',
      'Leave somebody behind the door of every house you want to keep',
      'Before it’s over, think about the way out: down the lane by the tea house, and south to the trucks',
    ],
    quiet: false,
  },
  turncoat: {
    situation:
      'One last fort stands between the food trucks and Port Merrin, and eight of ours are locked up inside. Haldric’s people are about to leave it, and they won’t take prisoners along. Two operators get in and open the cage. Then you turn the fort’s own guns on its garrison, and hold the place until the helicopters come at first light.',
    have: ['Two operators with silenced rifles and ropes', 'Then: the eight prisoners, armed with whatever they can find', 'And every gun you manage to take'],
    watch: [
      'There are two alarm boxes inside, and a camera in the south-east corner that watches the drain',
      'Pairs of guards walk north and south of the walls',
      'There’s a gun tower on each western corner, and a mortar pit',
      'When the guns are yours, they come back for the fort: three attacks, all from the west',
    ],
    tips: [
      'The drain in the south comes up inside. The other way in is over the north wall, with a rope',
      'The breaker outside the north wall switches off the lights and the camera',
      'Take out the guards by the cage from behind, without a sound, and hide them before the pair comes past',
    ],
    quiet: true,
  },
};

// ------------------------------------------------------------------ the map

export type MarkKind = 'you' | 'goal' | 'away' | 'alarm' | 'breaker' | 'tunnel' | 'camera' | 'gun' | 'fuel' | 'rock' | 'charge' | 'phone' | 'maybe' | 'force' | 'perch' | 'weak' | 'hide' | 'lookout';

export interface Mark {
  kind: MarkKind;
  x: number;
  z: number;
}

/** A way they walk (or drive, or attack), or a good one for you. */
export interface Route {
  kind: 'rounds' | 'road' | 'attack' | 'way';
  points: { x: number; z: number }[];
}

export interface BriefingMap {
  marks: Mark[];
  routes: Route[];
  /** Buildings and walls: tile rectangles. */
  blocks: { x: number; z: number; w: number; h: number; mine: boolean | null }[];
  /** Houses you can go into, by name. */
  houses: { x: number; z: number; name: string }[];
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
  charge: { letter: 'X', name: 'Charge under the road' },
  phone: { letter: 'L', name: 'Telephone line' },
  maybe: { letter: '?', name: 'Could be here' },
  force: { letter: '▲', name: 'More of yours, later' },
  perch: { letter: 'S', name: 'Good place to shoot from' },
  weak: { letter: '!', name: 'Your weakest spots' },
  hide: { letter: 'H', name: 'Good place to hide' },
  lookout: { letter: 'E', name: 'Lookout' },
};

export const ROUTE_NAMES: Record<Route['kind'], string> = { rounds: 'Guards on their rounds', road: 'Their road', attack: 'Where they attack from', way: 'A good way in and out' };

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
  storm: { marks: [{ kind: 'away', x: 74, z: 26 }, { kind: 'lookout', x: LOOKOUT.x + 1, z: LOOKOUT.z + 1 }], routes: WAY.map((points) => ({ kind: 'way' as const, points: [...points] })) },
  convoy: {
    routes: [
      { kind: 'road', points: [{ x: 108, z: 63 }, { x: 88, z: 62 }, { x: 78, z: 42 }, { x: 66, z: 39.5 }, { x: 52, z: 42 }, { x: 28, z: 56 }, { x: 12, z: 62 }] },
      { kind: 'road', points: [{ x: 108, z: 65 }, { x: 88, z: 66 }, { x: 80, z: 90 }, { x: 66, z: 91.5 }, { x: 52, z: 88 }, { x: 28, z: 72 }, { x: 12, z: 66 }] },
    ],
  },
  longshot: { marks: [{ kind: 'away', x: 15, z: 108 }] },
  quarter: { marks: WAYS_IN.map((w) => ({ kind: 'weak' as const, x: w.x, z: w.z })), routes: WAYS_IN.map((w) => ({ kind: 'attack' as const, points: [...w.by, { x: w.x, z: w.z }] })) },
  market: {
    marks: [{ kind: 'charge', ...CHARGES[0], until: 2 }, { kind: 'charge', ...CHARGES[1], until: 2 }, { kind: 'away', ...PICKUP }],
    routes: [{ kind: 'road', points: [{ x: 13, z: 54 }, { x: 90, z: 54 }] }, { kind: 'way', points: [{ x: 53, z: 72 }, { x: 51, z: 84 }, { ...PICKUP }] }],
  },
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
  // (On the way to the radar the marker is on the drain and the breaker. The star belongs on what it's all about.)
  const early = key === 'storm' && stage < 2;
  const target = free || early ? null : m.status(sim).marker;
  if (siege && target) add('weak', target.x, target.z);
  if (target && !guessing && !siege && !(key === 'convoy' && stage === 0) && !marks.some((o) => (o.kind === 'away' || o.kind === 'perch') && Math.hypot(o.x - target.x, o.z - target.z) < 3)) {
    marks.push({ kind: key === 'homecoming' && stage === 2 ? 'away' : 'goal', x: target.x, z: target.z });
  } else if (!target && (free || early || m.stage < 0)) for (const g of goals(sim, key)) add('goal', g.x, g.z);

  // What you're after is marked as that, whatever else it is.
  const goal = marks.filter((o) => o.kind === 'goal');
  for (let k = marks.length - 1; k >= 0; k--) if (marks[k].kind !== 'goal' && marks[k].kind !== 'maybe' && goal.some((g) => Math.hypot(g.x - marks[k].x, g.z - marks[k].z) < 1.2)) marks.splice(k, 1);

  const rounds = (difficulty !== 'hard' || m.has('schedule')) && !guessing;
  if (rounds) routes.push(...patrolRounds(sim));
  routes.push(...(EXTRA[key].routes ?? []));
  marks.push({ kind: 'you', x: you.x, z: you.z });

  // Everything marked, and some ground around it.
  const { map } = sim;
  const xs = [...marks, ...routes.flatMap((r) => r.points), ...map.houses.flatMap((h) => [{ x: h.x0, z: h.z0 }, { x: h.x0 + h.w, z: h.z0 + h.h }])];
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
    houses: map.houses.map((h) => ({ x: h.x0 + h.w / 2, z: h.z0 + h.h, name: h.name })),
    view: { x: x0, z: z0, w: x1 - x0, h: z1 - z0 },
    note: guessing ? 'Captain Vale is in one of the three camps. The drone will show you which.' : !rounds && (BRIEFINGS[key].quiet || key === 'founding') ? 'On Hard, the map doesn’t show where their patrols walk.' : null,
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
  const kind = { blackout: 'generator', storm: 'radar', longshot: null, turncoat: 'cell', relief: 'hq', founding: null, eve: null, fort: 'hq', hold: null, vigil: null, homecoming: null, convoy: null, quarter: null, market: null }[key];
  const s = kind && sim.structures.find((o) => o.kind === kind && (key === 'relief' || o.owner === ENEMY));
  return s ? [{ x: s.tx + s.w / 2, z: s.tz + s.h / 2 }] : [];
}

/** What the difficulty you picked means for getting past them. */
export const LEVELS: Record<Difficulty, string> = {
  easy: 'Easy: fewer guards, slow to believe their own eyes. A stone fools them every time you let a little time go by.',
  normal: 'Normal: a guard who half sees or hears something comes over to look, and wakes the others when they find you.',
  hard: 'Hard: more guards with sharper eyes, who come to look at the smallest thing and take longer to calm down.',
};
