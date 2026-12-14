import { describe, expect, it } from 'vitest';
import {
  activeCommands,
  type ChatCommand,
  type CommandWord,
  chatWord,
  commandText,
  matchCommand,
  renameCommandWords,
  renamedCommands,
  renameStageWords,
} from './chat-commands.ts';
import {
  type CommandsSetting,
  repairSettings,
  SettingsSpecSchema,
  settingsSpecProblems,
  validateSettings,
} from './settings.ts';

const COMMANDS: ChatCommand[] = [
  { id: 'join', label: 'Join the race', words: ['intra'] },
  { id: 'pump', label: 'Pump', words: ['pompa'] },
  { id: 'attack', label: 'Attack a region', args: true },
];
const DEFAULTS = { join: 'join', pump: 'pump', attack: 'hit' };
const field: CommandsSetting = {
  key: 'commands',
  type: 'commands',
  group: 'Chat',
  label: 'Chat commands',
  commands: COMMANDS,
  default: DEFAULTS,
};
const spec = SettingsSpecSchema.parse({ fields: [field] });
const table = (value: unknown = {}) => activeCommands(COMMANDS, DEFAULTS, value);
const id = (text: string, value?: unknown) => matchCommand(table(value), text)?.id ?? null;

describe('chatWord', () => {
  it('drops accents, cedillas and case, and folds keycaps and full-width letters', () => {
    expect(chatWord('Pompă')).toBe('pompa');
    expect(chatWord('ȘTIE ştie ȚARĂ ţară')).toBe('stie stie tara tara');
    expect(chatWord('1️⃣')).toBe('1');
    expect(chatWord('ＰＵＭＰ')).toBe('pump');
  });
});

describe('matchCommand', () => {
  it('finds the command as the first word, in any case, with marks around it', () => {
    for (const text of [
      'pump',
      'PUMP',
      'Pump!!',
      ' pump pls',
      '!pump',
      '/pump',
      '“pump”',
      'pump🔥',
    ])
      expect(id(text)).toBe('pump');
    expect(id('i will pump')).toBeNull();
    expect(id('pumpkin')).toBeNull();
  });

  it('takes the Romanian words, with or without diacritics', () => {
    expect(id('pompă')).toBe('pump');
    expect(id('POMPA')).toBe('pump');
    expect(id('Intră')).toBe('join');
  });

  it('counts held-down letters once and forgives one typo in a long word', () => {
    expect(id('puuuump')).toBe('pump');
    expect(id('joinnn')).toBe('join');
    expect(id('Pum0')).toBe('pump');
    expect(id('jion')).toBe('join');
    expect(id('pmup')).toBe('pump');
    expect(id('hut')).toBeNull(); // three letters: no typo forgiven
  });

  it('never guesses a digit, and a typo close to two commands is no command', () => {
    const digits = activeCommands(
      [
        { id: '1', label: 'One' },
        { id: '2', label: 'Two' },
      ],
      { 1: '1', 2: '2' },
      {},
    );
    expect(matchCommand(digits, '1')?.id).toBe('1');
    expect(matchCommand(digits, '1️⃣ go')?.id).toBe('1');
    expect(matchCommand(digits, '12')).toBeNull();
    expect(matchCommand(digits, '3')).toBeNull();
    const close = activeCommands(
      [
        { id: 'pump', label: 'Pump' },
        { id: 'dump', label: 'Dump' },
      ],
      { pump: 'pump', dump: 'dump' },
      {},
    );
    expect(matchCommand(close, 'bump')).toBeNull();
  });

  it('uses the creator’s word and keeps the defaults as fallbacks', () => {
    const value = { pump: 'go', join: 'hai' };
    expect(id('go', value)).toBe('pump');
    expect(id('GO!', value)).toBe('pump');
    expect(id('pump', value)).toBe('pump');
    expect(id('hai', value)).toBe('join');
    expect(id('join', value)).toBe('join');
  });

  it('gives the game the command id, and the rest only to a command that reads it', () => {
    expect(commandText(table(), 'PUMP now please')).toBe('pump');
    expect(commandText(table(), 'Hit EU-W')).toBe('attack EU-W');
    expect(commandText(table({ attack: 'atac' }), 'atac EU-W')).toBe('attack EU-W');
    expect(commandText(table(), 'hello')).toBeNull();
  });
});

describe('the commands setting', () => {
  it('accepts short single words and keeps every command', () => {
    const r = validateSettings(spec, { commands: { pump: ' Go ' } });
    expect(r).toEqual({
      ok: true,
      values: { commands: { join: 'join', pump: 'Go', attack: 'hit' } },
    });
  });

  it('refuses spaces, long words, unknown commands and words another command uses', () => {
    const problem = (value: unknown) => {
      const r = validateSettings(spec, { commands: value });
      return r.ok ? null : (r.problems[0] as { code?: string }).code;
    };
    expect(problem({ pump: 'go go' })).toBe('command_one_word');
    expect(problem({ pump: 'go!' })).toBe('command_one_word');
    expect(problem({ pump: '' })).toBe('command_empty');
    expect(problem({ pump: 'abcdefghijklm' })).toBe('command_long');
    expect(problem({ fly: 'up' })).toBe('command_unknown');
    expect(problem({ pump: 'join' })).toBe('command_taken');
    expect(problem({ pump: 'Intră' })).toBe('command_taken');
    expect(problem({ pump: 'go', join: 'GO' })).toBe('command_taken');
    expect(problem('pump')).toBe('not_commands');
  });

  it('forgives typos only in a command’s own words, not in its other words', () => {
    expect(id('pompx')).toBeNull();
    expect(id('intro')).toBeNull();
  });

  it('turns later command words into ids for a command that reads more words', () => {
    const t = activeCommands(
      [
        { id: 'join', label: 'Join', args: true },
        { id: 'red', label: 'Red', words: ['rosu'], args: true },
      ],
      { join: 'join', red: 'red' },
      { red: 'rot' },
    );
    expect(commandText(t, 'join Roșu!')).toBe('join red');
    expect(commandText(t, 'JOIN rot')).toBe('join red');
    expect(commandText(t, 'rot crew')).toBe('red crew');
  });

  it('keeps the saved words that still work when a game changes', () => {
    const r = repairSettings(spec, { commands: { pump: 'go', fly: 'up' } });
    expect(r.values.commands).toEqual({ join: 'join', pump: 'go', attack: 'hit' });
    expect(r.notices).toHaveLength(1);
  });

  it('refuses a description whose words reach two commands', () => {
    const bad = {
      fields: [
        {
          ...field,
          commands: [
            { id: 'join', label: 'Join', words: ['go'] },
            { id: 'go', label: 'Go' },
          ],
          default: { join: 'join', go: 'go' },
        },
      ],
    };
    expect(
      settingsSpecProblems(bad as never)
        .map((p) => p.message)
        .join(),
    ).toMatch(/reaches both/);
    expect(
      settingsSpecProblems({ fields: [{ ...field, default: { join: 'join' } }] } as never)[0]
        ?.message,
    ).toMatch(/no word for "pump"/);
  });
});

describe('renameCommandWords', () => {
  const words = renamedCommands(COMMANDS, DEFAULTS, { pump: 'go', join: 'hai' });

  it('names the renamed commands, and the ones whose default is not the game’s word', () => {
    expect(words.map((w) => w.id)).toEqual(['join', 'pump', 'attack']);
    expect(words[2]).toEqual({ id: 'attack', word: 'hit', was: ['attack'] });
    expect(renamedCommands(COMMANDS, { ...DEFAULTS, attack: 'attack' }, { pump: 'PUMP' })).toEqual(
      [],
    );
  });

  it('replaces the default words in capitals, quoted, or alone', () => {
    expect(renameCommandWords('PUMP', words)).toBe('GO');
    expect(renameCommandWords('pump', words)).toBe('GO');
    expect(renameCommandWords('Tap or type PUMP', words)).toBe('Tap or type GO');
    expect(renameCommandWords('Scrie POMPA sau INTRA', words)).toBe('Scrie GO sau HAI');
    expect(renameCommandWords('Type “pump” to speed up', words)).toBe('Type “GO” to speed up');
    expect(renameCommandWords('pump the board to win', words)).toBe('pump the board to win');
    expect(renameCommandWords('PUMPKIN', words)).toBe('PUMPKIN');
  });
});

describe('renameStageWords', () => {
  const commands: CommandWord[] = [{ id: 'bank', word: 'safe', was: ['bank'] }];
  const words = {
    idle: 'DIG to join · BANK to save',
    now: (s: number) => `BANK NOW / ${s}s`,
    n: 3,
  };

  it('renames texts and what functions return, and keeps the same object', () => {
    const out = renameStageWords(words, commands);
    expect(out.idle).toBe('DIG to join · SAFE to save');
    expect(out.now(4)).toBe('SAFE NOW / 4s');
    expect(out.n).toBe(3);
    expect(renameStageWords(words, commands)).toBe(out);
    expect(renameStageWords(words, null)).toBe(words);
  });

  it('leaves the other keys alone when told to', () => {
    expect(renameStageWords(words, commands, ['now']).idle).toBe(words.idle);
  });
});

it('accepts 32 configurable commands and keeps the table bounded', () => {
  function config(count: number) {
    const commands = Array.from({ length: count }, (_, n) => ({
      id: `word${n}`,
      label: `Command ${n}`,
    }));
    const defaults = Object.fromEntries(commands.map(({ id }) => [id, id]));
    return { fields: [{ ...field, commands, default: defaults }] };
  }
  expect(SettingsSpecSchema.safeParse(config(32)).success).toBe(true);
  expect(SettingsSpecSchema.safeParse(config(33)).success).toBe(false);
});
