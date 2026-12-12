import { allowedZoom, type Motion } from './motion.ts';

/**
 * The camera over a game's world (pure maths; the Pixi stage applies it): it rests on a home
 * point, follows a target or punches in on one for a moment with easing, and shakes. Calm mode
 * never punches in or shakes, and eases slower.
 */
export interface CameraView {
  /** The world point at the middle of the screen. */
  x: number;
  y: number;
  zoom: number;
}

/** How fast the camera catches up, ms (multiplied by the motion's `ease`). */
const TAU_MS = 240;
const MAX_ZOOM = 1.6;

export class Camera {
  x: number;
  y: number;
  zoom = 1;
  private home: { x: number; y: number };
  private target: CameraView;
  private holdUntil = -1;
  private following = false;
  private clock = 0;
  /** The world's size: the view never shows past its edges. */
  private bounds: { w: number; h: number } | null = null;
  /** The size of the screen the view fills (default: the world's, a one-screen world). */
  private view: { w: number; h: number } | null = null;

  constructor(home: { x: number; y: number }) {
    this.home = { ...home };
    this.x = home.x;
    this.y = home.y;
    this.target = { ...home, zoom: 1 };
  }

  /** Keep the view inside a world of this size (zooming in never reveals what is past it). */
  setBounds(w: number, h: number): void {
    this.bounds = { w, h };
  }

  /**
   * The screen the view fills, in world units at zoom 1 (the stage sets it). A world bigger than
   * the screen (a race track several screens tall) scrolls within its bounds.
   */
  setView(w: number, h: number): void {
    this.view = { w, h };
  }

  setHome(x: number, y: number): void {
    this.home = { x, y };
    if (!this.following && this.holdUntil < this.clock) this.target = { x, y, zoom: 1 };
  }

  /** Keep a point in the middle (a race leader). `release` goes back home. */
  follow(x: number, y: number): void {
    this.following = true;
    this.target.x = x;
    this.target.y = y;
  }

  release(): void {
    this.following = false;
    if (this.holdUntil < this.clock) this.target = { ...this.home, zoom: 1 };
  }

  /** Zoom in on a point for `holdMs`, then ease back (a big gift on its sender). */
  punch(x: number, y: number, zoom: number, holdMs: number, motion: Motion): void {
    const z = Math.min(MAX_ZOOM, allowedZoom(zoom, motion));
    if (z <= 1.001 || holdMs <= 0) return;
    // The strongest punch wins while one is on.
    if (this.holdUntil > this.clock && z < this.target.zoom) return;
    this.target = { x, y, zoom: z };
    this.holdUntil = this.clock + holdMs;
  }

  /** Advance by `dtMs`; returns the view to draw. */
  update(dtMs: number, motion: Motion): CameraView {
    this.clock += dtMs;
    if (this.holdUntil >= 0 && this.clock > this.holdUntil) {
      this.holdUntil = -1;
      this.target = this.following
        ? { x: this.target.x, y: this.target.y, zoom: 1 }
        : { ...this.home, zoom: 1 };
    }
    if (motion.zoom <= 0) this.target.zoom = 1;
    const k = 1 - Math.exp(-dtMs / (TAU_MS * Math.max(0.2, motion.ease)));
    this.x += (this.target.x - this.x) * k;
    this.y += (this.target.y - this.y) * k;
    this.zoom += (this.target.zoom - this.zoom) * k;
    const zoom = Math.max(1, this.zoom);
    if (!this.bounds) return { x: this.x, y: this.y, zoom };
    const screen = this.view ?? this.bounds;
    const hw = screen.w / (2 * zoom);
    const hh = screen.h / (2 * zoom);
    const clamp = (v: number, lo: number, hi: number) =>
      lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
    return {
      x: clamp(this.x, hw, this.bounds.w - hw),
      y: clamp(this.y, hh, this.bounds.h - hh),
      zoom,
    };
  }
}

/**
 * Screen shake from "trauma" (0..1) that wears off: the offset grows with trauma², so a small knock
 * barely moves and a big gift rattles. Smooth noise, not jitter.
 */
export class Shake {
  private trauma = 0;
  private t = 0;
  /** Largest offset in design pixels, and angle in radians. */
  readonly maxPx: number;
  readonly maxAngle: number;

  constructor(maxPx = 26, maxAngle = 0.025) {
    this.maxPx = maxPx;
    this.maxAngle = maxAngle;
  }

  add(amount: number, motion: Motion): void {
    if (motion.shake <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount * motion.shake);
  }

  get level(): number {
    return this.trauma;
  }

  update(dtMs: number, motion: Motion): { x: number; y: number; angle: number } {
    this.t += dtMs / 1000;
    this.trauma = Math.max(0, this.trauma - (dtMs / 1000) * 1.4);
    if (motion.shake <= 0) this.trauma = 0;
    const s = this.trauma * this.trauma;
    if (s === 0) return { x: 0, y: 0, angle: 0 };
    const n = (f: number, p: number) =>
      Math.sin(this.t * f + p) * 0.6 + Math.sin(this.t * f * 2.3 + p) * 0.4;
    return {
      x: this.maxPx * s * n(37, 0),
      y: this.maxPx * s * n(41, 1.7),
      angle: this.maxAngle * s * n(29, 3.1),
    };
  }
}

/** Ease a value towards a target (frame-rate independent): the kit's one smoothing rule. */
export function approach(value: number, target: number, dtMs: number, tauMs: number): number {
  if (tauMs <= 0) return target;
  return value + (target - value) * (1 - Math.exp(-dtMs / tauMs));
}
