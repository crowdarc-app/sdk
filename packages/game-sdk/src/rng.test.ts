import { describe, expect, it } from 'vitest';
import { createRng, deriveSeed } from './rng.ts';

const take = (seed: number, n: number) => {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => rng.next());
};

describe('createRng', () => {
  it('is deterministic for the same seed', () => {
    expect(take(42, 20)).toEqual(take(42, 20));
  });

  it('differs for different seeds', () => {
    expect(take(1, 5)).not.toEqual(take(2, 5));
  });

  it('stays within [0, 1)', () => {
    for (const value of take(7, 5000)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('int() is inclusive on both ends and reaches both', () => {
    const rng = createRng(99);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(rng.int(1, 6));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('int() rejects invalid ranges', () => {
    const rng = createRng(1);
    expect(() => rng.int(5, 1)).toThrow(RangeError);
    expect(() => rng.int(0.5, 2)).toThrow(RangeError);
  });

  it('pick() returns members and rejects empty input', () => {
    const rng = createRng(3);
    const items = ['a', 'b', 'c'] as const;
    for (let i = 0; i < 50; i++) expect(items).toContain(rng.pick(items));
    expect(() => rng.pick([])).toThrow(RangeError);
  });
});

describe('deriveSeed', () => {
  it('is stable and depends on both inputs', () => {
    expect(deriveSeed(10, 'act-1')).toBe(deriveSeed(10, 'act-1'));
    expect(deriveSeed(10, 'act-1')).not.toBe(deriveSeed(10, 'act-2'));
    expect(deriveSeed(10, 'act-1')).not.toBe(deriveSeed(11, 'act-1'));
  });

  it('always yields an unsigned 32-bit integer', () => {
    for (const seed of [0, 1, -1, 2 ** 31, 2 ** 32 + 5]) {
      const derived = deriveSeed(seed, 'k');
      expect(Number.isInteger(derived)).toBe(true);
      expect(derived).toBeGreaterThanOrEqual(0);
      expect(derived).toBeLessThan(2 ** 32);
    }
  });
});
