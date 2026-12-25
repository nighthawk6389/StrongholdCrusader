import type { Difficulty } from './ai';
import { ringBlueprint, type Side } from './blueprint';
import { TICK_RATE, TICK_SEC, phaseStartSec } from './clock';
import { generateDesertMap } from './map';
import { MAPS } from './maps';
import { serves } from './service';
import { Sim, type Controller, type SimEvent } from './sim';
import { Res, STRUCTURE_DEFS, type Structure, type StructureKind } from './structures';
import { UNIT_TYPES, UnitKind } from './unitTypes';

/**
 * Missions: short, scripted battles that need both ways of playing. Part of each is done on foot (or at the stick of a
 * drone, or behind a gun), part from above with an army. Everything here is ordinary simulation state, so a mission
 * saves, loads and replays like any other battle.
 */

export type MissionKey = 'blackout' | 'relief' | 'homecoming';

export interface MissionInfo {
  key: MissionKey;
  title: string;
  brief: string;
  /** Which views it uses, for the menu. */
  views: string;
  /** Extra goals: one star each. */
  bonus: [string, string, string];
  seed: number;
}

export const MISSIONS: Record<MissionKey, MissionInfo> = {
  blackout: {
    key: 'blackout',
    title: 'Blackout',
    brief: 'Slip over the wall as one operator, kill the power, then lead the assault through the dark.',
    views: 'On foot, then command',
    bonus: ['Cut the power before the alarm goes up', 'Both operators come home', 'Lose fewer than eight soldiers'],
    seed: 5150,
  },
  relief: {
    key: 'relief',
    title: 'Hold for Relief',
    brief: 'Dig in, man the gun yourself while three attacks break on your wall, then turn the relief column on their guns.',
    views: 'Command, gun tower, armor',
    bonus: ['Fire the gun tower yourself for 15 seconds', 'Lose no building but walls and traps', 'Silence both howitzers within three minutes'],
    seed: 6021,
  },
  homecoming: {
    key: 'homecoming',
    title: 'Homecoming',
    brief: 'Find a captured officer from the air, break them out on foot, and cover the way home from above.',
    views: 'Drone, on foot, command',
    bonus: ['Find the camp with the first drone', 'Reach the officer before the alarm goes up', 'Everyone comes home'],
    seed: 7340,
  },
};

export const MISSION_KEYS = Object.keys(MISSIONS) as MissionKey[];

export function isMissionKey(k: unknown): k is MissionKey {
  return typeof k === 'string' && k in MISSIONS;
}

const PLAYER = 1;
const ENEMY = 2;

/** How the player should be looking at the battle when a stage begins. */
export type MissionViewKind = 'foot' | 'drone' | 'command';

type BonusState = 'open' | 'won' | 'lost';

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
  /** There is a base to run (otherwise it's troops only). */
  builds: boolean;
  /** 0..1: how close the enemy is to raising the alarm (null = not sneaking). */
  exposure: number | null;
  marker: { x: number; z: number } | null;
  bonus: { text: string; state: BonusState }[];
}

interface Stage {
  title: string;
  text: string;
}

const STAGES: Record<MissionKey, Stage[]> = {
  blackout: [
    {
      title: 'Kill the power',
      text: 'Stay out of the light. Walk into the wall to climb it, get against the generator and plant a charge.',
    },
    {
      title: 'Take the fortress',
      text: 'The assault force is yours. Blow the wall where it is darkest, then destroy the HQ or kill their Commander.',
    },
  ],
  relief: [
    { title: 'Dig in', text: 'They come from the east. Build, lay mines, man the walls and put someone on the gun tower.' },
    { title: 'Hold the outpost', text: 'Keep the HQ standing. Select the gun tower and take control to fire it yourself.' },
    { title: 'Silence the guns', text: 'The relief column is here. Two howitzers are shelling you from the east: destroy them both.' },
  ],
  homecoming: [
    { title: 'Find the officer', text: 'Fly the drone over the three camps. They hold the officer in one of them.' },
    { title: 'Break them out', text: 'Deal with the guards around the hut and get to it. Quietly: the camp has a radio.' },
    { title: 'Get them home', text: 'Bring the officer back to the drone bay in the west. The team is group 1, the covering force is group 2.' },
  ],
};

/** Seconds to get ready in "Hold for Relief". */
const PREPARE_SEC = 90;
/** When each attack sets off, in seconds after the first. */
const ATTACKS = [0, 75, 160];

export class Mission implements Controller {
  readonly owner = ENEMY;
  stage = -1;
  /** Tick the stage began. */
  since = 0;
  private bonus: BonusState[] = ['open', 'open', 'open'];
  private exposure = 0;
  alarm = false;
  /** Your soldiers lost so far. */
  losses = 0;
  /** Named groups of units still alive. */
  private groups: Record<string, number[]> = {};
  private marker: { x: number; z: number } | null = null;
  /** Structures the mission cares about. */
  private goal: number[] = [];
  private sites: { x: number; z: number }[] = [];
  /** Which camp holds the officer. */
  private site = 0;
  private count = 0;
  private gunTicks = 0;
  private ready = false;

  constructor(
    readonly key: MissionKey,
    private readonly difficulty: Difficulty,
    private readonly base: { x: number; z: number },
    private readonly foe: { x: number; z: number },
  ) {}

  get info(): MissionInfo {
    return MISSIONS[this.key];
  }

  group(name: string): readonly number[] {
    return this.groups[name] ?? [];
  }

  /** Bonus goals won, as bits. */
  get stars(): number {
    return this.bonus.reduce((n, b, i) => n | (b === 'won' ? 1 << i : 0), 0);
  }

  private seconds(sim: Sim): number {
    return (sim.tick - this.since) * TICK_SEC;
  }

  /** More or fewer of them, by difficulty. */
  private many(n: number): number {
    return Math.max(1, Math.round(n * (this.difficulty === 'easy' ? 0.7 : this.difficulty === 'hard' ? 1.35 : 1)));
  }

  status(sim: Sim): MissionStatus {
    const k = Math.max(0, this.stage);
    const s = STAGES[this.key][k];
    let timer: number | null = null;
    if (this.key === 'relief' && k === 0) timer = Math.max(0, PREPARE_SEC - this.seconds(sim));
    const sneaking = (this.key === 'blackout' && k === 0) || (this.key === 'homecoming' && k === 1);
    return {
      stage: k,
      stages: STAGES[this.key].length,
      title: s.title,
      text: s.text,
      timer,
      builds: this.key === 'relief',
      skippable: timer !== null && timer > 1 && !this.ready,
      exposure: sneaking ? (this.alarm ? 1 : Math.min(0.99, this.exposure)) : null,
      marker: this.marker,
      bonus: this.info.bonus.map((text, i) => ({ text, state: this.bonus[i] })),
    };
  }

  /** What each stage asks for, in order (for the briefing). */
  get plan(): string[] {
    return STAGES[this.key].map((s) => s.title);
  }

  /** Don't wait for the clock. */
  skip(): void {
    if (this.key === 'relief' && this.stage === 0) this.ready = true;
  }

  // ------------------------------------------------------------------ running

  update(sim: Sim): void {
    if (sim.result) return;
    const u = sim.units;
    for (const k of Object.keys(this.groups)) this.groups[k] = this.groups[k].filter((i) => u.alive[i] === 1);
    if (this.key === 'blackout') this.blackout(sim);
    else if (this.key === 'relief') this.relief(sim);
    else this.homecoming(sim);
  }

  observe(sim: Sim, events: readonly SimEvent[]): void {
    for (const e of events) {
      if (e.type === 'death' && e.owner === PLAYER && (serves(e.kind) || UNIT_TYPES[e.kind].vehicle)) this.losses++;
      if (e.type === 'structureDestroyed' && e.owner === PLAYER && this.key === 'relief' && !this.expendable(e.kind)) this.settle(1, false);
    }
    void sim;
  }

  private expendable(kind: StructureKind): boolean {
    return !!STRUCTURE_DEFS[kind].trap || kind === 'wall' || kind === 'gate' || kind === 'stairs';
  }

  private settle(i: number, won: boolean): void {
    if (this.bonus[i] === 'open') this.bonus[i] = won ? 'won' : 'lost';
  }

  private begin(
    sim: Sim,
    stage: number,
    view: MissionViewKind,
    units: readonly number[],
    at: { x: number; z: number },
    groups: (readonly number[])[] = [],
  ): void {
    this.stage = stage;
    this.since = sim.tick;
    this.exposure = 0;
    sim.emit({ type: 'mission', stage, view, units: [...units], groups: groups.map((g) => [...g]), x: at.x, z: at.z });
  }

  private say(sim: Sim, text: string): void {
    sim.emit({ type: 'taunt', owner: PLAYER, name: 'Control', text });
  }

  /** The sentries' attention: fills while anyone in the group is seen, and drains when they're out of sight. */
  private watch(sim: Sim, group: string, sentries: string): void {
    if (this.alarm) return;
    const seen = sim.vision.seen[ENEMY];
    const spotted = this.group(group).find((i) => seen[i] === 1);
    this.exposure = Math.max(0, this.exposure + (spotted !== undefined ? TICK_SEC / 1.6 : -TICK_SEC / 5));
    if (this.exposure < 1 || spotted === undefined) return;
    this.alarm = true;
    this.say(sim, 'They have raised the alarm. Move fast.');
    this.sendAt(sim, sentries, sim.units.x[spotted], sim.units.z[spotted]);
  }

  private sendAt(sim: Sim, group: string, x: number, z: number): void {
    const ids = this.group(group).filter((i) => sim.units.layer[i] === 0);
    if (ids.length) sim.enqueue({ type: 'attackMove', owner: sim.units.owner[ids[0]], ids, x, z });
  }

  /** Spawn a loose block of troops around a point, onto free ground. */
  private muster(sim: Sim, group: string, owner: number, at: { x: number; z: number }, heading: number, kinds: [number, number][]): number[] {
    const map = sim.map;
    const ids: number[] = [];
    let k = 0;
    for (const [kind, n] of kinds) {
      for (let j = 0; j < n; j++, k++) {
        const r = (UNIT_TYPES[kind].vehicle ? 1.6 : 0.95) * Math.sqrt(k);
        const t = map.nearestOnLayer(Math.floor(at.x + Math.cos(k * 2.399) * r), Math.floor(at.z + Math.sin(k * 2.399) * r), 0, owner, 8);
        if (t < 0) continue;
        const id = sim.spawnUnit(kind, owner, (t % map.width) + 0.5, Math.floor(t / map.width) + 0.5, heading);
        if (id >= 0) ids.push(id);
      }
    }
    this.groups[group] = [...(this.groups[group] ?? []), ...ids];
    return ids;
  }

  private anyone(sim: Sim): boolean {
    const u = sim.units;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] === PLAYER && UNIT_TYPES[u.kind[i]].armed) return true;
    return false;
  }

  private centre(s: Structure): { x: number; z: number } {
    return { x: s.tx + s.w / 2, z: s.tz + s.h / 2 };
  }

  // ------------------------------------------------------------------ Blackout

  private blackout(sim: Sim): void {
    const ops = this.group('operators');
    if (this.stage < 0) {
      const gen = sim.structures.find((s) => s.owner === ENEMY && s.kind === 'generator')!;
      this.goal = [gen.id];
      this.marker = this.centre(gen);
      this.begin(sim, 0, 'foot', ops, this.base);
      this.say(sim, 'Two operators in place. The generator is in the north-east corner. Lights out on your word.');
    }
    if (this.stage === 0) {
      this.watch(sim, 'operators', 'guards');
      if (this.alarm) this.settle(0, false);
      const out = !sim.structureById(this.goal[0]);
      if (out) {
        sim.economy.player(ENEMY).mains = 0;
        this.settle(0, !this.alarm);
      }
      if (out || ops.length === 0) {
        if (!out) {
          this.settle(0, false);
          this.say(sim, 'We have lost the operators. The assault goes in with the lights on.');
        } else this.say(sim, 'Lights out. The assault force is moving up: they are yours.');
        if (ops.length < 2) this.settle(1, false);
        const at = { x: this.foe.x - 30, z: this.foe.z + 4 };
        const force = this.muster(sim, 'force', PLAYER, at, Math.PI / 2, [
          [UnitKind.Rifleman, 16],
          [UnitKind.Gunner, 3],
          [UnitKind.Engineer, 4],
          [UnitKind.Marksman, 3],
          [UnitKind.AT, 2],
          [UnitKind.Tank, 1],
        ]);
        const hq = sim.economy.hqOf(ENEMY);
        this.marker = hq ? this.centre(hq) : null;
        this.begin(sim, 1, 'command', force, at, [ops, force]);
      }
      // Anything goes: an operator who gets their Commander ends it on the spot.
    } else if (this.count === 0 && this.seconds(sim) > 300) {
      this.count = 1;
      this.say(sim, 'Enemy relief column from the east. Finish it.');
      const ids = this.muster(sim, 'relief', ENEMY, { x: this.foe.x + 22, z: this.foe.z }, -Math.PI / 2, [
        [UnitKind.Rifleman, this.many(6)],
        [UnitKind.ArmoredCar, 1],
      ]);
      sim.enqueue({ type: 'attackMove', owner: ENEMY, ids, x: this.foe.x - 14, z: this.foe.z });
    }
    if (ops.length < 2) this.settle(1, false);
    if (this.losses >= 8) this.settle(2, false);
    const won = !sim.economy.hqOf(ENEMY) ? 'You destroyed the enemy HQ.' : sim.commanderOf(ENEMY) < 0 ? 'The enemy Commander is dead.' : null;
    if (won) {
      this.settle(0, !this.alarm);
      this.settle(1, true);
      this.settle(2, true);
      sim.finish('victory', won);
    } else if (this.stage === 1 && !this.anyone(sim)) sim.finish('defeat', 'The assault force was wiped out.');
  }

  // ------------------------------------------------------------------ Hold for Relief

  private relief(sim: Sim): void {
    const west = { x: this.base.x - 26, z: this.base.z };
    const east = { x: this.foe.x, z: this.foe.z };
    if (this.stage < 0) {
      this.marker = { x: this.base.x + 12, z: this.base.z };
      this.begin(sim, 0, 'command', [], this.base);
      this.say(sim, 'Relief is on the road, but they will get to you first. Ninety seconds.');
    }
    if (this.stage === 0) {
      if (this.ready || this.seconds(sim) >= PREPARE_SEC) {
        this.marker = null;
        this.begin(sim, 1, 'command', [], this.base);
        this.count = 0;
      }
    } else if (this.stage === 1) {
      if (this.count < ATTACKS.length && this.seconds(sim) >= ATTACKS[this.count]) {
        const n = this.count++;
        const kinds: [number, number][][] = [
          [[UnitKind.Rifleman, this.many(8)]],
          [
            [UnitKind.Rifleman, this.many(9)],
            [UnitKind.Gunner, this.many(2)],
          ],
          [
            [UnitKind.Rifleman, this.many(10)],
            [UnitKind.Gunner, this.many(2)],
            [UnitKind.Engineer, this.many(3)],
            [UnitKind.ArmoredCar, 1],
          ],
        ];
        const ids = this.muster(sim, 'attack', ENEMY, east, -Math.PI / 2, kinds[n]);
        sim.combat.startAssault(ids, PLAYER);
        this.say(sim, ['Here they come. East side.', 'Second attack forming up. Machine guns with them.', 'Last push, with engineers and a car. Hold that wall.'][n]);
      }
      if (this.count >= ATTACKS.length && (this.group('attack').length <= 2 || this.seconds(sim) > ATTACKS[2] + 150)) {
        const guns = this.muster(sim, 'guns', ENEMY, { x: this.base.x + 34, z: this.base.z - 16 }, -Math.PI / 2, [[UnitKind.Howitzer, 1]]);
        guns.push(...this.muster(sim, 'guns', ENEMY, { x: this.base.x + 34, z: this.base.z + 16 }, -Math.PI / 2, [[UnitKind.Howitzer, 1]]));
        for (const g of guns) {
          this.muster(sim, 'gunguard', ENEMY, { x: sim.units.x[g] - 3, z: sim.units.z[g] }, -Math.PI / 2, [
            [UnitKind.Rifleman, this.many(4)],
            [UnitKind.AT, 1],
          ]);
        }
        const column = this.muster(sim, 'column', PLAYER, west, Math.PI / 2, [
          [UnitKind.Tank, 2],
          [UnitKind.ArmoredCar, 1],
          [UnitKind.Rifleman, 6],
          [UnitKind.Marksman, 1],
        ]);
        this.begin(sim, 2, 'command', column, west, [this.group('garrison'), column]);
        this.say(sim, 'Relief column at your west side: two tanks and a car. Their guns are north-east and south-east of you.');
      }
    } else {
      const guns = this.group('guns');
      this.marker = guns.length ? { x: sim.units.x[guns[0]], z: sim.units.z[guns[0]] } : null;
      // Keep them firing at whatever still stands nearest.
      if ((sim.tick - this.since) % (15 * TICK_RATE) === 0) {
        for (const g of guns) {
          const near = sim.structures
            .filter((s) => s.owner === PLAYER && !STRUCTURE_DEFS[s.kind].trap && s.kind !== 'hq')
            .map((s) => ({ s, d: Math.hypot(s.tx - sim.units.x[g], s.tz - sim.units.z[g]) }))
            .sort((a, b) => a.d - b.d || a.s.id - b.s.id)[0];
          const s = near?.s ?? sim.economy.hqOf(PLAYER);
          if (s) sim.enqueue({ type: 'attackStructure', owner: ENEMY, ids: [g], structure: s.id });
        }
      }
      if (guns.length === 0) {
        this.settle(0, false);
        this.settle(1, true);
        this.settle(2, this.seconds(sim) <= 180);
        sim.finish('victory', 'Both guns are silent. The outpost held.');
        return;
      }
      if (this.seconds(sim) > 180) this.settle(2, false);
    }
    // Hands on the gun.
    if (this.stage >= 1 && sim.structures.some((s) => s.owner === PLAYER && s.kind === 'guntower' && s.manualUntil > sim.tick)) {
      if (++this.gunTicks >= 15 * TICK_RATE) this.settle(0, true);
    }
    if (!sim.economy.hqOf(PLAYER)) sim.finish('defeat', 'Your HQ was destroyed.');
    else if (sim.commanderOf(PLAYER) < 0) sim.finish('defeat', 'Your Commander was killed.');
  }

  // ------------------------------------------------------------------ Homecoming

  private homecoming(sim: Sim): void {
    const u = sim.units;
    const camp = this.sites[this.site];
    if (this.stage < 0) {
      const bay = sim.structures.find((s) => s.owner === PLAYER && s.kind === 'dronebay')!;
      this.launch(sim, bay);
      this.point(sim, this.group('drone')[0]);
      this.begin(sim, 0, 'drone', this.group('drone'), this.centre(bay));
      this.say(sim, 'Three camps, one officer. Fly over and look for the hut with the guards outside.');
    }
    if (this.stage === 0) {
      const drones = this.group('drone');
      this.point(sim, drones[0]);
      const over = (c: { x: number; z: number }): boolean => drones.some((i) => Math.hypot(u.x[i] - c.x, u.z[i] - c.z) < 9);
      let found = over(camp);
      this.sites.forEach((s, k) => {
        if (k === this.site || this.goal.includes(k) || !over(s)) return;
        this.goal.push(k);
        this.say(sim, 'Two men and a fire. Nobody is being held there. Try the next one.');
      });
      if (found) this.settle(0, this.count === 0);
      if (!found && drones.length === 0) {
        this.settle(0, false);
        const bay = sim.structures.find((s) => s.owner === PLAYER && s.kind === 'dronebay');
        if (this.count === 0 && bay) {
          this.count = 1;
          this.launch(sim, bay);
          this.begin(sim, 0, 'drone', this.group('drone'), this.centre(bay));
          this.say(sim, 'Drone down. That was the good one. Second drone is up.');
        } else {
          found = true;
          this.say(sim, 'Both drones are gone, but we heard them on the radio. We know which camp.');
        }
      }
      if (found) {
        this.marker = { ...camp };
        // The team has crept up to within reach of the camp, on the side facing home.
        const at = { x: camp.x - 17, z: camp.z };
        const team = this.muster(sim, 'team', PLAYER, at, Math.PI / 2, [
          [UnitKind.Operator, 4],
        ]);
        this.begin(sim, 1, 'foot', team, at);
        if (this.bonus[0] !== 'lost') this.say(sim, 'That is them. Four operators are outside the camp. Go and get them.');
      }
    } else if (this.stage === 1) {
      this.watch(sim, 'team', 'guards');
      if (this.alarm) this.settle(1, false);
      const team = this.group('team');
      const close = (i: number, d: number): boolean => Math.hypot(u.x[i] - camp.x, u.z[i] - camp.z) < d;
      const guarded = this.group('guards').some((i) => close(i, 6));
      const near = guarded ? undefined : team.find((i) => u.layer[i] === 0 && close(i, 3));
      if (near !== undefined) {
        this.settle(1, !this.alarm);
        const [officer] = this.muster(sim, 'officer', PLAYER, { x: u.x[near], z: u.z[near] }, -Math.PI / 2, [[UnitKind.Commander, 1]]);
        sim.enqueue({ type: 'follow', owner: PLAYER, ids: [officer], leader: near });
        const cover = this.muster(sim, 'cover', PLAYER, { x: camp.x * 0.62 + this.base.x * 0.38, z: camp.z * 0.62 + this.base.z * 0.38 }, Math.PI / 2, [
          [UnitKind.Rifleman, 8],
          [UnitKind.Gunner, 2],
          [UnitKind.Marksman, 2],
        ]);
        this.marker = { ...this.base };
        const party = [...team, officer];
        this.begin(sim, 2, 'command', party, { x: u.x[near], z: u.z[near] }, [party, cover]);
        this.say(sim, 'You have the officer. The other camps are awake and coming. Get everyone west.');
        // The hunt: a party from each of the other camps.
        sim.enqueue({ type: 'stance', owner: ENEMY, ids: [...this.group('idle')], holdFire: false });
        this.sites.forEach((s, k) => {
          if (k === this.site) return;
          this.muster(sim, 'hunters', ENEMY, { x: s.x + 9, z: s.z }, -Math.PI / 2, [
            [UnitKind.Rifleman, this.many(5)],
            [UnitKind.Gunner, 1],
          ]);
        });
      } else if (team.length === 0) sim.finish('defeat', 'The team never reached the officer.');
    } else {
      const [officer] = this.group('officer');
      if (officer === undefined) sim.finish('defeat', 'The officer was killed.');
      else if (Math.hypot(u.x[officer] - this.base.x, u.z[officer] - this.base.z) < 4) {
        this.settle(2, this.losses === 0);
        sim.finish('victory', 'The officer is home.');
      } else if ((sim.tick - this.since) % (5 * TICK_RATE) === 0) {
        for (const g of ['guards', 'hunters', 'idle']) this.sendAt(sim, g, u.x[officer], u.z[officer]);
      }
      if (this.losses > 0) this.settle(2, false);
    }
  }

  /** Point the drone's pilot at the nearest camp not looked at yet. */
  private point(sim: Sim, drone: number | undefined): void {
    if (drone === undefined) return;
    const u = sim.units;
    const left = this.sites.filter((_, k) => !this.goal.includes(k));
    const far = (s: { x: number; z: number }): number => Math.hypot(u.x[drone] - s.x, u.z[drone] - s.z);
    this.marker = { ...left.reduce((a, b) => (far(b) < far(a) ? b : a)) };
  }

  private launch(sim: Sim, bay: Structure): void {
    const c = this.centre(bay);
    const id = sim.spawnUnit(UnitKind.ReconDrone, PLAYER, c.x, c.z, Math.PI / 2);
    sim.units.home[id] = bay.id;
    this.groups.drone = [id];
  }

  // ------------------------------------------------------------------ setting the stage

  /** Lay out bases and troops (once, when the mission is created). */
  setUp(sim: Sim): void {
    const at = (kind: StructureKind, owner: number, x: number, z: number, rot = 0): Structure | null => sim.placeStructure(kind, owner, x, z, rot);
    const ring = (owner: number, c: { x: number; z: number }, r: number, gates: Side[], gunTowers: number[] = []): void => {
      ringBlueprint(c.x, c.z, r, gates).forEach((p, i) => {
        const s = at(gunTowers.includes(i) ? 'guntower' : p.kind, owner, p.tx, p.tz, p.rot);
        if (s && p.kind === 'stairs') s.rot = sim.economy.stairsFacing(p.tx, p.tz, owner) ?? 0;
      });
    };
    /** A soldier up on a wall or tower. */
    const post = (kind: number, owner: number, x: number, z: number, heading: number): void => {
      const i = sim.spawnUnit(kind, owner, x, z, heading);
      const t = sim.map.idx(Math.floor(x), Math.floor(z));
      if (sim.map.deck[t]) sim.units.layer[i] = sim.units.goalLayer[i] = 1;
      this.groups.posts = [...(this.groups.posts ?? []), i];
    };
    const E = this.foe;
    const P = this.base;

    if (this.key === 'blackout') {
      at('hq', ENEMY, E.x - 2, E.z - 2);
      at('floodlight', ENEMY, E.x - 4, E.z + 4, -Math.PI / 2);
      ring(ENEMY, E, 10, ['west'], [0]);
      at('generator', ENEMY, E.x + 6, E.z - 8);
      at('barracks', ENEMY, E.x + 4, E.z + 4);
      at('house', ENEMY, E.x - 6, E.z - 7);
      at('depot', ENEMY, E.x - 7, E.z + 5);
      at('floodlight', ENEMY, E.x - 8, E.z - 4, -Math.PI / 2);
      at('floodlight', ENEMY, E.x - 8, E.z + 4, -Math.PI / 2);
      at('floodlight', ENEMY, E.x - 3, E.z - 8, Math.PI);
      at('floodlight', ENEMY, E.x + 2, E.z + 8, 0);
      for (const z of [-9, 9]) post(UnitKind.Gunner, ENEMY, E.x - 9, E.z + z, -Math.PI / 2);
      for (const z of [-6, 5]) post(UnitKind.Rifleman, ENEMY, E.x - 9.5, E.z + z + 0.5, -Math.PI / 2);
      at('searchlight', ENEMY, E.x + 1, E.z - 8, Math.PI);
      sim.spawnUnit(UnitKind.Commander, ENEMY, E.x - 1.5, E.z + 7.5, -Math.PI / 2);
      // One pair walks the ground north of the wall, two walk the yard, and the rest stand about by the gate.
      const pair = (x: number, z: number, tx: number, tz: number): void => {
        const ids = this.muster(sim, 'guards', ENEMY, { x, z }, 0, [[UnitKind.Rifleman, 2]]);
        sim.enqueue({ type: 'patrol', owner: ENEMY, ids, x: tx, z: tz });
      };
      pair(E.x - 9, E.z - 14, E.x + 9, E.z - 14);
      pair(E.x - 6, E.z - 4, E.x + 8, E.z - 5);
      pair(E.x + 8, E.z + 2, E.x + 1, E.z + 7);
      this.muster(sim, 'guards', ENEMY, { x: E.x - 6, z: E.z }, -Math.PI / 2, [[UnitKind.Rifleman, this.many(6)]]);
      this.muster(sim, 'operators', PLAYER, P, Math.PI / 2, [[UnitKind.Operator, 2]]);
      sim.economy.player(ENEMY).mains = 20;
      sim.holdClock = phaseStartSec('night') + 60;
      return;
    }

    if (this.key === 'relief') {
      at('hq', PLAYER, P.x - 2, P.z - 2);
      ring(PLAYER, P, 8, ['east', 'west'], [1]);
      at('generator', PLAYER, P.x - 6, P.z + 4);
      at('depot', PLAYER, P.x - 6, P.z - 6);
      at('armory', PLAYER, P.x + 2, P.z - 6);
      at('house', PLAYER, P.x + 3, P.z + 4);
      at('floodlight', PLAYER, P.x + 6, P.z - 3, Math.PI / 2);
      at('floodlight', PLAYER, P.x + 6, P.z + 3, Math.PI / 2);
      const eco = sim.economy.player(PLAYER);
      eco.active = true;
      eco.funds = 450;
      eco.stock[Res.Timber] = 60;
      eco.stock[Res.Concrete] = 60;
      eco.stock[Res.Steel] = 30;
      eco.stock[Res.Fuel] = 10;
      eco.stock[Res.Produce] = 60;
      sim.spawnUnit(UnitKind.Commander, PLAYER, P.x - 3.5, P.z + 0.5, Math.PI / 2);
      this.muster(sim, 'garrison', PLAYER, { x: P.x + 4, z: P.z }, Math.PI / 2, [
        [UnitKind.Rifleman, 10],
        [UnitKind.Gunner, 2],
        [UnitKind.Engineer, 2],
        [UnitKind.AT, 2],
      ]);
      post(UnitKind.Rifleman, PLAYER, P.x + 8, P.z - 7, Math.PI / 2);
      sim.defender = PLAYER;
      return;
    }

    // Homecoming: a forward camp in the west, three enemy camps.
    at('dronebay', PLAYER, P.x - 6, P.z - 3);
    at('generator', PLAYER, P.x - 6, P.z + 2);
    this.sites = [
      { x: 74, z: 30 },
      { x: 96, z: 64 },
      { x: 74, z: 98 },
    ];
    this.site = sim.rng.int(this.sites.length);
    this.sites.forEach((c, k) => {
      at('house', ENEMY, c.x + 1, c.z - 1);
      at('floodlight', ENEMY, c.x - 3, c.z - 3, -Math.PI / 2);
      at('generator', ENEMY, c.x + 2, c.z + 2);
      // Low camp walls with an open entrance facing west.
      for (const p of ringBlueprint(c.x, c.z, 5, ['west'])) if (p.kind === 'wall') at('wall', ENEMY, p.tx, p.tz);
      if (k === this.site) {
        this.muster(sim, 'guards', ENEMY, { x: c.x - 1, z: c.z + 1 }, -Math.PI / 2, [[UnitKind.Rifleman, this.many(5)]]);
        const ids = this.muster(sim, 'guards', ENEMY, { x: c.x - 8, z: c.z - 5 }, 0, [[UnitKind.Rifleman, 2]]);
        sim.enqueue({ type: 'patrol', owner: ENEMY, ids, x: c.x - 8, z: c.z + 6 });
      } else this.muster(sim, 'idle', ENEMY, { x: c.x - 1, z: c.z }, -Math.PI / 2, [[UnitKind.Rifleman, 2]]);
    });
    // The other camps don't waste rounds on a drone.
    sim.enqueue({ type: 'stance', owner: ENEMY, ids: [...this.group('idle')], holdFire: true });
    this.muster(sim, 'camp', PLAYER, { x: P.x - 3, z: P.z }, Math.PI / 2, [[UnitKind.Rifleman, 2]]);
    sim.economy.player(ENEMY).mains = 20;
    sim.holdClock = phaseStartSec('night') + 60;
  }
}

/** Build a mission: its map, both sides, and the director that runs it. */
export function createMission(key: MissionKey, difficulty: Difficulty): { sim: Sim; base: { x: number; z: number }; foe: { x: number; z: number } } {
  const seed = MISSIONS[key].seed;
  const layout = {
    blackout: { map: 'ruins', base: { x: 92, z: 38 }, foe: { x: 92, z: 66 } },
    relief: { map: 'dunes', base: { x: 48, z: 64 }, foe: { x: 104, z: 64 } },
    homecoming: { map: 'basin', base: { x: 24, z: 64 }, foe: { x: 96, z: 64 } },
  } as const;
  const { map, base, foe } = layout[key];
  const clear = key === 'homecoming' ? [base, { x: 74, z: 30 }, foe, { x: 74, z: 98 }] : [base, foe];
  const sim = new Sim({ map: generateDesertMap(MAPS[map].spec(seed, clear)), seed, startSec: 150 });
  sim.economy.player(PLAYER);
  sim.economy.player(ENEMY);
  const mission = new Mission(key, difficulty, { ...base }, { ...foe });
  sim.mission = mission;
  sim.controllers.push(mission);
  mission.setUp(sim);
  return { sim, base: { ...base }, foe: { ...foe } };
}
