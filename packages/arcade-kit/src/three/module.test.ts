import { expect, expectTypeOf, it, vi } from 'vitest';
import {
  type Arcade3DModule,
  type LocalHostFrame,
  localHostFrame,
  provideLocalHost,
} from './module.ts';

const surface = () => ({ parentElement: null }) as HTMLElement;
const canvas = (parentElement: HTMLElement) =>
  ({
    parentElement,
    ownerDocument: { defaultView: { performance: { now: () => 30 } } },
  }) as HTMLCanvasElement;
const exposure = (): LocalHostFrame => ({
  at: 20,
  trackingMs: 8,
  light: { warmth: 0, side: 0, exposure: 1 },
  canvas: { width: 720, height: 1280 } as HTMLCanvasElement,
  points: [{ part: 'head', x: 0.5, y: 0.6, z: 0.02 }],
  depth: { width: 1, height: 1, data: new Uint8Array([140, 255, 0, 255]) },
});

it('keeps command ownership optional and independent of the other broadcast parts', () => {
  type Parts = NonNullable<Arcade3DModule['ownParts']>;
  expectTypeOf<Parts['commands']>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<{ commands: true }>().toExtend<Parts>();
  expectTypeOf<{ header: true }>().toExtend<Parts>();
});

it('isolates same-game previews and never uses an outer source while the local camera is unavailable', () => {
  const left = surface(),
    right = surface(),
    inner = canvas(left);
  const a = exposure(),
    b = exposure();
  const readA = vi.fn(() => a),
    readB = vi.fn(() => b);
  const offA = provideLocalHost(left, 'race', readA);
  const offB = provideLocalHost(right, 'race', readB);
  const remove = provideLocalHost(inner, 'race', () => null);
  try {
    expect(localHostFrame(canvas(inner), 'race')).toBeNull();
    expect(readA).not.toHaveBeenCalled();
    expect(readB).not.toHaveBeenCalled();
    expect(localHostFrame(canvas(right), 'race')).toBe(b);
    remove();
    expect(localHostFrame(canvas(inner), 'race')).toBe(a);
    offA();
    expect(localHostFrame(canvas(left), 'race')).toBeNull();
    expect(localHostFrame(canvas(right), 'race')).toBe(b);
    expect(readA).toHaveBeenCalledTimes(1);
    expect(readB).toHaveBeenCalledTimes(2);
  } finally {
    remove();
    offA();
    offB();
  }
});
