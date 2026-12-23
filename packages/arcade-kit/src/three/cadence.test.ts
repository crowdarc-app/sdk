import { describe, expect, it } from 'vitest';
import { FpsGovernor } from '../governor.ts';
import { QualityGovernor } from '../view3d.ts';
import { StageCadence } from './cadence.ts';

function simulate(hz: number, target: number, max: number) {
  const cadence = new StageCadence();
  const draws = [];
  for (let i = 0; i < hz * 10; i++) {
    const t = Math.round((i * 10000) / hz) / 10;
    const dt = cadence.interval(t, target, max);
    if (dt) draws.push({ t, dt });
  }
  return draws;
}

describe('3D stage cadence', () => {
  it('uses the available ticks on a 32 Hz display without mistaking pacing for expensive frames', () => {
    const clock = new StageCadence();
    const fps = new FpsGovernor({ max: 60 });
    const quality = new QualityGovernor('high');
    let draws = 0;
    for (let i = 0; i < 32 * 60; i++) {
      // Quantized remote display with sub-millisecond jitter and inexpensive rendering.
      const t = Math.round((i * 10000) / 32) / 10 + (i % 3) * 0.2;
      const dt = clock.interval(t, fps.target, fps.max);
      if (!dt) continue;
      draws++;
      fps.sample(dt, 1.2, t);
      quality.sample(1.2, fps.target, t, dt);
    }
    expect(fps.switches).toBeGreaterThan(0);
    expect(draws).toBe(32 * 60);
    expect(quality.switches).toBe(0);
  });

  it('respects intentional caps and keeps fractional ticks on faster displays', () => {
    for (const hz of [24, 30, 32, 36, 40, 50, 60, 75, 90, 120, 144, 165, 240]) {
      for (const cap of [24, 30, 60]) {
        const draws = simulate(hz, cap, cap);
        expect(draws.length).toBe(Math.min(hz, cap) * 10);
        expect(draws.slice(1).every(({ t, dt }, i) => dt === t - (draws[i]?.t ?? NaN))).toBe(true);
      }
    }
    for (const hz of [36, 40, 50, 60, 75, 144]) {
      expect(simulate(hz, 30, 60)).toHaveLength(300);
    }
  });

  it('resets deadlines on a rate change, pause or stall without inventing simulation time', () => {
    const clock = new StageCadence();
    expect(clock.interval(0, 60, 60)).toBeCloseTo(1000 / 60);
    expect(clock.interval(16, 30, 60)).toBe(0);
    expect(clock.interval(32, 30, 60)).toBe(32);
    expect(clock.interval(48, 60, 60)).toBe(16);
    expect(clock.interval(48, 60, 60)).toBe(0);
    expect(clock.interval(2000, 60, 60)).toBe(1952);
    expect(clock.interval(2004, 60, 60)).toBe(0);
    expect(clock.interval(2017, 60, 60)).toBe(17);
    clock.reset();
    expect(clock.interval(10000, 30, 30)).toBeCloseTo(1000 / 60);
    expect(clock.interval(10016, 30, 30)).toBe(0);
    expect(clock.interval(10033, 30, 30)).toBe(33);
  });
});
