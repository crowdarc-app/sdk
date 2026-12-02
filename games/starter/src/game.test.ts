// #region unit-helpers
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
// #endregion unit-helpers

describe('manifest', () => {
  it('is valid and says honestly where the game can run', () => {
    expect(game.manifest.gameId).toBe('tug-of-war');
    expect(compatibility(MANIFEST).summary).toBe(
      'Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)',
    );
  });
});

describe('round lifecycle', () => {
  it('opens the round on the first tick and refuses moves before that', () => {
    const waiting = game.createInitialState(1);
    expect(apply(waiting, pull('ana'))).toMatchObject({
      status: 'rejected',
      reason: 'round_not_active',
    });
    const { state, effects } = tick(waiting, 5_000);
    expect(state.round).toMatchObject({ index: 1, phase: 'active', endsAt: 95_000 });
    expect(effects).toEqual([
      { type: EFFECTS.roundStarted, payload: { round: 1, endsAt: 95_000 } },
    ]);
  });

  it('hands back the same state object when a tick changes nothing', () => {
    const state = opened();
    expect(tick(state, 1_000).state).toBe(state);
  });

  it('ends at the deadline with the side the marker is on, or a draw at the centre', () => {
    const red = { ...opened(), rope: 12 };
    expect(tick(red, 90_000).state.round).toMatchObject({ phase: 'ended', winner: 'red' });
    const blue = { ...opened(), rope: -0.5 };
    expect(tick(blue, 90_000).state.round.winner).toBe('blue');
    const level = tick(opened(), 90_000);
    expect(level.state.round.winner).toBe('draw');
    expect(level.effects?.[0]).toMatchObject({
      type: EFFECTS.roundEnded,
      payload: { round: 1, winner: 'draw', rope: 0 },
    });
  });

  it('ends at once when a team drags the marker to the win line', () => {
    const almost = { ...accept(opened(), join('ana', 'red')).state, rope: 99.5 };
    const { state, effects } = accept(almost, pull('ana'));
    expect(state.rope).toBe(100);
    expect(state.round).toMatchObject({ phase: 'ended', winner: 'red' });
    expect(effects.map((e) => e.type)).toEqual([EFFECTS.pulled, EFFECTS.roundEnded]);
    expect(apply(state, pull('ana'), 5_000)).toMatchObject({ reason: 'round_not_active' });
  });

  it('starts every round fresh, keeping only the round number', () => {
    const played = accept(opened(), pull('ana')).state;
    const next = game.createInitialState(2, played);
    expect(next).toMatchObject({ round: { index: 2, phase: 'waiting' }, rope: 0, players: {} });
  });
});

describe('pulling', () => {
  // #region unit-pull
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
  // #endregion unit-pull

  it('pulls blue the other way', () => {
    const blue = accept(opened(), join('bo', 'blue')).state;
    expect(accept(blue, pull('bo')).state.rope).toBeLessThan(0);
  });

  it('auto-joins a newcomer to the smaller team', () => {
    let s = accept(opened(), join('ana', 'red')).state;
    const { state, effects } = accept(s, pull('cy'));
    expect(state.players.cy?.team).toBe('blue');
    expect(effects[0]).toEqual({ type: EFFECTS.joined, teamId: 'blue', actorId: 'cy' });
    s = accept(state, pull('dee')).state; // 1 v 1: a tie goes to red
    expect(s.players.dee?.team).toBe('red');
  });

  it('locks the team for the round', () => {
    const s = accept(opened(), join('ana', 'red')).state;
    expect(apply(s, join('ana', 'blue'))).toMatchObject({
      status: 'rejected',
      reason: 'team_locked',
    });
    expect(accept(s, join('ana', 'red')).state).toBe(s); // naming the same team again: no change
  });

  it('lets the smaller team pull harder, up to the cap', () => {
    let s = opened();
    for (const id of ['r1', 'r2', 'r3', 'r4']) s = accept(s, join(id, 'red')).state;
    s = accept(s, join('b1', 'blue')).state;
    // A gift's strength is fixed (no dice), so the multiplier is easy to see: a tier-1 gift
    // pulls 4, and blue's 4 v 1 is capped at 2x.
    expect(accept(s, gift('b1', 1)).state.rope).toBe(-8);
    expect(accept(s, gift('r1', 1)).state.rope).toBe(4);
  });
});

describe('gifts', () => {
  it('pull by a fixed tier, not by what was spent', () => {
    const s = accept(opened(), join('ana', 'red')).state;
    expect(accept(s, gift('ana', 1)).state.rope).toBe(4);
    expect(accept(s, gift('ana', 100)).state.rope).toBe(6);
    expect(accept(s, gift('ana', 1_000)).state.rope).toBe(8);
    expect(accept(s, gift('ana', 15_000)).state.rope).toBe(8); // fifteen times the coins, same pull
  });

  it('count once per cooldown; a gift sent sooner is thanked but adds nothing', () => {
    const s = accept(accept(opened(), join('ana', 'red')).state, gift('ana', 1_000), 1_000).state;
    const again = accept(s, gift('ana', 1_000), 5_000);
    expect(again.state.rope).toBe(s.rope);
    expect(again.effects).toEqual([
      {
        type: EFFECTS.cheered,
        teamId: 'red',
        actorId: 'ana',
        via: 'gift',
        giftName: 'Crown',
        // The platform's tier for screens (1,000 coins): the pull itself is the game's own table.
        giftTier: 4,
      },
    ]);
    expect(accept(s, gift('ana', 1_000), 11_000).state.rope).toBe(16);
  });

  it('do not use up the comment pull, and the comment pull does not use up the gift', () => {
    const s = accept(accept(opened(), join('ana', 'red')).state, pull('ana'), 1_000).state;
    expect(accept(s, gift('ana', 1), 1_100).state.rope).toBe(s.rope + 4);
  });

  it('can be switched off, and the game still plays', () => {
    const noGifts = createTugOfWar({ gifts: { ...DEFAULT_CONFIG.gifts, enabled: false } });
    const s = accept(opened(noGifts), join('ana', 'red'), 1_000, noGifts).state;
    expect(apply(s, gift('ana', 1_000), 1_000, noGifts)).toMatchObject({
      status: 'rejected',
      reason: 'game_rejected',
    });
    expect(accept(s, pull('ana'), 1_000, noGifts).state.rope).toBeGreaterThan(0);
  });

  it('a free gift does not pull: no rule covers it, so it is only thanked', () => {
    const out = accept(opened(), gift('ana', 0));
    expect(out.state.rope).toBe(0);
    expect(out.effects.map((e) => e.type)).toEqual([EFFECTS.joined, EFFECTS.cheered]);
  });
});

describe("the creator's gift rules (ADR-034)", () => {
  const withRules = (rules: GiftRule[]) =>
    createTugOfWar({ gifts: { ...DEFAULT_CONFIG.gifts, rules } });
  const named = (actorId: string, giftId: string, giftName: string, coinValue: number) =>
    action(actorId, ACTIONS.gift, { params: { giftId, giftName, coinValue } });

  it('the defaults are the old tiers exactly', () => {
    expect(DEFAULT_CONFIG.gifts.rules).toEqual([
      { when: { coinsFrom: 1, coinsTo: 99 }, do: 'pull', amount: 4 },
      { when: { coinsFrom: 100, coinsTo: 999 }, do: 'pull', amount: 6 },
      { when: { coinsFrom: 1_000 }, do: 'pull', amount: 8 },
    ]);
  });

  it('a rule for one gift wins over its coin range, by id or by name', () => {
    const g = withRules([
      { when: { gift: '5655', name: 'Rose' }, do: 'pull', amount: 8 },
      { when: { coinsFrom: 1 }, do: 'pull', amount: 1 },
    ]);
    const s = accept(opened(g), join('ana', 'red'), 1_000, g).state;
    expect(accept(s, named('ana', '5655', 'Rose', 1), 1_000, g).state.rope).toBe(8);
    expect(accept(s, named('ana', 'other-id', 'rose', 1), 1_000, g).state.rope).toBe(8);
    expect(accept(s, named('ana', '1', 'Heart', 5), 1_000, g).state.rope).toBe(1);
  });

  it('a surge doubles the team pulls for a few seconds, an anchor halves the other team', () => {
    const g = withRules([
      { when: { gift: 'surge-gift', name: 'Lion' }, do: 'surge', amount: 5 },
      { when: { gift: 'anchor-gift', name: 'Galaxy' }, do: 'anchor', amount: 5 },
      { when: { coinsFrom: 1 }, do: 'pull', amount: 4 },
    ]);
    let s = opened(g);
    for (const [id, team] of [
      ['r', 'red'],
      ['b', 'blue'],
      ['r2', 'red'],
    ] as const)
      s = accept(s, join(id, team), 1_000, g).state;
    const surged = accept(s, named('r', 'surge-gift', 'Lion', 29_999), 1_000, g);
    expect(surged.state.rope).toBe(0);
    expect(surged.effects).toEqual([
      expect.objectContaining({ type: EFFECTS.surged, teamId: 'red', amount: 5, via: 'gift' }),
    ]);
    // A red gift pull while the surge is on counts double; after it ends, as usual.
    expect(accept(surged.state, named('r2', '1', 'Heart', 5), 3_000, g).state.rope).toBe(8);
    expect(accept(surged.state, named('r2', '1', 'Heart', 5), 6_000, g).state.rope).toBe(4);
    // Blue drops an anchor on red: red's pulls count half.
    const anchored = accept(surged.state, named('b', 'anchor-gift', 'Galaxy', 1_000), 2_000, g);
    expect(anchored.effects[0]).toMatchObject({ type: EFFECTS.anchored, teamId: 'blue' });
    expect(accept(anchored.state, named('r2', '1', 'Heart', 5), 3_000, g).state.rope).toBe(4);
    // The gifter's own gift cooldown holds whatever the gift did.
    const again = accept(surged.state, named('r', '1', 'Heart', 5), 2_000, g);
    expect(again.effects.map((e) => e.type)).toEqual([EFFECTS.cheered]);
  });

  it('thanks only: the gift is thanked, the marker does not move', () => {
    const g = withRules([{ when: { coinsFrom: 1 }, do: 'thanks' }]);
    const out = accept(opened(g), gift('ana', 1_000), 1_000, g);
    expect(out.state.rope).toBe(0);
    expect(out.effects.at(-1)).toMatchObject({ type: EFFECTS.cheered, giftName: 'Crown' });
  });

  it('never pulls more than the action allows, whatever the rule says', () => {
    const g = withRules([{ when: { coinsFrom: 1 }, do: 'pull', amount: 500 }]);
    expect(accept(opened(g), gift('ana', 1), 1_000, g).state.rope).toBe(8);
  });
});

describe('fairness', () => {
  it('one heavy gifter cannot out-pull three players who keep pulling', () => {
    let s = opened();
    for (const id of ['r1', 'r2', 'r3']) s = accept(s, join(id, 'red')).state;
    s = accept(s, join('whale', 'blue')).state;
    let counted = 0;
    let thanked = 0;
    // A top gift every second for a minute, against three players pulling as often as allowed.
    for (let now = 0; now <= 60_000 && s.round.phase === 'active'; now += 100) {
      if (now % 1_000 === 0) {
        const out = accept(s, gift('whale', 15_000), now);
        s = out.state;
        if (out.effects.some((e) => e.type === EFFECTS.cheered)) thanked += 1;
        else counted += 1;
      }
      for (const id of ['r1', 'r2', 'r3']) {
        const out = apply(s, pull(id), now);
        if (out.status === 'accepted') s = out.state;
      }
    }
    expect(s.round.winner).toBe('red');
    expect(counted).toBeLessThanOrEqual(Math.ceil(60_000 / DEFAULT_CONFIG.gifts.cooldownMs) + 1);
    expect(thanked).toBeGreaterThan(counted);
  });
});

describe('input checks', () => {
  it('refuses malformed and unknown actions before any rule', () => {
    const s = opened();
    expect(apply(s, { type: ACTIONS.pull })).toMatchObject({ reason: 'invalid_schema' });
    expect(apply(s, action('ana', ACTIONS.join))).toMatchObject({ reason: 'invalid_schema' });
    expect(apply(s, action('ana', ACTIONS.pull, { params: { via: 'telepathy' } }))).toMatchObject({
      reason: 'invalid_schema',
    });
    expect(apply(s, action('ana', ACTIONS.gift, { params: { coinValue: -1 } }))).toMatchObject({
      reason: 'invalid_schema',
    });
    expect(apply(s, action('ana', 'tug-of-war.teleport'))).toMatchObject({
      reason: 'unknown_action',
    });
    expect(apply(s, { ...pull('ana'), sessionId: 'another' })).toMatchObject({
      reason: 'wrong_session',
    });
  });
});

describe('purity', () => {
  const deepFreeze = <T>(value: T): T => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) deepFreeze(child);
      Object.freeze(value);
    }
    return value;
  };

  const script = (sessionSeed: number) => {
    let s = deepFreeze(opened());
    const effects: GameEffect[] = [];
    const moves = [join('ana', 'red'), pull('ana'), pull('bo'), gift('bo', 100), pull('cy')];
    moves.forEach((m, i) => {
      const out = applyAction(game, {
        sessionId: SESSION,
        state: s,
        now: i * 2_000,
        sessionSeed,
        action: m,
      });
      if (out.status !== 'accepted') throw new Error(out.reason);
      s = deepFreeze(out.state); // frozen: any mutation inside the game would throw
      effects.push(...out.effects);
    });
    return { s, effects };
  };

  it('never mutates its input and gives the same result for the same input', () => {
    seq = 1_000;
    const a = script(42);
    seq = 1_000;
    const b = script(42);
    expect(b).toEqual(a);
  });

  it('keeps the state plain JSON and every effect valid', () => {
    const { s, effects } = script(7);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    for (const e of effects) expect(GameEffectSchema.safeParse(e).success).toBe(true);
  });

  it('shows clients the teams, never the players', () => {
    const s = accept(opened(), join('ana', 'red')).state;
    const view = game.publicState?.(s);
    expect(view).toEqual({
      round: s.round,
      rope: 0,
      winAt: 100,
      gifts: true,
      teams: { red: { players: 1, pulls: 0 }, blue: { players: 0, pulls: 0 } },
    });
    expect(JSON.stringify(view)).not.toContain('ana');
  });
});

describe('mapEvent', () => {
  const event = (over: Partial<LiveEvent> = {}): LiveEvent => ({
    schemaVersion: 1,
    eventId: 'e1',
    sessionId: SESSION,
    provider: 'simulator',
    type: 'comment',
    actorId: 'sim:1',
    receivedAt: '2026-11-17T18:00:00.000Z',
    payload: { text: 'pull' },
    ...over,
  });
  const map = (e: LiveEvent) => game.mapEvent?.(e) ?? [];

  it('turns chat commands into actions and ignores ordinary chat', () => {
    expect(map(event())).toEqual([
      {
        schemaVersion: 1,
        actionId: 'simulator:e1',
        sessionId: SESSION,
        actorId: 'sim:1',
        type: ACTIONS.pull,
        params: { via: 'comment' },
      },
    ]);
    expect(map(event({ payload: { text: 'join blue' } }))[0]).toMatchObject({
      type: ACTIONS.join,
      teamId: 'blue',
    });
    expect(map(event({ payload: { text: 'gg' } }))).toEqual([]);
  });

  it('turns website actions into the same actions', () => {
    const web = (payload: Record<string, unknown>) =>
      map(event({ provider: 'web', type: 'web.action', actorId: 'web:1', payload }));
    expect(web({ action: 'pull' })[0]).toMatchObject({
      type: ACTIONS.pull,
      params: { via: 'web' },
    });
    expect(web({ action: 'join', team: 'red' })[0]).toMatchObject({ teamId: 'red' });
    expect(web({ action: 'attack' })).toEqual([]);
    expect(web({ action: 'pull', extra: 1 })).toEqual([]);
  });

  it('counts a gift streak once, on its final event', () => {
    const giftEvent = (repeatCount: number, streakEnd: boolean) =>
      event({
        type: 'gift',
        externalEventId: `streak-1:${repeatCount}`,
        payload: { giftId: 'heart', giftName: 'Heart', coinValue: 5, repeatCount, streakEnd },
      });
    expect(map(giftEvent(1, false))).toEqual([]);
    expect(map(giftEvent(2, true))[0]).toMatchObject({
      type: ACTIONS.gift,
      params: { giftName: 'Heart', coinValue: 5 },
    });
  });

  it('ignores likes, follows, shares and events without an actor', () => {
    expect(map(event({ type: 'like', payload: { count: 3 } }))).toEqual([]);
    expect(map(event({ type: 'follow', payload: {} }))).toEqual([]);
    expect(map(event({ actorId: undefined }))).toEqual([]);
  });

  it('gives a redelivered event the same action id, at most 128 characters long', () => {
    const a = event({ eventId: 'first-delivery', externalEventId: 'provider-77' });
    const b = event({ eventId: 'second-delivery', externalEventId: 'provider-77' });
    expect(actionIdFor(a)).toBe(actionIdFor(b));
    const long = actionIdFor(event({ externalEventId: 'x'.repeat(128) }));
    expect(long.length).toBeLessThanOrEqual(128);
    expect(long).toBe(actionIdFor(event({ eventId: 'other', externalEventId: 'x'.repeat(128) })));
  });
});

describe('in a real session', () => {
  it('runs rounds back to back through GameSession', () => {
    let now = 0;
    const session = new GameSession<TugOfWarState>({
      sessionId: SESSION,
      game,
      seed: 7,
      clock: () => now,
    });
    expect(session.submit(pull('ana'))).toMatchObject({ reason: 'round_not_active' }); // lobby

    session.start();
    expect(session.state.round.phase).toBe('active');
    const first = pull('ana');
    expect(session.submit(first).status).toBe('accepted');
    expect(session.submit(first)).toMatchObject({ status: 'rejected', reason: 'duplicate' });

    now += DEFAULT_CONFIG.roundMs;
    session.tick();
    expect(session.state.round.phase).toBe('ended');

    session.nextRound();
    expect(session.state.round).toMatchObject({ index: 2, phase: 'active' });
    expect(session.state.players).toEqual({});
  });
});
