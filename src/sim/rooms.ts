import { TICK_RATE, TICK_SEC } from './clock';
import { Door, Tile, type House } from './map';
import type { Sim } from './sim';
import { Act, MAX_UNITS, Order } from './units';
import { UNIT_TYPES } from './unitTypes';

/** How far a flashbang can be thrown (tiles), how long before it goes off, and how far it works. */
export const FLASH_RANGE = 8;
const FUSE = Math.round(1.25 * TICK_RATE);
const FLIGHT = 0.6;
export const FLASH_REACH = 5;
/** Seconds somebody who looks straight at one is out of action, and how much of that is left for our own, who knew it was coming. */
const DAZE = 4;
const WARNED = 0.2;
/** Ticks before the same soldier throws another. */
const AGAIN = 2 * TICK_RATE;
/** How long a team waits at a door for the others, and how long it listens (ticks). */
const GATHER = 5 * TICK_RATE;
const LISTEN = Math.round(0.8 * TICK_RATE);
/** A house somebody of ours was in this recently needs no drill (ticks). */
const FRESH = 25 * TICK_RATE;

export interface Bang {
  x: number;
  z: number;
  /** How high up it lies (on a roof). */
  y: number;
  owner: number;
  /** Tick it goes off. */
  at: number;
}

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

/** What a house is to one side: rooms looked into (bits), and when somebody of theirs was last inside. */
interface Known {
  owner: number;
  house: number;
  rooms: number;
  last: number;
  /** Looked through, with nobody left in it. */
  clear: boolean;
}

/**
 * Houses you can go into: doors, lining up outside one, flashbangs, and which houses have been looked through.
 */
export class Rooms {
  /** Ticks each soldier is still blinded and deafened. */
  readonly dazed = new Int16Array(MAX_UNITS);
  /** Flashbangs carried. */
  readonly flash = new Uint8Array(MAX_UNITS);
  private readonly next = new Int32Array(MAX_UNITS);
  readonly bangs: Bang[] = [];
  readonly entries: Entry[] = [];
  readonly known: Known[] = [];
  /** The house (twice its number, and one more on its roof) somebody last picked a place in: they do that once. */
  private readonly placed = new Int16Array(MAX_UNITS);
  /** Good places in and on each house, worked out once. */
  private readonly spots = new Map<number, Place[]>();

  constructor(private readonly sim: Sim) {}

  /** Houses side `owner` has looked through and found empty. */
  cleared(owner: number, house: number): boolean {
    return this.known.some((k) => k.owner === owner && k.house === house && k.clear);
  }

  /** Has anybody of this side ever been in there? */
  entered(owner: number, house: number): boolean {
    return this.known.some((k) => k.owner === owner && k.house === house);
  }

  onSpawn(i: number): void {
    this.dazed[i] = 0;
    this.flash[i] = 0;
    this.next[i] = 0;
    this.placed[i] = 0;
  }

  // ------------------------------------------------------------------ flashbangs

  /** Could soldier i get one to land at (x, z) from where they stand? */
  canThrow(i: number, x: number, z: number): boolean {
    const { sim } = this;
    const u = sim.units;
    if (!this.flash[i] || !u.alive[i] || this.dazed[i] || sim.tick < this.next[i] || !sim.tactics.eligible(i) || sim.ropes.busy(i)) return false;
    if (Math.hypot(x - u.x[i], z - u.z[i]) > FLASH_RANGE + 0.5) return false;
    const { map } = sim;
    return map.clearLine(u.x[i], map.heightAt(u.x[i], u.z[i]) + u.elev[i] + 0.8, u.z[i], x, map.heightAt(x, z) + 0.6, z);
  }

  /** Throw one so that it lands at (x, z). `y`: how high up that is. */
  throwAt(i: number, x: number, z: number, y = 0): boolean {
    const { sim } = this;
    const u = sim.units;
    if (!this.flash[i] || !u.alive[i] || this.dazed[i] || sim.tick < this.next[i]) return false;
    this.flash[i]--;
    this.next[i] = sim.tick + AGAIN;
    this.bangs.push({ x, z, y, owner: u.owner[i], at: sim.tick + FUSE });
    u.act[i] = Act.Throw;
    u.actTick[i] = sim.tick;
    if (u.order[i] !== Order.Control) u.heading[i] = Math.atan2(x - u.x[i], z - u.z[i]);
    const { map } = sim;
    sim.emit({
      type: 'stone', unit: i, owner: u.owner[i], fromX: u.x[i], fromY: map.heightAt(u.x[i], u.z[i]) + u.elev[i] + 0.9, fromZ: u.z[i],
      toX: x, toY: map.heightAt(x, z) + y, toZ: z, flight: FLIGHT, flash: true,
    });
    return true;
  }

  /** The player's own throw: where the crosshair is, or as far that way as it goes before something stops it. */
  aimed(i: number, aim: { yaw: number; pitch?: number }): boolean {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    if (!this.flash[i] || sim.tick < this.next[i] || sim.ropes.busy(i) || sim.hands.busy(i)) return false;
    const [dx, dz] = [Math.sin(aim.yaw), Math.cos(aim.yaw)];
    const y0 = map.heightAt(u.x[i], u.z[i]) + u.elev[i] + 0.8;
    // Looking up throws it further, looking down drops it closer.
    const pitch = aim.pitch ?? 0;
    const reach = Math.max(1.5, Math.min(FLASH_RANGE, pitch < -0.03 ? 0.8 / Math.tan(-pitch) : FLASH_RANGE * (0.75 + pitch)));
    let far = 0.6;
    for (let d = 0.6; d <= reach; d += 0.2) {
      const [x, z] = [u.x[i] + dx * d, u.z[i] + dz * d];
      if (!map.inBounds(Math.floor(x), Math.floor(z))) break;
      // (Over sills and low walls, but not through a roof.)
      const y = y0 + (map.heightAt(x, z) + 0.45 - y0) * (d / reach) ** 2;
      if (!map.clearLine(u.x[i], y0, u.z[i], x, y, z, 0.2)) break;
      const tile = map.idx(Math.floor(x), Math.floor(z));
      if (map.top[tile] * 0.05 > y - map.heightAt(x, z) && !(u.layer[i] === 1 && map.deck[tile])) break;
      far = d;
    }
    const [x, z] = [u.x[i] + dx * far, u.z[i] + dz * far];
    const tile = map.idx(Math.floor(x), Math.floor(z));
    return this.throwAt(i, x, z, u.layer[i] === 1 && map.deck[tile] ? map.deckH[tile] : 0);
  }

  private burst(b: Bang): void {
    const { sim } = this;
    const u = sim.units;
    const { map } = sim;
    const y = map.heightAt(b.x, b.z) + b.y + 0.35;
    sim.emit({ type: 'flashbang', owner: b.owner, x: b.x, y, z: b.z });
    for (let j = 0; j < u.count; j++) {
      const t = UNIT_TYPES[u.kind[j]];
      if (!u.alive[j] || t.vehicle || t.fly) continue;
      const [dx, dz] = [b.x - u.x[j], b.z - u.z[j]];
      const d = Math.hypot(dx, dz);
      if (d > FLASH_REACH) continue;
      if (!map.clearLine(b.x, y, b.z, u.x[j], map.heightAt(u.x[j], u.z[j]) + u.elev[j] + 0.75, u.z[j], 0.2)) continue;
      const facing = d < 0.3 ? 1 : (dx * Math.sin(u.heading[j]) + dz * Math.cos(u.heading[j])) / d;
      const full = (1 - 0.5 * (d / FLASH_REACH)) * (0.6 + 0.4 * Math.max(0, facing));
      // Our own were told; whoever the player is steering has to look away for themselves.
      const warned = u.owner[j] === b.owner && u.order[j] !== Order.Control ? WARNED : 1;
      const ticks = Math.round(DAZE * full * warned * TICK_RATE);
      this.dazed[j] = Math.max(this.dazed[j], ticks);
      if (warned < 1) continue;
      u.target[j] = -1;
      sim.tactics.act(j, Act.Flinch);
      if (sim.awareness.minds.has(u.owner[j]) && u.owner[j] !== b.owner) sim.awareness.alarm(j, b.x, b.z);
    }
    sim.awareness.shot(-1, b.owner, b.x, b.z, false);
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
    if (!map.houses.length || u.layer[i] === 1 || u.goalLayer[i] === 1 || !drills(u.kind[i])) return false;
    const house = map.indoors(u.goalX[i], u.goalZ[i]);
    if (!house || map.indoors(u.x[i], u.z[i]) === house) return false;
    const owner = u.owner[i];
    let e = this.entries.find((n) => n.owner === owner && n.house === house);
    if (!e) {
      const k = this.known.find((n) => n.owner === owner && n.house === house);
      if (k && tick - k.last < FRESH) return false;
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
      const inside = map.indoors(u.x[i], u.z[i]) === e.house;
      // Somebody's in already: after them.
      if (inside) {
        e.go = tick;
        return true;
      }
      if (u.order[i] !== Order.Move && u.order[i] !== Order.AttackMove && u.order[i] !== Order.Follow) continue;
      if (map.indoors(u.goalX[i], u.goalZ[i]) !== e.house) continue;
      const d = Math.hypot(u.x[i] - e.x, u.z[i] - e.z);
      if (d < 2.8) here.push(i);
      else if (d < 14) coming++;
    }
    if (!here.length) return coming > 0 && tick - e.since < GATHER * 2;
    if (coming && tick - e.since < GATHER) return true;
    if (tick - e.since < LISTEN) return true;
    // Anybody in there? Then a flashbang goes first.
    const h = map.houses[e.house - 1];
    const door = h.doors.find((d) => d.x === e.x && d.z === e.z)!;
    const by = here.filter((i) => this.flash[i] > 0).sort((a, b) => this.flash[b] - this.flash[a] || a - b)[0];
    let someone = false;
    for (let j = 0; j < u.count && !someone; j++) someone = u.alive[j] === 1 && u.owner[j] !== e.owner && map.indoors(u.x[j], u.z[j], u.layer[j]) === e.house && Math.hypot(u.x[j] - e.x, u.z[j] - e.z) < 9;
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
    if (this.throwAt(by, e.x - door.dx * far, e.z - door.dz * far)) e.go = tick + FUSE + 2;
    return true;
  }

  private tellDoor(x: number, z: number): void {
    this.sim.emit({ type: 'door', x, z });
  }

  // ------------------------------------------------------------------ every tick

  /** Doors give way to whoever walks at them. */
  private doors(i: number): void {
    const { map, units: u } = this.sim;
    if (u.layer[i] === 1) return;
    const [tx, tz] = [Math.floor(u.x[i]), Math.floor(u.z[i])];
    const [vx, vz] = [u.x[i] - u.px[i] || u.vx[i] * TICK_SEC, u.z[i] - u.pz[i] || u.vz[i] * TICK_SEC];
    for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (!map.inBounds(tx + dx, tz + dz)) continue;
      const n = map.idx(tx + dx, tz + dz);
      if (map.door[n] !== Door.Shut) continue;
      if (dx || dz) {
        const gap = dx ? (dx > 0 ? tx + 1 - u.x[i] : u.x[i] - tx) : dz > 0 ? tz + 1 - u.z[i] : u.z[i] - tz;
        if (gap > 0.5 || vx * dx + vz * dz < 0.02) continue;
      }
      map.openDoor(n);
      this.tellDoor(tx + dx + 0.5, tz + dz + 0.5);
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
  private places(h: House, up: boolean): Place[] {
    const key = h.id * 2 + (up ? 1 : 0);
    const had = this.spots.get(key);
    if (had) return had;
    const { map } = this.sim;
    const out: Place[] = [];
    const add = (x: number, z: number, dx: number, dz: number): void => {
      const y = map.heightAt(x, z) + (up ? 2.2 : 0.75);
      out.push({ x, z, face: Math.atan2(dx, dz), view: this.outlook(x, z, dx, dz, y) });
    };
    if (!up) for (const w of h.windows) add(w.x, w.z, w.dx, w.dz);
    else {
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
    for (const p of this.places(h, u.layer[i] === 1)) {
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
    const places = this.places(this.sim.map.houses[(here >> 1) - 1], here % 2 === 1);
    for (let j = 0; j < u.count; j++) {
      if (u.alive[j] && u.owner[j] === u.owner[i] && this.placed[j] === here && !places.some((p) => Math.abs(p.x - u.x[j]) + Math.abs(p.z - u.z[j]) < 0.8)) this.placed[j] = 0;
    }
  }

  /** The house unit i is in, or on the roof of. */
  house(i: number): House | null {
    const { map, units: u } = this.sim;
    if (!map.houses.length) return null;
    const at = map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
    return at && (u.layer[i] === 1 || map.indoors(u.x[i], u.z[i])) ? map.houses[at - 1] : null;
  }

  /** Sent into a house or onto its roof, and nothing to do: everybody takes a window, or a stretch of the edge. */
  private spread(): void {
    const { sim } = this;
    const { map, units: u } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] && this.placed[i]) this.relieve(i);
      if (!u.alive[i] || !UNIT_TYPES[u.kind[i]].armed) continue;
      const at = map.house[map.idx(Math.floor(u.x[i]), Math.floor(u.z[i]))];
      const up = u.layer[i] === 1;
      if (!at || (!up && !map.indoors(u.x[i], u.z[i]))) {
        this.placed[i] = 0;
        continue;
      }
      const here = at * 2 + (up ? 1 : 0);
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
      const places = this.places(h, up);
      const taken = (p: Place): boolean => {
        for (let j = 0; j < u.count; j++) {
          if (j === i || !u.alive[j] || u.layer[j] !== u.layer[i] || u.owner[j] !== u.owner[i]) continue;
          const [x, z] = u.order[j] === Order.Move ? [u.goalX[j], u.goalZ[j]] : [u.x[j], u.z[j]];
          if (Math.abs(x - p.x) + Math.abs(z - p.z) < (up ? 1.6 : 0.7)) return true;
        }
        return false;
      };
      const best = places.find((p) => p.view > 2 && !taken(p));
      if (!best || !sim.setDestination(i, best.x, best.z, up ? 1 : 0)) continue;
      u.order[i] = Order.Move;
    }
  }

  /** Who has looked into which rooms. */
  private look(): void {
    const { sim } = this;
    const { map, units: u, tick } = sim;
    for (let i = 0; i < u.count; i++) {
      if (!u.alive[i] || this.dazed[i] || !UNIT_TYPES[u.kind[i]].armed) continue;
      const id = map.indoors(u.x[i], u.z[i], u.layer[i]);
      if (!id) continue;
      let k = this.known.find((n) => n.owner === u.owner[i] && n.house === id);
      if (!k) this.known.push((k = { owner: u.owner[i], house: id, rooms: 0, last: tick, clear: false }));
      k.last = tick;
      const h = map.houses[id - 1];
      const y = map.heightAt(u.x[i], u.z[i]) + 0.8;
      h.rooms.forEach((r, n) => {
        if (!(k.rooms & (1 << n)) && map.clearLine(u.x[i], y, u.z[i], r.x, map.heightAt(r.x, r.z) + 0.5, r.z)) k.rooms |= 1 << n;
      });
    }
    for (const k of this.known) {
      if (k.rooms !== (1 << map.houses[k.house - 1].rooms.length) - 1) continue;
      let foe = false;
      for (let j = 0; j < u.count && !foe; j++) foe = u.alive[j] === 1 && u.owner[j] !== k.owner && UNIT_TYPES[u.kind[j]].armed && map.indoors(u.x[j], u.z[j], u.layer[j]) === k.house;
      // (Only what its own people would know: somebody slipping in later isn't noticed until they look again.)
      if (!foe && !k.clear && k.last === tick) {
        k.clear = true;
        const h = map.houses[k.house - 1];
        sim.emit({ type: 'cleared', owner: k.owner, house: k.house, x: h.x0 + h.w / 2, z: h.z0 + h.h / 2 });
      } else if (foe && k.clear && k.last === tick) {
        k.clear = false;
        k.rooms = 0;
      }
    }
  }

  update(): void {
    const { sim } = this;
    const u = sim.units;
    for (let i = 0; i < u.count; i++) if (this.dazed[i] > 0) this.dazed[i]--;
    for (let k = this.bangs.length - 1; k >= 0; k--) {
      const b = this.bangs[k];
      if (sim.tick < b.at) continue;
      this.bangs.splice(k, 1);
      this.burst(b);
    }
    if (!sim.map.houses.length) return;
    for (let i = 0; i < u.count; i++) if (u.alive[i] && !UNIT_TYPES[u.kind[i]].vehicle && !UNIT_TYPES[u.kind[i]].fly) this.doors(i);
    for (let k = this.entries.length - 1; k >= 0; k--) if (!this.enter(this.entries[k])) this.entries.splice(k, 1);
    if (sim.tick % 5 === 0) this.look();
    if (sim.tick % 10 === 3) this.spread();
  }

  hash(mix: (v: number) => void): void {
    mix(this.bangs.length * 64 + this.entries.length);
    for (const k of this.known) mix(k.owner * 65536 + k.house * 256 + k.rooms);
  }
}

