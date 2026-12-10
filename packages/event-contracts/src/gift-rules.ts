import { z } from 'zod';
import type { GiftPayload } from './gift.ts';

/**
 * Gift rules (ADR-034): the creator chooses which gift does what, in every game and overlay.
 *
 * - A game (or overlay) declares its **gift actions**: what a gift CAN do there (`GiftActionSpec`:
 *   "Rocket", "Add time"), each with a default reaction size and, optionally, an amount the
 *   creator can set ("seconds to add").
 * - The creator's **gift rules** say which gifts trigger which action (`GiftRule`): one gift by
 *   name ("Rose") or every gift in a coin range ("100+ coins"), and what it does: an action, or
 *   `thanks` (thanked on screen, no effect).
 * - Both live in a settings field of kind `gifts` (settings.ts), so validation, storage, presets
 *   and the settings form work as for every other setting.
 * - `resolveGift` turns one gift into the action it triggers (pure: games call it in `mapEvent`
 *   or in the reducer), and `giftGuide` turns the rules into the rows of the on-stream gift guide
 *   and the app's "What gifts do" card.
 *
 * Gifts are never a currency (plan §10.4): a rule only picks WHICH bounded effect a gift has. The
 * game keeps its own caps (cooldowns per viewer, budgets, "gifts never out-earn free play").
 */

/** Most rules a creator can set in one game. */
export const MAX_GIFT_RULES = 24;
/** Most gift actions one game can declare. */
export const MAX_GIFT_ACTIONS = 12;
/** The action every game has: thank the gifter on screen, nothing else. Never declared. */
export const GIFT_THANKS = 'thanks';
/** The largest coin value a rule can name (one unit of the dearest gift is far below it). */
export const MAX_GIFT_COINS = 10_000_000;
/** Longest gift name, as the provider sends it (`GiftPayload.giftName`). */
export const GIFT_NAME_MAX = 40;
/** A short creator-written caption shown under a gift on stream. */
export const GIFT_CAPTION_MAX = 36;

const VALUE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** How big the reaction on screen is: a gift's default size, set by the action it triggers. */
export const GiftSizeSchema = z.enum(['small', 'medium', 'big']);
export type GiftSize = z.infer<typeof GiftSizeSchema>;

/** The number a creator can set on a rule ("seconds to add", "pull strength"). */
export const GiftAmountSpecSchema = z.strictObject({
  /** What the number is, in plain words, at most 40 characters ("Seconds to add"). */
  label: z.string().min(1).max(40),
  min: z.number().min(0),
  max: z.number().max(1_000_000),
  step: z.number().positive(),
  default: z.number(),
  /** Shown after the number, at most 12 characters (`s`, `points`). Without one: `×3`. */
  unit: z.string().min(1).max(12).optional(),
});
export type GiftAmountSpec = z.infer<typeof GiftAmountSpecSchema>;

/** Something a gift can do in this game, declared by the game. */
export const GiftActionSpecSchema = z.strictObject({
  /** lower-case letters, digits and `-`, at most 40 characters; never `thanks`. */
  id: z.string().regex(VALUE_ID, 'lower-case letters, digits and -'),
  /** What it is called, in plain words, at most 40 characters ("Rocket", "Add time"). */
  label: z.string().min(1).max(40),
  /** What it does, in one or two sentences, at most 200 characters. */
  help: z.string().min(1).max(200),
  /** The default reaction size on screen. */
  size: GiftSizeSchema,
  /** The number a creator can set on each rule for this action. */
  amount: GiftAmountSpecSchema.optional(),
  /** Only works for a viewer on a team (the editor says so). */
  needsTeam: z.boolean().optional(),
});
export type GiftActionSpec = z.infer<typeof GiftActionSpecSchema>;

/** One gift, by its provider id (or, failing that, its name). */
export const GiftByIdSchema = z.strictObject({
  /** The provider's gift id (`GiftPayload.giftId`). */
  gift: z.string().min(1).max(128),
  /** Its name, as shown on the stream and in the editor. */
  name: z.string().min(1).max(GIFT_NAME_MAX),
  /** Coins per unit when the rule was made (from the catalog or a LIVE): shown, never matched. */
  coins: z.number().int().min(0).max(MAX_GIFT_COINS).optional(),
});
export type GiftById = z.infer<typeof GiftByIdSchema>;

/** Every gift worth `coinsFrom` to `coinsTo` coins per unit (no top: and up). */
export const GiftCoinRangeSchema = z.strictObject({
  coinsFrom: z.number().int().min(0).max(MAX_GIFT_COINS),
  coinsTo: z.number().int().min(0).max(MAX_GIFT_COINS).optional(),
});
export type GiftCoinRange = z.infer<typeof GiftCoinRangeSchema>;

export const GiftWhenSchema = z.union([GiftByIdSchema, GiftCoinRangeSchema]);
export type GiftWhen = z.infer<typeof GiftWhenSchema>;

/** A creator's rule: when this gift (or any gift in this coin range) arrives, do that. */
export const GiftRuleSchema = z.strictObject({
  when: GiftWhenSchema,
  caption: z.string().max(GIFT_CAPTION_MAX).optional(),
  /** A declared action's id, or `thanks`. */
  do: z.string().regex(VALUE_ID, 'lower-case letters, digits and -'),
  /** Only for an action with an `amount`; its default when left out. */
  amount: z.number().optional(),
});
export type GiftRule = z.infer<typeof GiftRuleSchema>;

export const GiftRulesSchema = z.array(GiftRuleSchema).max(MAX_GIFT_RULES);

/** What a gift triggers, from {@link resolveGift}. */
export interface ResolvedGift {
  /** The action's id, or `thanks`. */
  action: string;
  /**
   * The rule's amount (or the action's default), clamped to the action's range and put on its
   * step; 1 for an action without an amount, 0 for `thanks`.
   */
  amount: number;
  /** The reaction size on screen: the action's. `thanks` is sized by the gift's coins. */
  size: GiftSize;
  /** The rule that matched: its place in the creator's list, from 0. */
  rule: number;
}

/** One row of the gift guide (on the stream, and the app's "What gifts do" card). */
export const GiftGuideRowSchema = z.strictObject({
  /** What the row is for, in words: `Rose`, `100+ coins`, `10–99 coins`, `Any gift`. */
  when: z.string().min(1).max(GIFT_NAME_MAX),
  /** The gift's name, for a rule about one gift. */
  gift: z.string().min(1).max(GIFT_NAME_MAX).optional(),
  /** The coins the row starts at: a range's bottom, or the gift's coins when known. */
  coins: z.number().int().min(0).max(MAX_GIFT_COINS).optional(),
  /** A range's top, when it has one. */
  coinsTo: z.number().int().min(0).max(MAX_GIFT_COINS).optional(),
  /** What it does, in words: `Rocket`, `Pull ×3`, `Add time 10 s`, `Thank you`. */
  does: z.string().min(1).max(60),
  /** The action's id, or `thanks`. */
  action: z.string().min(1).max(40),
  amount: z.number(),
  size: GiftSizeSchema,
});
export type GiftGuideRow = z.infer<typeof GiftGuideRowSchema>;

export const isGiftById = (when: GiftWhen): when is GiftById => 'gift' in when;

/** Sized by coins, for `thanks` and for gifts with no rule: under 100 small, under 1,000 medium. */
export function giftSizeOf(coinValue: number): GiftSize {
  return coinValue >= 1_000 ? 'big' : coinValue >= 100 ? 'medium' : 'small';
}

/** Names compared the way people read them: case, accents and spacing aside. */
function sameName(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/[\s_-]+/g, '')
      .toLowerCase();
  return norm(a) === norm(b);
}

function onStep(value: number, min: number, step: number): boolean {
  const steps = (value - min) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

/** An amount clamped to the spec's range and put on its nearest step (down when it would overflow). */
export function clampGiftAmount(spec: GiftAmountSpec, value: number | undefined): number {
  const raw = typeof value === 'number' && Number.isFinite(value) ? value : spec.default;
  const within = Math.min(spec.max, Math.max(spec.min, raw));
  let stepped = spec.min + Math.round((within - spec.min) / spec.step) * spec.step;
  if (stepped > spec.max) stepped -= spec.step;
  // Trim float noise (0.1 + 0.2) so amounts compare and print cleanly.
  return Math.round(Math.max(spec.min, stepped) * 1e9) / 1e9;
}

/** The rules as a list, whatever arrived (a game's `values.gifts` is checked by the platform). */
export function giftRulesOf(value: unknown): readonly GiftRule[] {
  return Array.isArray(value) ? (value as GiftRule[]) : [];
}

/**
 * Which rule a gift falls under, and what it triggers: `null` when no rule covers it (thank the
 * gifter as the game always does, nothing else). Pure and stateless, so `mapEvent` can call it.
 *
 * - A rule for this gift (by id, or else by name, case and spacing aside) wins over any range.
 * - Ranges are checked from the most coins down: the first whose `coinsFrom` the gift's per-unit
 *   `coinValue` reaches and whose `coinsTo` (when set) it does not pass. Two ranges from the same
 *   coins: the narrower first.
 * - A rule whose action the game does not declare is skipped.
 *
 * Streaks: call it on the event that ends the streak (`streakEnd`), as for any gift.
 */
export function resolveGift(
  rules: readonly GiftRule[],
  payload: Pick<GiftPayload, 'giftId' | 'coinValue'> & { giftName?: string },
  actions: readonly GiftActionSpec[],
): ResolvedGift | null {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const usable = (r: GiftRule) => r.do === GIFT_THANKS || byId.has(r.do);
  const of = (r: GiftRule, i: number): ResolvedGift => {
    if (r.do === GIFT_THANKS)
      return { action: GIFT_THANKS, amount: 0, size: giftSizeOf(payload.coinValue), rule: i };
    const action = byId.get(r.do) as GiftActionSpec;
    return {
      action: action.id,
      amount: action.amount ? clampGiftAmount(action.amount, r.amount) : 1,
      size: action.size,
      rule: i,
    };
  };

  let byName: number | null = null;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i] as GiftRule;
    if (!isGiftById(r.when) || !usable(r)) continue;
    if (r.when.gift === payload.giftId) return of(r, i);
    if (
      byName === null &&
      payload.giftName !== undefined &&
      sameName(r.when.name, payload.giftName)
    )
      byName = i;
  }
  if (byName !== null) return of(rules[byName] as GiftRule, byName);

  let best: number | null = null;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i] as GiftRule;
    if (isGiftById(r.when) || !usable(r)) continue;
    const { coinsFrom, coinsTo } = r.when;
    if (payload.coinValue < coinsFrom || (coinsTo !== undefined && payload.coinValue > coinsTo))
      continue;
    if (best === null) {
      best = i;
      continue;
    }
    const b = (rules[best] as GiftRule).when as GiftCoinRange;
    const top = (x: GiftCoinRange) => x.coinsTo ?? Number.POSITIVE_INFINITY;
    if (coinsFrom > b.coinsFrom || (coinsFrom === b.coinsFrom && top(r.when) < top(b))) best = i;
  }
  return best === null ? null : of(rules[best] as GiftRule, best);
}

/** `1,000`, `2.5`: grouped by thousands, the same everywhere (no locale, so the sandbox agrees). */
export function formatGiftNumber(n: number): string {
  const [whole = '0', frac] = String(Math.abs(n)).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${n < 0 ? '-' : ''}${grouped}${frac ? `.${frac}` : ''}`;
}
const count = formatGiftNumber;

/** A rule's "when", in words: `Rose`, `100+ coins`, `10–99 coins`, `1 coin`, `Any gift`. */
export function describeGiftWhen(when: GiftWhen): string {
  if (isGiftById(when)) return when.name;
  const { coinsFrom: from, coinsTo: to } = when;
  if (to === undefined) return from <= 1 ? 'Any gift' : `${count(from)}+ coins`;
  if (to === from) return `${count(from)} coin${from === 1 ? '' : 's'}`;
  return `${count(from)}–${count(to)} coins`;
}

/** What an action does with an amount, in words: `Rocket`, `Pull ×3`, `Add time 10 s`. */
export function describeGiftAction(action: GiftActionSpec | undefined, amount: number): string {
  if (!action) return 'Thank you';
  if (!action.amount) return action.label;
  const n = count(amount);
  return action.amount.unit
    ? `${action.label} ${n} ${action.amount.unit}`
    : `${action.label} ×${n}`;
}

/**
 * The gift guide: one row per rule the game can act on, in the creator's order, each saying what
 * the gift is and what it does in words. Draw it as is: it never asks anyone to send a gift.
 */
export function giftGuide(
  rules: readonly GiftRule[],
  actions: readonly GiftActionSpec[],
  useCaptions = false,
): GiftGuideRow[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const rows: GiftGuideRow[] = [];
  for (const r of rules.slice(0, MAX_GIFT_RULES)) {
    const action = r.do === GIFT_THANKS ? undefined : byId.get(r.do);
    if (r.do !== GIFT_THANKS && !action) continue;
    const amount = !action ? 0 : action.amount ? clampGiftAmount(action.amount, r.amount) : 1;
    const w = r.when;
    const coins = isGiftById(w) ? w.coins : w.coinsFrom;
    rows.push({
      when: describeGiftWhen(w).slice(0, GIFT_NAME_MAX),
      ...(isGiftById(w) && { gift: w.name }),
      ...(coins !== undefined && { coins }),
      ...(!isGiftById(w) && w.coinsTo !== undefined && { coinsTo: w.coinsTo }),
      does: (useCaptions && r.caption?.trim()) || describeGiftAction(action, amount).slice(0, 60),
      action: action?.id ?? GIFT_THANKS,
      amount,
      size: action?.size ?? giftSizeOf(coins ?? 0),
    });
  }
  return rows;
}

// ---- checks (used by the `gifts` setting in settings.ts) ------------------------------------

/** What is wrong with a game's declared actions (ids, amounts), each with a path and a message. */
export function giftActionProblems(
  actions: readonly GiftActionSpec[],
): { path: (string | number)[]; message: string }[] {
  const problems: { path: (string | number)[]; message: string }[] = [];
  const ids = new Set<string>();
  actions.forEach((a, i) => {
    if (a.id === GIFT_THANKS)
      problems.push({
        path: [i, 'id'],
        message: '"thanks" is every game\'s own action: do not declare it',
      });
    if (ids.has(a.id)) problems.push({ path: [i, 'id'], message: `"${a.id}" is used twice` });
    ids.add(a.id);
    const m = a.amount;
    if (!m) return;
    const at = (k: string) => [i, 'amount', k];
    if (m.min >= m.max)
      problems.push({ path: at('max'), message: `"${a.id}": max must be greater than min` });
    else if (m.step > m.max - m.min)
      problems.push({ path: at('step'), message: `"${a.id}": step is larger than max - min` });
    if (m.default < m.min || m.default > m.max)
      problems.push({ path: at('default'), message: `"${a.id}": the default is outside min..max` });
    else if (!onStep(m.default, m.min, m.step))
      problems.push({ path: at('default'), message: `"${a.id}": the default is not on a step` });
  });
  return problems;
}

/** What is wrong with a creator's gift rules, as a stable code (the app has words for each). */
type GiftRuleProblemCode =
  | 'too_many_rules'
  | 'gift_twice'
  | 'range_upside_down'
  | 'range_twice'
  | 'thanks_amount'
  | 'unknown_action'
  | 'no_amount'
  | 'amount_range'
  | 'amount_step';

/**
 * One problem with a creator's gift rules: the rule's place (from 0; -1 for the whole list), the
 * words in English, and the same as a code with its values (`rule` from 1, `when` as
 * `describeGiftWhen` says it, and what the code needs), for the app to say in its own language.
 */
interface GiftRuleProblem {
  rule: number;
  message: string;
  code: GiftRuleProblemCode;
  values: Record<string, string | number>;
}

/**
 * One creator's rules against the game's actions: every problem, in words they can act on, each
 * with the rule's place (from 0; -1 for the whole list). Names are checked by the caller (they
 * are text shown on the stream).
 */
export function giftRuleProblems(
  rules: readonly GiftRule[],
  actions: readonly GiftActionSpec[],
): GiftRuleProblem[] {
  const problems: GiftRuleProblem[] = [];
  if (rules.length > MAX_GIFT_RULES)
    problems.push({
      rule: -1,
      message: `At most ${MAX_GIFT_RULES} gift rules.`,
      code: 'too_many_rules',
      values: { max: MAX_GIFT_RULES },
    });
  const byId = new Map(actions.map((a) => [a.id, a]));
  const gifts = new Map<string, number>();
  const ranges = new Map<string, number>();
  rules.forEach((r, i) => {
    const when = describeGiftWhen(r.when);
    const which = `Rule ${i + 1} (${when})`;
    const add = (
      code: GiftRuleProblemCode,
      message: string,
      values: Record<string, string | number> = {},
    ) =>
      problems.push({
        rule: i,
        message: `${which}: ${message}`,
        code,
        values: { rule: i + 1, when, ...values },
      });
    if (isGiftById(r.when)) {
      const seen = gifts.get(r.when.gift);
      if (seen !== undefined)
        add('gift_twice', `${r.when.name} already has rule ${seen + 1}.`, {
          gift: r.when.name,
          seen: seen + 1,
        });
      else gifts.set(r.when.gift, i);
    } else {
      const { coinsFrom, coinsTo } = r.when;
      if (coinsTo !== undefined && coinsTo < coinsFrom)
        add('range_upside_down', 'the top of the coin range is below its bottom.');
      const key = `${coinsFrom}-${coinsTo ?? ''}`;
      const seen = ranges.get(key);
      if (seen !== undefined)
        add('range_twice', `rule ${seen + 1} already covers these coins.`, { seen: seen + 1 });
      else ranges.set(key, i);
    }
    if (r.do === GIFT_THANKS) {
      if (r.amount !== undefined) add('thanks_amount', 'a thank-you has no amount.');
      return;
    }
    const action = byId.get(r.do);
    if (!action) {
      add('unknown_action', `“${r.do}” is not something gifts can do in this game.`, {
        action: r.do,
      });
      return;
    }
    if (r.amount === undefined) return;
    const m = action.amount;
    if (!m) add('no_amount', `“${action.label}” has no amount to set.`, { action: action.label });
    else if (!Number.isFinite(r.amount) || r.amount < m.min || r.amount > m.max)
      add('amount_range', `${m.label} must be between ${count(m.min)} and ${count(m.max)}.`, {
        amount: m.label,
        min: m.min,
        max: m.max,
        ...(m.unit && { unit: m.unit }),
      });
    else if (!onStep(r.amount, m.min, m.step))
      add('amount_step', `${m.label} goes up in steps of ${m.step}.`, {
        amount: m.label,
        step: m.step,
        ...(m.unit && { unit: m.unit }),
      });
  });
  return problems;
}
