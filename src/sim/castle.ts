import { ringBlueprint, type Side } from './blueprint';
import type { Sim } from './sim';
import { Res } from './structures';

/** What bases are made of when a battle starts with one: free and instant. */

/** Pre-built core of a base (HQ, hub, housing, stores, barracks, armory), mirrored for the east side. */
export function placeCore(sim: Sim, owner: number, cx: number, cz: number, mirror: boolean): void {
  const at = (kind: Parameters<Sim['placeStructure']>[0], dx: number, dz: number, w: number): void => {
    const tx = mirror ? cx - dx - w : cx + dx;
    sim.placeStructure(kind, owner, tx, cz + dz);
  };
  at('hq', -2, -2, 4);
  at('hub', -7, 2, 2);
  at('house', -8, -8, 2);
  at('house', -5, -8, 2);
  at('depot', 3, -8, 3);
  at('rations', 3, 5, 3);
  at('barracks', 6, -2, 3);
  at('armory', -8, -4, 3);
  at('generator', -4, 5, 2);
}

export function stockUp(sim: Sim, owner: number, extra = { timber: 0, concrete: 0, funds: 0 }): void {
  const eco = sim.economy.player(owner);
  eco.active = true;
  eco.funds = 350 + extra.funds;
  eco.stock[Res.Timber] = 90 + extra.timber;
  eco.stock[Res.Concrete] = 40 + extra.concrete;
  eco.stock[Res.Steel] = 10;
  eco.stock[Res.Produce] = 50;
  eco.stock[Res.Rifle] = 2;
}

/** A compound from the shared ring blueprint. */
export function buildWalledBase(sim: Sim, owner: number, cx: number, cz: number, ring: number, gates: Side[]): void {
  for (const p of ringBlueprint(cx, cz, ring, gates)) sim.placeStructure(p.kind, owner, p.tx, p.tz, p.rot);
}
