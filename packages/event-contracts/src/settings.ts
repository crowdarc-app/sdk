import { z } from 'zod';
import {
  GIFT_CAPTION_MAX,
  GIFT_NAME_MAX,
  GiftActionSpecSchema,
  type GiftRule,
  GiftRuleSchema,
  GiftRulesSchema,
  giftActionProblems,
  giftRuleProblems,
  isGiftById,
  MAX_GIFT_ACTIONS,
  MAX_GIFT_RULES,
} from './gift-rules.ts';
import { NameFilter } from './name-filter.ts';
import { sanitizeText } from './profile.ts';

/**
 * Game settings a creator can change (ADR-020, SDK proposal P12). A game describes its settings
 * in its manifest as plain JSON: what each one is called, what it does in plain words, which
 * values it allows and its default. From that one description the platform validates a creator's
 * choice (here, on the server and in the app alike), draws the settings form, saves a creator's
 * values per game, and hands the game the checked values when a match is created.
 *
 * Seven kinds of setting:
 * - `number`: a number between `min` and `max` in steps of `step`, drawn as a slider or a stepper;
 * - `duration`: a length of time in whole seconds, shown in minutes or seconds;
 * - `choice`: one of 2–8 named options, drawn as cards, a segmented control or a list;
 * - `toggle`: on or off;
 * - `text`: up to 60 characters shown on the stream, so cleaned (`sanitizeText`), checked by the
 *   display-name word filter, and never a link;
 * - `gifts`: which gift does what (ADR-034): the game declares the actions a gift can trigger,
 *   the value is the creator's rules (`GiftRule[]`, at most 24). At most one per game;
 * - `list`: a few short lines the creator writes (a dial's challenges, ADR-035 addendum): 1 to 12,
 *   each checked like `text`, each with a whole-number weight when the setting asks for one.
 *
 * Settings are grouped (at most 6 groups, at most 30 settings) and may be marked `advanced`
 * (folded away by default). Presets are named sets of values a creator can start from.
 */

/** Most settings one game can have. */
export const MAX_SETTINGS = 30;
/** Most groups the settings of one game can be shown in. */
export const MAX_SETTING_GROUPS = 6;
/** Most presets one game can offer. */
export const MAX_PRESETS = 8;
/** Longest `text` value, in code points. */
export const SETTING_TEXT_MAX = 60;
/** Longest duration a setting can describe: one day, in seconds. */
export const MAX_DURATION_SEC = 86_400;

const KEY = /^[a-z][a-zA-Z0-9]{0,39}$/;
const VALUE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

const Label = z.string().min(1).max(60);
const Help = z.string().min(1).max(200);

const common = {
  /** camelCase, 1–40 characters: the name the value goes by (`roundSec`, `startMap`). */
  key: z.string().regex(KEY, 'must be camelCase: a lower-case letter, then letters and digits'),
  /** What the creator reads, in plain words: at most 60 characters. */
  label: Label,
  /** One or two sentences on what changes when it changes: at most 200 characters. */
  help: Help.optional(),
  /** The group it is shown in (its heading), at most 40 characters. */
  group: z.string().min(1).max(40),
  /** Folded away under "More settings" until the creator opens it. */
  advanced: z.boolean().optional(),
};

export const NumberSettingSchema = z.strictObject({
  ...common,
  type: z.literal('number'),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  /** Shown after the value, at most 12 characters (`%`, `points`). */
  unit: z.string().min(1).max(12).optional(),
  display: z.enum(['slider', 'stepper']),
  default: z.number(),
});
export type NumberSetting = z.infer<typeof NumberSettingSchema>;

export const DurationSettingSchema = z.strictObject({
  ...common,
  type: z.literal('duration'),
  /** Whole seconds, 1 second to one day. */
  min: z.number().int().min(1).max(MAX_DURATION_SEC),
  max: z.number().int().min(1).max(MAX_DURATION_SEC),
  step: z.number().int().min(1),
  /** How the form shows the value. The value itself is always in seconds. */
  display: z.enum(['minutes', 'seconds']),
  default: z.number().int(),
});
export type DurationSetting = z.infer<typeof DurationSettingSchema>;

export const ChoiceOptionSchema = z.strictObject({
  /** lower-case letters, digits and `-`, at most 40 characters: what the game receives. */
  value: z.string().regex(VALUE_ID, 'lower-case letters, digits and -'),
  label: Label,
  help: Help.optional(),
});
export type ChoiceOption = z.infer<typeof ChoiceOptionSchema>;

export const ChoiceSettingSchema = z.strictObject({
  ...common,
  type: z.literal('choice'),
  options: z.array(ChoiceOptionSchema).min(2).max(8),
  display: z.enum(['cards', 'segmented', 'list']),
  default: z.string(),
});
export type ChoiceSetting = z.infer<typeof ChoiceSettingSchema>;

export const ToggleSettingSchema = z.strictObject({
  ...common,
  type: z.literal('toggle'),
  /** What on and off mean here ("Stronger", "Off"). Default: On and Off. */
  labels: z
    .strictObject({ on: z.string().min(1).max(24), off: z.string().min(1).max(24) })
    .optional(),
  default: z.boolean(),
});
export type ToggleSetting = z.infer<typeof ToggleSettingSchema>;

export const TextSettingSchema = z.strictObject({
  ...common,
  type: z.literal('text'),
  /** Shown in the empty field, at most 60 characters. */
  placeholder: z.string().min(1).max(SETTING_TEXT_MAX).optional(),
  default: z.string().max(SETTING_TEXT_MAX),
});
export type TextSetting = z.infer<typeof TextSettingSchema>;

/** Most lines a `list` setting holds. */
export const MAX_LIST_ITEMS = 12;
/** Highest weight a `list` line can have. */
export const MAX_LIST_WEIGHT = 100;

/** One line of a `list` value: text like a `text` setting, and its weight when the setting has one. */
export const ListItemSchema = z.strictObject({
  text: z.string().max(SETTING_TEXT_MAX),
  weight: z.number().int().min(1).max(MAX_LIST_WEIGHT).optional(),
});
export type ListItem = z.infer<typeof ListItemSchema>;
export const ListValueSchema = z.array(ListItemSchema).max(MAX_LIST_ITEMS);

/**
 * A few short lines the creator writes, shown on the stream (a dial's challenges): `min` to `max`
 * lines (at most 12), each cleaned and checked like a `text` setting, never empty. With `weight`,
 * each line also has a whole number from `weight.min` to `weight.max` (how often, how much);
 * `weight.low` and `weight.high` say what the ends mean ("Rare", "Often").
 */
export const ListSettingSchema = z.strictObject({
  ...common,
  type: z.literal('list'),
  min: z.number().int().min(1).max(MAX_LIST_ITEMS),
  max: z.number().int().min(1).max(MAX_LIST_ITEMS),
  /** Shown in an empty line, at most 60 characters. */
  placeholder: z.string().min(1).max(SETTING_TEXT_MAX).optional(),
  weight: z
    .strictObject({
      label: z.string().min(1).max(24),
      min: z.number().int().min(1).max(MAX_LIST_WEIGHT),
      max: z.number().int().min(1).max(MAX_LIST_WEIGHT),
      default: z.number().int().min(1).max(MAX_LIST_WEIGHT),
      low: z.string().min(1).max(16).optional(),
      high: z.string().min(1).max(16).optional(),
    })
    .optional(),
  default: ListValueSchema,
});
export type ListSetting = z.infer<typeof ListSettingSchema>;

/**
 * Which gift does what (ADR-034). `actions` is what a gift can do in this game; the value is the
 * creator's rules, `default` the game's own (they should play exactly like the game without the
 * setting). Check a gift against the rules with `resolveGift`.
 */
export const GiftsSettingSchema = z.strictObject({
  ...common,
  type: z.literal('gifts'),
  captionLabel: Label.optional(),
  actions: z.array(GiftActionSpecSchema).min(1).max(MAX_GIFT_ACTIONS),
  default: GiftRulesSchema,
});
export type GiftsSetting = z.infer<typeof GiftsSettingSchema>;

export const SettingSchema = z.discriminatedUnion('type', [
  NumberSettingSchema,
  DurationSettingSchema,
  ChoiceSettingSchema,
  ToggleSettingSchema,
  TextSettingSchema,
  GiftsSettingSchema,
  ListSettingSchema,
]);
export type Setting = z.infer<typeof SettingSchema>;

/**
 * A value: a number (`number`, `duration` in seconds), a string (`choice`, `text`), on/off
 * (`toggle`), gift rules (`gifts`), or lines (`list`).
 */
export const SettingValueSchema = z.union([
  z.number(),
  z.string(),
  z.boolean(),
  GiftRulesSchema,
  ListValueSchema,
]);
export type SettingValue = z.infer<typeof SettingValueSchema>;
export type SettingValues = Record<string, SettingValue>;

/** A named set of values a creator can start from ("Short and loud"). */
export const SettingsPresetSchema = z.strictObject({
  id: z.string().regex(VALUE_ID, 'lower-case letters, digits and -'),
  label: Label,
  help: Help,
  /** Some or all of the settings; the rest keep what the form has. */
  values: z.record(z.string(), SettingValueSchema),
});
export type SettingsPreset = z.infer<typeof SettingsPresetSchema>;

const SettingsSpecObject = z.strictObject({
  /** In the order the form shows them. */
  fields: z.array(SettingSchema).max(MAX_SETTINGS),
  presets: z.array(SettingsPresetSchema).max(MAX_PRESETS).optional(),
});

/** One problem with a creator's values, in words they can act on. `key` is '' for the whole. */
export interface SettingProblem {
  key: string;
  message: string;
}

export type SettingsResult =
  | { ok: true; values: SettingValues }
  | { ok: false; problems: SettingProblem[] };

export interface SettingsCheckOptions {
  /** The word filter for `text` values (default: the shipped list). */
  names?: NameFilter;
}

let shippedNames: NameFilter | null = null;
const namesOf = (options?: SettingsCheckOptions): NameFilter => {
  if (options?.names) return options.names;
  if (!shippedNames) shippedNames = new NameFilter();
  return shippedNames;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A length of time in words: `15 minutes`, `90 seconds`, `2 min 30 s`. */
export function formatDuration(sec: number): string {
  if (sec < 60 || (sec < 120 && sec % 60 !== 0)) return plural(sec, 'second');
  const minutes = Math.floor(sec / 60);
  const rest = sec % 60;
  return rest === 0 ? plural(minutes, 'minute') : `${minutes} min ${rest} s`;
}

const formatNumber = (n: number, unit?: string) => `${n}${unit ? ` ${unit}` : ''}`;
const onStep = (value: number, min: number, step: number) => {
  const steps = (value - min) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
};
/** Links in all their usual disguises: a scheme, `www.`, or a name with a common ending. */
const LINK =
  /(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b[a-z0-9-]+(?:\.|\s?\(dot\)\s?|\s?\[dot\]\s?)(?:com|net|org|io|app|gg|tv|me|co|ly|link|xyz|live|shop|site|online|info|biz|ru|de|uk|fr|ro|es|it|nl|pl|br|in|cn|jp|us|ca|au)\b)/i;
const quoted = (s: Setting) => `“${s.label}”`;

/**
 * Whether text holds a link or a web address (in its usual disguises), the rule for every text a
 * stream or a catalog shows: settings text, a listed game's description (ADR-029).
 */
export function containsLink(text: string): boolean {
  return LINK.test(text);
}

type Checked = { ok: true; value: SettingValue } | { ok: false; message: string };

/** One value against its setting. Text comes back cleaned. */
function checkValue(s: Setting, raw: unknown, options?: SettingsCheckOptions): Checked {
  switch (s.type) {
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw))
        return { ok: false, message: `${quoted(s)} must be a number.` };
      if (raw < s.min || raw > s.max)
        return {
          ok: false,
          message: `${quoted(s)} must be between ${formatNumber(s.min, s.unit)} and ${formatNumber(s.max, s.unit)}.`,
        };
      if (!onStep(raw, s.min, s.step))
        return { ok: false, message: `${quoted(s)} goes up in steps of ${s.step}.` };
      return { ok: true, value: raw };
    }
    case 'duration': {
      if (typeof raw !== 'number' || !Number.isInteger(raw))
        return { ok: false, message: `${quoted(s)} must be a whole number of seconds.` };
      if (raw < s.min || raw > s.max)
        return {
          ok: false,
          message: `${quoted(s)} must be between ${formatDuration(s.min)} and ${formatDuration(s.max)}.`,
        };
      if (!onStep(raw, s.min, s.step))
        return {
          ok: false,
          message: `${quoted(s)} goes up in steps of ${formatDuration(s.step)}.`,
        };
      return { ok: true, value: raw };
    }
    case 'choice': {
      const option = s.options.find((o) => o.value === raw);
      if (!option)
        return {
          ok: false,
          message: `${quoted(s)} must be one of: ${s.options.map((o) => o.label).join(', ')}.`,
        };
      return { ok: true, value: option.value };
    }
    case 'toggle':
      return typeof raw === 'boolean'
        ? { ok: true, value: raw }
        : { ok: false, message: `${quoted(s)} must be on or off.` };
    case 'text': {
      if (typeof raw !== 'string') return { ok: false, message: `${quoted(s)} must be text.` };
      if (Array.from(raw.trim()).length > SETTING_TEXT_MAX)
        return {
          ok: false,
          message: `${quoted(s)} can be at most ${SETTING_TEXT_MAX} characters.`,
        };
      const text = sanitizeText(raw, SETTING_TEXT_MAX);
      if (LINK.test(text)) return { ok: false, message: `${quoted(s)} cannot contain a link.` };
      if (text.length > 0 && namesOf(options).isBlocked(text))
        return {
          ok: false,
          message: `${quoted(s)} has a word that cannot be shown on a stream.`,
        };
      return { ok: true, value: text };
    }
    case 'gifts':
      return checkGiftRules(s, raw, options);
    case 'list':
      return checkList(s, raw, options);
  }
}

/** One line of a list: cleaned like a `text` value; a message when it cannot be shown. */
function checkListLine(
  s: ListSetting,
  raw: unknown,
  n: number,
  options?: SettingsCheckOptions,
): { ok: true; item: ListItem } | { ok: false; message: string } {
  const line = `${quoted(s)}, line ${n}`;
  const parsed = z.strictObject({ text: z.string(), weight: z.number().optional() }).safeParse(raw);
  if (!parsed.success) return { ok: false, message: `${line} could not be read.` };
  if (Array.from(parsed.data.text.trim()).length > SETTING_TEXT_MAX)
    return { ok: false, message: `${line} can be at most ${SETTING_TEXT_MAX} characters.` };
  const text = sanitizeText(parsed.data.text, SETTING_TEXT_MAX);
  if (text.length === 0) return { ok: false, message: `${line} is empty.` };
  if (LINK.test(text)) return { ok: false, message: `${line} cannot contain a link.` };
  if (namesOf(options).isBlocked(text))
    return { ok: false, message: `${line} has a word that cannot be shown on a stream.` };
  const w = s.weight;
  if (!w) {
    return parsed.data.weight === undefined
      ? { ok: true, item: { text } }
      : { ok: false, message: `${line} has a weight, but this setting has none.` };
  }
  const weight = parsed.data.weight ?? w.default;
  if (!Number.isInteger(weight) || weight < w.min || weight > w.max)
    return {
      ok: false,
      message: `${line}: “${w.label}” must be a whole number from ${w.min} to ${w.max}.`,
    };
  return { ok: true, item: { text, weight } };
}

/** A creator's lines: between `min` and `max` of them, each cleaned and checked. */
function checkList(s: ListSetting, raw: unknown, options?: SettingsCheckOptions): Checked {
  if (!Array.isArray(raw)) return { ok: false, message: `${quoted(s)} must be a list of lines.` };
  if (raw.length > s.max)
    return { ok: false, message: `${quoted(s)} can have at most ${s.max} lines.` };
  if (raw.length < s.min)
    return {
      ok: false,
      message: `${quoted(s)} needs at least ${s.min} line${s.min === 1 ? '' : 's'}.`,
    };
  const items: ListItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const one = checkListLine(s, raw[i], i + 1, options);
    if (!one.ok) return { ok: false, message: one.message };
    items.push(one.item);
  }
  return { ok: true, value: items };
}

/** A name shown on the stream: cleaned, no link, no blocked word; `null` when it cannot be shown. */
function cleanGiftName(raw: string, options?: SettingsCheckOptions): string | null {
  const name = sanitizeText(raw, GIFT_NAME_MAX);
  if (name.length === 0 || LINK.test(name) || namesOf(options).isBlocked(name)) return null;
  return name;
}

/** A creator's gift rules against the setting's actions. Names come back cleaned. */
function checkGiftRules(s: GiftsSetting, raw: unknown, options?: SettingsCheckOptions): Checked {
  if (!Array.isArray(raw)) return { ok: false, message: `${quoted(s)} must be a list of rules.` };
  if (raw.length > MAX_GIFT_RULES)
    return { ok: false, message: `${quoted(s)} can have at most ${MAX_GIFT_RULES} rules.` };
  const rules: GiftRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const parsed = GiftRuleSchema.safeParse(raw[i]);
    if (!parsed.success)
      return { ok: false, message: `${quoted(s)}, rule ${i + 1}: this rule could not be read.` };
    const rule = parsed.data;
    if (rule.caption !== undefined) {
      if (!s.captionLabel)
        return {
          ok: false,
          message: `${quoted(s)}, rule ${i + 1}: this menu does not use captions.`,
        };
      const caption = sanitizeText(rule.caption, GIFT_CAPTION_MAX);
      if (LINK.test(caption) || (caption && namesOf(options).isBlocked(caption))) {
        return {
          ok: false,
          message: `${quoted(s)}, rule ${i + 1}: that caption cannot be shown on a stream.`,
        };
      }
      rule.caption = caption;
    }
    if (isGiftById(rule.when)) {
      const name = cleanGiftName(rule.when.name, options);
      if (name === null)
        return {
          ok: false,
          message: `${quoted(s)}, rule ${i + 1}: that gift name cannot be shown on a stream.`,
        };
      rule.when = { ...rule.when, name };
    }
    rules.push(rule);
  }
  const problem = giftRuleProblems(rules, s.actions)[0];
  if (problem) return { ok: false, message: `${quoted(s)}: ${problem.message}` };
  return { ok: true, value: rules };
}

/** Two values are the same setting value (gift rules compared as data). */
const sameValue = (a: SettingValue, b: SettingValue) =>
  a === b || (Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b));

const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const keyOf = (raw: string) => raw.slice(0, 64);

/** Every setting at its default. */
export function settingDefaults(spec: SettingsSpec): SettingValues {
  const values: SettingValues = {};
  for (const s of spec.fields) values[s.key] = s.default;
  return values;
}

/**
 * A creator's values, checked against a game's settings: the values with every missing setting at
 * its default (and text cleaned), or every problem found, each in words the creator can act on.
 * A setting the game does not have is refused, not ignored: it is usually a typo.
 */
export function validateSettings(
  spec: SettingsSpec,
  input: unknown,
  options?: SettingsCheckOptions,
): SettingsResult {
  if (input === undefined || input === null) return { ok: true, values: settingDefaults(spec) };
  if (!isPlainObject(input))
    return {
      ok: false,
      problems: [{ key: '', message: 'Settings must be a list of names and values.' }],
    };
  const byKey = new Map(spec.fields.map((s) => [s.key, s]));
  const problems: SettingProblem[] = [];
  for (const key of Object.keys(input)) {
    if (!byKey.has(key))
      problems.push({
        key: keyOf(key),
        message: `This game has no setting called “${key.slice(0, 40)}”.`,
      });
  }
  const values = settingDefaults(spec);
  for (const s of spec.fields) {
    if (!Object.hasOwn(input, s.key)) continue;
    const checked = checkValue(s, input[s.key], options);
    if (checked.ok) values[s.key] = checked.value;
    else problems.push({ key: s.key, message: checked.message });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, values };
}

/**
 * Saved values against a game's settings as they are now (they may have changed since the values
 * were saved): every value still allowed is kept, every other setting is at its default, and each
 * change is a notice the creator is shown. Never fails.
 */
export function repairSettings(
  spec: SettingsSpec,
  saved: unknown,
  options?: SettingsCheckOptions,
): { values: SettingValues; notices: SettingProblem[] } {
  const values = settingDefaults(spec);
  const notices: SettingProblem[] = [];
  if (saved === undefined || saved === null) return { values, notices };
  if (!isPlainObject(saved)) {
    notices.push({
      key: '',
      message: 'Your saved settings could not be read, so every setting is back to its default.',
    });
    return { values, notices };
  }
  const byKey = new Map(spec.fields.map((s) => [s.key, s]));
  for (const key of Object.keys(saved)) {
    if (!byKey.has(key))
      notices.push({
        key: keyOf(key),
        message: `The game no longer has a setting called “${key.slice(0, 40)}”, so it was removed.`,
      });
  }
  for (const s of spec.fields) {
    if (!Object.hasOwn(saved, s.key)) continue;
    const checked = checkValue(s, saved[s.key], options);
    if (checked.ok) values[s.key] = checked.value;
    else if (s.type === 'gifts' && Array.isArray(saved[s.key])) {
      // Keep every rule that still works (the game may have dropped an action), one by one.
      const kept: GiftRule[] = [];
      for (const rule of (saved[s.key] as unknown[]).slice(0, MAX_GIFT_RULES)) {
        const one = checkGiftRules(s, [...kept, rule], options);
        if (one.ok) kept.splice(0, kept.length, ...(one.value as GiftRule[]));
      }
      values[s.key] = kept;
      notices.push({
        key: s.key,
        message: `${checked.message} The rules that still work were kept.`,
      });
    } else if (s.type === 'list' && Array.isArray(saved[s.key])) {
      // Keep every line that can still be shown, if enough are left; else the default.
      const kept = (saved[s.key] as unknown[]).slice(0, s.max).flatMap((raw, i) => {
        const one = checkListLine(s, raw, i + 1, options);
        return one.ok ? [one.item] : [];
      });
      const enough = kept.length >= s.min;
      if (enough) values[s.key] = kept;
      notices.push({
        key: s.key,
        message: `${checked.message} ${enough ? 'The lines that can be shown were kept.' : 'It is back to its default for now.'}`,
      });
    } else
      notices.push({
        key: s.key,
        message: `${checked.message} It is back to its default for now.`,
      });
  }
  return { values, notices };
}

/**
 * The defaults, overlaid by every saved value of the right kind, without range checks: for bringing
 * a match back exactly as it was created, even if the game's limits changed since.
 */
export function mergeSettings(spec: SettingsSpec, saved: unknown): SettingValues {
  const values = settingDefaults(spec);
  if (!isPlainObject(saved)) return values;
  for (const s of spec.fields) {
    const v = saved[s.key];
    if (s.type === 'gifts') {
      // Every rule of the right shape; resolveGift skips unknown actions and clamps amounts.
      if (Array.isArray(v))
        values[s.key] = v.slice(0, MAX_GIFT_RULES).flatMap((r) => {
          const parsed = GiftRuleSchema.safeParse(r);
          return parsed.success ? [parsed.data] : [];
        });
      continue;
    }
    if (s.type === 'list') {
      // Every line of the right shape, as it was saved.
      if (Array.isArray(v))
        values[s.key] = v.slice(0, MAX_LIST_ITEMS).flatMap((item) => {
          const parsed = ListItemSchema.safeParse(item);
          return parsed.success ? [parsed.data] : [];
        });
      continue;
    }
    const kind =
      s.type === 'number' || s.type === 'duration'
        ? 'number'
        : s.type === 'toggle'
          ? 'boolean'
          : 'string';
    if (typeof v === kind && (kind !== 'number' || Number.isFinite(v)))
      values[s.key] = v as SettingValue;
  }
  return values;
}

/**
 * What is wrong with a settings description beyond its shape, each with a path and a message that
 * names the setting. Only what the shape cannot say: duplicates, limits, defaults, presets.
 */
export function settingsSpecProblems(
  spec: z.infer<typeof SettingsSpecObject>,
): { path: (string | number)[]; message: string }[] {
  const problems: { path: (string | number)[]; message: string }[] = [];
  const add = (path: (string | number)[], message: string) =>
    problems.push({ path: ['fields', ...path], message });
  const keys = new Set<string>();
  const groups = new Set<string>();
  let giftsFields = 0;
  spec.fields.forEach((s, i) => {
    const name = `"${s.key}"`;
    if (keys.has(s.key)) add([i, 'key'], `${name} is used by two settings`);
    keys.add(s.key);
    groups.add(s.group);
    if (s.type === 'number' || s.type === 'duration') {
      if (s.min >= s.max) add([i, 'max'], `${name}: max must be greater than min`);
      else if (s.step > s.max - s.min)
        add([i, 'step'], `${name}: step is larger than the range from min to max`);
      if (s.default < s.min || s.default > s.max)
        add([i, 'default'], `${name}: the default ${s.default} is outside min..max`);
      else if (!onStep(s.default, s.min, s.step))
        add([i, 'default'], `${name}: the default ${s.default} is not on a step from min`);
    }
    if (s.type === 'choice') {
      const values = s.options.map((o) => o.value);
      values.forEach((v, j) => {
        if (values.indexOf(v) !== j)
          add([i, 'options', j, 'value'], `${name}: the option "${v}" is listed twice`);
      });
      if (!values.includes(s.default))
        add([i, 'default'], `${name}: the default "${s.default}" is not one of the options`);
    }
    if (s.type === 'text') {
      const checked = checkValue(s, s.default);
      if (!checked.ok || checked.value !== s.default)
        add(
          [i, 'default'],
          `${name}: the default must be clean text without links or blocked words`,
        );
    }
    if (s.type === 'list') {
      if (s.min > s.max) add([i, 'max'], `${name}: max must be at least min`);
      const w = s.weight;
      if (w && (w.min >= w.max || w.default < w.min || w.default > w.max))
        add([i, 'weight'], `${name}: the weight needs min < max and a default between them`);
      const checked = checkValue(s, s.default);
      if (!checked.ok) add([i, 'default'], `${name}: the default lines: ${checked.message}`);
      else if (!sameValue(checked.value, s.default))
        add([i, 'default'], `${name}: the default lines must be clean text, with every weight set`);
    }
    if (s.type === 'gifts') {
      giftsFields += 1;
      if (giftsFields === 2) add([i, 'type'], `${name}: a game has at most one "gifts" setting`);
      const actionProblems = giftActionProblems(s.actions);
      for (const p of actionProblems) add([i, 'actions', ...p.path], `${name}: ${p.message}`);
      if (actionProblems.length === 0) {
        const checked = checkValue(s, s.default);
        if (!checked.ok) add([i, 'default'], `${name}: the default rules: ${checked.message}`);
        else if (!sameValue(checked.value, s.default))
          add([i, 'default'], `${name}: the default gift names must be clean text`);
      }
    }
  });
  if (groups.size > MAX_SETTING_GROUPS)
    problems.push({
      path: ['fields'],
      message: `settings are in ${groups.size} groups; at most ${MAX_SETTING_GROUPS} are allowed`,
    });
  const byKey = new Map(spec.fields.map((s) => [s.key, s]));
  const ids = new Set<string>();
  spec.presets?.forEach((p, i) => {
    if (ids.has(p.id))
      problems.push({ path: ['presets', i, 'id'], message: `"${p.id}" is used twice` });
    ids.add(p.id);
    const entries = Object.entries(p.values);
    if (entries.length === 0)
      problems.push({ path: ['presets', i, 'values'], message: `preset "${p.id}" sets nothing` });
    for (const [key, value] of entries) {
      const s = byKey.get(key);
      if (!s) {
        problems.push({
          path: ['presets', i, 'values', key],
          message: `preset "${p.id}" sets "${key}", which is not a setting`,
        });
        continue;
      }
      const checked = checkValue(s, value);
      if (!checked.ok || !sameValue(checked.value, value))
        problems.push({
          path: ['presets', i, 'values', key],
          message: `preset "${p.id}": ${checked.ok ? 'the text must be clean' : checked.message}`,
        });
    }
  });
  return problems;
}

/** A game's settings description: the fields in form order, and optional presets. */
export const SettingsSpecSchema = SettingsSpecObject.superRefine((spec, ctx) => {
  for (const { path, message } of settingsSpecProblems(spec))
    ctx.addIssue({ code: 'custom', path, message });
});
export type SettingsSpec = z.infer<typeof SettingsSpecSchema>;
