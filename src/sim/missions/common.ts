import type { OpponentKey } from '../ai';
import { ringBlueprint, type Side } from '../blueprint';
import type { DesertMapSpec, GameMap } from '../map';
import type { Sim } from '../sim';
import type { Structure, StructureKind } from '../structures';
import type { Mission } from './mission';

export const PLAYER = 1;
export const ENEMY = 2;

export interface Point {
  x: number;
  z: number;
}

/** Somewhere people have to be, and how that is going. What counts and what's shown to the player are this one thing. */
/** Who talks to you over the radio: the one who follows behind with the trucks. */
export const RADIO = 'Major Quill';

export interface Spot extends Point {
  /** How close is close enough. */
  r: number;
  label: string;
  /** Who is there, how many it takes, and whether that's enough. */
  inside: number[];
  need: number;
  done: boolean;
  /** What to do here, when a head count doesn't say it. */
  hint?: string;
  /** Up on the roof of the house here, not in it. */
  up?: boolean;
}

export type MissionKey = 'blackout' | 'relief' | 'homecoming' | 'storm' | 'convoy' | 'longshot' | 'quarter' | 'market' | 'turncoat' | 'founding' | 'eve' | 'fort' | 'hold' | 'vigil';

export interface MissionInfo {
  key: MissionKey;
  title: string;
  brief: string;
  /** Which views it uses, for the menu. */
  views: string;
  /** Extra goals: one star each. */
  bonus: [string, string, string];
  seed: number;
  /** One half of a chapter: only makes sense in the campaign. */
  chapter?: boolean;
}

interface Stage {
  title: string;
  text: string;
  /** What the marker stands for. (Left out: the building it is on.) */
  mark?: string;
}

/** Everything that makes one mission different from another. */
export interface MissionScript {
  info: MissionInfo;
  stages: Stage[];
  /** The ground, where you start, and where they are. */
  base: Point;
  foe: Point;
  /** (Laid out by hand on real ground, or in the old way from a list.) */
  map(seed: number): DesertMapSpec | GameMap;
  /** Another map every time it's played. */
  anew?: boolean;
  /** Lay out bases and troops (once, when the mission is created). */
  setUp(m: Mission, sim: Sim): void;
  update(m: Mission, sim: Sim): void;
  /** Something of yours has been destroyed. */
  lost?(m: Mission, sim: Sim, s: { kind: StructureKind; tx: number; tz: number }): void;
  /** Stages in which not being noticed matters: whose exposure to show. */
  sneaking?: Record<number, string>;
  /** Stages with a base to run or things to build. */
  builds?: 'base' | 'traps';
  /** A whole battle against this commander, by the rules of any other battle. */
  battle?: OpponentKey;
  /** The same rules, but the attacks on you are the mission's own. */
  siege?: boolean;
  /** Places so good to hide in that nobody notices whoever keeps still there. */
  hides?: readonly Point[];
  /** Soldier i of yours is where nobody on the other side would notice them just now. */
  unseen?(m: Mission, sim: Sim, i: number): boolean;
  /** How fast unit i goes, compared to what it can do. */
  pace?(m: Mission, sim: Sim, i: number): number;
  /** Something you can do once, from the card: what it says on the button (null: not now), and doing it. */
  action?(m: Mission, sim: Sim): string | null;
  act?(m: Mission, sim: Sim): void;
  /** The button can't wait: on the keyboard it comes before a call for help. */
  urgent?(m: Mission): boolean;
}

/** Lays things out for one side. */
export class Site {
  constructor(
    private readonly sim: Sim,
    readonly owner: number,
    readonly at: Point,
  ) {}

  /** Place something `dx`, `dz` tiles from the middle. */
  put(kind: StructureKind, dx: number, dz: number, rot = 0, owner = this.owner): Structure | null {
    return this.sim.placeStructure(kind, owner, this.at.x + dx, this.at.z + dz, rot);
  }

  /** Walls, towers, gates and stairs. `guns`: which corners are gun towers (0 NW, 1 NE, 2 SW, 3 SE). */
  ring(r: number, gates: Side[], guns: number[] = []): void {
    ringBlueprint(this.at.x, this.at.z, r, gates).forEach((p, i) => {
      const s = this.sim.placeStructure(guns.includes(i) ? 'guntower' : p.kind, this.owner, p.tx, p.tz, p.rot);
      if (s && guns.includes(i)) s.aim = Math.atan2(p.tx + 1 - this.at.x, p.tz + 1 - this.at.z);
    });
  }

  /** Low walls with the way in open. */
  fence(r: number, open: Side): void {
    for (const p of ringBlueprint(this.at.x, this.at.z, r, [open])) if (p.kind === 'wall') this.sim.placeStructure('wall', this.owner, p.tx, p.tz, p.rot);
  }
}

export const centre = (s: Structure): Point => ({ x: s.tx + s.w / 2, z: s.tz + s.h / 2 });
export const apart = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
