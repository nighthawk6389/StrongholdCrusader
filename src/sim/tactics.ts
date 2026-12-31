import { TICK_RATE, TICK_SEC } from './clock';
import { Alert } from './awareness';
import { Cover } from './cover';
import { DIR_X, DIR_Z, FlowFieldCache } from './flowfield';
import { bearing, Radio } from './radio';
import { Nav, turnToward, type Command, type Sim } from './sim';
import type { Structure } from './structures';
import { UNIT_TYPES, UnitKind } from './unitTypes';
import { Act, MAX_UNITS, Order, Posture } from './units';

/**
 * Small-unit tactics. Soldiers ordered somewhere together are sorted into fireteams of about four,
 * each with a leader and a callsign, and pairs of teams into squads that leapfrog: one half runs to
 * the next cover while the other kneels and watches. Under fire they get down, take cover, shoot
 * back and work round a flank. It all sits on top of the ordinary orders: `units.order` and the goal
 * stay the player's, and anyone this class has no plan for simply walks there.
 */

/** Soldiers in a fireteam (a leftover fifth joins rather than going alone). */
const TEAM_SIZE = 4;
/** Ground each half gains past the other in one bound (so a bound is about twice this). */
const STEP = 4.6;
/** Pace while bounding, and for "just run there", over the normal walk. */
const SPRINT = 1.4;
const RUN = 1.15;
/** A known enemy this close makes a move a tactical one, even at home. */
const DANGER_RANGE = 24;
/** How far a soldier leaves their spot to get behind something. */
const COVER_REACH = 3;
/** "Under fire" lasts this long after the last near miss. */
const UNDER_FIRE = 3 * TICK_RATE;
/** Calm for this long: stand up again and go back to where you were posted. */
const CALM = 8 * TICK_RATE;
/** Seconds between rounds of thinking, in ticks. */
const SQUAD_TICKS = 5;
const TEAM_TICKS = 10;
const POSTURE_TICKS = 4;
/** Special forces: how often they think about going at a crouch, how near an enemy has to be, and how fast that is. */
const CREEP_TICKS = 5;
const CREEP_RANGE = 12;
export const CREEP_SPEED = 0.6;
const ENLIST_TICKS = 40;
/** A magazine this small belongs to a weapon whose rate of fire already includes reloading. */
const MAG_MIN = 15;

/** What a soldier is doing about the current leg of a move. */
export const Leg = {
  /** Nothing special: walk to the goal. */
  None: 0,
  /** Running to the next piece of cover (legX, legZ). */
  Bound: 1,
  /** Halted, covering the others. */
  Cover: 2,
  /** Dashing to a firing position close by. */
  Fight: 3,
  /** Working round the enemy's flank. */
  Flank: 4,
  /** Going back to their post after a fight. */
  Post: 5,
} as const;

/** How a squad is moving. */
export const Gait = { Walk: 0, Bound: 1, Run: 2, Fight: 3 } as const;

export type OrderKind = 'move' | 'attackMove' | 'patrol' | 'assault' | 'attack' | 'structure' | 'follow' | 'back';

/**
 * What a whole fireteam has been told to do with a `teamOrder` command: attack a unit, a structure or
 * a point, hold a point, or cover (stay with) a unit. -1 = not about a unit / structure.
 */
export interface Intent {
  kind: 'attack' | 'hold' | 'cover';
  target: number;
  structure: number;
  x: number;
  z: number;
}

export interface Team {
  id: number;
  owner: number;
  name: string;
  /** Unit ids, the leader included. */
  members: number[];
  leader: number;
  squad: number;
  /** Sideways offset from the squad's path while travelling (tiles). */
  lane: number;
  /** Most soldiers it ever had. */
  size: number;
  /** Known enemies around: their middle, numbers, vehicles, weight against ours, distance to the nearest. */
  ex: number;
  ez: number;
  foes: number;
  armor: number;
  /** How many of them stand on wall tops. */
  high: number;
  foeStr: number;
  ownStr: number;
  near: number;
  /** Nearest known enemy and nearest known enemy vehicle (unit ids, -1 = none). */
  foe: number;
  vehicle: number;
  /** Standing order for the team as a whole (null = none, or replaced by an ordinary order). */
  intent: Intent | null;
  /** Tick it last shot at or was shot at by anyone (0 = no contact). */
  contactAt: number;
  /** Ticks it first and last had these enemies in view (0 = none lately), and how many have been reported. */
  spottedAt: number;
  viewAt: number;
  reported: number;
  /** Not falling back again before this tick. */
  nextBack: number;
}

export interface Squad {
  id: number;
  owner: number;
  teams: number[];
  kind: OrderKind;
  run: boolean;
  gait: number;
  /** Half on the move, when it set off, and when we stop waiting for it. */
  mover: number;
  boundAt: number;
  limit: number;
  length: number;
  /** Path distance left at the end of each half's latest bound. */
  mark: [number, number];
  /** Tick it last had somewhere to go (0 = arrived). */
  going: number;
  flankHalf: number;
  flankUntil: number;
  nextFlank: number;
}

export interface Platoon {
  id: number;
  owner: number;
  teams: number[];
  /** Team whose leader has overall command. */
  chief: number;
  /** Soldiers it set out with, and how bad the last report of losses was (0 = none, 1 = a third gone, 2 = two thirds). */
  size: number;
  told: number;
}

/** Fighting weight by unit kind (a rifleman is 1). */
const WEIGHT: Record<number, number> = {
  [UnitKind.Gunner]: 1.6,
  [UnitKind.Marksman]: 1.3,
  [UnitKind.Commander]: 2,
  [UnitKind.Engineer]: 0.6,
  [UnitKind.Operator]: 1.6,
  [UnitKind.ArmoredCar]: 4,
  [UnitKind.Tank]: 10,
  [UnitKind.Howitzer]: 2,
  [UnitKind.Breacher]: 4,
};

/** Who leads: lowest number first. */
const RANK: Record<number, number> = {
  [UnitKind.Commander]: 0,
  [UnitKind.Operator]: 1,
  [UnitKind.Rifleman]: 2,
  [UnitKind.Gunner]: 3,
  [UnitKind.Marksman]: 4,
};

/** Places in a team, as [sideways, forward] tiles: halted... */
const HALT_4 = [[0, 0.85], [-1.05, 0], [1.05, 0], [0, -0.85], [-1.05, -1.1], [1.05, -1.1]];
const HALT_5 = [[0, 0], [-1, 0.75], [1, 0.75], [-1, -0.75], [1, -0.75]];
/** ...and on the move (wider, so one burst can't catch everybody). */
const MARCH = [[0, 0.6], [-1.9, -0.4], [1.9, -0.4], [0.2, -1.8], [-3.4, -1.4], [3.4, -1.4]];
/** Which way each member looks while covering, off the direction of travel (radians). */
const SECTOR = [0, 0.75, -0.75, 0.35, -0.35, 1.4];

export interface Berth {
  team: Team;
  /** Centre of the team's place in the formation, off the destination: sideways and forward (tiles). */
  side: number;
  front: number;
}

export class Tactics {
  readonly cover: Cover;
  readonly radio: Radio;
  readonly teams = new Map<number, Team>();
  readonly squads = new Map<number, Squad>();
  readonly platoons = new Map<number, Platoon>();
  /** Fireteam id of each soldier (0 = none). */
  readonly teamOf = new Int32Array(MAX_UNITS);
  /** Which half of the squad they bound with. */
  readonly half = new Uint8Array(MAX_UNITS);
  readonly leg = new Uint8Array(MAX_UNITS);
  readonly legX = new Float32Array(MAX_UNITS);
  readonly legZ = new Float32Array(MAX_UNITS);
  /** Path distance left at the leg's end: having come that far is as good as reaching the spot. */
  readonly legRem = new Float32Array(MAX_UNITS);
  /** Tick this leg is given up (nobody waits for ever). */
  readonly legUntil = new Int32Array(MAX_UNITS);
  /** Straight line to the leg's spot is walkable. */
  readonly straight = new Uint8Array(MAX_UNITS);
  /** Ticks spent pushing against something on this leg. */
  readonly jam = new Uint8Array(MAX_UNITS);
  /** Way to look while covering (radians). */
  readonly watch = new Float32Array(MAX_UNITS);
  readonly gait = new Uint8Array(MAX_UNITS);
  /** Ticks left getting up off the ground. */
  readonly rising = new Uint8Array(MAX_UNITS);
  /** Tick of the last posture change, near miss, target in sight, and choice of a firing position (0 = never). */
  readonly postureAt = new Int32Array(MAX_UNITS);
  /** Special forces keeping low: they creep, so as not to be heard. */
  readonly creeping = new Uint8Array(MAX_UNITS);
  /** Told to move at a crouch. */
  readonly sneak = new Uint8Array(MAX_UNITS);
  readonly fireAt = new Int32Array(MAX_UNITS);
  readonly seenAt = new Int32Array(MAX_UNITS);
  readonly spotAt = new Int32Array(MAX_UNITS);
  /** Where the last near miss came from. */
  readonly fireX = new Float32Array(MAX_UNITS);
  readonly fireZ = new Float32Array(MAX_UNITS);
  /** 1 = ordered to hold position: no dashing for cover, no flanking, no pulling back. */
  readonly hold = new Uint8Array(MAX_UNITS);
  /** Post to go back to after a fight (`away` = 1 while they're off it). */
  readonly postX = new Float32Array(MAX_UNITS);
  readonly postZ = new Float32Array(MAX_UNITS);
  readonly away = new Uint8Array(MAX_UNITS);
  /** Who has picked each tile as their spot (unit id + 1; out of date once their leg points elsewhere). */
  readonly claim: Uint16Array;
  private nextId = 1;

  // Results of `trace` (scratch, so nothing is allocated per call).
  private readonly at = { x: 0, z: 0, fx: 0, fz: 1 };
  /** Distances while forming teams (scratch). */
  private readonly seedDist = new Float32Array(MAX_UNITS);

  constructor(private readonly sim: Sim) {
    this.cover = new Cover(sim.map);
    this.radio = new Radio(sim);
    this.claim = new Uint16Array(sim.map.width * sim.map.height);
  }

  // ------------------------------------------------------------------ who's who

  /** Foot soldiers with a weapon: everyone else moves and fights as before. */
  eligible(i: number): boolean {
    const t = UNIT_TYPES[this.sim.units.kind[i]];
    return t.armed && !t.vehicle && !t.fly && !t.artillery;
  }

  team(i: number): Team | undefined {
    return this.teamOf[i] ? this.teams.get(this.teamOf[i]) : undefined;
  }

  isLeader(i: number): boolean {
    return this.team(i)?.leader === i;
  }

  /** A team's soldiers in the order they take over: the leader first, then by rank. */
  succession(t: Team): number[] {
    const rank = (i: number): number => (i === t.leader ? -1000 : this.seniority(i));
    return [...t.members].sort((a, b) => rank(a) - rank(b) || a - b);
  }

  /** Who does the talking: the leader, or the next in line while the player is the leader (-1 = nobody). */
  speaker(t: Team): number {
    const u = this.sim.units;
    if (u.order[t.leader] !== Order.Control) return t.leader;
    return t.members.length > 1 ? this.succession(t)[1] : -1;
  }

  /** Fireteam callsign of a unit ('' = none). */
  callsign(i: number): string {
    return this.team(i)?.name ?? '';
  }

  /** Is this soldier halted, so that they shoot from a steady position? */
  steady(i: number): boolean {
    return this.leg[i] === Leg.Cover;
  }

  underFire(i: number): boolean {
    return this.fireAt[i] > 0 && this.sim.tick - this.fireAt[i] < UNDER_FIRE;
  }

  /** Has soldier i had somebody to shoot at within the last second? */
  engaged(i: number): boolean {
    return this.seenAt[i] > 0 && this.sim.tick - this.seenAt[i] < TICK_RATE;
  }

  // ------------------------------------------------------------------ effects of posture and cover

  /** Size of soldier j as a target for a shot from (x, z), against someone standing in the open. */
  exposure(j: number, x: number, z: number, elevated: boolean): number {
    const u = this.sim.units;
    if (!this.eligible(j) || u.layer[j] === 1) return 1;
    const p = u.posture[j];
    // From up on a wall you look down on people lying flat.
    let k = p === Posture.Prone ? (elevated ? 0.95 : 0.6) : p === Posture.Kneel ? (elevated ? 1 : 0.82) : 1;
    if (!elevated) k *= 1 - 0.35 * this.cover.from(u.x[j], u.z[j], x, z, u.layer[j]);
    return k;
  }

  /** Aim error multiplier for the way soldier i is holding their weapon. */
  aim(i: number): number {
    const u = this.sim.units;
    // Up on a wall the battlement is a gun rest.
    if (u.layer[i] === 1) return 0.8;
    const p = u.posture[i];
    return p === Posture.Prone ? 0.78 : p === Posture.Kneel ? 0.88 : 1;
  }

  /** Speed multiplier for getting up off the ground. */
  footing(i: number): number {
    return this.rising[i] > 0 ? 0.35 : 1;
  }

  private setPosture(i: number, p: number): void {
    const u = this.sim.units;
    if (u.posture[i] === p) return;
    if (p === Posture.Stand) this.rising[i] = u.posture[i] === Posture.Prone ? 7 : 3;
    u.posture[i] = p;
    this.postureAt[i] = this.sim.tick + 1;
  }

  /** A soldier under direct control goes down on a knee, or gets up. */
  crouch(i: number, low: boolean): void {
    const u = this.sim.units;
    const p = low ? Posture.Kneel : Posture.Stand;
    if (u.posture[i] === p) return;
    u.posture[i] = p;
    this.postureAt[i] = this.sim.tick + 1;
  }

  /** On your feet (anyone who starts walking). */
  standUp(i: number): void {
    this.setPosture(i, Posture.Stand);
  }

  act(i: number, a: number): void {
    const u = this.sim.units;
    if (i < 0 || u.order[i] === Order.Control) return;
    if (u.act[i] !== Act.None && this.sim.tick - u.actTick[i] < TICK_RATE && a === Act.Flinch) return;
    u.act[i] = a;
    u.actTick[i] = this.sim.tick;
  }

  // ------------------------------------------------------------------ hooks

  onSpawn(i: number): void {
    if (i < 0) return;
    this.teamOf[i] = 0;
    this.half[i] = 0;
    this.gait[i] = Gait.Walk;
    this.rising[i] = 0;
    this.postureAt[i] = this.fireAt[i] = this.seenAt[i] = this.spotAt[i] = 0;
    this.hold[i] = 0;
    this.sneak[i] = this.creeping[i] = 0;
    this.away[i] = 0;
    this.leg[i] = Leg.None;
  }

  /** A soldier died: close the gap, and somebody takes over if it was the leader. */
  onDeath(i: number): void {
    this.leg[i] = Leg.None;
    const t = this.team(i);
    this.teamOf[i] = 0;
    if (!t) return;
    t.members = t.members.filter((k) => k !== i);
    if (t.members.length === 0) {
      this.disband(t);
      return;
    }
    const squad = this.squads.get(t.squad);
    if (squad) this.halve(squad);
    const group = this.platoonOf(t);
    if (group && this.countLosses(group)) {
      if (t.leader === i) t.leader = this.pickLeader(t.members);
      return;
    }
    if (t.leader === i) {
      t.leader = this.pickLeader(t.members);
      this.act(t.leader, Act.Radio);
      this.radio.leaderDown(t, i, !!group && group.chief === t.id, group?.teams.length ?? 1);
    } else {
      this.radio.losses(t);
    }
  }

  /** A larger group is a third or two thirds down: one report from whoever is in charge, instead of one per team. */
  private countLosses(c: Platoon): boolean {
    let left = 0;
    for (const id of c.teams) left += this.teams.get(id)!.members.length;
    const told = left < c.size * 0.34 ? 2 : left < c.size * 0.67 ? 1 : 0;
    const t = this.teams.get(c.chief);
    if (told <= c.told || c.size < 8 || !t) return false;
    c.told = told;
    return this.radio.heavyLosses(t, left, told > 1);
  }

  /** A round went past soldier j (or hit them), fired from (x, z). */
  nearMiss(j: number, x: number, z: number, hit: boolean): void {
    if (!this.eligible(j)) return;
    const first = !this.underFire(j);
    this.fireAt[j] = this.sim.tick + 1;
    this.fireX[j] = x;
    this.fireZ[j] = z;
    if (hit || first) this.act(j, Act.Flinch);
    if (x !== this.sim.units.x[j] || z !== this.sim.units.z[j]) this.sim.awareness.struck(j, x, z);
  }

  onStructureDestroyed(s: Structure): void {
    this.radio.breach(s);
  }

  /** Possessed, or given an order that has nothing to do with moving as a team: drop any plan. */
  release(i: number): void {
    this.leg[i] = Leg.None;
    this.gait[i] = Gait.Walk;
    this.away[i] = 0;
    this.standUp(i);
  }

  /** Told to stop. */
  halted(i: number): void {
    this.release(i);
    const t = this.team(i);
    if (t) this.endIntent(t);
  }

  /** What the team was told to do as a whole is over, holding a point included. */
  private endIntent(t: Team): void {
    if (t.intent?.kind === 'hold') this.setHold(t.members, false, false);
    t.intent = null;
  }

  /** The player takes over soldier i: they lead their team from the front. */
  possess(i: number): void {
    this.release(i);
    const t = this.team(i);
    if (t) t.leader = i;
  }

  /**
   * The ordinary command that carries out a `teamOrder` (null = nobody to do it, or nothing to do it
   * to). A member the player controls is left out, and stays the team's leader.
   */
  translate(owner: number, id: number, intent: Intent): Command | null {
    const u = this.sim.units;
    const t = this.teams.get(id);
    if (!t || t.owner !== owner) return null;
    const ids = t.members.filter((i) => u.order[i] !== Order.Control && i !== intent.target);
    if (ids.length === 0) return null;
    const { kind, target, structure, x, z } = intent;
    if (kind === 'cover') return u.isAlive(target) && u.owner[target] === owner ? { type: 'follow', owner, ids, leader: target } : null;
    if (kind === 'attack' && target >= 0) return u.isAlive(target) && u.owner[target] !== owner ? { type: 'attack', owner, ids, target } : null;
    if (kind === 'attack' && structure >= 0) {
      const s = this.sim.structureById(structure);
      return s && s.owner !== owner ? { type: 'attackStructure', owner, ids, structure } : null;
    }
    if (x < 0 || z < 0) return kind === 'hold' ? { type: 'stop', owner, ids } : null;
    return { type: kind === 'attack' ? 'attackMove' : 'move', owner, ids, x, z };
  }

  /** The command from `translate` has been carried out: remember what it was for. */
  commit(id: number, intent: Intent): void {
    const t = this.teams.get(id);
    if (!t) return;
    t.intent = intent;
    // Led from the ground: the player's soldier points the way (or puts a hand up).
    const u = this.sim.units;
    if (u.order[t.leader] === Order.Control) {
      u.act[t.leader] = intent.kind === 'hold' ? Act.SignalHalt : Act.SignalGo;
      u.actTick[t.leader] = this.sim.tick;
    }
    if (intent.kind === 'hold') for (const i of t.members) this.hold[i] = 1;
  }

  /** `say`: have them answer on the radio. */
  setHold(ids: number[], on: boolean, say = true): void {
    const t = ids.map((i) => this.team(i)).find(Boolean);
    if (t && say) this.radio.holding(t, on);
    for (const i of ids) {
      this.hold[i] = on ? 1 : 0;
      if (on && (this.leg[i] === Leg.Fight || this.leg[i] === Leg.Post || this.leg[i] === Leg.Flank)) this.leg[i] = Leg.None;
      if (on) this.away[i] = 0;
    }
  }

  /** Could soldier i be told to run the rest of the way? */
  canRun(i: number): boolean {
    const o = this.sim.units.order[i];
    return this.eligible(i) && (o === Order.Move || o === Order.AttackMove || o === Order.Patrol);
  }

  isRunning(i: number): boolean {
    return this.gait[i] === Gait.Run;
  }

  /** Never mind the cover: whoever of these is on their way runs the rest of it. */
  runOn(ids: number[]): void {
    const squads = new Set<Squad>();
    for (const i of ids) {
      const s = this.canRun(i) && this.squads.get(this.team(i)?.squad ?? 0);
      if (s && !s.run) squads.add(s);
    }
    for (const s of squads) {
      s.run = true;
      this.setGait(s, Gait.Run);
    }
    const first = squads.values().next().value;
    const t = first && this.teams.get(first.teams[0]);
    if (!t) return;
    this.act(t.leader, Act.SignalGo);
    this.radio.ack(t, 'move', '', '', true, false, 1);
  }

  afterRestore(): void {
    this.cover.reset();
  }

  // ------------------------------------------------------------------ organising

  /** Who should lead: the Commander, then whoever has the higher rank, then by trade. Lowest number first. */
  private seniority(i: number): number {
    const u = this.sim.units;
    const trade = RANK[u.kind[i]] ?? 5;
    return trade === 0 ? -100 : trade - u.rank[i] * 10;
  }

  private pickLeader(members: number[]): number {
    let best = members[0];
    for (const i of members) {
      const a = this.seniority(i);
      const b = this.seniority(best);
      if (a < b || (a === b && i < best)) best = i;
    }
    return best;
  }

  private newTeam(owner: number, members: number[]): Team {
    const t: Team = {
      id: this.nextId++,
      owner,
      name: this.radio.callsignFor(owner, this.teams),
      members,
      leader: this.pickLeader(members),
      squad: 0,
      lane: 0,
      size: members.length,
      ex: 0,
      ez: 0,
      foes: 0,
      armor: 0,
      high: 0,
      foeStr: 0,
      ownStr: 0,
      near: 999,
      foe: -1,
      vehicle: -1,
      intent: null,
      contactAt: 0,
      spottedAt: 0,
      viewAt: 0,
      reported: 0,
      nextBack: 0,
    };
    this.teams.set(t.id, t);
    for (const i of members) this.teamOf[i] = t.id;
    return t;
  }

  private join(t: Team, i: number): void {
    t.members.push(i);
    this.teamOf[i] = t.id;
    t.size = Math.max(t.size, t.members.length);
    const u = this.sim.units;
    if ((RANK[u.kind[i]] ?? 5) === 0) t.leader = i;
  }

  private leave(t: Team, i: number): void {
    t.members = t.members.filter((k) => k !== i);
    this.teamOf[i] = 0;
    if (t.members.length === 0) this.disband(t);
    else {
      t.size = t.members.length;
      if (t.leader === i) t.leader = this.pickLeader(t.members);
    }
  }

  private disband(t: Team): void {
    this.leaveSquad(t);
    this.teams.delete(t.id);
    for (const c of this.platoons.values()) {
      if (!c.teams.includes(t.id)) continue;
      c.teams = c.teams.filter((k) => k !== t.id);
      if (c.teams.length < 2) this.platoons.delete(c.id);
      else if (c.chief === t.id) {
        c.chief = c.teams[0];
        const next = this.teams.get(c.chief);
        if (next) this.radio.newChief(t, next);
      }
    }
  }

  private leaveSquad(t: Team): void {
    const s = this.squads.get(t.squad);
    t.squad = 0;
    if (!s) return;
    s.teams = s.teams.filter((k) => k !== t.id);
    if (s.teams.length === 0) this.squads.delete(s.id);
    else this.halve(s);
  }

  /** The larger group a team is moving with, if any. */
  platoonOf(t: Team): Platoon | undefined {
    for (const c of this.platoons.values()) if (c.teams.includes(t.id)) return c;
    return undefined;
  }

  private distance(i: number, j: number): number {
    const u = this.sim.units;
    return Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j]);
  }

  /** Sort soldiers who belong to no team into teams: fill gaps close by first, then form new ones. */
  private assign(loose: number[], open: Team[]): void {
    if (loose.length === 0) return;
    const u = this.sim.units;
    const sf = (i: number): boolean => u.kind[i] === UnitKind.Operator;
    let rest = loose;
    for (const t of open) {
      while (t.members.length < TEAM_SIZE && rest.length) {
        let best = -1;
        for (const i of rest) {
          if (sf(i) !== sf(t.leader) || this.distance(i, t.leader) > 10) continue;
          if (best < 0 || this.distance(i, t.leader) < this.distance(best, t.leader)) best = i;
        }
        if (best < 0) break;
        this.join(t, best);
        rest = rest.filter((i) => i !== best);
      }
    }
    for (const special of [false, true]) {
      let pool = rest.filter((i) => sf(i) === special);
      while (pool.length) {
        // Start from whoever is furthest from the rest's middle, so nobody is left over on the far side.
        let mx = 0;
        let mz = 0;
        for (const i of pool) {
          mx += u.x[i] / pool.length;
          mz += u.z[i] / pool.length;
        }
        let seed = pool[0];
        let far = -1;
        for (const i of pool) {
          const d = Math.hypot(u.x[i] - mx, u.z[i] - mz);
          if (d > far + 1e-6) {
            far = d;
            seed = i;
          }
        }
        const size = pool.length === TEAM_SIZE + 1 ? TEAM_SIZE + 1 : pool.length === 6 ? 3 : TEAM_SIZE;
        const { seedDist } = this;
        for (const i of pool) seedDist[i] = this.distance(i, seed);
        const near = pool.filter((i) => seedDist[i] < 16).sort((a, b) => seedDist[a] - seedDist[b] || a - b);
        const picked = this.balanced(near, size);
        const { id } = this.newTeam(u.owner[seed], picked);
        pool = pool.filter((i) => this.teamOf[i] !== id);
      }
    }
  }

  /** The nearest `size` soldiers, but no more than one machine gun or two of another specialist per team if it can be helped. */
  private balanced(near: number[], size: number): number[] {
    const u = this.sim.units;
    const picked: number[] = [near[0]];
    const count = (k: number): number => picked.filter((i) => u.kind[i] === k).length;
    for (const i of near) {
      if (picked.length >= size) break;
      if (picked.includes(i)) continue;
      const k = u.kind[i];
      if (k !== UnitKind.Rifleman && k !== UnitKind.Operator && count(k) >= (k === UnitKind.Gunner ? 1 : 2)) continue;
      picked.push(i);
    }
    for (const i of near) {
      if (picked.length >= size) break;
      if (!picked.includes(i)) picked.push(i);
    }
    return picked;
  }

  /** Teams for soldiers standing about without one (new recruits, a garrison), and mergers of the last survivors. */
  private enlist(): void {
    const u = this.sim.units;
    const owners = new Set<number>();
    for (let i = 0; i < u.count; i++) if (u.alive[i] && this.teamOf[i] === 0 && this.eligible(i) && u.order[i] !== Order.Control) owners.add(u.owner[i]);
    for (const t of this.teams.values()) {
      if (t.members.length === 1 && u.order[t.leader] === Order.Idle) owners.add(t.owner);
    }
    for (const owner of owners) {
      const idle = (t: Team): boolean => t.owner === owner && u.order[t.leader] === Order.Idle;
      const open = [...this.teams.values()].filter((t) => idle(t) && t.members.length < TEAM_SIZE && t.members.length > 1);
      const loose: number[] = [];
      for (let i = 0; i < u.count; i++) {
        if (u.alive[i] && u.owner[i] === owner && this.teamOf[i] === 0 && this.eligible(i) && u.order[i] !== Order.Control) loose.push(i);
      }
      const alone = [...this.teams.values()].filter((t) => idle(t) && t.members.length === 1 && !this.underFire(t.leader));
      const near = (i: number): boolean =>
        open.some((t) => this.distance(i, t.leader) < 7) || alone.some((t) => t.leader !== i && this.distance(i, t.leader) < 7) || loose.some((j) => this.distance(i, j) < 7);
      for (const t of alone) {
        const i = t.leader;
        if (!near(i)) continue;
        this.disband(t);
        this.teamOf[i] = 0;
        loose.push(i);
      }
      this.assign(loose, open);
    }
  }

  /**
   * Organise the soldiers among `ids` for an order toward (x, z). Teams that go together stay
   * together; if most of a team goes, it keeps its name and the stay-behinds find a new one.
   * Returns each team's place in the formation. A member the player controls (or is about to: `withUnit`)
   * stays in the team without being part of the order.
   */
  muster(ids: number[], kind: OrderKind, x: number, z: number, run = false, withUnit = -1): Berth[] {
    const u = this.sim.units;
    const foot = ids.filter((i) => this.eligible(i));
    if (foot.length === 0) return [];
    const going = new Set(foot);
    const loose: number[] = [];
    const teams: Team[] = [];
    for (const i of foot) {
      this.leg[i] = Leg.None;
      this.away[i] = 0;
      this.gait[i] = run ? Gait.Run : Gait.Walk;
      const t = this.team(i);
      if (!t) loose.push(i);
      else if (!teams.includes(t)) {
        teams.push(t);
        this.endIntent(t);
      }
    }
    for (let k = teams.length - 1; k >= 0; k--) {
      const t = teams[k];
      const come = t.members.filter((i) => going.has(i));
      const stay = t.members.filter((i) => !going.has(i) && i !== withUnit && u.order[i] !== Order.Control);
      if (stay.length === 0) continue;
      if (come.length > stay.length || (come.length === stay.length && going.has(t.leader))) {
        for (const i of stay) this.leave(t, i);
      } else {
        for (const i of come) {
          this.leave(t, i);
          loose.push(i);
        }
        teams.splice(k, 1);
      }
    }
    // Last survivors fall in with the others.
    if (foot.length > 1) {
      for (let k = teams.length - 1; k >= 0; k--) {
        const t = teams[k];
        if (t.members.length > 1 || foot.length === t.members.length) continue;
        const i = t.members[0];
        if (!foot.some((j) => j !== i && this.distance(i, j) < 10)) continue;
        this.disband(t);
        this.teamOf[i] = 0;
        loose.push(i);
        teams.splice(k, 1);
      }
    }
    const before = this.nextId;
    this.assign(loose, teams);
    for (const t of this.teams.values()) if (t.id >= before) teams.push(t);

    // Front ranks to whoever is closest to the goal, and nobody crosses over sideways.
    let mx = 0;
    let mz = 0;
    for (const i of foot) {
      mx += u.x[i] / foot.length;
      mz += u.z[i] / foot.length;
    }
    let fx = x - mx;
    let fz = z - mz;
    const fl = Math.hypot(fx, fz);
    if (fl < 1e-3) {
      fx = 0;
      fz = 1;
    } else {
      fx /= fl;
      fz /= fl;
    }
    const places = teams
      .map((t) => {
        let cx = 0;
        let cz = 0;
        for (const i of t.members) {
          cx += u.x[i] / t.members.length;
          cz += u.z[i] / t.members.length;
        }
        return { t, f: (cx - mx) * fx + (cz - mz) * fz, r: -(cx - mx) * fz + (cz - mz) * fx };
      })
      .sort((a, b) => b.f - a.f || a.t.id - b.t.id);
    const cols = Math.max(1, Math.ceil(Math.sqrt(teams.length * 1.5)));
    const rows = Math.ceil(teams.length / cols);
    const out: Berth[] = [];
    for (const t of teams) this.leaveSquad(t);
    for (let row = 0; row < rows; row++) {
      const line = places.slice(row * cols, row * cols + cols).sort((a, b) => a.r - b.r || a.t.id - b.t.id);
      line.forEach((p, col) => {
        const side = (col - (line.length - 1) / 2) * 2.9;
        p.t.lane = Math.min(Math.max(side * 1.5, -9), 9);
        out.push({ team: p.t, side, front: ((rows - 1) / 2 - row) * 2.7 });
      });
      for (let k = 0; k < line.length; k += 2) this.formSquad(line.slice(k, k + 2).map((p) => p.t), kind, run);
    }
    for (const c of [...this.platoons.values()]) {
      c.teams = c.teams.filter((id) => !teams.some((t) => t.id === id));
      if (c.teams.length < 2) this.platoons.delete(c.id);
      else if (!c.teams.includes(c.chief)) c.chief = c.teams[0];
    }
    if (teams.length > 1) {
      const chief = teams.find((t) => u.kind[t.leader] === UnitKind.Commander) ?? out[0].team;
      const id = this.nextId++;
      this.platoons.set(id, { id, owner: chief.owner, teams: out.map((b) => b.team.id), chief: chief.id, size: foot.length, told: 0 });
    }
    return out;
  }

  /**
   * The order has been handed out (orders and goals are set): the leader in charge signals and says
   * what the plan is.
   */
  acknowledge(berths: Berth[], kind: OrderKind, run = false): void {
    if (berths.length === 0) return;
    const u = this.sim.units;
    const teams = berths.map((b) => b.team);
    const chief = teams.find((t) => this.platoonOf(t)?.chief === t.id) ?? teams[0];
    const s = this.squads.get(chief.squad);
    let first = chief;
    let second: Team | undefined;
    if (s && s.teams.length > 1) {
      const pair = s.teams.map((id) => this.teams.get(id)!);
      first = pair.find((t) => this.half[t.leader] === 0) ?? pair[0];
      second = pair.find((t) => t !== first);
    }
    const i = this.speaker(chief);
    if (i < 0) return;
    if (kind === 'back') {
      this.act(i, Act.Radio);
      this.radio.fallingBack(chief);
      return;
    }
    const home = this.cover.inBase(chief.owner, u.goalX[i], u.goalZ[i]) && this.cover.inBase(chief.owner, u.x[i], u.z[i]);
    const bounding = !run && (!home || chief.near < DANGER_RANGE - 2);
    this.act(i, run ? Act.SignalGo : Act.Radio);
    this.radio.ack(chief, kind, first.name, second?.name ?? '', run, bounding, teams.length);
  }

  /** Where a team's k-th soldier stands when it halts, off the team's centre: [sideways, forward]. */
  haltPlace(t: Team, k: number): readonly number[] {
    const places = t.members.length === 5 ? HALT_5 : HALT_4;
    return places[k % places.length];
  }

  private formSquad(teams: Team[], kind: OrderKind, run: boolean): Squad {
    const s: Squad = {
      id: this.nextId++,
      owner: teams[0].owner,
      teams: teams.map((t) => t.id),
      kind,
      run,
      gait: run ? Gait.Run : Gait.Walk,
      mover: 0,
      boundAt: 0,
      limit: 0,
      length: 0,
      mark: [0, 0],
      going: this.sim.tick + 1,
      flankHalf: 0,
      flankUntil: 0,
      nextFlank: this.sim.tick + 2 * TICK_RATE,
    };
    for (const t of teams) t.squad = s.id;
    this.squads.set(s.id, s);
    this.halve(s);
    return s;
  }

  /** Split a squad in two: team by team, or a lone team into buddy pairs. */
  private halve(s: Squad): void {
    const u = this.sim.units;
    const teams = s.teams.map((id) => this.teams.get(id)!).filter(Boolean);
    if (teams.length >= 2) {
      // The team with the machine gun covers first.
      const guns = teams.map((t) => t.members.filter((i) => u.kind[i] === UnitKind.Gunner).length);
      const second = guns[0] > guns[1] ? 0 : 1;
      teams.forEach((t, k) => {
        for (const i of t.members) this.half[i] = k === second ? 1 : 0;
      });
    } else if (teams.length === 1) {
      teams[0].members.forEach((i, k) => (this.half[i] = k % 2));
    }
  }

  // ------------------------------------------------------------------ every tick

  update(): void {
    const sim = this.sim;
    const u = sim.units;
    const tick = sim.tick;
    this.cover.sync(sim);
    if (tick % ENLIST_TICKS === 7) this.enlist();
    for (const t of this.teams.values()) if ((tick + t.id) % TEAM_TICKS === 0) this.assess(t);
    for (const s of this.squads.values()) if ((tick + s.id) % SQUAD_TICKS === 0) this.think(s);
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      if (this.rising[i] > 0) this.rising[i]--;
      if ((tick + i) % CREEP_TICKS === 0) this.creeping[i] = this.shouldCreep(i) ? 1 : 0;
      if ((tick + i) % POSTURE_TICKS === 0 && this.eligible(i)) this.upkeep(i);
    }
  }

  /**
   * Hidden special forces go at a crouch when whoever they follow does, and by themselves when there's an enemy they
   * know of close by (unless told to run).
   */
  private shouldCreep(i: number): boolean {
    const { sim } = this;
    const u = sim.units;
    if (this.sneak[i]) return true;
    if (!sim.vision.sneaks(i) || !sim.awareness.holding(i)) return false;
    if (sim.quiet.low(i)) return true;
    const l = u.order[i] === Order.Follow ? u.leader[i] : -1;
    if (l >= 0) {
      if (Math.hypot(u.x[l] - u.x[i], u.z[l] - u.z[i]) > 9) return false; // left behind: catch up
      if (u.posture[l] !== Posture.Stand) return true;
      if (Math.hypot(u.vx[l], u.vz[l]) > 1.9) return false;
    } else if (u.order[i] === Order.Move && this.gait[i] === Gait.Run) return false;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === u.owner[i] || u.owner[j] === 0) continue;
      if (Math.abs(u.x[j] - u.x[i]) > CREEP_RANGE || Math.abs(u.z[j] - u.z[i]) > CREEP_RANGE) continue;
      const t = UNIT_TYPES[u.kind[j]];
      if (t.armed && !t.fly && sim.vision.isSeen(u.owner[i], j) && Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]) < CREEP_RANGE) return true;
    }
    return false;
  }

  /** Told to keep low from now on, or that it doesn't matter any more. */
  keepLow(i: number, on: boolean): void {
    this.sneak[i] = this.creeping[i] = on ? 1 : 0;
    if (on && this.sim.units.order[i] !== Order.Control) this.crouch(i, true);
  }

  /** Setting off: on your feet, or at a crouch if that's how it has to be. Returns how fast that is. */
  setOff(i: number): number {
    if (this.creeping[i]) {
      this.crouch(i, true);
      return CREEP_SPEED;
    }
    this.standUp(i);
    return 1;
  }

  /** What a team knows about the enemy around it. */
  private assess(t: Team): void {
    const u = this.sim.units;
    const seen = this.sim.vision.seen[t.owner];
    const lx = u.x[t.leader];
    const lz = u.z[t.leader];
    let sx = 0;
    let sz = 0;
    let n = 0;
    let armor = 0;
    let high = 0;
    let foe = 0;
    let own = 0;
    let near = 999;
    let nearArmor = 999;
    t.foe = t.vehicle = -1;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j]) continue;
      const dx = u.x[j] - lx;
      const dz = u.z[j] - lz;
      if (dx > DANGER_RANGE || dx < -DANGER_RANGE || dz > DANGER_RANGE || dz < -DANGER_RANGE) continue;
      const mine = u.owner[j] === t.owner;
      if (!mine && !seen[j]) continue;
      const type = UNIT_TYPES[u.kind[j]];
      const d = Math.sqrt(dx * dx + dz * dz);
      if (!type.armed || d > (mine ? 14 : DANGER_RANGE)) continue;
      const w = (WEIGHT[u.kind[j]] ?? 1) * (0.4 + (0.6 * u.hp[j]) / type.hp);
      if (mine) {
        own += w;
        continue;
      }
      sx += u.x[j];
      sz += u.z[j];
      n++;
      foe += w;
      if (type.vehicle) {
        armor++;
        if (d < nearArmor) {
          nearArmor = d;
          t.vehicle = j;
        }
      }
      if (u.layer[j] === 1) high++;
      if (d < near) {
        near = d;
        t.foe = j;
      }
    }
    t.foes = n;
    t.armor = armor;
    t.high = high;
    t.foeStr = foe;
    t.ownStr = own;
    t.near = near;
    if (n > 0) {
      t.ex = sx / n;
      t.ez = sz / n;
    }
    // Done attacking, or nobody left to cover.
    if (t.intent && t.intent.kind !== 'hold' && t.members.every((i) => u.order[i] === Order.Idle || u.order[i] === Order.Control)) t.intent = null;
    let hot = false;
    let shot = false;
    let hp = 0;
    for (const i of t.members) {
      hp += u.hp[i] / UNIT_TYPES[u.kind[i]].hp / t.members.length;
      if (this.underFire(i)) hot = shot = true;
      else if (n > 0 && this.engaged(i)) hot = true;
    }
    const tick = this.sim.tick;
    if (n > 0) {
      if (t.spottedAt === 0) t.spottedAt = tick + 1;
      t.viewAt = tick + 1;
      // A moment to count them, unless the shooting has started; again if there turn out to be many more.
      if ((hot || tick - t.spottedAt > 1.5 * TICK_RATE) && (t.reported === 0 || n >= t.reported * 2.5 + 3)) t.reported = this.radio.contact(t);
    } else if (t.viewAt > 0 && tick - t.viewAt > 15 * TICK_RATE) t.spottedAt = t.viewAt = t.reported = 0;
    if (hot) {
      const first = t.contactAt === 0;
      t.contactAt = tick + 1;
      if (first) {
        this.act(t.leader, Act.SignalHalt);
        if (n === 0) this.radio.takingFire(t, t.members.find((i) => this.underFire(i))!);
      } else if (!(shot && n >= 3 && foe > own * 2.5 && hp * t.members.length < t.size * 0.6 && this.fallBack(t))) this.radio.needs(t);
    } else if (t.contactAt > 0 && tick - t.contactAt > CALM) {
      t.contactAt = 0;
      this.radio.clear(t);
    }
  }

  /**
   * Badly outmatched, away from home and with no order to hold: the squad breaks contact and goes back
   * a dozen tiles toward its own lines, one half at a time. Any order from the player replaces this.
   */
  private fallBack(t: Team): boolean {
    const sim = this.sim;
    const u = sim.units;
    if (sim.tick < t.nextBack) return false;
    const s = this.squads.get(t.squad);
    const ids: number[] = [];
    for (const id of s ? s.teams : [t.id]) for (const i of this.teams.get(id)!.members) ids.push(i);
    for (const i of ids) {
      const o = u.order[i];
      if (o !== Order.Idle && o !== Order.AttackMove && o !== Order.Patrol) return false;
      if (this.hold[i] || u.layer[i] === 1 || this.cover.inBase(t.owner, u.x[i], u.z[i])) return false;
    }
    const i = t.leader;
    let dx = u.x[i] - t.ex;
    let dz = u.z[i] - t.ez;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d;
    dz /= d;
    const hq = sim.economy.hqOf(t.owner);
    if (hq) {
      const hx = hq.doorX - u.x[i];
      const hz = hq.doorZ - u.z[i];
      const h = Math.hypot(hx, hz) || 1;
      dx += (hx / h) * 0.7;
      dz += (hz / h) * 0.7;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
    }
    const x = Math.min(Math.max(u.x[i] + dx * 13, 1.5), sim.map.width - 1.5);
    const z = Math.min(Math.max(u.z[i] + dz * 13, 1.5), sim.map.height - 1.5);
    if (Math.hypot(x - t.ex, z - t.ez) < d + 5) return false; // cornered: fight it out
    sim.issueMove(ids, x, z, 0, 'back');
    for (const id of new Set(ids.map((k) => this.teamOf[k]))) {
      const other = this.teams.get(id);
      if (other) other.nextBack = sim.tick + 40 * TICK_RATE;
    }
    return true;
  }

  /** Path distance soldier i still has to go. */
  private remaining(i: number): number {
    const u = this.sim.units;
    const map = this.sim.map;
    if (u.field[i] < 0) return Infinity;
    const f = this.sim.flow.get(FlowFieldCache.decode(map, u.field[i]));
    return f.distAt(u.layer[i] * map.width * map.height + Math.floor(u.z[i]) * map.width + Math.floor(u.x[i]));
  }

  /** On the way somewhere under an order a squad can carry out tactically. */
  private underWay(i: number): boolean {
    const u = this.sim.units;
    const o = u.order[i];
    return o === Order.Move || o === Order.AttackMove || o === Order.Patrol || o === Order.Assault || o === Order.Attack;
  }

  private think(s: Squad): void {
    const u = this.sim.units;
    const tick = this.sim.tick;
    const n = [0, 0];
    const rem = [0, 0];
    const running = [0, 0];
    let outside = 0;
    let hot = false;
    let near = 999;
    let speed = 9;
    let fighting = false;
    for (const id of s.teams) {
      const t = this.teams.get(id)!;
      near = Math.min(near, t.near);
      for (const i of t.members) {
        if (!this.underWay(i) || u.layer[i] !== 0) continue;
        const r = this.remaining(i);
        if (!Number.isFinite(r)) continue;
        const h = this.half[i];
        n[h]++;
        rem[h] += r;
        if (this.leg[i] === Leg.Bound) running[h] += Math.hypot(this.legX[i] - u.x[i], this.legZ[i] - u.z[i]);
        else if (this.leg[i] === Leg.None) running[h] += Math.max(0, r - s.mark[h]);
        if (!this.cover.inBase(s.owner, u.x[i], u.z[i])) outside++;
        if (this.underFire(i) || u.target[i] >= 0) hot = true;
        if (u.order[i] !== Order.Move && u.order[i] !== Order.Attack) fighting = true;
        speed = Math.min(speed, UNIT_TYPES[u.kind[i]].speed);
      }
    }
    const total = n[0] + n[1];
    if (total === 0) {
      if (s.going > 0) {
        s.going = 0;
        this.setGait(s, Gait.Walk);
        this.radio.arrived(this.teams.get(s.teams[0])!, s);
      }
      return;
    }
    s.going = tick + 1;
    rem[0] = n[0] ? rem[0] / n[0] : 0;
    rem[1] = n[1] ? rem[1] / n[1] : 0;

    const alone = total === 1 && s.teams.length === 1 && u.kind[this.teams.get(s.teams[0])!.leader] === UnitKind.Commander;
    const sf = u.kind[this.teams.get(s.teams[0])!.leader] === UnitKind.Operator && !hot;
    let gait: number;
    if (s.run) gait = Gait.Run;
    else if (hot && fighting) gait = Gait.Fight;
    else if (alone || sf || (near > DANGER_RANGE - 2 && outside * 2 < total)) gait = Gait.Walk;
    else gait = Gait.Bound;
    if (gait !== s.gait) {
      this.setGait(s, gait);
      if (gait === Gait.Bound) {
        s.mark = [rem[0], rem[1]];
        s.boundAt = 0;
      }
    }
    if (gait === Gait.Fight) this.manoeuvre(s, near);
    if (gait !== Gait.Bound) return;

    // Leapfrog: when the half that's running is nearly there, the other half gets up.
    const m = s.mover;
    const there = n[m] === 0 || running[m] / n[m] < Math.max(1, s.length * 0.35);
    if (s.boundAt > 0 && !there && tick < s.limit) {
      this.keepCovering(s, 1 - m);
      return;
    }
    let next = 1 - m;
    if (n[next] === 0) next = m;
    else if (s.boundAt === 0) next = n[0] === 0 ? 1 : n[1] === 0 ? 0 : rem[1] > rem[0] + 3 ? 1 : 0;
    else if (n[m] > 0 && rem[m] > rem[next] + STEP * 2) next = m;
    const solo = n[1 - next] === 0;
    // Nobody to cover for you: get your breath back behind something before the next dash.
    if (solo && s.boundAt > 0 && tick < s.boundAt + s.length * 7 + 14 && s.length > 0) {
      this.keepCovering(s, next);
      return;
    }
    const from = solo ? rem[next] - STEP : Math.min(s.mark[1 - next], rem[1 - next]);
    const goal = Math.max(0, Math.min(from - STEP, rem[next] - STEP));
    s.length = rem[next] - goal;
    s.mover = next;
    s.mark[1 - next] = Math.min(s.mark[1 - next], rem[1 - next]);
    s.mark[next] = goal;
    s.boundAt = tick + 1;
    s.limit = tick + Math.round((s.length / (speed * SPRINT)) * TICK_RATE * 1.3) + 20;
    // The last stretch with nobody about: everyone closes up.
    if (goal < 4 && near > DANGER_RANGE) this.setGait(s, Gait.Bound);
    else this.keepCovering(s, 1 - next);
    this.bound(s, next, goal);
  }

  private setGait(s: Squad, gait: number): void {
    s.gait = gait;
    for (const id of s.teams) {
      for (const i of this.teams.get(id)!.members) {
        this.gait[i] = gait;
        const l = this.leg[i];
        if (l === Leg.Bound || l === Leg.Cover) this.leg[i] = Leg.None;
      }
    }
  }

  /** The half that isn't running stays put and watches (nobody halts at home or in a gateway). */
  private keepCovering(s: Squad, half: number): void {
    const u = this.sim.units;
    const tick = this.sim.tick;
    for (const id of s.teams) {
      const t = this.teams.get(id)!;
      for (let k = 0; k < t.members.length; k++) {
        const i = t.members[k];
        if (this.half[i] !== half || !this.underWay(i) || u.layer[i] !== 0) continue;
        if (this.leg[i] === Leg.Bound) continue;
        if (this.leg[i] !== Leg.Cover) {
          if (this.legless(t, i)) continue;
          this.leg[i] = Leg.Cover;
          this.look(t, i, k);
        }
        this.legUntil[i] = tick + 3 * TICK_RATE;
      }
    }
  }

  /** Too close to the goal, in a gateway or safe at home: no point in stopping here. */
  private legless(t: Team, i: number): boolean {
    const u = this.sim.units;
    // In a house, or on the way into one: straight on.
    if (this.sim.map.indoors(u.x[i], u.z[i], u.layer[i]) || (this.sim.map.indoors(u.goalX[i], u.goalZ[i], u.goalLayer[i]) && Math.hypot(u.goalX[i] - u.x[i], u.goalZ[i] - u.z[i]) < 12)) return true;
    if (t.near > DANGER_RANGE - 2 && this.cover.inBase(t.owner, u.x[i], u.z[i])) return true;
    if (Math.hypot(u.goalX[i] - u.x[i], u.goalZ[i] - u.z[i]) < 6) return true;
    return this.narrow(Math.floor(u.x[i]), Math.floor(u.z[i]));
  }

  /** A gap with something solid on both sides: standing in it blocks everyone else. */
  private narrow(tx: number, tz: number, layer = 0): boolean {
    const s = this.cover.at(tz * this.sim.map.width + tx, layer);
    return (s & 0x11) === 0x11 || (s & 0x44) === 0x44;
  }

  /** Point a covering soldier at the enemy, or at their own sector. */
  private look(t: Team, i: number, k: number): void {
    const u = this.sim.units;
    if (t.foes > 0) this.watch[i] = Math.atan2(t.ex - u.x[i], t.ez - u.z[i]) + SECTOR[k % SECTOR.length] * 0.25;
    else {
      const g = this.trace(i, Math.max(0, this.remaining(i) - 6));
      const yaw = g ? Math.atan2(this.at.x - u.x[i], this.at.z - u.z[i]) : u.heading[i];
      this.watch[i] = yaw + SECTOR[k % SECTOR.length];
    }
  }

  /**
   * Follow soldier i's path until `rem` tiles are left. Fills `at` with that point and the direction
   * of travel there; false if the way leads up onto a wall or through something that needs breaching.
   */
  private trace(i: number, rem: number): boolean {
    const u = this.sim.units;
    const map = this.sim.map;
    const f = this.sim.flow.get(FlowFieldCache.decode(map, u.field[i]));
    let tx = Math.floor(u.x[i]);
    let tz = Math.floor(u.z[i]);
    const ax = tx;
    const az = tz;
    let bx = tx;
    let bz = tz;
    for (let k = 0; k < 64; k++) {
      const tile = tz * map.width + tx;
      if (f.distAt(tile) <= rem) break;
      const d = f.dirAt(tile);
      if (d > 7) return false;
      if (d < 0) break;
      tx += DIR_X[d];
      tz += DIR_Z[d];
      if (!map.walkable(tx, tz, 0, u.owner[i])) return false;
      if (k % 5 === 4) {
        bx = tx - DIR_X[d];
        bz = tz - DIR_Z[d];
      }
    }
    const at = this.at;
    at.x = tx + 0.5;
    at.z = tz + 0.5;
    let dx = tx - bx;
    let dz = tz - bz;
    if (dx === 0 && dz === 0) {
      dx = tx - ax;
      dz = tz - az;
    }
    const l = Math.hypot(dx, dz);
    if (l < 0.5) return false;
    at.fx = dx / l;
    at.fz = dz / l;
    return true;
  }

  /** Send one half of the squad on to `goal` path tiles from the end, each to a spot of their own. */
  private bound(s: Squad, half: number, goal: number): void {
    const u = this.sim.units;
    let signalled = false;
    for (const id of s.teams) {
      const t = this.teams.get(id)!;
      let first = -1;
      let slot = 0;
      let ok = false;
      for (let k = 0; k < t.members.length; k++) {
        const i = t.members[k];
        if (this.half[i] !== half || !this.underWay(i) || u.layer[i] !== 0 || u.field[i] < 0) continue;
        this.leg[i] = Leg.None;
        if (goal < 4 || this.legless(t, i)) continue;
        if (first < 0) {
          first = i;
          ok = this.trace(i, goal);
        }
        if (!ok) continue;
        const { x, z, fx, fz } = this.at;
        const m = MARCH[slot++ % MARCH.length];
        const side = t.lane + m[0];
        if (this.chooseSpot(i, x - fz * side + fx * m[1], z + fx * side + fz * m[1], goal, t, x, z)) {
          this.standUp(i);
        }
      }
      if (first >= 0 && !signalled) {
        signalled = true;
        this.act(this.half[t.leader] === half ? t.leader : first, Act.SignalGo);
      }
    }
  }

  private free(tile: number, i: number): boolean {
    const j = this.claim[tile] - 1;
    if (j < 0 || j === i) return true;
    const u = this.sim.units;
    if (!u.alive[j] || this.leg[j] === Leg.None) return true;
    return Math.floor(this.legZ[j]) * this.sim.map.width + Math.floor(this.legX[j]) !== tile;
  }

  /** Find soldier i a place to end this bound: near (wx, wz), behind something if there is anything. */
  private chooseSpot(i: number, wx: number, wz: number, goal: number, t: Team, ax: number, az: number): boolean {
    const u = this.sim.units;
    const map = this.sim.map;
    const w = map.width;
    const f = this.sim.flow.get(FlowFieldCache.decode(map, u.field[i]));
    const { fx, fz } = this.at;
    const threat = t.foes > 0;
    let best = -1;
    let bestScore = -Infinity;
    // First around the place in the formation; if that's solid or off the path, around the path itself.
    for (let pass = 0; pass < 2 && best < 0; pass++) {
      const cx = pass ? ax : wx;
      const cz = pass ? az : wz;
      const tx0 = Math.floor(cx);
      const tz0 = Math.floor(cz);
      for (let dz = -3; dz <= 3; dz++) {
        for (let dx = -3; dx <= 3; dx++) {
          const tx = tx0 + dx;
          const tz = tz0 + dz;
          if (!map.walkable(tx, tz, 0, u.owner[i])) continue;
          const tile = tz * w + tx;
          if (map.lid[tile] || Math.abs(f.distAt(tile) - goal) > 5 || !this.free(tile, i) || this.narrow(tx, tz)) continue;
          const px = tx + 0.5;
          const pz = tz + 0.5;
          const c = threat ? this.cover.from(px, pz, t.ex, t.ez) : this.cover.against(px, pz, fx, fz);
          // Straight behind a wall is safe but blind; a corner lets you shoot past it.
          const worth = threat && c > 0.9 ? 0.75 : c;
          const score = worth * 2.6 - Math.hypot(px - cx, pz - cz) * 0.7 - Math.max(0, f.distAt(tile) - goal) * 0.15;
          if (score > bestScore) {
            bestScore = score;
            best = tile;
          }
        }
      }
    }
    if (best < 0) return false;
    this.go(i, Leg.Bound, best);
    this.legRem[i] = goal;
    this.legUntil[i] = this.sim.tick + 9 * TICK_RATE;
    return true;
  }

  /** Give soldier i a tile to go to. */
  private go(i: number, leg: number, tile: number): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const tx = tile % map.width;
    const tz = (tile - tx) / map.width;
    this.leg[i] = leg;
    // Not all dead centre of a tile: a little to one side, different for everybody.
    this.legX[i] = tx + 0.5 + (((i * 37) % 11) - 5) * 0.035;
    this.legZ[i] = tz + 0.5 + (((i * 53) % 11) - 5) * 0.035;
    this.jam[i] = 0;
    this.straight[i] = map.segmentClearOn(u.x[i], u.z[i], this.legX[i], this.legZ[i], UNIT_TYPES[u.kind[i]].radius * 0.9, u.layer[i], u.owner[i]) ? 1 : 0;
    this.claim[tile] = i + 1;
  }

  // ------------------------------------------------------------------ moving

  /**
   * Take soldier i one tick further along their order: the same result codes as `Sim.navigate`,
   * which does the walking whenever there's nothing cleverer to do.
   */
  travel(i: number): number {
    const sim = this.sim;
    const u = sim.units;
    if (sim.tied(i)) return Nav.Moving;
    // Lined up beside a door, waiting for the others.
    if (sim.rooms.waits(i)) {
      this.leg[i] = Leg.None;
      this.halt(i);
      return Nav.Moving;
    }
    const leg = this.leg[i];
    if (leg === Leg.Cover) {
      if (sim.tick < this.legUntil[i]) {
        this.halt(i);
        if (u.target[i] < 0) u.heading[i] = turnToward(u.heading[i], this.watch[i], 8 * TICK_SEC);
        return Nav.Moving;
      }
      this.leg[i] = Leg.None;
    } else if (leg === Leg.Bound) {
      const r = this.step(i, SPRINT);
      if (r === Nav.Arrived) {
        this.leg[i] = Leg.Cover;
        this.legUntil[i] = sim.tick + 3 * TICK_RATE;
        this.halt(i);
        const t = this.team(i);
        if (t) this.look(t, i, t.members.indexOf(i));
        return Nav.Moving;
      }
      if (r === Nav.Moving) return Nav.Moving;
      this.leg[i] = Leg.None;
    } else if (leg !== Leg.None) this.leg[i] = Leg.None;
    const g = this.gait[i];
    return sim.navigate(i, g === Gait.Run ? RUN : g === Gait.Bound ? (SPRINT + 1) / 2 : sim.awareness.amble(i));
  }

  private halt(i: number): void {
    const u = this.sim.units;
    u.vx[i] = u.vz[i] = 0;
    // Standing still on purpose isn't being stuck.
    u.navBestTick[i] = this.sim.tick;
  }

  /** Run toward the leg's spot: straight if possible, else along the path until it comes into view. */
  private step(i: number, pace: number): number {
    const sim = this.sim;
    const u = sim.units;
    const map = sim.map;
    const x = u.x[i];
    const z = u.z[i];
    const dx = this.legX[i] - x;
    const dz = this.legZ[i] - z;
    const d = Math.hypot(dx, dz);
    if (d < 0.25) return Nav.Arrived;
    if (sim.tick > this.legUntil[i]) return Nav.Stuck;
    if ((sim.tick + i) % 4 === 0) {
      this.straight[i] = map.segmentClearOn(x, z, this.legX[i], this.legZ[i], UNIT_TYPES[u.kind[i]].radius * 0.9, u.layer[i], u.owner[i]) ? 1 : 0;
      if (!this.straight[i] && this.leg[i] === Leg.Bound && this.remaining(i) <= this.legRem[i]) return Nav.Arrived;
    }
    if (!this.straight[i]) return this.leg[i] === Leg.Bound ? sim.navigate(i, pace) : Nav.Stuck;
    this.standUp(i);
    u.navBestTick[i] = sim.tick;
    const speed = UNIT_TYPES[u.kind[i]].speed * pace * sim.footing(i) * Math.min(1, 0.35 + d);
    u.vx[i] = u.vx[i] * 0.35 + (dx / d) * speed * 0.65;
    u.vz[i] = u.vz[i] * 0.35 + (dz / d) * speed * 0.65;
    const moved = sim.moveWithCollision(i, u.vx[i] * TICK_SEC, u.vz[i] * TICK_SEC);
    u.heading[i] = turnToward(u.heading[i], Math.atan2(u.vx[i], u.vz[i]), 10 * TICK_SEC);
    if (moved < speed * TICK_SEC * 0.25) {
      // Someone's already there, or a corner's in the way: this will do.
      if (++this.jam[i] > 10) return d < 1.5 ? Nav.Arrived : Nav.Stuck;
    } else this.jam[i] = 0;
    return Nav.Moving;
  }

  /** Small moves of soldiers with no order: into cover, and back to their post. False = standing still. */
  shuffle(i: number): boolean {
    const l = this.leg[i];
    if (l === Leg.None) return false;
    if (l === Leg.Fight || l === Leg.Post) {
      if (this.step(i, l === Leg.Post ? 0.8 : 1.2) === Nav.Moving) return true;
      if (l === Leg.Post) this.away[i] = 0;
    }
    this.leg[i] = Leg.None;
    return false;
  }

  // ------------------------------------------------------------------ fighting

  /**
   * Soldier i has target t: get to a firing position, face it and get down. True while they're
   * still dashing there (and so shoot badly).
   */
  fight(i: number, t: number): boolean {
    const sim = this.sim;
    const u = sim.units;
    const tick = sim.tick;
    const idle = u.order[i] === Order.Idle;
    if (this.eligible(i) && u.layer[i] !== 1) {
      if (this.leg[i] === Leg.Fight) {
        if (idle) return true; // `shuffle` does the moving
        if (this.step(i, 1.2) === Nav.Moving) return true;
        this.leg[i] = Leg.None;
      } else if (this.leg[i] !== Leg.None) this.leg[i] = Leg.None;
      if (!this.hold[i] && (this.spotAt[i] === 0 || tick - this.spotAt[i] > 5 * TICK_RATE) && (!idle || this.underFire(i))) {
        if (this.seekCover(i, u.x[t], u.z[t], u.layer[t] !== 1, COVER_REACH, u.layer[t] > 1 ? u.elev[t] : 0)) return true;
      }
    }
    if (!idle) this.halt(i);
    this.brace(i, t);
    return false;
  }

  /** Face the target from a steady position. */
  brace(i: number, t: number): void {
    const u = this.sim.units;
    u.heading[i] = Math.atan2(u.x[t] - u.x[i], u.z[t] - u.z[i]);
  }

  /** Something solid close by that's between you and them but still lets you shoot (`fire`)? Dash there. */
  private seekCover(i: number, ex: number, ez: number, fire: boolean, reachOut = COVER_REACH, up = 0): boolean {
    const u = this.sim.units;
    const map = this.sim.map;
    const type = UNIT_TYPES[u.kind[i]];
    const x = u.x[i];
    const z = u.z[i];
    this.spotAt[i] = this.sim.tick + 1;
    const layer = u.layer[i];
    const here = this.cover.from(x, z, ex, ez, layer);
    if (here >= 0.7) return false;
    const range = this.sim.combat.rangeOf(i) * 0.96;
    const tx0 = Math.floor(x);
    const tz0 = Math.floor(z);
    const r = Math.ceil(reachOut);
    let best = -1;
    let bestScore = here * 3 + 0.5;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const tx = tx0 + dx;
        const tz = tz0 + dz;
        if (!map.walkable(tx, tz, layer, u.owner[i])) continue;
        const px = tx + 0.5;
        const pz = tz + 0.5;
        const d = Math.hypot(px - x, pz - z);
        if (d > reachOut + 0.5) continue;
        const c = this.cover.from(px, pz, ex, ez, layer);
        // Looking down on them is worth a few steps more.
        const score = c * 3 - d * 0.5 + (map.relief ? Math.max(-0.6, Math.min(0.6, (map.heightAt(px, pz) - map.heightAt(x, z)) * 0.5)) : 0);
        if (score <= bestScore) continue;
        const tile = tz * map.width + tx;
        const reach = Math.hypot(ex - px, ez - pz);
        if (!this.free(tile, i) || (fire && (reach > range || reach < 2.5)) || this.narrow(tx, tz, layer)) continue;
        if (fire && !this.cover.clearShot(px, pz, ex, ez, layer > 1 ? map.floorAt(layer, tile) : 0, up)) continue;
        if (!map.segmentClearOn(x, z, px, pz, type.radius * 0.9, layer, u.owner[i])) continue;
        best = tile;
        bestScore = score;
      }
    }
    if (best < 0) return false;
    if (u.order[i] === Order.Idle && !this.away[i]) {
      this.away[i] = 1;
      this.postX[i] = x;
      this.postZ[i] = z;
    }
    this.go(i, Leg.Fight, best);
    this.legUntil[i] = this.sim.tick + 3 * TICK_RATE;
    return true;
  }

  /** Something's wrong over at (x, z): get behind the nearest solid thing, facing it. */
  startle(i: number, x: number, z: number): void {
    const u = this.sim.units;
    if (u.order[i] !== Order.Idle || u.layer[i] === 1 || this.hold[i] || this.leg[i] === Leg.Fight) return;
    this.fireX[i] = x;
    this.fireZ[i] = z;
    this.leg[i] = Leg.None;
    if (Math.hypot(x - u.x[i], z - u.z[i]) > 2) this.seekCover(i, x, z, false, COVER_REACH * 1.7);
  }

  /** Posture, quiet reloads and going back to one's post; a few times a second for each soldier. */
  private upkeep(i: number): void {
    const u = this.sim.units;
    const tick = this.sim.tick;
    const o = u.order[i];
    if (o === Order.Control) return;
    this.reloadInTurn(i);
    if (u.layer[i] === 1 || u.plantTimer[i] > 0) {
      if (this.creeping[i] && u.plantTimer[i] <= 0) this.crouch(i, true);
      else if (u.posture[i] !== Posture.Stand) this.standUp(i);
      return;
    }
    const l = this.leg[i];
    const shot = this.underFire(i);
    const engaged = this.engaged(i);
    // Shot at by someone they can't see: at least get out of the line of fire.
    if (o === Order.Idle && l === Leg.None && shot && !engaged && !this.hold[i] && (this.spotAt[i] === 0 || tick - this.spotAt[i] > 4 * TICK_RATE)) {
      if (this.seekCover(i, this.fireX[i], this.fireZ[i], false)) return;
    }
    const moving = l === Leg.Bound || l === Leg.Fight || l === Leg.Flank || l === Leg.Post || Math.abs(u.vx[i]) + Math.abs(u.vz[i]) > 0.3;
    if (moving) return; // walking stands you up
    const p = u.posture[i];
    let want: number = Posture.Stand;
    if (shot || engaged) want = this.lowPosture(i, shot);
    else if (this.creeping[i] || l === Leg.Cover || (o === Order.Follow && this.watching(i))) want = Posture.Kneel;
    else {
      const last = Math.max(this.fireAt[i], this.seenAt[i]);
      if (last > 0 && tick - last < CALM) want = Math.max(p, Posture.Kneel);
      else if (o === Order.Idle && this.sim.awareness.level[i] === Alert.Alarmed) want = Math.max(p, Posture.Kneel);
      else if (this.away[i] && o === Order.Idle) this.backToPost(i);
    }
    if (want === p) return;
    // Getting down is instant; getting up again waits until it has been quiet for a moment (longer
    // where there's nothing friendly around).
    const wait = o === Order.Idle && !this.cover.inBase(u.owner[i], u.x[i], u.z[i]) ? 6 : 1.5;
    if (want < p && tick - this.postureAt[i] < wait * TICK_RATE) return;
    this.setPosture(i, want);
  }

  /** The order is done: kneel and look around first if this isn't home ground. */
  settle(i: number): void {
    const u = this.sim.units;
    this.leg[i] = Leg.None;
    if (this.gait[i] === Gait.Bound && u.layer[i] === 0 && this.eligible(i) && !this.cover.inBase(u.owner[i], u.x[i], u.z[i])) {
      this.setPosture(i, Posture.Kneel);
    }
  }

  /** Follower of a possessed soldier: while they stand still, everyone kneels and takes a sector. */
  private watching(i: number): boolean {
    const u = this.sim.units;
    const l = u.leader[i];
    if (l < 0 || Math.abs(u.vx[l]) + Math.abs(u.vz[l]) > 0.1 || Math.abs(u.vx[i]) + Math.abs(u.vz[i]) > 0.1) return false;
    if (this.cover.inBase(u.owner[i], u.x[i], u.z[i]) && !this.underFire(l)) return false;
    if (u.target[i] < 0) {
      const t = this.team(i);
      const k = t ? t.members.indexOf(i) : 0;
      u.heading[i] = turnToward(u.heading[i], u.heading[l] + SECTOR[(k + 1) % SECTOR.length] * 1.6, 0.8);
    }
    return true;
  }

  private lowPosture(i: number, shot: boolean): number {
    const u = this.sim.units;
    const t = u.target[i];
    const ex = t >= 0 ? u.x[t] : this.fireX[i];
    const ez = t >= 0 ? u.z[t] : this.fireZ[i];
    const d = Math.hypot(ex - u.x[i], ez - u.z[i]);
    if (d < 3.5) return Posture.Stand;
    const covered = this.cover.from(u.x[i], u.z[i], ex, ez, u.layer[i]) >= 0.7;
    if (shot && !covered) return Posture.Prone;
    const k = u.kind[i];
    // Machine guns and scoped rifles work best off the ground.
    if ((k === UnitKind.Gunner || k === UnitKind.Marksman) && !covered && d > 7) return Posture.Prone;
    return Posture.Kneel;
  }

  private backToPost(i: number): void {
    const u = this.sim.units;
    const map = this.sim.map;
    const tile = Math.floor(this.postZ[i]) * map.width + Math.floor(this.postX[i]);
    if (Math.hypot(this.postX[i] - u.x[i], this.postZ[i] - u.z[i]) < 0.4 || !map.walkableAt(this.postX[i], this.postZ[i], u.layer[i], u.owner[i])) {
      this.away[i] = 0;
      return;
    }
    this.go(i, Leg.Post, tile);
    this.legX[i] = this.postX[i];
    this.legZ[i] = this.postZ[i];
    this.legUntil[i] = this.sim.tick + 6 * TICK_RATE;
  }

  // ------------------------------------------------------------------ ammunition

  /** Does soldier i's weapon use its magazine when it fires on its own? */
  countsRounds(i: number): boolean {
    return UNIT_TYPES[this.sim.units.kind[i]].mag >= MAG_MIN && this.eligible(i);
  }

  /** Top up when it's quiet, or early while nobody else in the team is reloading, so they never all run dry at once. */
  private reloadInTurn(i: number): void {
    const u = this.sim.units;
    if (u.reload[i] > 0 || !this.countsRounds(i)) return;
    const mag = UNIT_TYPES[u.kind[i]].mag;
    if (u.ammo[i] >= mag * 0.75) return;
    if (this.seenAt[i] === 0 || this.sim.tick - this.seenAt[i] > 3 * TICK_RATE) {
      this.sim.combat.startReload(i);
      return;
    }
    if (u.ammo[i] > mag * 0.3) return;
    const t = this.team(i);
    if (t) for (const j of t.members) if (j !== i && u.reload[j] > 0) return;
    this.sim.combat.startReload(i);
    if (t && u.kind[i] === UnitKind.Gunner) this.radio.reloading(t);
  }

  // ------------------------------------------------------------------ manoeuvre

  /** Is soldier i running round a flank? Takes them a step further if so. */
  flanking(i: number): boolean {
    if (this.leg[i] !== Leg.Flank) return false;
    if (this.step(i, SPRINT) === Nav.Moving) return true;
    this.leg[i] = Leg.None;
    this.spotAt[i] = 0;
    return false;
  }

  /** A squad in a fight: one half keeps shooting, the other works round the side; or everyone gets out. */
  private manoeuvre(s: Squad, near: number): void {
    const u = this.sim.units;
    const tick = this.sim.tick;
    if (tick < s.nextFlank || tick < s.flankUntil) return;
    const base = this.teams.get(s.teams[0])!;
    if (base.contactAt === 0) return;
    s.nextFlank = tick + 2 * TICK_RATE;
    if (near < 6 || near > 18 || base.foes < 2 || base.high * 2 > base.foes || base.ownStr < base.foeStr * 0.8) return;
    // Nobody walks round a wall: only in the open field.
    for (const owner of this.enemiesOf(s.owner)) if (this.cover.inBase(owner, base.ex, base.ez)) return;
    const movers = [0, 1].map((h) => this.fighters(s, h));
    const guns = movers.map((m) => m.filter((i) => u.kind[i] === UnitKind.Gunner).length);
    const half = guns[0] > guns[1] ? 1 : 0;
    const go = movers[half];
    const stay = movers[1 - half];
    if (go.length === 0 || stay.length === 0 || go.some((i) => this.hold[i])) return;
    const i0 = go[0];
    const dx = u.x[i0] - base.ex;
    const dz = u.z[i0] - base.ez;
    const d = Math.hypot(dx, dz);
    if (d < 5) return;
    // Try the side they're already on first.
    let cx = 0;
    let cz = 0;
    for (const j of stay) {
      cx += u.x[j] / stay.length;
      cz += u.z[j] / stay.length;
    }
    const lean = (cx - base.ex) * dz - (cz - base.ez) * dx > 0 ? 1 : -1;
    for (const side of [lean, -lean]) {
      const a = side * 1.05;
      const k = Math.min(d, 9) / d;
      const fx = base.ex + (dx * Math.cos(a) - dz * Math.sin(a)) * k;
      const fz = base.ez + (dx * Math.sin(a) + dz * Math.cos(a)) * k;
      if (!this.sim.map.walkableAt(fx, fz, 0, s.owner)) continue;
      let sent = 0;
      for (let n = 0; n < go.length; n++) if (this.sendRound(go[n], fx, fz, n)) sent++;
      if (sent === 0) continue;
      s.flankHalf = half;
      s.flankUntil = tick + 7 * TICK_RATE;
      s.nextFlank = tick + 20 * TICK_RATE;
      this.act(base.leader, Act.SignalGo);
      const team = s.teams.length > 1 ? this.team(go[0]) : undefined;
      const talker = team && team.leader === base.leader ? this.teams.get(s.teams[1])! : base;
      this.radio.flank(talker, team?.name ?? '', side > 0 ? 'left' : 'right', bearing(fx - base.ex, fz - base.ez));
      return;
    }
  }

  private sendRound(i: number, x: number, z: number, n: number): boolean {
    const u = this.sim.units;
    const map = this.sim.map;
    const m = MARCH[n % MARCH.length];
    const px = x + m[0] * 0.8;
    const pz = z + m[1] * 0.8;
    if (!map.walkableAt(px, pz, 0, u.owner[i])) return false;
    if (!map.segmentClearOn(u.x[i], u.z[i], px, pz, UNIT_TYPES[u.kind[i]].radius, 0, u.owner[i])) return false;
    this.go(i, Leg.Flank, Math.floor(pz) * map.width + Math.floor(px));
    this.legX[i] = px;
    this.legZ[i] = pz;
    this.legUntil[i] = this.sim.tick + 7 * TICK_RATE;
    this.standUp(i);
    return true;
  }

  /** Is this half of the squad keeping the enemy's heads down while the other goes round? */
  suppressing(i: number): boolean {
    const t = this.team(i);
    const s = t && this.squads.get(t.squad);
    return !!s && this.sim.tick < s.flankUntil && this.half[i] !== s.flankHalf;
  }

  private enemiesOf(owner: number): number[] {
    const out: number[] = [];
    for (const p of this.sim.economy.players.keys()) if (p !== owner) out.push(p);
    return out;
  }

  private fighters(s: Squad, half: number): number[] {
    const u = this.sim.units;
    const out: number[] = [];
    for (const id of s.teams) {
      for (const i of this.teams.get(id)!.members) {
        if (this.half[i] === half && this.underWay(i) && u.layer[i] === 0) out.push(i);
      }
    }
    return out;
  }

  /** Mix everything that decides what happens next into a state hash. */
  hash(mix: (v: number) => void): void {
    const u = this.sim.units;
    mix(this.teams.size * 4096 + this.squads.size);
    for (const t of this.teams.values()) mix(t.id * 4096 + t.leader);
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      mix(u.posture[i] + this.leg[i] * 4 + this.half[i] * 32 + this.hold[i] * 64 + this.gait[i] * 128);
      mix(this.teamOf[i]);
      if (this.leg[i] !== Leg.None) mix(Math.round(this.legX[i] * 64) * 65536 + Math.round(this.legZ[i] * 64));
      mix(this.fireAt[i]);
    }
  }
}
