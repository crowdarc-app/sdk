# Build your first game: Tug of War

You will write **Tug of War**, the starter game in [`games/starter`](../../games/starter), from an
empty folder to a full simulated LIVE. Every block of code below is the starter's real code, so if
you copy the starter you have exactly what this page builds.

**The rules, as a viewer hears them on stream:**

- Type `RED` or `BLUE` to pick a side for the round (or just start pulling: you join the smaller
  team).
- Type `pull` to pull the marker towards your side. Once every 1.5 seconds counts; spamming does
  not help.
- Reach the win line (100) and your team wins at once. Otherwise, after 90 seconds, the side the
  marker is on wins.
- The smaller team's pulls count more (up to double), so a bigger team does not win by size alone.
- A gift is a strong pull: 4, 6 or 8 by tier, never more, at most once every 10 seconds per
  player. A second gift sooner is thanked on screen but adds nothing. The game is fully playable
  without gifts.
- On the website or in the app, the same moves are buttons.

**You need:** Node 22 or later and pnpm, inside this repository (the SDK packages are not published
yet, so a game lives in the monorepo under `games/`).

**Contents:** [0 Set up](#0-set-up) · [1 Manifest](#1-describe-the-game-the-manifest) ·
[2 State](#2-design-the-state) · [3 Config](#3-put-every-number-in-a-config) ·
[4 Chat commands](#4-read-chat-commands) · [5 Names and ids](#5-name-your-actions-and-effects) ·
[6 mapEvent](#6-turn-live-events-into-actions) · [7 Validate](#7-check-every-action) ·
[8 Reduce](#8-apply-an-action) · [9 Time](#9-let-time-pass) ·
[10 Views](#10-score-public-state-and-definegame) · [11 Unit tests](#11-unit-test-the-rules) ·
[12 Simulator](#12-play-a-whole-match-in-the-simulator) · [13 Run it](#13-run-it) ·
[14 Make it yours](#14-make-it-yours)

## 0. Set up

Create `games/<your-game>` with a `package.json`. A game module depends only on the SDK and
the contracts (and zod, to check payloads); the runtime, gateway and simulator are for tests:

<!-- snippet: games/starter/package.json -->
```json
{
  "name": "@games/starter",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": "./src/index.ts",
    "./hosted": "./src/hosted.ts"
  },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json",
    "test": "vitest run",
    "sim": "node sim/cli.ts",
    "replay": "node sim/replay-cli.ts > scene/replay.json && biome format --write scene/replay.json"
  },
  "dependencies": {
    "@platform/event-contracts": "workspace:*",
    "@platform/game-sdk": "workspace:*",
    "@platform/scene-kit": "workspace:*",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@platform/event-gateway": "workspace:*",
    "@platform/game-runtime": "workspace:*",
    "@platform/simulator": "workspace:*"
  }
}
```

Tug of War also has an arcade module, the platform's rich renderer for its own games: the `./arcade` export, the second `tsc`, and
`@platform/arcade-kit`, `@platform/scene-kit` and `pixi.js` are for it. Your game does not need
them; it is drawn by its scene.

And a `tsconfig.json` that extends the repository's strict settings:

<!-- snippet: games/starter/tsconfig.json -->
```json
{
  "extends": "../../tsconfig.base.json",
  "include": ["src", "sim"]
}
```

Run `pnpm install` once at the repository root so the workspace links your package.

The files you will write:

```text
games/starter/
  src/manifest.ts     what the game is and can do
  src/state.ts        the state, private and public
  src/config.ts       every number the rules use
  src/commands.ts     reading chat
  src/game.ts         the game module: mapEvent, validate, reduce, tick, views
  src/index.ts        what the package exports
  src/*.test.ts       unit tests on the rules
  sim/script.ts       what simulated viewers type
  sim/run-match.ts    one headless match through the real pipeline
  sim/match.test.ts   full-match tests
  sim/cli.ts          `pnpm sim`: one match, printed
```

## 1. Describe the game: the manifest

The manifest says what your game is and what it can do. Declare only what is true: the platform
computes from it where the game can run, and review checks the claims.

<!-- snippet: games/starter/src/manifest.ts#manifest -->
```ts
/**
 * What the game is and what it can do (ADR-018). The platform validates this once, in
 * `defineGame`, and computes from it where the game can run: website, mobile, overlay, cloud.
 */
export const MANIFEST: GameManifest = {
  schemaVersion: 1,
  gameId: 'tug-of-war',
  name: 'Tug of War',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'CrowdArc' },
  // Declare only what your renderer really supports (there is no renderer SDK yet, see
  // docs/sdk/proposals.md): a landscape website page and the 9:16 overlay.
  renderers: ['web', 'overlay-vertical'],
  supportedInputTypes: ['comment', 'gift', 'web.action'],
  capabilities: ['realtime-state', 'teams', 'rounds'],
  // A LIVE is played by typing in chat. Gifts and the website only add to it.
  requiredEvents: ['comment'],
  display: {
    supportsPortrait: true,
    supportsLandscape: true,
    overlay: true,
    mobileWebView: true,
    // Not tested with the render worker, so not claimed.
    cloudRender: false,
  },
  render: { targetFps: 30, preferredAspectRatio: '9:16' },
  modes: { websitePlay: true, mobilePlay: true, liveOverlay: true, cloudRender: false },
  // What a creator can change (src/settings.ts). Checked by `defineGame` like the rest.
  settings: SETTINGS,
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};
```

- `gameId` is kebab-case and prefixes every action and effect type (`tug-of-war.pull`).
- `supportedInputTypes` lists what the game accepts; `requiredEvents` what it cannot be played
  without. Likes, follows and shares are left out: they do nothing here.
- `display` and `modes` must agree with `renderers` and the inputs: website and mobile play need
  `web.action`; the overlay needs `overlay-vertical` and portrait; cloud render needs the overlay.
  `defineGame` refuses a contradiction with a message that says what to change.
- `settings` describes what a creator can change; it is written in
  [step 3](#3-put-every-number-in-a-config).

`compatibility(MANIFEST).summary` for this manifest is
`Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)`.

## 2. Design the state

Decide what the server must remember, and which part of it every screen needs.

<!-- snippet: games/starter/src/state.ts#state -->
```ts
export type RoundPhase = 'waiting' | 'active' | 'ended';

export interface RoundState {
  index: number;
  phase: RoundPhase;
  /** Engine time (ms) the round started and will end, once it is active. */
  startedAt: number | null;
  endsAt: number | null;
  winner: TeamId | 'draw' | null;
}

/** Private, per player. Never sent to clients. */
export interface PlayerState {
  team: TeamId;
  /** Engine time (ms) of the earliest next pull and the earliest next gift that counts. */
  nextPullAt: number;
  nextGiftAt: number;
}

/** The authoritative state. Plain JSON only: no classes, no `undefined`, no `Date`, no `Map`. */
export interface TugOfWarState {
  round: RoundState;
  /** The marker: 0 is the centre, positive is towards red, negative towards blue. */
  rope: number;
  teamSize: Record<TeamId, number>;
  /** Pulls that moved the marker, per team, this round. */
  pulls: Record<TeamId, number>;
  /** By actor id. Joining is per round. */
  players: Record<string, PlayerState>;
  /**
   * Gift boosts (ADR-034), absent until a gift starts one: until when (engine ms) a team's pulls
   * count double (`surge`) or half (`anchor`, kept on the team it holds back).
   */
  boosts?: { surge: Record<TeamId, number>; anchor: Record<TeamId, number> };
}

/**
 * What every client sees (website, overlay, Mobile LIVE). A `type`, not an `interface`, so it is
 * assignable to the `Record<string, unknown>` that `publicState` returns without a cast.
 */
export type TugOfWarPublicState = {
  round: RoundState;
  rope: number;
  winAt: number;
  /** Whether gifts pull harder in this match (a setting): the stream's gift guide shows only then. */
  gifts: boolean;
  teams: Record<TeamId, { players: number; pulls: number }>;
};
```

- **Plain JSON only.** The state is diffed, sent, saved and restored. No classes, `Map`, `Set`,
  `Date` or `undefined` values; use `null` for "none".
- **Times are engine times** (`ctx.now`), in ms. They stand still while the match is paused.
- **Players by `actorId`, never by name.** No display name or avatar belongs in the state: the
  platform attaches profiles to effects, which is how hiding a player reaches every screen.
- **Public is a projection.** Cooldowns and gift timers stay private; clients get teams, the
  marker and the round.

## 3. Put every number in a config

Rules read their numbers from one object, so a match can be tuned (or a test can switch gifts off)
without touching the rules.

<!-- snippet: games/starter/src/config.ts#config -->
```ts
import type { GiftActionSpec, GiftRule } from '@platform/event-contracts';

/**
 * What a gift can do in Tug of War (ADR-034): the creator picks which gift does which in the
 * "What gifts do" setting. Every one is bounded: a gift pull is at most 8 (about four comment
 * pulls), a surge or an anchor lasts at most 10 seconds, and each player's gifts count once per
 * `gifts.cooldownMs` whatever they trigger.
 */
export const GIFT_ACTIONS: readonly GiftActionSpec[] = [
  {
    id: 'pull',
    label: 'Pull',
    help: 'Moves the marker towards the gifter’s team.',
    size: 'medium',
    amount: { label: 'Pull strength', min: 1, max: 8, step: 1, default: 4 },
  },
  {
    id: 'surge',
    label: 'Team surge',
    help: 'For a few seconds, every pull from the gifter’s team counts double.',
    size: 'big',
    amount: { label: 'Seconds', min: 3, max: 10, step: 1, default: 5, unit: 's' },
  },
  {
    id: 'anchor',
    label: 'Anchor',
    help: 'For a few seconds, the other team’s pulls count half.',
    size: 'big',
    amount: { label: 'Seconds', min: 3, max: 10, step: 1, default: 5, unit: 's' },
  },
];

/** The game's own rules: a bigger gift pulls harder, by a fixed step (never by what was spent). */
export const DEFAULT_GIFT_RULES: readonly GiftRule[] = [
  { when: { coinsFrom: 1, coinsTo: 99 }, do: 'pull', amount: 4 },
  { when: { coinsFrom: 100, coinsTo: 999 }, do: 'pull', amount: 6 },
  { when: { coinsFrom: 1_000 }, do: 'pull', amount: 8 },
];

/** Every number the rules use, in one place, so a match can be tuned without touching the rules. */
export interface TugOfWarConfig {
  /** How long a round lasts if nobody reaches the win line. */
  roundMs: number;
  /** The marker position that wins at once, on either side of the centre (0). */
  winAt: number;
  /** A chat or website pull moves the marker `min`..`max`, once per `cooldownMs` per player. */
  pull: { min: number; max: number; cooldownMs: number };
  /** Most a smaller team's pulls are multiplied by, so a bigger team does not win by size alone. */
  underdogMaxBonus: number;
  /**
   * What each gift does (`rules`, the creator's gift rules over `GIFT_ACTIONS`), at most once per
   * `cooldownMs` per player; a gift sent sooner, or with no rule, is thanked on screen and does
   * nothing else. `enabled: false` turns gifts off: the game must still play fully without them.
   */
  gifts: { enabled: boolean; cooldownMs: number; rules: readonly GiftRule[] };
}

export const DEFAULT_CONFIG: TugOfWarConfig = {
  roundMs: 90_000,
  winAt: 100,
  pull: { min: 1, max: 3, cooldownMs: 1_500 },
  underdogMaxBonus: 2,
  gifts: {
    enabled: true,
    cooldownMs: 10_000,
    rules: DEFAULT_GIFT_RULES,
  },
};
```

Notice what the gift numbers say: a gift is worth a fixed amount by tier (not proportional to the
coins), and at most one gift per player counts every 10 seconds. That is how gifts can strengthen a
move without ever deciding the match ([rules.md](rules.md#3-gifts-may-strengthen-a-move-never-decide-the-match)).

### Let the creator change some of them

A creator sets up the game before going LIVE. Pick the few numbers worth a choice, describe them
in plain words, and turn the creator's values into your config. The platform checks the values
against this description (range, steps, options), draws the settings form from it, and adds its own
settings, such as the pause between rounds:

<!-- snippet: games/starter/src/settings.ts#settings -->
```ts
/**
 * What a creator can change, in plain words (ADR-020). The platform checks a creator's values
 * against this description, draws the settings form from it, and adds its own settings (the pause
 * between rounds). Every default is `DEFAULT_CONFIG`, so default settings play as before.
 */
export const SETTINGS: SettingsSpec = {
  fields: [
    {
      key: 'roundSec',
      label: 'Round length',
      help: 'How long a round lasts if neither team reaches the win line first.',
      group: 'Rounds',
      type: 'duration',
      min: 30,
      max: 300,
      step: 15,
      display: 'seconds',
      default: 90,
    },
    {
      key: 'winLine',
      label: 'Win line',
      help: 'How far a team must pull the marker to win the round at once.',
      group: 'Rules',
      type: 'number',
      min: 50,
      max: 200,
      step: 10,
      display: 'slider',
      default: 100,
    },
    {
      key: 'pullStrength',
      label: 'Pull strength',
      help: 'How far one pull moves the marker.',
      group: 'Rules',
      type: 'choice',
      display: 'segmented',
      options: [
        { value: 'light', label: 'Light' },
        { value: 'normal', label: 'Normal' },
        { value: 'strong', label: 'Strong' },
      ],
      default: 'normal',
    },
    {
      key: 'helpSmallerTeam',
      label: 'Help the smaller team',
      help: 'Pulls from the smaller team count up to twice as much, so a bigger team does not win by size alone.',
      group: 'Rules',
      type: 'toggle',
      default: true,
    },
    {
      key: 'giftPower',
      label: 'Gifts pull harder',
      help: 'Off: gifts are still thanked on screen, but only chat and website pulls move the marker.',
      group: 'Gifts',
      type: 'toggle',
      default: true,
    },
    {
      key: 'giftRules',
      label: 'What gifts do',
      help: 'Pick which gift does what. A rule for one gift wins over a coin range. Each viewer’s gifts count once every 10 seconds.',
      group: 'Gifts',
      type: 'gifts',
      actions: [...GIFT_ACTIONS],
      default: [...DEFAULT_GIFT_RULES],
    },
    chatCommandsField([
      { id: 'red', label: 'Join the Red crew', words: ['rosu'], args: true },
      { id: 'blue', label: 'Join the Blue crew', words: ['albastru'], args: true },
      { id: 'pull', label: 'Pull the rope', words: ['heave', 'tug', 'trage'], args: true },
    ]),
  ],
};

const PULLS: Record<string, TugOfWarConfig['pull']> = {
  light: { ...DEFAULT_CONFIG.pull, min: 1, max: 2 },
  normal: DEFAULT_CONFIG.pull,
  strong: { ...DEFAULT_CONFIG.pull, min: 2, max: 5 },
};

/** The config of one match, from a creator's checked values (all present, as the platform passes them). */
export function configFromSettings(values: Readonly<SettingValues>): Partial<TugOfWarConfig> {
  const { roundSec, winLine } = values;
  return {
    roundMs: typeof roundSec === 'number' ? roundSec * 1_000 : DEFAULT_CONFIG.roundMs,
    winAt: typeof winLine === 'number' ? winLine : DEFAULT_CONFIG.winAt,
    pull: PULLS[String(values.pullStrength)] ?? DEFAULT_CONFIG.pull,
    underdogMaxBonus: values.helpSmallerTeam === false ? 1 : DEFAULT_CONFIG.underdogMaxBonus,
    gifts: {
      ...DEFAULT_CONFIG.gifts,
      enabled: values.giftPower !== false,
      // Always there when the platform calls; a caller that leaves it out gets the game's own.
      rules: Array.isArray(values.giftRules) ? giftRulesOf(values.giftRules) : DEFAULT_GIFT_RULES,
    },
  };
}
```

Each default is the config's default, so a match with default settings plays exactly as before.
Choices map to sets of numbers (`light`, `normal`, `strong`) instead of exposing the numbers: a
creator should never have to know what "pull min 2, max 5" means.

**What gifts do** is a setting too):
the `gifts` field declares what a gift can do in Tug of War (`GIFT_ACTIONS` in `config.ts`: a pull
of 1–8, a Team surge, an Anchor), and its default rules are the old tiers by coins, so default gifts
pull exactly as before. The creator can make a Rose a Team surge, or let big gifts only say thank
you; the reducer asks `resolveGift(config.gifts.rules, gift, GIFT_ACTIONS)` what a gift does and
keeps its own limit (one counted gift per player every 10 s). The stream's gift guide is built from
the same rules. The manifest points at it
(`settings: SETTINGS`), and the game the platform builds for each match is one line:

<!-- snippet: games/starter/src/configurable.ts#configurable -->
```ts
/**
 * The game as the platform builds it for each match: `create` receives every setting, already
 * checked against `MANIFEST.settings` (defaults filled in), and returns the game module.
 */
export const tugOfWar: ConfigurableGame<TugOfWarState> = {
  manifest: MANIFEST,
  create: (values) => createTugOfWar(configFromSettings(values)),
};
```

Write a test that the defaults give `DEFAULT_CONFIG` and that each option changes what it says
(`games/starter/src/settings.test.ts`).

## 4. Read chat commands

Chat is noisy. Read commands strictly so ordinary chat never counts as a move.
For configurable vocabulary, use one `chatCommandsField` with up to 32 entries.
Keep the most important actions easy to find and test renamed commands in play.

<!-- snippet: games/starter/src/commands.ts#commands -->
```ts
export type Command = { kind: 'join'; team: TeamId } | { kind: 'pull' };

const TEAMS: Record<string, TeamId> = { RED: 'red', BLUE: 'blue' };
const PULL_WORDS = new Set(['PULL', 'HEAVE', 'TUG']);

/** Upper case, accents and punctuation removed, split into words: `Pull!!` -> `['PULL']`. */
function words(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Read a chat message as a command, or `null`. Strict on purpose: ordinary chat ("gg", "who is
 * winning?") must never count as a move.
 *
 * - `RED`, `blue`, `join red`, `team blue`: join a team for this round.
 * - `pull`, `PULL!`, `heave`, `pull pull pull`: one pull (repeating the word does not pull twice).
 */
export function parseCommand(text: unknown): Command | null {
  if (typeof text !== 'string' || text.length > 100) return null;
  const w = words(text);
  if (w.length === 0 || w.length > 3) return null;
  const [first = '', second = ''] = w;
  const team = TEAMS[w.length === 1 ? first : second];
  if (team && (w.length === 1 || (w.length === 2 && (first === 'JOIN' || first === 'TEAM')))) {
    return { kind: 'join', team };
  }
  return w.every((word) => PULL_WORDS.has(word)) ? { kind: 'pull' } : null;
}
```

## 5. Name your actions and effects

From here on, everything is in `src/game.ts`. It starts with what it uses: the contracts, the SDK,
zod and your own files.

<!-- snippet: games/starter/src/game.ts#imports -->
```ts
import {
  type GameAction,
  type GameEffect,
  GIFT_THANKS,
  GiftPayloadSchema,
  giftSizeOf,
  giftTierOf,
  type LiveEvent,
  type RejectReason,
  type ResolvedGift,
  resolveGift,
  type TeamId,
  TeamIdSchema,
} from '@platform/event-contracts';
import {
  defineGame,
  deriveSeed,
  type GameModule,
  type ReduceResult,
  type ValidationResult,
} from '@platform/game-sdk';
import { z } from 'zod';
import { parseCommand } from './commands.ts';
import { DEFAULT_CONFIG, GIFT_ACTIONS, type TugOfWarConfig } from './config.ts';
import { MANIFEST } from './manifest.ts';
import type { PlayerState, TugOfWarPublicState, TugOfWarState } from './state.ts';
```

Action and effect types are `<gameId>.<name>`. Keep them in one place:

<!-- snippet: games/starter/src/game.ts#names -->
```ts
/** Action and effect types are namespaced with the game id: `<gameId>.<name>`. */
export const ACTIONS = {
  join: 'tug-of-war.join',
  pull: 'tug-of-war.pull',
  gift: 'tug-of-war.gift_pull',
} as const;

export const EFFECTS = {
  joined: 'tug-of-war.joined',
  pulled: 'tug-of-war.pulled',
  /** A gift sent while that player's gift strength was used up: thanked, but no extra pull. */
  cheered: 'tug-of-war.cheered',
  /** A gift started a team surge (`amount`: seconds): that team's pulls count double. */
  surged: 'tug-of-war.surged',
  /** A gift dropped an anchor on the other team (`amount`: seconds): its pulls count half. */
  anchored: 'tug-of-war.anchored',
  roundStarted: 'tug-of-war.round_started',
  roundEnded: 'tug-of-war.round_ended',
} as const;
```

Every action needs an `actionId`, the idempotency key the session applies at most once. Derive it
from the provider's own event id, so a provider that delivers the same event twice produces the
same action and it counts once:

<!-- snippet: games/starter/src/game.ts#action-id -->
```ts
/**
 * One stable action id per provider event: a provider that delivers the same event twice gives
 * the same id, and the session applies an action id at most once. Ids are at most 128 characters.
 */
export function actionIdFor(event: LiveEvent): string {
  const raw = `${event.provider}:${event.externalEventId ?? event.eventId}`;
  return raw.length <= 128 ? raw : `${event.provider}:h${deriveSeed(0, raw).toString(36)}`;
}
```

(`deriveSeed` is the SDK's stable 32-bit hash; it is used here only to shorten an over-long id.
An `actionIdFor` in the SDK itself is [proposal P8](proposals.md#p8-actionidfor-in-the-sdk).)

## 6. Turn LIVE events into actions

`mapEvent` is where chat, gifts and the website become one game. It is pure and stateless: it
reads the event and returns actions, and the rules decide later whether they are allowed.

<!-- snippet: games/starter/src/game.ts#map-event -->
```ts
mapEvent(event) {
  if (!event.actorId) return [];
  const base = {
    schemaVersion: 1 as const,
    actionId: actionIdFor(event),
    sessionId: event.sessionId,
    actorId: event.actorId,
  };
  const join = (team: TeamId): GameAction => ({ ...base, type: ACTIONS.join, teamId: team });
  const pull = (via: 'comment' | 'web'): GameAction => ({
    ...base,
    type: ACTIONS.pull,
    params: { via },
  });

  switch (event.type) {
    case 'comment': {
      const command = parseCommand(event.payload.text);
      if (!command) return [];
      return [command.kind === 'join' ? join(command.team) : pull('comment')];
    }
    case 'web.action': {
      const web = WebActionSchema.safeParse(event.payload);
      if (!web.success) return [];
      return [web.data.action === 'join' ? join(web.data.team) : pull('web')];
    }
    case 'gift': {
      // A streak of cheap gifts arrives as updates; only the final one counts, once.
      const gift = GiftPayloadSchema.safeParse(event.payload);
      if (!gift.success || !gift.data.streakEnd) return [];
      const { giftId, giftName, coinValue } = gift.data;
      return [{ ...base, type: ACTIONS.gift, params: { giftId, giftName, coinValue } }];
    }
    default:
      return []; // likes, follows and shares do not move the rope
  }
},
```

- A chat `pull` and a website `{ action: 'pull' }` become the **same** action; only `params.via`
  says where it came from (for the effect, not for the rules).
- A streak of cheap gifts arrives as several events; act on the final one only (`streakEnd`).
- Events without an `actorId` and the types you do not use return `[]`.
- `event.actor` (the display profile) is there, but do not copy it into actions or state.

## 7. Check every action

An action is untrusted input, even one your `mapEvent` built: anything can call
`session.submit`. So check its shape first:

<!-- snippet: games/starter/src/game.ts#intents -->
```ts
/** What a website player may send as a `web.action` payload. Anything else is ignored. */
const WebActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('join'), team: TeamIdSchema }),
  z.strictObject({ action: z.literal('pull') }),
]);

const PullParamsSchema = z.strictObject({ via: z.enum(['comment', 'web']) });
const GiftParamsSchema = z.strictObject({
  /** The provider's gift id: a rule for one gift matches it (or else the name). */
  giftId: z.string().min(1).max(128).optional(),
  giftName: z.string().min(1).max(40),
  coinValue: z.number().int().min(0),
});

/** An action, read and checked for shape. State is not looked at yet. */
type Intent =
  | { kind: 'join'; team: TeamId }
  | { kind: 'pull'; via: 'comment' | 'web' }
  | { kind: 'gift'; giftId?: string; giftName: string; coinValue: number };

type Refusal = Extract<ValidationResult, { ok: false }>;

const refuse = (reason: RejectReason, message?: string): Refusal => ({
  ok: false,
  reason,
  message,
});
const OK: ValidationResult = { ok: true };

/**
 * The platform's gift tier (1 coin, 10, 100, ...) on a gift's effect, so every screen sizes its
 * reaction the same way. It changes nothing in the game: the pull is the game's own tier table.
 * Spread before `giftName`: effects keep `GameEffectSchema`'s key order, so a sandboxed copy of
 * the game (whose effects that schema parses) sends byte-identical messages.
 */
function tierOf(coinValue: number): { giftTier?: 1 | 2 | 3 | 4 | 5 } {
  const tier = giftTierOf(coinValue);
  return tier === null ? {} : { giftTier: tier };
}

/**
 * Actions are untrusted input, even the ones `mapEvent` builds: anything can call
 * `session.submit`. So the shape is checked again here, before any rule.
 */
function readIntent(action: GameAction): Intent | Refusal {
  switch (action.type) {
    case ACTIONS.join:
      return action.teamId
        ? { kind: 'join', team: action.teamId }
        : refuse('invalid_schema', 'join needs a team');
    case ACTIONS.pull: {
      const p = PullParamsSchema.safeParse(action.params ?? { via: 'comment' });
      return p.success ? { kind: 'pull', via: p.data.via } : refuse('invalid_schema');
    }
    case ACTIONS.gift: {
      const p = GiftParamsSchema.safeParse(action.params);
      return p.success ? { kind: 'gift', ...p.data } : refuse('invalid_schema');
    }
    default:
      return refuse('unknown_action');
  }
}
```

Then check it against the state. A refusal is a `RejectReason` from the fixed list, plus a short
message the player can read; it never throws.

<!-- snippet: games/starter/src/game.ts#validate -->
```ts
validateAction(ctx, action) {
  const s = ctx.state;
  if (s.round.phase !== 'active') return refuse('round_not_active', 'wait for the next round');
  const intent = readIntent(action);
  if ('ok' in intent) return intent;
  const player = s.players[action.actorId];

  switch (intent.kind) {
    case 'join':
      return player && player.team !== intent.team
        ? refuse('team_locked', `you are on ${player.team} until the round ends`)
        : OK;
    case 'pull':
      return player && player.nextPullAt > ctx.now
        ? refuse(
            'cooldown',
            `pull again in ${Math.ceil((player.nextPullAt - ctx.now) / 100) / 10}s`,
          )
        : OK;
    case 'gift':
      // Every gift is at least thanked; what else it does is the reducer's business.
      return config.gifts.enabled ? OK : refuse('game_rejected', 'gifts are off in this match');
  }
},
```

Pick the closest reason: `round_not_active`, `cooldown`, `team_locked`, `invalid_target`,
`not_in_team`, `insufficient_resources`; `game_rejected` with a message for anything else.

## 8. Apply an action

The rules are small pure functions inside the factory, closed over the config:

<!-- snippet: games/starter/src/game.ts#rules -->
```ts
const other = (team: TeamId): TeamId => (team === 'red' ? 'blue' : 'red');
/** One decimal, so small multiplied pulls are not rounded away. */
const tenth = (x: number) => Math.round(x * 10) / 10;

/**
 * What a gift does in this match: the creator's rule for it (ADR-034), or a thank-you when no
 * rule covers it. Worked out here from the gift, never taken from the action's params.
 */
const giftOf = (g: { giftId?: string; giftName: string; coinValue: number }): ResolvedGift =>
  resolveGift(
    config.gifts.rules,
    { giftId: g.giftId ?? '', giftName: g.giftName, coinValue: g.coinValue },
    GIFT_ACTIONS,
  ) ?? { action: GIFT_THANKS, amount: 0, size: giftSizeOf(g.coinValue), rule: -1 };

/** A surge doubles a team's pulls; an anchor on it halves them (both 1 when none is on). */
const boostOf = (s: TugOfWarState, team: TeamId, now: number): number =>
  ((s.boosts?.surge[team] ?? 0) > now ? 2 : 1) * ((s.boosts?.anchor[team] ?? 0) > now ? 0.5 : 1);

/** Start (or extend) a surge for `team`, or an anchor on it, until `until`. */
const withBoost = (
  s: TugOfWarState,
  kind: 'surge' | 'anchor',
  team: TeamId,
  until: number,
): TugOfWarState => {
  const boosts = s.boosts ?? { surge: { red: 0, blue: 0 }, anchor: { red: 0, blue: 0 } };
  const now = boosts[kind];
  return {
    ...s,
    boosts: { ...boosts, [kind]: { ...now, [team]: Math.max(now[team], until) } },
  };
};

/** A newcomer who did not pick a team joins the smaller one (red on a tie). */
const smallerTeam = (s: TugOfWarState): TeamId =>
  s.teamSize.red <= s.teamSize.blue ? 'red' : 'blue';

/** Pulls from the smaller team count more, up to a cap: a big team does not win by size alone. */
const underdog = (s: TugOfWarState, team: TeamId): number => {
  const ratio = s.teamSize[other(team)] / Math.max(1, s.teamSize[team]);
  return Math.min(config.underdogMaxBonus, Math.max(1, ratio));
};

/** Move the marker towards `team`, never past a win line. `moved` is what really moved. */
const pullRope = (s: TugOfWarState, team: TeamId, strength: number) => {
  const wanted = s.rope + (team === 'red' ? strength : -strength);
  const rope = tenth(Math.max(-config.winAt, Math.min(config.winAt, wanted)));
  const pulls = { ...s.pulls, [team]: s.pulls[team] + 1 };
  return { state: { ...s, rope, pulls }, moved: tenth(Math.abs(rope - s.rope)) };
};

const endRound = (s: TugOfWarState, effects: GameEffect[]): TugOfWarState => {
  const winner = s.rope > 0 ? 'red' : s.rope < 0 ? 'blue' : 'draw';
  effects.push({
    type: EFFECTS.roundEnded,
    payload: { round: s.round.index, winner, rope: s.rope },
  });
  return { ...s, round: { ...s.round, phase: 'ended', winner } };
};
```

`reduceAction` is only called after `validateAction` said `ok` for the same action and state. It
returns a **new** state (copy on write: spread what changes, keep the rest) and the effects to show:

<!-- snippet: games/starter/src/game.ts#reduce -->
```ts
reduceAction(ctx, action): ReduceResult<TugOfWarState> {
  // The runtime only calls this after validateAction said ok for the same ctx and action.
  const intent = readIntent(action);
  if ('ok' in intent) return { state: ctx.state };
  const { actorId } = action;
  const effects: GameEffect[] = [];
  let s: TugOfWarState = ctx.state;

  // First move of a player: join them (the team they named, else the smaller one).
  let player = s.players[actorId];
  if (!player) {
    const team = intent.kind === 'join' ? intent.team : smallerTeam(s);
    player = { team, nextPullAt: 0, nextGiftAt: 0 };
    s = {
      ...s,
      players: { ...s.players, [actorId]: player },
      teamSize: { ...s.teamSize, [team]: s.teamSize[team] + 1 },
    };
    effects.push({ type: EFFECTS.joined, teamId: team, actorId });
  }
  if (intent.kind === 'join') return { state: s, effects };
  const { team } = player;

  const hit = intent.kind === 'gift' ? giftOf(intent) : null;
  if (intent.kind === 'gift' && (player.nextGiftAt > ctx.now || hit?.action === GIFT_THANKS)) {
    // Bounded: a second gift within the cooldown is thanked on screen and adds nothing; so is
    // a gift the creator's rules only thank.
    effects.push({
      type: EFFECTS.cheered,
      teamId: team,
      actorId,
      via: 'gift',
      ...tierOf(intent.coinValue),
      giftName: intent.giftName,
    });
    return { state: s, effects };
  }

  if (intent.kind === 'gift' && (hit?.action === 'surge' || hit?.action === 'anchor')) {
    const kind = hit.action;
    const on = kind === 'surge' ? team : other(team);
    s = withBoost(s, kind, on, ctx.now + hit.amount * 1_000);
    s = {
      ...s,
      players: {
        ...s.players,
        [actorId]: { ...player, nextGiftAt: ctx.now + config.gifts.cooldownMs },
      },
    };
    effects.push({
      type: kind === 'surge' ? EFFECTS.surged : EFFECTS.anchored,
      teamId: team,
      actorId,
      via: 'gift',
      amount: hit.amount,
      ...tierOf(intent.coinValue),
      giftName: intent.giftName,
    });
    return { state: s, effects };
  }

  const strength =
    intent.kind === 'gift' ? (hit?.amount ?? 0) : ctx.rng.int(config.pull.min, config.pull.max);
  const pulled = pullRope(s, team, strength * underdog(s, team) * boostOf(s, team, ctx.now));
  const next: PlayerState =
    intent.kind === 'gift'
      ? { ...player, nextGiftAt: ctx.now + config.gifts.cooldownMs }
      : { ...player, nextPullAt: ctx.now + config.pull.cooldownMs };
  s = { ...pulled.state, players: { ...pulled.state.players, [actorId]: next } };
  effects.push({
    type: EFFECTS.pulled,
    teamId: team,
    actorId,
    via: intent.kind === 'gift' ? 'gift' : intent.via,
    amount: pulled.moved,
    ...(intent.kind === 'gift' && { ...tierOf(intent.coinValue), giftName: intent.giftName }),
  });

  if (Math.abs(s.rope) >= config.winAt) s = endRound(s, effects);
  return { state: s, effects };
},
```

- The random pull (1 to 3) comes from `ctx.rng`, never `Math.random()`.
- The effect's `amount` is what the marker really moved after every cap, not what was asked.
- A gift on cooldown is still accepted (so it can be thanked on screen) but changes nothing.

## 9. Let time pass

`createInitialState` makes each round; `previous` is the last one, here only to count rounds:

<!-- snippet: games/starter/src/game.ts#initial-state -->
```ts
createInitialState(_seed, previous) {
  return {
    round: {
      index: (previous?.round.index ?? 0) + 1,
      phase: 'waiting',
      startedAt: null,
      endsAt: null,
      winner: null,
    },
    rope: 0,
    teamSize: { red: 0, blue: 0 },
    pulls: { red: 0, blue: 0 },
    players: {},
  };
},
```

`tick` runs about every 250 ms while the match runs. Here it opens the round on the first tick
and ends it at the deadline:

<!-- snippet: games/starter/src/game.ts#tick -->
```ts
tick(ctx) {
  const s = ctx.state;
  if (s.round.phase === 'waiting') {
    const endsAt = ctx.now + config.roundMs;
    return {
      state: { ...s, round: { ...s.round, phase: 'active', startedAt: ctx.now, endsAt } },
      effects: [{ type: EFFECTS.roundStarted, payload: { round: s.round.index, endsAt } }],
    };
  }
  if (s.round.phase === 'active' && s.round.endsAt !== null && ctx.now >= s.round.endsAt) {
    const effects: GameEffect[] = [];
    return { state: endRound(s, effects), effects };
  }
  // Nothing to do: hand back the same object, so the runtime has nothing to diff or send.
  return { state: s };
},
```

Returning the very same state object when nothing changed matters: the session then has nothing to
diff and sends nothing.

Then tell the platform where the round is. The host reads `round` after every step: when it says
`ended`, it waits for the pause between rounds and starts the next one; the dashboard and the match
summary read it too:

<!-- snippet: games/starter/src/game.ts#round -->
```ts
// Where the round is, whatever the state looks like: the host waits for the recap and starts
// the next round when this says `ended` (SDK proposal P4).
round: (s) => ({
  index: s.round.index,
  phase: s.round.phase,
  winner: s.round.winner,
  endsAt: s.round.endsAt,
}),
```

## 10. Score, public state and defineGame

<!-- snippet: games/starter/src/game.ts#views -->
```ts
score(s) {
  // How far past the centre line each team has the marker.
  return { red: Math.max(0, s.rope), blue: Math.max(0, -s.rope) };
},

publicState(s): TugOfWarPublicState {
  // Players, cooldowns and gift timers stay on the server.
  return {
    round: s.round,
    rope: s.rope,
    winAt: config.winAt,
    gifts: config.gifts.enabled,
    teams: {
      red: { players: s.teamSize.red, pulls: s.pulls.red },
      blue: { players: s.teamSize.blue, pulls: s.pulls.blue },
    },
  };
},
```

and at the end of the factory:

<!-- snippet: games/starter/src/game.ts#define -->
```ts
// Validates the manifest and the module's shape once, and freezes it.
return defineGame(module);
```

`defineGame` validates the manifest and checks that every required function is there, then
freezes the module. A broken manifest fails here, at start-up, naming the field.

## 11. Unit-test the rules

Use `applyAction`, which runs parse → validate → reduce exactly as the session does, on states you
build yourself. Helpers first:

<!-- snippet: games/starter/src/game.test.ts#unit-helpers -->
```ts
import {
  compatibility,
  type GameAction,
  type GameEffect,
  GameEffectSchema,
  type GiftRule,
  type LiveEvent,
  type TeamId,
} from '@platform/event-contracts';
import { GameSession } from '@platform/game-runtime';
import { applyAction, createContext } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from './config.ts';
import { ACTIONS, actionIdFor, createTugOfWar, EFFECTS } from './game.ts';
import { MANIFEST } from './manifest.ts';
import type { TugOfWarState } from './state.ts';

const SESSION = 'test-session';
const game = createTugOfWar();

let seq = 0;
const action = (actorId: string, type: string, extra: Partial<GameAction> = {}): GameAction => ({
  schemaVersion: 1,
  actionId: `a${++seq}`,
  sessionId: SESSION,
  actorId,
  type,
  ...extra,
});
const pull = (actorId: string) => action(actorId, ACTIONS.pull, { params: { via: 'comment' } });
const join = (actorId: string, team: TeamId) => action(actorId, ACTIONS.join, { teamId: team });
const gift = (actorId: string, coinValue: number) =>
  action(actorId, ACTIONS.gift, { params: { giftName: 'Crown', coinValue } });

/** Run the game's `tick` directly, as the runtime would at engine time `now`. */
function tick(state: TugOfWarState, now: number, g = game) {
  if (!g.tick) throw new Error('the game has no tick');
  return g.tick(createContext(SESSION, state, now, 1, `tick:${now}`));
}

/** A round that has just opened at engine time 0. */
const opened = (g = game) => tick(g.createInitialState(1), 0, g).state;

/** Parse -> validate -> reduce, exactly as the session does it, without a session. */
const apply = (state: TugOfWarState, a: unknown, now = 1_000, g = game) =>
  applyAction(g, { sessionId: SESSION, state, now, sessionSeed: 1, action: a });

/** Apply and insist it was accepted; returns the new state and its effects. */
function accept(state: TugOfWarState, a: unknown, now = 1_000, g = game) {
  const outcome = apply(state, a, now, g);
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome;
}
```

then one behaviour per test:

<!-- snippet: games/starter/src/game.test.ts#unit-pull -->
```ts
it('moves the marker towards the puller, once per cooldown', () => {
  const red = accept(opened(), join('ana', 'red')).state;

  const first = accept(red, pull('ana'), 1_000);
  expect(first.state.rope).toBeGreaterThanOrEqual(1);
  expect(first.state.rope).toBeLessThanOrEqual(3);
  expect(first.effects).toEqual([
    {
      type: EFFECTS.pulled,
      teamId: 'red',
      actorId: 'ana',
      via: 'comment',
      amount: first.state.rope,
    },
  ]);

  // Spamming does not help: the next pull counts 1.5 s later.
  expect(apply(first.state, pull('ana'), 2_000)).toMatchObject({
    status: 'rejected',
    reason: 'cooldown',
    message: 'pull again in 0.5s',
  });
  expect(apply(first.state, pull('ana'), 2_500).status).toBe('accepted');
});
```

The starter's tests also cover the round lifecycle, auto-join, team lock, the underdog bonus, gift
tiers and cooldowns, gifts switched off, a fairness scenario (one heavy gifter against three active
players), malformed input, purity (a deep-frozen state, same input, same output), and `mapEvent`.
See [testing.md](testing.md) for what each one proves.

## 12. Play a whole match in the simulator

Say what simulated viewers type:

<!-- snippet: games/starter/sim/script.ts#script -->
```ts
/**
 * What simulated viewers type in chat: the platform's `Audience` decides who speaks and when, and
 * adds likes, gifts and ordinary chatter on its own. The variety (case, punctuation, synonyms) is
 * what real chat looks like, so the command parser is tested against it.
 */
export function tugOfWarScript(options: { skipJoin?: number } = {}): AudienceScript {
  const skipJoin = options.skipJoin ?? 0.25;
  return {
    join(rng, viewer) {
      // Some viewers never pick a team and just start pulling (they are auto-joined).
      if (rng.next() < skipJoin) return null;
      return viewer.team === 'red'
        ? rng.pick(['RED', 'red', 'join red', 'Red!'])
        : rng.pick(['BLUE', 'blue', 'team blue', 'Blue!!']);
    },
    act(rng) {
      return rng.pick(['PULL', 'pull', 'Pull!', 'pull pull', 'HEAVE', 'tug']);
    },
  };
}
```

Then wire the real pipeline on a fake clock: an `Audience`, the `EventGateway` and a
`GameSession`, ticking every 250 ms like the server, with a client replica that applies every delta:

<!-- snippet: games/starter/sim/run-match.ts -->
```ts
import {
  applyPatch,
  type LiveEvent,
  type ServerMessage,
  ServerMessageSchema,
  type TeamId,
} from '@platform/event-contracts';
import { EventGateway, type GatewayStats } from '@platform/event-gateway';
import { GameSession } from '@platform/game-runtime';
import { Audience, withDuplicates, withReordering } from '@platform/simulator';
import type { TugOfWarConfig } from '../src/config.ts';
import { createTugOfWar } from '../src/game.ts';
import type { TugOfWarPublicState, TugOfWarState } from '../src/state.ts';
import { tugOfWarScript } from './script.ts';

/**
 * One complete match with no UI and no network, on a simulated clock, through the same pieces the
 * server runs: simulated audience -> event gateway -> session -> game. It also plays a client: it
 * applies every delta to the first snapshot, as the website and overlay do, so a test can check
 * that a client ends exactly where the server did.
 */
export interface MatchOptions {
  seed: number;
  viewers: number;
  /** Average events per second from the whole audience (chat, likes, gifts). */
  eventsPerSecond: number;
  config?: Partial<TugOfWarConfig>;
  /** Share of a gifting viewer's events that are gifts (the simulator's default is 0.04). */
  giftShare?: number;
  /** How often the engine ticks (the server's default is 250 ms). */
  tickMs?: number;
  /** Share of events delivered twice, as a reconnecting provider would (default 0). */
  duplicates?: number;
  /** Neighbour-swap window for out-of-order delivery (default 0: in order). */
  reorderWindow?: number;
}

export interface MatchReport {
  phase: string;
  winner: TeamId | 'draw' | null;
  rope: number;
  /** Engine time from the start of the round to its end. */
  durationMs: number;
  events: number;
  injectedDuplicates: number;
  /** Server messages by type. */
  messages: Record<string, number>;
  /** Messages that do not match the protocol schema (a client would drop them). */
  invalidMessages: string[];
  gateway: GatewayStats;
  /** The client's copy of the public state, rebuilt from the snapshot and every delta. */
  replica: Record<string, unknown>;
  /** Deltas whose `previousVersion` did not follow on from the client's version. */
  deltaGaps: number;
  version: number;
  finalView: TugOfWarPublicState;
}

export function runMatch(o: MatchOptions): MatchReport {
  let now = Date.UTC(2026, 10, 17, 18, 0, 0);
  const clock = () => now;
  const sessionId = `sim-${o.seed}`;
  const game = createTugOfWar(o.config);

  // The gateway remembers display profiles and adds them to effects on the way out.
  let gateway: EventGateway | undefined;
  const session = new GameSession<TugOfWarState>({
    sessionId,
    game,
    seed: o.seed,
    clock,
    decorateEffect: (effect) => gateway?.decorate(effect) ?? effect,
  });
  const gw = new EventGateway({ session, game, clock });
  gateway = gw;
  const audience = new Audience({
    seed: o.seed,
    sessionId,
    viewers: o.viewers,
    eventsPerSecond: o.eventsPerSecond,
    script: tugOfWarScript(),
    giftShare: o.giftShare,
  });

  // A client replica, kept up to date exactly as a browser would keep it.
  const replica = { state: session.snapshot().state as Record<string, unknown>, version: 0 };
  let deltaGaps = 0;
  const messages: Record<string, number> = {};
  const invalidMessages: string[] = [];
  session.subscribe((m: ServerMessage) => {
    messages[m.type] = (messages[m.type] ?? 0) + 1;
    const check = ServerMessageSchema.safeParse(m);
    if (!check.success) invalidMessages.push(`${m.type}: ${check.error.issues[0]?.message}`);
    if (m.type === 'state.delta') {
      if (m.previousVersion !== replica.version) deltaGaps += 1;
      replica.state = applyPatch(replica.state, m.changes);
      replica.version = m.version;
    }
  });

  const tickMs = o.tickMs ?? 250;
  let events = 0;
  let injected = 0;
  session.start(); // lobby -> running; the first tick opens the round
  const startedAt = session.now();
  const deadline = now + (o.config?.roundMs ?? 90_000) + 60_000; // guard against a stuck round
  while (session.state.round.phase !== 'ended' && now < deadline) {
    const from = now;
    const to = now + tickMs;
    let batch: LiveEvent[] = audience.between(from, to);
    if (o.duplicates) {
      const noisy = withDuplicates(batch, o.duplicates, o.seed ^ Math.floor(from / tickMs));
      injected += noisy.length - batch.length;
      batch = noisy;
    }
    if (o.reorderWindow) batch = withReordering(batch, o.reorderWindow, o.seed + from);
    for (const event of batch) {
      now = Math.max(now, Math.min(to, Date.parse(event.receivedAt)));
      gw.ingest(event);
      events += 1;
    }
    now = to;
    session.tick();
  }

  const view = session.publicState as TugOfWarPublicState;
  return {
    phase: view.round.phase,
    winner: view.round.winner,
    rope: view.rope,
    durationMs: session.now() - startedAt,
    events,
    injectedDuplicates: injected,
    messages,
    invalidMessages,
    gateway: gw.stats(),
    replica: replica.state,
    deltaGaps,
    version: session.version,
    finalView: view,
  };
}
```

And assert on whole matches:

<!-- snippet: games/starter/sim/match.test.ts#sim-full-match -->
```ts
it('plays to a result, and a client that applies every delta never desyncs', () => {
  const r = runMatch({ seed: 2026, ...crowd });

  expect(r.phase).toBe('ended');
  expect(['red', 'blue', 'draw']).toContain(r.winner);
  expect(r.durationMs).toBeLessThanOrEqual(DEFAULT_CONFIG.roundMs);
  expect(r.events).toBeGreaterThan(1_000);
  expect(r.gateway.accepted).toBeGreaterThan(500);
  expect(r.gateway.refused.cooldown).toBeGreaterThan(0); // chat spams; cooldowns hold

  // What every website, overlay and phone would show is exactly the server's state.
  expect(r.replica).toEqual(r.finalView);
  expect(r.deltaGaps).toBe(0);
  expect(r.invalidMessages).toEqual([]);
});

it('is deterministic: the same seed replays the same match, another seed does not', () => {
  const a = runMatch({ seed: 7, ...crowd });
  expect(runMatch({ seed: 7, ...crowd })).toEqual(a);
  expect(runMatch({ seed: 8, ...crowd }).finalView).not.toEqual(a.finalView);
});
```

## 13. Run it

```bash
pnpm --filter @games/starter test
```

```bash
pnpm --filter @games/starter sim -- --seed 7 --viewers 120 --rate 15
```

The second prints one match: the winner, how long it took, how many events arrived, how many
actions were accepted and why the others were refused, and whether the client stayed in sync.
Before you commit, from the repository root:

```bash
pnpm run lint && pnpm typecheck && pnpm test
```

## 14. Make it yours

1. Copy `games/starter` to `games/<your-game>`; rename the package (`@games/<your-game>`), the
   `gameId`, `name`, `author`, and every `tug-of-war.` prefix.
2. Change the rules: state, config, commands, then `validateAction` and `reduceAction`. Keep the
   tests passing as you go; change them when a rule changes on purpose.
3. Write the script your viewers would really type, mistakes included.
4. Go through [rules.md](rules.md): determinism, fairness and gifts, no gambling, moderation,
   calm mode. Review checks every item.
5. Declare honestly in the manifest what your renderer will support.

6. Keep the settings few and plain: what a streamer would want to change, in their words.

After the simulator tests, review the [scene](scenes.md) or
[3D rendering](3d.md) in motion. If the game is intended for the catalog, use the
[completion checklist](game-completion.md) to prepare both languages, the playable
demo and the media for review. Public game submissions are closed during the SDK preview.
