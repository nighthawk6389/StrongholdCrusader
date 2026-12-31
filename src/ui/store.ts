import type { DayReport } from '../game/campaign';
import type { GroundOrder } from '../game/squad';
import type { MissionKey, MissionStatus } from '../sim/missions';
import { create } from 'zustand';
import type { Difficulty } from '../sim/ai';
import type { PhaseName } from '../sim/clock';
import type { MoraleFactor } from '../sim/economy';
import type { GameMode } from '../sim/scenario';
import type { StructureKind, StructureStatus } from '../sim/structures';
import type { RadioEntry } from '../game/radioLog';

export interface EcoSnapshot {
  funds: number;
  timber: number;
  concrete: number;
  steel: number;
  fuel: number;
  produce: number;
  meat: number;
  /** Armory stock: rifles, machine guns, scoped rifles, breach kits. */
  gear: number[];
  materialsCap: number;
  foodCap: number;
  gearCap: number;
  population: number;
  idle: number;
  housing: number;
  morale: number;
  /** Morale change per second. */
  trend: number;
  factors: MoraleFactor[];
  rationLevel: number;
  taxLevel: number;
  /** Seconds of food at current rations (Infinity if none eaten). */
  foodSeconds: number;
  /** Funds per minute from taxes (negative when bribing). */
  taxPerMin: number;
}

export interface PlacingInfo {
  kind: StructureKind;
  name: string;
  cost: string;
  valid: boolean;
  reason: string | null;
  /** Touch: a position has been chosen and can be confirmed. */
  hasSpot: boolean;
  rotatable: boolean;
  /** Wall-line placement state (null for other buildings). */
  wall: { anchored: boolean; ended: boolean; tiles: number } | null;
}

export interface RecruitOption {
  kind: number;
  name: string;
  blurb: string;
  cost: string;
  /** Matching weapons in the armory. */
  stock: number;
  /** Shown instead of the armory count (vehicles). */
  note?: string;
  /** Why it can't be trained right now (null = it can). */
  blocker: string | null;
  /** Why five of them can't (null = they can). */
  fiveBlocker: string | null;
}

export interface BuildingInfo {
  id: number;
  kind: StructureKind;
  name: string;
  description: string;
  /** Barracks, motor pool, contracts office: whether a rally point is set (null for other buildings). */
  rally: boolean | null;
  status: StructureStatus;
  workers: number;
  jobs: number;
  active: boolean;
  canDemolish: boolean;
  refund: string;
  storage: string | null;
  hp: number;
  maxHp: number;
  enemy: boolean;
  powered: boolean;
  recipes: { options: string[]; selected: number } | null;
  recruit: RecruitOption[] | null;
  /** Trade Post rows (null for other buildings). */
  trade: TradeRow[] | null;
  /** Drone Bay: what it can launch and how many drones are up. */
  drones: { options: DroneOption[]; count: number; cap: number } | null;
  /** Gun tower status. */
  turret: { crewed: boolean; ammo: number; mag: number } | null;
  /** You can take direct control of it (gun towers, searchlights). */
  controllable: boolean;
  /** Fuel trench: can be lit / is burning. */
  ignite: boolean;
  burning: boolean;
  /** Upgrade level and the next upgrade on offer (null when fully upgraded or not upgradeable). */
  level: number;
  upgrade: { name: string; description: string; cost: string; blocker: string | null } | null;
  /** Contracts Office: PMC teams for hire. */
  contracts: ContractOption[] | null;
}

export interface ContractOption {
  index: number;
  name: string;
  blurb: string;
  cost: string;
  /** Why it can't be signed right now (null = it can). */
  blocker: string | null;
}

export interface DroneOption {
  kind: number;
  name: string;
  blurb: string;
  cost: string;
  /** Why it can't launch right now (null = it can). */
  blocker: string | null;
}

/** What you're possessing: a soldier, a drone, a gun tower or a searchlight. */
export interface ControlInfo {
  kind: 'soldier' | 'drone' | 'turret' | 'light' | 'vehicle';
  /** Howitzer set-up progress 0..1 (null for anything else). */
  deploy: number | null;
  /** Howitzer (fires shells at the ground under the crosshair). */
  artillery: boolean;
  name: string;
  /** Health 0..1. */
  hp: number;
  /** Rounds in the magazine / belt and its size (mag 0 = no gun). */
  /** What's in their hands, and whether it fires on for as long as you hold the trigger (null = no choice). */
  gun: string | null;
  fireMode: 'auto' | 'single' | null;
  ammo: number;
  mag: number;
  /** Reload progress 0..1 while reloading, else null. */
  reload: number | null;
  /** Breach charges carried (assault ramps for a Breacher). */
  charges: number;
  /** Breacher: G pushes a ramp or fills a ditch. */
  dozer: boolean;
  /** Charge-plant (or ramp / ditch work) progress 0..1, else null. */
  plant: number | null;
  /** What they're working on instead of a charge (an alarm box, a lock…). */
  doing: string | null;
  /** Drone battery 0..1 and seconds left (null for non-drones). */
  battery: number | null;
  batterySec: number;
  /** Strike drone: fire = dive. */
  strike: boolean;
  diving: boolean;
  /** Gun tower: a soldier is up top (it can fire). */
  crewed: boolean;
  nvgAvailable: boolean;
  nvgOn: boolean;
  /** Aiming through a real scope (big zoom). */
  scope: boolean;
  /** What the Use key would do here, in a few words. */
  use: string | null;
  /** On foot with a free hand: can throw a stone to draw somebody off (0..1: how soon again; null = can't). */
  toss: number | null;
  /** Flashbangs and grenades left, how blinded you are by one (0..1), and one lying near you: which way, and seconds left. */
  flash: number;
  frag: number;
  grenade: { bearing: number; sec: number } | null;
  dazed: number;
  /** Dragging a body. */
  hauling: boolean;
  /** Hanging on a rope; keeping low. */
  roped: boolean;
  crouched: boolean;
  /** Special forces: how close somebody is to spotting them, where that is (radians clockwise from where you look; null = nobody), and whether their squad holds its fire. */
  stealth: { notice: number; bearing: number | null; gun: boolean; heard: boolean; lit: number; tight: boolean } | null;
  /** Soldiers following you. */
  squad: number;
  /** Fireteam id of whoever you control (-1 = none). */
  team: number;
  /** Soldiers who take your orders while you're on foot (0 = none), their callsigns, and what you last told them. */
  orders: { count: number; teams: string; last: GroundOrder | null } | null;
}

/** One selected soldier: who they are and how they're doing. */
/** The mission card. */
export interface MissionHud extends MissionStatus {
  key: MissionKey;
  name: string;
  /** The briefing is open: before it starts, or looked up again on the way. */
  briefing: boolean;
  /** It has started. */
  begun: boolean;
  difficulty: Difficulty;
  /** What each stage asks for. */
  plan: { title: string; text: string }[];
  /** The last stage that can be started again from its beginning (null = none yet). */
  checkpoint: { stage: number; title: string } | null;
  /** A day of the campaign: who of the squad is on it, their gear and what earlier days won. */
  campaign: { day: string; squad: { role: string; names: string[] }[]; extras: { name: string; text: string }[] } | null;
  /** From the soldier you control to the marker: tiles, and radians clockwise from where you're looking. */
  distance: number | null;
  bearing: number | null;
}

export interface SoldierInfo {
  name: string;
  rank: number;
  kills: number;
  battles: number;
  /** The next rank and the progress towards it (null at the top). */
  next: { name: string; progress: number } | null;
}

export interface RollEntry {
  name: string;
  role: string;
  kills: number;
}

/** End of the battle: the people behind it. */
export interface RollCall {
  best: RollEntry | null;
  going: RollEntry[];
  fallen: RollEntry[];
  fallenMore: number;
}

export interface TradeRow {
  res: number;
  name: string;
  stock: number;
  buy: number;
  sell: number;
}

export interface WaveInfo {
  /** Waves launched so far. */
  index: number;
  total: number;
  /** Seconds until the next wave (null when all have launched). */
  nextIn: number | null;
  attackers: number;
}

export interface HudState {
  clock: string;
  phase: PhaseName;
  day: number;
  speed: number;
  paused: boolean;
  selectionCount: number;
  selectionLabel: string;
  /** The selection broken down by unit type (for splitting it). */
  selectionGroups: { kind: number; name: string; count: number }[];
  /** Exactly one soldier selected (null otherwise). */
  soldier: SoldierInfo | null;
  /** Callsigns of the fireteams in the selection. */
  selectionTeams: string[];
  canControl: boolean;
  /** Camera/control view. */
  view: 'rts' | 'control';
  gameMode: GameMode;
  /** One of the big maps: hills, roofs and long grass count. */
  country: string | null;
  wave: WaveInfo | null;
  result: { result: 'victory' | 'defeat'; reason: string; roll: RollCall } | null;
  /** Skirmish opponent (and the map you're on). */
  opponent: { name: string; difficulty: string; title: string; blurb: string; map: string } | null;
  /** Tutorial card: the current step (null outside the tutorial). */
  mission: MissionHud | null;
  tutorial: { index: number; total: number; title: string; text: string; done: boolean; finished: boolean } | null;
  /** Commander's Trail stage being played; `next` is set after a win that unlocks another stage. */
  trail: { stage: number; title: string; next: { stage: number; title: string } | null } | null;
  /** Campaign: what the day just won has changed, and the mission after it (null = that was the last). */
  campaignDay: { report: DayReport; next: string | null } | null;
  /** Latest radio message from the opponent. */
  taunt: { name: string; text: string } | null;
  /** Your fireteam leaders' latest messages, oldest first. */
  radio: RadioEntry[];
  power: { supply: number; demand: number };
  nightShift: boolean;
  /** Looking through night-vision optics (green view). */
  nvg: boolean;
  targeting: 'flare' | 'rally' | 'patrol' | 'attackMove' | 'frag' | 'flash' | null;
  /** What the selected soldiers have between them, and whether they've been told to keep low. */
  frags: number;
  flashes: number;
  sneaking: boolean;
  /** The house they're in: how many of its rooms somebody has looked at. */
  searching: { name: string; rooms: number; of: number; clear: boolean } | null;
  /** The house with several floors you're looking at from above: which one is shown, and who's on each (the roof last). */
  floors: { name: string; at: number; on: { mine: number; theirs: number }[] } | null;
  /** All selected soldiers are holding fire. */
  holdFire: boolean;
  /** All selected soldiers are holding their position. */
  holdPosition: boolean;
  /** Some of the selection is on its way somewhere and could just run (and whether all of those already do). */
  canRun: boolean;
  running: boolean;
  /** Units in control groups 1–4 (phone buttons). */
  groups: number[];
  /** Sim time of the latest "under attack" alert. */
  alertAt: number;
  /** Sim time (seconds) at the last HUD refresh. */
  simTime: number;
  /** Flares on hand. */
  flares: number;
  controlledHp: number;
  controlledName: string;
  control: ControlInfo | null;
  /** Latest hit you scored (for the crosshair hit marker); `t` keys the animation. */
  hitMarker: { kind: 'hit' | 'head' | 'kill'; t: number } | null;
  /** Direction you were last hit from, relative to where you're looking (radians, 0 = ahead). */
  damage: { angle: number; t: number } | null;
  /** Slow time to half speed while in direct control. */
  slowMo: boolean;
  aiming: boolean;
  pointerLocked: boolean;
  selectMode: boolean;
  isTouch: boolean;
  /** There are houses here to go into. */
  houses: boolean;
  /** Some of them with several floors. */
  tall: boolean;
  fps: number;
  simMs: number;
  playerUnits: number;
  enemyUnits: number;
  showHelp: boolean;
  /** The card before the clock starts. */
  start: boolean;
  tip: { id: string; title: string; text: string } | null;
  showSettings: boolean;
  /** Asking whether (and from where) to start again. */
  showAgain: boolean;
  debug: boolean;
  quality: string;
  toast: string | null;
  eco: EcoSnapshot;
  placing: PlacingInfo | null;
  building: BuildingInfo | null;
  buildOpen: boolean;
  moraleOpen: boolean;
}

export const useHud = create<HudState>(() => ({
  clock: '--:--',
  phase: 'day',
  day: 1,
  speed: 1,
  paused: false,
  selectionCount: 0,
  selectionLabel: '',
  selectionGroups: [],
  soldier: null,
  selectionTeams: [],
  canControl: false,
  view: 'rts',
  gameMode: 'sandbox',
  country: null,
  wave: null,
  result: null,
  opponent: null,
  trail: null,
  campaignDay: null,
  mission: null,
  tutorial: null,
  taunt: null,
  radio: [],
  power: { supply: 0, demand: 0 },
  nightShift: false,
  nvg: false,
  targeting: null,
  holdFire: false,
  holdPosition: false,
  frags: 0,
  flashes: 0,
  sneaking: false,
  searching: null,
  floors: null,
  canRun: false,
  running: false,
  groups: [0, 0, 0, 0],
  alertAt: -1e9,
  simTime: 0,
  flares: 3,
  controlledHp: 1,
  controlledName: '',
  control: null,
  hitMarker: null,
  damage: null,
  slowMo: false,
  aiming: false,
  pointerLocked: false,
  selectMode: false,
  isTouch: false,
  houses: false,
  tall: false,
  fps: 0,
  simMs: 0,
  playerUnits: 0,
  enemyUnits: 0,
  showHelp: false,
  start: false,
  tip: null,
  showSettings: false,
  showAgain: false,
  debug: false,
  quality: 'high',
  toast: null,
  eco: {
    funds: 0,
    timber: 0,
    concrete: 0,
    steel: 0,
    fuel: 0,
    produce: 0,
    meat: 0,
    gear: [0, 0, 0, 0],
    materialsCap: 0,
    foodCap: 0,
    gearCap: 0,
    population: 0,
    idle: 0,
    housing: 0,
    morale: 50,
    trend: 0,
    factors: [],
    rationLevel: 2,
    taxLevel: 3,
    foodSeconds: Infinity,
    taxPerMin: 0,
  },
  placing: null,
  building: null,
  buildOpen: false,
  moraleOpen: false,
}));

export const setHud = (patch: Partial<HudState>): void => useHud.setState(patch);
