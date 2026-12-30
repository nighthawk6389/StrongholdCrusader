import type { GameMode } from '../sim/scenario';
import type { PhaseName } from '../sim/clock';
import type { StructureKind } from '../sim/structures';
import { UnitKind } from '../sim/unitTypes';

/** What a tip can look at to decide whether now is the time for it. */
export interface TipFacts {
  mode: GameMode;
  /** Looking down on the battle, or through somebody's eyes. */
  view: 'rts' | 'control';
  /** Seconds played since the game started or was picked up again. */
  played: number;
  phase: PhaseName;
  /** You can build here (some missions have no building). */
  builds: boolean;
  idle: number;
  /** Lumber camps, quarries, farms and other places of work. */
  workplaces: number;
  foodSeconds: number;
  morale: number;
  funds: number;
  /** Wall sections, and soldiers standing on them. */
  walls: number;
  manned: number;
  floodlights: number;
  generatorOk: boolean;
  /** Soldiers selected, and their kinds. */
  selected: number;
  kinds: ReadonlySet<number>;
  /** The building that's open, if it's yours. */
  building: StructureKind | null;
  /** On foot: what you are, and how many follow you. */
  playing: number | null;
  followers: number;
  /** On foot: somebody could make you out right now. */
  watched: boolean;
  /** You were attacked in the last few seconds. */
  attacked: boolean;
  /** Is there a shut enemy gate; does one of yours stand open; did somebody throw your breaker? */
  theirGate: boolean;
  myGateOpen: boolean;
  myPowerOut: boolean;
  /** Fireteams calling for help on the radio. */
  calls: number;
  enemiesNear: boolean;
  /** One of the big maps, with hills, roofs and long grass. */
  country: boolean;
  /** There are houses here to go into. */
  houses: boolean;
  /** On foot: flashbangs left. */
  flash: number;
  /** Grenades you have with you, or the soldiers you've picked have between them. */
  frag: number;
  /** Somebody of yours heard something a moment ago. */
  heard: boolean;
  /** On foot: standing in long grass or crops, or up on a roof, a tank or a lookout. */
  inGrass: boolean;
  aloft: boolean;
}

export interface Tip {
  id: string;
  title: string;
  desktop: string;
  touch?: string;
  /** Which view it belongs to. */
  view: 'rts' | 'control';
  /** Also useful in missions (their briefings cover the rest). */
  missions?: boolean;
  when(f: TipFacts): boolean;
  /** They've done it already: no need to say so. */
  known?(f: TipFacts): boolean;
}

const fighting = (f: TipFacts): boolean => f.mode !== 'sandbox';

/** One at a time, each once, at the moment it helps. Those further up go first. */
export const TIPS: Tip[] = [
  // ---- on foot
  {
    id: 'foot',
    view: 'control',
    missions: true,
    title: 'You have the gun',
    desktop: 'Hold the right button to aim. Automatic guns climb, so fire in bursts, and crouch with C to steady them. Esc goes back up.',
    touch: 'Hold Aim to look down the sights. Automatic guns climb, so fire in bursts, and crouch to steady them. Exit goes back up.',
    when: (f) => f.playing !== null,
  },
  {
    id: 'unseen',
    view: 'control',
    missions: true,
    title: 'Somebody may see you',
    desktop: 'The eye over you fills while they make you out. Get behind something, or crouch with C and stay out of the light, and it empties again.',
    touch: 'The eye over you fills while they make you out. Get behind something, or crouch and stay out of the light, and it empties again.',
    when: (f) => f.playing === UnitKind.Operator && f.watched,
  },
  {
    id: 'squad',
    view: 'control',
    missions: true,
    title: 'Your squad is with you',
    desktop: 'Aim at something and press 1 to send them at it, 2 to have them hold it, 3 to call them back. E makes you the next soldier.',
    touch: 'Aim at something and tap Attack or Hold to send them there, On me to call them back. Swap makes you the next soldier.',
    when: (f) => f.playing !== null && f.followers > 0,
  },
  {
    id: 'grass',
    view: 'control',
    title: 'You are hidden here',
    desktop: 'In long grass and crops they only see you close up, least of all if you crouch with C. A shot gives you away, and grass stops no bullets.',
    touch: 'In long grass and crops they only see you close up, least of all if you crouch. A shot gives you away, and grass stops no bullets.',
    when: (f) => f.inGrass,
  },
  {
    id: 'aloft',
    view: 'control',
    title: 'A good place to shoot from',
    desktop: 'From up here you see over walls and grass, and your rounds carry further. Crouch with C and the edge covers you.',
    touch: 'From up here you see over walls and grass, and your rounds carry further. Crouch and the edge covers you.',
    when: (f) => f.aloft,
  },
  {
    id: 'flash',
    view: 'control',
    missions: true,
    title: 'Clearing a room',
    desktop: 'Hold X to see where a flashbang would go and let go to throw it. Look away until it goes off, then go in. For a few seconds nobody in there can shoot back.',
    touch: 'Hold Flash to see where a flashbang would go and let go to throw it. Look away until it goes off, then go in. For a few seconds nobody in there can shoot back.',
    when: (f) => f.houses && f.flash > 0 && f.playing !== null,
  },
  {
    id: 'grenade',
    view: 'control',
    missions: true,
    title: 'Grenades',
    desktop: 'Hold Z to aim one, let go to throw it. It goes off after two and a half seconds. A red mark on your screen means one is lying next to you: run.',
    touch: 'Hold Gren. to aim one, let go to throw it. It goes off after two and a half seconds. A red mark on your screen means one is lying next to you: run.',
    when: (f) => f.frag > 0 && f.playing !== null && f.enemiesNear,
  },
  // ---- from above, urgent first
  {
    id: 'heard',
    view: 'rts',
    missions: true,
    title: 'Your people heard something',
    desktop: 'A pale blue ring shows about where. Soldiers who stand still hear best. Keep low (L) makes yours hard to hear, and a grenade (G) goes over a wall.',
    touch: 'A pale blue ring shows about where. Soldiers who stand still hear best. Keep low makes yours hard to hear, and a grenade goes over a wall.',
    when: (f) => f.heard && f.frag > 0,
  },
  {
    id: 'my-gate',
    view: 'rts',
    title: 'Your gate stands open',
    desktop: 'Anybody can walk in. Right-click it with a soldier selected to shut it. Soldiers with nothing to do near it go by themselves once it is clear.',
    touch: 'Anybody can walk in. Tap it with a soldier selected to shut it. Soldiers with nothing to do near it go by themselves once it is clear.',
    when: (f) => f.myGateOpen,
  },
  {
    id: 'my-power',
    view: 'rts',
    title: 'Somebody cut your power',
    desktop: 'Raiders are inside. Right-click the breaker box by your HQ with a soldier selected to switch it back on, and look at your gates.',
    touch: 'Raiders are inside. Tap the breaker box by your HQ with a soldier selected to switch it back on, and look at your gates.',
    when: (f) => f.myPowerOut,
  },
  {
    id: 'raid',
    view: 'rts',
    title: 'Open their gate from inside',
    desktop: 'Right-click an enemy gate with only operators selected. One of them sneaks in over the wall and opens it. Have your army waiting outside.',
    touch: 'Tap an enemy gate with only operators selected. One of them sneaks in over the wall and opens it. Have your army waiting outside.',
    when: (f) => fighting(f) && f.theirGate && f.selected > 0 && f.kinds.size === 1 && f.kinds.has(UnitKind.Operator) && (f.phase === 'dusk' || f.phase === 'night'),
  },
  {
    id: 'attacked',
    view: 'rts',
    missions: true,
    title: "You're under attack",
    desktop: 'Press Tab to go straight to it. Red marks on the map show the others.',
    touch: 'Tap the warning beside the map to go straight to it. Red marks on the map show the others.',
    when: (f) => f.attacked,
  },
  {
    id: 'houses',
    view: 'rts',
    missions: true,
    title: 'Into the houses',
    desktop: 'Right-click a house with soldiers selected and they clear it, then take the windows. Right-click its outside steps to send them up to the roof.',
    touch: 'Tap a house with soldiers selected and they clear it, then take the windows. Tap its outside steps to send them up to the roof.',
    when: (f) => f.houses && f.selected > 0,
  },
  {
    id: 'calls',
    view: 'rts',
    missions: true,
    title: 'A team wants help',
    desktop: 'Click the message to look, or press Enter to take over their leader and fight it yourself.',
    touch: 'Tap the message to look, or Take over to become their leader and fight it yourself.',
    when: (f) => f.calls > 0,
  },
  {
    id: 'operators',
    view: 'rts',
    missions: true,
    title: 'SF Operators',
    desktop: "They see in the dark, shoot without a sound and throw a rope over a wall. They hold their fire until you shoot or they're spotted.",
    when: (f) => f.kinds.has(UnitKind.Operator),
  },
  {
    id: 'orders',
    view: 'rts',
    missions: true,
    title: 'Giving orders',
    desktop: 'Right-click the ground to move, an enemy to attack, or the top of a wall to man it. Right-click the same spot twice and they run.',
    touch: 'Tap the ground to move, an enemy to attack, or the top of a wall to man it. Tap the same spot twice and they run.',
    when: (f) => f.selected > 0,
  },
  {
    id: 'ground',
    view: 'rts',
    title: 'Use the ground',
    desktop: 'Right-click a roof with steps, a fuel tank or a lookout and soldiers climb it. They see and shoot further from there. Long grass hides them on the way.',
    touch: 'Tap a roof with steps, a fuel tank or a lookout and soldiers climb it. They see and shoot further from there. Long grass hides them on the way.',
    when: (f) => f.country && f.selected > 0 && f.played > 20,
  },
  {
    id: 'dark-ground',
    view: 'rts',
    title: 'What nobody can see',
    desktop: 'Nobody of yours can see the darker ground: behind hills, houses and walls anything may be waiting. Somebody up high clears a lot of it.',
    when: (f) => f.country && f.played > 90,
  },
  {
    id: 'engineers',
    view: 'rts',
    missions: true,
    title: 'Engineers open walls',
    desktop: 'Right-click an enemy wall or gate and they blow a hole in it. They need covering on the way.',
    touch: 'Tap an enemy wall or gate and they blow a hole in it. They need covering on the way.',
    when: (f) => f.selected > 0 && f.kinds.has(UnitKind.Engineer),
  },
  {
    id: 'work',
    view: 'rts',
    title: 'Give people work',
    desktop: 'Press B and put a Lumber Camp by the trees, then a Quarry against the brown rocks. Idle people start there by themselves.',
    touch: 'Tap Build and put a Lumber Camp by the trees, then a Quarry against the brown rocks. Idle people start there by themselves.',
    when: (f) => f.builds && f.idle >= 3 && f.workplaces < 2,
    known: (f) => f.workplaces >= 3,
  },
  {
    id: 'food',
    view: 'rts',
    title: 'Food is running down',
    desktop: 'Build an Orchard on the green ground by the oasis, or a Goat Ranch anywhere. Hungry people leave.',
    when: (f) => f.builds && f.foodSeconds < 240 && f.workplaces > 0,
  },
  {
    id: 'walls',
    view: 'rts',
    title: 'Wall in',
    desktop: 'Choose Concrete Wall and drag a line across the east side. A Gatehouse in it opens for your own troops only.',
    touch: 'Choose Concrete Wall, tap where it starts and where it ends. A Gatehouse in it opens for your own troops only.',
    when: (f) => f.builds && fighting(f) && f.played > 60 && f.walls < 6 && f.workplaces >= 2,
    known: (f) => f.walls >= 12,
  },
  {
    id: 'man',
    view: 'rts',
    title: 'Get up on the walls',
    desktop: 'With soldiers selected, right-click the top of a wall. Up there they shoot further and are harder to hit. They need Stairs against it to climb.',
    touch: 'With soldiers selected, tap the top of a wall. Up there they shoot further and are harder to hit. They need Stairs against it to climb.',
    when: (f) => f.builds && f.walls >= 6 && f.manned === 0,
    known: (f) => f.manned > 0,
  },
  {
    id: 'barracks',
    view: 'rts',
    title: 'Training soldiers',
    desktop: 'Each one takes an idle person, a weapon and funds. An Arms Factory makes weapons out of steel, and a Scrap Yard makes steel.',
    when: (f) => f.building === 'barracks',
  },
  {
    id: 'control',
    view: 'rts',
    missions: true,
    title: 'Do it yourself',
    desktop: 'Select a soldier and press F to see through their eyes. Anyone else you selected follows you.',
    touch: 'Select a soldier and tap Take control to see through their eyes. Anyone else you selected follows you.',
    when: (f) => f.selected > 0 && (f.enemiesNear || f.played > 45),
  },
  {
    id: 'night',
    view: 'rts',
    title: 'Night is coming',
    desktop: 'After dark you only see what is lit, close by or noisy. Floodlights need a Generator. V fires a flare.',
    touch: 'After dark you only see what is lit, close by or noisy. Floodlights need a Generator. Flare lights up a spot for a while.',
    when: (f) => f.phase === 'dusk' || f.phase === 'night',
  },
  {
    id: 'morale',
    view: 'rts',
    title: 'People are unhappy',
    desktop: 'Click Morale in the top bar to change rations and taxes. Below 50 they start to leave; above it more arrive.',
    touch: 'Tap Morale in the top bar to change rations and taxes. Below 50 they start to leave; above it more arrive.',
    when: (f) => f.builds && f.morale < 50,
  },
  {
    id: 'guntower',
    view: 'rts',
    missions: true,
    title: 'Gun towers need a gunner',
    desktop: 'It fires by itself while a soldier is up top. Or press F with the tower selected and aim it yourself.',
    touch: 'It fires by itself while a soldier is up top. Or tap Take control with the tower selected and aim it yourself.',
    when: (f) => f.building === 'guntower',
  },
  {
    id: 'drones',
    view: 'rts',
    title: 'Drones',
    desktop: 'A recon drone sees heat through the dark. A strike drone dives on whatever you fly it into. Press F to fly either one.',
    touch: 'A recon drone sees heat through the dark. A strike drone dives on whatever you fly it into. Take control flies either one.',
    when: (f) => f.building === 'dronebay',
  },
];

const SEEN_KEY = 'siege-tips';
/** Seconds a tip stays up, and the quiet before the next one. */
export const TIP_SEC = 18;
const REST_SEC = 9;
/** Nothing in the first seconds: let them look around. */
const FIRST_SEC = 4;

function readSeen(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeSeen(ids: string[]): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable */
  }
}

let forgotten = 0;
/** Show them all again (Settings): also in the game that's going on behind it. */
export function forgetTips(): void {
  writeSeen([]);
  forgotten++;
}

/** Picks the tip for the moment: one at a time, never the same one twice, and never in a rush. */
export class Tips {
  current: Tip | null = null;
  private seen = new Set(readSeen());
  private left = 0;
  private rest = FIRST_SEC;
  private asOf = forgotten;

  /** Call a few times a second. True when what's on screen changed. */
  update(f: TipFacts, dt: number): boolean {
    if (this.asOf !== forgotten) {
      this.asOf = forgotten;
      this.seen.clear();
    }
    if (this.current) {
      this.left -= dt;
      if (this.left > 0 && this.current.view === f.view) return false;
      this.dismiss();
      return true;
    }
    if (f.mode === 'tutorial') return false; // that has its own card
    this.rest -= dt;
    if (this.rest > 0) return false;
    for (const t of TIPS) {
      if (this.seen.has(t.id) || t.view !== f.view || (f.mode === 'mission' && !t.missions)) continue;
      if (t.known?.(f)) {
        this.learn(t.id);
        continue;
      }
      if (!t.when(f)) continue;
      this.current = t;
      this.left = TIP_SEC;
      this.learn(t.id);
      return true;
    }
    return false;
  }

  dismiss(): void {
    this.current = null;
    this.rest = REST_SEC;
  }

  private learn(id: string): void {
    this.seen.add(id);
    // (Read again first: "show them again" in Settings, or another tab, may have changed it.)
    writeSeen([...new Set([...readSeen(), id])]);
  }
}
