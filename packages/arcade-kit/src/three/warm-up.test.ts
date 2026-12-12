import {
  BoxGeometry,
  Group,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  Scene,
  Vector4,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import { Copies } from './copies.ts';
import { warmUp } from './warm-up.ts';

describe('warmUp', () => {
  it('draws hidden, empty and extra things once into one pixel, then puts everything back', () => {
    const scene = new Scene();
    const hidden = new Mesh(new BoxGeometry(), new MeshLambertMaterial());
    hidden.visible = false;
    const copies = new Copies(new BoxGeometry(), new MeshLambertMaterial(), 8);
    const kept = new Group();
    const gift = new Mesh(new BoxGeometry(), new MeshLambertMaterial());
    const shelf = new Group();
    const helper = new Mesh(new BoxGeometry(), new MeshLambertMaterial());
    shelf.add(helper);
    scene.add(hidden, copies, kept);

    const seen: Record<string, unknown>[] = [];
    let viewport = new Vector4(0, 0, 1080, 1920);
    let scissor = false;
    const renderer = {
      getViewport: (v: Vector4) => v.copy(viewport),
      setViewport: (x: Vector4 | number, y?: number, w?: number, h?: number) => {
        viewport = typeof x === 'number' ? new Vector4(x, y, w, h) : x.clone();
      },
      setScissor: () => {},
      setScissorTest: (on: boolean) => {
        scissor = on;
      },
      render: (s: Scene) => {
        seen.push({
          scissor,
          width: viewport.z,
          hidden: hidden.visible,
          copies: copies.geometry.drawRange.count,
          giftIn: gift.parent?.parent === s,
          helperIn: helper.parent?.parent === s,
          giftCulled: gift.frustumCulled,
        });
      },
    } as unknown as WebGLRenderer;

    warmUp(renderer, scene, new PerspectiveCamera(), [gift, helper]);
    expect(seen).toEqual([
      {
        scissor: true,
        width: 1,
        hidden: true,
        copies: 3,
        giftIn: true,
        helperIn: true,
        giftCulled: false,
      },
    ]);
    // All back as it was.
    expect(scissor).toBe(false);
    expect(viewport.z).toBe(1080);
    expect(hidden.visible).toBe(false);
    expect(copies.geometry.drawRange.count).toBe(0);
    expect(gift.parent).toBeNull();
    expect(gift.frustumCulled).toBe(true);
    expect(helper.parent).toBe(shelf);
    expect(scene.children).toEqual([hidden, copies, kept]);
  });
});
