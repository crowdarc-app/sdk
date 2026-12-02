import type { SettingValues } from '@platform/event-contracts';
import type { AudienceScript } from '@platform/simulator';
import REPLAY from '../scene/replay.json' with { type: 'json' };
import SCENE from '../scene/scene.json' with { type: 'json' };
import { giftGoalScript } from '../sim/script.ts';
import { giftGoal } from './configurable.ts';
import { MANIFEST } from './manifest.ts';

/**
 * Gift Goal as the server hosts it (ADR-020, ADR-035). An overlay needs less than a game: no
 * rounds, no website actions, no player info; the platform adds the top gifters and the summary
 * (gifts, likes, follows, top gifters). Registered in `apps/api/src/games/registry.ts`; drawn by its
 * arcade module (`arcade/`) over the creator's camera, and by its overlay scene where WebGL is not
 * available.
 */
export const giftGoalHosted = {
  manifest: MANIFEST,
  version: MANIFEST.version,
  renderer: 'arcade',
  playable: true,
  scene: SCENE as unknown,
  replay: REPLAY as unknown,
  create: (values: Readonly<SettingValues>) => giftGoal.create(values),
  /** An overlay has no rounds: the whole LIVE. */
  roundMs: () => 0,
  script: (_view: () => Readonly<Record<string, unknown>>): AudienceScript => giftGoalScript(),
} as const;
