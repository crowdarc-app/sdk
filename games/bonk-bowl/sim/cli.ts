/**
 * One headless match, printed as a short report:
 *
 *   pnpm --filter @games/bonk-bowl sim -- --seed 7 --viewers 120 --rate 15 --rounds 5
 */
import { runMatch } from './run-match.ts';

// The game package carries no Node types on purpose (game code must not touch Node APIs);
// this CLI only needs these two globals.
declare const process: { argv: string[] };
declare const console: { log(...values: unknown[]): void };

const args = new Map<string, string>();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const key = argv[i];
  if (key?.startsWith('--')) args.set(key.slice(2), argv[i + 1] ?? '');
}
const num = (key: string, fallback: number) => (args.has(key) ? Number(args.get(key)) : fallback);

const r = runMatch({
  seed: num('seed', 2026),
  viewers: num('viewers', 120),
  eventsPerSecond: num('rate', 15),
  rounds: num('rounds', 1),
  duplicates: num('dups', 0),
  reorderWindow: num('reorder', 0),
  config: args.get('mode') === 'teams' ? { mode: 'teams' } : {},
});

console.log(
  JSON.stringify(
    {
      rounds: r.rounds,
      events: r.events,
      accepted: r.gateway.accepted,
      refused: r.gateway.refused,
      effects: r.effects,
      peakInRing: r.peakInRing,
      emptyTicks: r.emptyTicks,
      clientInSync: JSON.stringify(r.replica) === JSON.stringify(r.finalView) && r.deltaGaps === 0,
      invalidMessages: r.invalidMessages.length,
    },
    null,
    2,
  ),
);
