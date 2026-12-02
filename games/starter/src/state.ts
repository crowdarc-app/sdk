import type { TeamId } from '@platform/event-contracts';

// #region state
export type RoundPhase = 'waiting' | 'active' | 'ended';

export interface RoundState {
  index: number;
  phase: RoundPhase;
  /** Engine time (ms) the round started and will end, once it is active. */
  startedAt: number | null;
  endsAt: number | null;
  winner: TeamId | 'draw' | null;
}

/** Private, per player. Never sent to clients. */
export interface PlayerState {
  team: TeamId;
  /** Engine time (ms) of the earliest next pull and the earliest next gift that counts. */
  nextPullAt: number;
  nextGiftAt: number;
}

/** The authoritative state. Plain JSON only: no classes, no `undefined`, no `Date`, no `Map`. */
export interface TugOfWarState {
  round: RoundState;
  /** The marker: 0 is the centre, positive is towards red, negative towards blue. */
  rope: number;
  teamSize: Record<TeamId, number>;
  /** Pulls that moved the marker, per team, this round. */
  pulls: Record<TeamId, number>;
  /** By actor id. Joining is per round. */
  players: Record<string, PlayerState>;
  /**
   * Gift boosts (ADR-034), absent until a gift starts one: until when (engine ms) a team's pulls
   * count double (`surge`) or half (`anchor`, kept on the team it holds back).
   */
  boosts?: { surge: Record<TeamId, number>; anchor: Record<TeamId, number> };
}

/**
 * What every client sees (website, overlay, Mobile LIVE). A `type`, not an `interface`, so it is
 * assignable to the `Record<string, unknown>` that `publicState` returns without a cast.
 */
export type TugOfWarPublicState = {
  round: RoundState;
  rope: number;
  winAt: number;
  /** Whether gifts pull harder in this match (a setting): the stream's gift guide shows only then. */
  gifts: boolean;
  teams: Record<TeamId, { players: number; pulls: number }>;
};
// #endregion state
