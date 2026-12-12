import { type ActorProfile, isProxiedAvatarUrl } from '@platform/event-contracts';

/**
 * Which picture a player gets. The server sends a `url` avatar only when the creator chose
 * profile pictures for the match (the TikTok link's avatar policy `url`); otherwise every avatar is
 * `generated` from a seed, and no personal image is ever fetched (plan §10.3, §12.2). A photo is
 * only ever loaded from our own avatar proxy (`/api/v1/avatars/<key>`, ADR-030 §7), never from a
 * third-party host, without credentials or referrer; the generated avatar is drawn until it
 * arrives, and for good when it cannot be loaded.
 */
export type AvatarPlan =
  | { kind: 'photo'; url: string; seed: string }
  | { kind: 'generated'; seed: string };

/** The seed of a player's generated avatar (stable for the player). */
export function avatarSeed(actor: Pick<ActorProfile, 'actorId' | 'avatar'>): string {
  return actor.avatar?.kind === 'generated' ? actor.avatar.seed : actor.actorId;
}

/**
 * The URL as it may be loaded: our own avatar proxy's path (`/api/v1/avatars/<key>`), same-origin,
 * and nothing else. A provider's link (which the server never sends) is not loaded.
 */
export function safePhotoUrl(raw: string): string | null {
  return isProxiedAvatarUrl(raw) ? raw : null;
}

/**
 * A photo that could not be loaded yet (the proxy was busy or rate limited): ask again after
 * `retryAfterMs` instead of giving up on it.
 */
export class PhotoRetry extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super('photo: try again later');
    this.retryAfterMs = retryAfterMs;
  }
}

/** Times a busy or rate-limited photo is asked for again before the generated avatar stays. */
const MAX_RETRIES = 3;

export function avatarPlan(
  actor: Pick<ActorProfile, 'actorId' | 'avatar'>,
  photos: boolean,
): AvatarPlan {
  const seed = avatarSeed(actor);
  if (photos && actor.avatar?.kind === 'url') {
    const url = safePhotoUrl(actor.avatar.url);
    if (url) return { kind: 'photo', url, seed };
  }
  return { kind: 'generated', seed };
}

export interface AvatarStoreOptions<T> {
  /** Draw the generated avatar for a seed (synchronous, cheap). */
  generated(seed: string): T;
  /**
   * Load a photo; reject when it cannot be used, or with a `PhotoRetry` when it may load later
   * (the proxy was busy).
   */
  photo(url: string, signal: AbortSignal): Promise<T>;
  /** Free what `generated` or `photo` made, when it leaves the cache. */
  dispose?(item: T): void;
  /** Show photos at all (false: generated avatars only, even for `url` avatars). */
  photos?: boolean;
  /** Pictures kept (photos and generated together), least recently used dropped first. */
  max?: number;
  timeoutMs?: number;
  /** Photos loading at once. */
  concurrency?: number;
}

interface Entry<T> {
  item: T;
  kind: 'photo' | 'generated';
}

/**
 * Pictures by player, with a fixed cap: generated at once, photos loaded a few at a time with a
 * timeout, a failed photo never asked again on this page. `version` goes up whenever a photo
 * arrives, so tokens know to look again.
 */
export class AvatarStore<T> {
  private readonly o: Required<Omit<AvatarStoreOptions<T>, 'dispose'>> &
    Pick<AvatarStoreOptions<T>, 'dispose'>;
  private readonly cache = new Map<string, Entry<T>>();
  private readonly failed = new Set<string>();
  private readonly retries = new Map<string, number>();
  /** Photos to ask for again later (busy proxy), with their timers. */
  private readonly delayed = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly loading = new Map<string, AbortController>();
  private readonly waiting: string[] = [];
  private changes = 0;
  private destroyed = false;

  constructor(options: AvatarStoreOptions<T>) {
    this.o = {
      photos: true,
      max: 320,
      timeoutMs: 6_000,
      concurrency: 4,
      ...options,
    };
  }

  /** Bumped when a photo replaces a generated avatar. */
  get version(): number {
    return this.changes;
  }

  get stats() {
    let photos = 0;
    for (const e of this.cache.values()) if (e.kind === 'photo') photos += 1;
    return {
      photos,
      generated: this.cache.size - photos,
      failed: this.failed.size,
      loading: this.loading.size,
      waiting: this.waiting.length,
    };
  }

  setPhotos(on: boolean): void {
    this.o.photos = on;
  }

  /** The picture for a player now (a house player: a seed only). */
  get(actor: Pick<ActorProfile, 'actorId' | 'avatar'> | null, seed?: string): T {
    const plan: AvatarPlan = actor
      ? avatarPlan(actor, this.o.photos)
      : { kind: 'generated', seed: seed ?? 'house' };
    if (plan.kind === 'photo') {
      const hit = this.touch(`p:${plan.url}`);
      if (hit) return hit.item;
      if (!this.failed.has(plan.url)) this.request(plan.url);
    }
    const key = `g:${plan.seed}`;
    const hit = this.touch(key);
    if (hit) return hit.item;
    const item = this.o.generated(plan.seed);
    this.put(key, { item, kind: 'generated' });
    return item;
  }

  /** Whether this player's photo is on screen (false while loading, after a failure, or off). */
  hasPhoto(actor: Pick<ActorProfile, 'actorId' | 'avatar'>): boolean {
    const plan = avatarPlan(actor, this.o.photos);
    return plan.kind === 'photo' && this.cache.has(`p:${plan.url}`);
  }

  destroy(): void {
    this.destroyed = true;
    for (const t of this.delayed.values()) clearTimeout(t);
    this.delayed.clear();
    for (const c of this.loading.values()) c.abort();
    this.loading.clear();
    this.waiting.length = 0;
    for (const e of this.cache.values()) this.o.dispose?.(e.item);
    this.cache.clear();
  }

  private touch(key: string): Entry<T> | undefined {
    const hit = this.cache.get(key);
    if (hit) {
      this.cache.delete(key);
      this.cache.set(key, hit);
    }
    return hit;
  }

  private put(key: string, entry: Entry<T>) {
    this.cache.set(key, entry);
    while (this.cache.size > this.o.max) {
      const oldest = this.cache.keys().next().value as string;
      const e = this.cache.get(oldest);
      this.cache.delete(oldest);
      if (e) this.o.dispose?.(e.item);
    }
  }

  private request(url: string) {
    if (this.loading.has(url) || this.delayed.has(url) || this.waiting.includes(url)) return;
    this.waiting.push(url);
    // A busy chat asks for more photos than can load: the newest players matter most.
    while (this.waiting.length > 64) this.waiting.shift();
    this.pump();
  }

  private pump() {
    while (!this.destroyed && this.loading.size < this.o.concurrency && this.waiting.length > 0) {
      const url = this.waiting.pop() as string;
      const control = new AbortController();
      this.loading.set(url, control);
      const timer = setTimeout(() => control.abort(), this.o.timeoutMs);
      this.o
        .photo(url, control.signal)
        .then(
          (item) => {
            if (this.destroyed || control.signal.aborted) {
              this.o.dispose?.(item);
              if (!this.destroyed) this.failed.add(url);
              return;
            }
            this.put(`p:${url}`, { item, kind: 'photo' });
            this.changes += 1;
          },
          (err: unknown) => {
            const tries = this.retries.get(url) ?? 0;
            if (err instanceof PhotoRetry && tries < MAX_RETRIES && !this.destroyed) {
              this.retries.set(url, tries + 1);
              const t = setTimeout(
                () => {
                  this.delayed.delete(url);
                  this.request(url);
                },
                Math.min(30_000, Math.max(1_000, err.retryAfterMs)),
              );
              this.delayed.set(url, t);
              return;
            }
            this.retries.delete(url);
            this.failed.add(url);
            if (this.failed.size > 2_000) this.failed.clear();
          },
        )
        .finally(() => {
          clearTimeout(timer);
          this.loading.delete(url);
          this.pump();
        });
    }
  }
}
