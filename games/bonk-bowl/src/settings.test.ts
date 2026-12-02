import { settingDefaults, validateSettings } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config.ts';
import { bonkBowl } from './configurable.ts';
import { DEFAULT_GIFT_RULES } from './gifts.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings, SETTINGS } from './settings.ts';

const values = (input: Record<string, unknown> = {}) => {
  const checked = validateSettings(SETTINGS, input);
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return checked.values;
};
const config = (input: Record<string, unknown> = {}) => ({
  ...DEFAULT_CONFIG,
  ...configFromSettings(values(input)),
});

describe('Bonk Bowl settings', () => {
  it('default to the game’s own numbers', () => {
    expect(config()).toEqual(DEFAULT_CONFIG);
    expect(MANIFEST.settings).toBe(SETTINGS);
  });

  it('change what they say', () => {
    expect(config({ roundSec: 60 }).roundMs).toBe(60_000);
    expect(config({ bossEvery: 'off' }).bossEvery).toBe(0);
    expect(config({ bossEvery: '3' }).bossEvery).toBe(3);
    expect(config({ mode: 'teams' }).mode).toBe('teams');
    expect(config({ joinWord: 'wolfpack' }).joinWord).toBe('WOLFPACK');
    expect(config({ ringSize: 'small' })).toMatchObject({ ringCap: 24, houseMin: 8 });
    expect(config({ ringSize: 'big' })).toMatchObject({ ringCap: 60, houseMin: 12 });
    expect(config({ houseFighters: false }).houseMin).toBe(0);
    expect(config({ rejoin: false }).rejoin.enabled).toBe(false);
    expect(config({ likeHeal: false }).likes.enabled).toBe(false);
    expect(config({ giftPower: false }).gifts.enabled).toBe(false);
    const rules = [
      { when: { gift: 'rose', name: 'Rose' }, do: 'summon' },
      { when: { coinsFrom: 1 }, do: 'dash' },
    ];
    expect(config({ giftRules: rules }).gifts.rules).toEqual(rules);
    expect(config({ giftRules: [] }).gifts.rules).toEqual([]);
  });

  it('start from gift rules that give a small, a medium and a big gift its power', () => {
    expect(config().gifts.rules).toEqual(DEFAULT_GIFT_RULES);
    const field = SETTINGS.fields.find((f) => f.key === 'giftRules');
    expect(field?.type === 'gifts' && field.actions.map((a) => a.id)).toEqual([
      'shield',
      'grow',
      'dash',
      'shockwave',
      'summon',
    ]);
    // A rule for something gifts cannot do here, or two rules for one gift, is refused.
    expect(
      validateSettings(SETTINGS, { giftRules: [{ when: { coinsFrom: 1 }, do: 'rocket' }] }).ok,
    ).toBe(false);
    const rose = { when: { gift: 'rose', name: 'Rose' }, do: 'grow' };
    expect(validateSettings(SETTINGS, { giftRules: [rose, rose] }).ok).toBe(false);
  });

  it('keep rounds between one and two minutes', () => {
    expect(validateSettings(SETTINGS, { roundSec: 45 }).ok).toBe(false);
    expect(validateSettings(SETTINGS, { roundSec: 135 }).ok).toBe(false);
    expect(validateSettings(SETTINGS, { ringSize: 'huge' }).ok).toBe(false);
    expect(validateSettings(SETTINGS, { joinWord: 'see www.example.com' }).ok).toBe(false);
  });

  it('build a game for every preset and every choice', () => {
    const sets: Record<string, unknown>[] = [{}, ...(SETTINGS.presets ?? []).map((p) => p.values)];
    for (const field of SETTINGS.fields)
      if (field.type === 'choice')
        for (const o of field.options) sets.push({ [field.key]: o.value });
    for (const set of sets) {
      const game = bonkBowl.create({ ...settingDefaults(SETTINGS), ...values(set) });
      expect(game.manifest.gameId).toBe('bonk-bowl');
      expect(game.createInitialState(1).round.index).toBe(1);
    }
  });

  it('say what they do in plain words', () => {
    for (const field of SETTINGS.fields) {
      const words = `${field.label} ${field.help ?? ''}`.toLowerCase();
      for (const jargon of ['config', 'tick', 'spawn', 'queue', 'cap', 'hp', 'tier', 'npc', 'bot'])
        expect(words).not.toMatch(new RegExp(`\\b${jargon}\\b`));
    }
  });
});
