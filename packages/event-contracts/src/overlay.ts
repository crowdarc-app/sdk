import type { Setting, SettingValues } from './settings.ts';

/**
 * Stream overlays (ADR-035): programs without teams, rounds or a winner, drawn over the creator's
 * own camera in LIVE Studio or OBS for the whole LIVE. The platform owns how every overlay sits on
 * the stream, so it adds the same "Look" settings to every overlay's form (as it adds the pause
 * between rounds to every game's): the theme colour from the CrowdArc palette, where on screen,
 * how big, and whether it makes sounds. Pages read them to place and colour the overlay; the
 * overlay's own code never sees them (the registry hands `create` only the overlay's own values).
 */

/** The theme colours an overlay can take: the website's palette (apps/web/src/ui/tokens.css). */
export const OVERLAY_THEMES = ['coral', 'cobalt', 'mint', 'butter', 'ink'] as const;
export type OverlayTheme = (typeof OVERLAY_THEMES)[number];

/**
 * Where the overlay sits, inside TikTok's safe zones: under TikTok's header (`top`), in the
 * middle, or just above the comments (`bottom`).
 */
export const OVERLAY_POSITIONS = ['top', 'middle', 'bottom'] as const;
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number];

export const OVERLAY_SIZES = ['small', 'medium', 'large'] as const;
export type OverlaySize = (typeof OVERLAY_SIZES)[number];

/** How much bigger or smaller each size draws the overlay's pieces. */
export const OVERLAY_SCALE: Record<OverlaySize, number> = { small: 0.8, medium: 1, large: 1.2 };

/** How an overlay looks on the stream: what pages need from its settings. */
export interface OverlayLook {
  theme: OverlayTheme;
  position: OverlayPosition;
  /** Omitted for the original centered layout. */
  overlayAlign?: 'left' | 'right';
  size: OverlaySize;
  sounds: boolean;
}

export const DEFAULT_OVERLAY_LOOK: OverlayLook = {
  theme: 'coral',
  position: 'top',
  size: 'medium',
  sounds: true,
};

/** The group the look settings are shown in. */
export const OVERLAY_LOOK_GROUP = 'Look';

/** The look settings every overlay's form has; their keys are reserved for the platform. */
export const OVERLAY_SETTINGS: readonly Setting[] = [
  {
    key: 'theme',
    label: 'Colour',
    help: 'The colour of the bars, cards and glows. The text stays easy to read on any camera.',
    group: OVERLAY_LOOK_GROUP,
    type: 'choice',
    display: 'segmented',
    options: [
      { value: 'coral', label: 'Coral' },
      { value: 'cobalt', label: 'Blue' },
      { value: 'mint', label: 'Mint' },
      { value: 'butter', label: 'Yellow' },
      { value: 'ink', label: 'Ink' },
    ],
    default: DEFAULT_OVERLAY_LOOK.theme,
  },
  {
    key: 'position',
    label: 'Where on screen',
    help: 'Always inside the part of the stream TikTok does not cover with its own buttons and comments.',
    group: OVERLAY_LOOK_GROUP,
    type: 'choice',
    display: 'segmented',
    options: [
      { value: 'top', label: 'Top' },
      { value: 'middle', label: 'Middle' },
      { value: 'bottom', label: 'Bottom' },
    ],
    default: DEFAULT_OVERLAY_LOOK.position,
  },
  {
    key: 'overlayAlign',
    label: 'Horizontal position',
    help: 'Place the whole overlay, including alerts. Left and right use a narrower layout beside the host.',
    group: OVERLAY_LOOK_GROUP,
    type: 'choice',
    display: 'segmented',
    options: [
      { value: 'left', label: 'Left' },
      { value: 'center', label: 'Centre' },
      { value: 'right', label: 'Right' },
    ],
    default: 'center',
  },
  {
    key: 'size',
    label: 'Size',
    group: OVERLAY_LOOK_GROUP,
    type: 'choice',
    display: 'segmented',
    options: [
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Large' },
    ],
    default: DEFAULT_OVERLAY_LOOK.size,
  },
  {
    key: 'sounds',
    label: 'Sounds',
    help: 'Off: the overlay stays silent, also when sound is on for the stream link.',
    group: OVERLAY_LOOK_GROUP,
    type: 'toggle',
    default: DEFAULT_OVERLAY_LOOK.sounds,
  },
];

/** Keys reserved for the platform in every overlay's settings. */
export const OVERLAY_SETTING_KEYS: readonly string[] = OVERLAY_SETTINGS.map((s) => s.key);

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : fallback;

/** An overlay's look from its settings; anything missing or unknown is the default. */
export function overlayLookOf(values: Readonly<SettingValues> | null | undefined): OverlayLook {
  const v = values ?? {};
  return {
    ...(v.overlayAlign === 'left' || v.overlayAlign === 'right'
      ? { overlayAlign: v.overlayAlign }
      : {}),
    theme: oneOf(OVERLAY_THEMES, v.theme, DEFAULT_OVERLAY_LOOK.theme),
    position: oneOf(OVERLAY_POSITIONS, v.position, DEFAULT_OVERLAY_LOOK.position),
    size: oneOf(OVERLAY_SIZES, v.size, DEFAULT_OVERLAY_LOOK.size),
    sounds: typeof v.sounds === 'boolean' ? v.sounds : DEFAULT_OVERLAY_LOOK.sounds,
  };
}
