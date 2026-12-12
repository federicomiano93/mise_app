import { describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cakeLineCosts } from '@mise/shared/cake-model';
import type { Cake } from '@mise/shared/cake-model';
import { effectiveTarget, normalizeProduct } from '@mise/shared/foodcost-model';
import { productFromRecipe } from '@mise/shared/from-recipes';
import type { Product } from '@mise/shared/foodcost-model';
import type { KeyValueStorage } from '../session/backend';
import type { FoodcostSource, ProductsMeta, RecipeLossPatch, StoredDoc } from './foodcostSource';
import { INGREDIENTS_KEY, PRODUCTS_KEY, RECIPES_KEY, createFoodcostStore, toProductDocument } from './foodcostStore';
import type { FoodcostDeps, FoodcostMessage } from './foodcostStore';

// The store against a fake source and a fake browser: every decision of the current app's
// js/foodcost/foodcost-store.js, one test each, plus the two Mise 2 differences (an empty cached
// answer is not believed over a local copy that had products; a refusal rolls back only its own save).

type Pending = { resolve: () => void; reject: (err: unknown) => void };

function fakeSource() {
  let products: { onChange: (list: StoredDoc[], meta: ProductsMeta) => void; onError: (err: unknown) => void } | null = null;
  let recipes: { onChange: (list: StoredDoc[], meta?: ProductsMeta) => void; onError: (err: unknown) => void } | null = null;
  let ingredients: { onChange: (list: StoredDoc[]) => void; onError: (err: unknown) => void } | null = null;
  let suppliers: { onChange: (list: StoredDoc[]) => void; onError: (err: unknown) => void } | null = null;
  let settings: ((data: Record<string, unknown> | null, meta: { fromServer: boolean }) => void) | null = null;
  let targets: { onChange: (targets: unknown, meta: { fromServer: boolean }) => void; onError: (err: unknown) => void } | null = null;
  const stopped: string[] = [];
  const writes: { kind: string; args: unknown[]; pending: Pending }[] = [];
  // The transactions that create a product from the recipe book, each waiting for the test to answer it.
  const creates: { id: string; data: Readonly<Record<string, unknown>>; resolve: (created: boolean) => void; reject: (err: unknown) => void }[] = [];
  let ids = 0;

  function write(kind: string, ...args: unknown[]): Promise<void> {
    return new Promise<void>((resolve, reject) => { writes.push({ kind, args, pending: { resolve, reject } }); });
  }

  const source: FoodcostSource = {
    newProductId: () => `new-${++ids}`,
    watchProducts: vi.fn((onChange, onError) => { products = { onChange, onError }; return () => stopped.push('products'); }),
    watchRecipes: vi.fn((onChange, onError) => { recipes = { onChange, onError }; return () => stopped.push('recipes'); }),
    watchIngredients: vi.fn((onChange, onError) => { ingredients = { onChange, onError }; return () => stopped.push('ingredients'); }),
    watchSuppliers: vi.fn((onChange, onError) => { suppliers = { onChange, onError }; return () => stopped.push('suppliers'); }),
    watchCategories: vi.fn(() => () => stopped.push('categories')),
    watchRecipeCategories: vi.fn(() => () => stopped.push('recipe-categories')),
    newCategoryId: () => `cat-${++ids}`,
    saveCategory: (id, data) => write('category', id, data),
    removeCategory: id => write('category-remove', id),
    watchSettings: vi.fn(onChange => { settings = onChange; return () => stopped.push('settings'); }),
    watchTargets: vi.fn((onChange, onError) => { targets = { onChange, onError }; return () => stopped.push('targets'); }),
    saveTargets: (next, updatedAt) => write('targets', next, updatedAt),
    renameCategoryTarget: () => Promise.resolve(),
    clearProductTarget: (id, cakeId) => write('clear-target', id, cakeId),
    saveProduct: (id, data, snapshot, companion) => write('product', id, data, snapshot, companion),
    createProductIfAbsent: (id, data) => new Promise<boolean>((resolve, reject) => { creates.push({ id, data, resolve, reject }); }),
    createRecipeWithCard: (recipeId, recipe, productId, product) => write('new-recipe', recipeId, recipe, productId, product),
    saveRecipeLoss: (id: string, patch: RecipeLossPatch) => write('loss', id, patch),
    removeProduct: (id, companion) => write('remove', id, companion),
    getProductHistory: vi.fn(async () => [{ id: 'h1', foodCostPct: 30 }]),
    saveLabourCostPerHour: (rate, updatedAt) => write('rate', rate, updatedAt),
    // The bookings price list is Bookings' settings screen's own (it moved there from Food cost): the store never touches it.
    watchPriceList: () => () => undefined,
    publishPriceList: () => Promise.resolve(),
  };
  return {
    source, writes, stopped, creates,
    products: (list: StoredDoc[], fromServer = true) => products!.onChange(list, { fromServer }),
    productsFail: () => products!.onError(new Error('permission-denied')),
    recipes: (list: StoredDoc[], fromServer?: boolean) => recipes!.onChange(list, fromServer === undefined ? undefined : { fromServer }),
    recipesFail: () => recipes!.onError(new Error('refused')),
    ingredients: (list: StoredDoc[]) => ingredients!.onChange(list),
    ingredientsFail: () => ingredients!.onError(new Error('permission-denied')),
    suppliers: (list: StoredDoc[]) => suppliers!.onChange(list),
    suppliersFail: () => suppliers!.onError(new Error('permission-denied')),
    targets: (value: unknown, fromServer = true) => targets!.onChange(value, { fromServer }),
    targetsFail: () => targets!.onError(new Error('permission-denied')),
    settings: (data: Record<string, unknown> | null, fromServer = true) => settings!(data, { fromServer }),
  };
}

function fakeStorage(seed: Record<string, unknown> = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)] as const));
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: key => { data.delete(key); },
  };
}

function setup({ canManage = true, storage = fakeStorage() }: { canManage?: boolean; storage?: KeyValueStorage | null } = {}) {
  const fake = fakeSource();
  const deps: FoodcostDeps = { storage, now: () => Date.UTC(2026, 9, 12, 9, 0), warn: vi.fn() };
  const store = createFoodcostStore(fake.source, { canManage }, deps);
  const messages: FoodcostMessage[] = [];
  store.onMessage(m => messages.push(m));
  return { fake, store, messages, storage };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function product(fields: Partial<Product> & { name: string }): Product {
  return normalizeProduct({ id: '', components: [], packaging: [], ...fields }) as Product;
}

describe('the Food cost store', () => {
  test('nothing is listened to until start(), and stop() ends every listener', () => {
    const { fake, store } = setup();
    expect(fake.source.watchProducts).not.toHaveBeenCalled();
    store.start();
    expect(fake.source.watchProducts).toHaveBeenCalledTimes(1);
    store.stop();
    expect(fake.stopped.sort()).toEqual(['categories', 'ingredients', 'products', 'recipe-categories', 'recipes', 'settings', 'suppliers', 'targets']);
  });

  // ── The categories' targets (12 Dec 2026) ──
  const follow = (store: ReturnType<typeof setup>['store'], id: string) => {
    const snap = store.getSnapshot();
    return effectiveTarget(snap.products.find(p => p.id === id)!, snap.tables);
  };

  test('⚠️ a card with no target of its own follows its category’s, for an employee too; the tables stay the same object until it changes', () => {
    const { fake, store } = setup({ canManage: false });
    store.start();
    fake.products([{ id: 'p1', name: 'Loaf' }, { id: 'p2', name: 'Own', foodCostTarget: 38 }, { id: 'cake-k1', name: 'Sacher' }]);
    expect(store.getSnapshot().tables.targetOf).toBeUndefined();
    // A «missing» from this phone's own copy is not an answer.
    fake.targets(null, false);
    expect(store.getSnapshot().targetsLoaded).toBe(false);
    fake.targets({ none: 30, cakes: 35, junk: 'x' });
    expect(store.getSnapshot().targets).toEqual({ none: 30, cakes: 35 });
    expect([follow(store, 'p1'), follow(store, 'p2'), follow(store, 'cake-k1')]).toEqual([30, 38, 35]);
    const { tables } = store.getSnapshot();
    fake.suppliers([]);
    expect(store.getSnapshot().tables).toBe(tables);
    fake.targets({ none: 25 });
    expect(follow(store, 'p1')).toBe(25);
  });

  test('the targets refused on reading: quiet, loaded, and every card on its own target', () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.targetsFail();
    expect(store.getSnapshot().targetsLoaded).toBe(true);
    expect(messages).toEqual([]);
  });

  test('⚠️ saving: the targets at once, the cards only when the server has taken them, one write each (a cake with its document)', async () => {
    const { fake, store } = setup();
    store.start();
    fake.products([{ id: 'p1', name: 'A', foodCostTarget: 38 }, { id: 'cake-k1', name: 'B', foodCostTarget: 20 }, { id: 'p3', name: 'C', foodCostTarget: 40 }]);
    store.saveTargets({ none: 30, cakes: 35 }, ['p1', 'cake-k1', 'p3', 'gone']);
    expect(store.getSnapshot().targets).toEqual({ none: 30, cakes: 35 });
    expect(fake.writes.map(w => w.kind)).toEqual(['targets']);
    expect(follow(store, 'p1')).toBe(38);
    // Changed on another phone while the write was in the air: left alone.
    fake.products([{ id: 'p1', name: 'A', foodCostTarget: 38 }, { id: 'cake-k1', name: 'B', foodCostTarget: 20 }, { id: 'p3', name: 'C', foodCostTarget: 41 }]);
    fake.writes[0]!.pending.resolve();
    await settle();
    expect(fake.writes.slice(1).map(w => [w.kind, ...w.args])).toEqual([['clear-target', 'p1', null], ['clear-target', 'cake-k1', 'k1']]);
    expect([follow(store, 'p1'), follow(store, 'cake-k1'), follow(store, 'p3')]).toEqual([30, 35, 41]);
    expect(store.getSnapshot().unsent).toBe(true);
  });

  test('⚠️ a save sends only its own edits and lays them over what is held NOW: a colleague\'s number that arrived meanwhile stays', () => {
    const { fake, store } = setup();
    store.start();
    fake.targets({ none: 30 });
    fake.targets({ none: 30, cakes: 35 });
    store.saveTargets({ 'c:pane': 25, none: null });
    expect(store.getSnapshot().targets).toEqual({ cakes: 35, 'c:pane': 25 });
    expect(fake.writes[0]!.args[0]).toEqual({ 'c:pane': 25, none: null });
  });

  test('⚠️ the targets refused on saving: the old ones are back and NO card loses its own', async () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.products([{ id: 'p1', name: 'A', foodCostTarget: 38 }]);
    fake.targets({ none: 25 });
    store.saveTargets({ none: 30 }, ['p1']);
    fake.writes[0]!.pending.reject(new Error('permission-denied'));
    await settle();
    expect(store.getSnapshot().targets).toEqual({ none: 25 });
    expect(fake.writes).toHaveLength(1);
    expect(follow(store, 'p1')).toBe(38);
    expect(messages).toEqual([{ kind: 'targets-not-saved' }]);
    expect(store.getSnapshot().unsent).toBe(false);
  });

  test('cards that could not be handed over are counted in ONE message, and go back to their own target', async () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.products([{ id: 'p1', name: 'A', foodCostTarget: 38 }, { id: 'p2', name: 'B', foodCostTarget: 39 }]);
    fake.productsFail();
    messages.length = 0;
    store.saveTargets({ none: 30 }, ['p1', 'p2']);
    fake.writes[0]!.pending.resolve();
    await settle();
    fake.writes[1]!.pending.reject(new Error('refused'));
    fake.writes[2]!.pending.reject(new Error('refused'));
    await settle();
    expect([follow(store, 'p1'), follow(store, 'p2')]).toEqual([38, 39]);
    expect(messages).toEqual([{ kind: 'cards-not-following', count: 2 }]);
  });

  // POST-SWITCH (step 4 of the Food cost plan): the suppliers, for the names under an ingredient. Memory only, quiet, never waited for.
  test('the suppliers: {} until they arrive, then by id; never written to the phone; a failure keeps them and says nothing', () => {
    const { fake, store, messages, storage } = setup();
    store.start();
    expect(store.getSnapshot().suppliers).toEqual({});
    const before = store.getSnapshot();
    fake.suppliers([{ id: 's1', name: 'Molino Rossi S.r.l.', shortName: 'Molino Rossi' }]);
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot().suppliers).toEqual({ s1: { id: 's1', name: 'Molino Rossi S.r.l.', shortName: 'Molino Rossi' } });
    // Names only: the cost tables are the SAME object, so nothing memoised on them recomputes.
    expect(store.getSnapshot().tables).toBe(before.tables);
    expect([...(storage as ReturnType<typeof fakeStorage>).data.keys()].some(key => key.includes('supplier'))).toBe(false);
    fake.suppliersFail();
    expect(store.getSnapshot().suppliers).toHaveProperty('s1');
    expect(messages).toEqual([]);
  });

  test('start → stop → start listens again, once (React development mode)', () => {
    const { fake, store } = setup();
    store.start();
    store.start();
    store.stop();
    store.start();
    expect(fake.source.watchProducts).toHaveBeenCalledTimes(2);
  });

  test('⚠️ the labour rate is asked for ONLY for whoever runs the place', () => {
    const employee = setup({ canManage: false });
    employee.store.start();
    expect(employee.fake.source.watchSettings).not.toHaveBeenCalled();
    expect(employee.store.getSnapshot().labourCostPerHour).toBeNull();
    // Nothing to wait for: Settings is not theirs.
    expect(employee.store.getSnapshot().settingsLoaded).toBe(true);

    const manager = setup({ canManage: true });
    manager.store.start();
    expect(manager.store.getSnapshot().settingsLoaded).toBe(false);
    manager.fake.settings({ labourCostPerHour: 14.5 });
    expect(manager.store.getSnapshot().labourCostPerHour).toBe(14.5);
    expect(manager.store.getSnapshot().settingsLoaded).toBe(true);
    expect(manager.store.getSnapshot().tables.labourCostPerHour).toBe(14.5);
  });

  test('⚠️ the labour rate is never written to the phone’s storage', () => {
    const { fake, store, storage } = setup();
    store.start();
    fake.settings({ labourCostPerHour: 14.5 });
    store.saveLabourRate(16);
    const everything = [...(storage as ReturnType<typeof fakeStorage>).data.values()].join(' ');
    expect(everything).not.toContain('14.5');
    expect(everything).not.toContain('16');
  });

  test('a rate that is not a positive number reads as none', () => {
    const { fake, store } = setup();
    store.start();
    fake.settings({ labourCostPerHour: 0 });
    expect(store.getSnapshot().labourCostPerHour).toBeNull();
    fake.settings(null);
    expect(store.getSnapshot().labourCostPerHour).toBeNull();
  });

  test('the products arrive normalised, and the raw list is the local copy (the current app’s key)', () => {
    const { fake, store, storage } = setup();
    store.start();
    expect(store.getSnapshot().productsLoaded).toBe(false);
    fake.products([{ id: 'p1', name: ' Loaf ', vatRate: 0 }]);
    const snap = store.getSnapshot();
    expect(snap.productsLoaded).toBe(true);
    expect(snap.productsFromServer).toBe(true);
    expect(snap.products[0]!.name).toBe('Loaf');
    // A stored zero VAT rate survives: zero-rated is a real answer.
    expect(snap.products[0]!.vatRate).toBe(0);
    expect(JSON.parse(storage!.getItem(PRODUCTS_KEY)!)).toEqual([{ id: 'p1', name: ' Loaf ', vatRate: 0 }]);
  });

  test('the local copy is painted before the network answers', () => {
    const storage = fakeStorage({
      [PRODUCTS_KEY]: [{ id: 'p1', name: 'Loaf' }],
      [RECIPES_KEY]: [{ id: 'r1', name: 'Dough' }],
      [INGREDIENTS_KEY]: [{ id: 'i1', name: 'Flour' }],
    });
    const { store } = setup({ storage });
    const snap = store.getSnapshot();
    expect(snap.productsLoaded).toBe(true);
    expect(snap.productsFromServer).toBe(false);
    expect(snap.products.map(p => p.id)).toEqual(['p1']);
    expect(Object.keys(snap.recipes)).toEqual(['r1']);
    expect(Object.keys(snap.ingredients)).toEqual(['i1']);
    expect(snap.recipesLoaded && snap.ingredientsLoaded).toBe(true);
  });

  test('a corrupt local copy, or no storage at all, reads as none and throws nothing', () => {
    const storage = fakeStorage();
    storage.data.set(PRODUCTS_KEY, '{not json');
    expect(setup({ storage }).store.getSnapshot().productsLoaded).toBe(false);
    const none = setup({ storage: null });
    none.store.start();
    none.fake.products([{ id: 'p1', name: 'Loaf' }]);
    expect(none.store.getSnapshot().products).toHaveLength(1);
  });

  test('⚠️ an EMPTY answer from the browser’s own database is not believed over a copy that had products', () => {
    const storage = fakeStorage({ [PRODUCTS_KEY]: [{ id: 'p1', name: 'Loaf' }] });
    const { fake, store } = setup({ storage });
    store.start();
    fake.products([], false);
    expect(store.getSnapshot().products.map(p => p.id)).toEqual(['p1']);
    // The server's word is the truth, empty or not.
    fake.products([], true);
    expect(store.getSnapshot().products).toEqual([]);
  });

  test('⚠️ …nor on a phone with no copy at all: the list keeps waiting', () => {
    const { fake, store } = setup();
    store.start();
    fake.products([], false);
    expect(store.getSnapshot().productsLoaded).toBe(false);
    fake.products([{ id: 'p1', name: 'Loaf' }], false);
    expect(store.getSnapshot().productsLoaded).toBe(true);
  });

  test('an empty cached answer stands when the copy itself said there were none', () => {
    const { fake, store } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [] }) });
    store.start();
    expect(store.getSnapshot().productsLoaded).toBe(true);
    fake.products([], false);
    expect(store.getSnapshot().products).toEqual([]);
  });

  test('a dead products stream ends the wait and says so', () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.productsFail();
    expect(store.getSnapshot().productsLoaded).toBe(true);
    expect(messages).toEqual([{ kind: 'products-stream-broken' }]);
  });

  test('the borrowed collections fail quietly: only the wait ends', () => {
    const { fake, store, messages } = setup();
    store.start();
    expect(store.getSnapshot().recipesFailed).toBe(false);
    fake.recipesFail();
    expect(store.getSnapshot().recipesLoaded).toBe(true);
    // …and says the server's word about a recipe will never come (a legacy product stops waiting for it).
    expect(store.getSnapshot().recipesFailed).toBe(true);
    expect(store.getSnapshot().recipesFromServer).toBe(false);
    expect(messages).toEqual([]);
  });

  test('a refused ingredients stream ends the wait and says it failed (a cake label must not be judged from what is held)', () => {
    const { fake, store, messages } = setup();
    store.start();
    expect(store.getSnapshot().ingredientsFailed).toBe(false);
    fake.ingredientsFail();
    expect(store.getSnapshot().ingredientsLoaded).toBe(true);
    expect(store.getSnapshot().ingredientsFailed).toBe(true);
    expect(messages).toEqual([]);
  });

  test('⚠️ the recipes are «from the server» only when the server said so', () => {
    const { fake, store } = setup();
    store.start();
    expect(store.getSnapshot().recipesFromServer).toBe(false);
    fake.recipes([{ id: 'r1', name: 'Loaf' }]);
    expect(store.getSnapshot().recipesFromServer).toBe(false);
    fake.recipes([{ id: 'r1', name: 'Loaf' }], false);
    expect(store.getSnapshot().recipesFromServer).toBe(false);
    fake.recipes([{ id: 'r1', name: 'Loaf' }], true);
    expect(store.getSnapshot().recipesFromServer).toBe(true);
  });

  test('the tables are the SAME object until one of their parts changes', () => {
    const { fake, store } = setup();
    store.start();
    const before = store.getSnapshot().tables;
    // Model 4: the cards by id are part of the tables (a semi-finished line looks its card up there), so a product moves them.
    fake.products([{ id: 'p1', name: 'Loaf' }]);
    expect(store.getSnapshot().tables).not.toBe(before);
    expect(Object.keys(store.getSnapshot().tables.products as object)).toEqual(['p1']);
    const withProducts = store.getSnapshot().tables;
    fake.recipes([{ id: 'r1', name: 'Dough' }]);
    expect(store.getSnapshot().tables).not.toBe(withProducts);
    expect(store.getSnapshot().tables.recipes).toBe(store.getSnapshot().recipes);
    expect(store.getSnapshot().recipes.r1!.name).toBe('Dough');
  });

  // Cakes' «+ New recipe» (22 Nov 2026).
  test('⚠️ a recipe made from Cakes is on screen at once with its semi card, and ONE batch is written', () => {
    const { fake, store } = setup();
    store.start();
    fake.products([]);
    fake.recipes([]);
    const cardId = store.createRecipeWithCard('r1', { name: 'Crema', ingredients: [] });
    expect(cardId).toBe('recipe-r1');
    const snap = store.getSnapshot();
    expect(snap.recipes['r1']).toMatchObject({ id: 'r1', name: 'Crema', ingredients: [] });
    expect(snap.products.find(card => card.id === 'recipe-r1')).toMatchObject({ name: 'Crema', kind: 'semi', components: [{ recipeId: 'r1', qtyKg: 1 }] });
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0]!.kind).toBe('new-recipe');
    const [recipeId, recipe, productId, card] = fake.writes[0]!.args as [string, Record<string, unknown>, string, Record<string, unknown>];
    expect([recipeId, productId]).toEqual(['r1', 'recipe-r1']);
    expect(recipe).toEqual({ name: 'Crema', ingredients: [] });
    expect(card).toMatchObject({ name: 'Crema', kind: 'semi', model: 4 });
    expect(card).not.toHaveProperty('id');
  });

  // ⚠️ THE CARD IS ONE KILO OF THE RECIPE, so it prices itself the day the recipe is filled in (nothing updates the card later).
  describe('the cost of a cake line made from a new recipe', () => {
    const cake = (): Cake => ({
      id: 'c1', name: 'Cake', diameterCm: 20, tiers: 1, discs: 2, slices: 8, packaging: [], assemblyMinutes: null, sellingPrice: null, vatRate: null,
      foodCostTarget: null, categoryId: null, discHeightCm: null, ref: null, model: 1,
      lines: [{ tier: 0, part: 'base', productId: 'recipe-r1', grams: 400 }],
    });

    test('an empty recipe reads «no price» (incomplete), never a figure', () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      fake.recipes([]);
      fake.ingredients([]);
      store.createRecipeWithCard('r1', { name: 'Crema', ingredients: [] });
      const [line] = cakeLineCosts(cake(), store.getSnapshot().tables);
      expect(line!.materials).toBeNull();
      expect(line!.reason).toBe('card-no-price');
    });

    test('once the recipe has priced ingredients the same line is costed, at the recipe’s price per kilo whatever it weighs', () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      fake.recipes([]);
      fake.ingredients([{ id: 'flour', name: 'Flour', active: true, unit: 'kg', priceUnit: 'kg', pricePerUnit: 2 }]);
      store.createRecipeWithCard('r1', { name: 'Crema', ingredients: [] });
      // The Recipes fill it in (here with 500 g of flour: 2.00 a kilo): the card is NOT touched, and 400 g of it cost 0.80.
      fake.recipes([{ id: 'r1', name: 'Crema', ingredients: [{ kind: 'ingredient', refId: 'flour', unit: 'g', grams: 500, label: 'Flour' }] }]);
      const [line] = cakeLineCosts(cake(), store.getSnapshot().tables);
      expect(line!.materials).toBe(0.8);
      expect(line!.reason).toBeNull();
      // ...and at another weight (a 3 kg batch of it) the price per kilo is the same.
      fake.recipes([{ id: 'r1', name: 'Crema', ingredients: [{ kind: 'ingredient', refId: 'flour', unit: 'g', grams: 3000, label: 'Flour' }] }]);
      expect(cakeLineCosts(cake(), store.getSnapshot().tables)[0]!.materials).toBe(0.8);
    });

    test('the card claims no weighing', () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      fake.recipes([]);
      store.createRecipeWithCard('r1', { name: 'Crema', ingredients: [] });
      const written = fake.writes[0]!.args[3] as Record<string, unknown>;
      expect(written).not.toHaveProperty('rawGrams');
      expect(written).not.toHaveProperty('cookedGrams');
    });
  });

  test('⚠️ a refused recipe-with-its-card takes BOTH off again and says so', async () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.products([]);
    fake.recipes([]);
    store.createRecipeWithCard('r1', { name: 'Crema', ingredients: [] });
    fake.writes[0]!.pending.reject(new Error('permission-denied'));
    await settle();
    const snap = store.getSnapshot();
    expect(snap.recipes['r1']).toBeUndefined();
    expect(snap.products.some(card => card.id === 'recipe-r1')).toBe(false);
    expect(messages).toEqual([{ kind: 'recipe-not-created', name: 'Crema', productId: 'recipe-r1' }]);
  });

  test('⚠️ a save is local-first: on screen at once under the id made on the phone, the SAME id written', () => {
    const { fake, store } = setup();
    store.start();
    fake.products([]);
    const id = store.saveProduct({ product: product({ name: 'Focaccia' }), snapshot: null, lossPatches: {} });
    expect(id).toBe('new-1');
    expect(store.getSnapshot().products.map(p => p.id)).toEqual(['new-1']);
    expect(store.getSnapshot().unsent).toBe(true);
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0]!.args[0]).toBe('new-1');
  });

  test('⚠️ the document carries exactly the whitelisted fields and the product model, never the id', () => {
    const doc = toProductDocument(product({ id: 'p1', name: 'Loaf', sellingPrice: 2.5, vatRate: 0 } as Product & { name: string }));
    expect(Object.keys(doc).sort()).toEqual([
      'categoryId', 'components', 'foodCostTarget', 'kind', 'labourMinutes', 'labourPeople', 'model', 'name', 'packSize', 'packUnit',
      'packaging', 'piecesPerBatch', 'sellingMode', 'sellingPrice', 'vatRate',
    ]);
    expect(doc.model).toBe(4);
    expect(doc.vatRate).toBe(0);
    expect(doc).not.toHaveProperty('id');
  });

  test('⚠️ rawGrams and cookedGrams are written only when they are numbers (the rules refuse a null); noWeightLoss never again', () => {
    const none = toProductDocument(product({ id: 'p1', name: 'Loaf' } as Product & { name: string }));
    expect(none).not.toHaveProperty('rawGrams');
    expect(none).not.toHaveProperty('cookedGrams');
    const both = toProductDocument(product({ id: 'p1', name: 'Loaf', rawGrams: 1000, cookedGrams: 880 } as Product & { name: string }));
    expect(both).toMatchObject({ rawGrams: 1000, cookedGrams: 880, model: 4 });
    const cookedOnly = toProductDocument(product({ id: 'p1', name: 'Loaf', cookedGrams: 880 } as Product & { name: string }));
    expect(cookedOnly).not.toHaveProperty('rawGrams');
    expect(cookedOnly.cookedGrams).toBe(880);
    // A product the current app saved with the flag on: the next save drops it from the document.
    const flagged = toProductDocument(product({ id: 'p1', name: 'Loaf', noWeightLoss: true } as Product & { name: string }));
    expect(flagged).not.toHaveProperty('noWeightLoss');
  });

  test('the margin point travels with the product', () => {
    const { fake, store } = setup();
    store.start();
    store.saveProduct({ product: product({ id: 'p1', name: 'Loaf' } as Product & { name: string }), snapshot: { recordedAt: 'x' }, lossPatches: {} });
    expect(fake.writes[0]!.args[2]).toEqual({ recordedAt: 'x' });
  });

  test('⚠️ a refused save of a NEW product removes it, and names it (no live stream to revert it)', async () => {
    const { fake, store, messages } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [] }) });
    store.start();
    store.saveProduct({ product: product({ name: 'Focaccia' }), snapshot: null, lossPatches: {} });
    fake.writes[0]!.pending.reject(new Error('permission-denied'));
    await settle();
    expect(store.getSnapshot().products).toEqual([]);
    expect(store.getSnapshot().unsent).toBe(false);
    expect(messages).toEqual([{ kind: 'product-not-saved', name: 'Focaccia' }]);
  });

  test('a refused save of an existing product puts the old one back (no live stream to revert it)', async () => {
    const { fake, store } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [{ id: 'p1', name: 'Loaf', sellingPrice: 2 }] }) });
    store.start();
    store.saveProduct({ product: product({ id: 'p1', name: 'Loaf', sellingPrice: 3 } as Product & { name: string }), snapshot: null, lossPatches: {} });
    expect(store.getSnapshot().products[0]!.sellingPrice).toBe(3);
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().products[0]!.sellingPrice).toBe(2);
  });

  test('⚠️ a refusal never rolls back over a LATER save of the same product', async () => {
    const { fake, store } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [{ id: 'p1', name: 'Loaf', sellingPrice: 2 }] }) });
    store.start();
    store.saveProduct({ product: product({ id: 'p1', name: 'Loaf', sellingPrice: 3 } as Product & { name: string }), snapshot: null, lossPatches: {} });
    store.saveProduct({ product: product({ id: 'p1', name: 'Loaf', sellingPrice: 4 } as Product & { name: string }), snapshot: null, lossPatches: {} });
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().products[0]!.sellingPrice).toBe(4);
  });

  test('⚠️ with the stream alive, a refusal is left to the stream: the store puts back nothing older', async () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.products([{ id: 'p1', name: 'Loaf', sellingPrice: 2 }]);
    store.saveProduct({ product: product({ id: 'p1', name: 'Loaf', sellingPrice: 3 } as Product & { name: string }), snapshot: null, lossPatches: {} });
    // Another phone saved 5 meanwhile; the SDK shows the server's version, without the refused write.
    fake.products([{ id: 'p1', name: 'Loaf', sellingPrice: 5 }]);
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().products[0]!.sellingPrice).toBe(5);
    expect(messages).toEqual([{ kind: 'product-not-saved', name: 'Loaf' }]);
  });

  test('a dead stream hands the rollback back to the store', async () => {
    const { fake, store } = setup();
    store.start();
    fake.products([]);
    fake.productsFail();
    store.saveProduct({ product: product({ name: 'Focaccia' }), snapshot: null, lossPatches: {} });
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().products).toEqual([]);
  });

  describe("firstSave: a new product's first save, in the air or refused", () => {
    const loaf = (fields: object = {}) => ({ product: product({ id: 'p1', name: 'Loaf', ...fields } as Product & { name: string }), snapshot: null, lossPatches: {} });

    test('is sending while the write is in the air and cleared when it succeeds', async () => {
      const { fake, store } = setup();
      store.start();
      expect(store.firstSave('p1')).toBeNull();
      store.saveProduct(loaf());
      expect(store.firstSave('p1')).toBe('sending');
      fake.writes[0]!.pending.resolve();
      await settle();
      expect(store.firstSave('p1')).toBeNull();
    });

    test('stays refused after a refused first save, with the product taken back', async () => {
      const { fake, store } = setup();
      store.start();
      store.saveProduct(loaf());
      fake.writes[0]!.pending.reject(new Error('refused'));
      await settle();
      expect(store.firstSave('p1')).toBe('refused');
    });

    test('a second save in the air keeps it sending when the first one lands; the second one clears it', async () => {
      const { fake, store } = setup();
      store.start();
      store.saveProduct(loaf());
      store.saveProduct(loaf({ sellingPrice: 3 }));
      fake.writes[0]!.pending.resolve();
      await settle();
      expect(store.firstSave('p1')).toBe('sending');
      fake.writes[1]!.pending.resolve();
      await settle();
      expect(store.firstSave('p1')).toBeNull();
    });

    test('a delete after the save clears it', async () => {
      const { fake, store } = setup();
      store.start();
      store.saveProduct(loaf());
      fake.writes[0]!.pending.reject(new Error('refused'));
      await settle();
      store.deleteProduct('p1');
      expect(store.firstSave('p1')).toBeNull();
    });

    test('⚠️ the refused save of an EXISTING product does not flag it (it rolls back; a later remote delete is a real one)', async () => {
      const { fake, store } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [{ id: 'p1', name: 'Loaf', sellingPrice: 2 }] }) });
      store.start();
      store.saveProduct(loaf({ sellingPrice: 3 }));
      expect(store.firstSave('p1')).toBeNull();
      fake.writes[0]!.pending.reject(new Error('refused'));
      await settle();
      expect(store.firstSave('p1')).toBeNull();
    });
  });

  test('⚠️ offline, a «missing» settings document from the phone’s own database is not an answer', () => {
    const { fake, store } = setup();
    store.start();
    fake.settings(null, false);
    expect(store.getSnapshot().settingsLoaded).toBe(false);
    // A cached copy that exists is an answer; so is the server saying there is none.
    fake.settings({ labourCostPerHour: 12 }, false);
    expect(store.getSnapshot().labourCostPerHour).toBe(12);
    fake.settings(null, true);
    expect(store.getSnapshot().labourCostPerHour).toBeNull();
    expect(store.getSnapshot().settingsLoaded).toBe(true);
  });

  test('a landed save leaves the product and clears the unsent mark', async () => {
    const { fake, store } = setup();
    store.start();
    store.saveProduct({ product: product({ name: 'Focaccia' }), snapshot: null, lossPatches: {} });
    fake.writes[0]!.pending.resolve();
    await settle();
    expect(store.getSnapshot().unsent).toBe(false);
    expect(store.getSnapshot().products).toHaveLength(1);
  });

  test('a weighing is written onto its recipe, apart from the product, and shows at once', () => {
    const { fake, store } = setup();
    store.start();
    fake.recipes([{ id: 'r1', name: 'Dough', lossPct: 0 }]);
    store.saveProduct({
      product: product({ id: 'p1', name: 'Loaf' } as Product & { name: string }), snapshot: null,
      lossPatches: { r1: { lossPct: 12, rawGrams: 1000, cookedGrams: 880 } },
    });
    expect(fake.writes.map(w => w.kind)).toEqual(['loss', 'product']);
    expect(fake.writes[0]!.args).toEqual(['r1', { lossPct: 12, rawGrams: 1000, cookedGrams: 880 }]);
    expect(store.getSnapshot().recipes.r1!.lossPct).toBe(12);
  });

  test('a weighing for a recipe that is not here is not written', () => {
    const { fake, store } = setup();
    store.start();
    store.saveProduct({
      product: product({ name: 'Loaf' }), snapshot: null,
      lossPatches: { gone: { lossPct: 12, rawGrams: 1000, cookedGrams: 880 } },
    });
    expect(fake.writes.map(w => w.kind)).toEqual(['product']);
  });

  test('⚠️ a refused weighing puts back only its own fields — and removes one the recipe never had', async () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.recipes([{ id: 'r1', name: 'Dough', lossPct: 5 }]);
    store.saveProduct({
      product: product({ name: 'Loaf' }), snapshot: null,
      lossPatches: { r1: { lossPct: 12, rawGrams: 1000, cookedGrams: 880 } },
    });
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().recipes.r1).toEqual({ id: 'r1', name: 'Dough', lossPct: 5 });
    expect(messages).toContainEqual({ kind: 'loss-not-saved', name: 'Dough' });
  });

  test('a refused weighing is NOT put back over somebody else’s newer weighing', async () => {
    const { fake, store } = setup();
    store.start();
    fake.recipes([{ id: 'r1', name: 'Dough', lossPct: 5 }]);
    store.saveProduct({
      product: product({ name: 'Loaf' }), snapshot: null,
      lossPatches: { r1: { lossPct: 12, rawGrams: 1000, cookedGrams: 880 } },
    });
    fake.recipes([{ id: 'r1', name: 'Dough', lossPct: 9, rawGrams: 500, cookedGrams: 455 }]);
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().recipes.r1!.lossPct).toBe(9);
  });

  test('a delete is local-first; a refused one puts the product back and says so (no live stream)', async () => {
    const { fake, store, messages } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [{ id: 'p1', name: 'Loaf' }] }) });
    store.start();
    store.deleteProduct('p1');
    expect(store.getSnapshot().products).toEqual([]);
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().products.map(p => p.id)).toEqual(['p1']);
    expect(messages).toEqual([{ kind: 'product-not-deleted' }]);
  });

  test('the labour rate is local-first; null clears it; a refusal puts the old one back', async () => {
    const { fake, store, messages } = setup();
    store.start();
    fake.settings({ labourCostPerHour: 14 });
    store.saveLabourRate(16);
    expect(store.getSnapshot().labourCostPerHour).toBe(16);
    expect(fake.writes[0]!.args).toEqual([16, '2026-10-12T09:00:00.000Z']);
    fake.writes[0]!.pending.reject(new Error('refused'));
    await settle();
    expect(store.getSnapshot().labourCostPerHour).toBe(14);
    expect(messages).toEqual([{ kind: 'rate-not-saved' }]);

    store.saveLabourRate(null);
    expect(fake.writes[1]!.args[0]).toBeNull();
    expect(store.getSnapshot().labourCostPerHour).toBeNull();
  });

  test('the margin history is read through the source, on demand', async () => {
    const { fake, store } = setup();
    expect(await store.getProductHistory('p1')).toEqual([{ id: 'h1', foodCostPct: 30 }]);
    expect(fake.source.getProductHistory).toHaveBeenCalledWith('p1');
  });

  test('a subscriber is told of every change, and the snapshot is the same object in between', () => {
    const { fake, store } = setup();
    store.start();
    const seen = vi.fn();
    const unsubscribe = store.subscribe(seen);
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    fake.ingredients([{ id: 'i1', name: 'Flour' }]);
    expect(seen).toHaveBeenCalledTimes(1);
    unsubscribe();
    fake.ingredients([]);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  describe('products made from the recipe book (item 29)', () => {
    const recipe = (id: string, name: string, extra: Record<string, unknown> = {}): StoredDoc =>
      ({ id, name, ingredients: [{ label: 'Flour', grams: 1000, unit: 'g' }], ...extra });
    // Answers every create waiting, in order: true = created, false = the server already had it, an Error = refused / offline.
    const answer = (fake: ReturnType<typeof setup>['fake'], ...answers: (boolean | Error)[]) => {
      answers.forEach((a, i) => (a instanceof Error ? fake.creates[i]!.reject(a) : fake.creates[i]!.resolve(a)));
    };

    test('⚠️⚠️ each product is created through the SERVER-checked create, never saveProduct, with the document saveProduct would write', async () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      const done = store.createProductsFromRecipes([recipe('r1', ' Brioche ', { lossPct: 10 })]);
      await settle();
      expect(fake.writes.filter(w => w.kind === 'product')).toHaveLength(0);
      expect(fake.creates).toHaveLength(1);
      expect(fake.creates[0]!.id).toBe('recipe-r1');
      expect(fake.creates[0]!.data).toEqual(toProductDocument(product({ id: 'recipe-r1', name: 'Brioche', components: [{ recipeId: 'r1', qtyKg: 1 }], cookedGrams: 900 })));
      expect(fake.creates[0]!.data).toMatchObject({ name: 'Brioche', model: 4, sellingMode: null, sellingPrice: null, vatRate: null, packaging: [] });
      answer(fake, true);
      expect(await done).toEqual({ made: 1, skipped: 0, failed: 0 });
    });

    test('⚠️ the fields written are all in the rules whitelist of products (firestore.rules, allow create, update)', () => {
      const rules = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'firestore.rules'), 'utf8').replace(/\r\n/g, '\n');
      const block = rules.slice(rules.indexOf('match /products/{id}'));
      const list = block.slice(block.indexOf('hasOnly(['), block.indexOf('])'));
      const made = productFromRecipe(recipe('r1', 'Pane')) as unknown as Product;
      for (const key of Object.keys(toProductDocument(made))) expect(list, key).toContain("'" + key + "'");
    });

    test('a product this phone already has is not asked about; one the server already has is skipped; the rest are made', async () => {
      const { fake, store } = setup();
      store.start();
      fake.products([{ id: 'recipe-r1', name: 'Brioche', components: [], packaging: [], model: 2 }]);
      const done = store.createProductsFromRecipes([recipe('r1', 'Brioche'), recipe('r2', 'Focaccia'), recipe('r3', 'Pizza')]);
      await settle();
      expect(fake.creates.map(c => c.id)).toEqual(['recipe-r2', 'recipe-r3']);
      answer(fake, false, true);
      expect(await done).toEqual({ made: 1, skipped: 2, failed: 0 });
    });

    test('⚠️ offline or refused: counted as failed, said in the log, NOTHING queued — and the others are still made', async () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      const done = store.createProductsFromRecipes([recipe('r1', 'A'), recipe('r2', 'B'), recipe('r3', 'C')]);
      await settle();
      answer(fake, true, new Error('unavailable'), new Error('permission-denied'));
      expect(await done).toEqual({ made: 1, skipped: 0, failed: 2 });
      expect(fake.writes).toHaveLength(0);
    });

    test('⚠️ a recipe given twice, a recipe with no name or an id Firestore refuses make one product, or none', async () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      const done = store.createProductsFromRecipes([recipe('r1', 'Brioche'), recipe('r1', 'Brioche'), recipe('r2', '  '), recipe('a/b', 'Slash'), null, 'x']);
      await settle();
      expect(fake.creates.map(c => c.id)).toEqual(['recipe-r1']);
      answer(fake, true);
      expect(await done).toEqual({ made: 1, skipped: 0, failed: 0 });
      expect(await store.createProductsFromRecipes([])).toEqual({ made: 0, skipped: 0, failed: 0 });
      expect(await store.createProductsFromRecipes(undefined as unknown as unknown[])).toEqual({ made: 0, skipped: 0, failed: 0 });
    });

    test('no local copy is touched (the live list brings the products in) and the section counts it as unsent while it runs', async () => {
      const { fake, store } = setup();
      store.start();
      fake.products([]);
      const seen: boolean[] = [];
      store.subscribe(() => seen.push(store.getSnapshot().unsent));
      const done = store.createProductsFromRecipes([recipe('r1', 'Brioche')]);
      await settle();
      expect(store.getSnapshot().unsent).toBe(true);
      answer(fake, true);
      await done;
      expect(store.getSnapshot().unsent).toBe(false);
      expect(store.getSnapshot().products).toEqual([]);
    });
  });

  // Step A (28 Nov 2026): a card made from a recipe is SHOWN under its recipe's name; nothing is written for it.
  describe('a recipe card follows its recipe’s name', () => {
    const docs = (name: string): StoredDoc[] => [{ id: 'recipe-r1', name: 'Old', components: [{ recipeId: 'r1', qtyKg: 1 }] }, { id: 'hand', name: 'Hand made' }];

    test('the snapshot shows the recipe’s name, the tables too, and the raw list is what is cached', () => {
      const { fake, store, storage } = setup();
      store.start();
      fake.recipes([{ id: 'r1', name: 'Focaccia' }]);
      fake.products(docs('x'));
      const snapshot = store.getSnapshot();
      expect(snapshot.products.find(p => p.id === 'recipe-r1')?.name).toBe('Focaccia');
      expect((snapshot.tables.products as Record<string, Product> | undefined)?.['recipe-r1']?.name).toBe('Focaccia');
      const cached = JSON.parse((storage as ReturnType<typeof fakeStorage>).data.get(PRODUCTS_KEY) ?? '[]') as Product[];
      expect(cached.find(p => p.id === 'recipe-r1')?.name).toBe('Old');
    });

    test('a recipe renamed changes the name at once, and an unrelated recipe change keeps the same list and card objects', () => {
      const { fake, store } = setup();
      store.start();
      fake.recipes([{ id: 'r1', name: 'Focaccia' }, { id: 'r2', name: 'Pane' }]);
      fake.products(docs('x'));
      const before = store.getSnapshot();
      fake.recipes([{ id: 'r1', name: 'Focaccia' }, { id: 'r2', name: 'Pane casareccio' }]);
      const same = store.getSnapshot();
      expect(same.products).toBe(before.products);
      fake.recipes([{ id: 'r1', name: 'Focaccia barese' }, { id: 'r2', name: 'Pane' }]);
      const after = store.getSnapshot();
      expect(after.products.find(p => p.id === 'recipe-r1')?.name).toBe('Focaccia barese');
      expect(after.products.find(p => p.id === 'hand')).toBe(before.products.find(p => p.id === 'hand'));
    });

    test('a recipe not held leaves the stored name', () => {
      const { fake, store } = setup();
      store.start();
      fake.products(docs('x'));
      expect(store.getSnapshot().products.find(p => p.id === 'recipe-r1')?.name).toBe('Old');
    });
  });

  // Step A: ONE card at a fixed id, made on the server's word (never a set from a copy that may be old).
  describe('createProductIfAbsent: a card at a fixed id', () => {
    test('is false, asking nobody, when this phone already holds a card at the id', async () => {
      const { fake, store } = setup();
      store.start();
      fake.products([{ id: 'recipe-r1', name: 'Held', components: [] }]);
      expect(await store.createProductIfAbsent(product({ id: 'recipe-r1', name: 'X' }))).toBe(false);
      expect(fake.creates).toHaveLength(0);
    });

    test('asks the server; its «created» and «already there» come back as they are, while the app is held busy', async () => {
      const { fake, store } = setup();
      store.start();
      const made = store.createProductIfAbsent(product({ id: 'recipe-r1', name: 'X' }));
      expect(store.getSnapshot().unsent).toBe(true);
      fake.creates[0]!.resolve(true);
      expect(await made).toBe(true);
      expect(store.getSnapshot().unsent).toBe(false);
      const taken = store.createProductIfAbsent(product({ id: 'recipe-r2', name: 'Y' }));
      fake.creates[1]!.resolve(false);
      expect(await taken).toBe(false);
    });

    test('rejects offline or refused, writing nothing and leaving no card behind', async () => {
      const { fake, store } = setup();
      store.start();
      const failed = store.createProductIfAbsent(product({ id: 'recipe-r1', name: 'X' }));
      fake.creates[0]!.reject(new Error('offline'));
      await expect(failed).rejects.toThrow('offline');
      expect(store.getSnapshot().products).toEqual([]);
      expect(store.getSnapshot().unsent).toBe(false);
      expect(fake.writes).toHaveLength(0);
    });
  });

  // Cakes (20 Nov 2026): a cake travels in the batch of its `cake-<id>` product, so every promise of a product save covers it.
  describe('a cake as the product’s companion', () => {
    const companion = { kind: 'cake' as const, id: 'c1', data: { name: 'Sacher', model: 1 } };

    test('the companion goes from the store to the source with the product, local-first like it', () => {
      const { fake, store } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [] }) });
      store.start();
      const id = store.saveProduct({ product: product({ id: 'cake-c1', name: 'Sacher' } as Product & { name: string }), snapshot: { recordedAt: 'x' }, lossPatches: {}, companion });
      expect(id).toBe('cake-c1');
      expect(store.getSnapshot().products.map(p => p.id)).toEqual(['cake-c1']);
      expect(store.getSnapshot().unsent).toBe(true);
      expect(fake.writes[0]!.args[3]).toBe(companion);
    });

    test('a save with no companion passes none', () => {
      const { fake, store } = setup();
      store.start();
      store.saveProduct({ product: product({ id: 'p1', name: 'Loaf' } as Product & { name: string }), snapshot: null, lossPatches: {} });
      expect(fake.writes[0]!.args[3]).toBeUndefined();
    });

    test('⚠️ a refusal rolls the new cake card back, marks its first save refused and names the cake', async () => {
      const { fake, store, messages } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [] }) });
      store.start();
      store.saveProduct({ product: product({ id: 'cake-c1', name: 'Sacher' } as Product & { name: string }), snapshot: null, lossPatches: {}, companion });
      expect(store.firstSave('cake-c1')).toBe('sending');
      fake.writes[0]!.pending.reject(new Error('permission-denied'));
      await settle();
      expect(store.getSnapshot().products).toEqual([]);
      expect(store.firstSave('cake-c1')).toBe('refused');
      expect(store.getSnapshot().unsent).toBe(false);
      expect(messages).toEqual([{ kind: 'product-not-saved', name: 'Sacher' }]);
    });

    test('the delete carries the companion; a refusal brings the card back', async () => {
      const { fake, store, messages } = setup({ storage: fakeStorage({ [PRODUCTS_KEY]: [{ id: 'cake-c1', name: 'Sacher' }] }) });
      store.start();
      store.deleteProduct('cake-c1', { kind: 'cake', id: 'c1' });
      expect(store.getSnapshot().products).toEqual([]);
      expect(fake.writes[0]!.args).toEqual(['cake-c1', { kind: 'cake', id: 'c1' }]);
      fake.writes[0]!.pending.reject(new Error('refused'));
      await settle();
      expect(store.getSnapshot().products.map(p => p.id)).toEqual(['cake-c1']);
      expect(messages).toEqual([{ kind: 'product-not-deleted' }]);
    });
  });
});
