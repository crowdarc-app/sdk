import {
  BufferAttribute,
  BufferGeometry,
  type Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  type InstancedMesh,
  type Material,
  Matrix3,
  Matrix4,
  Mesh,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/*
 * Many copies of a small shape without an InstancedMesh. A CPU-only renderer (SwiftShader,
 * llvmpipe: the cloud render worker, OBS on a PC without a GPU, the e2e browsers) draws an
 * instanced mesh one instance at a time, each with its own setup: 3,000 grass tufts cost 30 ms a
 * frame there whatever their size on screen, the same tufts in one plain mesh about nothing. On a
 * GPU both are cheap. So a game with hundreds of copies of something uses `Copies` (copies that
 * move: grass around the camera, falling things) or `bakeInstances` (copies that never move: an
 * orchard), not an InstancedMesh.
 */

export interface CopiesOptions {
  /** A colour per copy (`setTint`), multiplying the material's vertex colours (turned on). */
  tint?: boolean;
  /** More values per copy for the game's own shader: attribute name → floats (1–4). */
  extra?: Record<string, number>;
}

const PATCHED = Symbol('copies');

/**
 * Up to `capacity` copies of `template` in one draw call, each placed by a position, a turn about
 * y and a scale, like an InstancedMesh whose matrices only do that. The template's vertices are
 * stored once per slot; placing a copy writes a few numbers per vertex, and the vertex shader
 * applies them where three.js applies an instance matrix (so a material's own changes to
 * `transformed` stay in the shape's space, as with instancing).
 *
 * The material is changed for copies (in `onBeforeCompile`, keeping the material's own change):
 * use it for copies only. Copies cast no shadow. In the shader: `copyPos` (vec3, the copy's
 * position) and `copyRot` (vec2, cos and sin of the turn times the scale), and the `extra`
 * attributes the game declares itself.
 */
export class Copies extends Mesh {
  readonly capacity: number;
  /** Vertices of one copy. */
  readonly vertices: number;
  private readonly indices: number;
  private n = 0;
  private readonly pos: BufferAttribute;
  private readonly rot: BufferAttribute;
  private readonly tintAttr: BufferAttribute | null;
  private readonly extras = new Map<string, BufferAttribute>();
  /** Per attribute, the first and last copy changed since the last commit. */
  private readonly dirty = new Map<BufferAttribute, [number, number]>();

  constructor(
    template: BufferGeometry,
    material: Material,
    capacity: number,
    o: CopiesOptions = {},
  ) {
    const nv = template.getAttribute('position').count;
    const geo = new BufferGeometry();
    for (const [name, a] of Object.entries(template.attributes)) {
      const src = a.array as ArrayLike<number>;
      const size = a.itemSize;
      const out = new Float32Array(capacity * nv * size);
      for (let c = 0; c < capacity; c++)
        for (let v = 0; v < nv * size; v++) out[c * nv * size + v] = src[v] as number;
      geo.setAttribute(name, new Float32BufferAttribute(out, size, a.normalized));
    }
    if (o.tint && !template.getAttribute('color')) {
      geo.setAttribute(
        'color',
        new Float32BufferAttribute(new Float32Array(capacity * nv * 3).fill(1), 3),
      );
    }
    const idx = template.index
      ? Array.from(template.index.array as ArrayLike<number>)
      : Array.from({ length: nv }, (_, i) => i);
    const all = new (capacity * nv > 65535 ? Uint32Array : Uint16Array)(capacity * idx.length);
    for (let c = 0; c < capacity; c++)
      for (let k = 0; k < idx.length; k++) all[c * idx.length + k] = (idx[k] as number) + c * nv;
    geo.setIndex(new BufferAttribute(all, 1));
    const dyn = (size: number, fill = 0) => {
      const a = new Float32BufferAttribute(new Float32Array(capacity * nv * size).fill(fill), size);
      a.setUsage(DynamicDrawUsage);
      return a;
    };
    const pos = dyn(3);
    const rot = dyn(2);
    geo.setAttribute('copyPos', pos);
    geo.setAttribute('copyRot', rot);
    const tint = o.tint ? dyn(3, 1) : null;
    if (tint) geo.setAttribute('copyTint', tint);
    super(geo, material);
    this.capacity = capacity;
    this.vertices = nv;
    this.indices = idx.length;
    this.pos = pos;
    this.rot = rot;
    this.tintAttr = tint;
    for (const [name, size] of Object.entries(o.extra ?? {})) {
      const a = dyn(size);
      geo.setAttribute(name, a);
      this.extras.set(name, a);
    }
    this.frustumCulled = false;
    geo.setDrawRange(0, 0);
    patchForCopies(material, !!o.tint);
  }

  /** How many copies are drawn (the first `shown`). Not `count`: Mesh has one of its own. */
  get shown(): number {
    return this.n;
  }
  set shown(n: number) {
    this.n = Math.max(0, Math.min(this.capacity, n));
    this.geometry.setDrawRange(0, this.n * this.indices);
  }

  /** Places copy `i`: its origin at (x, y, z), turned `yaw` about y, scaled `scale`. */
  place(i: number, x: number, y: number, z: number, yaw = 0, scale = 1): void {
    const c = Math.cos(yaw) * scale,
      s = Math.sin(yaw) * scale;
    this.fill(this.pos, i, x, y, z);
    this.fill(this.rot, i, c, s);
  }

  /** The colour of copy `i` (with `tint`). */
  setTint(i: number, color: Color): void {
    if (this.tintAttr) this.fill(this.tintAttr, i, color.r, color.g, color.b);
  }

  /** The values of an `extra` attribute for copy `i`. */
  setExtra(name: string, i: number, ...values: number[]): void {
    const a = this.extras.get(name);
    if (a) this.fill(a, i, ...values);
  }

  /**
   * Hides copy `i` (it collapses to a point and draws nothing) without moving the others: for one
   * copy that goes away between rebuilds, which then sends a few numbers instead of every copy.
   */
  hide(i: number): void {
    this.place(i, 0, -1e4, 0, 0, 0);
  }

  /**
   * Sends what changed to the GPU: the span from the first to the last copy changed since the last
   * commit, nothing else. Call once after placing.
   */
  commit(): void {
    const nv = this.vertices;
    for (const [a, [lo, hi]] of this.dirty) {
      a.clearUpdateRanges();
      a.addUpdateRange(lo * nv * a.itemSize, (hi - lo + 1) * nv * a.itemSize);
      a.needsUpdate = true;
    }
    this.dirty.clear();
  }

  private fill(a: BufferAttribute, i: number, ...v: number[]): void {
    if (i < 0 || i >= this.capacity) return;
    const arr = a.array as Float32Array,
      size = a.itemSize,
      nv = this.vertices;
    let o = i * nv * size;
    for (let k = 0; k < nv; k++, o += size) for (let j = 0; j < size; j++) arr[o + j] = v[j] ?? 0;
    const d = this.dirty.get(a);
    if (d) {
      if (i < d[0]) d[0] = i;
      if (i > d[1]) d[1] = i;
    } else this.dirty.set(a, [i, i]);
  }
}

/** Adds the copies' placement to a material's vertex shader, once, after its own change. */
function patchForCopies(material: Material, tint: boolean): void {
  const m = material as Material & { [PATCHED]?: boolean; vertexColors: boolean };
  if (m[PATCHED]) return;
  m[PATCHED] = true;
  if (tint) m.vertexColors = true;
  const own = m.onBeforeCompile;
  m.onBeforeCompile = (sh: WebGLProgramParametersWithUniforms, r) => {
    own.call(m, sh, r);
    sh.vertexShader = copiesVertex(sh.vertexShader, tint);
  };
  const key = m.customProgramCacheKey.bind(m);
  m.customProgramCacheKey = () => `${key()}|copies${tint ? '+tint' : ''}`;
}

/** The copies' attributes and placement, in a three.js built-in vertex shader. */
export function copiesVertex(shader: string, tint = false): string {
  return shader
    .replace(
      '#include <common>',
      `#include <common>
attribute vec3 copyPos;
attribute vec2 copyRot;
${tint ? 'attribute vec3 copyTint;' : ''}`,
    )
    .replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
{
  vec2 cr = copyRot / max(length(copyRot), 1e-6);
  objectNormal = vec3(cr.x * objectNormal.x + cr.y * objectNormal.z, objectNormal.y,
    -cr.y * objectNormal.x + cr.x * objectNormal.z);
}`,
    )
    .replace(
      '#include <color_vertex>',
      `#include <color_vertex>
${tint ? '#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\nvColor.rgb *= copyTint;\n#endif' : ''}`,
    )
    .replace(
      '#include <project_vertex>',
      `transformed = copyPos + vec3(copyRot.x * transformed.x + copyRot.y * transformed.z,
  length(copyRot) * transformed.y, -copyRot.y * transformed.x + copyRot.x * transformed.z);
#include <project_vertex>`,
    );
}

export interface BakeOptions {
  /**
   * Also store each instance's origin in this attribute (vec3 per vertex), for a shader that
   * read it from `instanceMatrix[3]` (a phase, a sway).
   */
  origin?: string;
}

/**
 * An InstancedMesh that never moves again, as one plain mesh: each instance's matrix applied to
 * the shape (positions and normals), its instance colour multiplied into the vertex colours. Keeps
 * the name, transform and shadow settings. The InstancedMesh is left as it was (the caller adds
 * the result instead, and disposes the original's geometry if it is not shared).
 */
export function bakeInstances(mesh: InstancedMesh, o: BakeOptions = {}): Mesh {
  const parts: BufferGeometry[] = [];
  const m = new Matrix4(),
    nm = new Matrix3();
  const base = mesh.geometry;
  const colors = mesh.instanceColor;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(base.attributes))
      g.setAttribute(name, (a as BufferAttribute).clone());
    if (base.index) g.setIndex(base.index.clone());
    const p = g.getAttribute('position') as BufferAttribute;
    p.applyMatrix4(m);
    const n = g.getAttribute('normal') as BufferAttribute | undefined;
    if (n) {
      n.applyNormalMatrix(nm.getNormalMatrix(m));
      g.normalizeNormals();
    }
    if (colors) {
      const r = colors.getX(i),
        gg = colors.getY(i),
        b = colors.getZ(i);
      let c = g.getAttribute('color') as BufferAttribute | undefined;
      if (!c) {
        c = new Float32BufferAttribute(new Float32Array(p.count * 3).fill(1), 3);
        g.setAttribute('color', c);
      }
      for (let v = 0; v < c.count; v++) c.setXYZ(v, c.getX(v) * r, c.getY(v) * gg, c.getZ(v) * b);
    }
    if (o.origin) {
      const org = new Float32Array(p.count * 3);
      for (let v = 0; v < p.count; v++)
        org.set([m.elements[12], m.elements[13], m.elements[14]], v * 3);
      g.setAttribute(o.origin, new Float32BufferAttribute(org, 3));
    }
    parts.push(g);
  }
  // A mesh without colours gets white ones where others have them (merging needs the same set).
  if (parts.some((g) => g.getAttribute('color')))
    for (const g of parts)
      if (!g.getAttribute('color'))
        g.setAttribute(
          'color',
          new Float32BufferAttribute(
            new Float32Array(g.getAttribute('position').count * 3).fill(1),
            3,
          ),
        );
  const merged = parts.length ? mergeGeometries(parts) : new BufferGeometry();
  for (const g of parts) g.dispose();
  const material = mesh.material as Material & { vertexColors?: boolean };
  if (colors && !material.vertexColors) {
    material.vertexColors = true;
    material.needsUpdate = true;
  }
  const out = new Mesh(merged, material);
  out.name = mesh.name;
  out.position.copy(mesh.position);
  out.quaternion.copy(mesh.quaternion);
  out.scale.copy(mesh.scale);
  out.castShadow = mesh.castShadow;
  out.receiveShadow = mesh.receiveShadow;
  out.frustumCulled = mesh.frustumCulled;
  out.renderOrder = mesh.renderOrder;
  return out;
}
