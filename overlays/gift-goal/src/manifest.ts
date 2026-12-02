import type { GameManifest } from '@platform/event-contracts';
import { SETTINGS } from './settings.ts';

// #region manifest
/**
 * Gift Goal is a stream overlay (ADR-035): `kind: 'overlay'`, drawn on the 9:16 stream over the
 * creator's camera, played by gifts (and nothing else counts), with no website page.
 */
export const MANIFEST: GameManifest = {
  schemaVersion: 1,
  gameId: 'gift-goal',
  name: 'Gift Goal',
  kind: 'overlay',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'CrowdArc' },
  renderers: ['overlay-vertical'],
  supportedInputTypes: ['gift'],
  capabilities: ['realtime-state', 'goals'],
  requiredEvents: ['gift'],
  display: {
    supportsPortrait: true,
    supportsLandscape: false,
    overlay: true,
    mobileWebView: false,
    cloudRender: false,
  },
  render: { targetFps: 30, preferredAspectRatio: '9:16' },
  modes: { websitePlay: false, mobilePlay: false, liveOverlay: true, cloudRender: false },
  settings: SETTINGS,
  entrypoint: './src/index.ts',
  clientBundle: './client/',
  permissions: [],
};
// #endregion manifest
