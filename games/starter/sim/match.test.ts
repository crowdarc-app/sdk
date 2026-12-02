import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { runMatch } from './run-match.ts';

const crowd = { viewers: 120, eventsPerSecond: 15 } as const;

describe('a full match: simulator -> gateway -> session -> game', () => {
  // #region sim-full-match
  it('plays to a result, and a client that applies every delta never desyncs', () => {
    const r = runMatch({ seed: 2026, ...crowd });

    expect(r.phase).toBe('ended');
    expect(['red', 'blue', 'draw']).toContain(r.winner);
    expect(r.durationMs).toBeLessThanOrEqual(DEFAULT_CONFIG.roundMs);
    expect(r.events).toBeGreaterThan(1_000);
    expect(r.gateway.accepted).toBeGreaterThan(500);
    expect(r.gateway.refused.cooldown).toBeGreaterThan(0); // chat spams; cooldowns hold

    // What every website, overlay and phone would show is exactly the server's state.
    expect(r.replica).toEqual(r.finalView);
    expect(r.deltaGaps).toBe(0);
    expect(r.invalidMessages).toEqual([]);
  });

  it('is deterministic: the same seed replays the same match, another seed does not', () => {
    const a = runMatch({ seed: 7, ...crowd });
    expect(runMatch({ seed: 7, ...crowd })).toEqual(a);
    expect(runMatch({ seed: 8, ...crowd }).finalView).not.toEqual(a.finalView);
  });
  // #endregion sim-full-match

  // #region sim-chaos
  it('catches every duplicate delivery, and duplicates change nothing', () => {
    const clean = runMatch({ seed: 11, ...crowd });
    const noisy = runMatch({ seed: 11, ...crowd, duplicates: 0.1 });
    expect(noisy.injectedDuplicates).toBeGreaterThan(50);
    expect(noisy.gateway.rejected.duplicate).toBe(noisy.injectedDuplicates);
    expect(noisy.finalView).toEqual(clean.finalView);
  });

  it('stays consistent when events arrive out of order', () => {
    const r = runMatch({ seed: 12, ...crowd, reorderWindow: 4 });
    expect(r.phase).toBe('ended');
    expect(r.replica).toEqual(r.finalView);
    expect(r.invalidMessages).toEqual([]);
  });

  it('plays a full match with gifts switched off', () => {
    const r = runMatch({
      seed: 14,
      ...crowd,
      giftShare: 0.3,
      config: { gifts: { ...DEFAULT_CONFIG.gifts, enabled: false } },
    });
    expect(r.phase).toBe('ended');
    expect(r.gateway.refused.game_rejected).toBeGreaterThan(0); // the gifts, refused
    expect(r.gateway.accepted).toBeGreaterThan(200); // the match itself, unaffected
  });
  // #endregion sim-chaos

  it('handles a busy LIVE: a thousand viewers, a hundred events a second', () => {
    const r = runMatch({ seed: 99, viewers: 1_000, eventsPerSecond: 100 });
    expect(r.phase).toBe('ended');
    // The chattiest few viewers hit the gateway's per-viewer limit; the game never sees those.
    expect(r.gateway.rejected.rate_limited).toBeGreaterThan(0);
    expect(r.replica).toEqual(r.finalView);
    expect(r.invalidMessages).toEqual([]);
  });
});
