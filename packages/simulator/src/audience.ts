import {
  type ActorProfile,
  type EventProvider,
  type LiveEvent,
  sanitizeDisplayName,
  type TeamId,
} from '@platform/event-contracts';
import { createRng, type Rng } from '@platform/game-sdk';

/**
 * Deterministic live audience (plan §14.1, SIM-001). Produces normalised `LiveEvent`s exactly as a
 * provider adapter would: chat, likes, and gifts — including streak updates that only count on
 * their final event. Provider-neutral: what viewers *type* comes from a game-specific script.
 *
 * Same options + same calls = same events, so scenarios replay bit-for-bit in CI.
 */
export interface SimViewer {
  index: number;
  profile: ActorProfile;
  team: TeamId;
  /** Relative activity. A few viewers do most of the talking, like a real chat. */
  weight: number;
  gifter: boolean;
  joined: boolean;
  /** Followed the creator already (follows come once per viewer). */
  followed?: boolean;
}

export interface AudienceScript {
  /** What a viewer types first. `null` = skip joining and just play (tests auto-join). */
  join(rng: Rng, viewer: SimViewer): string | null;
  /** What a viewer types to play. */
  act(rng: Rng, viewer: SimViewer): string;
}

export interface GiftSpec {
  id: string;
  name: string;
  coins: number;
  weight: number;
}

/** Invented gifts (not real TikTok names or values). */
export const DEFAULT_GIFTS: readonly GiftSpec[] = [
  { id: 'spark', name: 'Spark', coins: 1, weight: 40 },
  { id: 'heart', name: 'Heart', coins: 5, weight: 25 },
  { id: 'donut', name: 'Donut', coins: 30, weight: 18 },
  { id: 'crown', name: 'Crown', coins: 100, weight: 10 },
  { id: 'galaxy', name: 'Galaxy', coins: 1_000, weight: 5 },
  { id: 'orbit', name: 'Orbit', coins: 15_000, weight: 2 },
];

const HANDLES = [
  'nullbyte',
  'cyb3r_wolf',
  'zer0day',
  'pixel.ghost',
  'hexa_gon',
  'kernel_k',
  'neo_trace',
  'ph4ntom',
  'root_cause',
  'sudo_sam',
  'bit_witch',
  'dark.mode',
  'void_ptr',
  'rgb_ninja',
  'lag_lord',
  'cache_miss',
  'packet_pat',
  'syn_flood',
  'ctrl_alt_del',
  'byte_me',
];

const CHATTER = [
  'gg',
  'lol',
  'red team lets goooo',
  'who is winning?',
  'first time here',
  '🔥🔥🔥',
  'hi chat',
  'blue >>> red',
];

export interface AudienceOptions {
  seed: number;
  sessionId: string;
  viewers: number;
  script: AudienceScript;
  /** Average events per second across the whole audience. */
  eventsPerSecond: number;
  provider?: EventProvider;
  /** Share of a gifter's events that are gifts (default 0.04). */
  giftShare?: number;
  /** Share of all events that are likes (default 0.1). */
  likeShare?: number;
  /** Share of all events that are new follows, once per viewer (default 0: games do not use them). */
  followShare?: number;
  /** Share of all events that are ordinary chat, not commands (default 0.08). */
  chatterShare?: number;
  gifts?: readonly GiftSpec[];
}

export class Audience {
  readonly viewers: SimViewer[] = [];
  private readonly rng: Rng;
  private readonly totalWeight: number;
  private readonly provider: EventProvider;
  private readonly gifts: readonly GiftSpec[];
  private seq = 0;
  private carry = 0;

  private readonly options: AudienceOptions;

  constructor(options: AudienceOptions) {
    this.options = options;
    this.rng = createRng(options.seed);
    this.provider = options.provider ?? 'simulator';
    this.gifts = options.gifts ?? DEFAULT_GIFTS;
    for (let i = 0; i < options.viewers; i++) {
      const actorId = `${this.provider}:${options.seed}:${i}`;
      const handle = HANDLES[i % HANDLES.length] ?? 'player';
      this.viewers.push({
        index: i,
        profile: {
          actorId,
          provider: this.provider,
          displayName: sanitizeDisplayName(i < HANDLES.length ? handle : `${handle}${i}`, actorId),
          avatar: { kind: 'generated', seed: actorId },
        },
        team: this.rng.next() < 0.5 ? 'red' : 'blue',
        weight: 1 / (1 + i * 0.12),
        gifter: this.rng.next() < 0.2,
        joined: false,
      });
    }
    this.totalWeight = this.viewers.reduce((s, v) => s + v.weight, 0);
  }

  /** Events arriving in [fromMs, toMs), in time order. Fractional rates carry over between calls. */
  between(fromMs: number, toMs: number): LiveEvent[] {
    const exact = (this.options.eventsPerSecond * Math.max(0, toMs - fromMs)) / 1000 + this.carry;
    const count = Math.floor(exact);
    this.carry = exact - count;
    const times = Array.from(
      { length: count },
      () => fromMs + this.rng.next() * (toMs - fromMs),
    ).sort((a, b) => a - b);
    return times.flatMap((t) => this.eventFor(this.pickViewer(), Math.floor(t)));
  }

  /** `count` events all at `atMs` (a sudden spike). */
  burst(count: number, atMs: number): LiveEvent[] {
    return Array.from({ length: count }, () => this.eventFor(this.pickViewer(), atMs)).flat();
  }

  /** One gift from a given (or a random gifting) viewer: streak updates and the final event. */
  gift(atMs: number, coins?: number, repeat = 1, viewer?: SimViewer): LiveEvent[] {
    const v = viewer ?? this.pickGifter();
    const spec =
      (coins !== undefined && this.gifts.find((g) => g.coins === coins)) || this.pickGift();
    return this.giftEvents(v, spec, repeat, atMs);
  }

  private pickViewer(): SimViewer {
    let roll = this.rng.next() * this.totalWeight;
    for (const v of this.viewers) {
      roll -= v.weight;
      if (roll <= 0) return v;
    }
    return this.viewers[this.viewers.length - 1] as SimViewer;
  }

  private pickGifter(): SimViewer {
    const gifters = this.viewers.filter((v) => v.gifter);
    return gifters.length > 0 ? this.rng.pick(gifters) : (this.viewers[0] as SimViewer);
  }

  private pickGift(): GiftSpec {
    let roll = this.rng.next() * this.gifts.reduce((s, g) => s + g.weight, 0);
    for (const g of this.gifts) {
      roll -= g.weight;
      if (roll <= 0) return g;
    }
    return this.gifts[this.gifts.length - 1] as GiftSpec;
  }

  private base(
    viewer: SimViewer,
    atMs: number,
    type: LiveEvent['type'],
    payload: LiveEvent['payload'],
    external?: string,
  ): LiveEvent {
    const n = ++this.seq;
    const iso = new Date(atMs).toISOString();
    return {
      schemaVersion: 1,
      eventId: `sim-${this.options.seed}-${n}`,
      externalEventId: external ?? `ext-${this.options.seed}-${n}`,
      sessionId: this.options.sessionId,
      provider: this.provider,
      type,
      actorId: viewer.profile.actorId,
      actor: viewer.profile,
      occurredAt: iso,
      receivedAt: iso,
      payload,
    };
  }

  private giftEvents(viewer: SimViewer, spec: GiftSpec, repeat: number, atMs: number): LiveEvent[] {
    const payload = (count: number, end: boolean) => ({
      giftId: spec.id,
      giftName: spec.name,
      coinValue: spec.coins,
      repeatCount: count,
      streakEnd: end,
    });
    // Cheap gifts arrive as a streak of updates; only the last one is final (as TikTok sends them).
    if (spec.coins <= 5 && repeat > 1) {
      const group = `streak-${this.options.seed}-${++this.seq}`;
      return Array.from({ length: repeat }, (_, i) =>
        this.base(
          viewer,
          atMs + i * 150,
          'gift',
          payload(i + 1, i === repeat - 1),
          `${group}:${i + 1}`,
        ),
      );
    }
    return [this.base(viewer, atMs, 'gift', payload(repeat, true))];
  }

  private eventFor(viewer: SimViewer, atMs: number): LiveEvent[] {
    const roll = this.rng.next();
    if (roll < (this.options.likeShare ?? 0.1)) {
      return [this.base(viewer, atMs, 'like', { count: this.rng.int(1, 15) })];
    }
    const follows = this.options.followShare ?? 0;
    if (follows > 0 && !viewer.followed && this.rng.next() < follows) {
      viewer.followed = true;
      return [this.base(viewer, atMs, 'follow', {})];
    }
    if (viewer.gifter && this.rng.next() < (this.options.giftShare ?? 0.04)) {
      const spec = this.pickGift();
      const repeat =
        spec.coins <= 5 ? this.rng.int(1, 8) : spec.coins <= 100 ? this.rng.int(1, 3) : 1;
      return this.giftEvents(viewer, spec, repeat, atMs);
    }
    if (!viewer.joined) {
      viewer.joined = true;
      const text = this.options.script.join(this.rng, viewer);
      if (text !== null) return [this.base(viewer, atMs, 'comment', { text })];
    }
    if (this.rng.next() < (this.options.chatterShare ?? 0.08)) {
      return [this.base(viewer, atMs, 'comment', { text: this.rng.pick(CHATTER) })];
    }
    return [
      this.base(viewer, atMs, 'comment', { text: this.options.script.act(this.rng, viewer) }),
    ];
  }
}

// ---- chaos (plan §14.1: duplicates, out-of-order, replay) ----------------------------------------

/** Re-deliver a share of events a little later, as a reconnecting provider would. */
export function withDuplicates(
  events: readonly LiveEvent[],
  rate: number,
  seed: number,
): LiveEvent[] {
  const rng = createRng(seed);
  const out = [...events];
  for (const e of events) {
    if (rng.next() >= rate) continue;
    const copy: LiveEvent = { ...e, eventId: `${e.eventId}-dup` };
    out.splice(Math.min(out.length, out.indexOf(e) + 1 + rng.int(0, 10)), 0, copy);
  }
  return out;
}

/** Swap neighbours within a small window, as network jitter would. */
export function withReordering(
  events: readonly LiveEvent[],
  window: number,
  seed: number,
): LiveEvent[] {
  const rng = createRng(seed);
  const out = [...events];
  for (let i = 0; i < out.length; i++) {
    const j = Math.min(out.length - 1, i + rng.int(0, window));
    [out[i], out[j]] = [out[j] as LiveEvent, out[i] as LiveEvent];
  }
  return out;
}
