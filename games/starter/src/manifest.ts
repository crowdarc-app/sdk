import type { GameManifest } from '@platform/event-contracts';
import { SETTINGS } from './settings.ts';

// #region manifest
/**
 * What the game is and what it can do (ADR-018). The platform validates this once, in
 * `defineGame`, and computes from it where the game can run: website, mobile, overlay, cloud.
 */
export const MANIFEST: GameManifest = {
  schemaVersion: 1,
  gameId: 'tug-of-war',
  name: 'Tug of War',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'CrowdArc' },
  // Declare only what your renderer really supports (there is no renderer SDK yet, see
  // docs/sdk/proposals.md): a landscape website page and the 9:16 overlay.
  renderers: ['web', 'overlay-vertical'],
  supportedInputTypes: ['comment', 'gift', 'web.action'],
  capabilities: ['realtime-state', 'teams', 'rounds'],
  // A LIVE is played by typing in chat. Gifts and the website only add to it.
  requiredEvents: ['comment'],
  display: {
    supportsPortrait: true,
    supportsLandscape: true,
    overlay: true,
    mobileWebView: true,
    // Not tested with the render worker, so not claimed.
    cloudRender: false,
  },
  render: { targetFps: 30, preferredAspectRatio: '9:16' },
  modes: { websitePlay: true, mobilePlay: true, liveOverlay: true, cloudRender: false },
  // What a creator can change (src/settings.ts). Checked by `defineGame` like the rest.
  settings: SETTINGS,
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};
// #endregion manifest
