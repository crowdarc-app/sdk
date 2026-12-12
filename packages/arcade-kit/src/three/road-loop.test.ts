import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { RoadLoop } from './road-loop.ts';

it('wraps world distances in either direction and offsets a lane perpendicular to travel', () => {
  const loop = new RoadLoop([
    [0, 0, 0],
    [0, 2, 20],
    [20, 1, 20],
    [20, 0, 0],
  ]);
  const left = new Vector3(),
    right = new Vector3(),
    again = new Vector3();
  const yaw = loop.sample(-1, -2, left);
  loop.sample(loop.length - 1, 2, right);
  loop.sample(loop.length * 2 - 1, -2, again);
  expect(again.distanceTo(left)).toBeLessThan(0.00001);
  expect(right.distanceTo(left)).toBeCloseTo(4);
  expect(
    right
      .clone()
      .sub(left)
      .dot(new Vector3(Math.sin(yaw), 0, Math.cos(yaw))),
  ).toBeCloseTo(0);
  expect(
    () =>
      new RoadLoop([
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ]),
  ).toThrow();
});
