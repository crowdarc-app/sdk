import {
  type GameAction,
  type GameEffect,
  GIFT_THANKS,
  type GiftPayload,
  GiftPayloadSchema,
  type GiftSize,
  giftTierOf,
  type LiveEvent,
  type ResolvedGift,
  resolveGift,
} from '@platform/event-contracts';
import { deriveSeed, type GameModule, type OverlayModule } from '@platform/game-sdk';
import { MANIFEST } from './manifest.ts';
import { GIFT_ACTIONS, type GiftGoalConfig, type Goal } from './settings.ts';

/**
 * Gift Goal (ADR-035): one or more goals in a row, "500 coins → 20 push-ups". Gifts fill the bar
 * by the creator's gift rules; at the goal the screen celebrates and the next goal starts, with
 * whatever was over carried into it. No teams, no rounds: it runs for the whole LIVE.
 *
 * Pure like every game module: no clock, no randomness, no I/O.
 */
export interface GiftGoalState {
  /** The goal that is up: an index into the config's goals. */
  index: number;
  /** Progress towards it. */
  count: number;
  /** Goals reached this LIVE. */
  reached: number;
  /** Everything counted this LIVE. */
  total: number;
  /** Gifts that counted. */
  gifts: number;
  /** The last goal was reached and the bar stays full (`afterLast: 'stay'`). */
  done: boolean;
}

/** What every screen sees (the scene reads these paths). */
export interface GiftGoalPublicState {
  title: string;
  unit: string;
  goal: { number: number; target: number; count: number; reward: string };
  /** How many goals there are. */
  goals: number;
  /** The goal after this one, or null (the last one, and not repeating). */
  next: { reward: string; target: number } | null;
  reached: number;
  total: number;
  done: boolean;
}

export const ACTIONS = { gift: 'gift-goal.gift' } as const;

export const EFFECTS = {
  /** A gift counted: `amount` is what it added. */
  counted: 'gift-goal.gift',
  /** A gift thanked that counts nothing (its rule says so, or no rule covers it). */
  thanked: 'gift-goal.thanks',
  /** A goal was reached: `payload.reward`, `payload.number`. */
  reached: 'gift-goal.reached',
} as const;

/** The most one gift can add (a very big gift with a ×10 rule stays far below it). */
export const MAX_POINTS_PER_GIFT = 10_000_000;
/** Goals one gift can complete at once; what is left after them is dropped. */
const MAX_GOALS_PER_GIFT = 10;
/** Celebrations one gift can start (the rest are counted, not shown). */
const MAX_CELEBRATIONS_PER_GIFT = 3;

export function actionIdFor(event: LiveEvent): string {
  const raw = `${event.provider}:${event.externalEventId ?? event.eventId}`;
  return raw.length <= 128 ? raw : `${event.provider}:h${deriveSeed(0, raw).toString(36)}`;
}

// #region gift-action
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
// #endregion gift-action

/** What one gift adds: `coins` counts its coins (×amount), `points` a fixed amount per unit. */
export function pointsOf(action: string, amount: number, coins: number, units: number): number {
  const a = Math.max(0, amount);
  const raw = action === 'coins' ? coins * units * a : action === 'points' ? a * units : 0;
  return Math.max(0, Math.min(MAX_POINTS_PER_GIFT, Math.round(raw)));
}

interface GiftParams {
  do: string;
  amount: number;
  coins: number;
  units: number;
  giftName: string;
  size: GiftSize;
}

const SIZES: readonly string[] = ['small', 'medium', 'big'];

/** Actions are untrusted input (anything can submit one): the shape is checked again here. */
function readGift(action: GameAction): GiftParams | null {
  if (action.type !== ACTIONS.gift) return null;
  const p = action.params ?? {};
  const known = p.do === GIFT_THANKS || GIFT_ACTIONS.some((a) => a.id === p.do);
  const num = (v: unknown, max: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
  if (!known || !num(p.amount, 10_000) || !num(p.coins, 10_000_000) || !num(p.units, 99_999))
    return null;
  return {
    do: String(p.do),
    amount: Number(p.amount),
    coins: Number(p.coins),
    units: Math.max(1, Math.round(Number(p.units))),
    giftName: typeof p.giftName === 'string' ? p.giftName.slice(0, 40) : 'a gift',
    size: (SIZES.includes(String(p.size)) ? p.size : 'small') as GiftSize,
  };
}

export function createGiftGoal(config: GiftGoalConfig): OverlayModule<GiftGoalState> {
  const goals = config.goals.length > 0 ? config.goals : [{ target: 100, reward: '' }];
  const first = goals[0] as Goal;
  const goalAt = (i: number): Goal => goals[Math.min(goals.length - 1, Math.max(0, i))] ?? first;

  return {
    manifest: MANIFEST,

    createInitialState: () => ({
      index: 0,
      count: 0,
      reached: 0,
      total: 0,
      gifts: 0,
      done: false,
    }),

    validateAction(_ctx, action) {
      return readGift(action)
        ? { ok: true }
        : { ok: false, reason: action.type === ACTIONS.gift ? 'invalid_schema' : 'unknown_action' };
    },

    reduceAction(ctx, action) {
      const gift = readGift(action);
      if (!gift) return { state: ctx.state };
      const tier = giftTierOf(gift.coins);
      const who = {
        actorId: action.actorId,
        via: 'gift' as const,
        giftName: gift.giftName,
        ...(tier !== null && { giftTier: tier }),
      };
      if (gift.do === GIFT_THANKS) {
        return {
          state: ctx.state,
          effects: [{ type: EFFECTS.thanked, ...who, payload: { size: gift.size } }],
        };
      }
      const points = pointsOf(gift.do, gift.amount, gift.coins, gift.units);
      const s: GiftGoalState = {
        ...ctx.state,
        total: ctx.state.total + points,
        gifts: ctx.state.gifts + 1,
      };
      const effects: GameEffect[] = [
        {
          type: EFFECTS.counted,
          ...who,
          amount: Math.min(1_000_000, points),
          payload: { size: gift.size, units: gift.units, goal: s.index + 1 },
        },
      ];
      if (!s.done) {
        s.count += points;
        let completed = 0;
        while (!s.done && s.count >= goalAt(s.index).target && completed < MAX_GOALS_PER_GIFT) {
          const g = goalAt(s.index);
          completed += 1;
          s.reached += 1;
          s.count -= g.target;
          const last = s.index === goals.length - 1;
          if (completed <= MAX_CELEBRATIONS_PER_GIFT)
            effects.push({
              type: EFFECTS.reached,
              actorId: action.actorId,
              amount: Math.min(1_000_000, g.target),
              payload: { number: s.index + 1, reward: g.reward, last },
            });
          if (!last) s.index += 1;
          else if (config.afterLast === 'repeat') s.index = 0;
          else {
            s.done = true;
            s.count = g.target;
          }
        }
        // A gift worth more than ten goals: what is left does not roll on and on.
        if (!s.done) s.count = Math.min(s.count, goalAt(s.index).target - 1);
      }
      return { state: s, effects };
    },

    score: (state) => ({ points: state.total }),

    mapEvent(event: LiveEvent): GameAction[] {
      if (event.type !== 'gift' || !event.actorId) return [];
      const parsed = GiftPayloadSchema.safeParse(event.payload);
      if (!parsed.success || !parsed.data.streakEnd) return [];
      const g = parsed.data;
      const r = giftActionOf(g, config);
      return [
        {
          schemaVersion: 1,
          actionId: actionIdFor(event),
          sessionId: event.sessionId,
          actorId: event.actorId,
          type: ACTIONS.gift,
          params: {
            do: r.action,
            amount: r.amount,
            coins: g.coinValue,
            units: g.repeatCount,
            giftName: g.giftName,
            size: r.size,
          },
        },
      ];
    },

    publicState(state): Record<string, unknown> {
      const g = goalAt(state.index);
      const last = state.index === goals.length - 1;
      const following = last
        ? config.afterLast === 'repeat'
          ? first
          : null
        : goalAt(state.index + 1);
      const view: GiftGoalPublicState = {
        title: config.title,
        unit: config.unit,
        goal: { number: state.index + 1, target: g.target, count: state.count, reward: g.reward },
        goals: goals.length,
        next:
          following && !state.done ? { reward: following.reward, target: following.target } : null,
        reached: state.reached,
        total: state.total,
        done: state.done,
      };
      return view as unknown as Record<string, unknown>;
    },
  };
}

/** For tests that need the full module type. */
export type GiftGoalModule = GameModule<GiftGoalState>;
