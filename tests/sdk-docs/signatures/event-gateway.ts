import type {
  ActionResult,
  ActorProfile,
  GameAction,
  GameEffect,
  LiveEvent,
  NameFilter,
} from '@platform/event-contracts';
import type * as Gw from '@platform/event-gateway';
import type { Equal, Expect, SameMembers } from './assert.ts';

// #region gateway-options
interface ActionSink {
  submit(action: unknown): ActionResult;
}

interface EventMapper {
  mapEvent?(event: LiveEvent): GameAction[];
}

interface RateLimit {
  /** Burst size: how many events an actor may send back to back. */
  capacity: number;
  /** Sustained rate, in events per second. */
  refillPerSec: number;
}

/** 5 back to back, then 1.5 per second, per actor. */
declare const DEFAULT_RATE_LIMIT: RateLimit;

interface GatewayOptions {
  /** Usually the `GameSession`. */
  session: ActionSink;
  /** Usually the game module. */
  game: EventMapper;
  clock: () => number;
  /** Per-actor limit for chat and clicks. Gifts are never rate-limited. */
  rateLimit?: RateLimit;
  /** Separate per-actor limit for like packets. Omit to share rateLimit with other events. */
  likeRateLimit?: RateLimit;
  /** Recent event ids remembered for de-duplication (default 100,000). */
  dedupeCapacity?: number;
  /** Player profiles remembered (default 50,000). */
  profileCapacity?: number;
  /** Word filter for display names (default: the shipped list). */
  names?: NameFilter;
  /** Actors whose events are refused (`blocked`), e.g. after a creator blocked them. */
  isBlocked?: (actorId: string) => boolean;
  /** Called after every `ingest`. For metrics: cheap, never throws. */
  onIngest?: (raw: unknown, outcome: IngestOutcome, startedAt: number) => void;
}

type GatewayRejection = 'invalid_schema' | 'duplicate' | 'rate_limited' | 'blocked';

type IngestOutcome =
  | { status: 'rejected'; reason: GatewayRejection; eventId?: string }
  /** Valid, but not a game command (ordinary chat, likes): `mapEvent` returned `[]`. */
  | { status: 'ignored'; eventId: string }
  | { status: 'processed'; eventId: string; results: ActionResult[] };

interface GatewayStats {
  received: number;
  processed: number;
  ignored: number;
  rejected: Record<GatewayRejection, number>;
  accepted: number;
  /** Actions the game refused, by reason (`cooldown`, `invalid_target`, …). */
  refused: Record<string, number>;
  /** Display names the word filter replaced. */
  renamed: number;
}
// #endregion gateway-options
export type _ActionSink = Expect<Equal<ActionSink, Gw.ActionSink>>;
export type _EventMapper = Expect<Equal<EventMapper, Gw.EventMapper>>;
export type _RateLimit = Expect<Equal<RateLimit, Gw.RateLimit>>;
export type _DEFAULT_RATE_LIMIT = Expect<
  Equal<typeof DEFAULT_RATE_LIMIT, typeof Gw.DEFAULT_RATE_LIMIT>
>;
export type _GatewayOptions = Expect<Equal<GatewayOptions, Gw.GatewayOptions>>;
export type _GatewayRejection = Expect<Equal<GatewayRejection, Gw.GatewayRejection>>;
export type _IngestOutcome = Expect<Equal<IngestOutcome, Gw.IngestOutcome>>;
export type _GatewayStats = Expect<Equal<GatewayStats, Gw.GatewayStats>>;

// #region gateway
declare class EventGateway {
  constructor(options: GatewayOptions);
  /** validate -> de-duplicate -> blocked? -> rate-limit -> `mapEvent` -> `session.submit`. */
  ingest(raw: unknown): IngestOutcome;
  /** Whether this event would be a duplicate (its provider id already seen); does not mark it. */
  seen(event: Pick<LiveEvent, 'provider' | 'externalEventId' | 'eventId'>): boolean;
  /** The last profile seen for an actor (display name already filtered). */
  profileOf(actorId: string): ActorProfile | undefined;
  /** The `n` actors heard from most recently, newest first. */
  recentProfiles(n: number): ActorProfile[];
  /** Attach the known profile to an effect that names an actor: the session's `decorateEffect`. */
  readonly decorate: (effect: GameEffect) => GameEffect;
  stats(): GatewayStats;
}
// #endregion gateway
export type _EventGateway = Expect<SameMembers<EventGateway, Gw.EventGateway>>;
export type _EventGatewayNew = Expect<
  Equal<ConstructorParameters<typeof EventGateway>, ConstructorParameters<typeof Gw.EventGateway>>
>;
