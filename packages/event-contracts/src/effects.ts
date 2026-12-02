import { z } from 'zod';
import { IdSchema, JsonObjectSchema, TeamIdSchema } from './common.ts';
import { ActorProfileSchema } from './profile.ts';

/** What triggered a hit: a typed comment, a gift, or a player clicking on the website. */
export const HitViaSchema = z.enum(['comment', 'gift', 'web']);
export type HitVia = z.infer<typeof HitViaSchema>;

/**
 * A transient, presentational outcome (animation, sound, toast). Effects are NOT state: losing
 * one never changes the score. Clients play them; the renderer decides how they look.
 */
export const GameEffectSchema = z.strictObject({
  /** Namespaced, e.g. `cyberworld.region_captured`. */
  type: z.string().min(1).max(64),
  targetId: IdSchema.optional(),
  /** Origin region for attack arcs, when relevant. */
  sourceId: IdSchema.optional(),
  teamId: TeamIdSchema.optional(),
  actorId: IdSchema.optional(),
  /** Who did it, so the map can show them (nameplate, conqueror flag). */
  actor: ActorProfileSchema.optional(),
  via: HitViaSchema.optional(),
  /** Damage actually applied after all caps (never the raw requested amount). */
  amount: z.number().nonnegative().max(1_000_000).optional(),
  /** Gift tier 1..5 when `via` is `gift`. */
  giftTier: z.number().int().min(1).max(5).optional(),
  giftName: z.string().max(40).optional(),
  payload: JsonObjectSchema.optional(),
});
export type GameEffect = z.infer<typeof GameEffectSchema>;
