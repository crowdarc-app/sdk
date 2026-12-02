/**
 * Print the "Try it" replay as JSON (`pnpm --filter @games/bonk-bowl replay` writes it to
 * scene/replay.json and formats it). Run it after changing the rules: a test fails until then.
 */
import { recordReplay } from './record-replay.ts';

// The game package carries no Node types on purpose (game code must not touch Node APIs).
declare const console: { log(...values: unknown[]): void };

console.log(JSON.stringify(recordReplay()));
