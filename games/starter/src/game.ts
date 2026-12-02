// #region imports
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
// #endregion imports

// #region names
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
// #endregion names

// #region action-id
/**
 * One stable action id per provider event: a provider that delivers the same event twice gives
 * the same id, and the session applies an action id at most once. Ids are at most 128 characters.
 */
export function actionIdFor(event: LiveEvent): string {
  const raw = `${event.provider}:${event.externalEventId ?? event.eventId}`;
  return raw.length <= 128 ? raw : `${event.provider}:h${deriveSeed(0, raw).toString(36)}`;
}
// #endregion action-id

// #region intents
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
// #endregion intents

/**
 * Build the Tug of War game module. Every rule is a pure function of (state, action, now, rng):
 * no clock, no `Math.random()`, no I/O. See games/starter/README.md for the rules in plain words.
 */
export function createTugOfWar(
  overrides: Partial<TugOfWarConfig> = {},
): Readonly<GameModule<TugOfWarState>> {
  const config: TugOfWarConfig = { ...DEFAULT_CONFIG, ...overrides };

  // #region rules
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
  // #endregion rules

  const module: GameModule<TugOfWarState> = {
    manifest: MANIFEST,

    // #region initial-state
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
    // #endregion initial-state

    // #region map-event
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
    // #endregion map-event

    // #region validate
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
    // #endregion validate

    // #region reduce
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
    // #endregion reduce

    // #region tick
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
    // #endregion tick

    // #region round
    // Where the round is, whatever the state looks like: the host waits for the recap and starts
    // the next round when this says `ended` (SDK proposal P4).
    round: (s) => ({
      index: s.round.index,
      phase: s.round.phase,
      winner: s.round.winner,
      endsAt: s.round.endsAt,
    }),
    // #endregion round

    // #region views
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
    // #endregion views
  };

  // #region define
  // Validates the manifest and the module's shape once, and freezes it.
  return defineGame(module);
  // #endregion define
}
