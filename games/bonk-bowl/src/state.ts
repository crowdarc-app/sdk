import type { TeamId } from '@platform/event-contracts';
import type { Mode } from './config.ts';

export type RoundPhase = 'waiting' | 'active' | 'ended';
/** A brawl (everyone against everyone, or Red against Blue), or a boss round (all against one). */
export type RoundKind = 'brawl' | 'boss';

export interface RoundState {
  index: number;
  phase: RoundPhase;
  kind: RoundKind;
  /** Engine time (ms) the round started and will end at the latest, once it is active. */
  startedAt: number | null;
  endsAt: number | null;
  /** When the ring closes: nobody new drops in, and it starts to shrink. */
  closesAt: number | null;
  /**
   * Who won: the winner's actor id (everyone for themselves), `red` or `blue` (team mode),
   * `crowd` or `boss` (a boss round), `draw` when nobody was left. `null` until the round ends.
   */
  winner: string | null;
  /** The winning team in team mode (the scene's round banner names it), else `null`. */
  winnerTeam: TeamId | null;
}

/** A viewer's fighter, a house fighter (keeps the ring busy), or a helper a big gift summoned. */
export type FighterKind = 'viewer' | 'house' | 'helper';

/** One body in the ring. Private: the public state carries a rounded copy. */
export interface Fighter {
  kind: FighterKind;
  /** The viewer it fights for (its player, or who summoned a helper); `null` for house fighters. */
  actorId: string | null;
  /** Its side in team mode, else `null`. */
  team: TeamId | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  /** Engine times until which a power lasts (0: none). `expiresAt`: a helper leaves then. */
  shieldUntil: number;
  growUntil: number;
  powerUntil: number;
  expiresAt: number;
  nextDashAt: number;
  /** The fighter id it is going for, looked for again at `retargetAt`. */
  target: string | null;
  retargetAt: number;
  /** Who last hurt or pushed it hard, and when: they get the bonk if it goes out soon after. */
  lastBy: string | null;
  lastAt: number;
  /** Which of the art pack's looks it wears (0–7): only for house fighters and helpers. */
  look: number;
}

/** The boss of a boss round. */
export interface Boss {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  nextStompAt: number;
  target: string | null;
  retargetAt: number;
  /** The last viewer who hurt it (the last bonk). */
  lastBy: string | null;
}

/** Private, per viewer who joined this round. Never sent to clients. */
export interface PlayerState {
  /** Their fighter's id while it is in the ring. */
  fighter: string | null;
  /** Their side in team mode (kept for the round), else `null`. */
  team: TeamId | null;
  /** Waiting for a spot in the ring. */
  queued: boolean;
  /** Engine times: earliest drop back in, BONK dash, like that heals, gift power. */
  backAt: number;
  dashAt: number;
  likeAt: number;
  giftAt: number;
  /** Fighters they bonked out this round, and how often they were bonked out. */
  bonks: number;
  outs: number;
}

/** The authoritative state. Plain JSON only: no classes, no `undefined`, no `Date`, no `Map`. */
export interface BonkBowlState {
  round: RoundState;
  /** The physics has been stepped up to this engine time. */
  simAt: number;
  ringRadius: number;
  /** The next fighter id is `f<nextId>`. */
  nextId: number;
  fighters: Record<string, Fighter>;
  boss: Boss | null;
  /** Actor ids waiting for a spot, in order. */
  queue: string[];
  /** By actor id: everyone who joined this round (in the ring, out, or waiting). */
  players: Record<string, PlayerState>;
  /** Viewers' fighters bonked out this round. */
  knockouts: number;
  /** Viewers who dropped in this round, each once (the boss gets tougher with each). */
  viewersIn: number;
  /** The ring has closed (nobody new drops in), and whether at least two sides were standing then. */
  closed: boolean;
  contested: boolean;
  /** Carried over from round to round: wins per viewer (the stream's tally) and per team. */
  crowns: Record<string, number>;
  teamWins: Record<TeamId, number>;
  /** Who won the last round (they wear a crown). */
  champion: string | null;
}

/** One fighter as every screen sees it: rounded to whole units. */
export type PublicFighter = {
  /** The viewer it fights for (profiles come with the snapshot and the effects), or `null`. */
  actor: string | null;
  kind: FighterKind;
  team: TeamId | null;
  x: number;
  y: number;
  /** Body radius in ring units (bigger while grown). */
  size: number;
  hp: number;
  maxHp: number;
  shield: boolean;
  big: boolean;
  power: boolean;
  look: number;
};

/**
 * What every client sees (website, overlay, Mobile LIVE). A `type`, not an `interface`, so it is
 * assignable to the `Record<string, unknown>` that `publicState` returns without a cast.
 */
export type BonkBowlPublicState = {
  round: RoundState;
  mode: Mode;
  /** The word viewers type to drop in (JOIN, or the creator's own). */
  joinWord: string;
  /**
   * Whether gifts have powers in this match (a setting): the gift guide shows only then. What each
   * gift does comes with the match's settings (`session.settings.giftGuide`, from the gift rules).
   */
  gifts: boolean;
  ring: {
    /** The ring's radius now, and full size (ring units). */
    radius: number;
    full: number;
    /** The ring's size now, in percent of full. */
    size: number;
    /** Nobody new drops in: the last one standing wins. */
    closed: boolean;
  };
  /** Everyone in the ring, by fighter id (at most the ring's size). */
  fighters: Record<string, PublicFighter>;
  boss: { x: number; y: number; size: number; hp: number; maxHp: number } | null;
  /** The boss's health, or `null` outside boss rounds. */
  bossHp: number | null;
  /** Viewers' fighters standing, bodies in the ring, viewers bonked out, viewers waiting. */
  standing: number;
  inRing: number;
  knockouts: number;
  waiting: number;
  /** Per team in team mode; every number `null` when everyone fights for themselves. */
  teams: Record<TeamId, { standing: number | null; wins: number | null }>;
  /** The stream's tally: the viewers with the most wins, most first (at most 5). */
  crowns: { actor: string; wins: number }[];
  champion: string | null;
  /** Rounds until the next boss round (0: this one), or `null` without boss rounds. */
  nextBossIn: number | null;
};
