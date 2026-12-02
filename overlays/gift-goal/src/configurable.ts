import { type ConfigurableGame, defineGame } from '@platform/game-sdk';
import { MANIFEST } from './manifest.ts';
import { createGiftGoal, type GiftGoalState } from './overlay.ts';
import { configFromSettings } from './settings.ts';

// #region configurable
/**
 * Gift Goal as the platform builds it for each match (SDK P12): `create` receives the overlay's own
 * settings, checked, defaults filled in (never the platform's look settings).
 */
export const giftGoal: ConfigurableGame<GiftGoalState> = {
  manifest: MANIFEST,
  create: (values) => defineGame(createGiftGoal(configFromSettings(values))),
};
// #endregion configurable
