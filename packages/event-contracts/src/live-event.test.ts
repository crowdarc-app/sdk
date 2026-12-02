import { describe, expect, it } from 'vitest';
import { LiveEventSchema } from './live-event.ts';

const valid = {
  schemaVersion: 1,
  eventId: 'evt-1',
  sessionId: 'session-demo',
  provider: 'simulator',
  type: 'comment',
  actorId: 'sim-user-7',
  receivedAt: '2026-11-15T08:14:00.000Z',
  payload: { text: 'RED' },
} as const;

describe('LiveEventSchema', () => {
  it('accepts a minimal valid event', () => {
    expect(LiveEventSchema.safeParse(valid).success).toBe(true);
  });

  it('accepts optional provider fields', () => {
    const result = LiveEventSchema.safeParse({
      ...valid,
      externalEventId: 'ext-99',
      occurredAt: '2026-11-15T10:14:00+02:00',
    });
    expect(result.success).toBe(true);
  });

  it('rejects unknown top-level keys so nothing sneaks authority in', () => {
    expect(LiveEventSchema.safeParse({ ...valid, scoreDelta: 9999 }).success).toBe(false);
  });

  it('rejects an unsupported schemaVersion', () => {
    expect(LiveEventSchema.safeParse({ ...valid, schemaVersion: 2 }).success).toBe(false);
  });

  it('rejects an unknown provider or event type', () => {
    expect(LiveEventSchema.safeParse({ ...valid, provider: 'myspace' }).success).toBe(false);
    expect(LiveEventSchema.safeParse({ ...valid, type: 'superchat' }).success).toBe(false);
  });

  it('rejects a missing or non-ISO receivedAt', () => {
    const { receivedAt: _omitted, ...withoutReceivedAt } = valid;
    expect(LiveEventSchema.safeParse(withoutReceivedAt).success).toBe(false);
    expect(LiveEventSchema.safeParse({ ...valid, receivedAt: 'yesterday' }).success).toBe(false);
  });

  it('rejects empty or oversized ids', () => {
    expect(LiveEventSchema.safeParse({ ...valid, eventId: '' }).success).toBe(false);
    expect(LiveEventSchema.safeParse({ ...valid, actorId: 'x'.repeat(129) }).success).toBe(false);
  });

  it('rejects a payload that is not an object', () => {
    expect(LiveEventSchema.safeParse({ ...valid, payload: 'RED' }).success).toBe(false);
  });
});
