import {
  type ActorProfile,
  type GameEffect,
  OVERLAY_SCALE,
  type OverlayLook,
} from '@platform/event-contracts';
import { fill, resolve } from './bind.ts';
import { type Zones, zonesFor } from './frame.ts';
import { effectContext } from './moments.ts';
import type { OverlaySceneSpec } from './overlay-spec.ts';

/**
 * What an overlay shows around its pieces (ADR-035), decided from its scene and the effects (pure,
 * shared by the scene renderer and the arcade): alert cards, one at a time, sized by the effect;
 * celebrations; and where on screen the overlay sits for the creator's look.
 */

export type AlertSize = 'small' | 'medium' | 'big';

export interface OverlayAlert {
  id: number;
  size: AlertSize;
  title: string;
  sub: string | null;
  actor: ActorProfile | null;
  /** Gifts in a row from this viewer (`payload.combo`), 1 when none. */
  combo: number;
}

export interface OverlayCelebration {
  id: number;
  title: string;
  sub: string | null;
  actor: ActorProfile | null;
}

let seq = 0;
const nextId = () => {
  seq += 1;
  return seq;
};

const SIZES: readonly string[] = ['small', 'medium', 'big'];

/** An effect's alert size: `payload.size` when the overlay set it, else its gift tier. */
export function alertSizeOf(effect: GameEffect): AlertSize {
  const size = effect.payload?.size;
  if (typeof size === 'string' && SIZES.includes(size)) return size as AlertSize;
  const tier = effect.giftTier ?? 1;
  return tier >= 3 ? 'big' : tier === 2 ? 'medium' : 'small';
}

/** The alert card for an effect the scene lists in `alerts`, or null. */
export function alertOf(scene: OverlaySceneSpec, effect: GameEffect): OverlayAlert | null {
  const rule = scene.alerts;
  if (!rule?.effects.includes(effect.type)) return null;
  const context = effectContext(effect);
  const combo = Number(effect.payload?.combo ?? 1);
  return {
    id: nextId(),
    size: alertSizeOf(effect),
    title: fill(rule.title, context) || 'Thank you!',
    sub: rule.sub ? fill(rule.sub, context) || null : null,
    actor: effect.actor ?? null,
    combo: Number.isFinite(combo) && combo >= 1 ? Math.min(999, Math.floor(combo)) : 1,
  };
}

/** The celebration for an effect the scene lists in `celebrate`, or null. */
export function celebrationOf(
  scene: OverlaySceneSpec,
  effect: GameEffect,
): OverlayCelebration | null {
  const rule = scene.celebrate;
  if (!rule?.effects.includes(effect.type)) return null;
  const context = effectContext(effect);
  return {
    id: nextId(),
    title: fill(rule.title, context) || 'Yes!',
    sub: rule.sub ? fill(rule.sub, context) || null : null,
    actor: effect.actor ?? null,
  };
}

/** How long each alert stays, by size (shorter while many wait). */
export const ALERT_MS: Record<AlertSize, number> = { small: 3_500, medium: 5_000, big: 7_000 };
export const CELEBRATION_MS = 6_000;

const RANK: Record<AlertSize, number> = { small: 0, medium: 1, big: 2 };

/**
 * Alerts one at a time: a busy LIVE never builds a minute-long backlog. When more than two wait,
 * the card on screen leaves sooner; a full queue drops its smallest waiting card first (a big gift
 * is never dropped for a small one).
 */
export class AlertQueue<T extends { size: AlertSize }> {
  private readonly waiting: T[] = [];
  private shown: { item: T; startedAt: number; endsAt: number } | null = null;
  readonly max: number;
  private readonly durations: Record<AlertSize, number>;

  constructor(o: { max?: number; durations?: Partial<Record<AlertSize, number>> } = {}) {
    this.max = o.max ?? 8;
    this.durations = { ...ALERT_MS, ...o.durations };
  }

  /** Add an alert; false when it was dropped (the queue is full of alerts as big or bigger). */
  push(item: T): boolean {
    if (this.waiting.length >= this.max) {
      let drop = -1;
      for (let i = 0; i < this.waiting.length; i++) {
        const w = this.waiting[i] as T;
        if (RANK[w.size] > RANK[item.size]) continue;
        if (drop === -1 || RANK[w.size] < RANK[(this.waiting[drop] as T).size]) drop = i;
      }
      if (drop === -1) return false;
      this.waiting.splice(drop, 1);
    }
    this.waiting.push(item);
    return true;
  }

  /** The alert on screen at `now` (moving the queue on), with how far through it is (0..1). */
  current(now: number): { item: T; progress: number; startedAt: number; endsAt: number } | null {
    if (this.shown && this.waiting.length > 2) {
      const d = this.durations[this.shown.item.size];
      const short = this.shown.startedAt + Math.max(1_200, d * 0.5);
      if (short < this.shown.endsAt) this.shown.endsAt = Math.max(now, short);
    }
    if (this.shown && now >= this.shown.endsAt) this.shown = null;
    if (!this.shown) {
      const next = this.waiting.shift();
      if (next)
        this.shown = { item: next, startedAt: now, endsAt: now + this.durations[next.size] };
    }
    const s = this.shown;
    if (!s) return null;
    return {
      ...s,
      progress: Math.min(1, (now - s.startedAt) / Math.max(1, s.endsAt - s.startedAt)),
    };
  }

  get length(): number {
    return this.waiting.length;
  }

  clear(): void {
    this.waiting.length = 0;
    this.shown = null;
  }
}

/** Whether a piece is shown: always, or while its `when` path is true. */
export function pieceShown(piece: { when?: string | undefined }, state: unknown): boolean {
  return piece.when === undefined || resolve(state, piece.when) === true;
}

/** Margin kept inside the safe zones, design px. */
export const OVERLAY_MARGIN = 24;

/**
 * Where the overlay's pieces sit (design px) for the creator's look: a band inside TikTok's safe
 * zones (under its header, above its comments, clear of the sides tall phones cut), anchored at
 * its top, middle or bottom, and the scale of the chosen size.
 */
export interface OverlayPlacement {
  /** The safe band. */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** Where the stack is anchored, and from which edge it grows. */
  anchor: 'top' | 'middle' | 'bottom';
  scale: number;
}

export function overlayPlacement(
  look: Pick<OverlayLook, 'position' | 'size'>,
  height: number,
  zones: Zones = zonesFor('overlay'),
  width = 1080,
): OverlayPlacement {
  return {
    top: zones.top + OVERLAY_MARGIN,
    bottom: height - zones.bottom - OVERLAY_MARGIN,
    left: zones.x,
    right: width - zones.x,
    anchor: look.position,
    scale: OVERLAY_SCALE[look.size],
  };
}
