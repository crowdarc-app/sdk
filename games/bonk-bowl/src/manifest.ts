import type { GameManifest } from '@platform/event-contracts';
import { SETTINGS } from './settings.ts';

/**
 * What the game is and what it can do (ADR-018). The platform validates this once, in
 * `defineGame`, and computes from it where the game can run: website, mobile, overlay, cloud.
 */
export const MANIFEST: GameManifest = {
  schemaVersion: 1,
  gameId: 'bonk-bowl',
  name: 'Bonk Bowl',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'CrowdArc' },
  renderers: ['web', 'overlay-vertical'],
  supportedInputTypes: ['comment', 'like', 'gift', 'web.action'],
  capabilities: ['realtime-state', 'teams', 'rounds'],
  // A LIVE is played by typing in chat. Likes, gifts and the website only add to it.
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
  settings: SETTINGS,
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};
