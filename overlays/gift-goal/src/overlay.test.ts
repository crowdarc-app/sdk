import {
  type GameAction,
  type GiftRule,
  type LiveEvent,
  settingDefaults,
  validateSettings,
} from '@platform/event-contracts';
import { applyAction, defineGame, type GameModule } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { giftGoal } from './configurable.ts';
import { MANIFEST } from './manifest.ts';
import {
  EFFECTS,
  type GiftGoalPublicState,
  type GiftGoalState,
  giftActionOf,
  pointsOf,
} from './overlay.ts';
import { configFromSettings, SETTINGS } from './settings.ts';

const T0 = Date.UTC(2026, 10, 19, 18);
let seq = 0;

const gift = (
  coins: number,
  name = 'Rose',
  who = 'ana',
  repeat = 1,
  giftId = name.toLowerCase(),
): LiveEvent => ({
  schemaVersion: 1,
  eventId: `e${++seq}`,
  sessionId: 's',
  provider: 'tiktok',
  type: 'gift',
  actorId: `tiktok:${who}`,
  receivedAt: new Date(T0).toISOString(),
  payload: { giftId, giftName: name, coinValue: coins, repeatCount: repeat, streakEnd: true },
});

function match(values: Record<string, unknown> = {}) {
  const checked = validateSettings(SETTINGS, values);
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  const game = giftGoal.create(checked.values) as GameModule<GiftGoalState>;
  let state = game.createInitialState(1);
  const effects: string[] = [];
  const send = (event: LiveEvent) => {
    for (const action of game.mapEvent?.(event) ?? []) {
      const r = applyAction(game, { state, action, sessionId: 's', now: T0, sessionSeed: 1 });
      if (r.status === 'accepted') {
        state = r.state;
        effects.push(...r.effects.map((e) => `${e.type}:${e.amount ?? ''}`));
      }
    }
  };
  const view = () => game.publicState?.(state) as unknown as GiftGoalPublicState;
  return { game, send, view, effects, state: () => state };
}

describe('Gift Goal', () => {
  it('is a valid overlay with a valid settings form', () => {
    expect(() => defineGame(giftGoal.create(settingDefaults(SETTINGS)))).not.toThrow();
    expect(MANIFEST.kind).toBe('overlay');
  });

  it('counts coins by default and celebrates each goal, carrying the rest into the next', () => {
    const m = match({ goal1Target: 100, goal2Target: 200 });
    expect(m.view().goal).toEqual({ number: 1, target: 100, count: 0, reward: '20 push-ups' });
    m.send(gift(1, 'Rose', 'ana', 30));
    expect(m.view().goal.count).toBe(30);
    m.send(gift(99, 'Big'));
    expect(m.view()).toMatchObject({
      goal: { number: 2, target: 200, count: 29, reward: '50 squats' },
      reached: 1,
      total: 129,
      next: { reward: '20 push-ups' },
    });
    expect(m.effects).toEqual([
      `${EFFECTS.counted}:30`,
      `${EFFECTS.counted}:99`,
      `${EFFECTS.reached}:100`,
    ]);
    // 29 + 500: goal 2 (200), goal 1 again (100), goal 2 again (200), 29 into goal 1.
    m.send(gift(500, 'Huge'));
    expect(m.view().goal).toMatchObject({ number: 1, count: 29 });
    expect(m.view().reached).toBe(4);
  });

  it('stays full after the last goal when asked to', () => {
    const m = match({ goals: '1', goal1Target: 50, afterLast: 'stay' });
    m.send(gift(60, 'Big'));
    expect(m.view()).toMatchObject({ done: true, goal: { count: 50, target: 50 }, next: null });
    m.send(gift(10, 'More'));
    expect(m.view()).toMatchObject({ done: true, goal: { count: 50 }, total: 70, reached: 1 });
    expect(m.effects.filter((e) => e.startsWith(EFFECTS.reached))).toHaveLength(1);
  });

  it('follows the gift rules: one gift counted per unit, the rest only thanked', () => {
    const rules: GiftRule[] = [
      { when: { gift: 'rose', name: 'Rose', coins: 1 }, do: 'points', amount: 1 },
      { when: { coinsFrom: 1 }, do: 'thanks' },
    ];
    const m = match({ goal1Target: 500, giftRules: rules, unit: 'Roses' });
    m.send(gift(1, 'Rose', 'ana', 12));
    m.send(gift(100, 'Lion', 'bo', 1, 'lion'));
    expect(m.view()).toMatchObject({ unit: 'Roses', goal: { count: 12 }, total: 12 });
    expect(m.effects).toEqual([`${EFFECTS.counted}:12`, `${EFFECTS.thanked}:`]);
  });

  it('keeps every gift bounded and refuses forged actions', () => {
    expect(pointsOf('coins', 10, 10_000_000, 99_999)).toBe(10_000_000);
    expect(pointsOf('nope', 5, 10, 1)).toBe(0);
    const m = match({ goal1Target: 1 });
    // One huge gift completes at most ten goals; nothing rolls on forever.
    m.send(gift(10_000_000, 'Universe', 'cy', 99_999));
    expect(m.view().reached).toBe(10);
    const forged: GameAction = {
      schemaVersion: 1,
      actionId: 'x',
      sessionId: 's',
      actorId: 'tiktok:x',
      type: 'gift-goal.gift',
      params: { do: 'coins', amount: 1e9, coins: 1, units: 1 },
    };
    expect(m.game.validateAction({ state: m.state() } as never, forged)).toMatchObject({
      ok: false,
    });
  });

  it('reads gift rules in one place', () => {
    const config = configFromSettings(settingDefaults(SETTINGS));
    expect(giftActionOf({ giftId: 'rose', giftName: 'Rose', coinValue: 1 }, config)).toMatchObject({
      action: 'coins',
      amount: 1,
    });
    expect(giftActionOf({ giftId: 'z', giftName: 'Z', coinValue: 0 }, { rules: [] })).toMatchObject(
      {
        action: 'thanks',
      },
    );
  });

  it('ignores everything but finished gifts', () => {
    const m = match();
    const streak = gift(1);
    m.send({ ...streak, payload: { ...streak.payload, streakEnd: false } });
    m.send({ ...gift(1), type: 'like', payload: { count: 5 } });
    expect(m.view().total).toBe(0);
  });
});
