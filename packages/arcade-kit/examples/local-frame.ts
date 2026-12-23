// #region local-frame
import { type LocalHostFrame, localHostFrame, provideLocalHost } from '@platform/arcade-kit/three';

export function bindPortrait(surface: HTMLElement, latest: () => LocalHostFrame | null) {
  const remove = provideLocalHost(surface, 'orbit', latest);
  return {
    draw(canvas: HTMLCanvasElement, render: (frame: LocalHostFrame | null) => void) {
      render(localHostFrame(canvas, 'orbit'));
    },
    remove,
  };
}
// #endregion local-frame
