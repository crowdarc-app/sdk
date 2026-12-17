import {
  type ActionResult,
  type ActorProfile,
  type GameAction,
  type GameEffect,
  type LiveEvent,
  LiveEventSchema,
  NameFilter,
} from '@platform/event-contracts';

/**
 * Event gateway (plan §6.2, §6.4 steps 2–3): the one door between providers and the game.
 *
 *   raw event -> schema validation -> de-duplication -> per-actor rate limit -> game mapping
 *             -> session.submit
 *
 * Provider-neutral (ADR-002): it never looks inside a TikTok message, only at `LiveEvent`. It also
 * keeps the display profiles that arrive with events, so effects can name players without those
 * profiles ever entering game state.
 */
export interface ActionSink {
  submit(action: unknown): ActionResult;
}

export interface EventMapper {
  mapEvent?(event: LiveEvent): GameAction[];
}

export interface RateLimit {
  /** Burst size: how many events an actor may send back to back. */
  capacity: number;
  /** Sustained rate, in events per second. */
  refillPerSec: number;
}

export interface GatewayOptions {
  session: ActionSink;
  game: EventMapper;
  /** Wall clock in epoch ms (injected for deterministic tests and simulations). */
  clock: () => number;
  /** Per-actor limit for chat and clicks. Gifts are never rate-limited: they are bounded by game budgets. */
  rateLimit?: RateLimit;
  /** Separate per-actor limit for like packets. Omit to share rateLimit with other events. */
  likeRateLimit?: RateLimit;
  /** How many recent event ids to remember for de-duplication (default 100,000). */
  dedupeCapacity?: number;
  /** How many player profiles to remember (default 50,000). */
  profileCapacity?: number;
  /**
   * Word filter for display names arriving with events (default: the shipped list). A blocked name
   * is replaced by a neutral `player-xxxx`; the event itself still counts.
   */
  names?: NameFilter;
  /** Actors whose events are refused (`blocked`), e.g. after a creator blocked them. */
  isBlocked?: (actorId: string) => boolean;
  /**
   * Called after every `ingest`, with the event as offered, the outcome, and `clock()` when the
   * ingest began. The actions it caused have been submitted by then (so the session has broadcast
   * their deltas). For metrics: it must be cheap and must not throw.
   */
  onIngest?: (raw: unknown, outcome: IngestOutcome, startedAt: number) => void;
}

export type GatewayRejection = 'invalid_schema' | 'duplicate' | 'rate_limited' | 'blocked';

export type IngestOutcome =
  | { status: 'rejected'; reason: GatewayRejection; eventId?: string }
  /** Valid, but not a game command (ordinary chat, likes). */
  | { status: 'ignored'; eventId: string }
  | { status: 'processed'; eventId: string; results: ActionResult[] };

export interface GatewayStats {
  received: number;
  processed: number;
  ignored: number;
  rejected: Record<GatewayRejection, number>;
  accepted: number;
  /** Action rejections from the game, by reason (cooldown, invalid_target, ...). */
  refused: Record<string, number>;
  /** Display names the word filter replaced with a neutral one. */
  renamed: number;
}

/** Insertion-ordered map with a size cap (least recently written is evicted first). */
class Bounded<V> {
  private readonly map = new Map<string, V>();
  private readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }
  get(key: string) {
    return this.map.get(key);
  }
  has(key: string) {
    return this.map.has(key);
  }
  set(key: string, value: V) {
    this.map.delete(key);
    this.map.set(key, value);
    if (this.map.size > this.capacity) this.map.delete(this.map.keys().next().value as string);
  }
  get size() {
    return this.map.size;
  }
  entries() {
    return this.map.entries();
  }
  /** Most recently written first. */
  recent(n: number): V[] {
    const out: V[] = [];
    const values = [...this.map.values()];
    for (let i = values.length - 1; i >= 0 && out.length < n; i--) out.push(values[i] as V);
    return out;
  }
  delete(key: string) {
    this.map.delete(key);
  }
}

interface Bucket {
  tokens: number;
  at: number;
}

export const DEFAULT_RATE_LIMIT: RateLimit = { capacity: 5, refillPerSec: 1.5 };

export class EventGateway {
  private readonly dedupe: Bounded<true>;
  private readonly profiles: Bounded<ActorProfile>;
  private readonly buckets = new Map<string, Bucket>();
  private nextBucketSweep = 0;
  private readonly limit: RateLimit;
  private readonly names: NameFilter;
  /** Filtered names by raw name, so a chatty player is not re-checked on every message. */
  private readonly checked = new Bounded<string>(5_000);
  private readonly counters: GatewayStats = {
    received: 0,
    processed: 0,
    ignored: 0,
    rejected: { invalid_schema: 0, duplicate: 0, rate_limited: 0, blocked: 0 },
    accepted: 0,
    refused: {},
    renamed: 0,
  };

  private readonly options: GatewayOptions;

  constructor(options: GatewayOptions) {
    this.options = options;
    this.dedupe = new Bounded(options.dedupeCapacity ?? 100_000);
    this.profiles = new Bounded(options.profileCapacity ?? 50_000);
    this.limit = options.rateLimit ?? DEFAULT_RATE_LIMIT;
    this.names = options.names ?? new NameFilter();
  }

  /**
   * Whether this event would be a duplicate (`provider:externalEventId` already seen), without
   * judging it. For a host that holds an event before offering it (gifts while a match is paused).
   */
  seen(event: Pick<LiveEvent, 'provider' | 'externalEventId' | 'eventId'>): boolean {
    return this.dedupe.has(`${event.provider}:${event.externalEventId ?? event.eventId}`);
  }

  ingest(raw: unknown): IngestOutcome {
    const startedAt = this.options.onIngest ? this.options.clock() : 0;
    const outcome = this.judge(raw);
    this.options.onIngest?.(raw, outcome, startedAt);
    return outcome;
  }

  private judge(raw: unknown): IngestOutcome {
    this.counters.received += 1;
    const parsed = LiveEventSchema.safeParse(raw);
    if (!parsed.success) {
      this.counters.rejected.invalid_schema += 1;
      const eventId = (raw as { eventId?: unknown } | null)?.eventId;
      return {
        status: 'rejected',
        reason: 'invalid_schema',
        ...(typeof eventId === 'string' && { eventId }),
      };
    }
    const event = parsed.data;

    // De-duplicate on the provider's own id when it has one (retries, reconnect replays).
    const key = `${event.provider}:${event.externalEventId ?? event.eventId}`;
    if (this.dedupe.has(key)) {
      this.counters.rejected.duplicate += 1;
      return { status: 'rejected', reason: 'duplicate', eventId: event.eventId };
    }
    this.dedupe.set(key, true);

    if (event.actor && event.actorId === event.actor.actorId)
      this.profiles.set(event.actorId, this.filtered(event.actor));

    if (event.actorId && this.options.isBlocked?.(event.actorId)) {
      this.counters.rejected.blocked += 1;
      return { status: 'rejected', reason: 'blocked', eventId: event.eventId };
    }

    const likes = event.type === 'like' ? this.options.likeRateLimit : undefined;
    if (
      event.actorId &&
      event.type !== 'gift' &&
      !this.take(`${likes ? 'like:' : ''}${event.provider}:${event.actorId}`, likes ?? this.limit)
    ) {
      this.counters.rejected.rate_limited += 1;
      return { status: 'rejected', reason: 'rate_limited', eventId: event.eventId };
    }

    const actions = this.options.game.mapEvent?.(event) ?? [];
    if (actions.length === 0) {
      this.counters.ignored += 1;
      return { status: 'ignored', eventId: event.eventId };
    }
    const results = actions.map((a) => this.options.session.submit(a));
    for (const r of results) {
      if (r.status === 'accepted') this.counters.accepted += 1;
      else this.counters.refused[r.reason] = (this.counters.refused[r.reason] ?? 0) + 1;
    }
    this.counters.processed += 1;
    return { status: 'processed', eventId: event.eventId, results };
  }

  /** Token bucket per actor, on the injected clock. */
  private take(key: string, limit: RateLimit): boolean {
    const now = this.options.clock();
    const b = this.buckets.get(key) ?? { tokens: limit.capacity, at: now };
    const refill = (Math.max(0, now - b.at) / 1000) * limit.refillPerSec;
    b.tokens = Math.min(limit.capacity, b.tokens + refill);
    b.at = now;
    // A large joining wave can keep every bucket active. Scan at most once
    // per second, never once per viewer. Refill is still exact on every read.
    if (this.buckets.size > 20_000 && now >= this.nextBucketSweep) {
      this.nextBucketSweep = now + 1000;
      this.pruneBuckets(now);
    }
    if (b.tokens < 1) {
      this.buckets.set(key, b);
      return false;
    }
    b.tokens -= 1;
    this.buckets.set(key, b);
    return true;
  }

  /** Forget actors whose bucket would be full again anyway. */
  private pruneBuckets(now: number) {
    const likes = this.options.likeRateLimit;
    const full =
      1000 *
      Math.max(
        this.limit.capacity / this.limit.refillPerSec,
        likes ? likes.capacity / likes.refillPerSec : 0,
      );
    for (const [key, b] of this.buckets) if (now - b.at > full) this.buckets.delete(key);
  }

  /** The profile with its display name run through the word filter. */
  private filtered(actor: ActorProfile): ActorProfile {
    const raw = actor.displayName;
    let name = this.checked.get(`${actor.actorId}\u0000${raw}`);
    if (name === undefined) {
      name = this.names.apply(raw, actor.actorId);
      this.checked.set(`${actor.actorId}\u0000${raw}`, name);
      if (name !== raw) this.counters.renamed += 1;
    }
    return name === raw ? actor : { ...actor, displayName: name };
  }

  profileOf(actorId: string): ActorProfile | undefined {
    return this.profiles.get(actorId);
  }

  /** The `n` actors heard from most recently, newest first. */
  recentProfiles(n: number): ActorProfile[] {
    return this.profiles.recent(n);
  }

  /** Attach the known profile to an effect that names an actor. Use as the session's decorator. */
  readonly decorate = (effect: GameEffect): GameEffect => {
    if (!effect.actorId || effect.actor) return effect;
    const actor = this.profiles.get(effect.actorId);
    return actor ? { ...effect, actor } : effect;
  };

  stats(): GatewayStats {
    const c = this.counters;
    return { ...c, rejected: { ...c.rejected }, refused: { ...c.refused } };
  }
}
