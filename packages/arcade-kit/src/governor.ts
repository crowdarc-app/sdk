/**
 * Keeping a stream page cheap (production viewers are OBS and LIVE Studio browser sources and
 * phones; the cloud render worker is CPU-only): a frame-rate governor, the drawing resolution, and
 * a texture memory budget. Pure, so the rules are tested without a browser.
 */

export interface GovernorOptions {
  /** The highest frame rate (a `fps=30` link caps it). */
  max?: number;
  /** Where it drops to when frames take too long. */
  low?: number;
  /** Over how long frames are judged before dropping. */
  downAfterMs?: number;
  /** How long frames must be cheap at the low rate before trying the high one again. */
  upAfterMs?: number;
}

/**
 * 60 frames a second, dropping to 30 when the page cannot keep up, back up when it is cheap again.
 * Judged on the work per frame (update + draw), not only the interval between frames: at a 30 fps
 * cap every interval is ~33 ms by design (the cloud-render POC found the map's auto quality fooled
 * by exactly that).
 */
export class FpsGovernor {
  readonly max: number;
  readonly low: number;
  private readonly downAfterMs: number;
  private readonly upAfterMs: number;
  private current: number;
  private since = Number.NaN;
  /** Recent samples: [time, interval, work]. */
  private samples: [number, number, number][] = [];
  private changes = 0;
  /** When it last went up, and how many times in a row going up did not hold (backs off). */
  private upAt = Number.NaN;
  private failedUps = 0;

  constructor(o: GovernorOptions = {}) {
    this.max = Math.max(10, Math.min(120, o.max ?? 60));
    this.low = Math.min(this.max, o.low ?? 30);
    this.downAfterMs = o.downAfterMs ?? 2_000;
    this.upAfterMs = o.upAfterMs ?? 20_000;
    this.current = this.max;
  }

  get target(): number {
    return this.current;
  }

  /** How many times the target changed (for stats). */
  get switches(): number {
    return this.changes;
  }

  /** One frame: `intervalMs` since the last one, `workMs` spent on it; returns the target. */
  sample(intervalMs: number, workMs: number, now: number): number {
    if (Number.isNaN(this.since)) this.since = now;
    // A hidden page or a long pause is not a slow frame.
    if (intervalMs > 500) {
      this.samples = [];
      this.since = now;
      return this.current;
    }
    this.samples.push([now, intervalMs, workMs]);
    const keep = Math.max(this.downAfterMs, this.upAfterMs);
    while (this.samples.length > 0 && (this.samples[0]?.[0] ?? now) < now - keep)
      this.samples.shift();
    if (this.max === this.low) return this.current;

    if (this.current === this.max) {
      if (now - this.since < this.downAfterMs) return this.current;
      const recent = this.samples.filter(([t]) => t >= now - this.downAfterMs);
      const budget = 1000 / this.max;
      const slowFrames = recent.filter(([, i, w]) => i > budget * 1.35 || w > budget * 0.75).length;
      if (recent.length >= 10 && slowFrames / recent.length > 0.3) {
        // Down again soon after going up: the page cannot hold the high rate (or the source caps
        // it, as an OBS browser source at 30 fps does): wait twice as long before the next try.
        this.failedUps = now - this.upAt < this.downAfterMs * 3 ? this.failedUps + 1 : 0;
        this.switchTo(this.low, now);
      } else if (now - this.upAt > 60_000) this.failedUps = 0;
    } else {
      const wait = this.upAfterMs * 2 ** Math.min(5, this.failedUps);
      if (now - this.since < wait) return this.current;
      const recent = this.samples.filter(([t]) => t >= now - this.upAfterMs);
      const work = percentile(
        recent.map(([, , w]) => w),
        0.9,
      );
      // Up only with room to spare: the work must fit the high rate's frame with headroom.
      if (recent.length >= 30 && work < (1000 / this.max) * 0.45) {
        this.switchTo(this.max, now);
        this.upAt = now;
      } else this.since = now - wait / 2;
    }
    return this.current;
  }

  private switchTo(fps: number, now: number) {
    this.current = fps;
    this.since = now;
    this.samples = [];
    this.changes += 1;
  }
}

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

/**
 * The resolution to draw at: as many device pixels as the frame covers on screen (a 1080-wide
 * frame shown 390 px wide on a 3× phone needs ~1.08, not 3), capped so a Retina window or a phone
 * never draws more than `cap` × the design size.
 */
export function resolutionFor(frameScale: number, devicePixelRatio: number, cap = 2): number {
  const want = (frameScale > 0 ? frameScale : 1) * (devicePixelRatio > 0 ? devicePixelRatio : 1);
  return Math.round(Math.max(0.25, Math.min(cap, want)) * 20) / 20;
}

/**
 * GPU memory for textures, in bytes (RGBA: w × h × 4). Art that would go over the budget is not
 * loaded and the procedural shape is drawn instead; avatars have their own cap inside it.
 */
export class TextureBudget {
  private readonly items = new Map<string, number>();
  private total = 0;

  readonly bytes: number;

  constructor(bytes: number) {
    this.bytes = bytes;
  }

  /** Reserve memory for `key`; false (nothing reserved) when it does not fit. */
  take(key: string, bytes: number): boolean {
    const had = this.items.get(key) ?? 0;
    if (this.total - had + bytes > this.bytes) return false;
    this.items.set(key, bytes);
    this.total += bytes - had;
    return true;
  }

  give(key: string): void {
    const had = this.items.get(key);
    if (had === undefined) return;
    this.items.delete(key);
    this.total -= had;
  }

  has(key: string): boolean {
    return this.items.has(key);
  }

  get used(): number {
    return this.total;
  }

  get free(): number {
    return this.bytes - this.total;
  }
}

/** The kit's budgets for a page: a phone gets less than OBS on a desktop. */
export interface Budgets {
  textureBytes: number;
  /** Avatars kept as textures (each 96 × 96: 36 KB). */
  avatars: number;
  /** Particles alive at once. */
  particles: number;
  /** Most resolution, × the design size. */
  resolution: number;
}

export function budgetsFor(profile: 'phone' | 'desktop'): Budgets {
  return profile === 'phone'
    ? { textureBytes: 40 * 2 ** 20, avatars: 160, particles: 500, resolution: 1.5 }
    : { textureBytes: 64 * 2 ** 20, avatars: 320, particles: 1_200, resolution: 2 };
}
