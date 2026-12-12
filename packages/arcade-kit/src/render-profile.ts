import type { QualityLevel } from './view3d.ts';

/** Local drawing policy. These values never participate in a match or select competitors. */
export const RENDER_PROFILES = {
  ultra: { quality: 'high', fps: 60 },
  balanced: { quality: 'medium', fps: 60 },
  performance: { quality: 'low', fps: 30 },
} as const;
export type RenderProfile = keyof typeof RENDER_PROFILES;
export type RenderPreference = RenderProfile | 'auto';
type RendererClass = 'software' | 'integrated' | 'dedicated' | 'unknown';

/** Accept older OBS links and Stage3DOptions.quality without exposing raw URL values to the stage. */
export function renderPreference(value: string | null | undefined): RenderPreference {
  switch (value) {
    case 'ultra':
    case 'high':
      return 'ultra';
    case 'balanced':
    case 'medium':
      return 'balanced';
    case 'performance':
    case 'low':
      return 'performance';
    default:
      return 'auto';
  }
}

/** A hint for startup only. Do not retain or transmit device identifiers. */
export function rendererClass(name: string): RendererClass {
  if (
    /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render driver|microsoft.*warp|swrast|soft rasterizer/i.test(
      name,
    )
  )
    return 'software';
  if (/nvidia|geforce|quadro|radeon(?:\s+pro)?\s+rx\b|intel.*arc\b.*\b[ab]\d{3}\b/i.test(name))
    return 'dedicated';
  if (
    /intel|iris|radeon|amd.*graphics|apple (?:gpu|[am]\d)|adreno|mali|powervr|xclipse/i.test(name)
  )
    return 'integrated';
  return 'unknown';
}

export function renderPlan(
  request: RenderPreference,
  device: 'phone' | 'desktop',
  renderer: RendererClass,
  cap?: number,
): {
  profile: RenderProfile;
  quality: QualityLevel;
  maxFps: number;
} {
  const auto =
    device === 'phone' || renderer === 'software'
      ? 'performance'
      : renderer === 'dedicated'
        ? 'ultra'
        : 'balanced';
  const profile = request === 'auto' ? auto : request;
  const { quality, fps } = RENDER_PROFILES[profile];
  const maxFps =
    cap !== undefined && Number.isFinite(cap) && cap > 0 ? Math.max(10, Math.min(fps, cap)) : fps;
  return { profile, quality, maxFps };
}
