import type {
  ActionResult,
  GameEffect,
  ServerMessage,
  SessionStatus,
} from '@platform/event-contracts';
import type * as Runtime from '@platform/game-runtime';
import type { GameModule } from '@platform/game-sdk';
import type { Equal, Expect, SameMembers } from './assert.ts';

type S = { count: number };

// #region session-options
interface SessionOptions<TState> {
  sessionId: string;
  game: Readonly<GameModule<TState>>;
  /** The session seed. Each round's seed is derived from it (`round:1`, `round:2`, …). */
  seed: number;
  /** Wall clock in epoch ms. Inject a fake one in tests and simulations. */
  clock: () => number;
  /** How many accepted action ids to remember for duplicate detection (default 50,000). */
  dedupeCapacity?: number;
  /** Synchronous lookup of private progress for an opted-in game and authenticated actor. */
  viewerProgress?: (actorId: string) => unknown;
  /** Add presentation data (actor profiles) to effects before they are broadcast. */
  decorateEffect?: (effect: GameEffect) => GameEffect;
}

type SessionListener = (message: ServerMessage) => void;

type Transition = { ok: true } | { ok: false; error: string };

/** Everything needed to bring a session back after a restart. Plain JSON. */
interface SessionRecord<TState> {
  sessionId: string;
  gameId: string;
  gameVersion: string;
  seed: number;
  rounds: number;
  status: SessionStatus;
  version: number;
  state: TState;
  /** Engine time at save, so the round clock resumes where it stopped. */
  engineNow: number;
}
// #endregion session-options
export type _SessionOptions = Expect<Equal<SessionOptions<S>, Runtime.SessionOptions<S>>>;
export type _SessionListener = Expect<Equal<SessionListener, Runtime.SessionListener>>;
export type _Transition = Expect<Equal<Transition, Runtime.Transition>>;
export type _SessionRecord = Expect<Equal<SessionRecord<S>, Runtime.SessionRecord<S>>>;

// #region game-session
declare class GameSession<TState> {
  constructor(options: SessionOptions<TState>);
  readonly sessionId: string;
  /** `lobby` -> `running` <-> `paused` -> `ended`; `interrupted` when it could not be restored. */
  get status(): SessionStatus;
  /** Increases exactly when the public state changes. */
  get version(): number;
  /** The full, private state. Server side only. */
  get state(): Readonly<TState>;
  /** What clients see: `game.publicState(state)`, or the state itself. */
  get publicState(): Readonly<Record<string, unknown>>;
  /** Engine time in ms: frozen while paused. */
  now(): number;
  /** Every message for clients, in order. Returns the unsubscribe function. */
  subscribe(listener: SessionListener): () => void;
  /** A full `session.snapshot` message for a client that connects now. */
  snapshot(): Extract<ServerMessage, { type: 'session.snapshot' }>;

  start(): Transition;
  pause(): Transition;
  resume(): Transition;
  end(): Transition;
  interrupt(): Transition;
  /** A fresh round: `createInitialState(roundSeed, previousState)`, sent as a snapshot. */
  nextRound(): Transition;

  /** Validate and apply one action (at most once per `actionId`). */
  submit(action: unknown): ActionResult;
  /** Run the game's `tick` at the current engine time, if the session is running. */
  tick(): void;

  toRecord(): SessionRecord<TState>;
  /** Same game and version: back `paused` (or `lobby`); anything else: `interrupted`. */
  static restore<TState>(
    record: SessionRecord<TState>,
    options: Omit<SessionOptions<TState>, 'sessionId' | 'seed'>,
  ): GameSession<TState>;
}
// #endregion game-session
export type _GameSession = Expect<SameMembers<GameSession<S>, Runtime.GameSession<S>>>;
export type _GameSessionNew = Expect<
  Equal<
    ConstructorParameters<typeof GameSession<S>>,
    ConstructorParameters<typeof Runtime.GameSession<S>>
  >
>;
// The return types are two different classes (one declared here), so compare what they expose.
export type _GameSessionRestore = Expect<
  Equal<
    Parameters<typeof GameSession.restore<S>>,
    Parameters<typeof Runtime.GameSession.restore<S>>
  >
>;
export type _GameSessionRestored = Expect<
  SameMembers<
    ReturnType<typeof GameSession.restore<S>>,
    ReturnType<typeof Runtime.GameSession.restore<S>>
  >
>;
