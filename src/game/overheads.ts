import type { Sim, SimEvent } from '../sim/sim';
import { Alert } from '../sim/awareness';

interface Projector {
  toScreen(x: number, y: number, z: number, out: { x: number; y: number }): boolean;
}

interface Line {
  unit: number;
  text: string;
  loud: boolean;
  /** Seconds it stays up. */
  left: number;
}

const MAX_LINES = 4;
const MAX_MARKS = 24;
/** Lines from farther away than this (tiles) aren't heard; shouted ones carry. */
const HEARD = 13;
const HEARD_LOUD = 26;

/**
 * What goes on in soldiers' heads, over their heads: what enemies near you say, a mark on those who are looking into
 * something or have just been alarmed, and how close each of your special forces is to being spotted.
 */
export class Overheads {
  private readonly lines: Line[] = [];
  private readonly lineEls: HTMLDivElement[] = [];
  private readonly markEls: HTMLDivElement[] = [];
  private readonly at = { x: 0, y: 0 };
  private marks = 0;

  constructor(private readonly root: HTMLElement) {}

  /** Lines spoken this frame. (x, z) is where the player is looking or standing; returns those that can be heard. */
  hear(sim: Sim, events: readonly SimEvent[], me: number, x: number, z: number): { x: number; z: number; loud: boolean }[] {
    const u = sim.units;
    const heard: { x: number; z: number; loud: boolean }[] = [];
    for (const e of events) {
      if (e.type !== 'bark' || !u.isAlive(e.unit)) continue;
      const d = Math.hypot(u.x[e.unit] - x, u.z[e.unit] - z);
      if (d > (e.loud ? HEARD_LOUD : HEARD) || (e.owner !== me && !sim.vision.isSeen(me, e.unit) && d > HEARD)) continue;
      const old = this.lines.findIndex((l) => l.unit === e.unit);
      if (old >= 0) this.lines.splice(old, 1);
      this.lines.push({ unit: e.unit, text: e.text, loud: e.loud, left: 1.6 + e.text.length * 0.045 });
      if (this.lines.length > MAX_LINES) this.lines.shift();
      heard.push({ x: u.x[e.unit], z: u.z[e.unit], loud: e.loud });
    }
    return heard;
  }

  /** `placed`: those standing where the mission wants them. */
  update(sim: Sim, me: number, view: Projector, alpha: number, dt: number, controlled: number, placed: ReadonlySet<number>): void {
    const u = sim.units;
    const { vision, awareness, tick } = sim;
    for (let k = this.lines.length - 1; k >= 0; k--) {
      const l = this.lines[k];
      l.left -= dt;
      if (l.left <= 0 || !u.isAlive(l.unit)) this.lines.splice(k, 1);
    }
    this.lines.forEach((l, k) => {
      const el = (this.lineEls[k] ??= this.make('bark'));
      if (!this.place(sim, view, l.unit, alpha, 1.62, el)) return;
      if (el.textContent !== l.text) el.textContent = l.text;
      el.classList.toggle('loud', l.loud);
      el.style.opacity = String(Math.min(1, l.left * 3));
    });
    for (let k = this.lines.length; k < this.lineEls.length; k++) this.lineEls[k].style.display = 'none';

    this.marks = 0;
    const runner = sim.devices.alarmRunner(me);
    for (let i = 0; i < u.count && this.marks < MAX_MARKS; i++) {
      if (!u.alive[i]) continue;
      if (u.owner[i] === me) {
        // (The one you control has the big display round the crosshair.)
        const n = i === controlled || !vision.sneaks(i) ? 0 : vision.suspicion(i);
        if (n > 0.04) this.mark(sim, view, i, alpha, n >= 1 ? 'seen' : 'eye', Math.min(1, n));
        else if (placed.has(i) && i !== controlled) this.mark(sim, view, i, alpha, 'placed', 1);
        continue;
      }
      if (!vision.isSeen(me, i) || this.lines.some((l) => l.unit === i)) continue;
      if (i === runner) {
        this.mark(sim, view, i, alpha, 'runner', 1);
        continue;
      }
      if (sim.habits.asleep(i)) {
        this.mark(sim, view, i, alpha, 'doze', 1);
        continue;
      }
      const level = awareness.level[i];
      if (level === Alert.Wary && tick < awareness.lookUntil[i]) this.mark(sim, view, i, alpha, 'wary', 1);
      else if (level === Alert.Alarmed && awareness.partyOf[i] > 0) this.mark(sim, view, i, alpha, 'alarmed', 1);
    }
    for (let k = this.marks; k < this.markEls.length; k++) this.markEls[k].style.display = 'none';
  }

  private mark(sim: Sim, view: Projector, i: number, alpha: number, kind: string, fill: number): void {
    const el = (this.markEls[this.marks++] ??= this.make('head-mark'));
    if (!this.place(sim, view, i, alpha, 1.5, el)) return;
    if (el.dataset.kind !== kind) {
      el.dataset.kind = kind;
      el.textContent = kind === 'wary' ? '?' : kind === 'alarmed' ? '!' : kind === 'runner' ? '!!' : kind === 'doze' ? 'z z' : '';
    }
    const f = `${Math.round(fill * 20) * 5}%`;
    if (el.dataset.fill !== f) {
      el.dataset.fill = f;
      el.style.setProperty('--fill', f);
    }
  }

  private make(cls: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = cls;
    this.root.append(el);
    return el;
  }

  private place(sim: Sim, view: Projector, i: number, alpha: number, h: number, el: HTMLElement): boolean {
    const u = sim.units;
    const x = u.px[i] + (u.x[i] - u.px[i]) * alpha;
    const z = u.pz[i] + (u.z[i] - u.pz[i]) * alpha;
    const shown = view.toScreen(x, sim.map.heightAt(x, z) + u.elev[i] + h, z, this.at);
    el.style.display = shown ? '' : 'none';
    if (shown) el.style.transform = `translate(${this.at.x.toFixed(1)}px, ${this.at.y.toFixed(1)}px) translate(-50%, -100%)`;
    return shown;
  }

  clear(): void {
    this.lines.length = 0;
    for (const el of [...this.lineEls, ...this.markEls]) el.style.display = 'none';
  }
}
