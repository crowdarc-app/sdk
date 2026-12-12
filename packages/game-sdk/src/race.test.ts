import { expect, it } from 'vitest';
import { createContext } from './apply-action.ts';
import { defineGame } from './define-game.ts';
import { poweredSeconds, raceAcceptsEntry, startRace } from './race.ts';
import { counterModule } from './test-game.ts';

const round = { phase: 'waiting' as const, index: 1, startedAt: null, endsAt: null, winner: null };
it('requires race registration and stops a timer from starting an empty match', () => {
  const module = {
    ...counterModule,
    manifest: { ...counterModule.manifest, capabilities: ['rounds', 'viewer-race'] },
    round: () => round,
    tick: () => ({ state: { count: 9, lastRoll: null } }),
  };
  expect(() => defineGame(module)).toThrow(/hasRaceEntry/);
  const game = defineGame({ ...module, hasRaceEntry: (s) => s.count > 0 });
  for (const count of [0, 1]) {
    const ctx = createContext('race', { count, lastRoll: null }, 500000, 1, 'tick');
    expect(game.tick?.(ctx).state.count).toBe(count ? 9 : 0);
  }
});
it('uses the first entry time, preserves deadlines, and trims delayed ticks', () => {
  const s = startRace({ round }, 65000, 30000);
  expect(s.round).toMatchObject({ startedAt: 65000, endsAt: 95000, phase: 'active' });
  expect(startRace(s, 68000, 30000)).toBe(s);
  expect(raceAcceptsEntry(s.round, 95000)).toBe(false);
  expect(poweredSeconds(1000, 9000, 1750)).toBe(0.75);
  expect(poweredSeconds(1750, 9000, 1750)).toBe(0);
});
