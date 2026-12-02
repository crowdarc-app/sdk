import type { ActorProfile, GameEffect } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import {
  coachCard,
  feedLine,
  giftMoment,
  HOW_TO_PLAY_MS,
  REMINDER_EVERY_MS,
  type RoundView,
  refusalLine,
  renameLines,
  roundMoment,
  roundOf,
  roundRemainingMs,
  teamNeedingPlayers,
} from './moments.ts';
import { sceneOrThrow } from './spec.ts';

const scene = sceneOrThrow({
  schemaVersion: 1,
  teams: { red: { label: 'Cats', tone: 'coral' }, blue: { label: 'Dogs', tone: 'cobalt' } },
  stage: [{ type: 'tug', value: 'rope', limit: 100, positive: 'red' }],
  howToPlay: { steps: [{ say: 'PULL', does: 'pull' }], chips: ['PULL'] },
  feed: {
    lines: {
      'tug.pulled': '{actor} pulled for {team}',
      'tug.pulled:gift': '{actor} sent {giftName}',
      'tug.joined': '{actor} joined {team}',
    },
  },
  moments: {
    roundWon: { title: '{winner} take it!', sub: 'Round {round}' },
    gift: { effects: ['tug.pulled'], minAmount: 5, title: '{actor}: {giftName}', sub: '+{amount}' },
  },
});

const ana: ActorProfile = { actorId: 'tiktok:ana', provider: 'tiktok', displayName: 'ana' };
const effect = (over: Partial<GameEffect> = {}): GameEffect => ({
  type: 'tug.pulled',
  actorId: ana.actorId,
  actor: ana,
  teamId: 'red',
  via: 'comment',
  amount: 2,
  ...over,
});
const round = (over: Partial<RoundView> = {}): RoundView => ({
  index: 1,
  phase: 'active',
  endsAt: 90_000,
  startedAt: 0,
  winner: null,
  ...over,
});

describe('the round', () => {
  it('is read through the scene round paths (default: round.*)', () => {
    expect(
      roundOf(scene, {
        round: { index: 2, phase: 'ended', endsAt: 5, winner: 'blue', startedAt: 1 },
      }),
    ).toEqual({ index: 2, phase: 'ended', endsAt: 5, startedAt: 1, winner: 'blue' });
    const custom = sceneOrThrow({
      ...scene,
      round: { index: 'r.n', phase: 'r.p', endsAt: 'r.e', winner: 'r.w' },
    });
    expect(roundOf(custom, { r: { n: 4, p: 'waiting', e: null, w: null } })).toEqual({
      index: 4,
      phase: 'waiting',
      endsAt: null,
      startedAt: null,
      winner: null,
    });
  });

  it('is null when the state has none, or an odd phase', () => {
    expect(roundOf(scene, {})).toBeNull();
    expect(roundOf(scene, { round: { index: 1, phase: 'playing' } })).toBeNull();
    expect(roundOf(scene, null)).toBeNull();
  });

  it('counts down on the engine clock', () => {
    expect(roundRemainingMs(round(), 30_000)).toBe(60_000);
    expect(roundRemainingMs(round(), 100_000)).toBe(0);
    expect(roundRemainingMs(round({ phase: 'ended' }), 0)).toBe(0);
    expect(roundRemainingMs(round({ endsAt: null }), 0)).toBeNull();
    expect(roundRemainingMs(round(), null)).toBeNull();
  });
});

describe('teaching cards', () => {
  it('asks to pick a team before the start', () => {
    expect(coachCard('lobby', null, null)).toEqual({ kind: 'lobby' });
  });

  it('shows how to play as a round opens, then every few minutes', () => {
    const r = round({ startedAt: 10_000, index: 3 });
    expect(coachCard('running', r, 10_000)).toEqual({ kind: 'how', round: 3 });
    expect(coachCard('running', r, 10_000 + HOW_TO_PLAY_MS + 1)).toBeNull();
    expect(coachCard('running', r, 10_000 + REMINDER_EVERY_MS + 1)).toEqual({
      kind: 'how',
      round: 3,
    });
    expect(coachCard('paused', r, 10_000)).toBeNull();
    expect(coachCard('running', round({ phase: 'ended' }), 0)).toBeNull();
  });

  it('takes no more than a fifth of a short round', () => {
    const r = round({ startedAt: 10_000, endsAt: 40_000 });
    expect(coachCard('running', r, 15_999)).toMatchObject({ kind: 'how' });
    expect(coachCard('running', r, 16_001)).toBeNull();
    expect(coachCard('running', r, 20_000)).toBeNull();
  });

  it('asks for players when one side is empty', () => {
    expect(teamNeedingPlayers('running', round(), { red: 0, blue: 3 })).toBe('red');
    expect(teamNeedingPlayers('running', round(), { red: 2, blue: 0 })).toBe('blue');
    expect(teamNeedingPlayers('running', round(), { red: 0, blue: 0 })).toBeNull();
    expect(teamNeedingPlayers('lobby', round(), { red: 0, blue: 3 })).toBeNull();
    expect(teamNeedingPlayers('running', round(), { red: null, blue: null })).toBeNull();
  });
});

describe('moments', () => {
  it('shows a round won when the round ends', () => {
    const m = roundMoment(scene, round(), round({ phase: 'ended', winner: 'red', index: 1 }));
    expect(m).toMatchObject({ kind: 'round', title: 'Cats take it!', sub: 'Round 1', team: 'red' });
    const draw = roundMoment(scene, round(), round({ phase: 'ended', winner: 'draw' }));
    expect(draw).toMatchObject({ title: 'Draw!', team: null });
  });

  it('shows no stale round moment', () => {
    // The first state a page sees, a recap that was already on, a new round.
    expect(roundMoment(scene, null, round({ phase: 'ended', winner: 'red' }))).toBeNull();
    expect(
      roundMoment(scene, round({ phase: 'ended' }), round({ phase: 'ended', winner: 'red' })),
    ).toBeNull();
    expect(roundMoment(scene, round({ index: 1 }), round({ index: 2, phase: 'ended' }))).toBeNull();
  });

  it('puts a big enough gift on stage', () => {
    const gift = effect({ via: 'gift', giftName: 'Rose', amount: 8 });
    expect(giftMoment(scene, gift, false)).toMatchObject({
      kind: 'gift',
      title: 'ana: Rose',
      sub: '+8',
      team: 'red',
      actor: ana,
    });
    expect(giftMoment(scene, { ...gift, amount: 4 }, false)).toBeNull();
    expect(giftMoment(scene, { ...gift, type: 'tug.cheered' }, false)).toBeNull();
    expect(giftMoment(scene, effect(), false)).toBeNull();
  });

  it('puts no gift on stage in calm mode, or when the scene says so', () => {
    const gift = effect({ via: 'gift', giftName: 'Rose', amount: 8 });
    expect(giftMoment(scene, gift, true)).toBeNull();
    expect(giftMoment({ ...scene, moments: { gift: false } }, gift, false)).toBeNull();
    // No gift rule: any gift, with the kit's words.
    expect(giftMoment({ ...scene, moments: {} }, gift, false)?.title).toBe('ana sent Rose');
  });
});

describe('the feed', () => {
  it('writes the scene line for an effect, the :via line first', () => {
    expect(feedLine(scene, effect())).toMatchObject({
      text: 'ana pulled for Cats',
      team: 'red',
      gift: false,
      actorId: 'tiktok:ana',
    });
    expect(feedLine(scene, effect({ via: 'gift', giftName: 'Rose' }))).toMatchObject({
      text: 'ana sent Rose',
      gift: true,
    });
    expect(feedLine(scene, effect({ type: 'tug.other' }))).toBeNull();
    expect(feedLine({ ...scene, feed: undefined }, effect())).toBeNull();
  });

  it('never uses an inherited key as a line', () => {
    expect(feedLine(scene, effect({ type: 'constructor' }))).toBeNull();
  });

  it('says why a chat command did nothing', () => {
    expect(refusalLine({ actor: ana, reason: 'cooldown' }).text).toBe(
      'ana: too fast, wait a moment',
    );
    expect(
      refusalLine({ actor: ana, reason: 'game_rejected', message: 'too small to pull' }),
    ).toMatchObject({
      text: 'ana: too small to pull',
      hint: true,
    });
  });

  it('renames a hidden player in lines already shown', () => {
    const line = feedLine(scene, effect());
    if (!line) throw new Error('no line');
    const hidden = { ...ana, displayName: 'hidden player' };
    const [renamed] = renameLines([line], new Map([[ana.actorId, 'ana']]), [hidden]);
    expect(renamed?.text).toBe('hidden player pulled for Cats');
  });
});
