import { audio, type Listener } from '../audio/AudioEngine';
import type { Hum } from '../audio/hums';
import type { Sim } from '../sim/sim';
import { STRUCTURE_DEFS } from '../sim/structures';
import { UNIT_TYPES, UnitKind } from '../sim/unitTypes';

/** How far someone gets between two footfalls (tiles) at `speed`, for those whose boots aren't being watched. */
const stride = (speed: number): number => 0.35 + 0.19 * speed;
/** Footsteps of others carry this far when you're down there with them (half as loud at this distance, in tiles). */
const STEP_RANGE = 4.5;
/** From higher up than this nobody hears boots. */
const STEP_MAX_RANGE = 16;

/** The engine each vehicle has: recording, loudness, how far it carries, how fast to play it. */
const ENGINES: Partial<Record<number, { clip: Hum['clip']; gain: number; range: number; rate: number }>> = {
  [UnitKind.Tank]: { clip: 'tank', gain: 0.6, range: 1.3, rate: 0.95 },
  [UnitKind.ArmoredCar]: { clip: 'truck', gain: 0.6, range: 1, rate: 1.05 },
  [UnitKind.Truck]: { clip: 'truck', gain: 0.6, range: 1, rate: 0.9 },
  [UnitKind.Howitzer]: { clip: 'heavy', gain: 0.55, range: 1.1, rate: 0.95 },
  [UnitKind.Breacher]: { clip: 'heavy', gain: 0.6, range: 1.2, rate: 0.85 },
  [UnitKind.ReconDrone]: { clip: 'rotor', gain: 0.1, range: 0.8, rate: 1.12 },
  [UnitKind.StrikeDrone]: { clip: 'rotor', gain: 0.16, range: 1, rate: 0.86 },
};
const STANDING = { generator: { gain: 0.7, range: 0.7 }, fire: { gain: 0.6, range: 0.8 } };

/**
 * What the place sounds like, apart from things that happen (those are events: see Game.playSounds): boots, engines,
 * generators, burning fuel, dogs, wind and the night.
 */
export class Soundscape {
  private readonly lastX: Float32Array;
  private readonly lastZ: Float32Array;
  /** Until when somebody's boots report for themselves (s of `clock`). */
  private readonly own: Float32Array;
  private clock = 0;
  private tick = -1;
  private nextHums = 0;
  private nextBark = 20;
  private nextNose = 0;
  private L: Listener = { x: 0, z: 0, rx: 1, rz: 0, range: 10 };
  private controlled = -1;

  constructor(
    private sim: Sim,
    private player: number,
  ) {
    const n = sim.units.x.length;
    this.lastX = new Float32Array(n);
    this.lastZ = new Float32Array(n);
    this.own = new Float32Array(n);
  }

  /** A boot comes down, seen from close by; `hard` = on concrete, steel or planks. */
  foot(id: number, x: number, z: number, hard: boolean): void {
    this.own[id] = this.clock + 0.8;
    this.step(id, x, z, hard);
  }

  /** `pace`: game seconds per second (0 while the game waits). */
  update(dt: number, L: Listener, controlled: number, pace: number): void {
    if (!audio.ready) return;
    this.clock += dt;
    this.L = L;
    this.controlled = controlled;
    const { sim } = this;
    if (pace > 0 && sim.tick !== this.tick) {
      this.tick = sim.tick;
      this.walk();
    }
    if (this.clock >= this.nextHums) {
      this.nextHums = this.clock + 0.12;
      audio.setHums(pace > 0 ? this.hums(pace) : [], L);
      // The higher up, the more wind. A sandstorm drowns the crickets.
      const storm = Math.max(0, 1 - sim.haze);
      const high = Math.min(1, Math.max(0, L.range - 9) / 20);
      const night = Math.max(0, 1 - sim.cycle.daylight * 2.2);
      const calm = pace > 0 ? 1 : 0.6;
      audio.setAir((0.28 + high * 0.2 + storm * 1.3) * calm, night * (1 - high * 0.6) * Math.max(0, 1 - storm * 2) * calm);
    }
    if (pace > 0) this.dogs();
  }

  /** Can you hear what this one does without being told something you shouldn't know? */
  private heard(id: number): boolean {
    // With your own ears on the ground, yes, whoever it is. From above, only those you can see.
    return this.controlled >= 0 || this.sim.vision.isSeen(this.player, id);
  }

  private step(id: number, x: number, z: number, hard: boolean): void {
    const { L } = this;
    if (L.range > STEP_MAX_RANGE || !this.heard(id)) return;
    const u = this.sim.units;
    // Going slowly is going quietly.
    const speed = Math.hypot(u.vx[id], u.vz[id]);
    const care = Math.min(1, 0.25 + 0.75 * Math.max(0, (speed - 0.7) / 1.5));
    const mine = id === this.controlled;
    // From above everybody is far down there, and there are a lot of them.
    const gain = mine ? 0.85 : this.controlled >= 0 ? 1.1 : 0.5 * (9 / L.range) ** 2;
    audio.play(hard ? 'stepHard' : 'stepSand', mine ? undefined : { x, z }, mine ? undefined : { ...L, range: this.controlled >= 0 ? STEP_RANGE : 8 }, gain * care);
  }

  /** Footfalls of those too far off (or drawn too simply) for the renderer to watch their boots, by the distance they cover. */
  private walk(): void {
    const { L, lastX, lastZ } = this;
    if (L.range > STEP_MAX_RANGE) return;
    const u = this.sim.units;
    const reach = 15;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      const [x, z] = [u.x[i], u.z[i]];
      if (Math.abs(x - L.x) > reach || Math.abs(z - L.z) > reach) continue;
      const d = Math.hypot(x - lastX[i], z - lastZ[i]);
      if (d < stride(Math.hypot(u.vx[i], u.vz[i]))) continue;
      lastX[i] = x;
      lastZ[i] = z;
      if (d > 2 || this.own[i] > this.clock) continue; // (just come into earshot, or reporting for himself)
      const t = UNIT_TYPES[u.kind[i]];
      if (t.fly || t.vehicle) continue;
      this.step(i, x, z, u.elev[i] > 0.05);
    }
  }

  private hums(pace: number): Hum[] {
    const { sim, L } = this;
    const u = sim.units;
    const out: Hum[] = [];
    const reach = L.range * 5;
    for (let i = 0; i < u.count; i++) {
      const e = u.alive[i] ? ENGINES[u.kind[i]] : undefined;
      if (!e || Math.abs(u.x[i] - L.x) > reach || Math.abs(u.z[i] - L.z) > reach || !this.heard(i)) continue;
      // Ticking over, or pulling.
      const go = e.clip === 'rotor' ? 1 : Math.min(1, Math.hypot(u.vx[i], u.vz[i]) / UNIT_TYPES[u.kind[i]].speed);
      out.push({ id: i, clip: e.clip, x: u.x[i], z: u.z[i], gain: e.gain * (0.4 + 0.6 * go), rate: e.rate * (0.78 + 0.27 * go) * (0.97 + ((i * 7) % 5) * 0.015) * Math.sqrt(pace), range: L.range * e.range });
    }
    for (const s of sim.structures) {
      const kind = s.burn > 0 ? 'fire' : s.kind === 'generator' && sim.devices.works(s.id) && (s.active || sim.economy.player(s.owner).mains !== null) ? 'generator' : null;
      if (!kind) continue;
      const [x, z] = [s.tx + s.w / 2, s.tz + s.h / 2];
      if (Math.abs(x - L.x) > reach || Math.abs(z - L.z) > reach) continue;
      const { gain, range } = STANDING[kind];
      out.push({ id: 1e6 + s.id, clip: kind, x, z, gain, rate: 0.96 + ((s.id * 3) % 5) * 0.02, range: L.range * range });
    }
    return out;
  }

  /** Guard dogs bark at whoever they've smelled. Without a mission on, there's now and then one far away at night. */
  private dogs(): void {
    const { sim, L } = this;
    if (this.clock < this.nextNose) return;
    this.nextNose = this.clock + 0.7;
    const u = sim.units;
    for (const s of sim.structures) {
      const nose = STRUCTURE_DEFS[s.kind].sensor;
      if (nose?.kind !== 'dogs') continue;
      const [x, z] = [s.tx + s.w / 2, s.tz + s.h / 2];
      if (Math.hypot(x - L.x, z - L.z) > 40) continue;
      for (let i = 0; i < u.count; i++) {
        if (!u.alive[i] || u.owner[i] === s.owner || Math.hypot(u.x[i] - x, u.z[i] - z) > nose.range) continue;
        audio.play('dog', { x, z }, { ...L, range: Math.max(12, L.range) }, 1);
        this.nextNose = this.clock + 2.4 + Math.random() * 2.5;
        return;
      }
    }
    if (sim.scripted || sim.cycle.daylight > 0.2 || this.clock < this.nextBark) return;
    this.nextBark = this.clock + 45 + Math.random() * 90;
    const a = Math.random() * Math.PI * 2;
    audio.play('dog', { x: L.x + Math.sin(a) * L.range * 3, z: L.z + Math.cos(a) * L.range * 3 }, L, 1);
  }
}
