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
import { giftGoal } from '../src/configurable.ts';
import { MANIFEST } from '../src/manifest.ts';
import type { GiftGoalState } from '../src/overlay.ts';
import { giftGoalScript } from './script.ts';

/**
 * The "Try it" replay of Gift Goal (ADR-025, ADR-035): simulated viewers gift, like and follow
 * through the server's own pieces (audience → gateway → session) on a simulated clock, long enough
 * to fill a goal and start the next. Deterministic: `scene/replay.json` is this function's output
 * (`pnpm --filter @overlays/gift-goal replay` writes it), and a test checks it is still current.
 */
export interface ReplayOptions {
  seed: number;
  viewers: number;
  eventsPerSecond: number;
  giftShare: number;
  settings: SettingValues;
  lobbyMs: number;
  playMs: number;
}

export const REPLAY_OPTIONS: ReplayOptions = {
  seed: 35,
  viewers: 60,
  eventsPerSecond: 6,
  giftShare: 0.35,
  settings: {
    goals: '2',
    goal1Target: 400,
    goal1Reward: '20 push-ups',
    goal2Target: 900,
    goal2Reward: '50 squats',
  },
  lobbyMs: 2_000,
  playMs: 45_000,
};

const STEP_MS = 250;

export function recordReplay(o: ReplayOptions = REPLAY_OPTIONS): Replay {
  let now = Date.UTC(2026, 10, 19, 18, 0, 0);
  const clock = () => now;
  const sessionId = `replay-${o.seed}`;
  const settings = { ...settingDefaults(MANIFEST.settings ?? { fields: [] }), ...o.settings };
  const game = giftGoal.create(settings);

  let gateway: EventGateway | undefined;
  const session = new GameSession<GiftGoalState>({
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
    script: giftGoalScript(),
    giftShare: o.giftShare,
    likeShare: 0.25,
    followShare: 0.02,
  });

  const start = now;
  const engineStart = session.now();
  const frames: ReplayFrame[] = [];
  let effects: GameEffect[] = [];
  session.subscribe((m: ServerMessage) => {
    if (m.type === 'game.effect') effects.push(...m.effects);
  });

  let lastState = '';
  let lastStatus = '';
  const record = () => {
    const frame: ReplayFrame = { t: now - start };
    if (session.status !== lastStatus) {
      lastStatus = session.status;
      frame.status = session.status;
    }
    const state = JSON.stringify(session.publicState);
    if (state !== lastState) {
      lastState = state;
      frame.state = JSON.parse(state) as Record<string, unknown>;
    }
    if (effects.length > 0) {
      frame.effects = effects.slice(0, 200);
      effects = [];
    }
    if (frame.status || frame.state || frame.effects) frames.push(frame);
  };

  record();
  now += o.lobbyMs;
  session.start();
  record();
  const end = now + o.playMs;
  while (now < end) {
    const to = now + STEP_MS;
    for (const event of audience.between(now, to)) {
      now = Math.max(now, Math.min(to, Date.parse(event.receivedAt)));
      gateway.ingest(event);
    }
    now = to;
    session.tick();
    record();
  }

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
