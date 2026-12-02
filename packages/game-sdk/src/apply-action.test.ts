import { describe, expect, it } from 'vitest';
import { applyAction } from './apply-action.ts';
import { type CounterState, counterGame } from './test-game.ts';

const SESSION = 'session-demo';
const initial = (): CounterState => counterGame.createInitialState(1);

const add = (actionId: string, amount: unknown) => ({
  schemaVersion: 1,
  actionId,
  sessionId: SESSION,
  actorId: 'user-1',
  type: 'counter.add',
  params: { amount },
});

const run = (action: unknown, state: CounterState = initial(), sessionSeed = 1234) =>
  applyAction(counterGame, { sessionId: SESSION, state, now: 1_000, sessionSeed, action });

describe('applyAction', () => {
  it('accepts a valid action, reduces state and returns effects', () => {
    const outcome = run(add('a1', 3));
    expect(outcome.status).toBe('accepted');
    if (outcome.status !== 'accepted') return;
    expect(outcome.state.count).toBe(3);
    expect(outcome.effects).toEqual([{ type: 'counter.bumped', actorId: 'user-1' }]);
  });

  it('never mutates the input state', () => {
    const state = Object.freeze(initial());
    const outcome = run(add('a1', 5), state);
    expect(outcome.status).toBe('accepted');
    expect(state.count).toBe(0);
  });

  it('rejects malformed input before it reaches the game', () => {
    const outcome = run({ type: 'counter.add' });
    expect(outcome).toMatchObject({ status: 'rejected', reason: 'invalid_schema' });
  });

  it('rejects an action addressed to another session', () => {
    const outcome = run({ ...add('a1', 3), sessionId: 'someone-elses' });
    expect(outcome).toMatchObject({ status: 'rejected', reason: 'wrong_session' });
  });

  it('surfaces the game reason code and message, and leaves state unchanged', () => {
    const state = initial();
    const outcome = run(add('a1', 99), state);
    expect(outcome).toMatchObject({
      status: 'rejected',
      reason: 'game_rejected',
      message: 'amount must be 1..10',
    });
    expect(outcome.state).toBe(state);
  });

  it('rejects an action type the game does not know', () => {
    const outcome = run({ ...add('a1', 1), type: 'counter.explode' });
    expect(outcome).toMatchObject({ status: 'rejected', reason: 'unknown_action' });
  });

  it('is deterministic: same state, action, time and seed give the same result', () => {
    const roll = { ...add('roll-1', 0), type: 'counter.roll', params: undefined };
    const a = run(roll);
    const b = run(roll);
    expect(a).toEqual(b);
  });

  it('derives randomness from the action id, not from call order', () => {
    const roll = (actionId: string) => ({
      ...add(actionId, 0),
      type: 'counter.roll',
      params: undefined,
    });
    const first = run(roll('roll-A'));
    run(roll('roll-B')); // an unrelated action in between must not change the next result
    const again = run(roll('roll-A'));
    expect(again).toEqual(first);

    const rolls = new Set<number | null>();
    for (let i = 0; i < 200; i++) {
      const outcome = run(roll(`roll-${i}`));
      if (outcome.status === 'accepted') rolls.add(outcome.state.lastRoll);
    }
    expect([...rolls].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('lets the game refuse by state (round over)', () => {
    const outcome = run(
      { ...add('r1', 0), type: 'counter.roll', params: undefined },
      { count: 100, lastRoll: null },
    );
    expect(outcome).toMatchObject({ status: 'rejected', reason: 'round_not_active' });
  });

  it('does not swallow exceptions thrown by a buggy game', () => {
    const buggy = {
      ...counterGame,
      reduceAction: () => {
        throw new Error('boom');
      },
    };
    expect(() =>
      applyAction(buggy, {
        sessionId: SESSION,
        state: initial(),
        now: 0,
        sessionSeed: 1,
        action: add('a1', 1),
      }),
    ).toThrow('boom');
  });
});
