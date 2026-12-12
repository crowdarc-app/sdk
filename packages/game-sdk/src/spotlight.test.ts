import { expect, it } from 'vitest';
import { spotlightPlayers } from './spotlight.ts';

it('keeps the newest entrant visible and rotates everyone else without duplicates', () => {
  const crowd = Object.freeze(Array.from({ length: 300 }, (_, i) => i));
  const seen = new Set<number>();
  for (let page = 0; page < 100; page++) {
    const screen = spotlightPlayers(crowd, 4, page);
    expect(screen[0]).toBe(299);
    expect(new Set(screen).size).toBe(4);
    for (const id of screen) seen.add(id);
  }
  expect(seen.size).toBe(300);
  expect(spotlightPlayers(crowd, 4, 0)).toEqual([299, 298, 297, 296]);
});
it('keeps short lists stable and rejects unusable windows', () => {
  expect(spotlightPlayers([], 4, 0)).toEqual([]);
  expect(spotlightPlayers(['a', 'b'], 4, 5)).toEqual(['b', 'a']);
  expect(() => spotlightPlayers([], 1, 0)).toThrow(RangeError);
  expect(() => spotlightPlayers([], 4, -1)).toThrow(RangeError);
});
