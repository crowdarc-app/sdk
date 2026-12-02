import { z } from 'zod';
import { resolve } from './bind.ts';
import {
  CounterSchema,
  EffectTypeSchema,
  FeedSchema,
  GiftGuideSchema,
  label,
  MAX_SCENE_BYTES,
  MeterSchema,
  NumSchema,
  PathSchema,
  placeholders,
  SCENE_SCHEMA_VERSION,
  type SceneProblem,
  text,
} from './spec.ts';

/**
 * The overlay scene (ADR-035): how a stream overlay looks, as plain JSON, like a game's scene
 * (ADR-025) and checked the same way, strictly. An overlay has no teams, rounds, header,
 * how-to-play card or commands: it is a few pieces drawn over the creator's own camera, where the
 * creator chose (top, middle or bottom, inside TikTok's safe zones), at the size and in the colour
 * they chose (the overlay's "Look" settings, which the platform adds to every overlay). A scene
 * cannot say positions, sizes, colours, fonts, images or code; the platform draws every piece.
 *
 * - `stage`: one to four pieces, top to bottom: `goal` (a bar towards a target, with the reward),
 *   `counter` (big numbers), `meter` (a bar), `gifters` (the top gifters of this LIVE, kept by the
 *   platform for every overlay) and `timer` (a countdown to an engine time in the state).
 * - `alerts`: a card for every effect of the listed types (usually the overlay's gift effect):
 *   the sender's picture, a title and a line, sized by the effect (`payload.size`: `small`,
 *   `medium` or `big`, else by its gift tier). Queued, one at a time.
 * - `celebrate`: a celebration over the screen for the listed effects (a goal reached).
 * - `feed`: short lines for effects (a new follower), under the pieces.
 * - `giftGuide`: an optional legend of what gifts do.
 */

/** A bar towards a target: "500 coins → 20 push-ups". */
const GoalSchema = z.strictObject({
  type: z.literal('goal'),
  /** What the goal is: "Gift goal", or `{goal.title}` from the state. */
  title: text(60),
  /** Progress now. */
  value: PathSchema,
  /** The target. */
  max: NumSchema,
  /** What happens at the goal: "20 push-ups". */
  reward: text(60).optional(),
  /** What the numbers count: "coins", "Roses", or `{unit}` from the state. */
  unit: text(24).optional(),
  /** A small line under the bar: "Goal {goal.number|int} of {goals|int}", "Next: {next.reward}". */
  note: text(60).optional(),
});

/** The top gifters of this LIVE (the platform keeps the board for every overlay). */
const GiftersSchema = z.strictObject({
  type: z.literal('gifters'),
  title: label(28).optional(),
  /** How many rows: 1 to 5 (default 3). */
  limit: z.number().int().min(1).max(5).optional(),
});

/** A countdown to an engine time in the state (`null` there: stopped). */
const TimerSchema = z.strictObject({
  type: z.literal('timer'),
  label: text(60),
  endsAt: PathSchema,
  /** A line under the clock. */
  note: text(60).optional(),
});

/** Every piece may be shown only while a path in the state is true (a creator's on/off setting). */
const shown = { when: PathSchema.optional() };

export const OverlayWidgetSchema = z.discriminatedUnion('type', [
  GoalSchema.extend(shown),
  CounterSchema.extend(shown),
  MeterSchema.extend(shown),
  GiftersSchema.extend(shown),
  TimerSchema.extend(shown),
]);
export type OverlayWidget = z.infer<typeof OverlayWidgetSchema>;
export type OverlayWidgetType = OverlayWidget['type'];

const AlertsSchema = z.strictObject({
  /** The effects that get an alert card. */
  effects: z.array(EffectTypeSchema).min(1).max(8),
  /** `{actor}`, `{giftName}`, `{amount}`, `{payload.…}` from the effect. */
  title: text(48),
  sub: text(60).optional(),
});

const CelebrateSchema = z.strictObject({
  effects: z.array(EffectTypeSchema).min(1).max(4),
  title: text(40),
  sub: text(60).optional(),
});

export const OverlaySceneSpecSchema = z.strictObject({
  schemaVersion: z.literal(SCENE_SCHEMA_VERSION),
  kind: z.literal('overlay'),
  stage: z.array(OverlayWidgetSchema).min(1).max(4),
  alerts: AlertsSchema.optional(),
  celebrate: CelebrateSchema.optional(),
  feed: FeedSchema.optional(),
  giftGuide: GiftGuideSchema.optional(),
});
export type OverlaySceneSpec = z.infer<typeof OverlaySceneSpecSchema>;

export type OverlaySceneResult =
  | { ok: true; scene: OverlaySceneSpec }
  | { ok: false; problems: SceneProblem[] };

/**
 * Check an overlay scene. Returns the scene, or every problem in words a scene author (or the
 * builder's model) can act on. Unknown fields are refused: they are usually typos.
 */
export function parseOverlayScene(input: unknown): OverlaySceneResult {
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
  const k = (input as { kind?: unknown } | null)?.kind;
  if (k !== 'overlay')
    return {
      ok: false,
      problems: [
        {
          at: 'kind',
          message:
            'an overlay scene says "kind": "overlay" (a game has a game scene, with howToPlay)',
        },
      ],
    };
  const parsed = OverlaySceneSpecSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => ({
        at: i.path.length > 0 ? i.path.join('.') : '(scene)',
        message: i.message,
      })),
    };
  const problems: SceneProblem[] = [];
  const scene = parsed.data;
  scene.stage.forEach((w, i) => {
    if ((w.type === 'goal' || w.type === 'meter') && typeof w.max === 'number' && w.max <= 0)
      problems.push({ at: `stage.${i}.max`, message: 'must be above 0' });
  });
  if (scene.stage.filter((w) => w.type === 'gifters').length > 1)
    problems.push({ at: 'stage', message: 'one top gifters board is enough' });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, scene };
}

/** Like `parseOverlayScene`, but throws with every problem listed. */
export function overlaySceneOrThrow(input: unknown, name = 'overlay scene'): OverlaySceneSpec {
  const r = parseOverlayScene(input);
  if (r.ok) return r.scene;
  throw new Error(
    `${name} is invalid: ${r.problems.map((p) => `${p.at}: ${p.message}`).join('; ')}`,
  );
}

/** Whether a (checked or unchecked) scene is an overlay's. */
export const isOverlayScene = (scene: unknown): boolean =>
  (scene as { kind?: unknown } | null)?.kind === 'overlay';

/** Every path into the state an overlay scene reads (not effect fields: alerts, feed). */
export function overlayStatePaths(scene: OverlaySceneSpec): { at: string; path: string }[] {
  const out: { at: string; path: string }[] = [];
  const add = (at: string, path: string | number | undefined) => {
    if (typeof path === 'string') out.push({ at, path });
  };
  const words = (at: string, template: string | undefined) => {
    if (template) for (const p of placeholders(template)) out.push({ at, path: p.path });
  };
  scene.stage.forEach((w, i) => {
    const at = `stage.${i}`;
    add(`${at}.when`, w.when);
    switch (w.type) {
      case 'goal':
        words(`${at}.title`, w.title);
        words(`${at}.unit`, w.unit);
        add(`${at}.value`, w.value);
        add(`${at}.max`, w.max);
        words(`${at}.reward`, w.reward);
        words(`${at}.note`, w.note);
        break;
      case 'counter':
        words(`${at}.label`, w.label);
        w.items.forEach((item, j) => {
          add(`${at}.items.${j}.value`, item.value);
        });
        break;
      case 'meter':
        words(`${at}.label`, w.label);
        add(`${at}.value`, w.value);
        add(`${at}.max`, w.max);
        break;
      case 'timer':
        words(`${at}.label`, w.label);
        add(`${at}.endsAt`, w.endsAt);
        words(`${at}.note`, w.note);
        break;
      case 'gifters':
        break;
    }
  });
  add('giftGuide.when', scene.giftGuide?.when);
  words('giftGuide.note', scene.giftGuide?.note);
  return out;
}

/** The overlay scene's paths that name nothing in any of these states (`null` is a value). */
export function overlayUnboundPaths(
  scene: OverlaySceneSpec,
  states: readonly unknown[],
): { at: string; path: string }[] {
  return overlayStatePaths(scene).filter((p) =>
    states.every((s) => resolve(s, p.path) === undefined),
  );
}
