import * as THREE from 'three';
import type { Sim } from '../sim/sim';
import { SIDE_VIEW } from '../sim/vision';
import { UNIT_TYPES } from '../sim/unitTypes';

/** Rays per fan (ahead, to each side and behind), fans at once, and how often they're worked out again (seconds). */
const RAYS = 22;
const SIDE_RAYS = 5;
const BACK_RAYS = 12;
const FANS = 16;
const EVERY = 0.12;
/** Only show who could matter soon: watchers this close to one of your special forces. */
const NEAR = 20;

/**
 * What enemies near your special forces can see, drawn on the ground: a fan in front of every guard, gun and camera,
 * as far as they would make that soldier out in this light, cut off by whatever is in the way. Round every guard is
 * the ground they'd hear that soldier on, whichever way they face: small for someone creeping, wide for someone running.
 */
export class ViewCones {
  readonly mesh: THREE.Mesh;
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;
  private age = 1;
  private shown = false;
  /** What's drawn eases toward what's true, so that a fan grows rather than jumps when somebody sets off. */
  private drawn = new Map<number, [number, number, number]>();

  constructor(private sim: Sim) {
    const n = FANS * (RAYS + 2 * SIDE_RAYS + BACK_RAYS) * 3;
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
  }

  /** `mine`: the special forces soldiers whose watchers to show. `strength`: how plainly (0 = not at all). */
  update(dt: number, team: number, mine: readonly number[], strength: number): void {
    this.age += dt;
    if (mine.length === 0 || strength <= 0) {
      this.mesh.visible = this.shown = false;
      this.age = 1;
      this.drawn.clear();
      return;
    }
    if (this.age < EVERY && this.shown) return;
    this.age = 0;
    const { sim } = this;
    const { map, vision, units: u } = sim;
    let v = 0;
    let fans = 0;
    const P = this.pos.array as Float32Array;
    const C = this.col.array as Float32Array;
    const put = (x: number, z: number, r: number, g: number, b: number, a: number): void => {
      P[v * 3] = x;
      P[v * 3 + 1] = map.heightAt(x, z) + 0.07;
      P[v * 3 + 2] = z;
      C[v * 4] = r;
      C[v * 4 + 1] = g;
      C[v * 4 + 2] = b;
      C[v * 4 + 3] = a;
      v++;
    };
    const owners = new Set<number>();
    for (let i = 0; i < u.count; i++) if (u.alive[i] && u.owner[i] !== team && u.owner[i] !== 0) owners.add(u.owner[i]);
    for (const s of sim.structures) if (s.owner !== team && s.owner !== 0) owners.add(s.owner);
    for (const owner of owners) {
      for (const w of vision.watchers(owner)) {
        if (fans >= FANS) break;
        if (w.unit >= 0 && (!vision.isSeen(team, w.unit) || UNIT_TYPES[u.kind[w.unit]].fly)) continue;
        let j = -1;
        let near = NEAR;
        for (const m of mine) {
          const d = Math.hypot(u.x[m] - w.x, u.z[m] - w.z);
          if (d < near) {
            near = d;
            j = m;
          }
        }
        if (j < 0) continue;
        let reach = vision.reachOf(w, j);
        let side = vision.sideReachOf(w, j, reach);
        let ear = vision.earshotOf(w, j);
        if (Math.max(reach, ear) < 0.8) continue;
        if (w.unit >= 0) {
          const was = this.drawn.get(w.unit);
          if (was) {
            reach = was[0] + (reach - was[0]) * 0.45;
            side = was[1] + (side - was[1]) * 0.45;
            ear = was[2] + (ear - was[2]) * 0.45;
          }
          this.drawn.set(w.unit, [reach, side, ear]);
        }
        fans++;
        const n = vision.eye[j] === w.unit && (w.unit >= 0 || Math.hypot(vision.eyeX[j] - w.x, vision.eyeZ[j] - w.z) < 0.5) ? Math.min(1, vision.notice[owner][j]) : 0;
        const wary = w.unit >= 0 && sim.awareness.level[w.unit] > 0;
        // Pale when nothing is going on, amber on edge, red while they're making somebody out.
        const [r, g, b] = n > 0.02 ? [1, 0.55 - 0.45 * n, 0.12] : wary ? [1, 0.75, 0.25] : [0.95, 0.95, 0.8];
        const a0 = (n > 0.02 ? 0.34 + 0.2 * n : 0.24) * strength;
        const half = Math.min(w.half, Math.PI * 0.98);
        const fan = (from: number, to: number, rays: number, far: number, near: number, edge: number): void => {
          let px = 0;
          let pz = 0;
          for (let k = 0; k <= rays; k++) {
            const a = w.facing + from + ((to - from) * k) / rays;
            const d = Math.max(vision.clearRun(w.x, w.z, w.h, a, Math.max(far, near)), near / 2);
            const x = Math.min(map.width - 0.1, Math.max(0.1, w.x + Math.sin(a) * d));
            const z = Math.min(map.height - 0.1, Math.max(0.1, w.z + Math.cos(a) * d));
            if (k > 0) {
              put(w.x, w.z, r, g, b, a0);
              put(px, pz, r, g, b, edge * a0);
              put(x, z, r, g, b, edge * a0);
            }
            px = x;
            pz = z;
          }
        };
        fan(-half, half, RAYS, reach, ear, 0.12);
        if (w.senses) {
          const wide = Math.min(half + SIDE_VIEW, Math.PI);
          fan(-wide, -half, SIDE_RAYS, side, ear, 0.3);
          fan(half, wide, SIDE_RAYS, side, ear, 0.3);
          fan(wide, 2 * Math.PI - wide, BACK_RAYS, 0, ear, 0.45);
        }
      }
    }
    this.mesh.geometry.setDrawRange(0, v);
    this.shown = true;
    this.mesh.visible = v > 0;
    if (v > 0) this.pos.needsUpdate = this.col.needsUpdate = true;
  }
}
