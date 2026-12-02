/**
 * Print the "Try it" replay as JSON (`pnpm --filter @overlays/gift-goal replay` writes it to
 * scene/replay.json and formats it). Run it after changing the rules: a test fails until then.
 */
import { recordReplay } from './record-replay.ts';

declare const console: { log(...values: unknown[]): void };

console.log(JSON.stringify(recordReplay()));
