// foodcostSource.ts — Food cost's data in Firestore, and nothing else.
//
// A port of js/foodcost/firebase-foodcost.js, write for write, because firestore.rules (the
// `products`, `products/{id}/snapshots`, `foodcost-settings` and `recipes` blocks) accept exactly
// these shapes and nothing else. Behind an interface, so the store (foodcostStore.ts) is a spec with
// a fake source and never needs a database to be tested.
//
// Under the open venue:
//   • products/{id} — a finished product. Its own. Written WHOLE (and, for the ones made from the recipe book, created
//     by a transaction that reads the server first: `createProductIfAbsent`).
//   • products/{id}/snapshots/{auto} — its margin history, append-only, written in the SAME batch.
//   • foodcost-settings/main — what an hour of work costs. Read and written only by whoever runs the
//     place (the rules say so; the store never even listens for anybody else).
//   • foodcost-targets/main — the food cost target of each category (12 Dec 2026). Read by whoever is shown the cards, written only by
//     whoever runs the place.
//   • recipes — the catalogue's, READ to cost a product; and THREE fields of one written: the oven
//     loss weighed on a product's recipe line. Nothing else of a recipe is ever written from here.
//   • ingredients + ingredient-prices — Orders' (Suppliers'), READ for ingredient lines and packaging.
//   • suppliers — Orders' (Suppliers'), READ for their names only: the chooser and the lines of «Made of» say whom an
//     ingredient is bought from (POST-SWITCH, step 4 of the Food cost plan, 11 Nov 2026; the current app reads none).
//
// ⚠️ NO ROLE IS READ HERE, ON PURPOSE (the Stocktake's rule): the section gate and firestore.rules
// decide; who may see the labour rate is decided by the store from the session, and enforced by
// the rules whatever any screen does (P2).
//
// ⚠️ FIRESTORE COMES FROM THE SESSION'S BACKEND (`firestore()`), never from getFirestore(): its
// settings are fixed by its first use (src/firestore-access.spec.ts).

import { buildPath } from '@mise/shared/location-id';
import { PRICE_LIST_DOC } from '@mise/shared/price-list';
import { normalizeRecipeCategories } from '@mise/shared/recipe-shelf';
import { withPrices } from '@mise/shared/price-model';
import type { DocumentReference, Query } from 'firebase/firestore';
import type { FirestoreKit } from '../session/firebaseBackend';
import { readTargets, renamedTargets } from './targetsModel';
import type { TargetEdits } from './targetsModel';

// A document as the store reads it: its id beside its fields.
export type StoredDoc = { readonly id: string } & Record<string, unknown>;

// What a snapshot of the products says about where it came from: true when the SERVER sent it,
// false when it came from the browser's own database (possibly empty because this phone never
// synced it — the Pastries' trap, so the store must be able to tell).
export interface ProductsMeta {
  readonly fromServer: boolean;
}

// The fields a weighing writes onto a recipe. A KEPT WRONG PAIR (cooked heavier than raw) carries NO lossPct: only the two
// numbers a person typed travel (current app df7e6313).
export interface RecipeLossPatch {
  readonly lossPct?: number;
  readonly rawGrams: number;
  readonly cookedGrams: number;
}

// The cake that travels with its product (`cakes/{id}`, see cakes/ and shared/src/cake-model.ts). `data` is toCakeDocument's result.
export interface CakeCompanionSave {
  readonly kind: 'cake';
  readonly id: string;
  readonly data: Readonly<Record<string, unknown>>;
}
export interface CakeCompanionDelete {
  readonly kind: 'cake';
  readonly id: string;
}

export interface FoodcostSource {
  // A new product id, made on the phone with no write, so a new product can be on screen (and in
  // the local copy) before the network has heard of it — instantly, and offline.
  newProductId(): string;
  // The products, live. Returns the unsubscribe at once (Firestore may still be loading).
  watchProducts(
    onChange: (list: StoredDoc[], meta: ProductsMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // The catalogue's recipes, live. Fails quietly in the store (a venue may not use the catalogue).
  // `meta.fromServer` is the products' word: only the server can say a recipe does not exist (a recipe
  // address from Food cost's entry waits for it). Absent counts as «not from the server».
  watchRecipes(onChange: (list: StoredDoc[], meta?: ProductsMeta) => void, onError: (err: unknown) => void): () => void;
  // The ingredients with their prices laid on (withPrices), live. Nothing is emitted until the
  // ingredients themselves have arrived; a refused price read emits them unpriced.
  // `fromServer`: false while only this device's own copy of the ingredients has answered.
  watchIngredients(onChange: (list: StoredDoc[], meta: { fromServer: boolean }) => void, onError: (err: unknown) => void): () => void;
  // The suppliers, live, for their names only (POST-SWITCH, step 4). Fails quietly in the store: a line then simply shows
  // no supplier under its name.
  watchSuppliers(onChange: (list: StoredDoc[]) => void, onError: (err: unknown) => void): () => void;
  // foodcost-settings/main, live: its fields, or null when it does not exist OR cannot be read.
  // `meta.fromServer` tells «the server says there is none» from «this phone's own database has no
  // copy» (offline, a device that never read it): only the first is an answer. A refusal counts as
  // the server's word. ⚠️ Call it only for whoever runs the place.
  watchSettings(onChange: (data: Record<string, unknown> | null, meta: { readonly fromServer: boolean }) => void): () => void;
  // A product, WHOLE, and when given its margin point, in ONE batch. Resolves when the server has
  // both (offline: never); rejects when either is refused.
  // `companion` (Cakes, 20 Nov 2026): the cake behind a `cake-<id>` product, written WHOLE in the SAME batch, stamped for the venue and
  // its id checked like the product's — so a cake and its card are never saved apart. Nothing else ever rides along.
  saveProduct(
    id: string,
    data: Readonly<Record<string, unknown>>,
    snapshot: Readonly<Record<string, unknown>> | null,
    companion?: CakeCompanionSave,
  ): Promise<void>;
  // A product made from the recipe book (item 29, current app f8d54f35): written WHOLE at its id, but only if the SERVER says no
  // product is there. Resolves true when created and false when it already existed (nothing written); rejects when the server
  // cannot be reached (offline: it FAILS, it does not queue) or when the write is refused. No margin point: nothing is priced yet.
  createProductIfAbsent(id: string, data: Readonly<Record<string, unknown>>): Promise<boolean>;
  // Cakes' «+ New recipe» (22 Nov 2026): a recipe with only its name AND its semi-finished card, in ONE batch, both stamped for the
  // venue and both ids checked. Both are created or neither is; offline it queues like any local-first write and settles when the
  // server answers, and it rejects when either document is refused.
  createRecipeWithCard(
    recipeId: string,
    recipe: Readonly<Record<string, unknown>>,
    productId: string,
    product: Readonly<Record<string, unknown>>,
  ): Promise<void>;
  // The oven loss onto a recipe: three fields, never the whole recipe.
  saveRecipeLoss(id: string, patch: RecipeLossPatch): Promise<void>;
  // A product's document. With a cake companion the cake goes in the SAME batch: product and cake leave together or not at all
  // (its margin history is left, as for any product).
  removeProduct(id: string, companion?: CakeCompanionDelete): Promise<void>;
  // The categories the list groups cards by (Mise 2, model 4, 20 Nov 2026): `foodcost-categories/{id}` = { bakery, name, rank }. Live.
  // `meta.fromServer` is the products' word. Fails quietly in the store: a refusal reads as «no categories».
  watchCategories(onChange: (list: StoredDoc[], meta: ProductsMeta) => void, onError: (err: unknown) => void): () => void;
  // The Ricettario's category words (`config/labels.recipeCategories`, 28 Nov 2026), live: the ONE list Food cost groups its cards by.
  // READ ONLY here; the Ricettario writes it. Quiet in the store: a venue whose catalogue is off (or a role the rules refuse) gets
  // the error, and Food cost then falls back to the names of its own category documents.
  watchRecipeCategories(onChange: (words: string[], meta: { fromServer: boolean }) => void, onError: (err: unknown) => void): () => void;
  // A new category id, made on the phone with no write.
  newCategoryId(): string;
  // One category, WHOLE (create and rename are the same write; the venue stamp is added here).
  saveCategory(id: string, data: Readonly<{ name: string; rank: number }>): Promise<void>;
  // Removes the category's document ONLY: no card is rewritten, a card's stale id reads as «no category».
  removeCategory(id: string): Promise<void>;
  // A product's margin history, newest first, at most `max`. Read once, never watched.
  getProductHistory(productId: string, max?: number): Promise<StoredDoc[]>;
  // The hourly labour cost (null clears it), merged with its stamp.
  saveLabourCostPerHour(rate: number | null, updatedAt: string): Promise<void>;
  // foodcost-targets/main, live: its `targets` as stored, or null when the document does not exist. `meta.fromServer` is the settings'
  // word: a «missing» from this phone's own copy is not an answer.
  watchTargets(onChange: (targets: unknown, meta: { readonly fromServer: boolean }) => void, onError: (err: unknown) => void): () => void;
  // The targets that changed and no other (null takes one off).
  saveTargets(edits: TargetEdits, updatedAt: string): Promise<void>;
  // A word of the Ricettario was renamed: its target moves with it, on the SERVER's copy (a transaction: offline it fails, like the
  // rename itself). Nothing is written when that word has no target.
  renameCategoryTarget(oldWord: string, newWord: string): Promise<void>;
  // Hands ONE card back to its category: takes its own target off and touches no other field, so nothing typed on another phone is
  // overwritten. A cake keeps its target on its own document too: both go in one batch.
  clearProductTarget(id: string, cakeId: string | null): Promise<void>;
  // The bookings price list (bookings step 2, `price-list/bookings`), live: its fields, or null when it does not exist. `fromServer`
  // tells the server's word from this device's own copy (offline, a device that never read it): only the first may be copied into
  // the screen's ticks, or a phone with no copy would offer an empty list to publish over the real one.
  // Read only by Bookings' settings screen («Impostazioni», bookings settings 18 Nov 2026), for whoever runs Food cost.
  watchPriceList(
    onChange: (data: Record<string, unknown> | null, meta: { readonly fromServer: boolean }) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // Publishes the list WHOLE (names, selling prices and the settings' choices only: shared/src/price-list.ts), stamped by the
  // server. Called by Bookings' settings screen on Save (the list moved there from Food cost, 18 Nov 2026). Firestore applies it
  // to its offline copy at once; the promise settles when the server answers (offline: later), and the screen never awaits it.
  publishPriceList(items: ReadonlyArray<Record<string, unknown>>): Promise<void>;
}

const PRODUCTS = 'products';
const SNAPSHOTS = 'snapshots';
const RECIPES = 'recipes';
const INGREDIENTS = 'ingredients';
// What each ingredient COSTS. A separate collection, because Orders must read every ingredient to
// work at all (js/price-model.js says why).
const INGREDIENT_PRICES = 'ingredient-prices';
const SUPPLIERS = 'suppliers';
const CATEGORIES = 'foodcost-categories';
// The Ricettario's label profile, where its category words live (read only from here).
const CONFIG = 'config';
const LABELS_DOC = 'labels';
// A cake rides in the batch of its product (Cakes, 20 Nov 2026); the cakes section only READS this collection (cakes/cakesSource.ts).
const CAKES = 'cakes';
const SETTINGS = 'foodcost-settings';
const SETTINGS_DOC = 'main';
const TARGETS = 'foodcost-targets';
const TARGETS_DOC = 'main';
const PRICE_LIST = 'price-list';
// How many margin points the history reads: the current app's `max = 30`.
export const HISTORY_LIMIT = 30;

// Firestore's own document id alphabet and length (its autoId): 20 characters of 62 → about 119
// bits, so two phones never mint the same one. Made here rather than with doc(collection()).id
// because Firestore may not be loaded yet when somebody taps «+» on a cold start, and the id is
// needed at once.
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export function makeDocumentId(fill: (bytes: Uint8Array<ArrayBuffer>) => void = b => { crypto.getRandomValues(b); }): string {
  let id = '';
  // 248 is the largest multiple of 62 under 256: rejecting the bytes above it keeps every
  // character equally likely.
  while (id.length < 20) {
    const bytes = new Uint8Array(40);
    fill(bytes);
    for (const byte of bytes) {
      if (byte < 248 && id.length < 20) id += ID_ALPHABET[byte % 62];
    }
  }
  return id;
}

// ⚠️ A product id or a recipe id that could name a different path never reaches Firestore.
function checkId(id: unknown): string {
  if (typeof id !== 'string' || !id || id.includes('/') || id === '.' || id === '..') {
    throw new Error(`Not a document id: ${JSON.stringify(id)}`);
  }
  return id;
}

export function createFirestoreFoodcostSource(
  firestore: () => Promise<FirestoreKit>,
  locationId: string,
): FoodcostSource {
  // Throws on a venue id that could point a write anywhere else (@mise/shared/location-id).
  const productsPath = buildPath(locationId, PRODUCTS);
  const recipesPath = buildPath(locationId, RECIPES);
  const ingredientsPath = buildPath(locationId, INGREDIENTS);
  const pricesPath = buildPath(locationId, INGREDIENT_PRICES);
  const suppliersPath = buildPath(locationId, SUPPLIERS);
  const categoriesPath = buildPath(locationId, CATEGORIES);
  const configPath = buildPath(locationId, CONFIG);
  const cakesPath = buildPath(locationId, CAKES);
  const settingsPath = buildPath(locationId, SETTINGS);
  const targetsPath = buildPath(locationId, TARGETS);
  const priceListPath = buildPath(locationId, PRICE_LIST);

  // The venue stamp is applied HERE, never by a caller: the rules require `bakery` to name the
  // folder written to (stampedFor).
  const withBakery = (data: Readonly<Record<string, unknown>>) => ({ ...data, bakery: locationId });

  // A live listener whose Firestore may not be loaded yet. The returned stop works at any moment.
  // ⚠️ onSnapshot does NOT resubscribe after an error; onError lets the screen say so.
  function listen(subscribe: (kit: FirestoreKit) => () => void, onError: (err: unknown) => void): () => void {
    let stopped = false;
    let unsubscribe: (() => void) | null = null;
    firestore().then(kit => {
      if (stopped) return;
      unsubscribe = subscribe(kit);
    }).catch(err => {
      if (!stopped) onError(err);
    });
    return () => {
      stopped = true;
      unsubscribe?.();
      unsubscribe = null;
    };
  }

  const docsOf = (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }): StoredDoc[] =>
    snap.docs.map(d => ({ ...d.data(), id: d.id }));

  return {
    newProductId: () => makeDocumentId(),

    // ⚠️ includeMetadataChanges: without it, the server's answer that is IDENTICAL to the browser's
    // copy is never reported, and the store would never learn that the list is the server's.
    watchProducts: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, productsPath) as Query,
      { includeMetadataChanges: true },
      snap => onChange(docsOf(snap), { fromServer: !snap.metadata.fromCache }),
      err => {
        console.error('watch(products) failed:', err);
        onError(err);
      },
    ), onError),

    // QUIET: the catalogue's collection; a venue may not use it.
    watchRecipes: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, recipesPath) as Query,
      // Same reason as the products: without it the server's answer that equals the browser's copy
      // is never reported.
      { includeMetadataChanges: true },
      snap => onChange(docsOf(snap), { fromServer: !snap.metadata.fromCache }),
      err => {
        console.warn('watch(recipes) failed:', err);
        onError(err);
      },
    ), onError),

    // ⚠️ NOTHING IS EMITTED UNTIL BOTH HALVES HAVE ANSWERED ONCE: the prices can land first, and emitting then would
    // paint every line «no longer exists» for a frame; the ingredients can land first, and emitting then gave «loaded»
    // tables with no price at all — every line «— No price» for a moment, and the recipe entry (item 23, found by the
    // emulator drive) ranking the products by name and opening the wrong one beside the list. The first answer may come
    // from this phone's own cache (offline included), so the wait cannot hang.
    // ⚠️ THE PRICE HALF FAILS QUIETLY: a venue may have no prices; an unpriced line says so already.
    watchIngredients(onChange, onError) {
      let ingredients: StoredDoc[] | null = null;
      let prices: Record<string, Record<string, unknown>> = {};
      let pricesAnswered = false;
      let fromServer = false;
      const emit = () => {
        if (ingredients && pricesAnswered) onChange(withPrices(ingredients, prices) as StoredDoc[], { fromServer });
      };
      return listen(kit => {
        const { fs, db } = kit;
        const stopIngredients = fs.onSnapshot(
          fs.collection(db, ingredientsPath) as Query,
          { includeMetadataChanges: true },
          snap => {
            ingredients = docsOf(snap);
            fromServer = !snap.metadata.fromCache;
            emit();
          },
          err => {
            console.warn('watchIngredients failed:', err);
            onError(err);
          },
        );
        const stopPrices = fs.onSnapshot(
          fs.collection(db, pricesPath) as Query,
          snap => {
            const next: Record<string, Record<string, unknown>> = {};
            snap.forEach(d => { next[d.id] = d.data(); });
            prices = next;
            pricesAnswered = true;
            emit();
          },
          () => {
            prices = {};
            pricesAnswered = true;
            emit();
          },
        );
        return () => { stopIngredients(); stopPrices(); };
      }, onError);
    },

    // ⚠️ QUIET (warn), like the ingredients (POST-SWITCH, step 4, 11 Nov 2026): the same rule lets a person read both
    // (canReadOrdersData), and a venue without Orders has no suppliers — a line then shows no supplier, never an error.
    // Only while Food cost is on screen, like its other listeners: the store stops it with them.
    watchSuppliers: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, suppliersPath) as Query,
      snap => onChange(docsOf(snap)),
      err => {
        console.warn('watchSuppliers failed:', err);
        onError(err);
      },
    ), onError),

    // A refusal reads as «no rate»: the screen then simply shows no labour money.
    // ⚠️ includeMetadataChanges, for the same reason as the products: the server's answer identical
    // to the cached one is otherwise never reported, and a cached «missing» would never be confirmed.
    watchSettings: onChange => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, settingsPath, SETTINGS_DOC),
      { includeMetadataChanges: true },
      snap => onChange(snap.exists() ? snap.data() : null, { fromServer: !snap.metadata.fromCache }),
      err => {
        console.warn('watchFoodcostSettings failed:', err);
        onChange(null, { fromServer: true });
      },
    ), () => onChange(null, { fromServer: true })),

    watchTargets: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, targetsPath, TARGETS_DOC),
      { includeMetadataChanges: true },
      snap => onChange(
        snap.exists() ? (snap.data() as Record<string, unknown>)['targets'] : null,
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.warn('watch(food cost targets) failed:', err);
        onError(err);
      },
    ), onError),

    // ⚠️ ONLY THE CHANGED KEYS, MERGED: written whole, a form opened before a colleague's change (or a save that waited for the signal)
    // would put the old numbers back over theirs. ⚠️ NEVER AN EMPTY MAP: in a merge it would replace the whole one.
    async saveTargets(edits, updatedAt) {
      if (Object.keys(edits).length === 0) return;
      const { fs, db } = await firestore();
      const targets = Object.fromEntries(Object.entries(edits).map(([key, target]) => [key, target === null ? fs.deleteField() : target]));
      await fs.setDoc(fs.doc(db, targetsPath, TARGETS_DOC), withBakery({ targets, updatedAt }), { merge: true });
    },

    async renameCategoryTarget(oldWord, newWord) {
      const { fs, db } = await firestore();
      const ref: DocumentReference = fs.doc(db, targetsPath, TARGETS_DOC);
      await fs.runTransaction(db, async tx => {
        const snap = await tx.get(ref);
        if (!snap.exists()) return;
        const held = readTargets((snap.data() as Record<string, unknown>)['targets']);
        const next = renamedTargets(held, oldWord, newWord);
        if (next !== held) tx.set(ref, withBakery({ targets: next, updatedAt: new Date().toISOString() }));
      });
    },

    // ⚠️ update, NOT set: a card deleted meanwhile must fail, not come back with one field. `bakery` travels with it (stampedFor).
    async clearProductTarget(id, cakeId) {
      const { fs, db } = await firestore();
      const ref: DocumentReference = fs.doc(db, productsPath, checkId(id));
      if (cakeId === null) {
        await fs.updateDoc(ref, withBakery({ foodCostTarget: null }));
        return;
      }
      const cakeRef: DocumentReference = fs.doc(db, cakesPath, checkId(cakeId));
      const batch = fs.writeBatch(db);
      batch.update(ref, withBakery({ foodCostTarget: null }));
      batch.update(cakeRef, withBakery({ foodCostTarget: null }));
      await batch.commit();
    },

    // ⚠️ THE BATCH IS THE POINT: done as two writes the margin point could fail alone, leaving a
    // product whose history has no record of the change just made. Either both land or neither.
    // ⚠️ WHOLE, NOT MERGED: the store has computed the exact document, and a merge would keep a line
    // removed from the list alive in Firestore.
    // ⚠️ BOTH IDS ARE CHECKED BEFORE ANYTHING IS BUILT, and a companion cake is one more set of the SAME batch: the product's own
    // writes are exactly what they were without it.
    async saveProduct(id, data, snapshot, companion) {
      const { fs, db } = await firestore();
      const ref: DocumentReference = fs.doc(db, productsPath, checkId(id));
      const cakeRef: DocumentReference | null = companion ? fs.doc(db, cakesPath, checkId(companion.id)) : null;
      const batch = fs.writeBatch(db);
      batch.set(ref, withBakery(data));
      if (companion && cakeRef) batch.set(cakeRef, withBakery(companion.data));
      if (snapshot) batch.set(fs.doc(fs.collection(db, productsPath, id, SNAPSHOTS)), withBakery(snapshot));
      await batch.commit();
    },

    // ⚠️ ONE BATCH, TWO CREATES (set, whole): the recipe the catalogue would save for a name alone, and the card that stands for it. A
    // card without its recipe would be a card with nothing behind it, and a recipe without its card would be one the cake cannot use.
    async createRecipeWithCard(recipeId, recipe, productId, product) {
      const { fs, db } = await firestore();
      const recipeRef: DocumentReference = fs.doc(db, recipesPath, checkId(recipeId));
      const productRef: DocumentReference = fs.doc(db, productsPath, checkId(productId));
      const batch = fs.writeBatch(db);
      batch.set(recipeRef, withBakery(recipe));
      batch.set(productRef, withBakery(product));
      await batch.commit();
    },

    // ⚠️ A TRANSACTION, NOT A SET (current app f8d54f35). The list on this phone can be an old offline copy (the browser's own
    // database answers first, and offline it is the only answer), and a set at a fixed id would overwrite a product another device
    // has filled in since — price, pieces, VAT, all gone, with no margin point to show it. A transaction reads the SERVER first;
    // offline it fails instead of queueing, which is the right answer for a bulk create: nothing lands later on top of anybody's
    // work. The document is exactly what saveProduct writes for the same product (the store builds it), stamped for the venue here.
    async createProductIfAbsent(id, data) {
      const { fs, db } = await firestore();
      const ref: DocumentReference = fs.doc(db, productsPath, checkId(id));
      return fs.runTransaction(db, async tx => {
        const snap = await tx.get(ref);
        if (snap.exists()) return false;
        tx.set(ref, withBakery(data));
        return true;
      });
    },

    // ⚠️ UP TO THREE FIELDS, NEVER THE WHOLE RECIPE: the catalogue owns its name, rows and steps, and a
    // whole write from a copy read minutes ago would put back whatever it changed since.
    // ⚠️ updateDoc, NOT setDoc: a recipe deleted meanwhile must fail, not come back nameless.
    // ⚠️ `bakery` TRAVELS WITH IT: the rules judge the merged document and want it to name the venue.
    // ⚠️ A KEPT WRONG PAIR CARRIES NO lossPct, and none is sent: it would be the loss as this phone last saw it, and could
    // overwrite a correct weighing another phone saved meanwhile. An absent field is left OUT, never sent as undefined:
    // updateDoc throws on undefined.
    async saveRecipeLoss(id, patch) {
      const { fs, db } = await firestore();
      const fields: Record<string, number> = { rawGrams: patch.rawGrams, cookedGrams: patch.cookedGrams };
      if (patch.lossPct !== undefined) fields['lossPct'] = patch.lossPct;
      await fs.updateDoc(fs.doc(db, recipesPath, checkId(id)), withBakery(fields));
    },

    // QUIET, like the recipes: someone who may not read categories simply sees every card in one list.
    // includeMetadataChanges for the same reason as the products.
    watchCategories: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, categoriesPath) as Query,
      { includeMetadataChanges: true },
      snap => onChange(docsOf(snap), { fromServer: !snap.metadata.fromCache }),
      err => {
        console.warn('watch(categories) failed:', err);
        onError(err);
      },
    ), onError),

    watchRecipeCategories: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, configPath, LABELS_DOC),
      { includeMetadataChanges: true },
      snap => {
        // ⚠️ «MISSING» FROM THIS PHONE'S OWN DATABASE IS NOT AN ANSWER (a phone that never read the document): only the server's
        // word says the venue has no words. Until then the store keeps the fallback.
        if (!snap.exists() && snap.metadata.fromCache) return;
        onChange(
          snap.exists() ? normalizeRecipeCategories((snap.data() as Record<string, unknown>)['recipeCategories']) : [],
          { fromServer: !snap.metadata.fromCache },
        );
      },
      err => {
        console.warn('watch(recipe categories) failed:', err);
        onError(err);
      },
    ), onError),

    newCategoryId: () => makeDocumentId(),

    async saveCategory(id, data) {
      const { fs, db } = await firestore();
      await fs.setDoc(fs.doc(db, categoriesPath, checkId(id)), withBakery({ name: data.name, rank: data.rank }));
    },

    async removeCategory(id) {
      const { fs, db } = await firestore();
      await fs.deleteDoc(fs.doc(db, categoriesPath, checkId(id)));
    },

    async removeProduct(id, companion) {
      const { fs, db } = await firestore();
      const ref: DocumentReference = fs.doc(db, productsPath, checkId(id));
      if (!companion) {
        await fs.deleteDoc(ref);
        return;
      }
      const cakeRef: DocumentReference = fs.doc(db, cakesPath, checkId(companion.id));
      const batch = fs.writeBatch(db);
      batch.delete(ref);
      batch.delete(cakeRef);
      await batch.commit();
    },

    // ⚠️ ORDERED BY THE recordedAt FIELD, never by document id: Firestore refuses a descending scan
    // by key (a trap this project has lost a release to twice). Read on demand, never watched, so a
    // series that grows for years costs nothing on the screens that do not ask for it (P14).
    async getProductHistory(productId, max = HISTORY_LIMIT) {
      const { fs, db } = await firestore();
      const snap = await fs.getDocs(fs.query(
        fs.collection(db, productsPath, checkId(productId), SNAPSHOTS),
        fs.orderBy('recordedAt', 'desc'),
        fs.limit(max),
      ));
      return docsOf(snap);
    },

    // ⚠️ WITH METADATA CHANGES, so the server's answer is delivered even when it says the same as this device's copy.
    watchPriceList: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, priceListPath, PRICE_LIST_DOC),
      { includeMetadataChanges: true },
      snap => onChange(snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) : null, { fromServer: !snap.metadata.fromCache }),
      err => {
        console.error('watch(price list) failed:', err);
        onError(err);
      },
    ), onError),

    async publishPriceList(items) {
      const { fs, db } = await firestore();
      await fs.setDoc(fs.doc(db, priceListPath, PRICE_LIST_DOC), withBakery({ items, publishedAt: fs.serverTimestamp() }));
    },

    // A MERGE with the stamp, so a field added to this document later is never wiped by a screen
    // that only knows the rate. Never deleted: clearing is a write of null.
    async saveLabourCostPerHour(rate, updatedAt) {
      const { fs, db } = await firestore();
      await fs.setDoc(fs.doc(db, settingsPath, SETTINGS_DOC), withBakery({
        labourCostPerHour: rate,
        updatedAt,
      }), { merge: true });
    },
  };
}
