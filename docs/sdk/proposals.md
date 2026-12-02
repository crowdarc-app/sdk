# Proposed API changes

Writing these docs and the starter game against the SDK as it is turned up the places below where
a game author has to work around something, or where the platform cannot yet do what the SDK
promises. **Only the proposals marked Done exist**: P3, P4 and P12 (and P5 in part) landed with the
game registry and settings, P15 with gift
rules, and their real signatures are in the
[API reference](api-reference.md). Every other sketch is a declaration in
`tests/sdk-docs/signatures/proposals.ts`, compiled against today's types so it at least fits the
API it extends; none of it is implemented, and none of it changes the public API until someone
decides to.

Ordered by what blocks a second game from going live first, then by how much each saves every
game author.

| #                                                      | Change                                                | Kind                           | Breaking?                         |
| ------------------------------------------------------ | ----------------------------------------------------- | ------------------------------ | --------------------------------- |
| [P3](#p3-the-host-runs-only-cyberworld)                | **Done.** Host any registered game                    | platform (`apps/api`)          | no                                |
| [P5](#p5-website-actions-are-cyberworld-shaped)        | **Done in part.** Any game's website actions          | platform (`apps/api`)          | no                                |
| [P6](#p6-a-renderer-contract)                          | **Done as data** (scenes); code renderers later       | new package                    | no                                |
| [P4](#p4-a-standard-round-contract)                    | **Done.** A standard way to say a round has ended     | `game-sdk`, optional member    | no                                |
| [P1](#p1-a-match-runner-in-the-simulator)              | `runMatch` in the simulator                           | `simulator`, addition          | no                                |
| [P2](#p2-website-players-in-the-simulator)             | Simulated website players                             | `simulator`, addition          | no                                |
| [P11](#p11-check-what-a-game-emits)                    | Validate effects and public state in tests            | `game-runtime`, option         | no                                |
| [P8](#p8-actionidfor-in-the-sdk)                       | `actionIdFor` in the SDK                              | `game-sdk`, addition           | no                                |
| [P7](#p7-a-typed-public-state)                         | A typed public state                                  | `game-sdk`, type parameter     | no (defaulted)                    |
| [P10](#p10-keep-profiles-out-of-mapevent)              | Keep profiles out of `mapEvent`                       | `game-sdk` + gateway           | only for a game reading `actor`   |
| [P12](#p12-game-settings-a-creator-can-change)         | **Done.** Game settings a creator can change          | `game-sdk` + catalog           | no                                |
| [P15](#p15-gift-rules-a-creator-can-choose)            | **Done.** Which gift does what, chosen by the creator | `event-contracts` + `game-sdk` | no (a sixth settings kind)        |
| [P9](#p9-teams-beyond-red-and-blue)                    | Teams beyond red and blue                             | `event-contracts`              | yes (TypeScript), wire compatible |
| [P13](#p13-effects-and-leaderboards-beyond-a-map-game) | Effects and leaderboards beyond a map game            | `event-contracts`              | yes (leaderboard wire format)     |
| [P14](#p14-one-published-package)                      | One published package, `sdkVersion` checked           | packaging                      | no                                |

## P1. A match runner in the simulator

**Today.** `@platform/simulator` produces events, nothing more. Every game copies the same
hundred lines to play a match: a fake clock, a `GameSession` whose `decorateEffect` reaches a
gateway created after it, the 250 ms tick loop, feeding events at their own time, a client replica,
message validation (`games/starter/sim/run-match.ts`, `games/cyberworld/sim/run-round.ts`).
The /developers/ page promises "play your game with simulated chat, gifts and website players"; it
should be one call.

**Proposal.** `runMatch` in `@platform/simulator`, returning the final state, the replica and what
went wrong:

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p1-run-match -->
```ts
/** In @platform/simulator: one headless match, the loop every game writes today. */
interface MatchOptions<TState> {
  game: Readonly<GameModule<TState>>;
  seed: number;
  audience: Omit<AudienceOptions, 'seed' | 'sessionId'>;
  /** Engine tick (default 250 ms, the server's). */
  tickMs?: number;
  duplicates?: number;
  reorderWindow?: number;
  /** Stop when this holds (default: the round contract of P4 says `ended`), or at `maxMs`. */
  until?: (state: Readonly<TState>) => boolean;
  maxMs: number;
  onMessage?: SessionListener;
}

interface MatchReport<TState> {
  state: TState;
  publicState: Record<string, unknown>;
  /** The client copy rebuilt from the snapshot and every delta. */
  replica: Record<string, unknown>;
  deltaGaps: number;
  /** Messages that fail `ServerMessageSchema` (a client would drop them). */
  invalidMessages: string[];
  messages: Record<string, number>;
  gateway: GatewayStats;
  events: number;
  durationMs: number;
}

declare function runMatch<TState>(options: MatchOptions<TState>): MatchReport<TState>;
```

Additive. The starter's `runMatch` would shrink to a call.

## P2. Website players in the simulator

**Today.** `Audience` emits `comment`, `like` and `gift` only. Website and app players
(`web.action`, provider `web`), follows and shares must be written by hand, so a game's website
path is rarely tested at crowd scale.

**Proposal.** An optional `web` in the script and a share of viewers who play on the website:

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p2-web-players -->
```ts
/** In @platform/simulator: viewers who play on the website (provider `web`, `web.action`). */
interface AudienceScriptWithWeb {
  join(rng: Rng, viewer: SimViewer): string | null;
  act(rng: Rng, viewer: SimViewer): string;
  /** The `web.action` payload a website player sends, or `null` to skip this turn. */
  web?(rng: Rng, viewer: SimViewer): Record<string, unknown> | null;
}

interface AudienceOptionsWithWeb extends Omit<AudienceOptions, 'script'> {
  script: AudienceScriptWithWeb;
  /** Share of viewers who play on the website instead of in chat (default 0). */
  webShare?: number;
}
```

Additive: a script without `web` behaves as today.

## P3. The host runs only CyberWorld

**Done**. The server keeps a registry of the
games it hosts (`apps/api/src/games/registry.ts`). Each game has a `HostedGame` entry in its own
package (`games/<name>/src/hosted.ts`): the manifest, `create(values)` (P12), `round(publicState)`
(P4), its simulated viewers' script, its leaderboards, what a website player may know and send, its
part of the match summary, and which renderer draws it. Sessions are created and restored by
`gameId`; a record saved before the registry is CyberWorld with its round length. The public
catalog lists the playable games with their settings form.

**Was.** `apps/api/src/host.ts` built every session with `createCyberWorld`, simulated its audience
with `cyberWorldScript`, read `CyberWorldPublicState` for rounds and the dashboard, and fed
CyberWorld's effects to a CyberWorld leaderboard.

## P4. A standard round contract

**Done.** `GameModule.round?(state): RoundInfo` and the `RoundInfo` type in `@platform/game-sdk`
([reference](api-reference.md#roundinfo)): `index`, `phase` (`waiting`, `active`, `ended`),
`winner` and `endsAt`. The host starts the next round when it says `ended` and the pause between
rounds has passed; the log and the match summary follow it too. The starter and CyberWorld
implement it. A game without it is one endless round.

**Was.** The host decided a round had ended by reading `publicState.round.phase === 'ended'`
(CyberWorld's shape); nothing in the SDK said a game must have that shape.

## P5. Website actions are CyberWorld-shaped

**Done in part.** `POST /api/v1/sessions/:id/actions` now validates the body with the game's own
`webActions` schema (its `HostedGame` entry), so the starter's `{ action: 'pull' }` is accepted in a
Tug of War match and refused (400) in a CyberWorld one. Still to do: declare the website actions in
the manifest, so the website can draw the buttons for any game.

**Was.** The route validated the body as `{ action: 'join' | 'attack' | 'defend' | 'shield',
targetId? }` (CyberWorld's buttons) before the gateway saw it.

## P6. A renderer contract

**Done as data, for every game the platform draws.** A game describes how it looks in a scene, one
JSON file bound to its public state, and the platform's scene kit draws it on the overlay, the
website and Mobile LIVE ([scenes.md](scenes.md)). That
covers generated games, which must never run code in a browser. The code contract below stays a
sketch, for reviewed studio games that need more than a scene can say.

**Today.** The website, the 9:16 overlay and Mobile LIVE are CyberWorld's own React and PixiJS
code in `apps/web`. A manifest's `clientBundle` is a path nothing loads. A studio cannot ship how
its game looks, and calm mode, hidden players and the engine clock are handled inside CyberWorld's
components.

**Proposal.** A `@platform/game-client` package: the platform keeps the connection (it already has
`@platform/realtime-client`), the replica, the profiles and the settings; the game provides a
renderer:

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p6-renderer -->
```ts
/** A new @platform/game-client: how the website, overlay and Mobile LIVE load a game's view. */
interface RendererContext {
  /** Which surface: the website page, the 9:16 overlay, or the phone. */
  surface: 'website' | 'overlay' | 'mobile';
  /** The public state, kept in sync by the platform (snapshot + deltas + resync). */
  state(): Readonly<Record<string, unknown>>;
  onState(
    listener: (state: Readonly<Record<string, unknown>>, version: number) => void,
  ): () => void;
  /** Effects arrive with `actor` profiles already filled in (hidden players as the stand-in). */
  onEffects(listener: (effects: readonly GameEffect[]) => void): () => void;
  /** Calm mode and later settings; renderers must cut big effects while `calm` is on. */
  settings(): { calm: boolean };
  onSettings(listener: (settings: { calm: boolean }) => void): () => void;
  /** The session's engine clock, for countdowns. Stands still while paused. */
  engineNow(): number;
  /** Website and phone only: send a `web.action` payload as this player. */
  act?(payload: Record<string, unknown>): Promise<ActionResult>;
}

interface GameRenderer {
  /** Draw into `element` (a DOM element; typed loosely so this sketch needs no DOM types). */
  mount(element: object, context: RendererContext): () => void;
}
```

A new package, so nothing breaks. Sandboxing third-party renderers is ADR-007's concern and comes
with it.

## P7. A typed public state

**Today.** `publicState` returns `Record<string, unknown>` and `GameSession.publicState` gives
`Readonly<Record<string, unknown>>`. A game declares its public state as a `type` (an `interface`
is not assignable to `Record<string, unknown>`) and every reader casts it back; CyberWorld casts
`as unknown as` in several places.

**Proposal.** A second type parameter, defaulted, on `GameModule` (and `GameSession`):

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p7-typed-public-state -->
```ts
/** In @platform/game-sdk: a second, defaulted type parameter, so no current game changes. */
interface TypedGameModule<TState, TPublic extends object = Record<string, unknown>>
  extends Omit<GameModule<TState>, 'publicState'> {
  publicState?(state: Readonly<TState>): TPublic;
}
```

Not breaking: with the default, every current game compiles unchanged.

## P8. `actionIdFor` in the SDK

**Today.** Every `mapEvent` needs the same stable id (`provider:externalEventId`, else `eventId`,
at most 128 characters). CyberWorld exports its own `actionIdFor`; the starter has a copy using
`deriveSeed` as a 32-bit hash for long ids. Mapping one event to several actions needs distinct
ids, and nothing says so.

**Proposal.**

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p8-action-id -->
```ts
/**
 * In @platform/game-sdk: the stable idempotency key every `mapEvent` needs. `part` tells apart
 * several actions made from one event (`gift:0`, `gift:1`). At most 128 characters; a longer
 * provider id is hashed (64-bit, so collisions stay negligible over a whole session).
 */
declare function actionIdFor(event: LiveEvent, part?: string): string;
```

Additive.

## P9. Teams beyond red and blue

**Today.** `TeamIdSchema` is `z.enum(['red', 'blue'])`, used by `GameAction.teamId`,
`GameEffect.teamId` and `SimViewer.team`. A three-team game, a free-for-all or a vote cannot use
`teamId` (the crowd vote example keeps its choice in `params`).

**Proposal.** Teams declared in the manifest, `teamId` any declared id:

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p9-teams -->
```ts
/** In @platform/event-contracts: teams the game declares, instead of a fixed red/blue. */
interface TeamDeclaration {
  /** kebab-case, 1–32 characters. Today's 'red' and 'blue' stay valid ids. */
  id: string;
  name: string;
}

interface ManifestTeams {
  /** Absent: no teams (free-for-all, votes). CyberWorld would declare red and blue. */
  teams?: TeamDeclaration[];
}
```

On the wire `red` and `blue` stay valid, so old messages still parse. In TypeScript, `TeamId`
widens from a union to `string`, which breaks exhaustive `switch`es (CyberWorld has some), so it
needs a deliberate migration.

## P10. Keep profiles out of `mapEvent`

**Today.** `mapEvent` receives the whole `LiveEvent`, display profile included. A game could copy a
name into its state, where hiding a player and the word filter cannot reach it. Today that is a
rule ([rules.md](rules.md#6-moderation-players-are-ids-names-belong-to-the-platform)), not a
guarantee.

**Proposal.** The gateway passes the event without `actor`; the type says so:

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p10-game-event -->
```ts
/** In @platform/game-sdk: what `mapEvent` receives. No profile, so none can reach game state. */
type GameEvent = Omit<LiveEvent, 'actor'>;

interface GameModuleWithoutProfiles<TState> extends Omit<GameModule<TState>, 'mapEvent'> {
  mapEvent?(event: GameEvent): GameAction[];
}
```

Breaking only for a game that reads `event.actor`; none does.

## P11. Check what a game emits

**Today.** `GameSession` does not validate effects or the public state. A client validates
strictly and drops a whole `game.effect` message for one bad effect, silently. The starter
validates every message in its own simulator loop.

**Proposal.** `SessionOptions.validateOutput?: boolean`: in tests and the simulator, throw at the
offending effect (`GameEffectSchema`) or a public state that is not plain JSON; off in production
for speed. Additive.

## P12. Game settings a creator can change

**Done**, differently from the sketch. A game describes its settings as plain JSON in
`manifest.settings` (number, duration, choice, on/off, short text; groups, presets, "advanced";
labels and help in plain words) instead of a zod schema, so the same description can be sent to
the app, which draws the form from it and checks values with the same `validateSettings`. A
`ConfigurableGame` is `{ manifest, create(values) }`; `create` receives every setting, checked.
See [Game settings](api-reference.md#game-settings-settingsspec-validatesettings),
[`ConfigurableGame`](api-reference.md#configurablegame) and the starter
([step 3](first-game.md#3-put-every-number-in-a-config)). `configSchema` is deprecated.

**Was.** The manifest had `configSchema?: string`, a path nothing read; the only setting a creator
could change was CyberWorld's round length.

## P15. Gift rules a creator can choose

**Done**. A game declares what a gift can do (`GiftActionSpec` in a `gifts` setting) and
the creator picks which gift triggers which (`GiftRule`: one gift by name, or a coin range; or
`thanks`). `resolveGift` says what a gift does, `giftGuide` how to say it on screen; both are pure
and in `@platform/event-contracts`, `@platform/game-sdk` and `@crowdarc/sdk`. See
[Gift rules](api-reference.md#gift-rules-resolvegift-giftguide) and the starter
([step 3](first-game.md#3-put-every-number-in-a-config)).

**Was.** Every game hard-coded a tier table by coins, at most with "medium gift / big gift" choice
settings, and drew its own gift guide from fixed rows.

## P13. Effects and leaderboards beyond a map game

**Today.** `GameEffect` carries CyberWorld's vocabulary: `via` is `comment | gift | web` (no like,
follow or share), `giftTier` is 1–5, `sourceId` and `amount` suit attacks on a map. The leaderboard
messages rank `damage`, `giftDamage` and `captures`.

**Proposal.** `via` as the LIVE event type that caused the effect; leaderboard entries with a
generic `value` and a labelled breakdown, declared by the game.

<!-- snippet: tests/sdk-docs/signatures/proposals.ts#p13-via -->
```ts
/** In @platform/event-contracts: `via` names the LIVE event type that caused the effect. */
type EffectVia = LiveEventType;
```

The `via` change is wire compatible (`comment` and `gift` keep their meaning; `web` maps to
`web.action`, so old clients need a mapping). The leaderboard change is a new wire format:
schema version 2 or a new message type.

## P14. One published package

**Today.** A game imports from up to five `@platform/*` packages, all `private`, consumed as
source; the manifest's `sdkVersion` is never checked. The brand is CrowdArc, the scope is
`@platform`.

**Proposal.** Publish `@crowdarc/sdk` (the game-sdk exports and the game-facing contracts) and
`@crowdarc/sdk/testing` (runtime, gateway, simulator, `runMatch`), built to JavaScript with type
declarations. `defineGame` refuses a manifest whose `sdkVersion`
range does not include the running SDK. Additive: the workspace packages stay.

## Smaller notes (no API change)

- `packages/game-sdk/src/test-game.ts` says the SDK's hello-world game will live in
  `games/hello-world` later; `games/starter` now plays that role.
- `Audience.gift(atMs, coins)` uses the gift whose value is exactly `coins`; any other value
  silently picks a random gift. Worth a note in its doc comment.
- `GameModule.tick` has no say in its cadence (the server's `TICK_MS`, 250 ms by default), and
  `render.targetFps` is unrelated to it. Worth saying in the type's comment.
