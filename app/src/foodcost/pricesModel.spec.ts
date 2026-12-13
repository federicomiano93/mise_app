import { describe, expect, it } from 'vitest';
import type { CostTables, Product } from '@mise/shared/foodcost-model';
import {
  activeCats, filterLight, filterSearch, finishedPriceRows, lightCounts, lightOf, parseFilter, priceRow, sortOverviewRows, targetText,
  toggleCat,
} from './pricesModel';
import type { PricesFilter } from './pricesModel';
import { moneyOf } from '@mise/shared/currency';
import { cardFigures } from './cardFigures';

// One kilo of flour at £2 in a batch of ten pieces: a piece costs £0.20.
const TABLES = {
  ingredients: { flour: { id: 'flour', name: 'Flour', unit: 'kg', priceUnit: 'kg', pricePerUnit: 2 } },
} as unknown as CostTables;

function made(id: string, fields: Record<string, unknown> = {}): Product {
  return {
    id,
    name: id,
    kind: 'finished',
    components: [{ kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' }],
    packaging: [],
    sellingMode: 'piece',
    piecesPerBatch: 10,
    sellingPrice: null,
    vatRate: 20,
    foodCostTarget: 25,
    model: 4,
    ...fields,
  } as unknown as Product;
}

describe('priceRow', () => {
  it('works the price out as the product screen does, with its unit', () => {
    const row = priceRow(made('a'), TABLES);
    expect(row).toMatchObject({ price: 0.96, unit: 'piece', missing: null, partial: false });
  });

  it('prices a product sold by weight per kilo', () => {
    expect(priceRow(made('k', { sellingMode: 'weight', piecesPerBatch: null }), TABLES)).toMatchObject({ price: 9.6, unit: 'kg' });
  });

  it('says it is the VAT or the target that is missing when there is a cost', () => {
    expect(priceRow(made('v', { vatRate: null }), TABLES)).toMatchObject({ price: null, unit: 'piece', missing: 'target' });
    expect(priceRow(made('t', { foodCostTarget: null }), TABLES)).toMatchObject({ price: null, missing: 'target' });
  });

  it('says the cost is missing when there is none', () => {
    expect(priceRow(made('b', { components: [] }), TABLES)).toMatchObject({ price: null, unit: null, missing: 'cost' });
  });

  it('flags a partly priced product', () => {
    const half = made('h', { components: [{ kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' }, { kind: 'ingredient', ingredientId: 'salt', qty: 10, unit: 'g' }] });
    expect(priceRow(half, TABLES).partial).toBe(true);
  });
});

describe('finishedPriceRows', () => {
  it('lists the finished products only, a cake\'s card included', () => {
    const rows = finishedPriceRows([made('a'), made('s', { kind: 'semi' }), made('cake-1', { kind: 'semi' })], TABLES);
    expect(rows.map(row => row.product.id)).toEqual(['a', 'cake-1']);
  });

  it('carries the list\'s own figures: the food cost %, the margin and the target it is measured against', () => {
    // Sold at £0.90 with 20% VAT: net £0.75, the piece costs £0.20 → 26.67%, margin £0.55, against 25%.
    const row = priceRow(made('a', { sellingPrice: 0.9 }), TABLES);
    expect(row.result).toMatchObject({ foodCostPct: 26.67, status: 'amber', margin: 0.55 });
    expect(row.target).toBe(25);
  });
});

// Prices chosen against a £0.20 piece, 20% VAT and a 25% target: £1.20 → 20% green, £0.90 → 26.67% amber, £0.70 → 34.29% red, £0.60 → 40% red.
describe('the status filter and its counts', () => {
  const rows = finishedPriceRows([
    made('green', { sellingPrice: 1.2 }),
    made('amber', { sellingPrice: 0.9 }),
    made('red', { sellingPrice: 0.7 }),
    made('redder', { sellingPrice: 0.6 }),
    made('no-target', { sellingPrice: 0.6, foodCostTarget: null }),
    made('no-price'),
    made('empty', { components: [] }),
  ], TABLES);

  it('gives every row its light; a product with no food cost %, or no target, is «todo»', () => {
    expect(rows.map(lightOf)).toEqual(['green', 'amber', 'red', 'red', 'todo', 'todo', 'todo']);
  });

  it('counts each light, and filters to one (null is «All»)', () => {
    expect(lightCounts(rows)).toEqual({ red: 2, amber: 1, green: 1, todo: 3 });
    expect(filterLight(rows, 'red').map(row => row.product.id)).toEqual(['red', 'redder']);
    expect(filterLight(rows, 'todo').map(row => row.product.id)).toEqual(['no-target', 'no-price', 'empty']);
    expect(filterLight(rows, null)).toHaveLength(7);
  });
});

describe('the order', () => {
  const rows = finishedPriceRows([
    made('green', { sellingPrice: 1.2 }),
    made('amber', { sellingPrice: 0.9 }),
    made('red', { sellingPrice: 0.7 }),
    made('redder', { sellingPrice: 0.6 }),
    // 34.29% with a target of 50: well inside its own target, so it comes after the amber one although its % is higher.
    made('own-50', { sellingPrice: 0.7, foodCostTarget: 50 }),
    made('no-target-low', { sellingPrice: 1.2, foodCostTarget: null }),
    made('no-target-high', { sellingPrice: 0.6, foodCostTarget: null }),
    made('Zed', { components: [] }),
    made('alfa', { components: [] }),
  ], TABLES);

  it('puts the farthest above its OWN target first, then the ones with no target by food cost %, then the uncosted A to Z', () => {
    expect(sortOverviewRows(rows, 'worst', 'en').map(row => row.product.id)).toEqual([
      'redder', 'red', 'amber', 'green', 'own-50', 'no-target-high', 'no-target-low', 'alfa', 'Zed',
    ]);
  });

  it('is plain A to Z, in the given language, for «name»', () => {
    const named = finishedPriceRows([made('zeta'), made('Émile'), made('bare', { components: [] }), made('alfa')], TABLES);
    expect(sortOverviewRows(named, 'name', 'it').map(row => row.product.id)).toEqual(['alfa', 'bare', 'Émile', 'zeta']);
  });
});

describe('the target beside the %', () => {
  const ITALY = moneyOf('€', { decimal: ',', group: '.', symbolAfter: true });

  it('is «—» when there is none, a whole number as it is, and two decimals otherwise', () => {
    expect(targetText(null, ITALY)).toBe('—');
    expect(targetText(30, ITALY)).toBe('30%');
    expect(targetText(22.17, ITALY)).toBe('22,17%');
  });
});

describe('the filter in the address', () => {
  const plain: PricesFilter = { q: '', cats: [], light: null, sort: 'worst' };

  it('reads the text, the categories (without repeats), the status and the order', () => {
    expect(parseFilter('?cat=a&cat=b&cat=a&q=pan%20e')).toEqual({ ...plain, q: 'pan e', cats: ['a', 'b'] });
    expect(parseFilter('')).toEqual(plain);
    expect(parseFilter('?cat=&q=')).toEqual(plain);
    expect(parseFilter('?light=red&sort=name')).toEqual({ ...plain, light: 'red', sort: 'name' });
  });

  it('ignores a status or an order it does not know', () => {
    expect(parseFilter('?light=blue&sort=price')).toEqual(plain);
    expect(parseFilter('?light=&sort=')).toEqual(plain);
  });

  it('keeps an old address (?cat=…&q=…) working, and writes it back the same', () => {
    expect(parseFilter('?cat=dolci&q=bu')).toEqual({ ...plain, q: 'bu', cats: ['dolci'] });
    expect(filterSearch({ ...plain, q: 'bu', cats: ['dolci'] })).toBe('?cat=dolci&q=bu');
  });

  it('writes what it reads, and nothing for no filter or the default order', () => {
    expect(filterSearch(plain)).toBe('');
    const all: PricesFilter = { q: 'è dolce', cats: ['x', '__none__'], light: 'todo', sort: 'name' };
    expect(parseFilter(filterSearch(all))).toEqual(all);
    expect(filterSearch({ ...plain, light: 'amber' })).toBe('?light=amber');
    expect(filterSearch({ ...plain, sort: 'name' })).toBe('?sort=name');
  });

  it('ignores a category the venue has no group for', () => {
    expect(activeCats(['a', 'gone'], ['a', 'b'])).toEqual(['a']);
  });

  it('toggles a chip, and turning the last one off leaves none (the «All» state)', () => {
    expect(toggleCat([], 'a', ['a', 'b'])).toEqual(['a']);
    expect(toggleCat(['a'], 'b', ['a', 'b'])).toEqual(['a', 'b']);
    expect(toggleCat(['a', 'b'], 'a', ['a', 'b'])).toEqual(['b']);
    expect(toggleCat(['a'], 'a', ['a', 'b'])).toEqual([]);
    expect(toggleCat(['gone'], 'a', ['a', 'b'])).toEqual(['a']);
  });
});

describe('a card with a resale item (13 Dec 2026)', () => {
  // A jar at £3.35 each, resold at ×2.5. The piece costs £0.20 + £3.35; the rest earns its 25%, the jar its own price.
  const tables = {
    ingredients: { ...(TABLES.ingredients as object), jar: { id: 'jar', name: 'Jar', priceUnit: 'pcs', pricePerUnit: 3.35 } },
  } as unknown as CostTables;
  const jar = made('j', { packaging: [{ ingredientId: 'jar', qtyPcs: 1, markup: 2.5 }] });

  it('adds the resale price to the suggested one, in the sheet and on the recipe page', () => {
    // net = 0.20 / 0.25 + 3.35 × 2.5 = 0.8 + 8.375 = 9.175 → gross 11.01 (VAT 20%, rounded up).
    expect(priceRow(jar, tables)).toMatchObject({ price: 11.01, unit: 'piece', missing: null });
    expect(cardFigures(jar, tables)).toMatchObject({ kind: 'finished', suggested: 11.01 });
  });

  it('measures the food cost against the BLENDED target, so a card sold at the suggested price is green', () => {
    // The jar's £3.35 is sold at its own price, so the share the 25% has to cover is smaller: 3.55 / 9.175 → 38.70% (rounded up).
    const sold = priceRow(made('j', { packaging: [{ ingredientId: 'jar', qtyPcs: 1, markup: 2.5 }], sellingPrice: 11.01 }), tables);
    expect(sold.target).toBe(38.7);
    expect(sold.resale).toBe(true);
    expect(sold.result.status).toBe('green');
    expect(lightOf(sold)).toBe('green');
    // Not the card's own 25%: a card with no resale line keeps it.
    expect(priceRow(made('p'), tables).target).toBe(25);
    expect(priceRow(made('p'), tables).resale).toBe(false);
  });

  it('leaves a card with the same lines and no markup as it was', () => {
    const plain = made('p', { packaging: [{ ingredientId: 'jar', qtyPcs: 1 }] });
    expect(priceRow(plain, tables).price).toBe(Math.ceil(((0.2 + 3.35) / 0.25) * 1.2 * 100 - 1e-9) / 100);
  });
});
