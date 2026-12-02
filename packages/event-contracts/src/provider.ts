import { z } from 'zod';
import { IdSchema, IsoTimestampSchema } from './common.ts';
import { LiveEventSchema } from './live-event.ts';

/**
 * The contract between a provider connector (ADR-016: `apps/tiktok-connector`) and the API.
 *
 * The connector is the only component that talks to a LIVE provider. It asks the API which
 * sessions to serve, pushes canonical `LiveEvent`s into the same gateway web and simulator events
 * use, and reports per-session health for the creator dashboard. All three routes are internal:
 * authenticated with `Authorization: Bearer <CONNECTOR_INGEST_SECRET>` and not exposed through
 * the public proxy.
 */
export const CONNECTOR_API = {
  /** GET → `ProviderAssignments`: the sessions the connector should serve right now. */
  assignments: '/api/v1/internal/connector/assignments',
  /** POST `ProviderEventsBatch` → `ProviderEventsResult`. */
  events: (sessionId: string) =>
    `/api/v1/internal/sessions/${encodeURIComponent(sessionId)}/provider-events`,
  /** POST `ProviderHealthReport` → 204. */
  health: (sessionId: string) =>
    `/api/v1/internal/sessions/${encodeURIComponent(sessionId)}/provider-health`,
} as const;

/**
 * A TikTok @handle as a creator types it: an optional leading `@`, 2–24 letters, digits, `_` or
 * `.`, not ending with a dot. Normalised to lower case without the `@` (handles are
 * case-insensitive). It is configuration, not a secret.
 */
export const TikTokUsernameSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/^@/, '').toLowerCase())
  .pipe(
    z
      .string()
      .regex(/^[a-z0-9._]{2,24}$/, 'a TikTok username: 2–24 letters, digits, _ or .')
      .refine((s) => !s.endsWith('.'), 'a TikTok username cannot end with a dot'),
  );

/** Whether the overlay may show TikTok profile pictures (CDN links) or only generated avatars. */
export const AvatarPolicySchema = z.enum(['generated', 'url']);
export type AvatarPolicy = z.infer<typeof AvatarPolicySchema>;

export const ProviderAssignmentSchema = z.strictObject({
  sessionId: IdSchema,
  provider: z.literal('tiktok'),
  /** Already normalised (see `TikTokUsernameSchema`). */
  username: z.string().regex(/^[a-z0-9._]{2,24}$/),
  avatars: AvatarPolicySchema,
  /**
   * How often to check whether the creator went LIVE while they are not (ms): often right after
   * the match starts or the creator says they are LIVE, rarely while nothing is going on. Each
   * check costs one provider request. Absent: the connector's default.
   */
  liveCheckMs: z.number().int().min(5_000).max(86_400_000).optional(),
  /** Goes up each time the creator says "I'm LIVE now": check at once instead of waiting. */
  nudge: z.number().int().nonnegative().optional(),
});
export type ProviderAssignment = z.infer<typeof ProviderAssignmentSchema>;

export const ProviderAssignmentsSchema = z.strictObject({
  assignments: z.array(ProviderAssignmentSchema).max(10_000),
});
export type ProviderAssignments = z.infer<typeof ProviderAssignmentsSchema>;

/** At most 100 events per request (the route also caps the body at 128 KB). */
export const ProviderEventsBatchSchema = z.strictObject({
  events: z.array(LiveEventSchema).min(1).max(100),
});
export type ProviderEventsBatch = z.infer<typeof ProviderEventsBatchSchema>;

/** What the gateway did with a batch. `rejected` counts gate refusals by reason. */
export const ProviderEventsResultSchema = z.strictObject({
  received: z.number().int().nonnegative(),
  processed: z.number().int().nonnegative(),
  ignored: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  rejected: z.record(z.string(), z.number().int().nonnegative()),
});
export type ProviderEventsResult = z.infer<typeof ProviderEventsResultSchema>;

/**
 * The state of one session's link to the provider, as the connector sees it (ADR-016 §7).
 * - `waiting_for_live`: the creator is not LIVE yet (Euler close 4404); retried slowly.
 * - `degraded`: too many failures in a short time; a circuit breaker probes every few minutes.
 * - `auth_error`: the provider refused our credentials or this creator; no retry until changed.
 * - `ended`: the LIVE ended (Euler 4005); retried slowly in case the creator goes live again.
 */
export const ProviderLinkStatusSchema = z.enum([
  'connecting',
  'connected',
  'waiting_for_live',
  'reconnecting',
  'degraded',
  'auth_error',
  'ended',
]);
export type ProviderLinkStatus = z.infer<typeof ProviderLinkStatusSchema>;

/** What the dashboard shows: the link status, or why there is none. */
export const ProviderStatusSchema = z.enum([
  'not_configured',
  ...ProviderLinkStatusSchema.options,
  /** Configured, but no health report for 15 s: the connector process is down or cut off. */
  'connector_down',
]);
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;

/** Sent every 5 s and on every status change, per assigned session. */
export const ProviderHealthReportSchema = z.strictObject({
  provider: z.literal('tiktok'),
  username: z.string().min(1).max(32),
  status: ProviderLinkStatusSchema,
  /** When the link entered `status`. */
  since: IsoTimestampSchema,
  lastEventAt: IsoTimestampSchema.nullable(),
  /** Canonical events delivered to the API in the last 60 s. */
  eventsLastMinute: z.number().int().nonnegative(),
  reconnects: z.number().int().nonnegative(),
  lastCloseCode: z.number().int().nullable(),
  /** Short, human-readable, never containing secrets or socket URLs. */
  lastError: z.string().max(200).nullable(),
  /** From the provider's room info, when it sends one. */
  viewers: z.number().int().nonnegative().nullable(),
  openStreaks: z.number().int().nonnegative(),
  /** Gift streaks closed by the silence timeout instead of a final event (TIK-003). */
  streakTimeouts: z.number().int().nonnegative(),
  /** Events dropped by the age-limited buffer while the API was unreachable. */
  dropped: z.number().int().nonnegative(),
  /** Provider messages ignored because their type or shape is unknown. */
  unknownMessages: z.number().int().nonnegative(),
  /**
   * Requests the connector made to the provider today (UTC), counted as made and kept across
   * restarts: for this creator, and for all of them. The API paces LIVE checks by these. Absent
   * from connectors before 2026-11-22 (the API then estimates). `last24h` and `budget` (the plan's
   * requests a day): connectors from 2026-12-01; the provider's day is not the UTC day.
   */
  euler: z
    .strictObject({
      today: z.number().int().nonnegative(),
      allToday: z.number().int().nonnegative(),
      last24h: z.number().int().nonnegative().optional(),
      budget: z.number().int().positive().optional(),
    })
    .optional(),
});
export type ProviderHealthReport = z.infer<typeof ProviderHealthReportSchema>;
