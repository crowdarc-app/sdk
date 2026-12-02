import { z } from 'zod';
import {
  EventProviderSchema,
  IdSchema,
  IsoTimestampSchema,
  JsonObjectSchema,
  LiveEventTypeSchema,
  SchemaVersionSchema,
} from './common.ts';
import { ActorProfileSchema } from './profile.ts';

/**
 * What arrived from a provider (TikTok, simulator, website). It has NO authority over the game:
 * it can only be mapped to a `GameAction`, never to state.
 */
export const LiveEventSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  eventId: IdSchema,
  sessionId: IdSchema,
  provider: EventProviderSchema,
  type: LiveEventTypeSchema,
  /** Provider-side id, used for de-duplication when the provider supplies one. */
  externalEventId: IdSchema.optional(),
  /** Pseudonymous, scoped per provider/tenant. Never a real name or account id. */
  actorId: IdSchema.optional(),
  /** Display profile when the provider supplies one (already sanitised by the adapter). */
  actor: ActorProfileSchema.optional(),
  /** Provider timestamp, if any. Not trusted to be synchronised. */
  occurredAt: IsoTimestampSchema.optional(),
  /** Gateway timestamp. This is the one we order by. */
  receivedAt: IsoTimestampSchema,
  payload: JsonObjectSchema,
});
export type LiveEvent = z.infer<typeof LiveEventSchema>;
