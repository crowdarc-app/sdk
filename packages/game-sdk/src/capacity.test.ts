import { settingDefaults, validateSettings } from '@platform/event-contracts';
import { expect, it } from 'vitest';
import { playerCapacity } from './capacity.ts';

it('exposes independent, integer limits to the creator and tolerates missing legacy values', () => {
  const plan = playerCapacity({ min: 4, max: 300, default: 100 }, { min: 2, max: 12, default: 6 });
  const spec = { fields: plan.fields };
  expect(settingDefaults(spec)).toEqual({ simulationCapacity: 100, visibleCapacity: 6 });
  expect(plan.resolve()).toEqual({ simulation: 100, visible: 6 });
  expect(plan.resolve({ visibleCapacity: 12, simulationCapacity: 4 })).toEqual({
    simulation: 4,
    visible: 12,
  });
  for (const n of [-2, 1.5, NaN, Infinity, '10', 301]) {
    expect(plan.resolve({ simulationCapacity: n, visibleCapacity: 8 })).toEqual({
      simulation: 100,
      visible: 8,
    });
    expect(validateSettings(spec, { simulationCapacity: n, visibleCapacity: 8 }).ok).toBe(false);
  }
  expect(() =>
    playerCapacity({ min: 0, max: 50, default: 12 }, { min: 1, max: 4, default: 2 }),
  ).toThrow('simulationCapacity');
  expect(() =>
    playerCapacity({ min: 1, max: 50, default: 12 }, { min: 1, max: 4, default: 5 }),
  ).toThrow('visibleCapacity');
});
