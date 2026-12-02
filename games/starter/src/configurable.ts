import type { ConfigurableGame } from '@platform/game-sdk';
import { createTugOfWar } from './game.ts';
import { MANIFEST } from './manifest.ts';
import { configFromSettings } from './settings.ts';
import type { TugOfWarState } from './state.ts';

// #region configurable
/**
 * The game as the platform builds it for each match: `create` receives every setting, already
 * checked against `MANIFEST.settings` (defaults filled in), and returns the game module.
 */
export const tugOfWar: ConfigurableGame<TugOfWarState> = {
  manifest: MANIFEST,
  create: (values) => createTugOfWar(configFromSettings(values)),
};
// #endregion configurable
