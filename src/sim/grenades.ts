import { TICK_RATE, TICK_SEC } from './clock';
import { TOP_STEP } from './map';
import type { Sim } from './sim';
import { Act, MAX_UNITS, Order } from './units';
import { UNIT_TYPES } from './unitTypes';

/** How far a flashbang and a grenade can be thrown (tiles), and how long each takes to go off (ticks). */
export const FLASH_RANGE = 8;
export const FRAG_RANGE = 9.5;
const FUSE = { flash: Math.round(1.25 * TICK_RATE), frag: Math.round(2.5 * TICK_RATE) };
/** How far a flashbang works, and a grenade kills. */
export const FLASH_REACH = 5;
export const FRAG_REACH = 3.6;
const FRAG_DAMAGE = 150;
/** Lying flat, or on a knee, less of it finds you. */
const LOW = [1, 0.85, 0.55];
/** Seconds somebody who looks straight at a flashbang is out of action, and how much of that is left for our own, who knew it was coming. */
const DAZE = 4;
const WARNED = 0.2;
/** Ticks before the same soldier throws another. */
const AGAIN = 2 * TICK_RATE;
/** Gravity (tiles/s²; a tile is two metres), how hard an arm throws, and how much further up than you look it goes. */
const G = 4.9;
const ARM = 6.9;
const LOFT = 0.32;
/** How high above the hand it goes at the top: through a window, over a yard wall, onto a roof. */
const PEAKS = [0.25, 0.8, 1.7, 2.6];
/** Bouncing: what's left of its speed after hitting a wall, and the ground. */
const WALL = 0.35;
const GROUND = 0.3;
const STEPS = 3;
/** It leaves the hand this high up. */
const HAND = 0.85;
/** People who see one land run for it: how far off it worries them, and how far they go. */
const WORRY = 4;
const SAFE = 4.3;
/** How long it takes them to see what it is (ticks): at least, and up to this much more. */
const WAKE = 6;
const SLOW = 10;

export type Thrown = 'flash' | 'frag';

export interface Live {
  id: number;
  kind: Thrown;
  owner: number;
  by: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Tick it goes off, and the tick it first touched the ground (0 = in the air). */
  at: number;
  down: number;
}

interface Dash {
  /** What it was running from. */
  from: number;
  /** What they were doing. */
  order: number;
  x: number;
  z: number;
  layer: number;
}

/** Off to throw one from closer by. */
interface Errand {
  kind: Thrown;
  x: number;
  z: number;
  layer: number;
  until: number;
}

/**
 * Flashbangs and grenades: thrown in an arc, bounced off walls, rolled along the floor. A flashbang blinds and deafens;
 * a grenade kills, on both sides, whoever is near it with nothing in between. People who see one land run for it.
 */
export class Grenades {
  /** How many of each every soldier has left. */
  readonly flash = new Uint8Array(MAX_UNITS);
  readonly frag = new Uint8Array(MAX_UNITS);
  readonly live: Live[] = [];
  private readonly next = new Int32Array(MAX_UNITS);
  private readonly dashes = new Map<number, Dash>();
  private readonly errands = new Map<number, Errand>();
  private nextId = 1;

  constructor(private readonly sim: Sim) {}

  onSpawn(i: number): void {
    this.flash[i] = this.frag[i] = this.next[i] = 0;
    this.dashes.delete(i);
    this.errands.delete(i);
  }

  ordered(ids: readonly number[]): void {
    for (const i of ids) {
      this.dashes.delete(i);
      this.errands.delete(i);
    }
  }

  // ------------------------------------------------------------------ in the air

  /** Is there something solid at this point? */
  private solid(x: number, y: number, z: number): boolean {
    const { map } = this.sim;
    const [tx, tz] = [Math.floor(x), Math.floor(z)];
    if (!map.inBounds(tx, tz)) return true;
    const tile = map.idx(tx, tz);
    if (map.storey(tile, x, y, z) === 3) return true;
    if (map.tall[tile]) return map.solidAt(tile, x, y, z);
    const up = map.top[tile] * TOP_STEP;
    return up > 0 && y < map.heightAt(x, z) + up && !(map.lid[tile] > 0 && map.storey(tile, x, y, z) === 2);
  }

  /** The height it comes to rest at: the ground, or the roof if it's above that. */
  private floor(x: number, y: number, z: number): number {
    const { map } = this.sim;
    const g = map.heightAt(x, z);
    const tile = map.idx(Math.floor(x), Math.floor(z));
    if (map.tall[tile]) return g + map.floorUnder(tile, y - g);
    return map.deck[tile] && y > g + map.deckH[tile] - 0.12 ? g + map.deckH[tile] : g;
  }

  /** How hard and which way to throw for it to come down at (x, y, z), and how long that takes; null if something is in the way. */
  private lob(x0: number, y0: number, z0: number, x: number, y: number, z: number): { vx: number; vy: number; vz: number; t: number } | null {
    const d = Math.hypot(x - x0, z - z0);
    for (const peak of PEAKS) {
      const top = Math.max(y0, y) + peak * Math.min(1, 0.35 + d / 6) - y0;
      const vy = Math.sqrt(2 * G * top);
      const t = vy / G + Math.sqrt((2 * (top + y0 - y)) / G);
      const [vx, vz] = [(x - x0) / t, (z - z0) / t];
      const n = Math.max(4, Math.ceil((d + top) / (this.sim.map.upper.length ? 0.09 : 0.16)));
      let ok = true;
      for (let k = 1; k < n && ok; k++) {
        const s = (k / n) * t;
        ok = !this.solid(x0 + vx * s, y0 + vy * s - (G * s * s) / 2, z0 + vz * s);
      }
      if (ok) return { vx, vy, vz, t };
    }
    return null;
  }

  private hand(i: number): number {
    const { map, units: u } = this.sim;
    return map.heightAt(u.x[i], u.z[i]) + u.elev[i] + HAND - u.posture[i] * 0.2;
  }

  /** The height of whatever somebody means by (x, z): the floor of the room or the street, the roof (layer 1), or a floor further up. */
  height(x: number, z: number, layer = 0): number {
    const { map } = this.sim;
    const tile = map.idx(Math.floor(x), Math.floor(z));
    return map.heightAt(x, z) + (layer > 1 ? map.floorAt(layer, tile) : layer && map.deck[tile] ? map.deckH[tile] : 0) + 0.06;
  }

  private ready(i: number, kind: Thrown): boolean {
    const { sim } = this;
    return this[kind][i] > 0 && sim.units.alive[i] === 1 && !sim.rooms.dazed[i] && sim.tick >= this.next[i] && sim.tactics.eligible(i) && !sim.ropes.busy(i);
  }

  /** Could soldier i get one to land at (x, z) from where they stand? */
  canThrow(i: number, x: number, z: number, kind: Thrown = 'flash', layer = 0): boolean {
    const u = this.sim.units;
    if (!this.ready(i, kind) || Math.hypot(x - u.x[i], z - u.z[i]) > (kind === 'frag' ? FRAG_RANGE : FLASH_RANGE) + 0.5) return false;
    return this.lob(u.x[i], this.hand(i), u.z[i], x, this.height(x, z, layer), z) !== null;
  }

  private release(i: number, kind: Thrown, v: { vx: number; vy: number; vz: number }, fuse = FUSE[kind]): void {
    const { sim } = this;
    const u = sim.units;
    this[kind][i]--;
    this.next[i] = sim.tick + AGAIN;
    this.live.push({ id: this.nextId++, kind, owner: u.owner[i], by: i, x: u.x[i], y: this.hand(i), z: u.z[i], vx: v.vx, vy: v.vy, vz: v.vz, at: sim.tick + fuse, down: 0 });
    u.act[i] = Act.Throw;
    u.actTick[i] = sim.tick;
    if (u.order[i] !== Order.Control) u.heading[i] = Math.atan2(v.vx, v.vz);
    sim.emit({ type: 'thrown', unit: i, owner: u.owner[i], kind, x: u.x[i], z: u.z[i] });
  }

  /** Throw one so that it lands at (x, z). `held`: ticks it was held on to first, so that there's less time to run. */
  throwAt(i: number, x: number, z: number, kind: Thrown = 'flash', layer = 0, held = 0): boolean {
    const u = this.sim.units;
    if (!this.ready(i, kind)) return false;
    const y0 = this.hand(i);
    const v = this.lob(u.x[i], y0, u.z[i], x, this.height(x, z, layer), z);
    const d = Math.hypot(x - u.x[i], z - u.z[i]);
    this.release(i, kind, v ?? { vx: (x - u.x[i]) * 1.4, vy: Math.min(2, d * 0.4), vz: (z - u.z[i]) * 1.4 }, FUSE[kind] - held);
    return true;
  }

  /** The player's own throw: the way they're looking, and a bit up. */
  aimed(i: number, aim: { yaw: number; pitch?: number }, kind: Thrown): boolean {
    const { sim } = this;
    if (!this[kind][i] || sim.tick < this.next[i] || sim.ropes.busy(i) || sim.hands.busy(i)) return false;
    this.release(i, kind, this.throwing(aim));
    return true;
  }

  private throwing(aim: { yaw: number; pitch?: number }): { vx: number; vy: number; vz: number } {
    const pitch = Math.min(1.1, (aim.pitch ?? 0) + LOFT);
    // (Looking down at your feet drops it rather than slamming it on the floor.)
    const speed = ARM * (pitch < 0 ? Math.max(0.35, 1 + pitch * 1.6) : 1);
    const flat = Math.cos(pitch) * speed;
    return { vx: Math.sin(aim.yaw) * flat, vy: Math.sin(pitch) * speed, vz: Math.cos(aim.yaw) * flat };
  }

  /** Where one would go if soldier i threw it now, looking that way: every so often a point, up to where it lies still. */
  path(i: number, aim: { yaw: number; pitch?: number }, kind: Thrown): { x: number; y: number; z: number }[] {
    const u = this.sim.units;
    const v = this.throwing(aim);
    const b: Live = { id: 0, kind, owner: u.owner[i], by: i, x: u.x[i], y: this.hand(i), z: u.z[i], ...v, at: 0, down: 0 };
    const out = [{ x: b.x, y: b.y, z: b.z }];
    for (let k = 0; k < FUSE[kind]; k++) {
      this.fly(b, true);
      if (!b.down || Math.hypot(b.vx, b.vz) > 0.3) out.push({ x: b.x, y: b.y, z: b.z });
    }
    return out;
  }

  /** Told to from above: whoever can get one there does it; failing that, the nearest one with any left goes closer. */
  order(ids: readonly number[], x: number, z: number, kind: Thrown, layer: number): number {
    const { sim } = this;
    const u = sim.units;
    const far = (i: number): number => Math.hypot(u.x[i] - x, u.z[i] - z);
    const have = ids.filter((i) => u.alive[i] && this[kind][i] > 0 && u.order[i] !== Order.Control && sim.tactics.eligible(i)).sort((a, b) => far(a) - far(b) || a - b);
    if (!have.length) return -1;
    // (Not one who'd be standing in it.)
    const keep = kind === 'frag' ? FRAG_REACH : 1.5;
    const who = have.find((i) => far(i) > keep && this.canThrow(i, x, z, kind, layer)) ?? have.find((i) => this.canThrow(i, x, z, kind, layer));
    if (who !== undefined) {
      this.throwAt(who, x, z, kind, layer);
      return who;
    }
    const i = have[0];
    if (!sim.setDestination(i, x, z, layer > 1 ? layer : 0)) return -1;
    u.order[i] = Order.Move;
    this.errands.set(i, { kind, x, z, layer, until: sim.tick + 20 * TICK_RATE });
    return i;
  }

  // ------------------------------------------------------------------ going off

  private burst(b: Live): void {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    const y = b.y + 0.3;
    const flash = b.kind === 'flash';
    const reach = flash ? FLASH_REACH : FRAG_REACH;
    sim.emit({ type: flash ? 'flashbang' : 'frag', owner: b.owner, x: b.x, y, z: b.z });
    for (let j = 0; j < u.count; j++) {
      const t = UNIT_TYPES[u.kind[j]];
      if (!u.alive[j] || t.fly || (flash && t.vehicle)) continue;
      const [dx, dz] = [b.x - u.x[j], b.z - u.z[j]];
      const feet = map.heightAt(u.x[j], u.z[j]) + u.elev[j];
      const d = Math.hypot(dx, dz, flash ? 0 : (feet + 0.3 - y) * 0.8);
      if (d > reach) continue;
      const open = map.clearLine(b.x, y, b.z, u.x[j], feet + (flash ? 0.75 : 0.55), u.z[j], 0.2);
      if (!open && map.upper.length && map.floorsApart(b.x, y, b.z, u.x[j], feet + 0.3, u.z[j])) continue;
      if (!flash) {
        const dmg = FRAG_DAMAGE * (1 - (0.6 * d) / reach) * (open ? 1 : 0.12) * LOW[u.posture[j]];
        const foe = u.owner[j] !== b.owner;
        sim.combat.damageUnit(j, dmg, foe && u.isAlive(b.by) ? b.by : -1, true);
        if (open && u.alive[j]) sim.rooms.dazed[j] = Math.max(sim.rooms.dazed[j], Math.round(0.9 * (1 - d / reach) * TICK_RATE));
        continue;
      }
      if (!open) continue;
      const facing = d < 0.3 ? 1 : (dx * Math.sin(u.heading[j]) + dz * Math.cos(u.heading[j])) / d;
      const full = (1 - 0.5 * (d / reach)) * (0.6 + 0.4 * Math.max(0, facing));
      // Our own were told; whoever the player is steering has to look away for themselves.
      const warned = u.owner[j] === b.owner && u.order[j] !== Order.Control ? WARNED : 1;
      const ticks = Math.round(DAZE * full * warned * TICK_RATE);
      sim.rooms.dazed[j] = Math.max(sim.rooms.dazed[j], ticks);
      if (warned < 1) continue;
      u.target[j] = -1;
      sim.tactics.act(j, Act.Flinch);
      if (sim.awareness.minds.has(u.owner[j]) && u.owner[j] !== b.owner) sim.awareness.alarm(j, b.x, b.z);
    }
    if (!flash) {
      for (const s of [...sim.structures]) if (s.owner !== b.owner && s.owner !== 0 && Math.hypot(s.tx + s.w / 2 - b.x, s.tz + s.h / 2 - b.z) < reach * 0.6) sim.damageStructure(s, 25, true);
      if (map.relief) map.clearBrush(b.x, b.z, 1.6);
    }
    sim.awareness.shot(-1, b.owner, b.x, b.z, false);
  }

  /** One tick of flying, bouncing and rolling. */
  private fly(b: Live, trial = false): void {
    const dt = TICK_SEC / STEPS;
    for (let n = 0; n < STEPS; n++) {
      if (b.down && Math.hypot(b.vx, b.vz) < 0.15 && Math.abs(b.vy) < 0.4) return;
      b.vy -= G * dt;
      const [x, z] = [b.x + b.vx * dt, b.z + b.vz * dt];
      if (!this.solid(x, b.y, z)) [b.x, b.z] = [x, z];
      else if (!this.solid(x, b.y, b.z)) {
        b.x = x;
        b.vz *= -WALL;
      } else if (!this.solid(b.x, b.y, z)) {
        b.z = z;
        b.vx *= -WALL;
      } else {
        b.vx *= -WALL;
        b.vz *= -WALL;
      }
      const y = b.y + b.vy * dt;
      const rest = this.floor(b.x, b.y, b.z) + 0.05;
      if (y <= rest) {
        if (!b.down) {
          b.down = Math.max(1, this.sim.tick);
          if (!trial) this.sim.emit({ type: 'clink', x: b.x, z: b.z, kind: b.kind });
        }
        b.y = rest;
        b.vy = Math.abs(b.vy) > 0.8 ? -b.vy * GROUND : 0;
        b.vx *= 0.62;
        b.vz *= 0.62;
      } else if (b.vy > 0 && this.solid(b.x, y, b.z)) b.vy = 0;
      else b.y = y;
    }
  }

  // ------------------------------------------------------------------ getting away from one

  /** Somewhere near that a grenade at (x, z) can't reach: round a corner if possible. */
  private away(i: number, b: Live): { x: number; z: number } | null {
    const { map, units: u } = this.sim;
    const [ux, uz] = [u.x[i], u.z[i]];
    let best: { x: number; z: number } | null = null;
    let bestScore = Infinity;
    for (let k = 0; k < 40; k++) {
      const a = k * 2.399;
      const r = 1 + (k / 40) * 3.6;
      const [x, z] = [Math.floor(ux + Math.sin(a) * r) + 0.5, Math.floor(uz + Math.cos(a) * r) + 0.5];
      if (!map.walkableAt(x, z, u.layer[i], u.owner[i])) continue;
      if (map.upper.length && !map.level(u.layer[i], map.idx(Math.floor(ux), Math.floor(uz)), map.idx(Math.floor(x), Math.floor(z)))) continue;
      const y = map.heightAt(ux, uz) + u.elev[i] + 0.45;
      // (Straight there: no time to go round by a door.)
      if (!map.clearLine(ux, y, uz, x, map.heightAt(x, z) + u.elev[i] + 0.45, z)) continue;
      const d = Math.hypot(x - b.x, z - b.z);
      const hidden = !map.clearLine(b.x, b.y + 0.25, b.z, x, map.heightAt(x, z) + u.elev[i] + 0.4, z);
      const score = Math.hypot(x - ux, z - uz) + (hidden ? 0 : Math.max(0, SAFE - d) * 2.2);
      if (score < bestScore) [best, bestScore] = [{ x, z }, score];
    }
    return best;
  }

  private warn(b: Live): void {
    const { sim } = this;
    const u = sim.units;
    const { map, tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || this.dashes.has(i) || u.order[i] === Order.Control || !sim.tactics.eligible(i) || sim.rooms.dazed[i] || sim.tied(i)) continue;
      if (Math.abs(u.x[i] - b.x) > WORRY || Math.abs(u.z[i] - b.z) > WORRY || Math.hypot(u.x[i] - b.x, u.z[i] - b.z) > WORRY) continue;
      if (tick - b.down !== WAKE + ((i * 7 + b.id * 3) % SLOW)) continue;
      if (map.upper.length && Math.abs(map.heightAt(u.x[i], u.z[i]) + u.elev[i] - b.y) > 1.2) continue;
      if (!map.clearLine(u.x[i], map.heightAt(u.x[i], u.z[i]) + u.elev[i] + 0.7, u.z[i], b.x, b.y + 0.1, b.z)) continue;
      const to = this.away(i, b);
      if (!to) continue;
      const was: Dash = { from: b.id, order: u.order[i], x: u.goalX[i], z: u.goalZ[i], layer: u.goalLayer[i] };
      if (!sim.setDestination(i, to.x, to.z, u.layer[i])) continue;
      u.order[i] = Order.Move;
      this.dashes.set(i, was);
      sim.emit({ type: 'bark', unit: i, owner: u.owner[i], text: 'Grenade!', loud: true });
    }
  }

  /** Is soldier i running from one just now? */
  dodging(i: number): boolean {
    return this.dashes.has(i);
  }

  /** Is there one lying near soldier i, and where? */
  near(i: number): Live | null {
    const u = this.sim.units;
    let best: Live | null = null;
    let d = FRAG_REACH + 1.6;
    for (const b of this.live) {
      const r = Math.hypot(b.x - u.x[i], b.z - u.z[i]);
      if (b.kind === 'frag' && r < d && Math.abs(b.y - this.sim.map.heightAt(b.x, b.z) - u.elev[i]) < 1.2) [best, d] = [b, r];
    }
    return best;
  }

  update(): void {
    const { sim } = this;
    const u = sim.units;
    for (let k = this.live.length - 1; k >= 0; k--) {
      const b = this.live[k];
      if (sim.tick >= b.at) {
        this.live.splice(k, 1);
        this.burst(b);
        continue;
      }
      this.fly(b);
      if (b.down && b.kind === 'frag') this.warn(b);
    }
    // Back to what they were doing.
    for (const [i, was] of this.dashes) {
      if (!u.alive[i]) this.dashes.delete(i);
      if (!u.alive[i] || this.live.some((b) => b.id === was.from)) continue;
      this.dashes.delete(i);
      if (was.order !== Order.Idle && was.order !== Order.Move) continue;
      if (was.order === Order.Idle) u.order[i] = Order.Idle;
      else if (sim.setDestination(i, was.x, was.z, was.layer)) u.order[i] = Order.Move;
    }
    for (const [i, e] of this.errands) {
      if (!u.alive[i] || sim.tick > e.until || u.order[i] === Order.Control) {
        this.errands.delete(i);
        continue;
      }
      if ((sim.tick + i) % 4 || !this.canThrow(i, e.x, e.z, e.kind, e.layer)) continue;
      this.errands.delete(i);
      u.order[i] = Order.Idle;
      u.vx[i] = u.vz[i] = 0;
      this.throwAt(i, e.x, e.z, e.kind, e.layer);
    }
  }

  hash(mix: (v: number) => void): void {
    for (const b of this.live) mix(b.id * 4096 + Math.round(b.x * 32) * 64 + Math.round(b.z * 32));
  }
}
