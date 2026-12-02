import { defaultHostCamera } from '@platform/event-contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { zonesFor } from './frame.ts';
import { localHostVideo } from './host-camera.ts';

afterEach(() => vi.unstubAllGlobals());

it('releases a camera permission result that arrives after Off', async () => {
  let allow!: (s: MediaStream) => void;
  const getUserMedia = vi.fn(
    () =>
      new Promise<MediaStream>((r) => {
        allow = r;
      }),
  );
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const stop = vi.fn(),
    video = { hidden: true, play: vi.fn(), style: {} } as unknown as HTMLVideoElement;
  const changed = vi.fn(),
    controller = localHostVideo(video, changed);
  const started = controller.start('rear', 'local-test-device');
  controller.stop();
  allow({ getTracks: () => [{ stop }] } as unknown as MediaStream);
  await started;
  expect(stop).toHaveBeenCalledOnce();
  expect(video.srcObject).toBeNull();
  expect(video.play).not.toHaveBeenCalled();
  expect(changed).toHaveBeenLastCalledWith('off');
  expect(getUserMedia).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: false,
      video: expect.objectContaining({ deviceId: { exact: 'local-test-device' } }),
    }),
  );
});
it('leaves the preview usable if permission is denied', async () => {
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: () => Promise.reject(new Error('permission denied')) },
  });
  const video = { hidden: false } as HTMLVideoElement,
    changed = vi.fn();
  await localHostVideo(video, changed).start('front');
  expect(video.hidden).toBe(true);
  expect(changed).toHaveBeenLastCalledWith('unavailable');
});

it('protects the HUD at either edge without shrinking the playfield for a camera in the middle', () => {
  const cam = { ...defaultHostCamera(), position: 'custom' as const, size: 20 };
  const neutral = zonesFor('overlay');
  for (const height of [1920, 2340]) {
    expect(zonesFor('overlay', 0, { ...cam, y: 50 }, height)).toEqual(neutral);
    expect(zonesFor('overlay', 0, { ...cam, y: 13 }, height).top).toBeGreaterThan(neutral.top);
    const y = (100 * (height - neutral.bottom - 80)) / (height - 216);
    expect(zonesFor('overlay', 0, { ...cam, y }, height).bottom).toBeGreaterThan(neutral.bottom);
  }
});
