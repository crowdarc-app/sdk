import {
  type BufferGeometry,
  Color,
  type ColorRepresentation,
  Euler,
  Float32BufferAttribute,
  Matrix4,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Bake flat-colour scenery into one draw call per material. Inputs remain owned by the caller. */
export class GeometryBatch {
  private parts: BufferGeometry[] = [];
  private readonly indexed: boolean;
  /** Keep shared vertices for curved meshes. The default retains the original triangle layout. */
  constructor(options: { indexed?: boolean } = {}) {
    this.indexed = options.indexed ?? false;
  }
  add(
    shape: BufferGeometry,
    tint: ColorRepresentation,
    x: number,
    y: number,
    z: number,
    width = 1,
    height = 1,
    depth = 1,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    const part = !this.indexed && shape.index ? shape.toNonIndexed() : shape.clone();
    for (const key of Object.keys(part.attributes)) {
      if (key !== 'position' && key !== 'normal') part.deleteAttribute(key);
    }
    if (!part.hasAttribute('normal')) part.computeVertexNormals();
    if (this.indexed && !part.index) {
      // A batch can mix indexed surfaces and triangle soup.
      part.setIndex(Array.from({ length: part.getAttribute('position').count }, (_, i) => i));
    }
    part.applyMatrix4(
      new Matrix4().compose(
        new Vector3(x, y, z),
        new Quaternion().setFromEuler(new Euler(rx, ry, rz)),
        new Vector3(width, height, depth),
      ),
    );
    const n = part.getAttribute('position').count,
      colors = new Float32Array(n * 3);
    const color = new Color(tint);
    for (let i = 0; i < n; i++) color.toArray(colors, i * 3);
    part.setAttribute('color', new Float32BufferAttribute(colors, 3));
    this.parts.push(part);
  }
  /** Finish a batch and release its intermediate geometries. Caller owns the result. */
  finish(): BufferGeometry | null {
    if (!this.parts.length) return null;
    const geometry = mergeGeometries(this.parts);
    for (const part of this.parts) part.dispose();
    this.parts = [];
    return geometry;
  }
}
