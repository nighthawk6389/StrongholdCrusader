import type { Difficulty } from './ai';
import { TICK_SEC } from './clock';
import { Block, Tile, TOP_STEP } from './map';
import type { Sim } from './sim';
import { STRUCTURE_DEFS, maxHp, structureTop, upgradeMul, type Structure } from './structures';
import { UNIT_TYPES } from './unitTypes';
import { MAX_UNITS, Posture } from './units';

/** Ticks between light/detection recomputes (4 Hz). */
const VISION_TICKS = 5;
/** Unsilenced gunfire gives the shooter away for this long, to enemies within NOISE_RANGE. */
export const NOISE_SEC = 3;
const NOISE_RANGE = 30;
export const FLARE_SEC = 30;
export const FLARE_RANGE = 12;
/** Searchlight beam: half-angle and sweep. */
const BEAM_HALF = 0.17;
const SWEEP_AMP = 1.15;
const SWEEP_PERIOD = 10;
/** Floodlight cone half-angle cosine (~50°). */
const FLOOD_COS = 0.64;

// Spotting special forces: they have to be in somebody's view, and it takes a moment.
/** Half the angle a soldier takes in, calm and on the alert; a gun's sights; a camera's. */
export const VIEW_HALF = 1.1;
const VIEW_ALERT = 1.45;
export const GUN_HALF = 0.95;
export const CAMERA_HALF = 0.55;
/** How far off drones make out special forces outside missions. */
const OVERHEAD = 12;
/** Vehicle crews look out all round, more or less. */
const CREW_HALF = 1.9;
/** For this much further round, a soldier still catches movement out of the corner of an eye: not as far off, nor as fast. */
export const SIDE_VIEW = 0.65;
const SIDE_REACH = 0.55;
/**
 * Up close nothing hides you. However dark it is, a soldier makes out somebody this far off in front, and hears (or
 * just senses) them this far off all round: standing still, walking, and running.
 */
const CLOSE = [6, 8.5, 10];
const EARSHOT = [2.6, 4.5, 7];
/** The same for somebody on their feet, crouching, and lying down. */
const CLOSE_LOW = [1, 0.64, 0.4];
const EARSHOT_LOW = [1, 0.44, 0.3];
/** Faster than this, upright, is running (tiles a second). */
const RUNNING = 2.2;
/** Seconds for a full look at someone right in front of you, and at the edge of what you can make out. */
const NOTICE_NEAR = 0.3;
const NOTICE_FAR = 2;
/** How much sooner movement is noticed: standing still, walking, running. */
const CATCHES = [0.6, 1, 1.25];
/** Seconds until a half-formed suspicion is gone. */
const FORGET_SEC = 7;
/** Suspicion past "seen" (1) is how long they keep track of you once you're out of sight. */
const NOTICE_MAX = 1.5;
/** At this much suspicion they stop and look. */
const CURIOUS = 0.4;
/** Somebody walking hears this much less of what goes on behind them. */
const FOOTFALLS = 0.62;

/** What the computer's side is like at noticing things. */
export interface Wits {
  /** How fast they catch on, and how far off, against the ordinary. */
  keen: number;
  reach: number;
  /** At this much suspicion they walk over to see (above 1 = they never do). */
  checks: number;
  /** Seconds they know about you before one of them thinks of the alarm. */
  think: number;
  /** How many times one of them goes to look for a stone before they know better. */
  patience: number;
  /** How readily they light one, chat or nod off (0 = never). */
  slack: number;
}

export const WITS: Record<Difficulty, Wits> = {
  easy: { keen: 0.65, reach: 0.82, checks: 9, think: 2.4, patience: 3, slack: 1.3 },
  normal: { keen: 1.15, reach: 1, checks: 0.75, think: 0.9, patience: 2, slack: 1 },
  hard: { keen: 1.5, reach: 1.12, checks: 0.6, think: 0.4, patience: 1, slack: 0.55 },
};
/** Keeping still in a good hiding place: they'd have to walk right over you. And how big such a place is. */
const LAID_UP = 1.6;
export const HIDE_R = 4;
/** How far a look carries in daylight. */
const DAY_SIGHT = 1.25;
const ROCK_TOP = 1.6;
const EYE = 0.85;
const TARGET_H = [0.7, 0.45, 0.2];

// Real ground (the big maps): by day a side sees what somebody on it has a clear view of, no more.
/** How much further than at night in the light a lookout sees by day. */
const FAR_DAY = 2.4;
/** Heads up: what of somebody has to show (by posture), and of a vehicle. */
const SHOWS = [0.85, 0.6, 0.26];
const VEHICLE_SHOWS = 1;
/** Out of sight, a side still knows where somebody is for this long (seconds). */
const LINGER = 0.9;
/** How close you have to be to see somebody in tall grass: standing still, walking, running; upright, kneeling, lying. */
const BRUSH_SIGHT = [
  [7, 4, 2.6],
  [10, 6.5, 4.5],
  [15, 9, 6],
];
/** Looking down into it from this much higher, half as far again. */
const BRUSH_ABOVE = 2.2;
/** Steps a look is checked in (coarser than a bullet's). */
const LOOK_STEP = 0.5;

export interface Flare {
  x: number;
  z: number;
  owner: number;
  ttl: number;
}

export interface Observer {
  x: number;
  z: number;
  sight: number;
  nv: number;
  /** Thermal cameras ignore stealth. */
  thermal?: boolean;
  /** Height of the eyes (the big maps only), and whether they look straight down. */
  y: number;
  above?: boolean;
}

/** Somebody (or something) that can catch sight of special forces. */
export interface Watcher {
  /** The soldier, or -1 for a gun or a camera. */
  unit: number;
  x: number;
  z: number;
  /** Eyes above the ground. */
  h: number;
  facing: number;
  half: number;
  sight: number;
  nv: number;
  /** Looks straight down from the air: nothing is in the way, and hiding in the dark doesn't help. */
  above: boolean;
  /** How fast it catches on. */
  keen: number;
  /** A soldier on foot: catches movement beside them, and hears people close by. */
  senses: boolean;
  /** How far off they notice things, against the ordinary; and how much they hear. */
  reach: number;
  ears: number;
}

export interface Sensor {
  x: number;
  z: number;
  range: number;
  dogs: boolean;
}

/**
 * Light and detection. Each side only "sees" enemy units its lookouts can detect: full daylight
 * reveals everything; at night sight shrinks unless the target is lit (floodlights, searchlights,
 * flares, fires) or the observer has night vision. Gunfire gives shooters away, and sensors/dogs
 * catch what eyes miss.
 *
 * Special forces are different: a light on them isn't enough. A soldier, a crewed gun or a camera has to have them
 * in its field of view with nothing in between, and for long enough to make out what it's looking at (`notice`).
 * Soldiers also notice anybody who comes too close, from any side and in any light, and the sooner the faster they move.
 */
export class Vision {
  /** Artificial light per tile, 0..1. */
  readonly light: Float32Array;
  /** seen[team][unit] = 1 when `team` currently detects `unit`. */
  readonly seen: Uint8Array[] = [];
  /** On real ground: how much longer `team` keeps track of a unit it has lost sight of (looks). */
  readonly linger: Uint8Array[] = [];
  private readonly lastEye: Int32Array[] = [];
  readonly flares: Flare[] = [];
  /** notice[team][unit]: how far `team` is toward spotting a stealthy unit (1 = seen; a little more = being tracked). */
  readonly notice: Float32Array[] = [];
  /** Who is looking at a stealthy unit right now (for the screen): where from, and the soldier (-1 = gun or camera; -2 = nobody). */
  readonly eyeX = new Float32Array(MAX_UNITS);
  readonly eyeZ = new Float32Array(MAX_UNITS);
  readonly eye = new Int32Array(MAX_UNITS).fill(-2);
  /** 1 = that one hears them rather than sees them. */
  readonly heard = new Uint8Array(MAX_UNITS);
  /** Seconds a unit's position stays given away by its gunfire. */
  readonly reveal = new Float32Array(MAX_UNITS);
  /** How sharp the computer's soldiers are (see WITS; battles without a difficulty keep the ordinary). */
  wits: Wits = { keen: 1, reach: 1, checks: 0.75, think: 0.9, patience: 2, slack: 0 };
  /** Bumped whenever the light grid is recomputed (renderers watch this). */
  lightVersion = 0;
  private timer = 0;

  constructor(private sim: Sim) {
    this.light = new Float32Array(sim.map.width * sim.map.height);
    for (let t = 0; t <= 8; t++) {
      this.seen.push(new Uint8Array(MAX_UNITS));
      this.notice.push(new Float32Array(MAX_UNITS));
      this.linger.push(new Uint8Array(sim.map.relief ? MAX_UNITS : 0));
      this.lastEye.push(new Int32Array(sim.map.relief ? MAX_UNITS : 0));
    }
  }

  onSpawn(i: number): void {
    if (i < 0) return;
    for (const n of this.notice) n[i] = 0;
    if (this.sim.map.relief) for (const n of this.linger) n[i] = 0;
    this.eye[i] = -2;
    this.reveal[i] = 0;
  }

  /** How well hidden this kind of soldier keeps (1 = not at all). */
  stealthOf(i: number): number {
    const s = UNIT_TYPES[this.sim.units.kind[i]].stealth;
    return this.quiet.has(i) ? Math.min(s, 0.6) : s;
  }

  /** Ordinary soldiers who are keeping their heads down for now: hidden by the same rules as special forces. */
  readonly quiet = new Set<number>();
  /** Marksmen with time to look through the scope: they make out people on lit ground as far off as they can shoot. */
  readonly glass = new Set<number>();

  /** Does unit i play by the rules for special forces (seen only by somebody who has them in view)? */
  sneaks(i: number): boolean {
    const t = UNIT_TYPES[this.sim.units.kind[i]];
    return (t.stealth < 1 && t.fly === 0) || this.quiet.has(i);
  }

  /** 0..1.5: how close anyone hostile is to spotting unit i. */
  suspicion(i: number): number {
    const own = this.sim.units.owner[i];
    let n = 0;
    for (let t = 1; t < this.notice.length; t++) if (t !== own && this.notice[t][i] > n) n = this.notice[t][i];
    return n;
  }

  /** Is `unit` visible to `team`? (Your own units always are.) */
  isSeen(team: number, unit: number): boolean {
    return this.sim.units.owner[unit] === team || this.seen[team][unit] === 1;
  }

  /** Effective light at a point: daylight or artificial, whichever is brighter. */
  lightAt(x: number, z: number): number {
    const map = this.sim.map;
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    const art = map.inBounds(tx, tz) ? this.light[map.idx(tx, tz)] : 0;
    return Math.max(this.sim.cycle.daylight, art);
  }

  /** Current beam heading of a searchlight: where you point it, else a sweep (deterministic from sim time). */
  beamAngle(s: Structure): number {
    if (this.sim.tick < s.manualUntil) return s.aim;
    return s.rot + Math.sin(((this.sim.elapsed + s.id * 1.7) * Math.PI * 2) / SWEEP_PERIOD) * SWEEP_AMP;
  }

  addFlare(x: number, z: number, owner: number): void {
    this.flares.push({ x, z, owner, ttl: FLARE_SEC });
    this.timer = 0; // light it up right away
  }

  update(): void {
    for (let k = this.flares.length - 1; k >= 0; k--) {
      this.flares[k].ttl -= TICK_SEC;
      if (this.flares[k].ttl <= 0) this.flares.splice(k, 1);
    }
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) if (this.reveal[i] > 0) this.reveal[i] = Math.max(0, this.reveal[i] - TICK_SEC);
    if (this.timer-- > 0) {
      // A searchlight you're aiming by hand: keep its beam on the ground in step with you.
      if (this.sim.structures.some((s) => s.manualUntil > this.sim.tick && STRUCTURE_DEFS[s.kind].light)) this.computeLight();
      return;
    }
    this.timer = VISION_TICKS - 1;
    this.computeLight();
    this.computeDetection();
  }

  // ------------------------------------------------------------------ light

  private computeLight(): void {
    const sim = this.sim;
    const map = sim.map;
    const L = this.light;
    L.fill(0);
    this.lightVersion++;
    if (sim.cycle.daylight >= 0.98) return;
    const w = map.width;
    const put = (tx: number, tz: number, v: number): void => {
      if (tx < 0 || tz < 0 || tx >= w || tz >= map.height) return;
      const i = tz * w + tx;
      if (v > L[i]) L[i] = v;
    };
    const disc = (cx: number, cz: number, r: number, peak: number): void => {
      for (let tz = Math.floor(cz - r); tz <= Math.ceil(cz + r); tz++) {
        for (let tx = Math.floor(cx - r); tx <= Math.ceil(cx + r); tx++) {
          const d = Math.hypot(tx + 0.5 - cx, tz + 0.5 - cz);
          if (d <= r) put(tx, tz, peak * (1 - 0.6 * (d / r) ** 2));
        }
      }
    };
    const cone = (cx: number, cz: number, angle: number, cosHalf: number, r: number, peak: number): void => {
      const fx = Math.sin(angle);
      const fz = Math.cos(angle);
      for (let tz = Math.floor(cz - r); tz <= Math.ceil(cz + r); tz++) {
        for (let tx = Math.floor(cx - r); tx <= Math.ceil(cx + r); tx++) {
          const dx = tx + 0.5 - cx;
          const dz = tz + 0.5 - cz;
          const d = Math.hypot(dx, dz);
          if (d > r) continue;
          if (d < 1.6) {
            put(tx, tz, peak * 0.9);
            continue;
          }
          if ((dx * fx + dz * fz) / d >= cosHalf) put(tx, tz, peak * (1 - 0.45 * (d / r) ** 2));
        }
      }
    };

    for (const s of sim.structures) {
      const def = STRUCTURE_DEFS[s.kind];
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      // Burning buildings light their surroundings.
      if (s.hp < maxHp(s) * 0.35 && s.kind !== 'wall' && !def.trap) disc(cx, cz, 4, 0.7);
      // Burning fuel trenches light up the night.
      if (s.burn > 0) disc(cx, cz, 3.5, 0.85);
      if (!def.light || !s.powered) continue;
      const range = def.light.range * upgradeMul(s, 'light');
      if (def.light.kind === 'area') disc(cx, cz, range, 0.75);
      else if (def.light.kind === 'flood') cone(cx, cz, s.rot, FLOOD_COS, range, 1);
      else cone(cx, cz, this.beamAngle(s), Math.cos(BEAM_HALF), range, 1);
    }
    for (const f of this.flares) disc(f.x, f.z, FLARE_RANGE, Math.min(1, f.ttl / 4));
  }

  // ------------------------------------------------------------------ detection

  /**
   * How much further lookouts see by day than at night in the light. In broad daylight they see across the whole
   * map (as in classic castle RTS) unless the ground is real; the night rules fade in through dusk.
   */
  private get dayBoost(): number {
    return 1 + (this.sim.map.relief ? FAR_DAY - 1 : 5) * smoothstep(0.55, 1, this.sim.cycle.daylight);
  }

  /** Every pair of eyes a side has. */
  private observers(team: number): Observer[] {
    const { sim } = this;
    const { map, units: u } = sim;
    const { relief } = map;
    const out: Observer[] = [];
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== team) continue;
      if (sim.rooms.dazed[i]) continue;
      const t = UNIT_TYPES[u.kind[i]];
      const y = relief ? map.heightAt(u.x[i], u.z[i]) + u.elev[i] + (t.vehicle ? 1.2 : EYE) : 0;
      let sight = t.sight * (1 + 0.12 * Math.min(u.elev[i], 3));
      let nv = t.nightVision;
      if (this.glass.has(i) && t.range > sight) {
        // (No further than before into the dark.)
        nv *= sight / t.range;
        sight = t.range;
      }
      out.push({ x: u.x[i], z: u.z[i], sight, nv, thermal: t.thermal, y, above: t.fly > 0 });
    }
    for (const s of sim.structures) {
      const def = STRUCTURE_DEFS[s.kind];
      if (s.owner !== team || !def.sight) continue;
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      out.push({ x: cx, z: cz, sight: def.sight, nv: 0.35, y: relief ? map.heightAt(cx, cz) + structureTop(s.kind) + 0.5 : 0 });
    }
    return out;
  }

  /** The same, without those who stand together and see the same, and how far each sees over dark and lit ground (for drawing). */
  eyes(team: number): { o: Observer; dark: number; lit: number }[] {
    const k = this.dayBoost;
    const day = this.sim.cycle.daylight;
    return spread(this.observers(team)).map((o) => ({ o, dark: o.sight * (day + (1 - day) * o.nv) * k, lit: o.sight * k }));
  }

  /**
   * Can eyes `h0` above the ground at (x0, z0) see something `h1` above the ground at (x1, z1)? Rocks, walls and
   * buildings are in the way as far up as they reach, so a guard on a wall looks over what one on the ground can't.
   */
  sightline(x0: number, z0: number, h0: number, x1: number, z1: number, h1: number): boolean {
    const { sim } = this;
    const { map } = sim;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const steps = Math.ceil(Math.hypot(dx, dz) / 0.35);
    const y0 = map.heightAt(x0, z0) + h0;
    const y1 = map.heightAt(x1, z1) + h1;
    if (map.relief) return map.clearLine(x0, y0, z0, x1, y1, z1);
    const own = Math.floor(z0) * map.width + Math.floor(x0);
    const there = Math.floor(z1) * map.width + Math.floor(x1);
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const x = x0 + dx * t;
      const z = z0 + dz * t;
      const tile = Math.floor(z) * map.width + Math.floor(x);
      if (tile === own || tile === there) continue;
      const top = this.obstacle(tile);
      if (top > 0 && y0 + (y1 - y0) * t < map.heightAt(x, z) + top) return false;
    }
    return true;
  }

  /** How far up whatever stands on a tile is in the way (0 = nothing there). */
  obstacle(tile: number): number {
    const { map } = this.sim;
    if (map.relief) return map.top[tile] * TOP_STEP;
    const b = map.blocked[tile];
    if (b === Block.Terrain) return map.tiles[tile] === Tile.Water ? 0 : ROCK_TOP;
    if (b !== Block.Structure && b !== Block.Gate) return 0;
    const s = this.sim.structureById(map.structAt[tile]);
    return s ? structureTop(s.kind) : 2.2;
  }

  /** How far along a direction eyes `h0` above (x0, z0) can follow the ground before something hides it. */
  clearRun(x0: number, z0: number, h0: number, angle: number, far: number): number {
    const { map } = this.sim;
    const [dx, dz] = [Math.sin(angle), Math.cos(angle)];
    const y0 = map.heightAt(x0, z0) + h0;
    const own = Math.floor(z0) * map.width + Math.floor(x0);
    let steepest = -Infinity;
    for (let t = 0.35; t < far; t += 0.35) {
      const x = x0 + dx * t;
      const z = z0 + dz * t;
      if (!map.inBounds(Math.floor(x), Math.floor(z))) return t - 0.35;
      const g = map.heightAt(x, z);
      const tile = Math.floor(z) * map.width + Math.floor(x);
      let top = tile === own ? 0 : this.obstacle(tile);
      if (map.relief) {
        if (map.deck[tile] && t < 2.6 && map.onRoof(own, x0, y0, z0)) top = 0;
        if ((g + 0.55 - y0) / t < steepest) return t - 0.35;
        steepest = Math.max(steepest, (g + top - y0) / t);
        continue;
      }
      if (top > 0) steepest = Math.max(steepest, (g + top - y0) / t);
      // (Somebody standing there, about chest high.)
      if ((g + 0.55 - y0) / t < steepest) return t - 0.35;
    }
    return far;
  }

  /** Is (x, z) in soldier i's view right now, as far as light and distance go? */
  lookingAt(i: number, x: number, z: number): boolean {
    const u = this.sim.units;
    const dx = x - u.x[i];
    const dz = z - u.z[i];
    const d = Math.hypot(dx, dz);
    if (d > UNIT_TYPES[u.kind[i]].sight) return false;
    if (d > 0.5 && (dx * Math.sin(u.heading[i]) + dz * Math.cos(u.heading[i])) / d < Math.cos(VIEW_HALF)) return false;
    return this.sightline(u.x[i], u.z[i], u.elev[i] + EYE, x, z, 0.3);
  }

  /** Everyone and everything of `team` that could spot special forces. */
  watchers(team: number): Watcher[] {
    const { sim } = this;
    const u = sim.units;
    const out: Watcher[] = [];
    const [keen, reach] = sim.awareness.minds.has(team) ? [this.wits.keen, this.wits.reach] : [1, 1];
    for (let i = 0; i < u.count; i++) {
      // (Somebody with an arm round their neck has other things on their mind.)
      if (!u.alive[i] || u.owner[i] !== team || sim.hands.held[i] || sim.rooms.dazed[i]) continue;
      const t = UNIT_TYPES[u.kind[i]];
      if (!t.armed && !t.fly) continue;
      const alert = sim.awareness.level[i];
      const dull = sim.habits.dulled(i);
      out.push({
        unit: i,
        x: u.x[i],
        z: u.z[i],
        h: u.elev[i] + EYE,
        facing: u.heading[i],
        half: t.fly ? Math.PI : t.vehicle ? CREW_HALF : alert ? VIEW_ALERT : VIEW_HALF,
        // From up there a drone only picks special forces out of the ground clutter when it's nearly over them.
        sight: t.fly && !sim.scripted ? Math.min(t.sight, OVERHEAD) : t.sight * (1 + 0.12 * Math.min(u.elev[i], 3)),
        nv: t.nightVision,
        above: t.fly > 0,
        keen: t.fly ? (sim.scripted ? 12 : 1.2) : (alert === 2 ? 2 : alert ? 1.4 : 1) * keen * dull.keen,
        senses: !t.fly && !t.vehicle,
        reach: t.fly ? 1 : reach * dull.reach,
        ears: Math.hypot(u.x[i] - u.px[i], u.z[i] - u.pz[i]) > 0.02 ? FOOTFALLS : dull.ears,
      });
    }
    for (const s of sim.structures) {
      if (s.owner !== team) continue;
      const def = STRUCTURE_DEFS[s.kind];
      const gun = !!def.turret && sim.combat.crewed(s);
      if (!gun && !(def.camera && s.powered)) continue;
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      out.push({
        unit: -1,
        x: cx,
        z: cz,
        h: gun ? (def.deckH ?? 0) + 1 : (def.camera?.height ?? 2),
        facing: gun ? s.aim : this.beamAngle(s),
        half: gun ? GUN_HALF : CAMERA_HALF,
        sight: gun ? 15 : def.camera!.range,
        nv: gun ? 0.45 : 0.8,
        above: false,
        keen: 1.2 * keen,
        senses: false,
        reach,
        ears: 0,
      });
    }
    return out;
  }

  /** Is unit j still (0), walking or creeping (1), or running (2)? */
  private pace(j: number): number {
    const u = this.sim.units;
    const speed = Math.hypot(u.x[j] - u.px[j], u.z[j] - u.pz[j]) / TICK_SEC;
    if (speed > RUNNING && u.posture[j] === Posture.Stand) return 2;
    return speed > 0.3 || this.sim.tied(j) ? 1 : 0;
  }

  /** How far off somebody whose eyes are `h` above (x, z) sees unit j in tall grass or crops (no limit outside them). */
  private inGrass(j: number, x: number, z: number, h: number): number {
    const { map, units: u } = this.sim;
    if (!map.relief || u.layer[j] === 1 || !map.inBrush(u.x[j], u.z[j])) return Infinity;
    const t = UNIT_TYPES[u.kind[j]];
    if (t.vehicle || t.fly) return Infinity;
    const above = map.heightAt(x, z) + h - map.heightAt(u.x[j], u.z[j]) > BRUSH_ABOVE;
    return BRUSH_SIGHT[this.pace(j)][u.posture[j]] * (above ? 1.5 : 1);
  }

  /** On real ground: can this lookout make out unit j where it is? `range`: how far they see in this light. */
  private makesOut(o: Observer, j: number, range: number, y: number): boolean {
    const u = this.sim.units;
    const dx = Math.abs(o.x - u.x[j]);
    const dz = Math.abs(o.z - u.z[j]);
    if (dx > range || dz > range) return false;
    const d = Math.hypot(dx, dz);
    if (d > range) return false;
    if (o.above) return o.thermal || d <= this.inGrass(j, o.x, o.z, 9);
    const { map } = this.sim;
    if (d > this.inGrass(j, o.x, o.z, o.y - map.heightAt(o.x, o.z))) return false;
    return map.clearLine(o.x, o.y, o.z, u.x[j], y, u.z[j], LOOK_STEP);
  }

  /** How close stealthy unit j can come to a watcher from any side, seen or not, before they're heard. */
  earshotOf(w: Watcher, j: number): number {
    if (!w.senses) return 0;
    const { units, awareness, outfit } = this.sim;
    const tread = units.owner[j] === outfit.owner ? outfit.tread : 1;
    return EARSHOT[this.pace(j)] * EARSHOT_LOW[units.posture[j]] * Math.min(1, awareness.hush) * w.ears * tread;
  }

  /** How far off a watcher notices stealthy unit j beside its field of view. */
  sideReachOf(w: Watcher, j: number, reach: number): number {
    return w.senses && this.pace(j) > 0 ? reach * SIDE_REACH : 0;
  }

  /** How far a watcher makes out stealthy unit j in front of it where it is now, in tiles. */
  reachOf(w: Watcher, j: number): number {
    const u = this.sim.units;
    const moving = Math.abs(u.x[j] - u.px[j]) + Math.abs(u.z[j] - u.pz[j]) > 0.004;
    return this.reachAt(w, j, u.x[j], u.z[j], moving, this.pace(j), u.posture[j]);
  }

  /** In one of the mission's hiding places. */
  private laidUp(x: number, z: number): boolean {
    return !!this.sim.mission?.hides.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < HIDE_R ** 2);
  }

  private reachAt(w: Watcher, j: number, x: number, z: number, moving: boolean, pace: number, posture: number): number {
    const lit = this.lightAt(x, z);
    const dark = 1 - lit;
    if (w.above) return w.sight * (lit + dark * w.nv);
    if (!moving && this.laidUp(x, z)) return LAID_UP;
    const low = posture === Posture.Stand ? 1 : posture === Posture.Kneel ? 0.8 : 0.65;
    // The dark hides people; standing in a light doesn't, but somebody still has to be looking.
    const hide = 1 - (1 - this.stealthOf(j) * (moving ? 1 : 0.7)) * dark;
    const { haze } = this.sim;
    const far = Math.min(w.sight * (lit + dark * w.nv) * hide * low * (1 + (DAY_SIGHT - 1) * this.sim.cycle.daylight) * haze, this.inGrass(j, w.x, w.z, w.h));
    if (far < 4 && posture !== Posture.Stand && this.sim.map.inBrush(x, z)) return far * w.reach;
    return (w.senses ? Math.hypot(far, CLOSE[pace] * CLOSE_LOW[posture] * (0.5 + 0.5 * haze)) : far) * w.reach;
  }

  /** Set by `noticing`: was that by ear? */
  private byEar = 0;

  /** How fast watcher w is making out stealthy unit j right now (1 = seen after a second; 0 = no idea they're there). */
  noticing(w: Watcher, j: number): number {
    const u = this.sim.units;
    const x = u.x[j];
    const z = u.z[j];
    const dx = x - w.x;
    const dz = z - w.z;
    const d = Math.hypot(dx, dz);
    const front = this.reachOf(w, j);
    this.byEar = 0;
    if (d > front && d > EARSHOT[2]) return 0;
    const off = w.half >= Math.PI || d < 0.4 ? 0 : Math.acos(Math.max(-1, Math.min(1, (dx * Math.sin(w.facing) + dz * Math.cos(w.facing)) / d)));
    const ahead = off <= w.half;
    const reach = ahead ? front : off <= w.half + SIDE_VIEW ? this.sideReachOf(w, j, front) : 0;
    const ear = this.earshotOf(w, j);
    if (d > reach && d > ear) return 0;
    const open = w.above || this.sightline(w.x, w.z, w.h, x, z, u.elev[j] + TARGET_H[u.posture[j]]);
    let rate = 0;
    if (d <= reach && open) {
      const f = d / reach;
      rate = (w.keen * CATCHES[this.pace(j)] * (ahead ? 1 : 0.7)) / (NOTICE_NEAR + (NOTICE_FAR - NOTICE_NEAR) * f * f);
    }
    // Whichever way they face, somebody too close is heard. (Not as far through a wall.)
    const near = Math.hypot(d, u.elev[j] + EYE - w.h) / (ear * (open ? 1 : 0.5));
    const heard = near < 1 ? w.keen * (0.5 + 1.1 * (1 - near)) : 0;
    if (heard > rate) this.byEar = 1;
    return Math.max(rate, heard);
  }

  /** The same for somebody planning ahead: how fast w would make out unit j creeping past (x, z)? */
  creeping(w: Watcher, j: number, x: number, z: number): number {
    const dx = x - w.x;
    const dz = z - w.z;
    const d = Math.hypot(dx, dz);
    const front = this.reachAt(w, j, x, z, true, 1, Posture.Kneel);
    const ear = w.senses ? EARSHOT[1] * EARSHOT_LOW[Posture.Kneel] * Math.min(1, this.sim.awareness.hush) * w.ears : 0;
    if (d > front && d > ear) return 0;
    const off = w.half >= Math.PI || d < 0.4 ? 0 : Math.acos(Math.max(-1, Math.min(1, (dx * Math.sin(w.facing) + dz * Math.cos(w.facing)) / d)));
    const ahead = off <= w.half;
    const reach = ahead ? front : off <= w.half + SIDE_VIEW && w.senses ? front * SIDE_REACH : 0;
    if (d > reach && d > ear) return 0;
    const open = w.above || this.sightline(w.x, w.z, w.h, x, z, TARGET_H[Posture.Kneel]);
    const f = d / (reach || 1);
    const seen = d <= reach && open ? (w.keen * (ahead ? 1 : 0.7)) / (NOTICE_NEAR + (NOTICE_FAR - NOTICE_NEAR) * f * f) : 0;
    const near = d / (ear * (open ? 1 : 0.5) || 1e-6);
    return Math.max(seen, near < 1 ? w.keen * (0.5 + 1.1 * (1 - near)) : 0);
  }

  /** Special forces: `team` builds up suspicion of unit j while anybody notices it. Returns whether it's seen. */
  private suspect(team: number, j: number, watchers: readonly Watcher[], given: boolean, traced = 0): boolean {
    const { sim } = this;
    const u = sim.units;
    const n = this.notice[team];
    const was = n[j];
    const x = u.x[j];
    const z = u.z[j];
    let rate = 0;
    let best: Watcher | null = null;
    let heard = 0;
    for (const w of watchers) {
      const r = this.noticing(w, j);
      if (r > rate) {
        rate = r;
        best = w;
        heard = this.byEar;
      }
    }
    if (given) rate = Math.max(rate, 1e3);
    else rate = Math.max(rate, traced);
    const dt = VISION_TICKS * TICK_SEC;
    n[j] = rate > 0 ? Math.min(NOTICE_MAX, was + rate * dt) : Math.max(0, was - dt / FORGET_SEC);
    if (best && (rate > 0 || this.eye[j] === -2)) {
      this.eye[j] = best.unit;
      this.heard[j] = heard;
      this.eyeX[j] = best.x;
      this.eyeZ[j] = best.z;
    }
    if (was < 1 && n[j] >= 1) sim.awareness.spotted(team, j, best?.unit ?? -1, best?.x ?? x, best?.z ?? z);
    else if (best && best.unit >= 0) {
      if (was < CURIOUS && n[j] >= CURIOUS) sim.awareness.curious(best.unit, x, z);
      if (was < this.wits.checks && n[j] >= this.wits.checks) sim.awareness.check(best.unit, x, z);
    }
    return n[j] >= 1;
  }

  /** Working sensors and dogs of `team`. */
  sensors(team: number): Sensor[] {
    const out: Sensor[] = [];
    for (const s of this.sim.structures) {
      const def = STRUCTURE_DEFS[s.kind];
      if (s.owner !== team || !def.sensor || !(s.powered || def.sensor.kind === 'dogs')) continue;
      out.push({ x: s.tx + s.w / 2, z: s.tz + s.h / 2, range: def.sensor.range, dogs: def.sensor.kind === 'dogs' });
    }
    return out;
  }

  private computeDetection(): void {
    const sim = this.sim;
    const u = sim.units;
    const { map } = sim;
    const { relief } = map;
    const dayBoost = this.dayBoost;

    const teams = new Set<number>();
    for (let i = 0; i < u.count; i++) if (u.alive[i]) teams.add(u.owner[i]);
    for (const s of sim.structures) teams.add(s.owner);
    this.eye.fill(-2, 0, u.count);

    for (const team of teams) {
      const seen = this.seen[team];
      let watchers: Watcher[] | null = null;
      seen.fill(0);
      const observers = this.observers(team);
      const sensors = this.sensors(team);

      const eyes = relief ? spread(observers) : observers;
      for (let j = 0; j < u.count; j++) {
        if (!u.alive[j] || u.owner[j] === team || sim.devices.hidden(j) || sim.mission?.unseen(sim, j)) continue;
        const x = u.x[j];
        const z = u.z[j];
        const lit = this.lightAt(x, z);
        const dark = 1 - lit;
        const t = UNIT_TYPES[u.kind[j]];
        const moving = Math.abs(x - u.px[j]) + Math.abs(z - u.pz[j]) > 0.004;
        const sneaky = this.sneaks(j);
        const hide = t.stealth < 1 ? t.stealth * (moving ? 1 : 0.7) : 1;
        const stealth = 1 - (1 - hide) * dark;
        let found = false;
        if (this.reveal[j] > 0) {
          for (const o of observers) {
            if (Math.hypot(o.x - x, o.z - z) <= NOISE_RANGE) {
              found = true;
              break;
            }
          }
        }
        if (relief && !found && !sneaky) {
          const y = map.heightAt(x, z) + u.elev[j] + (t.fly ? 0.2 : t.vehicle ? VEHICLE_SHOWS : SHOWS[u.posture[j]]);
          const at = this.lastEye[team];
          const sees = (o: Observer): boolean => this.makesOut(o, j, o.sight * (lit + dark * o.nv) * (o.thermal ? 1 : stealth) * dayBoost, y);
          if (at[j] < eyes.length && sees(eyes[at[j]])) found = true;
          for (let k = 0; k < eyes.length && !found; k++) {
            if (!sees(eyes[k])) continue;
            found = true;
            at[j] = k;
          }
        } else if (!found && !sneaky) {
          for (const o of observers) {
            const range = o.sight * (lit + dark * o.nv) * (o.thermal ? 1 : stealth) * dayBoost;
            if (Math.abs(o.x - x) <= range && Math.abs(o.z - z) <= range && Math.hypot(o.x - x, o.z - z) <= range) {
              found = true;
              break;
            }
          }
        }
        let traced = 0;
        if (!found) {
          for (const s of sensors) {
            if (!s.dogs && !moving) continue;
            const d = Math.hypot(s.x - x, s.z - z);
            if (d > s.range) continue;
            // Outside missions, somebody creeping past isn't given away at once.
            if (sneaky && !sim.scripted) traced = Math.max(traced, scent(s, d, this.pace(j)));
            else found = true;
          }
        }
        if (sneaky) found = this.suspect(team, j, (watchers ??= this.watchers(team)), found, traced);
        else if (relief) {
          const n = this.linger[team];
          if (found) n[j] = Math.round(LINGER / (VISION_TICKS * TICK_SEC));
          else if (n[j] > 0) {
            n[j]--;
            found = true;
          }
        }
        if (found) seen[j] = 1;
      }
    }
  }
}

/** How fast dogs or a sensor get wind of somebody `d` tiles away (1 = found out after a second): creeping, walking or running. */
export function scent(s: Sensor, d: number, pace: number): number {
  const near = 1 - d / s.range;
  // (A dog smells you whether you move or not.)
  return s.dogs ? (0.2 + 1.4 * near * near) * [0.8, 0.8, 1.2][pace] : (0.25 + 1.1 * near) * [0.5, 0.7, 1.4][pace];
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
}

/** People standing together see much the same: one pair of eyes, the best, for every couple of tiles. */
function spread(all: readonly Observer[]): Observer[] {
  const at = new Map<number, Observer>();
  for (const o of all) {
    const key = (Math.floor(o.x / 2) * 512 + Math.floor(o.z / 2)) * 64 + (o.above ? 63 : Math.max(0, Math.min(62, Math.round(o.y * 1.5) + 8)));
    const other = at.get(key);
    if (!other || o.sight * (1 + o.nv) > other.sight * (1 + other.nv) || (o.thermal && !other.thermal)) at.set(key, o);
  }
  return [...at.values()];
}
