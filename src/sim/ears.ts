import { TICK_RATE, TICK_SEC } from './clock';
import type { Sim } from './sim';
import { MAX_UNITS, Posture } from './units';
import { UNIT_TYPES } from './unitTypes';

/** How far off somebody who stands still and listens hears steps: at a crouch, walking, and running. */
const STEPS = [3, 7, 11.5];
/** A door, opened quietly or not. */
const DOOR = [4, 10];
/** On the move yourself you hear this much less, and through a wall. */
const MOVING = 0.5;
const WALLED = 0.62;
/** This much faster than they usually go is running. */
const RUNNING = 1.12;
/** A guess is this far out for every tile it's away. */
const OFF = 0.13;
/** Not the same one again before this many ticks, and forgotten after so many. */
const AGAIN = Math.round(1.3 * TICK_RATE);
const KEPT = 14 * TICK_RATE;

export type Sound = 'steps' | 'door' | 'clatter';

/** Something one side has heard. */
export interface Trace {
  owner: number;
  what: Sound;
  /** About where. */
  x: number;
  z: number;
  at: number;
  /** The house it came out of (0 = none), and which floor of it (see `Layer`). */
  house: number;
  layer: number;
}

/**
 * What people hear in a town: steps behind a wall, a door down the street. Whoever stands still hears more; whoever
 * wants to stay unheard goes slowly. Only where there are houses to be heard through.
 */
export class Ears {
  readonly traces: Trace[] = [];
  private readonly next = new Int32Array(MAX_UNITS);

  constructor(private readonly sim: Sim) {}

  /** Does anybody of side `owner` hear something at (x, z) that carries this far? */
  private hears(owner: number, x: number, z: number, reach: number, up = 0): number {
    const { map, units: u, rooms } = this.sim;
    const floors = map.upper.length > 0;
    const y = map.heightAt(x, z) + (floors ? up : 0) + 0.6;
    let best = Infinity;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== owner || rooms.dazed[i] || UNIT_TYPES[u.kind[i]].fly) continue;
      // (Through a floor it's further than it looks.)
      const d = Math.hypot(u.x[i] - x, u.z[i] - z, floors ? (u.elev[i] - up) * 1.6 : 0);
      if (d >= reach || d >= best) continue;
      const still = Math.hypot(u.x[i] - u.px[i], u.z[i] - u.pz[i]) < 0.02;
      const far = reach * (still ? 1 : MOVING);
      if (d < far && (d < far * WALLED || map.clearLine(u.x[i], map.heightAt(u.x[i], u.z[i]) + u.elev[i] + 0.8, u.z[i], x, y, z, 0.5))) best = d;
    }
    return best;
  }

  /** Something made a noise. Whoever is near enough on the other side gets an idea of where. */
  private tell(owner: number, what: Sound, x: number, z: number, d: number, layer: number): void {
    const { sim } = this;
    const off = 0.4 + d * OFF;
    const [hx, hz] = [x + sim.rng.range(-off, off), z + sim.rng.range(-off, off)];
    const t: Trace = { owner, what, x: hx, z: hz, at: sim.tick, house: sim.map.indoors(x, z, layer), layer };
    this.traces.push(t);
    sim.emit({ type: 'heard', owner, what, x: hx, z: hz, layer });
  }

  door(i: number, x: number, z: number): void {
    const { units: u } = this.sim;
    const reach = DOOR[u.posture[i] === Posture.Stand ? 1 : 0];
    for (const owner of [1, 2]) {
      if (owner === u.owner[i] || this.sim.vision.isSeen(owner, i)) continue;
      const d = this.hears(owner, x, z, reach, u.elev[i]);
      if (d < Infinity) this.tell(owner, 'door', x, z, d, u.layer[i]);
    }
  }

  /** A stone in an alley, to make somebody look: `owner` is who's meant to hear it. */
  clatter(owner: number, x: number, z: number, reach = 14): boolean {
    const d = this.hears(owner, x, z, reach);
    if (d < Infinity) this.tell(owner, 'clatter', x, z, d, 0);
    return d < Infinity;
  }

  /** Has `owner` heard anybody on this floor of a house lately, close to (x, z)? */
  inside(owner: number, house: number, x: number, z: number, r: number, layer = 0): boolean {
    return this.traces.some((t) => t.owner === owner && t.house === house && t.layer === layer && Math.hypot(t.x - x, t.z - z) < r);
  }

  update(): void {
    const { sim } = this;
    const { tick, units: u } = sim;
    if (!sim.map.houses.length || tick % 5 !== 2) return;
    while (this.traces.length && tick - this.traces[0].at > KEPT) this.traces.shift();
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || tick < this.next[j]) continue;
      const t = UNIT_TYPES[u.kind[j]];
      if (t.fly || t.vehicle || !t.armed) continue;
      const speed = Math.hypot(u.x[j] - u.px[j], u.z[j] - u.pz[j]) / TICK_SEC;
      if (speed < 0.4) continue;
      const reach = STEPS[u.posture[j] !== Posture.Stand ? 0 : speed > RUNNING * t.speed ? 2 : 1];
      for (const owner of [1, 2]) {
        if (owner === u.owner[j] || sim.vision.isSeen(owner, j)) continue;
        const d = this.hears(owner, u.x[j], u.z[j], reach, u.elev[j]);
        if (d === Infinity) continue;
        this.next[j] = tick + AGAIN;
        this.tell(owner, 'steps', u.x[j], u.z[j], d, u.layer[j]);
      }
    }
  }

  hash(mix: (v: number) => void): void {
    mix(this.traces.length);
  }
}
