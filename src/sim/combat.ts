import { TICK_RATE, TICK_SEC } from './clock';
import { gunOf, KNEEL_SPREAD, TOWER_GUN, type Gun } from './guns';
import { Block, ROOF_LEAN, SKY, TOP_STEP } from './map';
import { Nav, turnToward, wrapAngle, type Sim } from './sim';
import { STRUCTURE_DEFS, structureTop, upgradeMul, type MortarSpec, type Structure } from './structures';
import { serves } from './service';
import { UNIT_TYPES, UnitKind } from './unitTypes';
import { MAX_UNITS, Order, Posture, STANCE_HOLD_FIRE } from './units';
import { NOISE_SEC } from './vision';

/** Rockets from a roof do this much more to what's down in the street. */
const FROM_ABOVE = 1.7;
const ENGAGE_INTERVAL = 4;
const CHARGE_DAMAGE = 520;
/** What the mission wants blown up wins over anything else within reach. */
const MEANT = 2;
const CHARGE_SPLASH = 50;
const MUZZLE_Y = 0.76;
/** Damage multiplier for targets standing on a wall/tower top. */
const DECK_COVER = 0.5;
/** Aim-error multiplier when shooting up at troops behind battlements. */
const DECK_SPREAD = 1.6;
/** Silenced fire at somebody who doesn't know you're there: damage multiplier for squadmates, and for your own aimed shots. */
const AMBUSH_AUTO = 5.6;
const AMBUSH_AIMED = 3.5;
/** How much further than the straight line an army will go to get in by an open gate, in tiles. */
const DETOUR = 30;
/** Raiders that fail to reach a target wait this long before picking another. */
const RAID_COOLDOWN = 300;
/** How far wave troops will wander to raid soft buildings when walls stop them. */
const RAID_RADIUS = 36;
/** Seconds for a Breacher to bulldoze a ditch tile flat. */
export const DOZER_FILL_SEC = 1.5;
/** A Breacher only pushes one ramp per stretch of wall this long. */
const RAMP_SPACING = 4;

// Hitboxes for aimed (direct-control) fire, in tiles above the unit's feet.
const BODY_H = 0.86;
const HEAD_Y = 0.97;
const HEAD_R = 0.14;
const FLYER_R = 0.42;
/** How long an engineer lets the others clear the way in before going all the same, and from how far off. */
const WAIT_TICKS = 14 * TICK_RATE;
const WAIT_RANGE = 14;
/** How deep into a gateway a round still finds somebody. */
const GATEWAY = 2.2;
/** A round passing this close makes a soldier get down. */
const NEAR_MISS = 1.1;
/** Body height and head height by posture (standing, kneeling, prone). */
const BODY_BY_POSTURE = [BODY_H, 0.6, 0.3];
const HEAD_BY_POSTURE = [HEAD_Y, 0.7, 0.26];
/** How far forward of the feet the head is when lying down. */
const PRONE_REACH = 0.35;
/** On real ground: how high up somebody shoots from, and is shot at, by posture (above their feet). */
const SHOOT_H = [0.88, 0.74, 0.5];
const AIM_H = [0.62, 0.45, 0.2];
const VEHICLE_SHOOT = 1.05;
const VEHICLE_AIM = 0.6;
/** Shooting downhill carries further: this much for every unit of height, up to a fifth. */
const DOWNHILL = 0.05;
/** Looking down on somebody more steeply than this, low cover doesn't help them much. */
const PLUNGING = 0.12;
/** Rocks stop shots below this height above the ground. */
const ROCK_H = 1.6;

/** A direct-control shot: a ray from the camera through the crosshair. */
export interface AimedShot {
  /** Firing unit, or -1 for a gun tower. */
  shooter: number;
  owner: number;
  /** Ray origin (the camera) and direction. */
  ex: number;
  ey: number;
  ez: number;
  yaw: number;
  pitch: number;
  /** Ray distance at which the shot actually leaves the muzzle (skips anything behind the gun). */
  startT: number;
  range: number;
  damage: number;
  headshot: number;
  suppress: number;
  structDamage: number;
  /** Tracer start. */
  mx: number;
  my: number;
  mz: number;
  /** Ignore structures within `nearR` of (nearX, nearZ): the wall or tower you're standing on. */
  nearX: number;
  nearZ: number;
  nearR: number;
    /** Seconds into the tick, and whether it's one of a load of shot after the first. */
    lag: number;
    quiet: boolean;
}

export interface AimedResult {
  unit: number;
  head: boolean;
  x: number;
  y: number;
  z: number;
}

/** Distance along a unit ray to a sphere, or Infinity. */
function raySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number {
  const lx = cx - ox;
  const ly = cy - oy;
  const lz = cz - oz;
  const tca = lx * dx + ly * dy + lz * dz;
  const d2 = lx * lx + ly * ly + lz * lz - tca * tca;
  if (d2 > r * r) return Infinity;
  return tca - Math.sqrt(r * r - d2);
}

/**
 * Combat: automatic engagement, focused attacks, structure attacks (incl. engineer breach charges)
 * and the wave "assault" behaviour. Operates on the Sim's unit store.
 */
export class Combat {
  /** Units in an assault group (waves or AI attacks): they resume the assault after breaching. */
  readonly assault = new Uint8Array(MAX_UNITS);
  /** Owner whose HQ an assaulting unit is heading for. */
  readonly assaultTarget = new Uint8Array(MAX_UNITS);
  /** The building an assault is after, instead of the HQ (its id; 0: the HQ). */
  readonly assaultAt = new Int32Array(MAX_UNITS);
  /** Ticks before a blocked raider looks for another soft target. */
  private raidCooldown = new Uint16Array(MAX_UNITS);
  /** Engineers in an assault: for how many ticks they have let the others go first, and who for (unit + 1). */
  private waited = new Uint16Array(MAX_UNITS);
  private waitFor = new Uint16Array(MAX_UNITS);
  /** Firing at a target without hurting it (shots blocked by a wall corner, say): who, since when, its health then. */
  private engaged = new Int32Array(MAX_UNITS).fill(-1);
  private engagedAt = new Int32Array(MAX_UNITS);
  private engagedHp = new Float32Array(MAX_UNITS);
  /** A target given up on, and until which tick it's ignored. */
  private ignored = new Int32Array(MAX_UNITS).fill(-1);
  private ignoredUntil = new Int32Array(MAX_UNITS);
  /** Soldiers the last shot flew past (scratch). */
  private readonly whizzed = new Int32Array(16);

  constructor(private sim: Sim) {}

  /** Auto-engage range including the height bonus for standing on walls/towers. */
  rangeOf(i: number): number {
    const u = this.sim.units;
    return UNIT_TYPES[u.kind[i]].autoRange * (1 + 0.12 * u.elev[i]);
  }

  /** How far soldier i can engage unit j: further from the high ground, on maps with any. */
  reachTo(i: number, j: number): number {
    const range = this.rangeOf(i);
    const { map, units: u } = this.sim;
    if (!map.relief) return range;
    const down = map.heightAt(u.x[i], u.z[i]) - map.heightAt(u.x[j], u.z[j]);
    return range * (1 + Math.min(0.2, Math.max(-0.08, down * DOWNHILL)));
  }

  /** The height unit i fires from, and the height to hit unit j at, on real ground. */
  shootY(i: number): number {
    const u = this.sim.units;
    return this.sim.map.heightAt(u.x[i], u.z[i]) + u.elev[i] + (UNIT_TYPES[u.kind[i]].vehicle ? VEHICLE_SHOOT : SHOOT_H[u.posture[i]]);
  }

  aimY(j: number): number {
    const u = this.sim.units;
    return this.sim.map.heightAt(u.x[j], u.z[j]) + u.elev[j] + (UNIT_TYPES[u.kind[j]].vehicle ? VEHICLE_AIM : AIM_H[u.posture[j]]);
  }

  update(): void {
    const sim = this.sim;
    const u = sim.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i]) continue;
      if (u.suppressed[i] > 0) u.suppressed[i] = Math.max(0, u.suppressed[i] - TICK_SEC / this.sim.service.cool(i));
      const type = UNIT_TYPES[u.kind[i]];
      // The aim comes back once you let go of the trigger.
      if (u.bloom[i] > 0 && sim.tick - u.lastShot[i] > 3) u.bloom[i] = Math.max(0, u.bloom[i] - 0.09 * TICK_SEC);
      if (u.reload[i] > 0) {
        u.reload[i] -= TICK_SEC;
        if (u.reload[i] <= 0) {
          u.reload[i] = 0;
          u.ammo[i] = type.mag;
        }
      }
      if (type.vehicle) u.suppressed[i] = 0;
      if (type.artillery) {
        // Any movement packs the gun up again.
        if (u.x[i] !== u.px[i] || u.z[i] !== u.pz[i]) u.deploy[i] = 0;
        else if (u.order[i] === Order.Control) u.deploy[i] = Math.min(1, u.deploy[i] + TICK_SEC / type.artillery.deploySec);
      }
      if (!type.armed || u.order[i] === Order.Control) continue;
      if (u.cooldown[i] > 0) u.cooldown[i]--;
      if (u.repath[i] > 0) u.repath[i]--;
      if (this.raidCooldown[i] > 0) this.raidCooldown[i]--;
      // Both hands on the rope.
      if (sim.tied(i)) {
        u.target[i] = -1;
        continue;
      }
      if (type.artillery) {
        this.doArtillery(i);
        continue;
      }
      switch (u.order[i]) {
        case Order.Attack:
          this.doAttack(i);
          break;
        case Order.Breach:
          this.doBreach(i);
          break;
        case Order.Assault:
          this.doAssault(i);
          break;
        case Order.AttackMove:
        case Order.Patrol:
          this.doAttackMove(i);
          break;
        default:
          if (u.stance[i] !== STANCE_HOLD_FIRE && (!sim.awareness.holding(i) || sim.rooms.hunted(u.owner[i]))) this.autoEngage(i, (u.order[i] === Order.Move && !sim.tactics.steady(i)) || u.order[i] === Order.Follow);
      }
    }
    this.updateTurrets();
    this.updateMortars();
    this.updateShells();
  }

  // ------------------------------------------------------------------ targeting

  /** Nobody opens fire on this one unless they're told to (a truck you want in one piece, say); -1 = nobody. */
  spared = -1;

  /** Rescan (staggered) and return a valid target within range, or -1. */
  private scan(i: number): number {
    const u = this.sim.units;
    if ((this.sim.tick + i) % ENGAGE_INTERVAL === 0) u.target[i] = this.findTarget(i, this.rangeOf(i));
    const t = u.target[i];
    if (t < 0) return -1;
    if (!u.alive[t] || t === this.spared || u.owner[t] === u.owner[i] || !this.sim.vision.isSeen(u.owner[i], t)) {
      u.target[i] = -1;
      return -1;
    }
    if (Math.hypot(u.x[t] - u.x[i], u.z[t] - u.z[i]) > this.reachTo(i, t)) {
      u.target[i] = -1;
      return -1;
    }
    // Six seconds of shooting without a scratch on it: the shots aren't getting through. Give up on it
    // for a while and get on with the job rather than plinking at a wall forever.
    const tick = this.sim.tick;
    this.sim.tactics.seenAt[i] = tick + 1;
    if (this.engaged[i] !== t) {
      this.engaged[i] = t;
      this.engagedAt[i] = tick;
      this.engagedHp[i] = u.hp[t];
    } else if (u.hp[t] < this.engagedHp[i] - 0.01) {
      this.engagedAt[i] = tick;
      this.engagedHp[i] = u.hp[t];
    } else if (tick - this.engagedAt[i] > 6 * TICK_RATE) {
      this.ignored[i] = t;
      this.ignoredUntil[i] = tick + 15 * TICK_RATE;
      this.engaged[i] = -1;
      u.target[i] = -1;
      return -1;
    }
    return t;
  }

  private findTarget(i: number, range: number): number {
    const u = this.sim.units;
    let best = -1;
    let bestScore = Infinity;
    const seen = this.sim.vision.seen[u.owner[i]];
    const skip = this.sim.tick < this.ignoredUntil[i] ? this.ignored[i] : -1;
    // Special forces pick a man each, so the first volley counts.
    const taken = this.sim.awareness.sneaky(i) ? this.targetsNear(i) : null;
    const [x, z, owner] = [u.x[i], u.z[i], u.owner[i]];
    const ap = UNIT_TYPES[u.kind[i]].ap && UNIT_TYPES[u.kind[i]].infantryMul < 1;
    const { relief } = this.sim.map;
    if (relief) range *= 1.2;
    for (let j = 0; j < u.count; j++) {
      if (!seen[j] || !u.alive[j] || u.owner[j] === owner || j === skip || j === this.spared) continue;
      const dx = u.x[j] - x;
      const dz = u.z[j] - z;
      if (dx > range || dx < -range || dz > range || dz < -range) continue;
      const d = Math.hypot(dx, dz);
      if (d > (relief ? this.reachTo(i, j) : range)) continue;
      // Prefer soldiers over civilians.
      const tj = UNIT_TYPES[u.kind[j]];
      const score = d * (tj.armed ? 1 : 1.4) * (ap ? (tj.vehicle ? 0.3 : 1.6) : 1) + (taken?.has(j) ? 8 : 0);
      if (score < bestScore && this.los(i, j)) {
        bestScore = score;
        best = j;
      }
    }
    return best;
  }

  /** Who the friends around soldier i are already aiming at. */
  private targetsNear(i: number): Set<number> {
    const u = this.sim.units;
    const out = new Set<number>();
    for (let k = 0; k < u.count; k++) {
      if (k !== i && u.alive[k] && u.owner[k] === u.owner[i] && u.target[k] >= 0 && Math.hypot(u.x[k] - u.x[i], u.z[k] - u.z[i]) < 12) out.add(u.target[k]);
    }
    return out;
  }

  /** Line of sight. Rocks always block; at ground level, structures block too. */
  los(i: number, j: number): boolean {
    const u = this.sim.units;
    const map = this.sim.map;
    // Nothing on the ground hides a drone (or what a drone looks down on).
    if (UNIT_TYPES[u.kind[i]].fly || UNIT_TYPES[u.kind[j]].fly) return true;
    if (map.relief) return map.clearLine(u.x[i], this.shootY(i), u.z[i], u.x[j], this.aimY(j), u.z[j]);
    const elevated = u.layer[i] === 1 || u.layer[j] === 1;
    const x0 = u.x[i];
    const z0 = u.z[i];
    const dx = u.x[j] - x0;
    const dz = u.z[j] - z0;
    const len = Math.hypot(dx, dz);
    const ownTile = Math.floor(x0) + Math.floor(z0) * map.width;
    const targetTile = Math.floor(u.x[j]) + Math.floor(u.z[j]) * map.width;
    const steps = Math.ceil(len / 0.3);
    for (let k = 1; k < steps; k++) {
      const t = k / steps;
      const tx = Math.floor(x0 + dx * t);
      const tz = Math.floor(z0 + dz * t);
      const tile = tx + tz * map.width;
      if (tile === ownTile || tile === targetTile) continue;
      const b = map.blocked[tile];
      if (b === Block.Terrain) return false;
      if (!elevated && (b === Block.Structure || b === Block.Gate)) return false;
    }
    return true;
  }

  /** Line of sight from a unit to the nearest point of a structure (its own tiles don't block). */
  losToStructure(i: number, s: Structure): boolean {
    const u = this.sim.units;
    const map = this.sim.map;
    const elevated = u.layer[i] === 1;
    const x0 = u.x[i];
    const z0 = u.z[i];
    const x1 = Math.min(Math.max(x0, s.tx + 0.01), s.tx + s.w - 0.01);
    const z1 = Math.min(Math.max(z0, s.tz + 0.01), s.tz + s.h - 0.01);
    if (map.relief) return map.clearLine(x0, this.shootY(i), z0, x1, map.heightAt(x1, z1) + Math.min(0.9, structureTop(s.kind) * 0.6), z1);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.ceil(len / 0.3);
    const own = Math.floor(x0) + Math.floor(z0) * map.width;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const tile = Math.floor(x0 + (x1 - x0) * t) + Math.floor(z0 + (z1 - z0) * t) * map.width;
      if (tile === own || map.structAt[tile] === s.id) continue;
      const b = map.blocked[tile];
      if (b === Block.Terrain) return false;
      if (!elevated && (b === Block.Structure || b === Block.Gate)) return false;
    }
    return true;
  }

  // ------------------------------------------------------------------ behaviours

  private autoEngage(i: number, moving: boolean): void {
    const u = this.sim.units;
    const t = this.scan(i);
    if (t < 0) return;
    const tactics = this.sim.tactics;
    if (u.order[i] === Order.Idle) moving = tactics.fight(i, t);
    else if (!moving || Math.abs(u.vx[i]) + Math.abs(u.vz[i]) < 0.05) {
      moving = false;
      tactics.brace(i, t);
    }
    this.autoFire(i, t, moving);
  }

  /** Unsilenced gunfire gives the shooter's position away, and people come to see what it is. */
  private bang(shooter: number, owner: number, x: number, z: number): void {
    const { sim } = this;
    const silenced = shooter >= 0 && UNIT_TYPES[sim.units.kind[shooter]].silenced;
    // (Heavy guns going off at the same moment cover it.)
    if (shooter >= 0 && !silenced && sim.tick >= sim.awareness.din) sim.vision.reveal[shooter] = NOISE_SEC;
    sim.awareness.shot(shooter, owner, x, z, silenced);
  }

  private autoFire(i: number, t: number, moving: boolean): void {
    const u = this.sim.units;
    if (u.cooldown[i] > 0 || u.reload[i] > 0) return;
    const type = UNIT_TYPES[u.kind[i]];
    const tactics = this.sim.tactics;
    if (tactics.countsRounds(i)) {
      if (u.ammo[i] === 0) return this.startReload(i);
      u.ammo[i]--;
    }
    const dist = Math.hypot(u.x[t] - u.x[i], u.z[t] - u.z[i]);
    const range = this.reachTo(i, t);
    const sup = u.suppressed[i] > 0;
    const upAtDeck = u.layer[t] === 1 && u.layer[i] === 0 ? DECK_SPREAD : 1;
    const spread = (type.spread * (0.6 + (0.8 * dist) / range) + (moving ? 0.08 : 0)) * (sup ? 2 : 1) * upAtDeck * tactics.aim(i) * this.sim.service.steady(i);
    // Somebody who has no idea is an easy target.
    const sly = type.silenced && this.sim.awareness.unaware(t, i);
    const yaw = Math.atan2(u.x[t] - u.x[i], u.z[t] - u.z[i]) + (this.sim.rng.next() - 0.5) * 2 * spread * (sly ? 0.25 : 1);
    const hit = this.fire(i, yaw, range + 2, type.autoDamage * (sly ? (this.sim.rooms.brains.get(u.owner[i]) ?? AMBUSH_AUTO) : 1), false, 0, t);
    // Suppressive fire pins the intended target even on a near miss.
    const suppress = type.suppress || (tactics.suppressing(i) ? 0.6 : 0);
    if (suppress > 0) {
      const cover = u.layer[t] === 1 ? 0.5 : 1;
      u.suppressed[t] = Math.max(u.suppressed[t], suppress * (hit === t ? 1 : 0.6) * cover);
    }
    let cd = type.autoCooldown + this.sim.rng.int(type.autoJitter + 1);
    // Belt-fed guns go off in long bursts with a breather between them (on average as often as the numbers say).
    const gun = gunOf(u.kind[i]);
    if (gun && gun.string > 1) {
      u.string[i] = (u.string[i] + 1) % gun.string;
      cd = u.string[i] ? gun.beat : Math.max(gun.beat, cd + (gun.string - 1) * (type.autoCooldown + type.autoJitter / 2 - gun.beat));
    }
    u.cooldown[i] = Math.min(255, Math.round(cd * (sup ? 1.5 : 1) * this.sim.service.quick(i)));
  }

  private doAttack(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    const t = u.target[i];
    if (!u.isAlive(t) || u.owner[t] === u.owner[i]) {
      u.order[i] = Order.Idle;
      u.target[i] = -1;
      return;
    }
    const type = UNIT_TYPES[u.kind[i]];
    const dist = Math.hypot(u.x[t] - u.x[i], u.z[t] - u.z[i]);
    if (dist <= this.reachTo(i, t) && this.los(i, t) && sim.vision.isSeen(u.owner[i], t)) {
      sim.tactics.seenAt[i] = sim.tick + 1;
      this.autoFire(i, t, sim.tactics.fight(i, t));
      return;
    }
    // Out of sight: go to where they were last seen, and leave it there if they've gone.
    const known = sim.vision.isSeen(u.owner[i], t);
    if (u.repath[i] === 0 && (known || u.field[i] < 0)) {
      u.repath[i] = 20;
      // In a house: from another window, or further along the roof, before running out into the street after them.
      const spot = known && !type.vehicle && !type.fly ? sim.rooms.vantage(i, t) : null;
      if (spot) sim.setDestination(i, spot.x, spot.z, u.layer[i]);
      else if (known && sim.rooms.house(i) && Math.hypot(u.vx[t], u.vz[t]) > 0.3 && dist < this.reachTo(i, t) * 1.8) sim.setDestination(i, u.x[i], u.z[i], u.layer[i]);
      else sim.setDestination(i, u.x[t], u.z[t], u.layer[t] > 1 || (u.layer[i] === 1 && u.layer[t] === 1) ? u.layer[t] : 0);
    }
    const r = sim.tactics.travel(i);
    if (r === Nav.Unreachable || (!known && r !== Nav.Moving)) {
      u.order[i] = Order.Idle;
      u.target[i] = -1;
    }
  }

  private doBreach(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    const s = sim.structureById(u.targetStruct[i]);
    if (!s || s.owner === u.owner[i]) return this.finishBreach(i);
    const type = UNIT_TYPES[u.kind[i]];
    const def = STRUCTURE_DEFS[s.kind];
    const ditch = def.trap === 'ditch';
    // Engineers fill ditches with a shovel (no charge used); walls and gates take a charge.
    // Breachers bulldoze ditches and push a ramp (their "charge") against anything with a walkable top.
    const engineer = type.dozer
      ? ditch || (u.charges[i] > 0 && this.rampable(s, u.owner[i]))
      : u.charges[i] > 0 || (ditch && type.charges > 0 && !type.vehicle);
    if (!engineer && def.armored && !type.siege) return this.finishBreach(i);

    // Planting (or filling) in progress.
    if (u.plantTimer[i] > 0) {
      u.vx[i] = u.vz[i] = 0;
      u.plantTimer[i] -= TICK_SEC;
      if (u.plantTimer[i] <= 0) {
        u.plantTimer[i] = 0;
        if (ditch) {
          sim.damageStructure(s, s.hp + 1);
        } else if (type.dozer) {
          this.placeRamp(i, s);
          return this.finishBreach(i);
        } else {
          u.charges[i]--;
          if (!sim.devices.light(s, u.owner[i])) this.explode(s, i);
        }
        if (u.charges[i] === 0 || !sim.structureById(s.id) || sim.devices.fuses.has(s.id)) this.finishBreach(i);
      }
      return;
    }

    const gap = distToRect(u.x[i], u.z[i], s);
    if (engineer && gap <= (type.dozer ? 1.0 : 0.8) && u.layer[i] === 0) {
      u.vx[i] = u.vz[i] = 0;
      u.plantTimer[i] = type.dozer && ditch ? DOZER_FILL_SEC : type.plantSec;
      u.heading[i] = Math.atan2(s.tx + s.w / 2 - u.x[i], s.tz + s.h / 2 - u.z[i]);
      return;
    }
    if (!engineer && gap <= this.rangeOf(i) * 0.9 && this.losToStructure(i, s)) {
      u.vx[i] = u.vz[i] = 0;
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      u.heading[i] = Math.atan2(cx - u.x[i], cz - u.z[i]);
      if (u.cooldown[i] === 0) {
        const hx = Math.min(Math.max(u.x[i], s.tx + 0.2), s.tx + s.w - 0.2);
        const hz = Math.min(Math.max(u.z[i], s.tz + 0.2), s.tz + s.h - 0.2);
        this.shotAt(i, hx, hz, 0.8);
        this.bang(i, u.owner[i], u.x[i], u.z[i]);
        if (type.splash > 0) sim.emit({ type: 'explosion', x: hx, z: hz, owner: u.owner[i] });
        sim.damageStructure(s, type.structDamage, type.siege);
        u.cooldown[i] = type.autoCooldown + sim.rng.int(type.autoJitter + 1);
      }
      // Still defend yourself against anyone in range.
      const t = this.scan(i);
      if (t >= 0 && u.cooldown[i] === 0) this.autoFire(i, t, false);
      return;
    }

    if (u.repath[i] === 0) {
      const spot = this.approachTile(i, s);
      if (!spot) return this.finishBreach(i);
      sim.setDestination(i, spot.x, spot.z, 0, this.assault[i] === 1);
      u.repath[i] = 30;
    }
    const r = sim.navigate(i);
    if (r === Nav.Blocked) {
      // Something else is in the way: deal with that first, or give up the raid if we can't.
      const obstacle = sim.structureById(sim.navObstacle);
      if (obstacle && obstacle.id !== s.id && (engineer || !STRUCTURE_DEFS[obstacle.kind].armored)) {
        u.targetStruct[i] = obstacle.id;
        u.repath[i] = 0;
      } else if (!engineer) {
        this.raidCooldown[i] = RAID_COOLDOWN;
        this.finishBreach(i);
      }
    } else if (r === Nav.Unreachable) {
      this.raidCooldown[i] = RAID_COOLDOWN;
      this.finishBreach(i);
    }
  }

  /** Nearest soft (non-armoured) building of `owner` within the raid radius. */
  private raidTarget(i: number, owner: number): Structure | undefined {
    const u = this.sim.units;
    let best: Structure | undefined;
    let bestD = RAID_RADIUS;
    for (const s of this.sim.structures) {
      if (s.owner !== owner || STRUCTURE_DEFS[s.kind].armored || s.kind === 'floodlight') continue;
      const d = distToRect(u.x[i], u.z[i], s);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private finishBreach(i: number): void {
    const u = this.sim.units;
    u.targetStruct[i] = -1;
    u.plantTimer[i] = 0;
    u.repath[i] = 0;
    u.order[i] = this.assault[i] ? Order.Assault : Order.Idle;
  }

  /** Where an assault on `owner` is headed: the entrance of whatever soldier i was sent after, else that of their HQ. */
  assaultGoal(owner: number, i = -1): { x: number; z: number; hq: Structure } | null {
    const sent = i >= 0 && this.assaultAt[i] ? this.sim.structureById(this.assaultAt[i]) : undefined;
    const hq = sent?.owner === owner ? sent : this.sim.economy.hqOf(owner);
    return hq ? { x: hq.doorX, z: hq.doorZ, hq } : null;
  }

  /** Put units into an assault group against `targetOwner`'s HQ (or one building of theirs). */
  startAssault(ids: number[], targetOwner: number, at = 0): void {
    const u = this.sim.units;
    for (const i of ids) this.assaultAt[i] = at;
    const goal = this.assaultGoal(targetOwner, ids[0]);
    const teams = goal ? this.sim.tactics.muster(ids.filter((i) => u.alive[i]), 'assault', goal.x, goal.z) : [];
    for (const i of ids) {
      if (!u.alive[i] || !UNIT_TYPES[u.kind[i]].armed) continue;
      this.assault[i] = 1;
      this.assaultTarget[i] = targetOwner;
      this.waited[i] = this.waitFor[i] = 0;
      u.order[i] = Order.Assault;
      u.repath[i] = 0;
      u.target[i] = -1;
      u.targetStruct[i] = -1;
    }
    this.sim.tactics.acknowledge(teams, 'assault');
  }

  /** Attack-move and patrol: walk on, but stop and fight whatever comes into range. */
  private doAttackMove(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    if (sim.tactics.flanking(i)) return;
    if (u.stance[i] !== STANCE_HOLD_FIRE) {
      const t = this.scan(i);
      if (t >= 0) {
        this.autoFire(i, t, sim.tactics.fight(i, t));
        return;
      }
    }
    if (u.order[i] === Order.Patrol && sim.awareness.pausing(i)) {
      u.vx[i] = u.vz[i] = 0;
      return;
    }
    const r = sim.tactics.travel(i);
    if (r === Nav.Moving) return;
    u.vx[i] = u.vz[i] = 0;
    if (u.order[i] === Order.Patrol) {
      // Turn round and walk the beat the other way.
      const bx = u.patrolX[i];
      const bz = u.patrolZ[i];
      u.patrolX[i] = u.goalX[i];
      u.patrolZ[i] = u.goalZ[i];
      if (Math.hypot(bx - u.x[i], bz - u.z[i]) > 1 && sim.setDestination(i, bx, bz, 0)) return;
    }
    u.order[i] = Order.Idle;
    sim.tactics.settle(i);
  }

  private doAssault(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    const goal = this.assaultGoal(this.assaultTarget[i], i);
    if (!goal) {
      u.order[i] = Order.Idle;
      this.assault[i] = 0;
      return;
    }
    const engineer = u.charges[i] > 0;

    // Fighters stop to shoot anything in range; engineers keep pushing to the walls.
    const pressing = sim.devices.gates.size > 0 && this.inOpening(i);
    if (pressing) {
      // Never in a gateway: everybody behind would be stuck outside.
      const t = this.scan(i);
      if (t >= 0) this.autoFire(i, t, true);
    } else if (!engineer) {
      if (sim.tactics.flanking(i)) return;
      const t = this.scan(i);
      if (t >= 0) {
        this.autoFire(i, t, sim.tactics.fight(i, t));
        return;
      }
    } else if (this.letOthersGoFirst(i)) return;

    // Close to the target HQ: attack it directly.
    if (goal.hq && distToRect(u.x[i], u.z[i], goal.hq) < Math.min(this.rangeOf(i), 6) && this.losToStructure(i, goal.hq)) {
      u.order[i] = Order.Breach;
      u.targetStruct[i] = goal.hq.id;
      u.repath[i] = 0;
      return;
    }

    if (u.repath[i] === 0) {
      sim.setDestination(i, goal.x, goal.z, 0, !this.wayOpen(i, goal.x, goal.z));
      u.repath[i] = 60;
    }
    const r = pressing ? sim.navigate(i) : sim.tactics.travel(i);
    if (r === Nav.Blocked) {
      const obstacle = sim.structureById(sim.navObstacle);
      if (!obstacle) return;
      const t = UNIT_TYPES[u.kind[i]];
      const canFill = STRUCTURE_DEFS[obstacle.kind].trap === 'ditch' && (t.charges > 0 || t.dozer);
      const charge = t.dozer ? u.charges[i] > 0 && this.rampable(obstacle, u.owner[i]) : engineer;
      if (charge || canFill || t.siege || !STRUCTURE_DEFS[obstacle.kind].armored) {
        u.order[i] = Order.Breach;
        u.targetStruct[i] = obstacle.id;
        u.repath[i] = 0;
      } else if (this.raidCooldown[i] === 0) {
        // Walls hold us back: raid soft buildings outside them while the engineers work.
        const raid = this.raidTarget(i, this.assaultTarget[i]);
        if (raid) {
          u.order[i] = Order.Breach;
          u.targetStruct[i] = raid.id;
          u.repath[i] = 0;
        } else {
          this.raidCooldown[i] = RAID_COOLDOWN;
        }
      }
      // Otherwise: hold at the wall and wait for the engineers.
    } else if (r === Nav.Arrived || r === Nav.Stuck) {
      u.repath[i] = 0;
    }
  }

  /** With a gate of theirs standing open: can soldier i get to (x, z) without breaking anything, and not by miles of detour? */
  private wayOpen(i: number, x: number, z: number): boolean {
    const { sim } = this;
    const { map, units: u } = sim;
    if (sim.devices.gates.size === 0) return false;
    const team = u.owner[i];
    const goal = map.nearestOnLayer(Math.floor(x), Math.floor(z), 0, team, 6);
    if (goal < 0) return false;
    const f = sim.flow.get({ goal, goalLayer: 0, team, breach: false, climb: false, ground: UNIT_TYPES[u.kind[i]].vehicle });
    return f.distAt(u.layer[i] * map.width * map.height + map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))) < Math.hypot(x - u.x[i], z - u.z[i]) + DETOUR;
  }

  /** On the way in through a gate that stands open, from just outside until there's room to spread out. */
  private inOpening(i: number): boolean {
    const { sim } = this;
    const u = sim.units;
    if (u.layer[i] !== 0) return false;
    for (const id of sim.devices.gates.keys()) {
      const s = sim.structureById(id);
      if (!s || s.owner === u.owner[i]) continue;
      const [dx, dz] = [u.x[i] - s.tx - s.w / 2, u.z[i] - s.tz - s.h / 2];
      const through = s.w < s.h;
      const deep = (through ? dx : dz) * sim.devices.inner(s);
      if (Math.abs(through ? dz : dx) < 2.6 && deep > -3.5 && deep < 3 + (i % 4) * 1.6) return true;
    }
    return false;
  }

  /**
   * An engineer with somebody shooting at the way in, and friends about who can deal with them: stays low behind them
   * until they have, for as long as there's patience.
   */
  private letOthersGoFirst(i: number): boolean {
    const { sim } = this;
    const u = sim.units;
    if (UNIT_TYPES[u.kind[i]].vehicle || this.waited[i] >= WAIT_TICKS) return false;
    if ((sim.tick + i) % 6 === 0) {
      let foe = -1;
      let foeD = WAIT_RANGE;
      let friends = 0;
      for (let j = 0; j < u.count; j++) {
        if (!u.alive[j] || j === i) continue;
        const t = UNIT_TYPES[u.kind[j]];
        if (!t.armed || t.fly) continue;
        const d = Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]);
        if (u.owner[j] === u.owner[i]) {
          if (d < WAIT_RANGE && this.assault[j] && u.charges[j] === 0) friends++;
        } else if (d < foeD && u.suppressed[j] <= 0 && sim.vision.isSeen(u.owner[i], j) && this.los(i, j)) {
          foe = j;
          foeD = d;
        }
      }
      this.waitFor[i] = foe >= 0 && friends >= 2 ? foe + 1 : 0;
    }
    const foe = this.waitFor[i] - 1;
    if (foe < 0 || !u.alive[foe]) return false;
    this.waited[i]++;
    const steady = sim.tactics.fight(i, foe);
    if (Math.hypot(u.x[foe] - u.x[i], u.z[foe] - u.z[i]) <= this.rangeOf(i)) this.autoFire(i, foe, steady);
    return true;
  }

  /** Nearest ground tile next to a structure that this unit can stand on. */
  private approachTile(i: number, s: Structure): { x: number; z: number } | null {
    const u = this.sim.units;
    const map = this.sim.map;
    const team = u.owner[i];
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    const consider = (x: number, z: number): void => {
      if (!map.walkable(x, z, 0, team)) return;
      const d = Math.hypot(x + 0.5 - u.x[i], z + 0.5 - u.z[i]);
      if (d < bestD) {
        bestD = d;
        best = { x: x + 0.5, z: z + 0.5 };
      }
    };
    for (let x = s.tx - 1; x <= s.tx + s.w; x++) {
      consider(x, s.tz - 1);
      consider(x, s.tz + s.h);
    }
    for (let z = s.tz; z < s.tz + s.h; z++) {
      consider(s.tx - 1, z);
      consider(s.tx + s.w, z);
    }
    return best;
  }

  explode(s: Structure, i: number): void {
    const { units: u } = this.sim;
    // Blast point: the spot on the structure closest to the engineer.
    this.blow(s, u.owner[i], Math.min(Math.max(u.x[i], s.tx + 0.3), s.tx + s.w - 0.3), Math.min(Math.max(u.z[i], s.tz + 0.3), s.tz + s.h - 0.3), i);
  }

  /** A charge of `owner`'s goes off against s, at (bx, bz). `i`: whose it was (-1 = they're long gone). */
  blow(s: Structure, owner: number, bx: number, bz: number, i = -1): void {
    const sim = this.sim;
    const u = sim.units;
    sim.emit({ type: 'explosion', x: bx, z: bz, owner });
    this.bang(-1, owner, bx, bz);
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner) continue;
      if (Math.hypot(u.x[j] - bx, u.z[j] - bz) < 1.6) this.damageUnit(j, CHARGE_SPLASH, i, true);
    }
    sim.damageStructure(s, CHARGE_DAMAGE, true);
    sim.traps.igniteNear(bx, bz, 1.6);
    sim.devices.heat(bx, bz, 2.2);
  }

  // ------------------------------------------------------------------ shooting

  /** Emit a tracer toward a point (used for shots at buildings). */
  private shotAt(i: number, x: number, z: number, h: number): void {
    const sim = this.sim;
    const u = sim.units;
    const map = sim.map;
    sim.emit({
      type: 'shot',
      unit: i,
      owner: u.owner[i],
      fromX: u.x[i],
      fromZ: u.z[i],
      fromY: map.heightAt(u.x[i], u.z[i]) + u.elev[i] + MUZZLE_Y,
      toX: x,
      toZ: z,
      toY: map.heightAt(x, z) + h,
      hit: true,
    });
    u.lastShot[i] = sim.tick;
  }

  /** Standing in the passage of this gate: they shoot out of it, so shots come in as well. */
  private inGateway(j: number, gate: number): boolean {
    const { units: u, map } = this.sim;
    return u.layer[j] === 0 && map.structAt[map.idx(Math.floor(u.x[j]), Math.floor(u.z[j]))] === gate;
  }

  /**
   * Hitscan along `yaw`. Rocks stop every shot; at ground level so do structures (but a target
   * standing on a wall top can still be hit). Returns the unit hit, or -1.
   */
  fire(i: number, yaw: number, range: number, damage: number, aimed: boolean, suppress: number, mark = -1): number {
    const u = this.sim.units;
    const y = this.sim.map.relief ? this.shootY(i) : this.sim.map.heightAt(u.x[i], u.z[i]) + u.elev[i] + MUZZLE_Y;
    return this.fireFrom(i, u.owner[i], u.x[i], u.z[i], y, u.layer[i] === 1, yaw, range, damage, aimed, suppress, mark);
  }

  /** How far a round fired along real ground gets before the ground, or something on it, stops it; and what that was. */
  private flight(ox: number, oy: number, oz: number, dx: number, dz: number, rise: number, range: number, mark: number): { t: number; struct: number; gate: boolean } {
    const { map, units: u } = this.sim;
    const w = map.width;
    const own = Math.floor(oz) * w + Math.floor(ox);
    const roof = map.onRoof(own, ox, oy, oz);
    const there = mark >= 0 ? Math.floor(u.z[mark]) * w + Math.floor(u.x[mark]) : -1;
    const markT = mark >= 0 ? Math.hypot(u.x[mark] - ox, u.z[mark] - oz) : Infinity;
    const up = mark >= 0 && u.layer[mark] === 1;
    const rooms = map.houses.length > 0;
    const floors = map.upper.length > 0;
    let floor = rooms ? map.floorOf(own, ox, oy, oz) : 0;
    let [px, py, pz] = [ox, oy, oz];
    // Straight down through the roof at somebody in the room under it, or up at them.
    if (rooms && there >= 0 && map.house[own] && map.house[own] === map.house[there] && roof !== up && map.lid[own] && map.lid[there]) return { t: 0.5, struct: 0, gate: false };
    for (let t = 0.45; t <= range; t += 0.2) {
      const x = ox + dx * t;
      const z = oz + dz * t;
      const tx = Math.floor(x);
      const tz = Math.floor(z);
      if (!map.inBounds(tx, tz)) return { t, struct: 0, gate: false };
      const y = oy + rise * t;
      if (y > SKY) continue;
      const g = map.heightAt(x, z);
      if (y < g) return { t, struct: 0, gate: false };
      const tile = tz * w + tx;
      const top = map.top[tile];
      const lean = map.deck[tile] === 1 && ((roof && t < ROOF_LEAN) || (up && markT - t < ROOF_LEAN / 2));
      if (rooms) {
        // Into a roof, or through one.
        const now = lean || (tile === own && !map.tall[tile]) ? floor : map.storey(tile, x, y, z);
        if (now === 3 || (now && floor && now !== floor && !(floors && map.throughWell(floor, now, px, py, pz, x, y, z)))) return { t, struct: 0, gate: false };
        floor = lean ? 0 : now;
      }
      if (floors) {
        [px, py, pz] = [x, y, z];
        if (map.tall[tile]) {
          if (tile !== own && tile !== there && !lean && map.solidAt(tile, x, y, z)) return { t, struct: 0, gate: false };
          continue;
        }
      }
      if (top === 0 || tile === own || tile === there || lean || y >= g + top * TOP_STEP) continue;
      return { t, struct: map.structAt[tile], gate: map.blocked[tile] === Block.Gate };
    }
    return { t: range, struct: 0, gate: false };
  }

  /** Flat hitscan from a point (soldiers and gun towers). `shooter` is the firing unit, or -1. */
  fireFrom(
    shooter: number,
    owner: number,
    ox: number,
    oz: number,
    oy: number,
    elevated: boolean,
    yaw: number,
    range: number,
    damage: number,
    aimed: boolean,
    suppress: number,
    /** Who it's meant for: on real ground that settles how far up or down it's aimed. */
    mark = -1,
  ): number {
    const sim = this.sim;
    const u = sim.units;
    const map = sim.map;
    const dx = Math.sin(yaw);
    const dz = Math.cos(yaw);
    const ownTile = Math.floor(ox) + Math.floor(oz) * map.width;

    let maxT = range;
    let block = 0;
    let gate = 0;
    const { relief } = map;
    const rise = relief && mark >= 0 ? (this.aimY(mark) - oy) / Math.max(1, Math.hypot(u.x[mark] - ox, u.z[mark] - oz)) : 0;
    if (relief) {
      const f = this.flight(ox, oy, oz, dx, dz, rise, range, mark);
      maxT = f.t;
      if (f.gate) gate = f.struct;
      else block = f.struct;
      if (rise < -PLUNGING) elevated = true;
    } else for (let t = 0.45; t <= range; t += 0.2) {
      const tx = Math.floor(ox + dx * t);
      const tz = Math.floor(oz + dz * t);
      if (!map.inBounds(tx, tz)) {
        maxT = t;
        break;
      }
      const tile = tx + tz * map.width;
      if (tile === ownTile) continue;
      const b = map.blocked[tile];
      if (b === Block.Terrain || (!elevated && (b === Block.Structure || b === Block.Gate))) {
        maxT = t;
        if (b === Block.Structure) block = map.structAt[tile];
        else if (b === Block.Gate) gate = map.structAt[tile];
        break;
      }
    }

    let hit = -1;
    let hitT = Infinity;
    let hitPerp = 0;
    let whizzed = 0;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner) continue;
      const rx = u.x[j] - ox;
      const rz = u.z[j] - oz;
      const t = rx * dx + rz * dz;
      if (t <= 0 || t >= hitT) continue;
      const type = UNIT_TYPES[u.kind[j]];
      const reach = type.fly ? range : relief ? maxT + (gate && this.inGateway(j, gate) ? GATEWAY : 0.4) : u.layer[j] === 1 ? maxT + 1.3 : gate && this.inGateway(j, gate) ? maxT + GATEWAY : maxT;
      if (t >= reach) continue;
      const perp = Math.abs(rx * dz - rz * dx);
      if (relief && perp <= NEAR_MISS && !type.fly && Math.abs(oy + rise * t - this.aimY(j)) > 0.75) continue;
      // Drones are small, quick targets.
      let r = type.fly ? type.radius * 0.5 : type.radius + 0.06;
      if (perp > NEAR_MISS) continue;
      // Lying low or behind something makes a smaller target.
      if (perp < r) r *= sim.tactics.exposure(j, ox, oz, elevated);
      if (perp >= r) {
        if (!type.fly && u.layer[j] === 0) this.whizzed[whizzed++ & 15] = j;
        continue;
      }
      {
        hit = j;
        hitT = t;
        hitPerp = perp / r;
      }
    }

    this.bang(shooter, owner, ox, oz);
    if (shooter >= 0) u.lastShot[shooter] = sim.tick;
    const endT = hit >= 0 ? hitT : maxT;
    const toX = ox + dx * endT;
    const toZ = oz + dz * endT;
    const sType = shooter >= 0 ? UNIT_TYPES[u.kind[shooter]] : null;
    if (sType && sType.splash > 0) this.splash(toX, toZ, owner, damage * 0.45, sType.splash, hit, sType.ap);
    sim.emit({
      type: 'shot',
      unit: shooter,
      owner,
      fromX: ox,
      fromZ: oz,
      fromY: oy,
      toX,
      toZ,
      toY: relief && hit < 0 ? Math.max(map.heightAt(toX, toZ) + 0.05, oy + rise * endT) : map.heightAt(toX, toZ) + (hit >= 0 ? u.elev[hit] + (UNIT_TYPES[u.kind[hit]].fly ? 0.1 : 0.7) : 0.5),
      hit: hit >= 0,
      target: hit,
    });
    for (let k = Math.min(whizzed, 16) - 1; k >= 0; k--) {
      const j = this.whizzed[k];
      if (Math.hypot(u.x[j] - ox, u.z[j] - oz) < endT + 1) sim.tactics.nearMiss(j, ox, oz, false);
    }
    if (hit < 0) {
      // A stray round is all it takes to set off a fuel drum.
      const s = block ? sim.structureById(block) : undefined;
      if (s?.kind === 'drums') sim.damageStructure(s, damage);
      return -1;
    }

    const crit = aimed && hitPerp < 0.35 ? 2 : 1;
    const cover = u.layer[hit] === 1 ? DECK_COVER : 1;
    if (suppress > 0) u.suppressed[hit] = Math.max(u.suppressed[hit], suppress * (cover < 1 ? 0.5 : 1));
    const st = shooter >= 0 ? UNIT_TYPES[u.kind[shooter]] : null;
    const soft = !UNIT_TYPES[u.kind[hit]].vehicle;
    this.damageUnit(hit, damage * crit * cover * (st && soft ? st.infantryMul : 1), shooter, !!st?.ap);
    return hit;
  }

  /**
   * Direct-control shot: a 3D ray from the camera through the crosshair, so what's under the
   * crosshair is what gets hit. Soldiers have a body cylinder and a head sphere (head hits multiply
   * damage); drones are a sphere. Ground, rocks, walls and buildings stop the round by height, so a
   * parapet covers a defender's body but not their head.
   */
  aimedShot(o: AimedShot): AimedResult {
    const sim = this.sim;
    const u = sim.units;
    const map = sim.map;
    const cp = Math.cos(o.pitch);
    const dx = Math.sin(o.yaw) * cp;
    const dy = Math.sin(o.pitch);
    const dz = Math.cos(o.yaw) * cp;
    const { ex, ey, ez } = o;

    let maxT = o.startT + o.range;
    let block: Structure | undefined;
    const rooms = map.houses.length > 0;
    let floor = 0;
    for (let t = o.startT; t <= maxT; t += 0.12) {
      const px = ex + dx * t;
      const py = ey + dy * t;
      const pz = ez + dz * t;
      const tx = Math.floor(px);
      const tz = Math.floor(pz);
      if (!map.inBounds(tx, tz)) {
        maxT = t;
        break;
      }
      const g = map.heightAt(px, pz);
      if (py < g) {
        maxT = t;
        break;
      }
      const tile = map.idx(tx, tz);
      if (map.relief && !map.structAt[tile]) {
        const top = map.top[tile] * TOP_STEP;
        if (rooms) {
          const near = o.nearR > 0 && Math.hypot(px - o.nearX, pz - o.nearZ) < o.nearR;
          const now = near && py >= g + map.deckH[tile] - 0.3 ? 0 : map.storey(tile, px, py, pz);
          if (now === 3 || (now && floor && now !== floor && !map.throughWell(floor, now, px - dx * 0.12, py - dy * 0.12, pz - dz * 0.12, px, py, pz))) {
            maxT = t;
            break;
          }
          floor = now;
          if (map.tall[tile]) {
            if (!map.solidAt(tile, px, py, pz) || (near && map.deck[tile])) continue;
            maxT = t;
            break;
          }
        }
        if (top === 0 || py >= g + top || (o.nearR > 0 && map.deck[tile] && Math.hypot(px - o.nearX, pz - o.nearZ) < o.nearR)) continue;
        maxT = t;
        break;
      }
      if (map.blocked[tile] === Block.Terrain) {
        if (py < g + ROCK_H) {
          maxT = t;
          break;
        }
        continue;
      }
      const sid = map.structAt[tile];
      const b = map.blocked[tile];
      if (!sid && b !== Block.Structure && b !== Block.Gate) continue;
      if (o.nearR > 0 && Math.hypot(px - o.nearX, pz - o.nearZ) < o.nearR) continue;
      const s = sid ? sim.structureById(sid) : undefined;
      if (py < g + (s ? structureTop(s.kind) : 2.2)) {
        maxT = t;
        block = s;
        break;
      }
    }

    let hit = -1;
    let hitT = maxT;
    let head = false;
    const gate = block?.kind === 'gate' ? block.id : 0;
    let whizzed = 0;
    const hl = dx * dx + dz * dz;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === o.owner || j === o.shooter) continue;
      // (Nobody behind the wall can be hit, whatever has been hit in its gateway.)
      const far = gate && this.inGateway(j, gate) ? (hit < 0 ? maxT + GATEWAY / Math.hypot(dx, dz) : hitT) : Math.min(hitT, maxT);
      const type = UNIT_TYPES[u.kind[j]];
      const bx = u.x[j];
      const bz = u.z[j];
      // Cheap reject: too far from the ray in the ground plane.
      const rx = bx - ex;
      const rz = bz - ez;
      const along = hl > 1e-6 ? (rx * dx + rz * dz) / hl : 0;
      if (hl > 1e-6 && (along < o.startT - 1 || along > far + 1)) continue;
      const by = map.heightAt(bx, bz) + u.elev[j];
      if (type.fly) {
        const th = raySphere(ex, ey, ez, dx, dy, dz, bx, by + 0.15, bz, FLYER_R);
        if (th >= o.startT && th < far) {
          hit = j;
          hitT = th;
          head = false;
        }
        continue;
      }
      if (type.hitbox) {
        // Vehicles: one box-ish cylinder, no weak spot.
        if (hl < 1e-6) continue;
        const [vr, vh] = type.hitbox;
        const tc = along;
        if (tc < o.startT || tc >= far + vr) continue;
        const px = ex + dx * tc - bx;
        const pz = ez + dz * tc - bz;
        const perp2 = px * px + pz * pz;
        if (perp2 > vr * vr) continue;
        const enter = Math.max(o.startT, tc - Math.sqrt(vr * vr - perp2) / Math.sqrt(hl));
        const yy = ey + dy * enter;
        if (enter >= far || yy < by - 0.05 || yy > by + vh) continue;
        hit = j;
        hitT = enter;
        head = false;
        continue;
      }
      const p = u.posture[j];
      const lie = p === Posture.Prone ? PRONE_REACH : 0;
      const th = raySphere(ex, ey, ez, dx, dy, dz, bx + Math.sin(u.heading[j]) * lie, by + HEAD_BY_POSTURE[p], bz + Math.cos(u.heading[j]) * lie, HEAD_R);
      if (th >= o.startT && th < far) {
        hit = j;
        hitT = th;
        head = true;
      }
      if (hl < 1e-6) continue;
      const tc = along;
      if (tc < o.startT || tc >= far) continue;
      const px = ex + dx * tc - bx;
      const pz = ez + dz * tc - bz;
      const rr = type.radius * 0.85;
      const perp2 = px * px + pz * pz;
      if (perp2 < NEAR_MISS * NEAR_MISS && Math.abs(ey + dy * tc - by - 0.6) < 1.6) this.whizzed[whizzed++ & 15] = j;
      if (perp2 > rr * rr) continue;
      const yy = ey + dy * tc;
      if (yy < by || yy > by + BODY_BY_POSTURE[p]) continue;
      hit = j;
      hitT = Math.max(o.startT, tc - Math.sqrt(rr * rr - perp2) / Math.sqrt(hl));
      head = false;
    }

    const lamp = sim.devices.lampHit(o.owner, ex, ey, ez, dx, dy, dz, o.startT, hitT);
    if (lamp) {
      hit = -1;
      hitT = lamp.t;
      block = undefined;
    }

    if (!o.quiet) this.bang(o.shooter, o.owner, o.mx, o.mz);
    if (o.shooter >= 0) u.lastShot[o.shooter] = sim.tick;
    const x = ex + dx * hitT;
    const y = ey + dy * hitT;
    const z = ez + dz * hitT;
    sim.emit({
      type: 'shot',
      unit: o.shooter,
      owner: o.owner,
      fromX: o.mx,
      fromZ: o.mz,
      fromY: o.my,
      toX: x,
      toZ: z,
      toY: y,
      hit: hit >= 0,
      target: hit,
      head,
      lag: o.lag,
      quiet: o.quiet || undefined,
      byHand: true,
    });
    for (let k = Math.min(whizzed, 16) - 1; k >= 0; k--) {
      const j = this.whizzed[k];
      if (j !== hit && (u.x[j] - ex) * dx + (u.z[j] - ez) * dz < hitT * hl + 1) sim.tactics.nearMiss(j, o.mx, o.mz, false);
    }
    if (hit >= 0) {
      if (o.suppress > 0) u.suppressed[hit] = Math.max(u.suppressed[hit], o.suppress);
      const st = o.shooter >= 0 ? UNIT_TYPES[u.kind[o.shooter]] : null;
      const soft = !UNIT_TYPES[u.kind[hit]].vehicle;
      const sly = !!st?.silenced && sim.awareness.unaware(hit, o.shooter);
      this.damageUnit(hit, o.damage * (head ? o.headshot : 1) * (sly ? AMBUSH_AIMED : 1) * (st && soft ? st.infantryMul : 1), o.shooter, !!st?.ap);
    } else if (
      block &&
      (block.owner !== o.owner || block.kind === 'drums') &&
      (block.owner !== 0 || block.kind === 'drums') &&
      (!STRUCTURE_DEFS[block.kind].armored || (o.shooter >= 0 && UNIT_TYPES[u.kind[o.shooter]].siege)) &&
      o.structDamage > 0
    ) {
      sim.damageStructure(block, o.structDamage, o.shooter >= 0 && UNIT_TYPES[u.kind[o.shooter]].siege);
    }
    if (lamp) sim.devices.smash(lamp.s, o.owner);
    const sp = o.shooter >= 0 ? UNIT_TYPES[u.kind[o.shooter]] : null;
    if (sp && sp.splash > 0) {
      this.splash(x, z, o.owner, o.damage * 0.45, sp.splash, hit, sp.ap);
      sim.emit({ type: 'explosion', x, z, owner: o.owner });
    }
    return { unit: hit, head, x, y, z };
  }

  /** Fire a possessed soldier's weapon along the camera ray (magazine, bloom and movement apply). */
  controlledFire(i: number, c: ControlAim, moving: boolean): void {
    const sim = this.sim;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    if (t.mag === 0 || (t.artillery && u.cooldown[i] > 0) || u.reload[i] > 0 || u.plantTimer[i] > 0) return;
    if (t.artillery) {
      if (u.deploy[i] < 1) return;
      const base0 = sim.map.heightAt(u.x[i], u.z[i]);
      const e = this.eyeFor(u.x[i], base0 + 1.2, u.z[i], c);
      const g = this.groundPoint(e.x, e.y, e.z, c.yaw, c.pitch ?? -0.2, t.range + 8);
      if (!g) return;
      const d = Math.hypot(g.x - u.x[i], g.z - u.z[i]);
      if (d < t.artillery.minRange || d > t.range) {
        sim.emit({ type: 'notice', owner: u.owner[i], text: d < t.artillery.minRange ? 'Too close for the howitzer' : 'Out of range' });
        u.cooldown[i] = 10;
        return;
      }
      this.fireShell(i, g.x, g.z);
      u.cooldown[i] = t.cooldown;
      return;
    }
    if (u.ammo[i] === 0) {
      u.reload[i] = t.reloadSec * this.sim.service.quick(i);
      return;
    }
    const gun = gunOf(u.kind[i]);
    if (!gun || (c.single && gun.auto && u.trigger[i])) return;
    // The gun cycles faster than the clock ticks: a round goes off at its own moment within this tick.
    const every = (TICK_RATE * 60) / gun.rpm;
    while (u.wait[i] < 1 && u.ammo[i] > 0) {
      const lag = u.wait[i];
      u.wait[i] += every;
      this.round(i, c, moving, gun, lag * TICK_SEC);
      if (c.single && gun.auto) break;
    }
    if (u.ammo[i] === 0) u.reload[i] = t.reloadSec * this.sim.service.quick(i);
  }

  /** How far off the crosshair a round fired by hand can go (radians). */
  handSpread(i: number, aim: boolean, moving: boolean): number {
    const { units: u, service } = this.sim;
    const t = UNIT_TYPES[u.kind[i]];
    const low = u.posture[i] === Posture.Kneel && !moving ? KNEEL_SPREAD : 1;
    return ((t.spread * (aim ? 0.12 : 0.6) + u.bloom[i]) * low + (moving ? 0.015 : 0) + (u.suppressed[i] > 0 ? 0.02 : 0)) * service.steady(i);
  }

  /** One round from a gun fired by hand. */
  private round(i: number, c: ControlAim, moving: boolean, gun: Gun, lag: number): void {
    const sim = this.sim;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    const sigma = this.handSpread(i, c.aim, moving);
    // Shot spreads by itself, however well it's aimed.
    const pattern = gun.pellets > 1 ? t.spread * 0.75 : 0;
    const yaw0 = c.yaw + (sim.rng.next() - 0.5) * 2 * (pattern ? Math.min(sigma, 0.02) : sigma);
    const pitch0 = (c.pitch ?? 0) + (sim.rng.next() - 0.5) * 2 * (pattern ? Math.min(sigma, 0.02) : sigma);
    for (let p = 0; p < gun.pellets; p++) this.pellet(i, c, yaw0, pitch0, pattern, lag, p > 0);
    u.ammo[i]--;
    u.bloom[i] = Math.min(gun.bloomMax, u.bloom[i] + gun.bloom);
  }

  private pellet(i: number, c: ControlAim, yaw0: number, pitch0: number, pattern: number, lag: number, quiet: boolean): void {
    const sim = this.sim;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    let yaw = yaw0;
    let pitch = pitch0;
    if (pattern) {
      const a = sim.rng.next() * Math.PI * 2;
      const r = Math.sqrt(sim.rng.next()) * pattern;
      yaw += Math.cos(a) * r;
      pitch += Math.sin(a) * r;
    }
    const base = sim.map.heightAt(u.x[i], u.z[i]) + u.elev[i];
    // Without camera data, aim from chest height (a level shot hits a standing man).
    const eye = this.eyeFor(u.x[i], base + 0.8, u.z[i], c);
    const cp = Math.cos(pitch);
    const startT = Math.max(0, (u.x[i] - eye.x) * Math.sin(yaw) * cp + (u.z[i] - eye.z) * Math.cos(yaw) * cp + (base + 0.8 - eye.y) * Math.sin(pitch) - 0.2);
    this.aimedShot({
      shooter: i,
      owner: u.owner[i],
      ex: eye.x,
      ey: eye.y,
      ez: eye.z,
      yaw,
      pitch,
      startT,
      range: t.range,
      damage: t.damage,
      headshot: t.headshot,
      suppress: t.suppress,
      structDamage: t.structDamage,
      mx: u.x[i] + Math.sin(c.yaw) * 0.35,
      my: base + MUZZLE_Y,
      mz: u.z[i] + Math.cos(c.yaw) * 0.35,
      nearX: u.x[i],
      nearZ: u.z[i],
      nearR: u.layer[i] === 1 ? 1.1 : 0,
      lag,
      quiet,
    });
  }

  /** Start a reload if the magazine isn't full. */
  startReload(i: number): void {
    const u = this.sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    if (t.mag > 0 && u.reload[i] === 0 && u.ammo[i] < t.mag) u.reload[i] = t.reloadSec * this.sim.service.quick(i);
  }

  /** Can a Breacher of `owner` push a ramp against this (a walkable top with no ramp of ours already on it)? */
  rampable(s: Structure, owner: number): boolean {
    if (STRUCTURE_DEFS[s.kind].deckH === undefined || s.kind === 'stairs' || s.kind === 'ramp') return false;
    for (const r of this.sim.structures) {
      if (r.kind === 'ramp' && r.owner === owner && distToRect(r.tx + 0.5, r.tz + 0.5, s) < RAMP_SPACING) return false;
    }
    return true;
  }

  /** Breacher: shove an assault ramp against structure `s`, on open ground right beside it. */
  placeRamp(i: number, s: Structure): boolean {
    const sim = this.sim;
    const u = sim.units;
    const map = sim.map;
    let best: { tx: number; tz: number } | null = null;
    let bestD = 2.2;
    const consider = (x: number, z: number): void => {
      if (!map.inBounds(x, z)) return;
      const k = map.idx(x, z);
      if (map.blocked[k] !== Block.Free || map.structAt[k] !== 0 || map.treeAt[k] >= 0) return;
      const d = Math.hypot(x + 0.5 - u.x[i], z + 0.5 - u.z[i]);
      if (d < bestD) {
        bestD = d;
        best = { tx: x, tz: z };
      }
    };
    // Square-on to the wall (deck to deck needs a straight step).
    for (let x = s.tx; x < s.tx + s.w; x++) {
      consider(x, s.tz - 1);
      consider(x, s.tz + s.h);
    }
    for (let z = s.tz; z < s.tz + s.h; z++) {
      consider(s.tx - 1, z);
      consider(s.tx + s.w, z);
    }
    if (!best || u.charges[i] === 0) {
      sim.emit({ type: 'notice', owner: u.owner[i], text: 'No room for a ramp here: try another stretch of wall' });
      return false;
    }
    const { tx, tz } = best;
    const rot = Math.atan2(tx < s.tx ? 1 : tx >= s.tx + s.w ? -1 : 0, tz < s.tz ? 1 : tz >= s.tz + s.h ? -1 : 0);
    const r = sim.placeStructure('ramp', u.owner[i], tx, tz, rot);
    if (!r) return false;
    u.charges[i]--;
    sim.emit({ type: 'ramp', owner: u.owner[i], target: s.owner, x: tx + 0.5, z: tz + 0.5 });
    sim.emit({ type: 'notice', owner: s.owner, text: 'The enemy has pushed a ramp against your wall!' });
    return true;
  }

  /** Possessed engineer/operator: plant a charge on the enemy structure you're standing against. */
  startPlant(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    const dozer = UNIT_TYPES[u.kind[i]].dozer;
    if ((u.charges[i] === 0 && !dozer) || u.plantTimer[i] > 0) return;
    let best: Structure | undefined;
    let bestD = dozer ? 1.3 : 1.0;
    const after = sim.mission?.marker;
    for (const s of sim.structures) {
      if (s.owner === u.owner[i] || s.owner === 0 || sim.devices.fuses.has(s.id)) continue;
      if (dozer && !(STRUCTURE_DEFS[s.kind].trap === 'ditch' || (u.charges[i] > 0 && this.rampable(s, u.owner[i])))) continue;
      // (What the mission is about comes before the shed next to it: nobody means to waste their charge on that.)
      const meant = sim.devices.slow.has(s.id) || (after && after.x > s.tx && after.x < s.tx + s.w && after.z > s.tz && after.z < s.tz + s.h);
      const gap = distToRect(u.x[i], u.z[i], s);
      const d = meant && !dozer && gap < 1.4 ? gap - MEANT : gap;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    if (!best || u.layer[i] !== 0) {
      const text = dozer
        ? u.charges[i] > 0
          ? 'Drive right up to an enemy wall (for a ramp) or a ditch (to fill it)'
          : 'Out of ramps: drive up to a ditch to fill it'
        : 'Get right up against an enemy wall, gate or building to plant';
      sim.emit({ type: 'notice', owner: u.owner[i], text });
      return;
    }
    // Three charges, and a loud mistake if one goes on a shed: they're for what you came for.
    const { slow } = sim.devices;
    if (!dozer && slow.size > 0 && !slow.has(best.id)) {
      const left = sim.structures.filter((s) => slow.has(s.id) && !sim.devices.fuses.has(s.id)).map((s) => `the ${STRUCTURE_DEFS[s.kind].name.toLowerCase()}`);
      if (left.length > 0) {
        sim.emit({ type: 'notice', owner: u.owner[i], text: `Save your charge for ${left.join(' or ')}. Get right up against it` });
        return;
      }
    }
    u.plantTimer[i] = dozer && STRUCTURE_DEFS[best.kind].trap === 'ditch' ? DOZER_FILL_SEC : UNIT_TYPES[u.kind[i]].plantSec;
    u.targetStruct[i] = best.id;
    u.vx[i] = u.vz[i] = 0;
  }

  /** Advance a possessed unit's charge plant; it goes off when the timer runs out. */
  tickPlant(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    if (u.plantTimer[i] <= 0) return;
    u.vx[i] = u.vz[i] = 0;
    u.plantTimer[i] -= TICK_SEC;
    if (u.plantTimer[i] > 0) return;
    u.plantTimer[i] = 0;
    const s = sim.structureById(u.targetStruct[i]);
    u.targetStruct[i] = -1;
    if (s && UNIT_TYPES[u.kind[i]].dozer) {
      if (STRUCTURE_DEFS[s.kind].trap === 'ditch') sim.damageStructure(s, s.hp + 1);
      else this.placeRamp(i, s);
    } else if (s && u.charges[i] > 0) {
      u.charges[i]--;
      if (!sim.devices.light(s, u.owner[i])) this.explode(s, i);
    }
  }

  /** The camera position a control command came from (clamped near the unit), or a default eye. */
  private eyeFor(x: number, y: number, z: number, c: ControlAim): { x: number; y: number; z: number } {
    if (c.ex === undefined || c.ey === undefined || c.ez === undefined) return { x, y, z };
    const dx = c.ex - x;
    const dy = c.ey - y;
    const dz = c.ez - z;
    const d = Math.hypot(dx, dy, dz);
    const k = d > 4 ? 4 / d : 1;
    return { x: x + dx * k, y: y + dy * k, z: z + dz * k };
  }

  // ------------------------------------------------------------------ gun towers

  /** A gun tower is crewed while one of its owner's soldiers stands on top of it. */
  crewed(s: Structure): boolean {
    const u = this.sim.units;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== s.owner || u.layer[i] !== 1 || !UNIT_TYPES[u.kind[i]].armed) continue;
      if (u.x[i] >= s.tx && u.x[i] < s.tx + s.w && u.z[i] >= s.tz && u.z[i] < s.tz + s.h) return true;
    }
    return false;
  }

  turretRange(s: Structure): number {
    const def = STRUCTURE_DEFS[s.kind];
    return (def.turret?.range ?? 0) * (1 + 0.12 * (def.deckH ?? 0));
  }

  /** Muzzle position of a gun tower's gun. */
  turretMuzzle(s: Structure): { x: number; y: number; z: number } {
    const cx = s.tx + s.w / 2;
    const cz = s.tz + s.h / 2;
    return {
      x: cx + Math.sin(s.aim) * 0.7,
      y: this.sim.map.heightAt(cx, cz) + (STRUCTURE_DEFS[s.kind].deckH ?? 0) + 0.95,
      z: cz + Math.cos(s.aim) * 0.7,
    };
  }

  private updateTurrets(): void {
    const sim = this.sim;
    const u = sim.units;
    for (const s of sim.structures) {
      const spec = STRUCTURE_DEFS[s.kind].turret;
      if (!spec) continue;
      if (s.cooldown > 0) s.cooldown--;
      if (s.wait > 0) s.wait = Math.max(0, s.wait - 1);
      if (s.reload > 0) {
        s.reload -= TICK_SEC;
        if (s.reload <= 0) {
          s.reload = 0;
          s.ammo = spec.mag;
        }
      }
      if (sim.tick < s.manualUntil) continue;
      if ((sim.tick + s.id) % ENGAGE_INTERVAL !== 0 && s.target < 0) continue;
      if (!this.crewed(s)) {
        s.target = -1;
        continue;
      }
      const range = this.turretRange(s);
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      const valid = (t: number): boolean =>
        u.isAlive(t) && u.owner[t] !== s.owner && sim.vision.isSeen(s.owner, t) && Math.hypot(u.x[t] - cx, u.z[t] - cz) <= range;
      if ((sim.tick + s.id) % ENGAGE_INTERVAL === 0 || !valid(s.target)) s.target = this.turretTarget(s, range, cx, cz);
      const t = s.target;
      if (t < 0) continue;
      const want = Math.atan2(u.x[t] - cx, u.z[t] - cz);
      s.aim = turnToward(s.aim, want, spec.turn * TICK_SEC);
      if (s.cooldown > 0 || Math.abs(wrapAngle(want - s.aim)) > 0.12) continue;
      const dist = Math.hypot(u.x[t] - cx, u.z[t] - cz);
      const spread = spec.spread * (0.6 + (0.8 * dist) / range);
      const m = this.turretMuzzle(s);
      const hit = this.fireFrom(-1, s.owner, m.x, m.z, m.y, true, s.aim + (sim.rng.next() - 0.5) * 2 * spread, range + 2, spec.autoDamage, false, 0, t);
      const cover = u.layer[t] === 1 ? 0.5 : 1;
      u.suppressed[t] = Math.max(u.suppressed[t], spec.suppress * (hit === t ? 1 : 0.6) * cover);
      // (Long bursts, on average as often as the numbers say.)
      s.string = ((s.string ?? 0) + 1) % TOWER_GUN.string;
      s.cooldown = s.string ? TOWER_GUN.beat - 1 : spec.autoCooldown + (TOWER_GUN.string - 1) * (spec.autoCooldown - TOWER_GUN.beat + 1);
    }
  }

  private turretTarget(s: Structure, range: number, cx: number, cz: number): number {
    const u = this.sim.units;
    const map = this.sim.map;
    const seen = this.sim.vision.seen[s.owner];
    let best = -1;
    let bestD = range;
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === s.owner || !seen[j]) continue;
      const d = Math.hypot(u.x[j] - cx, u.z[j] - cz);
      if (d >= bestD) continue;
      // From up top only rocks block the view (drones are never hidden).
      let clear = true;
      if (map.relief) clear = !!UNIT_TYPES[u.kind[j]].fly || map.clearLine(cx, map.heightAt(cx, cz) + (STRUCTURE_DEFS[s.kind].deckH ?? 0) + 0.95, cz, u.x[j], this.aimY(j), u.z[j]);
      else if (!UNIT_TYPES[u.kind[j]].fly) {
        const steps = Math.ceil(d / 0.4);
        for (let k = 1; k < steps; k++) {
          const f = k / steps;
          const tx = Math.floor(cx + (u.x[j] - cx) * f);
          const tz = Math.floor(cz + (u.z[j] - cz) * f);
          if (map.blocked[map.idx(tx, tz)] === Block.Terrain) {
            clear = false;
            break;
          }
        }
      }
      if (clear) {
        bestD = d;
        best = j;
      }
    }
    return best;
  }

  /** Hand-aimed burst from a gun tower (needs a soldier up top). */
  turretFire(s: Structure, c: ControlAim): void {
    const spec = STRUCTURE_DEFS[s.kind].turret;
    if (!spec || s.reload > 0) return;
    if (!this.crewed(s)) return;
    if (s.ammo === 0) {
      s.reload = spec.reloadSec;
      return;
    }
    while ((s.wait ?? 0) < 1 && s.ammo > 0) {
      const lag = (s.wait ?? 0) * TICK_SEC;
      s.wait = (s.wait ?? 0) + (TICK_RATE * 60) / TOWER_GUN.rpm;
      this.turretRound(s, c, lag);
    }
    if (s.ammo === 0) s.reload = spec.reloadSec;
  }

  private turretRound(s: Structure, c: ControlAim, lag: number): void {
    const sim = this.sim;
    const spec = STRUCTURE_DEFS[s.kind].turret!;
    const sigma = spec.spread * (c.aim ? 0.15 : 0.35);
    const yaw = c.yaw + (sim.rng.next() - 0.5) * 2 * sigma;
    const pitch = (c.pitch ?? 0) + (sim.rng.next() - 0.5) * 2 * sigma;
    const m = this.turretMuzzle(s);
    const eye = this.eyeFor(m.x, m.y + 0.4, m.z, c);
    const cp = Math.cos(pitch);
    const startT = Math.max(0, (m.x - eye.x) * Math.sin(yaw) * cp + (m.z - eye.z) * Math.cos(yaw) * cp);
    this.aimedShot({
      shooter: -1,
      owner: s.owner,
      ex: eye.x,
      ey: eye.y,
      ez: eye.z,
      yaw,
      pitch,
      startT,
      range: this.turretRange(s),
      damage: spec.damage,
      headshot: 1.5,
      suppress: spec.suppress,
      structDamage: 8,
      mx: m.x,
      my: m.y,
      mz: m.z,
      nearX: s.tx + s.w / 2,
      nearZ: s.tz + s.h / 2,
      nearR: 1.6,
      lag,
      quiet: false,
    });
    s.ammo--;
  }

  /** Strike-drone warhead (or any blast) at a point. */
  blast(x: number, z: number, y: number, owner: number, b: { damage: number; radius: number; structDamage: number }): void {
    const sim = this.sim;
    const u = sim.units;
    sim.emit({ type: 'explosion', x, z, owner });
    this.bang(-1, owner, x, z);
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner) continue;
      const jy = sim.map.heightAt(u.x[j], u.z[j]) + u.elev[j] + 0.5;
      const d = Math.hypot(u.x[j] - x, u.z[j] - z, (jy - y) * 0.7);
      if (d < b.radius) this.damageUnit(j, b.damage * (1 - (0.6 * d) / b.radius) * this.shelter(x, Math.max(y, sim.map.heightAt(x, z) + 0.4), z, j), -1, true);
    }
    for (const s of [...sim.structures]) {
      if (s.owner === owner || s.owner === 0) continue;
      const d = distToRect(x, z, s);
      if (d < b.radius * 0.6) sim.damageStructure(s, b.structDamage * (1 - d / b.radius), true);
    }
    sim.devices.heat(x, z, b.radius * 0.8);
    if (sim.map.relief) sim.map.clearBrush(x, z, b.radius * 0.6);
  }

  // ------------------------------------------------------------------ splash & artillery

  /** Shells in flight (howitzers). */
  readonly shells: {
    owner: number;
    shooter: number;
    kind: number;
    x: number;
    z: number;
    t: number;
    T: number;
    /** Warhead (mortar rounds); otherwise the shooter kind's artillery blast. */
    blast?: { damage: number; radius: number; structDamage: number };
  }[] = [];
  private lastCounterNotice = new Map<number, number>();

  /** Area damage around an impact (not the unit that took the direct hit). */
  private splash(x: number, z: number, owner: number, dmg: number, radius: number, skip: number, ap: boolean): void {
    const u = this.sim.units;
    this.sim.devices.heat(x, z, radius * 0.7);
    for (let j = 0; j < u.count; j++) {
      if (!u.alive[j] || u.owner[j] === owner || j === skip || UNIT_TYPES[u.kind[j]].fly) continue;
      const d = Math.hypot(u.x[j] - x, u.z[j] - z);
      if (d < radius) this.damageUnit(j, dmg * (1 - (0.5 * d) / radius) * this.shelter(x, this.sim.map.heightAt(x, z) + 0.6, z, j), -1, ap);
    }
  }

  /** What's left of a blast by the time it gets to somebody behind the walls, or under the roof, of a house (1 = all of it). */
  private shelter(x: number, y: number, z: number, j: number): number {
    const { map, units: u } = this.sim;
    if (!map.houses.length || map.clearLine(x, y, z, u.x[j], this.aimY(j), u.z[j])) return 1;
    return map.upper.length && map.floorsApart(x, y, z, u.x[j], this.aimY(j), u.z[j]) ? 0 : 0.15;
  }

  /** Where a ray from the camera meets the ground, or null. */
  groundPoint(ex: number, ey: number, ez: number, yaw: number, pitch: number, reach: number): { x: number; z: number } | null {
    const map = this.sim.map;
    const cp = Math.cos(pitch);
    const dx = Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = Math.cos(yaw) * cp;
    for (let t = 0.5; t < reach * 1.5; t += 0.25) {
      const x = ex + dx * t;
      const z = ez + dz * t;
      if (!map.inBounds(Math.floor(x), Math.floor(z))) return null;
      if (ey + dy * t <= map.heightAt(x, z)) return { x, z };
    }
    return null;
  }

  /** Lob a shell at a point; it lands after a flight time, a little off the mark. */
  fireShell(i: number, tx: number, tz: number): void {
    const sim = this.sim;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    const art = t.artillery;
    if (!art) return;
    const d = Math.hypot(tx - u.x[i], tz - u.z[i]);
    const miss = art.scatter * Math.min(1, d / t.range) * sim.rng.next();
    const a = sim.rng.next() * Math.PI * 2;
    const x = Math.min(Math.max(tx + Math.cos(a) * miss, 0.5), sim.map.width - 0.5);
    const z = Math.min(Math.max(tz + Math.sin(a) * miss, 0.5), sim.map.height - 0.5);
    const T = Math.max(0.8, d / art.shellSpeed);
    this.shells.push({ owner: u.owner[i], shooter: i, kind: u.kind[i], x, z, t: 0, T });
    u.heading[i] = Math.atan2(tx - u.x[i], tz - u.z[i]);
    u.lastShot[i] = sim.tick;
    this.bang(i, u.owner[i], u.x[i], u.z[i]);
    sim.emit({
      type: 'shell',
      owner: u.owner[i],
      fromX: u.x[i],
      fromZ: u.z[i],
      fromY: sim.map.heightAt(u.x[i], u.z[i]) + 1.1,
      toX: x,
      toZ: z,
      toY: sim.map.heightAt(x, z),
      flight: T,
    });
  }

  private updateShells(): void {
    for (let k = this.shells.length - 1; k >= 0; k--) {
      const s = this.shells[k];
      s.t += TICK_SEC;
      if (s.t < s.T) continue;
      this.shells.splice(k, 1);
      const blast = s.blast ?? UNIT_TYPES[s.kind].artillery?.blast;
      if (blast) this.blast(s.x, s.z, this.sim.map.heightAt(s.x, s.z), s.owner, blast);
    }
  }

  /**
   * Howitzers: pick something in range (a structure you ordered, the unit you ordered, or the
   * nearest enemy your side can see), stop, deploy, then fire. Assaults bombard the walls in front of them.
   */
  private doArtillery(i: number): void {
    const sim = this.sim;
    const u = sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    const art = t.artillery!;
    const owner = u.owner[i];
    let aim: { x: number; z: number } | null = null;
    let approach = false;
    switch (u.order[i]) {
      case Order.Breach: {
        const s = sim.structureById(u.targetStruct[i]);
        if (!s || s.owner === owner) return this.finishBreach(i);
        aim = { x: s.tx + s.w / 2, z: s.tz + s.h / 2 };
        approach = true;
        break;
      }
      case Order.Attack: {
        const j = u.target[i];
        if (!u.isAlive(j) || u.owner[j] === owner) {
          u.order[i] = Order.Idle;
          u.target[i] = -1;
          return;
        }
        if (sim.vision.isSeen(owner, j)) aim = { x: u.x[j], z: u.z[j] };
        approach = true;
        break;
      }
      case Order.Assault: {
        const s = this.siegeTarget(i, this.assaultTarget[i]);
        if (s) aim = { x: s.tx + s.w / 2, z: s.tz + s.h / 2 };
        else {
          const goal = this.assaultGoal(this.assaultTarget[i], i);
          if (!goal) {
            u.order[i] = Order.Idle;
            this.assault[i] = 0;
            return;
          }
          aim = { x: goal.x, z: goal.z };
        }
        approach = true;
        break;
      }
      case Order.Move:
      case Order.Follow:
        return;
      default: {
        if ((sim.tick + i) % ENGAGE_INTERVAL === 0) u.target[i] = this.findTarget(i, t.range);
        const j = u.target[i];
        if (u.isAlive(j) && u.owner[j] !== owner && sim.vision.isSeen(owner, j)) aim = { x: u.x[j], z: u.z[j] };
      }
    }
    if (!aim) return;
    const d = Math.hypot(aim.x - u.x[i], aim.z - u.z[i]);
    if (d > t.range * 0.95 || (approach && d < art.minRange)) {
      if (!approach) return;
      // Close in (or back off) to a firing spot on our side of the target, well inside range.
      if (u.repath[i] === 0) {
        const k = (t.range * 0.8) / Math.max(d, 0.01);
        sim.setDestination(i, aim.x + (u.x[i] - aim.x) * k, aim.z + (u.z[i] - aim.z) * k, 0, false);
        u.repath[i] = 40;
      }
      if (d > t.range * 0.95) sim.navigate(i);
      return;
    }
    if (d < art.minRange) return;
    u.vx[i] = u.vz[i] = 0;
    if (u.x[i] === u.px[i] && u.z[i] === u.pz[i]) u.deploy[i] = Math.min(1, u.deploy[i] + TICK_SEC / art.deploySec);
    u.heading[i] = turnToward(u.heading[i], Math.atan2(aim.x - u.x[i], aim.z - u.z[i]), 1.5 * TICK_SEC);
    if (u.deploy[i] < 1 || u.cooldown[i] > 0) return;
    this.fireShell(i, aim.x, aim.z);
    u.cooldown[i] = Math.min(255, t.autoCooldown + sim.rng.int(t.autoJitter + 1));
  }

  /**
   * Mortar pits fire on their own: counter-battery first (any enemy gun that has fired recently and is
   * within reach, seen or not: the radar plots it from its shells), then the nearest enemy your side can
   * see, vehicles before infantry.
   */
  private updateMortars(): void {
    const sim = this.sim;
    const u = sim.units;
    for (const s of sim.structures) {
      const spec = STRUCTURE_DEFS[s.kind].mortar;
      if (!spec) continue;
      if (s.cooldown > 0) {
        s.cooldown--;
        continue;
      }
      if ((sim.tick + s.id) % 10 !== 0) continue;
      const cx = s.tx + s.w / 2;
      const cz = s.tz + s.h / 2;
      let best = -1;
      let bestScore = Infinity;
      let counter = false;
      for (let j = 0; j < u.count; j++) {
        if (!u.alive[j] || u.owner[j] === s.owner || u.owner[j] === 0) continue;
        const t = UNIT_TYPES[u.kind[j]];
        if (t.fly || u.kind[j] === UnitKind.Civilian) continue;
        const d = Math.hypot(u.x[j] - cx, u.z[j] - cz);
        if (d > spec.range || d < spec.minRange) continue;
        const firing = !!t.artillery && sim.tick - u.lastShot[j] < spec.trackSec * TICK_RATE;
        if (!firing && !sim.vision.isSeen(s.owner, j)) continue;
        // Nobody shells their own yard over one shadow in it.
        if (sim.vision.sneaks(j) && sim.tactics.cover.inBase(s.owner, u.x[j], u.z[j])) continue;
        const score = d - (firing ? 1000 : t.vehicle ? 15 : 0);
        if (score < bestScore) {
          bestScore = score;
          best = j;
          counter = firing;
        }
      }
      if (best < 0) continue;
      this.fireMortar(s, spec, u.x[best], u.z[best]);
      s.cooldown = Math.round((spec.cooldownSec * TICK_RATE) / upgradeMul(s, 'speed'));
      if (counter && sim.elapsed - (this.lastCounterNotice.get(s.owner) ?? -1e9) > 45) {
        this.lastCounterNotice.set(s.owner, sim.elapsed);
        sim.emit({ type: 'notice', owner: s.owner, text: 'Counter-battery: your mortar is firing back at an enemy gun' });
      }
    }
  }

  private fireMortar(s: Structure, spec: MortarSpec, tx: number, tz: number): void {
    const sim = this.sim;
    const cx = s.tx + s.w / 2;
    const cz = s.tz + s.h / 2;
    const d = Math.hypot(tx - cx, tz - cz);
    const miss = spec.scatter * Math.min(1, d / spec.range) * sim.rng.next();
    const a = sim.rng.next() * Math.PI * 2;
    const x = Math.min(Math.max(tx + Math.cos(a) * miss, 0.5), sim.map.width - 0.5);
    const z = Math.min(Math.max(tz + Math.sin(a) * miss, 0.5), sim.map.height - 0.5);
    const T = Math.max(0.8, d / spec.shellSpeed);
    s.aim = Math.atan2(tx - cx, tz - cz);
    this.shells.push({ owner: s.owner, shooter: -1, kind: -1, x, z, t: 0, T, blast: spec.blast });
    sim.emit({
      type: 'shell',
      owner: s.owner,
      fromX: cx,
      fromZ: cz,
      fromY: sim.map.heightAt(cx, cz) + 0.8,
      toX: x,
      toZ: z,
      toY: sim.map.heightAt(x, z),
      flight: T,
    });
  }

  /** Assaulting artillery: the nearest enemy wall, tower, gate or building in range. */
  private siegeTarget(i: number, enemy: number): Structure | undefined {
    const u = this.sim.units;
    const t = UNIT_TYPES[u.kind[i]];
    let best: Structure | undefined;
    let bestD = t.range * 0.95;
    for (const s of this.sim.structures) {
      if (s.owner !== enemy || STRUCTURE_DEFS[s.kind].trap) continue;
      const d = Math.hypot(s.tx + s.w / 2 - u.x[i], s.tz + s.h / 2 - u.z[i]);
      if (d < bestD && d > (t.artillery?.minRange ?? 0)) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  /** On top of a house, with vehicle j down in the street below: the armor is thinnest where nobody expects anything. */
  private fromRoof(i: number, j: number): boolean {
    const { map, units: u } = this.sim;
    return u.layer[i] === 1 && u.layer[j] === 0 && map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] > 0 && Math.hypot(u.x[i] - u.x[j], u.z[i] - u.z[j]) < 14;
  }

  /** `ap`: armor-piercing (rockets, tank guns, explosives) ignores a vehicle's armor. `quiet`: without a sound. */
  damageUnit(j: number, dmg: number, attacker: number, ap = false, quiet = false): void {
    const sim = this.sim;
    const u = sim.units;
    if (!u.alive[j] || sim.devices.hidden(j)) return;
    if (!ap) dmg *= UNIT_TYPES[u.kind[j]].armor;
    else if (attacker >= 0 && UNIT_TYPES[u.kind[j]].vehicle && this.fromRoof(attacker, j)) dmg *= FROM_ABOVE;
    if (u.owner[j] === sim.outfit.owner && serves(u.kind[j])) dmg *= sim.outfit.armour;
    sim.service.credit(attacker, j, dmg);
    u.hp[j] -= dmg;
    if (u.hp[j] > 0) sim.hands.hurt(j);
    if (u.hp[j] > 0) sim.tactics.nearMiss(j, attacker >= 0 ? u.x[attacker] : u.x[j], attacker >= 0 ? u.z[attacker] : u.z[j], true);
    if (u.hp[j] <= 0) {
      sim.emit({
        type: 'death',
        unit: j,
        owner: u.owner[j],
        x: u.x[j],
        z: u.z[j],
        y: sim.map.heightAt(u.x[j], u.z[j]) + u.elev[j],
        body: sim.awareness.bodyOf(j),
        kind: u.kind[j],
        who: u.who[j],
        rank: u.rank[j],
        kills: u.kills[j],
      });
      sim.service.lost(j);
      sim.economy.onUnitRemoved(j);
      this.assault[j] = 0;
      u.kill(j);
      sim.tactics.onDeath(j);
      const from = attacker >= 0 ? attacker : j;
      sim.awareness.died(j, u.x[from], u.z[from], attacker >= 0 && !quiet && !UNIT_TYPES[u.kind[attacker]].silenced, quiet);
    } else if ((u.order[j] === Order.Idle || u.order[j] === Order.Follow) && u.target[j] < 0 && UNIT_TYPES[u.kind[j]].armed && attacker >= 0) {
      u.target[j] = attacker; // return fire
    }
  }
}

/** Aim fields of a control command (see Sim `control`). */
export interface ControlAim {
  /** One round for each press of the trigger. */
  single?: boolean;
  yaw: number;
  pitch?: number;
  aim: boolean;
  ex?: number;
  ey?: number;
  ez?: number;
}

/** Distance from a point to a structure's footprint rectangle (0 inside). */
export function distToRect(x: number, z: number, s: Structure): number {
  const dx = Math.max(s.tx - x, 0, x - (s.tx + s.w));
  const dz = Math.max(s.tz - z, 0, z - (s.tz + s.h));
  return Math.hypot(dx, dz);
}
