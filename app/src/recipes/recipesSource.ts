// recipesSource.ts — the Recipe catalogue's data in Firestore, and nothing else.
//
// A port of js/catalogue/firebase-catalogue.js, one function at a time as the steps of 3d need them
// (docs/parity/catalogue.md, «Proposed slices»). Steps 3d-1 to 3d-3 only READ (3d-5 writes config/labels, merge only; 3d-6 writes and
// deletes recipes and reads the suppliers and, once before a delete, config/calculator): the recipes, the
// ingredients and the label profile (config/labels), live, while the section is on screen. Behind an interface, so the store (recipesStore.ts) is a spec with a fake
// source and never needs a database to be tested.
//
// Under the open venue:
//   • recipes — one document per recipe. Read as a whole-collection live listener, attached only
//     while the section is open, never at boot (P14).
//   • config/labels — the paper, the printer and the optional blocks of a printed label (3d-3). One
//     small document; a MISSING one is not an error (no venue has it until somebody opens the label
//     Settings), so it is reported as null and the shared normalizer answers with the safe defaults.
//     ⚠️ It is config/labels and not a field on locations/{lid} (that document is written by no client).
//
// ⚠️ NO ROLE IS READ HERE, ON PURPOSE: the section gate and firestore.rules decide (P2).
//
// ⚠️ FIRESTORE COMES FROM THE SESSION'S BACKEND (`firestore()`), never from getFirestore(): its
// settings are fixed by its first use (src/firestore-access.spec.ts).

import { CONFIG_MODEL, normalizeConfig } from '@mise/shared/calculator-config';
import { mergeImportedRecipe, toCalculatorRecipe, type CatalogueRecipe, type ImportAction } from '@mise/shared/catalogue-model';
import { buildPath } from '@mise/shared/location-id';
import { PRICE_FIELDS } from '@mise/shared/price-model';
import type { Query } from 'firebase/firestore';
import type { FirestoreKit } from '../session/firebaseBackend';

// A document as the store reads it: its id beside its fields.
export type StoredDoc = { readonly id: string } & Record<string, unknown>;

// Where a snapshot came from: true when the SERVER sent it, false when it came from the browser's own
// database — which can be empty, or hold only the few recipes the Calculator once read one by one,
// because this phone never synced the whole collection. The store must be able to tell.
export interface RecipesMeta {
  readonly fromServer: boolean;
}

// A job in the print queue as the screen following it sees it.
export interface PrintJobState {
  readonly exists: boolean;
  readonly status: string | null;
  readonly error: string | null;
  // The printer itself counted the label out.
  readonly confirmed: boolean;
  readonly fromServer: boolean;
}

// What the screen hands over for a label printed anyway; `by` is the signed-in uid (the rules check it).
export interface LabelOverrideEntry {
  readonly recipeId: string;
  readonly recipeName: string;
  readonly model: 'standard' | 'logo' | 'nologo';
  readonly missing: string;
  readonly by: string;
}

// A queue write that failed WITHOUT saying whether it landed: the connection broke, or nobody answered in time. Everything
// else (refused, offline before sending, a bad job) is a plain «no».
export function maybeQueued(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string'
    && ['unavailable', 'unknown', 'deadline-exceeded', 'internal', 'aborted', 'cancelled'].includes(code.replace(/^firestore\//, ''));
}

export interface RecipesSource {
  // The recipes, live. Returns the unsubscribe at once (Firestore may still be loading).
  // ⚠️ onSnapshot does NOT resubscribe after an error; onError lets the screen say so.
  watchRecipes(
    onChange: (list: StoredDoc[], meta: RecipesMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // The ingredients, live, with every price key removed. Same contract as watchRecipes.
  watchIngredients(
    onChange: (list: StoredDoc[], meta: RecipesMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // The label profile document as stored (null when there is none), live. Same contract.
  watchLabelConfig(
    onChange: (data: Record<string, unknown> | null, meta: RecipesMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // The shop computers that report in (print-agents), live: each document carries a `lastSeenAt` heartbeat.
  // No metadata: a heartbeat is a statement about RIGHT NOW, so the answer is believed whichever way it arrived.
  watchPrintAgents(
    onChange: (list: StoredDoc[]) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // Puts a label job in the queue (print-jobs) for the shop computer to take. The job is built by
  // @mise/shared/print-queue-model; the venue stamp is applied here. REJECTS when the write cannot be made.
  // Resolves with the new job's id, so the screen can follow it. ⚠️ A rejection does not always mean «not queued»: ask
  // maybeQueued() before telling anybody to try again.
  queuePrintJob(job: Readonly<Record<string, unknown>>): Promise<string>;
  // ONE job, live, with metadata changes. «Gone» is only the server's word when `fromServer` is true. Same contract as
  // watchRecipes.
  watchPrintJob(
    id: string,
    onChange: (job: PrintJobState) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // Is the shop computer printing somebody else's label right now? It takes one job at a time, so a long batch is why a job
  // is still waiting. REJECTS when the server cannot be asked.
  printQueueBusy(): Promise<boolean>;
  // Takes a job back out of the queue, ONLY while nobody has claimed it: a transaction, so it cannot be taken from under
  // a computer that is printing it. True when it was taken back. REJECTS when the server cannot be asked (offline).
  withdrawPrintJob(id: string): Promise<boolean>;
  // The ready labels (ready-labels), live. ⚠️ ATTACHED ONLY BY THE READY-LABELS SCREENS: about 120 KB of pictures that
  // nothing else needs. Same contract as watchRecipes; read-only for every client (firestore.rules).
  watchReadyLabels(
    onChange: (list: StoredDoc[], meta: RecipesMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // Writes ONE record into label-overrides: somebody who runs the place printed a label anyway (step 1b, 30 Nov 2026). Create
  // only: no client ever updates or deletes one. The venue stamp and the server's time are applied here. Local-first on Firestore's
  // side (the promise settles when the SERVER answers; offline it waits): a refusal or a failure never stops the print (P20).
  recordLabelOverride(entry: LabelOverrideEntry): Promise<void>;
  // Merges a patch into the venue's label profile (config/labels). ⚠️ A MERGE, NEVER A WHOLE WRITE: two people can
  // have Settings open, and a whole write would take the other one's paper size with it. The venue stamp is applied
  // here. Local-first on Firestore's side (the promise settles when the SERVER answers); REJECTS when refused.
  saveLabelConfig(patch: Readonly<Record<string, unknown>>): Promise<void>;
  // The venue's recipe categories are written ONE WORD AT A TIME, as a merge of config/labels with arrayUnion / arrayRemove:
  // a phone holding an old copy of the list, or none, must never replace every word of the venue with what it happens to know
  // (the same reasoning as favouriteSuppliers in Orders). The venue stamp is applied here. Same promise contract as
  // saveLabelConfig. `removeRecipeCategoryWords` takes every stored spelling of the word, as removed in one write.
  addRecipeCategoryWord(word: string): Promise<void>;
  removeRecipeCategoryWords(words: readonly string[]): Promise<void>;
  // The logo of the «with logo» image label (label-assets/logo) as stored (null when there is none), live. Same contract
  // as watchLabelConfig. ⚠️ WATCHED ONLY BY THE SCREENS THAT SHOW IT (the label screen and the label Settings), never by
  // the section: it is tens of kilobytes that every other recipe screen has no use for (P14).
  watchLabelLogo(
    onChange: (data: Record<string, unknown> | null, meta: RecipesMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // Writes the logo WHOLE (a new picture replaces the old one, nothing of it is kept), stamped with the venue and the
  // time. Local-first on Firestore's side: the watch shows it at once; the promise settles when the SERVER answers and
  // REJECTS when refused.
  saveLabelLogo(logo: { readonly png: string; readonly width: number; readonly height: number }): Promise<void>;
  // Takes the logo away. Same promise contract.
  removeLabelLogo(): Promise<void>;
  // The suppliers, live, so the link chooser can tell two similar articles apart (their names only). Same contract
  // as watchIngredients, and as quiet when it fails (step 3d-6).
  watchSuppliers(
    onChange: (list: StoredDoc[], meta: RecipesMeta) => void,
    onError: (err: unknown) => void,
  ): () => void;
  // Creates or merges a recipe document at a known id (made on the phone by newRecipeId). ⚠️ A MERGE of the fields
  // handed over, never a whole write: the fields it is not sent (the oven loss Food cost weighed, the mixing steps)
  // stay as they are. A field handed over as null (netWeightG, shelfLifeDays) is REMOVED. The venue stamp is applied
  // here. Settles when the SERVER answers; REJECTS when refused (offline, it simply waits).
  saveRecipeDoc(id: string, data: Readonly<Record<string, unknown>>): Promise<void>;
  // Deletes a recipe document. Same promise contract.
  removeRecipeDoc(id: string): Promise<void>;
  // The Calculator's configuration (config/calculator) as stored, read ONCE, or null when there is none. Read only
  // to warn before a delete that the Calculator uses the recipe.
  getCalculatorConfig(): Promise<Record<string, unknown> | null>;
  // One person's line of the venue's roster (locations/{lid}/members/{uid}: email, first and last name), read ONCE, or
  // null when there is none or it cannot be read now (offline and not in the phone's copy). Read only by the HACCP label,
  // for the first name it prints when the venue prints «prepared by». A label, never an identity: nothing decides on it.
  readMember(uid: string): Promise<Record<string, unknown> | null>;
  // The venue's ingredient PRICES (ingredient-prices: id -> price document), read ONCE, or null when they cannot be read. Read only
  // while a recipe editor is open and only for somebody who may read Food cost (the editor asks `mayOpenFoodCost` first), to mark the
  // rows Food cost cannot price (current app ff1a2d38, item 30). ⚠️ NEVER A LISTENER AND NEVER KEPT: the section's own data layer
  // strips every price on purpose (withoutPrice), and the map this returns is held by the editor for as long as it is open, then gone.
  // QUIET: a refused or failed read is null and the editor simply draws no marks.
  readIngredientPrices(): Promise<Record<string, Record<string, unknown>> | null>;
  // LINKS a recipe to the Calculator (config/calculator) in ONE transaction on the document as the server holds it: a tab
  // linked to it is added at the end, or the tab that already stands for it (an old copy 'cat-<id>', or one linked by hand)
  // is refreshed in place and linked (owner's decision, 18 Oct 2026; the current app copies). NOT local-first —
  // a transaction needs the server; offline it REJECTS and the screen says so. `marketOrderTitle` is the translated
  // word the Calculator's normaliser gives a legacy market order (the same one the Calculator passes).
  importIntoCalculator(recipe: CatalogueRecipe, marketOrderTitle: string): Promise<ImportAction>;
}

// The recipe fields a person can EMPTY. A merge never deletes a key it is not sent, and the rules refuse a stored null,
// so an emptied box travels as a removal (js/catalogue/firebase-catalogue.js, CLEARABLE_RECIPE_FIELDS).
// ⚠️ THE LAST FOUR ARE MISE 2'S: the image label's texts (labelTexts.ts) — an emptied box removes the field, so «nothing
// typed» is never a stored empty string — and the shelf's two (@mise/shared/recipe-shelf): «no category» and «not
// archived» are NO FIELD, so a cleared category and a restore travel as removals too. `inBook` (27 Nov 2026, the allergen
// book) is the same kind of flag: only `true` is stored, so taking a product out of the book travels as a removal.
export const CLEARABLE_RECIPE_FIELDS = [
  'netWeightG', 'shelfLifeDays', 'labelName', 'labelIngredientsText', 'category', 'archived', 'haccpStorage', 'inBook',
  // The standard label's hand-written ingredients line and the fingerprint it was written from (step 1b): removed together.
  'labelIngredientsOverride', 'labelIngredientsBasis',
] as const;

// The label profile's keys a person can take away (config/labels): the HACCP list's category — «every recipe» is NO
// field, because the rules refuse an empty word. A `null` in a patch travels as a removal.
export const CLEARABLE_LABEL_CONFIG_FIELDS = ['haccpCategory'] as const;

// A new recipe's id, made on the phone (no write), so a new recipe appears at once and offline. The same shape as the
// id Firestore makes itself (20 letters and digits, from the browser's cryptographic random source): the current app's
// newRecipeId() asks the SDK for exactly that, and here the SDK may not have finished loading when Save is tapped.
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export function newRecipeId(
  random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> = bytes => crypto.getRandomValues(bytes),
): string {
  let id = '';
  while (id.length < 20) {
    // 62 × 4 = 248: a byte of 248 or more is thrown away, so every character is equally likely.
    for (const byte of random(new Uint8Array(new ArrayBuffer(40)))) {
      if (byte < 248 && id.length < 20) id += ID_ALPHABET.charAt(byte % 62);
    }
  }
  return id;
}

const RECIPES = 'recipes';
const INGREDIENTS = 'ingredients';
const CONFIG = 'config';
const LABELS_DOC = 'labels';
const LABEL_ASSETS = 'label-assets';
const LOGO_DOC = 'logo';
const PRINT_AGENTS = 'print-agents';
const PRINT_JOBS = 'print-jobs';
const LABEL_OVERRIDES = 'label-overrides';
const READY_LABELS = 'ready-labels';
// How long a print job may wait for the server's answer.
const QUEUE_ANSWER_MS = 20_000;
const SUPPLIERS = 'suppliers';
const MEMBERS = 'members';
const CALCULATOR_DOC = 'calculator';
const INGREDIENT_PRICES = 'ingredient-prices';

// A copy of the document without any of the price keys (header).
export function withoutPrice(doc: StoredDoc): StoredDoc {
  const out: Record<string, unknown> = { ...doc };
  for (const key of PRICE_FIELDS) delete out[key];
  return out as StoredDoc;
}

export function createFirestoreRecipesSource(
  firestore: () => Promise<FirestoreKit>,
  locationId: string,
): RecipesSource {
  // Throws on a venue id that could point a read anywhere else (@mise/shared/location-id).
  const recipesPath = buildPath(locationId, RECIPES);
  const ingredientsPath = buildPath(locationId, INGREDIENTS);
  const configPath = buildPath(locationId, CONFIG);
  const printAgentsPath = buildPath(locationId, PRINT_AGENTS);
  const labelAssetsPath = buildPath(locationId, LABEL_ASSETS);
  const printJobsPath = buildPath(locationId, PRINT_JOBS);
  const labelOverridesPath = buildPath(locationId, LABEL_OVERRIDES);
  const readyLabelsPath = buildPath(locationId, READY_LABELS);
  const suppliersPath = buildPath(locationId, SUPPLIERS);
  const membersPath = buildPath(locationId, MEMBERS);
  const pricesPath = buildPath(locationId, INGREDIENT_PRICES);

  // A live listener whose Firestore may not be loaded yet. The returned stop works at any moment.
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

  return {
    // ⚠️ includeMetadataChanges: without it, the server's answer that is IDENTICAL to the browser's
    // copy is never reported, and the store would never learn that the list is the server's.
    watchRecipes: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, recipesPath) as Query,
      { includeMetadataChanges: true },
      snap => onChange(
        snap.docs.map(d => ({ ...d.data(), id: d.id })),
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.error('watchRecipes failed:', err);
        onError(err);
      },
    ), onError),

    // ⚠️ A FAILURE HERE IS QUIET (warn, not error): a venue without Orders may have no ingredients, or no
    // right to read them; every linked row then reads «not declared», which is the honest answer.
    watchIngredients: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, ingredientsPath) as Query,
      { includeMetadataChanges: true },
      snap => onChange(
        snap.docs.map(d => withoutPrice({ ...d.data(), id: d.id })),
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.warn('watchIngredients failed:', err);
        onError(err);
      },
    ), onError),

    // ⚠️ QUIET TOO (warn): a refused or failed read leaves the profile the phone already holds, or the
    // safe defaults — the label screen says nothing about it, as the current app.
    watchLabelConfig: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, configPath, LABELS_DOC),
      { includeMetadataChanges: true },
      snap => onChange(
        snap.exists() ? { ...(snap.data() as Record<string, unknown>) } : null,
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.warn('watchLabelConfig failed:', err);
        onError(err);
      },
    ), onError),

    // ⚠️ QUIET (warn): a venue that has never run an agent has no documents here, and «nothing is listening» is
    // the right answer for it rather than an error. One document per shop computer, so the cost is a single read
    // at a time (P14), attached only while the section is open.
    watchPrintAgents: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, printAgentsPath) as Query,
      snap => onChange(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
      err => {
        console.warn('watchPrintAgents failed:', err);
        onError(err);
      },
    ), onError),

    // ⚠️ NOT LOCAL-FIRST, THE ONE WRITE THAT MUST NOT BE (the current app's rule, catalogue-store.js). Everything
    // else belongs to the venue and can wait for the network; a print job is a request to a machine in another
    // room, and pretending it was queued when it was not leaves somebody standing at a printer that will never
    // move. So it is awaited and it rejects, and the screen says so. The venue stamp is applied here, never by a
    // caller: the rules check `bakery` against the folder the document lands in.
    queuePrintJob: async job => {
      const kit = await firestore();
      // ⚠️ A TRANSACTION, NOT addDoc (28 Dec 2026): offline, addDoc neither lands nor fails — it waits on the device and the
      // label comes out by itself when the network returns, long after the person gave up. A transaction needs the
      // server, so offline it REJECTS and nothing is left behind.
      // ⚠️⚠️ ONE ATTEMPT ONLY. The SDK tries five times by default, and when only the ANSWER was lost the first try has
      // already queued the label: the next would queue it again, and a second one comes out by itself.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) throw Object.assign(new Error('offline'), { code: 'offline' });
      const ref = kit.fs.doc(kit.fs.collection(kit.db, printJobsPath));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          kit.fs.runTransaction(kit.db, async tx => { tx.set(ref, { ...job, bakery: locationId }); }, { maxAttempts: 1 }),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => { reject(Object.assign(new Error('no answer'), { code: 'deadline-exceeded' })); }, QUEUE_ANSWER_MS);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      return ref.id;
    },

    watchPrintJob: (id, onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, printJobsPath, id),
      { includeMetadataChanges: true },
      snap => {
        const data = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        onChange({
          exists: data !== null,
          status: typeof data?.status === 'string' ? data.status : null,
          error: typeof data?.error === 'string' ? data.error : null,
          confirmed: data?.confirmed === true,
          fromServer: !snap.metadata.fromCache,
        });
      },
      err => {
        console.warn('watchPrintJob failed:', err);
        onError(err);
      },
    ), onError),

    printQueueBusy: async () => {
      const kit = await firestore();
      const taken = await kit.fs.getDocsFromServer(kit.fs.query(
        kit.fs.collection(kit.db, printJobsPath), kit.fs.where('status', '==', 'claimed'), kit.fs.limit(1),
      ));
      return !taken.empty;
    },

    withdrawPrintJob: async id => {
      const kit = await firestore();
      const ref = kit.fs.doc(kit.db, printJobsPath, id);
      return kit.fs.runTransaction(kit.db, async tx => {
        const snap = await tx.get(ref);
        if (!snap.exists() || (snap.data() as Record<string, unknown>).status !== 'queued') return false;
        tx.delete(ref);
        return true;
      });
    },

    watchReadyLabels: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, readyLabelsPath) as Query,
      { includeMetadataChanges: true },
      snap => onChange(
        snap.docs.map(d => ({ ...d.data(), id: d.id })),
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.warn('watchReadyLabels failed:', err);
        onError(err);
      },
    ), onError),

    // The rules take exactly seven keys and check `by` against the account and `at` against the server's clock: the stamp and the
    // time go on here, after what the caller handed over (a caller cannot name another venue or another time).
    recordLabelOverride: async entry => {
      const kit = await firestore();
      await kit.fs.addDoc(kit.fs.collection(kit.db, labelOverridesPath), {
        recipeId: entry.recipeId, recipeName: entry.recipeName, model: entry.model, missing: entry.missing, by: entry.by,
        bakery: locationId, at: kit.fs.serverTimestamp(),
      });
    },

    // The rules check `bakery` against the folder the document lands in, so the stamp is applied here, after the
    // patch (a caller cannot name another venue). `merge: true` keeps every field this build does not know about.
    saveLabelConfig: async patch => {
      const kit = await firestore();
      const out: Record<string, unknown> = { ...patch };
      for (const key of CLEARABLE_LABEL_CONFIG_FIELDS) {
        if (key in out && out[key] === null) out[key] = kit.fs.deleteField();
      }
      await kit.fs.setDoc(kit.fs.doc(kit.db, configPath, LABELS_DOC), { ...out, bakery: locationId }, { merge: true });
    },

    // ⚠️ arrayUnion / arrayRemove ON THE ONE WORD, merged, stamped like saveLabelConfig: see the interface.
    addRecipeCategoryWord: async word => {
      const kit = await firestore();
      await kit.fs.setDoc(
        kit.fs.doc(kit.db, configPath, LABELS_DOC),
        { recipeCategories: kit.fs.arrayUnion(word), bakery: locationId },
        { merge: true },
      );
    },

    removeRecipeCategoryWords: async words => {
      const kit = await firestore();
      await kit.fs.setDoc(
        kit.fs.doc(kit.db, configPath, LABELS_DOC),
        { recipeCategories: kit.fs.arrayRemove(...words), bakery: locationId },
        { merge: true },
      );
    },

    // ⚠️ QUIET (warn), like the label profile: a refused or failed read is a label that says its logo is missing.
    watchLabelLogo: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.doc(kit.db, labelAssetsPath, LOGO_DOC),
      { includeMetadataChanges: true },
      snap => onChange(
        snap.exists() ? { ...(snap.data() as Record<string, unknown>) } : null,
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.warn('watchLabelLogo failed:', err);
        onError(err);
      },
    ), onError),

    // The rules take exactly these keys; the stamp and the time are applied here, after what the caller handed over.
    saveLabelLogo: async logo => {
      const kit = await firestore();
      await kit.fs.setDoc(kit.fs.doc(kit.db, labelAssetsPath, LOGO_DOC), {
        png: logo.png, width: logo.width, height: logo.height, updatedAt: new Date().toISOString(), bakery: locationId,
      });
    },

    removeLabelLogo: async () => {
      const kit = await firestore();
      await kit.fs.deleteDoc(kit.fs.doc(kit.db, labelAssetsPath, LOGO_DOC));
    },

    // ⚠️ QUIET (warn), like the ingredients: a venue without Orders has no suppliers, and the chooser then simply shows
    // no supplier beside an article.
    watchSuppliers: (onChange, onError) => listen(kit => kit.fs.onSnapshot(
      kit.fs.collection(kit.db, suppliersPath) as Query,
      { includeMetadataChanges: true },
      snap => onChange(
        snap.docs.map(d => ({ ...d.data(), id: d.id })),
        { fromServer: !snap.metadata.fromCache },
      ),
      err => {
        console.warn('watchSuppliers failed:', err);
        onError(err);
      },
    ), onError),

    // The stamp goes on LAST, so a caller cannot name another venue; `id` is never a field (the rules' closed key list
    // would refuse the whole save).
    saveRecipeDoc: async (id, data) => {
      const kit = await firestore();
      const out: Record<string, unknown> = { ...data };
      delete out.id;
      for (const key of CLEARABLE_RECIPE_FIELDS) {
        if (key in out && out[key] === null) out[key] = kit.fs.deleteField();
      }
      await kit.fs.setDoc(kit.fs.doc(kit.db, recipesPath, id), { ...out, bakery: locationId }, { merge: true });
    },

    removeRecipeDoc: async id => {
      const kit = await firestore();
      await kit.fs.deleteDoc(kit.fs.doc(kit.db, recipesPath, id));
    },

    // ⚠️ A TRANSACTION, NOT LOCAL-FIRST (js/catalogue/import-to-calculator.js + updateConfigInTransaction): the whole
    // document is rewritten, so it is read AGAIN inside the transaction, where Firestore re-reads and retries on a
    // conflict — a concurrent Calculator save is never undone, and the recipe merges into what the SERVER holds now,
    // not into what this phone last saw (the update function runs once per attempt and keeps nothing between them).
    // ⚠️ configRev IS BUMPED (the server's + 1) so a Calculator save that loaded the old revision notices (its
    // reconcileConfigWrite) and keeps the cat-* recipe instead of overwriting it.
    // ⚠️ THE KEYS ARE normalizeConfig's, the closed list the rules accept and the Calculator's own saveConfig writes;
    // configModel and the venue stamp come LAST, after the spread, so whatever normalizeConfig carried the document
    // leaves with this build's shape number and the folder it is written to (never a venue named by a caller).
    importIntoCalculator: async (recipe, marketOrderTitle) => {
      const kit = await firestore();
      const ref = kit.fs.doc(kit.db, configPath, CALCULATOR_DOC);
      return kit.fs.runTransaction(kit.db, async tx => {
        const snap = await tx.get(ref);
        const raw = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        const merged = mergeImportedRecipe(normalizeConfig(raw, marketOrderTitle), toCalculatorRecipe(recipe), recipe.ingredients);
        // A tab already linked to this recipe: nothing to write, and the revision is not bumped (a Calculator save in the air
        // would otherwise be told to reload for no reason).
        if (merged.action === 'already') return merged.action;
        const configRev = (Number(raw?.configRev) || 0) + 1;
        tx.set(ref, { ...normalizeConfig(merged.config, marketOrderTitle), configRev, configModel: CONFIG_MODEL, bakery: locationId });
        return merged.action;
      });
    },

    getCalculatorConfig: async () => {
      const kit = await firestore();
      const snap = await kit.fs.getDoc(kit.fs.doc(kit.db, configPath, CALCULATOR_DOC));
      return snap.exists() ? { ...(snap.data() as Record<string, unknown>) } : null;
    },

    // ⚠️ QUIET: a roster line that cannot be read is a box left for the person to fill, never an error on a label screen.
    readMember: async uid => {
      try {
        const kit = await firestore();
        const snap = await kit.fs.getDoc(kit.fs.doc(kit.db, membersPath, uid));
        return snap.exists() ? { ...(snap.data() as Record<string, unknown>) } : null;
      } catch (err) {
        console.warn('readMember failed:', err);
        return null;
      }
    },

    // ⚠️ ONE-SHOT getDocs, NOT A LISTENER (js/catalogue/editor-prices.js): the editor is open for minutes, and a listener opened here
    // would have to be closed by somebody. COST (P14): one read per priced ingredient each time a recipe editor is opened — nothing
    // while the catalogue is merely browsed. The log carries the error code only: no data, no message text.
    readIngredientPrices: async () => {
      try {
        const kit = await firestore();
        const snap = await kit.fs.getDocs(kit.fs.collection(kit.db, pricesPath) as Query);
        // ⚠️ MISE 2 IMPROVEMENT over the current app (frozen): an answer served from the local cache is «no answer». Offline, an empty
        // or stale cache would read as «no price anywhere» and cross out every linked row; no marks at all is the honest picture.
        if (snap.metadata.fromCache === true) return null;
        const prices: Record<string, Record<string, unknown>> = {};
        snap.docs.forEach(d => { prices[d.id] = { ...(d.data() as Record<string, unknown>) }; });
        return prices;
      } catch (err) {
        console.warn('readIngredientPrices failed:', (err as { code?: unknown } | null)?.code ?? 'unknown');
        return null;
      }
    },
  };
}
