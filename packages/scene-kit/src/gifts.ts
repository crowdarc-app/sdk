import { formatGiftNumber, type GiftGuideRow, type GiftSize } from '@platform/event-contracts';
import { resolve, type View } from './bind.ts';
import type { SceneSpec } from './spec.ts';

/**
 * The gift guide's rows as every stream draws them (ADR-034): the match's own, built from the
 * creator's gift rules (`session.settings.giftGuide`), when the game has gift rules; otherwise the
 * scene's fixed rows (`scene.giftGuide.rows`), for games that have none. Never hard-coded.
 */
export interface GuideRow {
  /** The coins: `1`, `100+`, `10–99`, `1,000+`; null for a gift whose coins are unknown. */
  coins: string | null;
  /** What the row is for: a gift's name, or `coins` for a coin range. */
  label: string;
  does: string;
  /** How big the gift's reaction is (rows from gift rules only). */
  size?: GiftSize;
  /** The smallest coin value, for sorting and the legend's coin. */
  from: number | null;
}

/** Most rows a guide shows on a stream (the creator's first ones). */
export const GUIDE_ROWS_SHOWN = 5;

/** `999`, `1K`, `1.5K`, `30K`, `1M`: short enough for a coin chip on one line (the legend). */
export function shortCoins(n: number): string {
  const short = (v: number, unit: string) =>
    `${Number.isInteger(v) ? v : Math.round(v * 10) / 10}${unit}`;
  if (n >= 1_000_000) return short(n / 1_000_000, 'M');
  if (n >= 1_000) return short(n / 1_000, 'K');
  return String(n);
}

/** One row from the match's gift rules. */
function fromRule(row: GiftGuideRow): GuideRow {
  const from = row.coins ?? null;
  if (row.gift !== undefined)
    return {
      coins: from === null ? null : formatGiftNumber(from),
      label: row.gift,
      does: row.does,
      size: row.size,
      from,
    };
  const f = from ?? 0;
  const coins =
    row.coinsTo === undefined
      ? `${formatGiftNumber(f)}+`
      : row.coinsTo === f
        ? formatGiftNumber(f)
        : `${formatGiftNumber(f)}–${formatGiftNumber(row.coinsTo)}`;
  return { coins, label: 'coins', does: row.does, size: row.size, from };
}

/**
 * The rows to draw: the match's when it has gift rules (even none: then nothing to show), else the
 * scene's; null when there is no guide at all.
 */
export function guideRows(
  scene: Pick<SceneSpec, 'giftGuide'>,
  match: readonly GiftGuideRow[] | null | undefined,
): GuideRow[] | null {
  if (match) return match.slice(0, GUIDE_ROWS_SHOWN).map(fromRule);
  const rows = scene.giftGuide?.rows;
  if (!rows) return null;
  return rows.map((r, i) => ({
    coins: `${r.coins.toLocaleString('en-US')}${i > 0 ? '+' : ''}`,
    label: r.gift,
    does: r.does,
    from: r.coins,
  }));
}

/**
 * Whether the guide shows now: the scene's `giftGuide.when` decides (gifts can be turned off in a
 * game's settings); a game with gift rules but no guide in its scene shows them while there are any.
 */
export function guideOn(
  scene: Pick<SceneSpec, 'giftGuide'>,
  state: View | null,
  match: readonly GiftGuideRow[] | null | undefined,
): boolean {
  const g = scene.giftGuide;
  if (g) {
    if (match && match.length === 0) return false;
    return g.when === undefined || resolve(state, g.when) === true;
  }
  return !!match && match.length > 0;
}
