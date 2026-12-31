import { AiCommander, PERSONALITIES, type Difficulty } from './ai';
import { GameMap, generateDesertMap } from './map';
import type { MissionInfo, MissionKey, Point } from './missions/common';
import { Mission, SCRIPTS } from './missions/mission';
import type { CampaignOrders } from './missions/orders';
import { Sim } from './sim';
import { WITS } from './vision';

export type { MissionInfo, MissionKey } from './missions/common';
export type { CampaignOrders, EdgeKey, KitKey, Night } from './missions/orders';
export { Mission } from './missions/mission';
export type { MissionStatus, MissionViewKind, Mood } from './missions/mission';

export const MISSION_KEYS = Object.keys(SCRIPTS) as MissionKey[];
/** Those that can be played by themselves. */
export const SINGLE_KEYS = MISSION_KEYS.filter((k) => !SCRIPTS[k].info.chapter);
export const MISSIONS = Object.fromEntries(MISSION_KEYS.map((k) => [k, SCRIPTS[k].info])) as Record<MissionKey, MissionInfo>;

export function isMissionKey(k: unknown): k is MissionKey {
  return typeof k === 'string' && k in SCRIPTS;
}

/** Build a mission: its map, both sides, and the director that runs it. */
export function createMission(key: MissionKey, difficulty: Difficulty, orders?: CampaignOrders, luck = 0): { sim: Sim; ai: AiCommander | null; base: Point; foe: Point } {
  const { info, base, foe, map, battle, anew } = SCRIPTS[key];
  const seed = info.seed + luck * 7919;
  const ground = map(anew ? seed : info.seed);
  const sim = new Sim({ map: ground instanceof GameMap ? ground : generateDesertMap(ground), seed, startSec: 150 });
  sim.vision.wits = { ...WITS[difficulty] };
  sim.economy.player(1);
  sim.economy.player(2);
  const mission = new Mission(key, difficulty, { ...base }, { ...foe }, orders);
  sim.mission = mission;
  sim.controllers.push(mission);
  const ai = battle ? new AiCommander(2, 1, { ...foe }, PERSONALITIES[battle], difficulty) : null;
  if (ai) sim.controllers.push(ai);
  mission.setUp(sim);
  return { sim, ai, base: { ...mission.base }, foe: { ...foe } };
}
