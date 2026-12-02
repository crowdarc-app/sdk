import {
  type GameEffect,
  type SettingValues,
  type TeamId,
  TeamIdSchema,
} from '@platform/event-contracts';
import type { RoundInfo } from '@platform/game-sdk';
import type { AudienceScript } from '@platform/simulator';
import { z } from 'zod';
import REPLAY from '../scene/replay.json' with { type: 'json' };
import SCENE from '../scene/scene.json' with { type: 'json' };
import { tugOfWarScript } from '../sim/script.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { tugOfWar } from './configurable.ts';
import { EFFECTS } from './game.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings } from './settings.ts';
import type { TugOfWarPublicState, TugOfWarState } from './state.ts';

/**
 * Tug of War as the server hosts it (ADR-020): what the platform needs around the game module.
 * Registered in `apps/api/src/games/registry.ts`. Its arcade module (`arcade/`, ADR-030) draws it
 * on the overlay, the player page and Mobile LIVE, with the shared parts of `scene/scene.json`
 * (ADR-025), which also draws it alone where WebGL is not available; `scene/replay.json` is the
 * catalog's "Try it" (recorded by `sim/record-replay.ts`).
 *
 * Platform code, not SDK code: a game written on the SDK needs only `tugOfWar` (configurable.ts)
 * and its scene.
 */

type BySource = { website: number; chat: number };
type ByTeam = Record<TeamId, number>;

/** Tug of War's own counters in the match ledger (saved under `stats.game`). */
interface Counters {
  /** Pulls that moved the marker, by where they were sent from, and by gift. */
  pulls: BySource & { gift: number };
  /** Gifts sent while the gifter's gift strength was used up: thanked, no pull. */
  cheers: number;
}

/** What Tug of War adds to a match summary. */
export interface TugOfWarSummary {
  pulls: { total: number; website: number; chat: number; gift: number };
  cheers: number;
}

const viewOf = (view: Readonly<Record<string, unknown>>) => view as unknown as TugOfWarPublicState;
const team = (red: number, blue: number): ByTeam => ({ red, blue });

const WebAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('join'), team: TeamIdSchema }),
  z.strictObject({ action: z.literal('pull') }),
]);

export const tugOfWarHosted = {
  manifest: MANIFEST,
  version: MANIFEST.version,
  // #region scene
  /**
   * Drawn by its arcade module (`arcade/`, ADR-030) on the stream, the player page and Mobile
   * LIVE, around the scene kit's shared parts; by the scene alone where WebGL is not available.
   */
  renderer: 'arcade',
  playable: true,
  /** How it looks (ADR-025): plain JSON, checked by the registry when the server starts. */
  scene: SCENE as unknown,
  /** "Try it" in the catalog: one round played by simulated viewers. */
  replay: REPLAY as unknown,
  // #endregion scene
  create: (values: Readonly<SettingValues>) => tugOfWar.create(values),
  roundMs: (values: Readonly<SettingValues>) =>
    configFromSettings(values).roundMs ?? DEFAULT_CONFIG.roundMs,

  round(view: Readonly<Record<string, unknown>>): RoundInfo {
    const r = viewOf(view).round;
    return { index: r.index, phase: r.phase, winner: r.winner, endsAt: r.endsAt };
  },

  script: (_view: () => Readonly<Record<string, unknown>>): AudienceScript => tugOfWarScript(),

  playerInfo(state: unknown, actorId: string, engineTime: number) {
    const s = state as TugOfWarState;
    const player = s.players[actorId];
    const readyAt: Record<string, number> = {};
    if (player && player.nextPullAt > engineTime) readyAt.pull = player.nextPullAt;
    if (player && player.nextGiftAt > engineTime) readyAt.gift = player.nextGiftAt;
    return { round: s.round.index, team: player?.team ?? null, readyAt };
  },

  /** The public state names nobody. */
  actorsIn: (_view: Readonly<Record<string, unknown>>): string[] => [],

  summary: {
    /** Points: how far past the centre line each team had the marker. */
    teams(view: Readonly<Record<string, unknown>>) {
      const v = viewOf(view);
      return {
        points: team(Math.max(0, v.rope), Math.max(0, -v.rope)),
        players: team(v.teams.red.players, v.teams.blue.players),
        control: null,
      };
    },
    joined: (e: GameEffect) => (e.type === EFFECTS.joined ? (e.actorId ?? null) : null),
    playersIn: (state: unknown) => Object.keys((state as Partial<TugOfWarState>).players ?? {}),

    ledger() {
      let counters: Counters = { pulls: { website: 0, chat: 0, gift: 0 }, cheers: 0 };
      return {
        observe(effects: readonly GameEffect[]) {
          for (const e of effects) {
            if (e.type === EFFECTS.cheered) counters.cheers += 1;
            if (e.type !== EFFECTS.pulled) continue;
            if (e.via === 'gift') counters.pulls.gift += 1;
            else if (e.via === 'web') counters.pulls.website += 1;
            else counters.pulls.chat += 1;
          }
        },
        toRecord: (): Counters => ({ pulls: { ...counters.pulls }, cheers: counters.cheers }),
        restore(saved: unknown) {
          const c = saved as Partial<Counters> | undefined;
          if (c?.pulls) counters = { pulls: { ...c.pulls }, cheers: c.cheers ?? 0 };
        },
      };
    },

    summarize(saved: unknown): TugOfWarSummary {
      const c = (saved ?? {}) as Partial<Counters>;
      const p = c.pulls ?? { website: 0, chat: 0, gift: 0 };
      return {
        pulls: { total: p.website + p.chat + p.gift, ...p },
        cheers: c.cheers ?? 0,
      };
    },
  },

  webActions: WebAction,
} as const;
