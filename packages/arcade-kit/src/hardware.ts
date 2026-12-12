import type { GameHardware } from '@platform/event-contracts';
import type { RenderPreference, RenderProfile } from './render-profile.ts';

export type GpuRequirement = Exclude<GameHardware, { requirement: 'universal' }>;
export type GpuIssue = 'webgl2' | 'software' | 'unverified' | 'features' | 'slow' | 'unavailable';
export type GpuSample =
  | {
      ok: true;
      frameMs: number;
      maxTextureSize: number;
      extensions: string[];
    }
  | { ok: false; reason: GpuIssue };
export type GpuCheck =
  | { ok: true; recommended: RenderProfile; frameMs: number }
  | { ok: false; reason: GpuIssue };
const order: RenderProfile[] = ['performance', 'balanced', 'ultra'];

export function requiresGpu(h?: GameHardware): h is GpuRequirement {
  return !!h && h.requirement !== 'universal';
}

/** Evaluate each title separately, including when a page reuses the same benchmark. */
export function assessGpu(h: GpuRequirement, sample: GpuSample): GpuCheck {
  if (!sample.ok) return sample;
  if (
    sample.maxTextureSize < (h.minTextureSize ?? 2048) ||
    h.requiredExtensions?.some((name) => !sample.extensions.includes(name))
  )
    return { ok: false, reason: 'features' };
  const { frameMs } = sample;
  const high = h.requirement === 'high-end-gpu';
  if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 1000 / (high ? 60 : 30))
    return { ok: false, reason: 'slow' };
  const budget = frameMs <= 1000 / 60 ? 2 : 1;
  const allowed = order.filter((p) => !h.supportedProfiles || h.supportedProfiles.includes(p));
  const ceiling = Math.min(budget, order.indexOf(h.recommendedProfile ?? 'ultra'));
  const recommended = allowed.filter((p) => order.indexOf(p) <= ceiling).at(-1);
  if (!recommended) return { ok: false, reason: 'slow' };
  return { ok: true, recommended, frameMs };
}

export function gpuProfile(
  h: GpuRequirement,
  recommended: RenderProfile,
  requested: RenderPreference,
): RenderProfile {
  return requested === 'auto' || (h.supportedProfiles && !h.supportedProfiles.includes(requested))
    ? recommended
    : requested;
}
