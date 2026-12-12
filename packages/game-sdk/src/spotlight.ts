/**
 * A bounded display of an ordered audience, independent of admission and scoring.
 * Give the newest mover the first spot and page through the rest on engine time.
 * Call with unique players in oldest-to-newest activity order. An unchanged crowd
 * gets a full turn in ceil((size - 1) / (slots - 1)) pages.
 */
export function spotlightPlayers<T>(players: readonly T[], slots: number, page: number): T[] {
  if (!Number.isSafeInteger(slots) || slots < 2 || !Number.isSafeInteger(page) || page < 0)
    throw new RangeError('Expected at least two spots and a non-negative page');
  if (players.length <= slots) return [...players].reverse();
  const others = players.length - 1;
  const visible = [players[others]!];
  const start = (page % others) * (slots - 1);
  for (let i = 0; i < slots - 1; i++) visible.push(players[others - 1 - ((start + i) % others)]!);
  return visible;
}
