import type { SessionStatus } from '@platform/event-contracts';
import type { RoundView } from './moments.ts';

/**
 * When a stream shows its big panels (ADR-025): the gift guide and the full leaderboard or
 * standings cover the play, so they show only before the game starts and between rounds (the
 * lobby, a round's waiting time or countdown, and the results), never while a round is played.
 * The game's own HUD (clock, progress, a one-line leader), the commands and short toasts stay.
 *
 * Every stage asks here (the scene stage, the arcade and 3D stages, and modules that draw their
 * own legend or board through `ArcadeInputs.panelsShown`), so a new game gets the rule for free.
 */

/** Whether a round is being played now: the session runs and its round is active and started. */
export function inPlay(
  status: SessionStatus | null,
  round: RoundView | null,
  engineNow: number | null,
): boolean {
  if (status !== 'running') return false;
  // A running game whose state has no round is played continuously.
  if (!round) return true;
  if (round.phase !== 'active') return false;
  // A round that opens at a set time counts down first.
  if (round.startedAt !== null && engineNow !== null && engineNow < round.startedAt) return false;
  return true;
}

/** Whether the gift guide and full boards may show now (not while a round is played). */
export function panelsShown(
  status: SessionStatus | null,
  round: RoundView | null,
  engineNow: number | null,
): boolean {
  return !inPlay(status, round, engineNow);
}

/** The leaderboard and the gift guide take turns in the same slot, this long each. */
export const TURN_MS = 12_000;

/**
 * What the bottom slot shows: the gift guide, the leaderboard, or nothing (the commands only).
 * During play nothing; before the start the guide alone (nobody has points yet); when a round is
 * over its results first; otherwise the two take turns.
 */
export function bottomTurn(o: {
  status: SessionStatus | null;
  round: RoundView | null;
  engineNow: number | null;
  /** Wall-clock time, for the turns. */
  now: number;
  gifts: boolean;
  board: boolean;
}): 'gifts' | 'board' | null {
  if (!panelsShown(o.status, o.round, o.engineNow)) return null;
  if (o.board && o.gifts) {
    if (o.status === 'lobby') return 'gifts';
    if (o.status === 'running' && o.round?.phase === 'ended') return 'board';
    return Math.floor(o.now / TURN_MS) % 2 === 1 ? 'gifts' : 'board';
  }
  if (o.board) return 'board';
  if (o.gifts) return 'gifts';
  return null;
}
