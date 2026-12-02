import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands.ts';
import { joinWordOf } from './settings.ts';

describe('reading chat', () => {
  it('reads JOIN and BONK, however they are typed', () => {
    for (const text of [
      'JOIN',
      'join',
      'Join!',
      'BONK',
      'bonk!!!',
      'bonk bonk',
      'join bonk',
      ' Bonk ',
    ])
      expect(parseCommand(text)).toEqual({ kind: 'bonk', team: null });
  });

  it('reads a side in team mode words', () => {
    expect(parseCommand('RED')).toEqual({ kind: 'bonk', team: 'red' });
    expect(parseCommand('blue!!')).toEqual({ kind: 'bonk', team: 'blue' });
    expect(parseCommand('join red')).toEqual({ kind: 'bonk', team: 'red' });
    expect(parseCommand('team blue')).toEqual({ kind: 'bonk', team: 'blue' });
  });

  it('never counts ordinary chat', () => {
    for (const text of [
      'gg',
      'who is winning?',
      'red team lets goooo',
      'blue >>> red',
      'bonk bonk bonk bonk',
      'i want to join',
      '',
      '🔥🔥🔥',
    ])
      expect(parseCommand(text)).toBeNull();
    expect(parseCommand(42)).toBeNull();
    expect(parseCommand('bonk'.repeat(30))).toBeNull();
  });

  it('reads the creator’s own join word too', () => {
    expect(parseCommand('wolfpack', 'WOLFPACK')).toEqual({ kind: 'bonk', team: null });
    expect(parseCommand('Wolfpack!', 'WOLFPACK')).toEqual({ kind: 'bonk', team: null });
    expect(parseCommand('wolfpack')).toBeNull();
    expect(parseCommand('JOIN', 'WOLFPACK')).toEqual({ kind: 'bonk', team: null });
  });
});

describe('the join word setting', () => {
  it('keeps one plain word, in capitals', () => {
    expect(joinWordOf('wolfpack')).toBe('WOLFPACK');
    expect(joinWordOf('  Café crew  ')).toBe('CAFE');
    expect(joinWordOf('go!')).toBe('GO');
  });

  it('is no extra word when empty, too short or too long, or a word that already works', () => {
    for (const text of ['', 'x', 'a'.repeat(17), 'JOIN', 'bonk', 'Red', '!!!', 7])
      expect(joinWordOf(text)).toBeNull();
  });
});
