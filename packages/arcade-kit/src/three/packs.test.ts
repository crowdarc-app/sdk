import { NoColorSpace, SRGBColorSpace, Texture, TextureLoader } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { glbInfo } from '../files.ts';
import { makeGlb } from '../glb.fixture.ts';
import { TextureBudget } from '../governor.ts';
import { mipTextureBytes, PACK_LIMITS, packFileProblems, parsePack } from '../pack.ts';
import { modelBytes, PackBook3D } from './packs.ts';

describe('model files (ADR-041)', () => {
  it('reads a small model the bundler inlined as a data: URL without fetching it', async () => {
    const glb = makeGlb({ triangles: 4 });
    const url = `data:model/gltf-binary;base64,${Buffer.from(glb).toString('base64')}`;
    const refuse = () => Promise.reject(new Error('fetch is refused by the page policy'));
    const bytes = await modelBytes(url, refuse);
    expect(new Uint8Array(bytes)).toEqual(glb);
    const info = glbInfo(new Uint8Array(bytes));
    expect(typeof info === 'string' ? info : info.triangles).toBe(4);
  });

  it('fetches a model from its URL, and says when it is not there', async () => {
    const glb = makeGlb();
    const ok = await modelBytes('/assets/m.glb', async () => new Response(new Blob([glb.slice()])));
    expect(ok.byteLength).toBe(glb.length);
    await expect(
      modelBytes('/assets/gone.glb', async () => new Response(null, { status: 404 })),
    ).rejects.toThrow('answered 404');
  });
});

describe('standalone 3D maps', () => {
  it('checks size, single use, names, rights and the aggregate WebP budget', () => {
    const base = { id: 'coast', version: 1 };
    const a = { file: 'a.webp', rights: 'owned', usage: 'data', w: 2048, h: 1024 };
    const parsed = parsePack({ ...base, maps: { a } });
    if (!parsed.ok) throw Error('valid data map refused');
    for (const extra of [
      { w: 2049 },
      { h: 0 },
      { usage: 'xyz' },
      { file: '../a.webp' },
      { rights: undefined },
    ])
      expect(parsePack({ ...base, maps: { a: { ...a, ...extra } } }).ok).toBe(false);
    expect(parsePack({ ...base, maps: { a, b: a } }).ok).toBe(false);
    expect(
      parsePack({ ...base, maps: { a }, images: { a: { file: 'b.webp', w: 1, h: 1 } } }).ok,
    ).toBe(false);
    expect(packFileProblems(parsed.pack, new Map())).toMatchObject([{ at: 'maps.a' }]);
    expect(
      packFileProblems(
        parsed.pack,
        new Map([['a.webp', { webp: { w: 2048, h: 1024 }, bytes: PACK_LIMITS.imageBytes + 1 }]]),
      ),
    ).toMatchObject([{ at: '(pack)' }]);
  });

  it('does not request unconfirmed maps, distinguishes data and color and budgets mipmaps', async () => {
    const info = { w: 1536, h: 512, rights: 'owned', usage: 'color' };
    const json = async () => ({
      id: 'coast',
      version: 1,
      maps: {
        day: { ...info, file: 'day.webp' },
        normal: { ...info, file: 'normal.webp', usage: 'data' },
        extra: { ...info, file: 'extra.webp' },
        blocked: { ...info, file: 'unknown.webp', rights: 'unconfirmed' },
      },
    });
    const url = vi.fn(async (_id: string, file: string) => file);
    const budget = new TextureBudget(2 * mipTextureBytes(info.w, info.h));
    const loader = vi
      .spyOn(TextureLoader.prototype, 'loadAsync')
      .mockImplementation(
        async () => new Texture({ width: info.w, height: info.h } as HTMLImageElement),
      );
    try {
      const book = await PackBook3D.load({ ids: () => ['coast'], json, url }, ['coast'], {
        budget,
        modelBytes: 0,
      });
      expect(url.mock.calls.map((c) => c[1])).toEqual(['day.webp', 'normal.webp']);
      expect(book.texture('normal')?.colorSpace).toBe(NoColorSpace);
      expect(book.texture('day')?.colorSpace).toBe(SRGBColorSpace);
      expect(book.texture('extra')).toBeNull();
      expect(book.texture('blocked')).toBeNull();
      expect(budget.used).toBe(budget.bytes);
      book.destroy();
    } finally {
      loader.mockRestore();
    }
  });
});

it('accepts 16 standalone maps and rejects collisions with a background file or key', () => {
  const background = { file: 'sky.webp', w: 1080, h: 1920 };
  const base = { id: 'coast', version: 1, backgrounds: { sky: background } };
  const info = { w: 4, h: 4, usage: 'color', rights: 'owned' };
  const maps = Object.fromEntries(
    Array.from({ length: 16 }, (_, i) => [`map-${i}`, { ...info, file: `m-${i}.webp` }]),
  );
  expect(parsePack({ ...base, maps }).ok).toBe(true);
  for (const invalid of [
    { ...maps, extra: { ...info, file: 'extra.webp' } },
    { sky: { ...info, file: 'other.webp' } },
    { other: { ...info, file: 'sky.webp' } },
  ])
    expect(parsePack({ ...base, maps: invalid }).ok).toBe(false);
});

it('loads only wanted maps and returns the texture budget for mismatched dimensions', async () => {
  const info = { usage: 'color', w: 16, h: 16, rights: 'licensed' };
  const json = async () => ({
    id: 'coast',
    version: 2,
    maps: { base: { ...info, file: 'day.webp' }, spare: { ...info, file: 'night.webp' } },
  });
  const texture = new Texture({ width: 16, height: 15 } as HTMLImageElement);
  const disposed = vi.spyOn(texture, 'dispose');
  const load = vi.spyOn(TextureLoader.prototype, 'loadAsync').mockResolvedValue(texture);
  const url = vi.fn(async (_id: string, file: string) => file);
  const budget = new TextureBudget(mipTextureBytes(info.w, info.h));
  try {
    const book = await PackBook3D.load({ ids: () => ['coast'], json, url }, ['coast'], {
      budget,
      modelBytes: 0,
      wants: (id, key) => id === 'coast' && key === 'base',
    });
    expect(url.mock.calls).toEqual([['coast', 'day.webp']]);
    expect(book.texture('base', 'coast')).toBeNull();
    expect(book.problems).toHaveLength(1);
    expect(book.problems[0]).toContain('16 × 15');
    expect(budget.used).toBe(0);
    expect(book.version).toBe(0);
    book.destroy();
    expect(disposed).toHaveBeenCalledOnce();
  } finally {
    load.mockRestore();
  }
});
