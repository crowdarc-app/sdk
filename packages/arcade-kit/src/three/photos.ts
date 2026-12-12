import type { ActorProfile } from '@platform/event-contracts';
import {
  CanvasTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { AvatarStore } from '../avatar.ts';
import type { TextureBudget } from '../governor.ts';
import { mipTextureBytes } from '../pack.ts';
import { ATLAS, ATLAS_CELLS, atlasCell } from '../view3d.ts';
import { canvas, drawFace, drawPhoto, loadImage } from '../web/faces.ts';

type Actor = Pick<ActorProfile, 'actorId' | 'avatar'>;

/** A face's place in the atlas: multiply a quad's uv by (su, sv) and add (u, v). */
export interface FaceCell {
  index: number;
  u: number;
  v: number;
  su: number;
  sv: number;
}

/** Cell 0 is a neutral face (no cell free, or nothing asked yet). */
const NEUTRAL = 0;
/** Cells kept back for faces that left the cache but may still be on screen for a moment. */
const GRACE_CELLS = 48;
const GRACE_MS = 5_000;
/** Cells drawn into the atlas per frame at most (each a small upload). */
const UPLOADS_PER_FRAME = 8;

const CELL_PX = ATLAS.cell - ATLAS.gap * 2;

/**
 * Viewers' faces for 3D games (ADR-041): every face (a photo through our avatar proxy when the
 * creator chose profile pictures, else a generated face; never a third-party host) is drawn into
 * one 2048 × 1024 atlas texture of 64 px cells. A crowd of hundreds of faces is then one texture
 * and, instanced, one draw call. The atlas is the 8 MB the budget keeps for photos whatever else a
 * game loads. Faces are uploaded a few cells a frame (no full re-upload), least recently used
 * faces give their cell back.
 *
 * Use `cell(actor)` in your own instanced shader (`kit.crowd` does), or `badge(actor)` for a
 * single face on a sprite that faces the camera.
 */
export class FacePhotos {
  readonly atlas: Texture;
  private readonly store: AvatarStore<number>;
  private readonly portraits: AvatarStore<HTMLCanvasElement>;
  private readonly targets = new Map<HTMLCanvasElement, { actor: Actor | null; seed: string }>();
  private portraitVersion = 0;
  private readonly free: number[] = [];
  private readonly grave: { index: number; at: number }[] = [];
  private readonly queue: { index: number; el: HTMLCanvasElement }[] = [];
  private readonly badges = new Map<Sprite, { actor: Actor | null; seed?: string; v: number }>();
  private readonly renderer: WebGLRenderer;
  private ready = false;
  private destroyed = false;
  private uploaded = 0;

  constructor(o: {
    renderer: WebGLRenderer;
    budget: TextureBudget;
    photos: boolean;
    loadPhoto?: typeof loadImage;
  }) {
    this.renderer = o.renderer;
    const [el, ctx] = canvas(ATLAS.w, ATLAS.h);
    const c0 = atlasCell(NEUTRAL);
    ctx.drawImage(faceCanvas('neutral'), c0.x, c0.y);
    const tex = new CanvasTexture(el);
    tex.colorSpace = SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.magFilter = LinearFilter;
    // After the first upload the big canvas is not needed: give its memory back.
    tex.onUpdate = () => {
      this.ready = true;
      el.width = 1;
      el.height = 1;
    };
    this.atlas = tex;
    // Upload it now: badges and crowds draw clones of it (one GPU texture, shared by source), and
    // new faces are drawn straight into it on the GPU.
    o.renderer.initTexture(tex);
    // The atlas always holds its place in the budget, whatever the game loads.
    o.budget.take('kit:photos', mipTextureBytes(ATLAS.w, ATLAS.h));
    for (let i = ATLAS_CELLS - 1; i > NEUTRAL; i--) this.free.push(i);
    // A small 2D cache for DOM scoreboards. Use the same photo policy and loader
    // as the atlas, without reading pixels back from the GPU.
    this.portraits = new AvatarStore({
      max: 64,
      photos: o.photos,
      generated: faceCanvas,
      photo: async (url, signal) => {
        const image = await (o.loadPhoto ?? loadImage)(url, signal);
        try {
          return drawPhoto(image, CELL_PX);
        } finally {
          image.close?.();
        }
      },
    });
    this.store = new AvatarStore<number>({
      max: ATLAS_CELLS - 1 - GRACE_CELLS,
      photos: o.photos,
      generated: (seed) => this.place(faceCanvas(seed)),
      photo: async (url, signal) => {
        const picture = await (o.loadPhoto ?? loadImage)(url, signal);
        try {
          return this.place(drawPhoto(picture, CELL_PX));
        } finally {
          picture.close?.();
        }
      },
      dispose: (index) => {
        if (index !== NEUTRAL) this.grave.push({ index, at: performance.now() });
      },
    });
  }

  /** The face of a player (or of a house player by seed) in the atlas. */
  cell(actor: Actor | null, seed?: string): FaceCell {
    const index = this.store.get(actor, seed);
    return { index, ...pick(atlasCell(index)) };
  }

  /** Goes up whenever a photo arrived: look faces up again. */
  get version(): number {
    return this.store.version;
  }

  get stats() {
    return { ...this.store.stats, cellsFree: this.free.length, uploaded: this.uploaded };
  }

  setPhotos(on: boolean): void {
    this.store.setPhotos(on);
    this.portraits.setPhotos(on);
  }

  paint(el: HTMLCanvasElement, actor: Actor | null, seed: string): void {
    this.targets.set(el, { actor, seed });
    this.drawPortrait(el, actor, seed);
  }

  private drawPortrait(el: HTMLCanvasElement, actor: Actor | null, seed: string): void {
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.drawImage(this.portraits.get(actor, seed), 0, 0, el.width, el.height);
  }

  /**
   * A face on a sprite that always faces the camera (`size` world units across), kept up to date
   * when the photo arrives. Give it back with `releaseBadge` (or leave it: freed with the game).
   */
  badge(actor: Actor | null, seed?: string, size = 1): Sprite {
    const map = this.atlas.clone();
    const mat = new SpriteMaterial({ map, alphaTest: 0.5, transparent: false });
    const sprite = new Sprite(mat);
    sprite.scale.setScalar(size);
    this.badges.set(sprite, { actor, ...(seed !== undefined && { seed }), v: -1 });
    this.refresh(sprite);
    return sprite;
  }

  /** Show another player's face on a badge. */
  setBadge(sprite: Sprite, actor: Actor | null, seed?: string): void {
    const b = this.badges.get(sprite);
    if (!b) return;
    b.actor = actor;
    b.seed = seed;
    b.v = -1;
    this.refresh(sprite);
  }

  releaseBadge(sprite: Sprite): void {
    if (!this.badges.delete(sprite)) return;
    sprite.removeFromParent();
    sprite.material.map?.dispose();
    sprite.material.dispose();
  }

  /** @internal Each frame, before drawing: upload new faces, refresh badges, free old cells. */
  tick(now = performance.now()): void {
    if (this.destroyed) return;
    if (this.ready && this.queue.length > 0) this.upload();
    const changed = this.portraitVersion !== this.portraits.version;
    this.portraitVersion = this.portraits.version;
    for (const [el, target] of this.targets) {
      if (!el.isConnected) this.targets.delete(el);
      else if (changed) this.drawPortrait(el, target.actor, target.seed);
    }
    const v = this.store.version;
    for (const [sprite, b] of this.badges) if (b.v !== v) this.refresh(sprite);
    while (this.grave.length > 0 && now - (this.grave[0]?.at ?? now) > GRACE_MS) {
      const g = this.grave.shift();
      if (g) this.free.push(g.index);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.store.destroy();
    this.portraits.destroy();
    this.targets.clear();
    for (const s of [...this.badges.keys()]) this.releaseBadge(s);
    this.atlas.dispose();
    this.queue.length = 0;
  }

  private refresh(sprite: Sprite) {
    const b = this.badges.get(sprite);
    const map = sprite.material.map;
    if (!b || !map) return;
    const c = this.cell(b.actor, b.seed);
    map.offset.set(c.u, c.v);
    map.repeat.set(c.su, c.sv);
    b.v = this.store.version;
  }

  /** Put a face in a free cell (queued for upload); the neutral cell when none is free. */
  private place(el: HTMLCanvasElement): number {
    const index = this.free.pop();
    if (index === undefined) return NEUTRAL;
    this.queue.push({ index, el });
    return index;
  }

  /** Draw queued faces into the atlas on the GPU, a few cells at a time, then its mipmaps. */
  private upload() {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const props = this.renderer.properties.get(this.atlas) as { __webglTexture?: WebGLTexture };
    const tex = props.__webglTexture;
    if (!tex) return;
    this.renderer.state.bindTexture(gl.TEXTURE_2D, tex);
    // Through three's state cache, so its own uploads stay right.
    const state = this.renderer.state as unknown as {
      pixelStorei(n: number, v: number | boolean): void;
    };
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    let n = 0;
    while (n < UPLOADS_PER_FRAME && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) break;
      const c = atlasCell(job.index);
      // With the rows flipped, GL row 0 is the atlas's bottom row.
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        c.x,
        ATLAS.h - c.y - CELL_PX,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        job.el,
      );
      n += 1;
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    this.uploaded += n;
  }
}

function faceCanvas(seed: string): HTMLCanvasElement {
  const [el, ctx] = canvas(CELL_PX, CELL_PX);
  drawFace(ctx, seed, CELL_PX);
  return el;
}

const pick = (c: ReturnType<typeof atlasCell>) => ({ u: c.u, v: c.v, su: c.su, sv: c.sv });
