import { z } from 'zod';

/** Bump only with a documented migration; every contract below carries `schemaVersion`. */
export const SCHEMA_VERSION = 1 as const;

export const TeamIdSchema = z.enum(['red', 'blue']);
export type TeamId = z.infer<typeof TeamIdSchema>;

export const EventProviderSchema = z.enum(['simulator', 'tiktok', 'web', 'youtube', 'twitch']);
export type EventProvider = z.infer<typeof EventProviderSchema>;

export const LiveEventTypeSchema = z.enum([
  'comment',
  'like',
  'gift',
  'follow',
  'share',
  'web.action',
]);
export type LiveEventType = z.infer<typeof LiveEventTypeSchema>;

/** Opaque identifier. Bounded so a hostile provider cannot make us store huge keys. */
export const IdSchema = z.string().min(1).max(128);

/** ISO-8601 timestamp with an explicit offset (`Z` or `+hh:mm`). */
export const IsoTimestampSchema = z.iso.datetime({ offset: true });

export const SchemaVersionSchema = z.literal(SCHEMA_VERSION);

/** Free-form JSON object. Size limits are enforced at the gateway, not here. */
export const JsonObjectSchema = z.record(z.string(), z.unknown());
