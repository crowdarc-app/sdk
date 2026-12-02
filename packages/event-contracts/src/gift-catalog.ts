import { z } from 'zod';
import { GIFT_NAME_MAX, MAX_GIFT_COINS } from './gift-rules.ts';

/**
 * Common TikTok LIVE gifts, for the gift rules editor (ADR-034): names and coins per unit only,
 * never TikTok's pictures. Coin values are as of November 2026; TikTok changes them now and then,
 * and adds and retires gifts. What a LIVE sends always wins: a coin range is matched against the
 * gift's real coin value, and a rule for one gift matches by the provider's id or else by name.
 *
 * `id` is TikTok's gift id where it is confirmed (Rose: 5655); every other gift has a catalog id
 * (`catalog:<name>`) that never equals a provider id, so its rules match by name. Gifts the creator
 * picks from their own LIVEs (the account's "gifts seen" list) carry the real id.
 */
export const CatalogGiftSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(GIFT_NAME_MAX),
  /** Coins per unit. */
  coins: z.number().int().min(0).max(MAX_GIFT_COINS),
});
export type CatalogGift = z.infer<typeof CatalogGiftSchema>;

const g = (name: string, coins: number, id?: string): CatalogGift => ({
  id: id ?? `catalog:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  name,
  coins,
});

/** Cheapest first. */
export const GIFT_CATALOG: readonly CatalogGift[] = Object.freeze([
  g('Rose', 1, '5655'),
  g('TikTok', 1),
  g('GG', 1),
  g('Ice Cream Cone', 1),
  g('Heart Me', 1),
  g('Finger Heart', 5),
  g('Rosa', 10),
  g('Perfume', 20),
  g('Doughnut', 30),
  g('Paper Crane', 99),
  g('Little Crown', 99),
  g('Cap', 99),
  g('Hand Hearts', 100),
  g('Confetti', 100),
  g('Sunglasses', 199),
  g('Corgi', 299),
  g('Money Gun', 500),
  g('Swan', 699),
  g('Galaxy', 1_000),
  g('Fireworks', 1_088),
  g('Sports Car', 7_000),
  g('Interstellar', 10_000),
  g('Lion', 29_999),
  g('TikTok Universe', 44_999),
]);

/** A gift seen on the creator's own LIVEs (the account's gifts route). */
export const SeenGiftSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(GIFT_NAME_MAX),
  /** Coins per unit, the last time it arrived. */
  coins: z.number().int().min(0).max(MAX_GIFT_COINS),
  /** When it last arrived (ISO-8601). */
  lastSeen: z.string(),
});
export type SeenGift = z.infer<typeof SeenGiftSchema>;
