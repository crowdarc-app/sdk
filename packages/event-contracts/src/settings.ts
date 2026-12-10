import { z } from 'zod';
import {
  activeCommands,
  ChatCommandSchema,
  type CommandWords,
  CommandWordsSchema,
  chatWord,
  commandWordProblem,
  MAX_CHAT_COMMANDS,
} from './chat-commands.ts';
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
 *   each checked like `text`, each with a whole-number weight when the setting asks for one;
 * - `commands`: the words viewers type to play (`chat-commands.ts`): the game declares its
 *   commands, the value is the creator's word for each (`{ pump: 'go' }`). At most one per game.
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
  role: z.literal('competition').optional(),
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

/**
 * The words viewers type to play (`chat-commands.ts`): `commands` is what the game understands,
 * the value maps each command's `id` to the word viewers type, `default` the game's own words
 * (every command, each one short word). A creator's word must be one word of letters or digits,
 * at most 12 characters, that no other command uses.
 */
export const CommandsSettingSchema = z.strictObject({
  ...common,
  type: z.literal('commands'),
  commands: z.array(ChatCommandSchema).min(1).max(MAX_CHAT_COMMANDS),
  default: CommandWordsSchema,
});
export type CommandsSetting = z.infer<typeof CommandsSettingSchema>;

export const SettingSchema = z.discriminatedUnion('type', [
  NumberSettingSchema,
  DurationSettingSchema,
  ChoiceSettingSchema,
  ToggleSettingSchema,
  TextSettingSchema,
  GiftsSettingSchema,
  ListSettingSchema,
  CommandsSettingSchema,
]);
export type Setting = z.infer<typeof SettingSchema>;

/**
 * A value: a number (`number`, `duration` in seconds), a string (`choice`, `text`), on/off
 * (`toggle`), gift rules (`gifts`), lines (`list`), or command words (`commands`).
 */
export const SettingValueSchema = z.union([
  z.number(),
  z.string(),
  z.boolean(),
  GiftRulesSchema,
  ListValueSchema,
  CommandWordsSchema,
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

/**
 * What is wrong with a creator's values, as a stable code, so the app can say it in its own
 * language. A list line's problem carries `line` in its values; a gift rule's, `rule`.
 */
type SettingProblemCode =
  | 'not_settings'
  | 'unknown_setting'
  | 'saved_unreadable'
  | 'setting_removed'
  | 'not_number'
  | 'number_range'
  | 'number_step'
  | 'not_whole_seconds'
  | 'duration_range'
  | 'duration_step'
  | 'not_choice'
  | 'not_toggle'
  | 'not_text'
  | 'too_long'
  | 'link'
  | 'blocked_word'
  | 'line_unreadable'
  | 'line_empty'
  | 'line_weight_unused'
  | 'line_weight'
  | 'not_list'
  | 'too_many_lines'
  | 'too_few_lines'
  | 'not_rules'
  | 'rule_unreadable'
  | 'rule_caption_unused'
  | 'rule_caption'
  | 'rule_gift_name'
  | 'not_commands'
  | 'command_unknown'
  | 'command_empty'
  | 'command_long'
  | 'command_one_word'
  | 'command_taken'
  | ReturnType<typeof giftRuleProblems>[number]['code'];

/**
 * A problem's values: `label` is the setting's label as the game wrote it, `options` a choice's
 * labels; the rest are numbers and words the code needs. For a repair notice, `after` says what
 * happened next: `rules_kept`, `lines_kept` or `default`.
 */
type SettingProblemValues = Record<string, string | number | string[]>;

/** One problem with a creator's values, in words they can act on. `key` is '' for the whole. */
export interface SettingProblem {
  key: string;
  message: string;
}

/**
 * A problem as `validateSettings` and `repairSettings` make it: `message` in English, and `code`
 * and `values` saying the same for the app's own language (in the CrowdArc app). The
 * platform's own detail, not part of the SDK: `SettingProblem`, the documented shape, is unchanged,
 * and the extra fields travel with it to the app.
 */
interface CodedSettingProblem extends SettingProblem {
  code?: SettingProblemCode;
  values?: SettingProblemValues;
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

type Failed = {
  ok: false;
  message: string;
  code: SettingProblemCode;
  values: SettingProblemValues;
};
type Checked = { ok: true; value: SettingValue } | Failed;
/** A value that is not allowed: the English words, and the code and values behind them. */
const fail = (code: SettingProblemCode, message: string, values: SettingProblemValues): Failed => ({
  ok: false,
  message,
  code,
  values,
});

/** One value against its setting. Text comes back cleaned. */
function checkValue(s: Setting, raw: unknown, options?: SettingsCheckOptions): Checked {
  const label = s.label;
  switch (s.type) {
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw))
        return fail('not_number', `${quoted(s)} must be a number.`, { label });
      if (raw < s.min || raw > s.max)
        return fail(
          'number_range',
          `${quoted(s)} must be between ${formatNumber(s.min, s.unit)} and ${formatNumber(s.max, s.unit)}.`,
          { label, min: s.min, max: s.max, ...(s.unit && { unit: s.unit }) },
        );
      if (!onStep(raw, s.min, s.step))
        return fail('number_step', `${quoted(s)} goes up in steps of ${s.step}.`, {
          label,
          step: s.step,
        });
      return { ok: true, value: raw };
    }
    case 'duration': {
      if (typeof raw !== 'number' || !Number.isInteger(raw))
        return fail('not_whole_seconds', `${quoted(s)} must be a whole number of seconds.`, {
          label,
        });
      if (raw < s.min || raw > s.max)
        return fail(
          'duration_range',
          `${quoted(s)} must be between ${formatDuration(s.min)} and ${formatDuration(s.max)}.`,
          { label, min: s.min, max: s.max },
        );
      if (!onStep(raw, s.min, s.step))
        return fail(
          'duration_step',
          `${quoted(s)} goes up in steps of ${formatDuration(s.step)}.`,
          { label, step: s.step },
        );
      return { ok: true, value: raw };
    }
    case 'choice': {
      const option = s.options.find((o) => o.value === raw);
      if (!option)
        return fail(
          'not_choice',
          `${quoted(s)} must be one of: ${s.options.map((o) => o.label).join(', ')}.`,
          { label, options: s.options.map((o) => o.label) },
        );
      return { ok: true, value: option.value };
    }
    case 'toggle':
      return typeof raw === 'boolean'
        ? { ok: true, value: raw }
        : fail('not_toggle', `${quoted(s)} must be on or off.`, { label });
    case 'text': {
      if (typeof raw !== 'string') return fail('not_text', `${quoted(s)} must be text.`, { label });
      if (Array.from(raw.trim()).length > SETTING_TEXT_MAX)
        return fail('too_long', `${quoted(s)} can be at most ${SETTING_TEXT_MAX} characters.`, {
          label,
          max: SETTING_TEXT_MAX,
        });
      const text = sanitizeText(raw, SETTING_TEXT_MAX);
      if (LINK.test(text)) return fail('link', `${quoted(s)} cannot contain a link.`, { label });
      if (text.length > 0 && namesOf(options).isBlocked(text))
        return fail('blocked_word', `${quoted(s)} has a word that cannot be shown on a stream.`, {
          label,
        });
      return { ok: true, value: text };
    }
    case 'gifts':
      return checkGiftRules(s, raw, options);
    case 'list':
      return checkList(s, raw, options);
    case 'commands':
      return checkCommands(s, raw, options);
  }
}

/**
 * A creator's command words: an object of command id → word, every word one short word no other
 * command uses, none blocked. Missing commands keep their default; words come back trimmed.
 */
function checkCommands(s: CommandsSetting, raw: unknown, options?: SettingsCheckOptions): Checked {
  const label = s.label;
  if (!isPlainObject(raw))
    return fail('not_commands', `${quoted(s)} must name a word for each command.`, { label });
  const chosen: CommandWords = {};
  for (const [id, word] of Object.entries(raw)) {
    const command = s.commands.find((c) => c.id === id);
    if (!command || typeof word !== 'string')
      return fail(
        'command_unknown',
        `${quoted(s)}: this game has no command “${id.slice(0, 24)}”.`,
        {
          label,
          command: id.slice(0, 24),
        },
      );
    chosen[id] = word.trim();
  }
  for (const c of s.commands) {
    const word = chosen[c.id];
    if (word === undefined) continue;
    const at = { label, command: c.label };
    const problem = commandWordProblem(word, c.id, s.commands, s.default, chosen);
    if (problem?.code === 'command_empty')
      return fail('command_empty', `${quoted(s)}, “${c.label}”: type a word.`, at);
    if (problem?.code === 'command_long')
      return fail(
        'command_long',
        `${quoted(s)}, “${c.label}”: use at most ${problem.max} characters.`,
        { ...at, max: problem.max },
      );
    if (problem?.code === 'command_one_word')
      return fail(
        'command_one_word',
        `${quoted(s)}, “${c.label}”: use one word of letters or digits, without spaces.`,
        at,
      );
    if (problem?.code === 'command_taken')
      return fail(
        'command_taken',
        `${quoted(s)}, “${c.label}”: “${word}” is already the word for “${problem.other}”.`,
        { ...at, word, other: problem.other },
      );
    if (namesOf(options).isBlocked(word))
      return fail(
        'blocked_word',
        `${quoted(s)}, “${c.label}”: that word cannot be shown on a stream.`,
        at,
      );
  }
  // Only the words that differ from the game's own are kept (the defaults stay the game's).
  const value: CommandWords = {};
  for (const c of s.commands) {
    const word = chosen[c.id];
    if (word !== undefined && chatWord(word) !== chatWord(s.default[c.id] ?? c.id))
      value[c.id] = word;
  }
  return { ok: true, value: { ...s.default, ...value } };
}

/** One line of a list: cleaned like a `text` value; a message when it cannot be shown. */
function checkListLine(
  s: ListSetting,
  raw: unknown,
  n: number,
  options?: SettingsCheckOptions,
): { ok: true; item: ListItem } | Failed {
  const line = `${quoted(s)}, line ${n}`;
  const at = { label: s.label, line: n };
  const parsed = z.strictObject({ text: z.string(), weight: z.number().optional() }).safeParse(raw);
  if (!parsed.success) return fail('line_unreadable', `${line} could not be read.`, at);
  if (Array.from(parsed.data.text.trim()).length > SETTING_TEXT_MAX)
    return fail('too_long', `${line} can be at most ${SETTING_TEXT_MAX} characters.`, {
      ...at,
      max: SETTING_TEXT_MAX,
    });
  const text = sanitizeText(parsed.data.text, SETTING_TEXT_MAX);
  if (text.length === 0) return fail('line_empty', `${line} is empty.`, at);
  if (LINK.test(text)) return fail('link', `${line} cannot contain a link.`, at);
  if (namesOf(options).isBlocked(text))
    return fail('blocked_word', `${line} has a word that cannot be shown on a stream.`, at);
  const w = s.weight;
  if (!w) {
    return parsed.data.weight === undefined
      ? { ok: true, item: { text } }
      : fail('line_weight_unused', `${line} has a weight, but this setting has none.`, at);
  }
  const weight = parsed.data.weight ?? w.default;
  if (!Number.isInteger(weight) || weight < w.min || weight > w.max)
    return fail(
      'line_weight',
      `${line}: “${w.label}” must be a whole number from ${w.min} to ${w.max}.`,
      { ...at, weight: w.label, min: w.min, max: w.max },
    );
  return { ok: true, item: { text, weight } };
}

/** A creator's lines: between `min` and `max` of them, each cleaned and checked. */
function checkList(s: ListSetting, raw: unknown, options?: SettingsCheckOptions): Checked {
  const label = s.label;
  if (!Array.isArray(raw))
    return fail('not_list', `${quoted(s)} must be a list of lines.`, { label });
  if (raw.length > s.max)
    return fail('too_many_lines', `${quoted(s)} can have at most ${s.max} lines.`, {
      label,
      max: s.max,
    });
  if (raw.length < s.min)
    return fail(
      'too_few_lines',
      `${quoted(s)} needs at least ${s.min} line${s.min === 1 ? '' : 's'}.`,
      { label, min: s.min },
    );
  const items: ListItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const one = checkListLine(s, raw[i], i + 1, options);
    if (!one.ok) return one;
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
  const label = s.label;
  if (!Array.isArray(raw))
    return fail('not_rules', `${quoted(s)} must be a list of rules.`, { label });
  if (raw.length > MAX_GIFT_RULES)
    return fail('too_many_rules', `${quoted(s)} can have at most ${MAX_GIFT_RULES} rules.`, {
      label,
      max: MAX_GIFT_RULES,
    });
  const rules: GiftRule[] = [];
  for (let i = 0; i < raw.length; i++) {
    const at = { label, rule: i + 1 };
    const parsed = GiftRuleSchema.safeParse(raw[i]);
    if (!parsed.success)
      return fail(
        'rule_unreadable',
        `${quoted(s)}, rule ${i + 1}: this rule could not be read.`,
        at,
      );
    const rule = parsed.data;
    if (rule.caption !== undefined) {
      if (!s.captionLabel)
        return fail(
          'rule_caption_unused',
          `${quoted(s)}, rule ${i + 1}: this menu does not use captions.`,
          at,
        );
      const caption = sanitizeText(rule.caption, GIFT_CAPTION_MAX);
      if (LINK.test(caption) || (caption && namesOf(options).isBlocked(caption))) {
        return fail(
          'rule_caption',
          `${quoted(s)}, rule ${i + 1}: that caption cannot be shown on a stream.`,
          at,
        );
      }
      rule.caption = caption;
    }
    if (isGiftById(rule.when)) {
      const name = cleanGiftName(rule.when.name, options);
      if (name === null)
        return fail(
          'rule_gift_name',
          `${quoted(s)}, rule ${i + 1}: that gift name cannot be shown on a stream.`,
          at,
        );
      rule.when = { ...rule.when, name };
    }
    rules.push(rule);
  }
  const problem = giftRuleProblems(rules, s.actions)[0];
  if (problem)
    return fail(problem.code, `${quoted(s)}: ${problem.message}`, { ...problem.values, label });
  return { ok: true, value: rules };
}

/** Two values are the same setting value (gift rules and command words compared as data). */
const sameValue = (a: SettingValue, b: SettingValue) =>
  a === b ||
  (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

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
  if (!isPlainObject(input)) {
    const whole: CodedSettingProblem = {
      key: '',
      message: 'Settings must be a list of names and values.',
      code: 'not_settings',
    };
    return { ok: false, problems: [whole] };
  }
  const byKey = new Map(spec.fields.map((s) => [s.key, s]));
  const problems: CodedSettingProblem[] = [];
  for (const key of Object.keys(input)) {
    if (!byKey.has(key))
      problems.push({
        key: keyOf(key),
        message: `This game has no setting called “${key.slice(0, 40)}”.`,
        code: 'unknown_setting',
        values: { key: key.slice(0, 40) },
      });
  }
  const values = settingDefaults(spec);
  for (const s of spec.fields) {
    if (!Object.hasOwn(input, s.key)) continue;
    const checked = checkValue(s, input[s.key], options);
    if (checked.ok) values[s.key] = checked.value;
    else
      problems.push({
        key: s.key,
        message: checked.message,
        code: checked.code,
        values: checked.values,
      });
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
  const notices: CodedSettingProblem[] = [];
  if (saved === undefined || saved === null) return { values, notices };
  if (!isPlainObject(saved)) {
    notices.push({
      key: '',
      message: 'Your saved settings could not be read, so every setting is back to its default.',
      code: 'saved_unreadable',
    });
    return { values, notices };
  }
  const byKey = new Map(spec.fields.map((s) => [s.key, s]));
  for (const key of Object.keys(saved)) {
    if (!byKey.has(key))
      notices.push({
        key: keyOf(key),
        message: `The game no longer has a setting called “${key.slice(0, 40)}”, so it was removed.`,
        code: 'setting_removed',
        values: { key: key.slice(0, 40) },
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
        code: checked.code,
        values: { ...checked.values, after: 'rules_kept' },
      });
    } else if (s.type === 'commands' && isPlainObject(saved[s.key])) {
      // Keep every word that still works (the game may have dropped or added a command).
      const kept: CommandWords = { ...s.default };
      for (const [id, word] of Object.entries(saved[s.key] as Record<string, unknown>)) {
        const one = checkCommands(s, { ...kept, [id]: word }, options);
        if (one.ok) Object.assign(kept, one.value);
      }
      values[s.key] = kept;
      notices.push({
        key: s.key,
        message: `${checked.message} The other words were kept.`,
        code: checked.code,
        values: { ...checked.values, after: 'words_kept' },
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
        code: checked.code,
        values: { ...checked.values, after: enough ? 'lines_kept' : 'default' },
      });
    } else
      notices.push({
        key: s.key,
        message: `${checked.message} It is back to its default for now.`,
        code: checked.code,
        values: { ...checked.values, after: 'default' },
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
    if (s.type === 'commands') {
      // Every command the game still has, with a word as it was saved.
      if (isPlainObject(v))
        values[s.key] = {
          ...s.default,
          ...Object.fromEntries(
            Object.entries(v).filter(
              ([id, w]) => typeof w === 'string' && w.trim() && s.commands.some((c) => c.id === id),
            ),
          ),
        } as CommandWords;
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
  let commandsFields = 0;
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
      if (
        s.role === 'competition' &&
        (s.key !== 'mode' ||
          values.length !== 2 ||
          !values.includes('solo') ||
          !values.includes('teams'))
      )
        add(
          [i, 'role'],
          'a competition selector uses key "mode" and the options "solo" and "teams"',
        );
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
    if (s.type === 'commands') {
      commandsFields += 1;
      if (commandsFields === 2)
        add([i, 'type'], `${name}: a game has at most one "commands" setting`);
      const ids = s.commands.map((c) => c.id);
      ids.forEach((id, j) => {
        if (ids.indexOf(id) !== j)
          add([i, 'commands', j, 'id'], `${name}: the command "${id}" is listed twice`);
      });
      const missing = ids.filter((id) => typeof s.default[id] !== 'string');
      if (missing.length > 0)
        add(
          [i, 'default'],
          `${name}: the default has no word for ${missing.map((m) => `"${m}"`).join(', ')}`,
        );
      for (const key of Object.keys(s.default))
        if (!ids.includes(key)) add([i, 'default', key], `${name}: "${key}" is not a command`);
      // Every word reaches one command only: defaults, ids and other words alike.
      const owner = new Map<string, string>();
      s.commands.forEach((c, j) => {
        const words = activeCommands([c], s.default, {})[0]?.accepts ?? [];
        for (const w of words) {
          const was = owner.get(w);
          if (was !== undefined && was !== c.id)
            add([i, 'commands', j], `${name}: "${w}" reaches both "${was}" and "${c.id}"`);
          owner.set(w, c.id);
        }
        const problem = commandWordProblem(s.default[c.id] ?? '', c.id, [c], s.default, {});
        if (problem)
          add([i, 'default', c.id], `${name}: the default for "${c.id}" must be one short word`);
      });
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
