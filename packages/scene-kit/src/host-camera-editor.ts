import {
  type CameraRect,
  type HostCamera,
  hostCameraRect,
  placeHostCamera,
} from '@platform/event-contracts';

/** The page says it is Romanian (`<html lang="ro">`): the host camera's words follow it. */
export function pageIsRomanian(): boolean {
  return typeof document !== 'undefined' && document.documentElement.lang === 'ro';
}

/** Mounted only on an editable preview, never in the broadcast picture. */
export function cameraEditor(
  parent: HTMLElement,
  read: () => HostCamera,
  preview: (camera: HostCamera | null) => void,
  commit: (camera: HostCamera) => void,
  /** `ro`: Romanian words (default: the page's `<html lang>`). */
  options: { ro?: boolean } = {},
) {
  const ro = options.ro ?? pageIsRomanian();
  const box = document.createElement('div');
  box.className = 'host-camera-editor';
  Object.assign(box.style, { position: 'absolute', zIndex: '12', pointerEvents: 'none' });
  parent.append(box);

  const handle = (name: string, cursor: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', name);
    button.title =
      name + (ro ? ' · trage sau folosește săgețile' : ' · drag or use the arrow keys');
    Object.assign(button.style, {
      position: 'absolute',
      margin: '0',
      minWidth: '0',
      minHeight: '0',
      padding: '0',
      border: '0',
      touchAction: 'none',
      userSelect: 'none',
      cursor,
      pointerEvents: 'auto',
    });
    box.append(button);
    return button;
  };
  const move = handle(ro ? 'Mută camera gazdei' : 'Move host camera', 'grab');
  Object.assign(move.style, {
    inset: '0',
    width: '100%',
    height: '100%',
    background: 'transparent',
  });
  const resize = handle(ro ? 'Redimensionează camera gazdei' : 'Resize host camera', 'nwse-resize');
  resize.textContent = '⤡';
  Object.assign(resize.style, {
    display: 'grid',
    placeItems: 'center',
    lineHeight: '1',
    fontFamily: 'system-ui',
    borderRadius: '50%',
    color: 'white',
    background: '#173743',
    boxShadow: 'inset 0 0 0 1.5px white',
  });

  type Gesture = {
    id: number;
    target: HTMLElement;
    startX: number;
    startY: number;
    camera: HostCamera;
    rect: CameraRect;
    bounds: DOMRect;
    next?: HostCamera;
  };
  let active: Gesture | null = null;
  const cancel = () => {
    const previous = active;
    active = null;
    if (!previous) return;
    if (previous.target.hasPointerCapture(previous.id))
      previous.target.releasePointerCapture(previous.id);
    preview(null);
  };
  // Work entirely in displayed CSS pixels, including when a 1080-wide game uses a CSS transform.
  const layout = (
    camera: HostCamera,
    rect: CameraRect,
    bounds: DOMRect,
    dx: number,
    dy: number,
    sizing: boolean,
  ) => {
    if (!sizing)
      return placeHostCamera(camera, rect.x + dx, rect.y + dy, bounds.width, bounds.height);
    const vertical = (dy * rect.w) / rect.h;
    const delta = Math.abs(dx) >= Math.abs(vertical) ? dx : vertical;
    const size = Math.max(12, Math.min(28, Math.round((100 * (rect.w + delta)) / bounds.width)));
    return placeHostCamera({ ...camera, size }, rect.x, rect.y, bounds.width, bounds.height);
  };
  box.onpointerdown = (event) => {
    if (active || event.button !== 0 || (event.target !== move && event.target !== resize)) return;
    const target = event.target as HTMLButtonElement;
    const camera = read(),
      bounds = parent.getBoundingClientRect();
    const rect = hostCameraRect(camera, bounds.width, bounds.height);
    if (!rect || !bounds.width || !bounds.height) return;
    event.preventDefault();
    event.stopPropagation();
    target.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId);
    active = {
      id: event.pointerId,
      target,
      camera,
      rect,
      bounds,
      startX: event.clientX,
      startY: event.clientY,
    };
  };
  const update = (event: PointerEvent) => {
    if (!active || active.id !== event.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - active.startX,
      dy = event.clientY - active.startY;
    if (!active.next && Math.hypot(dx, dy) < 2) return;
    active.next = layout(
      active.camera,
      active.rect,
      active.bounds,
      dx,
      dy,
      active.target === resize,
    );
    preview(active.next);
  };
  box.onpointermove = update;
  box.onpointerup = (event) => {
    if (!active || active.id !== event.pointerId) return;
    event.stopPropagation();
    update(event);
    const next = active.next;
    active = null;
    if (next) commit(next);
    preview(null);
  };
  box.onlostpointercapture = box.onpointercancel = (e) => {
    if (active?.id === e.pointerId) cancel();
  };
  box.onclick = (event) => event.stopPropagation();
  box.onkeydown = (event) => {
    if (event.key === 'Escape') {
      cancel();
      return;
    }
    const direction = {
      ArrowRight: [1, 0],
      ArrowLeft: [-1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const camera = read(),
      bounds = parent.getBoundingClientRect();
    const rect = hostCameraRect(camera, bounds.width, bounds.height);
    if (!rect) return;
    const step = bounds.width * (event.shiftKey ? 0.05 : 0.01);
    commit(
      layout(
        camera,
        rect,
        bounds,
        direction[0]! * step,
        direction[1]! * step,
        event.target === resize,
      ),
    );
  };
  return {
    draw(rect: CameraRect | null, enabled: boolean) {
      box.hidden = !rect || !enabled;
      if (!rect || !enabled) return;
      const scale = parent.clientWidth / (parent.getBoundingClientRect().width || 1);
      Object.assign(box.style, {
        left: rect.x + 'px',
        top: rect.y + 'px',
        width: rect.w + 'px',
        height: rect.h + 'px',
      });
      move.style.borderRadius = rect.radius + 'px';
      // A small camera still needs a fingertip-sized grip. Let the grip straddle the corner,
      // and bring it inside when the camera is flush with the edge of the phone.
      const diameter = 26 * scale;
      const left = Math.min(rect.w - diameter / 2, parent.clientWidth - rect.x - diameter);
      const top = Math.min(rect.h - diameter / 2, parent.clientHeight - rect.y - diameter);
      // At the bottom-right of a small preview, leave the face reachable as a separate move target.
      const beside = left < rect.w / 2 && top < rect.h / 2 && rect.x >= diameter;
      resize.style.left = Math.max(-rect.x, beside ? -diameter : left) + 'px';
      resize.style.top = Math.max(-rect.y, top) + 'px';
      resize.style.width = resize.style.height = diameter + 'px';
      resize.style.fontSize = diameter * 0.75 + 'px';
    },
    cancel,
    destroy: () => box.remove(),
  };
}
