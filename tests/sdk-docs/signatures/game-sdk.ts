import type {
  GameAction,
  GameEffect,
  GameManifest,
  LiveEvent,
  RejectReason,
  SettingValues,
} from '@platform/event-contracts';
import type * as Sdk from '@platform/game-sdk';
import type { Equal, Expect, SameMembers } from './assert.ts';

type S = { count: number };

// #region game-module
interface GameModule<TState> {
  readonly manifest: GameManifest;
  /** Opt in to host-managed viewer saves. Requires a separate publicState projection. */
  readonly viewerProgress?: {
    /** Stable world slug within this creator and game. */
    readonly world: string;
    /** One small, versioned JSON value per participant, excluding personal data. */
    entries(state: Readonly<TState>): Iterable<readonly [actorId: string, data: unknown]>;
  };
  /** A new round's state. `previous` is the last round's state, to carry things over. */
  createInitialState(seed: number, previous?: Readonly<TState>): TState;
  /** Required for viewer-race. Does this round have a viewer entry or an accepted queued gift? */
  hasRaceEntry?(state: Readonly<TState>): boolean;
  /** May this action be applied to this state? Never throws for a player's mistake. */
  validateAction(ctx: GameContext<TState>, action: GameAction): ValidationResult;
  /** Apply an action that passed validation. Pure: return new objects, never mutate. */
  reduceAction(ctx: GameContext<TState>, action: GameAction): ReduceResult<TState>;
  /** Time-driven rules (round start/end, expiries). Called by the runtime about every 250 ms. */
  tick?(ctx: GameContext<TState>): ReduceResult<TState>;
  /** Scores for the scoreboard, by key (usually by team). */
  score(state: Readonly<TState>): Record<string, number>;
  /** Turn a LIVE event (chat, gift, website click…) into actions. Pure and stateless. */
  mapEvent?(event: LiveEvent): GameAction[];
  /** What clients see. Omitted: the whole state is public. */
  publicState?(state: Readonly<TState>): Record<string, unknown>;
  /** Action types accepted before the match starts (for example joining a team). */
  readonly lobbyActions?: readonly string[];
  /** Where the round is. The host starts the next round after the recap when it says `ended`. */
  round?(state: Readonly<TState>): RoundInfo;
}
// #endregion game-module
export type _GameModule = Expect<Equal<GameModule<S>, Sdk.GameModule<S>>>;

// #region round-info
interface RoundInfo {
  /** 1 for the first round of the match, then 2, 3… */
  index: number;
  phase: 'waiting' | 'active' | 'ended';
  /** A team id, an actor id, or 'draw'; `null` until the round ends. */
  winner: string | null;
  /** Engine time the round ends, for countdowns; `null` if the round has no deadline. */
  endsAt: number | null;
}
// #endregion round-info
export type _RoundInfo = Expect<Equal<RoundInfo, Sdk.RoundInfo>>;

// #region overlay-module
/** A stream overlay (`manifest.kind: 'overlay'`): no rounds, no lobby; it runs for the whole LIVE. */
type OverlayModule<TState> = Omit<GameModule<TState>, 'round' | 'lobbyActions'>;
/** Where an overlay always is: round 1, active, no winner, no end. */
declare const OVERLAY_ROUND: Readonly<RoundInfo>;
// #endregion overlay-module
export type _OverlayModule = Expect<Equal<OverlayModule<S>, Sdk.OverlayModule<S>>>;
export type _OVERLAY_ROUND = Expect<Equal<typeof OVERLAY_ROUND, typeof Sdk.OVERLAY_ROUND>>;

// #region configurable-game
interface ConfigurableGame<TState> {
  /** `manifest.settings` describes what a creator can change. */
  readonly manifest: GameManifest;
  /** Once per match, with every setting present and checked. Must not throw for any of them. */
  create(values: Readonly<SettingValues>): Readonly<GameModule<TState>>;
}
// #endregion configurable-game
export type _ConfigurableGame = Expect<Equal<ConfigurableGame<S>, Sdk.ConfigurableGame<S>>>;

// #region game-context
interface GameContext<TState> {
  readonly sessionId: string;
  readonly state: Readonly<TState>;
  /** Private input for this action's actor, if supported. Validate before first admission. */
  readonly viewerProgress?: unknown;
  /** Engine time in epoch ms: wall clock minus time spent paused. Use it, never `Date.now()`. */
  readonly now: number;
  /** The seed of this one step, derived from the round seed and the action id (or tick time). */
  readonly randomSeed: number;
  /** A generator seeded with `randomSeed`. Use it, never `Math.random()`. */
  readonly rng: Rng;
}
// #endregion game-context
export type _GameContext = Expect<Equal<GameContext<S>, Sdk.GameContext<S>>>;

// #region results
type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: RejectReason; readonly message?: string };

interface ReduceResult<TState> {
  readonly state: TState;
  /** Presentation only (animations, sounds, toasts). Never part of the state or the score. */
  readonly effects?: readonly GameEffect[];
}
// #endregion results
export type _ValidationResult = Expect<Equal<ValidationResult, Sdk.ValidationResult>>;
export type _ReduceResult = Expect<Equal<ReduceResult<S>, Sdk.ReduceResult<S>>>;

// #region define-game
declare function defineGame<TState>(module: GameModule<TState>): Readonly<GameModule<TState>>;
// #endregion define-game
export type _defineGame = Expect<Equal<typeof defineGame, typeof Sdk.defineGame>>;

// #region rng
interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [min, max], both inclusive. Throws a RangeError unless min <= max, integers. */
  int(min: number, max: number): number;
  /** One element of a non-empty array. Throws a RangeError on an empty one. */
  pick<T>(items: readonly T[]): T;
}

declare function createRng(seed: number): Rng;
declare function deriveSeed(sessionSeed: number, key: string): number;
// #endregion rng
export type _Rng = Expect<Equal<Rng, Sdk.Rng>>;
export type _createRng = Expect<Equal<typeof createRng, typeof Sdk.createRng>>;
export type _deriveSeed = Expect<Equal<typeof deriveSeed, typeof Sdk.deriveSeed>>;

// #region apply-action
interface ApplyActionInput<TState> {
  sessionId: string;
  state: TState;
  /** Engine time (epoch ms). */
  now: number;
  /** The round's seed; the per-action seed is derived from it and the action id. */
  sessionSeed: number;
  /** Untrusted until parsed here. */
  action: unknown;
  /** Host-supplied data for this action's actor. Never take this from the action itself. */
  viewerProgress?: unknown;
}

type ApplyActionOutcome<TState> =
  | { status: 'accepted'; state: TState; effects: readonly GameEffect[]; action: GameAction }
  | { status: 'rejected'; state: TState; reason: RejectReason; message?: string };

declare function applyAction<TState>(
  game: Readonly<GameModule<TState>>,
  input: ApplyActionInput<TState>,
): ApplyActionOutcome<TState>;

declare function createContext<TState>(
  sessionId: string,
  state: TState,
  now: number,
  sessionSeed: number,
  stepKey: string,
): GameContext<TState>;
// #endregion apply-action
export type _ApplyActionInput = Expect<Equal<ApplyActionInput<S>, Sdk.ApplyActionInput<S>>>;
export type _ApplyActionOutcome = Expect<Equal<ApplyActionOutcome<S>, Sdk.ApplyActionOutcome<S>>>;
export type _applyAction = Expect<Equal<typeof applyAction, typeof Sdk.applyAction>>;
export type _createContext = Expect<Equal<typeof createContext, typeof Sdk.createContext>>;

// #region host-steering
type SteerSample = readonly [number, number, number, number, number, number];
interface SteerBatch {
  seq: number;
  samples: readonly SteerSample[];
}
interface SteerInput {
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  buttons: number;
}
interface SteerStreamOptions {
  send(batch: SteerBatch): Promise<unknown>;
  intervalMs?: number;
  maxQueuedSamples?: number;
  now?: () => number;
}
declare class SteerStream {
  constructor(options: SteerStreamOptions);
  readonly lastSeq: number;
  readonly failing: number;
  sample(dtMs: number, input: SteerInput): void;
  flush(): void;
  pending(appliedSeq: number): SteerSample[];
  reset(appliedSeq?: number): void;
}
declare class FirstPersonInput {
  reset(yaw?: number, pitch?: number): void;
  key(code: string, down: boolean): boolean;
  look(dx: number, dy: number, radiansPerPixel?: number): void;
  read(): SteerInput;
}
// #endregion host-steering
export type _SteerSample = Expect<Equal<SteerSample, Sdk.SteerSample>>;
export type _SteerBatch = Expect<Equal<SteerBatch, Sdk.SteerBatch>>;
export type _SteerInput = Expect<Equal<SteerInput, Sdk.SteerInput>>;
export type _SteerStreamOptions = Expect<Equal<SteerStreamOptions, Sdk.SteerStreamOptions>>;
export type _SteerStream = Expect<SameMembers<SteerStream, Sdk.SteerStream>>;
export type _FirstPersonInput = Expect<SameMembers<FirstPersonInput, Sdk.FirstPersonInput>>;
