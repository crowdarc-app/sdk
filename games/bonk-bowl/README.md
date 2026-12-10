# Bonk Bowl

An auto-battle arena for TikTok LIVE crowds, built on the public SDK (`@platform/game-sdk`,
`@platform/event-contracts`) like the [starter game](../starter/README.md). Viewers drop into one
round ring and bump each other out; the ring shrinks; the last one standing wins the round and a
crown.

This is the whole game as it runs on CrowdArc: rules, settings, the scene, simulated matches and
tests. On the stream CrowdArc draws it with its own 2D arcade renderer and licensed art and sounds,
which are not part of this repository; `scene/scene.json` is how the platform draws it without
them, and what the shared parts (header, leaderboard, gift guide) show over it.

## The rules

- **Drop in.** `JOIN` (or `BONK`, or the creator's own word; case, punctuation and repeats do not
  matter) drops your fighter into the ring at a free spot. When the ring is full (24, 40 or 60
  bodies, a setting), a house fighter steps out for you; when there is none, you wait in line
  (300 at most) and drop in as soon as someone is bonked out. In the lobby and during the pause
  between rounds, a JOIN puts you in line for the next round.
- **The fight.** Fighters move on their own: each heads for the nearest rival and dashes every
  1.6–2.8 s. A `BONK` from a viewer in the ring makes their fighter dash at once (one per 2.5 s).
  Bumps faster than 140 units/s cost health (about 10 for a head-on dash, shared by mass); a
  fighter with no health left, or whose centre is past the edge, is bonked out, and whoever bumped
  it hard in the last 4 s gets the bonk. A bonked-out viewer can drop back in 3 s later (a setting).
- **The ring closes** at 60 % of the round: nobody new drops in, house fighters are not replaced,
  and the ring shrinks from 1,000 to 420 units by 4 s before the end. If two or more viewers were
  standing then, the last one standing wins at once; otherwise, or when time runs out, the
  healthiest viewer standing wins (then the most bonks). Nobody left: no winner. A winner gets a
  crown: the tally of wins carries over from round to round (top 50 kept).
- **Likes** enter a viewer under the same queue and re-entry rules as JOIN. Once in the ring, a like heals their fighter by 3, at most once every 4 s. Turning likes off disables both effects.
- **Gifts**, by the creator's gift rules (`src/gifts.ts`): a rule for one gift (by its
  name) or for a coin range (the coins one gift is worth, not what was spent; a streak counts once)
  picks a power: a 6 s shield (no damage, four times as heavy), grow for 12 s (+25 health), a power
  dash (double damage for 1.2 s), a shockwave (rivals within 420 pushed away, 15 damage, the sender
  shielded 3 s) or two helpers for 20 s; or a thank-you only. By default 1–9 coins give a shield,
  10–99 grow and 100+ a shockwave; the Big LIVE preset moves those to 1–99, 100–999 and 1,000+.
  With the **Arena attacks** preset, a 1–99 coin gift triggers a power dash and a 100+ coin gift triggers a shockwave.
  One power per viewer every 8 s; a gift sent sooner, a gift no rule covers, or any gift with gift
  powers off, is thanked on screen. A gift from outside the ring drops its sender in first (first
  in line when it is full).
- **Boss rounds** (every 5th round by default; every 3rd, or never): everyone against Big Bonker,
  who starts at 800 health and gets 110 more for each new viewer who drops in (6,000 at most). It
  roams the middle and stomps every 5 s. The crowd wins when it goes down; the boss when time is up
  or nobody is left after the ring closes.
- **Red against Blue** (a setting): `RED` / `BLUE` (or `join red`) pick a side, JOIN puts you on the
  smaller one; red drops in on the left, blue on the right; teammates bump without hurting; the last
  team standing wins (more standing, then more health, when time runs out).
- **House fighters** keep at least 8–12 bodies in the ring while it is open, so it is never empty;
  they are bonked out like anyone, step out for viewers, and never win.
- On the website, the same moves are a join (`{ action: 'join', team? }`) and a BONK button
  (`{ action: 'bonk' }`).

## Files

| File                                    | What it holds                                                            |
| --------------------------------------- | ------------------------------------------------------------------------ |
| `src/manifest.ts`, `src/settings.ts`    | What the game is; what a creator can change, in plain words.             |
| `src/config.ts`                         | Every number the rules use (`DEFAULT_CONFIG`).                           |
| `src/state.ts`                          | The private state and the public projection.                             |
| `src/commands.ts`                       | Reading chat (`parseCommand`).                                           |
| `src/physics.ts`                        | The ring: 50 ms steps, a uniform grid for bumps, shockwaves.             |
| `src/game.ts`                           | The module: `mapEvent`, `validateAction`, `reduceAction`, `tick`, views. |
| `src/board.ts`                          | The leaderboards: bonks this round (on the stream), crowns today.        |
| `src/hosted.ts`                         | What the platform needs around it (registry, summary, website moves).    |
| `sim/run-match.ts`, `sim/match.test.ts` | Full matches through the gateway and the session: 10 to 2,000 viewers.   |
| `scene/scene.json`, `scene/replay.json` | The scene (shared parts, fallback) and the catalog's "Try it" replay.    |

## Commands

```bash
pnpm --filter @games/bonk-bowl test
```

```bash
pnpm --filter @games/bonk-bowl sim -- --seed 7 --viewers 120 --rate 15 --rounds 5
```

After changing the rules, record the "Try it" replay again (a test fails until you do):

```bash
pnpm --filter @games/bonk-bowl replay
```
