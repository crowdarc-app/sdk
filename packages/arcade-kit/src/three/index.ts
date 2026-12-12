/**
 * @platform/arcade-kit/three (ADR-041): the three.js runtime for `arcade3d` games (browser only),
 * on three.js 0.187.0 exactly. A game imports `three` itself at the same exact version (pnpm keeps
 * one copy).
 *
 * - `Arcade3DModule` / `Arcade3DGame` / `Arcade3DContext` / `Arcade3DKit`: the contract.
 * - `mountArcade3D`: mounts a module in a browser host.
 * - `Stage3D`, `CameraRig` (root export), `ModelBook`, `FacePhotos`, `Particles3D`, `Gifts3D`.
 * - For CPU renderers: `Copies` and `bakeInstances` (no instancing), `warmUp` (no first-draw compiles).
 */

export type { PlayOptions, SoundHost, SoundStats } from '../pixi/sound.ts';
export { ArcadeSound, EffectLayer } from '../pixi/sound.ts';
export { CANVAS_2D, drawFace, drawPhoto, loadImage as loadAvatarImage } from '../web/faces.ts';
export * from './animate.ts';
export * from './copies.ts';
export * from './crowd.ts';
export * from './geometry-batch.ts';
export * from './gifts.ts';
export * from './look.ts';
export * from './models.ts';
export * from './module.ts';
export * from './mount.ts';
export * from './packs.ts';
export * from './particles.ts';
export * from './photos.ts';
export * from './racer-card.ts';
export * from './racer-label.ts';
export { RoadLoop } from './road-loop.ts';
export * from './stage.ts';
export * from './warm-up.ts';
