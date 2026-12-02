import { describe, expect, it } from 'vitest';
import { NameFilter } from './name-filter.ts';
import {
  type ListSetting,
  mergeSettings,
  repairSettings,
  type SettingsSpec,
  SettingsSpecSchema,
  settingDefaults,
  validateSettings,
} from './settings.ts';

const challenges: ListSetting = {
  key: 'challenges',
  label: 'Challenges',
  group: 'Dial',
  type: 'list',
  min: 2,
  max: 4,
  placeholder: 'A challenge',
  weight: { label: 'How often', min: 1, max: 5, default: 3, low: 'Rare', high: 'Often' },
  default: [
    { text: 'Sing', weight: 3 },
    { text: 'Dance', weight: 1 },
  ],
};
const spec: SettingsSpec = SettingsSpecSchema.parse({ fields: [challenges] });
const names = new NameFilter(['badword']);
const check = (value: unknown) => validateSettings(spec, { challenges: value }, { names });

describe('the list setting kind', () => {
  it('defaults to its lines', () => {
    expect(settingDefaults(spec)).toEqual({ challenges: challenges.default });
  });

  it('cleans each line like a text setting and fills in a missing weight', () => {
    const r = check([{ text: '  Ten   squats ', weight: 5 }, { text: 'Tell a joke' }]);
    expect(r).toEqual({
      ok: true,
      values: {
        challenges: [
          { text: 'Ten squats', weight: 5 },
          { text: 'Tell a joke', weight: 3 },
        ],
      },
    });
  });

  it('refuses links, blocked words, empty or long lines, bad weights and wrong counts', () => {
    const bad: [unknown, string][] = [
      ['Sing', 'must be a list of lines'],
      [[{ text: 'Only one' }], 'at least 2 lines'],
      [[1, 2, 3, 4, 5].map((n) => ({ text: `Line ${n}` })), 'at most 4 lines'],
      [[{ text: 'Sing' }, { text: '   ' }], 'line 2 is empty'],
      [[{ text: 'Sing' }, { text: 'visit example.com' }], 'cannot contain a link'],
      [[{ text: 'Sing' }, { text: 'say badword' }], 'cannot be shown on a stream'],
      [[{ text: 'Sing' }, { text: 'x'.repeat(61) }], 'at most 60 characters'],
      [[{ text: 'Sing', weight: 6 }, { text: 'Dance' }], 'from 1 to 5'],
      [[{ text: 'Sing', weight: 2.5 }, { text: 'Dance' }], 'from 1 to 5'],
      [[{ text: 'Sing', colour: 'red' }, { text: 'Dance' }], 'could not be read'],
    ];
    for (const [value, words] of bad) {
      const r = check(value);
      expect(r.ok, JSON.stringify(value)).toBe(false);
      if (!r.ok) expect(r.problems[0]?.message).toContain(words);
    }
  });

  it('refuses a weight on a list without weights', () => {
    const plain = SettingsSpecSchema.parse({
      fields: [{ ...challenges, weight: undefined, default: [{ text: 'A' }, { text: 'B' }] }],
    });
    expect(validateSettings(plain, { challenges: [{ text: 'A' }, { text: 'B' }] }).ok).toBe(true);
    expect(
      validateSettings(plain, { challenges: [{ text: 'A', weight: 2 }, { text: 'B' }] }).ok,
    ).toBe(false);
  });

  it('keeps the saved lines that can still be shown, or goes back to the default', () => {
    const kept = repairSettings(
      spec,
      { challenges: [{ text: 'Sing' }, { text: 'see example.com' }, { text: 'Hop', weight: 2 }] },
      { names },
    );
    expect(kept.values.challenges).toEqual([
      { text: 'Sing', weight: 3 },
      { text: 'Hop', weight: 2 },
    ]);
    expect(kept.notices[0]?.message).toContain('were kept');
    const lost = repairSettings(spec, { challenges: [{ text: 'example.com' }] }, { names });
    expect(lost.values.challenges).toEqual(challenges.default);
  });

  it('brings saved lines back as they were', () => {
    expect(mergeSettings(spec, { challenges: [{ text: 'Old', weight: 9 }, { nope: 1 }] })).toEqual({
      challenges: [{ text: 'Old', weight: 9 }],
    });
  });

  it('refuses a description whose default or limits do not hold', () => {
    const problems = (field: Record<string, unknown>) =>
      SettingsSpecSchema.safeParse({ fields: [{ ...challenges, ...field }] }).error?.issues.map(
        (i) => i.message,
      ) ?? [];
    expect(problems({ min: 3, max: 2 }).join()).toContain('max must be at least min');
    expect(problems({ default: [{ text: 'One', weight: 3 }] }).join()).toContain('default lines');
    expect(problems({ default: [{ text: 'A' }, { text: 'B' }] }).join()).toContain('every weight');
    expect(problems({ weight: { label: 'W', min: 3, max: 2, default: 3 } }).join()).toContain(
      'weight',
    );
    expect(problems({})).toEqual([]);
  });
});
