import type { GiftActionSpec, GiftRule } from '@platform/game-sdk';

/**
 * What a gift can do in Bonk Bowl (ADR-034): the creator's gift rules pick one of these for each
 * gift, by its name or by its coins. Each works on the sender's own fighter, at most once per
 * viewer every few seconds (`gifts.cooldownMs`); a gift sent sooner is thanked on screen.
 */
export const GIFT_ACTIONS = [
  {
    id: 'shield',
    label: 'Shield',
    help: 'A shield for a few seconds: the fighter takes no damage and is much harder to push.',
    size: 'small',
  },
  {
    id: 'grow',
    label: 'Grow',
    help: 'The fighter grows bigger and heavier for a while, and heals a little.',
    size: 'medium',
  },
  {
    id: 'dash',
    label: 'Power dash',
    help: 'A big lunge at the nearest rival whose hits count double, with a short shield.',
    size: 'medium',
  },
  {
    id: 'shockwave',
    label: 'Shockwave',
    help: 'Pushes everyone near away and hurts them, and shields the sender. In a boss round it hits only the boss.',
    size: 'big',
  },
  {
    id: 'summon',
    label: 'Two helpers',
    help: 'Two small helpers drop in beside the sender and fight on their side for a while.',
    size: 'big',
  },
] as const satisfies readonly GiftActionSpec[];

export type GiftPower = (typeof GIFT_ACTIONS)[number]['id'];

const POWER_IDS: ReadonlySet<string> = new Set(GIFT_ACTIONS.map((a) => a.id));
export const isGiftPower = (id: string): id is GiftPower => POWER_IDS.has(id);

/**
 * The rules a match starts with: by the coins one gift is worth, a small gift (1–9 coins) gives a
 * shield, a medium gift (10–99) makes the fighter grow, a big gift (100 and up) a shockwave.
 */
export const DEFAULT_GIFT_RULES: readonly GiftRule[] = [
  { when: { coinsFrom: 1, coinsTo: 9 }, do: 'shield' },
  { when: { coinsFrom: 10, coinsTo: 99 }, do: 'grow' },
  { when: { coinsFrom: 100 }, do: 'shockwave' },
];
