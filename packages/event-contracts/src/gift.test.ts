import { describe, expect, it } from 'vitest';
import { GiftPayloadSchema, giftTierOf } from './gift.ts';
import { LiveEventSchema } from './live-event.ts';
import { ServerMessageSchema } from './protocol.ts';

describe('GiftPayloadSchema', () => {
  it('accepts a gift and fills defaults', () => {
    const parsed = GiftPayloadSchema.parse({ giftId: 'rose', giftName: 'Rose', coinValue: 1 });
    expect(parsed).toEqual({
      giftId: 'rose',
      giftName: 'Rose',
      coinValue: 1,
      repeatCount: 1,
      streakEnd: true,
    });
  });

  it('rejects fractional, negative and absurd values', () => {
    const ok = { giftId: 'g', giftName: 'G', coinValue: 5 };
    expect(GiftPayloadSchema.safeParse({ ...ok, coinValue: 1.5 }).success).toBe(false);
    expect(GiftPayloadSchema.safeParse({ ...ok, coinValue: -1 }).success).toBe(false);
    expect(GiftPayloadSchema.safeParse({ ...ok, repeatCount: 0 }).success).toBe(false);
    expect(GiftPayloadSchema.safeParse({ ...ok, repeatCount: 1_000_000 }).success).toBe(false);
  });

  it('rejects unknown keys', () => {
    expect(
      GiftPayloadSchema.safeParse({ giftId: 'g', giftName: 'G', coinValue: 5, bonusDamage: 999 })
        .success,
    ).toBe(false);
  });
});

describe('LiveEventSchema with an actor profile', () => {
  it('carries an optional, already-sanitised profile', () => {
    const result = LiveEventSchema.safeParse({
      schemaVersion: 1,
      eventId: 'e1',
      sessionId: 's1',
      provider: 'tiktok',
      type: 'gift',
      actorId: 'tiktok:42',
      actor: { actorId: 'tiktok:42', provider: 'tiktok', displayName: 'zer0day' },
      receivedAt: '2026-11-15T08:14:00.000Z',
      payload: { giftId: 'rose', giftName: 'Rose', coinValue: 1 },
    });
    expect(result.success).toBe(true);
  });
});

describe('leaderboard.updated', () => {
  const entry = {
    rank: 1,
    actor: { actorId: 'tiktok:42', provider: 'tiktok', displayName: 'zer0day' },
    damage: 1240,
    hits: 31,
    giftDamage: 600,
    captures: 3,
  };
  const msg = {
    type: 'leaderboard.updated',
    schemaVersion: 1,
    sessionId: 's1',
    serverTime: '2026-11-15T08:14:00.000Z',
    scope: 'daily',
    dayKey: '2026-11-15',
    entries: [entry],
  };

  it('is a valid server message', () => {
    expect(ServerMessageSchema.safeParse(msg).success).toBe(true);
  });

  it('rejects a malformed day key, an unknown scope and an oversized board', () => {
    expect(ServerMessageSchema.safeParse({ ...msg, dayKey: '15/11/2026' }).success).toBe(false);
    expect(ServerMessageSchema.safeParse({ ...msg, scope: 'weekly' }).success).toBe(false);
    expect(ServerMessageSchema.safeParse({ ...msg, entries: Array(51).fill(entry) }).success).toBe(
      false,
    );
  });
});

describe('giftTierOf', () => {
  it('uses the platform table: 1, 10, 100, 1,000 and 10,000 coins', () => {
    expect([0, 1, 9, 10, 99, 100, 999, 1_000, 9_999, 10_000, 50_000].map(giftTierOf)).toEqual([
      null,
      1,
      1,
      2,
      2,
      3,
      3,
      4,
      4,
      5,
      5,
    ]);
  });
});
