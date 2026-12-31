import * as THREE from 'three';
import { FLASH_REACH, FRAG_REACH, type Thrown } from '../sim/grenades';
import type { Sim, SimEvent } from '../sim/sim';

/** What the player is about to throw: from above, a spot; on foot, a path through the air. */
export interface ThrowAim {
  kind: Thrown;
  at?: { x: number; y: number; z: number; ok: boolean };
  path?: { x: number; y: number; z: number }[];
}

const MAX = 12;
const RIPPLES = 10;
const RIPPLE_SEC = 1.7;
const DOTS = 26;
const RED = 0xff5a3c;
const PALE = 0xf3e7c0;
const HEARD = 0xa9d8e8;

/** Grenades and flashbangs in the air and on the floor, where the next one is going to land, and noises somebody heard. */
export class ThrownView {
  readonly group = new THREE.Group();
  private readonly shells: THREE.Mesh[] = [];
  private readonly rings: THREE.Mesh[] = [];
  private readonly ripples: { mesh: THREE.Mesh; life: number }[] = [];
  private readonly aimRing: THREE.Mesh;
  private readonly aimSpot: THREE.Mesh;
  private readonly dots: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private nextRipple = 0;
  private t = 0;
  private readonly looks: Record<Thrown, THREE.Material>;

  constructor(private readonly sim: Sim) {
    const body = new THREE.LatheGeometry([[0, -0.055], [0.03, -0.05], [0.036, -0.02], [0.036, 0.025], [0.026, 0.045], [0.014, 0.05], [0.014, 0.075], [0, 0.078]].map(([x, y]) => new THREE.Vector2(x, y)), 10);
    this.looks = { frag: new THREE.MeshStandardMaterial({ color: 0x4a4f38, roughness: 0.6, metalness: 0.25 }), flash: new THREE.MeshStandardMaterial({ color: 0x9a9d9e, roughness: 0.4, metalness: 0.6 }) };
    const flat = (r0: number, r1: number, color: number, through = false): THREE.Mesh => {
      const g = new THREE.RingGeometry(r0, r1, 48);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, depthTest: !through }));
      m.visible = false;
      m.renderOrder = through ? 6 : 3;
      this.group.add(m);
      return m;
    };
    for (let k = 0; k < MAX; k++) {
      const s = new THREE.Mesh(body, this.looks.frag);
      s.visible = false;
      this.group.add(s);
      this.shells.push(s);
      this.rings.push(flat(0.94, 1, RED, true));
    }
    for (let k = 0; k < RIPPLES; k++) this.ripples.push({ mesh: flat(0.86, 1, HEARD, true), life: 0 });
    this.aimRing = flat(0.965, 1, PALE, true);
    this.aimSpot = flat(0.0, 0.16, PALE, true);
    this.dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.035, 6, 5), new THREE.MeshBasicMaterial({ color: PALE, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }), DOTS);
    this.dots.count = 0;
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 7;
    this.group.add(this.dots);
  }

  handle(events: readonly SimEvent[], player: number): void {
    for (const e of events) {
      if (e.type !== 'heard' || e.owner !== player) continue;
      const r = this.ripples[this.nextRipple++ % RIPPLES];
      r.life = RIPPLE_SEC;
      r.mesh.position.set(e.x, this.sim.map.footing(e.x, e.z, e.layer) + 0.12, e.z);
    }
  }

  /** `player`: whose people are in danger, `foot`: seen from the ground. */
  update(dt: number, player: number, aim: ThrowAim | null, foot: boolean): void {
    this.t += dt;
    const { sim } = this;
    const { map, units: u } = sim;
    const { live } = sim.grenades;
    for (let k = 0; k < MAX; k++) {
      const b = live[k];
      const s = this.shells[k];
      const ring = this.rings[k];
      s.visible = !!b;
      ring.visible = false;
      if (!b) continue;
      s.material = this.looks[b.kind];
      s.position.set(b.x, b.y, b.z);
      // (From high up you'd never see something the size of a fist.)
      s.scale.setScalar(foot ? 1 : 2.6);
      const roll = b.down ? Math.hypot(b.vx, b.vz) * 0.4 : 9;
      s.rotation.x += roll * dt;
      s.rotation.z += roll * 0.7 * dt;
      if (b.kind !== 'frag' || !b.down) continue;
      let risk = b.owner === player;
      for (let i = 0; i < u.count && !risk; i++) risk = u.alive[i] === 1 && u.owner[i] === player && Math.hypot(u.x[i] - b.x, u.z[i] - b.z) < 9;
      if (!risk) continue;
      ring.visible = true;
      ring.position.set(b.x, b.y + 0.05, b.z);
      ring.scale.setScalar(FRAG_REACH);
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.45 + 0.4 * Math.sin(this.t * 14);
    }
    for (const r of this.ripples) {
      r.life -= dt;
      r.mesh.visible = r.life > 0;
      if (r.life <= 0) continue;
      const k = 1 - r.life / RIPPLE_SEC;
      r.mesh.scale.setScalar(0.3 + 1.5 * ((k * 2) % 1));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - ((k * 2) % 1)) * (1 - k * 0.5);
    }
    const path = aim?.path;
    const end = path?.[path.length - 1] ?? aim?.at;
    this.aimRing.visible = this.aimSpot.visible = !!aim && !!end;
    this.dots.count = 0;
    if (!aim || !end) return;
    const ok = aim.at?.ok ?? true;
    for (const m of [this.aimRing, this.aimSpot]) {
      m.position.set(end.x, Math.max(end.y, map.heightAt(end.x, end.z)) + 0.06, end.z);
      (m.material as THREE.MeshBasicMaterial).color.setHex(ok ? PALE : RED);
      (m.material as THREE.MeshBasicMaterial).opacity = 0.8;
    }
    this.aimRing.scale.setScalar(aim.kind === 'frag' ? FRAG_REACH : FLASH_REACH);
    if (!path) return;
    const n = Math.min(DOTS, path.length);
    for (let k = 0; k < n; k++) {
      const p = path[Math.round((k / Math.max(1, n - 1)) * (path.length - 1))];
      this.m.makeTranslation(p.x, p.y, p.z);
      this.dots.setMatrixAt(k, this.m);
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;
  }
}
