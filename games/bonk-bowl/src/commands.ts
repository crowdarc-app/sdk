import type { TeamId } from '@platform/event-contracts';

/**
 * A chat command. Joining and bonking are one move: a viewer who is not in the ring drops in, a
 * viewer who is in it makes their fighter dash at the nearest rival. `team` is the side named
 * (team mode only; ignored when everyone fights for themselves).
 */
export type Command = { kind: 'bonk'; team: TeamId | null };

const TEAMS: Record<string, TeamId> = { RED: 'red', BLUE: 'blue' };
const WORDS = new Set(['JOIN', 'BONK']);

/** Upper case, accents and punctuation removed, split into words: `Bonk!!` -> `['BONK']`. */
export function words(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/**
 * Read a chat message as a command, or `null`. Strict on purpose: ordinary chat ("gg", "who is
 * winning?") must never count as a move.
 *
 * - `JOIN`, `BONK`, `bonk!`, `bonk bonk bonk` (one move, however often repeated), or the creator's
 *   own join word (`extra`);
 * - `RED`, `blue`, `join red`, `team blue`: the same move, on that side in team mode.
 */
export function parseCommand(text: unknown, extra: string | null = null): Command | null {
  if (typeof text !== 'string' || text.length > 100) return null;
  const w = words(text);
  if (w.length === 0 || w.length > 3) return null;
  const [first = '', second = ''] = w;
  const team = TEAMS[w.length === 1 ? first : second];
  if (team && (w.length === 1 || (w.length === 2 && (first === 'JOIN' || first === 'TEAM'))))
    return { kind: 'bonk', team };
  const known = (word: string) => WORDS.has(word) || word === extra;
  return w.every(known) ? { kind: 'bonk', team: null } : null;
}
