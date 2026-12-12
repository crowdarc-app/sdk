import { z } from 'zod';
import type { Setting } from './settings.ts';

/** A level of 0..1 (1 = full, as loud as the channel always was). */
const Level = z.number().min(0).max(1);

export const BroadcastSettingsSchema = z.strictObject({
  language: z.enum(['ro', 'en']),
  soundEffects: z.boolean(),
  giftVoice: z.boolean(),
  /** The game's sound effects level, 0..1. Absent = 1 (full). */
  effectsVolume: Level.optional(),
  /** The spoken thank-yous' level, 0..1. Absent = 1 (full). */
  voiceVolume: Level.optional(),
});
export type BroadcastSettings = z.infer<typeof BroadcastSettingsSchema>;
export type BroadcastLanguage = BroadcastSettings['language'];
export const defaultBroadcast: BroadcastSettings = {
  language: 'ro',
  soundEffects: true,
  giftVoice: true,
};

/**
 * A level from the settings form (a percentage, 0–100) as 0..1, or null for "full": a missing,
 * non-numeric or 100 % value, so settings saved before the levels existed read exactly as before.
 */
function level(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const share = Math.min(100, Math.max(0, value)) / 100;
  return share === 1 ? null : share;
}

/**
 * The broadcast mix from a creator's settings values (missing values take their defaults). The
 * two levels are read as the form holds them, in percent (0–100), and come out as 0..1; they are
 * left out at 100 %, which is what an absent level means.
 */
export function broadcastSettings(
  values: Partial<Record<keyof BroadcastSettings, unknown>> = {},
): BroadcastSettings {
  const effectsVolume = level(values.effectsVolume),
    voiceVolume = level(values.voiceVolume);
  return {
    language: values.language === 'en' ? 'en' : 'ro',
    soundEffects: values.soundEffects !== false,
    giftVoice: values.giftVoice !== false,
    ...(effectsVolume !== null && { effectsVolume }),
    ...(voiceVolume !== null && { voiceVolume }),
  };
}
/** A level of a `BroadcastSettings` value as a share (0..1, default 1). */
export function broadcastLevel(settings: BroadcastSettings, channel: 'effects' | 'voice'): number {
  const value = channel === 'effects' ? settings.effectsVolume : settings.voiceVolume;
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}
/** The value the settings form holds for a level (percent, 0–100). */
export function broadcastLevelPercent(
  settings: BroadcastSettings,
  channel: 'effects' | 'voice',
): number {
  return Math.round(broadcastLevel(settings, channel) * 100);
}

const languageField: Setting = {
  key: 'language',
  type: 'choice',
  group: 'Audio',
  label: 'Voice language',
  help: 'The language the gift announcer speaks in. The words on screen follow “Language on screen”.',
  options: [
    { value: 'ro', label: 'Română' },
    { value: 'en', label: 'English' },
  ],
  display: 'segmented',
  default: 'ro',
};
const effectsField: Setting = {
  key: 'soundEffects',
  type: 'toggle',
  group: 'Audio',
  label: 'Efecte de joc / Game sounds',
  default: true,
};
const voiceField: Setting = {
  key: 'giftVoice',
  type: 'toggle',
  group: 'Audio',
  label: 'Voce pentru cadouri / Gift announcer',
  default: true,
};
const effectsLevelField: Setting = {
  key: 'effectsVolume',
  type: 'number',
  group: 'Audio',
  label: 'Game sounds level',
  help: 'How loud the game’s own sounds are, under the spoken thank-yous. 100 % is the usual level.',
  min: 0,
  max: 100,
  step: 5,
  unit: '%',
  display: 'slider',
  default: 100,
};
const voiceLevelField: Setting = {
  key: 'voiceVolume',
  type: 'number',
  group: 'Audio',
  label: 'Gift announcer level',
  help: 'How loud the spoken thank-yous for gifts are. 100 % is the usual level.',
  min: 0,
  max: 100,
  step: 5,
  unit: '%',
  display: 'slider',
  default: 100,
};

/** The language and the two switches (games that list them in their own manifest keep these). */
export const broadcastFields: readonly Setting[] = [languageField, effectsField, voiceField];

/** The two levels, in percent: each sits right after its switch in `broadcastFormFields`. */
export const broadcastLevelFields: readonly Setting[] = [effectsLevelField, voiceLevelField];

/** Every audio setting the platform adds to a game's form, each level right after its switch. */
export const broadcastFormFields: readonly Setting[] = [
  languageField,
  effectsField,
  effectsLevelField,
  voiceField,
  voiceLevelField,
];
