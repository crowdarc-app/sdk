import { describe, expect, it } from 'vitest';
import { type Replay, ReplayCursor, ReplaySchema } from './replay.ts';

const replay = (): Replay =>
  ReplaySchema.parse({
    schemaVersion: 1,
    gameId: 'tug-of-war',
    gameVersion: '0.1.0',
    recorded: { seed: 1, viewers: 10, eventsPerSecond: 4, settings: {} },
    durationMs: 3_000,
    engineStart: 500,
    frames: [
      { t: 0, status: 'lobby', state: { n: 0 } },
      { t: 1_000, status: 'running', effects: [{ type: 'g.a' }] },
      { t: 2_000, state: { n: 2 }, effects: [{ type: 'g.b' }, { type: 'g.c' }] },
    ],
  });

describe('ReplaySchema', () => {
  it('preserves a recorded gift guide, including an explicitly empty guide', () => {
    const r = replay();
    const row = {
      when: '10–99 coins',
      coins: 10,
      coinsTo: 99,
      action: 'priority',
      does: 'Ring the bell',
      amount: 1,
      size: 'medium',
    };
    for (const giftGuide of [[], [row]]) {
      const parsed = ReplaySchema.parse({ ...r, recorded: { ...r.recorded, giftGuide } });
      expect(parsed.recorded.giftGuide).toEqual(giftGuide);
    }
    expect(r.recorded.giftGuide).toBeUndefined();
    expect(
      ReplaySchema.safeParse({
        ...r,
        recorded: { ...r.recorded, giftGuide: [{ does: 'invalid' }] },
      }).success,
    ).toBe(false);
  });

  it('needs a first frame at 0 with the state and status', () => {
    const r = replay();
    expect(ReplaySchema.safeParse({ ...r, frames: [{ t: 0, state: {} }] }).success).toBe(false);
    expect(
      ReplaySchema.safeParse({ ...r, frames: [{ t: 5, status: 'lobby', state: {} }] }).success,
    ).toBe(false);
  });

  it('needs frames in order, within the replay', () => {
    const r = replay();
    expect(
      ReplaySchema.safeParse({
        ...r,
        frames: [r.frames[0], { t: 2_000 }, { t: 1_000 }],
      }).success,
    ).toBe(false);
    expect(ReplaySchema.safeParse({ ...r, durationMs: 1_500 }).success).toBe(false);
  });

  it('checks every effect like a live one', () => {
    const r = replay();
    expect(
      ReplaySchema.safeParse({ ...r, frames: [r.frames[0], { t: 1, effects: [{ kind: 'x' }] }] })
        .success,
    ).toBe(false);
  });
});

describe('ReplayCursor', () => {
  it('plays forward: state, status and the effects passed', () => {
    const c = new ReplayCursor(replay());
    expect(c.state).toEqual({ n: 0 });
    expect(c.status).toBe('lobby');
    expect(c.advance(999)).toEqual([]);
    expect(c.advance(1_500).map((e) => e.type)).toEqual(['g.a']);
    expect(c.status).toBe('running');
    expect(c.advance(2_500).map((e) => e.type)).toEqual(['g.b', 'g.c']);
    expect(c.state).toEqual({ n: 2 });
    expect(c.version).toBe(2);
  });

  it('starts again when going back (a loop)', () => {
    const c = new ReplayCursor(replay());
    c.advance(3_000);
    expect(c.advance(100)).toEqual([]);
    expect(c.state).toEqual({ n: 0 });
    expect(c.status).toBe('lobby');
  });

  it('keeps the engine clock with the replay', () => {
    expect(new ReplayCursor(replay()).engineAt(1_000)).toBe(1_500);
  });
});
