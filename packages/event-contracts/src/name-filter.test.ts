import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BLOCKLIST,
  NameFilter,
  nameForms,
  parseBlocklist,
  parseEntry,
} from './name-filter.ts';
import { isSafeDisplayName, sanitizeDisplayName } from './profile.ts';

/**
 * The shipped list is a placeholder: the tests use neutral stand-in words where they can, so the
 * behaviour is pinned down without spelling out a list of insults here.
 */
const filter = new NameFilter(['*badword*', 'darn', 'admin']);

describe('normalisation', () => {
  it('folds case, accents, full-width letters and look-alike Cyrillic letters', () => {
    for (const name of ['BADWORD', 'bädwórd', 'ＢＡＤＷＯＲＤ', 'bаdwоrd' /* Cyrillic а, о */]) {
      expect(nameForms(name).whole).toContain('badword');
    }
  });

  it('decodes common leetspeak, trying both readings of 1', () => {
    expect(nameForms('b4dw0rd').whole).toContain('badword');
    expect(nameForms('@dm1n').whole).toContain('admin');
    expect(nameForms('5h3ll').whole).toContain('shel');
    expect(nameForms('1ce').whole).toEqual(expect.arrayContaining(['ice', 'lce']));
    expect(nameForms('d4rn!t').whole).toContain('darnit');
  });

  it('collapses repeated letters and drops everything that is not a letter', () => {
    expect(nameForms('baaad_wooord!!').whole).toContain('badwordi');
    expect(nameForms('b.a.d w-o-r-d').whole).toContain('badword');
  });

  it('splits words on separators and camelCase, with edge digits ignored', () => {
    const { words } = nameForms('xAdminRed_42 darn99');
    expect(words).toEqual(expect.arrayContaining(['x', 'admin', 'red', 'darn']));
    expect(nameForms('AdminRed').words).toContain('admin');
  });
});

describe('NameFilter', () => {
  it('blocks disguised spellings of a "contains" entry anywhere in a name', () => {
    for (const name of [
      'badword',
      'xX_BadWord_Xx',
      'B4DW0RD',
      'baaadwooord',
      'b a d w o r d',
      'superbadwordfan',
      'bädwörd',
    ]) {
      expect(filter.isBlocked(name), name).toBe(true);
    }
  });

  it('blocks a "word" entry only as a whole word', () => {
    for (const name of [
      'darn',
      'Darn it',
      'darn_99',
      'D4RN',
      'd a r n',
      'Admin',
      'adm1n',
      'AdminRed',
    ])
      expect(filter.isBlocked(name), name).toBe(true);
    for (const name of ['darnell', 'Badminton', 'administrative', 'madmin', 'Ana', 'zer0day'])
      expect(filter.isBlocked(name), name).toBe(false);
  });

  it('replaces a blocked name with a neutral player-xxxx and keeps the others', () => {
    expect(filter.apply('xXBadWordXx', 'web:1234-abcd')).toBe('player-abcd');
    expect(filter.apply('Ștefan', 'web:1234-abcd')).toBe('Ștefan');
    const neutral = filter.apply('badword', 'tiktok:98765');
    expect(neutral).toBe('player-8765');
    expect(isSafeDisplayName(neutral)).toBe(true);
    expect(filter.isBlocked(neutral)).toBe(false);
  });

  it('works on names that went through sanitizeDisplayName (invisible characters are gone)', () => {
    expect(filter.isBlocked(sanitizeDisplayName('bad​word'))).toBe(true);
  });
});

describe('the shipped default list', () => {
  const defaults = new NameFilter();

  it('loads, and has both kinds of entries', () => {
    expect(DEFAULT_BLOCKLIST.length).toBeGreaterThan(5);
    expect(defaults.size).toBe(new Set(DEFAULT_BLOCKLIST).size);
    expect(DEFAULT_BLOCKLIST.some((e) => e.startsWith('*'))).toBe(true);
    expect(DEFAULT_BLOCKLIST.some((e) => !e.startsWith('*'))).toBe(true);
  });

  it('stops impersonating the staff', () => {
    for (const name of ['admin', 'ADMIN_01', 'moderator', '4dm1n', 'Administrator'])
      expect(defaults.isBlocked(name), name).toBe(true);
  });

  it('lets through ordinary names, including ones that contain a short listed word', () => {
    for (const name of [
      'Ana',
      'Bogdan',
      'zer0day',
      'Ștefan_Ionescu',
      'Essex',
      'Sussex_fan',
      'Dickens',
      'Hancock',
      'cocktail',
      'Badminton',
      'grape',
      'Ashkenazi',
      'cucumber',
      'document',
      'player-1234',
      '👨‍👩‍👧',
    ]) {
      expect(defaults.isBlocked(name), name).toBe(false);
    }
  });

  it('accepts some false positives from "contains" entries (repeated letters are folded)', () => {
    // `Shiitake` folds to `shitake`, `Matsushita` contains it as is. Both are replaced by a neutral
    // name: the player still plays, under `player-xxxx`. We accept this to catch `xXsh1tXx`.
    expect(defaults.isBlocked('Shiitake')).toBe(true);
    expect(defaults.isBlocked('Matsushita')).toBe(true);
  });
});

describe('blocklist files', () => {
  it('reads one entry per line, with comments and blank lines', () => {
    expect(parseBlocklist('# a comment\n*one*\n\n two  # trailing\r\nthree\n')).toEqual([
      '*one*',
      'two',
      'three',
    ]);
  });

  it('normalises entries the same way as names, and skips ones too short to be useful', () => {
    expect(parseEntry('*B4DW0RD*')).toEqual({ key: 'badword', mode: 'contains' });
    expect(parseEntry('Darn')).toEqual({ key: 'darn', mode: 'word' });
    expect(parseEntry('x')).toBeNull();
    expect(parseEntry('**')).toBeNull();
    expect(parseEntry('   ')).toBeNull();
  });
});
