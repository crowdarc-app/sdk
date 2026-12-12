import type { GameHardware } from '@platform/event-contracts';
import type { SceneEventSource, SceneSpec, Surface, Zones } from '@platform/scene-kit';
import type { ArcadeInputs, Room } from '../inputs.ts';
import { NO_PACKS, type PackSource } from '../pack.ts';
import { ArcadeSound, type SoundHost, type SoundStats } from '../pixi/sound.ts';
import type { RenderPreference } from '../render-profile.ts';
import { teamLooks } from '../tones.ts';
import {
  arenaPlayRect,
  distanceToFit,
  FEED_TOP_PX,
  playRect,
  type QualityLevel,
  type Rect,
} from '../view3d.ts';
import { Crowd } from './crowd.ts';
import { Gifts3D } from './gifts.ts';
import type { Arcade3DGame, Arcade3DKit, Arcade3DModule } from './module.ts';
import { PackBook3D } from './packs.ts';
import { Particles3D } from './particles.ts';
import { FacePhotos } from './photos.ts';
import { Stage3D, type Stage3DStats } from './stage.ts';

export interface Mount3DOptions {
  host: HTMLElement;
  height: number;
  scale: number;
  zones: Zones;
  surface: Surface;
  scene: SceneSpec;
  gameName: string;
  calm: boolean;
  transparent?: boolean;
  maxFps?: number;
  profile?: 'phone' | 'desktop';
  renderProfile?: RenderPreference;
  hardware?: GameHardware;
  /** Legacy starting quality. */
  quality?: QualityLevel;
  packs?: PackSource;
  /** Show profile pictures for `url` avatars (default true; only proxied paths are ever loaded). */
  photos?: boolean;
  /** A local photo source for self-contained practice builds. Receives validated proxy paths. */
  loadPhoto?: typeof import('../web/faces.ts').loadImage;
  source: SceneEventSource;
  sound?: SoundHost | null;
  inputs: () => ArcadeInputs;
  room: () => Room;
  /** The 3D view cannot go on (the WebGL context was lost): the page draws the scene instead. */
  onLost?: () => void;
  /** Rebuild a provisional view after a late art pack completes. */
  onLateArt?: () => void;
}

export interface Arcade3DStats extends Stage3DStats {
  renderer: 'arcade3d';
  particles: number;
  /** Members of every crowd drawn. */
  crowd: number;
  photos: {
    photos: number;
    generated: number;
    failed: number;
    loading: number;
    cellsFree: number;
    uploaded: number;
  };
  /** The game's `.glb` files loaded, MB, and how many. */
  modelMb: number;
  models: number;
  /** Model instances being animated (`kit.models.animate` / `animator`). */
  animated: number;
  /** What did not load (missing, refused, over budget). */
  problems: string[];
  play: Rect;
  sound: SoundStats;
  /** What the game reported (`kit.report`). */
  game: Record<string, number | string | boolean>;
}

export interface Arcade3DHandle {
  resize(height: number, scale: number, zones: Zones): void;
  setCalm(calm: boolean): void;
  /** The room or layout changed. */
  relayout(): void;
  stats(): Arcade3DStats;
  readonly kit: Arcade3DKit;
  destroy(): void;
}

/** Wait (briefly) for the first public state, for a module that picks its art by the match. */
async function firstState(
  inputs: () => ArcadeInputs,
  timeoutMs: number,
): Promise<Readonly<Record<string, unknown>> | null> {
  const end = performance.now() + timeoutMs;
  while (performance.now() < end) {
    const state = inputs().state;
    if (state) return state;
    await new Promise((r) => setTimeout(r, 50));
  }
  return inputs().state;
}

/**
 * Mount a 3D module (ADR-041): the stage, the kit around it (packs, models, faces, particles, gift
 * reactions, sound), the module's game, and the events and frames that drive it. Throws
 * `Arcade3DUnavailable` when WebGL2 is missing; the page then draws the scene.
 */
export async function mountArcade3D(
  module: Arcade3DModule,
  o: Mount3DOptions,
): Promise<Arcade3DHandle> {
  const profile = o.profile ?? 'desktop';
  const stage = new Stage3D({
    host: o.host,
    height: o.height,
    scale: o.scale,
    zones: o.zones,
    calm: o.calm,
    profile,
    transparent: o.transparent ?? false,
    ...(o.maxFps !== undefined && { maxFps: o.maxFps }),
    ...(o.hardware && { hardware: o.hardware }),
    ...(o.renderProfile && { renderProfile: o.renderProfile }),
    ...(o.quality && { quality: o.quality }),
    ...(module.software && { software: module.software }),
  });
  let game: Arcade3DGame | null = null;
  let packs: PackBook3D | null = null;
  let photos: FacePhotos | null = null;
  let particles: Particles3D | null = null;
  let sound: ArcadeSound | null = null;
  try {
    const first = module.wants ? await firstState(o.inputs, 2_000) : null;
    packs = await PackBook3D.load(o.packs ?? NO_PACKS, module.packs ?? [], {
      budget: stage.budget,
      modelBytes: stage.budgets.modelBytes,
      ...(o.onLateArt && { onLateArt: o.onLateArt }),
      ...(module.wants && {
        wants: (pack, key) => module.wants?.(pack, key, profile, first) ?? true,
      }),
    });
    if (packs.problems.length > 0) console.info('[arcade3d] packs:', packs.problems.join(' | '));
    photos = new FacePhotos({
      renderer: stage.renderer,
      budget: stage.budget,
      photos: o.photos ?? true,
      ...(o.loadPhoto && { loadPhoto: o.loadPhoto }),
    });
    const parts = new Particles3D({
      max: stage.budgets.particles,
      motion: () => stage.motion,
      quality: () => stage.quality.particles,
    });
    particles = parts;
    stage.scene.add(parts.points);
    const teams = teamLooks(o.scene);
    const gifts = new Gifts3D({ stage, particles: parts, teams });
    const book = packs;
    sound = new ArcadeSound({
      host: o.sound ?? null,
      lookup: (key) => book.sound(key),
      keys: module.sounds ?? [],
      profile,
      calm: o.calm,
    });
    const reports: Record<string, number | string | boolean> = {};
    const feedTop = module.feed ? 0 : FEED_TOP_PX;
    const play = (): Rect =>
      module.broadcastLayout === 'arena'
        ? arenaPlayRect(o.room(), o.surface)
        : playRect(o.room(), { feedTopPx: feedTop, margin: 12 });
    stage.setPlay(play());
    const sfx = sound;
    const faces = photos;
    const crowds: Crowd[] = [];
    const kit: Arcade3DKit = {
      stage,
      models: book.models,
      art: book,
      photos: faces,
      particles: parts,
      gifts,
      sound: sfx,
      teams,
      crowd: (c) => {
        const crowd = new Crowd(faces, teams, c);
        stage.scene.add(crowd.faces);
        if (crowd.bodies) stage.scene.add(crowd.bodies);
        crowds.push(crowd);
        return crowd;
      },
      play: () => stage.play,
      fit: (size, f = {}) => {
        const d = distanceToFit(
          size,
          stage.rig.pose.fov,
          { w: stage.width, h: stage.height },
          stage.play,
          // A distance multiplier, not a share: never one that puts the camera in the scene.
          f.margin === undefined ? undefined : Math.min(4, Math.max(0.5, f.margin)),
        );
        stage.rig.home({ ...stage.rig.pose, distance: d });
        return d;
      },
      report: (key, value) => {
        reports[key] = value;
      },
    };
    game = await module.mount({
      kit,
      scene: o.scene,
      gameName: o.gameName,
      surface: o.surface,
      zones: () => stage.zones,
      room: o.room,
      inputs: o.inputs,
    });
    const g = game;
    // The first frame is drawn where the game put the camera, not eased in from the default.
    stage.rig.home(stage.rig.pose, true);
    const off = o.source.on((e) => g.event?.(e));
    const relayout = () => {
      stage.setPlay(play());
      g.layout?.();
    };
    const unFrame = stage.onFrame((dt, now) => {
      faces.tick();
      g.frame(dt, now);
      book.models.tick(dt);
      for (const c of crowds) c.tick();
      parts.update(dt, stage.renderer, stage.camera);
      sfx.tick();
    });
    const unQuality = stage.onQuality((q) => g.quality?.(q));
    stage.onContextLost(() => o.onLost?.());
    let destroyed = false;
    return {
      kit,
      resize: (height, scale, zones) => {
        stage.resize(height, scale, zones);
        relayout();
      },
      setCalm: (calm) => {
        stage.setCalm(calm);
        sfx.setCalm(calm);
      },
      relayout,
      stats: () => ({
        ...stage.stats(),
        renderer: 'arcade3d',
        particles: parts.count,
        crowd: crowds.reduce((a, c) => a + c.count, 0),
        photos: faces.stats,
        modelMb: book.modelMb,
        models: book.models.all().length,
        animated: book.models.animated,
        problems: [...book.problems],
        play: stage.play,
        sound: sfx.stats(),
        game: { ...reports },
      }),
      destroy: () => {
        if (destroyed) return;
        destroyed = true;
        off();
        unFrame();
        unQuality();
        g.destroy?.();
        sfx.destroy();
        parts.dispose();
        for (const c of crowds) c.dispose();
        faces.destroy();
        book.destroy();
        stage.destroy();
      },
    };
  } catch (err) {
    game?.destroy?.();
    sound?.destroy();
    particles?.dispose();
    photos?.destroy();
    packs?.destroy();
    stage.destroy();
    throw err;
  }
}
