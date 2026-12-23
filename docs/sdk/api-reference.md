# API reference

Every public export of the five SDK packages. The signatures below are written out by hand for
reading, and each one is checked against the real type at compile time
(`tests/sdk-docs/signatures`), so they cannot drift. Comments are ours; the code is the truth.

All packages are internal for now (`private`, consumed as TypeScript source inside this repository). Import them by their workspace names:

| Package                                                 | For                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| [`@platform/game-sdk`](#platformgame-sdk)               | Writing the game module.                                           |
| [`@platform/event-contracts`](#platformevent-contracts) | The shapes: events, actions, effects, the manifest, the protocol.  |
| [`@platform/game-runtime`](#platformgame-runtime)       | The authoritative session (tests, simulations, the server).        |
| [`@platform/event-gateway`](#platformevent-gateway)     | The door in front of the session (tests, simulations, the server). |
| [`@platform/simulator`](#platformsimulator)             | A deterministic simulated audience and chaos helpers.              |

---

## `@platform/game-sdk`

### `GameModule`

The contract between your game and the platform. Build one object of this type and pass it to
`defineGame`.

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#game-module -->
```ts
interface GameModule<TState> {
  readonly manifest: GameManifest;
  /** Opt in to host-managed viewer saves. Requires a separate publicState projection. */
  readonly viewerProgress?: {
    /** Stable world slug within this creator and game. */
    readonly world: string;
    /** One small, versioned JSON value per participant, excluding personal data. */
    entries(state: Readonly<TState>): Iterable<readonly [actorId: string, data: unknown]>;
  };
  /** A new round's state. `previous` is the last round's state, to carry things over. */
  createInitialState(seed: number, previous?: Readonly<TState>): TState;
  /** Required for viewer-race. Does this round have a viewer entry or an accepted queued gift? */
  hasRaceEntry?(state: Readonly<TState>): boolean;
  /** May this action be applied to this state? Never throws for a player's mistake. */
  validateAction(ctx: GameContext<TState>, action: GameAction): ValidationResult;
  /** Apply an action that passed validation. Pure: return new objects, never mutate. */
  reduceAction(ctx: GameContext<TState>, action: GameAction): ReduceResult<TState>;
  /** Time-driven rules (round start/end, expiries). Called by the runtime about every 250 ms. */
  tick?(ctx: GameContext<TState>): ReduceResult<TState>;
  /** Scores for the scoreboard, by key (usually by team). */
  score(state: Readonly<TState>): Record<string, number>;
  /** Turn a LIVE event (chat, gift, website click…) into actions. Pure and stateless. */
  mapEvent?(event: LiveEvent): GameAction[];
  /** What clients see. Omitted: the whole state is public. */
  publicState?(state: Readonly<TState>): Record<string, unknown>;
  /** Action types accepted before the match starts (for example joining a team). */
  readonly lobbyActions?: readonly string[];
  /** Where the round is. The host starts the next round after the recap when it says `ended`. */
  round?(state: Readonly<TState>): RoundInfo;
}
```

- `TState` is your state type; it must be plain JSON.
- Required: `manifest`, `createInitialState`, `validateAction`, `reduceAction`, `score`. Optional:
  `tick`, `mapEvent`, `publicState`, `round`. Games with [viewer progress](#viewer-progress)
  must implement `publicState`.
- `round` tells the platform where the round is ([`RoundInfo`](#roundinfo)), whatever your state
  looks like. Without it the match is one endless round: the host never starts a next one.
- Without `mapEvent`, no LIVE event ever reaches the game (only direct `session.submit` calls).
- Without `publicState`, the whole state is public: every field reaches every client.
- `publicState` must return an object (not an array or `null`); the session throws otherwise.
  Declare it as a `type` alias, not an `interface`, so it is assignable to
  `Record<string, unknown>` without a cast ([P7](proposals.md#p7-a-typed-public-state)).
- Purity: `createInitialState`, `validateAction`, `reduceAction`, `tick`, `score`, `mapEvent`
  and `publicState` must be pure. An exception from them is a bug in the game: it is not caught
  for you.

### Viewer progress

A game can opt into per-viewer saves across fresh sessions. Existing games need no changes.
The SDK provides the hooks. The host authenticates the viewer, loads saves and writes updates.

1. Declare `viewerProgress.world` and a pure `entries(state)` function. Use a stable world name
   of 1–48 lowercase ASCII letters or digits, with optional single hyphens between groups.
   `defineGame` also requires a `publicState` function. Check that the projection, effects,
   scores and rejection messages reveal no private data.
2. On the host, scope saves by creator, game, world and stable authenticated viewer identity.
   Supply `SessionOptions.viewerProgress(actorId)` as a synchronous lookup, for example from
   a preloaded map. Return `undefined` when no record exists. Only trust actor ids verified
   by the host. A display name can change or belong to someone else.
3. For an opted-in game, `submit` consults the lookup after schema, session, status and
   duplicate checks. Both `validateAction` and `reduceAction` receive the value as
   `ctx.viewerProgress`. Ticks have no such input. Validate the version, shape and bounds
   of this `unknown` value. Seed a viewer on first admission and prefer current match state
   on later actions. To carry progress to another round, use `createInitialState(seed, previous)`.
4. At a checkpoint the host calls `game.viewerProgress.entries(session.state)` to read
   `[actorId, data]` pairs. Emit one small, versioned JSON value per participant, excluding
   personal data. The host should bound storage, enforce retention and prevent older sessions
   from overwriting newer saves. The runtime never calls `entries` or writes records itself.

`session.toRecord()` captures the private match state for resuming that same session.
Supply the lookup again to `GameSession.restore` because the callback is absent from the record.
For a new match, see [Returning viewers](testing.md#returning-viewers).

### `GameContext`

What `validateAction`, `reduceAction` and `tick` receive.

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#game-context -->
```ts
interface GameContext<TState> {
  readonly sessionId: string;
  readonly state: Readonly<TState>;
  /** Private input for this action's actor, if supported. Validate before first admission. */
  readonly viewerProgress?: unknown;
  /** Engine time in epoch ms: wall clock minus time spent paused. Use it, never `Date.now()`. */
  readonly now: number;
  /** The seed of this one step, derived from the round seed and the action id (or tick time). */
  readonly randomSeed: number;
  /** A generator seeded with `randomSeed`. Use it, never `Math.random()`. */
  readonly rng: Rng;
}
```

`randomSeed` is `deriveSeed(roundSeed, actionId)` for an action and `deriveSeed(roundSeed,
'tick:' + now)` for a tick, and `rng` is `createRng(randomSeed)`: the same action always rolls
the same numbers, whatever ran before it.

### `ValidationResult` and `ReduceResult`

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#results -->
```ts
type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: RejectReason; readonly message?: string };

interface ReduceResult<TState> {
  readonly state: TState;
  /** Presentation only (animations, sounds, toasts). Never part of the state or the score. */
  readonly effects?: readonly GameEffect[];
}
```

`message` is shown to the player who acted (a website toast, the creator's log): keep it short
and plain, at most 200 characters. The `reason` list is fixed: see [`RejectReason`](#gameaction-rejectreason-actionresult).

### `defineGame`

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#define-game -->
```ts
declare function defineGame<TState>(module: GameModule<TState>): Readonly<GameModule<TState>>;
```

Checks the manifest with `GameManifestSchema`, the game callbacks and any
[viewer progress](#viewer-progress) declaration. Returns a frozen copy with the parsed
manifest. Throws an `Error` whose message
names every problem: `Invalid game manifest: version: must be a semantic version`, or
`Invalid game module "tug-of-war": "reduceAction" must be a function`. Call it once, when the
module is built.

### `RoundInfo`

What `round(state)` returns. The host reads it after every step: when it says `ended`, the host
waits for the pause between rounds (the creator's `recapSec` setting) and calls `nextRound()`. The
dashboard log, the match summary and renderers' countdowns read it too.

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#round-info -->
```ts
interface RoundInfo {
  /** 1 for the first round of the match, then 2, 3… */
  index: number;
  phase: 'waiting' | 'active' | 'ended';
  /** A team id, an actor id, or 'draw'; `null` until the round ends. */
  winner: string | null;
  /** Engine time the round ends, for countdowns; `null` if the round has no deadline. */
  endsAt: number | null;
}
```

`index` must start at 1 and grow by one each round (keep it in your state, as the starter does
with `previous.round.index + 1`). A round that is `ended` must stay `ended` until the next one
starts.

### Viewer competitions

Use `playerCapacity` to define two creator settings. Pass the resolved simulation limit to
admission and the visible limit to the view. `spotlightPlayers` takes unique players ordered
by last activity, oldest first, a slot count of at least two and a nonnegative page number.
It puts the newest mover first and rotates the remaining places. Keep scores for everyone.

A viewer race supplies `hasRaceEntry`, `round` and `tick`. Check the deadline with
`raceAcceptsEntry` and call `startRace` only when accepting a real entrant. The clock
stays idle until then. Use `poweredSeconds` for the fraction of a tick before a boost expires.

### `OverlayModule`, `OVERLAY_ROUND`

A stream overlay (`manifest.kind: 'overlay'`, [Build an overlay](overlays.md)) is a game module
without rounds or a lobby: it runs for the whole LIVE, takes LIVE events through `mapEvent`, keeps
its counters in its state and shows them through `publicState`. `defineGame` refuses an overlay
with `round` or `lobbyActions`; the platform treats its whole LIVE as one open round.

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#overlay-module -->
```ts
/** A stream overlay (`manifest.kind: 'overlay'`): no rounds, no lobby; it runs for the whole LIVE. */
type OverlayModule<TState> = Omit<GameModule<TState>, 'round' | 'lobbyActions'>;
/** Where an overlay always is: round 1, active, no winner, no end. */
declare const OVERLAY_ROUND: Readonly<RoundInfo>;
```

### `ConfigurableGame`

A game with settings a creator can change. Describe the settings in `manifest.settings`
([Game settings](#game-settings-settingsspec-validatesettings)); the platform checks a creator's
values, fills in the defaults and calls `create` once per match.

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#configurable-game -->
```ts
interface ConfigurableGame<TState> {
  /** `manifest.settings` describes what a creator can change. */
  readonly manifest: GameManifest;
  /** Once per match, with every setting present and checked. Must not throw for any of them. */
  create(values: Readonly<SettingValues>): Readonly<GameModule<TState>>;
}
```

`create` receives only your game's settings (the platform's own, such as the pause between
rounds, are left out) and usually turns them into the config your factory already takes; see
[the starter](first-game.md#3-put-every-number-in-a-config). It is called with the defaults when
the server starts, so a `create` that throws stops the server, not a creator's match.

### `Rng`, `createRng`, `deriveSeed`

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#rng -->
```ts
interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [min, max], both inclusive. Throws a RangeError unless min <= max, integers. */
  int(min: number, max: number): number;
  /** One element of a non-empty array. Throws a RangeError on an empty one. */
  pick<T>(items: readonly T[]): T;
}

declare function createRng(seed: number): Rng;
declare function deriveSeed(sessionSeed: number, key: string): number;
```

`createRng` is mulberry32 (fast, well distributed, not for cryptography); `deriveSeed` hashes
`seed:key` with FNV-1a. Both are stable across machines and runtimes. In a game, use `ctx.rng`;
use these in tools, scripts and tests.

<!-- snippet: tests/sdk-docs/examples/rng.ts#rng -->
```ts
import { createRng, deriveSeed } from '@platform/game-sdk';

// Inside a game, use ctx.rng: the runtime seeds it per action. Outside (tools, tests,
// simulators), make one from a seed. The same seed always gives the same sequence.
const rng = createRng(2026);
const roll = rng.int(1, 6); // 1..6, both included
const side = rng.pick(['red', 'blue'] as const);
const chance = rng.next(); // [0, 1)

// An independent seed per key: the same (seed, key) is the same seed on every machine.
const perAction = deriveSeed(2026, 'simulator:ext-7-4');
```

### `applyAction`, `ApplyActionInput`, `ApplyActionOutcome`, `createContext`

The pure core of `GameSession.submit`, for unit tests: parse the action with `GameActionSchema`
(`invalid_schema`), check the session id (`wrong_session`), build the context, `validateAction`,
then `reduceAction`. It never mutates `state`; a refusal returns the same `state` object. It does
not de-duplicate and does not check the match status: the session does both.

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#apply-action -->
```ts
interface ApplyActionInput<TState> {
  sessionId: string;
  state: TState;
  /** Engine time (epoch ms). */
  now: number;
  /** The round's seed; the per-action seed is derived from it and the action id. */
  sessionSeed: number;
  /** Untrusted until parsed here. */
  action: unknown;
  /** Host-supplied data for this action's actor. Never take this from the action itself. */
  viewerProgress?: unknown;
}

type ApplyActionOutcome<TState> =
  | { status: 'accepted'; state: TState; effects: readonly GameEffect[]; action: GameAction }
  | { status: 'rejected'; state: TState; reason: RejectReason; message?: string };

declare function applyAction<TState>(
  game: Readonly<GameModule<TState>>,
  input: ApplyActionInput<TState>,
): ApplyActionOutcome<TState>;

declare function createContext<TState>(
  sessionId: string,
  state: TState,
  now: number,
  sessionSeed: number,
  stepKey: string,
): GameContext<TState>;
```

To test [viewer progress](#viewer-progress), pass the saved value as `input.viewerProgress`
alongside `input.action` in `applyAction`. Games without the opt-in ignore this value.

`createContext` builds the base context without a save. Use it to call `tick` or
`validateAction` directly in a test. `stepKey` is the action id for an action, `tick:<now>` for
a tick.

<!-- snippet: tests/sdk-docs/examples/apply-action.ts#apply-action -->
```ts
import { ACTIONS, createTugOfWar } from '@games/starter';
import { applyAction, createContext } from '@platform/game-sdk';

const game = createTugOfWar();
// The first tick opens the round. createContext builds the same context the runtime would.
const waiting = game.createInitialState(1);
const opened = game.tick?.(createContext('s1', waiting, 0, 1, 'tick:0')).state ?? waiting;

const outcome = applyAction(game, {
  sessionId: 's1',
  state: opened,
  now: 1_000,
  sessionSeed: 1,
  action: {
    schemaVersion: 1,
    actionId: 'a1',
    sessionId: 's1',
    actorId: 'ana',
    type: ACTIONS.join,
    teamId: 'red',
  },
});
// outcome.status === 'accepted'; outcome.state.players.ana.team === 'red';
// outcome.effects: [{ type: 'tug-of-war.joined', teamId: 'red', actorId: 'ana' }]

const refused = applyAction(game, {
  sessionId: 's1',
  state: waiting, // the round has not opened yet
  now: 1_000,
  sessionSeed: 1,
  action: {
    schemaVersion: 1,
    actionId: 'a2',
    sessionId: 's1',
    actorId: 'bo',
    type: ACTIONS.pull,
  },
});
// refused: { status: 'rejected', reason: 'round_not_active', message: 'wait for the next round',
//            state: waiting }  (the same object: a refusal changes nothing)
```

### `StandingBoard` and `PersistedStandingBoard`

Use `StandingBoard` in a game host to rank individual viewers by round score and daily wins.
Configure the game's standing and win effect names, then pass each batch of effects to `record`.
Use `top` to list the leaders, `entryOf` to find a viewer, and `resetRound` when a new round starts.

`snapshot` returns a `PersistedStandingBoard` with the daily entries and, when `saveRound` is
enabled, the round entries. `restore` uses the board's configured time zone to reload daily wins
for the current day.

### Steering: `SteerStream`, `steerBatchSchema`, `STEER_LIMITS`

For a game the creator plays from the web in real time (in CrowdArc's FânFest the creator walks a
meadow and mows it).
The creator's page samples its controls every frame and sends them as ordinary creator actions
(`POST /api/v1/sessions/:id/control`, rate-limited per session); the reducer replays the samples,
so the state stays deterministic and a replay or reconnect needs nothing else.

- `SteerSample` is `[dtMs, moveX, moveY, yaw, pitch, buttons]`; `SteerBatch` is `{ seq, samples }`.
  `seq` grows by one per batch; a reducer ignores a batch at or below the last one it applied.
- `STEER_LIMITS`: at most 24 samples a batch, 100 ms a sample, 800 ms a batch, yaw within ±π
  (`wrapAngle`), pitch within ±1.4, 8 button bits. `steerBatchSchema` checks all of them: use it
  in `validateAction` and in the hosted game's `creatorActions`.
- `SteerStream` on the page, made with `SteerStreamOptions` (`send(batch)`, a promise the page
  resolves when the server accepted the batch; `intervalMs`, default 120; `now`). Call
  `sample(dtMs, input)` every frame with a `SteerInput` (`moveX`, `moveY`, `yaw`, `pitch`,
  `buttons`): it clamps and rounds with `steerRound`, splits long frames, and queues nothing while
  the host stands still. `flush()` sends what is queued now (one batch in flight at most; what
  builds up meanwhile goes in the next). `lastSeq` is the last batch number sent, `failing` the
  batches refused or lost in a row, `pending(appliedSeq)` the samples the state has not applied yet
  (replay them over the state's host for prediction), and `reset()` starts a new round.

### First-person input

Use `reset(appliedSeq)` to continue a stream after reconnecting. The next batch number
exceeds the acknowledged sequence. Set `maxQueuedSamples` to a positive integer to keep
only the newest unsent inputs during a stall. The queue stays unbounded by default.

`FirstPersonInput` normalizes WASD movement. Mouse look uses 0.0024 radians per pixel by
default. Zero yaw faces negative Z. Positive yaw turns right and positive pitch looks up.
A quick press and release of a button between frames still appears in the next read.
`FirstPersonButton` assigns, in ascending bit order from 1 to 128, primary (Mouse0),
jump (Space), sprint (Shift), crouch (C or left Control), dash (Q), ability (F),
interact (E) and cycle (R). See [3D prediction](3d.md#first-person-controls).

<!-- snippet: tests/sdk-docs/signatures/game-sdk.ts#host-steering -->
```ts
type SteerSample = readonly [number, number, number, number, number, number];
interface SteerBatch {
  seq: number;
  samples: readonly SteerSample[];
}
interface SteerInput {
  moveX: number;
  moveY: number;
  yaw: number;
  pitch: number;
  buttons: number;
}
interface SteerStreamOptions {
  send(batch: SteerBatch): Promise<unknown>;
  intervalMs?: number;
  maxQueuedSamples?: number;
  now?: () => number;
}
declare class SteerStream {
  constructor(options: SteerStreamOptions);
  readonly lastSeq: number;
  readonly failing: number;
  sample(dtMs: number, input: SteerInput): void;
  flush(): void;
  pending(appliedSeq: number): SteerSample[];
  reset(appliedSeq?: number): void;
}
declare class FirstPersonInput {
  reset(yaw?: number, pitch?: number): void;
  key(code: string, down: boolean): boolean;
  look(dx: number, dy: number, radiansPerPixel?: number): void;
  read(): SteerInput;
}
```

---

## `@platform/event-contracts`

The shapes every part of the platform agrees on, as zod schemas (`…Schema`) with their TypeScript
types. Objects are strict: an unknown key makes a message invalid. Every message shape on the wire,
with a real example, is in [docs/events.md](../events.md). `SCHEMA_VERSION` is `1`, the
`schemaVersion` every contract carries.

### `TeamId`, `EventProvider`, `LiveEventType`

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#ids -->
```ts
type TeamId = 'red' | 'blue';
type EventProvider = 'simulator' | 'tiktok' | 'web' | 'youtube' | 'twitch';
type LiveEventType = 'comment' | 'like' | 'gift' | 'follow' | 'share' | 'web.action';
```

Schemas: `TeamIdSchema`, `EventProviderSchema`, `LiveEventTypeSchema`. In use: `simulator`, `web`
(website and app players) and `tiktok` (through the connector); `youtube` and `twitch`
are reserved. A game never needs to look at the provider: the same input means the same thing. Teams are fixed at
two ([P9](proposals.md#p9-teams-beyond-red-and-blue)).

### `LiveEvent`, `GiftPayload`

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#live-event -->
```ts
/** What arrived from a provider. It has no authority: it can only become actions. */
type LiveEvent = {
  schemaVersion: 1;
  /** Unique per delivery. */
  eventId: string;
  sessionId: string;
  provider: EventProvider;
  type: LiveEventType;
  /** The provider's own id; de-duplication uses it when present. */
  externalEventId?: string;
  /** Pseudonymous, scoped to the provider. Never a real name or account id. */
  actorId?: string;
  /** Display profile, already sanitised. For the platform, not for your state (see rules.md). */
  actor?: ActorProfile;
  /** The provider's time (ISO-8601). Not trusted to be synchronised. */
  occurredAt?: string;
  /** The gateway's time (ISO-8601). Events are ordered by it. */
  receivedAt: string;
  /** Depends on `type`, see below. */
  payload: Record<string, unknown>;
};

/** `payload` of a `gift` event (parse it with `GiftPayloadSchema`). */
type GiftPayload = {
  giftId: string;
  /** 1–40 characters. */
  giftName: string;
  /** Value of ONE unit in the provider's coins. An input to your tier table, nothing more. */
  coinValue: number;
  /** Units in this streak (default 1). */
  repeatCount: number;
  /** True on the final event of a streak: the only one to act on (default true). */
  streakEnd: boolean;
};
```

Schemas: `LiveEventSchema`, `GiftPayloadSchema`. Parse a gift's payload with
`GiftPayloadSchema.safeParse(event.payload)`: it fills `repeatCount` (1) and `streakEnd` (true)
when absent. Payloads by type: `comment` `{ text }`, `like` `{ count }`, `follow` and `share` `{}`,
`web.action` whatever the website sends for your game (the server's action endpoint only accepts
CyberWorld's buttons today, [P5](proposals.md#p5-website-actions-are-cyberworld-shaped)).

For [gifts delivered after a recap](../events.md#gift), `streakEnd` still marks the final event.
Use the current game state to decide whether the action is allowed.

### `GameAction`, `RejectReason`, `ActionResult`

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#game-action -->
```ts
/** A command for the game. Built by `mapEvent`; validated by the game against state. */
type GameAction = {
  schemaVersion: 1;
  /** Idempotency key: the session applies an action id at most once. 1–128 characters. */
  actionId: string;
  sessionId: string;
  actorId: string;
  teamId?: TeamId;
  /** `<gameId>.<name>`: /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*$/, at most 64 characters. */
  type: string;
  targetId?: string;
  /** Free JSON for your game's own parameters. Validate it in `validateAction`. */
  params?: Record<string, unknown>;
};

/** Why an action was refused. Pick the closest; `game_rejected` + a message for the rest. */
type RejectReason =
  | 'invalid_schema'
  | 'wrong_session'
  | 'unknown_action'
  | 'unauthorized'
  | 'duplicate'
  | 'rate_limited'
  | 'cooldown'
  | 'round_not_active'
  | 'not_in_team'
  | 'team_locked'
  | 'invalid_target'
  | 'insufficient_resources'
  | 'game_rejected';

/** What `session.submit` returns. `message` (at most 200 characters) is shown to the player. */
type ActionResult =
  | { status: 'accepted'; actionId: string; version: number }
  | { status: 'rejected'; actionId: string; reason: RejectReason; message?: string };
```

Schemas: `GameActionSchema`, `ActionTypeSchema` (the `type` pattern on its own),
`RejectReasonSchema`, `ActionResultSchema`. The platform itself uses `invalid_schema`,
`wrong_session`, `duplicate` and `round_not_active` (a match that is not running, except the
`lobbyActions` before the start); the rest are yours to return from `validateAction`.

### `GameEffect`, `HitVia`

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#game-effect -->
```ts
/** A transient, presentational outcome. Losing one never changes the state or the score. */
type GameEffect = {
  /** `<gameId>.<name>`, 1–64 characters. */
  type: string;
  targetId?: string;
  sourceId?: string;
  teamId?: TeamId;
  /** Who did it. The platform adds `actor` (their profile) from this id. */
  actorId?: string;
  actor?: ActorProfile;
  via?: HitVia;
  /** What was actually applied after every cap. 0..1,000,000. */
  amount?: number;
  /** 1..5, when `via` is `gift`. */
  giftTier?: number;
  /** At most 40 characters. */
  giftName?: string;
  payload?: Record<string, unknown>;
};

type HitVia = 'comment' | 'gift' | 'web';
```

Put the platform's gift tier on a gift's effects with `giftTierOf`: for a coin value per unit it
gives tier 1 from 1 coin, 2 from 10, 3 from 100, 4 from 1,000, 5 from 10,000 (`GIFT_TIER_COINS`),
`null` under 1 coin. Every screen sizes its reaction by it. It changes nothing in your rules: what a gift
does is your own bounded table.

Schemas: `GameEffectSchema`, `HitViaSchema`. The runtime does not check your effects; clients do,
and a client drops a whole `game.effect` message if one effect is invalid. Validate them in your
tests ([testing.md](testing.md#check-every-message-the-game-causes);
[P11](proposals.md#p11-check-what-a-game-emits)). Leave `actor` out: the gateway fills it in from
`actorId`.

### `ActorProfile`, `Avatar`, `sanitizeDisplayName`, `hiddenProfile`

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#actor-profile -->
```ts
/** A player as others see them: pseudonymous id, a safe name (at most 20), an avatar. */
type ActorProfile = {
  actorId: string;
  provider: EventProvider;
  displayName: string;
  avatar?: Avatar;
};

/** `generated`: an identicon from the seed (the default). `url`: opt-in, our avatar proxy. */
type Avatar = { kind: 'generated'; seed: string } | { kind: 'url'; url: string };
```

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#names -->
```ts
/** Bounded (20 code points), invisible and spoofing characters removed; never empty. */
declare function sanitizeDisplayName(raw: string, fallbackSeed?: string): string;
/** The shared stand-in for a player a creator hid: same id, name "hidden player". */
declare function hiddenProfile(actor: Pick<ActorProfile, 'actorId' | 'provider'>): ActorProfile;
```

Schemas: `ActorProfileSchema`, `AvatarSchema`. `DISPLAY_NAME_MAX` is 20 (code points);
`HIDDEN_DISPLAY_NAME` is `'hidden player'`. Profiles are the platform's business: a game never
needs these to play, only a renderer or a test does.

A `url` avatar is a TikTok profile picture the creator chose to show. The connector sends the
provider's https link; the API replaces it with a path to its own avatar proxy before anything
else sees it: `AVATAR_PROXY_PATH` (`'/api/v1/avatars/'`) and an opaque key
(`AvatarKeySchema`, 22 base64url characters). `avatarProxyUrl` makes the path from a key and
`isProxiedAvatarUrl` tells it apart from any other link; pages load only those.

### `GameManifest` and its blocks

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#manifest -->
```ts
type GameManifest = {
  schemaVersion: 1;
  /** kebab-case, 3–64 characters, starting with a letter. Prefix of every action type. */
  gameId: string;
  name: string;
  /** `game` (also when absent) or `overlay`: no teams, rounds or winner (see "Build an overlay"). */
  kind?: ProgramKind;
  /** Semantic version. A saved session only resumes on the same version. */
  version: string;
  /** SDK semver range the game was built against, e.g. `^0.1.0`. */
  sdkVersion: string;
  author: { id: string; displayName: string };
  /** At least one. */
  renderers: RendererTarget[];
  /** The LIVE event types the game accepts. At least one. */
  supportedInputTypes: LiveEventType[];
  /** Free-form feature tags (`teams`, `rounds`, …). */
  capabilities: string[];
  /** Events the game cannot be played without. Each must be in `supportedInputTypes`. */
  requiredEvents?: LiveEventType[];
  display?: DisplayCapabilities;
  render?: RenderPreferences;
  hardware?: GameHardware;
  modes?: PlayModes;
  /** What a creator can change (see "Game settings" below). */
  settings?: SettingsSpec;
  /** @deprecated Nothing ever read it; describe settings in `settings`. Still accepted. */
  configSchema?: string;
  /** Paths inside the server; never shown in the public catalog. */
  entrypoint: string;
  clientBundle: string;
  /** Must stay empty until the sandbox (ADR-007) exists. */
  permissions: string[];
};

type ProgramKind = 'game' | 'overlay';
type RendererTarget = 'web' | 'overlay-vertical';
type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5';

/** What the presentation can do. */
interface DisplayCapabilities {
  supportsPortrait: boolean;
  supportsLandscape: boolean;
  /** The 9:16 vertical overlay (needs the `overlay-vertical` renderer and portrait). */
  overlay: boolean;
  /** The web renderer runs inside a mobile app's WebView (needs `web`). */
  mobileWebView: boolean;
  /** A headless render worker can draw the overlay and stream it (needs `overlay`). */
  cloudRender: boolean;
}

/** What the developer chooses to offer. Each needs the display capability behind it. */
interface PlayModes {
  websitePlay: boolean;
  mobilePlay: boolean;
  liveOverlay: boolean;
  cloudRender: boolean;
}

interface RenderPreferences {
  /** 1..60, default 30. */
  targetFps?: number;
  /** Default 9:16 when portrait is supported, else 16:9. */
  preferredAspectRatio?: AspectRatio;
}

type GraphicsProfile = 'performance' | 'balanced' | 'ultra';
type GameHardware =
  | { requirement: 'universal'; graphicsAPI?: 'webgl2' }
  | {
      requirement: 'gpu-required' | 'high-end-gpu';
      graphicsAPI: 'webgl2';
      recommendedProfile?: GraphicsProfile;
      supportedProfiles?: GraphicsProfile[];
      minTextureSize?: 2048 | 4096 | 8192 | 16384;
      requiredExtensions?: (
        | 'EXT_color_buffer_float'
        | 'EXT_float_blend'
        | 'OES_texture_float_linear'
      )[];
    };
```

`configSchema` is deprecated: nothing ever read it; describe settings in `settings` instead. It is
still accepted so older manifests validate.

Types: `GameManifest`, `RendererTarget`, `AspectRatio`, `DisplayCapabilities`, `PlayModes`,
`RenderPreferences`. Schemas: `GameManifestSchema` (with every rule of ADR-018: contradictions are refused),
`RendererTargetSchema`, `AspectRatioSchema`, `DisplayCapabilitiesSchema`, `PlayModesSchema`,
`RenderPreferencesSchema`. `display`, `render`, `modes` and `requiredEvents` are optional so
older manifests still validate; what an absent block means is defined by `resolveCapabilities`.

### Game settings: `SettingsSpec`, `validateSettings`

What a creator can change, described once in plain JSON (`manifest.settings`): the
server checks a creator's values with it, the app draws the settings form from it, and your
`create` receives the checked values. The eight kinds cover numbers, duration, choices, toggles,
text, gift rules, lists and chat commands. Include all visible text in the
[English and Romanian review](game-completion.md#provide-english-and-romanian-copy).
Check labels and help inside options, commands and gift actions as well as the field itself.

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#settings -->
```ts
/** A game's settings description (`manifest.settings`). Plain JSON. */
type SettingsSpec = {
  /** In the order the form shows them. At most 30, in at most 6 groups; keys unique. */
  fields: Setting[];
  /** Named sets of values to start from. At most 8. */
  presets?: SettingsPreset[];
};

type Setting =
  | NumberSetting
  | DurationSetting
  | ChoiceSetting
  | ToggleSetting
  | TextSetting
  | GiftsSetting
  | ListSetting
  | CommandsSetting;

/** What every kind of setting has (written out once here for reading; not an export). */
type SettingBase = {
  /** camelCase, 1–40 characters: the name the value goes by (`roundSec`). */
  key: string;
  /** Plain words, at most 60 characters. */
  label: string;
  /** What changes when it changes, at most 200 characters. */
  help?: string;
  /** The heading it is shown under, at most 40 characters. */
  group: string;
  /** Folded away under "More settings". */
  advanced?: boolean;
};

/** A number from `min` to `max` in steps of `step`; `default` must be on a step. */
type NumberSetting = SettingBase & {
  type: 'number';
  min: number;
  max: number;
  step: number;
  /** Shown after the value, at most 12 characters. */
  unit?: string;
  display: 'slider' | 'stepper';
  default: number;
};

/** A length of time. The value is always whole seconds; `display` is how the form shows it. */
type DurationSetting = SettingBase & {
  type: 'duration';
  min: number;
  max: number;
  step: number;
  display: 'minutes' | 'seconds';
  default: number;
};

/** One of 2–8 options; the game receives the option's `value`. */
type ChoiceSetting = SettingBase & {
  role?: 'competition';
  type: 'choice';
  options: ChoiceOption[];
  display: 'cards' | 'segmented' | 'list';
  default: string;
};
type ChoiceOption = {
  /** Lower-case letters, digits and `-`, at most 40 characters. */
  value: string;
  label: string;
  help?: string;
};

/** On or off. `labels` say what on and off mean here, at most 24 characters each. */
type ToggleSetting = SettingBase & {
  type: 'toggle';
  labels?: { on: string; off: string };
  default: boolean;
};

/** Shown on the stream: at most 60 characters, cleaned, word-filtered, never a link. */
type TextSetting = SettingBase & {
  type: 'text';
  placeholder?: string;
  default: string;
};

/**
 * Which gift does what (ADR-034; see "Gift rules" below). At most one per game. The value is the
 * creator's rules; `default` is the game's own (they should play like the game without it).
 */
type GiftsSetting = SettingBase & {
  type: 'gifts';
  /** Enables an editable on-stream caption for each rule. */
  captionLabel?: string;
  /** What a gift can do in this game: 1–12 actions, ids unique, never `thanks`. */
  actions: GiftActionSpec[];
  /** At most 24 rules, each checked against `actions`. */
  default: GiftRule[];
};

/** One line of a `list` value: text like a `text` setting, its weight when the setting has one. */
type ListItem = { text: string; weight?: number };

/**
 * A few short lines the creator writes, shown on the stream (a dial's challenges): `min` to `max`
 * (at most 12), each cleaned, word-filtered, never empty and never a link; with `weight`, each has
 * a whole number in `weight.min`..`weight.max` too (a missing one takes `weight.default`).
 */
type ListSetting = SettingBase & {
  type: 'list';
  min: number;
  max: number;
  placeholder?: string;
  /** `low` and `high` say what the ends mean ("rare", "often"). */
  weight?: {
    label: string;
    min: number;
    max: number;
    default: number;
    low?: string;
    high?: string;
  };
  default: ListItem[];
};

/**
 * The words viewers type to play (see "Chat commands" below). At most one per game, key
 * `commands` by convention (`chatCommandsField`). The value maps each command `id` to the word
 * the creator chose; `default` has a word for every command.
 */
type CommandsSetting = SettingBase & {
  type: 'commands';
  /** 1–32 commands, ids unique, no word reaching two commands. */
  commands: ChatCommand[];
  default: CommandWords;
};

/** One command a game's parser reads. */
type ChatCommand = {
  /** Lower-case letters, digits and `-`, at most 24 characters: the word the game receives. */
  id: string;
  /** What it does, for the creator's form: at most 60 characters. */
  label: string;
  /** Other words that always work too (another language, an older name): at most 6, one word each. */
  words?: string[];
  /** The game reads the words after the command too (`attack eu-w`). */
  args?: boolean;
};

/** Command id → the word viewers type: one word, letters and digits, at most 12 characters. */
type CommandWords = Record<string, string>;

type SettingsPreset = {
  id: string;
  label: string;
  help: string;
  /** Some or all of the settings. */
  values: Record<string, SettingValue>;
};

type SettingValue = number | string | boolean | GiftRule[] | ListItem[] | CommandWords;
type SettingValues = Record<string, SettingValue>;

/** In words the creator can act on. `key` is '' when the problem is the whole input. */
interface SettingProblem {
  key: string;
  message: string;
}
type SettingsResult =
  | { ok: true; values: SettingValues }
  | { ok: false; problems: SettingProblem[] };
interface SettingsCheckOptions {
  /** The word filter for `text` values (default: the shipped list). */
  names?: NameFilter;
}

/** Defaults filled in, text cleaned; or every problem. A key the game does not have is refused. */
declare function validateSettings(
  spec: SettingsSpec,
  input: unknown,
  options?: SettingsCheckOptions,
): SettingsResult;
/** Saved values against today's description: what is still allowed is kept, the rest reset. */
declare function repairSettings(
  spec: SettingsSpec,
  saved: unknown,
  options?: SettingsCheckOptions,
): { values: SettingValues; notices: SettingProblem[] };
/** Defaults overlaid by saved values of the right kind, no range checks (bringing a match back). */
declare function mergeSettings(spec: SettingsSpec, saved: unknown): SettingValues;
declare function settingDefaults(spec: SettingsSpec): SettingValues;
/** `15 minutes`, `90 seconds`, `2 min 30 s`. */
declare function formatDuration(sec: number): string;
/** The `commands` setting for a game: key `commands`, group `Chat`; `defaults` maps id → word. */
declare function chatCommandsField(
  commands: readonly ChatCommand[],
  defaults?: Readonly<CommandWords>,
): CommandsSetting;
```

Write labels and help for a streamer, not a developer: "Help the losing team", not
"underdog bonus". Every default should be what your game did before it had settings.

`GameManifestSchema` (and so `defineGame`) refuses a description that cannot work, naming the
setting: two settings with one key, a default outside `min`..`max` or off the step, a choice whose
default is not an option, more than 30 settings or 6 groups, a preset with a value the setting
does not allow. `settingsSpecProblems(spec)` returns those checks alone.

`validateSettings` refuses, in plain words, a number out of range or off the step (`“Round
length” must be between 3 minutes and 30 minutes.`), a choice that is not an option, text with a
link or a blocked word, and any key the game does not have. Settings missing from the input take
their default. The platform adds its own settings to every game's form (`recapSec`, the pause
between rounds); their keys are reserved.

Types: `SettingsSpec`, `Setting`, `NumberSetting`, `DurationSetting`, `ChoiceSetting`,
`ChoiceOption`, `ToggleSetting`, `TextSetting`, `GiftsSetting`, `ListSetting`, `ListItem`, `CommandsSetting`,
`ChatCommand`, `CommandWords`, `SettingsPreset`, `SettingValue`, `SettingValues`,
`SettingProblem`, `SettingsResult`, `SettingsCheckOptions`. Functions: `validateSettings`,
`repairSettings` (for saved values: the server re-checks a creator's saved settings this way when
a game's settings change, and tells them what went back to its default), `mergeSettings`,
`settingDefaults`, `formatDuration`, `settingsSpecProblems`, and `containsLink` (whether text holds a link: the link
rule for text on stream: settings text, and a listed game's description).

Schemas: `SettingsSpecSchema`, `SettingSchema`, `NumberSettingSchema`, `DurationSettingSchema`,
`ChoiceSettingSchema`, `ChoiceOptionSchema`, `ToggleSettingSchema`, `TextSettingSchema`,
`SettingsPresetSchema`, `SettingValueSchema`, `ListSettingSchema`, `ListItemSchema`,
`ListValueSchema`. Limits: `MAX_SETTINGS` (30), `MAX_SETTING_GROUPS`
(6), `MAX_PRESETS` (8), `SETTING_TEXT_MAX` (60), `MAX_DURATION_SEC` (86,400), `MAX_LIST_ITEMS` (12), `MAX_LIST_WEIGHT` (100). Everything here is
plain TypeScript with no server dependency, so the app uses the same checks as the server.

**Round length.** A LIVE audience needs time to read the screen and type over a few seconds of
stream delay, so a game's playable round lasts at least `MIN_ROUND_SEC` (30 seconds) and the
creator sets how long. `roundLengthSetting` takes `RoundLengthOptions` and describes that setting:
a `duration` with key `roundSec`, label `Round length` and help `ROUND_LENGTH_HELP` unless given,
group `Rounds`, `min` 30 unless higher, and the game's `default` and `max`. It throws when the
minimum is under 30 s, the default is out of range or the steps don't fit. Put it in
`settings.fields`; in the game's factory, `roundMsOf` reads the length in milliseconds from the
values and the setting (clamped to the range, the default when missing). Countdowns and results
between rounds may be shorter.

#### Chat commands: `chatCommandsField`

Every game that reads chat words lists them once, as one `commands` setting, so the creator can
rename any of them on the game page and the platform matches them the same way in every game:

<!-- snippet: tests/sdk-docs/examples/chat-commands.ts#chat-commands -->
```ts
import {
  activeCommands,
  chatCommandsField,
  matchCommand,
  type SettingsSpec,
} from '@platform/event-contracts';

const commands = chatCommandsField(
  [
    { id: 'join', label: 'Join the race', words: ['intra'] },
    { id: 'pump', label: 'Pump the sled', words: ['pompa'] },
    { id: 'attack', label: 'Attack a region', args: true },
  ],
  { pump: 'go' }, // the default word, when it is not the id
);

export const SETTINGS: SettingsSpec = {
  fields: [
    // …the game's own settings…
    commands,
  ],
};

// What the platform does with a comment before `mapEvent` sees it (`withCommand`):
const table = activeCommands(commands.commands, commands.default, { pump: 'zoom' });
matchCommand(table, 'Zoom!!')?.id; // 'pump': the creator's word
matchCommand(table, 'go')?.id; // 'pump': the default keeps working
matchCommand(table, 'Pompă')?.id; // 'pump': accents do not count
matchCommand(table, 'jion pls')?.id; // 'join': one typo, first word
```

- `id` is the word your parser reads. The platform rewrites a matching comment to `id` before
  `mapEvent` sees it (and, with `args: true`, `id` followed by the rest of the message), so the
  parser never sees a creator's word. A comment that matches no command reaches the game as it
  was.
- Matching: case and accents do not count (`Pompă` = `pompa`); the command is the message's first
  word (`go!!`, `go pls`, `!go` work); letters held down count once (`gooo`); one typo is forgiven
  in a word of four letters or more when it can mean only one command (`jion`), never in digits.
- The creator's word, the default word, the `id` and `words` all keep working.
- A creator's word must be one word of letters or digits, at most `CHAT_COMMAND_MAX` (12)
  characters, and not another command's word. `validateSettings` says so in plain words.
- Defaults should be one short word or a digit, easy to type on a phone keyboard.
- The stream shows the creator's words: in the how-to-play steps and chips, the control buttons
  and the gift guide, an upper-case command word (`TYPE GO`) or a quoted one is replaced by the
  creator's. A stage that draws its own text gets them as `inputs.commands` (`CommandWord[]`) and
  calls `renameCommandWords(text, inputs.commands)`.

Also exported: `ChatCommandSchema`, `CommandWordsSchema`, `CommandsSettingSchema`,
`CommandWordSchema`, `CommandWord` (`{ id, word, was }`, what screens get), `ActiveCommand`,
`CommandMatch`, `CommandWordProblem`, `chatWord`, `shownWord`, `activeCommands`, `matchCommand`,
`commandText`, `commandsOf`, `commandWordsOf`, `withCommand`, `renamedCommands`,
`renameCommandWords`, `renameStageWords` (a stage's word table, renamed), `commandWordProblem`,
`CHAT_GROUP` (`Chat`), `MAX_CHAT_COMMANDS` (32), `MAX_COMMAND_WORDS` (6).

### Gift rules: `resolveGift`, `giftGuide`

The creator chooses which gift does what. Your game declares what a gift **can** do in
a `gifts` setting (its `actions`); the creator's rules say which gift (by name, or every gift in a
coin range) triggers which action, or just `thanks` (thanked on screen, no effect). The app draws
one editor for every game, and the stream's gift guide is built from the match's rules, so you
never hard-code a gift table or a gift guide.

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#gift-rules -->
```ts
/** How big the reaction on screen is. */
type GiftSize = 'small' | 'medium' | 'big';

/** Something a gift can do in this game, declared in the `gifts` setting's `actions`. */
type GiftActionSpec = {
  /** Lower-case letters, digits and `-`, at most 40 characters; never `thanks`. */
  id: string;
  /** Plain words, at most 40 characters: "Rocket", "Add time". */
  label: string;
  /** What it does, at most 200 characters. */
  help: string;
  /** The default reaction size on screen. */
  size: GiftSize;
  /** A number the creator can set on each rule for this action ("Seconds to add"). */
  amount?: GiftAmountSpec;
  /** Only works for a viewer on a team (the editor says so). */
  needsTeam?: boolean;
};
type GiftAmountSpec = {
  /** At most 40 characters. */
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
  /** Shown after the number (`s`, `points`); without one the guide says `×3`. */
  unit?: string;
};

/**
 * The creator's rule. `when` is one gift (by its provider id, or else by its name, case and
 * spacing aside) or every gift whose ONE unit is worth `coinsFrom` to `coinsTo` coins (no top:
 * and up). `do` is an action id or `thanks` (thanked on screen, no effect).
 */
type GiftRule = {
  when: GiftById | GiftCoinRange;
  /** Up to 36 characters on overlays that declare a caption label. */
  caption?: string;
  do: string;
  /** Only for an action with an `amount`; its default when left out. */
  amount?: number;
};
type GiftById = {
  gift: string;
  /** At most 40 characters, shown on the stream (cleaned, word-filtered, never a link). */
  name: string;
  /** Coins per unit when the rule was made: shown in the guide, never matched. */
  coins?: number;
};
type GiftCoinRange = { coinsFrom: number; coinsTo?: number };

/** What a gift triggers. */
interface ResolvedGift {
  /** The action's id, or `thanks`. */
  action: string;
  /** Clamped to the action's range and on its step; 1 without an amount, 0 for `thanks`. */
  amount: number;
  /** The action's size; `thanks` is sized by the gift's coins. */
  size: GiftSize;
  /** The rule that matched: its place in the creator's list, from 0. */
  rule: number;
}

/**
 * Which rule a gift falls under, or `null` when none does (thank the gifter, nothing else). Pure:
 * call it in `mapEvent` on the event that ends the streak. A rule for the gift wins over any coin
 * range; ranges are checked from the most coins down (the narrower first from the same coins);
 * a rule whose action the game does not declare is skipped.
 */
declare function resolveGift(
  rules: readonly GiftRule[],
  payload: Pick<GiftPayload, 'giftId' | 'coinValue'> & { giftName?: string },
  actions: readonly GiftActionSpec[],
): ResolvedGift | null;

/** One row of the gift guide, in words: `when` "100+ coins", `does` "Rocket ×2". */
type GiftGuideRow = {
  when: string;
  gift?: string;
  coins?: number;
  coinsTo?: number;
  does: string;
  action: string;
  amount: number;
  size: GiftSize;
};
/** The gift guide: one row per rule the game can act on, in the creator's order. */
declare function giftGuide(
  rules: readonly GiftRule[],
  actions: readonly GiftActionSpec[],
  useCaptions?: boolean,
): GiftGuideRow[];
/** A setting value as rules: `[]` when it is not a list. */
declare function giftRulesOf(value: unknown): readonly GiftRule[];
```

In `create(values)`, read the rules with `giftRulesOf(values.gifts)` and keep them with the
actions; in `mapEvent` (or the reducer), `resolveGift(rules, payload, ACTIONS)` says what the gift
does. Your caps stay yours: a cooldown per viewer, a budget per team, "gifts never out-earn free
play". A rule only picks WHICH bounded effect a gift has; gifts are never a currency.

Types: `GiftActionSpec`, `GiftAmountSpec`, `GiftRule`, `GiftWhen` (`GiftById` or
`GiftCoinRange`), `GiftSize`, `ResolvedGift`, `GiftGuideRow`. Functions: `resolveGift`,
`giftGuide`, `giftRulesOf`; every one is pure and also in `@platform/game-sdk` (and `@crowdarc/sdk`
for generated games). Also: `clampGiftAmount`, `describeGiftWhen`, `describeGiftAction`, `giftSizeOf`,
`giftRuleProblems`, `giftActionProblems`, `formatGiftNumber`, `isGiftById`. Schemas:
`GiftActionSpecSchema`, `GiftAmountSpecSchema`, `GiftRuleSchema`, `GiftRulesSchema`,
`GiftWhenSchema`, `GiftByIdSchema`, `GiftCoinRangeSchema`, `GiftGuideRowSchema`,
`GiftsSettingSchema`, `GiftSizeSchema`. Limits: `MAX_GIFT_RULES` (24), `MAX_GIFT_ACTIONS` (12),
`MAX_GIFT_COINS`, `GIFT_NAME_MAX` (40), `GIFT_CAPTION_MAX` (36), and `GIFT_THANKS` (`'thanks'`).

#### The gift guide switch: `giftGuideSetting`, `showsGiftGuide`

Every game's form gets one more platform setting, "Show gift guide on screen" (`showGiftGuide`, a
toggle, on by default), next to its gift rules. Many creators show gift goals with TikTok's own
LIVE tools and want the actions without the legend. Off, the platform sends
`session.settings.giftGuide` as an **empty list**, and an empty list means: draw no gift guide.
Nothing else changes: gifts still resolve through the rules, score, show their moments and effects,
and count in the end-of-LIVE summary. The switch changes a match that is already on at once.

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#gift-guide -->
```ts
/**
 * "Show gift guide on screen": a toggle the platform adds to every game's form (key
 * `showGiftGuide`, on by default, in the gift rules' group). Off, `session.settings.giftGuide` is
 * an empty list: draw no gift guide. The gifts themselves keep working exactly as their rules say.
 */
declare const giftGuideSetting: ToggleSetting;
/** A form with the switch added (a game that already owns `showGiftGuide` keeps its field). */
declare function withGiftGuideSetting(fields: readonly Setting[]): Setting[];
/** The switch's key in this form, or undefined when the form has none. */
declare function giftGuideFieldKey(fields: readonly Setting[]): string | undefined;
/** Whether the stream shows the gift guide with these values: on unless turned off. */
declare function showsGiftGuide(
  values: Readonly<Record<string, unknown>>,
  fields?: readonly Setting[],
): boolean;
```

Your game does not need to read the switch (a built-in game's `create(values)` does not even
receive it). The scene kit hides its gift guide on its own (`guideOn` reads the empty list). If
your game ever draws a gift list itself, draw it only when the rows it gets are not empty, and
never list gifts in how-to-play steps or notes. Also in `@platform/game-sdk`: `giftGuideSetting`,
`showsGiftGuide`. The platform's form uses `withGiftGuideSetting` and `giftGuideFieldKey`.

A stream overlay's form gets no switch from the platform: most overlays draw no list of which gift
does what (a gift's own alert or reaction is not a guide). An overlay that does list its gifts on
screen puts the same setting in its own fields, after its gift rules
(`{ ...giftGuideSetting, group: 'Stage lighting' }`), and its page draws no list while the
`giftGuide` it gets is an empty list. The live switch and the empty list then work as for a game.

`GIFT_CATALOG` lists common TikTok gifts (`CatalogGift`: `id`, `name`, `coins` per unit, as of
November 2026; names and values only, no pictures) for the editor. Only Rose carries TikTok's own
id (5655); the others have a `catalog:` id, so their rules match the LIVE's gift by name. A coin
range always uses the coins the LIVE sends. `SeenGift` (`SeenGiftSchema`) is a gift seen on the
creator's own LIVEs, from the account's `GET /api/v1/account/gifts`. Schema: `CatalogGiftSchema`.

### `resolveCapabilities`, `compatibility`, `manifestProblems`

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#capabilities -->
```ts
/** The manifest fields the capability functions read. */
type CapabilityFields = Pick<
  GameManifest,
  'renderers' | 'supportedInputTypes' | 'requiredEvents' | 'display' | 'render' | 'modes'
> &
  Partial<Pick<GameManifest, 'kind' | 'capabilities'>>;

/** Every capability with its default filled in: what the platform acts on. */
interface ResolvedCapabilities {
  display: DisplayCapabilities;
  modes: PlayModes;
  requiredEvents: LiveEventType[];
  supportedInputTypes: LiveEventType[];
  render: { targetFps: number; preferredAspectRatio: AspectRatio };
}

type CompatibilitySurface = 'website' | 'mobile' | 'overlay' | 'cloud';

interface SurfaceCompatibility {
  surface: CompatibilitySurface;
  /** "Cloud render" */
  label: string;
  /** "Cloud" */
  short: string;
  supported: boolean;
  /** Why not, most basic first. Empty when supported. */
  reasons: string[];
}

interface Compatibility {
  surfaces: Record<CompatibilitySurface, SurfaceCompatibility>;
  /** "Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)" */
  summary: string;
}

declare function resolveCapabilities(manifest: CapabilityFields): ResolvedCapabilities;
declare function compatibility(manifest: CapabilityFields): Compatibility;
/** The contradictions `GameManifestSchema` refuses, each with a message saying what to change. */
declare function manifestProblems(
  manifest: CapabilityFields,
): { path: (string | number)[]; message: string }[];
```

Types: `CapabilityFields`, `ResolvedCapabilities`, `CompatibilitySurface`, `SurfaceCompatibility`,
`Compatibility`. `COMPATIBILITY_SURFACES` is `['website', 'mobile', 'overlay', 'cloud']`; `DEFAULT_TARGET_FPS` is
30. A surface is supported only when the game offers its mode and everything the mode needs is
declared; nothing a developer writes can claim more.

<!-- snippet: tests/sdk-docs/examples/capabilities.ts#capabilities -->
```ts
import { MANIFEST } from '@games/starter';
import {
  compatibility,
  GameManifestSchema,
  manifestProblems,
  resolveCapabilities,
} from '@platform/event-contracts';

const where = compatibility(MANIFEST).summary;
// 'Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)'

const resolved = resolveCapabilities(MANIFEST);
// resolved.render: { targetFps: 30, preferredAspectRatio: '9:16' }

// A contradiction is refused, with what to change. Here: cloud render without the overlay.
const contradiction = {
  ...MANIFEST,
  renderers: ['web' as const],
  display: {
    supportsPortrait: true,
    supportsLandscape: true,
    overlay: false,
    mobileWebView: true,
    cloudRender: true,
  },
};
const problems = manifestProblems(contradiction).map((p) => p.message);
// ['cloud render needs the 9:16 overlay (display.overlay): the render worker draws the overlay',
//  'liveOverlay needs the 9:16 overlay: add "overlay-vertical" to renderers and set display.overlay']
const valid = GameManifestSchema.safeParse(contradiction).success; // false
```

### Overlays: `programKind`, `OverlayLook`, `OVERLAY_SETTINGS`

What a manifest is (`game` unless it says `kind: 'overlay'`), and the look the platform gives every
overlay: it adds these "Look" settings to every overlay's form (as it adds the pause between rounds
to a game's), keeps their keys for itself, and draws the overlay by them. An overlay's `create`
never receives them. `GameManifestSchema` refuses an overlay that offers website or app play,
accepts `web.action`, has the `teams` or `rounds` tag, or has no 9:16 overlay. The names:
`ProgramKindSchema`, `ProgramKind`, `programKind`, `OVERLAY_SETTINGS`, `OVERLAY_SETTING_KEYS`,
`OVERLAY_LOOK_GROUP`, `OVERLAY_THEMES`, `OverlayTheme`, `OVERLAY_POSITIONS`, `OverlayPosition`,
`OVERLAY_SIZES`, `OverlaySize`, `OVERLAY_SCALE`, `OverlayLook`, `DEFAULT_OVERLAY_LOOK`,
`overlayLookOf`.

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#overlay -->
```ts
/** `game`, or `overlay` (ADR-035): no teams, rounds or winner; drawn over the creator's camera. */
declare function programKind(manifest: { kind?: ProgramKind | undefined }): ProgramKind;
declare const ProgramKindSchema: z.ZodEnum<{ game: 'game'; overlay: 'overlay' }>;

/** The "Look" settings the platform adds to every overlay's form (their keys are reserved). */
declare const OVERLAY_SETTINGS: readonly Setting[];
declare const OVERLAY_SETTING_KEYS: readonly string[];
declare const OVERLAY_LOOK_GROUP: string;

type OverlayTheme = 'coral' | 'cobalt' | 'mint' | 'butter' | 'ink';
/** Inside TikTok's safe zones: under its header, in the middle, or just above the comments. */
type OverlayPosition = 'top' | 'middle' | 'bottom';
type OverlaySize = 'small' | 'medium' | 'large';
declare const OVERLAY_THEMES: readonly OverlayTheme[];
declare const OVERLAY_POSITIONS: readonly OverlayPosition[];
declare const OVERLAY_SIZES: readonly OverlaySize[];
/** small 0.8, medium 1, large 1.2. */
declare const OVERLAY_SCALE: Record<OverlaySize, number>;

/** How an overlay looks on the stream: what pages read from its settings. */
interface OverlayLook {
  theme: OverlayTheme;
  position: OverlayPosition;
  overlayAlign?: 'left' | 'right';
  size: OverlaySize;
  sounds: boolean;
}
declare const DEFAULT_OVERLAY_LOOK: OverlayLook;
/** The look from a match's settings; anything missing or unknown is the default. */
declare function overlayLookOf(values: Readonly<SettingValues> | null | undefined): OverlayLook;
```

### `SessionStatus`, `StatePatchOp`, `diffState`, `applyPatch`, `ServerMessage`

How clients follow a match.

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#state-sync -->
```ts
type SessionStatus = 'lobby' | 'running' | 'paused' | 'ended' | 'interrupted';

/** A JSON-Patch-style change; `path` is a JSON Pointer into the public state. */
type StatePatchOp =
  | { op: 'add'; path: string; value: unknown }
  | { op: 'replace'; path: string; value: unknown }
  | { op: 'remove'; path: string };

/** Operations that turn `prev` into `next` (both roots must be objects). */
declare function diffState(prev: unknown, next: unknown): StatePatchOp[];
/** Apply operations without mutating `doc`. Throws on a path whose parent is missing. */
declare function applyPatch<T>(doc: T, ops: readonly StatePatchOp[]): T;

/** Every message a client can receive (shapes and real examples: docs/events.md §7). */
type ServerMessageType =
  | 'session.snapshot'
  | 'session.status'
  | 'state.delta'
  | 'game.effect'
  | 'action.result'
  | 'scoreboard.updated'
  | 'connection.health'
  | 'leaderboard.updated'
  | 'session.camera'
  | 'session.audio'
  | 'session.gift'
  | 'session.settings'
  | 'actors.updated'
  | 'action.refused';
```

Game broadcasts receive `session.camera` on connect and resync. Its `camera` value follows `HostCameraSchema`. The `HostCamera` and `CameraRect` types and the pure `hostCameraRect`, `placeHostCamera` and `defaultHostCamera` helpers are available to native and builder SDK games. The event contracts package also exports `hostCameraFields` for the Studio form, `withHostCamera` to add it without overwriting game-owned fields, and `readHostCamera` to resolve validated settings. Form editors can look up a collision-safe key with `hostCameraFieldKey`, iterate `hostCameraProperties`, and merge `hostCameraLayoutValues` into a game’s existing settings on release. See [Host camera](scenes.md#host-camera) for source and composition details.

Game broadcasts receive `session.audio` after a snapshot. Its `BroadcastSettings` value is validated by `BroadcastSettingsSchema`. The `language` field uses `BroadcastLanguage` (`ro` or `en`). The `soundEffects` and `giftVoice` switches operate independently. `defaultBroadcast` selects Romanian with both channels on. Use `broadcastSettings` to fill missing preferences from a settings object and `broadcastFields` for their host form definitions. A `session.gift` receipt carries the gift name once even if the game emits several effects.

Two optional levels sit beside the switches: `effectsVolume` (the game's sounds) and `voiceVolume` (the spoken thank-yous), each 0..1 in `BroadcastSettings`. An absent level means 1, today's loudness, so settings saved before the levels existed sound the same. The platform adds them to every game's form as 0–100 % sliders (`broadcastLevelFields`, steps of 5 %, default 100 %), each right after its switch (`broadcastFormFields` is the whole ordered list); `broadcastSettings` reads those percentages, clamps them and returns shares, leaving a level out at 100 %. `broadcastLevel` (`broadcastLevel(settings, 'effects' | 'voice')`) gives the share to apply, and `broadcastLevelPercent` the same level as the form's 0–100 value. The platform's players apply the effects level to the game's sounds and the voice level to the thank-yous, under the page's own volume and mute.

Schemas: `SessionStatusSchema`, `StatePatchOpSchema`, `ServerMessageSchema` (and one per message,
below). `diffState` skips unchanged branches by reference, which is why reducers must copy on
write. A client replica, the way the website and overlay keep one:

<!-- snippet: tests/sdk-docs/examples/replica.ts#replica -->
```ts
import { applyPatch, type ServerMessage } from '@platform/event-contracts';

/**
 * What every client (website, overlay, Mobile LIVE) does with the stream: start from a snapshot,
 * apply each delta whose `previousVersion` is the version it holds, and ask for a fresh snapshot
 * on any gap. `@platform/realtime-client` does exactly this in the browser.
 */
export function createReplica() {
  let state: Record<string, unknown> | null = null;
  let version = -1;
  let needsResync = false;

  return {
    receive(message: ServerMessage) {
      if (message.type === 'session.snapshot') {
        state = message.state as Record<string, unknown>;
        version = message.version;
        needsResync = false;
      } else if (message.type === 'state.delta') {
        if (state === null || message.previousVersion !== version) {
          needsResync = true; // a missed delta: never guess, ask for a snapshot
          return;
        }
        state = applyPatch(state, message.changes);
        version = message.version;
      }
    },
    get state() {
      return state;
    },
    get version() {
      return version;
    },
    get needsResync() {
      return needsResync;
    },
  };
}
```

### Everything else in `@platform/event-contracts`

Exported for the platform's own apps. A game never needs them; they are listed so nothing public
is undocumented.

| Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | What they are                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IdSchema`, `IsoTimestampSchema`, `SchemaVersionSchema`, `JsonObjectSchema`                                                                                                                                                                                                                                                                                                                                                                                                             | Building blocks: an id of 1–128 characters, an ISO-8601 timestamp with offset, the literal `1`, a JSON object.                                                                                          |
| `SessionSnapshotMessageSchema`, `SessionStatusMessageSchema`, `StateDeltaMessageSchema`, `GameEffectMessageSchema`, `ActionResultMessageSchema`, `ScoreboardUpdatedMessageSchema`, `ConnectionHealthMessageSchema`, `ProviderHealthSchema`, `ProviderHealth`, `LeaderboardScopeSchema`, `LeaderboardScope`, `LeaderboardEntrySchema`, `LeaderboardEntry`, `LeaderboardUpdatedMessageSchema`, `SessionSettingsMessageSchema`, `ActorsUpdatedMessageSchema`, `ActionRefusedMessageSchema` | Each server → client message on its own ([events.md §7](../events.md#7-realtime-protocol)). The leaderboard entry is CyberWorld's ([P13](proposals.md#p13-effects-and-leaderboards-beyond-a-map-game)). |
| `ClientAckMessageSchema`, `ResyncRequestMessageSchema`, `ClientViewMessageSchema`, `ClientViewMessage`, `ClientMessageSchema`, `ClientMessage`                                                                                                                                                                                                                                                                                                                                          | Client → server messages: an acknowledgement and a request for a fresh snapshot.                                                                                                                        |
| `sanitizeText`, `isSafeDisplayName`, `NameFilter`, `BlocklistEntry`, `nameForms`, `parseEntry`, `parseBlocklist`, `DEFAULT_BLOCKLIST`, `neutralName`                                                                                                                                                                                                                                                                                                                                    | Name moderation: cleaning any short user text, checking a name, the word filter the gateway applies (`player-xxxx` for a blocked name), its list format.                                                |
| `CONNECTOR_API`, `TikTokUsernameSchema`, `AvatarPolicySchema`, `AvatarPolicy`, `ProviderAssignmentSchema`, `ProviderAssignment`, `ProviderAssignmentsSchema`, `ProviderAssignments`, `ProviderEventsBatchSchema`, `ProviderEventsBatch`, `ProviderEventsResultSchema`, `ProviderEventsResult`, `ProviderLinkStatusSchema`, `ProviderLinkStatus`, `ProviderStatusSchema`, `ProviderStatus`, `ProviderHealthReportSchema`, `ProviderHealthReport`                                         | The internal contract between the TikTok connector and the API.                                                                                                                                         |

---

### Hardware and language

`GameHardwareSchema` validates the optional hardware policy typed as `GameHardware`.
See [the 3D guide](3d.md) for GPU checks, render profiles and fallback behavior.

Use `withScreenLanguageSetting` to add `screenLanguageSetting` to a form.
`screenLanguageFieldKey` finds the actual field even when a game uses the default key.
`chosenScreenLanguage` returns the explicit language or null for the account default.

<!-- snippet: tests/sdk-docs/signatures/event-contracts.ts#screen-language -->
```ts
/**
 * "Language on screen": a choice the platform adds to every game's and overlay's form (key
 * `screenLanguage`, in a "Screen" group after the gift guide switch): `account` (the default, the
 * creator's account language), `en` or `ro`. The host sends the result as
 * `session.settings.language`.
 */
declare const screenLanguageSetting: ChoiceSetting;
/** A form with the setting added, after the gift guide switch whose key is given (else at the end). */
declare function withScreenLanguageSetting(
  fields: readonly Setting[],
  giftGuideKey?: string,
): Setting[];
/** The setting's key in this form, or undefined when the form has none. */
declare function screenLanguageFieldKey(fields: readonly Setting[]): string | undefined;
/** The language chosen with these values: `en` or `ro`, null for "Same as my account". */
declare function chosenScreenLanguage(
  values: Readonly<Record<string, unknown>>,
  fields?: readonly Setting[],
): 'en' | 'ro' | null;
```

## `@platform/game-runtime`

### `GameSession`

The authoritative match: one per LIVE, the only writer of its state. The server runs one per
session; your tests and simulations run the same class on a fake clock.

<!-- snippet: tests/sdk-docs/signatures/game-runtime.ts#game-session -->
```ts
declare class GameSession<TState> {
  constructor(options: SessionOptions<TState>);
  readonly sessionId: string;
  /** `lobby` -> `running` <-> `paused` -> `ended`; `interrupted` when it could not be restored. */
  get status(): SessionStatus;
  /** Increases exactly when the public state changes. */
  get version(): number;
  /** The full, private state. Server side only. */
  get state(): Readonly<TState>;
  /** What clients see: `game.publicState(state)`, or the state itself. */
  get publicState(): Readonly<Record<string, unknown>>;
  /** Engine time in ms: frozen while paused. */
  now(): number;
  /** Every message for clients, in order. Returns the unsubscribe function. */
  subscribe(listener: SessionListener): () => void;
  /** A full `session.snapshot` message for a client that connects now. */
  snapshot(): Extract<ServerMessage, { type: 'session.snapshot' }>;

  start(): Transition;
  pause(): Transition;
  resume(): Transition;
  end(): Transition;
  interrupt(): Transition;
  /** A fresh round: `createInitialState(roundSeed, previousState)`, sent as a snapshot. */
  nextRound(): Transition;

  /** Validate and apply one action (at most once per `actionId`). */
  submit(action: unknown): ActionResult;
  /** Run the game's `tick` at the current engine time, if the session is running. */
  tick(): void;

  toRecord(): SessionRecord<TState>;
  /** Same game and version: back `paused` (or `lobby`); anything else: `interrupted`. */
  static restore<TState>(
    record: SessionRecord<TState>,
    options: Omit<SessionOptions<TState>, 'sessionId' | 'seed'>,
  ): GameSession<TState>;
}
```

What each call does, in order:

| Call                      | Effect                                                                                                                                                                                                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new`                     | Round 1's seed is `deriveSeed(seed, 'round:1')`; `createInitialState(roundSeed)`. Status `lobby`, version 0.                                                                                                                                                                     |
| `start()`                 | `lobby` → `running` (`session.status`), then one `tick()`.                                                                                                                                                                                                                       |
| `submit(a)`               | Parse (`invalid_schema`), session id (`wrong_session`), status must be `running`, or `lobby` for a type in `lobbyActions` (`round_not_active`), already applied (`duplicate`), then validate and reduce. Accepted ids are remembered; a rejected action may be retried.          |
| `tick()`                  | While `running`: `game.tick` at the current engine time.                                                                                                                                                                                                                         |
| `pause()`                 | Engine time stops. `resume()` restarts it and ticks once.                                                                                                                                                                                                                        |
| `nextRound()`             | While running or paused: a new round seed, `createInitialState(roundSeed, previousState)`, version + 1, a full `session.snapshot` to listeners, then a tick if running.                                                                                                          |
| `end()`, `interrupt()`    | Terminal.                                                                                                                                                                                                                                                                        |
| `toRecord()`, `restore()` | Save and bring back. Same `gameId` and `version`: a running or paused match comes back `paused`, a lobby stays `lobby`, an ended one `ended`; engine time continues from the save. Another game or version: `interrupted`, with the saved state visible, never silently resumed. |

After every change, listeners get, in this order: `state.delta` (only if the **public** state
changed; the version goes up by one), `scoreboard.updated` (only if a score changed), then
`game.effect` (if there were effects; it carries the current version).

<!-- snippet: tests/sdk-docs/signatures/game-runtime.ts#session-options -->
```ts
interface SessionOptions<TState> {
  sessionId: string;
  game: Readonly<GameModule<TState>>;
  /** The session seed. Each round's seed is derived from it (`round:1`, `round:2`, …). */
  seed: number;
  /** Wall clock in epoch ms. Inject a fake one in tests and simulations. */
  clock: () => number;
  /** How many accepted action ids to remember for duplicate detection (default 50,000). */
  dedupeCapacity?: number;
  /** Synchronous lookup of private progress for an opted-in game and authenticated actor. */
  viewerProgress?: (actorId: string) => unknown;
  /** Add presentation data (actor profiles) to effects before they are broadcast. */
  decorateEffect?: (effect: GameEffect) => GameEffect;
}

type SessionListener = (message: ServerMessage) => void;

type Transition = { ok: true } | { ok: false; error: string };

/** Everything needed to bring a session back after a restart. Plain JSON. */
interface SessionRecord<TState> {
  sessionId: string;
  gameId: string;
  gameVersion: string;
  seed: number;
  rounds: number;
  status: SessionStatus;
  version: number;
  state: TState;
  /** Engine time at save, so the round clock resumes where it stopped. */
  engineNow: number;
}
```

`SessionListener`, `Transition`, `SessionRecord` and `SessionOptions` are exported as types.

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

---

## `@platform/event-gateway`

### `EventGateway`

The one door between providers and the session. In order: schema check (`invalid_schema`),
de-duplication on `provider:externalEventId` (or `eventId`) (`duplicate`), the actor's profile is
remembered (name through the word filter), blocked actors refused (`blocked`), a per-actor token
bucket for everything but gifts (`rate_limited`), then `game.mapEvent` and `session.submit` for
each action. The gateway works with normalized events from any provider.

By default, likes share `rateLimit` with chat and other non-gift inputs. To give each viewer
a separate allowance for likes, set `likeRateLimit` to a `RateLimit` with `capacity` and
`refillPerSec`. One like packet uses one token, even when it represents many taps.
See [how to test both budgets](testing.md#rapid-likes-and-chat).

<!-- snippet: tests/sdk-docs/signatures/event-gateway.ts#gateway -->
```ts
declare class EventGateway {
  constructor(options: GatewayOptions);
  /** validate -> de-duplicate -> blocked? -> rate-limit -> `mapEvent` -> `session.submit`. */
  ingest(raw: unknown): IngestOutcome;
  /** Whether this event would be a duplicate (its provider id already seen); does not mark it. */
  seen(event: Pick<LiveEvent, 'provider' | 'externalEventId' | 'eventId'>): boolean;
  /** The last profile seen for an actor (display name already filtered). */
  profileOf(actorId: string): ActorProfile | undefined;
  /** The `n` actors heard from most recently, newest first. */
  recentProfiles(n: number): ActorProfile[];
  /** Attach the known profile to an effect that names an actor: the session's `decorateEffect`. */
  readonly decorate: (effect: GameEffect) => GameEffect;
  stats(): GatewayStats;
}
```

<!-- snippet: tests/sdk-docs/signatures/event-gateway.ts#gateway-options -->
```ts
interface ActionSink {
  submit(action: unknown): ActionResult;
}

interface EventMapper {
  mapEvent?(event: LiveEvent): GameAction[];
}

interface RateLimit {
  /** Burst size: how many events an actor may send back to back. */
  capacity: number;
  /** Sustained rate, in events per second. */
  refillPerSec: number;
}

/** 5 back to back, then 1.5 per second, per actor. */
declare const DEFAULT_RATE_LIMIT: RateLimit;

interface GatewayOptions {
  /** Usually the `GameSession`. */
  session: ActionSink;
  /** Usually the game module. */
  game: EventMapper;
  clock: () => number;
  /** Per-actor limit for chat and clicks. Gifts are never rate-limited. */
  rateLimit?: RateLimit;
  /** Separate per-actor limit for like packets. Omit to share rateLimit with other events. */
  likeRateLimit?: RateLimit;
  /** Recent event ids remembered for de-duplication (default 100,000). */
  dedupeCapacity?: number;
  /** Player profiles remembered (default 50,000). */
  profileCapacity?: number;
  /** Word filter for display names (default: the shipped list). */
  names?: NameFilter;
  /** Actors whose events are refused (`blocked`), e.g. after a creator blocked them. */
  isBlocked?: (actorId: string) => boolean;
  /** Called after every `ingest`. For metrics: cheap, never throws. */
  onIngest?: (raw: unknown, outcome: IngestOutcome, startedAt: number) => void;
}

type GatewayRejection = 'invalid_schema' | 'duplicate' | 'rate_limited' | 'blocked';

type IngestOutcome =
  | { status: 'rejected'; reason: GatewayRejection; eventId?: string }
  /** Valid, but not a game command (ordinary chat, likes): `mapEvent` returned `[]`. */
  | { status: 'ignored'; eventId: string }
  | { status: 'processed'; eventId: string; results: ActionResult[] };

interface GatewayStats {
  received: number;
  processed: number;
  ignored: number;
  rejected: Record<GatewayRejection, number>;
  accepted: number;
  /** Actions the game refused, by reason (`cooldown`, `invalid_target`, …). */
  refused: Record<string, number>;
  /** Display names the word filter replaced. */
  renamed: number;
}
```

Types: `GatewayOptions`, `RateLimit`, `GatewayRejection`, `IngestOutcome`, `GatewayStats`.
`ActionSink` and `EventMapper` are the two narrow interfaces it needs, so a test can stand in for
either. `DEFAULT_RATE_LIMIT` is `{ capacity: 5, refillPerSec: 1.5 }`.

<!-- snippet: tests/sdk-docs/examples/gateway.ts#gateway -->
```ts
import { createTugOfWar, type TugOfWarState } from '@games/starter';
import type { GameEffect, LiveEvent } from '@platform/event-contracts';
import { EventGateway } from '@platform/event-gateway';
import { GameSession } from '@platform/game-runtime';

let now = Date.UTC(2026, 10, 17, 18, 0, 0);
const clock = () => now;
const game = createTugOfWar();

// The gateway keeps display profiles and puts them on effects; the session is created first,
// so it reaches the gateway through a variable.
let gateway: EventGateway | undefined;
const session = new GameSession<TugOfWarState>({
  sessionId: 's1',
  game,
  seed: 1,
  clock,
  decorateEffect: (effect) => gateway?.decorate(effect) ?? effect,
});
gateway = new EventGateway({ session, game, clock });
const effects: GameEffect[] = [];
session.subscribe((m) => {
  if (m.type === 'game.effect') effects.push(...m.effects);
});
session.start();

const comment = (eventId: string, text: string): LiveEvent => ({
  schemaVersion: 1,
  eventId,
  externalEventId: `tt-${eventId}`,
  sessionId: 's1',
  provider: 'simulator',
  type: 'comment',
  actorId: 'simulator:ana',
  actor: { actorId: 'simulator:ana', provider: 'simulator', displayName: 'Ana' },
  receivedAt: new Date(now).toISOString(),
  payload: { text },
});

const joined = gateway.ingest(comment('1', 'red'));
// { status: 'processed', eventId: '1', results: [{ status: 'accepted', ... }] }
const chatter = gateway.ingest(comment('2', 'gg'));
// { status: 'ignored', eventId: '2' }: mapEvent returned []
const replayed = gateway.ingest({ ...comment('3', 'red'), externalEventId: 'tt-1' });
// { status: 'rejected', reason: 'duplicate', eventId: '3' }: same provider id as event 1
now += 1_000;
const pulled = gateway.ingest(comment('4', 'pull!'));
// processed; effects now ends with the pull, carrying actor: { displayName: 'Ana', ... }
```

---

## `@platform/simulator`

### `Audience`

A deterministic live audience. It produces `LiveEvent`s exactly as a provider adapter would:
comments (your script), likes, ordinary chatter, and gifts, with cheap repeated gifts sent as a
streak whose last update is the only final one. Viewers have generated avatars and names, a random
team, and a weight (a few talk a lot, most rarely).

<!-- snippet: tests/sdk-docs/signatures/simulator.ts#audience -->
```ts
declare class Audience {
  constructor(options: AudienceOptions);
  readonly viewers: SimViewer[];
  /** Events arriving in [fromMs, toMs), in time order. Fractional rates carry over. */
  between(fromMs: number, toMs: number): LiveEvent[];
  /** `count` events all at `atMs`: a sudden spike. */
  burst(count: number, atMs: number): LiveEvent[];
  /** One gift (a streak of updates for cheap repeated gifts), from `viewer` or a random gifter. */
  gift(atMs: number, coins?: number, repeat?: number, viewer?: SimViewer): LiveEvent[];
}

/** Re-deliver a share of events a little later, as a reconnecting provider would. */
declare function withDuplicates(
  events: readonly LiveEvent[],
  rate: number,
  seed: number,
): LiveEvent[];
/** Swap neighbours within a small window, as network jitter would. */
declare function withReordering(
  events: readonly LiveEvent[],
  window: number,
  seed: number,
): LiveEvent[];
```

<!-- snippet: tests/sdk-docs/signatures/simulator.ts#audience-options -->
```ts
interface AudienceOptions {
  /** Same seed and same calls: the same events, bit for bit. */
  seed: number;
  sessionId: string;
  viewers: number;
  /** What viewers type. */
  script: AudienceScript;
  /** Average events per second across the whole audience. */
  eventsPerSecond: number;
  /** Default `simulator`. */
  provider?: EventProvider;
  /** Share of a gifting viewer's events that are gifts (default 0.04). */
  giftShare?: number;
  /** Share of all events that are likes (default 0.1). */
  likeShare?: number;
  /** Share of all events that are new follows, once per viewer (default 0). */
  followShare?: number;
  /** Share of all events that are ordinary chat, not commands (default 0.08). */
  chatterShare?: number;
  /** Default `DEFAULT_GIFTS`. */
  gifts?: readonly GiftSpec[];
}

interface AudienceScript {
  /** What a viewer types first. `null`: skip joining and just play. */
  join(rng: Rng, viewer: SimViewer): string | null;
  /** What a viewer types to play. */
  act(rng: Rng, viewer: SimViewer): string;
}

interface SimViewer {
  index: number;
  profile: ActorProfile;
  /** Assigned at random; your script decides whether the viewer says it. */
  team: TeamId;
  /** Relative activity: a few viewers do most of the talking, like a real chat. */
  weight: number;
  /** About one viewer in five sends gifts. */
  gifter: boolean;
  joined: boolean;
  /** Followed already (follows come once per viewer). */
  followed?: boolean;
}

interface GiftSpec {
  id: string;
  name: string;
  coins: number;
  /** Relative frequency. */
  weight: number;
}

/** Invented gifts (not real TikTok names or values): 1, 5, 30, 100, 1,000 and 15,000 coins. */
declare const DEFAULT_GIFTS: readonly GiftSpec[];
```

Types: `AudienceOptions`, `AudienceScript`, `SimViewer`, `GiftSpec`. `withDuplicates` and
`withReordering` add the mess of real providers to any list of events: re-deliveries with the same
provider id, and neighbours swapped. `gift(atMs, coins)` uses the gift whose value is exactly `coins`; any other value picks a random
gift. It does not produce `web.action`, `follow` or `share` events yet
([P2](proposals.md#p2-website-players-in-the-simulator)); build those by hand in a test.

<!-- snippet: tests/sdk-docs/examples/audience.ts#audience -->
```ts
import { Audience, type AudienceScript, withDuplicates, withReordering } from '@platform/simulator';

// Your script says what viewers type; the Audience decides who speaks, when, and adds likes,
// gifts (with streaks) and ordinary chatter on its own.
const script: AudienceScript = {
  join: (rng, viewer) => (rng.next() < 0.2 ? null : viewer.team.toUpperCase()),
  act: (rng) => rng.pick(['pull', 'PULL!', 'heave']),
};
const audience = new Audience({
  seed: 7,
  sessionId: 's1',
  viewers: 200,
  script,
  eventsPerSecond: 20,
});

const start = Date.UTC(2026, 10, 17, 18, 0, 0);
const firstSecond = audience.between(start, start + 1_000); // about 20 events, in time order
const spike = audience.burst(300, start + 1_000); // 300 events at once
const streak = audience.gift(start + 2_000, 1, 5); // a 1-coin gift sent 5 times: 5 updates,
//                                                     only the last has streakEnd: true
const big = audience.gift(start + 3_000, 15_000); // one 15,000-coin gift: a single event

// Chaos, as real providers deliver: 5% sent twice, neighbours swapped within 3 places.
const noisy = withReordering(withDuplicates(firstSecond, 0.05, 1), 3, 2);
```

## 3D frame timing

Import `Stage3D` from `@platform/arcade-kit/three`. See [frame timing](3d.md#frame-timing)
for a working animation.

| API                     | Meaning                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `Stage3DOptions.maxFps` | Optional limit on the sustained draw rate. The render profile still sets the upper bound.                                 |
| `stage.onFrame(fn)`     | Runs before drawing with the visual step and accumulated animation time in milliseconds. Returns an unsubscribe function. |
| `stage.stats().fps`     | Frames drawn in the past second.                                                                                          |
| `stage.stats().target`  | Current adaptive target. A display slightly faster than a reduced target can draw at its refresh rate.                    |
| `stage.stats().maxFps`  | Ceiling after applying the profile and optional limit.                                                                    |

## Camera and materials

Import the binding functions and `LocalHostFrame` from `@platform/arcade-kit/three`.
See [local camera frames](3d.md#local-camera-frames) for a typed example.

| API                                       | Contract                                                                                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provideLocalHost(surface, gameId, read)` | Associates a read callback with one HTML element. Returns a removal function that leaves any later replacement intact.                                           |
| `localHostFrame(canvas, gameId)`          | Borrows the nearest matching frame. A nearer binding for another game blocks access. Missing, empty, future or at least 250 ms old frames return `null`.         |
| `LocalHostFrame`                          | Required fields are the premasked `canvas`, capture time `at`, `trackingMs`, `light` and `points`. Head, bounds, tracking status, camera and depth are optional. |
| `PackMapSchema`                           | The root kit export validates `file`, `w`, `h`, `usage` and `rights`. The loader treats color maps as sRGB and data maps as numeric input.                       |
| `Look3D.focus`                            | Optional focal distance, half-width of the sharp band in world units and a blur radius limited to 0–12 pixels at 1080 pixels wide. Use `null` to disable.        |
| `Arcade3DModule.ownParts.lobby`           | Optional replacement for the shared lobby title and instructions on non-player surfaces once state is available. The host must support this option.              |
| `Arcade3DModule.ownParts.commands`        | Optional flag for modules drawing their own chat words. Other host controls retain their existing defaults.                                                      |

Use normalized coordinates with the origin at the lower left. Positive z points
toward the camera in units of frame height. Head angles use radians. If present,
the depth buffer runs top to bottom in RGBA order. R encodes 128 + 635 × z,
G is coverage, B is the hand channel and A is the occluder channel. Tracking
time excludes presentation and display latency.

## Optional competition formats

Games that implement both individual and team competition can add a shared choice to their settings spec. The creator form and practice preview render it alongside the other game settings. Games with fixed rules can omit it.

Pass a `CompetitionOptions` object with the settings group and a short description of each ruleset to `competitionSetting`. Include its result in `settings.fields`. In the game's factory, `competitionFormatOf` reads the saved `CompetitionFormat`.

The field has key `mode`, role `competition`, and saved values `solo` and `teams`. Its default is `solo`. For a team default, pass `default: 'teams'` and use the same fallback in `competitionFormatOf(values, 'teams')` when reading older settings. Implement joining, scoring and winner selection in the game for each format.

For a scene with a `solo` base, declare an optional `teamPlay` object containing a team `header`, `howToPlay` and optionally `roundWon`. The host, practice page and replay select the presentation from the match settings. The Crowd Rally scene is a complete example.
