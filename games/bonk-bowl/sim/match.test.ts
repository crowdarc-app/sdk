import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { EFFECTS } from '../src/game.ts';
import { runMatch } from './run-match.ts';

const crowd = { viewers: 120, eventsPerSecond: 15 } as const;

describe('a full match: simulator -> gateway -> session -> game', () => {
  it('plays rounds to a winner, and a client that applies every delta never desyncs', () => {
    const r = runMatch({ seed: 2026, ...crowd, rounds: 2 });
    expect(r.rounds).toHaveLength(2);
    for (const round of r.rounds) {
      expect(round.winner).not.toBeNull();
      expect(round.durationMs).toBeLessThanOrEqual(DEFAULT_CONFIG.roundMs);
    }
    // Fighters join, fight and get bonked out; the ring closes; someone wins.
    expect(r.effects[EFFECTS.droppedIn]).toBeGreaterThan(100);
    expect(r.effects[EFFECTS.bonked]).toBeGreaterThan(50);
    expect(r.effects[EFFECTS.ringClosed]).toBe(2);
    expect((r.effects[EFFECTS.roundWon] ?? 0) + (r.effects[EFFECTS.noWinner] ?? 0)).toBe(2);
    expect(r.gateway.refused.cooldown).toBeGreaterThan(0); // chat spams BONK; cooldowns hold
    expect(r.peakInRing).toBe(DEFAULT_CONFIG.ringCap);

    expect(r.replica).toEqual(r.finalView);
    expect(r.deltaGaps).toBe(0);
    expect(r.invalidMessages).toEqual([]);
  });

  it('is deterministic: the same seed replays the same match, another seed does not', () => {
    const a = runMatch({ seed: 7, ...crowd });
    expect(runMatch({ seed: 7, ...crowd })).toEqual(a);
    expect(runMatch({ seed: 8, ...crowd }).finalView).not.toEqual(a.finalView);
  });

  it('catches every duplicate delivery, and duplicates change nothing', () => {
    const clean = runMatch({ seed: 11, ...crowd });
    const noisy = runMatch({ seed: 11, ...crowd, duplicates: 0.1 });
    expect(noisy.injectedDuplicates).toBeGreaterThan(50);
    expect(noisy.gateway.rejected.duplicate).toBe(noisy.injectedDuplicates);
    expect(noisy.finalView).toEqual(clean.finalView);
  });

  it('stays consistent when events arrive out of order', () => {
    const r = runMatch({ seed: 12, ...crowd, reorderWindow: 4 });
    expect(r.rounds[0]?.winner).not.toBeNull();
    expect(r.replica).toEqual(r.finalView);
    expect(r.invalidMessages).toEqual([]);
  });

  it('plays a full match with gift powers and likes switched off', () => {
    const r = runMatch({
      seed: 14,
      ...crowd,
      giftShare: 0.3,
      config: {
        gifts: { ...DEFAULT_CONFIG.gifts, enabled: false },
        likes: { ...DEFAULT_CONFIG.likes, enabled: false },
      },
    });
    expect(r.rounds[0]?.winner).not.toBeNull();
    expect(r.effects[EFFECTS.cheered]).toBeGreaterThan(5); // the gifts, thanked
    for (const power of [EFFECTS.shielded, EFFECTS.grew, EFFECTS.shockwave, EFFECTS.liked])
      expect(r.effects[power] ?? 0).toBe(0);
  });

  it('keeps a small stream busy with house fighters, and lets them never win', () => {
    const r = runMatch({ seed: 3, viewers: 3, eventsPerSecond: 0.5, rounds: 2 });
    expect(r.emptyTicks).toBe(0);
    expect(r.peakInRing).toBeGreaterThanOrEqual(DEFAULT_CONFIG.houseMin);
    for (const round of r.rounds) expect(round.winner).toMatch(/^(simulator:3:\d+|draw)$/);
  });

  it('plays Red against Blue to a team win', () => {
    const r = runMatch({ seed: 21, ...crowd, config: { mode: 'teams' } });
    expect(['red', 'blue', 'draw']).toContain(r.rounds[0]?.winner);
    expect(r.finalView.teams.red.standing).not.toBeNull();
    expect(r.replica).toEqual(r.finalView);
  });

  it('plays a boss round: everyone against the boss', () => {
    const r = runMatch({ seed: 5, ...crowd, config: { bossEvery: 1 } });
    expect(r.rounds[0]).toMatchObject({ kind: 'boss' });
    expect(['crowd', 'boss']).toContain(r.rounds[0]?.winner);
    expect(r.effects[EFFECTS.bossEntered]).toBe(1);
    expect(r.effects[EFFECTS.bossStomp]).toBeGreaterThan(3);
  });

  it('holds 2,000 viewers: the ring stays at its size, the rest wait, the state stays small', () => {
    const r = runMatch({ seed: 9, viewers: 2_000, eventsPerSecond: 30 });
    expect(r.peakInRing).toBe(DEFAULT_CONFIG.ringCap);
    expect(r.effects[EFFECTS.waiting]).toBeGreaterThan(100);
    expect(r.rounds[0]?.winner).not.toBeNull();
    expect(JSON.stringify(r.finalView).length).toBeLessThan(16_000);
    expect(r.replica).toEqual(r.finalView);
  });
});
