import { describe, expect, it } from 'vitest';
import {
  FirstPersonButton,
  FirstPersonInput,
  type SteerBatch,
  SteerStream,
  steerBatchSchema,
  wrapAngle,
} from './steer.ts';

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

it('continues past an acknowledged sequence after a reload and never rewinds on reset', async () => {
  const { s, sent, answers, advance } = stream();
  s.reset(47);
  s.sample(16, walk);
  expect(sent[0]?.seq).toBe(48);
  answers[0]?.(true);
  await Promise.resolve();
  s.reset(20);
  expect(s.pending(20)).toEqual([]);
  advance(110);
  s.sample(16, walk);
  expect(sent[1]?.seq).toBe(49);
  expect(() => s.reset(-1)).toThrow(RangeError);
});

it('flushes a tap and release when the remaining frames are idle', async () => {
  const { s, sent, answers, advance } = stream();
  s.sample(16, still);
  answers[0]?.(true);
  await Promise.resolve();
  advance(20);
  s.sample(16, { ...still, buttons: 1 });
  s.sample(16, still);
  expect(sent).toHaveLength(1);
  advance(100);
  s.sample(16, still);
  expect(sent[1]?.samples.map((sample) => sample[5])).toEqual([1, 0]);
});

describe('first person input', () => {
  it('combines movement and holds without a diagonal speed bonus or stuck controls', () => {
    const input = new FirstPersonInput();
    for (const key of ['KeyW', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Mouse0']) input.key(key, true);
    input.key('ShiftLeft', false);
    const move = input.read();
    expect(move.moveX).toBeCloseTo(Math.SQRT1_2);
    expect(move.moveY).toBeCloseTo(Math.SQRT1_2);
    expect(input.read().buttons).toBe(FirstPersonButton.sprint | FirstPersonButton.primary);
    input.reset(0.5, -0.2);
    expect(input.read()).toEqual(still);
    expect(input.key('Escape', true)).toBe(false);
  });

  it('wraps mouse look, bounds pitch and preserves taps made between frames exactly once', () => {
    const input = new FirstPersonInput();
    input.look(4000, -5000, 0.001);
    for (const code of ['Space', 'KeyQ', 'KeyC', 'KeyE', 'KeyF', 'KeyR', 'ShiftLeft', 'Mouse0']) {
      input.key(code, true);
      input.key(code, false);
    }
    const frame = input.read();
    expect(frame.pitch).toBe(1.4);
    expect(frame.yaw).toBeCloseTo(4 - Math.PI * 2);
    expect(frame.buttons).toBe(255);
    expect(input.read().buttons).toBe(0);
  });
});

it('bounds unsent input during a long request and keeps the latest direction', () => {
  const s = new SteerStream({ send: () => new Promise(() => {}), maxQueuedSamples: 2 });
  s.sample(16, still);
  for (let i = 1; i <= 10; i++) s.sample(16, { ...walk, yaw: i / 10 });
  expect(s.pending(0).map((x) => x[3])).toEqual([0.5, 0.9, 1]);
});

it('sends one closing sample after movement alone stops', async () => {
  const { s, sent, answers, advance } = stream();
  s.sample(16, { ...walk, buttons: 0 });
  answers[0]?.(true);
  await Promise.resolve();
  advance(110);
  s.sample(16, still);
  advance(110);
  s.sample(16, still);
  expect(sent[1]?.samples).toEqual([[16, 0, 0, 0.5, -0.2, 0]]);
  expect(s.pending(2)).toEqual([]);
});
