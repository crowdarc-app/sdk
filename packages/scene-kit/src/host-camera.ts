import {
  type CameraRect,
  defaultHostCamera,
  type HostCamera,
  HostCameraSchema,
  hostCameraFields,
  hostCameraProperties,
  hostCameraRect,
} from '@platform/event-contracts';

import { cameraEditor, pageIsRomanian } from './host-camera-editor.ts';

export { cameraEditor };

/**
 * The host camera settings' words in Romanian, for pages that draw them without the creator app's
 * dictionary (demos and practice pages, Browser LIVE): the labels of `hostCameraFields`, the same
 * words as the app's `settings-ro.json` (a test there keeps them equal).
 */
export const HOST_CAMERA_RO: Readonly<Record<string, string>> = {
  'Host camera': 'Camera ta',
  'Camera placement': 'Poziția camerei',
  Off: 'Oprit',
  'Top right': 'Sus dreapta',
  'Top left': 'Sus stânga',
  'Bottom right': 'Jos dreapta',
  'Bottom left': 'Jos stânga',
  'Free placement': 'Poziție liberă',
  'Window width': 'Lățimea ferestrei',
  'Window shape': 'Forma ferestrei',
  Circle: 'Cerc',
  'Wide rounded rectangle': 'Dreptunghi lat rotunjit',
  Portrait: 'Portret',
  'Frame style': 'Stilul ramei',
  'Gold rim': 'Ramă aurie',
  'White rim': 'Ramă albă',
  Borderless: 'Fără ramă',
  'Video source': 'Sursa video',
  'OBS / LIVE Studio layer': 'Strat OBS / LIVE Studio',
  'Front camera / webcam': 'Camera frontală / webcam',
  'Rear camera': 'Camera din spate',
  'Horizontal position': 'Poziție orizontală',
  'Vertical position': 'Poziție verticală',
};

/** One of the host camera settings' words, in Romanian when `ro`. */
export const hostCameraWord = (text: string, ro = false): string =>
  (ro && HOST_CAMERA_RO[text]) || text;

/** Every word the host camera's window and controls show, in English and Romanian. */
const WORDS = {
  en: {
    demoHost: 'Demo host',
    editLayout: 'Edit camera layout',
    hostCamera: 'Host camera',
    device: 'Camera device',
    automatic: 'Automatic',
    camera: (n: number) => `Camera ${n}`,
    stop: 'Stop camera',
    start: 'Start camera',
    unavailable: 'Camera unavailable. Check this browser’s camera permission.',
    externalLayer: 'Use the external layer in OBS or LIVE Studio.',
    appliesHere: 'Camera changes apply to this broadcast.',
    choosePlacement: 'Choose a placement to enable the camera.',
    dragExternal:
      'Drag the camera to move it. Drag its corner handle to resize. On stream, place your camera layer beneath the game.',
    dragDevice:
      'Drag to move the camera or use its resize handle. Start camera to preview your device.',
  },
  ro: {
    demoHost: 'Gazdă de probă',
    editLayout: 'Așază camera',
    hostCamera: 'Camera ta',
    device: 'Camera folosită',
    automatic: 'Automat',
    camera: (n: number) => `Camera ${n}`,
    stop: 'Oprește camera',
    start: 'Pornește camera',
    unavailable: 'Camera nu e disponibilă. Verifică permisiunea browserului pentru cameră.',
    externalLayer: 'Folosește stratul extern din OBS sau LIVE Studio.',
    appliesHere: 'Modificările camerei se aplică acestui stream.',
    choosePlacement: 'Alege o poziție ca să pornești camera.',
    dragExternal:
      'Trage camera ca s-o muți. Trage de colțul ei ca s-o redimensionezi. Pe stream, pune stratul camerei sub joc.',
    dragDevice:
      'Trage camera ca s-o muți sau trage de colțul ei ca s-o redimensionezi. Pornește camera ca să vezi camera dispozitivului.',
  },
} as const;

/** The media stream belongs only to this browser. Call stop on hide, change of source or unmount. */
export function localHostVideo(
  video: HTMLVideoElement,
  changed: (status: 'off' | 'starting' | 'on' | 'unavailable') => void,
) {
  let generation = 0,
    stream: MediaStream | null = null;
  const stop = () => {
    generation++;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = null;
    video.srcObject = null;
    video.hidden = true;
    changed('off');
  };
  return {
    stop,
    async start(source: 'front' | 'rear', deviceId?: string) {
      stop();
      const version = generation;
      changed('starting');
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            ...(deviceId
              ? { deviceId: { exact: deviceId } }
              : { facingMode: { ideal: source === 'front' ? 'user' : 'environment' } }),
            width: { ideal: 720 },
            height: { ideal: 720 },
          },
        });
        if (version !== generation) {
          for (const track of media.getTracks()) track.stop();
          return;
        }
        stream = media;
        video.muted = true;
        video.playsInline = true;
        video.srcObject = media;
        await video.play();
        if (version !== generation) return;
        video.style.transform = source === 'front' ? 'scaleX(-1)' : 'none';
        video.hidden = false;
        media.getVideoTracks()[0]?.addEventListener(
          'ended',
          () => {
            if (version === generation) stop();
          },
          { once: true },
        );
        changed('on');
      } catch {
        if (generation === version) {
          stop();
          changed('unavailable');
        }
      }
    },
  };
}

function aperture({ x, y, w, h, radius: r }: CameraRect, width: number, height: number) {
  return `path(evenodd, "M0 0H${width}V${height}H0Z M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z")`;
}
/** Place the ring and optionally cut the same shape through the game picture. Parent and picture
 * must share the same unscaled bounds. A preview portrait only appears on a preview surface. */
export function mountHostCamera(
  parent: HTMLElement,
  options: {
    picture?: HTMLElement;
    preview?: boolean;
    /** Only this device's own camera can fill the window (nothing lies under the picture): it opens
     * when that camera starts, instead of showing viewers an empty hole. */
    deviceOnly?: boolean;
    portrait?: string;
    onEdit?: (camera: HostCamera) => void;
    onStatus?: (value: string) => void;
    /** Romanian words (default: the page's `<html lang>`). */
    ro?: boolean;
  } = {},
) {
  const ro = options.ro ?? pageIsRomanian();
  const t = WORDS[ro ? 'ro' : 'en'];
  const port = document.createElement('div'),
    video = document.createElement('video'),
    label = document.createElement('span');
  port.className = 'host-camera-window';
  port.hidden = true;
  Object.assign(port.style, {
    position: 'absolute',
    boxSizing: 'border-box',
    overflow: 'hidden',
    zIndex: '8',
    pointerEvents: 'none',
  });
  const portrait = options.preview && options.portrait ? document.createElement('div') : null;
  if (options.preview) {
    port.style.backgroundColor = '#233942';
    if (portrait) {
      Object.assign(portrait.style, {
        position: 'absolute',
        inset: '50% auto auto 50%',
        transform: 'translate(-50%, -50%)',
        backgroundImage: 'url("' + options.portrait + '")',
        backgroundSize: '300% 300%',
        backgroundPosition: '100% 100%',
      });
      port.append(portrait);
    }
    label.textContent = t.demoHost;
    Object.assign(label.style, {
      position: 'absolute',
      bottom: '5%',
      left: '50%',
      transform: 'translateX(-50%)',
      font: '600 16px system-ui',
      color: 'white',
      background: '#14222dd9',
      borderRadius: '16px',
      padding: '2px 8px',
      whiteSpace: 'nowrap',
    });
  }
  video.hidden = true;
  Object.assign(video.style, { width: '100%', height: '100%', objectFit: 'cover' });
  port.append(video, label);
  parent.append(port);
  let on = false;
  const local = localHostVideo(video, (status) => {
    on = status === 'on';
    if (options.deviceOnly) draw();
    label.hidden = status === 'on';
    if (portrait) portrait.hidden = status === 'on';
    options.onStatus?.(status);
  });
  let current = defaultHostCamera(),
    draft: HostCamera | null = null,
    editable = true;
  const editor =
    options.preview && options.onEdit
      ? cameraEditor(
          parent,
          () => current,
          (next) => {
            draft = next;
            draw();
          },
          (next) => {
            current = next;
            options.onEdit?.(next);
            draw();
          },
          { ro },
        )
      : null;
  const original = options.picture?.style.clipPath ?? '';
  function draw() {
    const width = parent.clientWidth,
      height = parent.clientHeight,
      rect = options.deviceOnly && !on ? null : hostCameraRect(draft ?? current, width, height);
    editor?.draw(rect, editable);
    port.hidden = !rect;
    if (options.picture)
      options.picture.style.clipPath = rect ? aperture(rect, width, height) : original;
    if (!rect) return;
    const { x, y, w, h, radius } = rect;
    if (portrait) portrait.style.width = portrait.style.height = Math.max(w, h) + 'px';
    Object.assign(port.style, {
      left: x + 'px',
      top: y + 'px',
      width: w + 'px',
      height: h + 'px',
      borderRadius: radius + 'px',
      border:
        current.frame === 'none'
          ? 'none'
          : Math.max(1, width / 270) +
            'px solid ' +
            (current.frame === 'gold' ? '#ebc781' : '#fff'),
      boxShadow:
        current.frame === 'none' ? 'none' : '0 0 0 ' + Math.max(0.5, width / 720) + 'px #1f2839',
    });
  }
  const observer = new ResizeObserver(draw);
  observer.observe(parent);
  const set = (settings: HostCamera) => {
    if (settings.position === 'off' || current.source !== settings.source) {
      editor?.cancel();
      local.stop();
    }
    current = settings;
    draw();
  };
  const hide = () => local.stop();
  window.addEventListener('pagehide', hide);
  return {
    set,
    editing(enabled: boolean) {
      if (!enabled) editor?.cancel();
      editable = enabled;
      draw();
    },
    start: (deviceId?: string) => {
      if (current.source !== 'external' && current.position !== 'off')
        return local.start(current.source, deviceId);
    },
    stop: local.stop,
    destroy() {
      observer.disconnect();
      window.removeEventListener('pagehide', hide);
      local.stop();
      editor?.destroy();
      port.remove();
      if (options.picture) options.picture.style.clipPath = original;
    },
  };
}

export function previewHostCamera(gameId: string): HostCamera {
  try {
    const saved = HostCameraSchema.safeParse(
      JSON.parse(localStorage.getItem('crowdarc.camera.' + gameId) ?? 'null'),
    );
    if (saved.success) return saved.data;
  } catch {}
  return defaultHostCamera(gameId);
}
export function savePreviewHostCamera(gameId: string, camera: HostCamera) {
  try {
    localStorage.setItem('crowdarc.camera.' + gameId, JSON.stringify(camera));
  } catch {}
}
/** Local practice controls. Only placement preferences are stored; devices and streams stay local. */
export function cameraControls(
  parent: HTMLElement,
  gameId: string,
  onChange: (c: HostCamera) => void,
  onDevice: (start: boolean, device?: string) => void,
  options: {
    initial?: HostCamera;
    broadcast?: boolean;
    previewSlot?: HTMLElement;
    editing?: (enabled: boolean) => void;
    /** Romanian words (default: the page's `<html lang>`). */
    ro?: boolean;
  } = {},
) {
  const ro = options.ro ?? pageIsRomanian();
  const t = WORDS[ro ? 'ro' : 'en'];
  let current = options.initial ?? previewHostCamera(gameId),
    status = 'off';
  const details = document.createElement('details'),
    summary = document.createElement('summary'),
    grid = document.createElement('div');
  details.className = 'host-camera-controls';
  summary.textContent = options.previewSlot ? t.editLayout : t.hostCamera;
  details.append(summary);
  if (options.previewSlot) details.append(options.previewSlot);
  details.append(grid);
  Object.assign(details.style, {
    gridColumn: '1 / -1',
    textAlign: 'left',
    fontFamily: 'system-ui',
  });
  Object.assign(grid.style, { display: 'grid', gap: '8px', padding: '8px' });
  const device = document.createElement('button');
  device.type = 'button';
  const picker = document.createElement('select'),
    devices = document.createElement('label');
  devices.textContent = t.device;
  devices.append(picker);
  picker.add(new Option(t.automatic, ''));
  let alive = true,
    enumeration = 0;
  async function refreshDevices() {
    const n = ++enumeration;
    try {
      const list = await navigator.mediaDevices?.enumerateDevices();
      if (!alive || n !== enumeration) return;
      const previous = picker.value;
      picker.replaceChildren(new Option(t.automatic, ''));
      for (const d of list ?? [])
        if (d.kind === 'videoinput' && d.deviceId)
          picker.add(new Option(d.label || t.camera(picker.options.length), d.deviceId));
      if ([...picker.options].some((o) => o.value === previous)) picker.value = previous;
      devices.hidden =
        current.source === 'external' || current.position === 'off' || picker.options.length === 1;
    } catch {
      devices.hidden = true;
    }
  }
  const expanded = () => {
    if (details.open && current.source !== 'external') void refreshDevices();
  };
  details.addEventListener('toggle', () => {
    options.editing?.(details.open);
    expanded();
  });
  options.editing?.(false);
  navigator.mediaDevices?.addEventListener('devicechange', expanded);
  picker.onchange = () => {
    if (status === 'on') onDevice(true, picker.value);
  };
  const feedback = document.createElement('small');
  feedback.setAttribute('role', 'status');
  const help = document.createElement('small');
  const renderFields: Array<() => void> = [];
  const sync = () => {
    for (const render of renderFields) render();
    device.hidden = current.position === 'off' || current.source === 'external';
    device.disabled = status === 'starting';
    device.textContent = status === 'on' ? t.stop : t.start;
    feedback.textContent = status === 'unavailable' ? t.unavailable : '';
    devices.hidden =
      current.source === 'external' || current.position === 'off' || picker.options.length === 1;
    help.textContent = options.broadcast
      ? current.source === 'external'
        ? t.externalLayer
        : t.appliesHere
      : current.position === 'off'
        ? t.choosePlacement
        : current.source === 'external'
          ? t.dragExternal
          : t.dragDevice;
  };
  const apply = (next: HostCamera) => {
    current = next;
    if (!options.broadcast) savePreviewHostCamera(gameId, next);
    onChange(next);
    sync();
  };
  hostCameraFields.forEach((f, i) => {
    const key = hostCameraProperties[i]!,
      label = document.createElement('label');
    Object.assign(label.style, { display: 'grid', gap: '3px', margin: '0' });
    label.textContent = hostCameraWord(f.label, ro);
    const input =
      f.type === 'number' ? document.createElement('input') : document.createElement('select');
    let percentage: HTMLOutputElement | undefined;
    if (input instanceof HTMLInputElement && f.type === 'number') {
      input.type = 'range';
      input.min = String(f.min);
      input.max = String(f.max);
      input.step = String(f.step);
      percentage = document.createElement('output');
      percentage.value = current.size + '%';
    } else if (input instanceof HTMLSelectElement && f.type === 'choice') {
      for (const op of f.options) input.add(new Option(hostCameraWord(op.label, ro), op.value));
    }
    input.setAttribute('aria-label', hostCameraWord(f.label, ro));
    renderFields.push(() => {
      input.value = String(current[key] ?? f.default);
      if (percentage) percentage.value = input.value + '%';
      if (key === 'x' || key === 'y')
        label.style.display = current.position === 'custom' ? 'grid' : 'none';
    });
    label.append(input);
    if (percentage) label.append(percentage);
    grid.append(label);
    input.addEventListener(input instanceof HTMLInputElement ? 'input' : 'change', () => {
      const next = { ...current, [key]: f.type === 'number' ? Number(input.value) : input.value };
      if (key === 'source') {
        picker.value = '';
      }
      apply(next);
      if (key === 'source') expanded();
    });
  });
  device.onclick = () => onDevice(status !== 'on', picker.value);
  grid.append(devices, device, feedback, help);
  parent.append(details);
  if (!options.broadcast) onChange(current);
  sync();
  return {
    apply,
    set(value: HostCamera) {
      current = value;
      sync();
    },
    status(value: string) {
      status = value;
      sync();
      if (value === 'on') void refreshDevices();
    },
    destroy() {
      alive = false;
      navigator.mediaDevices?.removeEventListener('devicechange', expanded);
      details.remove();
    },
  };
}
