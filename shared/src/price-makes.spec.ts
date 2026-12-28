import { describe, expect, it } from 'vitest';
import { PRODUCT_MODEL } from './foodcost-model';
import { cleanMakes, itemIsStale, itemsToStore, readPriceList } from './price-list';
import { productMakes } from './price-makes';

// What one unit sold takes, in raw grams, worked by hand. ⚠️ Invented products only.

const card = (over: Record<string, unknown>) => ({ id: 'p', name: 'Prova', model: PRODUCT_MODEL, components: [], ...over });
const ingredients = {
  tuma: { name: 'Tuma', pricePerUnit: 9, priceUnit: 'kg' },
  egg: { name: 'Uovo', unitWeightKg: 0.05 },
  loose: { name: 'Limone' },
};

describe('productMakes', () => {
  it('⚠️ sold by the kilo: 1.92 kg raw that comes out 1.5 kg takes 1280 g raw a kilo, so a 1.5 kg piece is the whole batch', () => {
    const makes = productMakes(card({ sellingMode: 'weight', cookedGrams: 1500, components: [
      { recipeId: 'dough', qtyKg: 1.2 }, { kind: 'ingredient', ingredientId: 'tuma', qty: 720, unit: 'g' },
    ] }), { ingredients });
    expect(makes).toEqual([{ ingredientId: 'tuma', name: 'Tuma', grams: 480 }, { recipeId: 'dough', grams: 800 }]);
    // 1.5 kg: 1200 g of dough and 720 g of tuma, the card's own lines.
    expect((makes ?? []).map(make => make.grams * 1.5)).toEqual([720, 1200]);
  });

  it('not weighed after the oven: nothing is lost', () => {
    expect(productMakes(card({ sellingMode: 'weight', components: [{ recipeId: 'r', qtyKg: 2 }] }), {})).toEqual([{ recipeId: 'r', grams: 1000 }]);
  });

  it('a raw weight typed apart counts through the ratio', () => {
    // Weighed double: 4 kg raw gave 3 kg. One batch of 2 kg gives 1.5 kg.
    expect(productMakes(card({ sellingMode: 'weight', rawGrams: 4000, cookedGrams: 3000, components: [{ recipeId: 'r', qtyKg: 2 }] }), {}))
      .toEqual([{ recipeId: 'r', grams: 1333.333 }]);
  });

  it('by the piece the batch is divided by its pieces, whatever the oven took', () => {
    expect(productMakes(card({ sellingMode: 'piece', piecesPerBatch: 20, cookedGrams: 800, components: [
      { recipeId: 'r', qtyKg: 1 }, { kind: 'ingredient', ingredientId: 'egg', qty: 2, unit: 'pcs' },
    ] }), { ingredients })).toEqual([{ ingredientId: 'egg', name: 'Uovo', grams: 5 }, { recipeId: 'r', grams: 50 }]);
  });

  it('by the pack: of grams, and of pieces', () => {
    const lines = { components: [{ recipeId: 'r', qtyKg: 2 }], cookedGrams: 1600 };
    expect(productMakes(card({ ...lines, sellingMode: 'pack', packSize: 200, packUnit: 'g' }), {})).toEqual([{ recipeId: 'r', grams: 250 }]);
    expect(productMakes(card({ ...lines, sellingMode: 'pack', packSize: 6, packUnit: 'pcs', piecesPerBatch: 60 }), {})).toEqual([{ recipeId: 'r', grams: 200 }]);
  });

  it('a card inside a card is opened, its own oven loss counted, and the same recipe is added up', () => {
    const products = { cream: card({ id: 'cream', kind: 'semi', cookedGrams: 800, components: [{ recipeId: 'milk', qtyKg: 0.6 }, { recipeId: 'r', qtyKg: 0.4 }] }) };
    // 0.4 kg of finished cream is half its 0.8 kg batch: 300 g of milk, 200 g of r. Ten pieces.
    expect(productMakes(card({ sellingMode: 'piece', piecesPerBatch: 10, components: [
      { kind: 'semi', productId: 'cream', qtyKg: 0.4 }, { recipeId: 'r', qtyKg: 1 },
    ] }), { products })).toEqual([{ recipeId: 'milk', grams: 30 }, { recipeId: 'r', grams: 120 }]);
  });

  it('⚠️ a card saved before the switch holds finished kilos: they are turned raw; with its recipe gone nothing is said', () => {
    const old = card({ model: 2, sellingMode: 'weight', components: [{ recipeId: 'r', qtyKg: 0.9 }] });
    const recipes = { r: { id: 'r', name: 'R', lossPct: 10, ingredients: [] } };
    expect(productMakes(old, { recipes })).toEqual([{ recipeId: 'r', grams: 1111.111 }]);
    expect(productMakes(old, { recipes: {} })).toBeNull();
  });

  it('⚠️ never a guess: null when a figure is missing', () => {
    const line = { recipeId: 'r', qtyKg: 1 };
    const cases: Record<string, unknown>[] = [
      { sellingMode: 'piece', components: [line] },
      { sellingMode: null, components: [line] },
      { sellingMode: 'weight', components: [] },
      { sellingMode: 'weight', cookedGrams: 1200, components: [line] },
      { sellingMode: 'weight', components: [line, { recipeId: 'x', qtyKg: 0 }] },
      { sellingMode: 'weight', components: [line, { kind: 'ingredient', ingredientId: 'loose', qty: 1, unit: 'pcs' }] },
      { sellingMode: 'weight', components: [{ kind: 'semi', productId: 'gone', qtyKg: 1 }] },
      { sellingMode: 'weight', components: [{ kind: 'semi', productId: 'p', qtyKg: 1 }] },
    ];
    for (const over of cases) expect(productMakes(card(over), { ingredients, products: { p: card(cases[7]!) } }), JSON.stringify(over)).toBeNull();
    expect(productMakes(null, {})).toBeNull();
  });

  it('two cards that hold each other end with null, never a hung screen', () => {
    const products = {
      a: card({ id: 'a', sellingMode: 'weight', components: [{ kind: 'semi', productId: 'b', qtyKg: 1 }] }),
      b: card({ id: 'b', components: [{ kind: 'semi', productId: 'a', qtyKg: 1 }] }),
    };
    expect(productMakes(products.a, { products })).toBeNull();
  });

  it('⚠️ an ingredient not read here is «not read», not «not known»', () => {
    expect(productMakes(card({ sellingMode: 'weight', components: [{ kind: 'ingredient', ingredientId: 'tuma', qty: 1, unit: 'kg' }] }), {})).toBeUndefined();
  });

  it('⚠️ an ingredient or a recipe somebody deleted is «not known»: the old figures are never kept', () => {
    expect(productMakes(card({ sellingMode: 'weight', components: [{ kind: 'ingredient', ingredientId: 'tuma', qty: 1, unit: 'kg' }] }), { ingredients: {} })).toBeNull();
    expect(productMakes(card({ sellingMode: 'weight', components: [{ recipeId: 'gone', qtyKg: 1 }] }), { recipes: {} })).toBeNull();
  });

  it('a card saved before the switch weighs the same whatever its ingredients cost', () => {
    const old = card({ model: 2, sellingMode: 'weight', components: [{ recipeId: 'r', qtyKg: 1.3 }], cookedGrams: 1300 });
    const recipes = { r: { id: 'r', name: 'R', lossPct: 10, ingredients: [{ label: 'Farina', refId: 'flour', grams: 1000, unit: 'g' }] } };
    const priced = (pricePerUnit: number) => ({ recipes, ingredients: { flour: { name: 'Farina', pricePerUnit, priceUnit: 'kg' } } });
    expect(productMakes(old, priced(0.83))).toEqual(productMakes(old, { recipes, ingredients: {} }));
    expect(productMakes(old, priced(1.27))).toEqual(productMakes(old, priced(0.83)));
  });
});

describe('the category and what a product is made of, on the price list', () => {
  const stored = {
    productId: 'p1', name: 'Scacciata', price: 16, per: 'kg', category: 'Scacciate',
    makes: [{ recipeId: 'dough', grams: 800 }, { ingredientId: 'tuma', name: 'Tuma', grams: 480 }],
  };
  const [item] = readPriceList({ items: [stored] }).items;

  it('are read and written back, nothing else with them', () => {
    expect(item?.category).toBe('Scacciate');
    expect(itemsToStore([item!])).toEqual([{ ...stored, makes: [stored.makes[1], stored.makes[0]] }]);
  });

  it('a list written before them reads as before, and is written as before', () => {
    const old = { productId: 'p1', name: 'Scacciata', price: 16, per: 'kg' };
    const [before] = readPriceList({ items: [old] }).items;
    expect(before).toMatchObject({ category: null, makes: null });
    expect(itemsToStore([before!])).toEqual([old]);
  });

  it('⚠️ a broken part makes the whole recipe unknown, and never drops the product', () => {
    for (const makes of [
      'x', [], [null], [{ recipeId: 'r', grams: 0 }], [{ recipeId: 'r', grams: NaN }], [{ recipeId: 'r', ingredientId: 'i', name: 'x', grams: 1 }],
      [{ ingredientId: 'i', grams: 1 }], [{ recipeId: 'a/b', grams: 1 }], [{ recipeId: 'r', grams: 1 }, { recipeId: 'r', grams: 2 }],
      [{ recipeId: 'r', grams: 1 }, { recipeId: 's', grams: -1 }],
    ]) {
      expect(cleanMakes(makes), JSON.stringify(makes)).toBeNull();
      expect(readPriceList({ items: [{ ...stored, makes, category: 7 }] }).items[0]).toMatchObject({ name: 'Scacciata', category: null, makes: null });
    }
  });

  it('either one moved since the publish is «changed»', () => {
    expect(itemIsStale(item!, { ...item! })).toBe(false);
    expect(itemIsStale(item!, { ...item!, category: 'Calzoni' })).toBe(true);
    expect(itemIsStale(item!, { ...item!, makes: null })).toBe(true);
    expect(itemIsStale({ ...item!, makes: null }, item!)).toBe(true);
  });
});
