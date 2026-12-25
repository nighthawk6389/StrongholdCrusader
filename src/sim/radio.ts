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

/** Rough strength, the way you'd say it with your head down. */
export function strength(foot: number, armor: number): string {
  const n =
    foot === 0 ? '' : foot === 1 ? 'one' : foot === 2 ? 'two' : foot < 5 ? 'three or four' : foot < 8 ? 'six or so' : foot < 13 ? 'ten or so' : foot < 21 ? 'more than a dozen' : 'twenty plus';
  if (!armor) return n;
  const v = armor === 1 ? 'armour' : `${armor} vehicles`;
  return n ? `${n} with ${v}` : v;
}

interface Net {
  /** Tick each kind of message was last sent, by key. */
  last: Map<string, number>;
  /** Tick of the last message of any kind. */
  any: number;
  /** Where enemies have been reported lately, so that five teams don't all report the same ones. */
  contacts: { x: number; z: number; tick: number }[];
}

/**
 * Radio traffic. Leaders speak up about things that really happen, as `radio` events; this class
 * decides whether there's room on the net for it. The UI plays only the player's own side.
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
   * Room for a message? Each kind has its own cooldown in seconds (per `key`), and between messages
   * there's a gap that urgent traffic mostly ignores.
   */
  private open(owner: number, key: string, cooldown: number, prio: number): boolean {
    const n = this.net(owner);
    const tick = this.sim.tick;
    if (tick - (n.last.get(key) ?? -1e6) < cooldown * TICK_RATE) return false;
    const gap = prio === Prio.High ? 0.8 : prio === Prio.Normal ? 2.5 : 5;
    if (tick - n.any < gap * TICK_RATE) return false;
    n.last.set(key, tick);
    n.any = tick;
    return true;
  }

  private send(t: Team, prio: number, text: string, x?: number, z?: number): void {
    const u = this.sim.units;
    this.sim.emit({ type: 'radio', owner: t.owner, unit: t.leader, call: t.name, text, prio, x: x ?? u.x[t.leader], z: z ?? u.z[t.leader] });
  }

  private pick(t: Team, options: string[]): string {
    return options[(this.sim.tick + t.id) % options.length];
  }

  // ------------------------------------------------------------------ what gets said

  /** Acknowledge an order and say how it'll be done. `first` moves off, `second` covers. */
  ack(t: Team, kind: OrderKind, first: string, second: string, run: boolean, bounding: boolean, all: number): void {
    // Always answer the player, but not to every click of a flurry.
    if (!this.open(t.owner, 'ack', 2, Prio.High)) return;
    const pair = second !== '' && first !== second;
    let text: string;
    if (kind === 'follow') text = this.pick(t, ['On you.', 'Right behind you.']);
    else if (kind === 'attack') text = this.pick(t, ['Going after them.', 'Target seen. Moving on it.']);
    else if (kind === 'structure') text = this.pick(t, ['On our way to that building.', 'Building marked. Moving on it.']);
    else if (kind === 'patrol') text = this.pick(t, ['Taking the patrol.', 'Walking the route.']);
    else if (kind === 'assault') text = this.pick(t, ['Going for their headquarters.', 'All in. Headquarters is the goal.']);
    else if (run) text = this.pick(t, ['Running, no stops.', 'At the double.', 'Straight there, no cover.']);
    else {
      const verb = kind === 'attackMove' ? 'advancing' : 'moving';
      if (!bounding) text = this.pick(t, kind === 'attackMove' ? ['Copy. Advancing.', 'Pushing out.'] : ['Copy. Moving out.', 'On our way.', 'Understood, moving.']);
      else if (all > 2) text = `All ${all} teams ${verb}. ${first} leads, ${second || 'the rest'} covering.`;
      else if (pair) text = `${first} ${verb}, ${second} covering.`;
      else if (t.members.length > 1) text = this.pick(t, [`Half ${verb}, half covering.`, 'Leapfrogging up in pairs.']);
      else text = this.pick(t, ['Going cover to cover.', 'Alone, so I’m taking it cover to cover.']);
    }
    this.send(t, Prio.Normal, text);
  }

  holding(t: Team, on: boolean): void {
    if (!this.open(t.owner, 'ack', 2, Prio.High)) return;
    this.send(t, Prio.Normal, on ? 'Holding here. Nobody leaves their spot.' : 'Free to move again.');
  }

  contact(t: Team): void {
    if (t.foes === 0) return;
    const n = this.net(t.owner);
    const tick = this.sim.tick;
    n.contacts = n.contacts.filter((c) => tick - c.tick < 20 * TICK_RATE);
    if (n.contacts.some((c) => Math.hypot(c.x - t.ex, c.z - t.ez) < 14)) return;
    if (!this.open(t.owner, `contact${t.id}`, 20, Prio.High)) return;
    n.contacts.push({ x: t.ex, z: t.ez, tick });
    const u = this.sim.units;
    const dir = bearing(t.ex - u.x[t.leader], t.ez - u.z[t.leader]);
    this.send(t, Prio.High, `Contact, ${dir}, ${strength(t.foes - t.armor, t.armor)}.`, t.ex, t.ez);
  }

  /** In a fight: ask for whatever is missing. */
  needs(t: Team): void {
    const u = this.sim.units;
    const antiTank = t.members.some((i) => UNIT_TYPES[u.kind[i]].ap);
    if (t.armor > 0 && !antiTank && t.near < 20) {
      if (this.open(t.owner, 'armor', 25, Prio.High)) this.send(t, Prio.High, this.pick(t, ['Armour on us and nothing to stop it. Need anti-tank here.', 'Need anti-tank up here, now.']), t.ex, t.ez);
      return;
    }
    if (t.foeStr > t.ownStr * 1.8 && t.foes > 3) {
      if (this.open(t.owner, 'outnumbered', 30, Prio.High)) this.send(t, Prio.High, this.pick(t, ['Too many for us. Send reinforcements.', 'We’re outnumbered. Need more people here.']));
      return;
    }
    if (t.high >= 2 && t.high * 2 >= t.foes) {
      if (this.open(t.owner, 'mortar', 45, Prio.Normal)) this.send(t, Prio.Normal, 'They’re up on the walls. Need mortars or armour on them.', t.ex, t.ez);
      return;
    }
    let hp = 0;
    for (const i of t.members) hp += u.hp[i] / UNIT_TYPES[u.kind[i]].hp / t.members.length;
    if (hp < 0.45 && this.open(t.owner, 'hurt', 35, Prio.Normal)) this.send(t, Prio.Normal, 'Everyone’s hit. We won’t last here without relief.');
  }

  losses(t: Team): void {
    if (t.size < 3 || t.members.length * 2 > t.size) return;
    if (!this.open(t.owner, `low${t.id}`, 30, Prio.Normal)) return;
    this.send(t, Prio.Normal, t.members.length === 1 ? 'I’m the last one standing here.' : `Down to ${t.members.length === 2 ? 'two' : 'three'}. Need people.`);
  }

  leaderDown(t: Team, chief: boolean): void {
    if (!this.open(t.owner, `lead${t.id}`, 4, Prio.High)) return;
    this.send(t, Prio.High, chief ? 'Leader’s down. I have command of the group.' : this.pick(t, ['Leader’s down. I have the team.', 'We lost our leader. Taking over.']));
  }

  /** The team with overall command is gone. */
  newChief(old: Team, next: Team): void {
    if (this.open(next.owner, 'chief', 4, Prio.High)) this.send(next, Prio.High, `${old.name} is gone. ${next.name} has command.`);
  }

  arrived(team: Team, s: Squad): void {
    // A larger group reports once, by whoever is in charge, when the last of it is there.
    const tactics = this.sim.tactics;
    const p = tactics.platoonOf(team);
    if (p?.teams.some((id) => (tactics.squads.get(tactics.teams.get(id)?.squad ?? 0)?.going ?? 0) > 0)) return;
    const t = (p && tactics.teams.get(p.chief)) || team;
    if (s.kind === 'back') {
      if (this.open(t.owner, `set${t.id}`, 8, Prio.Normal)) this.send(t, Prio.Normal, 'Back in cover. Holding here.');
      return;
    }
    if (this.open(t.owner, 'arrived', 10, Prio.Low)) this.send(t, Prio.Low, this.pick(t, ['In position.', 'Set.', 'We’re here. Watching our front.']));
  }

  clear(t: Team): void {
    if (this.open(t.owner, 'clear', 20, Prio.Low)) this.send(t, Prio.Low, this.pick(t, ['Clear.', 'Nothing left moving.', 'Quiet again here.']));
  }

  flank(t: Team, team: string, side: string, dir: string): void {
    if (!this.open(t.owner, 'flank', 12, Prio.Normal)) return;
    this.send(t, Prio.Normal, team ? `${team}, go ${side}. We’ll keep their heads down.` : `Two of us going ${side}, ${dir} side. Rest, keep firing.`, t.ex, t.ez);
  }

  fallingBack(t: Team): void {
    if (this.open(t.owner, 'back', 10, Prio.High)) this.send(t, Prio.High, this.pick(t, ['Can’t hold this. Pulling back in bounds.', 'Falling back, one half at a time. Cover us.']));
  }

  reloading(t: Team): void {
    if (this.open(t.owner, 'reload', 30, Prio.Low)) this.send(t, Prio.Low, this.pick(t, ['Gun’s reloading, cover it.', 'Changing belts.']));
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
    for (const [owner, t] of near) {
      if (!this.open(owner, 'breach', 15, Prio.High)) continue;
      const hq = this.sim.economy.hqOf(s.owner);
      const side = hq ? bearing(x - (hq.tx + hq.w / 2), z - (hq.tz + hq.h / 2)) : '';
      const where = side ? `${side} ${what}` : what;
      this.send(t, Prio.High, owner === s.owner ? `They’re through the ${where}!` : `Breach! The ${where} is open.`, x, z);
    }
  }
}
