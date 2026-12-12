/**
 * Tiny binary glTF files built by hand for tests (no exporter in Node): a box made of one
 * triangle list, optionally with an embedded image and required extensions.
 */
export interface GlbOptions {
  /** Bytes of an embedded image (PNG, JPEG or WebP), with its MIME type. */
  image?: { bytes: Uint8Array; mime: string };
  required?: string[];
  /** A buffer that points outside the file. */
  externalBuffer?: boolean;
  triangles?: number;
  version?: string;
}

const pad4 = (n: number) => (4 - (n % 4)) % 4;

export function makeGlb(o: GlbOptions = {}): Uint8Array {
  const tris = o.triangles ?? 12;
  const positions = new Float32Array(tris * 9);
  for (let i = 0; i < positions.length; i++) positions[i] = (i % 7) / 7;
  const posBytes = new Uint8Array(positions.buffer);
  const img = o.image?.bytes ?? new Uint8Array(0);
  const binLen = posBytes.length + pad4(posBytes.length) + img.length;
  const json: Record<string, unknown> = {
    asset: { version: o.version ?? '2.0', generator: 'arcade-kit test' },
    buffers: [{ byteLength: binLen, ...(o.externalBuffer && { uri: 'outside.bin' }) }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length },
      ...(o.image
        ? [
            {
              buffer: 0,
              byteOffset: posBytes.length + pad4(posBytes.length),
              byteLength: img.length,
            },
          ]
        : []),
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: tris * 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 1],
      },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0,
    ...(o.image && { images: [{ bufferView: 1, mimeType: o.image.mime }] }),
    ...(o.required && { extensionsUsed: o.required, extensionsRequired: o.required }),
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = jsonBytes.length + pad4(jsonBytes.length);
  const binChunk = binLen + pad4(binLen);
  const total = 12 + 8 + jsonLen + 8 + binChunk;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  for (let i = 20 + jsonBytes.length; i < 20 + jsonLen; i++) out[i] = 0x20;
  const binAt = 20 + jsonLen;
  view.setUint32(binAt, binChunk, true);
  view.setUint32(binAt + 4, 0x004e4942, true);
  out.set(posBytes, binAt + 8);
  out.set(img, binAt + 8 + posBytes.length + pad4(posBytes.length));
  return out;
}

/** The first 24 bytes of a PNG of this size (enough for its IHDR). */
export function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
}
