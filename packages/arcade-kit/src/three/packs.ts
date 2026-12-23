import {
  LinearMipmapLinearFilter,
  type Material,
  type Mesh,
  NoColorSpace,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
} from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { TextureBudget } from '../governor.ts';
import {
  assetCleared,
  mipTextureBytes,
  type Pack,
  type PackSound,
  type PackSource,
  parsePack,
} from '../pack.ts';
import { dataUrlBytes } from '../pixi/sound.ts';
import { fetchVisual, waitForVisuals } from '../visual-load.ts';
import { ModelBook } from './models.ts';
import type { Art3D } from './module.ts';

/**
 * The glTF loader with the Meshopt decoder (`EXT_meshopt_compression`, what `gltf-transform
 * optimize --compress meshopt` writes). The decoder is three.js's own, its WebAssembly embedded in
 * the bundle (no CDN, no extra file); the page's policy allows WebAssembly to compile
 * (`'wasm-unsafe-eval'`). Draco and KTX2/Basis are not loaded (they need decoder files and
 * workers): the pack checker refuses them.
 */
export function modelLoader(): GLTFLoader {
  return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
}

/**
 * A model file's bytes. A bundler inlines a small file (under 4 KB) as a `data:` URL, which the
 * page's content policy does not let `fetch` read: it is decoded here instead, as for sounds.
 */
export async function modelBytes(
  url: string,
  get: (url: string) => Promise<Response> = (u) => fetch(u, { credentials: 'omit' }),
): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) return dataUrlBytes(url);
  const res = await get(url);
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return res.arrayBuffer();
}

/**
 * The packs of a 3D module (ADR-041), loaded when it mounts: `pack.json` checked, then every wanted
 * image and background as a texture and every wanted, cleared model, each on its own (a missing,
 * broken or over-budget one is left out, with a line in `problems`). Sounds are only looked up
 * here; the sound engine fetches them when the page plays sound (ADR-040).
 */
export class PackBook3D implements Art3D {
  readonly models = new ModelBook();
  private readonly textures = new Map<string, Texture>();
  private readonly sounds = new Map<string, { url: string; info: PackSound }>();
  readonly problems: string[] = [];
  private changes = 0;
  private destroyed = false;
  private modelBytes = 0;

  private readonly budget: TextureBudget;
  private readonly modelBudget: number;

  private constructor(budget: TextureBudget, modelBudget: number) {
    this.budget = budget;
    this.modelBudget = modelBudget;
  }

  static async load(
    source: PackSource,
    ids: readonly string[],
    o: {
      budget: TextureBudget;
      modelBytes: number;
      wants?: (pack: string, key: string) => boolean;
      timeoutMs?: number;
      onLateArt?: () => void;
    },
  ): Promise<PackBook3D> {
    const book = new PackBook3D(o.budget, o.modelBytes);
    const wants = o.wants ?? (() => true);
    await waitForVisuals(
      ids.map((id) => book.loadPack(source, id, wants)),
      () => (book.destroyed ? -1 : book.version),
      o,
    );
    return book;
  }

  get version(): number {
    return this.changes + this.models.version;
  }

  texture(key: string, pack?: string): Texture | null {
    return this.textures.get(pack ? `${pack}/${key}` : key) ?? null;
  }

  sound(key: string, pack?: string): { url: string; info: PackSound } | null {
    return this.sounds.get(pack ? `${pack}/${key}` : key) ?? null;
  }

  get modelMb(): number {
    return Math.round((this.modelBytes / 2 ** 20) * 100) / 100;
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of new Set(this.textures.values())) t.dispose();
    this.textures.clear();
    this.models.destroy();
  }

  private put<T>(map: Map<string, T>, pack: string, key: string, value: T) {
    map.set(`${pack}/${key}`, value);
    if (!map.has(key)) map.set(key, value);
    if (map !== this.sounds) this.changes += 1;
  }

  private async loadPack(
    source: PackSource,
    id: string,
    wants: (pack: string, key: string) => boolean,
  ): Promise<void> {
    if (!source.ids().includes(id)) {
      this.problems.push(`${id}: no such pack in this build`);
      return;
    }
    let pack: Pack;
    try {
      const parsed = parsePack(
        await fetchVisual(
          () => source.json(id),
          () => this.destroyed,
        ),
        id,
      );
      if (!parsed.ok) {
        this.problems.push(
          `${id}: ${parsed.problems.map((p) => `${p.at}: ${p.message}`).join('; ')}`,
        );
        return;
      }
      pack = parsed.pack;
    } catch {
      this.problems.push(`${id}: pack.json could not be loaded`);
      return;
    }
    const jobs: Promise<void>[] = [];
    for (const info of Object.values(pack.sounds))
      jobs.push(
        source
          .url(id, info.file)
          .then((url) => {
            if (url && !this.destroyed) this.put(this.sounds, id, info.key, { url, info });
          })
          .catch(() => {
            this.problems.push(id + '/' + info.file + ': sound unavailable');
          }),
      );
    const pictures = [
      ...Object.values(pack.images).map((i) => ({ key: i.key, file: i.file, w: i.w, h: i.h })),
      ...Object.values(pack.backgrounds).map((b) => ({ key: b.key, file: b.file, w: b.w, h: b.h })),
    ];
    for (const p of pictures) {
      if (!wants(id, p.key)) continue;
      jobs.push(this.loadTexture(source, id, p));
    }
    for (const p of Object.values(pack.maps ?? {})) {
      if (!wants(id, p.key)) continue;
      if (!assetCleared(p.rights)) {
        this.problems.push(`${id}/${p.file}: rights ${p.rights}, never loaded`);
        continue;
      }
      jobs.push(this.loadTexture(source, id, p));
    }
    for (const m of Object.values(pack.models)) {
      if (!wants(id, m.key)) continue;
      if (!assetCleared(m.rights)) {
        this.problems.push(`${id}/${m.file}: rights ${m.rights}, never loaded`);
        continue;
      }
      jobs.push(this.loadModel(source, id, m));
    }
    await Promise.all(jobs);
  }

  private async loadTexture(
    source: PackSource,
    pack: string,
    p: { key: string; file: string; w: number; h: number; usage?: 'data' | 'color' },
  ): Promise<void> {
    const budgetKey = `pack:${pack}/${p.file}`;
    if (!this.budget.take(budgetKey, mipTextureBytes(p.w, p.h))) {
      this.problems.push(`${pack}/${p.file}: over the texture budget`);
      return;
    }
    try {
      const url = await fetchVisual(
        () => source.url(pack, p.file),
        () => this.destroyed,
      );
      if (!url) throw new Error('not in this build');
      const tex = await fetchVisual(
        () => new TextureLoader().loadAsync(url),
        () => this.destroyed,
      );
      const img = tex.image as { width: number; height: number };
      if (img.width !== p.w || img.height !== p.h) {
        tex.dispose();
        throw new Error(`is ${img.width} × ${img.height}, pack.json says ${p.w} × ${p.h}`);
      }
      if (this.destroyed) {
        tex.dispose();
        throw new Error('page left');
      }
      tex.colorSpace = p.usage === 'data' ? NoColorSpace : SRGBColorSpace;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.anisotropy = 4;
      this.put(this.textures, pack, p.key, tex);
    } catch (err) {
      this.budget.give(budgetKey);
      this.problems.push(`${pack}/${p.file}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  private async loadModel(
    source: PackSource,
    pack: string,
    info: Pack['models'][string],
  ): Promise<void> {
    const at = `${pack}/${info.file}`;
    try {
      const url = await fetchVisual(
        () => source.url(pack, info.file),
        () => this.destroyed,
      );
      if (!url) throw new Error('not in this build');
      const bytes = await fetchVisual(
        () => modelBytes(url),
        () => this.destroyed,
      );
      if (this.modelBytes + bytes.byteLength > this.modelBudget)
        throw new Error(
          `over the models budget (${Math.round(this.modelBudget / 2 ** 20)} MB on this device)`,
        );
      this.modelBytes += bytes.byteLength;
      let gltf: Awaited<ReturnType<GLTFLoader['parseAsync']>>;
      try {
        gltf = await modelLoader().parseAsync(bytes, '');
      } catch (err) {
        this.modelBytes -= bytes.byteLength;
        throw err;
      }
      // Its textures count against the texture budget like pack art.
      const textures = new Set<Texture>();
      let triangles = 0;
      gltf.scene.traverse((o) => {
        const mesh = o as Mesh;
        if (!(mesh as { isMesh?: boolean }).isMesh) return;
        const g = mesh.geometry;
        triangles += Math.floor(
          (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3,
        );
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Material[];
        for (const mat of mats)
          for (const v of Object.values(mat))
            if (v && (v as { isTexture?: boolean }).isTexture) textures.add(v as Texture);
      });
      let textureBytes = 0;
      for (const t of textures) {
        const img = t.image as { width?: number; height?: number } | undefined;
        textureBytes += mipTextureBytes(img?.width ?? 0, img?.height ?? 0);
      }
      const budgetKey = `model:${at}`;
      if (this.destroyed || !this.budget.take(budgetKey, textureBytes)) {
        this.modelBytes -= bytes.byteLength;
        const book = new ModelBook();
        book.add({
          pack,
          info,
          root: gltf.scene,
          animations: [],
          bytes: 0,
          textureBytes: 0,
          triangles: 0,
        });
        book.destroy();
        throw new Error(this.destroyed ? 'page left' : 'its textures are over the texture budget');
      }
      if (info.scale !== 1) gltf.scene.scale.multiplyScalar(info.scale);
      this.models.add({
        pack,
        info,
        root: gltf.scene,
        animations: gltf.animations,
        bytes: bytes.byteLength,
        textureBytes,
        triangles,
      });
    } catch (err) {
      this.problems.push(`${at}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }
}
