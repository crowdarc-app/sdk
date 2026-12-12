import { type Camera, Group, type Object3D, type Scene, Vector4, type WebGLRenderer } from 'three';

/*
 * three.js compiles a material's program on its first draw, and the browser's GL then builds a
 * pipeline for each new mix of program, vertex layout and state on its first draw too. On a GPU
 * that is a short hitch; on a CPU renderer (SwiftShader, llvmpipe: the cloud render worker, OBS on a
 * PC without a GPU) each one is compiled to machine code: hundreds of milliseconds, several seconds
 * when the meadow, a gift's model and a crowd arrive together. Mid-LIVE that is a frozen overlay.
 */

/**
 * Draws everything a scene will draw once, into a single pixel, so the first real frame of each
 * thing costs nothing more: hidden objects shown for the draw, empty geometry (a draw range of 0,
 * `Copies` with none shown yet) drawn as one triangle, and `extra` models that are not in the
 * scene yet (a gift's vehicle, a helper) added for the draw. Everything is put back afterwards.
 * Call it after building the scene, before the first frame.
 */
export function warmUp(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  extra: readonly Object3D[] = [],
): void {
  const warm = new Group();
  const parents = extra.map((o) => o.parent);
  if (extra.length) warm.add(...extra);
  const culled: Object3D[] = [];
  warm.traverse((o) => {
    if (o.frustumCulled) culled.push(o);
    o.frustumCulled = false;
  });
  scene.add(warm);
  const hidden: Object3D[] = [];
  const empty: { range: { start: number; count: number }; start: number; count: number }[] = [];
  scene.traverse((o) => {
    if (!o.visible) hidden.push(o);
    const g = (o as Object3D & { geometry?: { drawRange?: { start: number; count: number } } })
      .geometry;
    const range = g?.drawRange;
    if (range && range.count === 0) empty.push({ range, start: range.start, count: range.count });
  });
  for (const o of hidden) o.visible = true;
  for (const e of empty) {
    e.range.start = 0;
    e.range.count = 3;
  }
  const viewport = renderer.getViewport(new Vector4());
  renderer.setScissorTest(true);
  renderer.setScissor(0, 0, 1, 1);
  renderer.setViewport(0, 0, 1, 1);
  try {
    renderer.render(scene, camera);
  } finally {
    renderer.setScissorTest(false);
    renderer.setViewport(viewport);
    for (const e of empty) {
      e.range.start = e.start;
      e.range.count = e.count;
    }
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    scene.remove(warm);
    extra.forEach((o, k) => {
      const p = parents[k];
      if (p) p.add(o);
      else warm.remove(o);
    });
  }
}
