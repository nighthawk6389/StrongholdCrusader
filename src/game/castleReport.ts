import { ringBlueprint } from '../sim/blueprint';
import type { Castle } from '../sim/castle';
import { CAMP, FORT, RING } from '../sim/missions/fortGround';
import { footprint, STRUCTURE_DEFS, type StructureKind } from '../sim/structures';
import { UNIT_TYPES } from '../sim/unitTypes';

/** Your castle between two battles, in a few words and as a plan: what stands, what's gone, and who is there. */

export interface CastleRow {
  key: string;
  good: boolean;
  name: string;
  text: string;
}

const near = (tx: number, tz: number, c: { x: number; z: number }, r: number): boolean => Math.max(Math.abs(tx - c.x), Math.abs(tz - c.z)) <= r;
const count = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
const and = (all: string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`);

/** The fort's own wall, as Old Sarge built it. */
const FORT_WALL = ringBlueprint(FORT.x, FORT.z, RING, ['east', 'west', 'north', 'south']).filter((p) => p.kind !== 'stairs');

/** Pieces of the fort's wall that are gone. (Where something else of yours stands now, the hole is closed.) */
function gaps(c: Castle): typeof FORT_WALL {
  const armored = c.built.filter(([kind]) => STRUCTURE_DEFS[kind].armored);
  return FORT_WALL.filter((p) => {
    const a = footprint(p.kind as StructureKind, p.rot);
    return !armored.some(([kind, tx, tz, rot]) => {
      const b = footprint(kind, rot);
      return tx < p.tx + a.w && p.tx < tx + b.w && tz < p.tz + a.h && p.tz < tz + b.h;
    });
  });
}

/** The sides of the camp where hardly anything stands between the open and your HQ. */
function openSides(c: Castle): string[] {
  const hq = c.built.find((b) => b[0] === 'hq')!;
  const [hx, hz] = [hq[1] + 2, hq[2] + 2];
  const solid = new Set<string>();
  for (const [kind, tx, tz, rot] of c.built) {
    if (!STRUCTURE_DEFS[kind].armored) continue;
    const { w, h } = footprint(kind, rot);
    for (let z = tz; z < tz + h; z++) for (let x = tx; x < tx + w; x++) solid.add(`${x} ${z}`);
  }
  const FAR = 30;
  const sides: [string, number, number][] = [['north', 0, -1], ['east', 1, 0], ['south', 0, 1], ['west', -1, 0]]; // prettier-ignore
  return sides
    .filter(([, dx, dz]) => {
      let stopped = 0;
      for (let k = -6; k <= 6; k++) {
        for (let r = 0; r <= FAR; r++) {
          if (!solid.has(`${hx + dx * r - dz * k} ${hz + dz * r + dx * k}`)) continue;
          stopped++;
          break;
        }
      }
      return stopped < 8;
    })
    .map(([name]) => name);
}

/** `fort`: the fort is yours by now. */
export function castleRows(c: Castle, fort = true): CastleRow[] {
  const rows: CastleRow[] = [];
  const camp = (kind: StructureKind): number => c.built.filter((b) => b[0] === kind && near(b[1], b[2], CAMP, 40)).length;
  const inFort = (kind: StructureKind): boolean => c.built.some((b) => b[0] === kind && near(b[1], b[2], FORT, RING));

  const open = openSides(c);
  const [walls, towers, guns, gates] = [camp('wall'), camp('tower'), camp('guntower'), camp('gate')];
  const parts = [walls && count(walls, 'piece of wall', 'pieces of wall'), gates && count(gates, 'gate'), towers && count(towers, 'tower'), guns && count(guns, 'gun tower')].filter((t): t is string => !!t);
  const what = and(parts);
  if (open.length === 4) rows.push({ key: 'camp', good: false, name: 'Your camp is open', text: parts.length ? `${what}, but nothing that goes round it. They can walk in from anywhere.` : 'There’s no wall round it. They can walk in from anywhere.' });
  else if (open.length) rows.push({ key: 'camp', good: false, name: `Your camp is open in the ${and(open)}`, text: `${what}. They can simply walk in from there.` });
  else rows.push({ key: 'camp', good: true, name: 'Your camp is walled all round', text: `${what}, all where you put them.` });

  if (fort) {
    const gone = gaps(c);
    const sides = [...new Set(gone.map((p) => p.side))].filter((s) => s !== 'corner');
    const gate = gone.filter((p) => p.kind === 'gate').map((p) => p.side);
    if (gone.length > FORT_WALL.length * 0.6) rows.push({ key: 'fort', good: false, name: 'The fort is a ruin', text: 'Hardly a piece of its wall is left standing.' });
    else if (gone.length) rows.push({ key: 'fort', good: false, name: 'The fort has holes in it', text: `${sides.length ? `In the ${and(sides)}` : 'At the corners'}${gate.length ? `, and the ${and(gate)} gate is gone` : ''}. Whatever was knocked down is still down.` });
    else rows.push({ key: 'fort', good: true, name: 'The fort is whole', text: 'You took it without leaving a hole in the wall.' });
    if (!inFort('depot')) rows.push({ key: 'stores', good: false, name: 'No stores in the fort', text: 'Whatever was in there is gone, for you as well.' });
  }
  if (!c.built.some((b) => b[0] === 'generator')) rows.push({ key: 'power', good: false, name: 'No generator', text: 'Without one, no lamp and no searchlight works.' });

  const men = c.troops.reduce((n, [k, m]) => n + (UNIT_TYPES[k].vehicle ? 0 : m), 0);
  const cars = c.troops.reduce((n, [k, m]) => n + (UNIT_TYPES[k].vehicle ? m : 0), 0);
  const who = [men && count(men, 'soldier'), cars && count(cars, 'vehicle')].filter((t): t is string => !!t);
  if (who.length) rows.push({ key: 'men', good: true, name: 'Who stayed', text: `${and(who)} besides your squad, and ${count(c.people, 'civilian')}.` });
  else rows.push({ key: 'men', good: false, name: fort ? 'Nobody else came through it' : 'Nobody else to hold it', text: fort ? 'Your squad, and the few people Major Quill can spare for the fort.' : 'Your squad, and whoever comes with the trucks.' });
  return rows;
}

export interface PlanBox {
  x: number;
  z: number;
  w: number;
  h: number;
  what: 'wall' | 'gun' | 'house' | 'gone' | 'trap';
}

export interface CastlePlan {
  key: 'camp' | 'fort';
  name: string;
  /** The part of the ground it shows, in tiles. */
  view: { x: number; z: number; w: number; h: number };
  boxes: PlanBox[];
}

/** Both places from above (the fort only once it's yours). */
export function castlePlans(c: Castle, fort = true): CastlePlan[] {
  const boxes = c.built.map(([kind, tx, tz, rot]): PlanBox => {
    const def = STRUCTURE_DEFS[kind];
    const { w, h } = footprint(kind, rot);
    return { x: tx, z: tz, w, h, what: def.trap ? 'trap' : def.turret || def.mortar ? 'gun' : def.armored ? 'wall' : 'house' };
  });
  const gone = gaps(c).map((p): PlanBox => ({ x: p.tx, z: p.tz, ...footprint(p.kind as StructureKind, p.rot), what: 'gone' }));
  const plan = (key: CastlePlan['key'], name: string, at: { x: number; z: number }, r: number): CastlePlan => ({
    key,
    name,
    view: { x: at.x - r, z: at.z - r, w: 2 * r + 1, h: 2 * r + 1 },
    boxes: [...boxes, ...(key === 'fort' ? gone : [])].filter((b) => near(b.x, b.z, at, r)),
  });
  return [plan('camp', 'Your camp', CAMP, 21), ...(fort ? [plan('fort', 'The fort', FORT, 14)] : [])];
}
