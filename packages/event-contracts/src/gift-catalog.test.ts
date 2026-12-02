import { describe, expect, it } from 'vitest';
import { CatalogGiftSchema, GIFT_CATALOG } from './gift-catalog.ts';
import { GiftByIdSchema, resolveGift } from './gift-rules.ts';

describe('the gift catalog', () => {
  it('has valid, distinct gifts, cheapest first', () => {
    for (const g of GIFT_CATALOG) expect(CatalogGiftSchema.parse(g)).toEqual(g);
    expect(new Set(GIFT_CATALOG.map((g) => g.id)).size).toBe(GIFT_CATALOG.length);
    expect(new Set(GIFT_CATALOG.map((g) => g.name.toLowerCase())).size).toBe(GIFT_CATALOG.length);
    const coins = GIFT_CATALOG.map((g) => g.coins);
    expect(coins).toEqual([...coins].sort((a, b) => a - b));
  });

  it('a rule made from the catalog matches the LIVE gift by name when the id is not TikTok one', () => {
    const corgi = GIFT_CATALOG.find((g) => g.name === 'Corgi');
    expect(corgi?.id).toBe('catalog:corgi');
    const when = GiftByIdSchema.parse({ gift: corgi?.id, name: corgi?.name, coins: corgi?.coins });
    const actions = [{ id: 'boost', label: 'Boost', help: 'Boosts.', size: 'big' as const }];
    expect(
      resolveGift(
        [{ when, do: 'boost' }],
        { giftId: '6267', giftName: 'Corgi', coinValue: 299 },
        actions,
      )?.action,
    ).toBe('boost');
    // Rose has TikTok's own id.
    expect(GIFT_CATALOG[0]).toEqual({ id: '5655', name: 'Rose', coins: 1 });
  });
});
