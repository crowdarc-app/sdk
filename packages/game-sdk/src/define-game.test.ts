import { describe, expect, it } from 'vitest';
import { defineGame } from './define-game.ts';
import { type CounterState, counterManifest, counterModule } from './test-game.ts';
import type { GameModule } from './types.ts';

describe('defineGame', () => {
  it('requires an explicit public projection and a stable scope for viewer saves', () => {
    const viewerProgress = { world: 'summer-1', entries: () => [] };
    const game = { ...counterModule, viewerProgress };
    expect(() => defineGame(game)).toThrow(/publicState/);
    const safe = { ...game, publicState: () => ({}) };
    expect(() => defineGame(safe)).not.toThrow();
    for (const world of ['', 'Name', 'a/b', 'a'.repeat(49)])
      expect(() => defineGame({ ...safe, viewerProgress: { ...viewerProgress, world } })).toThrow(
        /world/,
      );
  });

  it('returns a frozen module for a valid game', () => {
    const game = defineGame(counterModule);
    expect(Object.isFrozen(game)).toBe(true);
    expect(game.manifest.gameId).toBe('counter-test');
  });

  it('fails fast on an invalid manifest, naming the offending field', () => {
    const bad: GameModule<CounterState> = {
      ...counterModule,
      manifest: { ...counterManifest, version: 'one' },
    };
    expect(() => defineGame(bad)).toThrow(/Invalid game manifest.*version/);
  });

  it('fails fast on a manifest whose capabilities contradict each other', () => {
    const bad: GameModule<CounterState> = {
      ...counterModule,
      manifest: { ...counterManifest, requiredEvents: ['gift'] },
    };
    expect(() => defineGame(bad)).toThrow(
      /Invalid game manifest.*requiredEvents\.0: requiredEvents lists "gift" but supportedInputTypes does not/,
    );
  });

  it('fails fast when a required function is missing', () => {
    const bad = {
      ...counterModule,
      reduceAction: undefined,
    } as unknown as GameModule<CounterState>;
    expect(() => defineGame(bad)).toThrow(/"reduceAction" must be a function/);
  });

  it('rejects a non-function tick but allows tick to be absent', () => {
    const withBadTick = { ...counterModule, tick: 'later' } as unknown as GameModule<CounterState>;
    expect(() => defineGame(withBadTick)).toThrow(/"tick" must be a function/);
    expect(() => defineGame(counterModule)).not.toThrow();
  });

  it('accepts a list of lobby actions and rejects anything else', () => {
    expect(() => defineGame({ ...counterModule, lobbyActions: ['counter.join'] })).not.toThrow();
    const bad = {
      ...counterModule,
      lobbyActions: 'counter.join',
    } as unknown as GameModule<CounterState>;
    expect(() => defineGame(bad)).toThrow(/"lobbyActions" must be a list of action types/);
    expect(() => defineGame({ ...counterModule, lobbyActions: [''] })).toThrow(/lobbyActions/);
  });

  it('fails fast on an invalid settings description, naming the setting', () => {
    const bad: GameModule<CounterState> = {
      ...counterModule,
      manifest: {
        ...counterManifest,
        settings: {
          fields: [
            {
              key: 'target',
              label: 'Target',
              group: 'Rules',
              type: 'number',
              min: 10,
              max: 100,
              step: 10,
              display: 'stepper',
              default: 5,
            },
          ],
        },
      },
    };
    expect(() => defineGame(bad)).toThrow(
      /Invalid game manifest: settings\.fields\.0\.default: "target": the default 5 is outside min\.\.max/,
    );
  });

  it('accepts a round function and rejects anything else', () => {
    const round = () => ({ index: 1, phase: 'active' as const, winner: null, endsAt: null });
    expect(defineGame({ ...counterModule, round }).round?.({ count: 0, lastRoll: null })).toEqual(
      round(),
    );
    const bad = { ...counterModule, round: 'later' } as unknown as GameModule<CounterState>;
    expect(() => defineGame(bad)).toThrow(/"round" must be a function/);
  });

  describe('overlays (ADR-035)', () => {
    const overlay: GameModule<CounterState> = {
      ...counterModule,
      manifest: {
        ...counterManifest,
        gameId: 'counter-overlay',
        kind: 'overlay',
        renderers: ['overlay-vertical'],
        supportedInputTypes: ['gift', 'like'],
      },
    };

    it('accepts an overlay without rounds or a lobby', () => {
      expect(defineGame(overlay).manifest.kind).toBe('overlay');
    });

    it('refuses an overlay with a round or lobby actions', () => {
      const round = () => ({ index: 1, phase: 'active' as const, winner: null, endsAt: null });
      expect(() => defineGame({ ...overlay, round })).toThrow(/an overlay has no rounds/);
      expect(() => defineGame({ ...overlay, lobbyActions: ['counter.join'] })).toThrow(
        /an overlay has no lobby/,
      );
    });

    it('refuses an overlay manifest that offers website play or website actions', () => {
      expect(() =>
        defineGame({
          ...overlay,
          manifest: { ...overlay.manifest, supportedInputTypes: ['gift', 'web.action'] },
        }),
      ).toThrow(/an overlay takes no website actions/);
    });
  });
});
