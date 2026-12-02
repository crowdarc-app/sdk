import { type CapabilityFields, resolveCapabilities } from './manifest.ts';

/** Where a game can run (plan addendum §8.2). */
export const COMPATIBILITY_SURFACES = ['website', 'mobile', 'overlay', 'cloud'] as const;
export type CompatibilitySurface = (typeof COMPATIBILITY_SURFACES)[number];

export interface SurfaceCompatibility {
  surface: CompatibilitySurface;
  /** The full name, e.g. "Cloud render". */
  label: string;
  /** A short name for a chip, e.g. "Cloud". */
  short: string;
  supported: boolean;
  /** Why not, most basic first (e.g. "no 9:16 overlay"). Always empty when `supported`. */
  reasons: string[];
}

export interface Compatibility {
  surfaces: Record<CompatibilitySurface, SurfaceCompatibility>;
  /** One line a marketplace can show as is: `Website ✓, Mobile ✓, Overlay ✓, Cloud ✗ (no 9:16 overlay)`. */
  summary: string;
}

const NAMES: Record<CompatibilitySurface, { label: string; short: string }> = {
  website: { label: 'Website play', short: 'Website' },
  mobile: { label: 'Mobile play', short: 'Mobile' },
  overlay: { label: 'Live overlay', short: 'Overlay' },
  cloud: { label: 'Cloud render', short: 'Cloud' },
};

/**
 * What a marketplace may honestly say about a game, computed from its capabilities and never
 * written by hand (ADR-018): a surface is supported only when the game offers it (`modes`) and
 * everything it needs is declared. An unsupported surface says what is missing, most basic first;
 * when nothing is missing the game simply does not offer it.
 *
 * Expects a manifest that passed `GameManifestSchema`; an older manifest is read as
 * {@link resolveCapabilities} describes, so it is never credited with more than it declared.
 */
export function compatibility(manifest: CapabilityFields): Compatibility {
  const { display, modes, supportedInputTypes } = resolveCapabilities(manifest);
  const web = manifest.renderers.includes('web');
  const webAction = supportedInputTypes.includes('web.action');

  /** What stands in the way of each surface, in the order a developer would fix it. */
  const missing: Record<CompatibilitySurface, string[]> = {
    website: [...(web ? [] : ['no web renderer']), ...(webAction ? [] : ['no web.action input'])],
    mobile: [
      ...(display.mobileWebView ? [] : ['no mobile WebView support']),
      ...(webAction ? [] : ['no web.action input']),
    ],
    overlay: display.overlay ? [] : ['no 9:16 overlay'],
    // Without the overlay there is nothing to render, so that is the whole story.
    cloud: !display.overlay
      ? ['no 9:16 overlay']
      : display.cloudRender
        ? []
        : ['cloud render not declared'],
  };
  const offered: Record<CompatibilitySurface, boolean> = {
    website: modes.websitePlay,
    mobile: modes.mobilePlay,
    overlay: modes.liveOverlay,
    cloud: modes.cloudRender,
  };

  const surfaces = {} as Record<CompatibilitySurface, SurfaceCompatibility>;
  for (const surface of COMPATIBILITY_SURFACES) {
    const blockers = missing[surface];
    const supported = offered[surface] && blockers.length === 0;
    const reasons = supported ? [] : blockers.length > 0 ? blockers : ['not offered by the game'];
    surfaces[surface] = { surface, ...NAMES[surface], supported, reasons };
  }
  const summary = COMPATIBILITY_SURFACES.map((s) => {
    const c = surfaces[s];
    return c.supported ? `${c.short} ✓` : `${c.short} ✗ (${c.reasons.join(', ')})`;
  }).join(', ');
  return { surfaces, summary };
}
