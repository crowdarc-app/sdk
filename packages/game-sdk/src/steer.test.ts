import { describe, expect, it } from 'vitest';
import { type SteerBatch, SteerStream, steerBatchSchema, wrapAngle } from './steer.ts';

function stream() {
  let t = 0;
  const sent: SteerBatch[] = [];
  const answers: ((ok: boolean) => void)[] = [];
  const s = new SteerStream({
    now: () => t,
    intervalMs: 100,
    send: (b) =>
      new Promise((resolve, reject) => {
        sent.push(b);
        answers.push((ok) => (ok ? resolve(true) : reject(new Error('refused'))));
      }),
  });
  return { s, sent, answers, advance: (ms: number) => (t += ms) };
}
const walk = { moveX: 0, moveY: 1, yaw: 0.5, pitch: -0.2, buttons: 1 };
const still = { moveX: 0, moveY: 0, yaw: 0.5, pitch: -0.2, buttons: 0 };

describe('steering batches', () => {
  it('accepts a well-formed batch and refuses one that covers too long', () => {
    expect(steerBatchSchema.safeParse({ seq: 1, samples: [[16, 0, 1, 0.1, 0, 1]] }).success).toBe(
      true,
    );
    const long = Array.from({ length: 9 }, () => [100, 0, 1, 0, 0, 0]);
    expect(steerBatchSchema.safeParse({ seq: 1, samples: long }).success).toBe(false);
    expect(steerBatchSchema.safeParse({ seq: 1, samples: [[16, 2, 0, 0, 0, 0]] }).success).toBe(
      false,
    );
  });

  it('wraps angles into -π..π', () => {
    expect(wrapAngle(Math.PI * 2.5)).toBeCloseTo(Math.PI / 2);
    expect(wrapAngle(-Math.PI * 1.5)).toBeCloseTo(Math.PI / 2);
  });
});

describe('SteerStream', () => {
  it('merges identical frames, numbers batches and keeps one request in flight', async () => {
    const { s, sent, answers, advance } = stream();
    for (let i = 0; i < 6; i++) {
      advance(20);
      s.sample(20, walk);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]?.seq).toBe(1);
    // The first frame goes at once; the next ones merge while that request is in flight.
    expect(sent[0]?.samples).toEqual([[20, 0, 1, 0.5, -0.2, 1]]);
    for (let i = 0; i < 5; i++) {
      advance(20);
      s.sample(20, walk);
    }
    expect(sent).toHaveLength(1);
    answers[0]?.(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toHaveLength(2);
    expect(sent[1]?.seq).toBe(2);
    expect(sent[1]?.samples).toEqual([
      [100, 0, 1, 0.5, -0.2, 1],
      [100, 0, 1, 0.5, -0.2, 1],
    ]);
  });

  it('sends nothing while the host stands still, after one closing sample', () => {
    const { s, sent, advance } = stream();
    s.sample(16, still);
    advance(500);
    for (let i = 0; i < 20; i++) s.sample(16, still);
    expect(sent.flatMap((b) => b.samples)).toHaveLength(1);
  });

  it('predicts with what the state has not applied, and drops refused batches', async () => {
    const { s, sent, answers, advance } = stream();
    advance(200);
    s.sample(50, walk);
    expect(sent).toHaveLength(1);
    s.sample(30, { ...walk, yaw: 1 });
    expect(s.pending(0)).toHaveLength(2);
    expect(s.pending(1)).toHaveLength(1);
    answers[0]?.(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(s.failing).toBe(1);
    expect(s.pending(0)).toEqual([[30, 0, 1, 1, -0.2, 1]]);
  });
});
