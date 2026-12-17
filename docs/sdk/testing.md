# Testing with the simulator

A game is tested at three levels, all without a network, a browser or a real clock:

| Level        | Tool                                        | Proves                                                                      |
| ------------ | ------------------------------------------- | --------------------------------------------------------------------------- |
| Rules        | `applyAction`, `createContext`              | Each rule, refusal and edge case, on states you build.                      |
| A session    | `GameSession` on a fake clock               | Lifecycle, rounds, versions, duplicates, pause, save and restore.           |
| A whole LIVE | `Audience` → `EventGateway` → `GameSession` | The game survives a real crowd: noise, spam, gifts, duplicates, reordering. |

Every example on this page is from the starter's tests (`games/starter/src/game.test.ts`,
`games/starter/sim/match.test.ts`), which run with `pnpm --filter @games/starter test`. Tests use
Vitest, like the rest of the repository.

For a catalog game, follow the simulator run with the
[completion checklist](game-completion.md). Browser playback, translations and visual
quality need their own review.

## Rules: `applyAction`

`applyAction` is the pure core of `session.submit`: parse, check the session id, validate, reduce.
Build the state you need, apply one action, look at the outcome.

<!-- snippet: games/starter/src/game.test.ts#unit-helpers -->
```ts
import {
  compatibility,
  type GameAction,
  type GameEffect,
  GameEffectSchema,
  type GiftRule,
  type LiveEvent,
  type TeamId,
} from '@platform/event-contracts';
import { GameSession } from '@platform/game-runtime';
import { applyAction, createContext } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config.ts';
import { ACTIONS, actionIdFor, createTugOfWar, EFFECTS } from './game.ts';
import { MANIFEST } from './manifest.ts';
import type { TugOfWarState } from './state.ts';

const SESSION = 'test-session';
const game = createTugOfWar();

let seq = 0;
const action = (actorId: string, type: string, extra: Partial<GameAction> = {}): GameAction => ({
  schemaVersion: 1,
  actionId: `a${++seq}`,
  sessionId: SESSION,
  actorId,
  type,
  ...extra,
});
const pull = (actorId: string) => action(actorId, ACTIONS.pull, { params: { via: 'comment' } });
const join = (actorId: string, team: TeamId) => action(actorId, ACTIONS.join, { teamId: team });
const gift = (actorId: string, coinValue: number) =>
  action(actorId, ACTIONS.gift, { params: { giftName: 'Crown', coinValue } });

/** Run the game's `tick` directly, as the runtime would at engine time `now`. */
function tick(state: TugOfWarState, now: number, g = game) {
  if (!g.tick) throw new Error('the game has no tick');
  return g.tick(createContext(SESSION, state, now, 1, `tick:${now}`));
}

/** A round that has just opened at engine time 0. */
const opened = (g = game) => tick(g.createInitialState(1), 0, g).state;

/** Parse -> validate -> reduce, exactly as the session does it, without a session. */
const apply = (state: TugOfWarState, a: unknown, now = 1_000, g = game) =>
  applyAction(g, { sessionId: SESSION, state, now, sessionSeed: 1, action: a });

/** Apply and insist it was accepted; returns the new state and its effects. */
function accept(state: TugOfWarState, a: unknown, now = 1_000, g = game) {
  const outcome = apply(state, a, now, g);
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome;
}
```

<!-- snippet: games/starter/src/game.test.ts#unit-pull -->
```ts
it('moves the marker towards the puller, once per cooldown', () => {
  const red = accept(opened(), join('ana', 'red')).state;

  const first = accept(red, pull('ana'), 1_000);
  expect(first.state.rope).toBeGreaterThanOrEqual(1);
  expect(first.state.rope).toBeLessThanOrEqual(3);
  expect(first.effects).toEqual([
    {
      type: EFFECTS.pulled,
      teamId: 'red',
      actorId: 'ana',
      via: 'comment',
      amount: first.state.rope,
    },
  ]);

  // Spamming does not help: the next pull counts 1.5 s later.
  expect(apply(first.state, pull('ana'), 2_000)).toMatchObject({
    status: 'rejected',
    reason: 'cooldown',
    message: 'pull again in 0.5s',
  });
  expect(apply(first.state, pull('ana'), 2_500).status).toBe('accepted');
});
```

What every game should have a test for:

- **Each refusal**, with its reason and message: before the round, on cooldown, a locked team,
  malformed parameters (`invalid_schema`), an unknown type (`unknown_action`), another session.
- **The round lifecycle**: the first tick opens it; time ends it; a win ends it at once; nothing is
  accepted after; the next round starts fresh.
- **Gifts**: strength by tier, not by coins (a 15,000-coin gift pulls like a 1,000-coin one);
  the per-player cap (a second gift sooner adds nothing); and the whole game with gifts switched
  off.
- **Fairness**: a scenario where spending loses to playing. The starter's: one viewer sending a top
  gift every second for a minute against three players who just keep pulling. The players win.
- **Purity**: deep-freeze the state before every call (any mutation then throws), run the same
  script twice and compare, and check the state survives `JSON.parse(JSON.stringify(state))`.
- **`publicState`** leaks nothing private (no actor ids, no cooldowns).
- **`mapEvent`**: commands, ordinary chat ignored, website payloads, a gift streak counted once on
  its last event, events without an actor, and stable action ids for a redelivered event.

`tick` and `validateAction` can be called directly with the context the runtime would build:
`game.tick(createContext(sessionId, state, now, seed, 'tick:' + now))`.

## A session: `GameSession` on a fake clock

`GameSession` takes its clock as an option, so a test owns time:

<!-- snippet: tests/sdk-docs/examples/session.ts#session -->
```ts
import { ACTIONS, createTugOfWar, type TugOfWarState } from '@games/starter';
import type { ServerMessage } from '@platform/event-contracts';
import { GameSession } from '@platform/game-runtime';

let wall = Date.UTC(2026, 10, 17, 18, 0, 0);
const session = new GameSession<TugOfWarState>({
  sessionId: 's1',
  game: createTugOfWar(),
  seed: 42,
  clock: () => wall, // inject the clock: tests and simulations run on fake time
});
const sent: ServerMessage['type'][] = [];
session.subscribe((message) => sent.push(message.type));

session.start(); // lobby -> running, then one tick (the round opens)
const result = session.submit({
  schemaVersion: 1,
  actionId: 'simulator:ext-1',
  sessionId: 's1',
  actorId: 'ana',
  type: ACTIONS.pull,
  params: { via: 'comment' },
});
// result: { status: 'accepted', actionId: 'simulator:ext-1', version: 2 }
// sent: ['session.status', 'state.delta', 'game.effect', 'state.delta', 'scoreboard.updated',
//        'game.effect']

// Engine time stands still while paused, so a pause never eats into a round.
session.pause();
const pausedAt = session.now();
wall += 60_000;
const stillPaused = session.now(); // === pausedAt
session.resume();

// Saving and restoring: the record is plain JSON.
const record = session.toRecord();
const restored = GameSession.restore(record, { game: createTugOfWar(), clock: () => wall });
// restored.status === 'paused' (a host decides when play continues); same state, same version
```

Useful assertions: `submit` returns `duplicate` for an action id it already accepted; `version`
goes up only when the public state changes; `nextRound()` sends a snapshot and calls
`createInitialState(seed, previous)`; a record restored with another game version comes back
`interrupted`.

## Returning viewers

Start two fresh sessions and pass only the saved records between them. This small example
uses an in-memory map scoped to one creator, game and world. Ana collects twice in the second
match while the lookup still returns her original save. This tests that new actions use her
current count. Jo starts from zero.

<!-- snippet: tests/sdk-docs/examples/viewer-progress.ts#viewer-progress -->
```ts
import { GameSession } from '@platform/game-runtime';
import { defineGame } from '@platform/game-sdk';
import { z } from 'zod';

type Book = Record<string, number>;
const stamp = z.strictObject({ v: z.literal(1), count: z.int().min(0).max(1000) });
const progress = {
  world: 'summer',
  *entries(state: Readonly<Book>) {
    for (const [key, count] of Object.entries(state)) {
      yield [key.slice(1), { v: 1, count }] as const;
    }
  },
};

const game = defineGame<Book>({
  manifest: {
    schemaVersion: 1,
    gameId: 'stamp-book',
    name: 'Stamp Book',
    version: '0.1.0',
    sdkVersion: '^0.1.0',
    author: { id: 'example', displayName: 'Example Studio' },
    renderers: ['web'],
    supportedInputTypes: ['web.action'],
    capabilities: [],
    entrypoint: './src/index.ts',
    clientBundle: './client/',
    permissions: [],
  },
  viewerProgress: progress,
  createInitialState: () => ({}),
  validateAction({ state }, action) {
    if (action.type !== 'stamp-book.collect') return { ok: false, reason: 'unknown_action' };
    if (state[`#${action.actorId}`] === undefined && Object.keys(state).length >= 100) {
      return { ok: false, reason: 'game_rejected', message: 'Book full' };
    }
    return { ok: true };
  },
  reduceAction({ state, viewerProgress }, action) {
    const key = `#${action.actorId}`; // prefix opaque ids to avoid inherited property names
    const count = state[key] ?? stamp.safeParse(viewerProgress).data?.count ?? 0;
    return { state: { ...state, [key]: Math.min(1000, count + 1) } };
  },
  publicState: (state) => ({ players: Object.keys(state).length }),
  score: () => ({}),
});

// One creator, game and world. This test host uses a map and fixed, trusted actor ids.
function play(sessionId: string, saves: ReadonlyMap<string, unknown>, actors: string[]) {
  const session = new GameSession({
    game,
    sessionId,
    seed: 7,
    clock: () => 0,
    viewerProgress: (actorId) => saves.get(actorId),
  });
  session.start();
  for (const [i, actorId] of actors.entries()) {
    session.submit({
      schemaVersion: 1,
      actionId: `collect-${i}`,
      sessionId,
      actorId,
      type: 'stamp-book.collect',
    });
  }
  return session;
}

const first = play('first', new Map(), ['ana']);
const saved = new Map(progress.entries(first.state));
const second = play('second', saved, ['ana', 'ana', 'jo']);
// Ana now has three stamps and Jo has one. The public snapshot shows only { players: 2 }.
```

Also test a missing or malformed record, a different creator or world and a late write from
an older session. Verify the [host and game responsibilities](api-reference.md#viewer-progress)
separately. Keep the same lookup values when replaying the test.

## A whole LIVE: the simulator

The starter's `runMatch` (`games/starter/sim/run-match.ts`) wires the pipeline exactly as the
server does, on a fake clock: every 250 ms it takes the audience's events for that slice, feeds each
to the gateway at its own time, then ticks the session. It also keeps a client replica that applies
every delta, and validates every message against the protocol schema.

<!-- snippet: games/starter/sim/run-match.ts -->
```ts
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
```

A simulator test asserts on the whole match:

<!-- snippet: games/starter/sim/match.test.ts#sim-full-match -->
```ts
it('plays to a result, and a client that applies every delta never desyncs', () => {
  const r = runMatch({ seed: 2026, ...crowd });

  expect(r.phase).toBe('ended');
  expect(['red', 'blue', 'draw']).toContain(r.winner);
  expect(r.durationMs).toBeLessThanOrEqual(DEFAULT_CONFIG.roundMs);
  expect(r.events).toBeGreaterThan(1_000);
  expect(r.gateway.accepted).toBeGreaterThan(500);
  expect(r.gateway.refused.cooldown).toBeGreaterThan(0); // chat spams; cooldowns hold

  // What every website, overlay and phone would show is exactly the server's state.
  expect(r.replica).toEqual(r.finalView);
  expect(r.deltaGaps).toBe(0);
  expect(r.invalidMessages).toEqual([]);
});

it('is deterministic: the same seed replays the same match, another seed does not', () => {
  const a = runMatch({ seed: 7, ...crowd });
  expect(runMatch({ seed: 7, ...crowd })).toEqual(a);
  expect(runMatch({ seed: 8, ...crowd }).finalView).not.toEqual(a.finalView);
});
```

### Chaos: duplicates, reordering, gifts off

Real providers re-deliver events when they reconnect and deliver them slightly out of order. The
gateway must catch every duplicate, and the match must end the same with or without them:

<!-- snippet: games/starter/sim/match.test.ts#sim-chaos -->
```ts
it('catches every duplicate delivery, and duplicates change nothing', () => {
  const clean = runMatch({ seed: 11, ...crowd });
  const noisy = runMatch({ seed: 11, ...crowd, duplicates: 0.1 });
  expect(noisy.injectedDuplicates).toBeGreaterThan(50);
  expect(noisy.gateway.rejected.duplicate).toBe(noisy.injectedDuplicates);
  expect(noisy.finalView).toEqual(clean.finalView);
});

it('stays consistent when events arrive out of order', () => {
  const r = runMatch({ seed: 12, ...crowd, reorderWindow: 4 });
  expect(r.phase).toBe('ended');
  expect(r.replica).toEqual(r.finalView);
  expect(r.invalidMessages).toEqual([]);
});

it('plays a full match with gifts switched off', () => {
  const r = runMatch({
    seed: 14,
    ...crowd,
    giftShare: 0.3,
    config: { gifts: { ...DEFAULT_CONFIG.gifts, enabled: false } },
  });
  expect(r.phase).toBe('ended');
  expect(r.gateway.refused.game_rejected).toBeGreaterThan(0); // the gifts, refused
  expect(r.gateway.accepted).toBeGreaterThan(200); // the match itself, unaffected
});
```

### Check every message the game causes

The runtime does not validate what your game emits ([P11](proposals.md#p11-check-what-a-game-emits)).
A client does, strictly: one invalid effect (a `type` over 64 characters, an `amount` below 0, an
unknown key) makes it drop the whole `game.effect` message. So validate every message in your
simulator, as `runMatch` does with `ServerMessageSchema.safeParse`, and assert
`invalidMessages` is empty.

### A busy LIVE

Run one match at the size you expect and well beyond it (the starter runs 1,000 viewers at 100
events a second). It shows the gateway's per-viewer rate limit at work (the chattiest viewers are
refused before your game sees them), and catches rules whose cost grows with the crowd.

## Determinism and seeds

To reproduce a simulated match message for message, keep its seed, options, clock and any
saved viewer inputs fixed. Try
`expect(runMatch({ seed: 7, ...crowd })).toEqual(runMatch({ seed: 7, ...crowd }))`
to catch a hidden `Math.random()` or `Date.now()`. For a game that uses randomness, check
that changing the seed can change the match.

The CLI plays one match and prints it:

```bash
pnpm --filter @games/starter sim -- --seed 7 --viewers 120 --rate 15 --dups 0.05 --reorder 2
```

## Rapid likes and chat

To exercise independent limits in a test host, pass `likeRateLimit` alongside `rateLimit` to
`new EventGateway`. For example, give likes a capacity of 2 and a refill rate of 2 per second,
and set both chat values to 1. Keep the clock fixed and use one provider and actor.

1. Send three like packets with distinct event IDs. Only the third should be rate-limited.
2. Submit a valid chat command immediately. It should reach the game's mapper.
3. Advance the clock by 500 ms. A new like packet should reach the mapper again.
4. Replay the first packet and check that the gateway reports a duplicate.

Use fresh IDs for each input except the replay. Run the same case without `likeRateLimit`
to verify the default shared budget. Game cooldowns can still refuse a mapped action.

## Test events by hand

`Audience` produces comments, likes and gifts. For website players (`web.action`), follows and
shares, write the `LiveEvent` yourself ([P2](proposals.md#p2-website-players-in-the-simulator)
proposes simulated website players):

```json
{
  "schemaVersion": 1,
  "eventId": "e1",
  "sessionId": "test-session",
  "provider": "web",
  "type": "web.action",
  "actorId": "web:1",
  "receivedAt": "2026-11-17T18:00:00.000Z",
  "payload": { "action": "pull" }
}
```

Gifts on demand: `audience.gift(atMs, coins, repeat, viewer?)` sends the gift worth exactly `coins`
(from `DEFAULT_GIFTS`: 1, 5, 30, 100, 1,000 or 15,000; any other value picks a random gift). A gift of
5 coins or less repeated `repeat` times arrives as `repeat` events, only the last with
`streakEnd: true`; any other gift is one event with `repeatCount: repeat`.

## Before you commit

```bash
pnpm --filter @games/starter test
```

```bash
pnpm run lint && pnpm typecheck && pnpm test
```
