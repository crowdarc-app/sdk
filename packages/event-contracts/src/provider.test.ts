import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_API,
  ProviderAssignmentsSchema,
  ProviderEventsBatchSchema,
  ProviderHealthReportSchema,
  ProviderStatusSchema,
  TikTokUsernameSchema,
} from './provider.ts';

describe('connector contract', () => {
  it('normalises TikTok usernames and refuses impossible ones', () => {
    expect(TikTokUsernameSchema.parse(' @Ana.Plays ')).toBe('ana.plays');
    expect(TikTokUsernameSchema.parse('a_b')).toBe('a_b');
    for (const bad of ['a', 'has space', 'ends.', `x${'y'.repeat(24)}`, 'emoji🙂', '../etc']) {
      expect(TikTokUsernameSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('bounds batches and keeps health reports strict', () => {
    expect(ProviderEventsBatchSchema.safeParse({ events: [] }).success).toBe(false);
    const report = {
      provider: 'tiktok',
      username: 'creator',
      status: 'connected',
      since: '2026-11-15T20:00:00.000Z',
      lastEventAt: null,
      eventsLastMinute: 0,
      reconnects: 0,
      lastCloseCode: null,
      lastError: null,
      viewers: 12,
      openStreaks: 0,
      streakTimeouts: 0,
      dropped: 0,
      unknownMessages: 0,
    };
    expect(ProviderHealthReportSchema.safeParse(report).success).toBe(true);
    expect(ProviderHealthReportSchema.safeParse({ ...report, apiKey: 'x' }).success).toBe(false);
    expect(ProviderStatusSchema.options).toEqual(
      expect.arrayContaining(['not_configured', 'connected', 'connector_down']),
    );
    expect(
      ProviderAssignmentsSchema.safeParse({
        assignments: [{ sessionId: 's', provider: 'tiktok', username: 'Upper', avatars: 'url' }],
      }).success,
    ).toBe(false); // assignments carry the normalised form
  });

  it('builds the internal routes', () => {
    expect(CONNECTOR_API.events('a b')).toBe('/api/v1/internal/sessions/a%20b/provider-events');
    expect(CONNECTOR_API.health('s1')).toBe('/api/v1/internal/sessions/s1/provider-health');
  });
});
