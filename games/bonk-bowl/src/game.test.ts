import {
  compatibility,
  type GameAction,
  type GameEffect,
  GameEffectSchema,
  type LiveEvent,
  type TeamId,
} from '@platform/event-contracts';
import { applyAction, createContext, type GiftRule } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { type BonkBowlConfig, DEFAULT_CONFIG } from './config.ts';
import { ACTIONS, actionIdFor, createBonkBowl, EFFECTS } from './game.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings, SETTINGS } from './settings.ts';
import type { BonkBowlPublicState, BonkBowlState, Fighter } from './state.ts';

const SESSION = 'test-session';
const game = createBonkBowl();
type Game = ReturnType<typeof createBonkBowl>;

let seq = 0;
const action = (actorId: string, type: string, extra: Partial<GameAction> = {}): GameAction => ({
  schemaVersion: 1,
  actionId: `a${++seq}`,
  sessionId: SESSION,
  actorId,
  type,
  ...extra,
});
const bonk = (actorId: string, team?: TeamId) =>
  action(actorId, ACTIONS.bonk, { params: { via: 'comment' }, ...(team && { teamId: team }) });
const like = (actorId: string) => action(actorId, ACTIONS.like);
const event = (
  type: LiveEvent['type'],
  payload: Record<string, unknown>,
  actorId = 'tiktok:1',
): LiveEvent => ({
  schemaVersion: 1,
  eventId: `e-${++seq}`,
  sessionId: SESSION,
  provider: 'tiktok',
  type,
  actorId,
  receivedAt: '2026-11-19T18:00:00.000Z',
  payload,
});
/** A game whose creator set these gift rules (everything else as by default). */
const rulesOf = (rules: GiftRule[]) =>
  createBonkBowl({ gifts: { ...DEFAULT_CONFIG.gifts, rules } });
const gift = (actorId: string, coinValue: number, giftName = 'Crown') =>
  action(actorId, ACTIONS.gift, { params: { giftName, coinValue } });

function tick(state: BonkBowlState, now: number, g: Game = game) {
  if (!g.tick) throw new Error('the game has no tick');
  return g.tick(createContext(SESSION, state, now, 1, `tick:${now}`));
}

/** Tick every 250 ms from `from` to `to`, collecting the effects. */
function run(state: BonkBowlState, from: number, to: number, g: Game = game) {
  let s = state;
  const effects: GameEffect[] = [];
  for (let t = from; t <= to; t += 250) {
    const r = tick(s, t, g);
    s = r.state;
    effects.push(...(r.effects ?? []));
  }
  return { state: s, effects };
}

const apply = (state: BonkBowlState, a: unknown, now = 1_000, g: Game = game) =>
  applyAction(g, { sessionId: SESSION, state, now, sessionSeed: 1, action: a });

function accept(state: BonkBowlState, a: unknown, now = 1_000, g: Game = game) {
  const outcome = apply(state, a, now, g);
  if (outcome.status !== 'accepted') throw new Error(`refused: ${outcome.reason}`);
  return outcome;
}

/** A round that has just opened at engine time 0. */
const opened = (g: Game = game) => tick(g.createInitialState(1), 0, g).state;

const view = (s: BonkBowlState, g: Game = game) => g.publicState?.(s) as BonkBowlPublicState;
const types = (effects: readonly GameEffect[] | undefined) => (effects ?? []).map((e) => e.type);
const viewers = (s: BonkBowlState) => Object.values(s.fighters).filter((f) => f.kind === 'viewer');

/** A fighter at rest, ready to be placed by a test. */
const body = (over: Partial<Fighter>): Fighter => ({
  kind: 'viewer',
  actorId: null,
  team: null,
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  hp: 120,
  maxHp: 120,
  shieldUntil: 0,
  growUntil: 0,
  powerUntil: 0,
  expiresAt: 0,
  nextDashAt: 1e12,
  target: null,
  retargetAt: 1e12,
  lastBy: null,
  lastAt: 0,
  look: 0,
  ...over,
});

/** An active round at `now` holding exactly these fighters (their viewers joined). */
function arena(
  fighters: Record<string, Partial<Fighter>>,
  over: Partial<BonkBowlState> = {},
  g: Game = game,
): BonkBowlState {
  const s = g.createInitialState(1);
  const all: Record<string, Fighter> = {};
  const players: BonkBowlState['players'] = {};
  for (const [id, f] of Object.entries(fighters)) {
    all[id] = body(f);
    if (f.actorId && (f.kind ?? 'viewer') === 'viewer')
      players[f.actorId] = {
        fighter: id,
        team: f.team ?? null,
        queued: false,
        backAt: 0,
        dashAt: 0,
        likeAt: 0,
        giftAt: 0,
        bonks: 0,
        outs: 0,
      };
  }
  return {
    ...s,
    round: { ...s.round, phase: 'active', startedAt: 0, endsAt: 90_000, closesAt: 54_000 },
    simAt: 1_000,
    fighters: all,
    players,
    nextId: 100,
    ...over,
  };
}

describe('manifest', () => {
  it('is valid and says honestly where the game can run', () => {
    expect(game.manifest.gameId).toBe('bonk-bowl');
    expect(compatibility(MANIFEST).summary).toBe(
      'Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)',
    );
  });
});

describe('joining', () => {
  it('queues viewers who type JOIN before the start, and drops them in when the round opens', () => {
    const waiting = game.createInitialState(1);
    const queued = accept(waiting, bonk('ana'), 0);
    expect(types(queued.effects)).toEqual([EFFECTS.waiting]);
    expect(queued.state.queue).toEqual(['ana']);

    const { state, effects } = tick(queued.state, 5_000);
    expect(state.round).toMatchObject({
      phase: 'active',
      kind: 'brawl',
      startedAt: 5_000,
      endsAt: 95_000,
      closesAt: 59_000,
    });
    expect(types(effects).slice(0, 2)).toEqual([EFFECTS.roundStarted, EFFECTS.droppedIn]);
    expect(viewers(state).map((f) => f.actorId)).toEqual(['ana']);
    expect(state.queue).toEqual([]);
    // House fighters fill the ring up to ten bodies, so it is never empty.
    expect(Object.keys(state.fighters)).toHaveLength(DEFAULT_CONFIG.houseMin);
  });

  it('drops a viewer in at once during the round, and a second BONK makes them dash', () => {
    const s = opened();
    const joined = accept(s, bonk('ana'), 1_000);
    const fid = joined.state.players.ana?.fighter as string;
    expect(joined.state.fighters[fid]).toMatchObject({ kind: 'viewer', actorId: 'ana', hp: 120 });
    expect(joined.effects?.[0]).toMatchObject({ type: EFFECTS.droppedIn, actorId: 'ana' });

    const dashed = accept(joined.state, bonk('ana'), 1_500);
    expect(types(dashed.effects)).toEqual([EFFECTS.lunged]);
    const f = dashed.state.fighters[fid] as Fighter;
    expect(Math.hypot(f.vx, f.vy)).toBeGreaterThan(DEFAULT_CONFIG.fighter.dashSpeed * 0.9);
    // One dash per 2.5 seconds.
    expect(apply(dashed.state, bonk('ana'), 2_000)).toMatchObject({
      status: 'rejected',
      reason: 'cooldown',
      message: 'bonk again in 2s',
    });
    expect(apply(dashed.state, bonk('ana'), 4_000).status).toBe('accepted');
  });

  it('lets the website’s join drop a player in, and never dash: a page sends it every round', () => {
    const webJoin = (id: string) =>
      action(id, ACTIONS.bonk, { params: { via: 'web', join: true } });
    const lobby = accept(game.createInitialState(1), webJoin('zoe'), 0);
    expect(accept(lobby.state, webJoin('zoe'), 0)).toMatchObject({ effects: [] });
    const s = accept(opened(), webJoin('zoe'), 1_000);
    expect(types(s.effects)).toEqual([EFFECTS.droppedIn]);
    const again = accept(s.state, webJoin('zoe'), 1_200);
    expect(again.state).toBe(s.state);
    // BONK still dashes at once afterwards.
    expect(types(accept(again.state, bonk('zoe'), 1_300).effects)).toEqual([EFFECTS.lunged]);
  });

  it('lets house fighters step out for viewers, then queues viewers once the ring is full', () => {
    const g = createBonkBowl({ ringCap: 12, houseMin: 10 });
    let s = opened(g);
    for (let i = 0; i < 12; i++) s = accept(s, bonk(`v${i}`), 1_000, g).state;
    expect(viewers(s)).toHaveLength(12);
    expect(Object.values(s.fighters).some((f) => f.kind === 'house')).toBe(false);

    const full = accept(s, bonk('late'), 1_000, g);
    expect(full.effects?.[0]).toMatchObject({
      type: EFFECTS.waiting,
      actorId: 'late',
      payload: { place: 1, next: false },
    });
    expect(full.state.queue).toEqual(['late']);
    expect(apply(full.state, bonk('late'), 1_100, g)).toMatchObject({
      status: 'rejected',
      reason: 'game_rejected',
    });
  });

  it('refuses joins over the queue’s limit, and fills the ring from the queue in order', () => {
    const g = createBonkBowl({ ringCap: 2, houseMin: 0, queueCap: 2 });
    let s = opened(g);
    for (const id of ['a', 'b', 'c', 'd']) s = accept(s, bonk(id), 1_000, g).state;
    expect(s.queue).toEqual(['c', 'd']);
    expect(apply(s, bonk('e'), 1_000, g)).toMatchObject({
      status: 'rejected',
      reason: 'game_rejected',
      message: 'the ring is full: try again soon',
    });
    // Someone leaves the ring: the first in line drops in.
    const a = s.players.a?.fighter as string;
    const fighters = { ...s.fighters };
    delete fighters[a];
    const next = tick({ ...s, fighters }, 1_250, g).state;
    expect(next.queue).toEqual(['d']);
    expect(viewers(next).map((f) => f.actorId)).toEqual(['b', 'c']);
  });

  it('keeps the ring empty without house fighters until someone joins', () => {
    const g = createBonkBowl({ houseMin: 0 });
    const s = opened(g);
    expect(s.fighters).toEqual({});
    expect(run(s, 250, 5_000, g).state.fighters).toEqual({});
  });
});

describe('the fight', () => {
  it('moves fighters on their own: they find each other, bump and get hurt', () => {
    let s = opened();
    for (let i = 0; i < 20; i++) s = accept(s, bonk(`v${i}`), 1_000).state;
    const before = JSON.stringify(s.fighters);
    const { state, effects } = run(s, 1_250, 20_000);
    expect(JSON.stringify(state.fighters)).not.toBe(before);
    expect(types(effects)).toContain(EFFECTS.bump);
    expect(Object.values(state.fighters).some((f) => f.hp < f.maxHp)).toBe(true);
    // Everyone stays inside the ring or goes out: nobody is left floating past the edge.
    for (const f of Object.values(state.fighters))
      expect(Math.hypot(f.x, f.y)).toBeLessThanOrEqual(state.ringRadius * 1.02);
  });

  it('bonks out a fighter pushed past the edge, and gives the pusher the bonk', () => {
    const s = arena({
      f1: { actorId: 'ana', x: 950, y: 0 },
      f2: { actorId: 'bo', x: 850, y: 0, vx: 1_500 },
    });
    const { state, effects } = tick(s, 1_250);
    const out = (effects ?? []).find((e) => e.type === EFFECTS.bonked);
    expect(out).toMatchObject({
      actorId: 'ana',
      payload: { fighter: 'f1', how: 'ring', by: 'bo' },
    });
    expect(state.fighters.f1).toBeUndefined();
    expect(state.knockouts).toBe(1);
    expect(state.players.bo?.bonks).toBe(1);
    expect(state.players.ana).toMatchObject({ fighter: null, outs: 1, backAt: 1_250 + 3_000 });
  });

  it('hurts fighters in hard bumps, but not through a shield', () => {
    const ram = { actorId: 'bo', x: -120, y: 0, vx: 1_400 };
    const hurt = tick(arena({ f1: { actorId: 'ana' }, f2: ram }), 1_250).state;
    expect(hurt.fighters.f1?.hp).toBeLessThan(120);
    const shielded = tick(arena({ f1: { actorId: 'ana', shieldUntil: 5_000 }, f2: ram }), 1_250);
    expect(shielded.state.fighters.f1?.hp).toBe(120);
  });

  it('lets a bonked-out viewer drop back in after a moment, while the ring is open', () => {
    const s = arena(
      {},
      {
        players: {
          ana: {
            fighter: null,
            team: null,
            queued: false,
            backAt: 4_000,
            dashAt: 0,
            likeAt: 0,
            giftAt: 0,
            bonks: 0,
            outs: 1,
          },
        },
      },
    );
    expect(apply(s, bonk('ana'), 2_000)).toMatchObject({
      status: 'rejected',
      reason: 'cooldown',
      message: 'back in the ring in 2s',
    });
    expect(types(accept(s, bonk('ana'), 4_000).effects)).toEqual([EFFECTS.droppedIn]);
    // Without "back in after a bonk", they wait for the next round.
    const once = createBonkBowl({ rejoin: { enabled: false, afterMs: 3_000 } });
    const later = accept(s, bonk('ana'), 4_000, once);
    expect(later.effects?.[0]).toMatchObject({ type: EFFECTS.waiting, payload: { next: true } });
    const waiting = accept(s, like('ana'), 4_000, once);
    expect(tick(waiting.state, 4_250, once).state.queue).toEqual(['ana']);
    expect(apply(s, like('ana'), 2_000)).toMatchObject({ status: 'rejected', reason: 'cooldown' });
    expect(once.createInitialState(2, later.state).queue).toEqual(['ana']);
  });
});

describe('the ring closes', () => {
  it('closes at 60 % of the round, then shrinks to its smallest just before the end', () => {
    let s = opened();
    for (let i = 0; i < 6; i++) s = accept(s, bonk(`v${i}`), 1_000).state;
    const before = run(s, 1_250, 53_750);
    expect(before.state.closed).toBe(false);
    expect(before.state.ringRadius).toBe(1_000);
    const at = tick(before.state, 54_000);
    expect(types(at.effects)).toContain(EFFECTS.ringClosed);
    expect(at.state.closed).toBe(true);
    // Nobody new drops in: a JOIN now is for the next round.
    const late = accept(at.state, bonk('late'), 54_100);
    expect(late.effects?.[0]).toMatchObject({ type: EFFECTS.waiting, payload: { next: true } });
    expect(Object.values(late.state.fighters).length).toBe(Object.values(at.state.fighters).length);
    const end = run(at.state, 54_250, 86_000).state;
    if (end.round.phase === 'active') expect(end.ringRadius).toBe(DEFAULT_CONFIG.ring.minRadius);
  });

  it('ends the round when one viewer is left standing: they win a crown', () => {
    const s = arena(
      { f1: { actorId: 'ana', x: -400 }, f2: { kind: 'house', x: 400 } },
      { closed: true, contested: true },
    );
    const { state, effects } = tick(s, 60_000);
    expect(state.round).toMatchObject({ phase: 'ended', winner: 'ana', winnerTeam: null });
    expect(effects?.find((e) => e.type === EFFECTS.roundWon)).toMatchObject({
      actorId: 'ana',
      payload: { round: 1, wins: 1, fighter: 'f1' },
    });
    expect(state.crowns).toEqual({ ana: 1 });
    expect(state.champion).toBe('ana');
    // The tally and the champion carry over; the ring starts fresh.
    const next = game.createInitialState(2, state);
    expect(next).toMatchObject({ crowns: { ana: 1 }, champion: 'ana', fighters: {}, knockouts: 0 });
    expect(next.round).toMatchObject({ index: 2, phase: 'waiting' });
    expect(view(next).crowns).toEqual([{ actor: 'ana', wins: 1 }]);
  });

  it('plays a lone viewer to the end: with house fighters only, they must survive the clock', () => {
    const s = arena(
      { f1: { actorId: 'ana', x: -400 }, f2: { kind: 'house', x: 400 } },
      { closed: true, contested: false },
    );
    expect(tick(s, 60_000).state.round.phase).toBe('active');
    const end = tick(s, 90_000);
    expect(end.state.round).toMatchObject({ phase: 'ended', winner: 'ana' });
  });

  it('gives the round to the healthiest viewer when time is up', () => {
    const s = arena(
      {
        f1: { actorId: 'ana', x: -250, hp: 40 },
        f2: { actorId: 'bo', x: 250, hp: 90 },
        f3: { actorId: 'cy', y: 250, hp: 90 },
      },
      { closed: true, contested: true },
    );
    s.players.cy = { ...(s.players.cy as BonkBowlState['players'][string]), bonks: 2 };
    expect(tick(s, 90_000).state.round.winner).toBe('cy');
  });

  it('ends with no winner when nobody is left', () => {
    const s = arena({ f2: { kind: 'house', x: 400 } }, { closed: true, contested: true });
    const { state, effects } = tick(s, 60_000);
    expect(state.round).toMatchObject({ phase: 'ended', winner: 'draw' });
    expect(types(effects)).toContain(EFFECTS.noWinner);
  });

  it('freezes the ring once the round is over: the same state comes back', () => {
    const ended = tick(
      arena({ f1: { actorId: 'ana' } }, { closed: true, contested: true }),
      60_000,
    );
    expect(ended.state.round.phase).toBe('ended');
    expect(tick(ended.state, 61_000).state).toBe(ended.state);
  });
});

describe('likes', () => {
  it('heal a fighter a little, once every few seconds', () => {
    const s = arena({ f1: { actorId: 'ana', hp: 50 } });
    const healed = accept(s, like('ana'), 1_000);
    expect(healed.state.fighters.f1?.hp).toBe(53);
    expect(healed.effects?.[0]).toMatchObject({ type: EFFECTS.liked, actorId: 'ana', amount: 3 });
    expect(apply(healed.state, like('ana'), 2_000)).toMatchObject({
      status: 'rejected',
      reason: 'game_rejected',
    });
    expect(accept(healed.state, like('ana'), 5_000).state.fighters.f1?.hp).toBe(56);
  });

  it('admits a viewer from one like batch, then applies their completed gift as one attack', () => {
    const preset = SETTINGS.presets?.find((p) => p.id === 'arena-attacks');
    if (!preset) throw new Error('missing arena attack preset');
    const g = createBonkBowl(configFromSettings(preset.values));
    const mapped = (e: LiveEvent) => g.mapEvent?.(e) ?? [];
    const [join] = mapped(event('like', { count: 10 }, 'ana'));
    const joined = accept(opened(g), join, 1_000, g);
    expect(types(joined.effects)).toContain(EFFECTS.droppedIn);
    expect(viewers(joined.state)).toHaveLength(1);
    expect(types(accept(joined.state, like('ana'), 2_000, g).effects)).toEqual([EFFECTS.liked]);
    const rose = { giftId: 'rose', giftName: 'Rose', coinValue: 1, repeatCount: 3 };
    expect(mapped(event('gift', { ...rose, streakEnd: false }, 'ana'))).toEqual([]);
    const [attack] = mapped(event('gift', { ...rose, streakEnd: true }, 'ana'));
    expect(types(accept(joined.state, attack, 2_000, g).effects)).toEqual([EFFECTS.powerDash]);
    expect(types(accept(joined.state, gift('ana', 100), 2_000, g).effects)).toEqual([
      EFFECTS.shockwave,
    ]);
  });

  it('queues likes once, caps the line and carries late entries into the next round', () => {
    const g = createBonkBowl({ ringCap: 1, houseMin: 0, queueCap: 1 });
    expect(g.lobbyActions).toContain(ACTIONS.like);
    const lobby = accept(g.createInitialState(1), like('ana'), 0, g);
    expect(accept(lobby.state, like('ana'), 1, g).state).toBe(lobby.state);
    expect(apply(lobby.state, like('bo'), 2, g).status).toBe('rejected');
    const active = tick(lobby.state, 10, g).state;
    expect(viewers(active).map((f) => f.actorId)).toEqual(['ana']);
    const closed = accept({ ...active, closed: true }, like('bo'), 20, g).state;
    expect(closed.queue).toEqual(['bo']);
    expect(viewers(tick(g.createInitialState(2, closed), 30, g).state)[0]?.actorId).toBe('bo');
  });

  it('ignores likes from newcomers and fighters when the creator disables them', () => {
    const s = arena({ f1: { actorId: 'ana', hp: 50 } });
    const off = createBonkBowl({ likes: { ...DEFAULT_CONFIG.likes, enabled: false } });
    for (const id of ['ana', 'stranger']) {
      expect(apply(s, like(id), 1_000, off).status).toBe('rejected');
    }
  });
});

describe('gifts', () => {
  const at = () => arena({ f1: { actorId: 'ana', x: -200 }, f2: { actorId: 'bo', x: 100 } });

  it('give a small gift a shield', () => {
    const r = accept(at(), gift('ana', 1, 'Rose'), 1_000);
    expect(r.state.fighters.f1?.shieldUntil).toBe(1_000 + DEFAULT_CONFIG.powers.shieldMs);
    expect(r.effects?.[0]).toMatchObject({
      type: EFFECTS.shielded,
      actorId: 'ana',
      via: 'gift',
      giftName: 'Rose',
      giftTier: 1,
      payload: { fighter: 'f1', say: 'Shield up!' },
    });
  });

  it('let a medium gift grow the fighter, or make it power dash', () => {
    const grown = accept(at(), gift('ana', 10), 1_000);
    expect(grown.effects?.[0]).toMatchObject({ type: EFFECTS.grew, giftTier: 2 });
    expect(grown.state.fighters.f1?.growUntil).toBe(13_000);
    expect(view(grown.state).fighters.f1).toMatchObject({ big: true, size: 61 });
    expect(view({ ...grown.state, simAt: 13_000 }).fighters.f1).toMatchObject({
      big: false,
      size: 42,
    });

    const dash = rulesOf([{ when: { coinsFrom: 10, coinsTo: 99 }, do: 'dash' }]);
    const dashed = accept(at(), gift('ana', 30), 1_000, dash);
    expect(dashed.effects?.[0]).toMatchObject({ type: EFFECTS.powerDash, giftTier: 2 });
    const f = dashed.state.fighters.f1 as Fighter;
    expect(f.powerUntil).toBe(2_200);
    expect(Math.hypot(f.vx, f.vy)).toBeGreaterThan(1_000);
  });

  it('let a big gift send a shockwave, or call two helpers', () => {
    const wave = accept(at(), gift('ana', 100), 1_000);
    expect(wave.effects?.[0]).toMatchObject({ type: EFFECTS.shockwave, giftTier: 3 });
    const bo = wave.state.fighters.f2 as Fighter;
    expect(bo.vx).toBeGreaterThan(500);
    expect(bo.hp).toBe(120 - DEFAULT_CONFIG.powers.shockwaveDamage);
    expect(bo.lastBy).toBe('ana');

    const summon = rulesOf([{ when: { coinsFrom: 100 }, do: 'summon' }]);
    const helped = accept(at(), gift('ana', 1_000), 1_000, summon);
    expect(helped.effects?.[0]).toMatchObject({ type: EFFECTS.summoned });
    const helpers = Object.values(helped.state.fighters).filter((f) => f.kind === 'helper');
    expect(helpers).toHaveLength(2);
    expect(helpers.every((h) => h.actorId === 'ana' && h.expiresAt === 21_000)).toBe(true);
    // Helpers leave when their time is up.
    const later = tick({ ...helped.state, simAt: 20_900 }, 21_000, summon).state;
    expect(Object.values(later.fighters).some((f) => f.kind === 'helper')).toBe(false);
  });

  it('work once every 8 seconds per viewer: a gift sent sooner is thanked', () => {
    const first = accept(at(), gift('ana', 1), 1_000);
    const second = accept(first.state, gift('ana', 100), 3_000);
    expect(second.effects).toEqual([
      expect.objectContaining({ type: EFFECTS.cheered, actorId: 'ana', payload: { why: 'soon' } }),
    ]);
    expect(second.state.fighters).toEqual(first.state.fighters);
    expect(types(accept(first.state, gift('ana', 100), 9_000).effects)).toEqual([
      EFFECTS.shockwave,
    ]);
  });

  it('drop the sender into the ring first when they were not in it', () => {
    const r = accept(opened(), gift('newcomer', 1), 1_000);
    expect(types(r.effects)).toEqual([EFFECTS.droppedIn, EFFECTS.shielded]);
    const fid = r.state.players.newcomer?.fighter as string;
    expect(r.state.fighters[fid]?.shieldUntil).toBe(1_000 + DEFAULT_CONFIG.powers.shieldMs);
  });

  it('are only thanked when gift powers are off', () => {
    const off = createBonkBowl({ gifts: { ...DEFAULT_CONFIG.gifts, enabled: false } });
    const r = accept(at(), gift('ana', 1_000), 1_000, off);
    expect(r.effects).toEqual([
      expect.objectContaining({ type: EFFECTS.cheered, via: 'gift', payload: { why: 'off' } }),
    ]);
    expect(r.state.fighters).toEqual(at().fighters);
    expect(view(r.state, off).gifts).toBe(false);
  });

  it('follow the creator’s gift rules: by the coins one gift is worth', () => {
    const bigLive = rulesOf([
      { when: { coinsFrom: 1, coinsTo: 99 }, do: 'shield' },
      { when: { coinsFrom: 100, coinsTo: 999 }, do: 'grow' },
      { when: { coinsFrom: 1_000 }, do: 'shockwave' },
    ]);
    // The power follows the rules; `giftTier` is the platform's (it sizes the reaction).
    const small = accept(at(), gift('ana', 99), 1_000, bigLive).effects?.[0];
    expect(small).toMatchObject({ type: EFFECTS.shielded, giftTier: 2 });
    const medium = accept(at(), gift('ana', 100), 1_000, bigLive).effects?.[0];
    expect(medium).toMatchObject({ type: EFFECTS.grew, giftTier: 3 });
    // Keys in the effect schema's order: the sandbox re-parses effects, and order is part of them.
    expect(Object.keys(medium ?? {})).toEqual([
      'type',
      'actorId',
      'via',
      'giftTier',
      'giftName',
      'payload',
    ]);
  });

  it('follow a rule for one gift over a coin range, and thank for the rest', () => {
    const own = rulesOf([
      { when: { gift: 'rose', name: 'Rose', coins: 1 }, do: 'summon' },
      { when: { coinsFrom: 1, coinsTo: 9 }, do: 'thanks' },
      { when: { coinsFrom: 10 }, do: 'dash' },
    ]);
    const rose = {
      giftId: 'rose',
      giftName: 'Rose',
      coinValue: 1,
      repeatCount: 1,
      streakEnd: true,
    };
    expect(own.mapEvent?.(event('gift', rose))?.[0]?.params).toEqual({
      giftName: 'Rose',
      coinValue: 1,
      power: 'summon',
    });
    // An action from before gift rules (no power) is worked out again by the gift's name.
    expect(types(accept(at(), gift('ana', 1, 'Rose'), 1_000, own).effects)).toEqual([
      EFFECTS.summoned,
    ]);
    // A thank-you rule, and a gift no rule covers: thanked, nothing changes, no cooldown.
    for (const coins of [5, 0]) {
      const r = accept(at(), gift('ana', coins, 'Heart'), 1_000, own);
      expect(r.effects).toEqual([
        expect.objectContaining({ type: EFFECTS.cheered, payload: { why: 'thanks' } }),
      ]);
      expect(r.state.fighters).toEqual(at().fighters);
      expect(r.state.players.ana?.giftAt).toBe(0);
    }
    expect(
      own.mapEvent?.(event('gift', { ...rose, giftId: 'x', giftName: 'Heart', coinValue: 0 }))?.[0]
        ?.params,
    ).toMatchObject({ power: 'thanks' });
  });

  it('check the power again: only one the game has', () => {
    const forged = action('ana', ACTIONS.gift, {
      params: { giftName: 'Rose', coinValue: 1, power: 'rocket' },
    });
    expect(apply(at(), forged)).toMatchObject({ status: 'rejected', reason: 'invalid_schema' });
    const named = action('ana', ACTIONS.gift, {
      params: { giftName: 'Rose', coinValue: 1, power: 'shockwave' },
    });
    expect(types(accept(at(), named, 1_000).effects)).toEqual([EFFECTS.shockwave]);
  });
});

describe('team mode', () => {
  const teams = createBonkBowl({ mode: 'teams' });

  it('puts viewers on the side they name (else the smaller one), red on the left', () => {
    const g = createBonkBowl({ mode: 'teams', houseMin: 0 });
    let s = opened(g);
    s = accept(s, bonk('ana', 'blue'), 1_000, g).state;
    s = accept(s, bonk('bo'), 1_000, g).state;
    s = accept(s, bonk('cy'), 1_000, g).state;
    const byActor = Object.fromEntries(viewers(s).map((f) => [f.actorId, f]));
    expect(byActor.ana).toMatchObject({ team: 'blue' });
    expect(byActor.bo).toMatchObject({ team: 'red' });
    expect((byActor.ana as Fighter).x).toBeGreaterThanOrEqual(0);
    expect((byActor.bo as Fighter).x).toBeLessThanOrEqual(0);
    expect(view(s, g).teams).toEqual({
      red: { standing: 2, wins: 0 },
      blue: { standing: 1, wins: 0 },
    });
    expect(g.score(s)).toEqual({ red: 2, blue: 1 });
  });

  it('lets teammates bump without hurting each other', () => {
    const s = arena(
      {
        f1: { actorId: 'ana', team: 'red' },
        f2: { actorId: 'bo', team: 'red', x: -120, vx: 1_400 },
      },
      {},
      teams,
    );
    expect(tick(s, 1_250, teams).state.fighters.f1?.hp).toBe(120);
  });

  it('gives the round to the last team standing', () => {
    const s = arena(
      { f1: { actorId: 'ana', team: 'red', x: -400 }, f2: { actorId: 'bo', team: 'red', x: 400 } },
      { closed: true, contested: true },
      teams,
    );
    const { state, effects } = tick(s, 60_000, teams);
    expect(state.round).toMatchObject({ phase: 'ended', winner: 'red', winnerTeam: 'red' });
    expect(effects?.find((e) => e.type === EFFECTS.teamWon)).toMatchObject({
      teamId: 'red',
      payload: { wins: 1 },
    });
    expect(state.teamWins).toEqual({ red: 1, blue: 0 });
    expect(state.crowns).toEqual({});
  });
});

describe('boss rounds', () => {
  const bossy = createBonkBowl({ bossEvery: 1 });

  it('come every 5th round by default, and never when switched off', () => {
    let s = game.createInitialState(1);
    const kinds: string[] = [];
    for (let i = 0; i < 10; i++) {
      kinds.push(s.round.kind);
      s = game.createInitialState(1, s);
    }
    expect(kinds).toEqual([
      'brawl',
      'brawl',
      'brawl',
      'brawl',
      'boss',
      'brawl',
      'brawl',
      'brawl',
      'brawl',
      'boss',
    ]);
    expect(view(game.createInitialState(1)).nextBossIn).toBe(4);
    const never = createBonkBowl({ bossEvery: 0 });
    let n = never.createInitialState(1);
    for (let i = 0; i < 9; i++) n = never.createInitialState(1, n);
    expect(n.round).toMatchObject({ index: 10, kind: 'brawl' });
    expect(view(n, never).nextBossIn).toBeNull();
  });

  it('bring in the boss, who gets tougher with each new viewer', () => {
    const { state, effects } = tick(bossy.createInitialState(1), 0, bossy);
    expect(types(effects)).toContain(EFFECTS.bossEntered);
    expect(state.boss).toMatchObject({ hp: 800, maxHp: 800 });
    const joined = accept(state, bonk('ana'), 500, bossy).state;
    expect(joined.boss).toMatchObject({ hp: 910, maxHp: 910 });
    expect(view(joined, bossy)).toMatchObject({ bossHp: 910, boss: { hp: 910, maxHp: 910 } });
  });

  it('are won by the crowd when the boss goes down, and by the boss when time is up', () => {
    const { state } = tick(bossy.createInitialState(1), 0, bossy);
    const weak = {
      ...state,
      boss: { ...(state.boss as NonNullable<BonkBowlState['boss']>), hp: 0, lastBy: 'ana' },
    };
    const down = tick(weak, 500, bossy);
    expect(down.state.round).toMatchObject({ phase: 'ended', winner: 'crowd' });
    expect(down.effects?.find((e) => e.type === EFFECTS.bossDown)).toMatchObject({
      actorId: 'ana',
    });

    const up = tick({ ...state, simAt: 89_900 }, 90_000, bossy);
    expect(up.state.round).toMatchObject({ phase: 'ended', winner: 'boss' });
    expect(types(up.effects)).toContain(EFFECTS.bossWon);
  });
});

describe('purity and determinism', () => {
  const crowd = (g: Game = game) => {
    let s = opened(g);
    // Fixed action ids: the dice of an action come from its id.
    for (let i = 0; i < 30; i++)
      s = accept(s, { ...bonk(`v${i}`), actionId: `join-${i}` }, 1_000, g).state;
    return s;
  };

  it('never changes the state it is given', () => {
    const s = crowd();
    const frozen = JSON.stringify(s);
    run(s, 1_250, 10_000);
    accept(s, gift('v1', 100), 1_000);
    expect(JSON.stringify(s)).toBe(frozen);
  });

  it('plays the same from the same state and time, and after a save and restore', () => {
    const a = run(crowd(), 1_250, 30_000);
    const b = run(crowd(), 1_250, 30_000);
    expect(b).toEqual(a);
    const half = run(crowd(), 1_250, 15_000).state;
    const restored = JSON.parse(JSON.stringify(half)) as BonkBowlState;
    expect(run(restored, 15_250, 30_000).state).toEqual(a.state);
  });

  it('keeps the public state plain, rounded and small even with a full ring', () => {
    const g = createBonkBowl({ ringCap: 60, houseMin: 12 });
    let s = opened(g);
    for (let i = 0; i < 80; i++)
      s = accept(s, bonk(`tiktok:${'x'.repeat(20)}${i}`), 1_000, g).state;
    const v = view(run(s, 1_250, 5_000, g).state, g);
    expect(Object.keys(v.fighters).length).toBeLessThanOrEqual(60);
    for (const f of Object.values(v.fighters)) {
      expect(Number.isInteger(f.x) && Number.isInteger(f.y) && Number.isInteger(f.hp)).toBe(true);
    }
    expect(JSON.stringify(v).length).toBeLessThan(16_000);
    expect(JSON.parse(JSON.stringify(v))).toEqual(v);
    // Nothing private leaves the server.
    expect(JSON.stringify(v)).not.toMatch(/"vx"|"lastBy"|"queue"|"players"/);
  });
});

describe('mapEvent', () => {
  it('turns chat, website buttons, likes and finished gifts into moves', () => {
    expect(game.mapEvent?.(event('comment', { text: 'BONK!' }))).toEqual([
      expect.objectContaining({ type: ACTIONS.bonk, params: { via: 'comment' } }),
    ]);
    expect(game.mapEvent?.(event('comment', { text: 'join blue' }))?.[0]).toMatchObject({
      teamId: 'blue',
    });
    expect(
      game.mapEvent?.(event('web.action', { action: 'join', team: 'red' }))?.[0],
    ).toMatchObject({
      params: { via: 'web', join: true },
      teamId: 'red',
    });
    expect(game.mapEvent?.(event('web.action', { action: 'bonk' }))).toHaveLength(1);
    expect(game.mapEvent?.(event('like', { count: 5 }))?.[0]?.type).toBe(ACTIONS.like);
    const g = { giftId: 'rose', giftName: 'Rose', coinValue: 1, repeatCount: 3 };
    expect(game.mapEvent?.(event('gift', { ...g, streakEnd: false }))).toEqual([]);
    expect(game.mapEvent?.(event('gift', { ...g, streakEnd: true }))?.[0]).toMatchObject({
      type: ACTIONS.gift,
      params: { giftName: 'Rose', coinValue: 1, power: 'shield' },
    });
  });

  it('ignores everything else', () => {
    expect(game.mapEvent?.(event('comment', { text: 'gg' }))).toEqual([]);
    expect(game.mapEvent?.(event('follow', {}))).toEqual([]);
    expect(game.mapEvent?.(event('web.action', { action: 'win' }))).toEqual([]);
    expect(game.mapEvent?.({ ...event('comment', { text: 'BONK' }), actorId: undefined })).toEqual(
      [],
    );
  });

  it('reads the creator’s join word', () => {
    const own = createBonkBowl({ joinWord: 'WOLF' } as Partial<BonkBowlConfig>);
    expect(own.mapEvent?.(event('comment', { text: 'wolf' }))).toHaveLength(1);
    expect(game.mapEvent?.(event('comment', { text: 'wolf' }))).toEqual([]);
    expect(view(own.createInitialState(1), own).joinWord).toBe('WOLF');
  });

  it('gives each provider event one stable action id', () => {
    const e = { ...event('comment', { text: 'BONK' }), externalEventId: 'x1' };
    expect(actionIdFor(e)).toBe('tiktok:x1');
    expect(actionIdFor({ ...e, externalEventId: 'y'.repeat(200) }).length).toBeLessThanOrEqual(128);
  });

  it('makes only effects the platform accepts', () => {
    let s = opened();
    const effects: GameEffect[] = [];
    for (let i = 0; i < 30; i++) {
      const r = accept(
        s,
        i % 5 === 0 ? gift(`v${i}`, [1, 10, 100][i % 3] ?? 1) : bonk(`v${i}`),
        1_000,
      );
      s = r.state;
      effects.push(...(r.effects ?? []));
    }
    effects.push(...run(s, 1_250, 90_000).effects);
    for (const e of effects) expect(GameEffectSchema.safeParse(e).success).toBe(true);
  });
});
