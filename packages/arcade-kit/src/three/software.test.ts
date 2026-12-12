import { describe, expect, it } from 'vitest';
import { softwareRenderer, softwareScale } from './stage.ts';

describe('software draw', () => {
  it('draws smaller only on a CPU renderer, and only when the game asks', () => {
    expect(softwareScale(undefined, true)).toBe(1);
    expect(softwareScale({ scale: 0.5 }, false)).toBe(1);
    expect(softwareScale({ scale: 0.5 }, true)).toBe(0.5);
    // Kept within what still reads.
    expect(softwareScale({ scale: 0.05 }, true)).toBe(0.25);
    expect(softwareScale({ scale: 3 }, true)).toBe(1);
    expect(softwareScale({ scale: 0 }, true)).toBe(1);
  });

  it('finds no CPU renderer where there is no WebGL at all', () => {
    expect(softwareRenderer()).toBe(false);
  });
});
