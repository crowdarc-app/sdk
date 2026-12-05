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
  giftGuideSetting,
  giftRulesOf,
  MAX_GIFT_RULES,
  type ResolvedGift,
  resolveGift,
  showsGiftGuide,
} from '@platform/event-contracts';
