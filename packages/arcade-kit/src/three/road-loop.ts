import { CatmullRomCurve3, Vector3 } from 'three';

/** A closed, graded road measured in world units. Local +Z points forward, +X to the right.
 * The mesh, walkers, props and camera can sample the same lane across the lap seam. */
export class RoadLoop {
  readonly length: number;
  private readonly curve: CatmullRomCurve3;
  private readonly tangent = new Vector3();

  constructor(knots: readonly (readonly [number, number, number])[]) {
    if (knots.length < 3) throw new RangeError('A road loop needs at least three knots');
    this.curve = new CatmullRomCurve3(
      knots.map(([x, y, z]) => new Vector3(x, y, z)),
      true,
    );
    this.curve.arcLengthDivisions = Math.max(256, knots.length * 96);
    this.length = this.curve.getLength();
    if (!Number.isFinite(this.length) || this.length < 0.001)
      throw new RangeError('Road length must be positive');
  }

  sample(metres: number, lane: number, position: Vector3): number {
    const laps = metres / this.length;
    const u = laps - Math.floor(laps);
    this.curve.getPointAt(u, position);
    this.curve.getTangentAt(u, this.tangent);
    const yaw = Math.atan2(this.tangent.x, this.tangent.z);
    position.x += Math.cos(yaw) * lane;
    position.z -= Math.sin(yaw) * lane;
    return yaw;
  }
}
