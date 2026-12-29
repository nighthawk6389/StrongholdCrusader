import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../sim/rng';
import type { Sim } from '../../sim/sim';
import type { Structure, StructureKind } from '../../sim/structures';
import { detailMaterial } from '../detail/detailMaterial';
import { LodField, type FieldItem, type LodView } from '../detail/lod';
import type { Models } from '../detail/models';
import { Kit } from '../detail/kit';
import { Surface } from '../detail/surfaces';
import { TEAM_COLORS } from '../palette';
import { CLUTTER_NAMES } from './clutterModels';
import { standsHigh } from './lampField';
import type { Lamp } from './lamps';

/** One thing lying about. */
export interface Thing {
  name: string;
  x: number;
  z: number;
  turn: number;
  size: number;
  /** Whose colours it shows. */
  owner?: number;
}

/** A dark patch on the ground where oil has been spilt. */
export interface Stain {
  x: number;
  z: number;
  r: number;
}

/** A cable with bulbs between two poles. */
export interface Span {
  a: { x: number; z: number };
  b: { x: number; z: number };
}

const WORK = ['crates', 'drums', 'pallets', 'planks', 'cans', 'tarp', 'spool', 'tyres', 'cabinet', 'bins'];
const ARMY = ['ammo', 'crates', 'bags', 'cans', 'tarp', 'net', 'bench', 'ammo', 'cabinet', 'drums'];
const HOME = ['laundry', 'bins', 'crates', 'tarpBlue', 'bench', 'planks', 'drums'];
const WALL = ['crates', 'drums', 'pallets', 'tarp', 'ammo', 'bags', 'tyres', 'planks', 'spool', 'rubble', 'cans', 'tarpBlue', 'bench', 'net'];
const LIST: Partial<Record<StructureKind, string[]>> = {
  house: HOME, hub: HOME, market: ['crates', 'tarpBlue', 'bins', 'pallets', 'drums'], rations: ['crates', 'pallets', 'bins', 'drums'], depot: WORK,
  scrapyard: ['tyres', 'drums', 'cans', 'spool', 'rubble'], arms: ['ammo', 'crates', 'drums', 'cabinet'], armory: ARMY, barracks: ARMY, hq: ARMY, generator: ['cans', 'drums', 'cabinet', 'spool'],
};
const OILY = new Set<StructureKind>(['generator', 'scrapyard', 'motorpool', 'arms', 'derrick']);
/** How high a pole carries its cable. */
const HIGH = 2.18;

/** Where everything lies: always the same for the same camp, never in a doorway, a gate or another building. */
export function layClutter(sim: Pick<Sim, 'structures' | 'map' | 'structureAt'>): { things: Thing[]; spans: Span[]; stains: Stain[] } {
  const { map } = sim;
  const things: Thing[] = [];
  const stains: Stain[] = [];
  let shelf = 0;
  const free = (x: number, z: number): boolean => {
    const [tx, tz] = [Math.floor(x), Math.floor(z)];
    return map.inBounds(tx, tz) && !sim.structureAt(tx, tz) && map.isWalkableTile(tx, tz);
  };
  const doors = sim.structures.filter((s) => s.w * s.h >= 4 && s.kind !== 'gate');
  const gates = sim.structures.filter((s) => s.kind === 'gate');
  const narrow = sim.structures.filter((s) => s.kind === 'stairs' || s.kind === 'ramp');
  const mid = (s: Structure): [number, number] => [s.tx + s.w / 2, s.tz + s.h / 2];
  const near = (list: Structure[], x: number, z: number, d: number): boolean => list.some((s) => Math.hypot(mid(s)[0] - x, mid(s)[1] - z) < d);
  const clear = (x: number, z: number, d: number): boolean => {
    if (doors.some((s) => Math.hypot(s.doorX - x, s.doorZ - z) < d)) return false;
    return !near(gates, x, z, 2.6) && !near(narrow, x, z, 1.7);
  };
  const apart = (x: number, z: number, d: number): boolean => things.every((t) => Math.hypot(t.x - x, t.z - z) > d);
  const heart = new Map<number, [number, number]>();
  for (const s of sim.structures) if (s.kind === 'hq') heart.set(s.owner, mid(s));

  const poles: { x: number; z: number; owner: number }[] = [];
  for (const s of sim.structures) {
    const pick = hash2(s.tx, s.tz, 51);
    const list = LIST[s.kind];
    if (list && s.w * s.h >= 4) {
      let n = Math.floor(pick * 7);
      for (let side = 0; side < 4; side++) {
        const long = side % 2 ? s.h : s.w;
        const [nx, nz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][side];
        for (let a = 0.75; a <= long - 0.6; a += 1.3) {
          const r = hash2(s.tx * 5 + side, s.tz * 7 + Math.round(a * 10), 52);
          if (r > 0.8) continue;
          const [cx, cz] = mid(s);
          const along = a - long / 2 + (r - 0.4) * 0.25;
          const x = cx + nx * (s.w / 2 + 0.02) + (nz ? along : 0);
          const z = cz + nz * (s.h / 2 + 0.02) + (nx ? along : 0);
          if (!free(x + nx * 0.4, z + nz * 0.4) || !clear(x + nx * 0.3, z + nz * 0.3, 1.25) || !apart(x, z, 1.05)) continue;
          things.push({ name: list[n++ % list.length], x, z, turn: Math.atan2(nx, nz) + (r - 0.3) * 0.12, size: 0.94 + 0.12 * pick });
        }
      }
      // Boards from the door to where the mud begins, and oil where engines are worked on.
      const [ox, oz] = [s.doorX - Math.min(s.tx + s.w, Math.max(s.tx, s.doorX)), s.doorZ - Math.min(s.tz + s.h, Math.max(s.tz, s.doorZ))];
      if (Math.abs(ox) + Math.abs(oz) > 0.2 && s.kind !== 'hub') {
        const l = Math.hypot(ox, oz);
        things.push({ name: 'duck', x: s.doorX - (ox / l) * 0.42, z: s.doorZ - (oz / l) * 0.42, turn: Math.atan2(ox, oz), size: 1 });
      }
      if (OILY.has(s.kind)) for (let i = 0; i < 4; i++) stains.push({ x: s.doorX + (hash2(s.id, i, 54) - 0.5) * 4, z: s.doorZ + (hash2(s.id, i, 55) - 0.5) * 4, r: 0.35 + 0.6 * hash2(s.id, i, 56) });
      // A pole at the corner that looks toward the middle of the camp.
      const h = heart.get(s.owner);
      if (h && s.kind !== 'hq') {
        const [cx, cz] = mid(s);
        const x = cx + Math.sign(h[0] - cx || 1) * (s.w / 2 + 0.22);
        const z = cz + Math.sign(h[1] - cz || 1) * (s.h / 2 + 0.22);
        if (free(x, z) && clear(x, z, 0.6) && poles.every((p) => Math.hypot(p.x - x, p.z - z) > 3)) poles.push({ x, z, owner: s.owner });
      } else if (h) {
        for (const [u, v] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          const x = h[0] + u * (s.w / 2 + 0.25);
          const z = h[1] + v * (s.h / 2 + 0.25);
          if (free(x, z)) poles.push({ x, z, owner: s.owner });
        }
      }
    }
    if (s.kind === 'wall') {
      const h = heart.get(s.owner);
      if (!h) continue;
      const [cx, cz] = mid(s);
      for (const [nx, nz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
        const x = cx + nx * 0.5;
        const z = cz + nz * 0.5;
        const inside = (h[0] - cx) * nx + (h[1] - cz) * nz > 2;
        const r = hash2(s.tx * 3 + nx, s.tz * 3 + nz, 53);
        if (r > (inside ? 0.75 : 0.09) || !free(x + nx * 0.4, z + nz * 0.4) || !clear(x, z, 1.4) || !apart(x, z, 1.45)) continue;
        things.push({ name: inside ? WALL[shelf++ % WALL.length] : 'rubble', x, z, turn: Math.atan2(nx, nz), size: 0.94 + r * 0.25 });
      }
    }
    if (s.kind === 'gate') {
      const h = heart.get(s.owner);
      if (!h) continue;
      const [cx, cz] = mid(s);
      // Through the wall, toward the middle.
      const across = s.w > s.h || (s.w === s.h && Math.abs(Math.sin(s.rot)) < 0.5);
      const [nx, nz] = across ? [0, Math.sign(h[1] - cz) || 1] : [Math.sign(h[0] - cx) || 1, 0];
      const deep = (across ? s.h : s.w) / 2;
      const wide = (across ? s.w : s.h) / 2;
      for (const [out, u, name] of [[1, 1, 'brazier'], [1, -1, 'bags'], [-1, -1, 'brazier'], [-1, 1, 'sign']] as const) {
        const x = cx + nx * out * (deep + 0.06) + (across ? u * (wide + 0.85) : 0);
        const z = cz + nz * out * (deep + 0.06) + (across ? 0 : u * (wide + 0.85));
        if (free(x + nx * out * 0.35, z + nz * out * 0.35) && !near(narrow, x, z, 1.3)) things.push({ name, x, z, turn: Math.atan2(nx * out, nz * out), size: 1 });
      }
      // Colours hung out on the wall either side.
      for (const out of [1, -1]) {
        for (const u of [1, -1]) {
          const x = cx + nx * out * (deep + 0.01) + (across ? u * (wide + 1.75) : 0);
          const z = cz + nz * out * (deep + 0.01) + (across ? 0 : u * (wide + 1.75));
          const behind = sim.structureAt(Math.floor(x - nx * out * 0.3), Math.floor(z - nz * out * 0.3));
          if (behind?.kind === 'wall' && free(x + nx * out * 0.4, z + nz * out * 0.4)) things.push({ name: 'banner', x, z, turn: Math.atan2(nx * out, nz * out), size: 1, owner: s.owner });
        }
      }
    }
    if (s.kind === 'barracks' || s.kind === 'house') {
      // A fire a little way off where people sit in the evening.
      const [cx, cz] = mid(s);
      for (let i = 0; i < 4; i++) {
        const a = (Math.floor(pick * 4) + i) * (Math.PI / 2);
        const x = cx + Math.cos(a) * (s.w / 2 + 1.7);
        const z = cz + Math.sin(a) * (s.h / 2 + 1.7);
        if (![[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]].every(([u, v]) => free(x + u, z + v)) || !clear(x, z, 1.5) || !apart(x, z, 1.3)) continue;
        if (things.some((t) => t.name === 'campfire' && Math.hypot(t.x - x, t.z - z) < 9)) break;
        things.push({ name: 'campfire', x, z, turn: pick * 6, size: 1 });
        break;
      }
    }
  }

  // Cables from pole to pole, where no roof is in the way.
  const spans: Span[] = [];
  const links = poles.map(() => 0);
  const pairs = poles.flatMap((p, i) => poles.slice(i + 1).map((q, j) => ({ i, j: i + 1 + j, d: Math.hypot(p.x - q.x, p.z - q.z) })));
  pairs.sort((p, q) => p.d - q.d);
  for (const { i, j, d } of pairs) {
    const [p, q] = [poles[i], poles[j]];
    if (p.owner !== q.owner || d < 2.4 || d > 9.5 || links[i] > 1 || links[j] > 1) continue;
    let ok = true;
    for (let t = 0.06; t < 0.95 && ok; t += 0.3 / d) {
      const over = sim.structureAt(Math.floor(p.x + (q.x - p.x) * t), Math.floor(p.z + (q.z - p.z) * t));
      if (over && standsHigh(over) > 1) ok = false;
    }
    if (!ok) continue;
    links[i]++;
    links[j]++;
    spans.push({ a: p, b: q });
  }
  for (const p of poles.filter((_, i) => links[i] > 0)) things.push({ name: 'pole', x: p.x, z: p.z, turn: 0.3, size: 1 });
  return { things, spans, stains };
}

/** Draws it all, and tells which of it gives light. */
export class Clutter {
  readonly group = new THREE.Group();
  readonly fires: THREE.Vector3[] = [];
  stains: Stain[] = [];
  private field: LodField;
  /** Banners: a lot for each side, in its colours. */
  private banners = new Map<number, LodField>();
  private index = new Map(CLUTTER_NAMES.map((n, i) => [n, i]));
  private items: FieldItem[] = [];
  private cables: THREE.Mesh | null = null;
  private strung: Lamp[] = [];
  private strungSig = '';

  constructor(
    private sim: Sim,
    private models: Models,
  ) {
    this.field = new LodField(CLUTTER_NAMES.map((n) => [models.get(`c:${n}:0`)!, models.get(`c:${n}:1`)!]), [detailMaterial({}), detailMaterial({ far: true })], 62, { least: 7 });
    this.group.add(this.field.group);
  }

  lay(): void {
    const { map } = this.sim;
    const { things, spans, stains } = layClutter(this.sim);
    this.stains = stains;
    const flags = new Map<number, FieldItem[]>([...this.banners.keys()].map((k) => [k, []]));
    const up = new THREE.Vector3(0, 1, 0);
    this.fires.length = 0;
    this.items = things.flatMap((t) => {
      const y = map.heightAt(t.x, t.z);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(t.x, y, t.z), new THREE.Quaternion().setFromAxisAngle(up, t.turn), new THREE.Vector3(t.size, t.size, t.size));
      if (t.name === 'brazier') this.fires.push(new THREE.Vector3(0, 0.42, 0.3).applyMatrix4(m));
      if (t.name === 'campfire') this.fires.push(new THREE.Vector3(0, 0.08, 0).applyMatrix4(m));
      if (t.name === 'banner') {
        const list = flags.get(t.owner!) ?? [];
        list.push({ variant: 0, matrix: m, r: 1.2 });
        flags.set(t.owner!, list);
        return [];
      }
      return [{ variant: this.index.get(t.name)!, matrix: m, r: 1.2 }];
    });
    this.field.set(this.items);
    for (const [owner, list] of flags) {
      let f = this.banners.get(owner);
      if (!f) {
        f = new LodField([[this.models.get('c:banner:0')!, this.models.get('c:banner:1')!]], [detailMaterial({ team: TEAM_COLORS[owner] }), detailMaterial({ team: TEAM_COLORS[owner], far: true })], 62, { least: 7 });
        this.banners.set(owner, f);
        this.group.add(f.group);
      }
      f.set(list);
    }
    const sig = spans.map((s) => `${s.a.x} ${s.a.z} ${s.b.x} ${s.b.z}`).join();
    if (sig !== this.strungSig) this.string(spans);
    this.strungSig = sig;
  }

  /** Cables with bulbs. */
  private string(spans: Span[]): void {
    if (this.cables) {
      this.group.remove(this.cables);
      this.cables.geometry.dispose();
      this.cables = null;
    }
    this.strung = [];
    if (!spans.length) return;
    const { map } = this.sim;
    const parts = spans.map(({ a, b }) => {
      const k = new Kit(0, 3);
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      const [ya, yb] = [map.heightAt(a.x, a.z) + HIGH, map.heightAt(b.x, b.z) + HIGH];
      const at = (t: number): [number, number, number] => [a.x + (b.x - a.x) * t, ya + (yb - ya) * t - (0.18 + 0.045 * d) * 4 * t * (1 - t), a.z + (b.z - a.z) * t];
      k.pipe(Surface.Rubber, 0x1c1a18, Array.from({ length: 9 }, (_, i) => at(i / 8)), 0.009, { seg: 4 });
      const n = Math.max(3, Math.round(d / 0.62));
      for (let i = 1; i < n; i++) {
        const [x, y, z] = at(i / n);
        k.cyl(Surface.Rubber, 0x22201e, 0.014, 0.014, 0.04, x, y - 0.022, z, { seg: 6 });
        k.ball(Surface.Lamp, 0xffa850, 0.032, x, y - 0.066, z, { seg: 8 });
      }
      const m = Math.max(1, Math.round(d / 1.7));
      for (let i = 0; i < m; i++) {
        const [x, y, z] = at((i + 0.5) / m);
        this.strung.push({ x, y: y - 0.07, z, nx: 0, ny: 0, nz: 0, r: 1.7, g: 0.88, b: 0.36, reach: 5, fire: 0 });
      }
      return k.done();
    });
    this.cables = new THREE.Mesh(mergeGeometries(parts), detailMaterial({}));
    this.cables.castShadow = false;
    this.group.add(this.cables);
  }

  /** Bulbs on the cables, and the lamps and fires in what lies about. */
  lamps(out: Lamp[], from: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]): void {
    out.push(...this.strung);
    this.field.sources(from);
  }

  update(view: LodView): void {
    this.field.update(view);
    for (const f of this.banners.values()) f.update(view);
  }
}
