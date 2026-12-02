import { GiftPayloadSchema, LiveEventSchema } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import { Audience, type AudienceScript, withDuplicates, withReordering } from './audience.ts';

const script: AudienceScript = {
  join: (_rng, v) => (v.team === 'red' ? 'RED' : 'BLUE'),
  act: (rng) => rng.pick(['ATTACK EU-W', 'DEFEND NA-E']),
};
const make = (seed = 1, over = {}) =>
  new Audience({ seed, sessionId: 's1', viewers: 60, script, eventsPerSecond: 20, ...over });

describe('Audience', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = make(7).between(0, 10_000);
    const b = make(7).between(0, 10_000);
    expect(a).toEqual(b);
    expect(make(8).between(0, 10_000)).not.toEqual(a);
  });

  it('produces valid, time-ordered LiveEvents at the requested rate', () => {
    const events = make().between(0, 60_000);
    const base = events.filter(
      (e) => !(e.type === 'gift' && e.externalEventId?.startsWith('streak')),
    );
    expect(base.length).toBeGreaterThan(20 * 60 * 0.95);
    expect(base.length).toBeLessThan(20 * 60 * 1.3);
    for (const e of events) expect(LiveEventSchema.safeParse(e).success).toBe(true);
    const times = events.map((e) => Date.parse(e.receivedAt));
    // Streak updates extend past their start; everything else is non-decreasing.
    expect(times.filter((t, i) => i > 0 && t < (times[i - 1] as number) - 2_000)).toEqual([]);
  });

  it('carries fractional rates between short intervals instead of losing them', () => {
    const a = make(3, { eventsPerSecond: 3 });
    let n = 0;
    for (let t = 0; t < 10_000; t += 100) n += a.between(t, t + 100).length;
    expect(n).toBeGreaterThanOrEqual(29);
  });

  it("a viewer's first message is their join (or nothing, if the script skips it)", () => {
    const a = make(5);
    const firsts = new Map<string, string>();
    for (const e of a.between(0, 120_000)) {
      if (e.type === 'comment' && e.actorId && !firsts.has(e.actorId))
        firsts.set(e.actorId, String(e.payload.text));
    }
    for (const text of firsts.values()) expect(['RED', 'BLUE']).toContain(text);
  });

  it('sends cheap repeated gifts as a streak whose last update is the only final one', () => {
    const a = make();
    const streak = a.gift(1_000, 1, 4);
    expect(streak).toHaveLength(4);
    const payloads = streak.map((e) => GiftPayloadSchema.parse(e.payload));
    expect(payloads.map((p) => p.streakEnd)).toEqual([false, false, false, true]);
    expect(payloads.map((p) => p.repeatCount)).toEqual([1, 2, 3, 4]);
    expect(new Set(streak.map((e) => e.externalEventId)).size).toBe(4);
    expect(a.gift(1_000, 1_000, 1)).toHaveLength(1);
  });

  it('gives every viewer a safe, generated profile', () => {
    for (const v of make().viewers) {
      expect(v.profile.avatar).toEqual({ kind: 'generated', seed: v.profile.actorId });
      expect(v.profile.displayName.length).toBeGreaterThan(0);
    }
  });
});

describe('chaos', () => {
  it('duplicates keep the provider id, so a gateway can recognise them', () => {
    const events = make().between(0, 10_000);
    const noisy = withDuplicates(events, 0.2, 9);
    const dups = noisy.filter((e) => e.eventId.endsWith('-dup'));
    expect(dups.length).toBeGreaterThan(0);
    expect(noisy.length).toBe(events.length + dups.length);
    for (const d of dups) {
      expect(events.some((e) => e.externalEventId === d.externalEventId)).toBe(true);
    }
  });

  it('reordering keeps every event exactly once', () => {
    const events = make().between(0, 10_000);
    const shuffled = withReordering(events, 3, 4);
    expect(shuffled).not.toEqual(events);
    expect([...shuffled].sort((a, b) => a.eventId.localeCompare(b.eventId))).toEqual(
      [...events].sort((a, b) => a.eventId.localeCompare(b.eventId)),
    );
  });
});
