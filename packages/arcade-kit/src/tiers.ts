import { type GameEffect, giftTierOf } from '@platform/event-contracts';

/**
 * How big a gift's reaction is on screen: about 1, 10 and 100+ coins (the platform's gift tiers
 * 1, 2 and 3+, `giftTierOf` in the event contracts). Only the look grows with the gift; what a
 * gift does in a game is the game's bounded rule (plan §10.4).
 */
export type GiftLevel = 'small' | 'medium' | 'big';

export const GIFT_LEVELS: readonly GiftLevel[] = ['small', 'medium', 'big'];

/** The level of a platform gift tier (1..5). */
export function levelOfTier(tier: number): GiftLevel {
  if (tier >= 3) return 'big';
  if (tier === 2) return 'medium';
  return 'small';
}

/**
 * The level of an effect sent with a gift, or `null` for one that was not. Read from the effect's
 * `giftTier`, else a coin value the game put in its payload (`coins` or `coinValue`); a gift with
 * neither is small.
 */
export function giftLevel(
  effect: Pick<GameEffect, 'via' | 'giftTier' | 'payload'>,
): GiftLevel | null {
  if (effect.via !== 'gift') return null;
  if (effect.giftTier !== undefined) return levelOfTier(effect.giftTier);
  const p = effect.payload ?? {};
  const coins =
    typeof p.coins === 'number' ? p.coins : typeof p.coinValue === 'number' ? p.coinValue : null;
  const tier = coins === null ? null : giftTierOf(coins);
  return tier === null ? 'small' : levelOfTier(tier);
}

/** What each level does on screen at full motion (calm mode cuts it, see `motionFor`). */
export interface GiftReaction {
  /** Particles in the burst at the sender. */
  particles: number;
  /** Screen shake, 0..1 of the kit's strongest. */
  shake: number;
  /** A flash over the screen, 0..1. */
  flash: number;
  /** Camera zoom on the sender (1: none). */
  zoom: number;
  /** How long the camera stays on the sender, ms. */
  holdMs: number;
  /** A short slow motion, ms (0: none). */
  slowMoMs: number;
  /** Confetti over the whole screen. */
  confetti: boolean;
  /** How long the sender's name card stays, ms. */
  cardMs: number;
}

export const GIFT_REACTIONS: Readonly<Record<GiftLevel, GiftReaction>> = {
  small: {
    particles: 18,
    shake: 0,
    flash: 0,
    zoom: 1,
    holdMs: 0,
    slowMoMs: 0,
    confetti: false,
    cardMs: 1_900,
  },
  medium: {
    particles: 44,
    shake: 0.35,
    flash: 0,
    zoom: 1.06,
    holdMs: 700,
    slowMoMs: 0,
    confetti: false,
    cardMs: 2_500,
  },
  big: {
    particles: 90,
    shake: 0.8,
    flash: 0.45,
    zoom: 1.16,
    holdMs: 1_600,
    slowMoMs: 450,
    confetti: true,
    cardMs: 3_400,
  },
};
