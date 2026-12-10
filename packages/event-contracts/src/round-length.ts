import type { DurationSetting, SettingValues } from './settings.ts';

/**
 * How long viewers get to play: the shortest round any game may offer, in seconds. A LIVE
 * audience needs time to read the screen, type in chat over a few seconds of stream delay, and see
 * what they changed, so no playable round is shorter (a countdown or a result may be).
 */
export const MIN_ROUND_SEC = 30;

export interface RoundLengthOptions {
  /** The value's name, `roundSec` unless the game already saved another. */
  key?: string;
  /** What the creator reads; `Round length` unless the game's unit has its own name. */
  label?: string;
  /** What changes, in plain words. Default: the general sentence below. */
  help?: string;
  group?: string;
  /** Seconds, at least `MIN_ROUND_SEC`. */
  default: number;
  /** Seconds, at least `MIN_ROUND_SEC` (the default). */
  min?: number;
  /** Seconds. */
  max: number;
  /** Seconds between values; 5 unless given. */
  step?: number;
  display?: DurationSetting['display'];
  advanced?: boolean;
}

export const ROUND_LENGTH_HELP =
  'How long viewers have to play each round. Longer rounds give late joiners time to catch up.';

/**
 * The round length setting of a game (a `duration` in the Rounds group), never shorter than
 * `MIN_ROUND_SEC`. Throws on a description that breaks that, so a game cannot ship one.
 */
export function roundLengthSetting(options: RoundLengthOptions): DurationSetting {
  const min = options.min ?? MIN_ROUND_SEC;
  const step = options.step ?? 5;
  if (min < MIN_ROUND_SEC) throw new Error(`a round lasts at least ${MIN_ROUND_SEC} s, not ${min}`);
  if (options.default < min || options.default > options.max)
    throw new Error(`round length default ${options.default} is outside ${min}–${options.max}`);
  if ((options.default - min) % step !== 0 || (options.max - min) % step !== 0)
    throw new Error(`round length ${min}–${options.max} does not go in steps of ${step}`);
  return {
    key: options.key ?? 'roundSec',
    type: 'duration',
    label: options.label ?? 'Round length',
    help: options.help ?? ROUND_LENGTH_HELP,
    group: options.group ?? 'Rounds',
    min,
    max: options.max,
    step,
    display: options.display ?? 'seconds',
    default: options.default,
    ...(options.advanced && { advanced: true }),
  };
}

/**
 * A round length in milliseconds from a creator's values: the setting's value when it is a whole
 * number of seconds inside its range, else its default. Values come checked from the platform;
 * this also covers a game created directly (tests, practice pages) with missing or odd values.
 */
export function roundMsOf(values: Readonly<SettingValues>, setting: DurationSetting): number {
  const v = values[setting.key];
  const sec =
    typeof v === 'number' && Number.isFinite(v)
      ? Math.min(setting.max, Math.max(setting.min, Math.round(v)))
      : setting.default;
  return sec * 1_000;
}
