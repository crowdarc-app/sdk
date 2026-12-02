// #region capabilities
import { MANIFEST } from '@games/starter';
import {
  compatibility,
  GameManifestSchema,
  manifestProblems,
  resolveCapabilities,
} from '@platform/event-contracts';

const where = compatibility(MANIFEST).summary;
// 'Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (cloud render not declared)'

const resolved = resolveCapabilities(MANIFEST);
// resolved.render: { targetFps: 30, preferredAspectRatio: '9:16' }

// A contradiction is refused, with what to change. Here: cloud render without the overlay.
const contradiction = {
  ...MANIFEST,
  renderers: ['web' as const],
  display: {
    supportsPortrait: true,
    supportsLandscape: true,
    overlay: false,
    mobileWebView: true,
    cloudRender: true,
  },
};
const problems = manifestProblems(contradiction).map((p) => p.message);
// ['cloud render needs the 9:16 overlay (display.overlay): the render worker draws the overlay',
//  'liveOverlay needs the 9:16 overlay: add "overlay-vertical" to renderers and set display.overlay']
const valid = GameManifestSchema.safeParse(contradiction).success; // false
// #endregion capabilities

export const capabilitiesExample = { where, resolved, problems, valid };
