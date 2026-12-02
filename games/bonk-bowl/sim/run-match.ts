import {
  applyPatch,
  type GameEffect,
  type LiveEvent,
  type ServerMessage,
  ServerMessageSchema,
} from '@platform/event-contracts';
import { EventGateway, type GatewayStats } from '@platform/event-gateway';
import { GameSession } from '@platform/game-runtime';
import { Audience, withDuplicates, withReordering } from '@platform/simulator';
import type { BonkBowlConfig } from '../src/config.ts';
import { createBonkBowl, EFFECTS } from '../src/game.ts';
import type { BonkBowlPublicState, BonkBowlState } from '../src/state.ts';
import { bonkBowlScript } from './script.ts';

/**
 * Complete rounds with no UI and no network, on a simulated clock, through the same pieces the
 * server runs: simulated audience -> event gateway -> session -> game. It also plays a client: it
 * applies every delta to the first snapshot, as the website and overlay do, so a test can check
 * that a client ends exactly where the server did.
 */
export interface MatchOptions {
  seed: number;
  viewers: number;
  /** Average events per second from the whole audience (chat, likes, gifts). */
  eventsPerSecond: number;
  config?: Partial<BonkBowlConfig>;
  /** Rounds to play to the end (default 1), with `recapMs` between them. */
  rounds?: number;
  recapMs?: number;
  /** Share of a gifting viewer's events that are gifts (the simulator's default is 0.04). */
  giftShare?: number;
  /** How often the engine ticks (the server's default is 250 ms). */
  tickMs?: number;
  /** Share of events delivered twice, as a reconnecting provider would (default 0). */
  duplicates?: number;
  /** Neighbour-swap window for out-of-order delivery (default 0: in order). */
  reorderWindow?: number;
}

export interface RoundReport {
  index: number;
  kind: string;
  winner: string | null;
  durationMs: number;
}

export interface MatchReport {
  rounds: RoundReport[];
  events: number;
  injectedDuplicates: number;
  /** Effects by type, over the whole match. */
  effects: Record<string, number>;
  /** The most fighters in the ring at once, and the longest the ring held nobody. */
  peakInRing: number;
  emptyTicks: number;
  messages: Record<string, number>;
  invalidMessages: string[];
  gateway: GatewayStats;
  replica: Record<string, unknown>;
  deltaGaps: number;
  version: number;
  finalView: BonkBowlPublicState;
}

export function runMatch(o: MatchOptions): MatchReport {
  let now = Date.UTC(2026, 10, 19, 18, 0, 0);
  const clock = () => now;
  const sessionId = `sim-${o.seed}`;
  const game = createBonkBowl(o.config);

  let gateway: EventGateway | undefined;
  const session = new GameSession<BonkBowlState>({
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
    script: bonkBowlScript({ teams: o.config?.mode === 'teams' }),
    giftShare: o.giftShare,
  });

  const replica = { state: session.snapshot().state as Record<string, unknown>, version: 0 };
  let deltaGaps = 0;
  const messages: Record<string, number> = {};
  const invalidMessages: string[] = [];
  const effects: Record<string, number> = {};
  session.subscribe((m: ServerMessage) => {
    messages[m.type] = (messages[m.type] ?? 0) + 1;
    const check = ServerMessageSchema.safeParse(m);
    if (!check.success) invalidMessages.push(`${m.type}: ${check.error.issues[0]?.message}`);
    if (m.type === 'session.snapshot') {
      replica.state = m.state as Record<string, unknown>;
      replica.version = m.version;
    }
    if (m.type === 'state.delta') {
      if (m.previousVersion !== replica.version) deltaGaps += 1;
      replica.state = applyPatch(replica.state, m.changes);
      replica.version = m.version;
    }
    if (m.type === 'game.effect')
      for (const e of m.effects as GameEffect[]) effects[e.type] = (effects[e.type] ?? 0) + 1;
  });

  const tickMs = o.tickMs ?? 250;
  const roundMs = o.config?.roundMs ?? 90_000;
  let events = 0;
  let injected = 0;
  let peakInRing = 0;
  let emptyTicks = 0;
  const rounds: RoundReport[] = [];

  const advance = (to: number) => {
    while (now < to) {
      const from = now;
      const until = Math.min(to, now + tickMs);
      let batch: LiveEvent[] = audience.between(from, until);
      if (o.duplicates) {
        const noisy = withDuplicates(batch, o.duplicates, o.seed ^ Math.floor(from / tickMs));
        injected += noisy.length - batch.length;
        batch = noisy;
      }
      if (o.reorderWindow) batch = withReordering(batch, o.reorderWindow, o.seed + from);
      for (const event of batch) {
        now = Math.max(now, Math.min(until, Date.parse(event.receivedAt)));
        gw.ingest(event);
        events += 1;
      }
      now = until;
      session.tick();
      const s = session.state;
      const inRing = Object.keys(s.fighters).length;
      peakInRing = Math.max(peakInRing, inRing);
      if (s.round.phase === 'active' && inRing === 0) emptyTicks += 1;
    }
  };

  session.start(); // lobby -> running; the first tick opens the round
  for (let r = 0; r < (o.rounds ?? 1); r++) {
    if (r > 0) {
      advance(now + (o.recapMs ?? 10_000));
      session.nextRound();
    }
    const startedAt = session.now();
    const deadline = now + roundMs + 30_000; // guard against a stuck round
    while (session.state.round.phase !== 'ended' && now < deadline) advance(now + tickMs);
    const round = session.state.round;
    rounds.push({
      index: round.index,
      kind: round.kind,
      winner: round.winner,
      durationMs: session.now() - startedAt,
    });
  }

  return {
    rounds,
    events,
    injectedDuplicates: injected,
    effects,
    peakInRing,
    emptyTicks,
    messages,
    invalidMessages,
    gateway: gw.stats(),
    replica: replica.state,
    deltaGaps,
    version: session.version,
    finalView: session.publicState as BonkBowlPublicState,
  };
}

export { EFFECTS };
