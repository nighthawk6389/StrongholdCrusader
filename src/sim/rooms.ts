import { TICK_RATE, TICK_SEC } from './clock';
import { Door, Layer, Tile, type House } from './map';
import type { Sim } from './sim';
import { MAX_UNITS, Order } from './units';
import { UNIT_TYPES } from './unitTypes';

/** How long a team waits at a door for the others, and how long it listens (ticks). */
const GATHER = 5 * TICK_RATE;
const LISTEN = Math.round(0.8 * TICK_RATE);
/** A house somebody of ours was in this recently needs no drill (ticks). */
const FRESH = 25 * TICK_RATE;

/** A team lining up at a door to go in together. */
interface Entry {
  owner: number;
  house: number;
  /** The doorway. */
  x: number;
  z: number;
  since: number;
  /** Tick they go in (0 = still lining up). */
  go: number;
}

/** How far off they're sure what they see in a room, and how much to either side they take in (cosine). */
const EYES = 10;
const WIDE = 0.35;

/** A house and one of its floors, or its roof, in one number. */
const placeKey = (house: number, layer: number): number => house * 2 + (layer & 1) + (layer >> 1) * 1024;

/** Who goes through a door by the book. */
const drills = (kind: number): boolean => UNIT_TYPES[kind].stealth < 1 && !UNIT_TYPES[kind].fly;

/** Somewhere to stand in a house, or on top of it. */
interface Place {
  x: number;
  z: number;
  /** Which way it looks out, and how much street there is to see. */
  face: number;
  view: number;
}

/** What a house is to one side: what of it they've looked at, and when somebody of theirs was last inside. */
interface Known {
  owner: number;
  house: number;
  /** Each bit of its floor (see `House.floor`): 1 once somebody has laid eyes on it. */
  seen: number[];
  last: number;
  /** Looked through, with nobody found in it. */
  clear: boolean;
}

/**
 * Houses you can go into: doors, lining up outside one, and what has been looked at in each.
 */
export class Rooms {
  /** Ticks each soldier is still blinded and deafened. */
  readonly dazed = new Int16Array(MAX_UNITS);
  readonly entries: Entry[] = [];
  readonly known: Known[] = [];
  /**
   * Sides that go in and out of houses by a plan of their own: no lining up, no searching, no taking up windows.
   * With it, how much worse a shot from one of them is for somebody who had no idea. */
  readonly brains = new Map<number, number>();
  /** The house and floor of it (see `placeKey`) somebody last picked a place in: they do that once. */
  private readonly placed = new Int16Array(MAX_UNITS);
  /** Good places in and on each house, worked out once. */
  private readonly spots = new Map<number, Place[]>();

  constructor(private readonly sim: Sim) {}

  /** Houses side `owner` has looked through and found empty. */
  cleared(owner: number, house: number): boolean {
    return this.known.some((k) => k.owner === owner && k.house === house && k.clear);
  }

  /** Has anybody of this side been in there, since this started? */
  entered(owner: number, house: number): boolean {
    return this.known.some((k) => k.owner === owner && k.house === house && k.last >= 0);
  }

  /** Is this side up against people who shoot on sight? Then nobody holds their fire. */
  hunted(owner: number): boolean {
    return this.brains.size > 0 && !this.brains.has(owner);
  }

  knows(owner: number, house: number): Known | undefined {
    return this.known.find((k) => k.owner === owner && k.house === house);
  }

  /** They've been through this house already, before any of this started. */
  familiar(owner: number, house: number): void {
    const h = this.sim.map.houses[house - 1];
    if (!this.knows(owner, house)) this.known.push({ owner, house, seen: h.floor.map(() => 1), last: -1, clear: true });
  }

  /** How much of a house a side has looked at (0..1). */
  share(owner: number, house: number): number {
    const k = this.knows(owner, house);
    return k ? k.seen.reduce((n, v) => n + v, 0) / k.seen.length : 0;
  }

  onSpawn(i: number): void {
    this.dazed[i] = 0;
    this.placed[i] = 0;
  }

  // ------------------------------------------------------------------ going in together

  /** The doorway soldier i is about to go through into a house they're ordered into, or null. */
  private ahead(i: number, house: number): { x: number; z: number } | null {
    const { map, units: u } = this.sim;
    let best: { x: number; z: number } | null = null;
    let bestD = 3.4;
    for (const d of map.houses[house - 1].doors) {
      const far = Math.hypot(d.x + d.dx - u.x[i], d.z + d.dz - u.z[i]);
      // (Only from outside: on the side the door opens to.)
      if (far >= bestD || (u.x[i] - d.x) * d.dx + (u.z[i] - d.z) * d.dz < -0.2) continue;
      bestD = far;
      best = d;
    }
    return best;
  }

  /** Should soldier i, on the way into a house, wait outside its door just now? */
  waits(i: number): boolean {
    const { sim } = this;
    const { map, units: u, tick } = sim;
    if (!map.houses.length || u.layer[i] !== 0 || u.goalLayer[i] === 1 || !drills(u.kind[i]) || this.brains.has(u.owner[i])) return false;
    const house = map.indoors(u.goalX[i], u.goalZ[i], u.goalLayer[i]);
    if (!house || map.indoors(u.x[i], u.z[i]) === house) return false;
    const owner = u.owner[i];
    let e = this.entries.find((n) => n.owner === owner && n.house === house);
    if (!e) {
      const k = this.known.find((n) => n.owner === owner && n.house === house);
      if (k && (tick - k.last < FRESH || (k.clear && k.last < 0))) return false;
      const door = this.ahead(i, house);
      if (!door) return false;
      e = { owner, house, x: door.x, z: door.z, since: tick, go: 0 };
      this.entries.push(e);
    }
    if (e.go) return tick < e.go;
    // Close enough to the wall by the door to be lined up.
    return Math.hypot(u.x[i] - e.x, u.z[i] - e.z) < 2.6;
  }

  /** Lining up, listening, and in. */
  private enter(e: Entry): boolean {
    const { sim } = this;
    const { map, units: u, tick } = sim;
    if (e.go) return tick < e.go + 2 * TICK_RATE;
    const here: number[] = [];
    let coming = 0;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || u.owner[i] !== e.owner || u.layer[i] === 1 || !drills(u.kind[i])) continue;
      const inside = map.indoors(u.x[i], u.z[i], u.layer[i]) === e.house;
      // Somebody's in already: after them.
      if (inside) {
        e.go = tick;
        return true;
      }
      if (u.order[i] !== Order.Move && u.order[i] !== Order.AttackMove && u.order[i] !== Order.Follow) continue;
      if (u.goalLayer[i] === 1 || map.indoors(u.goalX[i], u.goalZ[i], u.goalLayer[i]) !== e.house) continue;
      const d = Math.hypot(u.x[i] - e.x, u.z[i] - e.z);
      if (d < 2.8) here.push(i);
      else if (d < 14) coming++;
    }
    if (!here.length) return coming > 0 && tick - e.since < GATHER * 2;
    if (coming && tick - e.since < GATHER) return true;
    if (tick - e.since < LISTEN) return true;
    // Anybody in there? If they've heard or seen somebody, a flashbang goes first.
    const h = map.houses[e.house - 1];
    const door = h.doors.find((d) => d.x === e.x && d.z === e.z)!;
    const by = here.filter((i) => sim.grenades.flash[i] > 0).sort((a, b) => sim.grenades.flash[b] - sim.grenades.flash[a] || a - b)[0];
    let someone = sim.ears.inside(e.owner, e.house, e.x, e.z, 8);
    for (let j = 0; j < u.count && !someone; j++) someone = u.alive[j] === 1 && u.owner[j] !== e.owner && sim.vision.isSeen(e.owner, j) && map.indoors(u.x[j], u.z[j], u.layer[j]) === e.house && Math.hypot(u.x[j] - e.x, u.z[j] - e.z) < 9;
    e.go = tick;
    if (!someone || by === undefined) return true;
    map.openDoor(map.idx(Math.floor(e.x), Math.floor(e.z)));
    this.tellDoor(e.x, e.z);
    // As far into the room behind the door as it will roll.
    let far = 1;
    for (let d = 1; d <= 3; d += 0.5) {
      const [x, z] = [e.x - door.dx * d, e.z - door.dz * d];
      if (!map.walkableAt(x, z, 0, e.owner) || map.door[map.idx(Math.floor(x), Math.floor(z))]) break;
      far = d;
    }
    if (sim.grenades.throwAt(by, e.x - door.dx * far, e.z - door.dz * far)) e.go = tick + 1.3 * TICK_RATE;
    return true;
  }

  private tellDoor(x: number, z: number, layer = 0): void {
    this.sim.emit({ type: 'door', x, z, layer });
  }

  // ------------------------------------------------------------------ every tick

  /** Doors give way to whoever walks at them. */
  private doors(i: number): void {
    const { map, units: u } = this.sim;
    const layer = u.layer[i];
    if (layer === 1) return;
    const [tx, tz] = [Math.floor(u.x[i]), Math.floor(u.z[i])];
    const [vx, vz] = [u.x[i] - u.px[i] || u.vx[i] * TICK_SEC, u.z[i] - u.pz[i] || u.vz[i] * TICK_SEC];
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (!map.inBounds(tx + dx, tz + dz)) continue;
      const n = map.idx(tx + dx, tz + dz);
      if (map.doorAt(n, layer) !== Door.Shut) continue;
      if (dx || dz) {
        const gap = dx ? (dx > 0 ? tx + 1 - u.x[i] : u.x[i] - tx) : dz > 0 ? tz + 1 - u.z[i] : u.z[i] - tz;
        if (gap > 0.5 || vx * dx + vz * dz < 0.02) continue;
      }
      map.openDoor(n, layer);
      this.tellDoor(tx + dx + 0.5, tz + dz + 0.5, layer);
      this.sim.ears.door(i, tx + dx + 0.5, tz + dz + 0.5);
    }
  }

  /** How much street somebody at (x, z), looking out along (dx, dz), has in front of them. */
  private outlook(x: number, z: number, dx: number, dz: number, y: number): number {
    const { map } = this.sim;
    let n = 0;
    for (const turn of [-0.7, -0.35, 0, 0.35, 0.7]) {
      const a = Math.atan2(dx, dz) + turn;
      for (let d = 1.5; d < 13; d += 1) {
        const [px, pz] = [x + Math.sin(a) * d, z + Math.cos(a) * d];
        if (!map.inBounds(Math.floor(px), Math.floor(pz))) break;
        if (map.tiles[map.idx(Math.floor(px), Math.floor(pz))] !== Tile.Road) continue;
        if (map.clearLine(x, y, z, px, map.heightAt(px, pz) + 0.6, pz)) n++;
      }
    }
    return n;
  }

  /** Windows (indoors), or the edge of the roof: the ones that look out on the most street first. */
  private places(h: House, layer: number): Place[] {
    const key = placeKey(h.id, layer);
    const had = this.spots.get(key);
    if (had) return had;
    const { map } = this.sim;
    const out: Place[] = [];
    const tall = h.plans.length > 1;
    const add = (x: number, z: number, dx: number, dz: number): void => {
      const up = tall ? map.floorAt(layer, map.idx(Math.floor(x), Math.floor(z))) + 0.75 : layer ? 2.2 : 0.75;
      out.push({ x, z, face: Math.atan2(dx, dz), view: this.outlook(x, z, dx, dz, map.heightAt(x, z) + up) });
    };
    if (layer !== Layer.Deck) {
      for (const w of h.windows) if (w.layer === layer) add(w.x, w.z, w.dx, w.dz);
    } else if (tall) {
      // (Its walls needn't be where the ones of the ground floor are.)
      for (let z = h.z0; z < h.z0 + h.h; z++) {
        for (let x = h.x0; x < h.x0 + h.w; x++) {
          const t = map.idx(x, z);
          if (!map.deck[t] || map.across(1, t) >= 0) continue;
          for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (!map.deck[map.idx(x + dx, z + dz)] && map.deckH[map.idx(x + dx, z + dz)] < map.deckH[t] - 1) add(x + 0.5, z + 0.5, dx, dz);
        }
      }
    } else {
      for (let k = 1; k < h.w - 1; k++) for (const [z, dz] of [[h.z0, -1], [h.z0 + h.h - 1, 1]]) if (map.deck[map.idx(h.x0 + k, z)]) add(h.x0 + k + 0.5, z + 0.5, 0, dz);
      for (let k = 1; k < h.h - 1; k++) for (const [x, dx] of [[h.x0, -1], [h.x0 + h.w - 1, 1]]) if (map.deck[map.idx(x, h.z0 + k)]) add(x + 0.5, h.z0 + k + 0.5, dx, 0);
    }
    out.sort((a, b) => b.view - a.view || a.z - b.z || a.x - b.x);
    this.spots.set(key, out);
    return out;
  }

  /** Told to go for unit t while in a house or up on its roof: the nearest window, or stretch of the edge, that they can hit it from. */
  vantage(i: number, t: number): { x: number; z: number } | null {
    const { map, units: u, combat } = this.sim;
    const h = this.house(i);
    if (!h) return null;
    const reach = combat.reachTo(i, t) * 0.97;
    const high = combat.shootY(i) - map.heightAt(u.x[i], u.z[i]);
    let best: Place | null = null;
    let bestD = Infinity;
    for (const p of this.places(h, u.layer[i])) {
      const d = Math.hypot(p.x - u.x[i], p.z - u.z[i]);
      if (d >= bestD || Math.hypot(u.x[t] - p.x, u.z[t] - p.z) > reach) continue;
      if (map.clearLine(p.x, map.heightAt(p.x, p.z) + high, p.z, u.x[t], combat.aimY(t), u.z[t])) [best, bestD] = [p, d];
    }
    return best;
  }

  /** Unit i has fallen: whoever else is up there or in there without a window of their own may take over that one. */
  private relieve(i: number): void {
    const u = this.sim.units;
    const here = this.placed[i];
    this.placed[i] = 0;
    const places = this.places(this.sim.map.houses[((here % 1024) >> 1) - 1], (here & 1) + (here >> 10) * 2);
    for (let j = 0; j < u.count; j++) {
      if (u.alive[j] && u.owner[j] === u.owner[i] && this.placed[j] === here && !places.some((p) => Math.abs(p.x - u.x[j]) + Math.abs(p.z - u.z[j]) < 0.8)) this.placed[j] = 0;
    }
  }

  /** The house unit i is in, or on the roof of. */
  house(i: number): House | null {
    const { map, units: u } = this.sim;
    if (!map.houses.length) return null;
    const at = map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
    return at && (u.layer[i] === 1 || map.indoors(u.x[i], u.z[i], u.layer[i])) ? map.houses[at - 1] : null;
  }

  /** Sent into a house or onto its roof, and nothing to do: everybody takes a window, or a stretch of the edge. */
  private spread(): void {
    const { sim } = this;
    const { map, units: u } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] && this.placed[i]) this.relieve(i);
      if (!u.alive[i] || !UNIT_TYPES[u.kind[i]].armed || this.brains.has(u.owner[i])) continue;
      const at = map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
      const up = u.layer[i] === 1;
      if (!at || (!up && !map.indoors(u.x[i], u.z[i], u.layer[i]))) {
        this.placed[i] = 0;
        continue;
      }
      const here = placeKey(at, u.layer[i]);
      if (this.placed[i] === here || u.order[i] !== Order.Idle || u.target[i] >= 0 || this.dazed[i] || sim.tactics.hold[i] || sim.awareness.posts.has(i)) continue;
      // (Not before the others are in as well: whoever stops first would hold them up.)
      const h = map.houses[at - 1];
      let coming = false;
      for (let j = 0; j < u.count && !coming; j++) {
        coming = j !== i && u.alive[j] === 1 && u.owner[j] === u.owner[i] && u.order[j] === Order.Move && u.goalLayer[j] === u.layer[i] && !this.placed[j] &&
          u.goalX[j] > h.x0 && u.goalX[j] < h.x0 + h.w && u.goalZ[j] > h.z0 && u.goalZ[j] < h.z0 + h.h && Math.hypot(u.x[j] - u.x[i], u.z[j] - u.z[i]) < 12;
      }
      if (coming) continue;
      // (Looking through the house comes first.)
      if (!up && !this.cleared(u.owner[i], at)) continue;
      this.placed[i] = here;
      const places = this.places(h, u.layer[i]);
      const taken = (p: Place): boolean => {
        for (let j = 0; j < u.count; j++) {
          if (j === i || !u.alive[j] || u.layer[j] !== u.layer[i] || u.owner[j] !== u.owner[i]) continue;
          const [x, z] = u.order[j] === Order.Move ? [u.goalX[j], u.goalZ[j]] : [u.x[j], u.z[j]];
          if (Math.abs(x - p.x) + Math.abs(z - p.z) < (up ? 1.6 : 0.7)) return true;
        }
        return false;
      };
      const best = places.find((p) => p.view > 2 && !taken(p));
      if (!best || !sim.setDestination(i, best.x, best.z, u.layer[i])) continue;
      u.order[i] = Order.Move;
    }
  }

  /** What of each house its visitors have looked at. */
  private look(): void {
    const { sim } = this;
    const { map, units: u, tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || this.dazed[i] || !UNIT_TYPES[u.kind[i]].armed || this.brains.has(u.owner[i])) continue;
      const id = map.indoors(u.x[i], u.z[i], u.layer[i]);
      if (!id) continue;
      const h = map.houses[id - 1];
      let k = this.knows(u.owner[i], id);
      if (!k) this.known.push((k = { owner: u.owner[i], house: id, seen: h.floor.map(() => 0), last: tick, clear: false }));
      k.last = tick;
      const { seen } = k;
      const layer = u.layer[i];
      const y = map.heightAt(u.x[i], u.z[i]) + (layer ? u.elev[i] : 0) + 0.8;
      const [sx, sz] = [Math.sin(u.heading[i]), Math.cos(u.heading[i])];
      h.floor.forEach((f, n) => {
        if (seen[n] || f.layer !== layer) return;
        const [dx, dz] = [f.x - u.x[i], f.z - u.z[i]];
        const d = Math.hypot(dx, dz);
        // (In front of them, and near enough to be sure.)
        if (d > EYES || (d > 1.3 && (dx * sx + dz * sz) / d < WIDE)) return;
        if (d < 1.3 || map.clearLine(u.x[i], y, u.z[i], f.x, map.heightAt(f.x, f.z) + (layer ? map.floorAt(layer, map.idx(Math.floor(f.x), Math.floor(f.z))) : 0) + 0.45, f.z)) seen[n] = 1;
      });
    }
    for (const k of this.known) {
      if (k.last !== tick) continue;
      let foe = false;
      for (let j = 0; j < u.count && !foe; j++) foe = u.alive[j] === 1 && u.owner[j] !== k.owner && UNIT_TYPES[u.kind[j]].armed && sim.vision.isSeen(k.owner, j) && map.indoors(u.x[j], u.z[j], u.layer[j]) === k.house;
      // (Only what its own people would know: somebody they walked past, or who slips in later, isn't noticed until they look again.)
      if (!foe && !k.clear && k.seen.every((v) => v === 1)) {
        k.clear = true;
        const h = map.houses[k.house - 1];
        sim.emit({ type: 'cleared', owner: k.owner, house: k.house, x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 });
      } else if (foe && k.clear) {
        k.clear = false;
        k.seen.fill(0);
      }
    }
  }

  update(): void {
    const { sim } = this;
    const u = sim.units;
    for (let i = 0; i < u.count; i++) if (this.dazed[i] > 0) this.dazed[i]--;
    if (!sim.map.houses.length) return;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && !UNIT_TYPES[u.kind[i]].vehicle && !UNIT_TYPES[u.kind[i]].fly) this.doors(i);
    for (let k = this.entries.length - 1; k >= 0; k--) if (!this.enter(this.entries[k])) this.entries.splice(k, 1);
    if (sim.tick % 5 === 0) this.look();
    if (sim.tick % 10 === 3) this.spread();
  }

  hash(mix: (v: number) => void): void {
    mix(this.entries.length);
    for (const k of this.known) mix(k.owner * 65536 + k.house * 256 + k.seen.reduce((n, v) => n + v, 0));
  }
}

