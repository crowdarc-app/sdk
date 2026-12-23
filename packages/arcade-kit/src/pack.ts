import { z } from 'zod';
import type { GlbFacts } from './files.ts';

/**
 * The art pack format (ADR-030): a folder `packs/<pack-id>/` with a `pack.json` and its files.
 * The game-art session delivers packs in it and every arcade game draws with it, so the fields of
 * format 1 never change meaning; new fields are optional.
 *
 * ```json
 * { "id": "race", "version": 1, "note": "one line on the style",
 *   "images": {
 *     "racer-1": { "file": "racer-1.webp", "w": 256, "h": 256, "anchor": [0.5, 0.5] },
 *     "dancer-a-spin": { "file": "dancer-a-spin.webp", "w": 2048, "h": 256, "anchor": [0.5, 1],
 *                        "frames": 8, "fps": 12 } },
 *   "backgrounds": { "track": { "file": "track.webp", "w": 1080, "h": 1920, "parallax": 0.3 } },
 *   "sounds": { "loop-a": { "file": "loop-a.mp3", "bpm": 120, "loop": true, "seconds": 64 } } }
 * ```
 *
 * - Animated images are horizontal strips of `frames` equal frames.
 * - Images are WebP (alpha where needed): sprites at most 512 px per frame side, backgrounds
 *   1080 px wide. Sounds are MP3. A pack's images total at most 6 MB.
 * - Ids and keys match `[a-z0-9-]`; files are plain names in the pack's folder (no paths).
 *
 * Pure (no DOM, no Pixi): the browser loader is `@platform/arcade-kit/pixi`, the file checks for
 * a pack folder on disk are `@platform/arcade-kit/node`.
 */

export const PACK_FORMAT = 1;

export const PACK_LIMITS = {
  /** Longest side of one sprite frame, in pixels. */
  spriteFrame: 512,
  maxFrames: 64,
  /** Backgrounds are exactly this wide (the design frame). */
  backgroundWidth: 1080,
  /** Tallest background: three screens, for a track that scrolls. */
  backgroundMaxHeight: 5760,
  /** All of a pack's image files together. */
  imageBytes: 6 * 1024 * 1024,
  /** All of a pack's sound files together. */
  soundBytes: 16 * 1024 * 1024,
  /** `pack.json` itself. */
  jsonBytes: 64 * 1024,
  images: 160,
  backgrounds: 16,
  /** Standalone 3D material maps, still subject to aggregate image and runtime budgets. */
  maps: 16,
  mapSide: 2048,
  sounds: 24,
  /** 3D models (`.glb`, ADR-041): how many a pack names. */
  models: 32,
  /** One `.glb` file. */
  modelBytes: 4 * 1024 * 1024,
  /** All of a pack's `.glb` files together (a game's models: 8 MB desktop, 4 MB phone). */
  modelsBytes: 8 * 1024 * 1024,
  /** Longest side of a texture inside a model. */
  modelTextureSide: 2048,
  /** GPU memory of one model's textures (RGBA with mipmaps). */
  modelTextureBytes: 16 * 1024 * 1024,
  /** Triangles in one model (low poly: crowds of them are drawn). */
  modelTriangles: 100_000,
  /** GPU memory of all of a pack's model textures together (a phone holds 48 MB in all). */
  modelsTextureBytes: 24 * 1024 * 1024,
  /** Bones in one model's skins (more is slow to animate on a phone). */
  modelJoints: 96,
} as const;

const KEY = /^[a-z0-9-]{1,48}$/;
const KEY_HELP = 'use only a-z, 0-9 and - (at most 48)';

const Key = z.string().regex(KEY, KEY_HELP);

const fileName = (ext: 'webp' | 'mp3' | 'glb') =>
  z
    .string()
    .regex(
      new RegExp(`^[a-z0-9-]{1,64}\\.${ext}$`),
      `a .${ext} file in the pack's folder: a-z, 0-9 and - before ".${ext}", no folders`,
    );

const Unit = z.number().min(0).max(1);

export const PackImageSchema = z.strictObject({
  file: fileName('webp'),
  /** Width of the whole file (all frames of a strip). */
  w: z
    .number()
    .int()
    .min(1)
    .max(PACK_LIMITS.spriteFrame * PACK_LIMITS.maxFrames),
  h: z.number().int().min(1).max(PACK_LIMITS.spriteFrame),
  /** Where the image is pinned, as a share of one frame: [0.5, 0.5] is its middle. */
  anchor: z.tuple([Unit, Unit]).optional(),
  /** A horizontal strip of this many equal frames. */
  frames: z.number().int().min(1).max(PACK_LIMITS.maxFrames).optional(),
  fps: z.number().min(1).max(60).optional(),
  /** Optional: false plays a strip once and holds its last frame (default: loops). */
  loop: z.boolean().optional(),
  /** Optional: design pixels per image pixel (default 1). */
  scale: z.number().min(0.1).max(4).optional(),
});

export const PackBackgroundSchema = z.strictObject({
  file: fileName('webp'),
  w: z.number().int(),
  h: z.number().int().min(1).max(PACK_LIMITS.backgroundMaxHeight),
  /** How much it moves with the camera: 0 stays put, 1 moves with the world. */
  parallax: Unit.optional(),
  /** Optional: `y` tiles it vertically (a track that scrolls). */
  repeat: z.enum(['none', 'y']).optional(),
});

/** What a sound's licence allows (ADR-040): only `owned` and `licensed` sounds are ever played. */
export const SOUND_RIGHTS = ['owned', 'licensed', 'unconfirmed'] as const;
export type SoundRights = (typeof SOUND_RIGHTS)[number];

/** Whether the kit may play a sound with these rights on a LIVE. */
export const soundCleared = (rights: SoundRights): boolean =>
  rights === 'owned' || rights === 'licensed';

/** The same rights for any pack file that may be refused: sounds (ADR-040) and models (ADR-041). */
export const ASSET_RIGHTS = SOUND_RIGHTS;
export type AssetRights = SoundRights;
export const assetCleared = soundCleared;

export const PackSoundSchema = z.strictObject({
  file: fileName('mp3'),
  bpm: z.number().min(40).max(240).optional(),
  loop: z.boolean().optional(),
  seconds: z.number().positive().max(600).optional(),
  /** Optional: seconds from the start of the file to the first beat. */
  beatOffset: z.number().min(0).max(10).optional(),
  /** Optional: 0..1, how loud next to the platform's sounds (default 1). */
  volume: Unit.optional(),
  /**
   * Optional: whether CrowdArc may play it on a LIVE (ADR-040). `owned`: made by CrowdArc (in
   * code, say); `licensed`: a licence that covers commercial use on TikTok LIVE is confirmed in
   * writing; `unconfirmed` (the default): not yet, and the kit never plays it.
   */
  rights: z.enum(SOUND_RIGHTS).optional(),
});

/**
 * A 3D model (ADR-041): a binary glTF 2.0 file (`.glb`) with everything inside it (buffers and
 * textures, PNG, JPEG or WebP). Only `owned` (made by CrowdArc: in code, or generated with the
 * owner's tools) and `licensed` (a paid licence, or CC0 / CC-BY with its source, author and licence
 * recorded in the pack's README.md) models are loaded; `unconfirmed`, the default, never is.
 */
export const PackModelSchema = z.strictObject({
  file: fileName('glb'),
  rights: z.enum(ASSET_RIGHTS).optional(),
  /** Optional: world units per model unit (default 1). */
  scale: z.number().min(0.001).max(1000).optional(),
  /** Optional: one line on what it is (never shown on stream). */
  note: z.string().max(200).optional(),
});

/** WebP material inputs. Color maps need an sRGB decode, data maps must remain linear. */
export const PackMapSchema = z.strictObject({
  file: fileName('webp'),
  w: z.int().positive().max(PACK_LIMITS.mapSide),
  h: z.int().positive().max(PACK_LIMITS.mapSide),
  usage: z.enum(['color', 'data']),
  rights: z.enum(ASSET_RIGHTS),
});
export type PackMap = z.infer<typeof PackMapSchema> & { key: string };

export const PackSchema = z.strictObject({
  id: Key,
  /** The pack's own revision: bump it when its art changes. */
  version: z.number().int().min(1),
  note: z.string().max(200).optional(),
  /** Optional: the pack.json format (only 1 exists). */
  format: z.literal(PACK_FORMAT).optional(),
  /** Optional: who or what made the art and music (shown nowhere on stream). */
  credits: z.string().max(400).optional(),
  images: z.record(Key, PackImageSchema).optional(),
  backgrounds: z.record(Key, PackBackgroundSchema).optional(),
  maps: z.record(Key, PackMapSchema).optional(),
  sounds: z.record(Key, PackSoundSchema).optional(),
  /** Optional: 3D models for `arcade3d` games (ADR-041). */
  models: z.record(Key, PackModelSchema).optional(),
});

export type PackJson = z.infer<typeof PackSchema>;

/** An image with its defaults filled in. */
export interface PackImage {
  key: string;
  file: string;
  w: number;
  h: number;
  /** One frame's size. */
  frameW: number;
  frameH: number;
  anchor: readonly [number, number];
  frames: number;
  fps: number;
  loop: boolean;
  scale: number;
}

export interface PackBackground {
  key: string;
  file: string;
  w: number;
  h: number;
  parallax: number;
  repeat: 'none' | 'y';
}

export interface PackSound {
  key: string;
  file: string;
  bpm: number | null;
  loop: boolean;
  seconds: number | null;
  beatOffset: number;
  volume: number;
  /** `unconfirmed` unless the pack says otherwise: never played (ADR-040). */
  rights: SoundRights;
}

export interface PackModel {
  key: string;
  file: string;
  /** `unconfirmed` unless the pack says otherwise: never loaded (ADR-041). */
  rights: AssetRights;
  scale: number;
  note: string;
}

export interface Pack {
  id: string;
  version: number;
  note: string;
  images: Readonly<Record<string, PackImage>>;
  backgrounds: Readonly<Record<string, PackBackground>>;
  maps?: Readonly<Record<string, PackMap>>;
  sounds: Readonly<Record<string, PackSound>>;
  models: Readonly<Record<string, PackModel>>;
}

export interface PackProblem {
  /** Where: `images.racer-1.w`, `(pack)`, or a file name. */
  at: string;
  message: string;
}

export type PackResult = { ok: true; pack: Pack } | { ok: false; problems: PackProblem[] };

const DEFAULT_FPS = 12;

/**
 * Check a `pack.json` (already parsed from JSON) and fill in its defaults, or say what is wrong in
 * words the art's maker can act on. `expectId`: the folder the pack was asked for by.
 */
export function parsePack(input: unknown, expectId?: string): PackResult {
  let size = 0;
  try {
    size = JSON.stringify(input)?.length ?? 0;
  } catch {
    return { ok: false, problems: [{ at: '(pack)', message: 'not plain JSON' }] };
  }
  if (size > PACK_LIMITS.jsonBytes)
    return {
      ok: false,
      problems: [
        { at: '(pack)', message: `too big: ${size} bytes, at most ${PACK_LIMITS.jsonBytes}` },
      ],
    };
  const parsed = PackSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => ({
        at: i.path.length > 0 ? i.path.join('.') : '(pack)',
        message: i.message,
      })),
    };
  const json = parsed.data;
  const problems: PackProblem[] = [];
  if (expectId !== undefined && json.id !== expectId)
    problems.push({ at: 'id', message: `is "${json.id}" but the folder is "${expectId}"` });

  const images: Record<string, PackImage> = {};
  const imageEntries = Object.entries(json.images ?? {});
  if (imageEntries.length > PACK_LIMITS.images)
    problems.push({ at: 'images', message: `at most ${PACK_LIMITS.images} images` });
  for (const [key, img] of imageEntries) {
    const frames = img.frames ?? 1;
    const at = `images.${key}`;
    if (img.w % frames !== 0) {
      problems.push({
        at: `${at}.w`,
        message: `${img.w} px does not split into ${frames} equal frames`,
      });
      continue;
    }
    const frameW = img.w / frames;
    if (frameW > PACK_LIMITS.spriteFrame)
      problems.push({
        at: `${at}.w`,
        message: `one frame is ${frameW} px wide, at most ${PACK_LIMITS.spriteFrame}`,
      });
    images[key] = {
      key,
      file: img.file,
      w: img.w,
      h: img.h,
      frameW,
      frameH: img.h,
      anchor: img.anchor ?? [0.5, 0.5],
      frames,
      fps: img.fps ?? DEFAULT_FPS,
      loop: img.loop ?? true,
      scale: img.scale ?? 1,
    };
  }

  const backgrounds: Record<string, PackBackground> = {};
  const bgEntries = Object.entries(json.backgrounds ?? {});
  if (bgEntries.length > PACK_LIMITS.backgrounds)
    problems.push({ at: 'backgrounds', message: `at most ${PACK_LIMITS.backgrounds} backgrounds` });
  for (const [key, bg] of bgEntries) {
    if (bg.w !== PACK_LIMITS.backgroundWidth)
      problems.push({
        at: `backgrounds.${key}.w`,
        message: `backgrounds are ${PACK_LIMITS.backgroundWidth} px wide, not ${bg.w}`,
      });
    backgrounds[key] = {
      key,
      file: bg.file,
      w: bg.w,
      h: bg.h,
      parallax: bg.parallax ?? 0,
      repeat: bg.repeat ?? 'none',
    };
  }

  const maps: Record<string, PackMap> = {};
  const textures = Object.entries(json.maps ?? {});
  if (textures.length > PACK_LIMITS.maps)
    problems.push({ at: 'maps', message: `at most ${PACK_LIMITS.maps} maps` });
  const imageFiles = new Set(
    [...Object.values(images), ...Object.values(backgrounds)].map((i) => i.file),
  );
  for (const [key, info] of textures) {
    // All three share the art lookup and texture budget. Prevent accidental
    // use of the wrong transfer curve or double use of a budget reservation.
    if (Object.hasOwn(images, key) || Object.hasOwn(backgrounds, key) || imageFiles.has(info.file))
      problems.push({
        at: `maps.${key}`,
        message: 'map key and file must be unique among textures',
      });
    imageFiles.add(info.file);
    maps[key] = { key, ...info };
  }

  const sounds: Record<string, PackSound> = {};
  const soundEntries = Object.entries(json.sounds ?? {});
  if (soundEntries.length > PACK_LIMITS.sounds)
    problems.push({ at: 'sounds', message: `at most ${PACK_LIMITS.sounds} sounds` });
  for (const [key, s] of soundEntries)
    sounds[key] = {
      key,
      file: s.file,
      bpm: s.bpm ?? null,
      loop: s.loop ?? false,
      seconds: s.seconds ?? null,
      beatOffset: s.beatOffset ?? 0,
      volume: s.volume ?? 1,
      rights: s.rights ?? 'unconfirmed',
    };

  const models: Record<string, PackModel> = {};
  const modelEntries = Object.entries(json.models ?? {});
  if (modelEntries.length > PACK_LIMITS.models)
    problems.push({ at: 'models', message: `at most ${PACK_LIMITS.models} models` });
  for (const [key, m] of modelEntries)
    models[key] = {
      key,
      file: m.file,
      rights: m.rights ?? 'unconfirmed',
      scale: m.scale ?? 1,
      note: m.note ?? '',
    };

  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    pack: {
      id: json.id,
      version: json.version,
      note: json.note ?? '',
      images,
      backgrounds,
      ...(textures.length && { maps }),
      sounds,
      models,
    },
  };
}

/** What is known about one file of a pack folder (from disk, or a test). */
export interface PackFileInfo {
  bytes: number;
  /** For a `.webp`: its size read from the file's header, or null when it is not a WebP. */
  webp?: { w: number; h: number } | null;
  /** For a `.mp3`: whether it starts like an MP3. */
  mp3?: boolean;
  /** For a `.glb`: what its header and JSON say (`glbInfo`), or a string saying why it is not one. */
  glb?: GlbInfo | string;
}

/**
 * The files of a pack against its `pack.json`: every file there, images the size they say, all
 * images within 6 MB. Pure: `files` maps a file name to what was read from it.
 */
export function packFileProblems(
  pack: Pack,
  files: ReadonlyMap<string, PackFileInfo>,
): PackProblem[] {
  const problems: PackProblem[] = [];
  const pictures = new Map<string, { w: number; h: number; at: string }>();
  for (const img of Object.values(pack.images))
    pictures.set(img.file, { w: img.w, h: img.h, at: `images.${img.key}` });
  for (const bg of Object.values(pack.backgrounds))
    pictures.set(bg.file, { w: bg.w, h: bg.h, at: `backgrounds.${bg.key}` });

  for (const map of Object.values(pack.maps ?? {}))
    pictures.set(map.file, { w: map.w, h: map.h, at: `maps.${map.key}` });
  let imageBytes = 0;
  for (const [file, want] of pictures) {
    const info = files.get(file);
    if (!info) {
      problems.push({ at: want.at, message: `${file} is not in the pack's folder` });
      continue;
    }
    imageBytes += info.bytes;
    if (!info.webp) {
      problems.push({ at: file, message: 'is not a WebP image' });
      continue;
    }
    if (info.webp.w !== want.w || info.webp.h !== want.h)
      problems.push({
        at: want.at,
        message: `${file} is ${info.webp.w} × ${info.webp.h} px, pack.json says ${want.w} × ${want.h}`,
      });
  }
  if (imageBytes > PACK_LIMITS.imageBytes)
    problems.push({
      at: '(pack)',
      message: `images total ${mb(imageBytes)} MB, at most ${mb(PACK_LIMITS.imageBytes)} MB`,
    });

  let soundBytes = 0;
  for (const s of Object.values(pack.sounds)) {
    const info = files.get(s.file);
    if (!info) {
      problems.push({ at: `sounds.${s.key}`, message: `${s.file} is not in the pack's folder` });
      continue;
    }
    soundBytes += info.bytes;
    if (info.mp3 === false) problems.push({ at: s.file, message: 'is not an MP3' });
  }
  if (soundBytes > PACK_LIMITS.soundBytes)
    problems.push({
      at: '(pack)',
      message: `sounds total ${mb(soundBytes)} MB, at most ${mb(PACK_LIMITS.soundBytes)} MB`,
    });

  let modelBytes = 0;
  let modelGpu = 0;
  for (const m of Object.values(pack.models)) {
    const at = `models.${m.key}`;
    const info = files.get(m.file);
    if (!info) {
      problems.push({ at, message: `${m.file} is not in the pack's folder` });
      continue;
    }
    modelBytes += info.bytes;
    if (info.bytes > PACK_LIMITS.modelBytes)
      problems.push({
        at: m.file,
        message: `is ${mb(info.bytes)} MB, at most ${mb(PACK_LIMITS.modelBytes)} MB per model`,
      });
    if (info.glb === undefined) continue;
    if (typeof info.glb === 'string') {
      problems.push({ at: m.file, message: info.glb });
      continue;
    }
    for (const message of glbProblems(info.glb)) problems.push({ at: m.file, message });
    for (const t of info.glb.textures) modelGpu += mipTextureBytes(t.w, t.h);
  }
  if (modelGpu > PACK_LIMITS.modelsTextureBytes)
    problems.push({
      at: '(pack)',
      message: `models' textures take ${mb(modelGpu)} MB on the GPU, at most ${mb(PACK_LIMITS.modelsTextureBytes)} MB: use 1024 px textures, or share one set`,
    });
  if (modelBytes > PACK_LIMITS.modelsBytes)
    problems.push({
      at: '(pack)',
      message: `models total ${mb(modelBytes)} MB, at most ${mb(PACK_LIMITS.modelsBytes)} MB`,
    });
  return problems;
}

/** What the checker reads from a `.glb` (`glbInfo` in files.ts). */
export type GlbInfo = GlbFacts;

/**
 * The glTF extensions the kit's loader handles (ADR-041): Meshopt compression (its decoder is
 * bundled), WebP textures, quantized meshes and the common material extensions. Not Draco or
 * KTX2/Basis: they need decoder files and workers the stream pages do not load.
 */
export const GLB_EXTENSIONS: readonly string[] = [
  'EXT_meshopt_compression',
  'EXT_texture_webp',
  'KHR_materials_clearcoat',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_sheen',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_unlit',
  'KHR_mesh_quantization',
  'KHR_meshopt_compression',
  'KHR_texture_transform',
];

/** GPU bytes of a texture once uploaded with its mipmaps (RGBA). */
export const mipTextureBytes = (w: number, h: number) => Math.ceil((w * h * 4 * 4) / 3);

/** One line on a model, for the checker's report: size, triangles, textures, bones, clips. */
export function glbSummary(g: GlbInfo): string {
  const side = g.textures.reduce((m, t) => Math.max(m, t.w, t.h), 0);
  const gpu = g.textures.reduce((a, t) => a + mipTextureBytes(t.w, t.h), 0);
  const parts = [
    `${mb(g.bytes)} MB`,
    `${g.triangles.toLocaleString('en-US')} triangles`,
    g.textures.length > 0
      ? `${g.textures.length} texture(s) up to ${side} px (${mb(gpu)} MB on the GPU)`
      : 'no textures',
    g.meshopt ? 'meshopt' : 'not compressed',
  ];
  if (g.joints > 0) parts.push(`${g.joints} bones`);
  if (g.clips.length > 0) parts.push(`clips: ${g.clips.join(', ')}`);
  return parts.join(', ');
}

/** What is wrong with a model, in words its maker can act on. */
export function glbProblems(g: GlbInfo): string[] {
  const out: string[] = [];
  for (const ext of g.required)
    if (!GLB_EXTENSIONS.includes(ext))
      out.push(
        `needs the glTF extension ${ext}, which the kit cannot load (compress with meshopt, not draco; WebP textures, not KTX2)`,
      );
  if (g.external > 0)
    out.push('points to files outside itself: embed every buffer and texture in the .glb');
  if (g.unreadable > 0) out.push(`${g.unreadable} texture(s) are not PNG, JPEG or WebP`);
  let gpu = 0;
  for (const t of g.textures) {
    gpu += mipTextureBytes(t.w, t.h);
    if (Math.max(t.w, t.h) > PACK_LIMITS.modelTextureSide)
      out.push(
        `a texture is ${t.w} × ${t.h} px, at most ${PACK_LIMITS.modelTextureSide} px per side`,
      );
  }
  if (gpu > PACK_LIMITS.modelTextureBytes)
    out.push(
      `its textures take ${mb(gpu)} MB on the GPU, at most ${mb(PACK_LIMITS.modelTextureBytes)} MB`,
    );
  if (g.triangles > PACK_LIMITS.modelTriangles)
    out.push(`has ${g.triangles} triangles, at most ${PACK_LIMITS.modelTriangles}`);
  if (g.meshes === 0) out.push('has no meshes');
  if (g.joints > PACK_LIMITS.modelJoints)
    out.push(`has ${g.joints} bones, at most ${PACK_LIMITS.modelJoints}`);
  return out;
}

const mb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 100) / 100;

/** Where a page gets packs from (the web app: Vite's asset URLs; tests: a fake). */
export interface PackSource {
  /** The pack ids this build has. */
  ids(): readonly string[];
  /** The parsed `pack.json` of a pack, or a rejected promise. */
  json(id: string): Promise<unknown>;
  /** The URL of one of its files, or null when the build does not have it. */
  url(id: string, file: string): Promise<string | null>;
}

/** No packs at all: every game draws its procedural art. */
export const NO_PACKS: PackSource = {
  ids: () => [],
  json: (id) => Promise.reject(new Error(`no pack "${id}"`)),
  url: async () => null,
};

/** Bytes of GPU memory an image takes once uploaded (RGBA). */
export const textureBytes = (w: number, h: number) => w * h * 4;
