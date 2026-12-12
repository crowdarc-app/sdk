import { z } from 'zod';
import { type LiveEventType, LiveEventTypeSchema, SchemaVersionSchema } from './common.ts';
import { SettingsSpecSchema } from './settings.ts';

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export const RendererTargetSchema = z.enum(['web', 'overlay-vertical']);
export type RendererTarget = z.infer<typeof RendererTargetSchema>;

/** Aspect ratios a game can ask to be shown in (width:height). */
export const AspectRatioSchema = z.enum(['9:16', '16:9', '1:1', '4:5']);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

/**
 * What the game's presentation can do (plan addendum §8.1): capabilities, never device names.
 * Every flag is explicit: a manifest states what it can do instead of leaving it to be guessed.
 */
export const DisplayCapabilitiesSchema = z.strictObject({
  supportsPortrait: z.boolean(),
  supportsLandscape: z.boolean(),
  /** Has the 9:16 vertical overlay (the `overlay-vertical` renderer). */
  overlay: z.boolean(),
  /** The web renderer runs inside a mobile app's WebView. */
  mobileWebView: z.boolean(),
  /** The 9:16 overlay can be drawn by a headless render worker and streamed (needs `overlay`). */
  cloudRender: z.boolean(),
});
export type DisplayCapabilities = z.infer<typeof DisplayCapabilitiesSchema>;

export const RenderPreferencesSchema = z.strictObject({
  /** Frames per second the game is designed for. Default 30. */
  targetFps: z.number().int().min(1).max(60).optional(),
  /** Default: 9:16 when the game supports portrait, otherwise 16:9. */
  preferredAspectRatio: AspectRatioSchema.optional(),
});
export type RenderPreferences = z.infer<typeof RenderPreferencesSchema>;

/**
 * The ways the game offers itself (plan addendum §8.2). Each needs the display capability behind
 * it; `compatibility()` turns the two into the labels a marketplace shows.
 */
export const PlayModesSchema = z.strictObject({
  /** A participant plays directly in a browser. */
  websitePlay: z.boolean(),
  /** A participant plays inside the mobile app. */
  mobilePlay: z.boolean(),
  /** A viewer-optimised vertical overlay for a LIVE. */
  liveOverlay: z.boolean(),
  /** A render worker draws the overlay for a streamer without a PC. */
  cloudRender: z.boolean(),
});
export type PlayModes = z.infer<typeof PlayModesSchema>;

/**
 * What a program is (ADR-035): a `game` (teams or players, rounds, a winner) or an `overlay` (no
 * teams, rounds or winner: gift alerts, goals and counters drawn over the creator's own camera for
 * the whole LIVE). Both run on the same SDK: reducer, `mapEvent`, settings, scene, arcade module.
 */
export const ProgramKindSchema = z.enum(['game', 'overlay']);
export type ProgramKind = z.infer<typeof ProgramKindSchema>;

/** Feature tags an overlay cannot have: it has no teams and no rounds. */
const NOT_FOR_OVERLAYS = ['teams', 'rounds'] as const;

const GraphicsProfile = z.enum(['performance', 'balanced', 'ultra']);

/** Optional on first-party 3D games. Existing titles keep their scene fallback. */
export const GameHardwareSchema = z
  .discriminatedUnion('requirement', [
    z.strictObject({
      requirement: z.literal('universal'),
      graphicsAPI: z.literal('webgl2').optional(),
    }),
    z.strictObject({
      requirement: z.enum(['gpu-required', 'high-end-gpu']),
      graphicsAPI: z.literal('webgl2'),
      recommendedProfile: GraphicsProfile.optional(),
      supportedProfiles: z.array(GraphicsProfile).min(1).max(3).optional(),
      minTextureSize: z
        .union([z.literal(2048), z.literal(4096), z.literal(8192), z.literal(16384)])
        .optional(),
      requiredExtensions: z
        .array(z.enum(['EXT_color_buffer_float', 'EXT_float_blend', 'OES_texture_float_linear']))
        .max(3)
        .optional(),
    }),
  ])
  .superRefine((h, ctx) => {
    if (h.requirement === 'universal' || !h.supportedProfiles) return;
    if (new Set(h.supportedProfiles).size !== h.supportedProfiles.length)
      ctx.addIssue({
        code: 'custom',
        path: ['supportedProfiles'],
        message: 'Duplicate graphics profile',
      });
    if (h.recommendedProfile && !h.supportedProfiles.includes(h.recommendedProfile))
      ctx.addIssue({
        code: 'custom',
        path: ['recommendedProfile'],
        message: 'Recommended profile must be supported',
      });
  });
export type GameHardware = z.infer<typeof GameHardwareSchema>;

/**
 * Game manifest v1. First-party only for now; the marketplace will add signing, bundle hashes and
 * review state on top of this (plan §7.4).
 *
 * `display`, `requiredEvents`, `render` and `modes` (MKT-001, ADR-018) are optional so that every
 * older manifest still validates. What an absent field means is defined by
 * {@link resolveCapabilities}; the combinations that make no sense are refused below.
 */
const GameManifestObject = z.strictObject({
  schemaVersion: SchemaVersionSchema,
  gameId: z
    .string()
    .min(3)
    .max(64)
    .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'kebab-case, starting with a letter'),
  name: z.string().min(1).max(100),
  /** `game` (the default, also when absent) or `overlay` (ADR-035). */
  kind: ProgramKindSchema.optional(),
  version: z.string().regex(SEMVER, 'must be a semantic version'),
  /** SDK semver range this game was built against, e.g. `^0.1.0`. */
  sdkVersion: z.string().min(1).max(32),
  author: z.strictObject({
    id: z.string().min(1).max(64),
    displayName: z.string().min(1).max(100),
  }),
  renderers: z.array(RendererTargetSchema).min(1),
  supportedInputTypes: z.array(LiveEventTypeSchema).min(1),
  /** Free-form feature tags (`teams`, `rounds`…). Not to be confused with `display` / `modes`. */
  capabilities: z.array(z.string().min(1).max(64)),
  /** LIVE events the game cannot be played without; must be listed in `supportedInputTypes`. */
  requiredEvents: z.array(LiveEventTypeSchema).optional(),
  display: DisplayCapabilitiesSchema.optional(),
  render: RenderPreferencesSchema.optional(),
  hardware: GameHardwareSchema.optional(),
  modes: PlayModesSchema.optional(),
  /** What a creator can change, described once for the server, the app and the game (ADR-020). */
  settings: SettingsSpecSchema.optional(),
  /**
   * @deprecated A path nothing ever read. Describe settings in `settings` instead (ADR-020); kept
   * so older manifests still validate.
   */
  configSchema: z.string().min(1).optional(),
  entrypoint: z.string().min(1),
  clientBundle: z.string().min(1),
  /** Capability grants. Must stay empty until the sandbox (ADR-007) exists. */
  permissions: z.array(z.string().min(1).max(64)),
});

type ManifestObject = z.infer<typeof GameManifestObject>;

/** The fields {@link resolveCapabilities} reads. */
export type CapabilityFields = Pick<
  ManifestObject,
  'renderers' | 'supportedInputTypes' | 'requiredEvents' | 'display' | 'render' | 'modes'
> &
  Partial<Pick<ManifestObject, 'kind' | 'capabilities'>>;

/** What a manifest is: a game unless it says `kind: 'overlay'` (ADR-035). */
export function programKind(m: { kind?: ProgramKind | undefined }): ProgramKind {
  return m.kind ?? 'game';
}

/** Every capability with its default applied: what the platform acts on. */
export interface ResolvedCapabilities {
  display: DisplayCapabilities;
  modes: PlayModes;
  requiredEvents: LiveEventType[];
  supportedInputTypes: LiveEventType[];
  render: { targetFps: number; preferredAspectRatio: AspectRatio };
}

export const DEFAULT_TARGET_FPS = 30;

/**
 * Fill in what a manifest leaves out. An older manifest (no `display`, no `modes`) is read from
 * what it did declare, and never credited with more:
 *
 * - `display`: the overlay exists when `renderers` has `overlay-vertical` (and is portrait);
 *   landscape when `renderers` has `web`; no mobile WebView and no cloud render (they must be
 *   declared).
 * - `modes`: each mode is on when the display capability behind it holds.
 * - `render`: 30 fps; 9:16 when portrait is supported, else 16:9.
 * - `requiredEvents`: none.
 */
export function resolveCapabilities(m: CapabilityFields): ResolvedCapabilities {
  const web = m.renderers.includes('web');
  const overlay = m.renderers.includes('overlay-vertical');
  const webAction = m.supportedInputTypes.includes('web.action');

  const display: DisplayCapabilities = m.display ?? {
    supportsPortrait: overlay,
    supportsLandscape: web,
    overlay,
    mobileWebView: false,
    cloudRender: false,
  };
  const modes: PlayModes = m.modes ?? {
    websitePlay: web && webAction,
    mobilePlay: display.mobileWebView && web && webAction,
    liveOverlay: display.overlay,
    cloudRender: display.cloudRender && display.overlay,
  };
  return {
    display,
    modes,
    requiredEvents: [...(m.requiredEvents ?? [])],
    supportedInputTypes: [...m.supportedInputTypes],
    render: {
      targetFps: m.render?.targetFps ?? DEFAULT_TARGET_FPS,
      preferredAspectRatio:
        m.render?.preferredAspectRatio ?? (display.supportsPortrait ? '9:16' : '16:9'),
    },
  };
}

/**
 * The combinations that make no sense, each with a message that says what to change. Only what the
 * manifest declared is checked: the defaults above are consistent by construction.
 */
export function manifestProblems(
  m: CapabilityFields,
): { path: (string | number)[]; message: string }[] {
  const problems: { path: (string | number)[]; message: string }[] = [];
  const add = (path: (string | number)[], message: string) => problems.push({ path, message });
  const c = resolveCapabilities(m);
  const web = m.renderers.includes('web');
  const overlay = m.renderers.includes('overlay-vertical');
  const webAction = m.supportedInputTypes.includes('web.action');

  const seen = new Set<LiveEventType>();
  m.requiredEvents?.forEach((event, i) => {
    if (seen.has(event)) add(['requiredEvents', i], `"${event}" is listed twice`);
    seen.add(event);
    if (!m.supportedInputTypes.includes(event)) {
      add(
        ['requiredEvents', i],
        `requiredEvents lists "${event}" but supportedInputTypes does not: a game cannot require an event it does not accept`,
      );
    }
  });

  const d = m.display;
  if (d) {
    if (!d.supportsPortrait && !d.supportsLandscape)
      add(['display'], 'display must support portrait or landscape (or both)');
    if (d.overlay && !d.supportsPortrait)
      add(['display', 'overlay'], 'the overlay is 9:16, so display.supportsPortrait must be true');
    if (d.overlay && !overlay)
      add(
        ['display', 'overlay'],
        'display.overlay is true but renderers has no "overlay-vertical"',
      );
    if (!d.overlay && overlay)
      add(['display', 'overlay'], 'renderers has "overlay-vertical" but display.overlay is false');
    if (d.mobileWebView && !web)
      add(
        ['display', 'mobileWebView'],
        'display.mobileWebView is true but renderers has no "web": the app loads the web renderer in a WebView',
      );
    if (d.cloudRender && !d.overlay)
      add(
        ['display', 'cloudRender'],
        'cloud render needs the 9:16 overlay (display.overlay): the render worker draws the overlay',
      );
  }

  const modes = m.modes;
  if (modes) {
    if (!modes.websitePlay && !modes.mobilePlay && !modes.liveOverlay && !modes.cloudRender)
      add(['modes'], 'at least one mode must be on, or the game cannot be offered anywhere');
    if (modes.websitePlay && !web)
      add(['modes', 'websitePlay'], 'websitePlay needs "web" in renderers');
    if (modes.websitePlay && !webAction)
      add(
        ['modes', 'websitePlay'],
        'websitePlay needs "web.action" in supportedInputTypes: website players act through it',
      );
    if (modes.mobilePlay && !c.display.mobileWebView)
      add(
        ['modes', 'mobilePlay'],
        'mobilePlay needs display.mobileWebView: the mobile app runs the web renderer in a WebView',
      );
    if (modes.mobilePlay && !webAction)
      add(
        ['modes', 'mobilePlay'],
        'mobilePlay needs "web.action" in supportedInputTypes: mobile players act through it',
      );
    if (modes.liveOverlay && !c.display.overlay)
      add(
        ['modes', 'liveOverlay'],
        'liveOverlay needs the 9:16 overlay: add "overlay-vertical" to renderers and set display.overlay',
      );
    if (modes.cloudRender && !c.display.cloudRender)
      add(
        ['modes', 'cloudRender'],
        'cloudRender needs display.cloudRender (which in turn needs the 9:16 overlay, display.overlay)',
      );
  }

  if (programKind(m) === 'overlay') {
    // An overlay is drawn over the creator's camera on the 9:16 stream, and only watched: viewers
    // act through the LIVE (gifts, likes, chat), never from a website page.
    if (!c.display.overlay)
      add(
        ['display', 'overlay'],
        'an overlay is drawn on the 9:16 stream: add "overlay-vertical" to renderers and set display.overlay',
      );
    if (!c.modes.liveOverlay)
      add(['modes', 'liveOverlay'], 'an overlay must be offered on the LIVE (modes.liveOverlay)');
    if (c.modes.websitePlay || c.modes.mobilePlay)
      add(
        ['modes'],
        'an overlay has nothing to play on a website or in the app: set websitePlay and mobilePlay to false',
      );
    if (webAction)
      add(
        ['supportedInputTypes'],
        'an overlay takes no website actions: remove "web.action" (viewers act through the LIVE)',
      );
    m.capabilities?.forEach((tag, i) => {
      if ((NOT_FOR_OVERLAYS as readonly string[]).includes(tag))
        add(['capabilities', i], `an overlay has no ${tag}: remove the "${tag}" tag`);
    });
  }

  const ratio = m.render?.preferredAspectRatio;
  if (ratio === '9:16' || ratio === '4:5') {
    if (!c.display.supportsPortrait)
      add(
        ['render', 'preferredAspectRatio'],
        `preferredAspectRatio ${ratio} is a portrait ratio but the game does not support portrait`,
      );
  } else if (ratio === '16:9' && !c.display.supportsLandscape) {
    add(
      ['render', 'preferredAspectRatio'],
      'preferredAspectRatio 16:9 is a landscape ratio but the game does not support landscape',
    );
  }
  return problems;
}

export const GameManifestSchema = GameManifestObject.superRefine((m, ctx) => {
  if (m.hardware && m.kind === 'overlay')
    ctx.addIssue({
      code: 'custom',
      path: ['hardware'],
      message: 'Hardware requirements apply to games only',
    });
  if (
    m.hardware &&
    m.hardware.requirement !== 'universal' &&
    (m.display?.cloudRender || m.modes?.cloudRender)
  )
    ctx.addIssue({
      code: 'custom',
      path: ['hardware'],
      message: 'GPU games cannot use the CPU cloud renderer',
    });
  for (const { path, message } of manifestProblems(m))
    ctx.addIssue({ code: 'custom', path, message });
});
export type GameManifest = z.infer<typeof GameManifestSchema>;
