import { describe, expect, it } from 'vitest';
import { glbInfo } from '../files.ts';
import { makeGlb } from '../glb.fixture.ts';
import { modelBytes } from './packs.ts';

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
