import type { RoundInfo } from './types.ts';

type RaceClock = RoundInfo & { startedAt: number | null };

/** Check the deadline without rejecting the very first valid entry. */
export function raceAcceptsEntry(round: RaceClock, now: number) {
  return (
    round.phase === 'waiting' ||
    (round.phase === 'active' && (round.endsAt === null || now < round.endsAt))
  );
}

/** Call inside the accepted entrant's reducer, never on a clock tick or a thank-you. */
export function startRace<S extends { round: RaceClock }>(
  state: S,
  now: number,
  durationMs: number,
): S {
  if (state.round.phase !== 'waiting') return state;
  return {
    ...state,
    round: { ...state.round, phase: 'active', startedAt: now, endsAt: now + durationMs },
  };
}

/** Integrate only the powered part of a step, including a delayed tick after expiry. */
export function poweredSeconds(from: number, to: number, until: number) {
  return Math.max(0, Math.min(to, until) - from) / 1000;
}
