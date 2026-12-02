# Build an overlay

Some creators run their own show on a LIVE: a workout, a drawing, a talk. They do not want a game;
they want something nice on the stream that answers the crowd ("500 Roses → 20 push-ups"). That is
a **stream overlay**: a program like a game, on the same SDK, without teams, rounds or a winner. It
runs for the whole LIVE and is drawn over the creator's own camera in TikTok LIVE Studio or OBS.

Everything you know from [Build your first game](first-game.md) still applies: a reducer,
`mapEvent`, settings, a scene, tests in the simulator. This page lists what is different, with
CrowdArc's own **Gift Goal** (`overlays/gift-goal`) as the example. In
CrowdArc Builder, start from the **Goal Bar overlay** template.

## 1. Say it is an overlay

<!-- snippet: overlays/gift-goal/src/manifest.ts#manifest -->
```ts
/**
 * Gift Goal is a stream overlay (ADR-035): `kind: 'overlay'`, drawn on the 9:16 stream over the
 * creator's camera, played by gifts (and nothing else counts), with no website page.
 */
export const MANIFEST: GameManifest = {
  schemaVersion: 1,
  gameId: 'gift-goal',
  name: 'Gift Goal',
  kind: 'overlay',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'CrowdArc' },
  renderers: ['overlay-vertical'],
  supportedInputTypes: ['gift'],
  capabilities: ['realtime-state', 'goals'],
  requiredEvents: ['gift'],
  display: {
    supportsPortrait: true,
    supportsLandscape: false,
    overlay: true,
    mobileWebView: false,
    cloudRender: false,
  },
  render: { targetFps: 30, preferredAspectRatio: '9:16' },
  modes: { websitePlay: false, mobilePlay: false, liveOverlay: true, cloudRender: false },
  settings: SETTINGS,
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};
```

`kind: 'overlay'` (the default is `game`). `GameManifestSchema` (and so `defineGame`, the server
and the checker) refuses an overlay that offers website or app play, accepts `web.action`, has the
`teams` or `rounds` tag, or has no 9:16 overlay. See
[the API reference](api-reference.md#overlays-programkind-overlaylook-overlay_settings).

## 2. No rounds, no lobby

An overlay is an `OverlayModule`: a `GameModule` without `round` and `lobbyActions`.
`defineGame` refuses an overlay that has either. The platform treats the whole LIVE as one open
round (`OVERLAY_ROUND`): nothing resets, nothing is won, the match ends when the LIVE ends.

- Keep counters in the state (coins towards a goal, likes, follows) and show them in
  `publicState`.
- Emit an effect for everything the screen should react to: a gift (its alert card), a goal
  reached (the celebration), a new follower (a line). Effects are presentation only, as in a
  game: a lost effect never changes a counter.
- Bound everything: one gift completes at most a few goals, likes count up to a cap per event.

## 3. Gifts by the creator's gift rules

Which gift does what is the creator's choice ([gift rules](api-reference.md)): declare
what a gift **can** do as gift actions in a `gifts` setting, with default rules that make sense.

<!-- snippet: overlays/gift-goal/src/settings.ts#gift-actions -->
```ts
/**
 * What a gift can do in Gift Goal (gift rules, ADR-034): count its coins towards the goal, or count
 * a fixed number per gift ("500 Roses": one point per Rose). Which gift does which is the
 * creator's choice (the `giftRules` setting); `thanks` (built in) thanks the viewer and counts
 * nothing.
 */
export const GIFT_ACTIONS: readonly GiftActionSpec[] = [
  {
    id: 'coins',
    label: 'Counts its coins',
    help: 'The gift adds its coins to the goal: a 1-coin Rose adds 1, a 100-coin gift adds 100.',
    size: 'medium',
    amount: { label: 'Counts them', min: 1, max: 10, step: 1, default: 1 },
  },
  {
    id: 'points',
    label: 'Counts a fixed number',
    help: 'Every gift adds this many, whatever it is worth. Good for a goal of one gift: 500 Roses.',
    size: 'medium',
    amount: { label: 'Adds per gift', min: 1, max: 10_000, step: 1, default: 1 },
  },
];

/** Every gift counts its coins: the goal is in coins, as TikTok shows them. */
export const DEFAULT_GIFT_RULES: readonly GiftRule[] = [
  { when: { coinsFrom: 1 }, do: 'coins', amount: 1 },
];
```

Read the rules in one place, with `resolveGift`, on the gift's last streak event. `null` or
`thanks` thanks the viewer and counts nothing:

<!-- snippet: overlays/gift-goal/src/overlay.ts#gift-action -->
```ts
/**
 * What a gift does here, from the creator's gift rules (ADR-034): count its coins, count a fixed
 * number, or only a thank-you (`thanks`, also when no rule covers it). The one place Gift Goal reads
 * gift rules.
 */
export function giftActionOf(
  payload: Pick<GiftPayload, 'giftId' | 'coinValue'> & { giftName?: string },
  config: Pick<GiftGoalConfig, 'rules'>,
): ResolvedGift {
  return (
    resolveGift(config.rules, payload, GIFT_ACTIONS) ?? {
      action: GIFT_THANKS,
      amount: 0,
      size: 'small',
      rule: -1,
    }
  );
}
```

Put what `resolveGift` said (the action, the amount, the size) in the move's params and check them
again in the reducer: anything can submit a move.

## 4. The look is the platform's

The platform adds four **Look** settings to every overlay's form, as it adds the pause between
rounds to every game's: the colour (from the CrowdArc palette: coral, blue, mint, yellow, ink),
where on screen (top, middle or bottom, always inside TikTok's safe zones), the size, and sounds on
or off. Their keys (`theme`, `position`, `size`, `sounds`) are reserved; your `create(values)`
never receives them:

<!-- snippet: overlays/gift-goal/src/configurable.ts#configurable -->
```ts
/**
 * Gift Goal as the platform builds it for each match (SDK P12): `create` receives the overlay's own
 * settings, checked, defaults filled in (never the platform's look settings).
 */
export const giftGoal: ConfigurableGame<GiftGoalState> = {
  manifest: MANIFEST,
  create: (values) => defineGame(createGiftGoal(configFromSettings(values))),
};
```

Pages read them (`overlayLookOf`) and place, size and colour your overlay. You cannot say a
position or a size, so every overlay is readable on a phone and clear of TikTok's own buttons and
comments.

## 5. An overlay scene

An overlay is drawn from an **overlay scene**: plain JSON like a [game scene](scenes.md), checked by
`parseOverlayScene` (strict: an unknown field is a typo). It has no teams, header, how-to-play card
or commands. Gift Goal's:

<!-- snippet: overlays/gift-goal/scene/scene.json -->
```json
{
  "schemaVersion": 1,
  "kind": "overlay",
  "stage": [
    {
      "type": "goal",
      "title": "{title}",
      "value": "goal.count",
      "max": "goal.target",
      "reward": "{goal.reward}",
      "unit": "{unit}",
      "note": "Goal {goal.number|int} of {goals|int}"
    },
    { "type": "gifters", "title": "Top gifters", "limit": 3 }
  ],
  "alerts": {
    "effects": ["gift-goal.gift"],
    "title": "{actor} sent {giftName}",
    "sub": "+{amount|int} to the goal"
  },
  "celebrate": {
    "effects": ["gift-goal.reached"],
    "title": "Goal reached!",
    "sub": "{payload.reward}"
  },
  "feed": {
    "lines": {
      "gift-goal.thanks": "Thanks {actor} for the {giftName}!"
    }
  }
}
```

| Part        | What it draws                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `stage`     | One to four pieces, top to bottom, where the creator chose (at the bottom, the first piece is the lowest). Each may have `when`: a true/false path (a creator's on/off setting).                                                           |
| `goal`      | A bar from 0 to `max`, the goal's title, its reward, a unit and a small note.                                                                                                                                                              |
| `counter`   | One to four big numbers (likes, follows), as in a game scene.                                                                                                                                                                              |
| `meter`     | One bar, as in a game scene.                                                                                                                                                                                                               |
| `gifters`   | The top gifters of this LIVE (1–5 rows). The platform keeps this board for every overlay, from the coins TikTok reported: no code of yours.                                                                                                |
| `timer`     | A countdown to an engine time in your state (`null`: stopped).                                                                                                                                                                             |
| `alerts`    | A card for every effect of the listed types: the sender's picture, a title and a line. Its size is `payload.size` (`small`, `medium`, `big`) when you set it, else the gift tier; `payload.combo` (2 and up) shows a combo. One at a time. |
| `celebrate` | A celebration for the listed effects (a goal reached), in the part of the screen the pieces leave free.                                                                                                                                    |
| `feed`      | Short lines for effects (a new follower), as in a game scene.                                                                                                                                                                              |
| `giftGuide` | What gifts do: the creator's gift rules for the match (the scene's rows when it has none). Information only, it never asks for gifts.                                                                                                      |

Every piece is drawn the same way, in the platform's look: a dark glass plate with cream text,
edged with a glowing tube in the creator's colour. You choose what is on screen, never how it
looks.

In **calm mode** an overlay keeps its pieces and its alert cards (they are what it is for), without
bursts, confetti or sound; a celebration is a plain card.

## 6. What the platform gives every overlay

- **Top gifters** of the LIVE (and of the day), with names and pictures, for the `gifters` piece.
- **A summary** in Stats: gifts and coins, likes, follows, shares and the top gifters.
- **The stream link** draws it on a transparent background over the camera, inside TikTok's safe
  zones. Between LIVEs it shows nothing (a short "Overlay ready" line when the source opens).
- **The autopilot** starts it as soon as the LIVE starts (no countdown) and ends it with the LIVE.
- **Phones**: a phone LIVE shares its screen, so there is no camera under an overlay. Mobile LIVE
  says so in plain words and suggests a game for phone LIVEs.
- **A preview** in the app over a sample camera picture, with the creator's settings.

## 7. Test it

Test the rules in Node as for a game ([Testing with the simulator](testing.md)): feed gifts, likes
and follows through `applyAction` or a `GameSession`, and check the counters and the effects
(Gift Goal's `src/overlay.test.ts`). A simulated audience for an overlay likes, follows and gifts
more (`likeShare`, `followShare`, `giftShare` in `AudienceOptions`). The builder's checker plays an
overlay for a set time instead of rounds, with 10, 200 and 2,000 viewers; it checks the overlay
scene against your public state, and that the overlay sends effects (or nothing would show).
