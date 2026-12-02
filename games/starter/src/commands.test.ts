import { describe, expect, it } from 'vitest';
import { parseCommand } from './commands.ts';

describe('parseCommand', () => {
  it('reads a team, alone or after JOIN / TEAM, in any case', () => {
    for (const text of ['RED', 'red', 'Red!', 'join red', 'TEAM RED', '  red  ']) {
      expect(parseCommand(text)).toEqual({ kind: 'join', team: 'red' });
    }
    expect(parseCommand('blue')).toEqual({ kind: 'join', team: 'blue' });
    expect(parseCommand('Blüe')).toEqual({ kind: 'join', team: 'blue' });
  });

  it('reads a pull, with punctuation and repeats counting as one', () => {
    for (const text of ['pull', 'PULL!!', 'heave', 'tug', 'pull pull pull', 'Pull, heave']) {
      expect(parseCommand(text)).toEqual({ kind: 'pull' });
    }
  });

  it('ignores ordinary chat and anything ambiguous', () => {
    for (const text of [
      'gg',
      'who is winning?',
      'red is winning',
      'pull red',
      'red blue',
      'join',
      'pull pull pull pull',
      '',
      '🔥🔥🔥',
      'x'.repeat(101),
    ]) {
      expect(parseCommand(text)).toBeNull();
    }
  });

  it('ignores anything that is not a string', () => {
    expect(parseCommand(undefined)).toBeNull();
    expect(parseCommand(42)).toBeNull();
    expect(parseCommand({ text: 'pull' })).toBeNull();
  });
});
