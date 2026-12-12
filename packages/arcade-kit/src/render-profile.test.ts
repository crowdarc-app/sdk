import { expect, it } from 'vitest';
import { FpsGovernor } from './governor.ts';
import { rendererClass, renderPlan, renderPreference } from './render-profile.ts';
import { QUALITY, QualityGovernor } from './view3d.ts';

it('selects a conservative automatic profile from device hints', () => {
  for (const name of [
    'ANGLE (Google, Vulkan 1.3 SwiftShader Device)',
    'llvmpipe',
    'Microsoft Basic Render Driver',
  ]) {
    expect(renderPlan('auto', 'desktop', rendererClass(name))).toEqual({
      profile: 'performance',
      quality: 'low',
      maxFps: 30,
    });
  }
  expect(renderPlan('auto', 'phone', 'dedicated').profile).toBe('performance');
  expect(renderPlan('auto', 'desktop', rendererClass('Intel Iris Xe Graphics')).profile).toBe(
    'balanced',
  );
  expect(renderPlan('auto', 'desktop', rendererClass('WebKit WebGL')).profile).toBe('balanced');
  expect(
    renderPlan('auto', 'desktop', rendererClass('ANGLE NVIDIA GeForce RTX 3080')).profile,
  ).toBe('ultra');
  expect(renderPlan('auto', 'desktop', rendererClass('AMD Radeon RX 6700')).profile).toBe('ultra');
});

it('supports explicit profiles, legacy OBS links and stricter link caps', () => {
  expect(['low', 'medium', 'high', 'auto', 'bad', null].map(renderPreference)).toEqual([
    'performance',
    'balanced',
    'ultra',
    'auto',
    'auto',
    'auto',
  ]);
  expect(renderPlan('balanced', 'desktop', 'dedicated')).toEqual({
    profile: 'balanced',
    maxFps: 60,
    quality: 'medium',
  });
  expect(renderPlan('ultra', 'desktop', 'software', 120)).toEqual({
    profile: 'ultra',
    quality: 'high',
    maxFps: 60,
  });
  expect(renderPlan('performance', 'desktop', 'dedicated', 60).maxFps).toBe(30);
  expect(renderPlan('ultra', 'phone', 'integrated', 24).maxFps).toBe(24);
  expect(QUALITY.medium).toMatchObject({ post: false, shadowMapPx: 1024, particles: 0.75 });
  expect(QUALITY.low).toMatchObject({ post: false, shadows: false, particles: 0.5 });
});

it('adapts under raster stalls even when JS work is cheap, with recovery bounded by the chosen profile', () => {
  const plan = renderPlan('balanced', 'desktop', 'integrated');
  const quality = new QualityGovernor(plan.quality);
  const fps = new FpsGovernor({ max: plan.maxFps });
  let now = 0;
  function frames(count: number, interval: number) {
    for (let f = 0; f < count; f++) {
      now += interval;
      quality.sample(1, fps.sample(interval, 1, now), now, interval);
    }
  }
  frames(200, 33);
  expect(fps.target).toBe(30);
  expect(quality.current).toBe('medium');
  frames(1, 5000);
  frames(75, 67);
  expect(quality.current).toBe('low');
  frames(3200, 17);
  expect(fps.target).toBe(60);
  expect(quality.current).toBe('medium');
});
