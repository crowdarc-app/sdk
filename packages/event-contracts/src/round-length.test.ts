import { expect, it } from 'vitest';
import { MIN_ROUND_SEC, roundLengthSetting, roundMsOf } from './round-length.ts';
import { SettingSchema, validateSettings } from './settings.ts';

it('describes a round length of at least 30 seconds in the Rounds group', () => {
  const field = roundLengthSetting({ default: 60, max: 180 });
  expect(SettingSchema.parse(field)).toEqual(field);
  expect(field).toMatchObject({
    key: 'roundSec',
    type: 'duration',
    label: 'Round length',
    group: 'Rounds',
    min: MIN_ROUND_SEC,
    max: 180,
    step: 5,
    display: 'seconds',
    default: 60,
  });
  expect(MIN_ROUND_SEC).toBe(30);
});

it('refuses a round shorter than 30 seconds, a default out of range, or steps that do not fit', () => {
  expect(() => roundLengthSetting({ min: 20, default: 30, max: 60 })).toThrow(/at least 30/);
  expect(() => roundLengthSetting({ default: 20, max: 60 })).toThrow(/outside/);
  expect(() => roundLengthSetting({ default: 200, max: 180 })).toThrow(/outside/);
  expect(() => roundLengthSetting({ default: 45, max: 120, step: 20 })).toThrow(/steps/);
});

it('reads the length in milliseconds, clamped to the range, the default when missing', () => {
  const field = roundLengthSetting({ default: 60, max: 180 });
  expect(roundMsOf({}, field)).toBe(60_000);
  expect(roundMsOf({ roundSec: 90 }, field)).toBe(90_000);
  expect(roundMsOf({ roundSec: 5 }, field)).toBe(30_000);
  expect(roundMsOf({ roundSec: 999 }, field)).toBe(180_000);
  expect(roundMsOf({ roundSec: 'long' }, field)).toBe(60_000);
  const spec = { fields: [field] };
  expect(validateSettings(spec, { roundSec: 20 }).ok).toBe(false);
  expect(validateSettings(spec, { roundSec: 45 }).ok).toBe(true);
});
