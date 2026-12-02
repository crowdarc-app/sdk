/**
 * Sketches for docs/sdk/proposals.md. NOTHING here exists in the SDK: these are declarations
 * only, compiled against today's real types so that a proposal at least fits the API it extends.
 */
import type {
  ActionResult,
  GameAction,
  GameEffect,
  LiveEvent,
  LiveEventType,
  TeamId,
} from '@platform/event-contracts';
import type { GatewayStats } from '@platform/event-gateway';
import type { SessionListener } from '@platform/game-runtime';
import type {
  GameContext,
  GameModule,
  ReduceResult,
  Rng,
  ValidationResult,
} from '@platform/game-sdk';
import type { AudienceOptions, SimViewer } from '@platform/simulator';

// #region p1-run-match
/** In @platform/simulator: one headless match, the loop every game writes today. */
interface MatchOptions<TState> {
  game: Readonly<GameModule<TState>>;
  seed: number;
  audience: Omit<AudienceOptions, 'seed' | 'sessionId'>;
  /** Engine tick (default 250 ms, the server's). */
  tickMs?: number;
  duplicates?: number;
  reorderWindow?: number;
  /** Stop when this holds (default: the round contract of P4 says `ended`), or at `maxMs`. */
  until?: (state: Readonly<TState>) => boolean;
  maxMs: number;
  onMessage?: SessionListener;
}

interface MatchReport<TState> {
  state: TState;
  publicState: Record<string, unknown>;
  /** The client copy rebuilt from the snapshot and every delta. */
  replica: Record<string, unknown>;
  deltaGaps: number;
  /** Messages that fail `ServerMessageSchema` (a client would drop them). */
  invalidMessages: string[];
  messages: Record<string, number>;
  gateway: GatewayStats;
  events: number;
  durationMs: number;
}

declare function runMatch<TState>(options: MatchOptions<TState>): MatchReport<TState>;
// #endregion p1-run-match

// #region p2-web-players
/** In @platform/simulator: viewers who play on the website (provider `web`, `web.action`). */
interface AudienceScriptWithWeb {
  join(rng: Rng, viewer: SimViewer): string | null;
  act(rng: Rng, viewer: SimViewer): string;
  /** The `web.action` payload a website player sends, or `null` to skip this turn. */
  web?(rng: Rng, viewer: SimViewer): Record<string, unknown> | null;
}

interface AudienceOptionsWithWeb extends Omit<AudienceOptions, 'script'> {
  script: AudienceScriptWithWeb;
  /** Share of viewers who play on the website instead of in chat (default 0). */
  webShare?: number;
}
// #endregion p2-web-players

// #region p6-renderer
/** A new @platform/game-client: how the website, overlay and Mobile LIVE load a game's view. */
interface RendererContext {
  /** Which surface: the website page, the 9:16 overlay, or the phone. */
  surface: 'website' | 'overlay' | 'mobile';
  /** The public state, kept in sync by the platform (snapshot + deltas + resync). */
  state(): Readonly<Record<string, unknown>>;
  onState(
    listener: (state: Readonly<Record<string, unknown>>, version: number) => void,
  ): () => void;
  /** Effects arrive with `actor` profiles already filled in (hidden players as the stand-in). */
  onEffects(listener: (effects: readonly GameEffect[]) => void): () => void;
  /** Calm mode and later settings; renderers must cut big effects while `calm` is on. */
  settings(): { calm: boolean };
  onSettings(listener: (settings: { calm: boolean }) => void): () => void;
  /** The session's engine clock, for countdowns. Stands still while paused. */
  engineNow(): number;
  /** Website and phone only: send a `web.action` payload as this player. */
  act?(payload: Record<string, unknown>): Promise<ActionResult>;
}

interface GameRenderer {
  /** Draw into `element` (a DOM element; typed loosely so this sketch needs no DOM types). */
  mount(element: object, context: RendererContext): () => void;
}
// #endregion p6-renderer

// #region p7-typed-public-state
/** In @platform/game-sdk: a second, defaulted type parameter, so no current game changes. */
interface TypedGameModule<TState, TPublic extends object = Record<string, unknown>>
  extends Omit<GameModule<TState>, 'publicState'> {
  publicState?(state: Readonly<TState>): TPublic;
}
// #endregion p7-typed-public-state

// #region p8-action-id
/**
 * In @platform/game-sdk: the stable idempotency key every `mapEvent` needs. `part` tells apart
 * several actions made from one event (`gift:0`, `gift:1`). At most 128 characters; a longer
 * provider id is hashed (64-bit, so collisions stay negligible over a whole session).
 */
declare function actionIdFor(event: LiveEvent, part?: string): string;
// #endregion p8-action-id

// #region p10-game-event
/** In @platform/game-sdk: what `mapEvent` receives. No profile, so none can reach game state. */
type GameEvent = Omit<LiveEvent, 'actor'>;

interface GameModuleWithoutProfiles<TState> extends Omit<GameModule<TState>, 'mapEvent'> {
  mapEvent?(event: GameEvent): GameAction[];
}
// #endregion p10-game-event

// #region p9-teams
/** In @platform/event-contracts: teams the game declares, instead of a fixed red/blue. */
interface TeamDeclaration {
  /** kebab-case, 1–32 characters. Today's 'red' and 'blue' stay valid ids. */
  id: string;
  name: string;
}

interface ManifestTeams {
  /** Absent: no teams (free-for-all, votes). CyberWorld would declare red and blue. */
  teams?: TeamDeclaration[];
}
// #endregion p9-teams

// #region p13-via
/** In @platform/event-contracts: `via` names the LIVE event type that caused the effect. */
type EffectVia = LiveEventType;
// #endregion p13-via

// Keep the sketches referenced (they are documentation, not code anyone imports).
export type Sketches = [
  typeof runMatch,
  MatchReport<unknown>,
  AudienceOptionsWithWeb,
  GameRenderer,
  TypedGameModule<unknown>,
  typeof actionIdFor,
  GameModuleWithoutProfiles<unknown>,
  ManifestTeams,
  EffectVia,
  TeamId,
  GameContext<unknown>,
  ReduceResult<unknown>,
  ValidationResult,
];
