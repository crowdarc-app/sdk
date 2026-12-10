import { describe, expect, it } from 'vitest';
import { competitionFormatOf, competitionSetting } from './competition.ts';
import { GameManifestSchema } from './manifest.ts';
import { NameFilter } from './name-filter.ts';
import {
  formatDuration,
  MAX_SETTING_GROUPS,
  MAX_SETTINGS,
  mergeSettings,
  repairSettings,
  type Setting,
  type SettingsSpec,
  SettingsSpecSchema,
  settingDefaults,
  validateSettings,
} from './settings.ts';

/** One of each kind of setting, the way a game would describe them. */
const SPEC: SettingsSpec = {
  fields: [
    {
      key: 'roundSec',
      label: 'Round length',
      help: 'How long a round lasts.',
      group: 'Rounds',
      type: 'duration',
      min: 180,
      max: 1_800,
      step: 60,
      display: 'minutes',
      default: 900,
    },
    {
      key: 'winLine',
      label: 'Win line',
      group: 'Rounds',
      type: 'number',
      min: 50,
      max: 200,
      step: 10,
      unit: 'points',
      display: 'slider',
      default: 100,
    },
    {
      key: 'startMap',
      label: 'Starting map',
      group: 'Map',
      type: 'choice',
      display: 'cards',
      options: [
        { value: 'even', label: 'Even split' },
        { value: 'halves', label: 'Halves' },
        { value: 'neutral', label: 'All neutral' },
      ],
      default: 'even',
    },
    {
      key: 'gifts',
      label: 'Gifts make attacks stronger',
      group: 'Gifts',
      type: 'toggle',
      default: true,
    },
    {
      key: 'title',
      label: 'Title on the stream',
      group: 'Look',
      type: 'text',
      advanced: true,
      default: 'Global Siege',
    },
  ],
  presets: [{ id: 'short', label: 'Short', help: 'Quick rounds.', values: { roundSec: 300 } }],
};

const clone = (spec: SettingsSpec): SettingsSpec => JSON.parse(JSON.stringify(spec));
const ok = (input: unknown) => {
  const r = validateSettings(SPEC, input);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.values;
};
const problems = (input: unknown) => {
  const r = validateSettings(SPEC, input);
  if (r.ok) throw new Error(`accepted ${JSON.stringify(input)}`);
  return r.problems;
};

describe('a settings description', () => {
  it('validates as shown, and in a manifest', () => {
    expect(SettingsSpecSchema.safeParse(SPEC).success).toBe(true);
  });

  it.each<[string, (s: SettingsSpec) => unknown, RegExp]>([
    ['a key that is not camelCase', (s) => field(s, 0, { key: 'Round-length' }), /camelCase/],
    ['a label over 60 characters', (s) => field(s, 0, { label: 'x'.repeat(61) }), /label/],
    ['help over 200 characters', (s) => field(s, 0, { help: 'x'.repeat(201) }), /help/],
    ['the same key twice', (s) => field(s, 1, { key: 'roundSec' }), /used by two settings/],
    ['min above max', (s) => field(s, 1, { min: 300 }), /max must be greater than min/],
    ['a default out of range', (s) => field(s, 0, { default: 60 }), /outside min\.\.max/],
    ['a default off the step', (s) => field(s, 1, { default: 105 }), /not on a step/],
    ['a step wider than the range', (s) => field(s, 1, { step: 500 }), /step is larger/],
    ['a fractional duration', (s) => field(s, 0, { step: 1.5 }), /int|integer/i],
    ['one option', (s) => field(s, 2, { options: [{ value: 'a', label: 'A' }] }), /options/],
    [
      'an option listed twice',
      (s) =>
        field(s, 2, {
          options: [
            { value: 'a', label: 'A' },
            { value: 'a', label: 'B' },
          ],
          default: 'a',
        }),
      /listed twice/,
    ],
    ['a default that is not an option', (s) => field(s, 2, { default: 'x' }), /not one of/],
    ['a text default with a link', (s) => field(s, 4, { default: 'see x.com' }), /clean text/],
    ['an unknown kind', (s) => field(s, 3, { type: 'slider' }), /type|Invalid/],
    ['an unknown property', (s) => field(s, 3, { colour: 'red' }), /colour|Unrecognized/],
    [
      'a preset of a setting that does not exist',
      (s) => ({ ...s, presets: [{ id: 'p', label: 'P', help: 'P.', values: { nope: 1 } }] }),
      /not a setting/,
    ],
    [
      'a preset value out of range',
      (s) => ({ ...s, presets: [{ id: 'p', label: 'P', help: 'P.', values: { roundSec: 5 } }] }),
      /between/,
    ],
  ])('refuses %s', (_name, change, message) => {
    const r = SettingsSpecSchema.safeParse(change(clone(SPEC)));
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')).toMatch(
      message,
    );
  });

  it(`allows at most ${MAX_SETTINGS} settings and ${MAX_SETTING_GROUPS} groups`, () => {
    const toggle = (i: number, group: string): Setting => ({
      key: `flag${i}`,
      label: `Flag ${i}`,
      group,
      type: 'toggle',
      default: false,
    });
    const many = (n: number, groups: number) => ({
      fields: Array.from({ length: n }, (_, i) => toggle(i, `G${i % groups}`)),
    });
    expect(SettingsSpecSchema.safeParse(many(MAX_SETTINGS, MAX_SETTING_GROUPS)).success).toBe(true);
    expect(SettingsSpecSchema.safeParse(many(MAX_SETTINGS + 1, 1)).success).toBe(false);
    const groups = SettingsSpecSchema.safeParse(many(12, MAX_SETTING_GROUPS + 1));
    expect(groups.error?.issues[0]?.message).toMatch(/7 groups; at most 6/);
  });

  it('is optional in a manifest, and checked when present', () => {
    const manifest = {
      schemaVersion: 1,
      gameId: 'demo-game',
      name: 'Demo',
      version: '1.0.0',
      sdkVersion: '^0.1.0',
      author: { id: 'a', displayName: 'A' },
      renderers: ['web'],
      supportedInputTypes: ['comment'],
      capabilities: [],
      entrypoint: './x',
      clientBundle: './y',
      permissions: [],
    };
    expect(GameManifestSchema.safeParse(manifest).success).toBe(true);
    expect(GameManifestSchema.safeParse({ ...manifest, settings: SPEC }).success).toBe(true);
    const bad = GameManifestSchema.safeParse({
      ...manifest,
      settings: field(clone(SPEC), 0, { default: 1 }),
    });
    expect(bad.error?.issues[0]?.path).toEqual(['settings', 'fields', 0, 'default']);
  });
});

function field(spec: SettingsSpec, i: number, patch: Record<string, unknown>): unknown {
  const fields = [...spec.fields] as Record<string, unknown>[];
  fields[i] = { ...fields[i], ...patch };
  return { ...spec, fields };
}

describe('validateSettings', () => {
  it('fills every missing setting with its default', () => {
    expect(ok({})).toEqual(settingDefaults(SPEC));
    expect(ok(undefined)).toEqual(settingDefaults(SPEC));
    expect(ok(null)).toEqual(settingDefaults(SPEC));
    expect(ok({ roundSec: 300 })).toEqual({ ...settingDefaults(SPEC), roundSec: 300 });
  });

  it('accepts the bounds and every step between them', () => {
    expect(ok({ roundSec: 180, winLine: 50 })).toMatchObject({ roundSec: 180, winLine: 50 });
    expect(ok({ roundSec: 1_800, winLine: 200 })).toMatchObject({ roundSec: 1_800, winLine: 200 });
    for (let v = 180; v <= 1_800; v += 60) expect(ok({ roundSec: v }).roundSec).toBe(v);
  });

  it('refuses values out of range or off the step, in plain words', () => {
    expect(problems({ roundSec: 120 })).toEqual([
      {
        key: 'roundSec',
        message: '“Round length” must be between 3 minutes and 30 minutes.',
        code: 'duration_range',
        values: { label: 'Round length', min: 180, max: 1_800 },
      },
    ]);
    expect(problems({ roundSec: 1_860 })[0]?.message).toMatch(/between 3 minutes and 30 minutes/);
    expect(problems({ roundSec: 190 })[0]?.message).toBe(
      '“Round length” goes up in steps of 1 minute.',
    );
    expect(problems({ winLine: 205 })[0]?.message).toBe(
      '“Win line” must be between 50 points and 200 points.',
    );
    expect(problems({ winLine: 55 })[0]?.message).toBe('“Win line” goes up in steps of 10.');
  });

  it('refuses the wrong kind of value', () => {
    expect(problems({ roundSec: '900' })[0]?.message).toMatch(/whole number of seconds/);
    expect(problems({ roundSec: 900.5 })[0]?.message).toMatch(/whole number of seconds/);
    expect(problems({ winLine: Number.NaN })[0]?.message).toMatch(/must be a number/);
    expect(problems({ winLine: null })[0]?.message).toMatch(/must be a number/);
    expect(problems({ startMap: 'Even' })[0]?.message).toBe(
      '“Starting map” must be one of: Even split, Halves, All neutral.',
    );
    expect(problems({ gifts: 'yes' })[0]?.message).toBe(
      '“Gifts make attacks stronger” must be on or off.',
    );
    expect(problems({ title: 7 })[0]?.message).toMatch(/must be text/);
  });

  it('refuses a setting the game does not have', () => {
    expect(problems({ roundSec: 300, roundMinutes: 5 })).toEqual([
      {
        key: 'roundMinutes',
        message: 'This game has no setting called “roundMinutes”.',
        code: 'unknown_setting',
        values: { key: 'roundMinutes' },
      },
    ]);
    // An inherited name is not a setting either.
    expect(problems(JSON.parse('{"__proto__": 1}'))[0]?.key).toBe('__proto__');
    expect(problems({ ['x'.repeat(500)]: 1 })[0]?.key).toHaveLength(64);
  });

  it('reports every problem at once', () => {
    expect(problems({ roundSec: 1, winLine: 1, startMap: 'x', extra: true })).toHaveLength(4);
  });

  it('refuses input that is not a list of names and values', () => {
    for (const input of [[], 'roundSec=300', 7, true])
      expect(problems(input)).toEqual([
        { key: '', message: 'Settings must be a list of names and values.', code: 'not_settings' },
      ]);
  });

  it('cleans text, and refuses links, blocked words and long text', () => {
    expect(ok({ title: '  Team​   Red  ' }).title).toBe('Team Red');
    expect(ok({ title: '' }).title).toBe('');
    for (const link of [
      'https://x.y',
      'join at www.example',
      'go to example.com',
      'shop.gg now',
      'evil (dot) com',
      'ftp://files',
    ])
      expect(problems({ title: link })[0]?.message, link).toMatch(/cannot contain a link/);
    // Ordinary sentences with dots are fine.
    expect(ok({ title: 'Red wins. In style.' }).title).toBe('Red wins. In style.');
    expect(problems({ title: 'x'.repeat(61) })[0]?.message).toMatch(/at most 60 characters/);
    const names = new NameFilter(['*badword*']);
    const r = validateSettings(SPEC, { title: 'The b4dw0rd team' }, { names });
    expect(r.ok ? null : r.problems[0]?.message).toMatch(/cannot be shown on a stream/);
    expect(validateSettings(SPEC, { title: 'The b4dw0rd team' }).ok).toBe(true);
  });

  it('survives random input (seeded fuzz): never throws, accepts only allowed values', () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1_103_515_245 + 12_345) >>> 0;
      return seed / 2 ** 32;
    };
    const anyValue = (): unknown => {
      const r = rand();
      if (r < 0.25) return Math.round((rand() - 0.2) * 2_500);
      if (r < 0.35) return rand() * 1_000;
      if (r < 0.5) return ['even', 'halves', 'neutral', 'x', ''][Math.floor(rand() * 5)];
      if (r < 0.6) return rand() < 0.5;
      if (r < 0.7) return null;
      if (r < 0.8) return [1];
      return 'text '.repeat(Math.floor(rand() * 20));
    };
    const keys = [...SPEC.fields.map((s) => s.key), 'other'];
    for (let i = 0; i < 2_000; i += 1) {
      const input: Record<string, unknown> = {};
      for (const k of keys) if (rand() < 0.5) input[k] = anyValue();
      const r = validateSettings(SPEC, input);
      if (!r.ok) {
        expect(r.problems.length).toBeGreaterThan(0);
        continue;
      }
      expect(Object.keys(r.values).sort()).toEqual(SPEC.fields.map((s) => s.key).sort());
      const v = r.values;
      expect(v.roundSec).toBeGreaterThanOrEqual(180);
      expect(v.roundSec).toBeLessThanOrEqual(1_800);
      expect(((v.roundSec as number) - 180) % 60).toBe(0);
      expect(['even', 'halves', 'neutral']).toContain(v.startMap);
      expect(typeof v.gifts).toBe('boolean');
      expect(Array.from(v.title as string).length).toBeLessThanOrEqual(60);
      // Valid values validate again to themselves.
      expect(validateSettings(SPEC, v)).toEqual({ ok: true, values: v });
    }
  });
});

describe('repairSettings', () => {
  it('keeps what is still allowed and puts the rest back to its default, with a notice', () => {
    const r = repairSettings(SPEC, { roundSec: 60, winLine: 150, gone: true, startMap: 'halves' });
    expect(r.values).toEqual({ ...settingDefaults(SPEC), winLine: 150, startMap: 'halves' });
    expect(r.notices.map((n) => n.key).sort()).toEqual(['gone', 'roundSec']);
    expect(r.notices.find((n) => n.key === 'roundSec')?.message).toMatch(
      /between 3 minutes and 30 minutes\. It is back to its default for now\./,
    );
  });

  it('starts from the defaults when nothing (or nothing readable) was saved', () => {
    expect(repairSettings(SPEC, undefined)).toEqual({
      values: settingDefaults(SPEC),
      notices: [],
    });
    expect(repairSettings(SPEC, 'garbage').notices).toHaveLength(1);
  });
});

describe('mergeSettings', () => {
  it('brings back saved values of the right kind even out of range, and ignores the rest', () => {
    expect(
      mergeSettings(SPEC, { roundSec: 60, winLine: 'x', startMap: 'halves', other: 1 }),
    ).toEqual({ ...settingDefaults(SPEC), roundSec: 60, startMap: 'halves' });
    expect(mergeSettings(SPEC, null)).toEqual(settingDefaults(SPEC));
  });
});

describe('formatDuration', () => {
  it.each([
    [1, '1 second'],
    [45, '45 seconds'],
    [60, '1 minute'],
    [90, '90 seconds'],
    [150, '2 min 30 s'],
    [900, '15 minutes'],
  ])('%i s is %s', (sec, words) => {
    expect(formatDuration(sec)).toBe(words);
  });
});

it('validates an opted-in competition field and keeps the configured fallback for old settings', () => {
  const field = competitionSetting({
    group: 'Rules',
    soloHelp: 'Individual wins',
    teamsHelp: 'Team wins',
    default: 'teams',
  });
  expect(SettingsSpecSchema.safeParse({ fields: [field] }).success).toBe(true);
  for (const invalid of [
    { ...field, key: 'side' },
    { ...field, options: field.options.slice(1) },
  ]) {
    expect(SettingsSpecSchema.safeParse({ fields: [invalid] }).success).toBe(false);
  }
  expect(competitionFormatOf({}, 'teams')).toBe('teams');
  expect(competitionFormatOf({ mode: 'obsolete' })).toBe('solo');
});
