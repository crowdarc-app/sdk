import { z } from 'zod';
import type { Setting, SettingValues } from './settings.ts';

export const HostCameraSchema = z.strictObject({
  position: z.enum(['off', 'right', 'left', 'bottom-right', 'bottom-left', 'custom']),
  x: z.number().min(0).max(100).optional(),
  y: z.number().min(0).max(100).optional(),
  size: z.number().int().min(12).max(28),
  shape: z.enum(['circle', 'rounded', 'portrait']),
  frame: z.enum(['gold', 'light', 'none']),
  source: z.enum(['external', 'front', 'rear']),
});
export type HostCamera = z.infer<typeof HostCameraSchema>;
export const defaultHostCamera = (gameId = ''): HostCamera => ({
  position: gameId === 'vant-de-colind' ? 'right' : 'off',
  size: 19,
  shape: 'circle',
  frame: 'gold',
  source: 'external',
});

const option = (value: string, label: string) => ({ value, label });
export const hostCameraFields: readonly Setting[] = [
  {
    key: 'hostCamera',
    group: 'Host camera',
    label: 'Camera placement',
    type: 'choice',
    display: 'list',
    default: 'off',
    options: [
      option('off', 'Off'),
      option('right', 'Top right'),
      option('left', 'Top left'),
      option('bottom-right', 'Bottom right'),
      option('bottom-left', 'Bottom left'),
      option('custom', 'Free placement'),
    ],
  },
  {
    key: 'hostCameraSize',
    group: 'Host camera',
    label: 'Window width',
    type: 'number',
    default: 19,
    min: 12,
    max: 28,
    step: 1,
    unit: '%',
    display: 'slider',
  },
  {
    key: 'hostCameraShape',
    group: 'Host camera',
    label: 'Window shape',
    type: 'choice',
    display: 'list',
    default: 'circle',
    options: [
      option('circle', 'Circle'),
      option('rounded', 'Wide rounded rectangle'),
      option('portrait', 'Portrait'),
    ],
  },
  {
    key: 'hostCameraFrame',
    group: 'Host camera',
    label: 'Frame style',
    type: 'choice',
    display: 'list',
    default: 'gold',
    options: [
      option('gold', 'Gold rim'),
      option('light', 'White rim'),
      option('none', 'Borderless'),
    ],
  },
  {
    key: 'hostCameraSource',
    group: 'Host camera',
    label: 'Video source',
    type: 'choice',
    display: 'list',
    default: 'external',
    options: [
      option('external', 'OBS / LIVE Studio layer'),
      option('front', 'Front camera / webcam'),
      option('rear', 'Rear camera'),
    ],
    help: 'In OBS or LIVE Studio put your camera under the game. For a device camera open Browser LIVE or Mobile LIVE and turn on the camera there.',
  },
  ...(['x', 'y'] as const).map((axis) => ({
    key: axis === 'x' ? 'hostCameraX' : 'hostCameraY',
    group: 'Host camera',
    label: axis === 'x' ? 'Horizontal position' : 'Vertical position',
    type: 'number' as const,
    display: 'slider' as const,
    min: 0,
    max: 100,
    step: 0.1,
    default: 50,
    unit: '%',
  })),
];
export const hostCameraProperties = [
  'position',
  'size',
  'shape',
  'frame',
  'source',
  'x',
  'y',
] as const;

// A builder may already own a key. Resolve the platform field exactly as the registry added it.
export function hostCameraFieldKey(fields: readonly Setting[], property: keyof HostCamera) {
  const reference = hostCameraFields[hostCameraProperties.indexOf(property)]!;
  return fields.findLast(
    (field) => field.group === reference.group && field.label === reference.label,
  )?.key;
}
/** Only the fields changed by the on-preview layout editor. Leave other host and game settings intact. */
export function hostCameraLayoutValues(
  camera: HostCamera,
  fields: readonly Setting[],
): SettingValues {
  const values: SettingValues = {};
  hostCameraProperties.forEach((key) => {
    if (key !== 'position' && key !== 'size' && key !== 'x' && key !== 'y') return;
    const field = hostCameraFieldKey(fields, key);
    const value = camera[key];
    if (field && value !== undefined) values[field] = value;
  });
  return values;
}

// Published games can already own any of these keys. Preserve their original values and place
// the platform controls under distinct keys. Vânt de Colind shipped with the same position IDs.
export function withHostCamera(fields: readonly Setting[], gameId = ''): Setting[] {
  const result = [...fields];
  for (const field of hostCameraFields) {
    const index = result.findIndex((f) => f.key === field.key);
    if (gameId === 'vant-de-colind' && field.key === 'hostCamera' && index >= 0) {
      result[index] = { ...field, default: 'right' } as Setting;
      continue;
    }
    let key = field.key;
    for (let n = 2; result.some((f) => f.key === key); n++) key = field.key + n;
    result.push({ ...field, key });
  }
  return result;
}
export function readHostCamera(
  values: Readonly<Record<string, unknown>>,
  gameId = '',
  fields: readonly Setting[] = hostCameraFields,
): HostCamera {
  const defaults = defaultHostCamera(gameId);
  const result = { ...defaults };
  hostCameraProperties.forEach((key) => {
    if ((key === 'x' || key === 'y') && result.position !== 'custom') return;
    const actual = hostCameraFieldKey(fields, key);
    const parsed = HostCameraSchema.shape[key].safeParse(actual && values[actual]);
    if (parsed.success && parsed.data !== undefined) Object.assign(result, { [key]: parsed.data });
  });
  return result;
}

export type CameraRect = { x: number; y: number; w: number; h: number; radius: number };
/** Presets use the LIVE safe area. Custom coordinates cover the full frame and keep the window inside it. */
export function hostCameraRect(camera: HostCamera, width = 1080, height = 1920): CameraRect | null {
  if (camera.position === 'off') return null;
  const w = (width * camera.size) / 100;
  const h = w * (camera.shape === 'rounded' ? 0.75 : camera.shape === 'portrait' ? 1.25 : 1);
  const right = camera.position.endsWith('right'),
    bottom = camera.position.startsWith('bottom');
  return {
    x:
      camera.position === 'custom'
        ? ((width - w) * (camera.x ?? 50)) / 100
        : right
          ? width * 0.865 - w
          : width * 0.135,
    y:
      camera.position === 'custom'
        ? ((height - h) * (camera.y ?? 50)) / 100
        : bottom
          ? height - (640 * width) / 1080 - h
          : (240 * width) / 1080,
    w,
    h,
    radius: camera.shape === 'circle' ? w / 2 : Math.min(w, h) * 0.15,
  };
}

/** Position a camera by its top-left in preview pixels, clamped to available travel on each axis. */
export function placeHostCamera(
  camera: HostCamera,
  left: number,
  top: number,
  width = 1080,
  height = 1920,
): HostCamera {
  const custom: HostCamera = { ...camera, position: 'custom' };
  const rect = hostCameraRect(custom, width, height)!;
  const percent = (offset: number, travel: number) =>
    travel > 0 ? Math.round(Math.max(0, Math.min(1, offset / travel)) * 1000) / 10 : 0;
  return { ...custom, x: percent(left, width - rect.w), y: percent(top, height - rect.h) };
}
