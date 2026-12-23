import { PerspectiveCamera, Scene, type Vector2, type WebGLRenderer } from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOOK, focusRange, Glow } from './look.ts';
import { glowBytes } from './stage.ts';

// The composer builds its actual pass list and render targets in Node. Only
// queries about viewport size are needed until a pass submits draw calls.
function viewport(scale: number) {
  return {
    getSize: (out: Vector2) => out.set(360, 640),
    getDrawingBufferSize: (out: Vector2) => out.set(360 * scale, 640 * scale),
    getPixelRatio: () => scale,
  } as unknown as WebGLRenderer;
}

describe('depth-aware focus', () => {
  it('bounds invalid or excessive ranges without modifying module settings', () => {
    const focus = Object.freeze({ distance: -1, band: -2, blur: 40 });
    expect(focusRange(focus)).toEqual({ distance: 0.001, band: 0, blur: 12 });
    expect(focusRange({ distance: Infinity, band: NaN, blur: -Infinity })).toEqual({
      distance: 0.001,
      band: 0,
      blur: 0,
    });
  });

  it('leaves the existing bloom path free of focus attachments by default', () => {
    const pipeline = new Glow(viewport(1), new Scene(), new PerspectiveCamera(), {
      ...DEFAULT_LOOK,
      bloom: 0.5,
    });
    try {
      expect(pipeline.composer.readBuffer.depthTexture).toBeNull();
      expect(pipeline.composer.writeBuffer.depthTexture).toBeNull();
      expect(glowBytes(360 * 640)).toBe(glowBytes(360 * 640, false));
      expect(glowBytes(360 * 640, true)).toBeGreaterThan(glowBytes(360 * 640));
      expect(glowBytes(100)).toBe(6736);
      expect(glowBytes(100, true, false)).toBe(6800);
      expect(glowBytes(100, true)).toBe(7536);
    } finally {
      pipeline.dispose();
    }
  });

  it('tracks swaps and lens changes when focusing with bloom off', () => {
    const camera = new PerspectiveCamera();
    const look = { ...DEFAULT_LOOK, bloom: 0, focus: { distance: 10, band: 2, blur: 6 } };
    const pipeline = new Glow(viewport(1), new Scene(), camera, look);
    const { composer } = pipeline;
    const pass = composer.passes.find((p) => p instanceof ShaderPass && p.material.uniforms.focal);
    if (!(pass instanceof ShaderPass)) throw Error('Missing focus pass');
    const bloom = composer.passes.find((p) => p instanceof UnrealBloomPass);
    const uniforms = pass.material.uniforms;
    const dispose = vi.spyOn(pass, 'dispose');
    const draw = vi.spyOn(composer, 'render').mockImplementation(() => composer.swapBuffers());
    try {
      expect(bloom?.enabled).toBe(false);
      expect(composer.readBuffer).toMatchObject({ samples: 4, depthBuffer: true });
      const first = composer.readBuffer.depthTexture;
      const second = composer.writeBuffer.depthTexture;
      expect(first).toBeTruthy();
      expect(second).toBeNull();
      expect(composer.writeBuffer).toMatchObject({ samples: 0, depthBuffer: false });
      pipeline.draw(16);
      expect(draw).toHaveBeenCalledWith(0.016);
      expect(pipeline.drewBloom).toBe(false);
      expect(uniforms.depth?.value).toBe(first);
      expect(uniforms.focal?.value.toArray()).toEqual([10, 2, 6]);
      pipeline.set({ ...look, bloom: 0.6, focus: { distance: 4, band: 0.3, blur: 15 } });
      expect(bloom?.enabled).toBe(true);
      camera.fov = 52;
      camera.updateProjectionMatrix();
      pipeline.draw(20);
      expect(uniforms.depth?.value).toBe(first);
      expect(composer.readBuffer.depthTexture).toBeNull();
      expect(uniforms.focal?.value.toArray()).toEqual([4, 0.3, 12]);
      expect(uniforms.inverseProjection?.value).toEqual(camera.projectionMatrixInverse);
      expect(pipeline.drewBloom).toBe(true);
      pipeline.set(look);
      pipeline.draw(16);
      expect(pipeline.drewBloom).toBe(true);
      pipeline.resize(viewport(2));
      expect(pipeline.drewBloom).toBe(false);
      expect(composer.readBuffer).toMatchObject({ width: 720, height: 1280 });
      pipeline.draw(16);
      expect(uniforms.depth?.value).toBe(composer.writeBuffer.depthTexture);
    } finally {
      pipeline.dispose();
    }
    expect(dispose).toHaveBeenCalledOnce();
  });
});
