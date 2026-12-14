import { describe, expect, test } from 'vitest';
import * as m from './foodcost-model';

// Resale lines (13 Dec 2026): a line of `packaging` WITH a `markup` is something bought and sold as it is (a jar of cream in the box
// of a pistachio panettone). Its cost stays in the unit cost; its price, cost × markup, is added to the suggested price; and the
// light measures the card against a BLENDED target, so a card sold at exactly the suggested price is green.
//
// ⚠️ A CARD WITHOUT RESALE ANSWERS AS IT ALWAYS DID: the new keys are absent from packagingPerUnit, and the suggested prices read
// the same with or without the two new inputs. The comparisons with js/ (foodcost-model.spec.ts) pin that for the rest.

type Doc = Record<string, unknown>;

const INGREDIENTS: Record<string, Doc> = {
  // 9 € of this make the panettone's own cost, 9.00 a piece.
  PANETTONE: { id: 'PANETTONE', name: 'Panettone mix', priceUnit: 'kg', pricePerUnit: 9 },
  // The jar of cream, priced each: 190 g, 3.35 € a jar.
  JAR: { id: 'JAR', name: 'Pistachio cream', priceUnit: 'pcs', pricePerUnit: 3.35, unitWeightKg: 0.19 },
  // The same jar bought by the kilo, with what one jar weighs said.
  JARKG: { id: 'JARKG', name: 'Pistachio cream (kilo)', priceUnit: 'kg', pricePerUnit: 10, unitWeightKg: 0.19 },
  // Bought by the kilo and no piece weight.
  NOWEIGHT: { id: 'NOWEIGHT', name: 'Cream, no weight', priceUnit: 'kg', pricePerUnit: 10 },
  BOX: { id: 'BOX', name: 'Box', priceUnit: 'pcs', pricePerUnit: 0.5, kind: 'packaging' },
  BAGKG: { id: 'BAGKG', name: 'Bag by weight', priceUnit: 'kg', pricePerUnit: 3, unitWeightKg: 0.01, kind: 'packaging' },
};
const TABLES: m.CostTables = { ingredients: INGREDIENTS };

const product = (over: Doc = {}): Doc => ({
  id: 'P', name: 'Pistachio panettone',
  components: [{ kind: 'ingredient', ingredientId: 'PANETTONE', qty: 1, unit: 'kg' }],
  packaging: [],
  sellingMode: 'piece', piecesPerBatch: 1,
  sellingPrice: 48.82, vatRate: 10, foodCostTarget: 25,
  ...over,
});
const withJar = (over: Doc = {}, markup: unknown = 2.5, id = 'JAR'): Doc => product({
  packaging: [{ ingredientId: id, qtyPcs: 1, markup }], ...over,
});

describe('normalising a packaging line', () => {
  const packagingOf = (lines: unknown[]) => (m.normalizeProduct({ id: 'P', name: 'P', packaging: lines }) as m.Product).packaging;

  test('keeps a markup between 1 and 20, and only that', () => {
    expect(packagingOf([{ ingredientId: 'A', qtyPcs: 1, markup: 2.5 }])).toStrictEqual([{ ingredientId: 'A', qtyPcs: 1, markup: 2.5 }]);
    expect(packagingOf([{ ingredientId: 'A', qtyPcs: 1, markup: 1 }, { ingredientId: 'B', qtyPcs: 1, markup: 20 }]).map(line => line.markup)).toStrictEqual([1, 20]);
  });

  test('leaves the key OUT for a markup that is not a real one — never null', () => {
    for (const markup of [0, 0.99, 20.01, -2, Number.NaN, Infinity, null, undefined, '2.5', {}]) {
      const [line] = packagingOf([{ ingredientId: 'A', qtyPcs: 1, markup }]);
      expect(line, String(markup)).toStrictEqual({ ingredientId: 'A', qtyPcs: 1 });
      expect('markup' in (line as object)).toBe(false);
    }
  });

  test('a line without a markup normalises to exactly what it always did', () => {
    expect(packagingOf([{ ingredientId: 'A', qtyPcs: 3 }, { ingredientId: ' B ', qtyPcs: -1 }])).toStrictEqual([
      { ingredientId: 'A', qtyPcs: 3 }, { ingredientId: 'B', qtyPcs: 0 },
    ]);
  });
});

describe('what a resale line costs', () => {
  test('priced each: its cost is in the unit cost and in resaleCost, its sale price in resaleNet', () => {
    const totals = m.packagingPerUnit(withJar(), TABLES);
    expect(totals.cost).toBe(3.35);
    expect(totals.resaleCost).toBe(3.35);
    expect(totals.resaleNet).toBe(8.375);
    expect(totals.partial).toBe(false);
    expect(totals.rows[0]).toMatchObject({ resale: true, cost: 3.35, reason: null });
    expect(m.productionCost(withJar(), TABLES).unitCost).toBe(12.35);
  });

  test('bought by the kilo, a jar whose weight is known is costed through ingredientLineCost', () => {
    const line = m.resaleLineCost({ ingredientId: 'JARKG', qtyPcs: 2 }, INGREDIENTS.JARKG);
    expect(line.cost).toBe(3.8);
    expect(m.packagingPerUnit(withJar({}, 2.5, 'JARKG'), TABLES).resaleCost).toBe(1.9);
  });

  test('without a piece weight it is not costed: unknown, never 0, and the card is partial', () => {
    const totals = m.packagingPerUnit(withJar({}, 2.5, 'NOWEIGHT'), TABLES);
    expect(totals.partial).toBe(true);
    expect(totals.rows[0]).toMatchObject({ resale: true, cost: null, reason: 'no-piece-price' });
    expect(m.unpricedParts(withJar({}, 2.5, 'NOWEIGHT'), TABLES, key => key).map(part => part.name)).toStrictEqual(['Cream, no weight']);
  });

  test('ordinary packaging keeps today\'s rule: only what is bought by the piece', () => {
    const bag = { ingredientId: 'BAGKG', qtyPcs: 1 };
    expect(m.packagingPerUnit(product({ packaging: [bag] }), TABLES)).toStrictEqual({
      cost: 0, partial: true, rows: [{ kind: 'packaging', id: 'BAGKG', name: 'Bag by weight', qty: 1, cost: null, reason: 'no-piece-price' }],
    });
  });

  test('a card with no resale line answers with no resale key at all', () => {
    const totals = m.packagingPerUnit(product({ packaging: [{ ingredientId: 'BOX', qtyPcs: 2 }] }), TABLES);
    expect(totals).toStrictEqual({
      cost: 1, partial: false, rows: [{ kind: 'packaging', id: 'BOX', name: 'Box', qty: 2, cost: 1, reason: null }],
    });
    expect(m.resaleFigures(product(), TABLES)).toStrictEqual({ resaleCost: 0, resaleNet: 0 });
  });

  test('resale and packaging together: both are in the unit cost, only the jar in the resale', () => {
    const both = product({ packaging: [{ ingredientId: 'BOX', qtyPcs: 1 }, { ingredientId: 'JAR', qtyPcs: 1, markup: 2.5 }] });
    const totals = m.packagingPerUnit(both, TABLES);
    expect(totals.cost).toBe(3.85);
    expect(totals.resaleCost).toBe(3.35);
    expect(m.productPreview(both, TABLES, key => key)).toMatchObject({ packagingUnitCost: 0.5, resaleUnitCost: 3.35, hasPackaging: true, hasResale: true });
  });
});

describe('the suggested price with a resale item', () => {
  test('the worked example: 9.00 without the jar, 25%, VAT 10%, a 3.35 jar at ×2.5', () => {
    // net = (12.35 − 3.35) / 0.25 + 3.35 × 2.5 = 36 + 8.375 = 44.375; gross 48.8125, rounded UP to the cent.
    const resale = m.resaleFigures(withJar(), TABLES);
    expect(resale).toStrictEqual({ resaleCost: 3.35, resaleNet: 8.375 });
    expect(m.suggestedNetPrice({ unitCost: 12.35, targetPct: 25, ...resale })).toBe(44.38);
    expect(m.suggestedGrossPrice({ unitCost: 12.35, vatRate: 10, targetPct: 25, ...resale })).toBe(48.82);
    expect(m.productPreview(withJar(), TABLES, key => key)).toMatchObject({ idealGross: 48.82, idealNet: 44.38 });
  });

  test('without the two inputs, or with zeros, the answer is today\'s', () => {
    for (const args of [{ unitCost: 0.72, vatRate: 20, targetPct: 30 }, { unitCost: 2.4, vatRate: 0, targetPct: 25 }, { unitCost: 1, vatRate: 20, targetPct: 120 }, {}]) {
      expect(m.suggestedGrossPrice({ ...args, resaleCost: 0, resaleNet: 0 })).toBe(m.suggestedGrossPrice(args));
      expect(m.suggestedNetPrice({ ...args, resaleCost: 0, resaleNet: 0 })).toBe(m.suggestedNetPrice(args));
    }
    expect(m.suggestedGrossPrice({ unitCost: 0.72, vatRate: 20, targetPct: 30 })).toBe(2.88);
  });

  test('still null when the target or the cost is missing', () => {
    expect(m.suggestedGrossPrice({ unitCost: 12.35, vatRate: 10, targetPct: null, resaleCost: 3.35, resaleNet: 8.375 })).toBeNull();
    expect(m.suggestedNetPrice({ unitCost: null, targetPct: 25, resaleCost: 3.35, resaleNet: 8.375 })).toBeNull();
  });
});

describe('the light of a card with resale', () => {
  test('at exactly the suggested price it is green, against a blended target', () => {
    const result = m.costProduct(withJar(), TABLES);
    expect(result.blockers).toStrictEqual([]);
    expect(result.status).toBe('green');
    const blended = m.measuredTarget(m.normalizeProduct(withJar()), TABLES, result.unitCost, result.packaging) as number;
    expect(blended).toBeGreaterThan(25);
    expect(blended).toBeLessThan(30);
    expect(result.foodCostPct as number).toBeLessThanOrEqual(blended);
    // The card's own target is untouched.
    expect(m.effectiveTarget(m.normalizeProduct(withJar()), TABLES)).toBe(25);
  });

  test('a price a few cents under the suggestion is no longer green', () => {
    expect(m.costProduct(withJar({ sellingPrice: 40 }), TABLES).status).not.toBe('green');
  });

  test('with no resale line the target is the card\'s own, to the digit', () => {
    const plain = m.normalizeProduct(product({ packaging: [{ ingredientId: 'BOX', qtyPcs: 1 }] })) as m.Product;
    const cost = m.costProduct(plain, TABLES);
    expect(m.measuredTarget(plain, TABLES, cost.unitCost, cost.packaging)).toBe(25);
    expect(m.measuredTarget(plain, TABLES, null)).toBe(25);
    expect(m.measuredTarget(null, TABLES, 1)).toBeNull();
    expect(m.productPreview(plain, TABLES, key => key).targetPct).toBe(25);
  });

  test('the preview shows the blended target next to the food cost %', () => {
    const preview = m.productPreview(withJar(), TABLES, key => key);
    expect(preview.targetPct).toBeGreaterThan(25);
    expect(preview.status).toBe('green');
  });

  test('a card with no target has none, resale or not', () => {
    const none = m.normalizeProduct(withJar({ foodCostTarget: null })) as m.Product;
    const cost = m.costProduct(none, TABLES);
    expect(m.measuredTarget(none, TABLES, cost.unitCost, cost.packaging)).toBeNull();
    expect(cost.status).toBeNull();
  });

  test('an unpriced resale line makes the card partial and the preview says which part is missing', () => {
    const preview = m.productPreview(withJar({}, 2.5, 'NOWEIGHT'), TABLES, key => key);
    expect(preview.partial).toBe(true);
    expect(preview.resaleUnitCost).toBeNull();
    expect(preview.missing).toContain('no-packaging-price');
  });
});

describe('a resale line in the history', () => {
  test('changing the markup is a change of composition; a line without one keeps its key', () => {
    const base = withJar({}, 2.5);
    expect(m.snapshotWorthTaking(base, withJar({}, 3), TABLES)).toBe(true);
    expect(m.snapshotWorthTaking(base, withJar({}, 2.5), TABLES)).toBe(false);
    const plain = product({ packaging: [{ ingredientId: 'BOX', qtyPcs: 1 }] });
    expect(m.snapshotWorthTaking(plain, product({ packaging: [{ ingredientId: 'BOX', qtyPcs: 1 }] }), TABLES)).toBe(false);
    expect(m.snapshotWorthTaking(plain, product({ packaging: [{ ingredientId: 'BOX', qtyPcs: 2 }] }), TABLES)).toBe(true);
  });

  test('freezes the price of a resale item bought by weight, as well as one priced each', () => {
    const frozen = (id: string): Record<string, number> => m.productSnapshot(withJar({}, 2.5, id), { unitCost: 1, foodCostPct: 1 }, 'now', TABLES).frozenPrices;
    expect(frozen('JAR')).toStrictEqual({ PANETTONE: 9, JAR: 3.35 });
    expect(frozen('JARKG').JARKG).toBe(10);
  });
});
