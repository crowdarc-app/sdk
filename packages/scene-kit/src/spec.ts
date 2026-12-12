import { HitViaSchema, TeamIdSchema } from '@platform/event-contracts';
import { z } from 'zod';

/**
 * The scene spec (ADR-025): how a game looks on the overlay, the player page and Mobile LIVE,
 * written as plain JSON. A scene never holds code. It lists widgets the platform draws (a tug, lanes,
 * a grid, a meter, bars, a boss, counters, cards), binds them to the game's public state through
 * simple paths (`teams.red.players`), and fills in the shared parts every game has (how to play, the
 * gift guide, the feed, the leaderboard, moments). The platform decides layout, sizes, colours and
 * motion, so every scene is readable on a phone-sized stream, stays out of TikTok's UI and follows
 * calm mode, whoever wrote it. AI-written games produce these; no AI code ever runs in a browser.
 */

export const SCENE_SCHEMA_VERSION = 1;
/** The largest scene accepted, as JSON text. */
export const MAX_SCENE_BYTES = 24_000;

// ---- paths and text --------------------------------------------------------------------------

/** Names a path may not walk through: nothing reaches an object's prototype. */
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const SEGMENT = /^(?:[A-Za-z_][A-Za-z0-9_]{0,63}|0|[1-9]\d{0,2})$/;

/**
 * A path into the public state: names and array indexes joined by dots, e.g. `round.endsAt`,
 * `teams.red.players`, `lanes.0.progress`. At most 8 steps.
 */
export function isPath(text: string): boolean {
  if (text.length === 0 || text.length > 160) return false;
  const parts = text.split('.');
  return parts.length <= 8 && parts.every((p) => SEGMENT.test(p) && !FORBIDDEN.has(p));
}

/** How a placeholder's value is written. */
export const FORMATS = ['int', 'num', 'abs', 'signed', 'pct', 'clock', 'team'] as const;
export type Format = (typeof FORMATS)[number];

const PLACEHOLDER = /\{([^{}|]+)(?:\|([a-z]+))?\}/g;

/**
 * Text shown on screen, with optional `{path}` or `{path|format}` placeholders filled from the
 * state (or from an effect, in feed lines and moments). Braces are only for placeholders.
 */
export function templateProblem(text: string): string | null {
  let count = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    count += 1;
    if (!isPath(m[1] ?? '')) return `"${m[1]}" is not a path`;
    if (m[2] !== undefined && !(FORMATS as readonly string[]).includes(m[2]))
      return `unknown format "${m[2]}" (use ${FORMATS.join(', ')})`;
  }
  if (count > 4) return 'at most 4 placeholders';
  if (/[{}]/.test(text.replace(PLACEHOLDER, ''))) return 'braces are only for {placeholders}';
  // Nothing that reads as a link on stream.
  if (/(?:https?:\/\/|www\.)/i.test(text)) return 'no links';
  return null;
}

/** Placeholders of a template, in order. */
export function placeholders(text: string): { path: string; format: Format | null }[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => ({
    path: m[1] ?? '',
    format: (m[2] as Format | undefined) ?? null,
  }));
}

export const PathSchema = z
  .string()
  .refine(isPath, 'a path is names or numbers joined by dots, like teams.red.players');

export const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .superRefine((value, ctx) => {
      const problem = templateProblem(value);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    });

/** A short fixed label: no placeholders. */
export const label = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[{}]/.test(v), 'labels have no placeholders')
    .refine((v) => !/(?:https?:\/\/|www\.)/i.test(v), 'no links');

/** A number, or a path to one in the state. */
export const NumSchema = z.union([z.number().finite(), PathSchema]);

/** The palette: the website's colours (the host theme). */
export const TONES = ['coral', 'cobalt', 'mint', 'butter', 'ink'] as const;
export const ToneSchema = z.enum(TONES);
export type Tone = z.infer<typeof ToneSchema>;

/** A path relative to one item of a list, or `$key`: the item's index or key. */
const FieldSchema = z.union([z.literal('$key'), PathSchema]);

/** An effect type, optionally narrowed to how it was sent: `tug-of-war.pulled:gift`. */
const EFFECT_KEY = /^[a-z0-9][a-z0-9-]{0,39}\.[a-z0-9_]{1,40}(?::[a-z]+)?$/;
function effectKeyProblem(key: string): string | null {
  if (!EFFECT_KEY.test(key)) return 'an effect type like game-id.name, or game-id.name:gift';
  const via = key.split(':')[1];
  return via === undefined || HitViaSchema.safeParse(via).success
    ? null
    : `after ":" comes how it was sent: ${HitViaSchema.options.join(', ')}`;
}
export const EffectTypeSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}\.[a-z0-9_]{1,40}$/, 'an effect type like game-id.name');

// ---- lists -----------------------------------------------------------------------------------

/**
 * Items read from a list in the state (an array, or an object whose values are items, in order):
 * `{ each: 'racers', label: 'name', value: 'distance' }`. At most `limit` (8) are shown.
 */
const EachSchema = z.strictObject({
  each: PathSchema,
  label: FieldSchema.optional(),
  value: FieldSchema.optional(),
  team: FieldSchema.optional(),
  key: FieldSchema.optional(),
  limit: z.number().int().min(1).max(8).optional(),
});
export type Each = z.infer<typeof EachSchema>;

const ItemSchema = z.strictObject({
  label: text(40),
  value: PathSchema,
  team: TeamIdSchema.optional(),
  tone: ToneSchema.optional(),
});
export type Item = z.infer<typeof ItemSchema>;

// ---- widgets ---------------------------------------------------------------------------------

const common = { label: text(60).optional() };

/** A marker between the two teams; red is drawn left, blue right. */
const TugSchema = z.strictObject({
  type: z.literal('tug'),
  ...common,
  /** Where the marker is: `-limit` is fully on one side, `+limit` on the other. */
  value: PathSchema,
  limit: NumSchema,
  /** The team a positive value favours. */
  positive: TeamIdSchema,
});

/** Progress lanes, a race: each lane fills from 0 to `max`. */
const LanesSchema = z.strictObject({
  type: z.literal('lanes'),
  ...common,
  max: NumSchema,
  lanes: z.union([z.array(ItemSchema).min(1).max(8), EachSchema]),
});

/** A grid of zones, each owned by a team or nobody (territory, seats, tiles). */
const GridSchema = z.strictObject({
  type: z.literal('grid'),
  ...common,
  each: PathSchema,
  columns: z.number().int().min(2).max(6),
  owner: FieldSchema,
  name: FieldSchema.optional(),
  value: FieldSchema.optional(),
  /** What `value` is out of: zones show it as a fill. */
  max: NumSchema.optional(),
  limit: z.number().int().min(1).max(24).optional(),
});

/** One bar from 0 to `max`: a hype meter, a goal, a timer. */
export const MeterSchema = z.strictObject({
  type: z.literal('meter'),
  label: text(60),
  value: PathSchema,
  max: NumSchema,
  team: TeamIdSchema.optional(),
  tone: ToneSchema.optional(),
  show: z.enum(['value', 'percent', 'none']).optional(),
});

/** Bars side by side, scaled to the biggest: compare two to six numbers. */
const BarsSchema = z.strictObject({
  type: z.literal('bars'),
  ...common,
  bars: z.union([z.array(ItemSchema).min(2).max(6), EachSchema]),
});

export const BOSS_LOOKS = ['blob', 'robot', 'ghost', 'dragon'] as const;

/** A boss with health: everyone hits it. It shakes on the listed effects. */
const BossSchema = z.strictObject({
  type: z.literal('boss'),
  ...common,
  name: text(32),
  look: z.enum(BOSS_LOOKS),
  hp: PathSchema,
  maxHp: NumSchema,
  hitOn: z.array(EffectTypeSchema).max(8).optional(),
});

/** One to four big numbers in a row. */
export const CounterSchema = z.strictObject({
  type: z.literal('counter'),
  ...common,
  items: z
    .array(
      z.strictObject({
        label: label(24),
        value: PathSchema,
        team: TeamIdSchema.optional(),
        tone: ToneSchema.optional(),
        format: z.enum(FORMATS).optional(),
      }),
    )
    .min(1)
    .max(4),
});

/** Choices side by side (a vote): each card shows its count and share; one can be highlighted. */
const CardsSchema = z.strictObject({
  type: z.literal('cards'),
  ...common,
  cards: z.union([
    z
      .array(
        z.strictObject({
          key: z.string().min(1).max(32),
          label: text(32),
          value: PathSchema.optional(),
          team: TeamIdSchema.optional(),
          tone: ToneSchema.optional(),
        }),
      )
      .min(2)
      .max(6),
    EachSchema,
  ]),
  /** A path whose value is the key of the card to highlight (the leader, the winner). */
  highlight: PathSchema.optional(),
  show: z.enum(['value', 'percent', 'none']).optional(),
});

export const WidgetSchema = z.discriminatedUnion('type', [
  TugSchema,
  LanesSchema,
  GridSchema,
  MeterSchema,
  BarsSchema,
  BossSchema,
  CounterSchema,
  CardsSchema,
]);
export type Widget = z.infer<typeof WidgetSchema>;
export type WidgetType = Widget['type'];
export type WidgetOf<T extends WidgetType> = Extract<Widget, { type: T }>;

// ---- the scene -------------------------------------------------------------------------------

const TeamLookSchema = z.strictObject({ label: label(16), tone: ToneSchema });

const RoundSchema = z.strictObject({
  index: PathSchema,
  phase: PathSchema,
  endsAt: PathSchema,
  winner: PathSchema,
  startedAt: PathSchema.optional(),
});

const HeaderSchema = z.strictObject({
  /** Per team, the big number under the team's name, and what it counts. */
  score: z
    .strictObject({
      red: PathSchema,
      blue: PathSchema,
      label: label(16),
      format: z.enum(FORMATS).optional(),
    })
    .optional(),
  /** Per team, how many players it has. */
  players: z.strictObject({ red: PathSchema, blue: PathSchema }).optional(),
});

const HowToPlaySchema = z.strictObject({
  /** The steps of the how-to-play card: what to type or do, and what it does. */
  steps: z
    .array(
      z.strictObject({
        say: label(24),
        does: text(60),
        sayRo: label(24).optional(),
        doesRo: text(60).optional(),
      }),
    )
    .min(1)
    .max(4),
  /** The commands shown at the bottom all the time. */
  chips: z.array(label(20)).min(1).max(6),
});

export const GiftGuideSchema = z.strictObject({
  title: label(28).optional(),
  rows: z
    .array(
      z.strictObject({
        gift: label(20),
        coins: z.number().int().min(1).max(100_000),
        does: label(24),
      }),
    )
    .min(1)
    .max(5),
  note: text(60).optional(),
  /** Shown only while this path is true (gifts can be turned off in the settings). */
  when: PathSchema.optional(),
});

const FeedLinesSchema = z.record(z.string().max(90), text(80)).superRefine((lines, ctx) => {
  const keys = Object.keys(lines);
  if (keys.length > 16) ctx.addIssue({ code: 'custom', message: 'at most 16 feed lines' });
  for (const key of keys) {
    const problem = effectKeyProblem(key);
    if (problem) ctx.addIssue({ code: 'custom', path: [key], message: problem });
  }
});

export const FeedSchema = z.strictObject({
  lines: FeedLinesSchema,
  linesRo: FeedLinesSchema.optional(),
});

const ControlsSchema = z.strictObject({
  /** Website players pick a team before they play. */
  join: z.boolean().optional(),
  /** Buttons on the player page. Each sends its `send` object as a website action. */
  buttons: z
    .array(
      z.strictObject({
        label: label(16),
        send: z
          .record(
            z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,31}$/),
            z.union([z.string().max(32), z.number().finite(), z.boolean()]),
          )
          .refine((r) => Object.keys(r).length >= 1 && Object.keys(r).length <= 4, {
            message: 'one to four fields',
          }),
        /** The player's cooldown for this button (a `readyAt` key of the player info). */
        cooldown: z.string().max(32).optional(),
        hint: text(40).optional(),
      }),
    )
    .min(1)
    .max(4),
});

/** Most entries in a scene's `wordsRo`. */
export const MAX_WORDS_RO = 64;

const plainWord = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((w) => !/[{}]/.test(w), 'a word, without braces');

export const WordsRoSchema = z
  .record(z.string().min(1).max(60), plainWord)
  .refine((words) => Object.keys(words).length <= MAX_WORDS_RO, {
    message: `at most ${MAX_WORDS_RO} words`,
  });

const MomentsSchema = z.strictObject({
  /**
   * When a round ends: `{winner}` (the team's name) and `{round}`. `titleRo`, `subRo` and `drawRo`
   * are the same words in Romanian, shown on a stage whose language is Romanian.
   */
  roundWon: z
    .strictObject({
      title: text(40),
      sub: text(60).optional(),
      draw: text(40).optional(),
      titleRo: text(40).optional(),
      subRo: text(60).optional(),
      drawRo: text(40).optional(),
    })
    .optional(),
  /**
   * A gift takes the stage for a moment (not in calm mode). From effects sent as gifts, of these
   * types, at least `minAmount` big. Same placeholders as feed lines.
   */
  gift: z
    .union([
      z.literal(false),
      z.strictObject({
        effects: z.array(EffectTypeSchema).min(1).max(8),
        minAmount: z.number().min(0).optional(),
        title: text(40),
        sub: text(60).optional(),
        /** The same words in Romanian, for a Romanian stage. */
        titleRo: text(40).optional(),
        subRo: text(60).optional(),
      }),
    ])
    .optional(),
});

/**
 * The game's own music (ADR-033): its tempo and the engine time of its first beat, read from the
 * state, and optionally which track. The stream link page plays it while a round runs (a plain
 * beat at that tempo when the track is not one it has), where game sounds are on, and the
 * creator's own music waits meanwhile (ADR-026).
 */
const MusicSchema = z.strictObject({
  /** Beats a minute (40 to 240; anything else is not played). */
  bpm: PathSchema,
  /** Engine time (ms) of beat 0. */
  startedAt: PathSchema,
  /** A track id from the game's art pack; omitted or unknown: the plain beat. */
  track: PathSchema.optional(),
});

/**
 * A game without two crews (everyone for themselves, or the whole chat together against the
 * game): no team cards in the header, no "Pick your team" before the start, and one "Join the
 * game" button on the player page instead of "Join Red / Join Blue".
 */
const SoloSchema = z.strictObject({
  /**
   * The team a website player joins, for a game whose rules keep everyone on one side (the crowd
   * against a boss). Omitted: they join with no team.
   */
  joinAs: TeamIdSchema.optional(),
});

export const SceneSpecSchema = z.strictObject({
  schemaVersion: z.literal(SCENE_SCHEMA_VERSION),
  /** Present: the game has no two crews (see `SoloSchema`). Absent: Red against Blue. */
  solo: SoloSchema.optional(),
  /** In a dual-format game these replace the solo instructions and header for team matches. */
  teamPlay: z
    .strictObject({
      header: HeaderSchema,
      howToPlay: HowToPlaySchema,
      roundWon: MomentsSchema.shape.roundWon,
    })
    .optional(),
  /** The teams' names and colours. Default: Red in coral, Blue in cobalt. */
  teams: z.strictObject({ red: TeamLookSchema, blue: TeamLookSchema }).optional(),
  /** Where the round is in the state (the clock, the cards, moments). Default: `round.*`. */
  round: RoundSchema.optional(),
  header: HeaderSchema.optional(),
  /** The middle of the screen, top to bottom. */
  stage: z.array(WidgetSchema).min(1).max(4),
  howToPlay: HowToPlaySchema,
  giftGuide: GiftGuideSchema.optional(),
  feed: FeedSchema.optional(),
  /** Show the match's leaderboard (when the game keeps one) in turns with the gift guide. */
  leaderboard: z.strictObject({ title: label(28).optional() }).optional(),
  moments: MomentsSchema.optional(),
  /**
   * Words the game sends in its effects' payloads, in Romanian (`{"cut": "tăiat"}`): on a Romanian
   * stage a `{payload.…}` placeholder whose value is one of these keys (exactly) shows the
   * Romanian word, in `linesRo` and the moments' `…Ro` words. Any other value shows as sent.
   */
  wordsRo: WordsRoSchema.optional(),
  controls: ControlsSchema.optional(),
  /** Set false when the renderer supplies all effects, including round changes. */
  platformCues: z.boolean().optional(),
  /** The game's own music, played on the stream while a round runs. */
  music: MusicSchema.optional(),
});
export type SceneSpec = z.infer<typeof SceneSpecSchema>;

export function sceneForCompetition(scene: SceneSpec, mode: unknown): SceneSpec {
  if (!scene.teamPlay || mode !== 'teams') return scene;
  const { teamPlay, solo: _solo, ...base } = scene;
  return {
    ...base,
    header: teamPlay.header,
    howToPlay: teamPlay.howToPlay,
    moments: { ...base.moments, ...(teamPlay.roundWon && { roundWon: teamPlay.roundWon }) },
  };
}

export interface SceneProblem {
  /** Where, as a dotted path in the scene (`stage.0.value`), or `(scene)`. */
  at: string;
  message: string;
}

export type SceneResult = { ok: true; scene: SceneSpec } | { ok: false; problems: SceneProblem[] };

/**
 * Check a scene. Returns the scene, or every problem in words a scene author (or the builder's
 * model) can act on. Unknown fields are refused: they are usually typos.
 */
export function parseScene(input: unknown): SceneResult {
  let size = 0;
  try {
    size = JSON.stringify(input)?.length ?? 0;
  } catch {
    return { ok: false, problems: [{ at: '(scene)', message: 'not plain JSON' }] };
  }
  if (size > MAX_SCENE_BYTES)
    return {
      ok: false,
      problems: [{ at: '(scene)', message: `too big: ${size} bytes, at most ${MAX_SCENE_BYTES}` }],
    };
  if ((input as { kind?: unknown } | null)?.kind === 'overlay')
    return {
      ok: false,
      problems: [
        {
          at: 'kind',
          message:
            'this is an overlay scene: a game scene has no "kind" (overlays use parseOverlayScene)',
        },
      ],
    };
  const parsed = SceneSpecSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => ({
        at: i.path.length > 0 ? i.path.join('.') : '(scene)',
        message: i.message,
      })),
    };
  }
  const problems = crossChecks(parsed.data);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, scene: parsed.data };
}

/** Like `parseScene`, but throws with every problem listed. */
export function sceneOrThrow(input: unknown, label = 'scene'): SceneSpec {
  const r = parseScene(input);
  if (r.ok) return r.scene;
  throw new Error(
    `${label} is invalid: ${r.problems.map((p) => `${p.at}: ${p.message}`).join('; ')}`,
  );
}

/** What one field cannot say alone. */
function crossChecks(scene: SceneSpec): SceneProblem[] {
  const problems: SceneProblem[] = [];
  if (scene.teamPlay && !scene.solo)
    problems.push({
      at: 'teamPlay',
      message: 'define the individual scene with solo before adding team play',
    });
  scene.stage.forEach((w, i) => {
    if (w.type === 'cards' && Array.isArray(w.cards)) {
      const keys = w.cards.map((c) => c.key);
      if (new Set(keys).size !== keys.length)
        problems.push({ at: `stage.${i}.cards`, message: 'card keys must differ' });
    }
    if (w.type === 'tug' && typeof w.limit === 'number' && w.limit <= 0)
      problems.push({ at: `stage.${i}.limit`, message: 'must be above 0' });
    if ((w.type === 'lanes' || w.type === 'meter') && typeof w.max === 'number' && w.max <= 0)
      problems.push({ at: `stage.${i}.max`, message: 'must be above 0' });
    if (w.type === 'boss' && typeof w.maxHp === 'number' && w.maxHp <= 0)
      problems.push({ at: `stage.${i}.maxHp`, message: 'must be above 0' });
  });
  if (scene.solo && (scene.header?.score || scene.header?.players))
    problems.push({
      at: 'header',
      message: 'a game without two crews (`solo`) shows no team score or players in its header',
    });
  const teams = scene.teams;
  if (teams && teams.red.label.toLowerCase() === teams.blue.label.toLowerCase())
    problems.push({ at: 'teams', message: 'the two teams need different names' });
  return problems;
}

/** The default team looks: the website's coral and cobalt. */
export const DEFAULT_TEAMS: NonNullable<SceneSpec['teams']> = {
  red: { label: 'Red', tone: 'coral' },
  blue: { label: 'Blue', tone: 'cobalt' },
};

/** The default round paths: the SDK's round contract (P4) kept at `round` in the state. */
export const DEFAULT_ROUND: NonNullable<SceneSpec['round']> = {
  index: 'round.index',
  phase: 'round.phase',
  endsAt: 'round.endsAt',
  winner: 'round.winner',
  startedAt: 'round.startedAt',
};
