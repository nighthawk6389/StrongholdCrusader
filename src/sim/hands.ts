import type { Body } from './awareness';
import { TICK_RATE, TICK_SEC } from './clock';
import type { Sim } from './sim';
import { Act, MAX_UNITS, Order, Posture } from './units';
import { UnitKind } from './unitTypes';

/**
 * Quiet work without a gun, for a soldier under direct control: grab a guard from behind, drag a body out of sight,
 * throw a stone so that somebody goes and looks.
 */

/** How close behind somebody you have to be, and how long it takes (special forces, anybody else). */
const GRAB_REACH = 1.5;
const GRAB_SEC = 1.05;
const GRAB_SEC_OTHERS = 1.8;
/** Coming at them from this side of straight ahead still works (cosine): past the shoulder. */
const FROM_BEHIND = 0.15;
/** Held close in front (tiles). */
const HOLD = 0.24;

/** How close you have to be to a body to take hold of it (once it has come to rest), and how far behind it drags. */
const BODY_REACH = 1.25;
const SETTLE = 1.5 * TICK_RATE;
const TOW = 0.82;
/** How fast you go with one, against walking. */
export const DRAG_SPEED = 0.5;

/** A stone: how far it goes, how far off it's heard, and how soon the next can follow. */
export const THROW_RANGE = 14;
const CLINK = 9;
const THROW_TICKS = 1.6 * TICK_RATE;

interface Stone {
  x: number;
  z: number;
  owner: number;
  /** Tick it lands. */
  at: number;
}

export class Hands {
  /** Whom each soldier has hold of (unit + 1; 0 = nobody), and since how many seconds; and by whom each is held. */
  readonly grab = new Int32Array(MAX_UNITS);
  readonly held = new Int32Array(MAX_UNITS);
  readonly time = new Float32Array(MAX_UNITS);
  /** The body each soldier is dragging (its id; 0 = none). */
  readonly drag = new Int32Array(MAX_UNITS);
  /** Tick from which each can throw again. */
  readonly next = new Int32Array(MAX_UNITS);
  readonly stones: Stone[] = [];

  constructor(private readonly sim: Sim) {}

  onSpawn(i: number): void {
    if (i < 0) return;
    this.grab[i] = this.held[i] = this.time[i] = this.drag[i] = this.next[i] = 0;
  }

  /** In somebody's grip, or busy with somebody in theirs. */
  busy(i: number): boolean {
    return this.grab[i] !== 0 || this.held[i] !== 0;
  }

  // ------------------------------------------------------------------ what can be done

  private onFoot(i: number): boolean {
    return this.sim.tactics.eligible(i) && !this.sim.devices.hidden(i) && !this.sim.ropes.busy(i);
  }

  /** The guard soldier i could take down right now, or -1. */
  victim(i: number): number {
    const { sim } = this;
    const u = sim.units;
    if (!this.onFoot(i) || this.drag[i] || this.busy(i)) return -1;
    let best = -1;
    let bestD = GRAB_REACH;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === u.owner[i] || u.owner[j] === 0 || u.layer[j] !== u.layer[i]) continue;
      const dx = u.x[j] - u.x[i];
      const dz = u.z[j] - u.z[i];
      if (Math.abs(dx) > GRAB_REACH || Math.abs(dz) > GRAB_REACH) continue;
      const d = Math.hypot(dx, dz);
      if (d >= bestD || Math.abs(u.elev[j] - u.elev[i]) > 0.6) continue;
      if (u.kind[j] === UnitKind.Commander || !this.onFoot(j) || this.held[j] || !sim.awareness.unaware(j, i)) continue;
      // From behind (or any side, if they're asleep), and looking at them.
      if (d > 0.2 && !sim.habits.asleep(j) && !sim.rooms.dazed[j] && (-dx * Math.sin(u.heading[j]) - dz * Math.cos(u.heading[j])) / d > FROM_BEHIND) continue;
      if (d > 0.5 && (dx * Math.sin(u.heading[i]) + dz * Math.cos(u.heading[i])) / d < 0.3) continue;
      if (!sim.vision.sightline(u.x[i], u.z[i], u.elev[i] + 0.7, u.x[j], u.z[j], u.elev[j] + 0.7)) continue;
      bestD = d;
      best = j;
    }
    return best;
  }

  /** The body soldier i could take hold of: near, and in front of them. */
  private body(i: number): Body | null {
    const { sim } = this;
    const u = sim.units;
    if (!this.onFoot(i)) return null;
    let best: Body | null = null;
    let bestD = BODY_REACH;
    for (const b of sim.awareness.bodies) {
      if (b.by || b.layer !== u.layer[i] || sim.tick - b.at < SETTLE) continue;
      const dx = b.x - u.x[i];
      const dz = b.z - u.z[i];
      const d = Math.hypot(dx, dz);
      if (d >= bestD || (d > 0.45 && (dx * Math.sin(u.heading[i]) + dz * Math.cos(u.heading[i])) / d < 0.5)) continue;
      bestD = d;
      best = b;
    }
    return best;
  }

  /** The body soldier i is dragging, if any. */
  dragging(i: number): Body | null {
    const id = this.drag[i];
    return id ? (this.sim.awareness.bodies.find((b) => b.id === id) ?? null) : null;
  }

  /** What the Use key would do, before anything else (`first`) or if there's nothing better. */
  offer(i: number, first: boolean): string | null {
    if (first) {
      const b = this.dragging(i);
      if (b) return this.sim.awareness.wellHidden(b) ? 'Leave them here: well hidden' : 'Leave them here: easy to find';
      return this.victim(i) >= 0 ? 'Take them down' : null;
    }
    return this.body(i) ? 'Drag the body away' : null;
  }

  /** How far along soldier i is with a takedown, or null. */
  progress(i: number): { doing: string; k: number } | null {
    return this.grab[i] ? { doing: 'Taking them down', k: Math.min(1, this.time[i] / this.sec(i)) } : null;
  }

  private sec(i: number): number {
    const { outfit, units } = this.sim;
    return (this.sim.vision.sneaks(i) ? GRAB_SEC : GRAB_SEC_OTHERS) * (units.owner[i] === outfit.owner ? outfit.grip : 1);
  }

  // ------------------------------------------------------------------ doing it

  use(i: number, first: boolean): boolean {
    const u = this.sim.units;
    if (first) {
      if (this.drag[i]) {
        this.drop(i);
        return true;
      }
      const j = this.victim(i);
      if (j < 0) return false;
      this.grab[i] = j + 1;
      this.held[j] = i + 1;
      this.time[i] = 0;
      for (const k of [i, j]) {
        u.vx[k] = u.vz[k] = 0;
        u.posture[k] = Posture.Stand;
      }
      u.target[j] = -1;
      this.sim.awareness.lookUntil[j] = 0;
      this.sim.tactics.act(j, Act.Flinch);
      this.tell('grab', i, j);
      return true;
    }
    const b = this.body(i);
    if (!b) return false;
    b.by = i + 1;
    this.drag[i] = b.id;
    this.tell('lift', i);
    return true;
  }

  /** Let go of a body. */
  drop(i: number): void {
    const b = this.dragging(i);
    this.drag[i] = 0;
    if (!b) return;
    b.by = 0;
    this.tell('drop', i);
  }

  private tell(what: 'grab' | 'down' | 'loose' | 'lift' | 'drop', i: number, j = i): void {
    const u = this.sim.units;
    this.sim.emit({ type: 'hands', what, unit: i, owner: u.owner[i], x: u.x[j], z: u.z[j] });
  }

  /** Throw a stone at the spot the crosshair is on (or as far that way as it will go). */
  toss(i: number, aim: { yaw: number; pitch?: number; ex?: number; ey?: number; ez?: number }): boolean {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    if (!this.onFoot(i) || this.busy(i) || this.drag[i] || sim.devices.on[i] || sim.tick < this.next[i]) return false;
    const y = map.heightAt(u.x[i], u.z[i]) + u.elev[i];
    const g = sim.combat.groundPoint(aim.ex ?? u.x[i], aim.ey ?? y + 1.1, aim.ez ?? u.z[i], aim.yaw, aim.pitch ?? 0, THROW_RANGE + 6);
    let [dx, dz] = g ? [g.x - u.x[i], g.z - u.z[i]] : [Math.sin(aim.yaw) * THROW_RANGE, Math.cos(aim.yaw) * THROW_RANGE];
    const d = Math.hypot(dx, dz) || 1;
    const far = Math.min(THROW_RANGE, Math.max(1.5, d));
    dx *= far / d;
    dz *= far / d;
    const x = Math.min(Math.max(u.x[i] + dx, 0.6), map.width - 0.6);
    const z = Math.min(Math.max(u.z[i] + dz, 0.6), map.height - 0.6);
    const flight = 0.5 + far * 0.05;
    this.next[i] = sim.tick + THROW_TICKS;
    this.stones.push({ x, z, owner: u.owner[i], at: sim.tick + Math.round(flight * TICK_RATE) });
    u.act[i] = Act.Throw;
    u.actTick[i] = sim.tick;
    sim.emit({ type: 'stone', unit: i, owner: u.owner[i], fromX: u.x[i], fromY: y + 1, fromZ: u.z[i], toX: x, toY: map.heightAt(x, z), toZ: z, flight });
    return true;
  }

  // ------------------------------------------------------------------ every tick

  /** They're loose, and they know. */
  private slip(i: number, j: number): void {
    const { sim } = this;
    const u = sim.units;
    this.grab[i] = this.held[j] = 0;
    if (!u.alive[j]) return;
    this.tell('loose', i, j);
    sim.awareness.alarm(j, u.x[i], u.z[i]);
    sim.awareness.shout(u.owner[j], u.x[j], u.z[j], u.x[i], u.z[i], 12);
  }

  /** Hit while holding on to somebody: that's them loose. */
  hurt(i: number): void {
    if (this.grab[i]) this.slip(i, this.grab[i] - 1);
  }

  update(): void {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    for (let i = 0; i < u.count; i++) {
      if (this.held[i] && (!u.alive[i] || this.grab[this.held[i] - 1] !== i + 1)) this.held[i] = 0;
      if (this.drag[i]) this.haul(i);
      if (!this.grab[i]) continue;
      const j = this.grab[i] - 1;
      if (!u.alive[i] || !u.alive[j] || Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]) > GRAB_REACH + 0.5) {
        this.slip(i, j);
        continue;
      }
      // Close up behind them.
      const [hx, hz] = [Math.sin(u.heading[j]), Math.cos(u.heading[j])];
      const [x, z] = [u.x[i] + (u.x[j] - hx * HOLD - u.x[i]) * 0.3, u.z[i] + (u.z[j] - hz * HOLD - u.z[i]) * 0.3];
      if (map.walkableAt(x, z, u.layer[i], u.owner[i])) {
        u.x[i] = x;
        u.z[i] = z;
      }
      u.heading[i] = Math.atan2(u.x[j] - u.x[i], u.z[j] - u.z[i]);
      this.time[i] += TICK_SEC;
      if (this.time[i] < this.sec(i)) continue;
      this.grab[i] = this.held[j] = 0;
      this.tell('down', i, j);
      sim.combat.damageUnit(j, 1e6, i, true, true);
    }
    for (let k = this.stones.length - 1; k >= 0; k--) {
      const s = this.stones[k];
      if (sim.tick < s.at) continue;
      this.stones.splice(k, 1);
      sim.emit({ type: 'hands', what: 'clink', unit: -1, owner: s.owner, x: s.x, z: s.z });
      sim.awareness.lure(s.owner, s.x, s.z, CLINK * Math.min(1, sim.awareness.hush));
    }
  }

  /** The body follows by the shoulders. */
  private haul(i: number): void {
    const u = this.sim.units;
    const b = this.dragging(i);
    if (!b || !u.alive[i] || u.order[i] !== Order.Control || !this.onFoot(i)) return this.drop(i);
    const dx = b.x - u.x[i];
    const dz = b.z - u.z[i];
    const d = Math.hypot(dx, dz);
    if (d > TOW) {
      b.x = u.x[i] + (dx / d) * TOW;
      b.z = u.z[i] + (dz / d) * TOW;
    }
    b.layer = u.layer[i];
    b.elev = u.elev[i];
  }

  hash(mix: (v: number) => void): void {
    const u = this.sim.units;
    mix(this.stones.length);
    for (let i = 0; i < u.count; i++) if (this.grab[i] || this.drag[i]) mix(i * 4096 + this.grab[i] * 3 + this.drag[i]);
  }
}
