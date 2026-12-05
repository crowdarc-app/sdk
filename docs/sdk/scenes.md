# How a game looks: scenes

Your game decides what happens; CrowdArc draws it. You describe how your game looks in one JSON
file, `scene/scene.json`: which widgets go on screen, which values of your public state they show,
and the words around them. The platform draws that scene the same way on the 9:16 stream overlay,
on the website's player page and on the streamer's phone (Mobile LIVE), in CrowdArc's look, inside
the parts of the screen TikTok leaves visible, and with calm mode handled for you.

A scene is data, never code. That is deliberate: games
written by CrowdArc Builder produce scenes too, and no game code ever runs in a viewer's browser.
CyberWorld is the one exception: it has its own hand-built screens.

**Contents:** [A whole scene](#a-whole-scene) · [Paths and text](#paths-and-text) ·
[Widgets](#widgets) · [The shared parts](#the-shared-parts) · [Moments and calm mode](#moments-and-calm-mode) ·
[The player page's buttons](#the-player-pages-buttons) · [Where it is drawn](#where-it-is-drawn) ·
[Checking a scene](#checking-a-scene) · ["Try it" replays](#try-it-replays) ·
[Hooking it up](#hooking-it-up) · [Rules for a good scene](#rules-for-a-good-scene)

## A whole scene

The starter game's scene, [`games/starter/scene/scene.json`](../../games/starter/scene/scene.json).
Tug of War's public state is `{ round, rope, winAt, gifts, teams: { red: { players, pulls }, blue:
{ … } } }` ([first-game.md](first-game.md#2-design-the-state)).

<!-- snippet: games/starter/scene/scene.json -->
```json
{
  "schemaVersion": 1,
  "teams": {
    "red": { "label": "Red", "tone": "coral" },
    "blue": { "label": "Blue", "tone": "cobalt" }
  },
  "header": {
    "score": { "red": "teams.red.pulls", "blue": "teams.blue.pulls", "label": "pulls" },
    "players": { "red": "teams.red.players", "blue": "teams.blue.players" }
  },
  "stage": [
    {
      "type": "tug",
      "label": "First to the line wins",
      "value": "rope",
      "limit": "winAt",
      "positive": "red"
    }
  ],
  "howToPlay": {
    "steps": [
      { "say": "RED or BLUE", "does": "type it to join a team" },
      { "say": "PULL", "does": "type it to pull the rope your way" },
      { "say": "SEND A GIFT", "does": "a gift pulls much harder" }
    ],
    "chips": ["RED", "BLUE", "PULL"]
  },
  "giftGuide": {
    "title": "Gifts pull harder",
    "rows": [
      { "gift": "Rose", "coins": 1, "does": "Big pull" },
      { "gift": "Bigger gifts", "coins": 100, "does": "Bigger pull" },
      { "gift": "Top gifts", "coins": 1000, "does": "Biggest pull" }
    ],
    "note": "One gift pull per player every 10 seconds",
    "when": "gifts"
  },
  "feed": {
    "lines": {
      "tug-of-war.joined": "{actor} joined {team}",
      "tug-of-war.pulled": "{actor} pulled for {team}",
      "tug-of-war.pulled:gift": "{actor} sent {giftName}: big pull for {team}",
      "tug-of-war.cheered": "Thanks {actor} for the {giftName}!",
      "tug-of-war.surged": "{actor} sent {giftName}: {team} pulls double for {amount} s",
      "tug-of-war.anchored": "{actor} sent {giftName}: an anchor slows the other team for {amount} s"
    }
  },
  "moments": {
    "roundWon": { "title": "{winner} wins!", "sub": "Round {round}", "draw": "It's a draw!" },
    "gift": {
      "effects": ["tug-of-war.pulled"],
      "title": "{actor} sent {giftName}",
      "sub": "Big pull for {team}"
    }
  },
  "controls": {
    "join": true,
    "buttons": [
      {
        "label": "PULL",
        "send": { "action": "pull" },
        "cooldown": "pull",
        "hint": "Tap to pull for your team"
      }
    ]
  }
}
```

On the stream it looks like this (1080 × 1920, as OBS or LIVE Studio captures it):

<img src="../images/scenes/tug-of-war-overlay-1080x1920.png" width="270" alt="Tug of War on the stream overlay: the teams' pulls and players at the top with the clock, the feed, the rope with its marker, the gift guide and the chat commands." /> <img src="../images/scenes/tug-of-war-overlay-round-won-1080x1920.png" width="270" alt="The same overlay when a round ends: a banner says Red wins! Round 1." /> <img src="../images/scenes/tug-of-war-play-390.png" width="195" alt="The player page on a phone: the same scene with the PULL button and the player's team at the bottom." />

## Paths and text

**A path** names a value in your public state: names and array indexes joined by dots, like
`rope`, `teams.red.players` or `lanes.0.progress`. At most 8 steps; `__proto__`, `prototype` and
`constructor` are never allowed. A path that names nothing is drawn as empty, never as an error,
but [the checks](#checking-a-scene) catch it.

**Numbers** (`limit`, `max`, `maxHp`) are a path or a plain number: `"limit": "winAt"` or
`"limit": 100`.

**Text** shown on screen may hold up to four placeholders, `{path}` or `{path|format}`:

| Format   | Writes                  | Example             |
| -------- | ----------------------- | ------------------- |
| (none)   | whole numbers, `1,234`  | `{teams.red.pulls}` |
| `num`    | one decimal under 10    | `{speed\|num}`      |
| `abs`    | without the sign        | `{rope\|abs}`       |
| `signed` | `+5`, `-3`              | `{change\|signed}`  |
| `pct`    | `0.42` as `42%`         | `{share\|pct}`      |
| `clock`  | milliseconds as `mm:ss` | `{left\|clock}`     |
| `team`   | `red` as the team name  | `{leader\|team}`    |

A value that is a team id (`red`, `blue`) is written as the team's name even without `|team`.
Braces are only for placeholders, and nothing that looks like a link is allowed. **Labels** (team
names, chips, gift names, counter labels) are plain text with no placeholders.

In feed lines and moments the placeholders read the **effect**, not the state: `{actor}` (the
player's name, already moderated), `{team}`, `{amount}`, `{giftName}`, `{via}` and
`{payload.…}`.

## Widgets

`stage` holds one to four widgets, drawn top to bottom in the middle of the screen. Red is always
drawn left, blue right. Every widget may have a `label` (text).

| `type`    | Shows                                                   | Fields                                                                                                                    |
| --------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `tug`     | a marker between the two teams                          | `value` (path), `limit` (number or path: the win line on each side), `positive` (the team a positive value favours)       |
| `lanes`   | a race: one bar per lane, 0 to `max`                    | `max`, `lanes`: a list of `{label, value, team?, tone?}`, or [`each`](#lists)                                             |
| `grid`    | zones, each owned by a team or nobody                   | `each` (path to a list), `columns` (2–6), `owner` (field), `name?`, `value?` (fields), `max?`, `limit?` (zones, up to 24) |
| `meter`   | one bar from 0 to `max`                                 | `label` (required), `value`, `max`, `team?` or `tone?`, `show?`: `value`, `percent` or `none`                             |
| `bars`    | two to six bars side by side, scaled to the biggest     | `bars`: a list of `{label, value, team?, tone?}`, or [`each`](#lists)                                                     |
| `boss`    | one of the kit's creatures with a health bar; it shakes | `name` (text), `look`: `blob`, `robot`, `ghost` or `dragon`, `hp`, `maxHp`, `hitOn?` (effect types that make it shake)    |
| `counter` | one to four big numbers                                 | `items`: `{label, value, team?, tone?, format?}`                                                                          |
| `cards`   | two to six choices with their count and share (a vote)  | `cards`: `{key, label, value?, team?, tone?}`, or [`each`](#lists); `highlight?` (path to the key to ring), `show?`       |

Colours are the website's, by name: `coral`, `cobalt`, `mint`, `butter`, `ink`. A `team` uses that
team's colour. There are no other colours, sizes or positions to set: the kit lays the screen out,
and shrinks the widgets together (down to 60 %) when four of them need more room than there is.

### Lists

`lanes`, `bars` and `cards` can read a list from your state instead of a fixed list:

```json
{ "each": "racers", "label": "name", "value": "distance", "team": "team", "limit": 6 }
```

`each` is a path to an array, or to an object whose values are the items (in order). The other
fields are paths **inside one item**, or `$key` for the item's index or key. At most `limit` items
are shown (8 at most).

## The shared parts

| Part          | What it is                                                                                                                                                                                                                                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teams`       | The two teams' names (16 characters) and colours. Default: Red in coral, Blue in cobalt. The names must differ.                                                                                                                                                                                                                                                                        |
| `header`      | Under each team's name: `score` (a number per team and what it counts, e.g. `pulls`) and `players` (how many). The clock in the middle is always there.                                                                                                                                                                                                                                |
| `round`       | Where your round is: paths for `index`, `phase` (`waiting`, `active`, `ended`), `endsAt`, `winner` and `startedAt?`. Default: `round.*`, the shape of the [round contract](api-reference.md).                                                                                                                                                                                          |
| `howToPlay`   | **Required.** `steps` (one to four: what to type or do, and what it does) for the how-to-play card, and `chips` (the chat commands, always at the bottom of the stream).                                                                                                                                                                                                               |
| `giftGuide`   | What gifts do: a `title`, a `note`, and `when`: a path that must be `true` for the guide to show (so it disappears when gifts are turned off). The rows are the match's, built from the creator's gift rules; `rows` of `{gift, coins, does}` are only for a game without gift rules. Hidden when the creator turns "Show gift guide on screen" off (the match's rows are then empty). |
| `feed`        | One line per effect type, or `type:via` (`comment`, `gift`, `web`), which wins. Effects with no line are not shown. Refused chat commands are explained by the platform on its own.                                                                                                                                                                                                    |
| `leaderboard` | Show the match's leaderboard, in turns with the gift guide, when your game keeps one (`title?`).                                                                                                                                                                                                                                                                                       |
| `music`       | Your game’s own music: paths to its `bpm`, its beat 0 (`startedAt`) and an optional `track`. The stream plays it while a round runs.                                                                                                                                                                                                                                                   |

The teaching cards come from `howToPlay`, with the same timing as CyberWorld's overlay: "Pick your
team" while the match waits for its start, "How to play" for 12 seconds as each round opens and
every three minutes after, and "Blue needs players" while one side is empty.

## Moments and calm mode

- **A round won** shows when your round goes from playing to `ended`: `roundWon.title` with
  `{winner}` (the team's name) and `{round}`, `roundWon.draw` when there is no winner.
- **A gift** takes the stage for effects sent as gifts (`via: "gift"`) of the types in
  `moments.gift.effects`, at least `minAmount` big. `"gift": false` turns gift moments off.
- **Calm mode** is the platform's: when the creator turns it on, there are no gift moments, no
  confetti, no shaking or pulsing, changes are slower and sounds quieter. Your scene does nothing.

## The player page's buttons

`controls` describes the website's player page. With `join`, a visitor picks a name and a team
first. Each of `buttons` (one to four) sends its `send` object as a website action (the same thing
`POST /api/v1/sessions/:id/actions` takes); your game's `mapEvent` reads it from a `web.action`
event like any other input. `cooldown` names the key of the player's `readyAt` that the button
waits for, and its countdown is shown on the button. The server still checks every action, so a
button can only send what your game accepts.

## A game without two crews (`solo`)

Most games are Red against Blue. A game where everyone plays for themselves, or the whole chat
together against the game (a boss, a quiz host), says so with `solo`:

```json
{ "solo": {} }
```

```json
{ "solo": { "joinAs": "red" } }
```

The header then shows the game's name and the clock without team cards, the card before the start
says "Get ready" instead of "Pick your team", and the player page has one **Join the game** button
instead of "Join Red / Join Blue". `joinAs` is the team that button joins, for a game whose rules
keep everyone on one side (the crowd against a boss); without it, players join with no team, so
your game must accept a join without one. A `solo` scene cannot have a team `score` or `players`
in its header. It looks the same on every renderer (`scene`, `arcade` and `arcade3d`).

## Where it is drawn

The same scene is drawn on four surfaces, each keeping its own zones clear:

| Surface   | Where                                 | Kept clear                                                                      |
| --------- | ------------------------------------- | ------------------------------------------------------------------------------- |
| `overlay` | the stream overlay (OBS, LIVE Studio) | TikTok's header (top 240 px), its comments (bottom 640 px), 140 px on each side |
| `mobile`  | Mobile LIVE, the streamer's phone     | TikTok's header and comments; no side crop (the phone is the stream)            |
| `play`    | the website's player page             | the buttons at the bottom                                                       |
| `replay`  | "Try it" in the catalog               | the replay's label and its pause button                                         |

Sizes are in a 1080-wide frame; a phone shows it at about a third. No text is under 26 px there.

## Checking a scene

`@platform/scene-kit` checks a scene the way the server does when it starts (the server refuses to
start with an invalid one), and tells you where each problem is:

```text
parseScene(scene) → { ok: true, scene } | { ok: false, problems: [{ at: "stage.0.value", message }] }
unboundPaths(scene, states) → the paths that name nothing in any of these public states
```

Test both against real states of your game. The starter game takes them from its replay:

<!-- snippet: games/starter/sim/replay.test.ts#scene-checks -->
```ts
describe('the Tug of War scene', () => {
  it('is a valid scene', () => {
    const r = parseScene(SCENE);
    expect(r.ok ? [] : r.problems).toEqual([]);
  });

  it('reads only paths the public state has', () => {
    const r = parseScene(SCENE);
    if (!r.ok) throw new Error('invalid scene');
    const states = ReplaySchema.parse(REPLAY).frames.flatMap((f) => (f.state ? [f.state] : []));
    expect(unboundPaths(r.scene, states)).toEqual([]);
  });

  it('has a feed line for every effect a viewer causes', () => {
    const lines = Object.keys(SCENE.feed.lines);
    for (const type of [EFFECTS.joined, EFFECTS.pulled, EFFECTS.cheered])
      expect(lines).toContain(type);
  });
});
```

## "Try it" replays

A creator browsing the catalog can watch your game before any match exists: a **replay**, one
round played by simulated viewers, drawn by your scene and always labelled as a replay with
simulated viewers. The starter records its own with the same pieces the server runs (simulated
audience → gateway → session) on a simulated clock, in
[`sim/record-replay.ts`](../../games/starter/sim/record-replay.ts):

<!-- snippet: games/starter/sim/record-replay.ts#replay-options -->
```ts
export const REPLAY_OPTIONS: ReplayOptions = {
  seed: 29,
  viewers: 48,
  eventsPerSecond: 8,
  giftShare: 0.08,
  settings: { roundSec: 45, winLine: 60 },
  lobbyMs: 4_000,
  recapMs: 6_000,
};
```

`pnpm --filter @games/starter replay` writes `scene/replay.json`. It is deterministic, and a test
fails when your rules change until you record it again; the server refuses a replay recorded with
another version of the game. Pick a seed whose round is worth watching: both sides ahead at some
point, a few gifts, a winner.

A configurable preview can run the game with the host's draft settings and record its actual state and effects. Set `recorded.settings` to the values used for that simulation. To show the same gift instructions as the match, pass the result of `giftGuide(rules, actions)` in the optional `recorded.giftGuide` field. An empty array hides the guide. Older replays omit the field and use the scene's default guide. Camera placement and audio mixing belong to the presentation and can change as the same round plays.

## Hooking it up

Today games are hosted by the platform, so the last step is the platform's: the game's hosted entry
(`games/<name>/src/hosted.ts`) says the scene
kit draws it and points at the files:

<!-- snippet: games/starter/src/hosted.ts#scene -->
```ts
/**
 * Drawn by its arcade module (`arcade/`, ADR-030) on the stream, the player page and Mobile
 * LIVE, around the scene kit's shared parts; by the scene alone where WebGL is not available.
 */
renderer: 'arcade',
playable: true,
/** How it looks (ADR-025): plain JSON, checked by the registry when the server starts. */
scene: SCENE as unknown,
/** "Try it" in the catalog: one round played by simulated viewers. */
replay: REPLAY as unknown,
```

Your game says `renderer: 'scene'`. Tug of War says `'arcade'`: it is a first-party game with
its own arcade module, drawn around this same scene's
header, feed, how-to-play card and commands, and its scene is the look every page falls back to.
Arcade modules are platform code; a game written on the SDK is always drawn by its scene. The same
holds for 3D: first-party games may say `'arcade3d'` and bring a three.js module drawn around the same parts, with the scene as the fallback
and the "Try it" replay; a game made with CrowdArc Builder always stays on `'scene'`, because no
generated code ever runs in a viewer's browser.

The scene is then served at `GET /api/v1/games/<id>/scene` and the replay at
`GET /api/v1/games/<id>/replay` (API); the overlay, the player page and
Mobile LIVE pick the scene views for any game whose renderer is `scene`.

## Rules for a good scene

1. **Put what the screen needs in your public state**, already computed: a scene cannot add,
   compare or format beyond the placeholders. `gifts: true` in Tug of War's state exists so the gift
   guide can hide itself.
2. **Keep words short and plain.** Viewers read them on a phone, mid-stream. "First to the line
   wins", not "Reach the threshold to claim the round".
3. **Teach in `howToPlay`.** Every command viewers can type belongs in `chips`; the steps say what
   each does.
4. **Never promise what the game does not do.** The gift guide says what a gift does in this
   match; `when` hides it when gifts are off. No odds, no prizes, no random rewards
   ([rules.md](rules.md)).
5. **Give every effect a viewer causes a feed line**, so a player sees their move on the stream.
6. **Check it** with `parseScene` and `unboundPaths` in your tests, and record a replay.

## Host camera

Every game, including a game published through the builder, automatically gets a **Host camera** group in Creator Studio. The host can turn the window off, drag it anywhere on the phone preview, resize it with its corner handle, select one of four corner presets, set its width from 12% to 28% of the portrait frame, and choose a circle, wide rounded rectangle, or portrait frame with a gold, white or borderless edge. These settings are saved per game and used when starting a match. Existing Vânt de Colind left, right and off settings retain their meaning.

For OBS or TikTok LIVE Studio, choose **OBS / LIVE Studio layer** and put the camera behind the game browser source. Only the camera aperture needs transparency. For a device camera choose **Front camera / webcam** or **Rear camera**, then start the camera in Browser LIVE or Mobile LIVE. In Browser LIVE, open **Host camera** to drag and resize on the phone stage before sharing the tab. Once the tab is shared, including while LIVE, open **Edit camera layout** in the host panel. Drag or resize on its private, muted copy of the outgoing video. Viewers see the camera move as you drag. The handles stay in the host panel. Changes override the composition for the current match. **Save layout for this game** keeps it for future matches. On supported browsers, practice and Browser LIVE offer a local device picker for available webcams. The creator can preview a camera locally. Camera access needs browser permission and a secure context; the browser can fall back to an available camera. Audio is controlled separately. Viewers and game modules never receive camera frames, permissions or device identifiers.

Custom broadcast clients receive the public composition after connecting or reconnecting in a `session.camera` message. The `camera` field has the SDK's `HostCamera` type. With an older server use `defaultHostCamera(gameId)`. The shared scene and arcade renderers reserve space for the window automatically. A custom renderer can use `hostCameraRect(camera, 1080, 1920)` from `@crowdarc/sdk` to get its position, width, height and corner radius. The helper returns `null` when the camera is off.

A dragged window uses `position: 'custom'`. Its `x` and `y` values run from 0 to 100 across the space left after subtracting the window’s own width and height. For example, `x: 100, y: 50` places the window flush right and halfway down. Each omitted axis defaults to 50. The four corner presets keep their original LIVE-safe margins. Free placement reaches the edges of the stream, including areas covered by TikTok controls.

To implement a custom editor, pass the desired top-left corner and your preview dimensions in the same units. Update `size` first when resizing. Creator Studio saves the released layout to the host’s account for that game. The public practice preview remembers edits for that game in its browser.

For a 390 × 844 preview, use `placeHostCamera({ ...camera, size: 24 }, 36, 280, 390, 844)` to place the top-left at (36, 280). Pass the result to `hostCameraRect(layout, 1080, 1920)` to draw it on the broadcast.

The layout is presentation data. Game logic and replay scores are independent of whether the host enables their camera.
