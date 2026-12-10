import { describe, expect, it } from 'vitest';
import type { RoundView } from './moments.ts';
import { bottomTurn, inPlay, panelsShown, TURN_MS } from './panels.ts';

const round = (phase: RoundView['phase'], startedAt: number | null = 1_000): RoundView => ({
  index: 1,
  phase,
  startedAt,
  endsAt: 61_000,
  winner: null,
});

describe('panelsShown: the gift guide and full boards never cover the play', () => {
  it('shows them before the start, while waiting, in a countdown and with the results', () => {
    expect(panelsShown('lobby', null, null)).toBe(true);
    expect(panelsShown('running', round('waiting', null), 500)).toBe(true);
    expect(panelsShown('running', round('active', 5_000), 4_000)).toBe(true);
    expect(panelsShown('running', round('ended'), 70_000)).toBe(true);
    expect(panelsShown('paused', round('active'), 2_000)).toBe(true);
    expect(panelsShown('ended', round('ended'), 70_000)).toBe(true);
    expect(panelsShown(null, null, null)).toBe(true);
  });

  it('hides them while a round is played', () => {
    expect(inPlay('running', round('active'), 2_000)).toBe(true);
    expect(panelsShown('running', round('active'), 2_000)).toBe(false);
    expect(panelsShown('running', round('active', null), 2_000)).toBe(false);
    // A running game with no rounds in its state is always in play.
    expect(panelsShown('running', null, 2_000)).toBe(false);
  });
});

describe('bottomTurn', () => {
  const base = { engineNow: 2_000, now: 0, gifts: true, board: true };

  it('shows nothing during play, only the commands', () => {
    expect(bottomTurn({ ...base, status: 'running', round: round('active') })).toBeNull();
    expect(
      bottomTurn({ ...base, status: 'running', round: round('active'), now: TURN_MS }),
    ).toBeNull();
  });

  it('gives the guide the lobby and the board the results', () => {
    expect(bottomTurn({ ...base, status: 'lobby', round: null })).toBe('gifts');
    expect(bottomTurn({ ...base, status: 'running', round: round('ended'), now: TURN_MS })).toBe(
      'board',
    );
  });

  it('takes turns while waiting for the next round', () => {
    const waiting = { ...base, status: 'running' as const, round: round('waiting', null) };
    expect(bottomTurn({ ...waiting, now: 0 })).toBe('board');
    expect(bottomTurn({ ...waiting, now: TURN_MS })).toBe('gifts');
  });

  it('shows whichever one the game has', () => {
    const waiting = { ...base, status: 'running' as const, round: round('waiting', null) };
    expect(bottomTurn({ ...waiting, board: false })).toBe('gifts');
    expect(bottomTurn({ ...waiting, gifts: false })).toBe('board');
    expect(bottomTurn({ ...waiting, gifts: false, board: false })).toBeNull();
  });
});
