import { describe, expect, it } from 'vitest';
import { applyPatch, diffState } from './patch.ts';
import { StatePatchOpSchema } from './protocol.ts';

/** Small deterministic PRNG so the property test is reproducible. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function randomValue(r: () => number, depth: number): Json {
  const roll = r();
  if (depth <= 0 || roll < 0.45) {
    const p = r();
    if (p < 0.2) return null;
    if (p < 0.4) return r() < 0.5;
    if (p < 0.7) return Math.round(r() * 1000) / 10;
    return ['a', 'b', 'x/y', 'til~de', ''][Math.floor(r() * 5)] as string;
  }
  if (roll < 0.7)
    return Array.from({ length: Math.floor(r() * 4) }, () => randomValue(r, depth - 1));
  const obj: Record<string, Json> = {};
  for (const key of ['k', 'region/1', 'a~b', 'z', 'n'])
    if (r() < 0.6) obj[key] = randomValue(r, depth - 1);
  return obj;
}

/** Return a mutated copy, sharing untouched branches (like a reducer would). */
function mutate(r: () => number, v: Json, depth: number): Json {
  if (r() < 0.25 || depth <= 0) return randomValue(r, 2);
  if (Array.isArray(v)) {
    const copy = v.map((x) => (r() < 0.3 ? mutate(r, x, depth - 1) : x));
    if (r() < 0.2) copy.push(randomValue(r, 1));
    return copy;
  }
  if (v !== null && typeof v === 'object') {
    const copy: Record<string, Json> = { ...v };
    for (const key of Object.keys(copy)) {
      const roll = r();
      if (roll < 0.15) delete copy[key];
      else if (roll < 0.5) copy[key] = mutate(r, copy[key] as Json, depth - 1);
    }
    if (r() < 0.3) copy[`new${Math.floor(r() * 3)}`] = randomValue(r, 1);
    return copy;
  }
  return randomValue(r, 1);
}

describe('diffState / applyPatch', () => {
  it('round-trips random states and never mutates the input', () => {
    const r = rng(42);
    for (let i = 0; i < 500; i++) {
      const prev = { root: randomValue(r, 4), other: randomValue(r, 2) } as Record<string, Json>;
      const frozen = JSON.stringify(prev);
      const next = mutate(r, prev, 4);
      if (next === null || typeof next !== 'object' || Array.isArray(next)) continue;
      const ops = diffState(prev, next);
      for (const op of ops) expect(StatePatchOpSchema.safeParse(op).success).toBe(true);
      expect(applyPatch(prev, ops)).toEqual(next);
      expect(JSON.stringify(prev)).toBe(frozen);
    }
  });

  it('emits nothing for identical or reference-equal states', () => {
    const shared = { a: { b: [1, 2, 3] } };
    expect(diffState(shared, shared)).toEqual([]);
    expect(diffState({ a: 1, b: { c: 'x' } }, { a: 1, b: { c: 'x' } })).toEqual([]);
  });

  it('produces minimal, readable ops for a typical region change', () => {
    const prev = {
      regions: {
        'europe-west': { owner: 'red', integrity: 40 },
        'na-east': { owner: 'blue', integrity: 90 },
      },
    };
    const next = { regions: { ...prev.regions, 'europe-west': { owner: 'blue', integrity: 50 } } };
    expect(diffState(prev, next)).toEqual([
      { op: 'replace', path: '/regions/europe-west/owner', value: 'blue' },
      { op: 'replace', path: '/regions/europe-west/integrity', value: 50 },
    ]);
  });

  it('escapes keys containing / and ~ as JSON Pointer requires', () => {
    const ops = diffState({}, { 'a/b': 1, 'c~d': 2 });
    expect(ops.map((o) => o.path)).toEqual(['/a~1b', '/c~0d']);
    expect(applyPatch({}, ops)).toEqual({ 'a/b': 1, 'c~d': 2 });
  });

  it('treats undefined as absent', () => {
    expect(diffState({ a: 1 }, { a: undefined })).toEqual([{ op: 'remove', path: '/a' }]);
    expect(diffState({ a: undefined }, { a: 2 })).toEqual([{ op: 'add', path: '/a', value: 2 }]);
  });

  it('refuses non-object roots and patches against missing parents', () => {
    expect(() => diffState([1], [2])).toThrow(TypeError);
    expect(() => applyPatch({}, [{ op: 'replace', path: '/a/b', value: 1 }])).toThrow(
      /missing parent/,
    );
  });
});
