import type { GiftGuideRow } from '@platform/event-contracts';
import { describe, expect, it } from 'vitest';
import { guideOn, guideRows, shortCoins } from './gifts.ts';

const SCENE = {
  giftGuide: {
    rows: [
      { gift: 'Rose', coins: 1, does: 'Big pull' },
      { gift: 'Bigger gifts', coins: 1_000, does: 'Biggest pull' },
    ],
    when: 'gifts',
  },
};
const MATCH: GiftGuideRow[] = [
  {
    when: 'Rose',
    gift: 'Rose',
    coins: 1,
    does: 'Team surge 5 s',
    action: 'surge',
    amount: 5,
    size: 'big',
  },
  {
    when: '1–99 coins',
    coins: 1,
    coinsTo: 99,
    does: 'Pull ×4',
    action: 'pull',
    amount: 4,
    size: 'medium',
  },
  {
    when: '1,000+ coins',
    coins: 1_000,
    does: 'Thank you',
    action: 'thanks',
    amount: 0,
    size: 'big',
  },
  { when: 'Lion', gift: 'Lion', does: 'Anchor 4 s', action: 'anchor', amount: 4, size: 'big' },
];

describe('the gift guide on stream (ADR-034)', () => {
  it('draws the match rows, from the creator gift rules, over the scene own', () => {
    expect(guideRows(SCENE, MATCH)).toEqual([
      { coins: '1', label: 'Rose', does: 'Team surge 5 s', size: 'big', from: 1 },
      { coins: '1–99', label: 'coins', does: 'Pull ×4', size: 'medium', from: 1 },
      { coins: '1,000+', label: 'coins', does: 'Thank you', size: 'big', from: 1_000 },
      { coins: null, label: 'Lion', does: 'Anchor 4 s', size: 'big', from: null },
    ]);
  });

  it('keeps the scene rows for a game without gift rules', () => {
    expect(guideRows(SCENE, null)).toEqual([
      { coins: '1', label: 'Rose', does: 'Big pull', from: 1 },
      { coins: '1,000+', label: 'Bigger gifts', does: 'Biggest pull', from: 1_000 },
    ]);
    expect(guideRows({}, null)).toBeNull();
  });

  it('shows at most five rows: the creator first ones', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      ...(MATCH[1] as GiftGuideRow),
      coins: i + 1,
    }));
    expect(guideRows({}, many)).toHaveLength(5);
  });

  it('shows while the scene says gifts count, and never with no rules', () => {
    expect(guideOn(SCENE, { gifts: true }, MATCH)).toBe(true);
    expect(guideOn(SCENE, { gifts: false }, MATCH)).toBe(false);
    expect(guideOn(SCENE, { gifts: true }, [])).toBe(false);
    expect(guideOn({}, null, MATCH)).toBe(true);
    expect(guideOn({}, null, null)).toBe(false);
  });

  it('short coins for a one-line legend', () => {
    expect([1, 999, 1_000, 1_500, 29_999, 1_000_000].map(shortCoins)).toEqual([
      '1',
      '999',
      '1K',
      '1.5K',
      '30K',
      '1M',
    ]);
  });
});
