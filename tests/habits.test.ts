import { describe, expect, it } from 'vitest';
import { Alert } from '../src/sim/awareness';
import { Habit, SHIFT_SEC } from '../src/sim/habits';
import { createMission, type MissionKey } from '../src/sim/missions';
import { loadSim, saveSim } from '../src/sim/save';
import { ENEMY, PLAYER } from '../src/sim/scenario';
import type { Sim, SimEvent } from '../src/sim/sim';
import { Order } from '../src/sim/units';
import { UnitKind } from '../src/sim/unitTypes';

const mission = (key: MissionKey, difficulty: 'easy' | 'normal' | 'hard' = 'normal'): Sim => {
  const { sim } = createMission(key, difficulty);
  for (let i = 0; i < 20; i++) sim.step();
  return sim;
};

/** Run on for `sec` seconds, collecting events; stop early when `until` says so. */
function run(sim: Sim, sec: number, until: () => boolean = () => false): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < sec * 20 && !until(); i++) {
    sim.step();
    out.push(...sim.drainEvents());
  }
  return out;
}
const guards = (sim: Sim): number[] => Array.from({ length: sim.units.count }, (_, i) => i).filter((i) => sim.units.alive[i] && sim.units.owner[i] === ENEMY);
const doing = (sim: Sim, kind: number): number => guards(sim).find((i) => sim.habits.kind[i] === kind) ?? -1;
const watcher = (sim: Sim, i: number) => sim.vision.watchers(ENEMY).find((w) => w.unit === i)!;

describe('what sentries do when nothing happens', () => {
  it('they smoke, talk and nod off now and then, and less of it on Hard', () => {
    const busy = (difficulty: 'easy' | 'hard'): number => {
      const sim = mission('turncoat', difficulty);
      let n = 0;
      let all = 0;
      const seen = new Set<number>();
      run(sim, 240, () => {
        for (const i of guards(sim)) {
          all++;
          if (sim.habits.kind[i]) n++;
          seen.add(sim.habits.kind[i]);
        }
        return false;
      });
      expect(seen.has(Habit.Smoke)).toBe(true);
      expect(seen.has(Habit.Chat)).toBe(true);
      return n / all;
    };
    const [easy, hard] = [busy('easy'), busy('hard')];
    expect(easy).toBeGreaterThan(0.1);
    expect(easy).toBeLessThan(0.35);
    expect(hard).toBeLessThan(easy * 0.8);
    expect(hard).toBeGreaterThan(0.03);
  });

  it('meanwhile they notice less, and a sleeper next to nothing', () => {
    const sim = mission('homecoming', 'easy');
    run(sim, 200, () => doing(sim, Habit.Doze) >= 0);
    const i = doing(sim, Habit.Doze);
    expect(i).toBeGreaterThanOrEqual(0);
    const asleep = watcher(sim, i);
    sim.habits.kind[i] = Habit.None;
    const awake = watcher(sim, i);
    expect(asleep.keen).toBeLessThan(awake.keen * 0.4);
    expect(asleep.reach).toBeLessThan(awake.reach * 0.4);
    expect(asleep.ears).toBeLessThan(awake.ears * 0.5);
  });

  it('two who talk face each other and take turns', () => {
    const sim = mission('blackout');
    run(sim, 240, () => doing(sim, Habit.Chat) >= 0);
    const i = doing(sim, Habit.Chat);
    const j = sim.habits.partnerOf(i);
    expect(sim.habits.partnerOf(j)).toBe(i);
    const u = sim.units;
    const lines = run(sim, 7).filter((e) => e.type === 'bark' && (e.unit === i || e.unit === j));
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(new Set(lines.map((e) => e.type === 'bark' && e.unit)).size).toBe(2);
    const to = Math.atan2(u.x[j] - u.x[i], u.z[j] - u.z[i]);
    expect(Math.cos(u.heading[i] - to)).toBeGreaterThan(0.8);
    run(sim, 20);
    expect(sim.habits.partnerOf(i) === j).toBe(false);
  });

  it('anything out of the ordinary puts an end to it, for both', () => {
    const sim = mission('blackout');
    run(sim, 240, () => doing(sim, Habit.Chat) >= 0);
    const i = doing(sim, Habit.Chat);
    const j = sim.habits.partnerOf(i);
    sim.awareness.level[i] = Alert.Wary;
    sim.awareness.until[i] = sim.tick + 400;
    run(sim, 0.2);
    expect(sim.habits.kind[i]).toBe(Habit.None);
    expect(sim.habits.kind[j]).toBe(Habit.None);
  });

  it('a sleeper can be taken from the front; somebody awake cannot', () => {
    const sim = mission('storm');
    const u = sim.units;
    const [me] = sim.mission!.group('team');
    const g = guards(sim).find((i) => u.kind[i] === UnitKind.Rifleman && u.layer[i] === 0 && u.order[i] === Order.Idle)!;
    u.heading[g] = 0;
    u.x[me] = u.px[me] = u.x[g];
    u.z[me] = u.pz[me] = u.z[g] + 0.7;
    u.elev[me] = u.elev[g];
    u.heading[me] = Math.PI;
    sim.habits.kind[g] = Habit.None;
    expect(sim.hands.victim(me)).toBe(-1);
    sim.habits.kind[g] = Habit.Doze;
    expect(sim.hands.victim(me)).toBe(g);
  });

  it('whoever has a gun or a lookout to man stays at it', () => {
    const sim = mission('blackout', 'easy');
    const strict = [...sim.awareness.posts].filter(([, p]) => p.strict).map(([i]) => i);
    expect(strict.length).toBeGreaterThan(0);
    run(sim, 150, () => {
      for (const i of strict) expect(sim.habits.kind[i]).toBe(Habit.None);
      return false;
    });
  });
});

describe('changing shifts', () => {
  it('a whistle sends them to each other’s posts, and they all arrive', () => {
    const sim = mission('turncoat');
    const { posts } = sim.awareness;
    const left = sim.habits.untilShift!;
    const before = new Map([...posts].map(([i, p]) => [i, `${p.x},${p.z}`]));
    const all = [...before.values()].sort();
    const events = run(sim, left + 1);
    expect(events.some((e) => e.type === 'shift' && e.owner === ENEMY)).toBe(true);
    const moved = [...posts].filter(([i, p]) => before.has(i) && before.get(i) !== `${p.x},${p.z}`).map(([i]) => i);
    expect(moved.length).toBeGreaterThanOrEqual(2);
    expect(moved.length % 2).toBe(0);
    // The same posts, other people.
    expect([...posts.values()].filter((p) => !p.beat).map((p) => `${p.x},${p.z}`).every((k) => all.includes(k))).toBe(true);
    const u = sim.units;
    run(sim, 45);
    for (const i of moved) expect(Math.hypot(u.x[i] - posts.get(i)!.x, u.z[i] - posts.get(i)!.z)).toBeLessThan(2);
    expect(sim.habits.untilShift!).toBeLessThan(SHIFT_SEC);
  });

  it('not while there is trouble', () => {
    const sim = mission('turncoat');
    const g = guards(sim)[0];
    const hold = (): boolean => {
      sim.awareness.level[g] = Alert.Wary;
      sim.awareness.until[g] = sim.tick + 400;
      return false;
    };
    expect(run(sim, 100, hold).some((e) => e.type === 'shift')).toBe(false);
  });

  it('with their duty roster you know when', () => {
    const orders = { men: [], missing: [], others: [], kit: [], edge: ['schedule' as const] };
    const { sim } = createMission('turncoat', 'hard', orders);
    run(sim, 2);
    expect(sim.mission!.status(sim).note!.text).toMatch(/change shifts in \d+ s/);
    run(sim, 80, () => sim.habits.shiftSince > 0);
    run(sim, 1);
    expect(sim.mission!.status(sim).note).toMatchObject({ good: true });
    const without = mission('turncoat', 'hard');
    expect(without.mission!.status(without).note).toBeNull();
  });

  it('a saved game goes on exactly as it would have', () => {
    const sim = mission('longshot');
    run(sim, 60);
    const again = loadSim(JSON.parse(JSON.stringify(saveSim(sim, 'mission', 1, 'normal', { mission: 'longshot' })))).sim;
    run(sim, 50);
    run(again, 50);
    expect([...again.habits.kind.slice(0, sim.units.count)]).toEqual([...sim.habits.kind.slice(0, sim.units.count)]);
    expect([...again.units.x.slice(0, sim.units.count)]).toEqual([...sim.units.x.slice(0, sim.units.count)]);
    expect(again.habits.shiftAt).toBe(sim.habits.shiftAt);
  });

  it('your own people do none of this', () => {
    const sim = mission('relief');
    run(sim, 60);
    for (let i = 0; i < sim.units.count; i++) if (sim.units.owner[i] === PLAYER) expect(sim.habits.kind[i]).toBe(Habit.None);
  });
});
