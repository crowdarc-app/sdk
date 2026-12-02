import DEFAULT_ENTRIES from './data/blocked-names.json' with { type: 'json' };

/**
 * Display-name word filter (plan §12.1: names shown on a public stream, possibly to minors).
 *
 * A blocked name is never refused: it is replaced by a neutral `player-xxxx`, so the person can
 * still play. Matching works on a normalised form of the name, so the usual disguises still match:
 *
 * - case and accents (`ŠHÏT` → `shit`), full-width letters, a few Cyrillic/Greek look-alikes;
 * - common leetspeak: 0→o, 1→i or l (both readings are tried), 3→e, 4→a, 5→s, 7→t, @→a, $→s, !→i;
 * - repeated letters (`fuuuck` → `fuck`) and anything that is not a letter (`f.u_c k` → `fuck`).
 *
 * Blocklist entries come in two kinds, written the same way in the shipped data file and in a
 * larger list loaded from configuration (one entry per line, `#` starts a comment):
 *
 * - `*word*` matches anywhere in the name, even inside another word. For words that are rarely
 *   innocent; the price is the odd false positive (`Shiitake` contains `shit` once repeated letters
 *   are folded) that we accept.
 * - `word` matches a whole word only: a token of the name between separators, spaces or camelCase
 *   humps, with leading and trailing digits ignored (`kys_123`, `Admin99`, `xAdminRed`), or the
 *   whole name with separators removed (`s e x`). For short words that hide inside innocent ones
 *   (`Essex`, `badminton`, `Dickens`, `cocktail`, `grape`).
 */
export interface BlocklistEntry {
  /** The entry in normalised form (what names are compared with). */
  key: string;
  mode: 'contains' | 'word';
}

/** Cyrillic and Greek letters that look like Latin ones, folded to them before matching. */
const LOOKALIKE: Record<string, string> = {
  а: 'a',
  в: 'b',
  е: 'e',
  ё: 'e',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  і: 'i',
  ї: 'i',
  ј: 'j',
  ѕ: 's',
  α: 'a',
  β: 'b',
  ε: 'e',
  η: 'n',
  ι: 'i',
  κ: 'k',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  χ: 'x',
};

const LEET: Record<string, string> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '!': 'i',
};
/** Characters with two plausible readings; every reading is tried. */
const AMBIGUOUS = /[1|]/g;
const READINGS = ['i', 'l'] as const;

/** Lower case, no accents, look-alikes folded, camelCase humps turned into spaces. */
function fold(raw: string): string {
  return raw
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/./gu, (c) => LOOKALIKE[c] ?? c);
}

/** Leetspeak decoded with one reading of the ambiguous characters, letters only, runs collapsed. */
function squash(folded: string, reading: string): string {
  return folded
    .replace(AMBIGUOUS, reading)
    .replace(/[0-9@$!]/g, (c) => LEET[c] ?? c)
    .replace(/[^a-z]/g, '')
    .replace(/(.)\1+/g, '$1');
}

/** What a name is compared with: its squashed readings, and those of each of its words. */
export function nameForms(raw: string): { whole: string[]; words: string[] } {
  const folded = fold(raw);
  const whole = new Set<string>();
  const words = new Set<string>();
  for (const r of READINGS) whole.add(squash(folded, r));
  for (const token of folded.split(/[^\p{L}\p{N}@$!|]+/u)) {
    if (!token) continue;
    const bare = token.replace(/^\d+|\d+$/g, '');
    for (const r of READINGS) {
      words.add(squash(token, r));
      if (bare && bare !== token) words.add(squash(bare, r));
    }
  }
  whole.delete('');
  words.delete('');
  return { whole: [...whole], words: [...words] };
}

/** One entry as written in a blocklist (`*word*` or `word`), or `null` if it is empty. */
export function parseEntry(raw: string): BlocklistEntry | null {
  const text = raw.trim();
  const contains = text.length > 2 && text.startsWith('*') && text.endsWith('*');
  const key = squash(fold(contains ? text.slice(1, -1) : text), 'i');
  if (key.length < 2) return null; // one letter would match almost every name
  return { key, mode: contains ? 'contains' : 'word' };
}

/** Entries from a text file: one per line, blank lines and `#` comments ignored. */
export function parseBlocklist(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line.length > 0);
}

/** The short list shipped in `data/blocked-names.json`. */
export const DEFAULT_BLOCKLIST: readonly string[] = DEFAULT_ENTRIES;

/** The neutral name a blocked or empty name becomes: `player-` and the last 4 characters of a seed. */
export function neutralName(seed: string): string {
  return `player-${seed.slice(-4)}`;
}

export class NameFilter {
  private readonly contains: string[] = [];
  private readonly words = new Set<string>();

  constructor(entries: readonly string[] = DEFAULT_BLOCKLIST) {
    for (const raw of entries) {
      const e = parseEntry(raw);
      if (!e) continue;
      if (e.mode === 'contains') {
        if (!this.contains.includes(e.key)) this.contains.push(e.key);
      } else this.words.add(e.key);
    }
  }

  /** Number of distinct entries. */
  get size(): number {
    return this.contains.length + this.words.size;
  }

  /** The normalised entry that blocks this name, or `null` when the name is fine. */
  match(name: string): string | null {
    const { whole, words } = nameForms(name);
    for (const form of whole) {
      for (const key of this.contains) if (form.includes(key)) return key;
      if (this.words.has(form)) return form;
    }
    for (const form of words) if (this.words.has(form)) return form;
    return null;
  }

  isBlocked(name: string): boolean {
    return this.match(name) !== null;
  }

  /** The name itself, or a neutral `player-xxxx` (from `seed`, usually the actor id) if blocked. */
  apply(name: string, seed: string): string {
    return this.isBlocked(name) ? neutralName(seed) : name;
  }
}
