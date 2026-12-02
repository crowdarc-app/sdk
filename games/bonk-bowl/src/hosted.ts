import {
  type ActorProfile,
  type GameEffect,
  HIDDEN_DISPLAY_NAME,
  type LeaderboardScope,
  type SettingValues,
  type TeamId,
} from '@platform/event-contracts';
import type { RoundInfo } from '@platform/game-sdk';
import type { AudienceScript } from '@platform/simulator';
import REPLAY from '../scene/replay.json' with { type: 'json' };
import SCENE from '../scene/scene.json' with { type: 'json' };
import { bonkBowlScript } from '../sim/script.ts';
import { BonkBoard } from './board.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { bonkBowl } from './configurable.ts';
import { EFFECTS, WebActionSchema } from './game.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings } from './settings.ts';
import type { BonkBowlPublicState, BonkBowlState } from './state.ts';

/**
 * Bonk Bowl as the server hosts it (ADR-020): what the platform needs around the game module.
 * On the stream CrowdArc's arcade renderer draws it (not in this repository); without it, the
 * scene kit draws it from `scene/scene.json`; `scene/replay.json` is the
 * catalog's "Try it" (recorded by `sim/record-replay.ts`).
 */

/** Bonk Bowl's own counters in the match ledger (saved under `stats.game`). */
interface Counters {
  /** Viewers' fighters that dropped in, and how often one was bonked out. */
  dropIns: number;
  bonkedOut: number;
  /** BONK dashes, likes that healed, gift powers used (by power), gifts only thanked. */
  dashes: number;
  heals: number;
  powers: Record<string, number>;
  cheers: number;
  /** Rounds by how they ended. */
  rounds: { won: number; teams: number; crowd: number; boss: number; none: number };
  /** Wins per viewer this match (actor ids, for the champion line), at most 50 kept. */
  wins: Record<string, number>;
}

/** What Bonk Bowl adds to a match summary. */
export interface BonkBowlSummary {
  dropIns: number;
  bonkedOut: number;
  dashes: number;
  heals: number;
  powers: Record<string, number>;
  cheers: number;
  rounds: Counters['rounds'];
  /** The viewers with the most wins this match: their names as shown then, and wins. */
  champions: { name: string; wins: number }[];
}

const POWER_OF: Record<string, string> = {
  [EFFECTS.shielded]: 'shield',
  [EFFECTS.grew]: 'grow',
  [EFFECTS.powerDash]: 'dash',
  [EFFECTS.shockwave]: 'shockwave',
  [EFFECTS.summoned]: 'summon',
};

const viewOf = (view: Readonly<Record<string, unknown>>) => view as unknown as BonkBowlPublicState;
const team = (red: number, blue: number): Record<TeamId, number> => ({ red, blue });
const empty = (): Counters => ({
  dropIns: 0,
  bonkedOut: 0,
  dashes: 0,
  heals: 0,
  powers: {},
  cheers: 0,
  rounds: { won: 0, teams: 0, crowd: 0, boss: 0, none: 0 },
  wins: {},
});

export const bonkBowlHosted = {
  manifest: MANIFEST,
  version: MANIFEST.version,
  /** Drawn by its arcade module (ADR-030, `arcade/`); the scene is its fallback and shared parts. */
  renderer: 'arcade',
  playable: true,
  /** The scene kit's look (ADR-025): the shared parts over the arcade, and the fallback. */
  scene: SCENE as unknown,
  /** "Try it" in the catalog: one round played by simulated viewers. */
  replay: REPLAY as unknown,
  create: (values: Readonly<SettingValues>) => bonkBowl.create(values),
  roundMs: (values: Readonly<SettingValues>) =>
    configFromSettings(values).roundMs ?? DEFAULT_CONFIG.roundMs,

  round(view: Readonly<Record<string, unknown>>): RoundInfo {
    const r = viewOf(view).round;
    return { index: r.index, phase: r.phase, winner: r.winner, endsAt: r.endsAt };
  },

  script: (view: () => Readonly<Record<string, unknown>>): AudienceScript =>
    bonkBowlScript({ teams: viewOf(view()).mode === 'teams' }),

  /** Bonks this round (shown on the stream) and crowns today. */
  board(options: { timeZone: string }) {
    const board = new BonkBoard({ timeZone: options.timeZone });
    return {
      record: (
        effects: readonly GameEffect[],
        now: number,
        profileOf: (actorId: string) => ActorProfile | undefined,
      ) => board.record(effects, now, profileOf),
      resetRound: () => board.resetRound(),
      top: (scope: LeaderboardScope, n: number) => board.top(scope, n),
      entryOf: (scope: LeaderboardScope, actorId: string) => board.entryOf(scope, actorId),
      dayKey: (now: number) => board.dayKey(now),
      snapshot: (now: number) => board.snapshot(now),
      restore: (saved: unknown, now: number) => board.restore(saved, now),
    };
  },

  playerInfo(state: unknown, actorId: string, engineTime: number) {
    const s = state as BonkBowlState;
    const player = s.players[actorId];
    const readyAt: Record<string, number> = {};
    // The BONK button dashes in the ring, and drops a bonked-out player back in (after a wait,
    // while the ring is open): it counts down whichever applies.
    const inRing = player?.fighter ? s.fighters[player.fighter] !== undefined : false;
    const bonkAt = !player ? 0 : inRing ? player.dashAt : s.closed ? 0 : player.backAt;
    if (bonkAt > engineTime) readyAt.bonk = bonkAt;
    if (player && player.giftAt > engineTime) readyAt.gift = player.giftAt;
    return { round: s.round.index, team: player?.team ?? null, readyAt };
  },

  /** The viewers on screen: fighters in the ring (theirs or their helpers), the crowned. */
  actorsIn(view: Readonly<Record<string, unknown>>): string[] {
    const v = viewOf(view);
    const ids = new Set<string>();
    for (const f of Object.values(v.fighters)) if (f.actor) ids.add(f.actor);
    for (const c of v.crowns) ids.add(c.actor);
    if (v.champion) ids.add(v.champion);
    return [...ids];
  },

  summary: {
    /** Points: viewers standing per side (team mode), and how many there are. */
    teams(view: Readonly<Record<string, unknown>>) {
      const v = viewOf(view);
      return {
        points: team(v.teams.red.wins ?? 0, v.teams.blue.wins ?? 0),
        players: team(v.teams.red.standing ?? 0, v.teams.blue.standing ?? 0),
        control: null,
      };
    },
    joined: (e: GameEffect) => (e.type === EFFECTS.droppedIn ? (e.actorId ?? null) : null),
    playersIn: (state: unknown) => Object.keys((state as Partial<BonkBowlState>).players ?? {}),

    ledger(profileOf: (actorId: string) => ActorProfile | undefined) {
      let c = empty();
      const names = new Map<string, string>();
      return {
        observe(effects: readonly GameEffect[]) {
          for (const e of effects) {
            if (e.type === EFFECTS.droppedIn) c.dropIns += 1;
            else if (e.type === EFFECTS.bonked) c.bonkedOut += 1;
            else if (e.type === EFFECTS.lunged) c.dashes += 1;
            else if (e.type === EFFECTS.liked) c.heals += 1;
            else if (e.type === EFFECTS.cheered) c.cheers += 1;
            else if (POWER_OF[e.type]) {
              const p = POWER_OF[e.type] as string;
              c.powers[p] = (c.powers[p] ?? 0) + 1;
            } else if (e.type === EFFECTS.roundWon && e.actorId) {
              c.rounds.won += 1;
              c.wins[e.actorId] = (c.wins[e.actorId] ?? 0) + 1;
              const name = e.actor?.displayName ?? profileOf(e.actorId)?.displayName;
              if (name) names.set(e.actorId, name);
            } else if (e.type === EFFECTS.teamWon) c.rounds.teams += 1;
            else if (e.type === EFFECTS.bossDown) c.rounds.crowd += 1;
            else if (e.type === EFFECTS.bossWon) c.rounds.boss += 1;
            else if (e.type === EFFECTS.noWinner) c.rounds.none += 1;
          }
          const ranked = Object.entries(c.wins).sort((a, b) => b[1] - a[1]);
          if (ranked.length > 50) c.wins = Object.fromEntries(ranked.slice(0, 50));
        },
        toRecord: () => ({
          ...c,
          powers: { ...c.powers },
          rounds: { ...c.rounds },
          wins: { ...c.wins },
          names: Object.fromEntries([...names].filter(([id]) => id in c.wins)),
        }),
        restore(saved: unknown) {
          const s = saved as (Partial<Counters> & { names?: Record<string, string> }) | undefined;
          if (!s || typeof s !== 'object') return;
          c = { ...empty(), ...s, rounds: { ...empty().rounds, ...s.rounds } };
          for (const [id, name] of Object.entries(s.names ?? {})) names.set(id, name);
        },
      };
    },

    summarize(saved: unknown, context?: { hidden: ReadonlySet<string> }): BonkBowlSummary {
      const s = { ...empty(), ...((saved ?? {}) as Partial<Counters>) } as Counters & {
        names?: Record<string, string>;
      };
      const champions = Object.entries(s.wins ?? {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([id, wins]) => ({
          name: context?.hidden.has(id) ? HIDDEN_DISPLAY_NAME : (s.names?.[id] ?? 'A viewer'),
          wins,
        }));
      return {
        dropIns: s.dropIns,
        bonkedOut: s.bonkedOut,
        dashes: s.dashes,
        heals: s.heals,
        powers: { ...s.powers },
        cheers: s.cheers,
        rounds: { ...empty().rounds, ...s.rounds },
        champions,
      };
    },
  },

  webActions: WebActionSchema,
} as const;
