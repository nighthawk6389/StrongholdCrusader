import type { Point, Spot } from '../sim/missions/common';
import type { Sim } from '../sim/sim';

/** Signs at once. */
const MAX = 6;
/** Height of the sign over the ground (or roof) it stands for. */
const OVER_SPOT = 2.5;
const OVER_TARGET = 3.7;
/** On foot: this close to a target there's nothing left to point at (what you can do there is on the screen by then). */
const AT_IT = 4.5;

interface Projector {
  toEdge(x: number, y: number, z: number, inset: readonly number[], out: { x: number; y: number; turn: number | null }): void;
}

interface Sign {
  at: Point;
  spot: Spot | null;
  name: string;
  /** The one the mission card points to: it stays on the screen, at its edge when it's out of view. */
  main: boolean;
}

interface Els {
  box: HTMLDivElement;
  name: HTMLElement;
  state: HTMLElement;
  way: HTMLElement;
}

const same = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.z - b.z) < 1.5;

const weight = (s: Sign): number => (s.main ? 2 : 0) + (s.spot?.inside.length ? 3 : 0) + (s.spot ? 0.5 : 0);

/** How it stands at a spot, in a few words. */
export function spotState(s: Spot): string {
  if (s.hint && (s.done || s.need === 1 || s.inside.length >= s.need)) return s.hint;
  if (s.done) return s.need > 1 ? `In place: ${s.inside.length} of ${s.need}` : 'In place';
  return s.need > 0 ? `${s.inside.length} of ${s.need} here` : '';
}

/** Signs that hang over where the mission wants somebody, and over what it wants done: a name, who's there, how far. */
export class SpotTags {
  private readonly els: Els[] = [];
  private readonly out: { x: number; y: number; turn: number | null } = { x: 0, y: 0, turn: null };
  /** Who stands in one of the circles. */
  readonly placed = new Set<number>();
  private had = new Map<string, number>();
  /** Where signs hang already, this frame. */
  private readonly taken: { x: number; y: number }[] = [];

  constructor(private readonly root: HTMLElement) {}

  /**
   * `inset`: how far from the edges of the screen a sign stays; `card`: the mission card, which one mustn't hide behind.
   * Returns what's new since the last time: somebody more is where they should be, or that was the last of them.
   */
  update(sim: Sim, controlled: number, view: Projector, shown: boolean, inset: readonly number[], card: DOMRect | null): 'one' | 'all' | null {
    const signs = shown ? this.collect(sim) : [];
    const u = sim.units;
    this.taken.length = 0;
    signs.forEach((s, k) => {
      const e = (this.els[k] ??= this.make());
      const { x, z } = s.at;
      const far = controlled >= 0 ? Math.hypot(u.x[controlled] - x, u.z[controlled] - z) : null;
      const tile = Math.floor(z) * sim.map.width + Math.floor(x);
      const y = sim.map.heightAt(x, z) + (s.spot && sim.map.deck[tile] && (s.spot.up || !sim.map.house[tile]) ? sim.map.deckH[tile] : 0) + (s.spot ? OVER_SPOT : OVER_TARGET);
      view.toEdge(x, y, z, inset, this.out);
      // Never behind the mission card: beside it, pointing that way.
      if (card && this.out.x > card.left - 100 && this.out.y < card.bottom + 44) [this.out.x, this.out.turn] = [card.left - 100, Math.PI / 2];
      const { turn } = this.out;
      const here = s.spot !== null && s.spot.inside.includes(controlled);
      // (Two on top of each other can't be read: the one that matters more stays.)
      const free = !this.taken.some((t) => Math.abs(t.x - this.out.x) < 120 && Math.abs(t.y - this.out.y) < 38);
      const on = free && (turn === null || s.main || !!s.spot?.inside.length) && (s.spot !== null || far === null || far > AT_IT);
      e.box.style.display = on ? '' : 'none';
      if (!on) return;
      this.taken.push({ x: this.out.x, y: this.out.y });
      set(e.name, s.name);
      set(e.state, s.spot && (turn === null || here) ? spotState(s.spot) : '');
      set(e.way, far !== null && !here ? `${Math.round(far)} m` : '');
      e.box.className = `spot-tag${s.spot ? '' : ' target'}${s.spot?.done ? ' done' : s.spot?.inside.length ? ' some' : ''}${turn !== null ? (here ? ' here' : ' edge') : ''}${s.main ? ' main' : ''}`;
      if (turn !== null) e.box.style.setProperty('--turn', `${turn.toFixed(2)}rad`);
      e.box.style.transform = `translate(${this.out.x.toFixed(1)}px, ${this.out.y.toFixed(1)}px)`;
    });
    for (let k = signs.length; k < this.els.length; k++) this.els[k].box.style.display = 'none';
    return this.news(sim, shown);
  }

  private collect(sim: Sim): Sign[] {
    const m = sim.mission;
    if (!m || m.stage < 0) return [];
    const signs: Sign[] = m.spots.map((spot) => ({ at: spot, spot, name: spot.label, main: false }));
    const add = (at: Point, main: boolean): void => {
      const s = signs.find((x) => same(x.at, at));
      if (s) s.main ||= main;
      else {
        const name = m.nameOf(sim, at);
        if (name) signs.push({ at, spot: null, name, main });
      }
    };
    if (m.marker) add(m.marker, true);
    for (const p of m.places) add(p, false);
    // (A place that somebody found for themselves comes first when it does.)
    if (!signs.some((s) => s.main)) {
      const s = signs.find((x) => x.spot?.done) ?? signs[0];
      if (s) s.main = true;
    }
    return signs.sort((a, b) => weight(b) - weight(a)).slice(0, MAX);
  }

  private news(sim: Sim, shown: boolean): 'one' | 'all' | null {
    const spots = shown ? (sim.mission?.spots ?? []) : [];
    let news: 'one' | 'all' | null = null;
    this.placed.clear();
    const now = new Map<string, number>();
    for (const s of spots) {
      for (const i of s.inside) this.placed.add(i);
      const key = `${s.x} ${s.z}`;
      const n = s.inside.length + (s.done ? 1000 : 0);
      now.set(key, n);
      const was = this.had.get(key);
      // (Nothing to announce about whoever was standing there when it became a place to be.)
      if (was === undefined || n <= was) continue;
      news = n >= 1000 && was < 1000 ? 'all' : (news ?? 'one');
    }
    this.had = now;
    return news;
  }

  private make(): Els {
    const box = document.createElement('div');
    const [name, state, way, arrow] = ['b', 'span', 'i', 'em'].map((t) => document.createElement(t));
    const row = document.createElement('div');
    row.append(name, way);
    const card = document.createElement('div');
    card.append(row, state);
    box.append(arrow, card);
    this.root.append(box);
    return { box, name, state, way };
  }
}

function set(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
