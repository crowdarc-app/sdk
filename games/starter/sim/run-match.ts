import {
  applyPatch,
  type LiveEvent,
  type ServerMessage,
  ServerMessageSchema,
  type TeamId,
} from '@platform/event-contracts';
import { EventGateway, type GatewayStats } from '@platform/event-gateway';
import { GameSession } from '@platform/game-runtime';
import { Audience, withDuplicates, withReordering } from '@platform/simulator';
import type { TugOfWarConfig } from '../src/config.ts';
import { createTugOfWar } from '../src/game.ts';
import type { TugOfWarPublicState, TugOfWarState } from '../src/state.ts';
import { tugOfWarScript } from './script.ts';

/**
 * One complete match with no UI and no network, on a simulated clock, through the same pieces the
 * server runs: simulated audience -> event gateway -> session -> game. It also plays a client: it
 * applies every delta to the first snapshot, as the website and overlay do, so a test can check
 * that a client ends exactly where the server did.
 */
export interface MatchOptions {
  seed: number;
  viewers: number;
  /** Average events per second from the whole audience (chat, likes, gifts). */
  eventsPerSecond: number;
  config?: Partial<TugOfWarConfig>;
  /** Share of a gifting viewer's events that are gifts (the simulator's default is 0.04). */
  giftShare?: number;
  /** How often the engine ticks (the server's default is 250 ms). */
  tickMs?: number;
  /** Share of events delivered twice, as a reconnecting provider would (default 0). */
  duplicates?: number;
  /** Neighbour-swap window for out-of-order delivery (default 0: in order). */
  reorderWindow?: number;
}

export interface MatchReport {
  phase: string;
  winner: TeamId | 'draw' | null;
  rope: number;
  /** Engine time from the start of the round to its end. */
  durationMs: number;
  events: number;
  injectedDuplicates: number;
  /** Server messages by type. */
  messages: Record<string, number>;
  /** Messages that do not match the protocol schema (a client would drop them). */
  invalidMessages: string[];
  gateway: GatewayStats;
  /** The client's copy of the public state, rebuilt from the snapshot and every delta. */
  replica: Record<string, unknown>;
  /** Deltas whose `previousVersion` did not follow on from the client's version. */
  deltaGaps: number;
  version: number;
  finalView: TugOfWarPublicState;
}

// #region run-match
export function runMatch(o: MatchOptions): MatchReport {
  let now = Date.UTC(2026, 10, 17, 18, 0, 0);
  const clock = () => now;
  const sessionId = `sim-${o.seed}`;
  const game = createTugOfWar(o.config);

  // The gateway remembers display profiles and adds them to effects on the way out.
  let gateway: EventGateway | undefined;
  const session = new GameSession<TugOfWarState>({
    sessionId,
    game,
    seed: o.seed,
    clock,
    decorateEffect: (effect) => gateway?.decorate(effect) ?? effect,
  });
  const gw = new EventGateway({ session, game, clock });
  gateway = gw;
  const audience = new Audience({
    seed: o.seed,
    sessionId,
    viewers: o.viewers,
    eventsPerSecond: o.eventsPerSecond,
    script: tugOfWarScript(),
    giftShare: o.giftShare,
  });

  // A client replica, kept up to date exactly as a browser would keep it.
  const replica = { state: session.snapshot().state as Record<string, unknown>, version: 0 };
  let deltaGaps = 0;
  const messages: Record<string, number> = {};
  const invalidMessages: string[] = [];
  session.subscribe((m: ServerMessage) => {
    messages[m.type] = (messages[m.type] ?? 0) + 1;
    const check = ServerMessageSchema.safeParse(m);
    if (!check.success) invalidMessages.push(`${m.type}: ${check.error.issues[0]?.message}`);
    if (m.type === 'state.delta') {
      if (m.previousVersion !== replica.version) deltaGaps += 1;
      replica.state = applyPatch(replica.state, m.changes);
      replica.version = m.version;
    }
  });

  const tickMs = o.tickMs ?? 250;
  let events = 0;
  let injected = 0;
  session.start(); // lobby -> running; the first tick opens the round
  const startedAt = session.now();
  const deadline = now + (o.config?.roundMs ?? 90_000) + 60_000; // guard against a stuck round
  while (session.state.round.phase !== 'ended' && now < deadline) {
    const from = now;
    const to = now + tickMs;
    let batch: LiveEvent[] = audience.between(from, to);
    if (o.duplicates) {
      const noisy = withDuplicates(batch, o.duplicates, o.seed ^ Math.floor(from / tickMs));
      injected += noisy.length - batch.length;
      batch = noisy;
    }
    if (o.reorderWindow) batch = withReordering(batch, o.reorderWindow, o.seed + from);
    for (const event of batch) {
      now = Math.max(now, Math.min(to, Date.parse(event.receivedAt)));
      gw.ingest(event);
      events += 1;
    }
    now = to;
    session.tick();
  }

  const view = session.publicState as TugOfWarPublicState;
  return {
    phase: view.round.phase,
    winner: view.round.winner,
    rope: view.rope,
    durationMs: session.now() - startedAt,
    events,
    injectedDuplicates: injected,
    messages,
    invalidMessages,
    gateway: gw.stats(),
    replica: replica.state,
    deltaGaps,
    version: session.version,
    finalView: view,
  };
}
// #endregion run-match
