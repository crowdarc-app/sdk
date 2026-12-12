import { describe, expect, it } from 'vitest';
import { fill, formatValue } from './bind.ts';

describe('numbers and words in the stage language', () => {
  it('writes English numbers as before, and Romanian ones with Romanian marks', () => {
    expect(formatValue(3461, null)).toBe('3,461');
    expect(formatValue(3461, null, undefined, 'ro')).toBe('3.461');
    expect(formatValue(-1200, 'signed', undefined, 'ro')).toBe('-1.200');
    expect(formatValue(2500, 'signed', undefined, 'ro')).toBe('+2.500');
    expect(formatValue(1.25, 'num')).toBe('1.3');
    expect(formatValue(1.25, 'num', undefined, 'ro')).toBe('1,3');
    expect(formatValue('draw', 'team', undefined, 'ro')).toBe('Egalitate');
    expect(formatValue(true, null, undefined, 'ro')).toBe('da');
  });

  it('fills a template in the language asked for', () => {
    expect(fill('{n} points', { n: 12000 })).toBe('12,000 points');
    expect(fill('{n} de puncte', { n: 12000 }, undefined, 'ro')).toBe('12.000 de puncte');
  });

  it('writes a payload word in Romanian from the scene’s word map, on a Romanian stage only', () => {
    const words = { cut: 'tăiat', 'Big fish': 'Pește mare' };
    const effect = { actor: 'ana', payload: { result: 'cut', fish: 'Big fish', other: 'gone' } };
    expect(fill('{actor}: {payload.result}', effect, undefined, 'ro', words)).toBe('ana: tăiat');
    expect(fill('{payload.fish}!', effect, undefined, 'ro', words)).toBe('Pește mare!');
    // Not in the map: as sent. Exact matches only.
    expect(fill('{payload.other}', effect, undefined, 'ro', words)).toBe('gone');
    expect(fill('{payload.result}', { payload: { result: 'Cut' } }, undefined, 'ro', words)).toBe(
      'Cut',
    );
    // English stages, and values outside the payload (a viewer's name), never change.
    expect(fill('{payload.result}', effect, undefined, 'en', words)).toBe('cut');
    expect(fill('{actor}', { actor: 'cut' }, undefined, 'ro', words)).toBe('cut');
  });
});
