import {
  type GameAction,
  GameActionSchema,
  type GameEffect,
  type RejectReason,
} from '@platform/event-contracts';
import { createRng, deriveSeed } from './rng.ts';
import type { GameContext, GameModule } from './types.ts';

export interface ApplyActionInput<TState> {
  sessionId: string;
  state: TState;
  /** Controlled engine time (epoch ms). */
  now: number;
  /** Seed of the whole session (round); the per-action seed is derived from it. */
  sessionSeed: number;
  /** Untrusted until parsed here. */
  action: unknown;
  /** Host-supplied data for this action's actor. Never take this from the action itself. */
  viewerProgress?: unknown;
}

export type ApplyActionOutcome<TState> =
  | { status: 'accepted'; state: TState; effects: readonly GameEffect[]; action: GameAction }
  | { status: 'rejected'; state: TState; reason: RejectReason; message?: string };

/** Build the per-step context with the deterministic, action-derived RNG. */
export function createContext<TState>(
  sessionId: string,
  state: TState,
  now: number,
  sessionSeed: number,
  stepKey: string,
): GameContext<TState> {
  const randomSeed = deriveSeed(sessionSeed, stepKey);
  return { sessionId, state, now, randomSeed, rng: createRng(randomSeed) };
}

/**
 * Parse -> validate -> reduce, in that order, and never mutate the input state.
 *
 * A rejection returns the state unchanged. An exception thrown by a game module is a bug in the
 * game, not a player error, so it is deliberately NOT swallowed: the runtime decides how to react
 * (log, mark the session interrupted, trip the kill switch).
 */
export function applyAction<TState>(
  game: Readonly<GameModule<TState>>,
  input: ApplyActionInput<TState>,
): ApplyActionOutcome<TState> {
  const parsed = GameActionSchema.safeParse(input.action);
  if (!parsed.success) {
    return {
      status: 'rejected',
      state: input.state,
      reason: 'invalid_schema',
      message: parsed.error.issues[0]?.message,
    };
  }
  const action = parsed.data;

  if (action.sessionId !== input.sessionId) {
    return { status: 'rejected', state: input.state, reason: 'wrong_session' };
  }

  const step = createContext(
    input.sessionId,
    input.state,
    input.now,
    input.sessionSeed,
    action.actionId,
  );

  const ctx =
    game.viewerProgress && input.viewerProgress !== undefined
      ? { ...step, viewerProgress: input.viewerProgress }
      : step;
  const verdict = game.validateAction(ctx, action);
  if (!verdict.ok) {
    return {
      status: 'rejected',
      state: input.state,
      reason: verdict.reason,
      ...(verdict.message !== undefined && { message: verdict.message }),
    };
  }

  const { state, effects = [] } = game.reduceAction(ctx, action);
  return { status: 'accepted', state, effects, action };
}
