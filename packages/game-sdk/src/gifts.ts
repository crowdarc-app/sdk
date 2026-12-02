/**
 * Gift rules for games (ADR-034): the pure helpers from `@platform/event-contracts`, here too so a
 * game needs one import (and so `@crowdarc/sdk`, which generated games import, has them).
 */
export {
  GIFT_THANKS,
  type GiftActionSpec,
  type GiftGuideRow,
  type GiftRule,
  type GiftSize,
  giftGuide,
  giftRulesOf,
  MAX_GIFT_RULES,
  type ResolvedGift,
  resolveGift,
} from '@platform/event-contracts';
