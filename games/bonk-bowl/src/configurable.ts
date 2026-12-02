import type { ConfigurableGame } from '@platform/game-sdk';
import { createBonkBowl } from './game.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings } from './settings.ts';
import type { BonkBowlState } from './state.ts';

/**
 * The game as the platform builds it for each match: `create` receives every setting, already
 * checked against `MANIFEST.settings` (defaults filled in), and returns the game module.
 */
export const bonkBowl: ConfigurableGame<BonkBowlState> = {
  manifest: MANIFEST,
  create: (values) => createBonkBowl(configFromSettings(values)),
};
