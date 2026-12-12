import type * as C from '@platform/event-contracts';
import type { NameFilter } from '@platform/event-contracts';
import type { z } from 'zod';
import type { Equal, Expect, Same } from './assert.ts';

// #region ids
type TeamId = 'red' | 'blue';
type EventProvider = 'simulator' | 'tiktok' | 'web' | 'youtube' | 'twitch';
type LiveEventType = 'comment' | 'like' | 'gift' | 'follow' | 'share' | 'web.action';
// #endregion ids
export type _TeamId = Expect<Equal<TeamId, C.TeamId>>;
export type _EventProvider = Expect<Equal<EventProvider, C.EventProvider>>;
export type _LiveEventType = Expect<Equal<LiveEventType, C.LiveEventType>>;

// #region live-event
/** What arrived from a provider. It has no authority: it can only become actions. */
type LiveEvent = {
  schemaVersion: 1;
  /** Unique per delivery. */
  eventId: string;
  sessionId: string;
  provider: EventProvider;
  type: LiveEventType;
  /** The provider's own id; de-duplication uses it when present. */
  externalEventId?: string;
  /** Pseudonymous, scoped to the provider. Never a real name or account id. */
  actorId?: string;
  /** Display profile, already sanitised. For the platform, not for your state (see rules.md). */
  actor?: ActorProfile;
  /** The provider's time (ISO-8601). Not trusted to be synchronised. */
  occurredAt?: string;
  /** The gateway's time (ISO-8601). Events are ordered by it. */
  receivedAt: string;
  /** Depends on `type`, see below. */
  payload: Record<string, unknown>;
};

/** `payload` of a `gift` event (parse it with `GiftPayloadSchema`). */
type GiftPayload = {
  giftId: string;
  /** 1–40 characters. */
  giftName: string;
  /** Value of ONE unit in the provider's coins. An input to your tier table, nothing more. */
  coinValue: number;
  /** Units in this streak (default 1). */
  repeatCount: number;
  /** True on the final event of a streak: the only one to act on (default true). */
  streakEnd: boolean;
};
// #endregion live-event
export type _LiveEvent = Expect<Same<LiveEvent, C.LiveEvent>>;
export type _GiftPayload = Expect<Same<GiftPayload, C.GiftPayload>>;

// #region game-action
/** A command for the game. Built by `mapEvent`; validated by the game against state. */
type GameAction = {
  schemaVersion: 1;
  /** Idempotency key: the session applies an action id at most once. 1–128 characters. */
  actionId: string;
  sessionId: string;
  actorId: string;
  teamId?: TeamId;
  /** `<gameId>.<name>`: /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*$/, at most 64 characters. */
  type: string;
  targetId?: string;
  /** Free JSON for your game's own parameters. Validate it in `validateAction`. */
  params?: Record<string, unknown>;
};

/** Why an action was refused. Pick the closest; `game_rejected` + a message for the rest. */
type RejectReason =
  | 'invalid_schema'
  | 'wrong_session'
  | 'unknown_action'
  | 'unauthorized'
  | 'duplicate'
  | 'rate_limited'
  | 'cooldown'
  | 'round_not_active'
  | 'not_in_team'
  | 'team_locked'
  | 'invalid_target'
  | 'insufficient_resources'
  | 'game_rejected';

/** What `session.submit` returns. `message` (at most 200 characters) is shown to the player. */
type ActionResult =
  | { status: 'accepted'; actionId: string; version: number }
  | { status: 'rejected'; actionId: string; reason: RejectReason; message?: string };
// #endregion game-action
export type _GameAction = Expect<Same<GameAction, C.GameAction>>;
export type _RejectReason = Expect<Equal<RejectReason, C.RejectReason>>;
export type _ActionResult = Expect<Equal<ActionResult, C.ActionResult>>;

// #region game-effect
/** A transient, presentational outcome. Losing one never changes the state or the score. */
type GameEffect = {
  /** `<gameId>.<name>`, 1–64 characters. */
  type: string;
  targetId?: string;
  sourceId?: string;
  teamId?: TeamId;
  /** Who did it. The platform adds `actor` (their profile) from this id. */
  actorId?: string;
  actor?: ActorProfile;
  via?: HitVia;
  /** What was actually applied after every cap. 0..1,000,000. */
  amount?: number;
  /** 1..5, when `via` is `gift`. */
  giftTier?: number;
  /** At most 40 characters. */
  giftName?: string;
  payload?: Record<string, unknown>;
};

type HitVia = 'comment' | 'gift' | 'web';
// #endregion game-effect
export type _GameEffect = Expect<Same<GameEffect, C.GameEffect>>;
export type _HitVia = Expect<Equal<HitVia, C.HitVia>>;

// #region actor-profile
/** A player as others see them: pseudonymous id, a safe name (at most 20), an avatar. */
type ActorProfile = {
  actorId: string;
  provider: EventProvider;
  displayName: string;
  avatar?: Avatar;
};

/** `generated`: an identicon from the seed (the default). `url`: opt-in, our avatar proxy. */
type Avatar = { kind: 'generated'; seed: string } | { kind: 'url'; url: string };
// #endregion actor-profile
export type _ActorProfile = Expect<Same<ActorProfile, C.ActorProfile>>;
export type _Avatar = Expect<Equal<Avatar, C.Avatar>>;

// #region manifest
type GameManifest = {
  schemaVersion: 1;
  /** kebab-case, 3–64 characters, starting with a letter. Prefix of every action type. */
  gameId: string;
  name: string;
  /** `game` (also when absent) or `overlay`: no teams, rounds or winner (see "Build an overlay"). */
  kind?: ProgramKind;
  /** Semantic version. A saved session only resumes on the same version. */
  version: string;
  /** SDK semver range the game was built against, e.g. `^0.1.0`. */
  sdkVersion: string;
  author: { id: string; displayName: string };
  /** At least one. */
  renderers: RendererTarget[];
  /** The LIVE event types the game accepts. At least one. */
  supportedInputTypes: LiveEventType[];
  /** Free-form feature tags (`teams`, `rounds`, …). */
  capabilities: string[];
  /** Events the game cannot be played without. Each must be in `supportedInputTypes`. */
  requiredEvents?: LiveEventType[];
  display?: DisplayCapabilities;
  render?: RenderPreferences;
  hardware?: GameHardware;
  modes?: PlayModes;
  /** What a creator can change (see "Game settings" below). */
  settings?: SettingsSpec;
  /** @deprecated Nothing ever read it; describe settings in `settings`. Still accepted. */
  configSchema?: string;
  /** Paths inside the server; never shown in the public catalog. */
  entrypoint: string;
  clientBundle: string;
  /** Must stay empty until the sandbox (ADR-007) exists. */
  permissions: string[];
};

type ProgramKind = 'game' | 'overlay';
type RendererTarget = 'web' | 'overlay-vertical';
type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5';

/** What the presentation can do. */
interface DisplayCapabilities {
  supportsPortrait: boolean;
  supportsLandscape: boolean;
  /** The 9:16 vertical overlay (needs the `overlay-vertical` renderer and portrait). */
  overlay: boolean;
  /** The web renderer runs inside a mobile app's WebView (needs `web`). */
  mobileWebView: boolean;
  /** A headless render worker can draw the overlay and stream it (needs `overlay`). */
  cloudRender: boolean;
}

/** What the developer chooses to offer. Each needs the display capability behind it. */
interface PlayModes {
  websitePlay: boolean;
  mobilePlay: boolean;
  liveOverlay: boolean;
  cloudRender: boolean;
}

interface RenderPreferences {
  /** 1..60, default 30. */
  targetFps?: number;
  /** Default 9:16 when portrait is supported, else 16:9. */
  preferredAspectRatio?: AspectRatio;
}

type GraphicsProfile = 'performance' | 'balanced' | 'ultra';
type GameHardware =
  | { requirement: 'universal'; graphicsAPI?: 'webgl2' }
  | {
      requirement: 'gpu-required' | 'high-end-gpu';
      graphicsAPI: 'webgl2';
      recommendedProfile?: GraphicsProfile;
      supportedProfiles?: GraphicsProfile[];
      minTextureSize?: 2048 | 4096 | 8192 | 16384;
      requiredExtensions?: (
        | 'EXT_color_buffer_float'
        | 'EXT_float_blend'
        | 'OES_texture_float_linear'
      )[];
    };
// #endregion manifest
export type _GameHardware = Expect<Same<GameHardware, C.GameHardware>>;
export type _GameManifest = Expect<Same<GameManifest, C.GameManifest>>;
export type _ProgramKind = Expect<Equal<ProgramKind, C.ProgramKind>>;
export type _RendererTarget = Expect<Equal<RendererTarget, C.RendererTarget>>;
export type _AspectRatio = Expect<Equal<AspectRatio, C.AspectRatio>>;
export type _DisplayCapabilities = Expect<Same<DisplayCapabilities, C.DisplayCapabilities>>;
export type _PlayModes = Expect<Same<PlayModes, C.PlayModes>>;
export type _RenderPreferences = Expect<Same<RenderPreferences, C.RenderPreferences>>;

// #region settings
/** A game's settings description (`manifest.settings`). Plain JSON. */
type SettingsSpec = {
  /** In the order the form shows them. At most 30, in at most 6 groups; keys unique. */
  fields: Setting[];
  /** Named sets of values to start from. At most 8. */
  presets?: SettingsPreset[];
};

type Setting =
  | NumberSetting
  | DurationSetting
  | ChoiceSetting
  | ToggleSetting
  | TextSetting
  | GiftsSetting
  | ListSetting
  | CommandsSetting;

/** What every kind of setting has (written out once here for reading; not an export). */
type SettingBase = {
  /** camelCase, 1–40 characters: the name the value goes by (`roundSec`). */
  key: string;
  /** Plain words, at most 60 characters. */
  label: string;
  /** What changes when it changes, at most 200 characters. */
  help?: string;
  /** The heading it is shown under, at most 40 characters. */
  group: string;
  /** Folded away under "More settings". */
  advanced?: boolean;
};

/** A number from `min` to `max` in steps of `step`; `default` must be on a step. */
type NumberSetting = SettingBase & {
  type: 'number';
  min: number;
  max: number;
  step: number;
  /** Shown after the value, at most 12 characters. */
  unit?: string;
  display: 'slider' | 'stepper';
  default: number;
};

/** A length of time. The value is always whole seconds; `display` is how the form shows it. */
type DurationSetting = SettingBase & {
  type: 'duration';
  min: number;
  max: number;
  step: number;
  display: 'minutes' | 'seconds';
  default: number;
};

/** One of 2–8 options; the game receives the option's `value`. */
type ChoiceSetting = SettingBase & {
  role?: 'competition';
  type: 'choice';
  options: ChoiceOption[];
  display: 'cards' | 'segmented' | 'list';
  default: string;
};
type ChoiceOption = {
  /** Lower-case letters, digits and `-`, at most 40 characters. */
  value: string;
  label: string;
  help?: string;
};

/** On or off. `labels` say what on and off mean here, at most 24 characters each. */
type ToggleSetting = SettingBase & {
  type: 'toggle';
  labels?: { on: string; off: string };
  default: boolean;
};

/** Shown on the stream: at most 60 characters, cleaned, word-filtered, never a link. */
type TextSetting = SettingBase & {
  type: 'text';
  placeholder?: string;
  default: string;
};

/**
 * Which gift does what (ADR-034; see "Gift rules" below). At most one per game. The value is the
 * creator's rules; `default` is the game's own (they should play like the game without it).
 */
type GiftsSetting = SettingBase & {
  type: 'gifts';
  /** Enables an editable on-stream caption for each rule. */
  captionLabel?: string;
  /** What a gift can do in this game: 1–12 actions, ids unique, never `thanks`. */
  actions: GiftActionSpec[];
  /** At most 24 rules, each checked against `actions`. */
  default: GiftRule[];
};

/** One line of a `list` value: text like a `text` setting, its weight when the setting has one. */
type ListItem = { text: string; weight?: number };

/**
 * A few short lines the creator writes, shown on the stream (a dial's challenges): `min` to `max`
 * (at most 12), each cleaned, word-filtered, never empty and never a link; with `weight`, each has
 * a whole number in `weight.min`..`weight.max` too (a missing one takes `weight.default`).
 */
type ListSetting = SettingBase & {
  type: 'list';
  min: number;
  max: number;
  placeholder?: string;
  /** `low` and `high` say what the ends mean ("rare", "often"). */
  weight?: {
    label: string;
    min: number;
    max: number;
    default: number;
    low?: string;
    high?: string;
  };
  default: ListItem[];
};

/**
 * The words viewers type to play (see "Chat commands" below). At most one per game, key
 * `commands` by convention (`chatCommandsField`). The value maps each command `id` to the word
 * the creator chose; `default` has a word for every command.
 */
type CommandsSetting = SettingBase & {
  type: 'commands';
  /** 1–12 commands, ids unique, no word reaching two commands. */
  commands: ChatCommand[];
  default: CommandWords;
};

/** One command a game's parser reads. */
type ChatCommand = {
  /** Lower-case letters, digits and `-`, at most 24 characters: the word the game receives. */
  id: string;
  /** What it does, for the creator's form: at most 60 characters. */
  label: string;
  /** Other words that always work too (another language, an older name): at most 6, one word each. */
  words?: string[];
  /** The game reads the words after the command too (`attack eu-w`). */
  args?: boolean;
};

/** Command id → the word viewers type: one word, letters and digits, at most 12 characters. */
type CommandWords = Record<string, string>;

type SettingsPreset = {
  id: string;
  label: string;
  help: string;
  /** Some or all of the settings. */
  values: Record<string, SettingValue>;
};

type SettingValue = number | string | boolean | GiftRule[] | ListItem[] | CommandWords;
type SettingValues = Record<string, SettingValue>;

/** In words the creator can act on. `key` is '' when the problem is the whole input. */
interface SettingProblem {
  key: string;
  message: string;
}
type SettingsResult =
  | { ok: true; values: SettingValues }
  | { ok: false; problems: SettingProblem[] };
interface SettingsCheckOptions {
  /** The word filter for `text` values (default: the shipped list). */
  names?: NameFilter;
}

/** Defaults filled in, text cleaned; or every problem. A key the game does not have is refused. */
declare function validateSettings(
  spec: SettingsSpec,
  input: unknown,
  options?: SettingsCheckOptions,
): SettingsResult;
/** Saved values against today's description: what is still allowed is kept, the rest reset. */
declare function repairSettings(
  spec: SettingsSpec,
  saved: unknown,
  options?: SettingsCheckOptions,
): { values: SettingValues; notices: SettingProblem[] };
/** Defaults overlaid by saved values of the right kind, no range checks (bringing a match back). */
declare function mergeSettings(spec: SettingsSpec, saved: unknown): SettingValues;
declare function settingDefaults(spec: SettingsSpec): SettingValues;
/** `15 minutes`, `90 seconds`, `2 min 30 s`. */
declare function formatDuration(sec: number): string;
/** The `commands` setting for a game: key `commands`, group `Chat`; `defaults` maps id → word. */
declare function chatCommandsField(
  commands: readonly ChatCommand[],
  defaults?: Readonly<CommandWords>,
): CommandsSetting;
// #endregion settings
export type _SettingsSpec = Expect<Same<SettingsSpec, C.SettingsSpec>>;
export type _NumberSetting = Expect<Same<NumberSetting, C.NumberSetting>>;
export type _DurationSetting = Expect<Same<DurationSetting, C.DurationSetting>>;
export type _ChoiceSetting = Expect<Same<ChoiceSetting, C.ChoiceSetting>>;
export type _ChoiceOption = Expect<Same<ChoiceOption, C.ChoiceOption>>;
export type _ToggleSetting = Expect<Same<ToggleSetting, C.ToggleSetting>>;
export type _TextSetting = Expect<Same<TextSetting, C.TextSetting>>;
export type _GiftsSetting = Expect<Same<GiftsSetting, C.GiftsSetting>>;
export type _ListSetting = Expect<Same<ListSetting, C.ListSetting>>;
export type _ListItem = Expect<Same<ListItem, C.ListItem>>;
export type _CommandsSetting = Expect<Same<CommandsSetting, C.CommandsSetting>>;
export type _ChatCommand = Expect<Same<ChatCommand, C.ChatCommand>>;
export type _CommandWords = Expect<Equal<CommandWords, C.CommandWords>>;
export type _chatCommandsField = Expect<
  Same<Parameters<typeof chatCommandsField>, Parameters<typeof C.chatCommandsField>>
>;
export type _Setting = Expect<Equal<Setting['type'], C.Setting['type']>>;
export type _SettingsPreset = Expect<Same<SettingsPreset, C.SettingsPreset>>;
export type _SettingValue = Expect<Equal<SettingValue, C.SettingValue>>;
export type _SettingValues = Expect<Equal<SettingValues, C.SettingValues>>;
export type _SettingProblem = Expect<Equal<SettingProblem, C.SettingProblem>>;
export type _SettingsResult = Expect<Equal<SettingsResult, C.SettingsResult>>;
export type _SettingsCheckOptions = Expect<Equal<SettingsCheckOptions, C.SettingsCheckOptions>>;
export type _validateSettings = Expect<
  Same<Parameters<typeof validateSettings>, Parameters<typeof C.validateSettings>>
>;
export type _validateSettingsOut = Expect<
  Equal<ReturnType<typeof validateSettings>, ReturnType<typeof C.validateSettings>>
>;
export type _repairSettings = Expect<
  Same<Parameters<typeof repairSettings>, Parameters<typeof C.repairSettings>>
>;
export type _repairSettingsOut = Expect<
  Equal<ReturnType<typeof repairSettings>, ReturnType<typeof C.repairSettings>>
>;
export type _mergeSettings = Expect<
  Same<Parameters<typeof mergeSettings>, Parameters<typeof C.mergeSettings>>
>;
export type _settingDefaults = Expect<
  Same<Parameters<typeof settingDefaults>, Parameters<typeof C.settingDefaults>>
>;
export type _formatDuration = Expect<Equal<typeof formatDuration, typeof C.formatDuration>>;

// #region gift-rules
/** How big the reaction on screen is. */
type GiftSize = 'small' | 'medium' | 'big';

/** Something a gift can do in this game, declared in the `gifts` setting's `actions`. */
type GiftActionSpec = {
  /** Lower-case letters, digits and `-`, at most 40 characters; never `thanks`. */
  id: string;
  /** Plain words, at most 40 characters: "Rocket", "Add time". */
  label: string;
  /** What it does, at most 200 characters. */
  help: string;
  /** The default reaction size on screen. */
  size: GiftSize;
  /** A number the creator can set on each rule for this action ("Seconds to add"). */
  amount?: GiftAmountSpec;
  /** Only works for a viewer on a team (the editor says so). */
  needsTeam?: boolean;
};
type GiftAmountSpec = {
  /** At most 40 characters. */
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  /** Shown after the number (`s`, `points`); without one the guide says `×3`. */
  unit?: string;
};

/**
 * The creator's rule. `when` is one gift (by its provider id, or else by its name, case and
 * spacing aside) or every gift whose ONE unit is worth `coinsFrom` to `coinsTo` coins (no top:
 * and up). `do` is an action id or `thanks` (thanked on screen, no effect).
 */
type GiftRule = {
  when: GiftById | GiftCoinRange;
  /** Up to 36 characters on overlays that declare a caption label. */
  caption?: string;
  do: string;
  /** Only for an action with an `amount`; its default when left out. */
  amount?: number;
};
type GiftById = {
  gift: string;
  /** At most 40 characters, shown on the stream (cleaned, word-filtered, never a link). */
  name: string;
  /** Coins per unit when the rule was made: shown in the guide, never matched. */
  coins?: number;
};
type GiftCoinRange = { coinsFrom: number; coinsTo?: number };

/** What a gift triggers. */
interface ResolvedGift {
  /** The action's id, or `thanks`. */
  action: string;
  /** Clamped to the action's range and on its step; 1 without an amount, 0 for `thanks`. */
  amount: number;
  /** The action's size; `thanks` is sized by the gift's coins. */
  size: GiftSize;
  /** The rule that matched: its place in the creator's list, from 0. */
  rule: number;
}

/**
 * Which rule a gift falls under, or `null` when none does (thank the gifter, nothing else). Pure:
 * call it in `mapEvent` on the event that ends the streak. A rule for the gift wins over any coin
 * range; ranges are checked from the most coins down (the narrower first from the same coins);
 * a rule whose action the game does not declare is skipped.
 */
declare function resolveGift(
  rules: readonly GiftRule[],
  payload: Pick<GiftPayload, 'giftId' | 'coinValue'> & { giftName?: string },
  actions: readonly GiftActionSpec[],
): ResolvedGift | null;

/** One row of the gift guide, in words: `when` "100+ coins", `does` "Rocket ×2". */
type GiftGuideRow = {
  when: string;
  gift?: string;
  coins?: number;
  coinsTo?: number;
  does: string;
  action: string;
  amount: number;
  size: GiftSize;
};
/** The gift guide: one row per rule the game can act on, in the creator's order. */
declare function giftGuide(
  rules: readonly GiftRule[],
  actions: readonly GiftActionSpec[],
  useCaptions?: boolean,
): GiftGuideRow[];
/** A setting value as rules: `[]` when it is not a list. */
declare function giftRulesOf(value: unknown): readonly GiftRule[];
// #endregion gift-rules
export type _GiftSize = Expect<Equal<GiftSize, C.GiftSize>>;
export type _GiftActionSpec = Expect<Same<GiftActionSpec, C.GiftActionSpec>>;
export type _GiftAmountSpec = Expect<Same<GiftAmountSpec, C.GiftAmountSpec>>;
export type _GiftRule = Expect<Same<GiftRule, C.GiftRule>>;
export type _GiftById = Expect<Same<GiftById, C.GiftById>>;
export type _GiftCoinRange = Expect<Same<GiftCoinRange, C.GiftCoinRange>>;
export type _ResolvedGift = Expect<Same<ResolvedGift, C.ResolvedGift>>;
export type _GiftGuideRow = Expect<Same<GiftGuideRow, C.GiftGuideRow>>;
export type _resolveGift = Expect<Equal<typeof resolveGift, typeof C.resolveGift>>;
export type _giftGuide = Expect<Equal<typeof giftGuide, typeof C.giftGuide>>;
export type _giftRulesOf = Expect<Equal<typeof giftRulesOf, typeof C.giftRulesOf>>;

// #region gift-guide
/**
 * "Show gift guide on screen": a toggle the platform adds to every game's form (key
 * `showGiftGuide`, on by default, in the gift rules' group). Off, `session.settings.giftGuide` is
 * an empty list: draw no gift guide. The gifts themselves keep working exactly as their rules say.
 */
declare const giftGuideSetting: ToggleSetting;
/** A form with the switch added (a game that already owns `showGiftGuide` keeps its field). */
declare function withGiftGuideSetting(fields: readonly Setting[]): Setting[];
/** The switch's key in this form, or undefined when the form has none. */
declare function giftGuideFieldKey(fields: readonly Setting[]): string | undefined;
/** Whether the stream shows the gift guide with these values: on unless turned off. */
declare function showsGiftGuide(
  values: Readonly<Record<string, unknown>>,
  fields?: readonly Setting[],
): boolean;
// #endregion gift-guide
export type _giftGuideSetting = Expect<Same<typeof giftGuideSetting, typeof C.giftGuideSetting>>;
export type _withGiftGuideSetting = Expect<
  Same<Parameters<typeof withGiftGuideSetting>, Parameters<typeof C.withGiftGuideSetting>>
>;
export type _withGiftGuideSettingOut = Expect<
  Same<ReturnType<typeof withGiftGuideSetting>, ReturnType<typeof C.withGiftGuideSetting>>
>;
export type _giftGuideFieldKey = Expect<
  Same<Parameters<typeof giftGuideFieldKey>, Parameters<typeof C.giftGuideFieldKey>>
>;
export type _giftGuideFieldKeyOut = Expect<
  Equal<ReturnType<typeof giftGuideFieldKey>, ReturnType<typeof C.giftGuideFieldKey>>
>;
export type _showsGiftGuide = Expect<
  Same<Parameters<typeof showsGiftGuide>, Parameters<typeof C.showsGiftGuide>>
>;
export type _showsGiftGuideOut = Expect<
  Equal<ReturnType<typeof showsGiftGuide>, ReturnType<typeof C.showsGiftGuide>>
>;

// #region screen-language
/**
 * "Language on screen": a choice the platform adds to every game's and overlay's form (key
 * `screenLanguage`, in a "Screen" group after the gift guide switch): `account` (the default, the
 * creator's account language), `en` or `ro`. The host sends the result as
 * `session.settings.language`.
 */
declare const screenLanguageSetting: ChoiceSetting;
/** A form with the setting added, after the gift guide switch whose key is given (else at the end). */
declare function withScreenLanguageSetting(
  fields: readonly Setting[],
  giftGuideKey?: string,
): Setting[];
/** The setting's key in this form, or undefined when the form has none. */
declare function screenLanguageFieldKey(fields: readonly Setting[]): string | undefined;
/** The language chosen with these values: `en` or `ro`, null for "Same as my account". */
declare function chosenScreenLanguage(
  values: Readonly<Record<string, unknown>>,
  fields?: readonly Setting[],
): 'en' | 'ro' | null;
// #endregion screen-language
export type _screenLanguageSetting = Expect<
  Same<typeof screenLanguageSetting, typeof C.screenLanguageSetting>
>;
export type _withScreenLanguageSetting = Expect<
  Same<Parameters<typeof withScreenLanguageSetting>, Parameters<typeof C.withScreenLanguageSetting>>
>;
export type _withScreenLanguageSettingOut = Expect<
  Same<ReturnType<typeof withScreenLanguageSetting>, ReturnType<typeof C.withScreenLanguageSetting>>
>;
export type _screenLanguageFieldKey = Expect<
  Same<Parameters<typeof screenLanguageFieldKey>, Parameters<typeof C.screenLanguageFieldKey>>
>;
export type _screenLanguageFieldKeyOut = Expect<
  Equal<ReturnType<typeof screenLanguageFieldKey>, ReturnType<typeof C.screenLanguageFieldKey>>
>;
export type _chosenScreenLanguage = Expect<
  Same<Parameters<typeof chosenScreenLanguage>, Parameters<typeof C.chosenScreenLanguage>>
>;
export type _chosenScreenLanguageOut = Expect<
  Equal<ReturnType<typeof chosenScreenLanguage>, ReturnType<typeof C.chosenScreenLanguage>>
>;

// #region capabilities
/** The manifest fields the capability functions read. */
type CapabilityFields = Pick<
  GameManifest,
  'renderers' | 'supportedInputTypes' | 'requiredEvents' | 'display' | 'render' | 'modes'
> &
  Partial<Pick<GameManifest, 'kind' | 'capabilities'>>;

/** Every capability with its default filled in: what the platform acts on. */
interface ResolvedCapabilities {
  display: DisplayCapabilities;
  modes: PlayModes;
  requiredEvents: LiveEventType[];
  supportedInputTypes: LiveEventType[];
  render: { targetFps: number; preferredAspectRatio: AspectRatio };
}

type CompatibilitySurface = 'website' | 'mobile' | 'overlay' | 'cloud';

interface SurfaceCompatibility {
  surface: CompatibilitySurface;
  /** "Cloud render" */
  label: string;
  /** "Cloud" */
  short: string;
  supported: boolean;
  /** Why not, most basic first. Empty when supported. */
  reasons: string[];
}

interface Compatibility {
  surfaces: Record<CompatibilitySurface, SurfaceCompatibility>;
  /** "Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)" */
  summary: string;
}

declare function resolveCapabilities(manifest: CapabilityFields): ResolvedCapabilities;
declare function compatibility(manifest: CapabilityFields): Compatibility;
/** The contradictions `GameManifestSchema` refuses, each with a message saying what to change. */
declare function manifestProblems(
  manifest: CapabilityFields,
): { path: (string | number)[]; message: string }[];
// #endregion capabilities
export type _CapabilityFields = Expect<Same<CapabilityFields, C.CapabilityFields>>;
export type _ResolvedCapabilities = Expect<Same<ResolvedCapabilities, C.ResolvedCapabilities>>;
export type _CompatibilitySurface = Expect<Equal<CompatibilitySurface, C.CompatibilitySurface>>;
export type _SurfaceCompatibility = Expect<Equal<SurfaceCompatibility, C.SurfaceCompatibility>>;
export type _Compatibility = Expect<Equal<Compatibility, C.Compatibility>>;
export type _resolveCapabilities = Expect<
  Same<Parameters<typeof resolveCapabilities>, Parameters<typeof C.resolveCapabilities>>
>;
export type _resolveCapabilitiesOut = Expect<
  Same<ReturnType<typeof resolveCapabilities>, ReturnType<typeof C.resolveCapabilities>>
>;
export type _compatibility = Expect<
  Same<Parameters<typeof compatibility>, Parameters<typeof C.compatibility>>
>;
export type _compatibilityOut = Expect<
  Equal<ReturnType<typeof compatibility>, ReturnType<typeof C.compatibility>>
>;
export type _manifestProblems = Expect<
  Equal<ReturnType<typeof manifestProblems>, ReturnType<typeof C.manifestProblems>>
>;

// #region state-sync
type SessionStatus = 'lobby' | 'running' | 'paused' | 'ended' | 'interrupted';

/** A JSON-Patch-style change; `path` is a JSON Pointer into the public state. */
type StatePatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'replace'; path: string; value: unknown }
  | { op: 'remove'; path: string };

/** Operations that turn `prev` into `next` (both roots must be objects). */
declare function diffState(prev: unknown, next: unknown): StatePatchOp[];
/** Apply operations without mutating `doc`. Throws on a path whose parent is missing. */
declare function applyPatch<T>(doc: T, ops: readonly StatePatchOp[]): T;

/** Every message a client can receive (shapes and real examples: docs/events.md §7). */
type ServerMessageType =
  | 'session.snapshot'
  | 'session.status'
  | 'state.delta'
  | 'game.effect'
  | 'action.result'
  | 'scoreboard.updated'
  | 'connection.health'
  | 'leaderboard.updated'
  | 'session.camera'
  | 'session.audio'
  | 'session.gift'
  | 'session.settings'
  | 'actors.updated'
  | 'action.refused';
// #endregion state-sync
export type _SessionStatus = Expect<Equal<SessionStatus, C.SessionStatus>>;
export type _StatePatchOp = Expect<Same<StatePatchOp, C.StatePatchOp>>;
export type _diffState = Expect<Same<ReturnType<typeof diffState>, ReturnType<typeof C.diffState>>>;
export type _applyPatch = Expect<
  Same<Parameters<typeof applyPatch<{ a: 1 }>>, Parameters<typeof C.applyPatch<{ a: 1 }>>>
>;
export type _ServerMessageType = Expect<Equal<ServerMessageType, C.ServerMessage['type']>>;

// #region names
/** Bounded (20 code points), invisible and spoofing characters removed; never empty. */
declare function sanitizeDisplayName(raw: string, fallbackSeed?: string): string;
/** The shared stand-in for a player a creator hid: same id, name "hidden player". */
declare function hiddenProfile(actor: Pick<ActorProfile, 'actorId' | 'provider'>): ActorProfile;
// #endregion names
export type _sanitizeDisplayName = Expect<
  Equal<typeof sanitizeDisplayName, typeof C.sanitizeDisplayName>
>;
export type _hiddenProfile = Expect<
  Same<Parameters<typeof hiddenProfile>, Parameters<typeof C.hiddenProfile>>
>;

// #region overlay
/** `game`, or `overlay` (ADR-035): no teams, rounds or winner; drawn over the creator's camera. */
declare function programKind(manifest: { kind?: ProgramKind | undefined }): ProgramKind;
declare const ProgramKindSchema: z.ZodEnum<{ game: 'game'; overlay: 'overlay' }>;

/** The "Look" settings the platform adds to every overlay's form (their keys are reserved). */
declare const OVERLAY_SETTINGS: readonly Setting[];
declare const OVERLAY_SETTING_KEYS: readonly string[];
declare const OVERLAY_LOOK_GROUP: string;

type OverlayTheme = 'coral' | 'cobalt' | 'mint' | 'butter' | 'ink';
/** Inside TikTok's safe zones: under its header, in the middle, or just above the comments. */
type OverlayPosition = 'top' | 'middle' | 'bottom';
type OverlaySize = 'small' | 'medium' | 'large';
declare const OVERLAY_THEMES: readonly OverlayTheme[];
declare const OVERLAY_POSITIONS: readonly OverlayPosition[];
declare const OVERLAY_SIZES: readonly OverlaySize[];
/** small 0.8, medium 1, large 1.2. */
declare const OVERLAY_SCALE: Record<OverlaySize, number>;

/** How an overlay looks on the stream: what pages read from its settings. */
interface OverlayLook {
  theme: OverlayTheme;
  position: OverlayPosition;
  overlayAlign?: 'left' | 'right';
  size: OverlaySize;
  sounds: boolean;
}
declare const DEFAULT_OVERLAY_LOOK: OverlayLook;
/** The look from a match's settings; anything missing or unknown is the default. */
declare function overlayLookOf(values: Readonly<SettingValues> | null | undefined): OverlayLook;
// #endregion overlay
export type _programKind = Expect<Equal<typeof programKind, typeof C.programKind>>;
export type _OverlayLook = Expect<Equal<OverlayLook, C.OverlayLook>>;
export type _OverlayTheme = Expect<Equal<OverlayTheme, C.OverlayTheme>>;
export type _OverlayPosition = Expect<Equal<OverlayPosition, C.OverlayPosition>>;
export type _OverlaySize = Expect<Equal<OverlaySize, C.OverlaySize>>;
export type _overlayLookOf = Expect<Equal<typeof overlayLookOf, typeof C.overlayLookOf>>;
export type _OVERLAY_SCALE = Expect<Equal<typeof OVERLAY_SCALE, typeof C.OVERLAY_SCALE>>;
