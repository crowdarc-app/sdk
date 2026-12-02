import { z } from 'zod';
import type { Setting } from './settings.ts';

export const BroadcastSettingsSchema = z.strictObject({
  language: z.enum(['ro', 'en']),
  soundEffects: z.boolean(),
  giftVoice: z.boolean(),
});
export type BroadcastSettings = z.infer<typeof BroadcastSettingsSchema>;
export type BroadcastLanguage = BroadcastSettings['language'];
export const defaultBroadcast: BroadcastSettings = {
  language: 'ro',
  soundEffects: true,
  giftVoice: true,
};
export function broadcastSettings(
  values: Partial<Record<keyof BroadcastSettings, unknown>> = {},
): BroadcastSettings {
  return {
    language: values.language === 'en' ? 'en' : 'ro',
    soundEffects: values.soundEffects !== false,
    giftVoice: values.giftVoice !== false,
  };
}
export const broadcastFields: readonly Setting[] = [
  {
    key: 'language',
    type: 'choice',
    group: 'Audio',
    label: 'Limbă / Language',
    options: [
      { value: 'ro', label: 'Română' },
      { value: 'en', label: 'English' },
    ],
    display: 'segmented',
    default: 'ro',
  },
  {
    key: 'soundEffects',
    type: 'toggle',
    group: 'Audio',
    label: 'Efecte de joc / Game sounds',
    default: true,
  },
  {
    key: 'giftVoice',
    type: 'toggle',
    group: 'Audio',
    label: 'Voce pentru cadouri / Gift announcer',
    default: true,
  },
];
