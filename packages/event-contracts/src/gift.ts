import { z } from 'zod';
import { IdSchema } from './common.ts';

/**
 * Payload of a `gift` {@link LiveEvent}, normalised by the provider adapter. The adapter — not the
 * game — is responsible for collapsing a provider's streak updates into a single event per streak
 * (TIK-003), so one gift is never counted twice.
 *
 * `coinValue` is only an input to the game's own tier table. Gifts are never a currency in the game
 * (plan §10.4): they trigger bounded, capped effects and nothing else.
 */
export const GiftPayloadSchema = z.strictObject({
  giftId: IdSchema,
  giftName: z.string().min(1).max(40),
  /** Value of ONE unit, in the provider's coins/diamonds. */
  coinValue: z.number().int().min(0).max(10_000_000),
  /** Units in this streak. */
  repeatCount: z.number().int().min(1).max(99_999).default(1),
  /** True when the streak is complete and this event should be applied. */
  streakEnd: z.boolean().default(true),
});
export type GiftPayload = z.infer<typeof GiftPayloadSchema>;

/**
 * The platform's gift tiers by the value of ONE unit, in coins (CyberWorld's table, ADR-012):
 * tier 1 from 1 coin, 2 from 10, 3 from 100, 4 from 1,000, 5 from 10,000. A game puts the tier on
 * its gift effects (`GameEffect.giftTier`) so every screen sizes its reaction the same way; it
 * never changes what a gift does in the game.
 */
export const GIFT_TIER_COINS = [1, 10, 100, 1_000, 10_000] as const;

/** The tier of a gift worth `coinValue` coins per unit, or `null` below 1 coin. */
export function giftTierOf(coinValue: number): 1 | 2 | 3 | 4 | 5 | null {
  let tier: 1 | 2 | 3 | 4 | 5 | null = null;
  GIFT_TIER_COINS.forEach((min, i) => {
    if (coinValue >= min) tier = (i + 1) as 1 | 2 | 3 | 4 | 5;
  });
  return tier;
}
