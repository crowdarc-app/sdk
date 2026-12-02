import {
  type GameEffect,
  type ServerMessage,
  type SettingValues,
  settingDefaults,
} from '@platform/event-contracts';
import { EventGateway } from '@platform/event-gateway';
import { GameSession } from '@platform/game-runtime';
import type { Replay, ReplayFrame } from '@platform/scene-kit';
import { Audience } from '@platform/simulator';
import { bonkBowl } from '../src/configurable.ts';
import { EFFECTS } from '../src/game.ts';
import { MANIFEST } from '../src/manifest.ts';
import type { BonkBowlState } from '../src/state.ts';
import { bonkBowlScript } from './script.ts';

/**
 * The "Try it" replay of Bonk Bowl (ADR-025): one round played by simulated viewers on a simulated
 * clock, through the same pieces the server runs (audience -> gateway -> session -> game), recorded
 * as the public state, the status and the effects on a timeline. A catalog page plays it back with
 * the game's scene, so a creator sees the game move before any match exists.
 *
 * Deterministic: the same options give the same replay, byte for byte. `scene/replay.json` is this
 * function's output (`pnpm --filter @games/bonk-bowl replay` writes it), and a test checks the file
 * is still what the rules produce today. The ring moves every tick; the replay keeps a frame every
 * `frameMs` (a screen eases between them) and leaves out the bumps, so the file stays small.
 */
export interface ReplayOptions {
  seed: number;
  viewers: number;
  eventsPerSecond: number;
  /** Share of a gifting viewer's events that are gifts. */
  giftShare: number;
  /** The game's settings for the match (missing ones take their default). */
  settings: SettingValues;
  /** The lobby card before the start, and the result after the round. */
  lobbyMs: number;
  recapMs: number;
  /** How often the state is kept. */
  frameMs: number;
}

export const REPLAY_OPTIONS: ReplayOptions = {
  seed: 29,
  viewers: 48,
  eventsPerSecond: 8,
  giftShare: 0.2,
  settings: { roundSec: 60, ringSize: 'small' },
  lobbyMs: 4_000,
  recapMs: 6_000,
  frameMs: 1_000,
};

const STEP_MS = 250;
/** Effects a replay leaves out: many per second, and nothing a scene shows. */
const SKIPPED = new Set<string>([EFFECTS.bump, EFFECTS.liked, EFFECTS.lunged]);

export function recordReplay(o: ReplayOptions = REPLAY_OPTIONS): Replay {
  let now = Date.UTC(2026, 10, 19, 18, 0, 0);
  const clock = () => now;
  const sessionId = `replay-${o.seed}`;
  const settings = { ...settingDefaults(MANIFEST.settings ?? { fields: [] }), ...o.settings };
  const game = bonkBowl.create(settings);

  let gateway: EventGateway | undefined;
  const session = new GameSession<BonkBowlState>({
    sessionId,
    game,
    seed: o.seed,
    clock,
    decorateEffect: (effect) => gateway?.decorate(effect) ?? effect,
  });
  gateway = new EventGateway({ session, game, clock });
  const audience = new Audience({
    seed: o.seed,
    sessionId,
    viewers: o.viewers,
    eventsPerSecond: o.eventsPerSecond,
    script: bonkBowlScript(),
    giftShare: o.giftShare,
  });

  const start = now;
  const engineStart = session.now();
  const frames: ReplayFrame[] = [];
  let effects: GameEffect[] = [];
  session.subscribe((m: ServerMessage) => {
    if (m.type === 'game.effect') effects.push(...m.effects.filter((e) => !SKIPPED.has(e.type)));
  });

  let lastState = '';
  let lastStatus = '';
  let keptAt = Number.NEGATIVE_INFINITY;
  /** One frame for what changed since the last one (nothing: no frame). */
  const record = (force = false) => {
    const frame: ReplayFrame = { t: now - start };
    if (session.status !== lastStatus) {
      lastStatus = session.status;
      frame.status = session.status;
    }
    const due = force || frame.status !== undefined || now - keptAt >= o.frameMs;
    const state = JSON.stringify(session.publicState);
    if (due && state !== lastState) {
      lastState = state;
      keptAt = now;
      frame.state = JSON.parse(state) as Record<string, unknown>;
    }
    if (effects.length > 0) {
      frame.effects = effects.slice(0, 200);
      effects = [];
    }
    if (frame.status || frame.state || frame.effects) frames.push(frame);
  };

  record();
  // The lobby: the card says how to join; nothing can be played yet.
  now += o.lobbyMs;
  session.start(); // lobby -> running; the first tick opens the round
  record(true);
  const deadline = now + Number(settings.roundSec) * 1_000 + 5_000;
  while (session.state.round.phase !== 'ended' && now < deadline) {
    const to = now + STEP_MS;
    for (const event of audience.between(now, to)) {
      now = Math.max(now, Math.min(to, Date.parse(event.receivedAt)));
      gateway.ingest(event);
    }
    now = to;
    session.tick();
    // The last state of the round is always kept (who won, where).
    const phase: string = session.state.round.phase;
    record(phase === 'ended');
  }
  // The result stays on screen.
  now += o.recapMs;
  record(true);

  return {
    schemaVersion: 1,
    gameId: MANIFEST.gameId,
    gameVersion: MANIFEST.version,
    recorded: {
      seed: o.seed,
      viewers: o.viewers,
      eventsPerSecond: o.eventsPerSecond,
      settings,
    },
    durationMs: now - start,
    engineStart,
    frames,
  };
}
