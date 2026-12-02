import { describe, expect, it } from 'vitest';
import { COMPATIBILITY_SURFACES, compatibility } from './compatibility.ts';
import { type GameManifest, GameManifestSchema, resolveCapabilities } from './manifest.ts';

/** An old manifest: none of the MKT-001 fields. */
const legacy = {
  schemaVersion: 1,
  gameId: 'legacy-game',
  name: 'Legacy',
  version: '1.0.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'Platform Team' },
  renderers: ['web', 'overlay-vertical'],
  supportedInputTypes: ['comment', 'web.action'],
  capabilities: [],
  entrypoint: './dist/server.js',
  clientBundle: './dist/client/',
  permissions: [],
} as const;

const display = {
  supportsPortrait: true,
  supportsLandscape: true,
  overlay: true,
  mobileWebView: true,
  cloudRender: true,
};
const allModes = { websitePlay: true, mobilePlay: true, liveOverlay: true, cloudRender: true };

const parse = (m: object): GameManifest => GameManifestSchema.parse(m);
const ticks = (c: ReturnType<typeof compatibility>) =>
  COMPATIBILITY_SURFACES.map((s) => c.surfaces[s].supported);

describe('compatibility()', () => {
  it('says yes everywhere for a game that declares everything', () => {
    const c = compatibility(parse({ ...legacy, display, modes: allModes }));
    expect(c.summary).toBe('Website ✓, Mobile ✓, Overlay ✓, Cloud ✓');
    expect(ticks(c)).toEqual([true, true, true, true]);
    for (const s of COMPATIBILITY_SURFACES) expect(c.surfaces[s].reasons).toEqual([]);
  });

  it('names the surface and its full label', () => {
    const { surfaces } = compatibility(parse({ ...legacy, display, modes: allModes }));
    expect(surfaces.website).toMatchObject({ label: 'Website play', short: 'Website' });
    expect(surfaces.mobile).toMatchObject({ label: 'Mobile play', short: 'Mobile' });
    expect(surfaces.overlay).toMatchObject({ label: 'Live overlay', short: 'Overlay' });
    expect(surfaces.cloud).toMatchObject({ label: 'Cloud render', short: 'Cloud' });
  });

  it('explains a missing overlay: "Mobile ✓, Cloud ✗ (no 9:16 overlay)"', () => {
    const c = compatibility(
      parse({
        ...legacy,
        renderers: ['web'],
        display: {
          supportsPortrait: true,
          supportsLandscape: true,
          overlay: false,
          mobileWebView: true,
          cloudRender: false,
        },
        modes: { websitePlay: true, mobilePlay: true, liveOverlay: false, cloudRender: false },
      }),
    );
    expect(c.summary).toBe(
      'Website ✓, Mobile ✓, Overlay ✗ (no 9:16 overlay), Cloud ✗ (no 9:16 overlay)',
    );
    expect(c.surfaces.cloud.reasons).toEqual(['no 9:16 overlay']);
    expect(c.surfaces.mobile.supported).toBe(true);
  });

  it('says what is missing for cloud render when the overlay exists', () => {
    const c = compatibility(
      parse({
        ...legacy,
        display: { ...display, cloudRender: false },
        modes: { ...allModes, cloudRender: false },
      }),
    );
    expect(c.surfaces.cloud).toMatchObject({
      supported: false,
      reasons: ['cloud render not declared'],
    });
    expect(c.summary).toContain('Cloud ✗ (cloud render not declared)');
  });

  it('says "not offered" when the capability is there but the game does not offer the mode', () => {
    const c = compatibility(
      parse({ ...legacy, display, modes: { ...allModes, cloudRender: false } }),
    );
    expect(c.surfaces.cloud).toMatchObject({
      supported: false,
      reasons: ['not offered by the game'],
    });
  });

  it('explains mobile and website separately', () => {
    const c = compatibility(
      parse({
        ...legacy,
        supportedInputTypes: ['comment'],
        modes: { ...allModes, websitePlay: false, mobilePlay: false, cloudRender: false },
        display: { ...display, cloudRender: false },
      }),
    );
    expect(c.surfaces.website.reasons).toEqual(['no web.action input']);
    expect(c.surfaces.mobile.reasons).toEqual(['no web.action input']);

    const noWebView = compatibility(parse(legacy));
    expect(noWebView.surfaces.mobile.reasons).toEqual(['no mobile WebView support']);
  });

  it('reads an old manifest from what it declared: website and overlay yes, mobile and cloud no', () => {
    const c = compatibility(parse(legacy));
    expect(c.summary).toBe(
      'Website ✓, Mobile ✗ (no mobile WebView support), Overlay ✓, Cloud ✗ (cloud render not declared)',
    );
  });

  it('a web-only old manifest has no overlay and no cloud', () => {
    const c = compatibility(parse({ ...legacy, renderers: ['web'] }));
    expect(ticks(c)).toEqual([true, false, false, false]);
    expect(c.surfaces.cloud.reasons).toEqual(['no 9:16 overlay']);
  });

  it('is pure: the same manifest gives the same answer and is left untouched', () => {
    const manifest = parse({ ...legacy, display, modes: allModes });
    const before = JSON.parse(JSON.stringify(manifest));
    expect(compatibility(manifest)).toEqual(compatibility(manifest));
    expect(manifest).toEqual(before);
  });

  it('is plain JSON, ready to send over the API', () => {
    const c = compatibility(parse({ ...legacy, display, modes: allModes }));
    expect(JSON.parse(JSON.stringify(c))).toEqual(c);
  });

  /**
   * The labels must never disagree with the validated manifest: for every combination the schema
   * accepts, a surface is supported exactly when its mode is on, and always with no reason then.
   */
  it('agrees with the manifest for every valid combination of capabilities', () => {
    const rendererSets = [['web'], ['overlay-vertical'], ['web', 'overlay-vertical']];
    const inputSets = [['comment'], ['comment', 'web.action']];
    let valid = 0;
    for (const renderers of rendererSets)
      for (const supportedInputTypes of inputSets)
        for (let d = 0; d < 32; d++)
          for (let m = 0; m < 16; m++) {
            const flag = (mask: number, i: number) => ((mask >> i) & 1) === 1;
            const manifest = {
              ...legacy,
              renderers,
              supportedInputTypes,
              display: {
                supportsPortrait: flag(d, 0),
                supportsLandscape: flag(d, 1),
                overlay: flag(d, 2),
                mobileWebView: flag(d, 3),
                cloudRender: flag(d, 4),
              },
              modes: {
                websitePlay: flag(m, 0),
                mobilePlay: flag(m, 1),
                liveOverlay: flag(m, 2),
                cloudRender: flag(m, 3),
              },
            };
            const parsed = GameManifestSchema.safeParse(manifest);
            if (!parsed.success) continue;
            valid += 1;
            const { modes } = resolveCapabilities(parsed.data);
            const c = compatibility(parsed.data);
            expect(c.surfaces.website.supported).toBe(modes.websitePlay);
            expect(c.surfaces.mobile.supported).toBe(modes.mobilePlay);
            expect(c.surfaces.overlay.supported).toBe(modes.liveOverlay);
            expect(c.surfaces.cloud.supported).toBe(modes.cloudRender);
            for (const s of COMPATIBILITY_SURFACES) {
              const { supported, reasons } = c.surfaces[s];
              expect(reasons.length === 0).toBe(supported);
            }
          }
    // Guard against the loops silently testing nothing.
    expect(valid).toBeGreaterThan(100);
  });
});
