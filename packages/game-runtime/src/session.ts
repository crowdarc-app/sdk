import {
  type ActionResult,
  diffState,
  GameActionSchema,
  type GameEffect,
  type ServerMessage,
  type SessionStatus,
} from '@platform/event-contracts';
import { applyAction, createContext, deriveSeed, type GameModule } from '@platform/game-sdk';

/**
 * The authoritative session (plan §6.1, §6.4–6.5, ENG-001). One instance owns one game's state and
 * is its single writer: every change goes through `submit`, `tick` or a lifecycle call, in order.
 *
 * It knows nothing about TikTok, sockets or HTTP. It turns actions into state, versioned deltas
 * (computed on the game's public projection) and effects, and hands those to listeners.
 */
export interface SessionOptions<TState> {
  sessionId: string;
  game: Readonly<GameModule<TState>>;
  seed: number;
  /** Wall clock in epoch ms. Injected so tests, replays and simulations are deterministic. */
  clock: () => number;
  /** How many accepted action ids to remember for duplicate detection (default 50,000). */
  dedupeCapacity?: number;
  /** Synchronous lookup of private progress for an opted-in game and authenticated actor. */
  viewerProgress?: (actorId: string) => unknown;
  /** Add presentation data (e.g. actor profiles) to effects before they are broadcast. */
  decorateEffect?: (effect: GameEffect) => GameEffect;
}

export type SessionListener = (message: ServerMessage) => void;

export type Transition = { ok: true } | { ok: false; error: string };

/** Everything needed to bring a session back after a restart (plan §13.3). */
export interface SessionRecord<TState> {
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

/** Insertion-ordered set with a size cap: remembers the most recent ids. */
class RecentIds {
  private readonly ids = new Set<string>();
  private readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }
  has(id: string) {
    return this.ids.has(id);
  }
  add(id: string) {
    this.ids.add(id);
    if (this.ids.size > this.capacity) {
      const oldest = this.ids.values().next().value as string;
      this.ids.delete(oldest);
    }
  }
}

const ALLOWED: Record<SessionStatus, readonly SessionStatus[]> = {
  lobby: ['running', 'ended', 'interrupted'],
  running: ['paused', 'ended', 'interrupted'],
  paused: ['running', 'ended', 'interrupted'],
  ended: [],
  interrupted: [],
};

export class GameSession<TState> {
  readonly sessionId: string;
  private readonly game: Readonly<GameModule<TState>>;
  private readonly baseSeed: number;
  private readonly clock: () => number;
  private readonly decorate: (effect: GameEffect) => GameEffect;
  private readonly recent: RecentIds;
  private readonly progress: SessionOptions<TState>['viewerProgress'];
  private readonly listeners = new Set<SessionListener>();

  private _status: SessionStatus = 'lobby';
  private _version = 0;
  private _state: TState;
  private view: Record<string, unknown>;
  private scores: Record<string, number>;
  private rounds = 1;
  private roundSeed: number;
  /** Engine time = wall time minus time spent paused (and minus a restore offset). */
  private offset = 0;
  private pausedAt: number | null = null;

  constructor(options: SessionOptions<TState>) {
    this.sessionId = options.sessionId;
    this.game = options.game;
    this.progress = options.game.viewerProgress ? options.viewerProgress : undefined;
    this.baseSeed = options.seed >>> 0;
    this.clock = options.clock;
    this.decorate = options.decorateEffect ?? ((e) => e);
    this.recent = new RecentIds(options.dedupeCapacity ?? 50_000);
    this.roundSeed = deriveSeed(this.baseSeed, 'round:1');
    this._state = this.game.createInitialState(this.roundSeed);
    this.view = this.project(this._state);
    this.scores = this.game.score(this._state);
  }

  get status(): SessionStatus {
    return this._status;
  }
  get version(): number {
    return this._version;
  }
  get state(): Readonly<TState> {
    return this._state;
  }
  /** The public projection clients see (what deltas are computed on). */
  get publicState(): Readonly<Record<string, unknown>> {
    return this.view;
  }

  /** Engine time in ms: frozen while paused, so a pause never eats into a round. */
  now(): number {
    const wall = this.clock();
    return (this.pausedAt ?? wall) - this.offset;
  }

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(message: ServerMessage) {
    for (const listener of this.listeners) listener(message);
  }

  private serverTime() {
    return new Date(this.clock()).toISOString();
  }

  private project(state: TState): Record<string, unknown> {
    const view = this.game.publicState ? this.game.publicState(state) : state;
    if (typeof view !== 'object' || view === null || Array.isArray(view)) {
      throw new TypeError(`${this.game.manifest.gameId}: public state must be an object`);
    }
    return view as Record<string, unknown>;
  }

  snapshot(): Extract<ServerMessage, { type: 'session.snapshot' }> {
    return {
      type: 'session.snapshot',
      schemaVersion: 1,
      sessionId: this.sessionId,
      version: this._version,
      serverTime: this.serverTime(),
      engineTime: this.now(),
      status: this._status,
      state: this.view,
    };
  }

  // ---- lifecycle ------------------------------------------------------------------------------

  private transition(to: SessionStatus): Transition {
    if (!ALLOWED[this._status].includes(to)) {
      return { ok: false, error: `cannot go from ${this._status} to ${to}` };
    }
    const wall = this.clock();
    if (to === 'paused') this.pausedAt = wall;
    if (this._status === 'paused' && to !== 'paused' && this.pausedAt !== null) {
      this.offset += wall - this.pausedAt;
      this.pausedAt = null;
    }
    this._status = to;
    this.emit({
      type: 'session.status',
      schemaVersion: 1,
      sessionId: this.sessionId,
      status: to,
      serverTime: this.serverTime(),
      engineTime: this.now(),
    });
    return { ok: true };
  }

  start(): Transition {
    const t = this.transition('running');
    if (t.ok) this.tick();
    return t;
  }
  pause(): Transition {
    return this.transition('paused');
  }
  resume(): Transition {
    const t = this.transition('running');
    if (t.ok) this.tick();
    return t;
  }
  end(): Transition {
    return this.transition('ended');
  }
  /** Marks a session that could not be restored or continued (plan §13.3). Terminal. */
  interrupt(): Transition {
    return this.transition('interrupted');
  }

  /** Replace the state with a fresh round. Clients get a full snapshot. */
  nextRound(): Transition {
    if (this._status !== 'running' && this._status !== 'paused') {
      return { ok: false, error: `cannot start a round while ${this._status}` };
    }
    // The game is asked first: if it throws (a sandboxed game that failed), nothing has changed.
    const rounds = this.rounds + 1;
    const roundSeed = deriveSeed(this.baseSeed, `round:${rounds}`);
    const state = this.game.createInitialState(roundSeed, this._state);
    this.rounds = rounds;
    this.roundSeed = roundSeed;
    this._state = state;
    this.view = this.project(this._state);
    this._version += 1;
    this.emit(this.snapshot());
    this.emitScores();
    if (this._status === 'running') this.tick();
    return { ok: true };
  }

  // ---- actions and time -----------------------------------------------------------------------

  /** Validate and apply one action. Idempotent per `actionId`: a retry is reported as a duplicate. */
  submit(action: unknown): ActionResult {
    const parsed = GameActionSchema.safeParse(action);
    const rawId = (action as { actionId?: unknown } | null)?.actionId;
    const actionId = parsed.success
      ? parsed.data.actionId
      : typeof rawId === 'string' && rawId.length > 0
        ? rawId.slice(0, 128)
        : 'invalid';
    if (!parsed.success) return { status: 'rejected', actionId, reason: 'invalid_schema' };
    if (parsed.data.sessionId !== this.sessionId)
      return { status: 'rejected', actionId, reason: 'wrong_session' };
    const early = this._status === 'lobby' && !!this.game.lobbyActions?.includes(parsed.data.type);
    if (this._status !== 'running' && !early)
      return { status: 'rejected', actionId, reason: 'round_not_active' };
    if (this.recent.has(actionId)) return { status: 'rejected', actionId, reason: 'duplicate' };

    const outcome = applyAction(this.game, {
      sessionId: this.sessionId,
      state: this._state,
      now: this.now(),
      sessionSeed: this.roundSeed,
      action: parsed.data,
      viewerProgress: this.progress?.(parsed.data.actorId),
    });
    if (outcome.status === 'rejected') {
      return {
        status: 'rejected',
        actionId,
        reason: outcome.reason,
        ...(outcome.message !== undefined && { message: outcome.message }),
      };
    }
    this.recent.add(actionId);
    this.commit(outcome.state, outcome.effects);
    return { status: 'accepted', actionId, version: this._version };
  }

  /** Advance time-driven rules (round timer, expiries). Call at a steady cadence while running. */
  tick(): void {
    if (this._status !== 'running' || !this.game.tick) return;
    const now = this.now();
    const result = this.game.tick(
      createContext(this.sessionId, this._state, now, this.roundSeed, `tick:${now}`),
    );
    this.commit(result.state, result.effects ?? []);
  }

  /**
   * Version semantics: the version increases exactly when the PUBLIC state changes, and every
   * `state.delta` carries `previousVersion`, so a client can always tell if it missed one.
   * Internal-only changes (cooldowns, budgets) do not bump it; effects carry the current version.
   */
  private commit(next: TState, effects: readonly GameEffect[]) {
    if (next !== this._state) {
      const nextView = this.project(next);
      this._state = next;
      const changes = diffState(this.view, nextView);
      if (changes.length > 0) {
        const previousVersion = this._version;
        this._version += 1;
        this.view = nextView;
        this.emit({
          type: 'state.delta',
          schemaVersion: 1,
          sessionId: this.sessionId,
          version: this._version,
          previousVersion,
          changes,
          serverTime: this.serverTime(),
          engineTime: this.now(),
        });
        this.emitScores();
      }
    }
    if (effects.length > 0) {
      this.emit({
        type: 'game.effect',
        schemaVersion: 1,
        sessionId: this.sessionId,
        version: this._version,
        serverTime: this.serverTime(),
        engineTime: this.now(),
        effects: effects.map(this.decorate),
      });
    }
  }

  private emitScores() {
    const scores = this.game.score(this._state);
    const keys = new Set([...Object.keys(scores), ...Object.keys(this.scores)]);
    if ([...keys].every((k) => scores[k] === this.scores[k])) return;
    this.scores = scores;
    this.emit({
      type: 'scoreboard.updated',
      schemaVersion: 1,
      sessionId: this.sessionId,
      version: this._version,
      serverTime: this.serverTime(),
      engineTime: this.now(),
      scores,
    });
  }

  // ---- persistence ----------------------------------------------------------------------------

  toRecord(): SessionRecord<TState> {
    return {
      sessionId: this.sessionId,
      gameId: this.game.manifest.gameId,
      gameVersion: this.game.manifest.version,
      seed: this.baseSeed,
      rounds: this.rounds,
      status: this._status,
      version: this._version,
      state: this._state,
      engineNow: this.now(),
    };
  }

  /**
   * Bring a saved session back. A record from a different game or game version is not trusted:
   * the session comes back `interrupted` (with the saved state visible) instead of resuming.
   * A running session comes back paused, so a host decides when play continues.
   */
  static restore<TState>(
    record: SessionRecord<TState>,
    options: Omit<SessionOptions<TState>, 'sessionId' | 'seed'>,
  ): GameSession<TState> {
    const session = new GameSession<TState>({
      ...options,
      sessionId: record.sessionId,
      seed: record.seed,
    });
    session.rounds = record.rounds;
    session.roundSeed = deriveSeed(session.baseSeed, `round:${record.rounds}`);
    session._state = record.state;
    session.view = session.project(record.state);
    session.scores = session.game.score(record.state);
    session._version = record.version;
    // Make engine time continue from where it was saved.
    session.offset = options.clock() - record.engineNow;
    const sameGame =
      record.gameId === options.game.manifest.gameId &&
      record.gameVersion === options.game.manifest.version;
    if (!sameGame || record.status === 'ended' || record.status === 'interrupted') {
      session._status = sameGame ? record.status : 'interrupted';
      return session;
    }
    session._status = record.status === 'lobby' ? 'lobby' : 'paused';
    if (session._status === 'paused') session.pausedAt = options.clock();
    return session;
  }
}
