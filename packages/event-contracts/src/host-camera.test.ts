import { describe, expect, it } from 'vitest';
import {
  defaultHostCamera,
  HostCameraSchema,
  hostCameraFields,
  hostCameraLayoutValues,
  hostCameraRect,
  placeHostCamera,
  readHostCamera,
  withHostCamera,
} from './host-camera.ts';

describe('host broadcast composition', () => {
  it('migrates the rally placement and preserves colliding builder fields', () => {
    const existing = { ...hostCameraFields[0]!, group: 'Rules', label: 'My camera' };
    const form = withHostCamera([existing]);
    expect(form.map((f) => f.key)).toContain('hostCamera2');
    expect(
      readHostCamera({ hostCamera: 'off', hostCamera2: 'bottom-left' }, 'builder', form).position,
    ).toBe('bottom-left');
    for (const old of ['off', 'right', 'left'])
      expect(
        readHostCamera(
          { hostCamera: old },
          'vant-de-colind',
          withHostCamera([existing], 'vant-de-colind'),
        ).position,
      ).toBe(old);
    expect(readHostCamera({ hostCameraSize: 900, hostCameraFrame: 'invalid' })).toEqual(
      defaultHostCamera(),
    );
  });
  it('keeps every corner, size and shape inside the portrait action-safe area', () => {
    for (const size of [12, 19, 28])
      for (const shape of ['circle', 'rounded', 'portrait'] as const)
        for (const position of ['right', 'left', 'bottom-left', 'bottom-right'] as const) {
          const c = { ...defaultHostCamera(), position, shape, size };
          for (const [w, h] of [
            [1080, 1920],
            [390, 844],
          ] as const) {
            const r = hostCameraRect(c, w, h)!;
            expect(r.w / w).toBeCloseTo(size / 100);
            expect(r.x).toBeGreaterThanOrEqual(w * 0.13);
            expect(r.x + r.w).toBeLessThan(w * 0.87);
            expect(r.y).toBeGreaterThanOrEqual((240 * w) / 1080 - 0.001);
            expect(r.y + r.h).toBeLessThanOrEqual(h - (640 * w) / 1080 + 0.001);
          }
        }
    expect(hostCameraRect(defaultHostCamera())).toBeNull();
  });
});

it('round trips a free placement across sizes and clamps both edges after a resize', () => {
  for (const shape of ['circle', 'rounded', 'portrait'] as const) {
    const initial = { ...defaultHostCamera(), shape, size: 25 };
    const custom = placeHostCamera(initial, 120, 400, 390, 844);
    const rect = hostCameraRect(custom, 390, 844)!;
    expect(Math.abs(rect.x - 120)).toBeLessThan(0.5);
    expect(Math.abs(rect.y - 400)).toBeLessThan(0.5);
    const scaled = hostCameraRect(custom, 780, 1688)!;
    expect(scaled.x).toBeCloseTo(rect.x * 2);
    expect(scaled.y).toBeCloseTo(rect.y * 2);
    expect(placeHostCamera(custom, -20, 2000, 390, 844)).toMatchObject({ x: 0, y: 100 });
    const edge = hostCameraRect({ ...custom, size: 28, x: 100, y: 100 }, 390, 844)!;
    expect(edge.x + edge.w).toBeCloseTo(390);
    expect(edge.y + edge.h).toBeCloseTo(844);
    expect(HostCameraSchema.safeParse({ ...custom, x: 101 }).success).toBe(false);
  }
  expect(hostCameraRect({ ...defaultHostCamera(), position: 'custom' }, 200, 400)).toMatchObject({
    x: 81,
    y: 181,
  });
});
it('writes and reads only the platform layout fields, including when a builder owns a key', () => {
  const fields = withHostCamera([
    { ...hostCameraFields[0]!, key: 'hostCameraY', group: 'Rules', label: 'Builder Y' },
  ]);
  const custom = placeHostCamera(defaultHostCamera(), 90, 135);
  const values = hostCameraLayoutValues(custom, fields);
  expect(Object.keys(values).sort()).toEqual([
    'hostCamera',
    'hostCameraSize',
    'hostCameraX',
    'hostCameraY2',
  ]);
  expect(readHostCamera({ ...values, hostCameraY: 0 }, 'builder', fields)).toEqual(custom);
  expect(readHostCamera({ ...values, hostCamera: 'off' }, 'builder', fields)).toEqual(
    defaultHostCamera(),
  );
});
