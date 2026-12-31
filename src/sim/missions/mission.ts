import type { Difficulty } from '../ai';
import type { Castle } from '../castle';
import { TICK_SEC } from '../clock';
import type { Controller, Sim, SimEvent } from '../sim';
import { serves, type Veteran } from '../service';
import { manPosts } from '../stations';
import type { Post } from '../awareness';
import { STRUCTURE_DEFS, type StructureKind } from '../structures';
import { UNIT_TYPES, UnitKind } from '../unitTypes';
import type { Column } from './besiege';
import { blackout } from './blackout';
import { outfitFor, type CampaignOrders, type EdgeKey, type KitKey, type Night } from './orders';
import { centre, ENEMY, PLAYER, RADIO, type MissionInfo, type MissionKey, type MissionScript, type Point, type Spot } from './common';
import { convoy } from './convoy';
import { eve, fort } from './fort';
import { founding } from './founding';
import { SPOTS } from './fortGround';
import { hold } from './hold';
import { homecoming } from './homecoming';
import { longshot } from './longshot';
import { market } from './market';
import { quarter } from './quarter';
import { relief } from './relief';
import type { Cell, Shadows } from './shadows';
import { storm } from './storm';
import { turncoat } from './turncoat';
import { vigil } from './vigil';

/** In the order they are offered. */
export const SCRIPTS: Record<MissionKey, MissionScript> = { blackout, relief, homecoming, storm, convoy, longshot, quarter, market, turncoat, founding, eve, fort, hold, vigil };

/** How the player should be looking at the battle when a stage begins. */
export type MissionViewKind = 'foot' | 'drone' | 'command';

const NOWHERE: readonly Point[] = [];

export type BonusState = 'open' | 'won' | 'lost';

/** How much the other side knows. */
export type Mood = 'quiet' | 'uneasy' | 'spotted' | 'runner' | 'alarm';

/** What the HUD shows. */
export interface MissionStatus {
  stage: number;
  stages: number;
  title: string;
  text: string;
  /** Seconds left on the stage's clock (null = none). */
  timer: number | null;
  /** The stage can be started early. */
  skippable: boolean;
  /** Something to be done once, whenever you like: what the button says. */
  action: string | null;
  /** The button comes before a call for help. */
  urgent: boolean;
  /** There is a base to run, or only traps to lay (null: it's troops only). */
  builds: 'base' | 'traps' | null;
  /** 0..1: how close somebody is to making you out, and what they know already (null = not sneaking). */
  exposure: number | null;
  mood: Mood;
  /** It's on another map every time. */
  anew: boolean;
  /** Something worth timing: the wind, the guns. `good`: now is the moment. */
  note: { text: string; good: boolean } | null;
  marker: Point | null;
  /** Other places that would do (somewhere to shoot from). */
  places: Point[];
  /** Where people have to be right now. */
  spots: readonly Spot[];
  bonus: { text: string; state: BonusState }[];
}

/**
 * Missions: short, scripted battles that need both ways of playing. Part of each is done on foot (or at the stick of a
 * drone, or behind a gun), part from above with an army. Everything here is ordinary simulation state, so a mission
 * saves, loads and replays like any other battle. What happens in each one is in its own file; this is what they share.
 */
export class Mission implements Controller {
  readonly owner = ENEMY;
  stage = -1;
  /** Tick the stage began. */
  since = 0;
  bonus: BonusState[] = ['open', 'open', 'open'];
  exposure = 0;
  mood: Mood = 'quiet';
  alarm = false;
  /** Your soldiers lost so far. */
  losses = 0;
  /** Named groups of units still alive. */
  groups: Record<string, number[]> = {};
  marker: Point | null = null;
  places: Point[] = [];
  spots: Spot[] = [];
  note: MissionStatus['note'] = null;
  timer: number | null = null;
  /** Something learnt on the way that belongs with the instructions. */
  clue = '';
  /** Structures the mission cares about, and named numbers it keeps. */
  goal: number[] = [];
  sites: Point[] = [];
  vars: Record<string, number> = {};
  ready = false;
  /** Campaign: named soldiers still waiting for their place, those who may turn up as prisoners, and who has set out. */
  waiting: Veteran[] = [];
  missing: Veteran[] = [];
  sent: number[] = [];
  private readonly others: number[];
  readonly kit: KitKey[];
  readonly edge: EdgeKey[];
  readonly campaign: boolean;
  /** How the night before went. */
  readonly night: Night | null;
  /** Fought by the rules of any battle (things get mended, alarms carry so far), and it happens to be part of a story. */
  readonly battle: boolean;
  /** The castle as you left it on an earlier day. */
  readonly castle: Castle | null;
  /** Where the two of them spent the evening before the night in the fort. */
  readonly spot: number;
  /** Attacks under way, and where earlier ones were beaten back (of: 0 the HQ, 1 the fort). */
  columns: Column[] = [];
  /** House to House: their pairs, and what they all know. */
  teams: Cell[] = [];
  shadows: Shadows | null = null;
  beaten: { angle: number; at: number; of: number }[] = [];

  constructor(
    readonly key: MissionKey,
    readonly difficulty: Difficulty,
    readonly base: Point,
    readonly foe: Point,
    orders?: CampaignOrders,
  ) {
    this.campaign = !!orders;
    this.waiting = (orders?.men ?? []).filter((v) => serves(v.kind)).map((v) => ({ ...v }));
    this.missing = (orders?.missing ?? []).filter((v) => serves(v.kind)).map((v) => ({ ...v }));
    this.others = [...(orders?.others ?? [])];
    this.kit = [...(orders?.kit ?? [])];
    this.edge = [...(orders?.edge ?? [])];
    this.night = orders?.night ? { ...orders.night } : null;
    this.battle = !!SCRIPTS[key].battle || !!SCRIPTS[key].siege;
    this.castle = orders?.castle ?? null;
    this.spot = SPOTS[orders?.spot ?? 0] ? (orders?.spot ?? 0) : 0;
  }

  /** Won on an earlier day of the campaign. */
  has(edge: EdgeKey): boolean {
    return this.edge.includes(edge);
  }

  private get script(): MissionScript {
    return SCRIPTS[this.key];
  }

  get hides(): readonly Point[] {
    return this.script.hides ?? NOWHERE;
  }

  /** Out of everybody's sight, because the mission says so. */
  unseen(sim: Sim, i: number): boolean {
    return sim.units.owner[i] === PLAYER && !!this.script.unseen?.(this, sim, i);
  }

  pace(sim: Sim, i: number): number {
    return this.script.pace?.(this, sim, i) ?? 1;
  }

  get info(): MissionInfo {
    return this.script.info;
  }

  group(name: string): readonly number[] {
    return this.groups[name] ?? [];
  }

  /** With their duty roster in hand: when they change shifts. */
  private shiftNote(sim: Sim): MissionStatus['note'] {
    const left = this.has('schedule') && !this.alarm ? sim.habits.untilShift : null;
    if (left === null || (sim.tick - sim.habits.shiftSince) / 20 < 12) return left === null ? null : { text: 'They’re changing shifts', good: true };
    return { text: `They change shifts in ${Math.ceil(left)} s`, good: left < 6 };
  }

  /** Bonus goals won, as bits. */
  get stars(): number {
    return this.bonus.reduce((n, b, i) => n | (b === 'won' ? 1 << i : 0), 0);
  }

  seconds(sim: Sim): number {
    return (sim.tick - this.since) * TICK_SEC;
  }

  /** More or fewer of them, by difficulty. */
  many(n: number): number {
    return Math.max(1, Math.round(n * (this.difficulty === 'easy' ? 0.7 : this.difficulty === 'hard' ? 1.45 : 1.15)));
  }

  status(sim: Sim): MissionStatus {
    const k = Math.max(0, this.stage);
    const s = this.script.stages[k];
    const sneaking = this.script.sneaking?.[k] !== undefined;
    return {
      stage: k,
      stages: this.script.stages.length,
      title: s.title,
      text: this.clue ? `${this.clue} ${s.text}` : s.text,
      timer: this.timer,
      builds: this.script.builds === 'traps' && k > 0 ? null : (this.script.builds ?? null),
      skippable: this.timer !== null && this.timer > 1 && !this.ready && !!this.script.builds && !this.script.act && k === 0,
      action: this.stage >= 0 ? (this.script.action?.(this, sim) ?? null) : null,
      urgent: this.stage >= 0 && !!this.script.urgent?.(this),
      exposure: sneaking ? (this.alarm ? 1 : Math.min(1, this.exposure)) : null,
      mood: this.alarm ? 'alarm' : this.mood,
      note: this.note ?? this.shiftNote(sim),
      marker: this.marker,
      places: this.places,
      spots: this.stage < 0 ? [] : this.spots,
      bonus: this.info.bonus.map((text, i) => ({ text, state: this.bonus[i] })),
      anew: !!this.script.anew,
    };
  }

  /** What a marker stands for: as the stage puts it, or the building it is on. */
  nameOf(sim: Sim, at: Point): string {
    const { mark } = this.script.stages[Math.max(0, this.stage)];
    if (mark) return mark;
    const s = sim.structures.find((b) => Math.hypot(centre(b).x - at.x, centre(b).z - at.z) < 0.8);
    return s ? STRUCTURE_DEFS[s.kind].name : '';
  }

  /** What each stage asks for, in order (for the briefing). */
  get plan(): { title: string; text: string }[] {
    return this.script.stages.map((s) => ({ title: s.title, text: s.text }));
  }

  /** The button on the card: don't wait for the clock, or do what it says. */
  act(sim: Sim): void {
    if (this.script.act) this.script.act(this, sim);
    else if (this.script.builds && this.stage === 0) this.ready = true;
  }

  // ------------------------------------------------------------------ running

  update(sim: Sim): void {
    if (sim.result) return;
    const u = sim.units;
    for (const k of Object.keys(this.groups)) this.groups[k] = this.groups[k].filter((i) => u.alive[i] === 1);
    if (!this.battle) this.watch(sim);
    this.script.update(this, sim);
  }

  observe(sim: Sim, events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'death' && e.owner === PLAYER && (serves(e.kind) || UNIT_TYPES[e.kind].vehicle)) this.losses++;
      if (e.type === 'death' && e.owner === ENEMY) this.vars.kills = (this.vars.kills ?? 0) + 1;
      if (e.type === 'structureDestroyed' && e.owner === PLAYER) this.script.lost?.(this, sim, { kind: e.kind, tx: e.x, tz: e.z });
      if (e.type === 'structureDestroyed' && e.owner === PLAYER && this.key === 'relief' && !this.expendable(e.kind)) this.settle(1, false);
    }
    void sim;
  }

  private expendable(kind: StructureKind): boolean {
    return !!STRUCTURE_DEFS[kind].trap || kind === 'wall' || kind === 'gate' || kind === 'stairs';
  }

  settle(i: number, won: boolean): void {
    if (this.bonus[i] === 'open') this.bonus[i] = won ? 'won' : 'lost';
  }

  begin(sim: Sim, stage: number, view: MissionViewKind, units: readonly number[], at: Point, groups: (readonly number[])[] = []): void {
    this.stage = stage;
    this.since = sim.tick;
    this.spots = [];
    this.exposure = 0;
    this.timer = null;
    this.note = null;
    this.clue = '';
    if (stage > 0 && this.kit.includes('dressings')) {
      const u = sim.units;
      for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && serves(u.kind[i])) u.hp[i] = Math.max(u.hp[i], 0.8 * UNIT_TYPES[u.kind[i]].hp);
    }
    sim.emit({ type: 'mission', stage, view, units: [...units], groups: groups.map((g) => [...g]), x: at.x, z: at.z });
  }

  say(sim: Sim, text: string): void {
    sim.emit({ type: 'taunt', owner: PLAYER, name: RADIO, text });
  }

  /** How close anyone is to noticing those who are supposed to go unnoticed, and what they do when they have. */
  private watch(sim: Sim): void {
    const { devices, vision, awareness } = sim;
    if (!this.alarm && devices.raised.has(ENEMY)) {
      this.alarm = true;
      this.say(sim, 'They have raised the alarm. Move fast.');
    }
    const name = this.script.sneaking?.[Math.max(0, this.stage)];
    if (name === undefined) return;
    let n = 0;
    for (const i of this.group(name)) n = Math.max(n, vision.suspicion(i));
    // It takes a moment to settle again.
    this.exposure = n >= this.exposure ? n : Math.max(n, this.exposure - TICK_SEC / 3);
    const u = sim.units;
    let hot = false;
    for (let i = 0; i < u.count && !hot; i++) hot = u.alive[i] === 1 && u.owner[i] === ENEMY && awareness.level[i] === 2;
    const was = this.mood;
    this.mood = devices.runner(ENEMY) >= 0 ? 'runner' : hot || n >= 1 ? 'spotted' : n > 0.05 ? 'uneasy' : 'quiet';
    if (this.mood === 'runner' && was !== 'runner' && !this.vars.warned) {
      this.vars.warned = 1;
      this.say(sim, 'One of them is running for the alarm box. Stop them.');
    }
  }

  sendAt(sim: Sim, group: string, x: number, z: number): void {
    const ids = this.group(group).filter((i) => sim.units.layer[i] === 0);
    if (ids.length) sim.enqueue({ type: 'attackMove', owner: sim.units.owner[ids[0]], ids, x, z });
  }

  /** Spawn a loose block of troops around a point, onto free ground. */
  muster(sim: Sim, group: string, owner: number, at: Point, heading: number, kinds: [number, number][]): number[] {
    const map = sim.map;
    const ids: number[] = [];
    let k = 0;
    for (const [kind, n] of kinds) {
      for (let j = 0; j < n; j++, k++) {
        const r = (UNIT_TYPES[kind].vehicle ? 1.6 : 0.95) * Math.sqrt(k);
        const t = map.nearestOnLayer(Math.floor(at.x + Math.cos(k * 2.399) * r), Math.floor(at.z + Math.sin(k * 2.399) * r), 0, owner, 8);
        if (t < 0) continue;
        const id = sim.spawnUnit(kind, owner, (t % map.width) + 0.5, Math.floor(t / map.width) + 0.5, heading);
        if (id < 0) continue;
        ids.push(id);
        if (owner === PLAYER) this.enlist(sim, id, group);
      }
    }
    this.groups[group] = [...(this.groups[group] ?? []), ...ids];
    return ids;
  }

  /** One of the named squad takes this place, if there's one of that kind left. (The camp guard isn't going anywhere.) */
  private enlist(sim: Sim, i: number, group: string): void {
    if (!this.campaign || group === 'camp') return;
    const u = sim.units;
    const from = group === 'prisoners' ? this.missing : this.waiting;
    const k = from.findIndex((v) => v.kind === u.kind[i]);
    if (k >= 0) {
      const [v] = from.splice(k, 1);
      sim.service.enlist(i, v);
      this.sent.push(v.who);
    }
    if (this.kit.includes('charges') && (u.kind[i] === UnitKind.Operator || u.kind[i] === UnitKind.Engineer)) u.charges[i]++;
  }

  /** The same, each at their own post. */
  station(sim: Sim, group: string, owner: number, kinds: [number, number][], posts: Post[]): number[] {
    const at = posts[0] ?? this.foe;
    const ids = this.muster(sim, group, owner, at, 0, kinds);
    manPosts(sim, ids, posts);
    return ids;
  }

  /** A pair walking back and forth between two places. (One man, once they've run short.) */
  patrol(sim: Sim, group: string, kind: number, a: Point, b: Point, n = 2): number[] {
    if (this.has('shortages')) n = 1;
    const ids = this.muster(sim, group, ENEMY, a, Math.atan2(b.x - a.x, b.z - a.z), [[kind, n]]);
    const u = sim.units;
    ids.forEach((i) => sim.awareness.post(i, { x: u.x[i], z: u.z[i], layer: 0, face: u.heading[i], scan: 0.5, beat: { x: b.x + (u.x[i] - a.x), z: b.z + (u.z[i] - a.z) } }));
    return ids;
  }

  /** Somebody new, who may have been given the number of one who fell a moment ago: they're nobody's yet. */
  onSpawn(i: number): void {
    const drop = (ids: number[]): number[] => (ids.includes(i) ? ids.filter((j) => j !== i) : ids);
    for (const k of Object.keys(this.groups)) this.groups[k] = drop(this.groups[k]);
    for (const c of this.columns) [c.ids, c.inside, c.guns] = [drop(c.ids), drop(c.inside), drop(c.guns)];
  }

  /** Off the map, without anybody getting hurt. */
  vanish(sim: Sim, i: number): void {
    for (const k of Object.keys(this.groups)) this.groups[k] = this.groups[k].filter((j) => j !== i);
    sim.economy.onUnitRemoved(i);
    sim.units.kill(i);
    sim.tactics.onDeath(i);
  }

  /** Soldiers of yours still able to fight. */
  anyone(sim: Sim): boolean {
    const u = sim.units;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && UNIT_TYPES[u.kind[i]].armed) return true;
    return false;
  }

  /** Who of these has got to a place, and whether that's enough. (Put it in `spots` and the player sees the same.) */
  check(sim: Sim, at: Point, r: number, who: readonly number[], need: number, label: string, hint?: string): Spot {
    const u = sim.units;
    const inside = who.filter((i) => !sim.devices.hidden(i) && Math.hypot(u.x[i] - at.x, u.z[i] - at.z) < r);
    return { x: at.x, z: at.z, r, label, inside, need, done: need > 0 && inside.length >= need, ...(hint ? { hint } : {}) };
  }

  count(sim: Sim, owner: number, at: Point, d: number): number {
    const u = sim.units;
    let n = 0;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === owner && UNIT_TYPES[u.kind[i]].armed && Math.hypot(u.x[i] - at.x, u.z[i] - at.z) < d) n++;
    return n;
  }

  setUp(sim: Sim): void {
    if (this.campaign) {
      sim.outfit = outfitFor(PLAYER, this.kit);
      sim.service.taken = [...[...this.waiting, ...this.missing].map((v) => v.who), ...this.others];
    }
    this.script.setUp(this, sim);
    if (!this.battle) sim.habits.startShifts();
  }
}
