import * as THREE from 'three';
import type { GameMap } from '../sim/map';
import type { Spot } from '../sim/missions/common';

/** Circles at once, and pieces round each. */
const MAX = 4;
const AROUND = 72;
/** Rings the tint inside is made of, and the biggest circle that gets one (wider than that, only the edge is drawn). */
const ACROSS = 3;
const TINTED = 8;
/** How wide the line on the ground is, and how high the glow over it stands (both grow a little with the circle). */
const LINE = 0.2;
const GLOW = 0.75;
const VERTS = MAX * AROUND * 6 * (ACROSS + 2);

/** Not there yet, and there. */
const WAITING = [1, 0.4, 0.02] as const;
const THERE = [0.06, 0.9, 0.16] as const;

/** Circles on the ground (or the roof) where the mission wants somebody: exactly as big as what counts, green once it does. */
export class SpotRings {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private readonly material: THREE.MeshBasicMaterial;
  private key = '';
  private t = 0;
  /** Seconds since something about them changed for the better: they flash. */
  private flash = 9;
  private got = 0;

  constructor(private readonly map: GameMap) {
    this.pos = new THREE.BufferAttribute(new Float32Array(VERTS * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(VERTS * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }

  update(dt: number, spots: readonly Spot[]): void {
    this.mesh.visible = spots.length > 0;
    if (!spots.length) {
      this.key = '';
      this.got = 0;
      return;
    }
    this.t += dt;
    this.flash += dt;
    this.material.opacity = 0.82 + 0.18 * Math.sin(this.t * 3) + 0.8 * Math.max(0, 1 - this.flash / 0.6);
    const key = spots.map((s) => `${s.x},${s.z},${s.r},${s.done ? 1 : 0},${s.inside.length ? 1 : 0}`).join(' ');
    if (key === this.key) return;
    this.key = key;
    const got = spots.reduce((n, s) => n + (s.done ? 2 : 0) + Math.min(1, s.inside.length), 0);
    if (got > this.got) this.flash = 0;
    this.got = got;
    this.build(spots);
  }

  private build(spots: readonly Spot[]): void {
    const { map } = this;
    const P = this.pos.array as Float32Array;
    const C = this.col.array as Float32Array;
    let v = 0;
    /** On top of whatever people can stand on there. */
    let up = false;
    const top = (x: number, z: number): number => {
      const i = Math.floor(z) * map.width + Math.floor(x);
      return map.heightAt(x, z) + (map.deck[i] && !map.stairs[i] && (up || !map.house[i]) ? map.deckH[i] : 0) + 0.09;
    };
    for (const s of spots.slice(0, MAX)) {
      const [r, g, b] = s.done ? THERE : WAITING;
      up = !!s.up;
      const k = s.done || s.inside.length ? 1 : 0.7;
      const big = 1 + Math.min(1.5, s.r / 10);
      const put = (x: number, y: number, z: number, a: number): void => {
        P.set([x, y, z], v * 3);
        C.set([r, g, b, a * k], v * 4);
        v++;
      };
      for (let n = 0; n < AROUND; n++) {
        const [a0, a1] = [(n / AROUND) * Math.PI * 2, ((n + 1) / AROUND) * Math.PI * 2];
        const at = (a: number, d: number): [number, number, number] | null => {
          const x = s.x + Math.sin(a) * d;
          const z = s.z + Math.cos(a) * d;
          return x < 0.1 || z < 0.1 || x > map.width - 0.1 || z > map.height - 0.1 ? null : [x, top(x, z), z];
        };
        const strip = (d0: number, d1: number, h: number, alpha0: number, alpha1: number): void => {
          const p = [at(a0, d0), at(a1, d0), at(a0, d1), at(a1, d1)];
          // (Nothing hangs down the side of a house.)
          const ys = p.map((q) => q?.[1] ?? 0);
          if (p.some((q) => !q) || Math.max(...ys) - Math.min(...ys) > 1.1) return;
          const [q00, q10, q01, q11] = p as [number, number, number][];
          put(q00[0], q00[1], q00[2], alpha0);
          put(q10[0], q10[1], q10[2], alpha0);
          put(q01[0], q01[1] + h, q01[2], alpha1);
          put(q10[0], q10[1], q10[2], alpha0);
          put(q11[0], q11[1] + h, q11[2], alpha1);
          put(q01[0], q01[1] + h, q01[2], alpha1);
        };
        strip(s.r - LINE * big, s.r, 0, 0.95, 0.95);
        strip(s.r, s.r, GLOW * big, s.done ? 0.5 : 0.34, 0);
        if (s.r > TINTED) continue;
        const inner = s.r - LINE * big;
        for (let c = 0; c < ACROSS; c++) strip((inner * c) / ACROSS, (inner * (c + 1)) / ACROSS, 0, 0.1 + 0.05 * (c / ACROSS), 0.1 + 0.05 * ((c + 1) / ACROSS));
      }
    }
    this.mesh.geometry.setDrawRange(0, v);
    this.pos.needsUpdate = this.col.needsUpdate = true;
  }
}
