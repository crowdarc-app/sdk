# Events and messages reference

Follow a viewer's input from a `LiveEvent` through a `GameAction` to an `ActionResult`,
a `GameEffect` and a state update. The [event contracts](../packages/event-contracts/src)
define the shared message shapes. The examples follow one simulated CyberWorld match, so
you can trace the same IDs, timestamps and versions across messages. Each game defines its
own actions, effects and public state.

**Contents:** [1 Flow](#1-how-a-message-travels) · [2 Conventions](#2-conventions) ·
[3 LiveEvent](#3-liveevent) · [4 GameAction](#4-gameaction) ·
[5 ActionResult](#5-actionresult-and-reject-reasons) · [6 GameEffect](#6-gameeffect) ·
[7 Realtime protocol](#7-realtime-protocol) · [8 CyberWorld state](#8-cyberworld-public-state) ·
[9 Limits](#9-limits-at-a-glance) · [10 Keeping it honest](#10-keeping-this-page-honest)

A [local camera frame](sdk/3d.md#local-camera-frames) belongs to one renderer.
Keep its pixels, landmarks and depth data out of events and public state.
The binding adds no message type or protocol version. Validate any separately
defined gameplay actions through the same rules as other inputs.

## 1. How a message travels

```text
provider (TikTok, simulator, website)
   │  LiveEvent            what happened: a comment, a gift, a click
   ▼
event gateway              validate → de-duplicate → rate-limit → map to actions
   │  GameAction           what the game is asked to do
   ▼
session (authoritative)    validate against state → reduce → new state + effects
   │  ActionResult         accepted / rejected, to whoever submitted it
   │  state.delta          what changed in the public state (versioned)
   │  game.effect          what to animate (not state)
   ▼
clients: website, stream overlay, creator dashboard   (read-only, realtime socket)
```

The examples use the `simulator` provider for simulated LIVE events and the `web` provider
for website players. Both use the same event contract.

**A `LiveEvent` has no authority.** It can only be mapped to a `GameAction`; only the session
produces state. Clients cannot send actions over the socket at all.

[Viewer progress](sdk/api-reference.md#viewer-progress) is a private input from the host.
It adds no fields to `LiveEvent`, `GameAction`, `ActionResult` or socket messages. Treat event
payloads and action parameters as untrusted, even if they contain a field named `viewerProgress`.

## 2. Conventions

- Every contract carries `schemaVersion: 1` (a literal; bumped only with a documented migration).
- Objects are **strict**: an unknown key makes the message invalid (`invalid_schema`), so nothing
  can smuggle in a field such as `scoreDelta`.
- **Ids** (`eventId`, `actionId`, `sessionId`, `actorId`, …) are opaque strings of 1–128 characters.
- **Timestamps** are ISO-8601 with an explicit offset (`2026-11-15T18:30:06.500Z`).
- **Actors** are pseudonymous: an `actorId` scoped to its provider (`sim:…`, `web:<uuid>`), never a
  real name or account id. Display names are always rendered as text, never as HTML.
- **Two clocks.** `serverTime` is the server's wall clock. `engineTime` (milliseconds) is the
  session's game clock, which stands still while the session is paused; every timestamp _inside_
  the game state is on it. See [Engine time](#engine-time).

## 3. LiveEvent

What arrived from a provider (`packages/event-contracts/src/live-event.ts`).

| Field             | Type                                                                 | Notes                                                                                                                 |
| ----------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`   | `1`                                                                  |                                                                                                                       |
| `eventId`         | id                                                                   | Unique per delivery.                                                                                                  |
| `sessionId`       | id                                                                   | The session this event is for.                                                                                        |
| `provider`        | `simulator` \| `tiktok` \| `web` \| `youtube` \| `twitch`            | Only `simulator` and `web` exist today.                                                                               |
| `type`            | `comment` \| `like` \| `gift` \| `follow` \| `share` \| `web.action` | There is no `join` type: joining a team is a comment (`RED`) or a `web.action` (below).                               |
| `externalEventId` | id, optional                                                         | The provider's own id. De-duplication uses `provider:externalEventId`, or `provider:eventId` without one.             |
| `actorId`         | id, optional                                                         | Who did it. CyberWorld ignores events without one.                                                                    |
| `actor`           | [ActorProfile](#actorprofile), optional                              | Display profile, already sanitised by the adapter. The gateway remembers it only if `actor.actorId` equals `actorId`. |
| `occurredAt`      | timestamp, optional                                                  | The provider's time. Not trusted to be synchronised.                                                                  |
| `receivedAt`      | timestamp                                                            | The gateway's time. The one we order by.                                                                              |
| `payload`         | JSON object                                                          | Depends on `type`. CyberWorld reads only the keys below.                                                              |

### ActorProfile

How a player looks to others: `{actorId, provider, displayName, avatar?}`.

- `displayName`: at most **20 Unicode code points**, trimmed, with control characters, line
  separators, zero-width and bidi-override characters removed (emoji joiners are kept). An empty
  result becomes `player-<last 4 of id>`.
- `avatar`: `{kind: 'generated', seed}` (an identicon derived from the seed, `seed` 1–64
  characters; the default, nothing personal is fetched) or `{kind: 'url', url}` (`https://` only,
  at most 300 characters; reserved for opt-in, moderated pictures).

### Payload by type

| `type`       | `payload`                                                                           | What CyberWorld does                                |
| ------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------- |
| `comment`    | `{text: string}`                                                                    | Parses a command (below); anything else is ignored. |
| `gift`       | `{giftId, giftName, coinValue, repeatCount, streakEnd}` (below)                     | A bounded strike, when `streakEnd` is `true`.       |
| `web.action` | `{action: 'join', team}` or `{action: 'attack' \| 'defend' \| 'shield', targetId?}` | The same actions, from a website player.            |
| `like`       | `{count: number}`                                                                   | Ignored in v1.                                      |
| `follow`     | `{}`                                                                                | Ignored in v1.                                      |
| `share`      | `{}`                                                                                | Ignored in v1.                                      |

#### `comment`

`text` is read only if it is at most **200 characters** and at most **6 words** after
normalisation (case, accents and punctuation do not matter). A command is a verb and, usually, a
target: `attack eu-e`, `ATK EUW`, `defend europe west`, `shield na`, `atac europe west!`. A verb
alone (`attack`) means "the best target for my team"; a bare `A` or `D` is too noisy and is
ignored. Targets are a region code, id or name (`EU-E`, `europe-east`, `Europe East`) or a group
(`EU`, `NA`, `SA`, `AF`, `ASIA`, `ME`, `OC`, …: the engine picks the weakest eligible region).
See the [CyberWorld actions](#cyberworld-actions) these commands produce.

<!-- example: live-event.comment -->
```json
{
  "schemaVersion": 1,
  "eventId": "sim-7-4",
  "externalEventId": "ext-7-4",
  "sessionId": "demo-7f3a",
  "provider": "simulator",
  "type": "comment",
  "actorId": "sim:ana-4f2a",
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  },
  "occurredAt": "2026-11-15T18:30:06.500Z",
  "receivedAt": "2026-11-15T18:30:06.500Z",
  "payload": {
    "text": "attack eu-e"
  }
}
```

Joining a team is also a comment: `RED`, `BLUE`, `join red`, `team blue` (and `roșu` / `albastru`).
It is locked for the round.

<!-- example: live-event.comment-join -->
```json
{
  "schemaVersion": 1,
  "eventId": "sim-7-1",
  "externalEventId": "ext-7-1",
  "sessionId": "demo-7f3a",
  "provider": "simulator",
  "type": "comment",
  "actorId": "sim:ana-4f2a",
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  },
  "occurredAt": "2026-11-15T18:30:03.000Z",
  "receivedAt": "2026-11-15T18:30:03.000Z",
  "payload": {
    "text": "RED"
  }
}
```

#### `gift`

| Field         | Type    | Limits                                                           |
| ------------- | ------- | ---------------------------------------------------------------- |
| `giftId`      | id      | 1–128 characters                                                 |
| `giftName`    | string  | 1–40 characters                                                  |
| `coinValue`   | integer | 0–10,000,000: the value of **one** unit, in the provider's coins |
| `repeatCount` | integer | 1–99,999, default 1: units in this streak                        |
| `streakEnd`   | boolean | default `true`: `true` when the streak is complete               |

The adapter collapses a streak into one event; the game ignores `streakEnd: false`, so a combo is
never counted twice. `coinValue` only picks a **tier** from the game's table (Probe at 1 coin up to
Orbital Strike at 10,000+; damage is fixed per tier, not proportional to spend, and capped by
per-player and per-team budgets). See the [gift rules for game authors](sdk/rules.md#3-gifts-may-strengthen-a-move-never-decide-the-match).

**Between rounds.** A host can hold a confirmed gift during the results screen and deliver it
when the next round opens. For example, if a streak ends while the winner of round one is on
screen, round two can receive one final gift event. Leave round one's result unchanged. Check
the new round's rules and caps before applying a move.

The standalone event gateway processes events when called. To test deferred delivery, finish
a round, advance to the next one, then submit the final event through the gateway twice with
the same provider and external event ID. Check that the second submission is rejected as a
duplicate and that the move affected the score at most once.

<!-- example: live-event.gift -->
```json
{
  "schemaVersion": 1,
  "eventId": "sim-7-16",
  "externalEventId": "ext-7-16",
  "sessionId": "demo-7f3a",
  "provider": "simulator",
  "type": "gift",
  "actorId": "sim:cora-3d17",
  "actor": {
    "actorId": "sim:cora-3d17",
    "provider": "simulator",
    "displayName": "Cora",
    "avatar": {
      "kind": "generated",
      "seed": "cora-3d17"
    }
  },
  "occurredAt": "2026-11-15T18:30:16.600Z",
  "receivedAt": "2026-11-15T18:30:16.600Z",
  "payload": {
    "giftId": "galaxy",
    "giftName": "Galaxy",
    "coinValue": 1000,
    "repeatCount": 1,
    "streakEnd": true
  }
}
```

A streak update, still counting (`streakEnd: false`): valid, accepted by the gateway, and ignored
by the game.

<!-- example: live-event.gift-streak-update -->
```json
{
  "schemaVersion": 1,
  "eventId": "sim-7-18",
  "externalEventId": "ext-7-18",
  "sessionId": "demo-7f3a",
  "provider": "simulator",
  "type": "gift",
  "actorId": "sim:cora-3d17",
  "actor": {
    "actorId": "sim:cora-3d17",
    "provider": "simulator",
    "displayName": "Cora",
    "avatar": {
      "kind": "generated",
      "seed": "cora-3d17"
    }
  },
  "occurredAt": "2026-11-15T18:30:18.600Z",
  "receivedAt": "2026-11-15T18:30:18.600Z",
  "payload": {
    "giftId": "heart",
    "giftName": "Heart",
    "coinValue": 5,
    "repeatCount": 3,
    "streakEnd": false
  }
}
```

#### `like` and `follow`

Valid events that CyberWorld v1 does not act on (the gateway counts them as `ignored`). `share`
has the same shape as `follow`.

<!-- example: live-event.like -->
```json
{
  "schemaVersion": 1,
  "eventId": "sim-7-19",
  "externalEventId": "ext-7-19",
  "sessionId": "demo-7f3a",
  "provider": "simulator",
  "type": "like",
  "actorId": "sim:ana-4f2a",
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  },
  "occurredAt": "2026-11-15T18:30:18.600Z",
  "receivedAt": "2026-11-15T18:30:18.600Z",
  "payload": {
    "count": 7
  }
}
```

<!-- example: live-event.follow -->
```json
{
  "schemaVersion": 1,
  "eventId": "sim-7-20",
  "externalEventId": "ext-7-20",
  "sessionId": "demo-7f3a",
  "provider": "simulator",
  "type": "follow",
  "actorId": "sim:cora-3d17",
  "actor": {
    "actorId": "sim:cora-3d17",
    "provider": "simulator",
    "displayName": "Cora",
    "avatar": {
      "kind": "generated",
      "seed": "cora-3d17"
    }
  },
  "occurredAt": "2026-11-15T18:30:18.600Z",
  "receivedAt": "2026-11-15T18:30:18.600Z",
  "payload": {}
}
```

#### `web.action`

Produced by the API when a website player acts (`POST /api/v1/sessions/:id/actions`); it goes
through the same gateway as chat. `provider` is `web`, `actorId` is `web:<uuid>`, and the
`Idempotency-Key` header becomes part of `externalEventId`, so a retried request is applied once.

<!-- example: live-event.web-action -->
```json
{
  "schemaVersion": 1,
  "eventId": "web-6",
  "externalEventId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9:k6",
  "sessionId": "demo-7f3a",
  "provider": "web",
  "type": "web.action",
  "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
  "actor": {
    "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
    "provider": "web",
    "displayName": "Bogdan",
    "avatar": {
      "kind": "generated",
      "seed": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9"
    }
  },
  "receivedAt": "2026-11-15T18:30:06.800Z",
  "payload": {
    "action": "defend",
    "targetId": "na-west"
  }
}
```

<!-- example: live-event.web-join -->
```json
{
  "schemaVersion": 1,
  "eventId": "web-2",
  "externalEventId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9:k2",
  "sessionId": "demo-7f3a",
  "provider": "web",
  "type": "web.action",
  "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
  "actor": {
    "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
    "provider": "web",
    "displayName": "Bogdan",
    "avatar": {
      "kind": "generated",
      "seed": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9"
    }
  },
  "receivedAt": "2026-11-15T18:30:04.000Z",
  "payload": {
    "action": "join",
    "team": "blue"
  }
}
```

### What the gateway does with an event

`validate → de-duplicate → rate-limit → map to actions → submit`. The answer to a provider is one
of:

| `status`    | Meaning                                                 | Extra fields                                                                     |
| ----------- | ------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `processed` | It mapped to one or more actions and they ran.          | `eventId`, `results`: an [ActionResult](#5-actionresult-and-reject-reasons) each |
| `ignored`   | Valid, but not a command (chat, likes, streak updates). | `eventId`                                                                        |
| `rejected`  | Refused before the game saw it.                         | `reason`: `invalid_schema`, `duplicate` or `rate_limited`; `eventId` if known    |

`rate_limited` is a per-actor token bucket (a burst of **5** events, then **1.5 per second**) keyed
by provider and actor by default. When a host sets `GatewayOptions.likeRateLimit`, each viewer
has a second bucket for like packets on that provider. A packet carrying ten taps consumes one
token. Ten separate packets consume ten tokens if available. The game's own scoring rules still
apply to the tap count. Gifts bypass both buckets and remain subject to game budgets.

## 4. GameAction

A validated command: intent + actor + target (`packages/event-contracts/src/game-action.ts`). The
gateway produces it with the game's `mapEvent`; nothing else may.

| Field           | Type                      | Notes                                                                                                                                                                                                |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion` | `1`                       |                                                                                                                                                                                                      |
| `actionId`      | id                        | **Idempotency key**: an accepted `actionId` is applied once per session. CyberWorld derives it from the event: `<provider>:<externalEventId or eventId>` (hashed if it would exceed 128 characters). |
| `sessionId`     | id                        |                                                                                                                                                                                                      |
| `actorId`       | id                        |                                                                                                                                                                                                      |
| `teamId`        | `red` \| `blue`, optional | CyberWorld does not use it: a player's team comes from the game state.                                                                                                                               |
| `type`          | string, at most 64        | `<gameId>.<action>`, matching `^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*$`.                                                                                                                                  |
| `targetId`      | id, optional              | Generic target. CyberWorld puts its target in `params`.                                                                                                                                              |
| `params`        | JSON object, optional     | Game-specific.                                                                                                                                                                                       |

### CyberWorld actions

| `type`                   | `params`                                     | Comes from                                         |
| ------------------------ | -------------------------------------------- | -------------------------------------------------- |
| `cyberworld.join_team`   | `{team: 'red' \| 'blue'}`                    | `RED` / `join red` comment, or `web.action` `join` |
| `cyberworld.attack`      | `{targetId?, group?, via?}`                  | `attack …` comment, or `web.action` `attack`       |
| `cyberworld.defend`      | `{targetId?, group?, via?}`                  | `defend …` comment, or `web.action` `defend`       |
| `cyberworld.shield`      | `{targetId?, group?, via?}`                  | `shield …` comment, or `web.action` `shield`       |
| `cyberworld.gift_strike` | `{giftId, giftName, coinValue, repeatCount}` | a `gift` event with `streakEnd: true`              |

For `attack`, `defend` and `shield`: `targetId` is a region id (1–64 characters), `group` a region
group such as `EU` (1–24 characters), `via` is `comment` or `web` (default `comment`); with
neither target the engine picks the best one for the player's team.

<!-- example: game-action.join -->
```json
{
  "schemaVersion": 1,
  "actionId": "simulator:ext-7-1",
  "sessionId": "demo-7f3a",
  "actorId": "sim:ana-4f2a",
  "type": "cyberworld.join_team",
  "params": {
    "team": "red"
  }
}
```

<!-- example: game-action.attack -->
```json
{
  "schemaVersion": 1,
  "actionId": "simulator:ext-7-4",
  "sessionId": "demo-7f3a",
  "actorId": "sim:ana-4f2a",
  "type": "cyberworld.attack",
  "params": {
    "targetId": "europe-east",
    "via": "comment"
  }
}
```

<!-- example: game-action.web-defend -->
```json
{
  "schemaVersion": 1,
  "actionId": "web:web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9:k6",
  "sessionId": "demo-7f3a",
  "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
  "type": "cyberworld.defend",
  "params": {
    "targetId": "na-west",
    "via": "web"
  }
}
```

<!-- example: game-action.gift-strike -->
```json
{
  "schemaVersion": 1,
  "actionId": "simulator:ext-7-16",
  "sessionId": "demo-7f3a",
  "actorId": "sim:cora-3d17",
  "type": "cyberworld.gift_strike",
  "params": {
    "giftId": "galaxy",
    "giftName": "Galaxy",
    "coinValue": 1000,
    "repeatCount": 1
  }
}
```

## 5. ActionResult and reject reasons

What the session answers for one action (`game-action.ts`).

| Field      | Type                               | Notes                                                                     |
| ---------- | ---------------------------------- | ------------------------------------------------------------------------- |
| `status`   | `accepted` \| `rejected`           |                                                                           |
| `actionId` | id                                 | Echoes the action's id (`invalid` if the action had none).                |
| `version`  | integer ≥ 0, `accepted` only       | The public state version after the action.                                |
| `reason`   | reject reason, `rejected` only     | Stable and machine-readable, for audit and metrics.                       |
| `message`  | string ≤ 200, `rejected`, optional | Human-readable detail from the game (for example `attack ready in 0.9s`). |

<!-- example: action-result.accepted -->
```json
{
  "status": "accepted",
  "actionId": "simulator:ext-7-4",
  "version": 5
}
```

<!-- example: action-result.cooldown -->
```json
{
  "status": "rejected",
  "actionId": "simulator:ext-7-5",
  "reason": "cooldown",
  "message": "attack ready in 0.9s"
}
```

<!-- example: action-result.duplicate -->
```json
{
  "status": "rejected",
  "actionId": "simulator:ext-7-4",
  "reason": "duplicate"
}
```

<!-- example: action-result.invalid-target -->
```json
{
  "status": "rejected",
  "actionId": "web:web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9:k6",
  "reason": "invalid_target",
  "message": "that region is not yours"
}
```

<!-- example: action-result.team-locked -->
```json
{
  "status": "rejected",
  "actionId": "simulator:ext-7-7",
  "reason": "team_locked",
  "message": "already on red"
}
```

The session checks, in order: schema → session → session running → duplicate → the game's own
rules. A refused action is **not** remembered, so a later retry with the same id is judged afresh;
only accepted ids count as duplicates (the session remembers the most recent 50,000).

### Reject reasons

| `reason`                 | Raised by              | When (and a CyberWorld message)                                                                                                                                                                                                                          |
| ------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `invalid_schema`         | gateway, session, game | The event or action does not match its schema, or the game's params are malformed (`team must be red or blue`, `malformed target`, `malformed gift`).                                                                                                    |
| `wrong_session`          | session                | `action.sessionId` is not this session.                                                                                                                                                                                                                  |
| `unknown_action`         | game                   | The action `type` is not one the game handles (for example `cyberworld.nuke`).                                                                                                                                                                           |
| `unauthorized`           | reserved               | Not produced by CyberWorld. Who may act is decided before an action exists: tokens at the API (`401`/`403`).                                                                                                                                             |
| `duplicate`              | gateway, session       | The event, or the accepted `actionId`, was already seen.                                                                                                                                                                                                 |
| `rate_limited`           | gateway, API           | The actor is over the per-actor budget. Reported as a gateway outcome (and HTTP `429`), not inside an `ActionResult`.                                                                                                                                    |
| `cooldown`               | game                   | The player's own cooldown: attack 1.2 s, defend 1.5 s, shield 30 s (`attack ready in 0.9s`).                                                                                                                                                             |
| `round_not_active`       | session, game          | The session is not `running`, or the round is `waiting` or `ended`.                                                                                                                                                                                      |
| `not_in_team`            | game                   | Only if auto-join is off (`type RED or BLUE first`). By default a player who acts without joining is put on the smaller team.                                                                                                                            |
| `team_locked`            | game                   | Trying to join the other team in the same round (`already on red`).                                                                                                                                                                                      |
| `invalid_target`         | game                   | `unknown region`, `that region is already yours`, `just captured: protected for a moment`, `not next to your territory`, `that region is not yours`, `already shielded`, `unknown region group`, `nothing within reach`, `you hold nothing to defend`, … |
| `insufficient_resources` | reserved               | Not produced by CyberWorld (gift budgets cap damage instead of refusing).                                                                                                                                                                                |
| `game_rejected`          | game                   | Catch-all for a game rule: `gifts are disabled`, `gift below the lowest tier`.                                                                                                                                                                           |

Rejections are counted by reason in the creator dashboard's health view.

## 6. GameEffect

A transient, presentational outcome: an animation, a sound, a toast (`effects.ts`). **Effects are
not state**: losing one never changes the score, and a client that connects late simply misses the
animation.

| Field      | Type                                    | Notes                                                                                         |
| ---------- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| `type`     | string, 1–64                            | Namespaced, for example `cyberworld.region_captured`.                                         |
| `targetId` | id, optional                            | The region hit, healed or shielded.                                                           |
| `sourceId` | id, optional                            | Where an attack arc starts: a friendly neighbouring region.                                   |
| `teamId`   | `red` \| `blue`, optional               |                                                                                               |
| `actorId`  | id, optional                            |                                                                                               |
| `actor`    | [ActorProfile](#actorprofile), optional | Who did it, so the map can show a nameplate. The gateway attaches it when it knows the actor. |
| `via`      | `comment` \| `gift` \| `web`, optional  | What triggered it.                                                                            |
| `amount`   | number 0–1,000,000, optional            | Damage or healing **actually applied after every cap**, never the amount requested.           |
| `giftTier` | integer 1–5, optional                   | When `via` is `gift`.                                                                         |
| `giftName` | string ≤ 40, optional                   |                                                                                               |
| `payload`  | JSON object, optional                   | Effect-specific extras.                                                                       |

Effects travel inside a [`game.effect`](#server--client) message, which carries the state
`version` they belong to.

### CyberWorld effects

| `type`                       | When                                        | Fields used                                                                                        | `payload`                                                                                                                      |
| ---------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `cyberworld.player_joined`   | A player is placed on a team.               | `teamId`, `actorId`, `actor`                                                                       |                                                                                                                                |
| `cyberworld.attack`          | A hit, from a comment, a click or a gift.   | `sourceId`, `targetId`, `teamId`, `actorId`, `via`, `amount`, and for gifts `giftTier`, `giftName` | `{blocked: true}` when a shield absorbed it (`amount` 0); `{splash: true}` on an Orbital Strike's hit on a neighbouring region |
| `cyberworld.region_captured` | A hit took a region to 0 integrity.         | `targetId`, `teamId` (the new owner), `actorId`, `via`                                             |                                                                                                                                |
| `cyberworld.defend`          | A region was repaired.                      | `targetId`, `teamId`, `actorId`, `via`, `amount` (integrity restored)                              |                                                                                                                                |
| `cyberworld.shield`          | A region was shielded (6 s).                | `targetId`, `teamId`, `actorId`, `via`                                                             |                                                                                                                                |
| `cyberworld.thanked`         | A gift the creator's gift rules only thank. | `teamId`, `actorId`, `via: 'gift'`, `giftTier`, `giftName`                                         |                                                                                                                                |
| `cyberworld.round_started`   | The round clock started.                    |                                                                                                    | `{round, endsAt}` (engine time, ms)                                                                                            |
| `cyberworld.round_ended`     | The round clock ran out.                    |                                                                                                    | `{round, winner: 'red' \| 'blue' \| 'draw', points: {red, blue}, control: {red, blue}}`                                        |

A gift can also repair (`cyberworld.defend` with `via: 'gift'`) or shield (`cyberworld.shield` with
`via: 'gift'`) when the creator's gift rules say so.

A capture produces two effects in the same message: the `cyberworld.attack` that landed the blow,
then `cyberworld.region_captured`.

<!-- example: effect.attack -->
```json
{
  "type": "cyberworld.attack",
  "sourceId": "central-asia",
  "targetId": "europe-east",
  "teamId": "red",
  "actorId": "sim:ana-4f2a",
  "via": "comment",
  "amount": 11,
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  }
}
```

A hit absorbed by a shield: `amount` is 0 and the payload says why.

<!-- example: effect.attack-blocked -->
```json
{
  "type": "cyberworld.attack",
  "sourceId": "europe-west",
  "targetId": "na-east",
  "teamId": "red",
  "actorId": "sim:ana-4f2a",
  "via": "comment",
  "amount": 0,
  "payload": {
    "blocked": true
  },
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  }
}
```

<!-- example: effect.region-captured -->
```json
{
  "type": "cyberworld.region_captured",
  "targetId": "europe-east",
  "teamId": "red",
  "actorId": "sim:ana-4f2a",
  "via": "comment",
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  }
}
```

<!-- example: effect.defend -->
```json
{
  "type": "cyberworld.defend",
  "targetId": "na-east",
  "teamId": "blue",
  "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
  "via": "web",
  "amount": 13.5,
  "actor": {
    "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
    "provider": "web",
    "displayName": "Bogdan",
    "avatar": {
      "kind": "generated",
      "seed": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9"
    }
  }
}
```

<!-- example: effect.shield -->
```json
{
  "type": "cyberworld.shield",
  "targetId": "na-east",
  "teamId": "blue",
  "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
  "via": "web",
  "actor": {
    "actorId": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9",
    "provider": "web",
    "displayName": "Bogdan",
    "avatar": {
      "kind": "generated",
      "seed": "web:6b0f2c1e-7d54-4c1a-9a43-0e5d8f6a21b9"
    }
  }
}
```

<!-- example: effect.thanked -->
```json
{
  "type": "cyberworld.thanked",
  "teamId": "red",
  "actorId": "sim:cora-3d17",
  "via": "gift",
  "giftTier": 1,
  "giftName": "Rose",
  "actor": {
    "actorId": "sim:cora-3d17",
    "provider": "simulator",
    "displayName": "Cora",
    "avatar": {
      "kind": "generated",
      "seed": "cora-3d17"
    }
  }
}
```

<!-- example: effect.player-joined -->
```json
{
  "type": "cyberworld.player_joined",
  "teamId": "red",
  "actorId": "sim:ana-4f2a",
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  }
}
```

A gift strike (tier 4 here) and, for a tier-5 Orbital Strike, the splash on a neighbouring region
(from the same damage budget; no `giftName`):

<!-- example: effect.gift-strike -->
```json
{
  "type": "cyberworld.attack",
  "sourceId": "africa-south",
  "targetId": "africa-north",
  "teamId": "red",
  "actorId": "sim:cora-3d17",
  "via": "gift",
  "amount": 60,
  "giftTier": 4,
  "giftName": "Galaxy",
  "actor": {
    "actorId": "sim:cora-3d17",
    "provider": "simulator",
    "displayName": "Cora",
    "avatar": {
      "kind": "generated",
      "seed": "cora-3d17"
    }
  }
}
```

<!-- example: effect.gift-splash -->
```json
{
  "type": "cyberworld.attack",
  "sourceId": "africa-north",
  "targetId": "africa-west",
  "teamId": "red",
  "actorId": "sim:cora-3d17",
  "via": "gift",
  "amount": 20,
  "giftTier": 5,
  "payload": {
    "splash": true
  },
  "actor": {
    "actorId": "sim:cora-3d17",
    "provider": "simulator",
    "displayName": "Cora",
    "avatar": {
      "kind": "generated",
      "seed": "cora-3d17"
    }
  }
}
```

<!-- example: effect.round-started -->
```json
{
  "type": "cyberworld.round_started",
  "payload": {
    "round": 1,
    "endsAt": 1794768300000
  }
}
```

<!-- example: effect.round-ended -->
```json
{
  "type": "cyberworld.round_ended",
  "payload": {
    "round": 1,
    "winner": "red",
    "points": {
      "red": 800,
      "blue": 400
    },
    "control": {
      "red": 7171,
      "blue": 3629
    }
  }
}
```

## 7. Realtime protocol

The [protocol schemas](../packages/event-contracts/src/protocol.ts) define client and
server messages. Start with a snapshot, apply consecutive deltas and request a new snapshot
if a version is missing. Use backoff when reconnecting.

`GET /realtime?sessionId=<id>&token=<any token of that session>`. The server sends, in order:

1. a `session.snapshot` (the full state),
2. a `session.settings` (how to present the session, e.g. calm mode),
3. a `leaderboard.updated` for `round` and one for `daily`,
4. then the live stream: `state.delta`, `game.effect`, `scoreboard.updated`, `session.status`,
   `leaderboard.updated` (at most once a second, only when it changed), `session.settings` (when
   the creator changes a setting), `actors.updated` (when the creator hides or shows a player) and
   `action.refused` (when a chat command did nothing, so the stream can say why).

All messages are JSON text frames with a `type`. Every message has `schemaVersion: 1` and
`sessionId`; the fields beyond that depend on the type. Messages that describe the state
(`session.snapshot`, `state.delta`, `game.effect`, `scoreboard.updated`) also carry `version`,
`serverTime` and `engineTime`.

### Server → client

| `type`                | Sent when                                                                     | Key fields                                                                                                                                             | Sent today?                                   |
| --------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `session.snapshot`    | On connect, on `resync.request`, and on a new round.                          | `version`, `status`, `state`, `actors?`                                                                                                                | yes                                           |
| `state.delta`         | The public state changed.                                                     | `version`, `previousVersion`, `changes`                                                                                                                | yes                                           |
| `game.effect`         | The game emitted effects.                                                     | `version`, `effects[]`                                                                                                                                 | yes                                           |
| `scoreboard.updated`  | The score changed.                                                            | `version`, `scores`: `{[team]: number}`                                                                                                                | yes                                           |
| `session.status`      | The lifecycle changed.                                                        | `status`, `engineTime`                                                                                                                                 | yes                                           |
| `leaderboard.updated` | A board changed (at most once a second) and on connect.                       | `scope`: `round` \| `daily`, `dayKey?`, `entries[]` (at most 50)                                                                                       | yes                                           |
| `action.result`       | (reserved)                                                                    | `result`: an [ActionResult](#5-actionresult-and-reject-reasons)                                                                                        | no: results come back in the REST response    |
| `connection.health`   | (reserved)                                                                    | `providers[]`: `{provider, status: 'connected' \| 'degraded' \| 'disconnected'}`                                                                       | no: the creator dashboard reads `GET …/admin` |
| `session.settings`    | On connect and resync (after the snapshot), and when the creator changes one. | `calm`: boolean (calm mode, plan §12.3); `giftGuide?`: what gifts do; an empty list means no gift guide on screen; `commands?`: the chat words to show | yes                                           |
| `session.camera`      | Game camera composition on connect, resync or settings update.                | `camera` with position, size, shape, frame and source.                                                                                                 | yes                                           |
| `session.audio`       | A game's presentation settings on connect, resync or a settings update.       | `broadcast` with `language` (ro/en), `soundEffects` and `giftVoice` (booleans)                                                                         | yes                                           |
| `session.gift`        | Once per validated, non-duplicate gift received while a game is running.      | `giftName` (empty for an unnamed gift). Triggers the game's gift accent and thanks.                                                                    | yes                                           |
| `actors.updated`      | The creator hid or showed a player.                                           | `actors[]` (1–64): profiles that replace any cached copy                                                                                               | yes                                           |
| `action.refused`      | A viewer's chat command did nothing (once per viewer and reason per 15 s).    | `actor`, `reason`, `message?`, `teamId?`                                                                                                               | yes                                           |

`status` is one of `lobby`, `running`, `paused`, `ended`, `interrupted` (the engine restarted and
could not restore the session; clients must say so rather than show stale data).

<!-- example: server.session-snapshot -->
```json
{
  "type": "session.snapshot",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "version": 15,
  "serverTime": "2026-11-15T18:30:24.100Z",
  "engineTime": 1794767424100,
  "status": "running",
  "state": {
    "round": {
      "index": 1,
      "phase": "active",
      "startedAt": 1794767400000,
      "endsAt": 1794768300000,
      "winner": null
    },
    "regions": {
      "europe-east": {
        "owner": "red",
        "integrity": 70,
        "shieldUntil": null,
        "protectedUntil": 1794767426600,
        "conquerorId": "sim:ana-4f2a"
      },
      "europe-west": {
        "owner": "red",
        "integrity": 80,
        "shieldUntil": null,
        "protectedUntil": null,
        "conquerorId": null
      },
      "na-east": {
        "owner": "blue",
        "integrity": 93.5,
        "shieldUntil": 1794767426600,
        "protectedUntil": null,
        "conquerorId": null
      }
    },
    "teams": {
      "red": {
        "players": 2,
        "points": 800
      },
      "blue": {
        "players": 1,
        "points": 400
      }
    }
  },
  "actors": [
    {
      "actorId": "sim:ana-4f2a",
      "provider": "simulator",
      "displayName": "Ana",
      "avatar": {
        "kind": "generated",
        "seed": "ana-4f2a"
      }
    },
    {
      "actorId": "sim:cora-3d17",
      "provider": "simulator",
      "displayName": "Cora",
      "avatar": {
        "kind": "generated",
        "seed": "cora-3d17"
      }
    }
  ]
}
```

The snapshot above shows 3 of the 16 regions; the real one carries them all
([CyberWorld public state](#8-cyberworld-public-state)). A delta lists what changed, here a
capture: the region's owner, integrity, protection and conqueror, and both teams' points.

<!-- example: server.state-delta -->
```json
{
  "type": "state.delta",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "version": 11,
  "previousVersion": 10,
  "changes": [
    {
      "op": "replace",
      "path": "/regions/europe-east/owner",
      "value": "red"
    },
    {
      "op": "replace",
      "path": "/regions/europe-east/integrity",
      "value": 70
    },
    {
      "op": "replace",
      "path": "/regions/europe-east/protectedUntil",
      "value": 1794767426600
    },
    {
      "op": "replace",
      "path": "/regions/europe-east/conquerorId",
      "value": "sim:ana-4f2a"
    },
    {
      "op": "replace",
      "path": "/teams/red/points",
      "value": 700
    },
    {
      "op": "replace",
      "path": "/teams/blue/points",
      "value": 500
    }
  ],
  "serverTime": "2026-11-15T18:30:14.600Z",
  "engineTime": 1794767414600
}
```

<!-- example: server.game-effect -->
```json
{
  "type": "game.effect",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "version": 5,
  "serverTime": "2026-11-15T18:30:06.500Z",
  "engineTime": 1794767406500,
  "effects": [
    {
      "type": "cyberworld.attack",
      "sourceId": "central-asia",
      "targetId": "europe-east",
      "teamId": "red",
      "actorId": "sim:ana-4f2a",
      "via": "comment",
      "amount": 11,
      "actor": {
        "actorId": "sim:ana-4f2a",
        "provider": "simulator",
        "displayName": "Ana",
        "avatar": {
          "kind": "generated",
          "seed": "ana-4f2a"
        }
      }
    }
  ]
}
```

<!-- example: server.scoreboard-updated -->
```json
{
  "type": "scoreboard.updated",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "version": 11,
  "serverTime": "2026-11-15T18:30:14.600Z",
  "engineTime": 1794767414600,
  "scores": {
    "red": 700,
    "blue": 500
  }
}
```

<!-- example: server.session-status -->
```json
{
  "type": "session.status",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "status": "paused",
  "serverTime": "2026-11-15T18:45:24.100Z",
  "engineTime": 1794768324100
}
```

`leaderboard.updated` ranks players by damage **applied after caps** (`damage`, with `giftDamage`
showing how much of it came from gifts), then `hits` and `captures`. `daily` boards also carry
`dayKey`, a `YYYY-MM-DD` date in the session's reset time zone.

<!-- example: server.leaderboard-updated -->
```json
{
  "type": "leaderboard.updated",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "serverTime": "2026-11-15T18:30:24.100Z",
  "scope": "round",
  "entries": [
    {
      "rank": 1,
      "actor": {
        "actorId": "sim:cora-3d17",
        "provider": "simulator",
        "displayName": "Cora",
        "avatar": {
          "kind": "generated",
          "seed": "cora-3d17"
        }
      },
      "damage": 153,
      "hits": 7,
      "giftDamage": 120,
      "captures": 1
    },
    {
      "rank": 2,
      "actor": {
        "actorId": "sim:ana-4f2a",
        "provider": "simulator",
        "displayName": "Ana",
        "avatar": {
          "kind": "generated",
          "seed": "ana-4f2a"
        }
      },
      "damage": 47,
      "hits": 4,
      "giftDamage": 0,
      "captures": 1
    }
  ]
}
```

Reserved messages, defined in the contract but not sent yet:

<!-- example: server.action-result -->
```json
{
  "type": "action.result",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "serverTime": "2026-11-15T18:30:06.500Z",
  "result": {
    "status": "accepted",
    "actionId": "simulator:ext-7-4",
    "version": 5
  }
}
```

<!-- example: server.connection-health -->
```json
{
  "type": "connection.health",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "serverTime": "2026-11-15T18:30:24.100Z",
  "providers": [
    {
      "provider": "simulator",
      "status": "connected"
    },
    {
      "provider": "web",
      "status": "connected"
    }
  ]
}
```

`session.settings` says how to present the session as the creator set it. With `calm: true`,
clients cut the big effects: no screen shake, no gift banners, fewer arcs and damage numbers, sound
turned down. It is presentation only; the game plays on unchanged. It is a separate message, not a
snapshot field, so clients built before it simply ignore it. Fields added later will be optional.

`commands?` lists the chat commands whose word differs from the one the game's texts use: the ones
the creator renamed, and the ones whose default is shorter than the game's own word. Each is
`{ id, word, was }`: show `word` (upper case) wherever a text names one of `was` in capitals.
Absent when every command keeps its word (ADR-020, "Addendum: chat commands").
The settings message supports up to 32 renamed commands per game. Consumers that
validate a 12-entry maximum should update their schema before using a larger list.
The length limit for each command word remains 12 characters.

<!-- example: server.session-settings -->
```json
{
  "type": "session.settings",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "serverTime": "2026-11-15T18:30:24.100Z",
  "calm": true
}
```

`actors.updated` replaces profiles a client may already have cached, including names already on
screen. A creator who hides a player sends the anonymous stand-in for that id (the id stays, so
scores and "this is you" keep working); showing them again sends the real profile.

<!-- example: server.actors-updated -->
```json
{
  "type": "actors.updated",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "serverTime": "2026-11-15T18:30:24.100Z",
  "actors": [
    {
      "actorId": "sim:dana-88e1",
      "provider": "simulator",
      "displayName": "hidden player",
      "avatar": {
        "kind": "generated",
        "seed": "hidden"
      }
    }
  ]
}
```

`action.refused` says why a viewer's chat command did nothing, for the stream to show: typing
`BLUE` while on Red (`team_locked`, with the team in `teamId`), a command before joining
(`not_in_team`), between rounds (`round_not_active`), a region out of reach (`invalid_target`) or
too soon (`cooldown`). Rate limits and duplicates are not explained. It is sent at most once per
viewer and reason every 15 seconds, and a hidden viewer appears as the anonymous stand-in. Website
players get the result of their own actions in the REST response instead.

<!-- example: server.action-refused -->
```json
{
  "type": "action.refused",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "serverTime": "2026-11-15T18:30:06.800Z",
  "actor": {
    "actorId": "sim:ana-4f2a",
    "provider": "simulator",
    "displayName": "Ana",
    "avatar": {
      "kind": "generated",
      "seed": "ana-4f2a"
    }
  },
  "reason": "team_locked",
  "message": "already on red",
  "teamId": "red"
}
```

### Client → server

A client can ask for a fresh snapshot and say how it is drawn; **nothing a client sends changes
state**. Messages over **4 KB** close the connection (`1009`).

| `type`           | Fields                                                                   | What the server does                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resync.request` | `lastVersion?`, `reason?`: `gap` \| `reconnect` \| `invalid_state`       | Replies with a fresh `session.snapshot`.                                                                                                                                                 |
| `client.ack`     | `version`                                                                | Accepted and ignored for now.                                                                                                                                                            |
| `client.view`    | `frameWidth`, `frameHeight`, `windowWidth`, `windowHeight`, `pixelRatio` | From a stream overlay: kept for the creator's dashboard, which warns when the overlay is drawn too small to look sharp (under 700 device pixels across). Ignored from other connections. |

<!-- example: client.resync-request -->
```json
{
  "type": "resync.request",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "lastVersion": 15,
  "reason": "gap"
}
```

<!-- example: client.ack -->
```json
{
  "type": "client.ack",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "version": 15
}
```

<!-- example: client.view -->
```json
{
  "type": "client.view",
  "schemaVersion": 1,
  "sessionId": "demo-7f3a",
  "frameWidth": 1080,
  "frameHeight": 1920,
  "windowWidth": 540,
  "windowHeight": 960,
  "pixelRatio": 2
}
```

### Versions, deltas and resync

- `version` increases **exactly when the public state changes**. Changes that clients cannot see
  (cooldowns, gift budgets) do not bump it; effects carry the current version.
- A `state.delta` has `previousVersion < version` and `changes`, a list of JSON-Patch-style
  operations on the public state: `{op: 'add' | 'replace', path, value}` and `{op: 'remove', path}`.
  Paths are JSON Pointers (`/regions/europe-east/owner`), with `~` written `~0` and `/` written
  `~1` inside a key. Apply them in order.
- A client applies a delta only if `previousVersion` equals the version it holds. On a gap it sends
  `resync.request` and takes the snapshot that comes back. `applyPatch` and `diffState` in
  `@platform/event-contracts` are the reference implementation.
- A new round sends a fresh `session.snapshot` (the state is replaced, not patched).
- A client that falls more than 1 MB behind is dropped and recovers by reconnecting.

### Engine time

`engineTime` is the session's clock in milliseconds: wall time minus the time spent paused. Every
timestamp inside the state (`round.endsAt`, `shieldUntil`, `protectedUntil`) is on this clock, so a
client can show "6 s of shield left" as `shieldUntil - engineNow`. Between messages it
extrapolates from the last `engineTime` while the status is `running` and holds it still while
`paused`; that is what `RealtimeClient.engineNow()` does. A round timer therefore survives pauses,
restarts and clock differences between the server and the browser. `engineTime` is optional in the
schema only for older servers; this server always sends it.

For local animation, the [3D stage](sdk/3d.md#frame-timing) supplies a separate visual
clock. Use `engineNow()` for shared countdowns even if the display changes refresh rate.

### Actors in the snapshot

The state names players by id only (a region's `conquerorId`). The snapshot carries `actors`: the
profiles those ids refer to, at most **64**, so a client that connects late can still draw the
conqueror's flag and name. Changes after that carry their actor on the effect that caused them.

### Close codes

| Code   | Meaning                                                                        | Client should                       |
| ------ | ------------------------------------------------------------------------------ | ----------------------------------- |
| `1001` | The server is shutting down.                                                   | reconnect with backoff              |
| `1009` | A client message was over 4 KB.                                                | stop sending large messages         |
| `4001` | Tokens were rotated by the creator.                                            | fetch a fresh token, then reconnect |
| `4401` | Unauthorized: bad, expired or revoked token, or an unknown session.            | get a fresh token                   |
| `4403` | The page's origin is not allowed.                                              | not retry: fix the deployment       |
| `4429` | Too many open connections from one address (`MAX_SOCKETS_PER_IP`, default 32). | back off                            |

## 8. CyberWorld public state

The snapshot's `state` contains the fields below. Deltas update those fields. Cooldowns,
gift budgets, per-player data and pace counters stay on the server.

| Field                       | Type                                | Notes                                                             |
| --------------------------- | ----------------------------------- | ----------------------------------------------------------------- |
| `round.index`               | integer ≥ 1                         | Increases every round.                                            |
| `round.phase`               | `waiting` \| `active` \| `ended`    | `waiting` until the first engine tick after the session starts.   |
| `round.startedAt`, `endsAt` | engine ms, or `null`                | `null` while `waiting`.                                           |
| `round.winner`              | `red` \| `blue` \| `draw` \| `null` | `null` until the round ends.                                      |
| `regions`                   | `{[regionId]: Region}`              | All 16, keyed by id.                                              |
| `teams.red`, `teams.blue`   | `{players, points}`                 | `points` is 100 per region held.                                  |
| `control`                   | `{red, blue}`, optional             | Only once the round has ended: region-seconds held, the tiebreak. |

A **Region** is `{owner, integrity, shieldUntil, protectedUntil, conquerorId}`:

| Field            | Type                         | Notes                                                                 |
| ---------------- | ---------------------------- | --------------------------------------------------------------------- |
| `owner`          | `red` \| `blue` \| `neutral` |                                                                       |
| `integrity`      | number 0–100, one decimal    | At 0 the region changes hands and restarts at 70.                     |
| `shieldUntil`    | engine ms, or `null`         | While in the future the region ignores comment damage.                |
| `protectedUntil` | engine ms, or `null`         | A freshly captured region cannot be attacked until then (12 s).       |
| `conquerorId`    | actor id, or `null`          | Who landed the capturing blow; look it up in the snapshot's `actors`. |

The 16 region ids, with the short codes players type: `na-west` (NA-W), `na-east` (NA-E),
`central-america` (CAM), `sa-north` (SA-N), `sa-south` (SA-S), `europe-north` (EU-N),
`europe-west` (EU-W), `europe-east` (EU-E), `africa-north` (AF-N), `africa-west` (AF-W),
`africa-south` (AF-S), `middle-east` (MEA), `central-asia` (CAS), `south-asia` (SAS),
`east-asia` (EAS), `sea-oceania` (SEA).

A state mid-round, trimmed to 3 regions of 16: Europe East was just captured by red (protected for
a few more seconds) and Na East is shielded.

<!-- example: state.running -->
```json
{
  "round": {
    "index": 1,
    "phase": "active",
    "startedAt": 1794767400000,
    "endsAt": 1794768300000,
    "winner": null
  },
  "regions": {
    "europe-east": {
      "owner": "red",
      "integrity": 70,
      "shieldUntil": null,
      "protectedUntil": 1794767426600,
      "conquerorId": "sim:ana-4f2a"
    },
    "europe-west": {
      "owner": "red",
      "integrity": 80,
      "shieldUntil": null,
      "protectedUntil": null,
      "conquerorId": null
    },
    "na-east": {
      "owner": "blue",
      "integrity": 93.5,
      "shieldUntil": 1794767426600,
      "protectedUntil": null,
      "conquerorId": null
    }
  },
  "teams": {
    "red": {
      "players": 2,
      "points": 800
    },
    "blue": {
      "players": 1,
      "points": 400
    }
  }
}
```

After the round ends: `phase` is `ended`, `winner` is set and `control` appears.

<!-- example: state.ended -->
```json
{
  "round": {
    "index": 1,
    "phase": "ended",
    "startedAt": 1794767400000,
    "endsAt": 1794768300000,
    "winner": "red"
  },
  "regions": {
    "europe-east": {
      "owner": "red",
      "integrity": 70,
      "shieldUntil": null,
      "protectedUntil": null,
      "conquerorId": "sim:ana-4f2a"
    },
    "europe-west": {
      "owner": "red",
      "integrity": 80,
      "shieldUntil": null,
      "protectedUntil": null,
      "conquerorId": null
    },
    "na-east": {
      "owner": "blue",
      "integrity": 93.5,
      "shieldUntil": null,
      "protectedUntil": null,
      "conquerorId": null
    }
  },
  "teams": {
    "red": {
      "players": 2,
      "points": 800
    },
    "blue": {
      "players": 1,
      "points": 400
    }
  },
  "control": {
    "red": 7171,
    "blue": 3629
  }
}
```

## 9. Limits at a glance

| What                                          | Limit                                                                   |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| Ids (`eventId`, `actionId`, `actorId`, …)     | 1–128 characters                                                        |
| Action `type`                                 | at most 64 characters, `<gameId>.<action>`                              |
| Display name                                  | at most 20 code points after sanitising                                 |
| Avatar seed / url                             | seed 1–64 characters; url `https://`, at most 300                       |
| Chat command                                  | `text` at most 200 characters and 6 words                               |
| Gift `giftName` / `coinValue` / `repeatCount` | 1–40 characters / 0–10,000,000 / 1–99,999                               |
| Effect `type` / `amount` / `giftTier`         | 1–64 characters / 0–1,000,000 / 1–5                                     |
| Reject `message`                              | at most 200 characters                                                  |
| Rate limit (chat and clicks, per actor)       | burst of 5, then 1.5 per second; gifts exempt                           |
| De-duplication memory                         | the last 100,000 events (gateway), 50,000 accepted action ids (session) |
| `actors` in a snapshot                        | at most 64                                                              |
| `leaderboard.updated` `entries`               | at most 50 in the schema; the server sends the top 10                   |
| Client → server message                       | 4 KB (`1009`)                                                           |
| REST request body                             | 16 KB (`413`)                                                           |
| A slow client                                 | dropped after 1 MB of unsent backlog; it reconnects and resyncs         |

## 10. Keeping this page honest

Use the [event contracts](../packages/event-contracts/src/index.ts) to check your examples.
Call `safeParse` with the parsed JSON on `LiveEventSchema`, `GameActionSchema`,
`ActionResultSchema` or `GameEffectSchema` as appropriate. For a full socket message,
use `ServerMessageSchema` or `ClientMessageSchema`. Check the parsed result for added or
dropped fields. Validate game-specific state separately using your game's own rules.

Run `pnpm --filter @platform/event-contracts test` to run the contract tests. When a limit
or default changes, update the corresponding table and examples together.
