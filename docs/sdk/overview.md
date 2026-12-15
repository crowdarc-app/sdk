# What a CrowdArc game is

A CrowdArc game is a TypeScript module, a `GameModule`, that CrowdArc runs on its servers. A
creator starts a match on their LIVE; everyone watching plays that one match together: by typing in
chat, by sending gifts, by tapping on the website or in the Mobile LIVE app. The platform turns
every one of those into the same kind of input, applies it through your rules, and streams the
result to every screen at once.

You write the rules. The platform brings the crowd, the connections, the de-duplication, the rate
limits, the moderation, the clocks and the screens.

**Contents:** [The pieces](#the-pieces) ·
[One match for everyone](#server-authoritative-one-match-for-everyone) ·
[Inputs](#inputs-chat-gifts-and-the-website-are-the-same-kind-of-input) ·
[The contract](#the-contract-a-whole-game-on-one-page) · [Determinism](#determinism) ·
[State, public state, effects](#state-public-state-and-effects) · [Rounds](#rounds) ·
[The manifest](#the-manifest-and-capabilities) · [Screens](#the-screens-website-overlay-mobile-live) ·
[The simulator](#the-simulator) · [Today and later](#what-exists-today-and-what-comes-later)

## The pieces

```text
TikTok LIVE chat and gifts ─┐
website and Mobile LIVE     ├─► LiveEvent ──► event gateway ──► your mapEvent ──► GameAction
the simulator (tests)      ─┘                 validate, de-duplicate,
                                              refuse blocked players,
                                              rate-limit, filter names
                                                        │
                                                        ▼
                                  GameSession: one per match, the only writer
                                  your validateAction → reduceAction, and tick
                                                        │
                    session.snapshot · state.delta · game.effect · scoreboard.updated
                                                        ▼
                    website · 9:16 stream overlay · Mobile LIVE · creator dashboard
```

| Piece                                    | Who writes it  | What it does                                                                                                  |
| ---------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------- |
| `LiveEvent`                              | the platform   | What happened: a comment, a gift, a like, a website tap. It has **no authority**: it can only become actions. |
| `EventGateway`                           | the platform   | The one door. Drops malformed and repeated events, blocked players and spam, then calls your `mapEvent`.      |
| `mapEvent`                               | **you**        | Reads an event and returns the actions it means (`[]` for ordinary chat).                                     |
| `GameAction`                             | **you**        | A command for your game: who (`actorId`), what (`type`), and your parameters.                                 |
| `GameSession`                            | the platform   | The authoritative match. Applies actions one at a time, runs time, computes deltas, keeps versions.           |
| `validateAction`, `reduceAction`, `tick` | **you**        | Your rules. Pure functions of the state, the action, the engine time and a seeded random generator.           |
| renderers                                | CrowdArc today | Draw the public state and play the effects (see [the screens](#the-screens-website-overlay-mobile-live)).     |

## Server-authoritative: one match for everyone

There is exactly one match per LIVE, and it lives on the server. Phones, browsers and the
stream overlay never decide anything: they receive the state and show it. They cannot even send an
action over the socket; a website player's tap goes through the same gateway as a chat message.
So everyone sees the same thing at the same moment, a hacked client changes nothing, and a viewer
who joins late gets the whole state in one snapshot.

One `GameSession` is the only writer of a match's state. Actions, ticks and lifecycle
calls happen one after another, in order; your code never runs twice at once for the same match.

## Inputs: chat, gifts and the website are the same kind of input

Every input arrives as a `LiveEvent` with a `type`:

| `type`       | From                     | `payload`                                                 | Typical meaning                    |
| ------------ | ------------------------ | --------------------------------------------------------- | ---------------------------------- |
| `comment`    | chat                     | `{ text }`                                                | A command such as `pull` or `RED`. |
| `gift`       | chat                     | `{ giftId, giftName, coinValue, repeatCount, streakEnd }` | A stronger move, bounded by you.   |
| `web.action` | website, Mobile LIVE app | your own JSON, e.g. `{ action: 'pull' }`                  | The same moves, by tapping.        |
| `like`       | chat                     | `{ count }`                                               | Usually ignored.                   |
| `follow`     | chat                     | `{}`                                                      | Usually ignored.                   |
| `share`      | chat                     | `{}`                                                      | Usually ignored.                   |

Your `mapEvent` turns each of them into the **same** action types. In the starter game, a chat
`pull`, a website `{ action: 'pull' }` and a gift all become `tug-of-war.pull` or
`tug-of-war.gift_pull`, checked by the same rules. That is what makes one match out of a chat, a
website and a phone: there is only one way to play, with several ways to say it.

Before your game sees anything, the gateway has already:

- dropped events that do not match the schema;
- dropped repeated deliveries (same provider id), which providers send when they reconnect;
- refused players the creator blocked;
- rate-limited each viewer to 5 events back to back, then 1.5 per second (gifts are never
  rate-limited: your rules bound them);
- replaced display names the word filter blocks with a neutral `player-xxxx`.

And the session applies each `actionId` at most once, so a retried action never counts twice.

## The contract: a whole game on one page

This is a complete game: "A or B?", one vote per viewer per round, from chat or the website. It
compiles and its test plays it.

<!-- snippet: tests/sdk-docs/examples/crowd-vote.ts#crowd-vote -->
```ts
import type { GameAction, GameManifest, LiveEvent } from '@platform/event-contracts';
import { defineGame, type GameModule } from '@platform/game-sdk';

/** "A or B?": every viewer votes once a round, by typing A or B or by tapping on the website. */
type Choice = 'a' | 'b';

type VoteState = {
  round: { index: number; phase: 'waiting' | 'active' | 'ended'; endsAt: number | null };
  votes: Record<Choice, number>;
  /** Who already voted this round. Private: see `publicState`. */
  voters: Record<string, Choice>;
};

const ROUND_MS = 30_000;

const manifest: GameManifest = {
  schemaVersion: 1,
  gameId: 'crowd-vote',
  name: 'Crowd Vote',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'example', displayName: 'Example Studio' },
  renderers: ['web'],
  supportedInputTypes: ['comment', 'web.action'],
  capabilities: ['rounds'],
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};

const readChoice = (value: unknown): Choice | null => {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text === 'a' || text === 'b' ? text : null;
};

const crowdVote: GameModule<VoteState> = {
  manifest,

  createInitialState: (_seed, previous) => ({
    round: { index: (previous?.round.index ?? 0) + 1, phase: 'waiting', endsAt: null },
    votes: { a: 0, b: 0 },
    voters: {},
  }),

  mapEvent(event: LiveEvent): GameAction[] {
    const choice =
      event.type === 'comment'
        ? readChoice(event.payload.text)
        : event.type === 'web.action'
          ? readChoice(event.payload.vote)
          : null;
    if (!choice || !event.actorId) return [];
    return [
      {
        schemaVersion: 1,
        actionId: `${event.provider}:${event.externalEventId ?? event.eventId}`,
        sessionId: event.sessionId,
        actorId: event.actorId,
        type: 'crowd-vote.vote',
        params: { choice },
      },
    ];
  },

  validateAction(ctx, action) {
    if (action.type !== 'crowd-vote.vote') return { ok: false, reason: 'unknown_action' };
    if (ctx.state.round.phase !== 'active') return { ok: false, reason: 'round_not_active' };
    if (!readChoice(action.params?.choice)) return { ok: false, reason: 'invalid_schema' };
    if (ctx.state.voters[action.actorId]) {
      return { ok: false, reason: 'game_rejected', message: 'one vote per round' };
    }
    return { ok: true };
  },

  reduceAction(ctx, action) {
    const choice = readChoice(action.params?.choice) ?? 'a'; // validated above
    const s = ctx.state;
    return {
      state: {
        ...s,
        votes: { ...s.votes, [choice]: s.votes[choice] + 1 },
        voters: { ...s.voters, [action.actorId]: choice },
      },
      effects: [{ type: 'crowd-vote.voted', actorId: action.actorId, payload: { choice } }],
    };
  },

  tick(ctx) {
    const s = ctx.state;
    if (s.round.phase === 'waiting') {
      return {
        state: { ...s, round: { ...s.round, phase: 'active', endsAt: ctx.now + ROUND_MS } },
      };
    }
    if (s.round.phase === 'active' && s.round.endsAt !== null && ctx.now >= s.round.endsAt) {
      return { state: { ...s, round: { ...s.round, phase: 'ended' } } };
    }
    return { state: s };
  },

  score: (s) => ({ a: s.votes.a, b: s.votes.b }),

  // Clients see the totals, never who voted for what.
  publicState: (s) => ({ round: s.round, votes: s.votes }),
};

export const crowdVoteGame = defineGame(crowdVote);
```

| Member               | Called                                  | Must                                                                               |
| -------------------- | --------------------------------------- | ---------------------------------------------------------------------------------- |
| `manifest`           | once, by `defineGame`                   | Be valid and honest ([the manifest](#the-manifest-and-capabilities)).              |
| `createInitialState` | at the start of every round             | Return plain JSON. `previous` is the last round's state.                           |
| `mapEvent`           | for every event that passed the gateway | Be pure and stateless; return `[]` to ignore the event.                            |
| `validateAction`     | for every action, before `reduceAction` | Refuse with a `RejectReason` (and a short message a player can read); never throw. |
| `reduceAction`       | only after `validateAction` said `ok`   | Return a new state (copy on write) and optional effects; never mutate `ctx.state`. |
| `tick`               | about every 250 ms while the match runs | Start and end rounds, expire timers. Return the same object when nothing changed.  |
| `score`              | after every change to the public state  | Return numbers by key, usually by team.                                            |
| `publicState`        | after every change                      | Return what clients may see. Leave out per-player bookkeeping.                     |

`defineGame` checks the manifest and the module once and freezes it; an invalid manifest fails
there, with the field and the reason, not in the middle of a LIVE.

## Determinism

The same actions on the same state at the same engine time with the same seed give the same
result, on any machine, every time. That is what lets the server restore a match after a restart,
lets a test replay a whole LIVE from a seed, and lets a review check that a game is fair.

If the game uses [viewer progress](api-reference.md#viewer-progress), the saved value supplied
for each action is part of the input. Use the same values when replaying a match.

So inside a game module:

- **Time** is `ctx.now`, the session's engine clock in epoch ms. It stands still while the match is
  paused, so a pause never eats into a round. Never read `Date.now()` or `new Date()`.
- **Chance** is `ctx.rng`, seeded per action from the round seed and the `actionId` (per tick from
  the tick time). Never call `Math.random()`. The same action rolls the same number however many
  other actions ran before it.
- **Nothing else**: no network, no files, no timers, no globals you change.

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

## State, public state and effects

| Name         | What it is                                                                                                       | Who sees it        |
| ------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------ |
| state        | Your authoritative state: plain JSON (no classes, `Map`, `Date` or `undefined`), every timestamp on engine time. | the server only    |
| public state | `publicState(state)`: the part clients may see. Deltas are computed on it.                                       | every client       |
| effects      | Transient things to show: an animation, a sound, a toast. Not state: losing one changes nothing.                 | every client, once |
| score        | `score(state)`: numbers by key, for the scoreboard.                                                              | every client       |

The session sends a client one `session.snapshot` when it connects, then a `state.delta` (JSON
Patch operations) each time the public state changes. The version goes up exactly when the public
state changes, and every delta names the version it follows, so a client that missed one notices
and asks for a fresh snapshot. Keep private bookkeeping (cooldowns, per-player timers, budgets)
out of the public state: it never leaves the server and never costs bandwidth.

Return new objects for what changed and keep the old references for what did not: the diff skips
unchanged branches by reference, so a delta costs what changed, not the size of the state.

## Rounds

A match (`GameSession`) has a status: `lobby` → `running` ⇄ `paused` → `ended`, or `interrupted`
when the server could not restore it. Inside a running match, rounds are yours: the starter and
CyberWorld keep `round: { index, phase: 'waiting' | 'active' | 'ended', … }` in their state, open
the round on the first `tick`, refuse moves outside `active` with `round_not_active`, and end it in
`tick` (time) or `reduceAction` (a win). Before the creator starts the match, the runtime accepts
only the action types your module lists in `lobbyActions` (CyberWorld lists its join, so viewers
who arrive early can pick a side); your rules still decide whether each one is valid then. The host starts the next round with `nextRound()`, which
calls your `createInitialState(roundSeed, previousState)`.

Today the host recognises the end of a round by `publicState.round.phase === 'ended'`, which is
CyberWorld's shape; the starter uses the same shape on purpose. Making that an explicit contract is
[proposal P4](proposals.md#p4-a-standard-round-contract).

## The manifest and capabilities

The manifest says what your game is and what it can do, never which devices it runs on:
which renderers it has (`web`, `overlay-vertical`), which inputs it accepts and which it cannot do
without, whether it supports portrait and landscape, the 9:16 overlay, a mobile WebView and cloud
rendering, and which modes it offers. The platform computes from it, and never from anything you
write by hand, where the game can run:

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

A manifest that contradicts itself does not validate, so a catalog can never show "Cloud ✓" for a
game without an overlay. A manifest is still a claim: review checks that the game does what it says.

## The screens: website, overlay, Mobile LIVE

Every screen holds a replica of the public state (snapshot, then deltas), plays the effects, and
shows the scoreboard. The platform adds two things a screen must respect:

- **Profiles.** Effects that name an `actorId` reach clients with that player's `actor` profile
  (a sanitised name and a generated avatar) filled in by the gateway. When a creator hides a
  player, clients get the anonymous stand-in instead (`actors.updated`). That only works because
  names are never in the game state.
- **Calm mode.** `session.settings { calm: true }` asks every screen to cut the big effects (no
  screen shake, no gift banners, fewer numbers, sound down). The game itself plays on unchanged.

A game does not ship screens. It describes how it looks in a **scene**, one JSON file the platform
draws on all three (widgets bound to the public state, the how-to-play card, the gift guide, the
feed, moments), in the parts of the screen TikTok leaves visible and with calm mode handled: see
[scenes.md](scenes.md). CyberWorld is the exception, with its own hand-built screens; a code
renderer for studios is [proposal P6](proposals.md#p6-a-renderer-contract).

## The simulator

`@platform/simulator`'s `Audience` is a deterministic crowd: you say what viewers type, it decides
who speaks and when, a few loud viewers and many quiet ones, with likes, ordinary chatter, and gifts
that arrive as streaks the way TikTok sends them. `withDuplicates` and `withReordering` add the
mess real providers deliver. Wire it to the real `EventGateway` and `GameSession` on a fake clock
and you play a complete LIVE in milliseconds, the same every time for a seed. See
[testing.md](testing.md).

## What exists today and what comes later

| Today                                                                        | Not yet                                                                                            |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The game contract, `defineGame`, the seeded `Rng`, `applyAction`             | Published packages; one `@crowdarc/sdk` import ([P14](proposals.md#p14-one-published-package))     |
| The authoritative session, the gateway, the simulator, full headless matches | A ready-made match runner in the simulator ([P1](proposals.md#p1-a-match-runner-in-the-simulator)) |
| The manifest, computed compatibility, the public catalog endpoint            | Registering a game without a platform release (generated games: plan part E)                       |
| Moderation (hide, block, word filter) and calm mode on the platform side     | A code renderer for reviewed studio games ([P6](proposals.md#p6-a-renderer-contract))              |
| Scenes: how a game looks, drawn by the platform; "Try it" replays            |                                                                                                    |
| The starter game and these docs                                              | Submitting a game for review, the catalog for creators, how studios earn                           |
