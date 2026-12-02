// #region config
import type { GiftActionSpec, GiftRule } from '@platform/event-contracts';

/**
 * What a gift can do in Tug of War (ADR-034): the creator picks which gift does which in the
 * "What gifts do" setting. Every one is bounded: a gift pull is at most 8 (about four comment
 * pulls), a surge or an anchor lasts at most 10 seconds, and each player's gifts count once per
 * `gifts.cooldownMs` whatever they trigger.
 */
export const GIFT_ACTIONS: readonly GiftActionSpec[] = [
  {
    id: 'pull',
    label: 'Pull',
    help: 'Moves the marker towards the gifter’s team.',
    size: 'medium',
    amount: { label: 'Pull strength', min: 1, max: 8, step: 1, default: 4 },
  },
  {
    id: 'surge',
    label: 'Team surge',
    help: 'For a few seconds, every pull from the gifter’s team counts double.',
    size: 'big',
    amount: { label: 'Seconds', min: 3, max: 10, step: 1, default: 5, unit: 's' },
  },
  {
    id: 'anchor',
    label: 'Anchor',
    help: 'For a few seconds, the other team’s pulls count half.',
    size: 'big',
    amount: { label: 'Seconds', min: 3, max: 10, step: 1, default: 5, unit: 's' },
  },
];

/** The game's own rules: a bigger gift pulls harder, by a fixed step (never by what was spent). */
export const DEFAULT_GIFT_RULES: readonly GiftRule[] = [
  { when: { coinsFrom: 1, coinsTo: 99 }, do: 'pull', amount: 4 },
  { when: { coinsFrom: 100, coinsTo: 999 }, do: 'pull', amount: 6 },
  { when: { coinsFrom: 1_000 }, do: 'pull', amount: 8 },
];

/** Every number the rules use, in one place, so a match can be tuned without touching the rules. */
export interface TugOfWarConfig {
  /** How long a round lasts if nobody reaches the win line. */
  roundMs: number;
  /** The marker position that wins at once, on either side of the centre (0). */
  winAt: number;
  /** A chat or website pull moves the marker `min`..`max`, once per `cooldownMs` per player. */
  pull: { min: number; max: number; cooldownMs: number };
  /** Most a smaller team's pulls are multiplied by, so a bigger team does not win by size alone. */
  underdogMaxBonus: number;
  /**
   * What each gift does (`rules`, the creator's gift rules over `GIFT_ACTIONS`), at most once per
   * `cooldownMs` per player; a gift sent sooner, or with no rule, is thanked on screen and does
   * nothing else. `enabled: false` turns gifts off: the game must still play fully without them.
   */
  gifts: { enabled: boolean; cooldownMs: number; rules: readonly GiftRule[] };
}

export const DEFAULT_CONFIG: TugOfWarConfig = {
  roundMs: 90_000,
  winAt: 100,
  pull: { min: 1, max: 3, cooldownMs: 1_500 },
  underdogMaxBonus: 2,
  gifts: {
    enabled: true,
    cooldownMs: 10_000,
    rules: DEFAULT_GIFT_RULES,
  },
};
// #endregion config
