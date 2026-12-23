# CrowdArc game SDK

Build games that a whole LIVE audience plays at once: from TikTok LIVE chat, gifts, the website and
the phone, all in one match that runs on [CrowdArc](https://crowdarc.app)'s servers.

A CrowdArc game is a small, pure TypeScript module: it turns what viewers do into actions, checks
them, and changes the match's state. The platform runs it, sends the state to every screen and
can draw it from a JSON scene or a [3D stage](docs/sdk/3d.md). This repository includes the shared
SDK, a complete starter game and a standalone Three.js demo.

> **Preview.** The packages are consumed as TypeScript source from this repository; nothing is on
> npm yet. You can write a game, unit-test it, play full headless matches in the simulator and
> describe how it looks. Submitting a game to run on CrowdArc is not open yet.

If your game uses taps and chat together, see how to [test rapid likes alongside chat](docs/sdk/testing.md#rapid-likes-and-chat).
For round-based games, see [how to handle a gift that arrives during the recap](docs/events.md#gift).

## Start

You need Node 22 or later and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm check            # lint, types and every test
pnpm --filter @platform/arcade-kit demo   # open the printed local URL for a 3D demo
pnpm --filter @games/starter sim     # a full simulated match of the starter game
```

Then read [docs/sdk/README.md](docs/sdk/README.md): the overview, a step-by-step first game, the API
reference, scenes, testing and the rules every game follows.

The 3D demo shows how to [time motion across different displays](docs/sdk/3d.md#frame-timing).
Compare `?profile=performance` and `?profile=ultra` on the demo URL to see how the 30 and 60 fps limits affect motion.

For a camera-controlled scene, see [local camera frames](docs/sdk/3d.md#local-camera-frames).
The renderer can borrow a masked frame from the host page. The host chooses how to request
permission and track motion. The example runs without camera access.

For a creator who plays with keyboard and mouse, start with the
[first-person controls guide](docs/sdk/3d.md#first-person-controls). It covers prediction,
input batching and reconnects while the audience continues to participate through chat.

To let a viewer keep progress across matches, see the [returning viewers example](docs/sdk/testing.md#returning-viewers).
The game defines what to save. Your host supplies storage and verifies each viewer's identity.

For a catalog game, follow the [completion checklist](docs/sdk/game-completion.md).
It covers gameplay, English and Romanian settings, the playable demo, poster, narrated
presentation and review on the website and in Studio.

## What is here

| Folder                     | What it is                                                                    |
| -------------------------- | ----------------------------------------------------------------------------- |
| `packages/game-sdk`        | Writing a game: `GameModule`, `defineGame`, the seeded `Rng`, `applyAction`.  |
| `packages/event-contracts` | The shapes: LIVE events, actions, effects, the manifest, settings, protocol.  |
| `packages/game-runtime`    | `GameSession`: the authoritative match, as the server runs it.                |
| `packages/event-gateway`   | `EventGateway`: the door every LIVE event goes through before a game sees it. |
| `packages/simulator`       | `Audience`: a deterministic simulated crowd, and chaos helpers.               |
| `packages/arcade-kit`      | WebGL 2 stage, cameras, lighting, models, particles, audio and GPU checks.    |
| `packages/scene-kit`       | How a game looks: the scene format, its checks, replays and the React parts.  |
| `games/starter`            | Tug of War, a complete game to copy: rules, settings, scene, replay, tests.   |
| `games/bonk-bowl`          | Bonk Bowl, one of CrowdArc's games: everyone in one ring, the last one wins.  |
| `overlays/gift-goal`       | Gift Goal, a stream overlay: the worked example of the overlay guide.         |
| `docs/sdk`                 | Guides and [event examples](docs/events.md) from a simulated match.           |
| `tests/sdk-docs`           | Keeps the guides honest: every signature and example in them is checked.      |

## Contributing

Issues and pull requests are welcome. Run `pnpm check` before opening one. By contributing you agree
that your contribution is licensed under the MIT licence of this repository.

## Licence

[MIT](LICENSE)
