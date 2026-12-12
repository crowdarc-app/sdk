import { BoxGeometry } from 'three';
import { expect, it } from 'vitest';
import { GeometryBatch } from './geometry-batch.ts';

it('bakes transforms and linear colors, can be flushed twice, and leaves source geometry intact', () => {
  const shape = new BoxGeometry(),
    batch = new GeometryBatch();
  batch.add(shape, '#ff0000', 2, 0, 0, 2, 1, 1);
  batch.add(shape, '#0000ff', -3, 0, 0);
  const geometry = batch.finish()!;
  geometry.computeBoundingBox();
  expect(geometry.boundingBox?.min.x).toBe(-3.5);
  expect(geometry.boundingBox?.max.x).toBe(3);
  const colors = geometry.getAttribute('color');
  expect(colors.getX(0)).toBe(1);
  expect(colors.getZ(colors.count - 1)).toBe(1);
  expect(shape.index).not.toBeNull();
  expect(shape.hasAttribute('color')).toBe(false);
  expect(batch.finish()).toBeNull();
  geometry.dispose();
  shape.dispose();
});

it('retains shared vertices and offsets indices across indexed and unindexed parts', () => {
  const box = new BoxGeometry(),
    triangles = box.toNonIndexed();
  const batch = new GeometryBatch({ indexed: true });
  batch.add(box, 0xff0000, -1, 0, 0);
  batch.add(triangles, 0x0000ff, 1, 0, 0);
  const result = batch.finish();
  expect(result?.getAttribute('position').count).toBe(24 + 36);
  expect(result?.index?.count).toBe(72);
  expect(result?.index?.getX(36)).toBe(24);
  expect(result?.getAttribute('color').getZ(24)).toBe(1);
  expect(triangles.index).toBeNull();
  expect(box.getAttribute('position').getX(0)).toBe(0.5);
  result?.dispose();
  box.dispose();
  triangles.dispose();
});
