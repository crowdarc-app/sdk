import {
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Matrix4,
  type Mesh,
  Object3D,
} from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PackModel } from '../pack.ts';
import { type Animated, Animator } from './animate.ts';

/** One loaded model: its scene (never drawn itself) and its animations. */
export interface LoadedModel {
  pack: string;
  info: PackModel;
  root: Object3D;
  animations: readonly AnimationClip[];
  /** The `.glb` as downloaded, bytes. */
  bytes: number;
  /** Its textures on the GPU (with mipmaps), bytes. */
  textureBytes: number;
  triangles: number;
}

/** A mesh of a model, for drawing many copies of it as one instanced mesh. */
export interface ModelPart {
  geometry: BufferGeometry;
  material: Material | Material[];
  /** Where the part sits inside the model (its world matrix with the model at the origin). */
  matrix: Matrix4;
}

/**
 * The 3D models of a module's packs (ADR-041): only `.glb` files whose rights are cleared
 * (`owned` or `licensed`), within the device's models budget (8 MB desktop, 4 MB phone) and the
 * texture budget. A model that is missing, refused or over budget answers null: draw the game's
 * own shapes (three.js geometry) instead, so every game plays before its models exist.
 *
 * Instances share the model's geometry and materials: never dispose an instance's geometry or
 * materials (the kit frees the model when the game ends); remove the instance from the scene.
 */
export class ModelBook {
  private readonly models = new Map<string, LoadedModel>();
  private readonly animators: Animator[] = [];
  private changes = 0;
  readonly problems: string[] = [];

  /** Goes up whenever a model arrived. */
  get version(): number {
    return this.changes;
  }

  has(key: string, pack?: string): boolean {
    return this.models.has(pack ? `${pack}/${key}` : key);
  }

  /** The model as loaded (shared: do not add `root` to the scene; use `instance`). */
  get(key: string, pack?: string): LoadedModel | null {
    return this.models.get(pack ? `${pack}/${key}` : key) ?? null;
  }

  /**
   * A copy of the model to put in the scene (skinned meshes keep their own skeleton), scaled by
   * the pack's `scale`; null when the model is not loaded.
   */
  instance(key: string, pack?: string): Object3D | null {
    const m = this.get(key, pack);
    if (!m) return null;
    const copy = cloneSkinned(m.root);
    copy.userData.kitModel = `${m.pack}/${m.info.key}`;
    return copy;
  }

  /** The model's animation clips (`idle`, `hit`, `win`… as exported). */
  animations(key: string, pack?: string): readonly AnimationClip[] {
    return this.get(key, pack)?.animations ?? [];
  }

  /**
   * Animate one instance of a model with its own clips: `animate(hero, 'hero').play('idle')`.
   * Ticked by the kit every frame; freed with the game.
   */
  animate(instance: Object3D, key: string, pack?: string): Animated {
    const a = new Animator(instance);
    this.animators.push(a);
    return a.add(instance, this.animations(key, pack));
  }

  /**
   * One mixer for many instances (a crowd of animated characters): `const crowd =
   * kit.models.animator(); crowd.add(copy, kit.models.animations('runner')).play('run')`.
   * Ticked by the kit every frame; freed with the game.
   */
  animator(): Animator {
    const a = new Animator(new Object3D());
    this.animators.push(a);
    return a;
  }

  /** @internal Each frame: every animator the game made. */
  tick(dtMs: number): void {
    for (const a of this.animators) a.update(dtMs);
  }

  /** Animated instances, for stats. */
  get animated(): number {
    return this.animators.reduce((n, a) => n + a.count, 0);
  }

  /**
   * The model's meshes with where each sits, for an `InstancedMesh` per part (a crowd of the same
   * model in one draw call per part). Empty when the model is not loaded.
   */
  parts(key: string, pack?: string): ModelPart[] {
    const m = this.get(key, pack);
    if (!m) return [];
    m.root.updateMatrixWorld(true);
    const out: ModelPart[] = [];
    m.root.traverse((o) => {
      const mesh = o as Mesh;
      if ((mesh as { isMesh?: boolean }).isMesh && mesh.geometry)
        out.push({
          geometry: mesh.geometry,
          material: mesh.material,
          matrix: mesh.matrixWorld.clone(),
        });
    });
    return out;
  }

  /** Every model loaded, for stats. */
  all(): LoadedModel[] {
    return [...new Set(this.models.values())];
  }

  get bytes(): number {
    return this.all().reduce((a, m) => a + m.bytes, 0);
  }

  /** @internal The loader adds a model under `pack/key`, and under `key` for the first pack. */
  add(model: LoadedModel): void {
    this.models.set(`${model.pack}/${model.info.key}`, model);
    if (!this.models.has(model.info.key)) this.models.set(model.info.key, model);
    this.changes += 1;
  }

  /** @internal */
  destroy(): void {
    for (const a of this.animators) a.dispose();
    this.animators.length = 0;
    const seen = new Set<object>();
    for (const m of this.all())
      m.root.traverse((o) => {
        const mesh = o as Mesh;
        if (mesh.geometry && !seen.has(mesh.geometry)) {
          seen.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        const mats = mesh.material
          ? Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material]
          : [];
        for (const mat of mats) {
          if (seen.has(mat)) continue;
          seen.add(mat);
          for (const v of Object.values(mat))
            if (v && (v as { isTexture?: boolean }).isTexture) (v as { dispose(): void }).dispose();
          mat.dispose();
        }
      });
    this.models.clear();
  }
}
