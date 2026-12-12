import { describe, expect, it } from 'vitest';
import { GameManifestSchema, resolveCapabilities } from './manifest.ts';

/** The manifest example from plan §7.4: the original shape, with none of the MKT-001 fields. */
const valid = {
  schemaVersion: 1,
  gameId: 'cyberworld-global-siege',
  name: 'CyberWorld — Global Siege',
  version: '0.1.0',
  sdkVersion: '^0.1.0',
  author: { id: 'first-party', displayName: 'Platform Team' },
  renderers: ['web', 'overlay-vertical'],
  supportedInputTypes: ['comment', 'like', 'gift', 'web.action'],
  capabilities: ['realtime-state', 'teams', 'rounds', 'leaderboard'],
  configSchema: './config.schema.json',
  entrypoint: './dist/server.js',
  clientBundle: './dist/client/',
  permissions: [],
} as const;

/** The same game with every capability declared (what CyberWorld ships). */
const full = {
  ...valid,
  requiredEvents: ['comment'],
  display: {
    supportsPortrait: true,
    supportsLandscape: true,
    overlay: true,
    mobileWebView: true,
    cloudRender: true,
  },
  render: { targetFps: 30, preferredAspectRatio: '9:16' },
  modes: { websitePlay: true, mobilePlay: true, liveOverlay: true, cloudRender: true },
};

it('checks optional first-party graphics requirements and rules out CPU cloud rendering', () => {
  const hardware = {
    requirement: 'gpu-required',
    graphicsAPI: 'webgl2',
    supportedProfiles: ['ultra', 'balanced'],
    recommendedProfile: 'ultra',
  };
  const validHardware = (h: unknown) =>
    GameManifestSchema.safeParse({ ...valid, hardware: h }).success;
  expect(validHardware(hardware)).toBe(true);
  expect(validHardware({ requirement: 'universal' })).toBe(true);
  expect(validHardware({ ...hardware, requirement: 'high-end-gpu' })).toBe(true);
  expect(validHardware({ ...hardware, graphicsAPI: 'webgpu' })).toBe(false);
  expect(validHardware({ ...hardware, recommendedProfile: 'performance' })).toBe(false);
  expect(validHardware({ ...hardware, supportedProfiles: [] })).toBe(false);
  expect(validHardware({ ...hardware, supportedProfiles: ['ultra', 'ultra'] })).toBe(false);
  expect(validHardware({ ...hardware, requiredExtensions: ['arbitrary'] })).toBe(false);
  expect(GameManifestSchema.safeParse({ ...full, hardware }).success).toBe(false);
});

const display = (patch: object) => ({ ...full.display, ...patch });
const modes = (patch: object) => ({ ...full.modes, ...patch });

/** Every issue as `path: message`, for readable assertions. */
function issues(manifest: unknown): string[] {
  const r = GameManifestSchema.safeParse(manifest);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

describe('GameManifestSchema', () => {
  it('accepts the CyberWorld manifest from the plan', () => {
    expect(GameManifestSchema.safeParse(valid).success).toBe(true);
  });

  it.each(['CyberWorld', 'cyber_world', '1game', 'ab', '-game', 'game-'])(
    'rejects gameId %j',
    (gameId) => {
      expect(GameManifestSchema.safeParse({ ...valid, gameId }).success).toBe(false);
    },
  );

  it.each(['1.0', 'v1.0.0', 'latest', ''])('rejects version %j', (version) => {
    expect(GameManifestSchema.safeParse({ ...valid, version }).success).toBe(false);
  });

  it('accepts prerelease and build semver', () => {
    expect(
      GameManifestSchema.safeParse({ ...valid, version: '1.2.3-beta.1+build.5' }).success,
    ).toBe(true);
  });

  it('requires at least one renderer and one supported input type', () => {
    expect(GameManifestSchema.safeParse({ ...valid, renderers: [] }).success).toBe(false);
    expect(GameManifestSchema.safeParse({ ...valid, supportedInputTypes: [] }).success).toBe(false);
  });

  it('rejects unknown renderer targets and unknown keys', () => {
    expect(GameManifestSchema.safeParse({ ...valid, renderers: ['console'] }).success).toBe(false);
    expect(GameManifestSchema.safeParse({ ...valid, apiKey: 'secret' }).success).toBe(false);
  });
});

describe('capabilities (MKT-001): old and new shapes', () => {
  it('still accepts a manifest without any of the new fields (backwards compatible)', () => {
    const r = GameManifestSchema.safeParse(valid);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data).not.toHaveProperty('display');
      expect(r.data).not.toHaveProperty('modes');
    }
  });

  it('accepts a manifest that declares every capability', () => {
    expect(issues(full)).toEqual([]);
  });

  it('accepts each new field on its own', () => {
    expect(issues({ ...valid, requiredEvents: ['comment', 'gift'] })).toEqual([]);
    expect(issues({ ...valid, render: { targetFps: 60 } })).toEqual([]);
    expect(issues({ ...valid, render: { preferredAspectRatio: '16:9' } })).toEqual([]);
    expect(issues({ ...valid, requiredEvents: [] })).toEqual([]);
  });

  it('accepts display without modes, and modes without display', () => {
    expect(issues({ ...valid, display: full.display })).toEqual([]);
    expect(
      issues({ ...valid, modes: { ...full.modes, mobilePlay: false, cloudRender: false } }),
    ).toEqual([]);
  });

  it('accepts a landscape-only, website-only game', () => {
    expect(
      issues({
        ...valid,
        renderers: ['web'],
        display: {
          supportsPortrait: false,
          supportsLandscape: true,
          overlay: false,
          mobileWebView: false,
          cloudRender: false,
        },
        modes: { websitePlay: true, mobilePlay: false, liveOverlay: false, cloudRender: false },
        render: { preferredAspectRatio: '16:9' },
      }),
    ).toEqual([]);
  });

  it('is strict inside the new blocks: no unknown keys, no missing flags', () => {
    expect(issues({ ...full, display: display({ tablet: true }) })).not.toEqual([]);
    expect(issues({ ...full, modes: modes({ console: true }) })).not.toEqual([]);
    expect(issues({ ...full, render: { targetFps: 30, codec: 'h264' } })).not.toEqual([]);
    const { cloudRender: _omitted, ...incomplete } = full.display;
    expect(issues({ ...full, display: incomplete })).toEqual([
      'display.cloudRender: Invalid input: expected boolean, received undefined',
    ]);
  });

  it.each([
    ['display', 'yes'],
    ['modes', []],
    ['requiredEvents', 'comment'],
    ['render', 30],
  ])('rejects a %s of the wrong type', (key, value) => {
    expect(issues({ ...valid, [key]: value })).not.toEqual([]);
  });

  it.each([[0], [-30], [61], [29.5], ['30']])('rejects targetFps %j', (targetFps) => {
    expect(issues({ ...valid, render: { targetFps } })).not.toEqual([]);
  });

  it('rejects an unknown aspect ratio', () => {
    expect(issues({ ...valid, render: { preferredAspectRatio: '21:9' } })).not.toEqual([]);
  });
});

describe('combinations that make no sense', () => {
  // Each case changes one thing in `full` (or `valid`) and names the field and the advice.
  const bad: [string, object, string, RegExp][] = [
    [
      'a required event the game does not accept',
      { ...valid, requiredEvents: ['follow'] },
      'requiredEvents.0',
      /requiredEvents lists "follow" but supportedInputTypes does not/,
    ],
    [
      'a required event listed twice',
      { ...valid, requiredEvents: ['comment', 'comment'] },
      'requiredEvents.1',
      /"comment" is listed twice/,
    ],
    [
      'an unknown required event',
      { ...valid, requiredEvents: ['dance'] },
      'requiredEvents.0',
      /Invalid option/,
    ],
    [
      'no orientation at all',
      {
        ...full,
        display: display({ supportsPortrait: false, supportsLandscape: false, overlay: false }),
        renderers: ['web'],
        modes: modes({ liveOverlay: false, cloudRender: false }),
      },
      'display',
      /must support portrait or landscape/,
    ],
    [
      'an overlay without portrait',
      { ...full, display: display({ supportsPortrait: false }), render: { targetFps: 30 } },
      'display.overlay',
      /overlay is 9:16, so display.supportsPortrait must be true/,
    ],
    [
      'overlay declared but no overlay renderer',
      { ...full, renderers: ['web'] },
      'display.overlay',
      /display.overlay is true but renderers has no "overlay-vertical"/,
    ],
    [
      'an overlay renderer but display.overlay false',
      { ...full, display: display({ overlay: false, cloudRender: false }) },
      'display.overlay',
      /renderers has "overlay-vertical" but display.overlay is false/,
    ],
    [
      'a mobile WebView without a web renderer',
      {
        ...full,
        renderers: ['overlay-vertical'],
        display: display({ supportsLandscape: false }),
      },
      'display.mobileWebView',
      /renderers has no "web"/,
    ],
    [
      'cloud render without overlay support',
      {
        ...valid,
        renderers: ['web'],
        display: {
          supportsPortrait: true,
          supportsLandscape: true,
          overlay: false,
          mobileWebView: true,
          cloudRender: true,
        },
      },
      'display.cloudRender',
      /cloud render needs the 9:16 overlay \(display.overlay\)/,
    ],
    [
      'every mode switched off',
      {
        ...full,
        modes: { websitePlay: false, mobilePlay: false, liveOverlay: false, cloudRender: false },
      },
      'modes',
      /at least one mode must be on/,
    ],
    [
      'website play without a web renderer',
      {
        ...valid,
        renderers: ['overlay-vertical'],
        modes: { websitePlay: true, mobilePlay: false, liveOverlay: true, cloudRender: false },
      },
      'modes.websitePlay',
      /websitePlay needs "web" in renderers/,
    ],
    [
      'website play without the web.action input',
      {
        ...full,
        supportedInputTypes: ['comment', 'gift'],
        modes: modes({ mobilePlay: false }),
        display: display({ mobileWebView: false }),
      },
      'modes.websitePlay',
      /websitePlay needs "web.action"/,
    ],
    [
      'mobile play without mobileWebView',
      { ...full, display: display({ mobileWebView: false }) },
      'modes.mobilePlay',
      /mobilePlay needs display.mobileWebView/,
    ],
    [
      'mobile play without display declared (the default has no WebView)',
      {
        ...valid,
        modes: { websitePlay: true, mobilePlay: true, liveOverlay: true, cloudRender: false },
      },
      'modes.mobilePlay',
      /mobilePlay needs display.mobileWebView/,
    ],
    [
      'mobile play without the web.action input',
      {
        ...full,
        supportedInputTypes: ['comment', 'gift'],
        modes: modes({ websitePlay: false }),
      },
      'modes.mobilePlay',
      /mobilePlay needs "web.action"/,
    ],
    [
      'live overlay without the overlay',
      {
        ...valid,
        renderers: ['web'],
        modes: { websitePlay: true, mobilePlay: false, liveOverlay: true, cloudRender: false },
      },
      'modes.liveOverlay',
      /liveOverlay needs the 9:16 overlay/,
    ],
    [
      'cloud render mode without display.cloudRender',
      { ...full, display: display({ cloudRender: false }) },
      'modes.cloudRender',
      /cloudRender needs display.cloudRender \(which in turn needs the 9:16 overlay/,
    ],
    [
      'cloud render mode on a manifest with no display (the default is not cloud-ready)',
      {
        ...valid,
        modes: { websitePlay: true, mobilePlay: false, liveOverlay: true, cloudRender: true },
      },
      'modes.cloudRender',
      /cloudRender needs display.cloudRender/,
    ],
    [
      'a portrait ratio without portrait',
      {
        ...valid,
        renderers: ['web'],
        display: {
          supportsPortrait: false,
          supportsLandscape: true,
          overlay: false,
          mobileWebView: false,
          cloudRender: false,
        },
        render: { preferredAspectRatio: '9:16' },
      },
      'render.preferredAspectRatio',
      /9:16 is a portrait ratio but the game does not support portrait/,
    ],
    [
      '4:5 without portrait (default display of a web-only game)',
      { ...valid, renderers: ['web'], render: { preferredAspectRatio: '4:5' } },
      'render.preferredAspectRatio',
      /4:5 is a portrait ratio/,
    ],
    [
      'a landscape ratio without landscape',
      {
        ...valid,
        renderers: ['overlay-vertical'],
        render: { preferredAspectRatio: '16:9' },
      },
      'render.preferredAspectRatio',
      /16:9 is a landscape ratio but the game does not support landscape/,
    ],
  ];

  it.each(bad)('rejects %s', (_name, manifest, path, message) => {
    const found = issues(manifest);
    expect(found.some((line) => line.startsWith(`${path}: `) && message.test(line))).toBe(true);
  });

  it('reports every problem, not only the first', () => {
    const found = issues({
      ...full,
      requiredEvents: ['follow'],
      display: display({ mobileWebView: false, cloudRender: false }),
    });
    // `follow` is not among the inputs `full` accepts (comment, like, gift, web.action).
    expect(found.some((l) => l.startsWith('requiredEvents.0'))).toBe(true);
    expect(found.some((l) => l.startsWith('modes.mobilePlay'))).toBe(true);
    expect(found.some((l) => l.startsWith('modes.cloudRender'))).toBe(true);
  });

  it('does not run the combination checks on a manifest that is malformed anyway', () => {
    const found = issues({ ...full, renderers: 'web', modes: 3 });
    expect(found.some((l) => l.startsWith('renderers:'))).toBe(true);
    expect(found.some((l) => l.startsWith('modes:'))).toBe(true);
  });
});

describe('resolveCapabilities', () => {
  it('reads an old manifest from what it declared, and credits it with nothing more', () => {
    expect(resolveCapabilities(GameManifestSchema.parse(valid))).toEqual({
      display: {
        supportsPortrait: true,
        supportsLandscape: true,
        overlay: true,
        mobileWebView: false,
        cloudRender: false,
      },
      modes: { websitePlay: true, mobilePlay: false, liveOverlay: true, cloudRender: false },
      requiredEvents: [],
      supportedInputTypes: ['comment', 'like', 'gift', 'web.action'],
      render: { targetFps: 30, preferredAspectRatio: '9:16' },
    });
  });

  it('a web-only old manifest is landscape, 16:9, no overlay', () => {
    const r = resolveCapabilities(GameManifestSchema.parse({ ...valid, renderers: ['web'] }));
    expect(r.display).toMatchObject({
      supportsPortrait: false,
      supportsLandscape: true,
      overlay: false,
    });
    expect(r.modes).toEqual({
      websitePlay: true,
      mobilePlay: false,
      liveOverlay: false,
      cloudRender: false,
    });
    expect(r.render.preferredAspectRatio).toBe('16:9');
  });

  it('an old manifest without a web.action input has no website play', () => {
    const r = resolveCapabilities(
      GameManifestSchema.parse({ ...valid, supportedInputTypes: ['comment'] }),
    );
    expect(r.modes.websitePlay).toBe(false);
  });

  it('derives modes from a declared display when modes is absent', () => {
    const r = resolveCapabilities(GameManifestSchema.parse({ ...valid, display: full.display }));
    expect(r.modes).toEqual({
      websitePlay: true,
      mobilePlay: true,
      liveOverlay: true,
      cloudRender: true,
    });
  });

  it('keeps what was declared and fills only the gaps', () => {
    const r = resolveCapabilities(
      GameManifestSchema.parse({ ...full, render: { targetFps: 24 }, requiredEvents: ['gift'] }),
    );
    expect(r.render).toEqual({ targetFps: 24, preferredAspectRatio: '9:16' });
    expect(r.requiredEvents).toEqual(['gift']);
    expect(r.display).toEqual(full.display);
  });

  it('returns copies: changing the result never changes the manifest', () => {
    const manifest = GameManifestSchema.parse(full);
    resolveCapabilities(manifest).requiredEvents.push('gift');
    resolveCapabilities(manifest).supportedInputTypes.length = 0;
    expect(manifest.requiredEvents).toEqual(['comment']);
    expect(manifest.supportedInputTypes).toHaveLength(4);
  });
});

describe('program kind (ADR-035)', () => {
  const overlay = {
    ...valid,
    gameId: 'gift-goal',
    name: 'Gift Goal',
    kind: 'overlay',
    renderers: ['overlay-vertical'],
    supportedInputTypes: ['gift', 'like', 'follow'],
    capabilities: ['realtime-state'],
  };

  it('is a game unless the manifest says overlay', async () => {
    const { programKind } = await import('./manifest.ts');
    expect(programKind(GameManifestSchema.parse(valid))).toBe('game');
    expect(programKind(GameManifestSchema.parse({ ...valid, kind: 'game' }))).toBe('game');
    expect(programKind(GameManifestSchema.parse(overlay))).toBe('overlay');
  });

  it('refuses an unknown kind', () => {
    expect(issues({ ...valid, kind: 'widget' })).not.toEqual([]);
  });

  it('accepts an overlay drawn on the stream only', () => {
    expect(issues(overlay)).toEqual([]);
  });

  it('refuses an overlay with teams, rounds, website play or no stream overlay', () => {
    expect(issues({ ...overlay, capabilities: ['realtime-state', 'teams', 'rounds'] })).toEqual([
      'capabilities.1: an overlay has no teams: remove the "teams" tag',
      'capabilities.2: an overlay has no rounds: remove the "rounds" tag',
    ]);
    expect(
      issues({
        ...overlay,
        renderers: ['web', 'overlay-vertical'],
        supportedInputTypes: ['gift', 'web.action'],
      }),
    ).toContain(
      'modes: an overlay has nothing to play on a website or in the app: set websitePlay and mobilePlay to false',
    );
    expect(issues({ ...overlay, renderers: ['web'] })).toContain(
      'display.overlay: an overlay is drawn on the 9:16 stream: add "overlay-vertical" to renderers and set display.overlay',
    );
  });

  it('leaves games with teams and rounds alone', () => {
    expect(issues({ ...valid, kind: 'game' })).toEqual([]);
  });
});
