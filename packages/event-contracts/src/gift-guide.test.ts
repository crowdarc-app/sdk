import { describe, expect, it } from 'vitest';
import {
  giftGuideFieldKey,
  giftGuideSetting,
  showsGiftGuide,
  withGiftGuideSetting,
} from './gift-guide.ts';
import type { Setting } from './settings.ts';
import { SettingsSpecSchema, settingDefaults, validateSettings } from './settings.ts';

const round: Setting = {
  key: 'roundSec',
  label: 'Round length',
  group: 'Rounds',
  type: 'duration',
  min: 60,
  max: 600,
  step: 30,
  display: 'seconds',
  default: 120,
};
const rules: Setting = {
  key: 'giftRules',
  label: 'What gifts do',
  group: 'Gift power',
  type: 'gifts',
  actions: [{ id: 'boost', label: 'Boost', help: 'A boost.', size: 'small' }],
  default: [{ when: { coinsFrom: 1 }, do: 'boost' }],
};
const tail: Setting = {
  key: 'snow',
  label: 'Snow',
  group: 'Look',
  type: 'toggle',
  default: true,
};

describe('the "Show gift guide on screen" setting', () => {
  it('is a valid toggle, on by default, with plain help', () => {
    expect(giftGuideSetting).toMatchObject({
      key: 'showGiftGuide',
      type: 'toggle',
      default: true,
      label: 'Show gift guide on screen',
    });
    expect(giftGuideSetting.help?.length).toBeLessThanOrEqual(200);
    const spec = { fields: withGiftGuideSetting([round]) };
    expect(SettingsSpecSchema.safeParse(spec).success).toBe(true);
    expect(settingDefaults(spec)).toEqual({ roundSec: 120, showGiftGuide: true });
    expect(showsGiftGuide(settingDefaults(spec), spec.fields)).toBe(true);
  });

  it('goes right after the gift rules, in their group, else at the end under "Gifts"', () => {
    const withRules = withGiftGuideSetting([round, rules, tail]);
    expect(withRules.map((f) => [f.key, f.group])).toEqual([
      ['roundSec', 'Rounds'],
      ['giftRules', 'Gift power'],
      ['showGiftGuide', 'Gift power'],
      ['snow', 'Look'],
    ]);
    expect(withGiftGuideSetting([round]).map((f) => [f.key, f.group])).toEqual([
      ['roundSec', 'Rounds'],
      ['showGiftGuide', 'Gifts'],
    ]);
  });

  it('never takes a key a game already owns, and is still found by its label', () => {
    const own: Setting = { ...tail, key: 'showGiftGuide', label: 'Show the guide bird' };
    const fields = withGiftGuideSetting([own]);
    expect(fields.map((f) => f.key)).toEqual(['showGiftGuide', 'showGiftGuide2']);
    expect(giftGuideFieldKey(fields)).toBe('showGiftGuide2');
    // The game's own value is left alone; only the platform's switch hides the guide.
    expect(showsGiftGuide({ showGiftGuide: false }, fields)).toBe(true);
    expect(showsGiftGuide({ showGiftGuide: true, showGiftGuide2: false }, fields)).toBe(false);
  });

  it('hides the guide only when turned off; values are checked like any toggle', () => {
    const spec = { fields: withGiftGuideSetting([rules]) };
    expect(showsGiftGuide({})).toBe(true);
    expect(showsGiftGuide({ showGiftGuide: true })).toBe(true);
    expect(showsGiftGuide({ showGiftGuide: false })).toBe(false);
    // A form without the switch (an overlay's) always shows its guide.
    expect(showsGiftGuide({ showGiftGuide: false }, [rules])).toBe(true);
    const off = validateSettings(spec, { showGiftGuide: false });
    expect(off.ok && off.values).toMatchObject({ showGiftGuide: false });
    // The gift rules are untouched by the switch.
    expect(off.ok && off.values.giftRules).toEqual(rules.default);
    expect(validateSettings(spec, { showGiftGuide: 'no' }).ok).toBe(false);
  });
});
