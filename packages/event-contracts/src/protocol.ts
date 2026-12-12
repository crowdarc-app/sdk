import { z } from 'zod';
import { BroadcastSettingsSchema } from './broadcast-audio.ts';
import { CommandWordSchema, MAX_CHAT_COMMANDS } from './chat-commands.ts';
import {
  EventProviderSchema,
  IdSchema,
  IsoTimestampSchema,
  SchemaVersionSchema,
  TeamIdSchema,
} from './common.ts';
import { GameEffectSchema } from './effects.ts';
import { ActionResultSchema, RejectReasonSchema } from './game-action.ts';
import { GiftGuideRowSchema, MAX_GIFT_RULES } from './gift-rules.ts';
import { HostCameraSchema } from './host-camera.ts';
import { ActorProfileSchema } from './profile.ts';

export const SessionStatusSchema = z.enum([
  'lobby',
  'running',
  'paused',
  'ended',
  /** The engine restarted and could not restore this session; clients must say so (plan §13.3). */
  'interrupted',
]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

/** JSON-Patch-style change. Paths are JSON Pointers into the authoritative state. */
export const StatePatchOpSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), path: z.string().startsWith('/'), value: z.unknown() }),
  z.strictObject({
    op: z.literal('replace'),
    path: z.string().startsWith('/'),
    value: z.unknown(),
  }),
  z.strictObject({ op: z.literal('remove'), path: z.string().startsWith('/') }),
]);
export type StatePatchOp = z.infer<typeof StatePatchOpSchema>;

const base = {
  schemaVersion: SchemaVersionSchema,
  sessionId: IdSchema,
};

/**
 * The session's engine clock in ms: wall time minus time spent paused. Every timestamp inside the
 * state (round end, shields, protection) is on this clock, so clients extrapolate from it while
 * the session runs and hold it still while it is paused. Optional for older servers.
 */
const EngineTimeSchema = z.number().nonnegative().optional();

const versioned = {
  ...base,
  /** Monotonic state version this message describes. */
  version: z.number().int().nonnegative(),
  serverTime: IsoTimestampSchema,
  engineTime: EngineTimeSchema,
};

export const ProviderHealthSchema = z.strictObject({
  provider: EventProviderSchema,
  status: z.enum(['connected', 'degraded', 'disconnected']),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;

// ---- server -> client ----------------------------------------------------------------------

export const SessionSnapshotMessageSchema = z.strictObject({
  type: z.literal('session.snapshot'),
  ...versioned,
  status: SessionStatusSchema,
  /** The full authoritative state at `version`. Game-specific, validated by the game's renderer. */
  state: z.unknown(),
  /**
   * Profiles of actors the state refers to by id (e.g. who captured a region), so a client that
   * connects late can show them. Later changes carry their actor on the effect instead.
   */
  actors: z.array(ActorProfileSchema).max(64).optional(),
});

export const SessionStatusMessageSchema = z.strictObject({
  type: z.literal('session.status'),
  ...base,
  status: SessionStatusSchema,
  serverTime: IsoTimestampSchema,
  engineTime: EngineTimeSchema,
});

export const StateDeltaMessageSchema = z
  .strictObject({
    type: z.literal('state.delta'),
    ...versioned,
    previousVersion: z.number().int().nonnegative(),
    changes: z.array(StatePatchOpSchema),
  })
  .refine((m) => m.previousVersion < m.version, {
    message: 'previousVersion must be lower than version',
    path: ['previousVersion'],
  });

export const GameEffectMessageSchema = z.strictObject({
  type: z.literal('game.effect'),
  ...versioned,
  effects: z.array(GameEffectSchema),
});

export const ActionResultMessageSchema = z.strictObject({
  type: z.literal('action.result'),
  ...base,
  serverTime: IsoTimestampSchema,
  result: ActionResultSchema,
});

export const ScoreboardUpdatedMessageSchema = z.strictObject({
  type: z.literal('scoreboard.updated'),
  ...versioned,
  scores: z.record(z.string(), z.number()),
});

export const ConnectionHealthMessageSchema = z.strictObject({
  type: z.literal('connection.health'),
  ...base,
  serverTime: IsoTimestampSchema,
  providers: z.array(ProviderHealthSchema),
});

export const LeaderboardScopeSchema = z.enum(['round', 'daily']);
export type LeaderboardScope = z.infer<typeof LeaderboardScopeSchema>;

export const LeaderboardEntrySchema = z.strictObject({
  rank: z.number().int().min(1),
  actor: ActorProfileSchema,
  /** Damage actually applied after caps. This is what is ranked. */
  damage: z.number().nonnegative(),
  hits: z.number().int().nonnegative(),
  /** Share of `damage` that came from gift-triggered hits. Shown so the board stays honest. */
  giftDamage: z.number().nonnegative(),
  captures: z.number().int().nonnegative(),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntrySchema>;

export const LeaderboardUpdatedMessageSchema = z.strictObject({
  type: z.literal('leaderboard.updated'),
  ...base,
  serverTime: IsoTimestampSchema,
  scope: LeaderboardScopeSchema,
  /** `YYYY-MM-DD` in the session's reset time zone, for the `daily` scope. */
  dayKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  entries: z.array(LeaderboardEntrySchema).max(50),
});

/**
 * How clients should present the session, as the creator set it (plan §12.3). Sent right after
 * every snapshot the server sends a client (connect, resync), and again whenever it changes, so a
 * late joiner always has it. A separate message rather than a snapshot field: clients built before
 * it existed ignore unknown message types, but would drop a snapshot carrying an unknown key.
 * Fields added later must be optional.
 */
export const SessionSettingsMessageSchema = z.strictObject({
  type: z.literal('session.settings'),
  ...base,
  serverTime: IsoTimestampSchema,
  /**
   * Calm mode: cut the big effects (no screen shake, no gift banners, fewer arcs and damage
   * numbers, sound turned down). Presentation only; the game plays on unchanged.
   */
  calm: z.boolean(),
  /**
   * What gifts do in this match, from the creator's gift rules (ADR-034, `giftGuide`): the rows
   * the stream's gift guide draws. Absent when the game has no `gifts` setting. An empty list:
   * draw no gift guide (the creator turned "Show gift guide on screen" off, or no gift does
   * anything); the gifts themselves still work.
   */
  giftGuide: z.array(GiftGuideRowSchema).max(MAX_GIFT_RULES).optional(),
  /**
   * The language of the words the screens show (rounds, how to play, joining): the game's
   * "Language on screen" setting (`screenLanguageSetting`), or with "Same as my account" the
   * creator's account language, English when they chose none. Not the gift announcer's voice
   * language, which is a setting of its own (`session.audio`). Absent from servers built before
   * it: English.
   */
  language: z.enum(['en', 'ro']).optional(),
  /**
   * The chat commands whose word is not the one the game's texts name (the creator renamed them,
   * or the default is a shorter word): screens show `word` wherever the game's chips, how-to-play
   * lines and buttons name a word in `was` (`renameCommandWords`). Absent when there are none.
   */
  commands: z.array(CommandWordSchema).max(MAX_CHAT_COMMANDS).optional(),
});

/**
 * Profiles that changed after clients may have cached them, e.g. a creator hid a player (the
 * anonymous stand-in) or showed them again (the real profile). Replace any cached copy, including
 * names already on screen.
 */
export const ActorsUpdatedMessageSchema = z.strictObject({
  type: z.literal('actors.updated'),
  ...base,
  serverTime: IsoTimestampSchema,
  actors: z.array(ActorProfileSchema).min(1).max(64),
});

/**
 * A chat command was refused (for example "red" from a viewer already on Blue). Sent to every
 * client so the stream can tell the viewer why nothing happened; throttled per viewer. Website
 * players get their own `action.result` instead.
 */
export const ActionRefusedMessageSchema = z.strictObject({
  type: z.literal('action.refused'),
  ...base,
  serverTime: IsoTimestampSchema,
  /** As everyone sees them: the anonymous stand-in when the creator hid them. */
  actor: ActorProfileSchema,
  reason: RejectReasonSchema,
  message: z.string().max(200).optional(),
  /** The viewer's team, when they have one. */
  teamId: TeamIdSchema.optional(),
});

export const ServerMessageSchema = z.discriminatedUnion('type', [
  SessionSnapshotMessageSchema,
  SessionStatusMessageSchema,
  StateDeltaMessageSchema,
  GameEffectMessageSchema,
  ActionResultMessageSchema,
  ScoreboardUpdatedMessageSchema,
  ConnectionHealthMessageSchema,
  LeaderboardUpdatedMessageSchema,
  SessionSettingsMessageSchema,
  z.strictObject({
    type: z.literal('session.camera'),
    ...base,
    serverTime: IsoTimestampSchema,
    camera: HostCameraSchema,
  }),
  z.strictObject({
    type: z.literal('session.audio'),
    ...base,
    serverTime: IsoTimestampSchema,
    broadcast: BroadcastSettingsSchema,
  }),
  z.strictObject({
    type: z.literal('session.gift'),
    ...base,
    serverTime: IsoTimestampSchema,
    giftName: z.string().max(120),
  }),
  ActorsUpdatedMessageSchema,
  ActionRefusedMessageSchema,
]);
export type ServerMessage = z.infer<typeof ServerMessageSchema>;

// ---- client -> server ----------------------------------------------------------------------

export const ClientAckMessageSchema = z.strictObject({
  type: z.literal('client.ack'),
  ...base,
  version: z.number().int().nonnegative(),
});

export const ResyncRequestMessageSchema = z.strictObject({
  type: z.literal('resync.request'),
  ...base,
  /** Last version the client applied successfully, if any. */
  lastVersion: z.number().int().nonnegative().optional(),
  reason: z.enum(['gap', 'reconnect', 'invalid_state']).optional(),
});

/**
 * How big a stream overlay is drawn, so the creator's dashboard can warn before a LIVE when a
 * capture tool shows it too small to look sharp (a LIVE Studio Link source renders pages small and
 * only stretches them). Informational: it changes nothing in the match.
 */
export const ClientViewMessageSchema = z.strictObject({
  type: z.literal('client.view'),
  ...base,
  /** Browser LIVE also draws this view while composing its preview. */
  browserLive: z.literal(true).optional(),
  /** Device pixels the 1080 × 1920 design frame covers. */
  frameWidth: z.number().int().min(0).max(20_000),
  frameHeight: z.number().int().min(0).max(20_000),
  /** The window it is drawn in, in CSS pixels, and its device pixel ratio. */
  windowWidth: z.number().int().min(0).max(20_000),
  windowHeight: z.number().int().min(0).max(20_000),
  pixelRatio: z.number().min(0.1).max(16),
});
export type ClientViewMessage = z.infer<typeof ClientViewMessageSchema>;

export const ClientMessageSchema = z.discriminatedUnion('type', [
  ClientAckMessageSchema,
  ResyncRequestMessageSchema,
  ClientViewMessageSchema,
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
