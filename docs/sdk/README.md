# The CrowdArc game SDK

Build games that a whole LIVE audience plays at once: from TikTok LIVE chat, gifts, the website and
the Mobile LIVE app, all in one match that runs on CrowdArc's servers.

> **Status: preview, for studios we work with and for CrowdArc Builder.** The SDK is the code
> CrowdArc's own games use (`packages/*`), consumed as TypeScript source inside this
> repository; nothing is published to npm yet. Today you can write a game, unit-test it, play full
> headless matches in the simulator, draw a [scene](scenes.md) or build a [3D stage](3d.md). Public
> submissions are closed. See [proposals.md](proposals.md) for planned capabilities.

For animation, see [frame timing](3d.md#frame-timing). The orbit example moves each runner
by elapsed time so a different refresh rate keeps the same race speed.

For a creator who plays with keyboard and mouse, start with the
[first-person controls guide](3d.md#first-person-controls). It covers prediction,
input batching and reconnects while the audience continues to participate through chat.

Before calling a catalog game complete, use the [completion checklist](game-completion.md)
for translations, motion, demos, media and review in both catalogs.

## Read in this order

| Page                                     | What it gives you                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Overview](overview.md)                  | What a CrowdArc game is: the server-run match, inputs, state and effects, the manifest, the simulator.  |
| [Build your first game](first-game.md)   | A step-by-step tutorial that writes the starter game, Tug of War, from an empty folder to a full match. |
| [API reference](api-reference.md)        | Every public export of the SDK packages, with its real signature and what it does.                      |
| [How a game looks: scenes](scenes.md)    | One JSON file the platform draws on the overlay, the website and the phone; widgets, moments, replays.  |
| [Render in 3D](3d.md)                    | Run the demo, load material maps, focus the scene and connect a local camera surface.                   |
| [Build an overlay](overlays.md)          | Stream overlays: no teams or rounds, drawn over the creator's camera; the overlay scene and the look.   |
| [Testing with the simulator](testing.md) | Unit tests on the rules, full headless matches, chaos (duplicates, reordering), and what to assert.     |
| [Rules a game must follow](rules.md)     | Determinism, fairness, gifts, no gambling or loot boxes, moderation and calm mode. Checked in review.   |
| [Proposed API changes](proposals.md)     | What is awkward or missing today, and the change proposed for each. Nothing there exists yet.           |

The starter game is [`games/starter`](../../games/starter): copy it to begin. Message shapes, with
real examples, are in [docs/events.md](../events.md).

A host can deliver a [confirmed gift](../events.md#gift) after a round change. Validate it against
the current round and apply the usual caps. Keep pending deliveries out of the game's state.

For a game that carries progress across sessions, read the [viewer progress contract](api-reference.md#viewer-progress)
and try the [two-session example](testing.md#returning-viewers).

For tap-driven games, [test a burst of likes followed by a chat command](testing.md#rapid-likes-and-chat).
You can configure the [event gateway](api-reference.md#eventgateway) with a separate packet budget for likes.

## Where things are

| Package                     | You use it for                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| `@platform/game-sdk`        | Writing the game: `GameModule`, `defineGame`, the seeded `Rng`, `applyAction` for unit tests.     |
| `@platform/event-contracts` | The shapes: `LiveEvent`, `GameAction`, `GameEffect`, `GameManifest`, compatibility, the protocol. |
| `@platform/game-runtime`    | Testing: `GameSession`, the authoritative match the server runs.                                  |
| `@platform/event-gateway`   | Testing: `EventGateway`, the door every LIVE event goes through before your game sees it.         |
| `@platform/simulator`       | Testing: `Audience`, a deterministic simulated crowd, and chaos helpers.                          |
| `@platform/arcade-kit`      | [3D rendering](3d.md), WebGL 2, graphics profiles and GPU checks.                                 |
| `@platform/scene-kit`       | How the game looks: `parseScene`, `unboundPaths`, `ReplaySchema` ([scenes.md](scenes.md)).        |

Keep your game logic in a module that uses `@platform/game-sdk` and `@platform/event-contracts`.
The [local frame API](api-reference.md#camera-and-materials) works only in the browser renderer.
Your host provides a masked image and optional depth information.

Use the gateway, runtime and simulator to test matches. Import the 3D stage in your browser renderer.

## For AI agents (CrowdArc Builder)

These pages are written to be followed literally. The short version:

1. Copy `games/starter`, rename the package, the `gameId` and every `tug-of-war.` prefix.
2. Keep the module pure: use `ctx.now` and `ctx.rng`, never `Date.now()`, `Math.random()` or I/O.
3. Every chat, gift and website input goes through `mapEvent` and becomes the same `GameAction`
   types; `validateAction` refuses with a `RejectReason`; `reduceAction` returns new objects.
4. Gifts may make a move stronger, by a fixed and capped amount; the game must be fully playable
   with gifts off. No random rewards for gifts, ever ([rules.md](rules.md)).
5. Keep display names out of the state: refer to players by `actorId` only.
6. Describe how the game looks in `scene/scene.json` ([scenes.md](scenes.md)): data only, never
   code. Check it with `parseScene` and `unboundPaths`, and record a replay.
7. Run `pnpm --filter <your package> test` until a full simulated match passes, then
   `pnpm run lint`, `pnpm typecheck` and `pnpm test` from the repository root.

## Keeping these pages honest

Every TypeScript sample here is a region of a real file (the starter game,
`tests/sdk-docs/examples`, `tests/sdk-docs/signatures`) that `pnpm typecheck` compiles and
`pnpm test` runs. The signatures in the API reference are checked against the real types at
compile time. `tests/sdk-docs` fails when a sample differs from its file, a link is broken, or a
public export is missing from the reference; `pnpm docs:sdk` rewrites the samples from the files.
