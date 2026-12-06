import { describe, expect, it } from 'vitest';
import {
  BroadcastSettingsSchema,
  broadcastFields,
  broadcastFormFields,
  broadcastLevel,
  broadcastLevelFields,
  broadcastLevelPercent,
  broadcastSettings,
  defaultBroadcast,
} from './broadcast-audio.ts';
import { SettingsSpecSchema, settingDefaults, validateSettings } from './settings.ts';

describe('broadcast audio settings', () => {
  it('reads settings saved before the levels existed exactly as before', () => {
    expect(broadcastSettings({})).toEqual(defaultBroadcast);
    expect(broadcastSettings({ language: 'en', soundEffects: false, giftVoice: true })).toEqual({
      language: 'en',
      soundEffects: false,
      giftVoice: true,
    });
    expect(broadcastLevel(defaultBroadcast, 'effects')).toBe(1);
    expect(broadcastLevel(defaultBroadcast, 'voice')).toBe(1);
  });

  it('reads the two levels from percent, clamped, and leaves out a full level', () => {
    expect(broadcastSettings({ effectsVolume: 40, voiceVolume: 100 })).toEqual({
      ...defaultBroadcast,
      effectsVolume: 0.4,
    });
    expect(broadcastSettings({ effectsVolume: -20, voiceVolume: 250 })).toEqual({
      ...defaultBroadcast,
      effectsVolume: 0,
    });
    expect(broadcastSettings({ effectsVolume: 'loud', voiceVolume: Number.NaN })).toEqual(
      defaultBroadcast,
    );
    const quietEngine = broadcastSettings({ effectsVolume: 30, voiceVolume: 85 });
    expect(broadcastLevel(quietEngine, 'effects')).toBeCloseTo(0.3);
    expect(broadcastLevel(quietEngine, 'voice')).toBeCloseTo(0.85);
    expect(broadcastLevelPercent(quietEngine, 'effects')).toBe(30);
    expect(BroadcastSettingsSchema.safeParse(quietEngine).success).toBe(true);
  });

  it('validates the levels on the wire as 0..1 and optional', () => {
    expect(BroadcastSettingsSchema.safeParse(defaultBroadcast).success).toBe(true);
    expect(
      BroadcastSettingsSchema.safeParse({ ...defaultBroadcast, voiceVolume: 1.5 }).success,
    ).toBe(false);
  });

  it('keeps the switches list as it was and puts each level right after its switch', () => {
    expect(broadcastFields.map((f) => f.key)).toEqual(['language', 'soundEffects', 'giftVoice']);
    expect(broadcastLevelFields.map((f) => f.key)).toEqual(['effectsVolume', 'voiceVolume']);
    expect(broadcastFormFields.map((f) => [f.key, f.type, f.group])).toEqual([
      ['language', 'choice', 'Audio'],
      ['soundEffects', 'toggle', 'Audio'],
      ['effectsVolume', 'number', 'Audio'],
      ['giftVoice', 'toggle', 'Audio'],
      ['voiceVolume', 'number', 'Audio'],
    ]);
    for (const field of broadcastLevelFields)
      expect(field).toMatchObject({ min: 0, max: 100, unit: '%', display: 'slider', default: 100 });
  });

  it('is a valid settings form whose defaults read as the default mix', () => {
    const spec = { fields: [...broadcastFormFields] };
    expect(SettingsSpecSchema.safeParse(spec).success).toBe(true);
    const defaults = settingDefaults(spec);
    expect(defaults).toMatchObject({ effectsVolume: 100, voiceVolume: 100 });
    expect(broadcastSettings(defaults)).toEqual(defaultBroadcast);
    const checked = validateSettings(spec, { ...defaults, effectsVolume: 35 });
    expect(checked.ok).toBe(true);
    if (checked.ok) expect(broadcastSettings(checked.values).effectsVolume).toBeCloseTo(0.35);
    expect(validateSettings(spec, { ...defaults, voiceVolume: 120 }).ok).toBe(false);
  });
});
