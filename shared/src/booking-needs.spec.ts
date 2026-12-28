import { describe, expect, it } from 'vitest';
import { bookingNeeds } from './booking-needs';
import type { NeedBooking, NeedLine } from './booking-needs';
import { readPriceList } from './price-list';

// The summary's sums, every figure worked by hand. ⚠️ Invented products and recipes only.

const line = (over: Partial<NeedLine>): NeedLine => ({
  productId: null, name: 'X', qty: 1, unit: 'pcs', weightKg: null, packSize: null, packUnit: null, note: '', ...over,
});
const booking = (lines: readonly NeedLine[], over: Partial<NeedBooking> = {}): NeedBooking => ({ status: 'todo', total: 0, lines, ...over });
const g = (label: string, grams: number, over: Record<string, unknown> = {}) => ({ label, grams, unit: 'g', ...over });
const items = readPriceList({ items: [
  // A 1.5 kg piece is the whole recipe: 1920 g raw, so 1280 g a kilo.
  { productId: 'pS', name: 'Scacciata tuma', price: 16, per: 'kg', category: 'Scacciate', makes: [{ recipeId: 'S', grams: 1280 }] },
  { productId: 'pC', name: 'Cannolo', price: 2, per: 'piece', makes: [{ recipeId: 'R', grams: 60 }, { ingredientId: 'sugar', name: 'Zucchero a velo', grams: 5 }] },
  { productId: 'pG', name: 'Grissini', price: 3, per: 'pack', packSize: 250, packUnit: 'g', makes: [{ recipeId: 'S', grams: 300 }] },
  { productId: 'pN', name: 'Rosticceria', price: 1, per: 'piece' },
] }).items;
const recipes = new Map<string, unknown>([
  ['S', { name: 'Scacciata tuma', ingredients: [g('Farina', 1000, { refId: 'flour' }), g('Acqua', 600), g('Tuma', 320, { refId: 'tuma' })] }],
  ['R', { name: 'Ripieno', ingredients: [g('Ricotta', 750, { refId: 'ricotta' }), g('Crema', 250, { refId: 'K', kind: 'recipe' })] }],
  ['K', { name: 'Crema', lossPct: 21.875, ingredients: [g('Latte', 800, { refId: 'milk' }), g('farina', 0.2, { unit: 'kg' })] }],
]);
const SCACCIATA = line({ productId: 'pS', name: 'Scacciata tuma', weightKg: 1.5 });
const grams = (list: readonly { name: string; grams: number }[]) => Object.fromEntries(list.map(one => [one.name, one.grams]));

describe('bookingNeeds', () => {
  it('⚠️ 10 pieces of 1.5 kg are 10 whole recipes', () => {
    const needs = bookingNeeds([booking([{ ...SCACCIATA, qty: 6 }]), booking([{ ...SCACCIATA, qty: 4 }])], items, recipes);
    expect(needs).toMatchObject({ bookings: 2, pieces: 10, packs: 0, kg: 15, uncounted: [] });
    expect(grams(needs.preparations)).toEqual({ 'Scacciata tuma': 19200 });
    expect(needs.ingredients.map(one => [one.name, one.grams])).toEqual([['Farina', 10000], ['Acqua', 6000], ['Tuma', 3200]]);
  });

  it('⚠️ 250 g of a preparation that loses 21.875% are 320 g raw', () => {
    // 1000 g of filling: 50 cannoli of 60 g are 3000 g, three times 750 + 250; the cream 750 g finished ÷ 0.78125 = 960 g raw,
    // of which 4/5 milk and 1/5 flour. The sugar: 50 × 5 g.
    const one = bookingNeeds([booking([line({ productId: 'pC', name: 'Cannolo', qty: 50 })])], items, recipes);
    expect(grams(one.preparations)).toEqual({ Ripieno: 3000, Crema: 960 });
    expect(grams(one.ingredients)).toEqual({ Ricotta: 2250, Latte: 768, 'Zucchero a velo': 250, farina: 192 });
    const single = bookingNeeds([booking([line({ productId: 'pX', name: 'Uno', qty: 1 })])],
      readPriceList({ items: [{ productId: 'pX', name: 'Uno', price: 1, per: 'piece', makes: [{ recipeId: 'R', grams: 1000 }] }] }).items, recipes);
    expect(grams(single.preparations).Crema).toBe(320);
  });

  it('cancelled bookings are out, collected ones in; the takings leave out and count those with no price', () => {
    const needs = bookingNeeds([
      booking([SCACCIATA], { status: 'cancelled', total: 100 }), booking([SCACCIATA], { status: 'collected', total: 24.1 }),
      booking([SCACCIATA], { status: 'ready', total: 24.2 }), booking([line({ name: 'Torta' })], { total: null }),
    ], items, recipes);
    expect(needs).toMatchObject({ bookings: 3, takings: 48.3, withoutTotal: 1, pieces: 3, kg: 3 });
  });

  it('products: the same one in two weights, by the kilo, in packs, and typed by its exact name', () => {
    const needs = bookingNeeds([booking([
      { ...SCACCIATA, qty: 2 }, { ...SCACCIATA, qty: 1, weightKg: 3 }, line({ name: ' scacciata  TUMA', qty: 0.5, unit: 'kg' }), { ...SCACCIATA, qty: 4 },
      line({ productId: 'pG', name: 'Grissini', qty: 2, packSize: 250, packUnit: 'g' }),
    ])], items, recipes);
    expect(needs.products.map(one => [one.name, one.category, one.pieces, one.packs, one.kg])).toEqual([
      ['Scacciata tuma', 'Scacciate', 7, 0, 12.5], ['Grissini', null, 0, 2, 0],
    ]);
    expect(needs.products[0]?.variants.map(v => [v.qty, v.unit, v.weightKg])).toEqual([[6, 'pcs', 1.5], [1, 'pcs', 3], [0.5, 'kg', null]]);
    // 12.5 kg × 1280 + 2 packs × 300.
    expect(grams(needs.preparations)).toEqual({ 'Scacciata tuma': 16600 });
  });

  it('an unlinked row joins the one linked ingredient of its name; rows never linked add up by name', () => {
    const needs = bookingNeeds([booking([SCACCIATA, line({ productId: 'pC', name: 'Cannolo', qty: 50 })])], items, recipes);
    // Farina: 1000 linked in the scacciata + 192 unlinked in the cream.
    expect(grams(needs.ingredients).Farina).toBe(1192);
    expect(needs.ingredients.filter(one => one.name.toLowerCase() === 'farina')).toHaveLength(1);
  });

  it('⚠️ everything that cannot be worked out is listed with why, once', () => {
    const odd = new Map<string, unknown>([
      ['L', { name: 'Anello', ingredients: [g('Sé stesso', 100, { refId: 'L', kind: 'recipe' }), g('Sale', 0), g('Uova', 3, { unit: 'pcs' }), g('Persa', 50, { refId: 'gone', kind: 'recipe' })] }],
      ['E', { name: 'Vuota', ingredients: [g('Pepe', 1, { unit: 'to taste' })] }],
      ...[1, 2, 3, 4, 5].map((n): [string, unknown] => [`D${n}`, { name: `D${n}`, ingredients: [g('giù', 100, { refId: `D${n + 1}`, kind: 'recipe' })] }]),
    ]);
    const list = readPriceList({ items: [
      ...['L', 'E', 'D1', 'missing'].map(id => ({ productId: `p${id}`, name: `P ${id}`, price: 1, per: 'piece', makes: [{ recipeId: id, grams: 100 }] })),
      { productId: 'pN', name: 'Rosticceria', price: 1, per: 'piece' }, { productId: 'pK', name: 'Al chilo', price: 1, per: 'kg', makes: [{ recipeId: 'E', grams: 1 }] },
    ] }).items;
    const lines = [
      ...['pL', 'pE', 'pD1', 'pmissing', 'pN', 'pK'].map(productId => line({ productId, name: 'n' })), line({ productId: 'pOld', name: 'Tolto' }), line({ name: 'Torta su misura' }),
    ];
    const needs = bookingNeeds([booking(lines), booking(lines)], list, odd);
    expect(needs.uncounted.map(one => [one.reason, one.name, one.within])).toEqual([
      ['no-recipe', 'Rosticceria', null], ['other-unit', 'Al chilo', null], ['not-listed', 'Tolto', null], ['free-text', 'Torta su misura', null],
      ['recipe-loop', 'Anello', 'Anello'], ['row-zero', 'Sale', 'Anello'], ['row-no-weight', 'Uova', 'Anello'], ['recipe-gone', 'Persa', 'Anello'],
      ['recipe-empty', 'Vuota', null], ['recipe-deep', 'D5', 'D4'], ['recipe-gone', 'P missing', null],
    ]);
  });

  it('changes are counted, and move no weight; a broken number is nothing, never NaN', () => {
    const plain = bookingNeeds([booking([SCACCIATA])], items, recipes);
    const changed = bookingNeeds([booking([{ ...SCACCIATA, note: 'senza cipolla' }]), booking([line({ productId: 'pS', name: 'x', qty: NaN, weightKg: 1 })], { total: NaN })], items, recipes);
    expect(changed.withChanges).toBe(1);
    expect(changed.preparations).toEqual(plain.preparations);
    expect(JSON.stringify(changed)).not.toContain('null,"kg"');
    expect(changed).toMatchObject({ pieces: 1, kg: 1.5, takings: 0 });
  });

  it('no bookings: empty everywhere', () => {
    expect(bookingNeeds([], items, recipes)).toEqual({
      bookings: 0, withChanges: 0, takings: 0, withoutTotal: 0, pieces: 0, packs: 0, kg: 0, products: [], preparations: [], ingredients: [], uncounted: [],
    });
  });
});
