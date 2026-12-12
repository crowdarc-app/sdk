import { describe, expect, it } from 'vitest';
import { gpuIssue } from './gpu.ts';
import { assessGpu, type GpuRequirement, gpuProfile, requiresGpu } from './hardware.ts';

const gpu: GpuRequirement = { requirement: 'gpu-required', graphicsAPI: 'webgl2' };
const sample = {
  ok: true,
  frameMs: 12,
  maxTextureSize: 8192,
  extensions: ['EXT_color_buffer_float'],
} as const;
function device(frameMs: number) {
  return { ...sample, extensions: [...sample.extensions], frameMs };
}
describe('graphics compatibility', () => {
  it('leaves legacy and Universal games unrestricted', () => {
    expect(requiresGpu()).toBe(false);
    expect(requiresGpu({ requirement: 'universal' })).toBe(false);
    expect(requiresGpu(gpu)).toBe(true);
  });
  it('requires accelerated drawing on the probe and the final WebGL context', () => {
    const check = (name: string) =>
      gpuIssue({
        isContextLost: () => false,
        getExtension: () => null,
        getParameter: () => name,
      } as unknown as WebGL2RenderingContext);
    expect(check('ANGLE SwiftShader')).toBe('software');
    expect(check('Mesa llvmpipe')).toBe('software');
    expect(check('WebKit WebGL')).toBe('unverified');
    expect(check('Apple M3')).toBeNull();
    expect(check('Intel Iris Xe')).toBeNull();
    expect(assessGpu(gpu, { ok: false, reason: 'software' })).toEqual({
      ok: false,
      reason: 'software',
    });
  });
  it('judges sustained drawing cost and features independently of GPU brand', () => {
    expect(assessGpu(gpu, device(9))).toMatchObject({ ok: true, recommended: 'ultra' });
    expect(assessGpu(gpu, device(20))).toMatchObject({ ok: true, recommended: 'balanced' });
    expect(assessGpu({ ...gpu, requirement: 'high-end-gpu' }, device(20))).toEqual({
      ok: false,
      reason: 'slow',
    });
    for (const frame of [34, 0, NaN, Infinity, -1])
      expect(assessGpu(gpu, device(frame))).toEqual({ ok: false, reason: 'slow' });
    expect(assessGpu({ ...gpu, minTextureSize: 16384 }, device(1))).toEqual({
      ok: false,
      reason: 'features',
    });
    expect(assessGpu({ ...gpu, requiredExtensions: ['EXT_float_blend'] }, device(1))).toEqual({
      ok: false,
      reason: 'features',
    });
    expect(
      assessGpu({ ...gpu, requiredExtensions: ['EXT_color_buffer_float'] }, device(1)).ok,
    ).toBe(true);
  });
  it('keeps recommendations and explicit profile changes within supported presets', () => {
    const limited: GpuRequirement = {
      ...gpu,
      supportedProfiles: ['balanced', 'ultra'],
      recommendedProfile: 'balanced',
    };
    expect(assessGpu(limited, device(8))).toMatchObject({ recommended: 'balanced' });
    expect(assessGpu({ ...gpu, supportedProfiles: ['ultra'] }, device(25))).toEqual({
      ok: false,
      reason: 'slow',
    });
    expect(gpuProfile(limited, 'balanced', 'ultra')).toBe('ultra');
    expect(gpuProfile(limited, 'balanced', 'auto')).toBe('balanced');
    expect(gpuProfile(limited, 'balanced', 'performance')).toBe('balanced');
  });
});
