// foodcostStore.ts — the products, and the two borrowed lookups the costing needs (recipes and
// ingredient prices), plus the hourly labour cost for whoever runs the place. One venue.
//
// A port of js/foodcost/foodcost-store.js, decision for decision, as plain TypeScript with no React
// and no Firebase in it: the source (foodcostSource.ts) and the browser (deps) are injected, so
// every trap below is a spec with fakes (foodcostStore.spec.ts). Screens read it through
// FoodcostContext.tsx.
//
// It says nothing in words: a failure is a FoodcostMessage, and the screen puts it in the person's
// language (foodcostMessages.ts).
//
// ⚠️ WRITES ARE LOCAL-FIRST (P20): memory, the local copy and the screen move at once — offline too,
// where a write waits rather than fails — and a write the database REFUSES is rolled back and said
// out loud, so the screen never shows a save that did not happen. ONE EXCEPTION, on purpose: the products made from the recipe
// book (createProductsFromRecipes) wait for the server and fail offline, because their id is fixed by the recipe.
//
// ⚠️ TWO DIFFERENCES FROM THE ORIGINAL, ON PURPOSE (docs/parity/foodcost.md):
//   • an EMPTY answer from the browser's own database is not believed over a local copy that had
//     products (the Pastries' trap: that database can be empty because this phone never synced it);
//   • a refused save rolls back only if no later save of the same product has been made since —
//     otherwise the rollback would put back a version older than what is now on screen.

import { cakeIdOfProduct } from '@mise/shared/cake-model';
import { withRecipeNames } from '@mise/shared/card-name';
import { normalizeProduct, normalizeProducts } from '@mise/shared/foodcost-model';
import { productFromRecipe } from '@mise/shared/from-recipes';
import { toProductDocument } from '@mise/shared/product-document';
import type { CostTables, Product, ProductKind } from '@mise/shared/foodcost-model';
import { restoreAfterRefusal } from '@mise/shared/foodcost-weighing';
import { positiveNumber } from '@mise/shared/price-model';
import type { KeyValueStorage } from '../session/backend';
import { cardCategories, nextRank, readCategories } from './categoriesModel';
import type { Category } from './categoriesModel';
import { categoryTarget, readTargets, withEdits } from './targetsModel';
import type { CategoryTargets, TargetEdits } from './targetsModel';
import type { CakeCompanionDelete, CakeCompanionSave, FoodcostSource, RecipeLossPatch, StoredDoc } from './foodcostSource';

// ⚠️ THE CURRENT APP'S KEYS, WITH THEIR MEANING (both apps share one origin): either app may paint
// from the other's copy. Not under KEEP_PREFIXES, so a venue switch wipes them. The venue is NOT in
// the key (it never was): the wipe is what keeps two venues apart.
export const PRODUCTS_KEY = 'foodcost-products';
export const RECIPES_KEY = 'foodcost-recipes';
export const INGREDIENTS_KEY = 'foodcost-ingredients';

export type FoodcostMessage =
  // A product's save was refused: it is back as it was (or gone, if it was new).
  | { readonly kind: 'product-not-saved'; readonly name: string }
  // A weighing typed on a recipe line was refused: the recipe is back as it was.
  | { readonly kind: 'loss-not-saved'; readonly name: string }
  // A delete was refused: the product is back.
  | { readonly kind: 'product-not-deleted' }
  // The hourly labour cost was refused: the old one is back.
  | { readonly kind: 'rate-not-saved' }
  // The categories' targets were refused: the old ones are back, and no card was touched.
  | { readonly kind: 'targets-not-saved' }
  // The targets are saved, but these many cards could not be handed to their category: they keep their own target.
  | { readonly kind: 'cards-not-following'; readonly count: number }
  // The products' live stream died.
  | { readonly kind: 'products-stream-broken' }
  // A category's save or removal was refused (model 4): it is back as it was.
  | { readonly kind: 'category-not-saved'; readonly name: string }
  | { readonly kind: 'category-not-deleted'; readonly name: string }
  // Cakes' «+ New recipe» was refused: the recipe and its card are both gone again (`productId` is the card, so a cake that already
  // holds it can let it go).
  | { readonly kind: 'recipe-not-created'; readonly name: string; readonly productId: string };

export interface FoodcostSnapshot {
  readonly products: readonly Product[];
  // Whether the product list can be shown: the local copy existed, or a believable answer came (or
  // the stream failed). Until then the list says «Loading…» and an address cannot open its product.
  readonly productsLoaded: boolean;
  // Whether the SERVER has answered once: only then is «this product no longer exists» the truth.
  readonly productsFromServer: boolean;
  readonly recipes: Readonly<Record<string, StoredDoc>>;
  // The recipes have answered once (or failed, or a local copy was there).
  readonly recipesLoaded: boolean;
  // The SERVER has answered about the recipes once: only then is «no such recipe» the truth.
  readonly recipesFromServer: boolean;
  // The recipes' stream died: the server's word about a recipe will never come, so nothing may wait for it.
  readonly recipesFailed: boolean;
  readonly ingredients: Readonly<Record<string, StoredDoc>>;
  readonly ingredientsLoaded: boolean;
  // The ingredients' stream died (the database refused them, or it failed): nothing that needs their allergens is judged from what is held.
  readonly ingredientsFailed: boolean;
  // The suppliers by id, for their names only: whom an ingredient is bought from (POST-SWITCH, step 4 of the Food cost plan,
  // 11 Nov 2026). {} until they arrive, and after a quiet failure: a line then simply shows no supplier. Memory only — no local
  // copy (a venue's supplier names on the phone's storage would need a key of their own; Firestore's own offline copy answers
  // the listener offline anyway).
  readonly suppliers: Readonly<Record<string, StoredDoc>>;
  // The categories the list groups cards by (model 4), in the order of the list. [] until they arrive, and after a quiet failure:
  // the list is then drawn plain. Memory only, like the suppliers: Firestore's own copy answers the listener offline.
  readonly categories: readonly Category[];
  readonly categoriesLoaded: boolean;
  // The Ricettario's category words (28 Nov 2026), the ONE list the cards are grouped by, in the order the Ricettario stores them (the
  // screens sort them). null while they have not arrived and when the read is refused (the catalogue is off for this role): the
  // screens then fall back to the names of `categories`, so nothing breaks (categoriesModel.ts).
  readonly recipeWords: readonly string[] | null;
  // What an hour of work costs — null until it arrives, and null for ever for anybody who does not
  // run the place (nothing is ever asked for them).
  readonly labourCostPerHour: number | null;
  // The rate has answered once (always true for somebody who does not run the place: there is
  // nothing to wait for). The Settings screen copies the rate only after this.
  readonly settingsLoaded: boolean;
  // The food cost target of each category (12 Dec 2026; keys: targetsModel.ts). {} until they arrive and after a quiet failure: a card
  // is then measured against its own target only. `targetsLoaded` is settingsLoaded's word: the Settings screen copies them after it.
  readonly targets: CategoryTargets;
  readonly targetsLoaded: boolean;
  // The lookup tables, in the shape the cost models expect: the SAME object until one of its three
  // parts changes, so a screen can memoise on it.
  readonly tables: CostTables;
  // Writes handed over and not yet answered. While true the section holds the session's busy marker.
  readonly unsent: boolean;
}

// What saving a product needs from the editor: the product as typed (normalised fields), its margin
// point or null, and the weighings to write onto recipes.
export type FirstSaveState = 'sending' | 'refused';

export interface ProductSave {
  readonly product: Product;
  readonly snapshot: Readonly<Record<string, unknown>> | null;
  readonly lossPatches: Readonly<Record<string, RecipeLossPatch>>;
  // Cakes: the cake behind a `cake-<id>` product, written in the SAME batch. The product's name is the cake's, so a refusal says it.
  readonly companion?: CakeCompanionSave;
}

// What creating products from the recipe book came to: each product was created, or was already there (this phone's copy or the
// server's), or could not be created (offline, refused). Nothing is written for the last two.
export interface CreatedFromRecipes {
  readonly made: number;
  readonly skipped: number;
  readonly failed: number;
}

export interface FoodcostDeps {
  // localStorage, or null when the browser will not give it (then nothing is remembered).
  readonly storage: KeyValueStorage | null;
  now(): number;
  warn(message: string, detail?: unknown): void;
}

export interface FoodcostOptions {
  // Whether this person runs the place (session.canManage). Decides ONLY whether the labour rate is
  // asked for; the rules decide everything else.
  readonly canManage: boolean;
}

export interface FoodcostStore {
  getSnapshot(): FoodcostSnapshot;
  subscribe(listener: () => void): () => void;
  onMessage(listener: (message: FoodcostMessage) => void): () => void;
  // Starts the listeners; stop() ends them. Safe to call start → stop → start (React's development
  // mode does exactly that). Writes in the air are not cut short by stop().
  start(): void;
  stop(): void;
  // A new product id, made on the phone (no write).
  newProductId(): string;
  // Saves a product LOCAL-FIRST and returns its id at once.
  saveProduct(save: ProductSave): string;
  // `companion`: a cake's product is deleted together with its cake, in one batch.
  deleteProduct(id: string, companion?: CakeCompanionDelete): void;
  // The products for the recipes he ticked (item 29, current app f8d54f35). ⚠️ NOT LOCAL-FIRST, AND DELIBERATELY: each one is
  // created only after the SERVER says no product is at its id, so offline it FAILS (counted, nothing queued) and a product made
  // on another phone is never overwritten. The live list brings the new products in; no local copy is touched.
  // `kinds` says, by recipe id, which of them are semi-finished (model 4: Federico decides each one); any other is finished.
  createProductsFromRecipes(recipes: readonly unknown[], kinds?: Readonly<Record<string, ProductKind>>): Promise<CreatedFromRecipes>;
  // ONE card at a FIXED id (`recipe-<recipeId>`), made by a person from the recipe's Food cost screen (step A): like the products of
  // createProductsFromRecipes it is created only after the SERVER says nothing is at that id, so offline it REJECTS (nothing queued) and a
  // card another phone made is never overwritten. Resolves false when the id is taken (here or on the server). It writes the document only;
  // the caller then saves normally (margin point, weighing) once it is `true`.
  createProductIfAbsent(product: Product): Promise<boolean>;
  // Cakes' «+ New recipe» (22 Nov 2026): a Ricettario recipe with only its name AND its semi-finished card `recipe-<recipeId>`, LOCAL-FIRST,
  // both written in ONE batch. `recipeData` is the document the catalogue itself writes for that name (recipes/recipeDocument.ts); the
  // card is made exactly as «Schede dal Ricettario» makes one (productFromRecipe, toProductDocument). Returns the card's id at once. A
  // refusal takes both off again and says so (`recipe-not-created`).
  createRecipeWithCard(recipeId: string, recipeData: Readonly<Record<string, unknown>>): string;
  // The state of this product's first save: 'sending' (in the air — a snapshot lacking the product may only be a stale one, so a screen
  // WAITS), 'refused' (the product is going or gone, the refusal has its own message — a screen leaves without saying it was deleted)
  // or null (settled: a product that disappears was deleted).
  firstSave(id: string): FirstSaveState | null;
  // Model 4: a category made or renamed, LOCAL-FIRST; returns its id. A new one (no id) goes to the end of the list. The name is
  // trimmed here; the screen has already refused an empty, too long or duplicate one (categoryNameProblem).
  saveCategory(name: string, id?: string): string;
  // Removes the category's document only: no card is rewritten, a card holding its id reads as «no category».
  deleteCategory(id: string): void;
  // The hourly labour cost (null clears it), local-first.
  saveLabourRate(rate: number | null): void;
  // The categories' targets that changed (null takes one off), local-first. `followers`: the cards that let go of their own target and follow their category.
  // ⚠️ THE CARDS WAIT FOR THE SERVER TO TAKE THE TARGETS: emptied first, a refusal would leave them with no target at all. Offline
  // they change when the signal is back (while the app stays open); closed before that, they simply keep their own.
  saveTargets(edits: TargetEdits, followers?: readonly string[]): void;
  // A product's margin history, read once.
  getProductHistory(productId: string): Promise<StoredDoc[]>;
}

// Moved to shared/product-document.ts (the recipe editor makes a card with it too); re-exported so the store's callers and specs keep their import.
export { toProductDocument };

function indexById(list: unknown): Record<string, StoredDoc> {
  const out: Record<string, StoredDoc> = {};
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (item && typeof item === 'object' && typeof (item as StoredDoc).id === 'string' && (item as StoredDoc).id) {
      out[(item as StoredDoc).id] = item as StoredDoc;
    }
  }
  return out;
}

export function createFoodcostStore(
  source: FoodcostSource,
  options: FoodcostOptions,
  deps: FoodcostDeps,
): FoodcostStore {
  // A corrupt or unavailable copy reads as «none»; the listener fills it in.
  function readJson(key: string): unknown {
    try {
      const raw = deps.storage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  function writeJson(key: string, value: unknown): void {
    try {
      deps.storage?.setItem(key, JSON.stringify(value));
    } catch {
      // Storage full or blocked: the copy in memory still works this session.
    }
  }

  const bootProducts = readJson(PRODUCTS_KEY);
  const bootRecipes = readJson(RECIPES_KEY);
  const bootIngredients = readJson(INGREDIENTS_KEY);
  // ⚠️ ONLY A COPY THAT SAYS «NO PRODUCTS» MAY LET AN EMPTY CACHED ANSWER STAND (see believable()).
  const bootSaidNone = Array.isArray(bootProducts) && bootProducts.length === 0;

  let products: readonly Product[] = normalizeProducts(bootProducts) as Product[];
  let productsLoaded = Array.isArray(bootProducts);
  let productsFromServer = false;
  let productsStreamFailed = false;
  let recipes: Readonly<Record<string, StoredDoc>> = indexById(bootRecipes);
  let recipesLoaded = Array.isArray(bootRecipes);
  let recipesFromServer = false;
  let recipesFailed = false;
  let ingredients: Readonly<Record<string, StoredDoc>> = indexById(bootIngredients);
  let ingredientsLoaded = Array.isArray(bootIngredients);
  let ingredientsFailed = false;
  let suppliers: Readonly<Record<string, StoredDoc>> = {};
  let categories: readonly Category[] = [];
  let categoriesLoaded = false;
  let recipeWords: readonly string[] | null = null;
  let labourCostPerHour: number | null = null;
  let settingsLoaded = !options.canManage;
  let targets: CategoryTargets = {};
  let targetsLoaded = false;
  let inFlight = 0;

  // Which save of each product is the latest: a refusal rolls back only its own save.
  const saveSeq = new Map<string, number>();
  let seq = 0;
  // A product's FIRST save (the only one whose refusal makes the product vanish): in the air, or refused. A product that leaves the
  // list in that state left because its OWN save failed, not because somebody deleted it (firstSave). Cleared by the save's success
  // and by a delete; a refused save of a product that already holds a state keeps it as refused.
  const firstSaves = new Map<string, FirstSaveState>();

  const listeners = new Set<() => void>();
  const messageListeners = new Set<(message: FoodcostMessage) => void>();
  let stops: Array<() => void> = [];
  let started = false;

  // Every card by id (model 4: what a semi-finished line looks its card up in), rebuilt only when the list of products changes.
  let productsById: Readonly<Record<string, Product>> = {};
  let productsIndexed: readonly Product[] | null = null;
  let tables: CostTables = { recipes, ingredients, products: productsById, labourCostPerHour };

  // What a card's category says about its target, for the cost model (effectiveTarget): made again only when something it reads changes,
  // so an unchanged `tables` stays the same object. Absent while no category has a target.
  let targetOf: CostTables['targetOf'] = undefined;
  let targetOfFrom: readonly unknown[] = [];
  function categoryTargets(): CostTables['targetOf'] {
    const from = [targets, recipeWords, categories, recipes];
    if (from.some((part, index) => part !== targetOfFrom[index])) {
      targetOfFrom = from;
      if (Object.keys(targets).length === 0) targetOf = undefined;
      else {
        const groups = cardCategories({ words: recipeWords, categories, recipes });
        const held = targets;
        targetOf = product => categoryTarget(product, groups, held);
      }
    }
    return targetOf;
  }

  // ⚠️ THE NAME A CARD IS SHOWN UNDER FOLLOWS ITS RECIPE (shared/card-name.ts): the snapshot's products and the cost tables hold the
  // DERIVED list, memoised so an unchanged card is the same object; `products` above stays the raw list that is cached, rolled back and
  // saved. Nothing is written for a name that only follows.
  const nameCopies = new WeakMap<object, { name: string; out: object }>();
  let namedFrom: { products: readonly Product[]; recipes: Readonly<Record<string, StoredDoc>> } | null = null;
  let shown: readonly Product[] = products;

  function build(): FoodcostSnapshot {
    if (namedFrom === null || namedFrom.products !== products || namedFrom.recipes !== recipes) {
      const next = withRecipeNames(products, recipes, nameCopies);
      // The same list again (a recipe changed that no card follows, or a rename that came to the same words): the SAME array.
      shown = next.length === shown.length && next.every((card, index) => card === shown[index]) ? shown : next;
      namedFrom = { products, recipes };
    }
    if (productsIndexed !== shown) {
      const index: Record<string, Product> = {};
      for (const product of shown) if (product.id) index[product.id] = product;
      productsById = index;
      productsIndexed = shown;
    }
    const follow = categoryTargets();
    if (tables.recipes !== recipes || tables.ingredients !== ingredients || tables.products !== productsById
      || tables.labourCostPerHour !== labourCostPerHour || tables.targetOf !== follow) {
      tables = { recipes, ingredients, products: productsById, labourCostPerHour, ...(follow ? { targetOf: follow } : {}) };
    }
    return {
      products: shown, productsLoaded, productsFromServer, recipes, recipesLoaded, recipesFromServer, recipesFailed, ingredients,
      ingredientsLoaded, ingredientsFailed, suppliers, categories, categoriesLoaded, recipeWords, labourCostPerHour, settingsLoaded, targets, targetsLoaded, tables, unsent: inFlight > 0,
    };
  }

  let snapshot: FoodcostSnapshot = build();

  function changed(): void {
    snapshot = build();
    for (const listener of [...listeners]) listener();
  }

  function say(message: FoodcostMessage): void {
    for (const listener of [...messageListeners]) listener(message);
  }

  // A write handed to Firestore. Counted while in the air; `onRefused` runs when it is refused.
  function track(write: Promise<void>, onRefused: (err: unknown) => void): void {
    inFlight += 1;
    changed();
    write.then(() => undefined, err => onRefused(err)).finally(() => {
      inFlight -= 1;
      changed();
    });
  }

  // ⚠️ AN EMPTY ANSWER FROM THE BROWSER'S OWN DATABASE IS NOT THE TRUTH unless the local copy agreed
  // there were none: that database can be empty because this phone never synced the products, and
  // believing it would show «No products yet» over a venue that has twenty.
  function believable(list: readonly StoredDoc[], fromServer: boolean): boolean {
    return fromServer || list.length > 0 || bootSaidNone;
  }

  // ⚠️ WHEN THE PRODUCTS' STREAM IS ALIVE, A REFUSAL IS UNDONE BY IT: the SDK shows the database
  // without the refused write (in a snapshot it sends before it rejects the promise). Putting back
  // `prev` on top would replace that with the version this phone held before saving, which can be
  // OLDER than what the server now has (another phone's save), or a new product's first, never-saved
  // version after a second refusal. Only with no live stream is the rollback the store's to do.
  function listenerWillRevert(): boolean {
    return productsFromServer && !productsStreamFailed;
  }

  function upsertLocal(product: Product): void {
    const index = products.findIndex(p => p.id === product.id);
    const next = products.slice();
    if (index >= 0) next[index] = product; else next.push(product);
    products = next;
    writeJson(PRODUCTS_KEY, products);
    changed();
  }

  function removeLocal(id: string): void {
    products = products.filter(p => p.id !== id);
    writeJson(PRODUCTS_KEY, products);
    changed();
  }

  // The weighings typed on a product's recipe lines, LOCAL-FIRST like the product.
  // ⚠️ ONE WRITE PER RECIPE, AND NOT INSIDE THE PRODUCT'S BATCH: the recipe rule and the product
  // rule each spend reads, and a batch shares ONE read budget; a product with several recipes would
  // reach the ceiling and refuse the whole save. Kept apart, a refused weighing costs only itself.
  function saveRecipeLosses(patches: Readonly<Record<string, RecipeLossPatch>>): void {
    for (const [id, patch] of Object.entries(patches)) {
      const prev = recipes[id];
      if (!prev) continue;
      recipes = { ...recipes, [id]: { ...prev, ...patch } };
      writeJson(RECIPES_KEY, Object.values(recipes));
      changed();
      track(source.saveRecipeLoss(id, patch), err => {
        deps.warn('Recipe loss did not sync to Firestore:', err);
        // Put back only what this write changed, and only if nothing newer has landed on top.
        const restored = restoreAfterRefusal(recipes[id], prev, patch) as StoredDoc | null;
        if (restored) {
          recipes = { ...recipes, [id]: restored };
          writeJson(RECIPES_KEY, Object.values(recipes));
          changed();
        }
        say({ kind: 'loss-not-saved', name: String(prev.name ?? '') });
      });
    }
  }

  // The cards let go of their own target, one write each (like the weighings: a batch shares ONE read budget). One message for all
  // the refused ones, when every write has answered.
  function handToCategory(asked: ReadonlyMap<string, number>): void {
    const writes: Promise<boolean>[] = [];
    for (const [id, own] of asked) {
      const prev = products.find(p => p.id === id);
      if (!prev || prev.foodCostTarget !== own) continue;
      const mine = ++seq;
      saveSeq.set(id, mine);
      upsertLocal({ ...prev, foodCostTarget: null });
      const write = source.clearProductTarget(id, cakeIdOfProduct(id));
      writes.push(write.then(() => true, () => false));
      track(write, err => {
        deps.warn('A card could not be handed to its category:', err);
        if (saveSeq.get(id) === mine && !listenerWillRevert()) upsertLocal(prev);
      });
    }
    if (writes.length === 0) return;
    void Promise.all(writes).then(done => {
      const count = done.filter(ok => !ok).length;
      if (count > 0) say({ kind: 'cards-not-following', count });
    });
  }

  return {
    getSnapshot: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },

    onMessage(listener) {
      messageListeners.add(listener);
      return () => { messageListeners.delete(listener); };
    },

    start() {
      if (started) return;
      started = true;

      stops.push(source.watchProducts(
        (remote, meta) => {
          if (meta.fromServer) productsFromServer = true;
          if (!believable(remote, meta.fromServer)) return;
          products = normalizeProducts(remote) as Product[];
          productsLoaded = true;
          writeJson(PRODUCTS_KEY, remote);
          changed();
        },
        err => {
          deps.warn('Food cost live sync failed:', err);
          productsStreamFailed = true;
          // A dead stream still ends the wait: the list shows what it has, and says why it may be old.
          productsLoaded = true;
          changed();
          say({ kind: 'products-stream-broken' });
        },
      ));

      // Borrowed from the catalogue and from Orders. Quiet on failure: they belong to other
      // sections, and a venue may legitimately not use them — a failure only ends the wait.
      stops.push(source.watchRecipes(
        (remote, meta) => {
          if (meta?.fromServer) recipesFromServer = true;
          recipes = indexById(remote);
          recipesLoaded = true;
          writeJson(RECIPES_KEY, remote);
          changed();
        },
        () => {
          recipesFailed = true;
          recipesLoaded = true;
          changed();
        },
      ));

      stops.push(source.watchIngredients(
        remote => {
          ingredients = indexById(remote);
          ingredientsLoaded = true;
          writeJson(INGREDIENTS_KEY, remote);
          changed();
        },
        () => {
          ingredientsLoaded = true;
          ingredientsFailed = true;
          changed();
        },
      ));

      // Names only, never a cost: not part of `tables`. ⚠️ QUIET, and a failure keeps what was held (POST-SWITCH, step 4): a
      // supplier's name is a courtesy under a line, so nothing waits for it and nothing is said when it cannot be read.
      stops.push(source.watchSuppliers(
        remote => {
          suppliers = indexById(remote);
          changed();
        },
        () => {},
      ));

      // The categories (model 4): QUIET on failure, like the suppliers — somebody who may not read them sees the plain list. Nothing
      // is ever written from this list but one document at a time, so an empty answer from this phone's own database does no harm.
      stops.push(source.watchCategories(
        remote => {
          categories = readCategories(remote);
          categoriesLoaded = true;
          changed();
        },
        () => {
          categoriesLoaded = true;
          changed();
        },
      ));

      // The Ricettario's category words (28 Nov 2026): the list the cards are grouped by. QUIET on failure too: a refused read leaves
      // them null and the screens group by the names of the categories above.
      stops.push(source.watchRecipeCategories(
        words => {
          recipeWords = words;
          changed();
        },
        () => {
          recipeWords = null;
          changed();
        },
      ));

      // The categories' targets: for EVERYBODY shown the cards (the light and the suggested price follow them). QUIET on failure: the
      // cards are then measured against their own target, as they were before.
      stops.push(source.watchTargets(
        (remote, meta) => {
          // A «missing» from this phone's own database is not an answer (the labour rate's rule, below).
          if ((remote === null || remote === undefined) && !meta.fromServer) return;
          targets = readTargets(remote);
          targetsLoaded = true;
          changed();
        },
        () => {
          targetsLoaded = true;
          changed();
        },
      ));

      // ⚠️ THE HOURLY LABOUR COST IS WATCHED ONLY FOR WHOEVER RUNS THE PLACE: an employee's listener
      // would be refused (noise and a wasted read), and the rate is a wage figure they are not meant
      // to see. Never written to the phone's storage either, so it never lingers on a shared phone.
      if (options.canManage) {
        stops.push(source.watchSettings((settings, meta) => {
          // ⚠️ A «MISSING» FROM THIS PHONE'S OWN DATABASE IS NOT AN ANSWER: offline, a device that never
          // read the document has no copy of it, and Settings opened on that would show an empty box
          // whose Save clears the real rate. It waits for the server (or a copy that exists).
          if (!settings && !meta.fromServer) return;
          labourCostPerHour = positiveNumber(settings ? settings.labourCostPerHour : null);
          settingsLoaded = true;
          changed();
        }));
      }
    },

    stop() {
      started = false;
      for (const stop of stops) stop();
      stops = [];
    },

    newProductId: () => source.newProductId(),

    // ⚠️ THE ID IS MADE HERE (or kept), NEVER BY THE DATA LAYER: the product is on screen under it
    // at once, and a second id minted later would write a different document — two products, one of
    // them invisible, and the rollback would remove the wrong one.
    saveProduct({ product, snapshot: point, lossPatches, companion }) {
      const id = product.id || source.newProductId();
      saveRecipeLosses(lossPatches);
      const data = toProductDocument(product);
      const prev = products.find(p => p.id === id) ?? null;
      const mine = ++seq;
      saveSeq.set(id, mine);
      if (prev === null) firstSaves.set(id, 'sending');
      upsertLocal(normalizeProduct({ id, ...data }) as Product);
      const write = source.saveProduct(id, data, point, companion);
      void write.then(() => { if (saveSeq.get(id) === mine) firstSaves.delete(id); }, () => undefined);
      track(write, err => {
        deps.warn('Product did not sync to Firestore:', err);
        if (prev === null || firstSaves.has(id)) firstSaves.set(id, 'refused');
        if (saveSeq.get(id) === mine && !listenerWillRevert()) {
          if (prev) upsertLocal(prev); else removeLocal(id);
        }
        say({ kind: 'product-not-saved', name: product.name });
      });
      return id;
    },

    // ⚠️ BOTH ARE SHOWN AT ONCE AND BOTH GO WHEN THE ONE BATCH IS REFUSED: a card kept without its recipe (or the other way round) would
    // be a half of something the database never held.
    createRecipeWithCard(recipeId, recipeData) {
      const recipe: StoredDoc = { ...recipeData, id: recipeId };
      const made = productFromRecipe(recipe, 'semi') as unknown as Product | null;
      if (!made) throw new Error('A recipe made from Cakes needs a name.');
      // ⚠️ ONE KILO OF THE RECIPE, NOT ITS WEIGHT TODAY: the recipe is empty now (0 kg), and nothing updates this card when the recipe is
      // filled in later; a 0 kg line would read «no price» for ever. A kilo makes the card's price per kilo the recipe's raw price per
      // kilo at any weight, and no weighing is claimed (a loss is set on the card by hand).
      const card: Product = { ...made, components: [{ recipeId, qtyKg: 1 }], rawGrams: null, cookedGrams: null };
      const data = toProductDocument(card);
      recipes = { ...recipes, [recipeId]: recipe };
      writeJson(RECIPES_KEY, Object.values(recipes));
      upsertLocal(normalizeProduct({ id: card.id, ...data }) as Product);
      track(source.createRecipeWithCard(recipeId, recipeData, card.id, data), err => {
        deps.warn('Recipe made from Cakes did not sync to Firestore:', err);
        const { [recipeId]: _gone, ...rest } = recipes;
        recipes = rest;
        writeJson(RECIPES_KEY, Object.values(recipes));
        removeLocal(card.id);
        say({ kind: 'recipe-not-created', name: card.name, productId: card.id });
      });
      return card.id;
    },

    // ⚠️⚠️ THE LINK IS THE ID (shared/from-recipes.ts), so the only way a create goes wrong is by landing on a product that already
    // exists — made on another device since this phone's copy was taken, and filled in there. Hence the transaction that asks the
    // server (source.createProductIfAbsent), never saveProduct. Nothing he ticked is lost by a failure: the recipes stay in the
    // list and he tries again online. One transaction per product, so one refused costs only itself.
    // ⚠️ A recipe given twice is created once: two transactions racing for one id would both be answered «created».
    async createProductsFromRecipes(recipeList, kinds = {}) {
      const wanted = new Map<string, Product>();
      for (const recipe of Array.isArray(recipeList) ? recipeList : []) {
        const recipeId = recipe && typeof recipe === 'object' ? String((recipe as { id?: unknown }).id ?? '') : '';
        const made = productFromRecipe(recipe, kinds[recipeId] === 'semi' ? 'semi' : 'finished') as unknown as Product | null;
        if (made && !wanted.has(made.id)) wanted.set(made.id, made);
      }
      // Counted as unsent while it runs, so the app does not reload by itself in the middle of it.
      inFlight += 1;
      changed();
      try {
        const results = await Promise.allSettled([...wanted.values()].map(product => {
          // Already on this phone: there is nothing to ask the server.
          if (products.some(p => p.id === product.id)) return Promise.resolve(false);
          return source.createProductIfAbsent(product.id, toProductDocument(product));
        }));
        const out = { made: 0, skipped: 0, failed: 0 };
        for (const result of results) {
          if (result.status === 'rejected') {
            out.failed += 1;
            deps.warn('Product from a recipe was not created:', result.reason);
          } else if (result.value) out.made += 1;
          else out.skipped += 1;
        }
        return out;
      } finally {
        inFlight -= 1;
        changed();
      }
    },

    async createProductIfAbsent(product) {
      if (products.some(p => p.id === product.id)) return false;
      inFlight += 1;
      changed();
      try {
        return await source.createProductIfAbsent(product.id, toProductDocument(product));
      } finally {
        inFlight -= 1;
        changed();
      }
    },

    firstSave: id => firstSaves.get(id) ?? null,

    deleteProduct(id, companion) {
      const prev = products.find(p => p.id === id) ?? null;
      const mine = ++seq;
      saveSeq.set(id, mine);
      firstSaves.delete(id);
      removeLocal(id);
      track(source.removeProduct(id, companion), err => {
        deps.warn('Product delete did not sync to Firestore:', err);
        if (prev && saveSeq.get(id) === mine && !listenerWillRevert()) upsertLocal(prev);
        say({ kind: 'product-not-deleted' });
      });
    },

    // LOCAL-FIRST, like the products: the list moves at once, offline too; a refusal puts it back and says so.
    saveCategory(typed, existingId) {
      const name = typed.trim();
      const id = existingId ?? source.newCategoryId();
      const prev = categories.find(category => category.id === id) ?? null;
      const next: Category = { id, name, rank: prev ? prev.rank : nextRank(categories, deps.now()) };
      categories = readCategories([...categories.filter(category => category.id !== id), next]);
      changed();
      track(source.saveCategory(id, { name, rank: next.rank }), err => {
        deps.warn('Category did not sync to Firestore:', err);
        const current = categories.find(category => category.id === id);
        // Only if nothing newer has landed on top of this write.
        if (current && current.name === name) {
          categories = readCategories(prev ? [...categories.filter(category => category.id !== id), prev] : categories.filter(category => category.id !== id));
          changed();
        }
        say({ kind: 'category-not-saved', name });
      });
      return id;
    },

    deleteCategory(id) {
      const prev = categories.find(category => category.id === id) ?? null;
      if (!prev) return;
      categories = categories.filter(category => category.id !== id);
      changed();
      track(source.removeCategory(id), err => {
        deps.warn('Category delete did not sync to Firestore:', err);
        if (!categories.some(category => category.id === id)) {
          categories = readCategories([...categories, prev]);
          changed();
        }
        say({ kind: 'category-not-deleted', name: prev.name });
      });
    },

    saveLabourRate(rate) {
      const prev = labourCostPerHour;
      const next = positiveNumber(rate);
      labourCostPerHour = next;
      changed();
      track(source.saveLabourCostPerHour(next, new Date(deps.now()).toISOString()), err => {
        deps.warn('The hourly labour cost did not sync to Firestore:', err);
        // Only if nothing newer has arrived meanwhile (another save, or the listener).
        if (labourCostPerHour === next) {
          labourCostPerHour = prev;
          changed();
        }
        say({ kind: 'rate-not-saved' });
      });
    },

    saveTargets(edits, followers = []) {
      const prev = targets;
      const next = withEdits(prev, edits);
      targets = next;
      // What each card held when the person answered: one changed since (here or on another phone) is left alone.
      const asked = new Map<string, number>();
      for (const id of followers) {
        const own = products.find(p => p.id === id)?.foodCostTarget ?? null;
        if (own !== null) asked.set(id, own);
      }
      changed();
      const write = source.saveTargets(edits, new Date(deps.now()).toISOString());
      track(write, err => {
        deps.warn('The food cost targets did not sync to Firestore:', err);
        // Only if nothing newer has arrived meanwhile (another save, or the listener).
        if (targets === next) {
          targets = prev;
          changed();
        }
        say({ kind: 'targets-not-saved' });
      });
      void write.then(() => { handToCategory(asked); }, () => undefined);
    },

    getProductHistory: productId => source.getProductHistory(productId),
  };
}

export function browserFoodcostDeps(): FoodcostDeps {
  let storage: KeyValueStorage | null = null;
  try { storage = window.localStorage; } catch { /* blocked site data */ }
  return {
    storage,
    now: () => Date.now(),
    warn: (message, detail) => console.warn(message, detail),
  };
}
