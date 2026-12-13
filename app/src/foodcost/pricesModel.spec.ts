import { describe, expect, it } from 'vitest';
import type { CostTables, Product } from '@mise/shared/foodcost-model';
import {
  activeCats, filterSearch, finishedPriceRows, parseFilter, priceRow, sortPriceRows, toggleCat,
} from './pricesModel';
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

describe('finishedPriceRows and sortPriceRows', () => {
  it('lists the finished products only, a cake\'s card included', () => {
    const rows = finishedPriceRows([made('a'), made('s', { kind: 'semi' }), made('cake-1', { kind: 'semi' })], TABLES);
    expect(rows.map(row => row.product.id)).toEqual(['a', 'cake-1']);
  });

  it('puts the priced rows first, A to Z in the given language, then the rows without a price', () => {
    const rows = finishedPriceRows([made('zeta'), made('Émile'), made('bare', { components: [] }), made('alfa'), made('novat', { vatRate: null })], TABLES);
    expect(sortPriceRows(rows, 'it').map(row => row.product.id)).toEqual(['alfa', 'Émile', 'zeta', 'bare', 'novat']);
  });
});

describe('the filter in the address', () => {
  it('reads the text and the categories, without repeats', () => {
    expect(parseFilter('?cat=a&cat=b&cat=a&q=pan%20e')).toEqual({ q: 'pan e', cats: ['a', 'b'] });
    expect(parseFilter('')).toEqual({ q: '', cats: [] });
    expect(parseFilter('?cat=&q=')).toEqual({ q: '', cats: [] });
  });

  it('writes what it reads, and nothing for no filter', () => {
    expect(filterSearch({ q: '', cats: [] })).toBe('');
    expect(parseFilter(filterSearch({ q: 'è dolce', cats: ['x', '__none__'] }))).toEqual({ q: 'è dolce', cats: ['x', '__none__'] });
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

  it('leaves a card with the same lines and no markup as it was', () => {
    const plain = made('p', { packaging: [{ ingredientId: 'jar', qtyPcs: 1 }] });
    expect(priceRow(plain, tables).price).toBe(Math.ceil(((0.2 + 3.35) / 0.25) * 1.2 * 100 - 1e-9) / 100);
  });
});
