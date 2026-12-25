import type { Sim } from '../sim/sim';
import type { Team } from '../sim/tactics';

/** More tags than this just clutter the screen. */
const MAX_TAGS = 10;

interface Projector {
  toScreen(x: number, y: number, z: number, out: { x: number; y: number }): boolean;
}

/** Small callsign tags over the leaders of the selected fireteams. */
export class LeaderTags {
  private readonly tags: HTMLDivElement[] = [];
  private readonly at = { x: 0, y: 0 };
  private readonly teams: Team[] = [];

  constructor(private readonly root: HTMLElement) {}

  /** `alpha`: how far between the last two ticks we are drawing. */
  update(sim: Sim, selected: ReadonlySet<number>, view: Projector, alpha: number): void {
    const { teams } = this;
    teams.length = 0;
    for (const id of selected) {
      const t = sim.tactics.team(id);
      if (t && t.members.length > 1 && !teams.includes(t) && teams.length < MAX_TAGS) teams.push(t);
    }
    const u = sim.units;
    teams.forEach((t, k) => {
      let el = this.tags[k];
      if (!el) {
        el = document.createElement('div');
        el.className = 'leader-tag';
        this.root.append(el);
        this.tags.push(el);
      }
      const i = t.leader;
      const x = u.px[i] + (u.x[i] - u.px[i]) * alpha;
      const z = u.pz[i] + (u.z[i] - u.pz[i]) * alpha;
      const shown = view.toScreen(x, sim.map.heightAt(x, z) + u.elev[i] + 1.45, z, this.at);
      el.style.display = shown ? '' : 'none';
      if (!shown) return;
      if (el.textContent !== t.name) el.textContent = t.name;
      el.style.transform = `translate(${this.at.x.toFixed(1)}px, ${this.at.y.toFixed(1)}px) translate(-50%, -100%)`;
    });
    for (let k = teams.length; k < this.tags.length; k++) this.tags[k].style.display = 'none';
  }
}
