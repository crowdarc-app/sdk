import { Shake } from './camera.ts';
import { allowedZoom, type Motion } from './motion.ts';

/**
 * The pure maths of the three.js kit (ADR-041): the camera rig, fitting a play area into the room
 * between the page's shared parts, quality levels and budgets. No three.js and no DOM here, so the
 * rules are tested in Node; `@platform/arcade-kit/three` applies them to a three.js camera.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A rectangle of the design frame (1080 wide), in design px from its top-left corner. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEG = Math.PI / 180;

const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
const copy = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
const ease = (from: number, to: number, k: number) => from + (to - from) * k;
const easeVec = (a: Vec3, b: Vec3, k: number) => {
  a.x = ease(a.x, b.x, k);
  a.y = ease(a.y, b.y, k);
  a.z = ease(a.z, b.z, k);
};
/** The shortest way round from one angle (radians) to another. */
const easeAngle = (from: number, to: number, k: number) => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d * k;
};

// ---------------------------------------------------------------------------------------------
// Layout: the play area inside the room

/**
 * Where the game's play goes: the room between the page's shared parts (`ctx.room()`), less the
 * band where the feed floats over its top (unless the module put the feed `below`), less a margin.
 * Everything that matters is drawn inside it, so nothing important sits under the page's parts.
 */
export function playRect(
  room: { top: number; bottom: number; left: number; right: number },
  o: { feedTopPx?: number; margin?: number } = {},
): Rect {
  const m = o.margin ?? 0;
  const top = room.top + (o.feedTopPx ?? 0) + m;
  const bottom = room.bottom - m;
  const left = room.left + m;
  const right = room.right - m;
  return { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
}

/**
 * The compact arena pins a 72px clock above play and a 56px command row
 * plus a 46px feed line below it (arcade.css). Player controls already have a room.
 */
export function arenaPlayRect(
  room: Parameters<typeof playRect>[0],
  surface: import('@platform/scene-kit').Surface,
): Rect {
  const stream = surface === 'overlay' || surface === 'mobile';
  return playRect(
    { ...room, bottom: room.bottom - (stream ? 106 : 92) },
    { feedTopPx: stream ? 72 : 0, margin: 12 },
  );
}

/**
 * A broadcast camera sees the whole set behind the stream chrome. Keep using the safe
 * room for text and for the player page, where the controls share the viewport.
 */
export function worldFrame(
  surface: import('@platform/scene-kit').Surface,
  stage: { width: number; height: number },
  controls: Rect,
): Rect {
  return surface === 'overlay' || surface === 'mobile'
    ? { x: 0, y: 0, w: stage.width, h: stage.height }
    : controls;
}

/** The feed's band over the top of the room when it floats there (three lines, ADR-030). */
export const FEED_TOP_PX = 150;

/**
 * The camera's view offset (three.js `setViewOffset`) that puts the camera's aim, the middle of
 * its picture, at the middle of `rect` instead of the frame's middle: the world centres in the
 * play area while the canvas still fills the whole frame (behind the page's parts).
 */
export function viewOffsetFor(
  frame: { w: number; h: number },
  rect: Rect,
): { x: number; y: number } {
  return { x: frame.w / 2 - (rect.x + rect.w / 2), y: frame.h / 2 - (rect.y + rect.h / 2) };
}

/**
 * How far from its aim the camera must be for a `w` × `h` world rectangle (facing the camera) to
 * fit inside `rect`, with the camera's vertical field of view `fovDeg` over the whole frame.
 * `margin` > 1 leaves room around it.
 */
export function distanceToFit(
  size: { w: number; h: number },
  fovDeg: number,
  frame: { w: number; h: number },
  rect: Rect,
  margin = 1.08,
): number {
  const t = 2 * Math.tan((fovDeg * DEG) / 2);
  // World units per design px at distance 1.
  const perPx = t / frame.h;
  const byH = size.h / (perPx * rect.h);
  const byW = size.w / (perPx * rect.w);
  return Math.max(byH, byW) * margin;
}

/** The world size of `rect` seen at `distance` from the camera (the inverse of `distanceToFit`). */
export function rectAt(
  distance: number,
  fovDeg: number,
  frame: { w: number; h: number },
  rect: Rect,
): { w: number; h: number } {
  const perPx = (2 * Math.tan((fovDeg * DEG) / 2) * distance) / frame.h;
  return { w: rect.w * perPx, h: rect.h * perPx };
}

// ---------------------------------------------------------------------------------------------
// The camera rig

/** Where the camera rests: it looks at `target` from `distance` away, turned `yaw`, tilted `pitch`. */
export interface RigPose {
  target: Vec3;
  /** Degrees around the vertical axis: 0 looks along -z (the camera sits on +z). */
  yaw: number;
  /** Degrees above the horizon (looking down at the target). */
  pitch: number;
  distance: number;
  /** Vertical field of view, degrees (default 40). */
  fov?: number;
}

/** What the stage applies to the three.js camera each frame. */
export interface RigView {
  position: Vec3;
  target: Vec3;
  fov: number;
  /** Roll, radians (shake). */
  roll: number;
  /** Extra view offset, design px (shake). */
  shakeX: number;
  shakeY: number;
}

export interface FollowOptions {
  /** Distance while following (default: the home distance). */
  distance?: number;
  /** Lead the target by this much (world units, a racer's direction of travel). */
  lead?: Vec3;
}

/** How fast the rig catches up, ms (× the motion's `ease`). */
const RIG_TAU_MS = 320;
const MAX_PUNCH = 1.6;

/**
 * The camera over a 3D world (pure maths, as `Camera` for the 2D kit): it rests on a home pose,
 * may drift slowly around its target (`orbit`), follows a point (a race leader), punches in on one
 * for a moment (a big gift), and shakes. Calm mode and reduced motion never punch, shake or drift,
 * and every change is slower.
 */
export class CameraRig {
  private homePose: Required<RigPose>;
  private yaw: number;
  private pitch: number;
  private distance: number;
  private fov: number;
  private readonly target: Vec3;
  private followAt: Vec3 | null = null;
  private followDistance: number | null = null;
  private orbitDegPerSec = 0;
  private orbitYaw = 0;
  private punchZoom = 1;
  private punchAt: Vec3 | null = null;
  private punchUntil = -1;
  private zoom = 1;
  private clock = 0;
  private snapNext = true;
  readonly shaker = new Shake(18, 0.02);

  constructor(pose: RigPose = { target: v3(), yaw: 0, pitch: 25, distance: 12 }) {
    this.homePose = { fov: 40, ...pose, target: copy(pose.target) };
    this.yaw = this.homePose.yaw;
    this.pitch = this.homePose.pitch;
    this.distance = this.homePose.distance;
    this.fov = this.homePose.fov;
    this.target = copy(this.homePose.target);
  }

  /** Where the camera rests. `snap`: go there at once (a new round, the first frame). */
  home(pose: RigPose, snap = false): void {
    this.homePose = { fov: this.homePose.fov, ...pose, target: copy(pose.target) };
    if (snap) this.snapNext = true;
  }

  get pose(): Readonly<Required<RigPose>> {
    return this.homePose;
  }

  /** Keep a point in the middle (null: back home). */
  follow(point: Vec3 | null, o: FollowOptions = {}): void {
    if (!point) {
      this.followAt = null;
      this.followDistance = null;
      return;
    }
    const lead = o.lead ?? v3();
    this.followAt = { x: point.x + lead.x, y: point.y + lead.y, z: point.z + lead.z };
    this.followDistance = o.distance ?? null;
  }

  /** Drift around the target this many degrees a second (0 stops); never in calm mode. */
  orbit(degPerSec: number): void {
    this.orbitDegPerSec = degPerSec;
  }

  /** Move in on a point (default: the current aim) by `zoom` for `holdMs`, then ease back. */
  punch(zoom: number, holdMs: number, motion: Motion, at?: Vec3): void {
    const z = Math.min(MAX_PUNCH, allowedZoom(zoom, motion));
    if (z <= 1.001 || holdMs <= 0) return;
    if (this.punchUntil > this.clock && z < this.punchZoom) return;
    this.punchZoom = z;
    this.punchAt = at ? copy(at) : null;
    this.punchUntil = this.clock + holdMs;
  }

  /** Screen shake (0..1 of trauma, worn off over about a second). */
  shake(amount: number, motion: Motion): void {
    this.shaker.add(amount, motion);
  }

  /** Advance by `dtMs`; returns what the camera shows. */
  update(dtMs: number, motion: Motion): RigView {
    this.clock += dtMs;
    const k = this.snapNext ? 1 : 1 - Math.exp(-dtMs / (RIG_TAU_MS * Math.max(0.2, motion.ease)));
    this.snapNext = false;
    const drift = motion.bob && motion.zoom > 0 ? this.orbitDegPerSec : 0;
    this.orbitYaw = (this.orbitYaw + (drift * dtMs) / 1000) % 360;
    if (this.punchUntil >= 0 && this.clock > this.punchUntil) {
      this.punchUntil = -1;
      this.punchZoom = 1;
      this.punchAt = null;
    }
    if (motion.zoom <= 0) {
      this.punchZoom = 1;
      this.punchAt = null;
    }
    const home = this.homePose;
    const aim = this.punchAt ?? this.followAt ?? home.target;
    easeVec(this.target, aim, k);
    this.yaw = easeAngle(this.yaw * DEG, (home.yaw + this.orbitYaw) * DEG, k) / DEG;
    this.pitch = ease(this.pitch, home.pitch, k);
    this.distance = ease(this.distance, this.followDistance ?? home.distance, k);
    this.fov = ease(this.fov, home.fov, k);
    this.zoom = ease(this.zoom, this.punchZoom, k);
    const d = this.distance / Math.max(1, this.zoom);
    const yaw = this.yaw * DEG;
    const pitch = Math.max(-89, Math.min(89, this.pitch)) * DEG;
    const position = {
      x: this.target.x + d * Math.cos(pitch) * Math.sin(yaw),
      y: this.target.y + d * Math.sin(pitch),
      z: this.target.z + d * Math.cos(pitch) * Math.cos(yaw),
    };
    const s = this.shaker.update(dtMs, motion);
    return {
      position,
      target: copy(this.target),
      fov: this.fov,
      roll: s.angle,
      shakeX: s.x,
      shakeY: s.y,
    };
  }
}

// ---------------------------------------------------------------------------------------------
// Quality and budgets

/**
 * How much the renderer does. `high` (a creator's PC: OBS, LIVE Studio): shadows, antialiasing,
 * post effects a game may add, up to 2× resolution. `medium`: no post effects, smaller shadows,
 * 1.5×. `low` (phones, and a PC that cannot keep up): no shadows, no post effects, 1.25×, fewer
 * particles.
 */
export type QualityLevel = 'high' | 'medium' | 'low';

export interface Quality {
  level: QualityLevel;
  /** Real-time shadows (a game casts them only from what matters: players, not the crowd). */
  shadows: boolean;
  /** Shadow map size, px. */
  shadowMapPx: number;
  /** Post effects (bloom, outlines) a game may add on top of the kit. */
  post: boolean;
  /** Most resolution, × the design size (also capped by what the frame covers on screen). */
  resolution: number;
  /** Multiplies the particles of every burst. */
  particles: number;
}

export const QUALITY: Readonly<Record<QualityLevel, Readonly<Quality>>> = {
  high: {
    level: 'high',
    shadows: true,
    shadowMapPx: 2048,
    post: true,
    resolution: 2,
    particles: 1,
  },
  medium: {
    level: 'medium',
    shadows: true,
    shadowMapPx: 1024,
    post: false,
    resolution: 1.5,
    particles: 0.75,
  },
  low: {
    level: 'low',
    shadows: false,
    shadowMapPx: 0,
    post: false,
    resolution: 1.25,
    particles: 0.5,
  },
};

const LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];

/** Legacy coarse default. Use renderPlan for hardware-aware startup. */
export const qualityFor = (profile: 'phone' | 'desktop'): QualityLevel =>
  profile === 'phone' ? 'low' : 'high';

/**
 * Steps the quality down when frames stay too slow even at the low frame rate, and back up (never
 * above where the device started) after a long cheap spell. Judged on the work per frame, like
 * `FpsGovernor`, so a 30 fps cap from OBS does not fool it.
 */
export class QualityGovernor {
  private level: QualityLevel;
  readonly ceiling: QualityLevel;
  private since = Number.NaN;
  private samples: [number, number][] = [];
  private changes = 0;
  private readonly downAfterMs: number;
  private readonly upAfterMs: number;

  constructor(start: QualityLevel, o: { downAfterMs?: number; upAfterMs?: number } = {}) {
    this.level = start;
    this.ceiling = start;
    this.downAfterMs = o.downAfterMs ?? 3_000;
    this.upAfterMs = o.upAfterMs ?? 45_000;
  }

  get current(): QualityLevel {
    return this.level;
  }

  get switches(): number {
    return this.changes;
  }

  /**
   * One frame's work (ms) at the frame rate the page now aims at (`targetFps`); returns the level
   * to draw at.
   */
  sample(workMs: number, targetFps: number, now: number, intervalMs = 0): QualityLevel {
    // GPU and software rasterization can stall outside the timed JS work. Count sustained
    // missed frames, allowing a 30 Hz OBS source, intentional frame caps and long pauses.
    if (intervalMs > 500) {
      this.samples = [];
      this.since = now;
      return this.level;
    }
    const missed = intervalMs > (1.5 * 1000) / Math.min(30, Math.max(1, targetFps));
    if (Number.isNaN(this.since)) this.since = now;
    this.samples.push([now, missed ? Math.max(workMs, intervalMs) : workMs]);
    const keep = Math.max(this.downAfterMs, this.upAfterMs);
    while (this.samples.length > 0 && (this.samples[0]?.[0] ?? now) < now - keep)
      this.samples.shift();
    const budget = 1000 / Math.max(1, targetFps);
    const at = LEVELS.indexOf(this.level);
    if (now - this.since >= this.downAfterMs && at > 0) {
      const recent = this.samples.filter(([t]) => t >= now - this.downAfterMs);
      const slow = recent.filter(([, w]) => w > budget * 0.8).length;
      // Five frames are enough: a CPU-only renderer can draw fewer than 20 in the whole window
      // (3 s at 4 fps), and must step down most of all.
      if (recent.length >= 5 && slow / recent.length > 0.4) return this.switchTo(at - 1, now);
    }
    if (now - this.since >= this.upAfterMs && at < LEVELS.indexOf(this.ceiling)) {
      const recent = this.samples.filter(([t]) => t >= now - this.upAfterMs).map(([, w]) => w);
      const sorted = [...recent].sort((a, b) => a - b);
      const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
      if (recent.length >= 60 && p90 < budget * 0.35) return this.switchTo(at + 1, now);
      this.since = now - this.upAfterMs / 2;
    }
    return this.level;
  }

  private switchTo(index: number, now: number): QualityLevel {
    this.level = LEVELS[index] ?? this.level;
    this.since = now;
    this.samples = [];
    this.changes += 1;
    return this.level;
  }
}

/** What a 3D page may hold (ADR-041), by device. */
export interface Budgets3D {
  /** GPU memory for every texture: pack art, model textures and the photo atlas. */
  textureBytes: number;
  /** Kept for viewers' photos (the face atlas) whatever the game loads: 8 MB. */
  photoBytes: number;
  /** A game's `.glb` files together, as downloaded. */
  modelBytes: number;
  /** Particles alive at once. */
  particles: number;
}

export const PHOTO_BYTES = 8 * 2 ** 20;

export function budgets3dFor(profile: 'phone' | 'desktop'): Budgets3D {
  return profile === 'phone'
    ? {
        textureBytes: 48 * 2 ** 20,
        photoBytes: PHOTO_BYTES,
        modelBytes: 4 * 2 ** 20,
        particles: 600,
      }
    : {
        textureBytes: 96 * 2 ** 20,
        photoBytes: PHOTO_BYTES,
        modelBytes: 8 * 2 ** 20,
        particles: 1_500,
      };
}

/**
 * The face atlas: one 2048 × 1024 texture (8 MB) of 64 px cells (2 px apart), so a crowd of
 * hundreds of faces is one texture and, instanced, one draw call.
 */
export const ATLAS = { w: 2048, h: 1024, cell: 64, gap: 2 } as const;
export const ATLAS_CELLS = Math.floor(ATLAS.w / ATLAS.cell) * Math.floor(ATLAS.h / ATLAS.cell);

/**
 * A cell's place in the atlas: pixel `x`, `y` from the top-left, and its UVs (three.js textures
 * with `flipY`: v = 0 is the bottom row) as offset and size, ready for a shader's `uv * s + o`.
 */
export function atlasCell(index: number): {
  x: number;
  y: number;
  u: number;
  v: number;
  su: number;
  sv: number;
} {
  const cols = Math.floor(ATLAS.w / ATLAS.cell);
  const col = index % cols;
  const row = Math.floor(index / cols);
  const x = col * ATLAS.cell + ATLAS.gap;
  const y = row * ATLAS.cell + ATLAS.gap;
  const size = ATLAS.cell - ATLAS.gap * 2;
  return {
    x,
    y,
    u: x / ATLAS.w,
    v: 1 - (y + size) / ATLAS.h,
    su: size / ATLAS.w,
    sv: size / ATLAS.h,
  };
}
