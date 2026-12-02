import { settingDefaults, validateSettings } from '@platform/event-contracts';
import { applyAction } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config.ts';
import { tugOfWar } from './configurable.ts';
import { ACTIONS } from './game.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings, SETTINGS } from './settings.ts';
import type { TugOfWarState } from './state.ts';

const values = (input: Record<string, unknown> = {}) => {
  const checked = validateSettings(SETTINGS, input);
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return checked.values;
};

describe('Tug of War settings', () => {
  it('default to the config the game always had', () => {
    expect({ ...DEFAULT_CONFIG, ...configFromSettings(settingDefaults(SETTINGS)) }).toEqual(
      DEFAULT_CONFIG,
    );
    expect(MANIFEST.settings).toBe(SETTINGS);
  });

  it('change what they say', () => {
    expect(configFromSettings(values({ roundSec: 30 })).roundMs).toBe(30_000);
    expect(configFromSettings(values({ winLine: 150 })).winAt).toBe(150);
    expect(configFromSettings(values({ pullStrength: 'strong' })).pull).toMatchObject({
      min: 2,
      max: 5,
    });
    expect(configFromSettings(values({ helpSmallerTeam: false })).underdogMaxBonus).toBe(1);
    expect(configFromSettings(values({ giftPower: false })).gifts?.enabled).toBe(false);
  });

  it('are refused outside their limits', () => {
    expect(validateSettings(SETTINGS, { roundSec: 20 }).ok).toBe(false);
    expect(validateSettings(SETTINGS, { roundSec: 330 }).ok).toBe(false);
    expect(validateSettings(SETTINGS, { winLine: 45 }).ok).toBe(false);
    expect(validateSettings(SETTINGS, { pullStrength: 'huge' }).ok).toBe(false);
  });

  it('build a game that plays by them', () => {
    const game = tugOfWar.create(values({ winLine: 50, pullStrength: 'strong' }));
    const state: TugOfWarState = {
      ...game.createInitialState(1),
      round: { index: 1, phase: 'active', startedAt: 0, endsAt: 90_000, winner: null },
      rope: 48,
    };
    const pulled = applyAction(game, {
      sessionId: 's',
      state,
      now: 1_000,
      sessionSeed: 1,
      action: {
        schemaVersion: 1,
        actionId: 'a1',
        sessionId: 's',
        actorId: 'ana',
        type: ACTIONS.pull,
        params: { via: 'comment' },
      },
    });
    if (pulled.status !== 'accepted') throw new Error(pulled.status);
    // A strong pull of at least 2 reaches the 50 line: the round ends at once.
    expect(pulled.state.rope).toBe(50);
    expect(pulled.state.round).toMatchObject({ phase: 'ended', winner: 'red' });
    expect(game.round?.(pulled.state)).toEqual({
      index: 1,
      phase: 'ended',
      winner: 'red',
      endsAt: 90_000,
    });
  });
});
