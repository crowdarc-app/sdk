import type { ActorProfile, EventProvider, LiveEvent, TeamId } from '@platform/event-contracts';
import type { Rng } from '@platform/game-sdk';
import type * as Sim from '@platform/simulator';
import type { Equal, Expect, SameMembers } from './assert.ts';

// #region audience-options
interface AudienceOptions {
  /** Same seed and same calls: the same events, bit for bit. */
  seed: number;
  sessionId: string;
  viewers: number;
  /** What viewers type. */
  script: AudienceScript;
  /** Average events per second across the whole audience. */
  eventsPerSecond: number;
  /** Default `simulator`. */
  provider?: EventProvider;
  /** Share of a gifting viewer's events that are gifts (default 0.04). */
  giftShare?: number;
  /** Share of all events that are likes (default 0.1). */
  likeShare?: number;
  /** Share of all events that are new follows, once per viewer (default 0). */
  followShare?: number;
  /** Share of all events that are ordinary chat, not commands (default 0.08). */
  chatterShare?: number;
  /** Default `DEFAULT_GIFTS`. */
  gifts?: readonly GiftSpec[];
}

interface AudienceScript {
  /** What a viewer types first. `null`: skip joining and just play. */
  join(rng: Rng, viewer: SimViewer): string | null;
  /** What a viewer types to play. */
  act(rng: Rng, viewer: SimViewer): string;
}

interface SimViewer {
  index: number;
  profile: ActorProfile;
  /** Assigned at random; your script decides whether the viewer says it. */
  team: TeamId;
  /** Relative activity: a few viewers do most of the talking, like a real chat. */
  weight: number;
  /** About one viewer in five sends gifts. */
  gifter: boolean;
  joined: boolean;
  /** Followed already (follows come once per viewer). */
  followed?: boolean;
}

interface GiftSpec {
  id: string;
  name: string;
  coins: number;
  /** Relative frequency. */
  weight: number;
}

/** Invented gifts (not real TikTok names or values): 1, 5, 30, 100, 1,000 and 15,000 coins. */
declare const DEFAULT_GIFTS: readonly GiftSpec[];
// #endregion audience-options
export type _AudienceOptions = Expect<Equal<AudienceOptions, Sim.AudienceOptions>>;
export type _AudienceScript = Expect<Equal<AudienceScript, Sim.AudienceScript>>;
export type _SimViewer = Expect<Equal<SimViewer, Sim.SimViewer>>;
export type _GiftSpec = Expect<Equal<GiftSpec, Sim.GiftSpec>>;
export type _DEFAULT_GIFTS = Expect<Equal<typeof DEFAULT_GIFTS, typeof Sim.DEFAULT_GIFTS>>;

// #region audience
declare class Audience {
  constructor(options: AudienceOptions);
  readonly viewers: SimViewer[];
  /** Events arriving in [fromMs, toMs), in time order. Fractional rates carry over. */
  between(fromMs: number, toMs: number): LiveEvent[];
  /** `count` events all at `atMs`: a sudden spike. */
  burst(count: number, atMs: number): LiveEvent[];
  /** One gift (a streak of updates for cheap repeated gifts), from `viewer` or a random gifter. */
  gift(atMs: number, coins?: number, repeat?: number, viewer?: SimViewer): LiveEvent[];
}

/** Re-deliver a share of events a little later, as a reconnecting provider would. */
declare function withDuplicates(
  events: readonly LiveEvent[],
  rate: number,
  seed: number,
): LiveEvent[];
/** Swap neighbours within a small window, as network jitter would. */
declare function withReordering(
  events: readonly LiveEvent[],
  window: number,
  seed: number,
): LiveEvent[];
// #endregion audience
export type _Audience = Expect<SameMembers<Audience, Sim.Audience>>;
export type _AudienceNew = Expect<
  Equal<ConstructorParameters<typeof Audience>, ConstructorParameters<typeof Sim.Audience>>
>;
export type _withDuplicates = Expect<Equal<typeof withDuplicates, typeof Sim.withDuplicates>>;
export type _withReordering = Expect<Equal<typeof withReordering, typeof Sim.withReordering>>;
