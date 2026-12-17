import {
  type ActionResult,
  type GameAction,
  type LiveEvent,
  NameFilter,
} from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import { EventGateway, type IngestOutcome } from './gateway.ts';

let n = 0;
const event = (over: Partial<LiveEvent> = {}): LiveEvent => ({
  schemaVersion: 1,
  eventId: `e${++n}`,
  sessionId: 's1',
  provider: 'simulator',
  type: 'comment',
  actorId: 'sim:1',
  receivedAt: '2026-11-15T08:14:00.000Z',
  payload: { text: 'ATTACK EU-W' },
  ...over,
});

function setup(
  rateLimit = { capacity: 3, refillPerSec: 1 },
  extra: {
    names?: NameFilter;
    likeRateLimit?: { capacity: number; refillPerSec: number };
    isBlocked?: (actorId: string) => boolean;
    onIngest?: (raw: unknown, outcome: IngestOutcome, startedAt: number) => void;
  } = {},
) {
  let now = 0;
  const submitted: unknown[] = [];
  const session = {
    submit: (a: unknown): ActionResult => {
      submitted.push(a);
      const id = (a as GameAction).actionId;
      return (a as GameAction).type === 'x.refuse'
        ? { status: 'rejected', actionId: id, reason: 'cooldown' }
        : { status: 'accepted', actionId: id, version: submitted.length };
    },
  };
  // A trivial game: "ATTACK ..." comments and gifts become actions, everything else is ignored.
  const game = {
    mapEvent: (e: LiveEvent): GameAction[] => {
      const text = String(e.payload.text ?? '');
      if (e.type === 'gift' || text.startsWith('ATTACK') || text === 'REFUSE') {
        return [
          {
            schemaVersion: 1,
            actionId: `${e.provider}:${e.externalEventId ?? e.eventId}`,
            sessionId: e.sessionId,
            actorId: e.actorId ?? 'anon',
            type: text === 'REFUSE' ? 'x.refuse' : 'x.attack',
          },
        ];
      }
      return [];
    },
  };
  const gw = new EventGateway({ session, game, clock: () => now, rateLimit, ...extra });
  return { gw, submitted, advance: (ms: number) => (now += ms) };
}

describe('EventGateway', () => {
  it('turns a valid command into an action and reports what the game did with it', () => {
    const { gw, submitted } = setup();
    const out = gw.ingest(event());
    expect(out).toMatchObject({ status: 'processed', results: [{ status: 'accepted' }] });
    expect(submitted).toHaveLength(1);
  });

  it('ignores ordinary chat and likes without bothering the session', () => {
    const { gw, submitted } = setup();
    expect(gw.ingest(event({ payload: { text: 'gg' } })).status).toBe('ignored');
    expect(gw.ingest(event({ type: 'like', payload: { count: 10 } })).status).toBe('ignored');
    expect(submitted).toHaveLength(0);
  });

  it('can isolate like packets per viewer without spending chat tokens or charging duplicates', () => {
    const limit = { capacity: 1, refillPerSec: 1 };
    const { gw, advance } = setup(limit, { likeRateLimit: { capacity: 2, refillPerSec: 2 } });
    const like = () => event({ type: 'like', payload: { count: 99 } });
    const first = like();
    expect(gw.ingest(first).status).toBe('ignored');
    expect(gw.ingest(first)).toMatchObject({ reason: 'duplicate' });
    expect(gw.ingest(like()).status).toBe('ignored');
    expect(gw.ingest(like())).toMatchObject({ reason: 'rate_limited' });
    expect(gw.ingest({ ...like(), actorId: 'sim:2' }).status).toBe('ignored');
    expect(gw.ingest(event()).status).toBe('processed');
    advance(500);
    expect(gw.ingest(like()).status).toBe('ignored');
    expect(gw.ingest(event())).toMatchObject({ reason: 'rate_limited' });
    const shared = setup(limit).gw;
    expect(shared.ingest(like()).status).toBe('ignored');
    expect(shared.ingest(event())).toMatchObject({ reason: 'rate_limited' });
  });

  it('rejects malformed input without throwing', () => {
    const { gw } = setup();
    expect(gw.ingest({ eventId: 'bad', nonsense: true })).toEqual({
      status: 'rejected',
      reason: 'invalid_schema',
      eventId: 'bad',
    });
    expect(gw.ingest(null)).toMatchObject({ reason: 'invalid_schema' });
    expect(gw.ingest('a string')).toMatchObject({ reason: 'invalid_schema' });
  });

  it('drops a replayed event, keyed on the provider id when there is one', () => {
    const { gw, submitted } = setup();
    gw.ingest(event({ eventId: 'a', externalEventId: 'msg-1' }));
    // A reconnect replays the same provider message under a new gateway id.
    expect(gw.ingest(event({ eventId: 'b', externalEventId: 'msg-1' }))).toMatchObject({
      reason: 'duplicate',
    });
    // The same provider id from another provider is a different event.
    expect(
      gw.ingest(event({ eventId: 'c', externalEventId: 'msg-1', provider: 'web' })).status,
    ).toBe('processed');
    expect(submitted).toHaveLength(2);
  });

  it('tells whether an event would be a duplicate without judging it', () => {
    const { gw, submitted } = setup();
    const e = event({ eventId: 'a', externalEventId: 'msg-7' });
    expect(gw.seen(e)).toBe(false);
    expect(gw.seen(e)).toBe(false); // asking does not mark it
    gw.ingest(e);
    expect(gw.seen({ ...e, eventId: 'other' })).toBe(true);
    expect(gw.seen({ ...e, provider: 'web' })).toBe(false);
    expect(submitted).toHaveLength(1);
  });

  it('rate-limits a spamming actor per provider, refills over time, and never limits gifts', () => {
    const { gw, advance } = setup({ capacity: 3, refillPerSec: 1 });
    const outcomes = Array.from({ length: 5 }, () => gw.ingest(event()).status);
    expect(outcomes).toEqual(['processed', 'processed', 'processed', 'rejected', 'rejected']);
    expect(gw.ingest(event({ actorId: 'sim:2' })).status).toBe('processed'); // others are unaffected
    expect(
      gw.ingest(event({ type: 'gift', payload: { giftId: 'g', giftName: 'G', coinValue: 1 } }))
        .status,
    ).toBe('processed');
    advance(1_000);
    expect(gw.ingest(event()).status).toBe('processed');
    expect(gw.ingest(event()).status).toBe('rejected');
  });

  it('preserves individual cooldowns through a 50,000-viewer join and later sweeps', () => {
    const { gw, advance } = setup({ capacity: 1, refillPerSec: 1 });
    const first = event({ actorId: 'crowd:0' });
    for (let i = 0; i < 50_000; i++) gw.ingest(i === 0 ? first : event({ actorId: `crowd:${i}` }));
    expect(gw.ingest(first)).toMatchObject({ reason: 'duplicate' });
    const play = (i: number) => gw.ingest(event({ actorId: `crowd:${i}` }));
    expect(play(0)).toMatchObject({ reason: 'rate_limited' });
    advance(900);
    expect(play(49_999)).toMatchObject({ reason: 'rate_limited' });
    advance(101);
    expect(play(0).status).toBe('processed');
    expect(play(49_999).status).toBe('processed');
    expect(play(49_999)).toMatchObject({ reason: 'rate_limited' });
  });

  it('remembers profiles and decorates effects with them', () => {
    const { gw } = setup();
    const actor = { actorId: 'sim:1', provider: 'simulator', displayName: 'zer0day' } as const;
    gw.ingest(event({ actor }));
    expect(gw.profileOf('sim:1')).toEqual(actor);
    expect(gw.decorate({ type: 'x', actorId: 'sim:1' })).toEqual({
      type: 'x',
      actorId: 'sim:1',
      actor,
    });
    expect(gw.decorate({ type: 'x', actorId: 'nobody' })).toEqual({ type: 'x', actorId: 'nobody' });
  });

  it('does not accept a profile that claims to be someone else', () => {
    const { gw } = setup();
    gw.ingest(
      event({
        actorId: 'sim:1',
        actor: { actorId: 'sim:999', provider: 'simulator', displayName: 'admin' },
      }),
    );
    expect(gw.profileOf('sim:999')).toBeUndefined();
    expect(gw.profileOf('sim:1')).toBeUndefined();
  });

  it('counts every outcome', () => {
    const { gw } = setup();
    gw.ingest(event());
    gw.ingest(event({ payload: { text: 'REFUSE' } }));
    gw.ingest(event({ payload: { text: 'hello' } }));
    gw.ingest({});
    expect(gw.stats()).toMatchObject({
      received: 4,
      processed: 2,
      ignored: 1,
      accepted: 1,
      refused: { cooldown: 1 },
      rejected: { invalid_schema: 1 },
    });
  });

  it('runs display names through the word filter before anyone sees them', () => {
    const { gw } = setup(undefined, { names: new NameFilter(['*badword*']) });
    const actor = {
      actorId: 'sim:1234',
      provider: 'simulator',
      displayName: 'B4DW0RD_fan',
    } as const;
    // The event still counts: only the name is replaced.
    expect(gw.ingest(event({ actorId: 'sim:1234', actor })).status).toBe('processed');
    expect(gw.profileOf('sim:1234')?.displayName).toBe('player-1234');
    expect(gw.decorate({ type: 'x', actorId: 'sim:1234' }).actor?.displayName).toBe('player-1234');
    const ok = { actorId: 'sim:2', provider: 'simulator', displayName: 'Ana' } as const;
    gw.ingest(event({ actorId: 'sim:2', actor: ok }));
    expect(gw.profileOf('sim:2')).toEqual(ok);
    expect(gw.stats().renamed).toBe(1);
  });

  it('uses the shipped blocklist by default', () => {
    const { gw } = setup();
    const actor = { actorId: 'sim:77', provider: 'simulator', displayName: 'Adm1n' } as const;
    gw.ingest(event({ actorId: 'sim:77', actor }));
    expect(gw.profileOf('sim:77')?.displayName).toBe('player-m:77');
  });

  it('refuses events from blocked actors, gifts included, and counts them', () => {
    const blocked = new Set(['sim:1']);
    const { gw, submitted } = setup(undefined, { isBlocked: (id) => blocked.has(id) });
    expect(gw.ingest(event())).toMatchObject({ status: 'rejected', reason: 'blocked' });
    expect(
      gw.ingest(event({ type: 'gift', payload: { giftId: 'g', giftName: 'G', coinValue: 1 } })),
    ).toMatchObject({ reason: 'blocked' });
    expect(gw.ingest(event({ actorId: 'sim:2' })).status).toBe('processed');
    expect(submitted).toHaveLength(1);
    blocked.delete('sim:1');
    expect(gw.ingest(event()).status).toBe('processed');
    expect(gw.stats().rejected.blocked).toBe(2);
  });

  it('lists the actors heard from most recently, newest first', () => {
    const { gw } = setup({ capacity: 100, refillPerSec: 100 });
    for (const id of ['sim:a', 'sim:b', 'sim:c', 'sim:a']) {
      gw.ingest(
        event({ actorId: id, actor: { actorId: id, provider: 'simulator', displayName: id } }),
      );
    }
    expect(gw.recentProfiles(10).map((p) => p.actorId)).toEqual(['sim:a', 'sim:c', 'sim:b']);
    expect(gw.recentProfiles(1).map((p) => p.actorId)).toEqual(['sim:a']);
  });

  it('reports every outcome to onIngest, after the actions were submitted', () => {
    const seen: { raw: unknown; outcome: IngestOutcome; submittedSoFar: number; at: number }[] = [];
    const { gw, submitted, advance } = setup(undefined, {
      onIngest: (raw, outcome, at) =>
        seen.push({ raw, outcome, submittedSoFar: submitted.length, at }),
    });
    advance(1_000);
    const attack = event({ payload: { text: 'ATTACK EU-W' } });
    gw.ingest(attack);
    gw.ingest(attack); // duplicate
    gw.ingest(event({ payload: { text: 'hello' } }));
    gw.ingest({ nonsense: true });
    expect(seen.map((s) => s.outcome.status)).toEqual([
      'processed',
      'rejected',
      'ignored',
      'rejected',
    ]);
    expect(seen[0]?.raw).toBe(attack);
    expect(seen[0]?.submittedSoFar).toBe(1);
    expect(seen[0]?.at).toBe(1_000);
  });
});
