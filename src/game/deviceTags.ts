import type { House } from '../sim/map';
import type { Sim } from '../sim/sim';
import { STRUCTURE_DEFS, type Structure, type StructureKind } from '../sim/structures';
import { UNIT_TYPES, UnitKind } from '../sim/unitTypes';

/** More labels than this just clutter the screen. */
const MAX_TAGS = 14;
/** On foot, only what's within this many tiles. */
const NEAR = 11;
/** Ordinary fittings: worth a label only for people who would sneak up to them, or from close by. */
const FITTINGS = new Set<StructureKind>(['floodlight', 'searchlight', 'camera', 'generator', 'guntower', 'mortar', 'gate']);
/** From this far, for people who sneak: a gate is something you plan a night around. */
const SNEAK: Partial<Record<StructureKind, number>> = { gate: 60 };
const NAMES: Partial<Record<StructureKind, string>> = { guntower: 'Empty gun', mortar: 'Empty mortar', gate: 'Gate: opens from inside' };
/** Your own, when something is wrong with it. */
const OWN: Partial<Record<StructureKind, string>> = { gate: 'Gate is open', breaker: 'Power is off' };

interface Projector {
  toScreen(x: number, y: number, z: number, out: { x: number; y: number }): boolean;
}

interface Tag {
  id: number;
  text: string;
  x: number;
  y: number;
  z: number;
  /** How far along somebody working on it is, or -1. */
  k: number;
  /** Only the name of a house. */
  house?: boolean;
}

/** Names over the things your soldiers could do something with, and how far along whoever is at it is. */
export class DeviceTags {
  private readonly els: HTMLDivElement[] = [];
  private readonly tags: Tag[] = [];
  private readonly at = { x: 0, y: 0 };
  private readonly seen: { id: number; x: number; y: number }[] = [];

  constructor(private readonly root: HTMLElement) {}

  update(sim: Sim, selected: ReadonlySet<number>, controlled: number, view: Projector): void {
    const { tags } = this;
    tags.length = 0;
    const who = controlled >= 0 ? [controlled] : [...selected].slice(0, 40);
    if (who.length) this.collect(sim, who, controlled >= 0);
    this.seen.length = 0;
    tags.forEach((t, k) => {
      const el = (this.els[k] ??= this.make());
      const shown = view.toScreen(t.x, t.y, t.z, this.at);
      el.style.display = shown ? '' : 'none';
      if (!shown) return;
      this.seen.push({ id: t.id, x: this.at.x, y: this.at.y });
      if (el.textContent !== t.text) el.textContent = t.text;
      el.classList.toggle('house', !!t.house);
      el.style.transform = `translate(${this.at.x.toFixed(1)}px, ${this.at.y.toFixed(1)}px) translate(-50%, -100%)`;
      const done = t.k < 0 ? '0%' : `${Math.round(t.k * 100)}%`;
      if (el.dataset.k !== done) el.style.setProperty('--k', (el.dataset.k = done));
    });
    for (let k = tags.length; k < this.els.length; k++) this.els[k].style.display = 'none';
  }

  /** The label under a point on the screen: a structure's id, or -1. */
  pick(x: number, y: number): number {
    for (const s of this.seen) if (Math.abs(s.x - x) < 46 && y > s.y - 22 && y < s.y + 6) return s.id;
    return -1;
  }

  private collect(sim: Sim, who: readonly number[], onFoot: boolean): void {
    const { devices, units: u, map } = sim;
    const sneaky = who.every((i) => sim.vision.sneaks(i));
    const near = (x: number, z: number): number => Math.min(...who.map((i) => Math.hypot(u.x[i] - x, u.z[i] - z)));
    const add = (id: number, text: string, x: number, z: number, h: number, k: number): void => {
      if (this.tags.length < MAX_TAGS) this.tags.push({ id, text, x, y: map.heightAt(x, z) + h, z, k });
    };
    const usable = (s: Structure): boolean => who.some((i) => devices.job(i, s) !== null);
    for (const s of sim.structures) {
      if (!devices.has(s.kind) && !devices.fuses.has(s.id)) continue;
      const [x, z] = [s.tx + s.w / 2, s.tz + s.h / 2];
      const d = near(x, z);
      if (onFoot ? d > NEAR : d > 60) continue;
      // (Right in front of it there's the prompt, and the label would hang over your head.)
      if (onFoot && s.kind === 'gate' && d < 3.5) continue;
      const fuse = devices.fuses.get(s.id);
      if (fuse !== undefined) {
        add(s.id, `${Math.max(0, Math.ceil((fuse - sim.tick) / 20))}`, x, z, s.kind === 'radar' ? 2.6 : 1.5, -1);
        continue;
      }
      const mine = s.owner === u.owner[who[0]];
      const worker = who.find((i) => devices.on[i] === s.id);
      const job = worker === undefined ? null : devices.progress(worker);
      if (!job && ((FITTINGS.has(s.kind) && !mine && !(sneaky && d < (SNEAK[s.kind] ?? 14)) && d > 4) || !usable(s))) continue;
      add(s.id, job ? job.doing : ((mine && OWN[s.kind]) || (NAMES[s.kind] ?? STRUCTURE_DEFS[s.kind].name)), x, z, s.kind === 'guntower' ? 3.4 : s.kind === 'gate' ? 2.7 : s.kind === 'radar' ? 2.6 : 1.6, job ? job.k : -1);
    }
    // Houses go by their names, on the map and over the radio.
    const roof = (h: House): number => map.heightAt(h.x0 + h.w / 2, h.z0 + h.h / 2);
    if (!onFoot) {
      const by = map.houses.map((h) => ({ h, d: near(h.x0 + h.w / 2, h.z0 + h.h / 2) })).filter((o) => o.d < 34).sort((a, b) => a.d - b.d);
      for (const { h } of by) if (this.tags.length < MAX_TAGS) this.tags.push({ id: -1, text: h.name, x: h.x0 + h.w / 2, y: roof(h) + 2, z: h.z0 + h.h / 2, k: -1, house: true });
      return;
    }
    for (let j = 0; j < u.count; j++) {
      if (u.alive[j] && u.kind[j] === UnitKind.Truck && u.owner[j] !== u.owner[who[0]] && near(u.x[j], u.z[j]) < NEAR) add(-1, UNIT_TYPES[UnitKind.Truck].name, u.x[j], u.z[j], 1.9, -1);
    }
  }

  private make(): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'device-tag';
    this.root.append(el);
    return el;
  }
}
