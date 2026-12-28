import { describe, expect, test, vi } from 'vitest';
import type { FirestoreKit } from '../session/firebaseBackend';
import { HISTORY_LIMIT, createFirestoreFoodcostSource, makeDocumentId } from './foodcostSource';
import type { StoredDoc } from './foodcostSource';

// The ONLY code in Mise 2 that writes Food cost to the real database, against a recording fake of
// the Firestore SDK. firestore.rules accept exactly these shapes; every other spec runs on an
// in-memory source, so a slip here — a merged product that keeps a removed line, a margin point
// written apart from its product, a whole recipe written from a stale copy, a missing venue stamp —
// would otherwise first show as a product that never reached the office.

type Ref = { kind: string; path: string; parts?: unknown[] };

function fakeKit() {
  const listeners: { target: Ref; options: unknown; next: (snap: unknown) => void; error: (err: unknown) => void; stopped: boolean }[] = [];
  const batches: { sets: [Ref, Record<string, unknown>][]; updates: [Ref, Record<string, unknown>][]; deletes: Ref[]; committed: boolean }[] = [];
  let autoIds = 0;
  const fs = {
    collection: (_db: unknown, ...segments: string[]): Ref => ({ kind: 'collection', path: segments.join('/') }),
    doc: (first: unknown, ...segments: string[]): Ref => {
      // doc(collectionRef) mints an id, as the SDK does; doc(db, path, id) names one.
      if (first && typeof first === 'object' && (first as Ref).kind === 'collection' && !segments.length) {
        return { kind: 'doc', path: `${(first as Ref).path}/auto-${++autoIds}` };
      }
      return { kind: 'doc', path: segments.join('/') };
    },
    query: (ref: Ref, ...parts: unknown[]): Ref => ({ ...ref, kind: 'query', parts }),
    orderBy: (field: string, dir: string) => ({ orderBy: [field, dir] }),
    limit: (n: number) => ({ limit: n }),
    onSnapshot: vi.fn((target: Ref, ...rest: unknown[]) => {
      const options = typeof rest[0] === 'function' ? undefined : rest.shift();
      const [next, error] = rest as [(snap: unknown) => void, (err: unknown) => void];
      const entry = { target, options, next, error, stopped: false };
      listeners.push(entry);
      return () => { entry.stopped = true; };
    }),
    writeBatch: vi.fn(() => {
      const batch = { sets: [] as [Ref, Record<string, unknown>][], updates: [] as [Ref, Record<string, unknown>][], deletes: [] as Ref[], committed: false };
      batches.push(batch);
      return {
        set: (ref: Ref, data: Record<string, unknown>) => { batch.sets.push([ref, data]); },
        update: (ref: Ref, data: Record<string, unknown>) => { batch.updates.push([ref, data]); },
        delete: (ref: Ref) => { batch.deletes.push(ref); },
        commit: async () => { batch.committed = true; },
      };
    }),
    setDoc: vi.fn(async (_ref: Ref, _data: Record<string, unknown>, _options?: unknown) => {}),
    updateDoc: vi.fn(async (_ref: Ref, _data: Record<string, unknown>) => {}),
    deleteField: () => 'DELETED',
    deleteDoc: vi.fn(async (_ref: Ref) => {}),
    getDocs: vi.fn(async (_q: Ref) => ({ docs: [{ id: 's1', data: () => ({ foodCostPct: 31 }) }] })),
  };
  const kit = { fs, db: {} } as unknown as FirestoreKit;
  const live = (path: string) => listeners.filter(l => l.target.path === path && !l.stopped);
  return { kit, fs, listeners, batches, live };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function collectionSnap(docs: StoredDoc[], fromCache = false) {
  const snaps = docs.map(({ id, ...data }) => ({ id, data: () => data }));
  return { docs: snaps, metadata: { fromCache }, forEach: (fn: (s: { id: string; data: () => Record<string, unknown> }) => void) => snaps.forEach(fn) };
}

describe('the Food cost source, as firestore.rules expect it', () => {
  test('⚠️ a product is written WHOLE, stamped for the venue, with its margin point in the SAME batch', async () => {
    const { kit, fs, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'panificio-miano');
    await source.saveProduct('p1', { name: 'Loaf', model: 2 }, { recordedAt: '2026-10-12', foodCostPct: 30 });
    expect(fs.writeBatch).toHaveBeenCalledTimes(1);
    expect(fs.setDoc).not.toHaveBeenCalled();
    const [batch] = batches;
    expect(batch!.committed).toBe(true);
    expect(batch!.sets).toHaveLength(2);
    const [productRef, productData] = batch!.sets[0]!;
    expect(productRef.path).toBe('locations/panificio-miano/products/p1');
    expect(productData).toEqual({ name: 'Loaf', model: 2, bakery: 'panificio-miano' });
    const [pointRef, pointData] = batch!.sets[1]!;
    expect(pointRef.path).toMatch(/^locations\/panificio-miano\/products\/p1\/snapshots\/auto-\d+$/);
    expect(pointData).toEqual({ recordedAt: '2026-10-12', foodCostPct: 30, bakery: 'panificio-miano' });
  });

  test('no margin point, no second write', async () => {
    const { kit, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveProduct('p1', { name: 'Loaf' }, null);
    expect(batches[0]!.sets).toHaveLength(1);
  });

  // Cakes (20 Nov 2026): the cake travels in the batch of its product.
  test('⚠️ a cake companion is written in the SAME batch as its product and its margin point, stamped for the venue', async () => {
    const { kit, fs, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'panificio-miano');
    await source.saveProduct('cake-c1', { name: 'Sacher', model: 4 }, { recordedAt: '2026-11-20' }, { kind: 'cake', id: 'c1', data: { name: 'Sacher', model: 1 } });
    expect(fs.writeBatch).toHaveBeenCalledTimes(1);
    expect(fs.setDoc).not.toHaveBeenCalled();
    const [batch] = batches;
    expect(batch!.committed).toBe(true);
    expect(batch!.sets.map(([ref]) => ref.path.replace(/auto-\d+/, 'auto'))).toEqual([
      'locations/panificio-miano/products/cake-c1',
      'locations/panificio-miano/cakes/c1',
      'locations/panificio-miano/products/cake-c1/snapshots/auto',
    ]);
    expect(batch!.sets[1]![1]).toEqual({ name: 'Sacher', model: 1, bakery: 'panificio-miano' });
  });

  // Cakes' «+ New recipe» (22 Nov 2026).
  test('⚠️ a recipe and its card are created in ONE batch, both stamped for the venue, at their own paths', async () => {
    const { kit, fs, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'panificio-miano');
    await source.createRecipeWithCard('r1', { name: 'Crema', ingredients: [] }, 'recipe-r1', { name: 'Crema', model: 4, kind: 'semi' });
    expect(fs.writeBatch).toHaveBeenCalledTimes(1);
    expect(fs.setDoc).not.toHaveBeenCalled();
    expect(batches[0]!.committed).toBe(true);
    expect(batches[0]!.sets.map(([ref]) => ref.path)).toEqual(['locations/panificio-miano/recipes/r1', 'locations/panificio-miano/products/recipe-r1']);
    expect(batches[0]!.sets[0]![1]).toEqual({ name: 'Crema', ingredients: [], bakery: 'panificio-miano' });
    expect(batches[0]!.sets[1]![1]).toEqual({ name: 'Crema', model: 4, kind: 'semi', bakery: 'panificio-miano' });
  });

  test('⚠️ an id that could name another path writes nothing of the recipe-with-its-card batch', async () => {
    const { kit, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await expect(source.createRecipeWithCard('a/b', { name: 'x' }, 'recipe-a', { name: 'x' })).rejects.toThrow('Not a document id');
    await expect(source.createRecipeWithCard('r1', { name: 'x' }, '', { name: 'x' })).rejects.toThrow('Not a document id');
    expect(batches.every(batch => !batch.committed)).toBe(true);
  });

  test('without a companion the batch holds exactly what it held before', async () => {
    const { kit, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveProduct('p1', { name: 'Loaf' }, null);
    expect(batches[0]!.sets.map(([ref]) => ref.path)).toEqual(['locations/bakery/products/p1']);
  });

  test('⚠️ a product and its cake are deleted in ONE batch; a product alone by deleteDoc, as before', async () => {
    const { kit, fs, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.removeProduct('cake-c1', { kind: 'cake', id: 'c1' });
    expect(fs.deleteDoc).not.toHaveBeenCalled();
    expect(batches[0]!.committed).toBe(true);
    expect(batches[0]!.deletes.map(ref => ref.path)).toEqual(['locations/bakery/products/cake-c1', 'locations/bakery/cakes/c1']);
    await source.removeProduct('p1');
    expect(fs.deleteDoc.mock.calls[0]![0].path).toBe('locations/bakery/products/p1');
    expect(batches).toHaveLength(1);
  });

  test('⚠️ the cake’s id is checked like the product’s: nothing is written when it could name another path', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await expect(source.saveProduct('cake-x', { name: 'x' }, null, { kind: 'cake', id: 'a/b', data: {} })).rejects.toThrow();
    await expect(source.removeProduct('cake-x', { kind: 'cake', id: '..' })).rejects.toThrow();
    expect(fs.writeBatch).not.toHaveBeenCalled();
    expect(fs.deleteDoc).not.toHaveBeenCalled();
  });

  test('⚠️ a weighing writes THREE fields of a recipe with updateDoc, stamped — never the whole recipe', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveRecipeLoss('r1', { lossPct: 12, rawGrams: 1000, cookedGrams: 880, name: 'sneaked' } as never);
    expect(fs.setDoc).not.toHaveBeenCalled();
    const [ref, data] = fs.updateDoc.mock.calls[0]!;
    expect(ref.path).toBe('locations/bakery/recipes/r1');
    expect(data).toEqual({ lossPct: 12, rawGrams: 1000, cookedGrams: 880, bakery: 'bakery' });
    // ⚠️ EXACTLY THESE FOUR KEYS: the owner of the sales side may write the three numbers and `bakery`
    // (weighsRecipeLoss in firestore.rules), and a fifth key would be a refused save for them.
    expect(Object.keys(data).sort()).toEqual(['bakery', 'cookedGrams', 'lossPct', 'rawGrams']);
  });

  test('⚠️ a kept wrong pair sends the two numbers and NO lossPct — never undefined, which updateDoc throws on', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveRecipeLoss('r1', { rawGrams: 1000, cookedGrams: 1100 });
    const [, data] = fs.updateDoc.mock.calls[0]!;
    expect(data).toEqual({ rawGrams: 1000, cookedGrams: 1100, bakery: 'bakery' });
    expect('lossPct' in data).toBe(false);
  });

  test('a product is deleted by its own path', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.removeProduct('p1');
    expect(fs.deleteDoc.mock.calls[0]![0].path).toBe('locations/bakery/products/p1');
  });

  test('⚠️ an id that could name another path never reaches Firestore', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await expect(source.saveProduct('a/b', { name: 'x' }, null)).rejects.toThrow();
    await expect(source.removeProduct('')).rejects.toThrow();
    await expect(source.saveRecipeLoss('..', { lossPct: 1, rawGrams: 1, cookedGrams: 1 })).rejects.toThrow();
    expect(fs.writeBatch).not.toHaveBeenCalled();
    expect(fs.deleteDoc).not.toHaveBeenCalled();
    expect(fs.updateDoc).not.toHaveBeenCalled();
  });

  test('the venue id is checked before anything is built from it', () => {
    const { kit } = fakeKit();
    expect(() => createFirestoreFoodcostSource(() => Promise.resolve(kit), '../other')).toThrow();
  });

  test('⚠️ the margin history is ordered by the recordedAt FIELD, newest first, at most 30', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    expect(await source.getProductHistory('p1')).toEqual([{ id: 's1', foodCostPct: 31 }]);
    const q = fs.getDocs.mock.calls[0]![0];
    expect(q.path).toBe('locations/bakery/products/p1/snapshots');
    expect(q.parts).toEqual([{ orderBy: ['recordedAt', 'desc'] }, { limit: HISTORY_LIMIT }]);
    expect(HISTORY_LIMIT).toBe(30);
  });

  test('the labour rate is a MERGE with its stamp; null clears it', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveLabourCostPerHour(null, '2026-10-12T09:00:00.000Z');
    const [ref, data, options] = fs.setDoc.mock.calls[0]!;
    expect(ref.path).toBe('locations/bakery/foodcost-settings/main');
    expect(options).toEqual({ merge: true });
    expect(data).toEqual({ labourCostPerHour: null, updatedAt: '2026-10-12T09:00:00.000Z', bakery: 'bakery' });
  });

  test('⚠️ the products are watched WITH metadata changes, and say whether the server answered', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: [StoredDoc[], boolean][] = [];
    source.watchProducts((list, meta) => seen.push([list, meta.fromServer]), () => {});
    await settle();
    const [listener] = live('locations/bakery/products');
    expect(listener!.options).toEqual({ includeMetadataChanges: true });
    listener!.next(collectionSnap([{ id: 'p1', name: 'Loaf' }], true));
    listener!.next(collectionSnap([{ id: 'p1', name: 'Loaf' }], false));
    expect(seen).toEqual([[[{ id: 'p1', name: 'Loaf' }], false], [[{ id: 'p1', name: 'Loaf' }], true]]);
  });

  test('⚠️ the recipes are watched WITH metadata changes too, and say whether the server answered', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: [StoredDoc[], boolean | undefined][] = [];
    source.watchRecipes((list, meta) => seen.push([list, meta?.fromServer]), () => {});
    await settle();
    const [listener] = live('locations/bakery/recipes');
    expect(listener!.options).toEqual({ includeMetadataChanges: true });
    listener!.next(collectionSnap([{ id: 'r1', name: 'Loaf' }], true));
    listener!.next(collectionSnap([{ id: 'r1', name: 'Loaf' }], false));
    expect(seen).toEqual([[[{ id: 'r1', name: 'Loaf' }], false], [[{ id: 'r1', name: 'Loaf' }], true]]);
  });

  test('⚠️ the ingredients are emitted only once they have arrived, with their prices laid on', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: StoredDoc[][] = [];
    source.watchIngredients(list => seen.push(list), () => {});
    await settle();
    const prices = live('locations/bakery/ingredient-prices')[0]!;
    prices.next(collectionSnap([{ id: 'i1', priceUnit: 'kg', pricePerUnit: 2 }]));
    expect(seen).toEqual([]);
    live('locations/bakery/ingredients')[0]!.next(collectionSnap([{ id: 'i1', name: 'Flour', pricePerUnit: 99 }]));
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]).toMatchObject({ id: 'i1', name: 'Flour', priceUnit: 'kg', pricePerUnit: 2 });
  });

  // Item 23 (found by the emulator drive): ingredients emitted before their prices made «loaded» tables with no price at all.
  test('⚠️ and only once the prices have answered too: ingredients first are held until then', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: StoredDoc[][] = [];
    source.watchIngredients(list => seen.push(list), () => {});
    await settle();
    live('locations/bakery/ingredients')[0]!.next(collectionSnap([{ id: 'i1', name: 'Flour' }]));
    expect(seen).toEqual([]);
    live('locations/bakery/ingredient-prices')[0]!.next(collectionSnap([{ id: 'i1', priceUnit: 'kg', pricePerUnit: 2 }]));
    expect(seen).toHaveLength(1);
    expect(seen[0]![0]).toMatchObject({ id: 'i1', name: 'Flour', priceUnit: 'kg', pricePerUnit: 2 });
    // After that, either half answering again is passed on at once.
    live('locations/bakery/ingredients')[0]!.next(collectionSnap([{ id: 'i1', name: 'Flour 00' }]));
    expect(seen).toHaveLength(2);
  });

  test('⚠️ and they say whether the server answered, once it does with nothing changed too', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: boolean[] = [];
    source.watchIngredients((_list, meta) => seen.push(meta.fromServer), () => {});
    await settle();
    live('locations/bakery/ingredient-prices')[0]!.next(collectionSnap([]));
    const listener = live('locations/bakery/ingredients')[0]!;
    expect(listener.options).toEqual({ includeMetadataChanges: true });
    listener.next(collectionSnap([{ id: 'i1', name: 'Flour' }], true));
    listener.next(collectionSnap([{ id: 'i1', name: 'Flour' }], false));
    expect(seen).toEqual([false, true]);
  });

  test('a refused price read leaves the ingredients unpriced, quietly', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: StoredDoc[][] = [];
    const onError = vi.fn();
    source.watchIngredients(list => seen.push(list), onError);
    await settle();
    live('locations/bakery/ingredients')[0]!.next(collectionSnap([{ id: 'i1', name: 'Flour' }]));
    live('locations/bakery/ingredient-prices')[0]!.error(new Error('permission-denied'));
    expect(onError).not.toHaveBeenCalled();
    expect(seen.at(-1)![0]!.pricePerUnit ?? null).toBeNull();
  });

  test('the settings: their fields, null when missing, and null when refused', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: unknown[] = [];
    source.watchSettings((data, meta) => seen.push([data, meta.fromServer]));
    await settle();
    const [listener] = live('locations/bakery/foodcost-settings/main');
    expect(listener!.options).toEqual({ includeMetadataChanges: true });
    listener!.next({ exists: () => true, data: () => ({ labourCostPerHour: 14 }), metadata: { fromCache: false } });
    listener!.next({ exists: () => false, data: () => undefined, metadata: { fromCache: true } });
    listener!.error(new Error('permission-denied'));
    expect(seen).toEqual([[{ labourCostPerHour: 14 }, true], [null, false], [null, true]]);
  });

  // The categories' targets (12 Dec 2026): `foodcost-targets/main` = { bakery, targets, updatedAt } and nothing else.
  test('⚠️ only the CHANGED targets are written, merged (a colleague\'s other numbers stay), stamped; one taken off is deleted; nothing changed writes nothing', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveTargets({}, '2026-12-12');
    expect(fs.setDoc).not.toHaveBeenCalled();
    await source.saveTargets({ 'c:pane': 25, 'c:dolci': null }, '2026-12-12');
    expect(fs.setDoc).toHaveBeenCalledTimes(1);
    const [ref, data, options] = fs.setDoc.mock.calls[0]!;
    expect(ref.path).toBe('locations/bakery/foodcost-targets/main');
    expect(data).toEqual({ bakery: 'bakery', targets: { 'c:pane': 25, 'c:dolci': 'DELETED' }, updatedAt: '2026-12-12' });
    expect(options).toEqual({ merge: true });
  });

  test('the targets read live: the map as stored, null when missing, and a refusal told apart', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const seen: unknown[] = [];
    const onError = vi.fn();
    source.watchTargets((targets, meta) => seen.push([targets, meta.fromServer]), onError);
    await settle();
    const [listener] = live('locations/bakery/foodcost-targets/main');
    expect(listener!.options).toEqual({ includeMetadataChanges: true });
    listener!.next({ exists: () => false, data: () => undefined, metadata: { fromCache: true } });
    listener!.next({ exists: () => true, data: () => ({ targets: { none: 30 } }), metadata: { fromCache: false } });
    listener!.error(new Error('permission-denied'));
    expect(seen).toEqual([[null, false], [{ none: 30 }, true]]);
    expect(onError).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  test('⚠️ a card handed to its category: ONE field, by update; a cake and its card in one batch; an odd id writes nothing', async () => {
    const { kit, fs, batches } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.clearProductTarget('p1', null);
    expect(fs.updateDoc.mock.calls.map(([ref, data]) => [ref.path, data])).toEqual([['locations/bakery/products/p1', { bakery: 'bakery', foodCostTarget: null }]]);
    await source.clearProductTarget('cake-k1', 'k1');
    expect(batches[0]!.committed).toBe(true);
    expect(batches[0]!.sets).toEqual([]);
    expect(batches[0]!.updates.map(([ref, data]) => [ref.path, data])).toEqual([
      ['locations/bakery/products/cake-k1', { bakery: 'bakery', foodCostTarget: null }],
      ['locations/bakery/cakes/k1', { bakery: 'bakery', foodCostTarget: null }],
    ]);
    await expect(source.clearProductTarget('a/b', null)).rejects.toThrow();
    expect(fs.updateDoc).toHaveBeenCalledTimes(1);
  });

  test('a renamed word moves its target in a transaction; nothing is written when it has none', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const sets: [string, Record<string, unknown>][] = [];
    const stored = { exists: () => true, data: () => ({ targets: { 'c:pane': 25, none: 30 } }) };
    (fs as unknown as { runTransaction: unknown }).runTransaction = async (_db: unknown, run: (tx: unknown) => Promise<void>) =>
      run({ get: async () => stored, set: (ref: Ref, data: Record<string, unknown>) => { sets.push([ref.path, data]); } });
    await source.renameCategoryTarget('Dolci', 'Torte');
    expect(sets).toEqual([]);
    await source.renameCategoryTarget('Pane', 'Pani');
    expect(sets).toEqual([['locations/bakery/foodcost-targets/main',
      { bakery: 'bakery', targets: { none: 30, 'c:pani': 25 }, updatedAt: expect.any(String) }]]);
  });

  // POST-SWITCH (step 4 of the Food cost plan): the suppliers, read for their names. Quiet, like the ingredients, and stopped by
  // the function it returns.
  test('the suppliers: the venue’s collection, every document with its id; a refusal warns and tells onError; stop ends it', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const seen: StoredDoc[][] = [];
    const onError = vi.fn();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stop = source.watchSuppliers(list => seen.push(list), onError);
    await settle();
    const [listener] = live('locations/bakery/suppliers');
    listener!.next(collectionSnap([{ id: 's1', name: 'Molino Rossi S.r.l.', shortName: 'Molino Rossi' }]));
    expect(seen).toEqual([[{ id: 's1', name: 'Molino Rossi S.r.l.', shortName: 'Molino Rossi' }]]);
    listener!.error(new Error('permission-denied'));
    expect(onError).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('watchSuppliers failed:', expect.any(Error));
    warn.mockRestore();
    stop();
    expect(live('locations/bakery/suppliers')).toHaveLength(0);
  });

  test('a stop before Firestore has loaded means nothing is ever subscribed', async () => {
    const { kit, fs } = fakeKit();
    let release!: (k: FirestoreKit) => void;
    const loading = new Promise<FirestoreKit>(resolve => { release = resolve; });
    const source = createFirestoreFoodcostSource(() => loading, 'bakery');
    const stop = source.watchRecipes(() => {}, () => {});
    stop();
    release(kit);
    await settle();
    expect(fs.onSnapshot).not.toHaveBeenCalled();
  });

  test('a new id is 20 characters of Firestore’s own alphabet, and two are never the same', () => {
    const a = makeDocumentId();
    const b = makeDocumentId();
    expect(a).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(a).not.toBe(b);
    // Bytes of 248 and above are thrown away, so every character is equally likely.
    let calls = 0;
    const id = makeDocumentId(bytes => { calls += 1; bytes.fill(calls === 1 ? 250 : 61); });
    expect(id).toBe('9'.repeat(20));
  });
});

// A product made from the recipe book (item 29, current app f8d54f35): created by a transaction that reads the SERVER first.
function transactionKit(serverHas: string[]) {
  const base = fakeKit();
  const tx = {
    get: vi.fn(async (ref: Ref) => ({ exists: () => serverHas.includes(ref.path) })),
    set: vi.fn((_ref: Ref, _data: Record<string, unknown>) => {}),
  };
  const runTransaction = vi.fn(async (_db: unknown, body: (t: typeof tx) => Promise<unknown>) => body(tx));
  const fs = Object.assign(base.fs, { runTransaction });
  return { ...base, kit: { fs, db: {} } as unknown as FirestoreKit, fs, tx };
}

describe('creating a product from the recipe book, as firestore.rules expect it', () => {
  test('⚠️⚠️ the SERVER is asked first, and only an absent product is written — whole, stamped for the venue, in no batch and no margin point', async () => {
    const { kit, fs, tx, batches } = transactionKit([]);
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'panificio-miano');
    const data = { name: 'Brioche', components: [{ recipeId: 'r1', qtyKg: 1 }], packaging: [], sellingMode: null, model: 2 };
    await expect(source.createProductIfAbsent('recipe-r1', data)).resolves.toBe(true);
    expect(fs.runTransaction).toHaveBeenCalledTimes(1);
    expect(tx.get.mock.calls[0]![0].path).toBe('locations/panificio-miano/products/recipe-r1');
    const [ref, written] = tx.set.mock.calls[0]!;
    expect(ref.path).toBe('locations/panificio-miano/products/recipe-r1');
    expect(written).toEqual({ ...data, bakery: 'panificio-miano' });
    // Never a plain set, a batch or a snapshot: nothing is priced yet, and a set would not have asked the server.
    expect(fs.setDoc).not.toHaveBeenCalled();
    expect(fs.writeBatch).not.toHaveBeenCalled();
    expect(batches).toHaveLength(0);
  });

  test('⚠️ a product the server already has is left exactly as it is: false, and nothing written', async () => {
    const { kit, tx, fs } = transactionKit(['locations/bakery/products/recipe-r1']);
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await expect(source.createProductIfAbsent('recipe-r1', { name: 'Filled in elsewhere', model: 2 })).resolves.toBe(false);
    expect(tx.get).toHaveBeenCalledTimes(1);
    expect(tx.set).not.toHaveBeenCalled();
    expect(fs.setDoc).not.toHaveBeenCalled();
  });

  test('⚠️ offline or refused, the transaction rejects, so the store counts it as not created (nothing is queued)', async () => {
    const { kit, fs } = transactionKit([]);
    fs.runTransaction.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await expect(source.createProductIfAbsent('recipe-r1', { name: 'Brioche', model: 2 })).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('an id that could name another path never reaches Firestore', async () => {
    const { kit, fs } = transactionKit([]);
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    for (const id of ['', 'a/b', '..']) await expect(source.createProductIfAbsent(id, { name: 'x' }), id).rejects.toThrow('Not a document id');
    expect(fs.runTransaction).not.toHaveBeenCalled();
  });

  // Model 4 (20 Nov 2026): the categories of the list, `foodcost-categories/{id}` = { bakery, name, rank } and nothing else.
  test('⚠️ a category is written WHOLE with its name and rank, stamped for the venue, at its own path', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.saveCategory('c1', { name: 'Cakes', rank: 7 });
    const [ref, data, options] = fs.setDoc.mock.calls[0]!;
    expect(ref.path).toBe('locations/bakery/foodcost-categories/c1');
    expect(data).toEqual({ name: 'Cakes', rank: 7, bakery: 'bakery' });
    expect(options).toBeUndefined();
  });

  test('removing a category deletes its document only, and an id that could name another path never reaches Firestore', async () => {
    const { kit, fs } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    await source.removeCategory('c1');
    expect(fs.deleteDoc.mock.calls[0]![0].path).toBe('locations/bakery/foodcost-categories/c1');
    expect(fs.setDoc).not.toHaveBeenCalled();
    await expect(source.saveCategory('a/b', { name: 'x', rank: 1 })).rejects.toThrow();
    await expect(source.removeCategory('')).rejects.toThrow();
    expect(fs.deleteDoc).toHaveBeenCalledTimes(1);
  });

  test('the categories are watched live, with the server told from the phone’s own copy, and a refusal reaches the store', async () => {
    const { kit, live } = fakeKit();
    const source = createFirestoreFoodcostSource(() => Promise.resolve(kit), 'bakery');
    const lists: { names: unknown[]; fromServer: boolean }[] = [];
    const errors: unknown[] = [];
    const stop = source.watchCategories((list, meta) => lists.push({ names: list.map(doc => doc['name']), fromServer: meta.fromServer }), err => errors.push(err));
    await settle();
    const [listener] = live('locations/bakery/foodcost-categories');
    expect(listener!.options).toEqual({ includeMetadataChanges: true });
    listener!.next(collectionSnap([{ id: 'c1', name: 'Cakes', rank: 1 }], true));
    listener!.next(collectionSnap([{ id: 'c1', name: 'Cakes', rank: 1 }], false));
    expect(lists).toEqual([{ names: ['Cakes'], fromServer: false }, { names: ['Cakes'], fromServer: true }]);
    listener!.error(new Error('permission-denied'));
    expect(errors).toHaveLength(1);
    stop();
    expect(live('locations/bakery/foodcost-categories')).toEqual([]);
  });
});
