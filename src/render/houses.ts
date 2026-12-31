import * as THREE from 'three';
import { Door, Layer, STOREY, type GameMap, type House } from '../sim/map';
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

interface Storey {
  names: { base: string; top: string };
  y: number;
  base: THREE.Mesh;
  top: THREE.Mesh;
}

interface Shown {
  house: House;
  y: number;
  storeys: Storey[];
  /** How many of its floors are drawn whole; the one above that is drawn without its ceiling. All of them: with the roof on. */
  cut: number;
  known: boolean;
  /** The roof is seen through (somebody up there, and somebody of yours below). */
  ghost: boolean;
}

/** Which of the floors of a house somebody on this layer is on: 0 = ground; the roof is one above the last. */
export const floorIn = (h: House, layer: number): number => (layer === 1 ? h.plans.length : layer > 1 ? layer - 1 : 0);

/** Names of the models this map's houses need. */
export function houseNames(map: GameMap): string[] {
  if (!map.houses.length) return [];
  return ['leaf', ...new Set(map.houses.flatMap((h) => h.plans.flatMap((_, n) => (['base', 'top'] as const).map((part) => houseModel(part, h.id % HOUSE_LOOKS, h.plans, n)))))];
}

/**
 * Houses you can go into. From above their roofs come off once somebody of yours has been inside, and with several
 * floors, everything over the one you're looking at; on foot they're whole. Doors swing open when somebody goes through.
 */
export class HouseRenderer {
  readonly group = new THREE.Group();
  private shown: Shown[] = [];
  private models: Models | null = null;
  private doors: THREE.InstancedMesh | null = null;
  /** Light sticks over the doors of houses that have been gone through. */
  private sticks: THREE.InstancedMesh | null = null;
  private stuck = -1;
  private hinges: { tile: number; layer: number; x: number; y: number; z: number; ry: number; swing: number; at: number; on: boolean }[] = [];
  private upper: number[] = [];
  private readonly ghost = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.34, depthWrite: false });
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly none = new THREE.Vector3(0, 0, 0);
  private readonly p = new THREE.Vector3();
  /** Goes up whenever a roof comes off or goes on. */
  version = 0;
  /** The floor to look at in every house, if you've picked one; otherwise the one your people are on. */
  pick: number | null = null;

  constructor(private readonly sim: Sim) {
    const { map } = sim;
    if (!map.houses.length) return;
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const h of map.houses) {
      const [x, z] = [h.x0 + h.w / 2, h.z0 + h.h / 2];
      const y = map.heightAt(x, z);
      const storeys = h.plans.map((_, n): Storey => {
        const names = { base: houseModel('base', h.id % HOUSE_LOOKS, h.plans, n), top: houseModel('top', h.id % HOUSE_LOOKS, h.plans, n) };
        const mesh = (part: 'base' | 'top'): THREE.Mesh => {
          const m = new THREE.Mesh(buildHouse(names[part], 1), plain);
          m.position.set(x, y + n * STOREY, z);
          m.castShadow = m.receiveShadow = true;
          this.group.add(m);
          return m;
        };
        return { names, y: y + n * STOREY, base: mesh('base'), top: mesh('top') };
      });
      this.shown.push({ house: h, y, storeys, cut: storeys.length, known: false, ghost: false });
    }
    const w = map.width;
    this.upper = map.upper.map((_, k) => Layer.Upper + k);
    for (const layer of [Layer.Ground, ...this.upper]) {
      const doors = layer ? map.upper[layer - Layer.Upper].door : map.door;
      for (let i = 0; i < doors.length; i++) {
        if (!doors[i]) continue;
        const [tx, tz] = [i % w, Math.floor(i / w)];
        // Hung in a wall that runs east to west, or north to south.
        const way = map.houses[map.house[i] - 1].ways.find((q) => q.layer === layer && Math.floor(q.x) === tx && Math.floor(q.z) === tz);
        const across = way ? way.dz !== 0 : true;
        // Doors to the outside open inwards.
        const inward = way ? (way.dx || way.dz) * (way.b < 0 ? -1 : 1) : 1;
        const [x, z] = across ? [tx + 0.14, tz + 0.5] : [tx + 0.5, tz + 0.14];
        const ry = across ? 0 : -Math.PI / 2;
        const y = map.heightAt(tx + 0.5, tz + 0.5) + (layer ? (layer - 1) * STOREY : 0);
        this.hinges.push({ tile: i, layer, x, z, y, ry, swing: across ? -inward : inward, at: doors[i] === Door.Open ? 1 : 0, on: true });
      }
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
    const clear = map.houses.filter((h) => rooms.entered(team, h.id) && rooms.cleared(team, h.id));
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
    const all = this.shown.flatMap((s) => s.storeys);
    for (const s of all) for (const m of [s.base, s.top]) m.geometry.dispose();
    const leaf = this.doors!;
    leaf.geometry.dispose();
    leaf.geometry = models.get('p:leaf:0')!;
    leaf.material = detailMaterial({});
    for (const s of all) for (const part of ['base', 'top'] as const) s[part].geometry = models.get(`p:${s.names[part]}:1`)!;
  }

  /** Houses with a light on. */
  lampSources(out: LampSource[]): void {
    if (this.models) for (const { storeys } of this.shown) for (const s of storeys) out.push({ geometry: this.models.get(`p:${s.names.top}:0`)!, matrix: s.top.matrixWorld });
  }

  /** Is the roof of this house drawn (so that a click lands on it rather than in the room)? */
  roofed(house: number): boolean {
    const s = this.shown[house - 1];
    return !s || (s.cut === s.storeys.length && !s.ghost);
  }

  /** Has anybody of yours been in there (so that you know what it's like inside)? */
  known(house: number): boolean {
    return this.shown[house - 1]?.known ?? false;
  }

  /** The floor of this house you're looking at (0 = ground); as many as it has: the roof. */
  floor(house: number): number {
    return this.shown[house - 1]?.cut ?? 0;
  }

  /** Are they on a floor above the one you're looking at? */
  hides(i: number): boolean {
    const { map, units: u } = this.sim;
    if (!map.upper.length || !u.layer[i]) return false;
    const s = this.shown[map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] - 1];
    return !!s && map.stacked(s.house) && floorIn(s.house, u.layer[i]) > s.cut;
  }

  /** Are they below the floor you're looking at, in a house you know from the inside? */
  under(i: number): boolean {
    const { map, units: u } = this.sim;
    if (!map.upper.length) return false;
    const s = this.shown[map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))] - 1];
    return !!s && s.known && map.stacked(s.house) && floorIn(s.house, u.layer[i]) < s.cut;
  }

  /** How much of each house is drawn. `onFoot`: all of it. */
  private lift(team: number, onFoot: boolean, selected: Iterable<number>, visible: (i: number) => boolean): void {
    const { map, units: u, rooms } = this.sim;
    /** For each house: how many of yours are on each floor (the roof last), and whether anybody is on the roof. */
    const yours = new Map<number, number[]>();
    const above = new Set<number>();
    const note = (i: number, weight: number): void => {
      const id = map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
      if (!id) return;
      if (u.layer[i] === 1) above.add(id);
      if (u.owner[i] !== team) return;
      const { house } = this.shown[id - 1];
      const n = yours.get(id) ?? house.plans.map(() => 0).concat(0);
      n[floorIn(house, u.layer[i])] += weight;
      yours.set(id, n);
    };
    if (!onFoot) {
      for (let i = 0; i < u.count; i++) if (u.alive[i] && visible(i)) note(i, 1);
      for (const i of selected) if (u.alive[i]) note(i, 100);
    }
    for (const s of this.shown) {
      const { id } = s.house;
      const n = s.storeys.length;
      const at = yours.get(id);
      const inside = !!at && at.slice(0, n).some((k) => k > 0);
      const known = !onFoot && (inside || rooms.entered(team, id));
      s.known = known;
      let [cut, ghost] = [n, false];
      if (known && !map.stacked(s.house)) {
        cut = above.has(id) ? 1 : 0;
        ghost = above.has(id) && inside;
      } else if (known) {
        // The floor you've picked, or the one most of your people are on; with nobody there, the last one.
        const most = at ? at.indexOf(Math.max(...at)) : s.cut === n ? 0 : s.cut;
        cut = this.pick === null ? most : Math.min(n, this.pick);
      }
      if (cut === s.cut && ghost === s.ghost) continue;
      s.cut = cut;
      s.ghost = ghost;
      this.version++;
    }
  }

  private hang(dt: number, now = false): void {
    const { map } = this.sim;
    let moved = now;
    for (const d of this.hinges) {
      const to = (d.layer ? map.upper[d.layer - Layer.Upper].door : map.door)[d.tile] === Door.Open ? 1 : 0;
      // (Those on the floors above the one you're looking at aren't there.)
      const on = !d.layer || d.layer - 1 <= this.floor(map.house[d.tile]);
      if (d.at === to && d.on === on) continue;
      d.at = now ? to : d.at < to ? Math.min(1, d.at + dt * 4) : to;
      d.on = on;
      moved = true;
    }
    if (!moved || !this.doors) return;
    this.hinges.forEach((d, k) => {
      const e = 1 - (1 - d.at) ** 2;
      this.q.setFromAxisAngle(this.up, d.ry + d.swing * e * SWING);
      this.doors!.setMatrixAt(k, this.m.compose(this.p.set(d.x, d.y, d.z), this.q, d.on ? this.one : this.none));
    });
    this.doors.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, view: LodView, team: number, onFoot: boolean, selected: Iterable<number>, visible: (i: number) => boolean): void {
    if (!this.shown.length) return;
    this.lift(team, onFoot, selected, visible);
    this.hang(dt);
    this.stick(team);
    for (const s of this.shown) {
      const r = Math.hypot(s.house.w, s.house.h) / 2;
      const { x, z } = s.storeys[0].base.position;
      const mid = s.y + ((s.storeys.length - 1) * STOREY) / 2;
      const seen = view.sees(x, mid, z, r + s.storeys.length - 1);
      s.storeys.forEach((q, n) => {
        q.base.visible = seen && n <= s.cut;
        q.top.visible = seen && (n < s.cut || (s.ghost && n === 0));
        if (!seen || !this.models) return;
        const far = view.scale(x, q.y, z) > NEAR ? 0 : 1;
        q.base.geometry = this.models.get(`p:${q.names.base}:${far}`)!;
        q.top.geometry = this.models.get(`p:${q.names.top}:${far}`)!;
        q.base.material = detailMaterial({ far: far === 1 });
        q.top.material = s.ghost ? this.ghost : detailMaterial({ far: far === 1 });
        q.top.castShadow = !s.ghost;
      });
    }
  }
}
