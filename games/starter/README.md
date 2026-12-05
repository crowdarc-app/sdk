# Starter game: Tug of War

The smallest complete CrowdArc game, built only on the public SDK (`@platform/game-sdk` and
`@platform/event-contracts`; the runtime, gateway and simulator are used by its tests). Copy this
folder to start your own. [docs/sdk/first-game.md](../../docs/sdk/first-game.md) explains it file
by file.

## The rules

- Type `RED` or `BLUE` (or `join red`, `team blue`) to pick a side for the round. Start pulling
  without picking and you join the smaller team. Your team is locked until the round ends.
- Type `pull` (or `heave`, `tug`; case and punctuation do not matter) to pull the marker towards
  your side by 1 to 3. One pull per 1.5 seconds counts.
- The marker starts at 0. At 100 on either side, that team wins at once; otherwise, after
  90 seconds, the side the marker is on wins (exactly 0 is a draw).
- The smaller team's pulls count more: by the ratio of the team sizes, at most double.
- A gift pulls 4, 6 or 8 by tier (1, 100 and 1,000 coins and up per unit), never more, and at most
  one gift per player counts every 10 seconds. A gift sent sooner is thanked on screen and adds
  nothing. With gifts switched off, everything else works the same.
- On the stream the scene kit draws the gift guide from the match's rows, and none when the
  creator turns "Show gift guide on screen" off: the game needs no code for it, and its gifts
  keep working the same.
- On the website and in the app, the same two moves are buttons (`{ action: 'join', team }` and
  `{ action: 'pull' }` as `web.action` payloads).
- Likes, follows, shares and ordinary chat do nothing.

## Files

| File                                         | What it holds                                                                                |
| -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/manifest.ts`                            | What the game is and can do.                                                                 |
| `src/state.ts`                               | The private state and the public projection.                                                 |
| `src/config.ts`                              | Every number the rules use (`DEFAULT_CONFIG`).                                               |
| `src/commands.ts`                            | Reading chat (`parseCommand`).                                                               |
| `src/game.ts`                                | The module: `mapEvent`, `validateAction`, `reduceAction`, `tick`, views.                     |
| `src/*.test.ts`                              | Unit tests on every rule, purity, fairness and `mapEvent`.                                   |
| `sim/script.ts`                              | What simulated viewers type.                                                                 |
| `sim/run-match.ts`                           | One headless match: simulator → gateway → session → game, with a client replica.             |
| `sim/match.test.ts`                          | Full matches: result, determinism, duplicates, reordering, gifts off, a big crowd.           |
| `sim/cli.ts`                                 | `pnpm sim`: one match, printed.                                                              |
| `scene/scene.json`                           | How it looks: the scene the platform draws ([docs/sdk/scenes.md](../../docs/sdk/scenes.md)). |
| `scene/replay.json`                          | "Try it": one round played by simulated viewers (`pnpm replay` records it again).            |
| `sim/record-replay.ts`, `sim/replay.test.ts` | Recording the replay; checks that the scene and replay match the game.                       |

## Commands

```bash
pnpm --filter @games/starter test
```

```bash
pnpm --filter @games/starter sim -- --seed 7 --viewers 120 --rate 15 --dups 0.05
```

After changing the rules, record the "Try it" replay again (a test fails until you do):

```bash
pnpm --filter @games/starter replay
```

## Making it yours

Copy the folder, then rename the package, `gameId`, `name`, `author` and every `tug-of-war.`
prefix; change the state, config and rules; keep the tests green; and go through
[docs/sdk/rules.md](../../docs/sdk/rules.md) before asking for review. The `// #region` comments in
the source are what the docs quote; delete them in your copy.
