import { TICK_RATE } from './clock';
import type { Sim } from './sim';
import { STRUCTURE_DEFS, type Structure } from './structures';
import type { OrderKind, Squad, Team } from './tactics';
import { UNIT_TYPES } from './unitTypes';

/** How much a message matters: routine chatter, worth knowing, act now. */
export const Prio = { Low: 1, Normal: 2, High: 3 } as const;

/** Fireteam callsigns. Nothing but a word that carries over a bad line. */
const CALLSIGNS = [
  'Kestrel', 'Anvil', 'Copper', 'Juniper', 'Flint', 'Harrier', 'Lantern', 'Cobalt', 'Ember', 'Gannet',
  'Hatchet', 'Mesa', 'Thistle', 'Quarry', 'Saffron', 'Drifter', 'Basalt', 'Heron', 'Tinder', 'Willow',
  'Rampart', 'Marlin', 'Pewter', 'Cinder', 'Bramble', 'Osprey', 'Granite', 'Fennel', 'Jetty', 'Magpie',
];

const COMPASS = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];

/** Compass direction of a vector on the map (north is up on the minimap). */
export function bearing(dx: number, dz: number): string {
  return COMPASS[(Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) + 8) & 7];
}

/** What a message is about. The words are made from this elsewhere (`game/radioText.ts`). */
export type RadioKey =
  /** Answering an order (`data.order`, `data.plan`), or told to hold position / free again. */
  | 'ack'
  | 'hold'
  | 'free'
  /** Enemy met: `data.dir`, `data.foot`, `data.armor`; `target` is the nearest one. */
  | 'contact'
  /** Shot at by somebody they can't see: `data.dir`. */
  | 'takingFire'
  /** Asking for help: armour (`target`), outnumbered, enemies on wall tops (`target`), badly hurt. */
  | 'needAntiTank'
  | 'needPeople'
  | 'needMortar'
  | 'needRelief'
  /** Losses in a team or the whole group (`data.left` still standing), a new team leader (`data.fallen`), a new overall leader (`data.from`). */
  | 'losses'
  | 'heavyLosses'
  | 'leaderDown'
  | 'newChief'
  | 'arrived'
  | 'clear'
  | 'flank'
  | 'fallBack'
  | 'fellBack'
  | 'reload'
  /** A wall or gate is open (`structure`): ours or theirs (`data.own`). */
  | 'breach';

export interface RadioData {
  order?: OrderKind;
  /** How they'll get there: just walk, run without stops, or bound (in pairs of teams, half a team at a time, or alone). */
  plan?: 'walk' | 'run' | 'teams' | 'halves' | 'alone';
  /** Callsigns of the team that moves first and the one that covers, and how many teams go in all. */
  first?: string;
  second?: string;
  teams?: number;
  /** Compass direction. */
  dir?: string;
  side?: 'left' | 'right';
  foot?: number;
  armor?: number;
  left?: number;
  /** Two thirds are gone, not only one. */
  most?: boolean;
  /** Unit id of a leader who fell. */
  fallen?: number;
  /** They now lead the whole group, not only their team. */
  chief?: boolean;
  /** Callsign of the team that had command before. */
  from?: string;
  what?: 'gate' | 'wall';
  own?: boolean;
}

/** One message, as a sim event. */
export interface RadioMessage {
  type: 'radio';
  key: RadioKey;
  owner: number;
  /** Who's talking (unit id), and their fireteam: id and callsign. */
  unit: number;
  team: number;
  call: string;
  /** See `Prio`. */
  prio: number;
  /** The place it's about. */
  x: number;
  z: number;
  tick: number;
  /** Unit and structure it's about (-1 = none). */
  target: number;
  structure: number;
  /** Picks one of several ways to say it. */
  variant: number;
  data: RadioData;
}

interface Net {
  /** Tick each kind of message was last sent, by key. */
  last: Map<string, number>;
  /** Tick of the last message of any kind. */
  any: number;
  /** Where enemies have been reported lately, so that five teams don't all report the same ones. */
  contacts: { x: number; z: number; tick: number; n: number }[];
}

/**
 * Radio traffic. Leaders speak up about things that really happen, as `radio` events; this class
 * decides whether there's room on the net for it, not how it's worded. The UI plays only the
 * player's own side.
 */
export class Radio {
  readonly nets = new Map<number, Net>();

  constructor(private readonly sim: Sim) {}

  /** A word nobody on this side is using. */
  callsignFor(owner: number, teams: Map<number, Team>): string {
    const used = new Set<string>();
    for (const t of teams.values()) if (t.owner === owner) used.add(t.name);
    for (let lap = 1; ; lap++) {
      for (const w of CALLSIGNS) {
        const name = lap === 1 ? w : `${w} ${lap}`;
        if (!used.has(name)) return name;
      }
    }
  }

  private net(owner: number): Net {
    let n = this.nets.get(owner);
    if (!n) {
      n = { last: new Map(), any: -1e6, contacts: [] };
      this.nets.set(owner, n);
    }
    return n;
  }

  /**
   * Room for a message from this team? Each kind has its own cooldown in seconds (per `key`), and
   * between messages there's a gap that urgent traffic mostly ignores.
   */
  private open(t: Team, key: string, cooldown: number, prio: number): boolean {
    if (this.sim.tactics.speaker(t) < 0) return false;
    const n = this.net(t.owner);
    const tick = this.sim.tick;
    if (tick - (n.last.get(key) ?? -1e6) < cooldown * TICK_RATE) return false;
    // A breach happens once and can't wait for its turn.
    const gap = key === 'breach' ? 0 : prio === Prio.High ? 0.8 : prio === Prio.Normal ? 2.5 : 5;
    if (tick - n.any < gap * TICK_RATE) return false;
    n.last.set(key, tick);
    n.any = tick;
    return true;
  }

  private send(t: Team, key: RadioKey, prio: number, data: RadioData = {}, about: { x?: number; z?: number; target?: number; structure?: number } = {}): void {
    const u = this.sim.units;
    const unit = this.sim.tactics.speaker(t);
    const { x = u.x[unit], z = u.z[unit], target = -1, structure = -1 } = about;
    const tick = this.sim.tick;
    this.sim.emit({ type: 'radio', key, owner: t.owner, unit, team: t.id, call: t.name, prio, x, z, tick, target, structure, variant: tick + t.id, data });
  }

  // ------------------------------------------------------------------ what gets said

  /** Acknowledge an order and say how it'll be done: `first` moves off, `second` covers, `teams` in all. */
  ack(t: Team, order: OrderKind, first: string, second: string, run: boolean, bounding: boolean, teams: number): void {
    // Always answer the player, but not to every click of a flurry.
    if (!this.open(t, 'ack', 2, Prio.High)) return;
    const pair = second !== '' && first !== second;
    const plan = run ? 'run' : !bounding ? 'walk' : pair || teams > 2 ? 'teams' : t.members.length > 1 ? 'halves' : 'alone';
    const u = this.sim.units;
    const i = this.sim.tactics.speaker(t);
    this.send(t, 'ack', Prio.Normal, { order, plan, first, second, teams }, { target: u.target[i], structure: u.targetStruct[i] });
  }

  holding(t: Team, on: boolean): void {
    if (this.open(t, 'ack', 2, Prio.High)) this.send(t, on ? 'hold' : 'free', Prio.Normal);
  }

  /** Report the enemies in view. Returns how many are now known to everybody (0 = couldn't get through). */
  contact(t: Team): number {
    const n = this.net(t.owner);
    const tick = this.sim.tick;
    n.contacts = n.contacts.filter((c) => tick - c.tick < 20 * TICK_RATE);
    const known = n.contacts.find((c) => Math.hypot(c.x - t.ex, c.z - t.ez) < 14 && t.foes < c.n * 2.5 + 3);
    if (known) return known.n;
    if (!this.open(t, 'contact', 3, Prio.High)) return 0;
    n.contacts.push({ x: t.ex, z: t.ez, tick, n: t.foes });
    const u = this.sim.units;
    const dir = bearing(t.ex - u.x[t.leader], t.ez - u.z[t.leader]);
    this.send(t, 'contact', Prio.High, { dir, foot: t.foes - t.armor, armor: t.armor }, { x: t.ex, z: t.ez, target: t.foe });
    return t.foes;
  }

  /** `i`: the one being shot at. */
  takingFire(t: Team, i: number): void {
    const u = this.sim.units;
    const { fireX, fireZ } = this.sim.tactics;
    if (this.open(t, 'fire', 15, Prio.High)) this.send(t, 'takingFire', Prio.High, { dir: bearing(fireX[i] - u.x[i], fireZ[i] - u.z[i]) });
  }

  /** In a fight: ask for whatever is missing. */
  needs(t: Team): void {
    const u = this.sim.units;
    const antiTank = t.members.some((i) => UNIT_TYPES[u.kind[i]].ap);
    if (t.armor > 0 && !antiTank && t.near < 20) {
      const v = t.vehicle;
      if (this.open(t, 'armor', 25, Prio.High)) this.send(t, 'needAntiTank', Prio.High, {}, { x: u.x[v], z: u.z[v], target: v });
      return;
    }
    if (t.foeStr > t.ownStr * 1.8 && t.foes > 3) {
      if (this.open(t, 'outnumbered', 30, Prio.High)) this.send(t, 'needPeople', Prio.High);
      return;
    }
    if (t.high >= 2 && t.high * 2 >= t.foes) {
      if (this.open(t, 'mortar', 45, Prio.Normal)) this.send(t, 'needMortar', Prio.Normal, {}, { x: t.ex, z: t.ez, target: t.foe });
      return;
    }
    let hp = 0;
    for (const i of t.members) hp += u.hp[i] / UNIT_TYPES[u.kind[i]].hp / t.members.length;
    if (hp < 0.45 && this.open(t, 'hurt', 35, Prio.Normal)) this.send(t, 'needRelief', Prio.Normal);
  }

  losses(t: Team): void {
    if (t.size < 3 || t.members.length * 2 > t.size) return;
    if (this.open(t, 'low', 12, Prio.Normal)) this.send(t, 'losses', Prio.Normal, { left: t.members.length });
  }

  heavyLosses(t: Team, left: number, most: boolean): boolean {
    if (!this.open(t, 'heavy', 10, Prio.High)) return false;
    this.send(t, 'heavyLosses', Prio.High, { left, most });
    return true;
  }

  /** `teams`: how many are in on this. With many, one new team leader is no longer big news. */
  leaderDown(t: Team, fallen: number, chief: boolean, teams: number): void {
    const prio = chief || teams < 3 ? Prio.High : Prio.Normal;
    if (this.open(t, chief ? 'chief' : 'lead', chief ? 4 : teams < 3 ? 3 : 12, prio)) this.send(t, 'leaderDown', prio, { fallen, chief });
  }

  /** The team with overall command is gone. */
  newChief(old: Team, next: Team): void {
    if (this.open(next, 'chief', 4, Prio.High)) this.send(next, 'newChief', Prio.High, { from: old.name });
  }

  arrived(team: Team, s: Squad): void {
    // A larger group reports once, by whoever is in charge, when the last of it is there.
    const tactics = this.sim.tactics;
    const p = tactics.platoonOf(team);
    if (p?.teams.some((id) => (tactics.squads.get(tactics.teams.get(id)?.squad ?? 0)?.going ?? 0) > 0)) return;
    const t = (p && tactics.teams.get(p.chief)) || team;
    if (s.kind === 'back') {
      if (this.open(t, `set${t.id}`, 8, Prio.Normal)) this.send(t, 'fellBack', Prio.Normal);
      return;
    }
    if (this.open(t, 'arrived', 10, Prio.Low)) this.send(t, 'arrived', Prio.Low);
  }

  clear(t: Team): void {
    if (this.open(t, 'clear', 20, Prio.Low)) this.send(t, 'clear', Prio.Low);
  }

  /** `movers`: callsign of the team going round ('' = half of this one). */
  flank(t: Team, movers: string, side: 'left' | 'right', dir: string): void {
    if (this.open(t, 'flank', 12, Prio.Normal)) this.send(t, 'flank', Prio.Normal, { first: movers, side, dir }, { x: t.ex, z: t.ez, target: t.foe });
  }

  fallingBack(t: Team): void {
    if (this.open(t, 'back', 10, Prio.High)) this.send(t, 'fallBack', Prio.High);
  }

  reloading(t: Team): void {
    if (this.open(t, 'reload', 30, Prio.Low)) this.send(t, 'reload', Prio.Low);
  }

  /** A wall or gate came down: whoever is closest reports it, on both sides. */
  breach(s: Structure): void {
    const def = STRUCTURE_DEFS[s.kind];
    if (s.kind !== 'gate' && !(def.armored && def.deckH !== undefined)) return;
    const x = s.tx + s.w / 2;
    const z = s.tz + s.h / 2;
    const u = this.sim.units;
    const near = new Map<number, Team>();
    const dist = new Map<number, number>();
    for (const t of this.sim.tactics.teams.values()) {
      const d = Math.hypot(u.x[t.leader] - x, u.z[t.leader] - z);
      if (d < 26 && d < (dist.get(t.owner) ?? Infinity)) {
        near.set(t.owner, t);
        dist.set(t.owner, d);
      }
    }
    const what = s.kind === 'gate' ? 'gate' : 'wall';
    const hq = this.sim.economy.hqOf(s.owner);
    const dir = hq ? bearing(x - (hq.tx + hq.w / 2), z - (hq.tz + hq.h / 2)) : '';
    for (const [owner, t] of near) {
      if (this.open(t, 'breach', 15, Prio.High)) this.send(t, 'breach', Prio.High, { what, dir, own: owner === s.owner }, { x, z, structure: s.id });
    }
  }
}
