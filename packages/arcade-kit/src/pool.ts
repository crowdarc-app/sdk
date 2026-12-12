/**
 * A pool of reusable objects (tokens, particles, cards), so hundreds of avatars on screen do not
 * allocate and collect every second. `max` caps how many are live at once; `acquire` returns
 * `null` when the cap is reached (the caller draws fewer, it never grows without bound).
 */
export class Pool<T> {
  private readonly free: T[] = [];
  private readonly live = new Set<T>();
  private made = 0;
  private readonly create: () => T;
  private readonly reset: (item: T) => void;
  readonly max: number;
  /** How many released objects to keep for reuse (the rest are given to `dispose`). */
  private readonly keep: number;
  private readonly dispose: (item: T) => void;

  constructor(
    create: () => T,
    reset: (item: T) => void = () => {},
    max = 1_000,
    keep = max,
    dispose: (item: T) => void = () => {},
  ) {
    this.create = create;
    this.reset = reset;
    this.max = max;
    this.keep = keep;
    this.dispose = dispose;
  }

  acquire(): T | null {
    if (this.live.size >= this.max) return null;
    let item = this.free.pop();
    if (item === undefined) {
      item = this.create();
      this.made += 1;
    }
    this.live.add(item);
    return item;
  }

  release(item: T): void {
    if (!this.live.delete(item)) return;
    this.reset(item);
    if (this.free.length < this.keep) this.free.push(item);
    else this.dispose(item);
  }

  /** Release everything live. */
  releaseAll(): void {
    for (const item of [...this.live]) this.release(item);
  }

  /** Objects in use now. */
  get inUse(): number {
    return this.live.size;
  }

  /** Objects ever created (a pool that works creates few). */
  get created(): number {
    return this.made;
  }

  get idle(): number {
    return this.free.length;
  }

  forEachLive(fn: (item: T) => void): void {
    for (const item of this.live) fn(item);
  }

  destroy(): void {
    this.releaseAll();
    for (const item of this.free) this.dispose(item);
    this.free.length = 0;
  }
}
