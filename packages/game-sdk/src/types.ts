import type {
  GameAction,
  GameEffect,
  GameManifest,
  LiveEvent,
  RejectReason,
  SettingValues,
} from '@platform/event-contracts';
import type { Rng } from './rng.ts';

/** Everything a game module may look at. Nothing here is a source of non-determinism. */
export interface GameContext<TState> {
  readonly sessionId: string;
  readonly state: Readonly<TState>;
  /** Private input for this action's actor, if supported. Validate before first admission. */
  readonly viewerProgress?: unknown;
  /** Controlled engine time in epoch ms. Never read the real clock inside a game. */
  readonly now: number;
  /** Seed for this single step (derived from the session seed and the action id). */
  readonly randomSeed: number;
  /** Seeded generator for this single step. */
  readonly rng: Rng;
}

export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: RejectReason; readonly message?: string };

/**
 * Where a round is (SDK proposal P4, ADR-020): what the host needs to run rounds (wait for the
 * recap, start the next one), log them and summarise a match, whatever the game's state looks like.
 */
export interface RoundInfo {
  /** 1 for the first round of the match, then 2, 3… */
  index: number;
  phase: 'waiting' | 'active' | 'ended';
  /** A team id, an actor id, or 'draw'; `null` until the round ends. */
  winner: string | null;
  /** Engine time the round ends, for the countdown every renderer shows; `null` if open-ended. */
  endsAt: number | null;
}

/**
 * Where an overlay is, always (ADR-035): an overlay has no rounds, so the platform treats its whole
 * LIVE as one round that is open from the start. An overlay module has no `round()`; the host,
 * the summary and the checker use this instead.
 */
export const OVERLAY_ROUND: Readonly<RoundInfo> = Object.freeze({
  index: 1,
  phase: 'active',
  winner: null,
  endsAt: null,
});

export interface ReduceResult<TState> {
  readonly state: TState;
  /** Transient presentation outcomes. Never affect score or state. */
  readonly effects?: readonly GameEffect[];
}

/**
 * The contract between a game and the platform runtime (plan §7.2, refined).
 *
 * Differences from the sketch in the plan, on purpose:
 * - `validateAction` returns a result with a stable reason code instead of throwing, because every
 *   rejection must be auditable (plan §13.1 "reason code").
 * - `reduceAction` returns `{ state, effects }`, because `GameEffect` is defined as separate from
 *   state (plan §7.3) and needs a way out of the reducer.
 * - `tick` lets the runtime advance time-based rules (round end, shield expiry) deterministically.
 *
 * Both `reduceAction` and `tick` must be pure: same inputs, same outputs; no I/O, no clock, no
 * `Math.random()`, and no mutation of `ctx.state`.
 */
export interface GameModule<TState> {
  readonly manifest: GameManifest;
  /** Opt in to host-managed viewer saves. Requires a separate publicState projection. */
  readonly viewerProgress?: {
    /** Stable world slug within this creator and game. */
    readonly world: string;
    /** One small, versioned JSON value per participant, excluding personal data. */
    entries(state: Readonly<TState>): Iterable<readonly [actorId: string, data: unknown]>;
  };
  /** `previous` is the last round's state when a new round starts, so a game can carry things over. */
  createInitialState(seed: number, previous?: Readonly<TState>): TState;
  /** Required by viewer-race. Include only real entrants or accepted, queued race gifts. */
  hasRaceEntry?(state: Readonly<TState>): boolean;
  validateAction(ctx: GameContext<TState>, action: GameAction): ValidationResult;
  reduceAction(ctx: GameContext<TState>, action: GameAction): ReduceResult<TState>;
  /** Time-driven transitions. Called by the runtime at a controlled cadence. */
  tick?(ctx: GameContext<TState>): ReduceResult<TState>;
  score(state: Readonly<TState>): Record<string, number>;
  /**
   * Turn a normalised provider event into game actions (comment parsing, gift mapping). Pure and
   * stateless: the reducer decides validity against state. Return `[]` to ignore the event.
   */
  mapEvent?(event: LiveEvent): GameAction[];
  /**
   * The part of the state clients may see. Deltas are computed on this projection, so private
   * bookkeeping (cooldowns, budgets) never leaves the server and never costs bandwidth.
   */
  publicState?(state: Readonly<TState>): Record<string, unknown>;
  /**
   * Action types a player may submit while the match is still in the lobby (before the creator
   * starts it), for example joining a team, so viewers who arrive early can get ready. Everything
   * else waits for `running`. Omitted: nothing is accepted in the lobby.
   */
  readonly lobbyActions?: readonly string[];
  /**
   * Where the round is (P4). The host ends a round's recap and starts the next one when this says
   * `ended`. Omitted: the match is one endless round.
   */
  round?(state: Readonly<TState>): RoundInfo;
}

/**
 * A stream overlay (`manifest.kind: 'overlay'`, ADR-035): a game module without rounds or a lobby.
 * It runs for the whole LIVE, takes LIVE events through `mapEvent` (gifts, likes, follows, chat),
 * keeps its counters in its state and shows them through `publicState`. `defineGame` refuses an
 * overlay with `round` or `lobbyActions`.
 */
export type OverlayModule<TState> = Omit<GameModule<TState>, 'round' | 'lobbyActions'>;

/**
 * A game with settings a creator can change (SDK proposal P12, ADR-020). `manifest.settings`
 * describes them; the platform checks a creator's values against it (`validateSettings` in
 * `@platform/event-contracts`) and calls `create` with every setting filled in, once per match.
 * `create` must not throw for any value the description allows.
 */
export interface ConfigurableGame<TState> {
  readonly manifest: GameManifest;
  create(values: Readonly<SettingValues>): Readonly<GameModule<TState>>;
}
