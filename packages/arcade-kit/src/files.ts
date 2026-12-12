/**
 * Reading what a pack's files are from their first bytes (pure: works on a `Uint8Array` from
 * disk or from a fetch). Only the headers are looked at.
 */

export interface WebpInfo {
  w: number;
  h: number;
  /** The file says it has transparency (VP8X alpha flag, or a lossless image's alpha hint). */
  alpha: boolean;
}

const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));

/** The size of a WebP image from its header, or null when the bytes are not a WebP. */
export function webpInfo(b: Uint8Array): WebpInfo | null {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(b, 12, 4);
  const at = (i: number) => b[i] ?? 0;
  if (chunk === 'VP8 ') {
    // Lossy: a 3-byte frame tag, the start code 9d 01 2a, then 14-bit width and height.
    if (at(23) !== 0x9d || at(24) !== 0x01 || at(25) !== 0x2a) return null;
    return {
      w: (at(26) | (at(27) << 8)) & 0x3fff,
      h: (at(28) | (at(29) << 8)) & 0x3fff,
      alpha: false,
    };
  }
  if (chunk === 'VP8L') {
    // Lossless: signature 0x2f, then width-1 and height-1 in 14 bits each, then the alpha hint.
    if (at(20) !== 0x2f) return null;
    const bits = (at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24)) >>> 0;
    return {
      w: (bits & 0x3fff) + 1,
      h: ((bits >>> 14) & 0x3fff) + 1,
      alpha: ((bits >>> 28) & 1) === 1,
    };
  }
  if (chunk === 'VP8X') {
    // Extended: flags (alpha is 0x10), then canvas width-1 and height-1 in 24 bits each.
    return {
      w: (at(24) | (at(25) << 8) | (at(26) << 16)) + 1,
      h: (at(27) | (at(28) << 8) | (at(29) << 16)) + 1,
      alpha: (at(20) & 0x10) !== 0,
    };
  }
  return null;
}

/** Whether the bytes start like an MP3: an ID3 tag or an MPEG audio frame. */
export function looksLikeMp3(b: Uint8Array): boolean {
  if (b.length < 4) return false;
  if (ascii(b, 0, 3) === 'ID3') return true;
  return b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0;
}

/** The size of a PNG from its IHDR chunk, or null. */
export function pngInfo(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 24 || b[0] !== 0x89 || ascii(b, 1, 3) !== 'PNG' || ascii(b, 12, 4) !== 'IHDR')
    return null;
  const u32 = (i: number) =>
    (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>>
    0;
  return { w: u32(16), h: u32(20) };
}

/** The size of a JPEG from its first start-of-frame marker, or null. */
export function jpegInfo(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1] ?? 0;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    const len = ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0);
    // SOF0..SOF15, except DHT (c4), JPG (c8) and DAC (cc).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
      return {
        h: ((b[i + 5] ?? 0) << 8) | (b[i + 6] ?? 0),
        w: ((b[i + 7] ?? 0) << 8) | (b[i + 8] ?? 0),
      };
    i += 2 + len;
  }
  return null;
}

/** What a model file is (ADR-041): read from a binary glTF's header, JSON and embedded images. */
export interface GlbFacts {
  bytes: number;
  required: string[];
  external: number;
  textures: { w: number; h: number; mime: string }[];
  unreadable: number;
  triangles: number;
  meshes: number;
  animations: number;
  /** Names of its animation clips (unnamed ones as `#<index>`). */
  clips: string[];
  /** Bones of its skins, all skins together (0: not skinned). */
  joints: number;
  /** Its geometry is Meshopt-compressed (`EXT_meshopt_compression`). */
  meshopt: boolean;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

interface GltfJson {
  asset?: { version?: string };
  extensionsRequired?: unknown;
  buffers?: { uri?: string }[];
  bufferViews?: {
    buffer?: number;
    byteOffset?: number;
    byteLength?: number;
    extensions?: Record<string, unknown>;
  }[];
  extensionsUsed?: unknown;
  skins?: { joints?: unknown[] }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string }[];
  accessors?: { count?: number }[];
  meshes?: {
    primitives?: { mode?: number; indices?: number; attributes?: { POSITION?: number } }[];
  }[];
  animations?: { name?: string }[];
}

/**
 * Read a `.glb` (binary glTF 2.0): its header and chunks, its JSON (extensions it needs, buffers or
 * images pointing outside the file, triangles), and the size of every embedded image. A string
 * says why the bytes are not a model the kit can load.
 */
export function glbInfo(b: Uint8Array): GlbFacts | string {
  if (b.length < 20) return 'is not a binary glTF (.glb) file';
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) return 'is not a binary glTF (.glb) file';
  if (view.getUint32(4, true) !== 2) return 'is not glTF 2.0';
  const total = view.getUint32(8, true);
  if (total !== b.length) return `says it is ${total} bytes but the file is ${b.length}`;
  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  let at = 12;
  while (at + 8 <= b.length) {
    const len = view.getUint32(at, true);
    const type = view.getUint32(at + 4, true);
    const start = at + 8;
    if (start + len > b.length) return 'a chunk runs past the end of the file';
    if (type === CHUNK_JSON && json === null) {
      try {
        json = JSON.parse(new TextDecoder().decode(b.subarray(start, start + len))) as GltfJson;
      } catch {
        return 'its JSON chunk is not valid JSON';
      }
    } else if (type === CHUNK_BIN && bin === null) bin = b.subarray(start, start + len);
    at = start + len + ((4 - (len % 4)) % 4);
  }
  if (!json || typeof json !== 'object') return 'has no JSON chunk';
  if (json.asset?.version !== '2.0') return 'is not glTF 2.0 (asset.version)';
  const required = Array.isArray(json.extensionsRequired)
    ? json.extensionsRequired.filter((e): e is string => typeof e === 'string')
    : [];
  let external = 0;
  for (const buf of json.buffers ?? []) if (typeof buf.uri === 'string') external += 1;
  const textures: GlbFacts['textures'] = [];
  let unreadable = 0;
  for (const img of json.images ?? []) {
    if (typeof img.uri === 'string' || typeof img.bufferView !== 'number') {
      external += 1;
      continue;
    }
    const bv = json.bufferViews?.[img.bufferView];
    const off = bv?.byteOffset ?? 0;
    // Only buffer 0 is the file's own binary chunk (a Meshopt fallback buffer has no bytes).
    const inBin = bv !== undefined && (bv.buffer ?? 0) === 0;
    const bytes = bin && bv && inBin ? bin.subarray(off, off + (bv.byteLength ?? 0)) : null;
    const size = bytes ? (pngInfo(bytes) ?? jpegInfo(bytes) ?? webpInfo(bytes)) : null;
    if (!size) unreadable += 1;
    else textures.push({ w: size.w, h: size.h, mime: img.mimeType ?? '' });
  }
  let triangles = 0;
  for (const mesh of json.meshes ?? [])
    for (const p of mesh.primitives ?? []) {
      const mode = p.mode ?? 4;
      const idx = typeof p.indices === 'number' ? json.accessors?.[p.indices]?.count : undefined;
      const pos =
        typeof p.attributes?.POSITION === 'number'
          ? json.accessors?.[p.attributes.POSITION]?.count
          : undefined;
      const n = idx ?? pos ?? 0;
      if (mode === 4) triangles += Math.floor(n / 3);
      else if (mode === 5 || mode === 6) triangles += Math.max(0, n - 2);
    }
  return {
    bytes: b.length,
    required,
    external,
    textures,
    unreadable,
    triangles,
    meshes: json.meshes?.length ?? 0,
    animations: json.animations?.length ?? 0,
    clips: (json.animations ?? []).map((a, i) =>
      typeof a.name === 'string' && a.name ? a.name : `#${i}`,
    ),
    joints: (json.skins ?? []).reduce(
      (n, s) => n + (Array.isArray(s.joints) ? s.joints.length : 0),
      0,
    ),
    meshopt:
      Array.isArray(json.extensionsUsed) &&
      json.extensionsUsed.some(
        (e) => e === 'EXT_meshopt_compression' || e === 'KHR_meshopt_compression',
      ),
  };
}
