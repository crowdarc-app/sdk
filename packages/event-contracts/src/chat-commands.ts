import { z } from 'zod';

/**
 * Chat commands (ADR-020 addendum): the words viewers type to play, one setting of kind
 * `commands` in a game's form. The game names each command once (`id`, the word its own parser
 * reads), with its default word and the other words that also work (the Romanian one, an older
 * name). A creator may rename any command; the defaults keep working as fallbacks.
 *
 * The platform matches a comment against the table generously, the same way in every game:
 *
 * - case and accents do not count (`Pompă`, `POMPA`, `pompa` are one word; `ș`/`ş`, `ț`/`ţ` too);
 * - the command is the message's first word: `pump!!`, `pump pls`, `!pump` and `1️⃣` all work;
 * - letters held down count once (`puuump`), and one typo is forgiven in a word of four letters
 *   or more (`pum0`, `jion`) when it can only mean one command. Never in digits or short words.
 *
 * The game then receives the comment as `id` (and, for a command that reads more words, `id` and
 * the rest of the message), so its own parser never sees a creator's word.
 */

/** Most commands one game can have. */
export const MAX_CHAT_COMMANDS = 12;
/** Longest command word, in characters. */
export const CHAT_COMMAND_MAX = 12;
/** Most extra words one command can have. */
export const MAX_COMMAND_WORDS = 6;

/** The shortest word that forgives one typo. */
const TYPO_MIN = 4;
const ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** One word: letters and digits only, any alphabet. */
const ONE_WORD = /^[\p{L}\p{N}]+$/u;

export const ChatCommandSchema = z.strictObject({
  /** The word the game's parser reads (lower-case letters, digits, `-`): what the game receives. */
  id: z.string().regex(ID, 'lower-case letters, digits and -'),
  /** What it does, in plain words, for the creator's form: at most 60 characters. */
  label: z.string().min(1).max(60),
  /** Other words that also work, always (another language, an older name): one word each. */
  words: z
    .array(z.string().min(1).max(CHAT_COMMAND_MAX).regex(ONE_WORD, 'one word'))
    .max(MAX_COMMAND_WORDS)
    .optional(),
  /** The game reads the words after the command too (`attack eu-w`); otherwise they are dropped. */
  args: z.boolean().optional(),
});
export type ChatCommand = z.infer<typeof ChatCommandSchema>;

/** A creator's words: command id → the word viewers type. */
export const CommandWordsSchema = z.record(z.string(), z.string());
export type CommandWords = z.infer<typeof CommandWordsSchema>;

/**
 * A word as commands compare it: accents and marks gone (`ș` → `s`, `ă` → `a`, keycap `1️⃣` →
 * `1`), lower case, full-width letters folded.
 */
export function chatWord(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Letters held down count once: `puuump` → `pump`. */
const squeeze = (word: string) => word.replace(/(.)\1+/gu, '$1');

/** At most one edit apart (one letter changed, added, removed, or two swapped)? */
function oneEditApart(a: string, b: string): boolean {
  if (a === b) return true;
  const x = Array.from(a);
  const y = Array.from(b);
  if (Math.abs(x.length - y.length) > 1) return false;
  if (x.length === y.length) {
    const diff: number[] = [];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff.push(i);
    if (diff.length === 1) return true;
    const [i = 0, j = 0] = diff;
    return diff.length === 2 && j === i + 1 && x[i] === y[j] && x[j] === y[i];
  }
  const [long, short] = x.length > y.length ? [x, y] : [y, x];
  let i = 0;
  while (i < short.length && long[i] === short[i]) i++;
  return long.slice(i + 1).join('') === short.slice(i).join('');
}

/** One command as it plays in a match: its word now, and every word that reaches it. */
export interface ActiveCommand {
  id: string;
  /** What it does (the game's label). */
  label: string;
  /** The word viewers are told to type: the creator's, else the default. */
  word: string;
  /** The game's default word. */
  default: string;
  /** Every word that works, compared as `chatWord`: the word first, then the fallbacks. */
  accepts: string[];
  /** The words a typo is forgiven in: the word and the default (never the other words). */
  fuzzy: string[];
  args: boolean;
}

/**
 * The commands of a match: each command's word (the creator's, else the default) and the words
 * that still work. A fallback another command now uses is left out (the creator's word wins).
 */
export function activeCommands(
  commands: readonly ChatCommand[],
  defaults: Readonly<Record<string, string>>,
  value: unknown,
): ActiveCommand[] {
  const chosen = isRecord(value) ? value : {};
  const words = commands.map((c) => {
    const own = chosen[c.id];
    const fallback = defaults[c.id] ?? c.id;
    return typeof own === 'string' && own.trim() ? own.trim() : fallback;
  });
  const taken = new Set(words.map(chatWord));
  return commands.map((c, i) => {
    const word = words[i] ?? c.id;
    const fallback = defaults[c.id] ?? c.id;
    const accepts = [word, fallback, c.id, ...(c.words ?? [])].map(chatWord);
    const own = chatWord(word);
    const free = (w: string) => w === own || !taken.has(w);
    return {
      id: c.id,
      label: c.label,
      word,
      default: fallback,
      accepts: [...new Set(accepts)].filter(free),
      fuzzy: [...new Set([own, chatWord(fallback)])].filter(free),
      args: c.args === true,
    };
  });
}

/** A comment that is a command: which one, the word as typed, and the words after it. */
export interface CommandMatch {
  id: string;
  /** The first word of the message, as typed. */
  typed: string;
  /** Everything after the first word, trimmed (empty when nothing follows). */
  rest: string;
}

/** Marks that may come before a command (`!join`, `/join`, `#1`). */
const LEAD = /^[\s!/#.,:;*~>'"«“„(]*/u;
const FIRST = /^[\p{L}\p{M}\p{N}]+/u;

/**
 * Which command a comment is, or null: its first word compared with every command's words
 * (exactly, then with held-down letters counted once, then with one typo in a long word when only
 * one command is that close).
 */
export function matchCommand(
  commands: readonly ActiveCommand[],
  text: string,
): CommandMatch | null {
  if (typeof text !== 'string' || commands.length === 0) return null;
  const body = text.slice(0, 500).replace(LEAD, '');
  const first = FIRST.exec(body)?.[0];
  if (!first) return null;
  const rest = body.slice(first.length).trim();
  const typed = chatWord(first);
  const hit = (test: (word: string) => boolean, among: 'accepts' | 'fuzzy' = 'accepts') => {
    const ids = new Set(commands.filter((c) => c[among].some(test)).map((c) => c.id));
    return ids.size === 1 ? [...ids][0] : undefined;
  };
  const id =
    commands.find((c) => c.accepts.includes(typed))?.id ??
    hit((w) => squeeze(w) === squeeze(typed) && /\p{L}/u.test(w)) ??
    (Array.from(typed).length >= TYPO_MIN && /\p{L}/u.test(typed)
      ? hit(
          (w) => Array.from(w).length >= TYPO_MIN && /\p{L}/u.test(w) && oneEditApart(w, typed),
          'fuzzy',
        )
      : undefined);
  return id === undefined ? null : { id, typed: first, rest };
}

/**
 * The comment the game receives for a command: its `id`, or null when the comment is not a
 * command (it goes on as it is). A command that reads more words (`args`) keeps the rest of the
 * message, with each later word that is exactly a command's word turned into that command's id
 * too (`join rosu` → `join red`, `clap rota` → `clap spin`).
 */
export function commandText(commands: readonly ActiveCommand[], text: string): string | null {
  const m = matchCommand(commands, text);
  if (!m) return null;
  const c = commands.find((x) => x.id === m.id);
  // Marks after the word (`pull!!`, `go 🔥`) are not more words.
  if (!c?.args || !/[\p{L}\p{N}]/u.test(m.rest)) return m.id;
  const rest = m.rest
    .split(/(\s+)/u)
    .map((part) => {
      const word = chatWord(part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
      return (word && commands.find((x) => x.accepts.includes(word))?.id) || part;
    })
    .join('');
  return `${m.id} ${rest}`;
}

/** A word as the stream shows it: in capitals (`POMPĂ`). */
export const shownWord = (word: string) => word.toLocaleUpperCase('ro');

/**
 * What a match tells its screens about its commands (`session.settings.commands`): the word to
 * show, and the default words it replaces in the game's own texts.
 */
export const CommandWordSchema = z.strictObject({
  id: z.string().regex(ID),
  word: z.string().min(1).max(CHAT_COMMAND_MAX),
  /** The game's default word and its other words, which the screens' texts may name. */
  was: z.array(z.string().min(1).max(CHAT_COMMAND_MAX)).max(MAX_COMMAND_WORDS + 2),
});
export type CommandWord = z.infer<typeof CommandWordSchema>;

/**
 * The words a match's screens show for the commands whose word is not the game's own (`id`, the
 * word its texts were written with): the ones the creator renamed, and the ones whose default is
 * a shorter word than the game's texts name.
 */
export function renamedCommands(
  commands: readonly ChatCommand[],
  defaults: Readonly<Record<string, string>>,
  value: unknown,
): CommandWord[] {
  return activeCommands(commands, defaults, value).flatMap((c, i) => {
    if (chatWord(c.word) === chatWord(c.id)) return [];
    const spec = commands[i];
    const was = [...new Set([c.default, c.id, ...(spec?.words ?? [])])].filter(
      (w) => chatWord(w) !== chatWord(c.word),
    );
    return [{ id: c.id, word: c.word, was }];
  });
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A text from the game (a chip, a how-to-play line, a button, a banner) with every command word
 * the creator renamed replaced by their word: a default written in capitals (`PUMP`, `POMPĂ`) or
 * quoted (`“pump”`), as a whole word, or the whole text when it is just the word. Ordinary prose
 * (`pump the board`) keeps its words.
 */
export function renameCommandWords(text: string, words: readonly CommandWord[] | null | undefined) {
  if (!words || words.length === 0 || !text) return text;
  let out = text;
  for (const w of words) {
    const shown = shownWord(w.word);
    for (const was of w.was) {
      if (chatWord(out.trim()) === chatWord(was)) return shown;
      const upper = escapeRe(shownWord(was));
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${upper}(?![\\p{L}\\p{N}])`, 'gu'), shown);
      const quoted = new RegExp(`([“"'«„])${escapeRe(was)}([”"'»“])`, 'giu');
      out = out.replace(quoted, `$1${shown}$2`);
    }
  }
  return out;
}

type Words = Record<string, unknown>;
const renamedWords = new WeakMap<readonly CommandWord[], WeakMap<object, Map<string, Words>>>();

/**
 * A stage's own words (`{ idle: 'DIG to join', bankNow: (s) => \`BANK NOW / ${s}s\` }`) with the
 * creator's command words in them: every text, and every text a function returns, goes through
 * `renameCommandWords`. `only` limits it to some keys (leave team names alone). The same object
 * comes back for the same commands, so a stage can call it every frame.
 */
export function renameStageWords<T extends object>(
  words: T,
  commands: readonly CommandWord[] | null | undefined,
  only?: readonly (keyof T)[],
): T {
  if (!commands || commands.length === 0) return words;
  let byWords = renamedWords.get(commands);
  if (!byWords) {
    byWords = new WeakMap();
    renamedWords.set(commands, byWords);
  }
  let byKeys = byWords.get(words);
  if (!byKeys) {
    byKeys = new Map();
    byWords.set(words, byKeys);
  }
  const keys = only ? only.map(String).join(' ') : '*';
  const known = byKeys.get(keys);
  if (known) return known as T;
  const out: Words = {};
  for (const [key, value] of Object.entries(words)) {
    const mine = !only || only.includes(key as keyof T);
    out[key] = !mine
      ? value
      : typeof value === 'string'
        ? renameCommandWords(value, commands)
        : typeof value === 'function'
          ? (...args: unknown[]) => {
              const text = (value as (...a: unknown[]) => unknown)(...args);
              return typeof text === 'string' ? renameCommandWords(text, commands) : text;
            }
          : value;
  }
  byKeys.set(keys, out);
  return out as T;
}

/**
 * A game's `commands` setting: its commands, each command's default word (its `id` unless
 * `words` says otherwise), in the "Chat" group. Spread into the manifest's settings fields.
 */
export function chatCommandsField(
  commands: readonly ChatCommand[],
  defaults: Readonly<Record<string, string>> = {},
): {
  key: 'commands';
  type: 'commands';
  group: string;
  label: string;
  help: string;
  commands: ChatCommand[];
  default: Record<string, string>;
} {
  return {
    key: 'commands',
    type: 'commands',
    group: CHAT_GROUP,
    label: 'Chat commands',
    help: 'What viewers type to play. Rename any command with one short word; the game’s own words keep working too.',
    commands: [...commands],
    default: Object.fromEntries(commands.map((c) => [c.id, defaults[c.id] ?? c.id])),
  };
}

/** The group the chat commands are shown in. */
export const CHAT_GROUP = 'Chat';

/** The `commands` setting of a form, if it has one (the shape only: no import of settings.ts). */
type CommandsField = {
  type: 'commands';
  key: string;
  commands: ChatCommand[];
  default: Record<string, string>;
};
const isCommandsField = (f: { type: string }): f is CommandsField => f.type === 'commands';

/** A match's commands, from its form and its values; empty when the game has no `commands` setting. */
export function commandsOf(
  fields: readonly { type: string }[],
  values: Readonly<Record<string, unknown>>,
): ActiveCommand[] {
  const field = fields.find(isCommandsField);
  return field ? activeCommands(field.commands, field.default, values[field.key]) : [];
}

/** The commands a match's screens rename (`session.settings.commands`), from its form and values. */
export function commandWordsOf(
  fields: readonly { type: string }[],
  values: Readonly<Record<string, unknown>>,
): CommandWord[] {
  const field = fields.find(isCommandsField);
  return field ? renamedCommands(field.commands, field.default, values[field.key]) : [];
}

/**
 * A live event as the game receives it: a comment that is a command carries the command's id
 * (`commandText`); anything else is unchanged (the same object).
 */
export function withCommand<E extends { type: string; payload: Record<string, unknown> }>(
  event: E,
  commands: readonly ActiveCommand[],
): E {
  if (event.type !== 'comment' || commands.length === 0) return event;
  const text = event.payload.text;
  if (typeof text !== 'string') return event;
  const command = commandText(commands, text);
  return command === null || command === text
    ? event
    : { ...event, payload: { ...event.payload, text: command } };
}

// ---- a creator's words, checked ---------------------------------------------------------------

/** What is wrong with one word, as a code the app says in its own language. */
export type CommandWordProblem =
  | { code: 'command_empty' }
  | { code: 'command_long'; max: number }
  | { code: 'command_one_word' }
  | { code: 'command_taken'; other: string };

/**
 * One creator's word for one command: trimmed, one word of letters and digits, at most 12
 * characters, and not a word another command uses (its word now, its default, or its other words).
 */
export function commandWordProblem(
  word: string,
  id: string,
  commands: readonly ChatCommand[],
  defaults: Readonly<Record<string, string>>,
  chosen: Readonly<Record<string, string>>,
): CommandWordProblem | null {
  const w = word.trim();
  if (w.length === 0) return { code: 'command_empty' };
  if (Array.from(w).length > CHAT_COMMAND_MAX)
    return { code: 'command_long', max: CHAT_COMMAND_MAX };
  if (!ONE_WORD.test(w.normalize('NFC')) || chatWord(w).length === 0)
    return { code: 'command_one_word' };
  const mine = chatWord(w);
  for (const other of commands) {
    if (other.id === id) continue;
    const theirs = [
      chosen[other.id]?.trim() || (defaults[other.id] ?? other.id),
      defaults[other.id] ?? other.id,
      other.id,
      ...(other.words ?? []),
    ];
    if (theirs.some((t) => chatWord(t.trim()) === mine))
      return { code: 'command_taken', other: other.label };
  }
  return null;
}

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
