import type { Sim } from './sim';
import { UNIT_TYPES, UnitKind } from './unitTypes';

/**
 * Service records: every soldier has a name, and earns rank for the damage they do. Rank steadies their hands: a
 * little less spread, quicker reloads, quicker to shake off suppression. The same rules apply to every side.
 * The per-soldier numbers live in the UnitStore (`who`, `xp`, `kills`, `rank`, `battles`).
 */

export interface Rank {
  name: string;
  short: string;
  /** Experience needed: about one point per enemy soldier's worth of damage. */
  xp: number;
}

export const RANKS: readonly Rank[] = [
  { name: 'Private', short: 'Pvt', xp: 0 },
  { name: 'Corporal', short: 'Cpl', xp: 2 },
  { name: 'Sergeant', short: 'Sgt', xp: 5 },
  { name: 'Staff Sergeant', short: 'SSgt', xp: 10 },
  { name: 'Sergeant Major', short: 'SgtMaj', xp: 18 },
];

/**
 * Per rank: how much aim error, reload time and suppression shrink. They multiply each other, and soldiers fight
 * in teams, so small numbers go a long way: a whole team of Sergeants Major wins about 5 even fights in 6.
 */
const STEADY = 0.035;
const QUICK = 0.025;
const COOL = 0.065;

/** Experience for coming home from a won battle. */
export const SURVIVOR_XP = 1.5;
/** At most this many soldiers go on to the next battle together. */
export const VETERANS_MAX = 6;

const SURNAMES = (
  'Abara Achterberg Adeyemi Aguilar Ahlgren Aktas Almeida Amsel Andrade Arslan Baptiste Barros Bekele Bergstrom Bianchi ' +
  'Bondarenko Brannigan Castellan Chaudhry Cisse Coetzee Dagher Danso Delacroix Demir Dvorak Eide Elmasri Esposito Falk ' +
  'Farouk Ferreira Fonseca Gallagher Ganbold Haddad Halvorsen Hamadi Hartmann Hashimoto Herrera Hoang Ibarra Ilves ' +
  'Ivarsson Jansen Kahale Kaplan Kariuki Kaur Keita Kowalski Laurent Lindqvist Lombardi Machado Mahmoudi Mbeki Mensah ' +
  'Moreau Mwangi Nakano Novak Nyberg Obi Okafor Olsen Ortega Osei Pacheco Petrov Quispe Rahimi Rautio Reyes Rossi Saab ' +
  'Salazar Sandoval Sharma Soto Tamm Tanaka Toure Tran Ueda Varga Vasquez Vukovic Wachira Weiss Yamada Yilmaz Zeman ' +
  'Ziegler Zubair'
)
  .split(' ')
  // One commander already has this name.
  .filter((n) => n !== 'Varga');

const NAMES = SURNAMES.length * 26;

/** "T. Okafor" for a `who` number (0 = nobody). */
export function soldierName(who: number): string {
  if (who <= 0) return '';
  const k = (who - 1) % NAMES;
  return `${String.fromCharCode(65 + Math.floor(k / SURNAMES.length))}. ${SURNAMES[k % SURNAMES.length]}`;
}

/** `n` different names (as `who` numbers) that don't share a surname with each other or with `not`. */
export function drawNames(seed: number, n: number, not: readonly number[] = []): number[] {
  const used = new Set(not.map((w) => (w - 1) % SURNAMES.length));
  const out: number[] = [];
  for (let k = 0; out.length < n && k < 5000; k++) {
    const who = 1 + (hash(seed ^ 0x5bd1e995, k) % NAMES);
    const surname = (who - 1) % SURNAMES.length;
    if (used.has(surname)) continue;
    used.add(surname);
    out.push(who);
  }
  return out;
}

/** "Sgt T. Okafor". */
export function rankedName(who: number, rank: number): string {
  return who > 0 ? `${RANKS[rank].short} ${soldierName(who)}` : '';
}

export function rankFor(xp: number): number {
  let r = 0;
  while (r + 1 < RANKS.length && xp >= RANKS[r + 1].xp) r++;
  return r;
}

/** Foot soldiers have service records; the Commander, civilians, vehicles and drones don't. */
export function serves(kind: number): boolean {
  const t = UNIT_TYPES[kind];
  return !!t && t.armed && !t.vehicle && !t.fly && kind !== UnitKind.Commander;
}

/** What putting this one out of action is worth. */
function worth(kind: number): number {
  const t = UNIT_TYPES[kind];
  if (kind === UnitKind.Commander) return 4;
  if (t.vehicle) return 4;
  return t.armed ? 1 : 0;
}

/** A soldier's record outside a battle (carried between Commander's Trail stages). */
export interface Veteran {
  who: number;
  kind: number;
  xp: number;
  kills: number;
  battles: number;
}

export interface Fallen {
  who: number;
  kind: number;
  rank: number;
  kills: number;
  owner: number;
  tick: number;
}

/** Keep the roll of honour to a readable (and saveable) length. */
const FALLEN_MAX = 60;

function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> 0;
}

export class ServiceRecords {
  /** Ranked soldiers lost in this battle, oldest first. */
  readonly fallen: Fallen[] = [];
  /** Soldiers named so far (names don't use the battle's random numbers, so they never change how it goes). */
  private named = 0;
  /** Names spoken for: soldiers who belong to a campaign, whether they're here or not. */
  taken: number[] = [];

  constructor(
    private readonly sim: Sim,
    private readonly seed: number,
  ) {}

  update(): void {
    // Recruits, hired teams and waves arrive by different routes: name whoever has turned up.
    if (this.sim.tick % 10 !== 0) return;
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.who[i] === 0 && serves(u.kind[i])) u.who[i] = this.pickName(u.owner[i]);
  }

  private pickName(owner: number): number {
    const u = this.sim.units;
    let who = 0;
    for (let tries = 0; tries < 8; tries++) {
      who = 1 + (hash(this.seed, this.named++) % NAMES);
      const surname = (who - 1) % SURNAMES.length;
      let taken = this.taken.some((t) => (t - 1) % SURNAMES.length === surname);
      for (let j = 0; j < u.count && !taken; j++) {
        taken = u.alive[j] === 1 && u.owner[j] === owner && u.who[j] > 0 && (u.who[j] - 1) % SURNAMES.length === surname;
      }
      if (!taken) break;
    }
    return who;
  }

  /** `attacker` did `dmg` points of damage to `victim` (called before the health comes off). */
  credit(attacker: number, victim: number, dmg: number): void {
    const u = this.sim.units;
    if (attacker < 0 || !u.alive[attacker] || u.owner[attacker] === u.owner[victim] || !serves(u.kind[attacker])) return;
    const value = worth(u.kind[victim]);
    if (value === 0) return;
    const share = Math.min(dmg, u.hp[victim]) / UNIT_TYPES[u.kind[victim]].hp;
    if (dmg >= u.hp[victim]) u.kills[attacker]++;
    this.gain(attacker, value * Math.max(0, share));
  }

  gain(i: number, xp: number): void {
    const u = this.sim.units;
    u.xp[i] += xp;
    const rank = rankFor(u.xp[i]);
    if (rank <= u.rank[i]) return;
    u.rank[i] = rank;
    this.sim.emit({ type: 'promoted', unit: i, owner: u.owner[i], rank });
  }

  lost(i: number): void {
    const u = this.sim.units;
    if (u.rank[i] === 0 || u.who[i] === 0) return;
    this.fallen.push({ who: u.who[i], kind: u.kind[i], rank: u.rank[i], kills: u.kills[i], owner: u.owner[i], tick: this.sim.tick });
    if (this.fallen.length > FALLEN_MAX) this.fallen.shift();
  }

  /** Aim error multiplier. */
  steady(i: number): number {
    return 1 - STEADY * this.sim.units.rank[i];
  }

  /** Reload time multiplier. */
  quick(i: number): number {
    return 1 - QUICK * this.sim.units.rank[i];
  }

  /** How long being shot at rattles them, as a multiplier. */
  cool(i: number): number {
    return 1 - COOL * this.sim.units.rank[i];
  }

  /** Give a freshly spawned soldier the record of a veteran. */
  enlist(i: number, v: Veteran): void {
    const u = this.sim.units;
    u.who[i] = v.who;
    u.xp[i] = v.xp;
    u.kills[i] = v.kills;
    u.battles[i] = v.battles;
    u.rank[i] = rankFor(v.xp);
  }

  /** The best of `owner`'s surviving soldiers, most experienced first. */
  best(owner: number, max: number): number[] {
    const u = this.sim.units;
    const ids: number[] = [];
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === owner && u.who[i] > 0 && serves(u.kind[i])) ids.push(i);
    return ids.sort((a, b) => u.xp[b] - u.xp[a] || u.kills[b] - u.kills[a] || a - b).slice(0, max);
  }

  /** The soldiers who go on to the next battle after a win, with the experience of having survived this one. */
  veterans(owner: number, max = VETERANS_MAX): Veteran[] {
    const u = this.sim.units;
    return this.best(owner, max).map((i) => ({
      who: u.who[i],
      kind: u.kind[i],
      xp: Math.round((u.xp[i] + SURVIVOR_XP) * 100) / 100,
      kills: u.kills[i],
      battles: u.battles[i] + 1,
    }));
  }
}
