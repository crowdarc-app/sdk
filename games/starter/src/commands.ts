import type { TeamId } from '@platform/event-contracts';

// #region commands
export type Command = { kind: 'join'; team: TeamId } | { kind: 'pull' };

const TEAMS: Record<string, TeamId> = { RED: 'red', BLUE: 'blue' };
const PULL_WORDS = new Set(['PULL', 'HEAVE', 'TUG']);

/** Upper case, accents and punctuation removed, split into words: `Pull!!` -> `['PULL']`. */
function words(text: string): string[] {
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
 * - `RED`, `blue`, `join red`, `team blue`: join a team for this round.
 * - `pull`, `PULL!`, `heave`, `pull pull pull`: one pull (repeating the word does not pull twice).
 */
export function parseCommand(text: unknown): Command | null {
  if (typeof text !== 'string' || text.length > 100) return null;
  const w = words(text);
  if (w.length === 0 || w.length > 3) return null;
  const [first = '', second = ''] = w;
  const team = TEAMS[w.length === 1 ? first : second];
  if (team && (w.length === 1 || (w.length === 2 && (first === 'JOIN' || first === 'TEAM')))) {
    return { kind: 'join', team };
  }
  return w.every((word) => PULL_WORDS.has(word)) ? { kind: 'pull' } : null;
}
// #endregion commands
