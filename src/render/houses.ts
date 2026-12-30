import * as THREE from 'three';
import { Door, type GameMap, type House } from '../sim/map';
import type { Sim } from '../sim/sim';
import { detailMaterial } from './detail/detailMaterial';
import { buildHouse, buildLeaf, HOUSE_LOOKS, houseModel } from './detail/houses';
import type { LodView } from './detail/lod';
import type { Models } from './detail/models';
import type { LampSource } from './rich/lamps';

/** Pixels per unit above which the full model is used. */
const NEAR = 40;
/** How far a door swings (radians), and how fast. */
const SWING = 1.75;
const DOOR_TINTS = [0x5f8f96, 0x9c6a48, 0x7d8f5c, 0x54788f, 0x8c5a3c];

interface Shown {
  house: House;
  names: { base: string; top: string };
  y: number;
  base: THREE.Mesh;
  top: THREE.Mesh;
  /** 0 = the roof is on, 1 = off, 2 = seen through. */
  off: 0 | 1 | 2;
}

/** The plan of a house read back off the map (the furniture is drawn by itself). */
function planOf(map: GameMap, h: House): string[] {
  const rows: string[] = [];
  const window = (i: number): boolean => map.blocked[i] !== 0;
  for (let z = h.z0; z < h.z0 + h.h; z++) {
    let row = '';
    for (let x = h.x0; x < h.x0 + h.w; x++) {
      const i = map.idx(x, z);
      if (map.house[i] !== h.id) row += ' ';
      else if (!map.lid[i]) row += '#';
      else if (map.lid[i] * 0.05 > 1.3) row += '.';
      else row += window(i) ? 'w' : map.door[i] ? 'D' : '_';
    }
    rows.push(row);
  }
  return rows;
}

/** Names of the models this map's houses need. */
export function houseNames(map: GameMap): string[] {
  if (!map.houses.length) return [];
  return ['leaf', ...new Set(map.houses.flatMap((h) => (['base', 'top'] as const).map((part) => houseModel(part, h.id % HOUSE_LOOKS, planOf(map, h)))))];
}

/**
 * Houses you can go into. From above their roofs come off once somebody of yours has been inside; on foot they're
 * all on. Doors swing open when somebody goes through.
 */
export class HouseRenderer {
  readonly group = new THREE.Group();
  private shown: Shown[] = [];
  private models: Models | null = null;
  private doors: THREE.InstancedMesh | null = null;
  /** Light sticks over the doors of houses that have been gone through. */
  private sticks: THREE.InstancedMesh | null = null;
  private stuck = -1;
  private hinges: { tile: number; x: number; y: number; z: number; ry: number; swing: number; at: number }[] = [];
  private readonly ghost = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.34, depthWrite: false });
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly p = new THREE.Vector3();
  /** Goes up whenever a roof comes off or goes on. */
  version = 0;

  constructor(private readonly sim: Sim) {
    const { map } = sim;
    if (!map.houses.length) return;
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const h of map.houses) {
      const [x, z] = [h.x0 + h.w / 2, h.z0 + h.h / 2];
      const y = map.heightAt(x, z);
      const plan = planOf(map, h);
      const names = { base: houseModel('base', h.id % HOUSE_LOOKS, plan), top: houseModel('top', h.id % HOUSE_LOOKS, plan) };
      const mesh = (part: 'base' | 'top'): THREE.Mesh => {
        const m = new THREE.Mesh(buildHouse(names[part], 1), plain);
        m.position.set(x, y, z);
        m.castShadow = m.receiveShadow = true;
        this.group.add(m);
        return m;
      };
      this.shown.push({ house: h, names, y, base: mesh('base'), top: mesh('top'), off: 0 });
    }
    const w = map.width;
    for (let i = 0; i < map.door.length; i++) {
      if (!map.door[i]) continue;
      const [tx, tz] = [i % w, Math.floor(i / w)];
      // Hung in a wall that runs east to west, or north to south.
      const across = !map.lid[i - 1] && map.house[i - 1] === map.house[i];
      const h = map.houses[map.house[i] - 1];
      // Doors to the outside open inwards.
      const inward = across ? (tz === h.z0 ? 1 : -1) : tx === h.x0 ? 1 : -1;
      const [x, z] = across ? [tx + 0.14, tz + 0.5] : [tx + 0.5, tz + 0.14];
      const ry = across ? 0 : -Math.PI / 2;
      this.hinges.push({ tile: i, x, z, y: map.heightAt(tx + 0.5, tz + 0.5), ry, swing: across ? -inward : inward, at: map.door[i] === Door.Open ? 1 : 0 });
    }
    const leaf = new THREE.InstancedMesh(buildLeaf(1), plain, Math.max(1, this.hinges.length));
    this.hinges.forEach((d, k) => leaf.setColorAt(k, new THREE.Color(DOOR_TINTS[d.tile % DOOR_TINTS.length])));
    leaf.castShadow = leaf.receiveShadow = true;
    leaf.frustumCulled = false;
    this.doors = leaf;
    this.group.add(leaf);
    this.hang(0, true);
    const all = map.houses.reduce((n, h) => n + h.doors.length, 0);
    this.sticks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 2.4, 0.6) }), Math.max(1, all));
    this.sticks.count = 0;
    this.sticks.frustumCulled = false;
    this.group.add(this.sticks);
  }

  /** A green light over the doors of every house your side has been through. */
  private stick(team: number): void {
    const { map, rooms } = this.sim;
    const clear = map.houses.filter((h) => rooms.cleared(team, h.id));
    const key = clear.reduce((n, h) => n * 31 + h.id, 0);
    if (key === this.stuck || !this.sticks) return;
    this.stuck = key;
    let n = 0;
    for (const h of clear) {
      for (const d of h.doors) {
        this.q.setFromAxisAngle(this.up, d.dx ? Math.PI / 2 : 0);
        this.sticks.setMatrixAt(n++, this.m.compose(this.p.set(d.x + d.dx * 0.26, map.heightAt(d.x, d.z) + 1.24, d.z + d.dz * 0.26), this.q, this.one));
      }
    }
    this.sticks.count = n;
    this.sticks.instanceMatrix.needsUpdate = true;
  }

  /** Swap in the detailed ones. */
  dress(models: Models): void {
    if (!this.shown.length) return;
    this.models = models;
    for (const s of this.shown) for (const m of [s.base, s.top]) m.geometry.dispose();
    const leaf = this.doors!;
    leaf.geometry.dispose();
    leaf.geometry = models.get('p:leaf:0')!;
    leaf.material = detailMaterial({});
    for (const s of this.shown) for (const part of ['base', 'top'] as const) s[part].geometry = models.get(`p:${s.names[part]}:1`)!;
  }

  /** Houses with a light on. */
  lampSources(out: LampSource[]): void {
    if (this.models) for (const s of this.shown) out.push({ geometry: this.models.get(`p:${s.names.top}:0`)!, matrix: s.top.matrixWorld });
  }

  /** Is the roof of this house drawn (so that a click lands on it rather than in the room)? */
  roofed(house: number): boolean {
    return (this.shown[house - 1]?.off ?? 0) === 0;
  }

  /** Which roofs are off: those of houses your side has been into. `onFoot`: all on. */
  private lift(team: number, onFoot: boolean, visible: (i: number) => boolean): void {
    const { map, units: u, rooms } = this.sim;
    const inside = new Set<number>();
    const above = new Set<number>();
    if (!onFoot) {
      for (let i = 0; i < u.count; i++) {
        if (!u.alive[i] || !visible(i)) continue;
        const tile = map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]));
        if (!map.house[tile]) continue;
        if (u.layer[i] === 1) above.add(map.house[tile]);
        else if (u.owner[i] === team) inside.add(map.house[tile]);
      }
    }
    for (const s of this.shown) {
      const { id } = s.house;
      const known = !onFoot && (inside.has(id) || rooms.entered(team, id));
      const off = !known ? 0 : above.has(id) ? (inside.has(id) ? 2 : 0) : 1;
      if (off === s.off) continue;
      s.off = off;
      this.version++;
    }
  }

  private hang(dt: number, now = false): void {
    const { map } = this.sim;
    let moved = now;
    for (const d of this.hinges) {
      const to = map.door[d.tile] === Door.Open ? 1 : 0;
      if (d.at === to) continue;
      d.at = now ? to : Math.min(1, d.at + dt * 4);
      moved = true;
    }
    if (!moved || !this.doors) return;
    this.hinges.forEach((d, k) => {
      const e = 1 - (1 - d.at) ** 2;
      this.q.setFromAxisAngle(this.up, d.ry + d.swing * e * SWING);
      this.doors!.setMatrixAt(k, this.m.compose(this.p.set(d.x, d.y, d.z), this.q, this.one));
    });
    this.doors.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, view: LodView, team: number, onFoot: boolean, visible: (i: number) => boolean): void {
    if (!this.shown.length) return;
    this.lift(team, onFoot, visible);
    this.hang(dt);
    this.stick(team);
    for (const s of this.shown) {
      const r = Math.hypot(s.house.w, s.house.h) / 2;
      const { x, z } = s.base.position;
      const seen = view.sees(x, s.y, z, r);
      s.base.visible = seen;
      s.top.visible = seen && s.off !== 1;
      if (!seen || !this.models) continue;
      const far = view.scale(x, s.y, z) > NEAR ? 0 : 1;
      s.base.geometry = this.models.get(`p:${s.names.base}:${far}`)!;
      s.top.geometry = this.models.get(`p:${s.names.top}:${far}`)!;
      s.base.material = detailMaterial({ far: far === 1 });
      s.top.material = s.off === 2 ? this.ghost : detailMaterial({ far: far === 1 });
      s.top.castShadow = s.off === 0;
    }
  }
}
