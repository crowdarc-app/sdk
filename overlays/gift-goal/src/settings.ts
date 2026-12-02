import {
  type GiftActionSpec,
  type GiftRule,
  giftRulesOf,
  type Setting,
  type SettingsSpec,
  type SettingValues,
} from '@platform/event-contracts';

// #region gift-actions
/**
 * What a gift can do in Gift Goal (gift rules, ADR-034): count its coins towards the goal, or count
 * a fixed number per gift ("500 Roses": one point per Rose). Which gift does which is the
 * creator's choice (the `giftRules` setting); `thanks` (built in) thanks the viewer and counts
 * nothing.
 */
export const GIFT_ACTIONS: readonly GiftActionSpec[] = [
  {
    id: 'coins',
    label: 'Counts its coins',
    help: 'The gift adds its coins to the goal: a 1-coin Rose adds 1, a 100-coin gift adds 100.',
    size: 'medium',
    amount: { label: 'Counts them', min: 1, max: 10, step: 1, default: 1 },
  },
  {
    id: 'points',
    label: 'Counts a fixed number',
    help: 'Every gift adds this many, whatever it is worth. Good for a goal of one gift: 500 Roses.',
    size: 'medium',
    amount: { label: 'Adds per gift', min: 1, max: 10_000, step: 1, default: 1 },
  },
];

/** Every gift counts its coins: the goal is in coins, as TikTok shows them. */
export const DEFAULT_GIFT_RULES: readonly GiftRule[] = [
  { when: { coinsFrom: 1 }, do: 'coins', amount: 1 },
];
// #endregion gift-actions

/** At most this many goals in a row. */
export const MAX_GOALS = 3;
const TARGETS = [500, 1_500, 5_000] as const;
const REWARDS = ['20 push-ups', '50 squats', 'Ice bath'] as const;

const goal = (n: number): Setting[] => [
  {
    key: `goal${n}Target`,
    label: `Goal ${n}: how much`,
    ...(n === 1 && {
      help: 'How much the bar needs, in what your gifts count (coins by default).',
    }),
    group: 'Goals',
    type: 'number',
    min: 1,
    max: 1_000_000,
    step: 1,
    display: 'stepper',
    default: TARGETS[n - 1] as number,
  },
  {
    key: `goal${n}Reward`,
    label: `Goal ${n}: what you do`,
    ...(n === 1 && { help: 'Shown next to the bar: what happens when the goal is reached.' }),
    group: 'Goals',
    type: 'text',
    placeholder: '20 push-ups',
    default: REWARDS[n - 1] as string,
  },
];

// #region settings
export const SETTINGS: SettingsSpec = {
  fields: [
    {
      key: 'goals',
      label: 'Goals in a row',
      help: 'When a goal is reached, the next one starts. Extra gifts count towards the next goal.',
      group: 'Goals',
      type: 'choice',
      display: 'segmented',
      options: [
        { value: '1', label: 'One goal' },
        { value: '2', label: 'Two goals' },
        { value: '3', label: 'Three goals' },
      ],
      default: '2',
    },
    ...goal(1),
    ...goal(2),
    ...goal(3),
    {
      key: 'afterLast',
      label: 'After the last goal',
      group: 'Goals',
      type: 'choice',
      display: 'list',
      options: [
        { value: 'repeat', label: 'Start again', help: 'The first goal comes back, from zero.' },
        { value: 'stay', label: 'Stay full', help: 'The bar stays full and says it is done.' },
      ],
      default: 'repeat',
    },
    {
      key: 'title',
      label: 'Title',
      help: 'The words above the bar.',
      group: 'Texts',
      type: 'text',
      placeholder: 'Gift goal',
      default: 'Gift goal',
    },
    {
      key: 'unit',
      label: 'What the numbers count',
      help: 'Shown after the numbers: coins, Roses, hearts…',
      group: 'Texts',
      type: 'text',
      placeholder: 'coins',
      default: 'coins',
    },
    {
      key: 'giftRules',
      label: 'What gifts count',
      help: 'Pick which gifts count towards the goal and how much. A rule for one gift wins over a coin range.',
      group: 'Gifts',
      type: 'gifts',
      actions: [...GIFT_ACTIONS],
      default: [...DEFAULT_GIFT_RULES],
    },
  ],
};
// #endregion settings

/** One goal: how much it needs and what the creator does at it. */
export interface Goal {
  target: number;
  reward: string;
}

/** Gift Goal's config for one match, from a creator's checked values. */
export interface GiftGoalConfig {
  goals: Goal[];
  afterLast: 'repeat' | 'stay';
  title: string;
  unit: string;
  rules: readonly GiftRule[];
}

const text = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
const target = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(v) : fallback;

export function configFromSettings(values: Readonly<SettingValues>): GiftGoalConfig {
  const count = Math.min(MAX_GOALS, Math.max(1, Number(values.goals ?? 2) || 2));
  const goals: Goal[] = [];
  for (let n = 1; n <= count; n++)
    goals.push({
      target: target(values[`goal${n}Target`], TARGETS[n - 1] as number),
      reward: text(values[`goal${n}Reward`], REWARDS[n - 1] as string),
    });
  return {
    goals,
    afterLast: values.afterLast === 'stay' ? 'stay' : 'repeat',
    title: text(values.title, 'Gift goal'),
    unit: text(values.unit, 'coins'),
    rules: values.giftRules === undefined ? DEFAULT_GIFT_RULES : giftRulesOf(values.giftRules),
  };
}
