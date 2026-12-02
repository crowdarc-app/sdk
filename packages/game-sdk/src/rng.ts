/**
 * Deterministic randomness for game modules.
 *
 * Games must never call `Math.random()`. The runtime derives one seed per action from the session
 * seed and the `actionId`, so replaying the same actions reproduces the same outcome regardless of
 * wall-clock time or how many other actions ran in between.
 */
export interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  /** One element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
}

/** 32-bit FNV-1a over UTF-16 code units. Stable across runtimes. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Derive an independent 32-bit seed from a session seed and a stable key (e.g. `actionId`). */
export function deriveSeed(sessionSeed: number, key: string): number {
  return (fnv1a(`${sessionSeed >>> 0}:${key}`) ^ (sessionSeed >>> 0)) >>> 0;
}

/** mulberry32: tiny, fast, well-distributed for gameplay (not for cryptography). */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    int(min, max) {
      if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
        throw new RangeError(`int(${min}, ${max}): expected integers with min <= max`);
      }
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(items) {
      if (items.length === 0) throw new RangeError('pick(): empty array');
      return items[Math.floor(next() * items.length)] as (typeof items)[number];
    },
  };
}
