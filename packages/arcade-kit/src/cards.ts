import { GIFT_REACTIONS, type GiftLevel } from './tiers.ts';

/**
 * The queue of gift name cards: one card at a time, each for a while (longer for bigger gifts),
 * shorter when many wait, and a full queue drops its smallest waiting card first, so a busy LIVE
 * never builds a minute-long backlog. Pure: the Pixi view draws `current(now)`.
 */
export interface Card<T> {
  id: number;
  level: GiftLevel;
  data: T;
  featured?: true;
  startedAt: number;
  endsAt: number;
}

const RANK: Record<GiftLevel, number> = { small: 0, medium: 1, big: 2 };

export class CardQueue<T> {
  private readonly waiting: { id: number; level: GiftLevel; data: T }[] = [];
  private shown: Card<T> | null = null;
  private featured: Card<T> | null = null;
  private pausedAt = 0;
  private seq = 0;
  readonly max: number;
  private readonly durations: Record<GiftLevel, number>;

  constructor(o: { max?: number; durations?: Partial<Record<GiftLevel, number>> } = {}) {
    this.max = o.max ?? 6;
    this.durations = {
      small: GIFT_REACTIONS.small.cardMs,
      medium: GIFT_REACTIONS.medium.cardMs,
      big: GIFT_REACTIONS.big.cardMs,
      ...o.durations,
    };
  }

  /** Add a card; false when it was dropped (the queue is full of cards as big or bigger). */
  push(level: GiftLevel, data: T): boolean {
    if (this.waiting.length >= this.max) {
      let drop = -1;
      for (let i = 0; i < this.waiting.length; i++) {
        const w = this.waiting[i];
        if (!w || RANK[w.level] > RANK[level]) continue;
        if (drop === -1 || RANK[w.level] < RANK[this.waiting[drop]?.level ?? 'big']) drop = i;
      }
      if (drop === -1) return false;
      this.waiting.splice(drop, 1);
    }
    this.seq += 1;
    this.waiting.push({ id: this.seq, level, data });
    return true;
  }

  /** Let the action on screen own the card until its shot ends. Waiting gifts keep their order. */
  feature(level: GiftLevel, data: T, now: number, endsAt: number): void {
    if (this.featured && now >= this.featured.endsAt) this.endFeature(this.featured.endsAt);
    if (!this.featured) {
      this.pausedAt = now;
      if (this.shown && now >= this.shown.endsAt) this.shown = null;
    }
    this.featured = { id: ++this.seq, level, data, startedAt: now, endsAt, featured: true };
  }

  endFeature(now: number): void {
    if (!this.featured) return;
    if (this.shown) {
      const elapsed = Math.min(now, this.featured.endsAt) - this.pausedAt;
      this.shown.startedAt += elapsed;
      this.shown.endsAt += elapsed;
    }
    this.featured = null;
  }

  /** The card on screen at `now` (moving the queue on), or null. */
  current(now: number): Card<T> | null {
    if (this.featured) {
      if (now < this.featured.endsAt) return this.featured;
      this.endFeature(now);
    }
    if (this.shown && now >= this.shown.endsAt) this.shown = null;
    if (this.shown && this.waiting.length > 2) {
      // Many waiting: the card on screen leaves sooner (but stays at least a second).
      const short = this.shown.startedAt + Math.max(1_000, this.durationOf(this.shown.level) * 0.6);
      if (short < this.shown.endsAt) this.shown.endsAt = Math.max(now, short);
      if (now >= this.shown.endsAt) this.shown = null;
    }
    if (!this.shown) {
      const next = this.waiting.shift();
      if (next)
        this.shown = {
          ...next,
          startedAt: now,
          endsAt: now + this.durationOf(next.level),
        };
    }
    return this.shown;
  }

  get length(): number {
    return this.waiting.length;
  }

  clear(): void {
    this.featured = null;
    this.waiting.length = 0;
    this.shown = null;
  }

  private durationOf(level: GiftLevel) {
    return this.durations[level];
  }
}
