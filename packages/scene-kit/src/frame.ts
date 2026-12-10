import { type HostCamera, hostCameraRect } from '@platform/event-contracts';
/**
 * The overlay's 1080-wide design frame and how it meets a window or a phone screen. Pure, so the
 * Mobile LIVE fill can be tested without a browser. Moved here from apps/web/src/model/frame.ts
 * (which re-exports it) so CyberWorld's overlay and every scene share one frame and one set of
 * safe zones.
 */
export const DESIGN = { width: 1080, height: 1920 };

/** The browser source and every game preview use this same fixed portrait composition.
 * Replay describes where events came from, never a reason to remove the viewer UI margins. */
export const BROADCAST_FRAME = { fit: 'top', surface: 'overlay' } as const;

/**
 * Where TikTok's own UI covers a 9:16 stream, in design pixels (measured on a real LIVE watched on
 * a tall phone, Nov 17; apps/web/src/styles/overlay.css uses the same numbers): the header and
 * ranking row cover the top ~235 px, the comments and the input bar the bottom ~590 px (more as
 * comments pile up), and a phone taller than 9:16 cuts ~130 px off each side. On Mobile LIVE the
 * creator's own phone is the stream, so nothing is cut at the sides.
 */
export const SAFE_ZONES = { top: 240, bottom: 640, x: 140, xFill: 48 } as const;

/** Where a scene is drawn. */
export type Surface = 'overlay' | 'mobile' | 'play' | 'replay';

export interface Zones {
  top: number;
  bottom: number;
  x: number;
}

/**
 * The space a surface keeps clear, in design pixels. The stream surfaces keep out of TikTok's UI;
 * the player page has no TikTok UI, only its own controls at the bottom (`controls`, their height);
 * a replay in a catalog shows the game alone.
 */
export function zonesFor(
  surface: Surface,
  controls = 0,
  camera?: HostCamera,
  height: number = DESIGN.height,
): Zones {
  const base = baseZones(surface, controls);
  if (!camera) return base;
  const rect = hostCameraRect(camera, DESIGN.width, height);
  if (!rect) return base;
  // A freely placed window in the middle must not push the entire game below it.
  if (camera.position === 'custom') {
    const topOverlap = rect.y < base.top + 140 && rect.y + rect.h > base.top;
    const bottomOverlap =
      rect.y + rect.h > height - base.bottom - 140 && rect.y < height - base.bottom;
    if (bottomOverlap) return { ...base, bottom: Math.max(base.bottom, height - rect.y + 14) };
    return topOverlap ? { ...base, top: Math.max(base.top, rect.y + rect.h + 14) } : base;
  }
  if (camera.position.startsWith('bottom'))
    return { ...base, bottom: Math.max(base.bottom, height - rect.y + 14) };
  return { ...base, top: Math.max(base.top, rect.y + rect.h + 14) };
}
function baseZones(surface: Surface, controls = 0): Zones {
  switch (surface) {
    case 'overlay':
      return { top: SAFE_ZONES.top, bottom: SAFE_ZONES.bottom, x: SAFE_ZONES.x };
    case 'mobile':
      return { top: SAFE_ZONES.top, bottom: SAFE_ZONES.bottom, x: SAFE_ZONES.xFill };
    case 'play':
      return { top: 40, bottom: Math.max(40, controls), x: SAFE_ZONES.xFill };
    case 'replay':
      // Room for the page's own label at the top and its pause button at the bottom.
      return { top: 110, bottom: 150, x: SAFE_ZONES.xFill };
  }
}

/**
 * How the 1080-wide design frame meets the window. `top`: a fixed 1080x1920 frame at the top,
 * centred across (the overlay page; 1:1 in OBS). `center`: the same frame centred both ways (a
 * phone that should show exactly 9:16). `fill`: the frame grows taller to match a screen taller
 * than 9:16, so the game fills a phone with no bars; a wider screen gets 9:16, centred.
 */
export type FitMode = 'top' | 'center' | 'fill';

export interface Frame {
  scale: number;
  /** Design height (1920, or more when filling a tall screen). */
  height: number;
  x: number;
  y: number;
}

export function frameFor(mode: FitMode, w: number, h: number): Frame {
  if (w <= 0 || h <= 0) return { scale: 1, height: DESIGN.height, x: 0, y: 0 };
  const height =
    mode === 'fill' ? Math.max(DESIGN.height, Math.round((DESIGN.width * h) / w)) : DESIGN.height;
  const scale = Math.min(w / DESIGN.width, h / height);
  return {
    scale,
    height,
    x: Math.max(0, (w - DESIGN.width * scale) / 2),
    y: mode === 'top' ? 0 : Math.max(0, (h - height * scale) / 2),
  };
}

/** What a stream overlay reports about how it is drawn (ClientViewMessage without the envelope). */
export interface DrawnView {
  frameWidth: number;
  frameHeight: number;
  windowWidth: number;
  windowHeight: number;
  pixelRatio: number;
}

/**
 * How many device pixels the design frame covers in a window: what a capture tool records. A
 * LIVE Studio Link source renders the page small, so the frame there is a few hundred pixels across
 * and gets stretched; a 540 × 960 window on a Retina screen draws it 1080 × 1920.
 */
export function drawnView(mode: FitMode, w: number, h: number, pixelRatio: number): DrawnView {
  const f = frameFor(mode, w, h);
  const ratio = Math.min(16, Math.max(0.1, pixelRatio || 1));
  const px = (n: number) => Math.max(0, Math.min(20_000, Math.round(n)));
  return {
    frameWidth: px(DESIGN.width * f.scale * ratio),
    frameHeight: px(f.height * f.scale * ratio),
    windowWidth: px(w),
    windowHeight: px(h),
    pixelRatio: Math.round(ratio * 100) / 100,
  };
}

export type Sharpness = 'sharp' | 'soft' | 'blurry';

/** How a stream drawn this many pixels across looks once TikTok shows it full screen on a phone. */
export function sharpness(frameWidth: number): Sharpness {
  return frameWidth >= 1000 ? 'sharp' : frameWidth >= 700 ? 'soft' : 'blurry';
}
