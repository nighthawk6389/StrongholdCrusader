import { STRUCTURE_DEFS } from '../sim/structures';
import type { Command, Sim } from '../sim/sim';
import type { Intent } from '../sim/tactics';
import { UNIT_TYPES, UnitKind } from '../sim/unitTypes';
import { Order } from '../sim/units';

/**
 * Leading from the ground: what the crosshair is on, who is in your squad, how an order reaches them, and who you
 * become when the soldier you control falls. No screen code in here, so all of it can be tested.
 */

export type GroundOrder = Intent['kind'];

export interface Ray {
  yaw: number;
  pitch: number;
  ex: number;
  ey: number;
  ez: number;
}

export interface Aimed {
  kind: 'unit' | 'structure' | 'ground';
  /** Unit or structure id (-1 for ground). */
  id: number;
  x: number;
  z: number;
}

/** Orders reach this far (tiles), and an enemy counts as aimed at within this angle (radians). */
const REACH = 70;
const CONE = 0.045;
/** How near idle troops have to be to take orders from a soldier who came alone. */
const EARSHOT = 16;

/** The enemy, building or patch of ground under the crosshair (null = sky, or too far away). */
export function aimedAt(sim: Sim, player: number, ray: Ray): Aimed | null {
  const u = sim.units;
  const map = sim.map;
  const cp = Math.cos(ray.pitch);
  const dx = Math.sin(ray.yaw) * cp;
  const dy = Math.sin(ray.pitch);
  const dz = Math.cos(ray.yaw) * cp;

  // Enemies first, and generously: a dot on the horizon is hard to put a crosshair on.
  let best = -1;
  let bestOff = Infinity;
  for (let i = 0; i < u.count; i++) {
    if (!u.alive[i] || u.owner[i] === player || !sim.vision.isSeen(player, i)) continue;
    const vx = u.x[i] - ray.ex;
    const vy = map.heightAt(u.x[i], u.z[i]) + u.elev[i] + 0.6 - ray.ey;
    const vz = u.z[i] - ray.ez;
    const along = vx * dx + vy * dy + vz * dz;
    if (along < 1 || along > REACH) continue;
    const off = Math.hypot(vx - dx * along, vy - dy * along, vz - dz * along);
    if (off < Math.max(UNIT_TYPES[u.kind[i]].radius + 0.3, along * CONE) && off / along < bestOff) {
      bestOff = off / along;
      best = i;
    }
  }
  if (best >= 0) return { kind: 'unit', id: best, x: u.x[best], z: u.z[best] };

  for (let t = 1; t < REACH; t += 0.2) {
    const x = ray.ex + dx * t;
    const y = ray.ey + dy * t;
    const z = ray.ez + dz * t;
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (!map.inBounds(tx, tz)) return null;
    const ground = map.heightAt(x, z);
    const s = map.structAt[map.idx(tx, tz)];
    const st = s > 0 ? sim.structureById(s) : undefined;
    const def = st && STRUCTURE_DEFS[st.kind];
    if (st && def && !def.trap && y < ground + (def.deckH ?? def.top ?? 1.5)) {
      if (st.owner !== player) return { kind: 'structure', id: st.id, x, z };
      // Your own wall or building: the near side of it.
      if (def.blocks) return { kind: 'ground', id: -1, x: x - dx, z: z - dz };
    }
    if (y <= ground + 0.05) return { kind: 'ground', id: -1, x, z };
  }
  return null;
}

/** Everyone who listens to `leader`: those who came along and their own fireteam, or idle troops nearby if they came alone. */
export function squadOf(sim: Sim, leader: number, followers: readonly number[]): number[] {
  const u = sim.units;
  const owner = u.owner[leader];
  const ids = new Set<number>();
  const add = (i: number): void => {
    if (i !== leader && u.alive[i] && u.owner[i] === owner) ids.add(i);
  };
  followers.forEach(add);
  sim.tactics.team(leader)?.members.forEach(add);
  if (ids.size === 0) {
    for (let i = 0; i < u.count; i++) {
      // Not the garrison: whoever is up on a wall stays there.
      if (!u.alive[i] || u.layer[i] !== 0 || u.order[i] !== Order.Idle || u.kind[i] === UnitKind.Commander || !sim.tactics.eligible(i)) continue;
      if (Math.hypot(u.x[i] - u.x[leader], u.z[i] - u.z[leader]) < EARSHOT) add(i);
    }
  }
  return [...ids];
}

/** The commands that give `ids` an order from the ground. Whole fireteams answer as a team; vehicles and drones go by themselves. */
export function orderSquad(sim: Sim, leader: number, ids: readonly number[], order: GroundOrder, at: Aimed | null): Command[] {
  const u = sim.units;
  const owner = u.owner[leader];
  const teams: number[] = [];
  const rest: number[] = [];
  for (const i of ids) {
    const t = sim.tactics.team(i);
    if (!t) rest.push(i);
    else if (!teams.includes(t.id)) teams.push(t.id);
  }
  const out: Command[] = [];
  if (order === 'cover') {
    for (const team of teams) out.push({ type: 'teamOrder', owner, team, intent: 'cover', target: leader });
    if (rest.length) out.push({ type: 'follow', owner, ids: rest, leader });
    return out;
  }
  if (!at) return [];
  if (order === 'attack' && at.kind === 'unit') {
    for (const team of teams) out.push({ type: 'teamOrder', owner, team, intent: 'attack', target: at.id });
    if (rest.length) out.push({ type: 'attack', owner, ids: rest, target: at.id });
    return out;
  }
  if (order === 'attack' && at.kind === 'structure') {
    for (const team of teams) out.push({ type: 'teamOrder', owner, team, intent: 'attack', structure: at.id });
    if (rest.length) out.push({ type: 'attackStructure', owner, ids: rest, structure: at.id });
    return out;
  }
  // A place: teams side by side across your line of sight, not on top of each other.
  const len = Math.hypot(at.x - u.x[leader], at.z - u.z[leader]) || 1;
  const [sx, sz] = [-(at.z - u.z[leader]) / len, (at.x - u.x[leader]) / len];
  teams.forEach((team, k) => {
    const side = (k - (teams.length - 1) / 2) * 4;
    const x = Math.max(1, Math.min(sim.map.width - 1, at.x + sx * side));
    const z = Math.max(1, Math.min(sim.map.height - 1, at.z + sz * side));
    out.push({ type: 'teamOrder', owner, team, intent: order, x, z });
  });
  if (rest.length) out.push({ type: order === 'attack' ? 'attackMove' : 'move', owner, ids: rest, x: at.x, z: at.z });
  return out;
}

/** Can the player step into this one? (Not the Commander by accident: losing them loses the battle.) */
function steppable(sim: Sim, i: number, owner: number): boolean {
  const u = sim.units;
  const t = UNIT_TYPES[u.kind[i]];
  return u.isAlive(i) && u.owner[i] === owner && t.controllable && !t.fly && u.kind[i] !== UnitKind.Commander;
}

/** Who to be next when the soldier under control falls: next in line in their fireteam, else the nearest of the squad (-1 = nobody). */
export function successor(sim: Sim, owner: number, team: number, squad: readonly number[], at: { x: number; z: number }): number {
  const u = sim.units;
  const t = sim.tactics.teams.get(team);
  if (t && t.owner === owner) {
    const next = sim.tactics.succession(t).find((i) => steppable(sim, i, owner));
    if (next !== undefined) return next;
  }
  let best = -1;
  let bestD = Infinity;
  for (const i of squad) {
    if (!steppable(sim, i, owner)) continue;
    const d = Math.hypot(u.x[i] - at.x, u.z[i] - at.z);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** The next soldier round the squad from `from` (-1 = nobody else). */
export function nextInSquad(sim: Sim, from: number, squad: readonly number[]): number {
  const owner = sim.units.owner[from];
  const ids = [...squad.filter((i) => steppable(sim, i, owner)), from].sort((a, b) => a - b);
  return ids.length < 2 ? -1 : ids[(ids.indexOf(from) + 1) % ids.length];
}
