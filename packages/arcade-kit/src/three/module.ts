import type { TeamId } from '@platform/event-contracts';
import type { SceneEvent, SceneSpec, Surface, Zones } from '@platform/scene-kit';
import type { ArcadeInputs, Room } from '../inputs.ts';
import type { ArcadeSound } from '../pixi/sound.ts';
import type { TeamLook } from '../tones.ts';
import type { QualityLevel, Rect } from '../view3d.ts';
import type { Crowd, CrowdOptions } from './crowd.ts';
import type { Gifts3D } from './gifts.ts';
import type { ModelBook } from './models.ts';
import type { Particles3D } from './particles.ts';
import type { FacePhotos } from './photos.ts';
import type { SoftwareDraw, Stage3D } from './stage.ts';

export type { ArcadeInputs, Room } from '../inputs.ts';

/**
 * One synchronized, local camera exposure. Borrow the buffers only while
 * rendering. Never put this data into a match, event, recording or report.
 * Stage x/y use a lower-left origin. Positive z points towards the lens in
 * units of the portrait frame height. Angles on head are in radians.
 */
export interface LocalHostFrame {
  /** Premasked subject in the exact orientation of the playfield. */
  canvas: HTMLCanvasElement;
  /** Monotonic capture timestamp, in the rendering window's time base. */
  at: number;
  /** Capture to inference completion. This excludes the display. */
  trackingMs: number;
  light: { warmth: number; exposure: number; side: number };
  /** Top-down RGBA. R = 128 + z * 635, G = coverage, B = hand, A = occluder. */
  depth?: { width: number; height: number; data: Uint8Array };
  points: readonly { part: string; x: number; y: number; z: number }[];
  head?: { x: number; y: number; radius: number; yaw: number; roll: number };
  bounds?: { x: number; y: number; width: number; height: number };
  tracking?: 'ready' | 'slow' | 'lost' | 'multiple';
  camera?: { verticalFov: number };
}

/**
 * How a first-party game plugs a three.js renderer into the platform (ADR-041): the `arcade3d`
 * renderer, next to `scene` and `arcade` (ADR-030). A game owns an `Arcade3DModule` in its own
 * folder (`games/<game>/three/`) and registers it with its host page.
 * The page provides the connection, the scene kit's header, feed, how-to-play card, commands, gift
 * legend, leaderboard and moment cards (the winner, a big gift) as DOM over the canvas, calm mode,
 * the safe zones, and the checked scene fallback for Universal games.
 *
 * Only reviewed first-party code is a 3D module. A game made with the AI builder never runs code in
 * a browser (ADR-025): it stays on the `scene` renderer.
 */

/** The kit, as a 3D module uses it. */
export interface Arcade3DKit {
  /**
   * The renderer, the three.js scene (`stage.scene`: add the world here), the camera and its rig,
   * the quality level, the motion (calm mode), budgets, and the clock.
   *
   * A game may add `stage.camera` to `stage.scene` and give it children (readouts, face badges
   * pinned to the view, placed from `play()` and `viewOffsetFor`): the kit supports it and keeps
   * supporting it. Pinned children move with the camera's shake and roll.
   */
  stage: Stage3D;
  /** The 3D models of the module's packs (`.glb`, cleared rights only): `instance(key)` or null. */
  models: ModelBook;
  /** Pack images, backgrounds and material maps as textures (`texture(key)`, null: draw without). */
  art: Art3D;
  /** Viewers' faces (their photo through our avatar proxy, or a generated face) in one atlas. */
  photos: FacePhotos;
  /**
   * A crowd of viewers' faces (camera-facing, with a team ring) and optional bodies, instanced:
   * one draw call for all its faces, one for its bodies. Added to the scene; freed with the game.
   */
  crowd(o: CrowdOptions): Crowd;
  /** Particle bursts in the world (one draw call for all of them). */
  particles: Particles3D;
  /** Gift reactions by tier (small, medium, big): particles, a camera punch, shake, a flash. */
  gifts: Gifts3D;
  /** The packs' sounds (ADR-040), as in the 2D kit. */
  sound: ArcadeSound;
  teams: Record<TeamId, TeamLook>;
  /**
   * The part of the frame the play goes in (design px): the room less the feed's band and a
   * margin. Recomputed when the page's parts move; `layout()` is called then.
   */
  play(): Rect;
  /**
   * Aim the camera at the middle of `play()` and step back until a `w` × `h` world area (facing
   * the camera at its target) fits inside it. Call it from `layout()`. Returns the distance.
   *
   * `margin` MULTIPLIES that distance (default 1.08): above 1 leaves room around the area, below 1
   * crops into it. It is not a share: it is kept within 0.5..4 (a smaller one would put the camera
   * inside the scene).
   */
  fit(size: { w: number; h: number }, o?: { margin?: number }): number;
  /** A number or word a game wants its e2e to read (`window.__arcade3d.stats().game`). */
  report(key: string, value: number | string | boolean): void;
}

/** Pack art as three.js textures (ADR-041). */
export interface Art3D {
  /** An image, background or material map from the module's packs, or null (missing, not wanted, over budget). */
  texture(key: string, pack?: string): import('three').Texture | null;
  /** Goes up whenever art arrived. */
  readonly version: number;
  readonly problems: readonly string[];
}

export interface Arcade3DContext {
  kit: Arcade3DKit;
  scene: SceneSpec;
  gameName: string;
  surface: Surface;
  zones: () => Zones;
  room: () => Room;
  /** The latest inputs (read them in `frame`): state, status, round, calm, moment, board, gifts. */
  inputs: () => ArcadeInputs;
}

/** A mounted 3D game. */
export interface Arcade3DGame {
  /** Every effect batch, refused command and profile change, as the scene kit hears them. */
  event?(e: SceneEvent): void;
  /** Each frame, before drawing: `dtMs` since the last one, the kit's clock `nowMs`. */
  frame(dtMs: number, nowMs: number): void;
  /** The frame's size or the room changed (call `kit.fit` here). */
  layout?(): void;
  /** The quality level changed (`kit.stage.quality`): turn the game's own extras on or off. */
  quality?(level: QualityLevel): void;
  /** Free what the game made (the kit frees its own, and disposes what is left in its scene). */
  destroy?(): void;
}

export interface Arcade3DModule {
  /** Compact broadcast clock and command rails. The kit fits the camera between them. */
  broadcastLayout?: 'arena';
  /** The game id this module draws. */
  gameId: string;
  /** Packs to load first: their images, backgrounds, material maps, models and (named) sounds. */
  packs?: readonly string[];
  /**
   * Which of the packs' images, backgrounds, maps and models to load on this device and for this match
   * (default: all). Leave out on a phone what the game can draw without (`profile`): a phone's
   * models budget is 4 MB, a desktop's 8 MB.
   */
  wants?(
    pack: string,
    key: string,
    profile: 'phone' | 'desktop',
    state: Readonly<Record<string, unknown>> | null,
  ): boolean;
  /** The pack sounds this module plays (ADR-040). Default: none. */
  sounds?: readonly string[];
  /** As for the 2D kit: `below` puts the feed's two newest lines under the play area. */
  feed?: { below: number };
  /**
   * The page's DOM parts this module draws itself instead (default: none, the page draws all).
   * `moments`: the round-over and gift cards in the middle of the frame. `header`: the game's name
   * and clock on the stream and in replays, while a match runs or is paused. `feed`: the lines about what viewers did (the module says it on its own
   * panels). `camera`: with `header`, the space
   * beside a host camera in a top corner (`inputs().camera`), so it does not push the room down.
   */
  ownParts?: {
    /** The module presents the configured chat words in its own broadcast HUD. */
    commands?: boolean;
    /** Draw both the pre-match title and lobby lesson on non-player surfaces once state arrives. */
    lobby?: boolean;
    moments?: boolean;
    /** The game supplies its own waiting instructions. Hide teaching panels when play starts. */
    instructions?: boolean;
    legend?: boolean;
    board?: boolean;
    header?: boolean;
    feed?: boolean;
    camera?: boolean;
  };
  /**
   * On a CPU renderer (no GPU: the cloud render worker, OBS on such a PC), draw the 3D smaller and
   * without multisampling, the HTML on top still sharp (`SoftwareDraw`). Without it the 3D is drawn
   * at the frame's full size there too. On a GPU it changes nothing.
   */
  software?: SoftwareDraw;
  mount(ctx: Arcade3DContext): Arcade3DGame | Promise<Arcade3DGame>;
}

/** Per drawing window, including a same-origin creator preview in its own frame. */
type HostWindow = Window & {
  __arcadeHostPrediction?: { gameId: string; read(): unknown };
};

/**
 * Attach only the local predicted pose to a creator's view. The callback may return
 * null to show the authoritative pose while paused or reconnecting. Call the returned
 * cleanup function on teardown. No input sender is exposed to the drawing code.
 */
export function provideHostPrediction<T>(
  gameId: string,
  read: () => T | null,
  target: Window = window,
): () => void {
  const view = target as HostWindow;
  const source = { gameId, read };
  view.__arcadeHostPrediction = source;
  return () => {
    if (view.__arcadeHostPrediction === source) delete view.__arcadeHostPrediction;
  };
}

/** Read the creator's local pose in frame(). Spectators and replays use the supplied state. */
export function predictedHost<T>(gameId: string, authoritative: T, target?: Window): T {
  const source = ((target ?? globalThis) as HostWindow).__arcadeHostPrediction;
  return source?.gameId === gameId ? ((source.read() as T | null) ?? authoritative) : authoritative;
}

type LocalSource = { gameId: string; read(): LocalHostFrame | null };
// A camera belongs to a particular host surface, never to the entire window.
// Two matches of the same game may share a document (e.g. Studio previews).
const sources = new WeakMap<HTMLElement, LocalSource>();

/**
 * Register a local cutout for the stage under this element. The host owns
 * camera permission, acquisition, masking and stopping the stream. Remove the
 * source before stopping it or when leaving the match. No global, network or
 * recording fallback is installed.
 */
export function provideLocalHost(
  surface: HTMLElement,
  gameId: string,
  read: () => LocalHostFrame | null,
) {
  const source = { gameId, read };
  sources.set(surface, source);
  return () => {
    if (sources.get(surface) === source) sources.delete(surface);
  };
}

/**
 * Read a borrowed exposure for one draw. Walk only to the nearest camera
 * boundary and fail closed on missing, mismatched or stale frames. Read
 * from the owning window's clock so a same-origin frame can have its own
 * performance time origin.
 */
export function localHostFrame(canvas: HTMLCanvasElement, gameId: string): LocalHostFrame | null {
  let el: HTMLElement | null = canvas;
  while (el) {
    const source = sources.get(el);
    if (source) {
      if (source.gameId !== gameId) return null;
      const frame = source.read();
      const clock = canvas.ownerDocument.defaultView?.performance;
      if (!frame || !clock || !frame.canvas.width || !frame.canvas.height) return null;
      const age = clock.now() - frame.at;
      return age >= 0 && age < 250 ? frame : null;
    }
    el = el.parentElement;
  }
  return null;
}
