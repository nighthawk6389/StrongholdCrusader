import type { Difficulty } from './ai';
import { generateDesertMap } from './map';
import type { MissionInfo, MissionKey, Point } from './missions/common';
import { Mission, SCRIPTS } from './missions/mission';
import type { CampaignOrders } from './missions/orders';
import { Sim } from './sim';
import { WITS } from './vision';

export type { MissionInfo, MissionKey } from './missions/common';
export type { CampaignOrders, EdgeKey, KitKey } from './missions/orders';
export { Mission } from './missions/mission';
export type { MissionStatus, MissionViewKind, Mood } from './missions/mission';

export const MISSION_KEYS = Object.keys(SCRIPTS) as MissionKey[];
export const MISSIONS = Object.fromEntries(MISSION_KEYS.map((k) => [k, SCRIPTS[k].info])) as Record<MissionKey, MissionInfo>;

export function isMissionKey(k: unknown): k is MissionKey {
  return typeof k === 'string' && k in SCRIPTS;
}

/** Build a mission: its map, both sides, and the director that runs it. */
export function createMission(key: MissionKey, difficulty: Difficulty, orders?: CampaignOrders): { sim: Sim; base: Point; foe: Point } {
  const { info, base, foe, map } = SCRIPTS[key];
  const sim = new Sim({ map: generateDesertMap(map(info.seed)), seed: info.seed, startSec: 150 });
  sim.vision.wits = { ...WITS[difficulty] };
  sim.economy.player(1);
  sim.economy.player(2);
  const mission = new Mission(key, difficulty, { ...base }, { ...foe }, orders);
  sim.mission = mission;
  sim.controllers.push(mission);
  mission.setUp(sim);
  return { sim, base: { ...base }, foe: { ...foe } };
}
