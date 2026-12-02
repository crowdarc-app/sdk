import { describe, expect, it } from 'vitest';
import { clock, fill, formatValue, itemsOf, num, resolve, share, shownText, str } from './bind.ts';
import { RACE_STATE } from './fixtures.ts';
import { effectContext, refusalLine } from './moments.ts';

describe('resolve', () => {
  const state = {
    round: { index: 3 },
    teams: { red: { players: 4 } },
    list: [{ x: 1 }, { x: 2 }],
  };

  it('walks names and indexes', () => {
    expect(resolve(state, 'round.index')).toBe(3);
    expect(resolve(state, 'teams.red.players')).toBe(4);
    expect(resolve(state, 'list.1.x')).toBe(2);
  });

  it('reads nothing that is not there', () => {
    expect(resolve(state, 'round.phase')).toBeUndefined();
    expect(resolve(state, 'list.2.x')).toBeUndefined();
    expect(resolve(state, 'round.index.more')).toBeUndefined();
    expect(resolve(null, 'a')).toBeUndefined();
    expect(resolve(state, 'not a path')).toBeUndefined();
  });

  it('never reads inherited properties', () => {
    expect(resolve(state, 'round.toString')).toBeUndefined();
    expect(resolve(state, 'list.length')).toBeUndefined();
    expect(resolve({}, 'constructor')).toBeUndefined();
    expect(resolve({}, '__proto__')).toBeUndefined();
  });
});

describe('values', () => {
  it('reads numbers, or literals, else null', () => {
    expect(num({ a: 2 }, 'a')).toBe(2);
    expect(num({ a: 2 }, 7)).toBe(7);
    expect(num({ a: '2' }, 'a')).toBeNull();
    expect(num({ a: Number.NaN }, 'a')).toBeNull();
    expect(num({}, undefined)).toBeNull();
    expect(str({ a: 'x', n: 3 }, 'a')).toBe('x');
    expect(str({ a: 'x', n: 3 }, 'n')).toBe('3');
    expect(str({ a: {} }, 'a')).toBeNull();
  });

  it('formats for a stream: whole numbers, thousands, clocks, teams', () => {
    expect(formatValue(12.37, null)).toBe('12');
    expect(formatValue(1234567, null)).toBe('1,234,567');
    expect(formatValue(-42.4, 'abs')).toBe('42');
    expect(formatValue(5, 'signed')).toBe('+5');
    expect(formatValue(0.426, 'pct')).toBe('43%');
    expect(formatValue(61_000, 'clock')).toBe('01:01');
    expect(formatValue(2.5, 'num')).toBe('2.5');
    expect(formatValue('red', 'team')).toBe('Red');
    expect(formatValue('draw', 'team')).toBe('Draw');
    expect(formatValue(undefined, null)).toBe('');
    expect(formatValue('x'.repeat(100), null)).toHaveLength(60);
  });

  it('writes clocks as mm:ss, never negative', () => {
    expect(clock(0)).toBe('00:00');
    expect(clock(-5)).toBe('00:00');
    expect(clock(89_001)).toBe('01:30');
  });

  it('keeps shares within 0..1', () => {
    expect(share(5, 10)).toBe(0.5);
    expect(share(15, 10)).toBe(1);
    expect(share(-1, 10)).toBe(0);
    expect(share(null, 10)).toBe(0);
    expect(share(3, 0)).toBe(0);
  });
});

describe('fill', () => {
  it('fills placeholders from the context', () => {
    expect(fill('Round {round.index}', { round: { index: 3 } })).toBe('Round 3');
    expect(fill('{time|clock} left', { time: 5_000 })).toBe('00:05 left');
  });

  it('writes a team id as the team name', () => {
    const teams = {
      red: { label: 'Cats', tone: 'coral' },
      blue: { label: 'Dogs', tone: 'cobalt' },
    } as const;
    expect(fill('{winner} wins!', { winner: 'blue' }, teams)).toBe('Dogs wins!');
    expect(fill('{actor} joined {team}', { actor: 'ana', team: 'red' })).toBe('ana joined Red');
  });

  it('leaves a missing value empty and tidies the spaces', () => {
    expect(fill('{actor} sent {giftName} now', { actor: 'ana' })).toBe('ana sent now');
  });

  it('is text, never markup', () => {
    expect(fill('{name}', { name: '<img src=x onerror=alert(1)>' })).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });
});

describe('itemsOf', () => {
  it('reads a fixed list', () => {
    const items = itemsOf(
      [
        { label: 'Pizza', value: 'votes.a' },
        { label: '{name}', value: 'votes.b', team: 'blue' },
      ],
      { votes: { a: 3, b: 5 }, name: 'Tacos' },
    );
    expect(items).toEqual([
      { key: '0', label: 'Pizza', value: 3, team: null },
      { key: '1', label: 'Tacos', value: 5, team: 'blue' },
    ]);
  });

  it('reads an array in the state', () => {
    const items = itemsOf(
      { each: 'racers', label: 'name', value: 'distance', team: 'team' },
      RACE_STATE,
    );
    expect(items.map((i) => [i.label, i.value, i.team])).toEqual([
      ['Comet', 320, 'red'],
      ['Bolt', 410, 'blue'],
      ['Pebble', 120, null],
    ]);
  });

  it('reads an object in the state, with $key', () => {
    const items = itemsOf(
      { each: 'votes', label: '$key', value: '$key' },
      { votes: { a: 1, b: 2 } },
    );
    expect(items.map((i) => [i.key, i.label, i.value])).toEqual([
      ['a', 'a', null],
      ['b', 'b', null],
    ]);
  });

  it('shows at most `limit` items, and nothing for a missing list', () => {
    const many = { list: Array.from({ length: 20 }, (_, i) => ({ v: i })) };
    expect(itemsOf({ each: 'list', value: 'v' }, many)).toHaveLength(8);
    expect(itemsOf({ each: 'list', value: 'v', limit: 3 }, many)).toHaveLength(3);
    expect(itemsOf({ each: 'nothing', value: 'v' }, many)).toEqual([]);
    expect(itemsOf({ each: 'list', value: 'v' }, { list: 'text' })).toEqual([]);
  });
});

describe('text a game wrote, on screen', () => {
  it('never shows a word the platform blocks in names', () => {
    expect(shownText('Round two')).toBe('Round two');
    expect(shownText('what the fuck')).toBe('');
    expect(fill('Last: {last}', { last: 'shit happens' })).toBe('Last:');
    expect(formatValue('Nazi', null)).toBe('');
    const items = itemsOf(
      { each: 'top', label: 'name', value: 'n' },
      {
        top: [
          { name: 'Comet', n: 3 },
          { name: 'kys', n: 2 },
        ],
      },
    );
    expect(items.map((i) => i.label)).toEqual(['Comet', '']);
  });

  it('shows a refusal’s own reason instead of a blocked message, and a gift by its plain name', () => {
    const actor = {
      actorId: 'tt_1',
      provider: 'tiktok' as const,
      displayName: 'Ana',
      avatar: { kind: 'generated' as const, seed: 'tt_1' },
    };
    expect(refusalLine({ actor, reason: 'rate_limited', message: 'bitch slow down' }).text).toBe(
      'Ana: too fast, wait a moment',
    );
    expect(effectContext({ type: 'g.sent', giftName: 'Porn Star' }).giftName).toBe('a gift');
    expect(effectContext({ type: 'g.sent', giftName: 'Rose' }).giftName).toBe('Rose');
  });
});
