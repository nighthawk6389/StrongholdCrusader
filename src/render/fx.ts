import { gunOf } from '../sim/guns';
import * as THREE from 'three';
import type { BattleDetail } from './detail/battle';
import { UNIT_TYPES } from '../sim/unitTypes';
import type { GameMap } from '../sim/map';
import type { Sim, SimEvent } from '../sim/sim';
import type { Flare } from '../sim/vision';
import { FLARE_SEC } from '../sim/vision';
import { COLORS, TEAM_COLORS } from './palette';
import { Particles } from './particles';

interface Timed {
  mesh: THREE.Mesh;
  life: number;
  max: number;
}

/** Pooled effects: tracers, smoke/dust/fire particles, shells, move markers, fallen soldiers. */
export class Fx {
  readonly group = new THREE.Group();
  private tracers: Timed[] = [];
  private markers: Timed[] = [];
  /** Tracers fly from gun to target: where each one starts, and how far it has to go. */
  private paths: { from: THREE.Vector3; dir: THREE.Vector3; len: number }[] = [];
  private nextTracer = 0;
  private nextMarker = 0;
  readonly particles: Particles;
  private bodies: THREE.InstancedMesh;
  private bodyCount = 0;
  private bodyCursor = 0;
  private col = new THREE.Color();
  /** Point light used for the possessed unit's muzzle flash. */
  readonly muzzleLight: THREE.PointLight;
  private muzzleLife = 0;
  readonly blastLight: THREE.PointLight;
  private blastLife = 0;
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private flareMeshes: THREE.Mesh[] = [];
  /** Howitzer shells in flight: arc from gun to impact. */
  private shells: { mesh: THREE.Mesh; lob: number; fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t: number; T: number }[] = [];
  private shellGeo = new THREE.SphereGeometry(0.12, 6, 4);
  private shellMat = new THREE.MeshBasicMaterial({ color: 0x2a2620 });
  readonly flareLights: THREE.PointLight[] = [];

  constructor(
    private map: GameMap,
    private kindOf: (unit: number) => number,
    low = false,
  ) {
    this.particles = new Particles(map, low);
    this.group.add(this.particles.group);
    const tracerGeo = new THREE.BoxGeometry(0.035, 0.035, 1);
    tracerGeo.translate(0, 0, 0.5);
    const tracerMat = new THREE.MeshBasicMaterial({
      color: COLORS.tracer,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < 96; i++) {
      const m = new THREE.Mesh(tracerGeo, tracerMat);
      m.visible = false;
      m.frustumCulled = false;
      this.group.add(m);
      this.tracers.push({ mesh: m, life: 0, max: 0.06 });
      this.paths.push({ from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 1 });
    }

    const ringGeo = new THREE.RingGeometry(0.3, 0.42, 28);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(
        ringGeo,
        new THREE.MeshBasicMaterial({ color: COLORS.selection, transparent: true, opacity: 1, depthWrite: false }),
      );
      m.visible = false;
      m.renderOrder = 2;
      this.group.add(m);
      this.markers.push({ mesh: m, life: 0, max: 0.7 });
    }

    const bodyGeo = new THREE.BoxGeometry(0.34, 0.14, 0.86);
    bodyGeo.translate(0, 0.07, 0);
    this.bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), 160);
    this.bodies.count = 0;
    this.bodies.frustumCulled = false;
    for (let i = 0; i < 160; i++) this.bodies.setColorAt(i, this.col.setHex(0xffffff));
    this.group.add(this.bodies);

    this.muzzleLight = new THREE.PointLight(0xffc870, 0, 9, 1.6);
    this.group.add(this.muzzleLight);

    this.blastLight = new THREE.PointLight(0xffa050, 0, 18, 1.4);
    this.group.add(this.blastLight);

    const flareGeo = new THREE.SphereGeometry(0.22, 8, 6);
    const flareMat = new THREE.MeshBasicMaterial({ color: 0xfff6d0 });
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(flareGeo, flareMat);
      m.visible = false;
      this.group.add(m);
      this.flareMeshes.push(m);
    }
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xfff0c0, 0, 26, 1.2);
      this.group.add(l);
      this.flareLights.push(l);
    }
  }

  /** `turret`: centre of the gun tower you're aiming by hand (its shots get the muzzle flash). */
  handle(events: SimEvent[], controlled: number, turret: { x: number; z: number } | null = null): void {
    for (const e of events) {
      switch (e.type) {
        case 'shot': {
          const slot = this.nextTracer++ % this.tracers.length;
          const t = this.tracers[slot];
          const from = this.v1.set(e.fromX, e.fromY, e.fromZ);
          const to = this.v2.set(e.toX, e.toY, e.toZ);
          const len = from.distanceTo(to);
          t.mesh.position.copy(from);
          t.mesh.lookAt(to);
          const path = this.paths[slot];
          path.from.copy(from);
          path.dir.copy(to).sub(from).divideScalar(Math.max(1e-3, len));
          path.len = len;
          t.max = Math.min(0.16, Math.max(0.05, len / 150));
          t.life = t.max;
          this.fly(slot);
          t.mesh.visible = true;
          if (!e.hit) this.particles.impact(e.toX, e.toY - 0.3, e.toZ);
          if (e.quiet) break;
          this.particles.muzzleFlash(e.fromX, e.fromY, e.fromZ, (this.battle ? 0.6 : 1) * (e.unit >= 0 && UNIT_TYPES[this.kindOf(e.unit)].silenced ? 0.3 : 1));
          if (e.unit >= 0 && gunOf(this.kindOf(e.unit))?.sound === 'rocket') {
            // The rocket leaves its smoke hanging in the air behind it, and a blast out of the back of the tube.
            const path1 = this.paths[slot];
            this.particles.gunBlast(e.fromX - path1.dir.x * 0.7, e.fromY, e.fromZ - path1.dir.z * 0.7);
            for (let d = 0.6; d < Math.min(len, 26); d += 0.55) this.particles.greySmoke(e.fromX + path1.dir.x * d, e.fromY + path1.dir.y * d, e.fromZ + path1.dir.z * d, 0.32, 1.5);
          }
          this.battle?.shot(e, this.eye);
          const mine =
            (controlled >= 0 && e.unit === controlled) ||
            (turret !== null && e.unit === -1 && Math.hypot(e.fromX - turret.x, e.fromZ - turret.z) < 1.6);
          if (mine) {
            this.muzzleLight.position.set(e.fromX, e.fromY + 0.1, e.fromZ);
            this.muzzleLife = 0.05;
          }
          break;
        }
        case 'death':
          if (UNIT_TYPES[e.kind]?.vehicle) {
            // A vehicle brews up: fireball, then the wreck burns for a while.
            this.flash(e.x, e.z);
            this.particles.vehicleKill(e.x, e.z);
            this.wreck?.(e.unit);
            break;
          }
          if (UNIT_TYPES[e.kind]?.fly) {
            // A drone shot down: a puff of smoke where it was, then it drops out of the sky.
            this.particles.droneDown(e.x, e.y, e.z);
            this.flash(e.x, e.z);
            break;
          }
          this.particles.bodyFall(e.x, e.y, e.z);
          if (this.battle) this.battle.fall(e);
          else this.addBody(e.x, e.z, e.y, e.owner, e.unit, e.body);
          break;
        case 'explosion':
          this.flash(e.x, e.z);
          this.particles.explosion(e.x, e.z);
          break;
        case 'shell':
          // Muzzle blast at the gun, then a shell arcing toward the target.
          this.particles.gunBlast(e.fromX, e.fromY + 0.4, e.fromZ);
          this.lob(e, 1.12, 1);
          break;
        case 'flashbang':
          this.flash(e.x, e.z);
          this.blastLight.position.y = e.y + 0.4;
          this.particles.sparks(e.x, e.y + 0.2, e.z, 22, [6, 6, 5.4]);
          for (let k = 0; k < 5; k++) this.particles.greySmoke(e.x + (Math.random() - 0.5) * 0.6, e.y + 0.15, e.z + (Math.random() - 0.5) * 0.6, 0.55, 2.2);
          break;
        case 'door':
          this.particles.dust(e.x, this.map.heightAt(e.x, e.z) + 0.1, e.z, 0.25, 0.2, 0.6);
          break;
        case 'frag': {
          // Dust and splinters more than fire.
          this.flash(e.x, e.z);
          this.blastLight.position.y = e.y + 0.6;
          const roof = e.y - this.map.heightAt(e.x, e.z) > 1;
          if (roof || this.map.indoors(e.x, e.z)) {
            this.particles.sparks(e.x, e.y + 0.15, e.z, 26, [6, 4, 2]);
            for (let k = 0; k < 12; k++) this.particles.greySmoke(e.x + (Math.random() - 0.5) * 1.2, e.y + 0.1 + Math.random() * 0.5, e.z + (Math.random() - 0.5) * 1.2, 0.7, 2.6);
          } else {
            this.particles.explosion(e.x, e.z);
            this.particles.sparks(e.x, e.y + 0.15, e.z, 18, [6, 4, 2]);
          }
          break;
        }
        case 'clink':
          this.particles.impact(e.x, this.map.heightAt(e.x, e.z), e.z);
          break;
        case 'stone':
          this.lob(e, 0.75, 0.42);
          break;
        case 'hands':
          if (e.what === 'clink') {
            this.particles.impact(e.x, this.map.heightAt(e.x, e.z), e.z);
            if (e.owner === this.team) this.moveMarker(e.x, e.z);
          } else if (e.what === 'drop' || e.what === 'lift') this.particles.dust(e.x, this.map.heightAt(e.x, e.z) + 0.1, e.z, 0.3, 0.25, 0.8);
          break;
        case 'ignited': {
          const y = this.map.heightAt(e.x, e.z);
          for (let k = 0; k < 6; k++) this.particles.flame(e.x + (Math.random() - 0.5), y, e.z + (Math.random() - 0.5), 1.3);
          break;
        }
        case 'structureDamaged':
          if (Math.random() < 0.25) this.particles.chip(e.x + (Math.random() - 0.5), this.map.heightAt(e.x, e.z) + 1, e.z + (Math.random() - 0.5));
          break;
        case 'device': {
          const y = this.map.heightAt(e.x, e.z);
          if (e.what === 'burst') {
            this.flash(e.x, e.z);
            this.particles.fireball(e.x, e.z);
          } else if (e.what === 'rockfall') {
            this.flash(e.x, e.z);
            this.particles.rockfall(e.x, e.z, 6);
          } else if (e.what === 'smash') this.particles.sparks(e.x, y + 3, e.z, 16, [3, 3, 2.6]);
          else if (e.what === 'cut' || e.what === 'dark') this.particles.sparks(e.x, y + (e.kind === 'alarm' ? 0.8 : 0.7), e.z, 9, [2, 3, 5]);
          else if (e.what === 'light') this.particles.sparks(e.x, y + 0.8, e.z, 4);
          else if (e.what === 'freed') this.particles.sparks(e.x, y + 0.7, e.z, 6);
          break;
        }
        case 'structureDestroyed':
          this.particles.collapse(e.x, e.z, 1);
          break;
      }
    }
  }

  /** Something flying in an arc. */
  private lob(e: { fromX: number; fromY: number; fromZ: number; toX: number; toY: number; toZ: number; flight: number }, lob: number, size: number): void {
    let s = this.shells.find((x) => !x.mesh.visible);
    if (!s) {
      const mesh = new THREE.Mesh(this.shellGeo, this.shellMat);
      this.group.add(mesh);
      s = { mesh, lob: 1, fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, t: 0, T: 1 };
      this.shells.push(s);
    }
    Object.assign(s, { lob, fx: e.fromX, fy: e.fromY, fz: e.fromZ, tx: e.toX, ty: e.toY, tz: e.toZ, t: 0, T: e.flight });
    s.mesh.scale.setScalar(size);
    s.mesh.visible = true;
  }

  /** Put a tracer where it is on its way: a streak that leaves the gun, crosses, and runs into the target. */
  private fly(slot: number): void {
    const t = this.tracers[slot];
    const { from, dir, len } = this.paths[slot];
    const streak = Math.min(len * 0.55, 5);
    const head = Math.min(len, (1 - t.life / t.max) * (len + streak) + streak * 0.5);
    const tail = Math.max(0, head - streak);
    t.mesh.position.copy(from).addScaledVector(dir, tail);
    t.mesh.scale.set(1, 1, Math.max(0.05, head - tail));
  }

  /** Detailed flashes, brass and fallen soldiers, when that look is on. */
  battle: BattleDetail | null = null;
  /** Whose stones get a mark where they land. */
  team = 1;
  /** Called when a vehicle is destroyed. */
  wreck: ((unit: number) => void) | null = null;
  private eye = new THREE.Vector3();

  /** Switch from the plain bodies to the detailed ones. */
  dress(battle: BattleDetail, wreck: (unit: number) => void): void {
    this.battle = battle;
    this.wreck = wreck;
    this.bodies.visible = false;
  }

  /** The light of a blast on its surroundings. */
  private flash(x: number, z: number): void {
    this.blastLight.position.set(x, this.map.heightAt(x, z) + 1.6, z);
    this.blastLife = 0.25;
  }

  /** Plain bodies that can be moved: the number they go by in the battle, and their place in the batch. */
  private places = new Map<number, number>();

  /** Bodies being dragged about, and those from before a battle was loaded (see BattleDetail for the detailed ones). */
  follow(sim: Sim): void {
    if (this.battle) return;
    const { units: u, map } = sim;
    for (const b of sim.awareness.bodies) {
      if (!b.id) continue;
      const y = map.heightAt(b.x, b.z) + b.elev;
      const at = this.places.get(b.id);
      if (at === undefined) {
        if (sim.tick - b.at > 10) this.addBody(b.x, b.z, y, b.owner, b.id, b.id);
      } else if (b.by) this.layBody(at, b.x, y, b.z, Math.atan2(u.x[b.by - 1] - b.x, u.z[b.by - 1] - b.z));
    }
  }

  private layBody(i: number, x: number, y: number, z: number, yaw: number): void {
    const m = new THREE.Matrix4();
    m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
    this.bodies.setMatrixAt(i, m);
    this.bodies.instanceMatrix.needsUpdate = true;
  }

  private addBody(x: number, z: number, y: number, owner: number, seed: number, body = 0): void {
    const i = this.bodyCursor++ % 160;
    for (const [id, at] of this.places) if (at === i) this.places.delete(id);
    if (body) this.places.set(body, i);
    this.layBody(i, x, y, z, (seed * 2.399) % (Math.PI * 2));
    this.col.setHex(TEAM_COLORS[owner] ?? 0xffffff).multiplyScalar(0.55);
    this.bodies.setColorAt(i, this.col);
    this.bodyCount = Math.min(160, this.bodyCount + 1);
    this.bodies.count = this.bodyCount;
    if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
  }

  moveMarker(x: number, z: number, layer = 0): void {
    const m = this.markers[this.nextMarker++ % this.markers.length];
    m.mesh.position.set(x, this.map.footing(x, z, layer) + 0.08, z);
    m.mesh.visible = true;
    m.life = m.max;
  }

  /** Flares drift down on their parachutes while they burn. */
  updateFlares(flares: readonly Flare[], night: number): void {
    this.flareMeshes.forEach((m, i) => {
      const f = flares[i];
      m.visible = !!f;
      if (!f) return;
      const k = f.ttl / FLARE_SEC;
      m.position.set(f.x, this.map.heightAt(f.x, f.z) + 2 + 8 * k, f.z);
      m.scale.setScalar(0.8 + Math.random() * 0.4);
    });
    this.flareLights.forEach((l, i) => {
      const f = flares[i];
      l.intensity = f ? 40 * Math.min(1, f.ttl / 4) * Math.max(0.25, night) : 0;
      if (f) l.position.copy(this.flareMeshes[i].position);
    });
  }

  /** `dt`: real time (tracers, markers); `gameDt`: game time (particles freeze while paused). */
  update(dt: number, gameDt: number, cam: THREE.Camera): void {
    this.particles.update(gameDt, cam);
    this.eye.copy(cam.position);
    for (const s of this.shells) {
      if (!s.mesh.visible) continue;
      s.t += dt;
      const k = Math.min(1, s.t / s.T);
      const d = Math.hypot(s.tx - s.fx, s.tz - s.fz);
      s.mesh.position.set(
        s.fx + (s.tx - s.fx) * k,
        s.fy + (s.ty - s.fy) * k + s.lob * d * k * (1 - k),
        s.fz + (s.tz - s.fz) * k,
      );
      if (k >= 1) s.mesh.visible = false;
    }
    this.tracers.forEach((t, i) => {
      if (!t.mesh.visible) return;
      if (t.life <= 0) t.mesh.visible = false;
      else this.fly(i);
      t.life -= dt;
    });
    for (const m of this.markers) {
      if (!m.mesh.visible) continue;
      m.life -= dt;
      const k = 1 - m.life / m.max;
      m.mesh.scale.setScalar(1 + k * 1.5);
      (m.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - k;
      if (m.life <= 0) m.mesh.visible = false;
    }
    this.muzzleLife -= dt;
    this.muzzleLight.intensity = this.muzzleLife > 0 ? 6 : 0;
    this.blastLife -= dt;
    this.blastLight.intensity = this.blastLife > 0 ? 80 * (this.blastLife / 0.25) : 0;
  }
}
