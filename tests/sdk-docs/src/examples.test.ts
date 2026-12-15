import { GiftPayloadSchema, LiveEventSchema } from '@platform/event-contracts';
import { applyAction, createContext, createRng, deriveSeed } from '@platform/game-sdk';
import { describe, expect, it } from 'vitest';
import { applyActionExample } from '../examples/apply-action.ts';
import { audienceExample } from '../examples/audience.ts';
import { capabilitiesExample } from '../examples/capabilities.ts';
import { crowdVoteGame } from '../examples/crowd-vote.ts';
import { gatewayExample } from '../examples/gateway.ts';
import { createReplica } from '../examples/replica.ts';
import { rngExample } from '../examples/rng.ts';
import { sessionExample } from '../examples/session.ts';
import { progressExample } from '../examples/viewer-progress.ts';

/** Every claim the examples make in their comments (and so in the docs) is checked here. */
describe('docs/sdk examples do what they say', () => {
  it('rng: the same seed gives the same sequence', () => {
    const r = rngExample;
    expect(r.roll).toBeGreaterThanOrEqual(1);
    expect(r.roll).toBeLessThanOrEqual(6);
    expect(['red', 'blue']).toContain(r.side);
    expect(r.chance).toBeGreaterThanOrEqual(0);
    expect(r.chance).toBeLessThan(1);
    expect(createRng(2026).int(1, 6)).toBe(r.roll);
    expect(r.perAction).toBe(deriveSeed(2026, 'simulator:ext-7-4'));
  });

  it('applyAction: accepted with the join effect, and a refusal that changes nothing', () => {
    const { outcome, refused, waiting } = applyActionExample;
    expect(outcome.status).toBe('accepted');
    if (outcome.status !== 'accepted') return;
    expect(outcome.state.players.ana?.team).toBe('red');
    expect(outcome.effects).toEqual([{ type: 'tug-of-war.joined', teamId: 'red', actorId: 'ana' }]);
    expect(refused).toMatchObject({
      status: 'rejected',
      reason: 'round_not_active',
      message: 'wait for the next round',
    });
    expect(refused.state).toBe(waiting);
  });

  it('returns only the right viewer’s stamps and keeps saves private', () => {
    const { first, saved, second } = progressExample;
    expect(first.state).toEqual({ '#ana': 1 });
    expect(saved.get('ana')).toEqual({ v: 1, count: 1 });
    expect(second.state).toEqual({ '#ana': 3, '#jo': 1 });
    expect(second.snapshot().state).toEqual({ players: 2 });
  });

  it('ignores malformed saves and progress supplied in action parameters', () => {
    const saves = new Map([
      ['ana', { v: 1, count: -10 }],
      ['jo', { v: 2, count: 75 }],
    ]);
    const session = progressExample.play('today', saves, ['ana', 'jo']);
    session.submit({
      schemaVersion: 1,
      actionId: 'extra',
      sessionId: 'today',
      actorId: '__proto__',
      type: 'stamp-book.collect',
      params: { viewerProgress: { v: 1, count: 999 } },
    });
    expect(session.state).toEqual({ '#ana': 1, '#jo': 1, '#__proto__': 1 });
  });

  it('GameSession: versions, messages, a frozen clock while paused, restore as paused', () => {
    const r = sessionExample;
    expect(r.result).toEqual({ status: 'accepted', actionId: 'simulator:ext-1', version: 2 });
    expect(r.sent.slice(0, 6)).toEqual([
      'session.status',
      'state.delta',
      'game.effect',
      'state.delta',
      'scoreboard.updated',
      'game.effect',
    ]);
    expect(r.stillPaused).toBe(r.pausedAt);
    expect(r.restored.status).toBe('paused');
    expect(r.restored.state).toEqual(r.session.state);
    expect(r.restored.version).toBe(r.session.version);
  });

  it('EventGateway: processed, ignored, duplicate, and effects that name the player', () => {
    const r = gatewayExample;
    expect(r.joined).toMatchObject({ status: 'processed', results: [{ status: 'accepted' }] });
    expect(r.chatter).toEqual({ status: 'ignored', eventId: '2' });
    expect(r.replayed).toEqual({ status: 'rejected', reason: 'duplicate', eventId: '3' });
    expect(r.pulled).toMatchObject({ status: 'processed', results: [{ status: 'accepted' }] });
    expect(r.effects.at(-1)).toMatchObject({
      type: 'tug-of-war.pulled',
      actor: { displayName: 'Ana' },
    });
    expect(r.stats).toMatchObject({ received: 4, processed: 2, ignored: 1, accepted: 2 });
  });

  it('Audience: valid events, streaks, single big gifts', () => {
    const r = audienceExample;
    expect(r.firstSecond.length).toBeGreaterThanOrEqual(15);
    expect(r.firstSecond.length).toBeLessThanOrEqual(30);
    expect(r.spike.length).toBeGreaterThanOrEqual(300);
    for (const e of [...r.firstSecond, ...r.spike, ...r.streak, ...r.big]) {
      expect(LiveEventSchema.safeParse(e).success).toBe(true);
    }
    const streak = r.streak.map((e) => GiftPayloadSchema.parse(e.payload));
    expect(streak.map((p) => p.streakEnd)).toEqual([false, false, false, false, true]);
    expect(r.big).toHaveLength(1);
    expect(GiftPayloadSchema.parse(r.big[0]?.payload).coinValue).toBe(15_000);
    expect(r.noisy.length).toBeGreaterThanOrEqual(r.firstSecond.length);
  });

  it('capabilities: the summary, the defaults, and a refused contradiction', () => {
    const r = capabilitiesExample;
    expect(r.where).toBe('Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)');
    expect(r.resolved.render).toEqual({ targetFps: 30, preferredAspectRatio: '9:16' });
    expect(r.problems).toEqual([
      'cloud render needs the 9:16 overlay (display.overlay): the render worker draws the overlay',
      'liveOverlay needs the 9:16 overlay: add "overlay-vertical" to renderers and set display.overlay',
    ]);
    expect(r.valid).toBe(false);
  });

  it('crowd vote: one vote per viewer per round, totals public, voters private', () => {
    const game = crowdVoteGame;
    const tick = (s: ReturnType<typeof game.createInitialState>, now: number) =>
      game.tick?.(createContext('s1', s, now, 1, `tick:${now}`)).state ?? s;
    const vote = (actionId: string, actorId: string, choice: string) => ({
      schemaVersion: 1,
      actionId,
      sessionId: 's1',
      actorId,
      type: 'crowd-vote.vote',
      params: { choice },
    });
    let s = tick(game.createInitialState(1), 0);
    const run = (a: unknown) =>
      applyAction(game, { sessionId: 's1', state: s, now: 1_000, sessionSeed: 1, action: a });
    for (const [id, who, choice] of [
      ['1', 'ana', 'a'],
      ['2', 'bo', 'b'],
      ['3', 'cy', 'a'],
    ] as const) {
      const out = run(vote(id, who, choice));
      if (out.status === 'accepted') s = out.state;
    }
    expect(run(vote('4', 'ana', 'b'))).toMatchObject({ reason: 'game_rejected' });
    expect(game.score(s)).toEqual({ a: 2, b: 1 });
    expect(game.publicState?.(s)).toEqual({ round: s.round, votes: { a: 2, b: 1 } });
    expect(tick(s, 30_000).round.phase).toBe('ended');
    const event = {
      schemaVersion: 1 as const,
      eventId: 'e1',
      sessionId: 's1',
      provider: 'web' as const,
      type: 'web.action' as const,
      actorId: 'web:1',
      receivedAt: '2026-11-17T18:00:00.000Z',
      payload: { vote: 'B' },
    };
    expect(game.mapEvent?.(event)).toMatchObject([{ params: { choice: 'b' } }]);
  });

  it('replica: follows deltas and asks for a snapshot on a gap', () => {
    const replica = createReplica();
    const base = { schemaVersion: 1 as const, sessionId: 's1', serverTime: '2026-11-17T18:00:00Z' };
    replica.receive({
      ...base,
      type: 'session.snapshot',
      version: 3,
      status: 'running',
      state: { rope: 0 },
    });
    replica.receive({
      ...base,
      type: 'state.delta',
      version: 4,
      previousVersion: 3,
      changes: [{ op: 'replace', path: '/rope', value: 2 }],
    });
    expect(replica.state).toEqual({ rope: 2 });
    replica.receive({
      ...base,
      type: 'state.delta',
      version: 6,
      previousVersion: 5,
      changes: [{ op: 'replace', path: '/rope', value: 9 }],
    });
    expect(replica.needsResync).toBe(true);
    expect(replica.state).toEqual({ rope: 2 });
  });
});
