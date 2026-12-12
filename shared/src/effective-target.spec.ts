import { describe, expect, it } from 'vitest';
import { costProduct, effectiveTarget, normalizeProduct, productPreview } from './foodcost-model';
import type { CostTables, Product } from './foodcost-model';

// Federico, 12 Dec 2026: a card with no target of its own follows its category's.

const loaf = (fields: Record<string, unknown> = {}): Product => normalizeProduct({
  id: 'p1', name: 'Loaf', model: 4, components: [{ kind: 'ingredient', ingredientId: 'flour', qty: 1, unit: 'kg' }],
  sellingMode: 'piece', piecesPerBatch: 1, sellingPrice: 11, vatRate: 10, ...fields,
}) as Product;

const tables = (target?: number | null): CostTables => ({
  recipes: {}, ingredients: { flour: { id: 'flour', name: 'Flour', priceUnit: 'kg', pricePerUnit: 3.2 } },
  ...(target === undefined ? {} : { targetOf: () => target }),
});
const t = (key: string) => key;

describe('the target a card is measured against', () => {
  it('its own first, then its category’s, then none', () => {
    expect(effectiveTarget(loaf({ foodCostTarget: 38 }), tables(30))).toBe(38);
    expect(effectiveTarget(loaf(), tables(30))).toBe(30);
    expect(effectiveTarget(loaf(), tables(null))).toBeNull();
    expect(effectiveTarget(loaf(), tables())).toBeNull();
    expect(effectiveTarget(null, tables(30))).toBeNull();
  });

  it('a category target that is no percentage counts for nothing, and a semi-finished card has none', () => {
    for (const junk of [0, -5, 101, Number.NaN]) expect(effectiveTarget(loaf(), tables(junk))).toBeNull();
    expect(effectiveTarget(loaf({ kind: 'semi' }), tables(30))).toBeNull();
  });

  it('⚠️ the light, the summary and the ideal price all follow the category', () => {
    // 3.20 € on 10 € net = 32%: amber on 30, green on 35.
    expect(costProduct(loaf(), tables(30)).status).toBe('amber');
    expect(costProduct(loaf(), tables(35)).status).toBe('green');
    expect(costProduct(loaf(), tables()).status).toBeNull();
    const preview = productPreview(loaf(), tables(32), t);
    expect(preview.targetPct).toBe(32);
    expect(preview.idealNet).toBe(10);
    expect(preview.idealGross).toBe(11);
    expect(preview.missing).not.toContain('no-target');
    expect(productPreview(loaf(), tables(), t).missing).toContain('no-target');
  });
});
