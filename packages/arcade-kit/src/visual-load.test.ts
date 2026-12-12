import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchVisual, waitForVisuals } from './visual-load.ts';

describe('shared arcade visual startup', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits for the requested art past the old 2D and 3D cutoffs', async () => {
    vi.useFakeTimers();
    const ready = vi.fn(),
      late = vi.fn();
    const job = new Promise<void>((resolve) => setTimeout(resolve, 6500));
    const load = waitForVisuals([job], () => 1, { onLateArt: late }).then(ready);
    await vi.advanceTimersByTimeAsync(6200);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    await load;
    expect(ready).toHaveBeenCalledOnce();
    expect(late).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('refreshes only once for multiple late textures, and never after disposal', async () => {
    vi.useFakeTimers();
    for (const disposed of [false, true]) {
      let version = 0;
      const late = vi.fn();
      const jobs = [12000, 14000].map(
        (ms) =>
          new Promise<void>((resolve) =>
            setTimeout(() => {
              version++;
              resolve();
            }, ms),
          ),
      );
      const load = waitForVisuals(jobs, () => (disposed ? -1 : version), { onLateArt: late });
      await vi.advanceTimersByTimeAsync(10000);
      await load;
      expect(late).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(4000);
      expect(late).toHaveBeenCalledTimes(disposed ? 0 : 1);
    }
  });

  it('retries once after a transport error and skips the retry on teardown', async () => {
    vi.useFakeTimers();
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('interrupted'))
      .mockResolvedValue('art');
    const result = fetchVisual(request, () => false);
    await vi.advanceTimersByTimeAsync(300);
    await expect(result).resolves.toBe('art');
    expect(request).toHaveBeenCalledTimes(2);
    const failed = vi.fn().mockRejectedValue(new Error('offline'));
    const aborted = expect(fetchVisual(failed, () => true)).rejects.toThrow('offline');
    await aborted;
    expect(failed).toHaveBeenCalledOnce();
    const exhausted = expect(fetchVisual(failed, () => false)).rejects.toThrow('offline');
    await vi.advanceTimersByTimeAsync(300);
    await exhausted;
    expect(failed).toHaveBeenCalledTimes(3);
  });
});
