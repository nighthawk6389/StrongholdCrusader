import { CYCLE_SEC, TICK_SEC, cycleInfo, phaseStartSec, type CycleInfo, type PhaseName } from './clock';
import { Combat } from './combat';
import { Drones } from './drones';
import { Traps, WIRE_SLOW } from './traps';
import { Ears, type Sound } from './ears';
import { Economy } from './economy';
import { AT_GOAL, CLIMB_BASE, DIR_X, DIR_Z, FlowFieldCache, SWITCH_LAYER, fieldKey } from './flowfield';
import { Vision } from './vision';
import { Block, STOREY, Tile, TOP_STEP, type GameMap } from './map';
import { Rooms } from './rooms';
import { Search } from './search';
import { Quiet } from './quiet';
import { Rng } from './rng';
import { STRUCTURE_DEFS, footprint, stepHeight, structureTop, type ResId, type Structure, type StructureKind } from './structures';
import { Awareness } from './awareness';
import { Devices } from './devices';
import { Grenades, type Thrown } from './grenades';
import { Habits } from './habits';
import { PLAIN, type Outfit } from './missions/orders';
import { DRAG_SPEED, Hands } from './hands';
import { Ropes, type RopeOffer } from './ropes';
import type { RadioMessage } from './radio';
import { CREEP_SPEED, Tactics, type Intent, type OrderKind } from './tactics';
import { UNIT_TYPES } from './unitTypes';
import type { Mission, MissionViewKind } from './missions';
import { ServiceRecords } from './service';
import { Order, UnitStore, STANCE_HOLD_FIRE, Posture } from './units';
import type { WaveDirector } from './waves';

/** Anything that plays a side from inside the deterministic step (AI commanders). */

/** Buildings that turn out units and can have a rally point. */
export const RALLY_KINDS = new Set<StructureKind>(['barracks', 'motorpool', 'contracts']);
export interface Controller {
  readonly owner: number;
  update(sim: Sim): void;
  /** Sees every event emitted during a step (before the UI drains them). */
  observe?(sim: Sim, events: readonly SimEvent[]): void;
}

export type Command =
  /** `run`: straight there at a run instead of bounding from cover to cover. */
  | { type: 'move'; owner: number; ids: number[]; x: number; z: number; layer?: number; run?: boolean }
  | { type: 'stop'; owner: number; ids: number[] }
  | {
      type: 'control';
      owner: number;
      id: number;
      /** World-space move intent, magnitude 0..1. */
      mx: number;
      mz: number;
      /** Aim yaw in radians (forward = (sin yaw, cos yaw)). */
      yaw: number;
      fire: boolean;
      aim: boolean;
      /** Aim pitch (radians, + up). With the camera position (ex, ey, ez) it defines the crosshair ray. */
      pitch?: number;
      ex?: number;
      ey?: number;
      ez?: number;
      reload?: boolean;
      /** Plant a breach charge on the enemy structure you're standing against. */
      plant?: boolean;
      /** Do whatever there is to do here (see `Sim.offer`): throw a rope over the wall in front, climb it, and so on. */
      use?: boolean;
      /** The gun is set to single shots: one for each press. */
      single?: boolean;
      /** Keep low: slower, steadier and harder to see. */
      crouch?: boolean;
      /** Throw a stone at whatever the crosshair is on. */
      toss?: boolean;
      /** Throw a flashbang, or a grenade, the way they're looking. */
      flash?: boolean;
      frag?: boolean;
    }
  /** Aim a gun tower (fire needs a soldier up top) or a searchlight yourself. */
  | {
      type: 'controlStructure';
      owner: number;
      id: number;
      yaw: number;
      pitch?: number;
      ex?: number;
      ey?: number;
      ez?: number;
      fire: boolean;
      aim: boolean;
      reload?: boolean;
    }
  /** Keep these units close to `leader` (your squad while you possess one of them). */
  | { type: 'follow'; owner: number; ids: number[]; leader: number }
  /** One of these throws a flashbang or a grenade at (x, z); `layer`: onto the roof there (1), or a floor further up. */
  | { type: 'throw'; owner: number; ids: number[]; x: number; z: number; kind: Thrown; layer?: number }
  /** Go and do something with a thing on the map (see Devices). */
  | { type: 'useDevice'; owner: number; ids: number[]; id: number }
  | { type: 'launchDrone'; owner: number; bay: number; kind: number }
  | { type: 'release'; owner: number; id: number }
  | { type: 'build'; owner: number; kind: StructureKind; tx: number; tz: number; rot?: number }
  /** Line of walls (or minefield, ditch, fuel trench, wire): flat [tx0, tz0, tx1, tz1, ...]. */
  | { type: 'buildWall'; owner: number; tiles: number[]; kind?: StructureKind }
  /** Set your fuel trench alight (needs one of your soldiers within range). */
  | { type: 'ignite'; owner: number; id: number }
  | { type: 'demolish'; owner: number; id: number }
  | { type: 'setActive'; owner: number; id: number; active: boolean }
  | { type: 'setRations'; owner: number; level: number }
  | { type: 'setTax'; owner: number; level: number }
  | { type: 'setRecipe'; owner: number; id: number; recipe: number }
  | { type: 'recruit'; owner: number; barracks: number; kind: number; count: number }
  /** Hire a PMC team (index into CONTRACTS) at a Contracts Office. */
  | { type: 'hire'; owner: number; office: number; contract: number }
  /** Trade Post: buy (amount > 0) or sell (amount < 0). */
  | { type: 'trade'; owner: number; res: ResId; amount: number }
  /** Fire an illumination flare at a point (needs one of your soldiers within range; costs funds). */
  | { type: 'flare'; owner: number; x: number; z: number }
  | { type: 'setNightShift'; owner: number; on: boolean }
  | { type: 'upgrade'; owner: number; id: number }
  | { type: 'attack'; owner: number; ids: number[]; target: number }
  | { type: 'attackStructure'; owner: number; ids: number[]; structure: number }
  /** Send units to assault `target`'s HQ (breaching walls on the way). */
  | { type: 'assault'; owner: number; ids: number[]; target: number }
  /** New units from this building head to (x, z); x < 0 clears it. */
  | { type: 'rally'; owner: number; id: number; x: number; z: number }
  | { type: 'stance'; owner: number; ids: number[]; holdFire: boolean }
  /** Whoever is on their way somewhere stops bounding and runs the rest. */
  | { type: 'run'; owner: number; ids: number[] }
  /** Hold position: fight from where you stand (no dashing for cover, flanking or pulling back). */
  | { type: 'holdPosition'; owner: number; ids: number[]; on: boolean }
  /** Move at a crouch from now on, or on their feet again: slower, and much harder to hear. */
  | { type: 'sneak'; owner: number; ids: number[]; on: boolean }
  /**
   * Tell a whole fireteam (`Team.id`) what to achieve: attack `target` (unit id), `structure` or the point
   * (x, z); hold the point (x, z); or cover the unit `target`. A member under direct control isn't moved.
   */
  | { type: 'teamOrder'; owner: number; team: number; intent: Intent['kind']; target?: number; structure?: number; x?: number; z?: number }
  | { type: 'attackMove'; owner: number; ids: number[]; x: number; z: number }
  | { type: 'patrol'; owner: number; ids: number[]; x: number; z: number }
  /** Missions: don't wait for the clock, start the next part. */
  | { type: 'missionReady'; owner: number };

export type SimEvent =
  | {
      type: 'shot';
      /** Firing unit, or -1 for a gun tower. */
      unit: number;
      owner: number;
      fromX: number;
      fromZ: number;
      fromY: number;
      toX: number;
      toZ: number;
      toY: number;
      hit: boolean;
      /** Unit hit (-1 = none) and whether it was a head hit (aimed fire). */
      target?: number;
      head?: boolean;
      /** Seconds into the tick that it left the barrel (guns fired by hand cycle faster than the clock ticks). */
      lag?: number;
      /** One of a shotgun's further pellets: seen, not heard. */
      quiet?: boolean;
      /** Fired by hand: exactly this one round, not a burst standing for several. */
      byHand?: boolean;
    }
  | { type: 'death'; unit: number; owner: number; x: number; z: number; y: number; body: number; kind: number; who: number; rank: number; kills: number }
  /** A soldier earned a higher rank (index into RANKS). */
  | { type: 'promoted'; unit: number; owner: number; rank: number }
  | { type: 'structureAdded'; id: number }
  | { type: 'structureRemoved'; id: number }
  | { type: 'structureDamaged'; id: number; x: number; z: number }
  | { type: 'structureDestroyed'; id: number; kind: StructureKind; owner: number; x: number; z: number }
  | { type: 'explosion'; x: number; z: number; owner: number }
  | { type: 'buildFailed'; owner: number; reason: string }
  | { type: 'treeFelled'; index: number }
  | { type: 'delivered'; owner: number; res: ResId; amount: number; x: number; z: number }
  | { type: 'arrived'; owner: number; unit: number }
  | { type: 'departed'; owner: number; x: number; z: number }
  | { type: 'recruited'; owner: number; unit: number; kind: number }
  | { type: 'wave'; owner: number; index: number; total: number; size: number }
  | { type: 'result'; result: 'victory' | 'defeat'; reason: string }
  | { type: 'taunt'; owner: number; name: string; text: string }
  | { type: 'flare'; owner: number; x: number; z: number }
  | { type: 'launched'; owner: number; unit: number; kind: number }
  /** A howitzer shell in flight (lands `flight` seconds later). */
  | { type: 'shell'; owner: number; fromX: number; fromZ: number; fromY: number; toX: number; toZ: number; toY: number; flight: number }
  /** A fuel trench caught fire. */
  | { type: 'ignited'; id: number; x: number; z: number }
  | { type: 'upgraded'; owner: number; id: number; kind: StructureKind; level: number }
  | { type: 'hired'; owner: number; name: string; ids: number[] }
  /** A Breacher pushed a ramp against `target`'s wall. */
  | { type: 'ramp'; owner: number; target: number; x: number; z: number }
  /** A mission stage begins: how to look at it, who with, and where. */
  | { type: 'mission'; stage: number; view: MissionViewKind; units: number[]; groups: number[][]; x: number; z: number }
  /** Something was done with a thing on the map (see Devices). `id`: the structure, or for trucks and tunnels the unit. */
  | { type: 'device'; what: string; kind: StructureKind; id: number; owner: number; x: number; z: number }
  /** The alarm has gone off. */
  | { type: 'siren'; owner: number; x: number; z: number }
  /** A grapnel is thrown, a rope tied on at the top, taken in again, or cut. */
  | { type: 'rope'; what: 'throw' | 'fix' | 'in' | 'cut'; owner: number; x: number; z: number }
  /** Quiet work without a gun (see Hands): somebody grabbed, down or loose again; a body taken hold of or left; a stone landing. */
  | { type: 'hands'; what: 'grab' | 'down' | 'loose' | 'lift' | 'drop' | 'clink'; unit: number; owner: number; x: number; z: number }
  | { type: 'stone'; unit: number; owner: number; fromX: number; fromY: number; fromZ: number; toX: number; toY: number; toZ: number; flight: number }
  /** A flashbang or a grenade leaves somebody's hand, and hits the ground. */
  | { type: 'thrown'; unit: number; owner: number; kind: Thrown; x: number; z: number }
  | { type: 'clink'; kind: Thrown; x: number; y: number; z: number }
  /** A grenade goes off. */
  | { type: 'frag'; owner: number; x: number; y: number; z: number }
  /** One side has heard something, about there. */
  | { type: 'heard'; owner: number; what: Sound; x: number; z: number; layer: number }
  /** A flashbang goes off. */
  | { type: 'flashbang'; owner: number; x: number; y: number; z: number }
  /** A door in one of the houses is opened. */
  | { type: 'door'; x: number; z: number; layer: number }
  /** Every room of a house has been looked into, and nobody's there. */
  | { type: 'cleared'; owner: number; house: number; x: number; z: number }
  /** They change shifts: a whistle at (x, z). */
  | { type: 'shift'; owner: number; x: number; z: number }
  /** A sentry lights a cigarette, or snores. */
  | { type: 'habit'; what: 'light' | 'snore'; unit: number; x: number; z: number }
  /** Somebody calls out (seen as a line over their head, heard if they're close). */
  | { type: 'bark'; unit: number; owner: number; text: string; loud: boolean }
  /** A fireteam leader on the radio. */
  | RadioMessage
  /** Feedback for a player action that didn't happen (shown as a toast). */
  | { type: 'notice'; owner: number; text: string };

/** Does placing or removing this kind of structure change where units can walk (so cached paths go stale)? */
function changesPaths(kind: StructureKind): boolean {
  const def = STRUCTURE_DEFS[kind];
  return def.blocks || def.deckH !== undefined || kind === 'gate' || def.trap === 'ditch';
}

export interface SimInit {
  map: GameMap;
  seed: number;
  /** Seconds into the day/night cycle at tick 0. */
  startSec: number;
}

const ROPE_OFFERS: Record<RopeOffer, string> = {
  throw: 'Throw a rope over the wall',
  climb: 'Climb the rope',
  fix: 'Let a rope down',
  down: 'Climb down the rope',
};

/** Commands that give soldiers something to do (and so end whatever they were posted to). */
const ORDERS = new Set<Command['type']>(['move', 'follow', 'attack', 'attackStructure', 'assault', 'attackMove', 'patrol', 'stop', 'useDevice']);

const FORMATION_SPACING = 0.78;
export const FLARE_COST = 15;
/** A flare must land within this distance of one of your soldiers. */
export const FLARE_REACH = 32;

export const Nav = {
  Moving: 0,
  Arrived: 1,
  Stuck: 2,
  Unreachable: 3,
  /** Breach field ran into an enemy structure (see `navObstacle`). */
  Blocked: 4,
} as const;

/**
 * The authoritative game simulation. Pure TypeScript, no DOM or rendering.
 * Advanced in fixed ticks via `step()`; all external changes arrive as `Command`s.
 */
export class Sim {
  readonly map: GameMap;
  readonly units = new UnitStore();
  readonly structures: Structure[] = [];
  readonly flow: FlowFieldCache;
  readonly rng: Rng;
  readonly economy: Economy;
  readonly combat: Combat;
  readonly vision: Vision;
  readonly drones: Drones;
  readonly traps: Traps;
  readonly service: ServiceRecords;
  readonly tactics: Tactics;
  readonly awareness: Awareness;
  readonly ropes: Ropes;
  readonly devices: Devices;
  readonly hands: Hands;
  readonly habits: Habits;
  readonly quiet: Quiet;
  readonly rooms: Rooms;
  readonly search: Search;
  readonly grenades: Grenades;
  readonly ears: Ears;
  /** What one side's soldiers wear and carry (campaign missions). */
  outfit: Outfit = { ...PLAIN };
  director: WaveDirector | null = null;
  /** Player whose victory/defeat is tracked. */
  defender = 1;
  /** Skirmish opponent: lose your HQ or Commander and you lose; take theirs and you win. */
  opponent = 0;
  readonly controllers: Controller[] = [];
  result: { result: 'victory' | 'defeat'; reason: string } | null = null;
  tick = 0;
  startSec: number;
  /** Missions can stop the sun: seconds into the day/night cycle, or null for a clock that runs. */
  holdClock: number | null = null;
  /** How far anyone can see, against clear air (sandstorms). */
  haze = 1;
  /** The mission being played (also in `controllers`), or null. */
  mission: Mission | null = null;
  /** Structure id a breach-mode navigation step ran into. */
  navObstacle = -1;

  private queue: Command[] = [];
  private events: SimEvent[] = [];
  private nextStructureId = 1;
  private readonly structById = new Map<number, Structure>();
  private readonly cellHead: Int32Array;
  private readonly cellNext: Int32Array;

  constructor(init: SimInit) {
    this.map = init.map;
    this.rng = new Rng(init.seed);
    this.startSec = init.startSec;
    this.flow = new FlowFieldCache(this.map, 64);
    this.economy = new Economy(this);
    this.combat = new Combat(this);
    this.vision = new Vision(this);
    this.drones = new Drones(this);
    this.traps = new Traps(this);
    this.service = new ServiceRecords(this, init.seed);
    this.tactics = new Tactics(this);
    this.awareness = new Awareness(this);
    this.ropes = new Ropes(this);
    this.devices = new Devices(this);
    this.hands = new Hands(this);
    this.habits = new Habits(this);
    this.quiet = new Quiet(this);
    this.rooms = new Rooms(this);
    this.search = new Search(this);
    this.grenades = new Grenades(this);
    this.ears = new Ears(this);
    this.cellHead = new Int32Array(this.map.width * this.map.height).fill(-1);
    this.cellNext = new Int32Array(this.units.alive.length).fill(-1);
  }

  /** A mission with rules of its own (nothing mends, alarms carry everywhere), as opposed to a battle. */
  get scripted(): boolean {
    return this.mission !== null && !this.mission.battle;
  }

  get timeSec(): number {
    return this.startSec + this.tick * TICK_SEC;
  }

  /** Seconds since the match started. */
  get elapsed(): number {
    return this.tick * TICK_SEC;
  }

  get cycle(): CycleInfo {
    return cycleInfo(this.holdClock ?? this.timeSec);
  }

  enqueue(cmd: Command): void {
    this.queue.push(cmd);
  }

  emit(e: SimEvent): void {
    this.events.push(e);
  }

  /** Returns and clears events produced since the last call. */
  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** After a save is restored into this sim: rebuild the indexes and caches that aren't saved. */
  afterRestore(): void {
    this.structById.clear();
    for (const s of this.structures) {
      s.level ??= 1; // saves from before upgrades existed
      this.structById.set(s.id, s);
    }
    this.flow.clear();
    this.tactics.afterRestore();
    this.queue = [];
    this.events = [];
  }

  /** Dev helper: jump the day/night clock to the start of a phase (does not advance the sim). */
  skipToPhase(phase: PhaseName): void {
    const now = this.timeSec;
    const cycleStart = now - (now % CYCLE_SEC);
    let target = cycleStart + phaseStartSec(phase);
    if (target <= now) target += CYCLE_SEC;
    this.startSec += target - now;
  }

  // ---------------------------------------------------------------- structures

  /** Place a structure without validation or cost (scenario setup, or after Economy checks). */
  placeStructure(kind: StructureKind, owner: number, tx: number, tz: number, rot = 0): Structure | null {
    const def = STRUCTURE_DEFS[kind];
    const { w, h } = footprint(kind, rot);
    const map = this.map;
    for (let z = tz; z < tz + h; z++) {
      for (let x = tx; x < tx + w; x++) {
        if (!map.isWalkableTile(x, z) || map.structAt[map.idx(x, z)] !== 0) return null;
      }
    }
    // Stairs turn to whatever they lead up to, and reach its top.
    if (kind === 'stairs') rot = this.economy.stairsFacing(tx, tz, owner) ?? rot;
    const steps = kind === 'stairs' || kind === 'ramp';
    const s: Structure = {
      id: this.nextStructureId++,
      kind,
      owner,
      tx,
      tz,
      w,
      h,
      hp: def.hp,
      rot,
      doorX: tx + w / 2,
      doorZ: tz + h + 0.5,
      workers: [],
      active: true,
      status: def.jobs ? 'noWorker' : 'ok',
      recipe: 0,
      powered: !def.power || def.power > 0,
      burn: 0,
      seenBy: 0,
      defuse: 0,
      level: 1,
      aim: rot,
      cooldown: 0,
      ammo: def.turret?.mag ?? 0,
      reload: 0,
      target: -1,
      manualUntil: -1,
      wait: 0,
      string: 0,
    };
    for (let z = tz; z < tz + h; z++) {
      for (let x = tx; x < tx + w; x++) {
        const i = map.idx(x, z);
        map.structAt[i] = s.id;
        map.structOwner[i] = owner;
        if (kind === 'gate') {
          map.blocked[i] = Block.Gate;
          map.gateOwner[i] = owner;
        } else if (def.trap === 'ditch') {
          map.blocked[i] = Block.Ditch;
        } else if (def.blocks) {
          map.blocked[i] = Block.Structure;
        }
        if (def.deckH !== undefined) {
          map.deck[i] = 1;
          map.deckH[i] = steps ? stepHeight(kind, map.topAhead(tx, tz, rot)) : def.deckH;
          if (steps) map.stairs[i] = 1;
        }
        if (map.relief && (def.blocks || kind === 'gate')) map.top[i] = Math.round(structureTop(kind) / TOP_STEP);
      }
    }
    if (map.relief) map.clearBrush(tx + w / 2, tz + h / 2, Math.hypot(w, h) / 2 + 0.3);
    // Paths only care about what blocks or lifts you: mines, wire and trenches leave them alone.
    if (changesPaths(kind)) map.version++;
    const door = this.economy.findDoor(tx, tz, w, h, owner);
    if (door) {
      s.doorX = door.x;
      s.doorZ = door.z;
    }
    this.structures.push(s);
    this.structById.set(s.id, s);
    this.emit({ type: 'structureAdded', id: s.id });
    return s;
  }

  removeStructure(s: Structure): void {
    const map = this.map;
    for (let z = s.tz; z < s.tz + s.h; z++) {
      for (let x = s.tx; x < s.tx + s.w; x++) {
        const i = map.idx(x, z);
        if (map.blocked[i] === Block.Structure || map.blocked[i] === Block.Gate || map.blocked[i] === Block.Ditch) map.blocked[i] = Block.Free;
        map.gateOwner[i] = 0;
        map.deck[i] = 0;
        map.deckH[i] = 0;
        map.stairs[i] = 0;
        map.top[i] = 0;
        map.structAt[i] = 0;
        map.structOwner[i] = 0;
      }
    }
    if (changesPaths(s.kind)) map.version++;
    // Anyone standing on a vanished deck drops to the ground.
    const u = this.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.layer[i] !== 1) continue;
      const x = Math.floor(u.x[i]);
      const z = Math.floor(u.z[i]);
      if (x >= s.tx && z >= s.tz && x < s.tx + s.w && z < s.tz + s.h) u.layer[i] = 0;
    }
    this.devices.gone(s);
    const idx = this.structures.indexOf(s);
    if (idx >= 0) this.structures.splice(idx, 1);
    this.structById.delete(s.id);
    this.emit({ type: 'structureRemoved', id: s.id });
  }

  /** Apply damage to a structure; destroys it at 0 hp. `heavy`: rockets, shells and explosives (wreck gun emplacements). */
  damageStructure(s: Structure, amount: number, heavy = false): void {
    if (s.hp <= 0) return;
    if (heavy && STRUCTURE_DEFS[s.kind].turret) amount *= 1.75;
    s.hp -= amount;
    const cx = s.tx + s.w / 2;
    const cz = s.tz + s.h / 2;
    if (s.hp > 0) {
      this.emit({ type: 'structureDamaged', id: s.id, x: cx, z: cz });
      return;
    }
    this.emit({ type: 'structureDestroyed', id: s.id, kind: s.kind, owner: s.owner, x: cx, z: cz });
    this.tactics.onStructureDestroyed(s);
    this.economy.onStructureLost(s);
    this.removeStructure(s);
    this.economy.afterStructureRemoved(s);
    if (s.kind === 'drums') this.devices.burst(s);
  }

  structureById(id: number): Structure | undefined {
    return this.structById.get(id);
  }

  /** Structure covering tile (tx, tz), if any. */
  structureAt(tx: number, tz: number): Structure | undefined {
    if (!this.map.inBounds(tx, tz)) return undefined;
    const id = this.map.structAt[this.map.idx(tx, tz)];
    return id ? this.structById.get(id) : undefined;
  }

  spawnUnit(kind: number, owner: number, x: number, z: number, heading = 0): number {
    const id = this.units.spawn(kind, owner, x, z, heading);
    this.tactics.onSpawn(id);
    this.awareness.onSpawn(id);
    this.habits.onSpawn(id);
    this.ropes.onSpawn(id);
    this.devices.onSpawn(id);
    this.quiet.onSpawn(id);
    this.hands.onSpawn(id);
    this.rooms.onSpawn(id);
    this.grenades.onSpawn(id);
    this.vision.onSpawn(id);
    this.mission?.onSpawn(id);
    return id;
  }

  // ---------------------------------------------------------------- navigation

  /**
   * Point the unit at a destination (order unchanged). Falls back to the ground if the deck can't be
   * reached. `fieldTile` lets a group share one flow field toward a common tile while each unit
   * finishes at its own slot (units steer directly to the slot once it's in sight).
   */
  setDestination(i: number, x: number, z: number, layer = 0, breach = false, fieldTile = -1): boolean {
    const map = this.map;
    const u = this.units;
    const team = u.owner[i];
    const vehicle = UNIT_TYPES[u.kind[i]].vehicle;
    let goalLayer = vehicle ? 0 : layer;
    let goal = map.nearestOnLayer(Math.floor(x), Math.floor(z), goalLayer, team, 6);
    if (goal < 0 && goalLayer > 0) {
      goalLayer = 0;
      goal = map.nearestOnLayer(Math.floor(x), Math.floor(z), 0, team, 6);
    }
    // (Nothing on wheels goes into a house: as near to it as it gets.)
    if (goal >= 0 && vehicle && map.lid[goal]) goal = map.nearestOutside(goal, team);
    if (goal < 0) return false;
    const exact = map.walkableAt(x, z, goalLayer, team) && Math.floor(x) + Math.floor(z) * map.width === goal;
    u.goalX[i] = exact ? x : (goal % map.width) + 0.5;
    u.goalZ[i] = exact ? z : Math.floor(goal / map.width) + 0.5;
    u.goalLayer[i] = goalLayer;
    const shared = fieldTile >= 0 && !(vehicle && map.lid[fieldTile]) && map.walkable(fieldTile % map.width, Math.floor(fieldTile / map.width), goalLayer, team);
    const climb = UNIT_TYPES[u.kind[i]].climber;
    // Climbers go over walls rather than through them.
    u.field[i] = fieldKey(map, { goal: shared ? fieldTile : goal, goalLayer, team, breach: breach && !climb, climb, ground: vehicle });
    u.stuck[i] = 0;
    u.navBest[i] = Infinity;
    u.navBestTick[i] = this.tick;
    return true;
  }

  /** Send one unit to a point (no formation). */
  goTo(i: number, x: number, z: number, layer = 0): void {
    if (this.setDestination(i, x, z, layer)) this.units.order[i] = Order.Move;
    else this.units.order[i] = Order.Idle;
  }

  /** How well unit i can move right now: pinned down, caught in wire or still getting up (1 = freely). */
  footing(i: number): number {
    return (this.units.suppressed[i] > 0 ? 0.6 : 1) * (this.traps.onEnemyWire(i) ? WIRE_SLOW : 1) * this.tactics.footing(i) * (this.map.relief ? this.going(i) : 1);
  }

  /** Making for a house (or its roof), and not in it yet: standing about on the steps isn't good enough. */
  private onTheWayIn(i: number): boolean {
    const { map, units: u } = this;
    if (!map.houses.length) return false;
    const to = map.house[map.idx(Math.floor(u.goalX[i]), Math.floor(u.goalZ[i]))];
    return to > 0 && map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] !== to;
  }

  /** Real ground: roads are quick, tall grass and climbing are slow. */
  private going(i: number): number {
    const { map, units: u } = this;
    if (u.layer[i] > 0) return 1;
    const tile = map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]));
    const { vehicle } = UNIT_TYPES[u.kind[i]];
    const pace = map.tiles[tile] === Tile.Road ? (vehicle ? 1.25 : 1.1) : map.brush[tile] ? 0.85 : 1;
    const v = Math.hypot(u.vx[i], u.vz[i]);
    if (v < 0.3) return pace;
    const up = map.heightAt(u.x[i] + (u.vx[i] / v) * 0.6, u.z[i] + (u.vz[i] / v) * 0.6) - map.heightAt(u.x[i], u.z[i]);
    return up > 0 ? pace * Math.max(0.6, 1 - up * 0.7) : pace;
  }

  /** Advance unit i one tick toward its destination. */
  navigate(i: number, speedMul = 1): number {
    const u = this.units;
    if (this.tied(i)) return Nav.Moving;
    const map = this.map;
    const type = UNIT_TYPES[u.kind[i]];
    const team = u.owner[i];
    const layer = u.layer[i];
    const x = u.x[i];
    const z = u.z[i];
    const dx = u.goalX[i] - x;
    const dz = u.goalZ[i] - z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.1 && layer === u.goalLayer[i]) {
      u.vx[i] = u.vz[i] = 0;
      return Nav.Arrived;
    }
    // Crowd jams: near the goal but jostled by others without getting any closer for a while?
    // Call it arrived (good enough for a formation slot or a doorway) rather than shove forever.
    if (dist < u.navBest[i] - 0.15) {
      u.navBest[i] = dist;
      u.navBestTick[i] = this.tick;
    } else if (layer === u.goalLayer[i] && dist < 8 && this.tick - u.navBestTick[i] > (this.onTheWayIn(i) ? 260 : dist < 4.5 ? 36 : 80)) {
      u.vx[i] = u.vz[i] = 0;
      return Nav.Stuck;
    }
    if (u.field[i] < 0) return Nav.Unreachable;
    const spec = FlowFieldCache.decode(map, u.field[i]);

    let dirX = 0;
    let dirZ = 0;
    if (
      layer === u.goalLayer[i] &&
      dist < 10 &&
      !(spec.breach && dist > 2) &&
      map.segmentClearOn(x, z, u.goalX[i], u.goalZ[i], type.radius * 0.9, layer, team)
    ) {
      dirX = dx / dist;
      dirZ = dz / dist;
    } else {
      const field = this.flow.get(spec);
      const tx = Math.floor(x);
      const tz = Math.floor(z);
      if (!map.inBounds(tx, tz)) return Nav.Unreachable;
      const tile = map.idx(tx, tz);
      const d = field.dirAt(layer * map.width * map.height + tile);
      if (d === SWITCH_LAYER) {
        u.layer[i] = map.across(layer, tile);
        if (map.upper.length) {
          // (How near they came to it on another floor says nothing.)
          u.navBest[i] = Infinity;
          u.navBestTick[i] = this.tick;
        }
        return Nav.Moving;
      }
      if (d >= CLIMB_BASE) {
        this.ropes.via(i, tx, tz, d - CLIMB_BASE);
        return Nav.Moving;
      }
      if (d >= 0) {
        const ntx = tx + DIR_X[d];
        const ntz = tz + DIR_Z[d];
        if (spec.breach && layer === 0 && !map.walkable(ntx, ntz, 0, team)) {
          this.navObstacle = map.structAt[map.idx(ntx, ntz)];
          u.vx[i] = u.vz[i] = 0;
          return Nav.Blocked;
        }
        const nx = ntx + 0.5 - x;
        const nz = ntz + 0.5 - z;
        const nl = Math.hypot(nx, nz) || 1;
        dirX = nx / nl;
        dirZ = nz / nl;
      } else if (d === AT_GOAL) {
        dirX = dx / (dist || 1);
        dirZ = dz / (dist || 1);
      } else {
        u.vx[i] = u.vz[i] = 0;
        return Nav.Unreachable;
      }
    }

    const speed = this.tactics.setOff(i) * type.speed * speedMul * (this.mission?.pace(this, i) ?? 1) * this.footing(i) * Math.min(1, 0.3 + dist / 1.0);
    u.vx[i] = u.vx[i] * 0.35 + dirX * speed * 0.65;
    u.vz[i] = u.vz[i] * 0.35 + dirZ * speed * 0.65;
    const moved = this.moveWithCollision(i, u.vx[i] * TICK_SEC, u.vz[i] * TICK_SEC);
    if (Math.abs(u.vx[i]) + Math.abs(u.vz[i]) > 0.05) {
      u.heading[i] = turnToward(u.heading[i], Math.atan2(u.vx[i], u.vz[i]), 10 * TICK_SEC);
    }
    if (moved < speed * TICK_SEC * 0.25 && dist < 2.5) {
      u.stuck[i] += TICK_SEC;
      if (u.stuck[i] > 0.6) return Nav.Stuck;
    } else {
      u.stuck[i] = Math.max(0, u.stuck[i] - TICK_SEC);
    }
    return Nav.Moving;
  }

  step(): void {
    const ev0 = this.events.length;
    const cmds = this.queue;
    this.queue = [];
    for (const c of cmds) this.apply(c);

    const u = this.units;
    for (let i = 0; i < u.count; i++) {
      u.px[i] = u.x[i];
      u.pz[i] = u.z[i];
      u.pheading[i] = u.heading[i];
      u.pelev[i] = u.elev[i];
    }

    this.tactics.update();
    this.awareness.update();
    this.habits.update();
    this.ropes.update();
    this.devices.update();
    this.quiet.update();
    this.hands.update();
    this.grenades.update();
    this.rooms.update();
    this.search.update();
    this.updateMovement();
    this.ears.update();
    this.drones.update();
    this.combat.update();
    this.traps.update();
    this.service.update();
    this.resolveOverlaps();
    this.updateElevation();
    this.economy.update();
    if (this.director) this.director.update(this);
    for (const ctl of this.controllers) ctl.update(this);
    this.vision.update();
    if (this.tick % 20 === 0) this.checkResult();
    if (this.controllers.length) {
      const stepEvents = this.events.slice(ev0);
      for (const ctl of this.controllers) ctl.observe?.(this, stepEvents);
    }
    this.tick++;
  }

  // ---------------------------------------------------------------- commands

  private apply(c: Command): void {
    const u = this.units;
    const owned = (id: number): boolean => u.isAlive(id) && u.owner[id] === c.owner && UNIT_TYPES[u.kind[id]].selectable;
    if (ORDERS.has(c.type) && 'ids' in c) {
      const ids = c.ids.filter(owned);
      this.awareness.ordered(ids);
      this.devices.ordered(ids);
      this.quiet.ordered(ids);
      this.search.ordered(ids);
      this.grenades.ordered(ids);
    }
    switch (c.type) {
      case 'move': {
        const ids = c.ids.filter((id) => owned(id) && u.order[id] !== Order.Control);
        this.issueMove(
          ids.filter((id) => !UNIT_TYPES[u.kind[id]].fly),
          c.x,
          c.z,
          c.layer ?? 0,
          'move',
          c.run,
        );
        this.flyTo(
          ids.filter((id) => UNIT_TYPES[u.kind[id]].fly),
          c.x,
          c.z,
        );
        break;
      }
      case 'throw':
        this.grenades.order(c.ids.filter(owned), c.x, c.z, c.kind, c.layer ?? 0);
        break;
      case 'useDevice':
        this.devices.send(c.ids.filter((id) => owned(id) && u.order[id] !== Order.Control), c.id);
        break;
      case 'follow': {
        if (!u.isAlive(c.leader) || u.owner[c.leader] !== c.owner) break;
        const followers = c.ids.filter((id) => owned(id) && id !== c.leader && u.order[id] !== Order.Control);
        const squad = this.tactics.muster(followers, 'follow', u.x[c.leader], u.z[c.leader], false, c.leader);
        for (const id of c.ids) {
          if (!owned(id) || id === c.leader || u.order[id] === Order.Control || u.order[id] === Order.Dive) continue;
          u.order[id] = Order.Follow;
          u.leader[id] = c.leader;
          u.repath[id] = 0;
          u.target[id] = -1;
          u.targetStruct[id] = -1;
        }
        this.tactics.acknowledge(squad, 'follow');
        break;
      }
      case 'launchDrone': {
        const why = this.drones.launchBlocker(c.owner, c.bay, c.kind);
        if (why) this.emit({ type: 'buildFailed', owner: c.owner, reason: why });
        else this.drones.launch(c.owner, c.bay, c.kind);
        break;
      }
      case 'controlStructure': {
        const s = this.structureById(c.id);
        if (!s || s.owner !== c.owner) break;
        const def = STRUCTURE_DEFS[s.kind];
        if (!def.turret && def.light?.kind !== 'search') break;
        s.manualUntil = this.tick + 3;
        s.aim = wrapAngle(c.yaw);
        if (def.turret) {
          if (c.reload && s.ammo < def.turret.mag && s.reload === 0) s.reload = def.turret.reloadSec;
          if (c.fire) this.combat.turretFire(s, c);
        }
        break;
      }
      case 'stop':
        for (const id of c.ids) {
          if (!owned(id)) continue;
          if (u.order[id] !== Order.Control && u.order[id] !== Order.Dive) {
            u.order[id] = Order.Idle;
            u.targetStruct[id] = -1;
            this.combat.assault[id] = 0;
            this.tactics.halted(id);
          }
        }
        break;
      case 'attack': {
        if (!u.isAlive(c.target) || u.owner[c.target] === c.owner) break;
        const squad = this.tactics.muster(c.ids.filter((id) => owned(id) && u.order[id] !== Order.Control), 'attack', u.x[c.target], u.z[c.target]);
        for (const id of c.ids) {
          if (!owned(id) || u.order[id] === Order.Dive || u.order[id] === Order.Control) continue;
          if (!UNIT_TYPES[u.kind[id]].armed && !UNIT_TYPES[u.kind[id]].fly) continue;
          u.order[id] = Order.Attack;
          u.target[id] = c.target;
          u.repath[id] = 0;
        }
        this.tactics.acknowledge(squad, 'attack');
        break;
      }
      case 'attackStructure': {
        const s = this.structureById(c.structure);
        if (!s || s.owner === c.owner) break;
        const armored = !!STRUCTURE_DEFS[s.kind].armored;
        const squad = this.tactics.muster(c.ids.filter((id) => owned(id) && u.order[id] !== Order.Control), 'structure', s.tx, s.tz);
        for (const id of c.ids) {
          if (!owned(id)) continue;
          const t = UNIT_TYPES[u.kind[id]];
          if (u.order[id] === Order.Dive || u.order[id] === Order.Control) continue;
          if (t.fly) {
            // Strike drones fly in and blow it up; recon drones go and have a look.
            if (t.blast) {
              u.order[id] = Order.Breach;
              u.targetStruct[id] = s.id;
            } else {
              this.flyTo([id], s.tx + s.w / 2, s.tz + s.h / 2);
            }
            continue;
          }
          // Small arms can't hurt walls: only charges, heavy guns and artillery take those orders.
          if (armored && u.charges[id] === 0 && !t.siege && !t.artillery && !(t.dozer && STRUCTURE_DEFS[s.kind].trap === 'ditch')) continue;
          if (!t.armed) continue;
          u.order[id] = Order.Breach;
          u.targetStruct[id] = s.id;
          u.plantTimer[id] = 0;
          u.repath[id] = 0;
        }
        this.tactics.acknowledge(squad, 'structure');
        break;
      }
      case 'assault':
        this.combat.startAssault(c.ids.filter(owned), c.target);
        break;
      case 'rally': {
        const s = this.structureById(c.id);
        if (!s || s.owner !== c.owner || !RALLY_KINDS.has(s.kind)) break;
        if (c.x < 0) {
          delete s.rallyX;
          delete s.rallyZ;
        } else {
          s.rallyX = Math.min(Math.max(c.x, 0.5), this.map.width - 0.5);
          s.rallyZ = Math.min(Math.max(c.z, 0.5), this.map.height - 0.5);
        }
        break;
      }
      case 'stance':
        for (const id of c.ids) if (owned(id)) u.stance[id] = c.holdFire ? STANCE_HOLD_FIRE : 0;
        break;
      case 'missionReady':
        this.mission?.act(this);
        break;
      case 'run':
        this.tactics.runOn(c.ids.filter(owned));
        break;
      case 'teamOrder': {
        const { target = -1, structure = -1, x = -1, z = -1 } = c;
        const intent: Intent = { kind: c.intent, target, structure, x, z };
        const order = this.tactics.translate(c.owner, c.team, intent);
        if (!order) break;
        this.apply(order);
        this.tactics.commit(c.team, intent);
        break;
      }
      case 'sneak':
        for (const id of c.ids) if (owned(id) && this.tactics.eligible(id)) this.tactics.keepLow(id, c.on);
        break;
      case 'holdPosition':
        this.tactics.setHold(c.ids.filter(owned), c.on);
        break;
      case 'attackMove':
      case 'patrol': {
        // Ground fighters only; anyone else just walks there.
        const ids = c.ids.filter((id) => owned(id) && !UNIT_TYPES[u.kind[id]].fly && u.order[id] !== Order.Control);
        const startX = ids.map((id) => u.x[id]);
        const startZ = ids.map((id) => u.z[id]);
        this.issueMove(ids, c.x, c.z, 0, c.type);
        ids.forEach((id, k) => {
          const t = UNIT_TYPES[u.kind[id]];
          if (u.order[id] !== Order.Move || !t.armed || t.artillery) return;
          u.order[id] = c.type === 'patrol' ? Order.Patrol : Order.AttackMove;
          u.patrolX[id] = startX[k];
          u.patrolZ[id] = startZ[k];
          u.target[id] = -1;
        });
        break;
      }
      case 'control': {
        const id = c.id;
        if (!u.isAlive(id) || u.owner[id] !== c.owner) return;
        const t = UNIT_TYPES[u.kind[id]];
        if (!t.controllable || u.order[id] === Order.Dive) return;
        if (u.order[id] !== Order.Control) {
          u.order[id] = Order.Control;
          u.target[id] = -1;
          u.targetStruct[id] = -1;
          u.field[id] = -1;
          this.tactics.possess(id);
        }
        const len = Math.hypot(c.mx, c.mz);
        if (this.ropes.busy(id)) {
          if (c.use) this.use(id);
          this.ropes.steer(id, c.mx * Math.sin(c.yaw) + c.mz * Math.cos(c.yaw));
          break;
        }
        if (this.devices.hidden(id)) {
          u.vx[id] = u.vz[id] = 0;
          break;
        }
        if (this.hands.busy(id)) {
          u.vx[id] = u.vz[id] = 0;
          break;
        }
        // Shooting takes both hands.
        if (this.hands.drag[id] && (c.fire || c.plant)) this.hands.drop(id);
        // Walking away drops whatever you were working on.
        if (this.devices.on[id]) {
          if (len > 0.2 || c.fire) this.devices.stop(id);
          else {
            u.heading[id] = wrapAngle(c.yaw);
            break;
          }
        }
        // Walking away cancels a charge you were planting.
        if (u.plantTimer[id] > 0 && len > 0.2) {
          u.plantTimer[id] = 0;
          u.targetStruct[id] = -1;
        }
        const k = len > 1 ? 1 / len : 1;
        const hauling = this.hands.drag[id] !== 0;
        if (!t.fly && !t.vehicle) this.tactics.crouch(id, !!c.crouch || hauling);
        const speed =
          t.speed * (hauling ? DRAG_SPEED / CREEP_SPEED : 1) * (c.aim && !t.fly && !t.vehicle ? 0.5 : 1) * (u.posture[id] === Posture.Kneel ? CREEP_SPEED : 1) * (u.suppressed[id] > 0 ? 0.6 : 1) * (this.traps.onEnemyWire(id) ? WIRE_SLOW : 1);
        u.vx[id] = u.plantTimer[id] > 0 ? 0 : c.mx * k * speed;
        u.vz[id] = u.plantTimer[id] > 0 ? 0 : c.mz * k * speed;
        u.heading[id] = wrapAngle(c.yaw);
        if (t.fly) {
          if (c.fire && t.blast) {
            const base = this.map.heightAt(u.x[id], u.z[id]) + u.elev[id];
            this.drones.diveAlong(id, c.ex ?? u.x[id], c.ey ?? base, c.ez ?? u.z[id], c.yaw, c.pitch ?? -0.5);
          }
          break;
        }
        if (c.reload) this.combat.startReload(id);
        if (c.plant) this.combat.startPlant(id);
        if (c.use) this.use(id);
        if (c.toss) this.hands.toss(id, c);
        if (c.flash) this.grenades.aimed(id, c, 'flash');
        if (c.frag) this.grenades.aimed(id, c, 'frag');
        if (c.fire) this.combat.controlledFire(id, c, len > 0.2);
        u.trigger[id] = c.fire ? 1 : 0;
        break;
      }
      case 'release':
        if (u.isAlive(c.id) && u.owner[c.id] === c.owner && u.order[c.id] === Order.Control) {
          this.hands.drop(c.id);
          u.order[c.id] = Order.Idle;
          u.vx[c.id] = u.vz[c.id] = 0;
          u.plantTimer[c.id] = 0;
          u.targetStruct[c.id] = -1;
        }
        break;
      case 'build': {
        const check = this.economy.canPlace(c.owner, c.kind, c.tx, c.tz, c.rot ?? 0);
        if (!check.ok) this.emit({ type: 'buildFailed', owner: c.owner, reason: check.reason ?? 'Cannot build' });
        else this.economy.build(c.owner, c.kind, c.tx, c.tz, c.rot ?? 0);
        break;
      }
      case 'ignite': {
        const s = this.structureById(c.id);
        if (!s || s.owner !== c.owner || s.kind !== 'trench') break;
        let near = false;
        for (let i = 0; i < u.count && !near; i++) {
          if (u.alive[i] && u.owner[i] === c.owner && UNIT_TYPES[u.kind[i]].armed) {
            near = Math.hypot(u.x[i] - s.tx, u.z[i] - s.tz) <= FLARE_REACH;
          }
        }
        if (!near) this.emit({ type: 'buildFailed', owner: c.owner, reason: 'None of your soldiers is close enough to light it' });
        else this.traps.ignite(s);
        break;
      }
      case 'buildWall': {
        const built = this.economy.buildWall(c.owner, c.tiles, c.kind ?? 'wall');
        if (built === 0) this.emit({ type: 'buildFailed', owner: c.owner, reason: this.economy.lastWallReason });
        break;
      }
      case 'demolish':
        this.economy.demolish(c.owner, c.id);
        break;
      case 'setActive':
        this.economy.setActive(c.owner, c.id, c.active);
        break;
      case 'setRations':
        this.economy.player(c.owner).rationLevel = Math.max(0, Math.min(4, Math.round(c.level)));
        break;
      case 'setTax':
        this.economy.player(c.owner).taxLevel = Math.max(0, Math.min(5, Math.round(c.level)));
        break;
      case 'setRecipe':
        this.economy.setRecipe(c.owner, c.id, c.recipe);
        break;
      case 'recruit':
        this.economy.recruit(c.owner, c.barracks, c.kind, c.count);
        break;
      case 'hire': {
        const why = this.economy.hireBlocker(c.owner, c.office, c.contract);
        if (why) this.emit({ type: 'buildFailed', owner: c.owner, reason: why });
        else this.economy.hire(c.owner, c.office, c.contract);
        break;
      }
      case 'trade':
        this.economy.trade(c.owner, c.res, Math.round(c.amount));
        break;
      case 'flare': {
        const p = this.economy.player(c.owner);
        if (p.flares <= 0) {
          this.emit({ type: 'buildFailed', owner: c.owner, reason: 'No flares left: you get another one every minute' });
          break;
        }
        if (p.funds < FLARE_COST) {
          this.emit({ type: 'buildFailed', owner: c.owner, reason: 'Not enough funds for a flare' });
          break;
        }
        let near = false;
        for (let i = 0; i < u.count && !near; i++) {
          if (u.alive[i] && u.owner[i] === c.owner && (UNIT_TYPES[u.kind[i]].armed || UNIT_TYPES[u.kind[i]].fly)) {
            near = Math.hypot(u.x[i] - c.x, u.z[i] - c.z) <= FLARE_REACH;
          }
        }
        if (!near) {
          this.emit({ type: 'buildFailed', owner: c.owner, reason: 'Too far from your soldiers to fire a flare' });
          break;
        }
        p.funds -= FLARE_COST;
        p.flares--;
        this.vision.addFlare(c.x, c.z, c.owner);
        this.traps.igniteNear(c.x, c.z, 1.5);
        this.emit({ type: 'flare', owner: c.owner, x: c.x, z: c.z });
        break;
      }
      case 'upgrade': {
        const why = this.economy.upgradeBlocker(c.owner, c.id);
        if (why) this.emit({ type: 'buildFailed', owner: c.owner, reason: why });
        else this.economy.upgrade(c.owner, c.id);
        break;
      }
      case 'setNightShift':
        this.economy.player(c.owner).nightShift = c.on;
        break;
    }
  }

  /** Drones fly straight to the point, spread a little so they don't stack. */
  private flyTo(ids: number[], x: number, z: number): void {
    const u = this.units;
    ids.forEach((id, k) => {
      if (u.order[id] === Order.Control || u.order[id] === Order.Dive) return;
      const a = k * 2.4;
      const r = k === 0 ? 0 : 1.2 + k * 0.25;
      u.order[id] = Order.Move;
      u.goalX[id] = Math.min(Math.max(x + Math.cos(a) * r, 0.5), this.map.width - 0.5);
      u.goalZ[id] = Math.min(Math.max(z + Math.sin(a) * r, 0.5), this.map.height - 0.5);
      u.target[id] = -1;
      u.targetStruct[id] = -1;
    });
  }

  /** Send a group of ground units somewhere, each to a place of their own in a formation. */
  issueMove(ids: number[], tx: number, tz: number, layer: number, kind: OrderKind = 'move', run = false): void {
    if (ids.length === 0) return;
    const map = this.map;
    const u = this.units;
    const team = u.owner[ids[0]];
    for (const id of ids) {
      u.target[id] = -1;
      u.targetStruct[id] = -1;
      u.plantTimer[id] = 0;
    }

    if (layer === 1 && map.nearestOnLayer(Math.floor(tx), Math.floor(tz), 1, team, 2) >= 0) {
      const crew = this.tactics.muster(ids, kind, tx, tz, run);
      this.issueDeckMove(ids, tx, tz, team);
      this.tactics.acknowledge(crew, kind, run);
      return;
    }

    // (On the ground, or on a floor of a tall house.)
    const floor = layer > 1 ? layer : 0;
    const goalTile = map.nearestOnLayer(Math.floor(tx), Math.floor(tz), floor, team);
    if (goalTile < 0) return;
    const gx = (goalTile % map.width) + 0.5;
    const gz = Math.floor(goalTile / map.width) + 0.5;
    const cx = map.walkableAt(tx, tz, floor, team) ? tx : gx;
    const cz = map.walkableAt(tx, tz, floor, team) ? tz : gz;

    // Formation facing: from the group's centroid toward the target.
    let mx = 0;
    let mz = 0;
    for (const id of ids) {
      mx += u.x[id];
      mz += u.z[id];
    }
    mx /= ids.length;
    mz /= ids.length;
    let fx = cx - mx;
    let fz = cz - mz;
    const fl = Math.hypot(fx, fz);
    if (fl < 1e-3) {
      fx = 0;
      fz = 1;
    } else {
      fx /= fl;
      fz /= fl;
    }
    const rx = -fz;
    const rz = fx;

    // Into a house: everybody inside it. Beside one: nobody the other side of its wall.
    const home = this.placeOf(cx, cz, floor);
    const taken = new Set<number>();
    const place = (id: number, offR: number, offF: number): void => {
      let sx = cx + rx * offR + fx * offF;
      let sz = cz + rz * offR + fz * offF;
      if (!this.standsAt(sx, sz, team, home, floor) || taken.has(Math.floor(sx * 2) * 4096 + Math.floor(sz * 2))) {
        // The slot is inside something (or already handed out): find the nearest free half-tile spot.
        const spot = this.freeSlot(sx, sz, team, taken, home, floor);
        sx = spot?.x ?? gx;
        sz = spot?.z ?? gz;
      }
      taken.add(Math.floor(sx * 2) * 4096 + Math.floor(sz * 2));
      if (this.setDestination(id, sx, sz, floor, false, goalTile)) u.order[id] = Order.Move;
    };

    // Foot soldiers halt by fireteam, spread out; everything else lines up in a block.
    const teams = this.tactics.muster(ids, kind, cx, cz, run);
    const going = new Set(ids);
    for (const b of teams) {
      b.team.members.forEach((id, k) => {
        if (!going.has(id)) return; // the player's own soldier goes where they please
        const [side, front] = this.tactics.haltPlace(b.team, k);
        place(id, b.side + side, b.front + front);
      });
    }
    const rest = teams.length ? ids.filter((id) => !this.tactics.eligible(id)) : ids;
    const cols = Math.max(1, Math.ceil(Math.sqrt(rest.length * 1.6)));
    const rows = Math.ceil(rest.length / cols);
    const sorted = rest
      .map((id) => ({ id, f: (u.x[id] - mx) * fx + (u.z[id] - mz) * fz, r: (u.x[id] - mx) * rx + (u.z[id] - mz) * rz }))
      .sort((a, b) => b.f - a.f || a.id - b.id);
    for (let row = 0; row < rows; row++) {
      const slice = sorted.slice(row * cols, row * cols + cols).sort((a, b) => a.r - b.r || a.id - b.id);
      slice.forEach((p, col) => place(p.id, (col - (slice.length - 1) / 2) * FORMATION_SPACING, -(row - (rows - 1) / 2) * FORMATION_SPACING));
    }
    this.tactics.acknowledge(teams, kind, run);
  }

  /** Which house (x, z) is in, or whose courtyard (less than 0); 0 = out in the street. */
  private placeOf(x: number, z: number, layer: number): number {
    return this.map.indoors(x, z, layer) || -this.map.plot(x, z);
  }

  /** Can somebody of this group end up here: on their feet, in the same house (or the open) as the rest, not in a doorway? */
  private standsAt(x: number, z: number, team: number, home: number, layer: number): boolean {
    const { map } = this;
    if (!map.walkableAt(x, z, layer, team)) return false;
    const tile = map.idx(Math.floor(x), Math.floor(z));
    // (Nobody stops on the stairs either.)
    return !map.houses.length || (this.placeOf(x, z, layer) === home && !map.doorway(tile, layer) && !(map.upper.length && (map.across(layer, tile) >= 0 || (layer > 1 && map.floorAt(layer, tile) < (layer - 1) * STOREY - 0.1))));
  }

  /** Nearest walkable half-tile spot (quarter-tile centres) not yet handed to another unit. */
  private freeSlot(x: number, z: number, team: number, taken: Set<number>, home: number, layer: number): { x: number; z: number } | null {
    const hx = Math.floor(x * 2);
    const hz = Math.floor(z * 2);
    for (let r = 0; r <= 14; r++) {
      let best: { x: number; z: number } | null = null;
      let bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const px = (hx + dx + 0.5) / 2;
          const pz = (hz + dz + 0.5) / 2;
          if (taken.has((hx + dx) * 4096 + (hz + dz)) || !this.standsAt(px, pz, team, home, layer)) continue;
          const d = Math.hypot(px - x, pz - z);
          if (d < bestD) {
            bestD = d;
            best = { x: px, z: pz };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Spread a group along the wall tops nearest the target, one per tile. */
  private issueDeckMove(ids: number[], tx: number, tz: number, team: number): void {
    const map = this.map;
    const u = this.units;
    const start = map.nearestOnLayer(Math.floor(tx), Math.floor(tz), 1, team, 2);
    const tiles: number[] = [];
    const seen = new Set<number>([start]);
    const queue = [start];
    while (queue.length && tiles.length < ids.length) {
      const t = queue.shift()!;
      if (map.across(1, t) < 0) tiles.push(t);
      const x = t % map.width;
      const z = (t - x) / map.width;
      for (let d = 0; d < 8; d++) {
        const nx = x + DIR_X[d];
        const nz = z + DIR_Z[d];
        if (!map.walkable(nx, nz, 1, team)) continue;
        const ni = map.idx(nx, nz);
        if (seen.has(ni) || !map.level(1, t, ni)) continue;
        seen.add(ni);
        queue.push(ni);
      }
    }
    if (tiles.length === 0) tiles.push(start);
    const sorted = [...ids].sort(
      (a, b) => Math.hypot(u.x[a] - tx, u.z[a] - tz) - Math.hypot(u.x[b] - tx, u.z[b] - tz) || a - b,
    );
    sorted.forEach((id, k) => {
      const t = tiles[k % tiles.length];
      const lap = Math.floor(k / tiles.length);
      const ox = lap ? ((lap % 2) - 0.5) * 0.4 : 0;
      if (this.setDestination(id, (t % map.width) + 0.5 + ox, Math.floor(t / map.width) + 0.5, 1)) {
        u.order[id] = Order.Move;
      }
    });
  }

  // ---------------------------------------------------------------- movement

  private updateMovement(): void {
    const u = this.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      const order = u.order[i];
      if (UNIT_TYPES[u.kind[i]].fly) continue; // see Drones
      if (this.ropes.busy(i)) {
        this.ropes.advance(i);
        continue;
      }
      if (this.tied(i)) {
        u.vx[i] = u.vz[i] = 0;
        u.navBestTick[i] = this.tick;
        continue;
      }
      if (order === Order.Control) {
        this.controlMove(i);
        this.combat.tickPlant(i);
        if (u.cooldown[i] > 0) u.cooldown[i]--;
        if (u.wait[i] > 0) u.wait[i] = Math.max(0, u.wait[i] - 1);
        continue;
      }
      if (order === Order.Follow) {
        this.follow(i);
        continue;
      }
      if (order !== Order.Move) {
        if (order === Order.Idle && !this.tactics.shuffle(i)) u.vx[i] = u.vz[i] = 0;
        continue;
      }
      const r = this.tactics.travel(i);
      if (r !== Nav.Moving) {
        u.order[i] = Order.Idle;
        u.vx[i] = u.vz[i] = 0;
        this.tactics.settle(i);
      }
    }
  }

  /**
   * Possessed movement: slide along obstacles, take stairs up and down by walking onto/off them. Leaning into a
   * wall (or over an edge) for a moment puts a rope up there, for those who carry one.
   */
  private controlMove(i: number): void {
    const u = this.units;
    const map = this.map;
    const dx = u.vx[i] * TICK_SEC;
    const dz = u.vz[i] * TICK_SEC;
    const len = Math.hypot(dx, dz);
    if (len > 0) {
      const moved = this.moveWithCollision(i, dx, dz);
      this.ropes.pushing(i, moved < len * 0.4);
      if (moved < len * 0.4) {
        // Blocked: maybe step off the stairs onto the ground ahead.
        const ax = u.x[i] + (dx / len) * 0.6;
        const az = u.z[i] + (dz / len) * 0.6;
        const tx = Math.floor(ax);
        const tz = Math.floor(az);
        const here = map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]));
        if (map.inBounds(tx, tz)) {
          const ahead = map.idx(tx, tz);
          const layer = u.layer[i];
          const down = this.stairsFrom(i, here);
          if (
            down >= 0 &&
            map.floorAt(down, here) < map.floorAt(layer, here) &&
            (layer === 1 && down === 0 ? !map.deck[ahead] : !map.walkable(tx, tz, layer, u.owner[i]) || !map.level(layer, here, ahead)) &&
            map.walkableAt(ax + (dx / len) * 0.25, az + (dz / len) * 0.25, down, u.owner[i])
          ) {
            u.layer[i] = down;
            u.x[i] = ax + (dx / len) * 0.25;
            u.z[i] = az + (dz / len) * 0.25;
          }
        }
      }
    }
    // Walking onto stairs takes you up (not in a vehicle).
    const tile = map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]));
    const up = this.stairsFrom(i, tile);
    if (up >= 0 && map.floorAt(up, tile) > map.floorAt(u.layer[i], tile) && !UNIT_TYPES[u.kind[i]].vehicle) u.layer[i] = up;
  }

  /** The layer the stairs unit i is on lead to, or -1. */
  private stairsFrom(i: number, tile: number): number {
    const to = this.map.across(this.units.layer[i], tile);
    return to === 1 && !this.map.deck[tile] ? -1 : to;
  }

  /** Squad follower: keep a slot behind the leader, re-pathing as they move. */
  private follow(i: number): void {
    const u = this.units;
    const l = u.leader[i];
    if (!u.isAlive(l) || u.owner[l] !== u.owner[i]) {
      u.order[i] = Order.Idle;
      u.leader[i] = -1;
      u.vx[i] = u.vz[i] = 0;
      return;
    }
    // Flank and trail the leader, clear of the over-the-shoulder camera (behind-right of them).
    const slot = i % 6;
    const SLOTS = [
      [-1.7, 0.6],
      [1.9, 0.9],
      [-2.6, 2.2],
      [2.8, 2.6],
      [-1.2, 3.8],
      [1.4, 4.2],
    ];
    const [lat, back] = SLOTS[slot];
    const h = u.heading[l];
    const wx = -Math.sin(h) * back + Math.cos(h) * lat;
    const wz = -Math.cos(h) * back - Math.sin(h) * lat;
    // As far that way as there's open ground: next to a wall it would be on the other side, and they'd climb over to it.
    let far = 0;
    for (let k = 1; k <= 8 && this.map.walkableAt(u.x[l] + (wx * k) / 8, u.z[l] + (wz * k) / 8, u.layer[l], u.owner[i]); k++) far = k / 8;
    const sx = u.x[l] + wx * far;
    const sz = u.z[l] + wz * far;
    const near = Math.hypot(u.x[l] - u.x[i], u.z[l] - u.z[i]);
    if (near < 3 && u.layer[i] === u.layer[l]) {
      // Close enough: drift toward the slot, don't crowd the leader.
      const d = Math.hypot(sx - u.x[i], sz - u.z[i]);
      if (d > 0.5 && this.map.walkableAt(sx, sz, u.layer[i], u.owner[i])) {
        const sp = UNIT_TYPES[u.kind[i]].speed * 0.8 * this.tactics.setOff(i);
        u.vx[i] = ((sx - u.x[i]) / d) * sp;
        u.vz[i] = ((sz - u.z[i]) / d) * sp;
        this.moveWithCollision(i, u.vx[i] * TICK_SEC, u.vz[i] * TICK_SEC);
      } else {
        u.vx[i] = u.vz[i] = 0;
      }
      return;
    }
    if (u.repath[i] === 0 || u.field[i] < 0) {
      const ok = this.map.walkableAt(sx, sz, u.layer[l], u.owner[i]);
      this.setDestination(i, ok ? sx : u.x[l], ok ? sz : u.z[l], u.layer[l]);
      u.repath[i] = 15;
    }
    if (this.navigate(i) !== Nav.Moving) u.vx[i] = u.vz[i] = 0;
  }

  /** Move with per-axis sliding against tiles this unit can't occupy. Returns distance moved. */
  moveWithCollision(i: number, dx: number, dz: number): number {
    const u = this.units;
    const map = this.map;
    const layer = u.layer[i];
    const team = u.owner[i];
    const r = layer === 1 ? 0 : UNIT_TYPES[u.kind[i]].radius;
    const outside = map.houses.length > 0 && UNIT_TYPES[u.kind[i]].vehicle && !map.indoors(u.x[i], u.z[i]);
    const x = u.x[i];
    const z = u.z[i];
    const edges = layer > 0 && map.upper.length > 0;
    const from = Math.floor(z) * map.width + Math.floor(x);
    const ok = (px: number, pz: number): boolean =>
      map.walkableAt(px, pz, layer, team) && !(outside && map.indoors(px, pz)) && !(edges && !map.level(layer, from, Math.floor(pz) * map.width + Math.floor(px)));
    let nx = x + dx;
    if (dx !== 0) {
      const ex = nx + Math.sign(dx) * r;
      if (!ok(ex, z - r * 0.7) || !ok(ex, z + r * 0.7)) nx = x;
    }
    let nz = z + dz;
    if (dz !== 0) {
      const ez = nz + Math.sign(dz) * r;
      if (!ok(nx - r * 0.7, ez) || !ok(nx + r * 0.7, ez)) nz = z;
    }
    if (layer === 1 && !ok(nx, nz)) {
      nx = x;
      nz = z;
    }
    nx = Math.min(Math.max(nx, 0.3), map.width - 0.3);
    nz = Math.min(Math.max(nz, 0.3), map.height - 0.3);
    u.x[i] = nx;
    u.z[i] = nz;
    return Math.hypot(nx - x, nz - z);
  }

  private updateElevation(): void {
    const u = this.units;
    const map = this.map;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || UNIT_TYPES[u.kind[i]].fly || this.ropes.on[i]) continue;
      let target = 0;
      if (u.layer[i] > 0) {
        const tx = Math.floor(u.x[i]);
        const tz = Math.floor(u.z[i]);
        target = map.inBounds(tx, tz) ? map.floorAt(u.layer[i], map.idx(tx, tz)) : 0;
      }
      u.elev[i] += (target - u.elev[i]) * 0.35;
    }
  }

  private rebuildSpatialHash(): void {
    const u = this.units;
    const w = this.map.width;
    this.cellHead.fill(-1);
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      const c = Math.floor(u.z[i]) * w + Math.floor(u.x[i]);
      this.cellNext[i] = this.cellHead[c];
      this.cellHead[c] = i;
    }
  }

  /** Positional separation so units don't stack (per layer). Moving units shoulder idle ones aside. */
  private resolveOverlaps(): void {
    const u = this.units;
    const map = this.map;
    const w = map.width;
    this.rebuildSpatialHash();

    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || UNIT_TYPES[u.kind[i]].fly || this.ropes.on[i]) continue;
      const ri = UNIT_TYPES[u.kind[i]].radius;
      const cx = Math.floor(u.x[i]);
      const cz = Math.floor(u.z[i]);
      for (let oz = -1; oz <= 1; oz++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox;
          const gz = cz + oz;
          if (gx < 0 || gz < 0 || gx >= w || gz >= map.height) continue;
          for (let j = this.cellHead[gz * w + gx]; j >= 0; j = this.cellNext[j]) {
            if (j <= i || u.layer[j] !== u.layer[i] || UNIT_TYPES[u.kind[j]].fly || this.ropes.on[j]) continue;
            if (this.hands.held[i] === j + 1 || this.hands.held[j] === i + 1) continue; // at arm's length
            const rj = UNIT_TYPES[u.kind[j]].radius;
            let dx = u.x[j] - u.x[i];
            let dz = u.z[j] - u.z[i];
            let d = Math.hypot(dx, dz);
            const min = (ri + rj) * (u.layer[i] === 1 ? 0.7 : 1);
            if (d >= min) continue;
            if (d < 1e-4) {
              const a = ((i * 7919 + j * 104729) % 628) / 100;
              dx = Math.cos(a);
              dz = Math.sin(a);
              d = 1;
            } else {
              dx /= d;
              dz /= d;
            }
            const overlap = min - Math.min(d, min);
            const wi = this.pushWeight(i, j);
            const ci = Math.min(overlap * wi, 0.12);
            const cj = Math.min(overlap * (1 - wi), 0.12);
            // Walking into each other? Both slide to their own right so they get past instead of
            // pushing each other straight back.
            const headOn = u.vx[i] * u.vx[j] + u.vz[i] * u.vz[j] < 0 && u.vx[i] * dx + u.vz[i] * dz > 0;
            const side = headOn ? 0.6 : 0;
            if (ci > 0) this.moveWithCollision(i, (-dx - dz * side) * ci, (-dz + dx * side) * ci);
            if (cj > 0) this.moveWithCollision(j, (dx + dz * side) * cj, (dz - dx * side) * cj);
          }
        }
      }
    }
  }

  /** Fraction of the overlap correction applied to unit i (rest goes to j). */
  private pushWeight(i: number, j: number): number {
    const u = this.units;
    const moving = (k: number): boolean => u.vx[k] !== 0 || u.vz[k] !== 0;
    if (u.order[i] === Order.Control) return 0;
    if (u.order[j] === Order.Control) return 1;
    // Vehicles shoulder infantry aside, not the other way round.
    const vi = UNIT_TYPES[u.kind[i]].vehicle;
    const vj = UNIT_TYPES[u.kind[j]].vehicle;
    if (vi && !vj) return 0.1;
    if (vj && !vi) return 0.9;
    if (moving(i) && !moving(j)) return 0.2;
    if (moving(j) && !moving(i)) return 0.8;
    return 0.5;
  }

  // ---------------------------------------------------------------- results

  /** What soldier i could do with what's in front of them (the Use key), in a few words. */
  offer(i: number): string | null {
    if (this.hands.busy(i)) return null;
    const first = this.hands.offer(i, true);
    if (first) return first;
    const d = this.devices.offer(i);
    if (d || this.devices.on[i]) return d;
    const h = this.hands.offer(i, false);
    if (h) return h;
    const r = this.ropes.offer(i);
    return r ? ROPE_OFFERS[r] : null;
  }

  private use(i: number): void {
    if (this.ropes.busy(i)) this.ropes.use(i);
    else if (!this.hands.use(i, true) && !this.devices.use(i) && !this.hands.use(i, false)) this.ropes.use(i);
  }

  /** On a rope, in a tunnel, working on something or in somebody's grip: not going anywhere. */
  tied(i: number): boolean {
    return this.ropes.busy(i) || this.devices.hidden(i) || this.devices.on[i] !== 0 || this.hands.busy(i) || (this.rooms.dazed[i] > 0 && this.units.order[i] !== Order.Control);
  }

  commanderOf(owner: number): number {
    const u = this.units;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === owner && u.kind[i] === 1) return i;
    return -1;
  }

  private checkResult(): void {
    if ((!this.director && !this.opponent) || this.result) return;
    const hq = this.economy.hqOf(this.defender);
    let res: Sim['result'] = null;
    if (!hq) res = { result: 'defeat', reason: 'Your HQ was destroyed.' };
    else if (this.commanderOf(this.defender) < 0) res = { result: 'defeat', reason: 'Your Commander was killed.' };
    else if (this.director?.done) res = { result: 'victory', reason: 'Every wave was beaten back.' };
    else if (this.opponent && !this.economy.hqOf(this.opponent)) res = { result: 'victory', reason: 'You destroyed the enemy HQ.' };
    else if (this.opponent && this.commanderOf(this.opponent) < 0) {
      res = { result: 'victory', reason: 'The enemy Commander is dead.' };
    }
    if (res) this.finish(res.result, res.reason);
  }

  /** The battle is decided. */
  finish(result: 'victory' | 'defeat', reason: string): void {
    if (this.result) return;
    this.result = { result, reason };
    this.emit({ type: 'result', result, reason });
  }

  // ---------------------------------------------------------------- utilities

  /** FNV-1a hash of the sim state, for determinism tests. */
  hash(): number {
    const u = this.units;
    let h = 0x811c9dc5;
    const mix = (v: number): void => {
      h ^= v & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (v >>> 8) & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (v >>> 16) & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (v >>> 24) & 0xff;
      h = Math.imul(h, 0x01000193);
    };
    const f32 = new Float32Array(1);
    const u32 = new Uint32Array(f32.buffer);
    mix(this.tick);
    for (const p of this.economy.players.values()) {
      mix(Math.round(p.funds * 100));
      mix(Math.round(p.morale * 100));
      for (const v of p.stock) mix(Math.round(v * 100));
    }
    mix(this.structures.length);
    mix(this.vision.flares.length);
    for (const s of this.structures) mix(Math.round(s.hp) * 4 + (s.powered ? 1 : 0) + (s.burn > 0 ? 2 : 0) + (s.level ?? 1) * 7);
    mix(this.combat.shells.length);
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      mix(i);
      f32[0] = u.x[i];
      mix(u32[0]);
      f32[0] = u.z[i];
      mix(u32[0]);
      f32[0] = u.hp[i];
      mix(u32[0]);
      mix(u.order[i]);
      mix(u.layer[i]);
      mix(u.ammo[i]);
      mix(Math.round(u.battery[i] * 10));
      mix(u.who[i] * 8 + u.rank[i]);
    }
    for (const s of this.structures) if (STRUCTURE_DEFS[s.kind].turret) mix(s.ammo * 1000 + Math.round(s.aim * 100));
    this.tactics.hash(mix);
    this.awareness.hash(mix);
    this.ropes.hash(mix);
    this.devices.hash(mix);
    this.quiet.hash(mix);
    this.hands.hash(mix);
    this.rooms.hash(mix);
    this.search.hash(mix);
    this.grenades.hash(mix);
    this.ears.hash(mix);
    return h >>> 0;
  }
}

/** Rotate angle `a` toward `b` by at most `maxStep` radians (shortest way). */
export function turnToward(a: number, b: number, maxStep: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const r = Math.abs(d) <= maxStep ? a + d : a + Math.sign(d) * maxStep;
  return wrapAngle(r);
}

/** Wrap an angle into (-PI, PI]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}
