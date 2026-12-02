import type { GameManifest } from '@platform/event-contracts';
import { defineGame } from './define-game.ts';
import type { GameModule } from './types.ts';

/**
 * A deliberately trivial game used only to prove the SDK contract works end to end.
 * It is NOT the SDK's `hello-world` example game (that lives in `games/hello-world` later).
 */
export interface CounterState {
  count: number;
  lastRoll: number | null;
}

export const counterManifest: GameManifest = {
  schemaVersion: 1,
  gameId: 'counter-test',
  name: 'Counter (test fixture)',
  version: '0.0.1',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'Platform Team' },
  renderers: ['web'],
  supportedInputTypes: ['web.action'],
  capabilities: ['realtime-state'],
  entrypoint: './dist/server.js',
  clientBundle: './dist/client/',
  permissions: [],
};

export const counterModule: GameModule<CounterState> = {
  manifest: counterManifest,
  createInitialState: () => ({ count: 0, lastRoll: null }),

  validateAction(ctx, action) {
    if (action.type === 'counter.add') {
      const amount = action.params?.amount;
      if (!Number.isInteger(amount) || (amount as number) < 1 || (amount as number) > 10) {
        return { ok: false, reason: 'game_rejected', message: 'amount must be 1..10' };
      }
      return { ok: true };
    }
    if (action.type === 'counter.roll') {
      return ctx.state.count >= 100 ? { ok: false, reason: 'round_not_active' } : { ok: true };
    }
    return { ok: false, reason: 'unknown_action' };
  },

  reduceAction(ctx, action) {
    if (action.type === 'counter.add') {
      const amount = action.params?.amount as number;
      return {
        state: { ...ctx.state, count: ctx.state.count + amount },
        effects: [{ type: 'counter.bumped', actorId: action.actorId }],
      };
    }
    // counter.roll
    const roll = ctx.rng.int(1, 6);
    return { state: { count: ctx.state.count + roll, lastRoll: roll } };
  },

  score: (state) => ({ count: state.count }),
};

export const counterGame = defineGame(counterModule);
