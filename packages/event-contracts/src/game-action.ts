import { z } from 'zod';
import { IdSchema, JsonObjectSchema, SchemaVersionSchema, TeamIdSchema } from './common.ts';

/** Namespaced action type, e.g. `cyberworld.attack`. */
export const ActionTypeSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*$/,
    'expected "<gameId>.<action>", e.g. "cyberworld.attack"',
  );

/** A validated game command: intent + actor + team + target. Produced by the gateway/web API. */
export const GameActionSchema = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  /** Idempotency key: the same `actionId` within a session is applied at most once. */
  actionId: IdSchema,
  sessionId: IdSchema,
  actorId: IdSchema,
  teamId: TeamIdSchema.optional(),
  type: ActionTypeSchema,
  targetId: IdSchema.optional(),
  params: JsonObjectSchema.optional(),
});
export type GameAction = z.infer<typeof GameActionSchema>;

/** Stable, machine-readable reasons an action can be refused. Used for audit and metrics. */
export const RejectReasonSchema = z.enum([
  'invalid_schema',
  'wrong_session',
  'unknown_action',
  'unauthorized',
  'duplicate',
  'rate_limited',
  'cooldown',
  'round_not_active',
  'not_in_team',
  'team_locked',
  'invalid_target',
  'insufficient_resources',
  'game_rejected',
]);
export type RejectReason = z.infer<typeof RejectReasonSchema>;

export const ActionResultSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('accepted'),
    actionId: IdSchema,
    /** State version produced by this action. */
    version: z.number().int().nonnegative(),
  }),
  z.strictObject({
    status: z.literal('rejected'),
    actionId: IdSchema,
    reason: RejectReasonSchema,
    message: z.string().max(200).optional(),
  }),
]);
export type ActionResult = z.infer<typeof ActionResultSchema>;
