import { describe, expect, it } from 'vitest';
import {
  clampGiftAmount,
  describeGiftWhen,
  type GiftActionSpec,
  type GiftRule,
  GiftRuleSchema,
  giftGuide,
  giftRuleProblems,
  giftRulesOf,
  MAX_GIFT_RULES,
  resolveGift,
} from './gift-rules.ts';
import { NameFilter } from './name-filter.ts';
import { SessionSettingsMessageSchema } from './protocol.ts';
import {
  type GiftsSetting,
  mergeSettings,
  repairSettings,
  type SettingsSpec,
  SettingsSpecSchema,
  settingDefaults,
  validateSettings,
} from './settings.ts';

const ACTIONS: GiftActionSpec[] = [
  {
    id: 'pull',
    label: 'Pull',
    help: 'Pulls the rope for your team.',
    size: 'small',
    needsTeam: true,
  },
  {
    id: 'add-time',
    label: 'Add time',
    help: 'Adds time to the round.',
    size: 'medium',
    amount: { label: 'Seconds to add', min: 5, max: 60, step: 5, default: 10, unit: 's' },
  },
  {
    id: 'rocket',
    label: 'Rocket',
    help: 'A rocket for your team.',
    size: 'big',
    amount: { label: 'Rockets', min: 1, max: 3, step: 1, default: 1 },
  },
];

const RULES: GiftRule[] = [
  { when: { gift: '5655', name: 'Rose', coins: 1 }, do: 'add-time', amount: 20 },
  { when: { coinsFrom: 1, coinsTo: 99 }, do: 'pull' },
  { when: { coinsFrom: 100 }, do: 'rocket', amount: 2 },
  { when: { coinsFrom: 1_000 }, do: 'thanks' },
];

const gift = (giftId: string, coinValue: number, giftName = 'Something') => ({
  giftId,
  giftName,
  coinValue,
});

const FIELD: GiftsSetting = {
  key: 'gifts',
  label: 'What gifts do',
  help: 'Pick which gift does what.',
  group: 'Gifts',
  type: 'gifts',
  actions: ACTIONS,
  default: RULES,
};
const SPEC: SettingsSpec = { fields: [FIELD] };

describe('resolveGift', () => {
  it('a rule for one gift wins over any coin range', () => {
    expect(resolveGift(RULES, gift('5655', 1, 'Rose'), ACTIONS)).toEqual({
      action: 'add-time',
      amount: 20,
      size: 'medium',
      rule: 0,
    });
  });

  it('falls back to the name when the provider id differs (case and spacing aside)', () => {
    expect(resolveGift(RULES, gift('rose-sim', 1, 'rose'), ACTIONS)?.rule).toBe(0);
    expect(resolveGift(RULES, gift('rose-sim', 1, 'R O-S_E'), ACTIONS)?.rule).toBe(0);
    // Without a name, only the id matches: a 1-coin gift falls in the range.
    expect(resolveGift(RULES, { giftId: 'x', coinValue: 1 }, ACTIONS)?.action).toBe('pull');
  });

  it('checks ranges from the most coins down', () => {
    expect(resolveGift(RULES, gift('a', 5), ACTIONS)?.action).toBe('pull');
    expect(resolveGift(RULES, gift('a', 99), ACTIONS)?.action).toBe('pull');
    expect(resolveGift(RULES, gift('a', 100), ACTIONS)).toMatchObject({
      action: 'rocket',
      amount: 2,
    });
    expect(resolveGift(RULES, gift('a', 999), ACTIONS)?.action).toBe('rocket');
    // 1,000 and up: both "100+" and "1,000+" cover it; the one from more coins wins.
    expect(resolveGift(RULES, gift('a', 30_000), ACTIONS)).toEqual({
      action: 'thanks',
      amount: 0,
      size: 'big',
      rule: 3,
    });
  });

  it('ranges from the same coins: the narrower first, whatever the list order', () => {
    const rules: GiftRule[] = [
      { when: { coinsFrom: 10 }, do: 'rocket' },
      { when: { coinsFrom: 10, coinsTo: 49 }, do: 'pull' },
    ];
    expect(resolveGift(rules, gift('a', 20), ACTIONS)?.action).toBe('pull');
    expect(resolveGift(rules, gift('a', 50), ACTIONS)?.action).toBe('rocket');
    expect(resolveGift([...rules].reverse(), gift('a', 20), ACTIONS)?.action).toBe('pull');
  });

  it('null when no rule covers the gift', () => {
    expect(resolveGift(RULES, gift('a', 0), ACTIONS)).toBeNull();
    expect(resolveGift([], gift('a', 100), ACTIONS)).toBeNull();
    expect(
      resolveGift([{ when: { coinsFrom: 10, coinsTo: 20 }, do: 'pull' }], gift('a', 21), ACTIONS),
    ).toBeNull();
  });

  it('thanks: no effect, sized by the coins', () => {
    const thanks: GiftRule[] = [{ when: { coinsFrom: 1 }, do: 'thanks' }];
    expect(resolveGift(thanks, gift('a', 1), ACTIONS)).toMatchObject({ amount: 0, size: 'small' });
    expect(resolveGift(thanks, gift('a', 100), ACTIONS)).toMatchObject({ size: 'medium' });
    expect(resolveGift(thanks, gift('a', 1_000), ACTIONS)).toMatchObject({ size: 'big' });
  });

  it('clamps amounts to the action and puts them on its step', () => {
    const at = (amount: number) =>
      resolveGift([{ when: { coinsFrom: 1 }, do: 'add-time', amount }], gift('a', 1), ACTIONS)
        ?.amount;
    expect(at(9_999)).toBe(60);
    expect(at(-3)).toBe(5);
    expect(at(12)).toBe(10);
    expect(at(13)).toBe(15);
    expect(at(Number.NaN)).toBe(10);
    // An action without an amount: 1, whatever the rule says.
    expect(
      resolveGift([{ when: { coinsFrom: 1 }, do: 'pull', amount: 50 }], gift('a', 1), ACTIONS)
        ?.amount,
    ).toBe(1);
    expect(clampGiftAmount({ label: 'x', min: 0, max: 1, step: 0.1, default: 0.5 }, 0.3)).toBe(0.3);
    expect(clampGiftAmount({ label: 'x', min: 1, max: 10, step: 4, default: 1 }, 10)).toBe(9);
  });

  it('skips a rule whose action the game does not have', () => {
    const rules: GiftRule[] = [
      { when: { gift: '5655', name: 'Rose' }, do: 'laser' },
      { when: { coinsFrom: 1 }, do: 'pull' },
    ];
    expect(resolveGift(rules, gift('5655', 1, 'Rose'), ACTIONS)).toMatchObject({
      action: 'pull',
      rule: 1,
    });
  });

  it('giftRulesOf reads a setting value as a list', () => {
    expect(giftRulesOf(RULES)).toBe(RULES);
    expect(giftRulesOf(3)).toEqual([]);
    expect(giftRulesOf(undefined)).toEqual([]);
  });
});

describe('giftGuide', () => {
  it('one row per rule, in the creator order, in words', () => {
    expect(giftGuide(RULES, ACTIONS)).toEqual([
      {
        when: 'Rose',
        gift: 'Rose',
        coins: 1,
        does: 'Add time 20 s',
        action: 'add-time',
        amount: 20,
        size: 'medium',
      },
      {
        when: '1–99 coins',
        coins: 1,
        coinsTo: 99,
        does: 'Pull',
        action: 'pull',
        amount: 1,
        size: 'small',
      },
      {
        when: '100+ coins',
        coins: 100,
        does: 'Rocket ×2',
        action: 'rocket',
        amount: 2,
        size: 'big',
      },
      {
        when: '1,000+ coins',
        coins: 1_000,
        does: 'Thank you',
        action: 'thanks',
        amount: 0,
        size: 'big',
      },
    ]);
  });

  it('leaves out rules the game cannot act on, and clamps amounts', () => {
    const rows = giftGuide(
      [
        { when: { coinsFrom: 1 }, do: 'laser' },
        { when: { coinsFrom: 1 }, do: 'add-time', amount: 600 },
      ],
      ACTIONS,
    );
    expect(rows).toEqual([
      expect.objectContaining({ when: 'Any gift', does: 'Add time 60 s', amount: 60 }),
    ]);
  });

  it('every row fits the stream message', () => {
    const rows = giftGuide(RULES, ACTIONS);
    expect(
      SessionSettingsMessageSchema.safeParse({
        type: 'session.settings',
        schemaVersion: 1,
        sessionId: 's1',
        serverTime: '2026-11-19T10:00:00.000Z',
        calm: false,
        giftGuide: rows,
      }).success,
    ).toBe(true);
  });

  it('describes coin ranges plainly', () => {
    expect(describeGiftWhen({ coinsFrom: 0 })).toBe('Any gift');
    expect(describeGiftWhen({ coinsFrom: 1 })).toBe('Any gift');
    expect(describeGiftWhen({ coinsFrom: 1, coinsTo: 1 })).toBe('1 coin');
    expect(describeGiftWhen({ coinsFrom: 5, coinsTo: 5 })).toBe('5 coins');
    expect(describeGiftWhen({ coinsFrom: 10, coinsTo: 99 })).toBe('10–99 coins');
    expect(describeGiftWhen({ coinsFrom: 10_000 })).toBe('10,000+ coins');
  });
});

describe('giftRuleProblems', () => {
  const problems = (rules: unknown[]) =>
    giftRuleProblems(rules as GiftRule[], ACTIONS).map((p) => p.message);

  it('the example rules are fine', () => {
    expect(problems(RULES)).toEqual([]);
  });

  it('refuses an action the game does not have', () => {
    expect(problems([{ when: { coinsFrom: 1 }, do: 'laser' }])).toEqual([
      'Rule 1 (Any gift): “laser” is not something gifts can do in this game.',
    ]);
  });

  it('refuses amounts out of range, off the step, or where there is none', () => {
    expect(problems([{ when: { coinsFrom: 1 }, do: 'add-time', amount: 61 }])).toEqual([
      'Rule 1 (Any gift): Seconds to add must be between 5 and 60.',
    ]);
    expect(problems([{ when: { coinsFrom: 1 }, do: 'add-time', amount: 7 }])).toEqual([
      'Rule 1 (Any gift): Seconds to add goes up in steps of 5.',
    ]);
    expect(problems([{ when: { coinsFrom: 1 }, do: 'pull', amount: 2 }])).toEqual([
      'Rule 1 (Any gift): “Pull” has no amount to set.',
    ]);
    expect(problems([{ when: { coinsFrom: 1 }, do: 'thanks', amount: 2 }])).toEqual([
      'Rule 1 (Any gift): a thank-you has no amount.',
    ]);
  });

  it('refuses two rules for the same gift or the same coins, and upside-down ranges', () => {
    expect(
      problems([
        { when: { gift: '5655', name: 'Rose' }, do: 'pull' },
        { when: { gift: '5655', name: 'Rose' }, do: 'rocket' },
      ]),
    ).toEqual(['Rule 2 (Rose): Rose already has rule 1.']);
    expect(
      problems([
        { when: { coinsFrom: 10 }, do: 'pull' },
        { when: { coinsFrom: 10 }, do: 'rocket' },
      ]),
    ).toEqual(['Rule 2 (10+ coins): rule 1 already covers these coins.']);
    expect(problems([{ when: { coinsFrom: 10, coinsTo: 5 }, do: 'pull' }])).toEqual([
      'Rule 1 (10–5 coins): the top of the coin range is below its bottom.',
    ]);
  });

  it(`at most ${MAX_GIFT_RULES} rules`, () => {
    const many = Array.from({ length: MAX_GIFT_RULES + 1 }, (_, i) => ({
      when: { coinsFrom: i + 1, coinsTo: i + 1 },
      do: 'pull',
    }));
    expect(problems(many)).toEqual([`At most ${MAX_GIFT_RULES} gift rules.`]);
    expect(problems(many.slice(0, MAX_GIFT_RULES))).toEqual([]);
  });

  it('a rule has a gift or a coin range, never both and never neither', () => {
    expect(GiftRuleSchema.safeParse({ when: { coinsFrom: 1 }, do: 'pull' }).success).toBe(true);
    expect(GiftRuleSchema.safeParse({ when: {}, do: 'pull' }).success).toBe(false);
    expect(
      GiftRuleSchema.safeParse({ when: { gift: '1', name: 'Rose', coinsFrom: 1 }, do: 'pull' })
        .success,
    ).toBe(false);
  });
});

describe('the gifts setting', () => {
  it('a game declares it like any other setting', () => {
    expect(SettingsSpecSchema.safeParse(SPEC).success).toBe(true);
    expect(settingDefaults(SPEC)).toEqual({ gifts: RULES });
  });

  it('validateSettings checks every rule against the actions', () => {
    expect(validateSettings(SPEC, { gifts: RULES })).toEqual({
      ok: true,
      values: { gifts: RULES },
    });
    expect(validateSettings(SPEC, { gifts: [] })).toEqual({ ok: true, values: { gifts: [] } });
    expect(validateSettings(SPEC, { gifts: [{ when: { coinsFrom: 1 }, do: 'laser' }] })).toEqual({
      ok: false,
      problems: [
        {
          key: 'gifts',
          message:
            '“What gifts do”: Rule 1 (Any gift): “laser” is not something gifts can do in this game.',
          code: 'unknown_action',
          values: { label: 'What gifts do', rule: 1, when: 'Any gift', action: 'laser' },
        },
      ],
    });
    expect(validateSettings(SPEC, { gifts: 'rocket' })).toMatchObject({
      ok: false,
      problems: [{ key: 'gifts', message: '“What gifts do” must be a list of rules.' }],
    });
    expect(
      validateSettings(SPEC, { gifts: [{ when: { coinsFrom: 'x' }, do: 'pull' }] }),
    ).toMatchObject({
      ok: false,
      problems: [{ message: '“What gifts do”, rule 1: this rule could not be read.' }],
    });
    const many = Array.from({ length: MAX_GIFT_RULES + 1 }, (_, i) => ({
      when: { coinsFrom: i + 1, coinsTo: i + 1 },
      do: 'pull',
    }));
    expect(validateSettings(SPEC, { gifts: many }).ok).toBe(false);
  });

  it('gift names are text shown on the stream: cleaned, no links, no blocked words', () => {
    const names = new NameFilter(['badword']);
    const one = (name: string) =>
      validateSettings(SPEC, { gifts: [{ when: { gift: '1', name }, do: 'pull' }] }, { names });
    expect(one('  Rose ​ ')).toEqual({
      ok: true,
      values: { gifts: [{ when: { gift: '1', name: 'Rose' }, do: 'pull' }] },
    });
    expect(one('www.example.com').ok).toBe(false);
    expect(one('badword').ok).toBe(false);
  });

  it('repairSettings keeps the rules that still work', () => {
    const saved = {
      gifts: [
        { when: { coinsFrom: 1 }, do: 'pull' },
        { when: { coinsFrom: 100 }, do: 'laser' },
        { when: { coinsFrom: 1 }, do: 'rocket' },
      ],
    };
    const { values, notices } = repairSettings(SPEC, saved);
    expect(values).toEqual({ gifts: [{ when: { coinsFrom: 1 }, do: 'pull' }] });
    expect(notices).toHaveLength(1);
    expect(notices[0]?.message).toMatch(/The rules that still work were kept\.$/);
    expect(repairSettings(SPEC, { gifts: 3 }).values).toEqual({ gifts: RULES });
  });

  it('mergeSettings keeps every rule of the right shape', () => {
    expect(
      mergeSettings(SPEC, {
        gifts: [{ when: { coinsFrom: 1 }, do: 'pull', amount: 99 }, { nope: true }],
      }),
    ).toEqual({ gifts: [{ when: { coinsFrom: 1 }, do: 'pull', amount: 99 }] });
    expect(mergeSettings(SPEC, { gifts: 'x' })).toEqual({ gifts: RULES });
  });

  it('refuses a bad description: thanks declared, ids twice, bad amounts, bad defaults', () => {
    const bad = (field: Partial<GiftsSetting>) =>
      SettingsSpecSchema.safeParse({ fields: [{ ...FIELD, ...field }] }).error?.issues.map(
        (i) => i.message,
      );
    expect(
      bad({ actions: [{ id: 'thanks', label: 'Thanks', help: 'x', size: 'small' }], default: [] }),
    ).toEqual(['"gifts": "thanks" is every game\'s own action: do not declare it']);
    expect(bad({ actions: [ACTIONS[0] as GiftActionSpec, ACTIONS[0] as GiftActionSpec] })).toEqual([
      '"gifts": "pull" is used twice',
    ]);
    expect(
      bad({
        actions: [
          {
            id: 'a',
            label: 'A',
            help: 'x',
            size: 'small',
            amount: { label: 'n', min: 1, max: 10, step: 1, default: 11 },
          },
        ],
        default: [],
      }),
    ).toEqual(['"gifts": "a": the default is outside min..max']);
    expect(bad({ default: [{ when: { coinsFrom: 1 }, do: 'laser' }] })).toEqual([
      '"gifts": the default rules: “What gifts do”: Rule 1 (Any gift): “laser” is not something gifts can do in this game.',
    ]);
    expect(
      SettingsSpecSchema.safeParse({ fields: [FIELD, { ...FIELD, key: 'moreGifts' }] }).error
        ?.issues[0]?.message,
    ).toBe('"moreGifts": a game has at most one "gifts" setting');
  });

  it('a preset can set gift rules', () => {
    const presets = [
      {
        id: 'calm',
        label: 'Calm',
        help: 'Gifts only say thanks.',
        values: { gifts: [{ when: { coinsFrom: 1 }, do: 'thanks' }] },
      },
    ];
    expect(SettingsSpecSchema.safeParse({ ...SPEC, presets }).success).toBe(true);
    expect(
      SettingsSpecSchema.safeParse({
        ...SPEC,
        presets: [{ ...presets[0], values: { gifts: [{ when: { coinsFrom: 1 }, do: 'laser' }] } }],
      }).success,
    ).toBe(false);
  });
});
