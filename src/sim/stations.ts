import type { Post } from './awareness';
import type { Sim } from './sim';
import type { Structure } from './structures';
import { UNIT_TYPES, UnitKind } from './unitTypes';

/** Where soldiers who have nothing else to do belong: on the walls, at the gates, on the rounds, or out front in cover. */

interface Point {
  x: number;
  z: number;
}

const apart = (a: Point, b: Point): number => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2);
const centre = (s: Structure): Point => ({ x: s.tx + s.w / 2, z: s.tz + s.h / 2 });

/** Straight out from the middle of the base through whichever side (x, z) is on. */
export function outward(c: Point, x: number, z: number): number {
  const [dx, dz] = [x - c.x, z - c.z];
  // Corners look out diagonally.
  if (Math.abs(Math.abs(dx) - Math.abs(dz)) < 2.2) return Math.atan2(Math.sign(dx), Math.sign(dz));
  return Math.abs(dx) > Math.abs(dz) ? (Math.sign(dx) * Math.PI) / 2 : dz > 0 ? 0 : Math.PI;
}

/** Places on gun towers and watchtowers, best first (a gun needs its crew). */
export function towerPosts(sim: Sim, owner: number, c: Point): Post[] {
  return sim.structures
    .filter((s) => s.owner === owner && (s.kind === 'guntower' || s.kind === 'tower'))
    .sort((a, b) => (a.kind === b.kind ? a.id - b.id : a.kind === 'guntower' ? -1 : 1))
    .map((s) => ({ ...centre(s), layer: 1, face: outward(c, centre(s).x, centre(s).z), scan: 0.9, strict: true }));
}

/** Places along the walls, evenly spread (`front`: that heading first). */
export function wallPosts(sim: Sim, owner: number, c: Point, front: number, gap = 4): Post[] {
  const out: Post[] = [];
  for (const s of sim.structures) {
    if (s.owner !== owner || s.kind !== 'wall') continue;
    const p = centre(s);
    if (out.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < gap)) continue;
    out.push({ ...p, layer: 1, face: outward(c, p.x, p.z), scan: 0.7 });
  }
  const off = (p: Post): number => 1 - Math.cos(p.face - front);
  return out.map((p, k) => ({ p, k })).sort((a, b) => off(a.p) - off(b.p) || a.k - b.k).map((o) => o.p);
}

/** One either side of every gate, outside it, looking out. */
export function gatePosts(sim: Sim, owner: number, c: Point, front: number): Post[] {
  const out: Post[] = [];
  const gates = sim.structures.filter((s) => s.owner === owner && s.kind === 'gate');
  gates.sort((a, b) => Math.cos(outward(c, centre(b).x, centre(b).z) - front) - Math.cos(outward(c, centre(a).x, centre(a).z) - front) || a.id - b.id);
  for (const s of gates) {
    const g = centre(s);
    const face = outward(c, g.x, g.z);
    const [nx, nz] = [Math.sin(face), Math.cos(face)];
    for (const side of [-1, 1]) {
      const p = { x: g.x + nx * 1.6 - nz * side * 2.1, z: g.z + nz * 1.6 + nx * side * 2.1 };
      if (sim.map.walkableAt(p.x, p.z, 0, owner)) out.push({ ...p, layer: 0, face: face + side * -0.25, scan: 0.75 });
    }
  }
  return out;
}

/** By the doors of the buildings that matter, back to the building. */
export function doorPosts(sim: Sim, owner: number): Post[] {
  const out: Post[] = [];
  for (const kind of ['hq', 'generator', 'dronebay', 'armory'] as const) {
    for (const s of sim.structures) {
      if (s.owner !== owner || s.kind !== kind) continue;
      const c = centre(s);
      const face = Math.atan2(s.doorX - c.x, s.doorZ - c.z);
      const p = { x: s.doorX + Math.cos(face) * 0.9, z: s.doorZ - Math.sin(face) * 0.9 };
      if (sim.map.walkableAt(p.x, p.z, 0, owner)) out.push({ ...p, layer: 0, face, scan: 0.9 });
    }
  }
  return out;
}

/** Next to whatever somebody creeping in at night would go for: the alarm, the breaker, and the inside of each gate. */
export function fittingPosts(sim: Sim, owner: number, c: Point): Post[] {
  const { map, devices } = sim;
  const out: Post[] = [];
  for (const kind of ['alarm', 'breaker', 'gate'] as const) {
    for (const s of sim.structures) {
      if (s.owner !== owner || s.kind !== kind) continue;
      const g = centre(s);
      if (kind === 'gate') {
        const n = devices.inner(s);
        const [nx, nz] = s.h > s.w ? [n, 0] : [0, n];
        // To one side of the way through, looking across it.
        for (const side of [1, -1]) {
          const p = { x: g.x + nx * 1.7 - nz * side * 1.6, z: g.z + nz * 1.7 + nx * side * 1.6 };
          if (!map.walkableAt(p.x, p.z, 0, owner)) continue;
          out.push({ ...p, layer: 0, face: Math.atan2(nx, nz) + side * 0.7, scan: 1.1 });
          break;
        }
        continue;
      }
      // On the side away from the middle, with their back to it.
      const away = Math.atan2(g.x - c.x, g.z - c.z);
      for (const turn of [0, 0.8, -0.8, 1.6, -1.6, 3.1]) {
        const p = { x: g.x + Math.sin(away + turn) * 1.4, z: g.z + Math.cos(away + turn) * 1.4 };
        if (!map.walkableAt(p.x, p.z, 0, owner)) continue;
        out.push({ ...p, layer: 0, face: away + turn, scan: 1.2 });
        break;
      }
    }
  }
  return out;
}

/** Walks round the outside of a base with walls `r` tiles from its middle: each a beat between two corners. */
export function beats(sim: Sim, owner: number, c: Point, r: number): Post[] {
  const out: Post[] = [];
  const d = r + 3;
  const corner = [
    [-d, -d],
    [d, -d],
    [d, d],
    [-d, d],
  ];
  for (let k = 0; k < 4; k++) {
    const at = (n: number): Point | null => {
      const [x, z] = [c.x + corner[n & 3][0], c.z + corner[n & 3][1]];
      const { map } = sim;
      if (!map.inBounds(Math.floor(x), Math.floor(z))) return null;
      const t = map.nearestOnLayer(Math.floor(x), Math.floor(z), 0, owner, 4);
      return t < 0 ? null : { x: (t % map.width) + 0.5, z: Math.floor(t / map.width) + 0.5 };
    };
    const [a, b] = [at(k), at(k + 1)];
    if (a && b) out.push({ ...a, layer: 0, face: 0, scan: 0.5, beat: b });
  }
  return out;
}

/**
 * Up to `n` places in front of a base for soldiers waiting for something to do: in teams of four with room between
 * them, behind whatever cover there is, looking toward the enemy. `from`..`to`: how far out.
 */
export function forwardPosts(sim: Sim, owner: number, c: Point, face: number, n: number, from: number, to: number): Post[] {
  const { map, tactics } = sim;
  tactics.cover.sync(sim);
  const [fx, fz] = [Math.sin(face), Math.cos(face)];
  const out: Post[] = [];
  const spots: { x: number; z: number; side: number; score: number }[] = [];
  for (let d = from; d <= to; d++) {
    for (let s = -14; s <= 14; s++) {
      const x = Math.floor(c.x + fx * d - fz * s) + 0.5;
      const z = Math.floor(c.z + fz * d + fx * s) + 0.5;
      if (!map.walkableAt(x, z, 0, owner)) continue;
      const t = map.idx(Math.floor(x), Math.floor(z));
      if (map.structAt[t] !== 0) continue;
      // Leave the way out of the gate clear.
      if (Math.abs(s) < 2) continue;
      spots.push({ x, z, side: s, score: tactics.cover.against(x, z, fx, fz) * 3 - (d - from) * 0.12 - Math.abs(s) * 0.06 });
    }
  }
  spots.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);
  // How near each spot is to one already taken, and how much it crowds the other teams.
  const near = new Float64Array(spots.length).fill(99);
  const crowd = new Float64Array(spots.length);
  let team: Point | null = null;
  for (let k = 0; k < n; k++) {
    const lead = k % 4 === 0;
    let best = -1;
    let bestScore = -Infinity;
    for (let q = 0; q < spots.length; q++) {
      if (near[q] < 1.5) continue;
      const p = spots[q];
      const v = p.score - (lead ? crowd[q] : Math.max(0, apart(team!, p) - 2.2) * 1.2);
      if (v > bestScore) {
        bestScore = v;
        best = q;
      }
    }
    if (best < 0) break;
    const p = spots[best];
    if (lead) team = p;
    for (let q = 0; q < spots.length; q++) {
      const d = apart(p, spots[q]);
      if (d < near[q]) near[q] = d;
      if (lead && d < 6) crowd[q] += 6 - d;
    }
    out.push({ x: p.x, z: p.z, layer: 0, face: face + Math.max(-0.7, Math.min(0.7, p.side * -0.06)), scan: 0.6 });
  }
  return out;
}

/**
 * Roofs and hilltops out beyond the walls (on maps that have them) from which scopes and machine guns can watch the
 * ground in front of a base: the ones toward the enemy first, one each.
 */
export function highPosts(sim: Sim, owner: number, c: Point, face: number, from: number, to: number): Post[] {
  const { map } = sim;
  const [fx, fz] = [Math.sin(face), Math.cos(face)];
  const out: (Post & { score: number })[] = [];
  for (const l of map.lookouts) {
    const [dx, dz] = [l.x - c.x, l.z - c.z];
    const d = Math.hypot(dx, dz);
    const ahead = (dx * fx + dz * fz) / (d || 1);
    if (d < from || d > to || ahead < -0.2) continue;
    // On a roof, the side toward the enemy.
    const x = Math.floor(l.x + (l.layer ? fx * 0.8 : fx * 1.5)) + 0.5;
    const z = Math.floor(l.z + (l.layer ? fz * 0.8 : fz * 1.5)) + 0.5;
    if (!map.walkableAt(x, z, l.layer, owner)) continue;
    out.push({ x, z, layer: l.layer, face: Math.atan2(dx + fx * d, dz + fz * d), scan: 0.9, score: ahead * 20 - Math.abs(d - (from + to) / 2) });
  }
  return out.sort((a, b) => b.score - a.score || a.x - b.x || a.z - b.z);
}

/** Who goes where: scopes and machine guns up high, everybody else as they come. */
export function suited(kind: number, p: Post): number {
  if (UNIT_TYPES[kind].vehicle) return p.layer === 1 || p.beat ? 99 : 1;
  const high = kind === UnitKind.Marksman || kind === UnitKind.Gunner;
  return high === (p.layer === 1) ? 0 : p.beat ? 2 : 1;
}

/** Put these soldiers straight onto their posts, one each (setting up a scenario). Anyone left over stays put, on guard. */
export function manPosts(sim: Sim, ids: readonly number[], posts: readonly Post[]): void {
  const u = sim.units;
  const left = [...posts];
  for (const i of ids) {
    if (left.length === 0) {
      sim.awareness.post(i, { x: u.x[i], z: u.z[i], layer: u.layer[i], face: u.heading[i], scan: 0.7 });
      continue;
    }
    let k = 0;
    for (let q = 1; q < left.length; q++) if (suited(u.kind[i], left[q]) < suited(u.kind[i], left[k]) && q < ids.length) k = q;
    const [p] = left.splice(k, 1);
    u.x[i] = u.px[i] = p.x;
    u.z[i] = u.pz[i] = p.z;
    u.layer[i] = u.goalLayer[i] = p.layer;
    u.heading[i] = u.pheading[i] = p.face;
    if (p.layer === 1) u.elev[i] = u.pelev[i] = sim.map.deckH[sim.map.idx(Math.floor(p.x), Math.floor(p.z))];
    sim.awareness.post(i, p);
  }
}

/** Everything a camp or fortress needs manning, most important first. */
export function campPosts(sim: Sim, owner: number, c: Point, r: number, front: number): Post[] {
  const [towers, gates, walls, doors, rounds] = [towerPosts(sim, owner, c), gatePosts(sim, owner, c, front), wallPosts(sim, owner, c, front), doorPosts(sim, owner), beats(sim, owner, c, r)];
  const guns = towers.filter((p) => sim.structureAt(Math.floor(p.x), Math.floor(p.z))?.kind === 'guntower');
  const plain = towers.filter((p) => !guns.includes(p));
  return [...guns, ...gates.slice(0, 2), ...walls.slice(0, 2), ...doors.slice(0, 1), ...rounds.slice(0, 1), ...plain.slice(0, 2), ...gates.slice(2, 4), ...walls.slice(2, 5), ...doors.slice(1), ...rounds.slice(1), ...plain.slice(2), ...gates.slice(4), ...walls.slice(5)];
}

