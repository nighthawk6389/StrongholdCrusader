import * as THREE from 'three';
import { STOREY, TOP_STEP, type GameMap } from '../sim/map';

const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** Classic RTS camera: orbits a ground target at a zoom-dependent pitch. */
export class RtsCameraRig {
  readonly target = new THREE.Vector3();
  private goal = new THREE.Vector3();
  yaw = 0;
  private goalYaw = 0;
  dist = 44;
  private goalDist = 44;
  readonly minDist = 8;
  readonly maxDist = 85;

  constructor(private map: GameMap) {}

  jumpTo(x: number, z: number): void {
    this.goal.set(x, 0, z);
    this.target.set(x, this.map.heightAt(x, z), z);
  }

  lookAtSoft(x: number, z: number): void {
    this.goal.set(x, 0, z);
  }

  /** Screen-relative pan in world units: +right, +up (away from camera). */
  pan(right: number, up: number): void {
    const s = Math.sin(this.goalYaw);
    const c = Math.cos(this.goalYaw);
    // right = (cos, -sin), up/forward = (-sin, -cos)
    this.goal.x += right * c - up * s;
    this.goal.z += -right * s - up * c;
    this.clampGoal();
  }

  /** Pan by a world-space delta (used for touch "grab" panning). */
  panWorld(dx: number, dz: number): void {
    this.goal.x += dx;
    this.goal.z += dz;
    this.clampGoal();
  }

  zoom(factor: number): void {
    this.goalDist = Math.min(this.maxDist, Math.max(this.minDist, this.goalDist * factor));
  }

  rotate(dyaw: number): void {
    this.goalYaw += dyaw;
  }

  /** Snap the orbit angle and zoom (restoring a saved view). */
  setView(yaw: number, dist: number): void {
    this.yaw = this.goalYaw = yaw;
    this.dist = this.goalDist = Math.min(this.maxDist, Math.max(this.minDist, dist));
  }

  private clampGoal(): void {
    this.goal.x = Math.min(Math.max(this.goal.x, 0), this.map.width);
    this.goal.z = Math.min(Math.max(this.goal.z, 0), this.map.height);
  }

  pitch(): number {
    const t = (this.dist - this.minDist) / (this.maxDist - this.minDist);
    return 0.72 + t * 0.36;
  }

  /** Advance smoothing; write the desired eye/look points. */
  update(dt: number, eye: THREE.Vector3, look: THREE.Vector3): void {
    const k = damp(14, dt);
    this.target.x += (this.goal.x - this.target.x) * k;
    this.target.z += (this.goal.z - this.target.z) * k;
    this.target.y += (this.map.heightAt(this.target.x, this.target.z) - this.target.y) * k;
    this.yaw += (this.goalYaw - this.yaw) * damp(12, dt);
    this.dist += (this.goalDist - this.dist) * damp(10, dt);
    const p = this.pitch();
    eye.set(
      this.target.x + Math.sin(this.yaw) * Math.cos(p) * this.dist,
      this.target.y + Math.sin(p) * this.dist,
      this.target.z + Math.cos(this.yaw) * Math.cos(p) * this.dist,
    );
    look.copy(this.target);
  }
}

/** Over-the-shoulder camera for a possessed unit (or a chase camera behind a drone). */
export class OtsCameraRig {
  yaw = 0;
  pitch = -0.08;
  aiming = false;
  /** 0 = standing, 1 = down on a knee: the camera comes down too. */
  low = 0;
  /** 'drone': centred chase camera that can look steeply down (to pick a dive target). */
  mode: 'soldier' | 'drone' | 'turret' | 'vehicle' = 'soldier';

  constructor(private map: GameMap) {}

  /** The view still to be thrown (up, aside) by rounds just fired, and how much of it comes back by itself. */
  private throwUp = 0;
  private throwSide = 0;
  private owedUp = 0;
  private owedSide = 0;
  private sinceKick = 9;
  /** The shove of a shot against the camera: how far back it is right now. */
  private shove = 0;

  /** A round goes off: the view is thrown up and aside. */
  kick(up: number, side: number, shove: number): void {
    this.throwUp += up;
    this.throwSide += side;
    this.owedUp += up * 0.72;
    this.owedSide += side * 0.72;
    this.sinceKick = 0;
    this.shove = Math.min(0.16, this.shove + shove);
  }

  /** Recoil running its course: quickly up, and most of the way back once the trigger is let go. */
  recover(dt: number): void {
    const a = 1 - Math.exp(-42 * dt);
    this.turn(-this.throwSide * a, this.throwUp * a);
    this.throwUp -= this.throwUp * a;
    this.throwSide -= this.throwSide * a;
    this.shove *= Math.exp(-16 * dt);
    this.sinceKick += dt;
    if (this.sinceKick < 0.13) return;
    const b = 1 - Math.exp(-6.5 * dt);
    this.turn(this.owedSide * b, -this.owedUp * b);
    this.owedUp -= this.owedUp * b;
    this.owedSide -= this.owedSide * b;
  }

  addLook(dYaw: number, dPitch: number): void {
    // Holding the gun down by hand: that much doesn't have to come back by itself.
    if (dPitch < 0 && this.owedUp > 0) this.owedUp = Math.max(0, this.owedUp + dPitch);
    if (dYaw * this.owedSide > 0) this.owedSide -= Math.sign(this.owedSide) * Math.min(Math.abs(this.owedSide), Math.abs(dYaw));
    this.turn(dYaw, dPitch);
  }

  private turn(dYaw: number, dPitch: number): void {
    this.yaw += dYaw;
    const min = this.mode === 'drone' ? -1.25 : -0.6;
    this.pitch = Math.min(0.55, Math.max(min, this.pitch + dPitch));
  }

  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  update(unitPos: THREE.Vector3, eye: THREE.Vector3, look: THREE.Vector3): void {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const rx = -fz;
    const rz = fx;
    const drone = this.mode === 'drone';
    const turret = this.mode === 'turret';
    const vehicle = this.mode === 'vehicle';
    // In a house, or about to go into one: closer, and low enough for the doorways.
    const own = this.map.inBounds(Math.floor(unitPos.x), Math.floor(unitPos.z)) ? this.map.idx(Math.floor(unitPos.x), Math.floor(unitPos.z)) : 0;
    const over = unitPos.y - this.map.heightAt(unitPos.x, unitPos.z);
    /** In a house with several floors, on whichever of them (or on the stairs); not on its roof or a terrace. */
    const upstairs = over < this.map.tall[own] * STOREY - 0.15;
    const tight = this.mode === 'soldier' && this.map.houses.length && (upstairs || over < 0.8) ? this.map.closeness(unitPos.x, unitPos.z) : 0;
    const back0 = vehicle
      ? this.aiming
        ? 2.2
        : 4.6
      : turret
        ? this.aiming
          ? 0.7
          : 1.0
        : drone
          ? this.aiming
            ? 1.4
            : 2.8
          : this.aiming
            ? 1.25
            : 2.3;
    const back = back0 * (1 - 0.3 * tight);
    const side = drone || turret || vehicle ? 0 : (this.aiming ? 0.42 : 0.6) * (1 - 0.25 * tight);
    const up = -0.32 * tight + (vehicle ? (this.aiming ? 1.9 : 2.5) : turret ? 0.9 : drone ? 1.25 : this.aiming ? 1.15 : 1.3) - (this.mode === 'soldier' ? this.low * 0.32 : 0);
    // Camera boom: shorten it if a wall/building/rock sits between the unit and the camera.
    // (Units up on a wall or tower already look over everything around them.)
    const ex = -fx * back + rx * side;
    const ez = -fz * back + rz * side;
    const boom = Math.hypot(ex, ez);
    const elevated = unitPos.y - this.map.heightAt(unitPos.x, unitPos.z) > 0.5;
    // Halfway up a wall, the wall itself is in the way as far as it goes.
    const eyeH = unitPos.y - this.map.heightAt(unitPos.x, unitPos.z) + up;
    const tall = (x: number, z: number): boolean => {
      const [tx, tz] = [Math.floor(x), Math.floor(z)];
      if (!this.map.inBounds(tx, tz)) return false;
      const i = this.map.idx(tx, tz);
      return this.map.deck[i] === 1 && this.map.deckH[i] + 0.35 > eyeH;
    };
    // Real ground: whatever reaches up as far as the camera is in its way, on a roof as much as under one.
    const { relief } = this.map;
    const under = this.map.tall[own] ? upstairs : this.map.lid[own] > 0 && over < 0.8;
    // (On the stairs there's none until the one of the floor above.)
    const storey = this.map.tall[own] ? Math.floor((over + 0.05) / STOREY) : 0;
    const ceiling = under && (!this.map.tall[own] || over - storey * STOREY < 0.2) ? this.map.heightAt(unitPos.x, unitPos.z) + storey * STOREY + 1.32 : Infinity;
    const eyeY = Math.min(ceiling, unitPos.y + up - this.pitch * 0.9 * (1 - 0.6 * tight));
    const above = (x: number, z: number): boolean => {
      const [tx, tz] = [Math.floor(x), Math.floor(z)];
      if (!this.map.inBounds(tx, tz)) return false;
      const i = this.map.idx(tx, tz);
      const top = this.map.top[i] * TOP_STEP;
      if (this.map.tall[i]) return this.map.solidAt(i, x, eyeY - 0.12, z) || this.map.storey(i, x, eyeY + 0.06, z) === 3 || this.map.storey(i, x, eyeY - 0.06, z) === 3;
      // A house's walls, windows and lintels, and its roof from below.
      if (this.map.house[i] && !elevated) {
        if (this.map.blocked[i] && !(this.map.lid[i] && top < 1 && this.map.lid[i] * TOP_STEP > 1.3)) return true;
        const floor = this.map.storey(i, x, eyeY + 0.06, z);
        if (floor === 3 || (floor === 2 && under)) return true;
      }
      return this.map.heightAt(x, z) + (top > 0 ? top + 0.12 : 0.25) > eyeY - 0.05;
    };
    // Pitch also raises/lowers the camera a little so looking up/down feels natural.
    if (tight > 0) {
      // In a room: out to the side first, then back as far as the wall. (Straight back along the slant, a wall close
      // behind would leave nothing to see but your own helmet.)
      const clear = (x: number, z: number, dx: number, dz: number, far: number, keep: number): number => {
        for (let t = 0.1; t <= far + keep; t += 0.05) if (above(x + dx * t, z + dz * t)) return Math.max(0, t - keep);
        return far;
      };
      const s = clear(unitPos.x, unitPos.z, rx, rz, side, 0.16);
      const [sx, sz] = [unitPos.x + rx * s, unitPos.z + rz * s];
      const b = clear(sx, sz, -fx, -fz, back, 0.22);
      eye.set(sx - fx * b, eyeY, sz - fz * b);
    } else {
      let k = 1;
      for (let t = 0.1; t <= boom + 0.3; t += 0.1) {
        const f = t / boom;
        if (relief ? above(unitPos.x + ex * f, unitPos.z + ez * f) : elevated ? tall(unitPos.x + ex * f, unitPos.z + ez * f) : !this.map.isWalkable(unitPos.x + ex * f, unitPos.z + ez * f)) {
          k = Math.max(0.12, (t - 0.35) / boom);
          break;
        }
      }
      eye.set(unitPos.x + ex * k, eyeY, unitPos.z + ez * k);
    }
    eye.x -= fx * this.shove;
    eye.z -= fz * this.shove;
    const ground = this.map.heightAt(eye.x, eye.z) + 0.35;
    if (eye.y < ground) eye.y = ground;
    look.set(
      unitPos.x + rx * side + fx * 20 * Math.cos(this.pitch),
      unitPos.y + 1.0 - (this.mode === 'soldier' ? this.low * 0.3 : 0) + Math.sin(this.pitch) * 20,
      unitPos.z + rz * side + fz * 20 * Math.cos(this.pitch),
    );
  }
}

/** Smoothly moves the real camera toward desired eye/look points (gives mode-switch swoops). */
export class CameraDirector {
  readonly eye = new THREE.Vector3();
  readonly look = new THREE.Vector3();
  private initialized = false;
  private swoop = 0;

  constructor(private camera: THREE.PerspectiveCamera) {}

  startSwoop(): void {
    this.swoop = 0.6;
  }

  apply(dt: number, eye: THREE.Vector3, look: THREE.Vector3, fov: number): void {
    if (!this.initialized) {
      this.eye.copy(eye);
      this.look.copy(look);
      this.initialized = true;
    }
    const rate = this.swoop > 0 ? 7 : 40;
    this.swoop = Math.max(0, this.swoop - dt);
    const k = damp(rate, dt);
    this.eye.lerp(eye, k);
    this.look.lerp(look, k);
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.look);
    if (Math.abs(this.camera.fov - fov) > 0.05) {
      this.camera.fov += (fov - this.camera.fov) * damp(10, dt);
      this.camera.updateProjectionMatrix();
    }
  }
}
