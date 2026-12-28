// recipesStore.ts — the Recipe catalogue's recipes for one venue, and the two per-device memories the
// list and the recipe screen keep: how often each recipe was opened, and a batch calculated for it.
//
// A port of the recipe half of js/catalogue/catalogue-store.js, decision for decision, as plain
// TypeScript with no React and no Firebase in it: the source (recipesSource.ts) and the browser
// (deps) are injected, so every trap below is a spec with fakes (recipesStore.spec.ts). Screens read
// it through RecipesContext.tsx. Steps 3d-1 to 3d-3 only read (recipes, then the ingredients the
// allergen gate looks rows up in, then the label profile the label screen lays the paper out with);
// the label profile's writes came with 3d-5, and 3d-6 writes recipes (save, delete — local-first, rolled
// back when refused) and watches the suppliers the link chooser names.
//
// It says nothing in words: a failure is a RecipesMessage, and the screen puts it in the person's
// language.
//
// ⚠️ TWO DIFFERENCES FROM THE ORIGINAL, ON PURPOSE (docs/parity/catalogue.md):
//   • an EMPTY answer from the browser's own database is not believed over a local copy that had
//     recipes (the Pastries' trap: that database can be empty because this phone never synced it),
//     nor, before the server's first answer, one that lacks a recipe the copy holds;
//   • the open counts and the remembered batches are pruned only on the SERVER's word: an answer from
//     the browser's own database can hold just the few recipes the Calculator read one by one, and
//     pruning on it would throw away the counts of every other recipe for good.
// The same two rules hold for the INGREDIENTS (3d-2): an empty or shrunken answer from the browser's
// own database would turn every linked row into «not declared» or «deleted ingredient» — the safe
// direction for a label, but a false alarm on every recipe screen.
//
// ⚠️ THE INGREDIENTS FAIL QUIETLY (parity item 13): a venue without Orders may have none or no right to
// read them; every linked row then reads «not declared», the honest answer. No message, only a warning
// in the console — and the wait ends, so a screen never waits for them for ever.

import {
  calculatorImportKind, isScaledEntryFresh,
} from '@mise/shared/catalogue-model';
import type { CalculatorImportKind, CatalogueRecipe, ImportAction } from '@mise/shared/catalogue-model';
import { normalizeEndNote, normalizeSteps, ridOf, withRowIds } from '@mise/shared/guided-model';
import { categoryKey, isArchivedRecipe, normalizeRecipeCategories, recipesHoldingWord, removeCategory, storedCategoryOf } from '@mise/shared/recipe-shelf';
import type { KeyValueStorage } from '../session/backend';
import { isInBook, LABEL_OVERRIDE_FIELDS, LABEL_TEXT_FIELDS, normalizeStoredRecipe, normalizeStoredRecipes } from './labelTexts';
import { recipeDataOf } from './recipeDocument';
import { newRecipeId, withoutPrice } from './recipesSource';
import type { LabelOverrideEntry, RecipesMeta, RecipesSource, StoredDoc } from './recipesSource';

// A rename waits this long for the database before the screen stops waiting (a write that never answers: a stalled connection).
export const RENAME_SOFT_MS = 20_000;

// The rename that is in the air. `haccpMoves`: the HACCP list's choice was the old word when it began (the overlay on snapshots touches
// the HACCP choice only then). `late`: the soft timeout passed. `stopped`: the store was stopped. Either way the steps still running
// change nothing on the phone any more.
type RenameInAir = {
  readonly oldWord: string;
  readonly word: string;
  readonly ids: ReadonlySet<string>;
  readonly haccpMoves: boolean;
  late: boolean;
  stopped: boolean;
};

// A rename whose writes did not answer in time: the screen stops waiting and says so; the writes may still land.
export class RenameNotConfirmed extends Error {
  constructor() {
    super('The category rename was not confirmed.');
    this.name = 'RenameNotConfirmed';
  }
}

// A rename that was only partly accepted: the new word is on the list, some recipes hold it, and the old word is still there too.
export class RenameNotFinished extends Error {
  constructor() {
    super('The category rename was not finished.');
    this.name = 'RenameNotFinished';
  }
}

// ⚠️ THE CURRENT APP'S KEYS, WITH THEIR MEANING (both apps share one origin): either app paints from
// the other's copy, so the recipes are stored NORMALISED, by the ported normaliser, as the current
// app stores them. Not under KEEP_PREFIXES, so a venue switch wipes them (the venue is not in the key).
export const RECIPES_KEY = 'catalogue-recipes';
// { recipeId: openCount } — «most used first», per device, never written to the database.
export const USAGE_KEY = 'catalogue-usage';
// { recipeId: { target: grams, ts: ms } } — a calculated batch stays shown until Clear or 12 hours.
export const SCALED_KEY = 'catalogue-scaled';
// The ingredient documents as a JSON ARRAY (`{ id, … }`, every price key removed), read back into an
// id → document map, as js/catalogue/catalogue-store.js does.
export const INGREDIENTS_KEY = 'catalogue-ingredients';
// The label profile document AS STORED (config/labels), or JSON null when the venue has none.
// ⚠️ THE CURRENT APP DOES NOT WRITE THAT null: for «no document» it REMOVES the key. So «the venue has
// none» survives only while Mise 2 is the last app to have heard the answer; after a visit to the current
// app it reads as «never told», and an offline Mise 2 then waits for the paper instead of using the
// defaults — the safe direction (no Print on a paper nobody confirmed), accepted on purpose. The current
// app reads Mise 2's "null" as null, which is the same answer. ⚠️ CACHED for the reason the current app gives: a label is printed
// at the counter, and a phone that has lost the network must still know what size paper this venue
// uses. Stored raw, never normalised: label-template-model's normalizer is the one place that decides
// what a missing or corrupt field means, in both apps.
export const LABEL_CONFIG_KEY = 'catalogue-label-config';
// The supplier documents as a JSON ARRAY, read back into an id → document map, as the current app does: only the
// names matter (the link chooser tells two similar articles apart by them).
export const SUPPLIERS_KEY = 'catalogue-suppliers';

// How long a delete waits to learn whether the recipe was imported into the Calculator (parity item 83): a slow or
// offline read never blocks a delete, it simply does not warn.
export const IMPORT_CHECK_MS = 2500;

// What a save is handed: the editor's cleaned working copy. `id` is null (or absent) for a new recipe. Every row is
// written as it comes (its link and its row id included); the store mints the row ids that are missing.
export interface RecipeToSave {
  readonly id?: string | null;
  readonly name: string;
  readonly ingredients: readonly Readonly<Record<string, unknown>>[];
  readonly netWeightG?: unknown;
  readonly shelfLifeDays?: unknown;
  // The mixing procedure and its closing message, as the working copy carries them. ⚠️ SENT ONLY WHEN THE RECIPE IS NEW
  // (no copy of it is held): a DUPLICATE starts with its original's procedure. For an existing recipe they are ignored here
  // and stay as stored (KEPT_FIELDS), whatever the working copy holds: their editor is the steps editor.
  readonly steps?: unknown;
  readonly endNote?: unknown;
  // The image label's two texts (labelTexts.ts): a string as typed (empty = take the field away), or undefined when a
  // caller leaves them out — then they are not sent and stay as stored. ⚠️ THE EDITOR NEVER LEAVES THEM OUT: its
  // cleanWorking hands back the texts it opened with (stored values pass through), so an untouched editor re-sends them as
  // they were when opened, exactly like the name and the ingredients.
  readonly labelName?: unknown;
  readonly labelIngredientsText?: unknown;
  // The HACCP label's storage text (labelTexts.ts), with the same life as the two above.
  readonly haccpStorage?: unknown;
  // The category word chosen (the shelf, @mise/shared/recipe-shelf): a word, '' for «no category» (a removal), or undefined
  // when the save does not touch it — then it is not sent and stays as stored. ⚠️ THE EDITOR SENDS IT ONLY WHEN THE PERSON
  // MOVED THE CHOICE (or for a new recipe): a recipe filed under a word taken off the list shows «no category» in the editor,
  // and an untouched save must not remove the word — it comes back if the word is put back on the list. The archived flag
  // is never part of a save: archiving is its own action (setArchived), for whoever runs the place.
  readonly category?: unknown;
}

// What the steps editor saves (step 3d-8): the procedure and its closing message, as typed (the store normalises
// them), the recipe's name for a refusal's sentence, and `rows` — the recipe's rows as the editor copied them, with
// the row ids it minted for rows that had none (a step can only name a row by its id).
export interface ProcedureToSave {
  readonly id: string;
  readonly name: string;
  readonly steps: readonly unknown[];
  readonly endNote: string;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
}

// The fields a save never sends, and that the local copy keeps from the version before it until the next snapshot:
//   • the oven loss and its two weighings — Food cost weighs them on a product's recipe line (13 Sep 2026), and a copy
//     read before the weighing and saved after would silently undo it (the current app's rule);
//   • the mixing procedure and its closing message — NEW IN MISE 2: their editor is step 3d-8, so this one never
//     changes them, and a merge that does not send them leaves them exactly as stored (the current app rewrites them
//     on every save from the copy it read).
const KEPT_FIELDS = ['lossPct', 'rawGrams', 'cookedGrams', 'steps', 'endNote'] as const;

export type RecipesMessage =
  // The recipes' live stream died: what is on screen may be old.
  | { readonly kind: 'recipes-stream-broken' }
  // A save the database refused: the change has been taken back. `name` is what was typed (may be empty).
  | { readonly kind: 'recipe-not-saved'; readonly name: string }
  // A delete the database refused: the recipe is back.
  | { readonly kind: 'recipe-not-deleted' }
  // An archive (`archived` true) or a restore (false) the database refused: the recipe is back where it was.
  | { readonly kind: 'recipe-not-archived'; readonly name: string; readonly archived: boolean }
  // The allergen book's products the database refused (the choices are kept in memory: refusedBookChoices).
  | { readonly kind: 'book-not-saved' };

export interface ScaledEntry {
  readonly target: number;
  readonly ts: number;
  // Present only for a batch worked out from one row's amount («Calculate from this ingredient», Mise 2 only, 14 Nov 2026).
  readonly by?: ScaledBy;
}

// The row a batch was worked out from: its key (shared/row-actions-model `rowKeysOf`: the linked record or the typed name, so a live
// change that adds a row above it still finds it) and the amount typed for it, in the row's own unit.
// ⚠️ THE SAME KEY AND SHAPE AS THE CURRENT APP'S (`catalogue-scaled`, `{ target, ts }`), WITH ONE EXTRA FIELD: the current app reads
// `target` and `ts` only and keeps the entry whole, so it shows such a batch by its total; a batch it calculates itself replaces
// the entry, without `by`.
// ⚠️ THE UNIT IS PART OF THE AMOUNT: «1000» means nothing without it. When the row's unit has changed since (a colleague tidied
// Sugar 800 g into 0.8 kg), the typed number would be read in the new unit and the batch would jump a thousandfold; the screen then
// falls back to the total remembered (recipeScale `resolveScale`). An entry written without a unit is dropped for the same reason.
export interface ScaledBy {
  readonly key: string;
  readonly amount: number;
  readonly unit: string;
}

export interface RecipesSnapshot {
  // Normalised, in the order the database gave them (the list sorts them itself).
  readonly recipes: readonly CatalogueRecipe[];
  // Whether the list can be shown: the local copy existed, or a believable answer came (or the
  // stream failed). Until then the list says «Loading…» and an address cannot open its recipe.
  readonly recipesLoaded: boolean;
  // Whether the SERVER has answered once: only then is «this recipe no longer exists» the truth.
  readonly recipesFromServer: boolean;
  // The live stream died (no resubscribe): the screen may say that what it shows may be old.
  readonly streamBroken: boolean;
  // The ingredients by id — what the allergen gate looks a linked row up in. NO PRICE KEYS (header).
  readonly ingredients: Readonly<Record<string, StoredDoc>>;
  // Whether the ingredients can be judged: the local copy existed, a believable answer came, or their
  // stream failed (quietly). Until then no allergen verdict may be drawn — every row would read «not
  // declared» only because nothing has arrived.
  readonly ingredientsLoaded: boolean;
  // The ingredients' stream failed and NOTHING was ever held (no copy, no answer): every linked row
  // then looks «linked to an ingredient that no longer exists», which is untrue — the screens say
  // once that the list could not be read instead. Still no answer: the verdict stays «not declared».
  readonly ingredientsUnreadable: boolean;
  readonly usage: Readonly<Record<string, number>>;
  readonly scaled: Readonly<Record<string, ScaledEntry>>;
  // The label profile document as stored, or null (none). The screen normalises it.
  readonly labelConfig: Readonly<Record<string, unknown>> | null;
  // Whether the paper is KNOWN: the local copy existed (a document, or the word that there is none), a
  // believable answer came, or the stream failed (then the defaults, as the current app). Until then
  // a label cannot be laid out honestly — the defaults could be the wrong paper.
  readonly labelConfigKnown: boolean;
  // Whether the SERVER has answered about the label profile once. ⚠️ THE CATEGORY LIST IS WRITTEN WHOLE: a list edited from a
  // cached copy (another manager added a word since, or this phone is offline) would write that word away, so the Settings
  // card writes only after this is true.
  readonly labelConfigFromServer: boolean;
  // The venue's recipe categories (config/labels.recipeCategories, normalised by @mise/shared/recipe-shelf), in the order
  // stored — the screens sort them for reading. [] when there are none, and until the label profile is known.
  readonly categories: readonly string[];
  // A rename of a category is in the air (renameRecipeCategory): the words and recipes show as the rename will leave them, and no
  // snapshot that still holds the old word is adopted meanwhile.
  readonly renaming: boolean;
  // The shop computers that report in (print-agents), as the last answer left them; [] until one comes, and
  // after a failure. ⚠️ NEVER WRITTEN TO STORAGE BY THE APP, NOR READ FROM IT: a heartbeat is a statement about
  // RIGHT NOW. Firestore's own offline cache can still replay the last print-agents document to a phone that
  // opens offline; what bounds that is the 12-minute stale limit in printerPresence (the current app's rule,
  // catalogue-store.js), so an old beat is never believed for long.
  readonly printAgents: readonly StoredDoc[];
  // The suppliers by id (only the names matter), for the link chooser. {} until they arrive, and after a quiet failure.
  readonly suppliers: Readonly<Record<string, StoredDoc>>;
}

export interface RecipesDeps {
  // localStorage, or null when the browser will not give it (then nothing is remembered).
  readonly storage: KeyValueStorage | null;
  now(): number;
  warn(message: string, detail?: unknown): void;
}

export interface RecipesStore {
  getSnapshot(): RecipesSnapshot;
  subscribe(listener: () => void): () => void;
  onMessage(listener: (message: RecipesMessage) => void): () => void;
  // Starts the listener; stop() ends it. Safe to call start → stop → start (React's development mode
  // does exactly that).
  start(): void;
  stop(): void;
  // A recipe was OPENED by a person (not redrawn by the app): one more for «most used first».
  bumpUsage(id: string): void;
  // The batch remembered for a recipe on this device, in grams, or null (none, or older than 12 h).
  scaledTarget(id: string): number | null;
  // The row the remembered batch was worked out from, or null (a batch typed in grams, none, or older than 12 h).
  scaledBy(id: string): ScaledBy | null;
  // Remembers a calculated batch (grams > 0), stamped now, and — for «Calculate from this ingredient» — the row it came from.
  // Anything else is ignored; a batch set without `by` forgets the row.
  setScaledTarget(id: string, grams: number, by?: ScaledBy): void;
  // Forgets it (Clear).
  clearScaledTarget(id: string): void;
  // Puts a label job in the shop computer's queue. ⚠️ NOT LOCAL-FIRST: it rejects when the write cannot be made,
  // and the caller says so (the source explains why). Nothing is remembered here.
  queuePrintJob: RecipesSource['queuePrintJob'];
  // Following one job, and taking it back while nobody has claimed it: straight through to the source (labels/usePrintJob).
  watchPrintJob: RecipesSource['watchPrintJob'];
  printQueueBusy: RecipesSource['printQueueBusy'];
  withdrawPrintJob: RecipesSource['withdrawPrintJob'];
  // The ready labels, straight through: watched only by their own screens, never by the store, and never copied into
  // storage (Firestore's offline cache already holds what was read).
  watchReadyLabels: RecipesSource['watchReadyLabels'];
  // Writes the record of a label printed anyway (label-overrides), LOCAL-FIRST in the sense that nothing waits for it: it returns
  // at once, and a failed or refused write is only a warning in the log, never a message and never a stop to the print (P20).
  recordLabelOverride(entry: LabelOverrideEntry): void;
  // Stores the standard label's hand-written ingredients line with the fingerprint it was written from, or (null) takes both away,
  // LOCAL-FIRST like setArchived: the two fields travel ALONE, as a merge. A refusal puts the recipe back as it was and says
  // `recipe-not-saved` and calls `onRefused`, so the screen can give back the text that was typed (P20). Returns false, and writes
  // nothing, when the recipe is not held.
  saveLabelOverride(id: string, change: { readonly text: string; readonly basis: string } | null, onRefused?: () => void): boolean;
  // One person's line of the venue's roster, straight through to the source (never rejects, null when unreadable). Read once by
  // the HACCP label for the first name it prints; nothing is remembered here.
  readMember: RecipesSource['readMember'];
  // The ingredient prices, read once, straight through to the source (never rejects, null when unreadable). ⚠️ NEVER REMEMBERED HERE:
  // the store's own copy has no price in it, by design; the recipe editor holds the answer while it is open and no longer.
  readIngredientPrices: RecipesSource['readIngredientPrices'];
  // Changes some fields of the label profile (config/labels), LOCAL-FIRST: the store's copy and the phone's copy
  // change at once and the snapshot is announced, then the source is asked. Resolves when the database has taken
  // the change. On a refusal the keys of THIS patch are put back to what they were just before it (except a key a
  // later patch has set since) and the promise rejects, so the screen can say so.
  saveLabelProfile(patch: Readonly<Record<string, unknown>>): Promise<void>;
  // The image label's logo (label-assets/logo), straight through to the source: watched by the screens that show it, for
  // as long as they are on screen (useLabelLogo.ts), never by the store — and never copied into storage (tens of
  // kilobytes; Firestore's own offline cache already holds the last one read).
  watchLabelLogo: RecipesSource['watchLabelLogo'];
  saveLabelLogo: RecipesSource['saveLabelLogo'];
  removeLabelLogo: RecipesSource['removeLabelLogo'];
  // Saves a recipe, LOCAL-FIRST: the list changes at once (and the phone's copy), then the database is asked. Returns
  // the recipe's id at once (a new one is made on the phone). Never waits for the network. A REFUSED write takes the
  // change back (the version before it, or no recipe at all for a new one) and says so with a RecipesMessage.
  saveRecipe(recipe: RecipeToSave): string;
  // Resolves true when the SERVER has acknowledged that recipe's last save (offline: whenever it comes back), false when it was refused.
  whenWritten(id: string): Promise<boolean>;
  // Deletes a recipe, LOCAL-FIRST, with its open count and its remembered batch. A refused delete puts it back and
  // says so.
  deleteRecipe(id: string): void;
  // Archives (true) or restores (false) a recipe, LOCAL-FIRST like a save, as a merge of the flag ALONE (a restore removes
  // it). A refusal puts the recipe back as it was and says `recipe-not-archived`. Returns false, and writes nothing, when the
  // recipe is not held or is already where it was asked to go. The rules let only an owner or a manager move the flag.
  setArchived(id: string, archived: boolean): boolean;
  // Puts recipes in the allergen book (`inBook` true) or takes them out (the field removed), LOCAL-FIRST like setArchived. Only
  // a change that differs from what is held is written, each as a merge of the flag ALONE (its own saveRecipeDoc call).
  // Resolves true when every write was accepted; when any is refused it puts those recipes back, keeps the refused choices in memory (refusedBookChoices), says `book-not-saved` and resolves
  // false. Offline the promise simply waits: nobody awaits it to leave a screen. The rules let only an owner or a manager
  // move the flag.
  saveBookChoices(changes: ReadonlyArray<{ readonly id: string; readonly inBook: boolean }>): Promise<boolean>;
  // The allergen book choices the database refused and this store still remembers (id → wanted state), for as long as the
  // section is open; empty when none. A plain getter.
  refusedBookChoices(): ReadonlyMap<string, boolean>;
  // Forgets them: the pencil screen has laid them into its working copy, so they come back once and not for ever.
  forgetRefusedBookChoices(): void;
  // Adds (or takes off) ONE word of the venue's list of recipe categories (config/labels.recipeCategories), LOCAL-FIRST: the
  // list changes at once, offline too (the promise stays pending until the network is back; nothing waits for it), then the
  // source is asked to arrayUnion / arrayRemove that word alone. ⚠️ A REFUSAL PUTS BACK ONLY THAT WORD, on the list as it is
  // by then — another word added meanwhile stays — and the promise REJECTS. Taking a word off sends every stored spelling of
  // it (the same categoryKey). The recipes filed under a word taken off are NOT rewritten (they read as «no category» until
  // the word comes back). The categories stay OUT of the label profile's per-key log (saveLabelProfile), so a refused label
  // patch never undoes a word and a refused word never undoes a label setting.
  addRecipeCategory(word: string): Promise<void>;
  removeRecipeCategory(word: string): Promise<void>;
  // Renames a word (the Ricettario's «Categories» dialog), LOCAL-FIRST: the new spelling takes the old one's place on the list and
  // EVERY recipe holding the old word (archived ones too, and the HACCP list's choice when it is that word) is filed under the new
  // one at once. Then, each step waiting for the one before: the source writes the new word (arrayUnion; refused → everything is
  // put back and the promise rejects), then every recipe's `category` ALONE (a merge each, never the recipe) and `haccpCategory`,
  // and only when all of those were accepted takes the old spellings off the list. Some refused → BOTH words stay on the list (no
  // recipe lands in «No category»), only the refused recipes go back, and the promise rejects with RenameNotFinished. The caller
  // has already checked the name (renameCategory).
  renameRecipeCategory(oldWord: string, newWord: string): Promise<void>;
  // Saves a recipe's mixing procedure (steps + closing message), LOCAL-FIRST like saveRecipe, as a MERGE of those two
  // fields only — plus the ingredient rows when some row had no id yet (see the method). An empty procedure is saved
  // as empty, which deletes it. A refusal puts the version before it back and says `recipe-not-saved`. Returns false,
  // and writes nothing, when the recipe is not held (deleted meanwhile).
  saveProcedure(procedure: ProcedureToSave): boolean;
  // How the Calculator stands to the recipe: 'linked' (a tab follows it live), 'copy' (an old import that stays on its
  // own) or null (neither): config/calculator read once, raced against IMPORT_CHECK_MS. Never rejects: a slow, offline
  // or refused read answers null.
  calculatorImportOf(id: string): Promise<CalculatorImportKind | null>;
  // Links a recipe to the Calculator (a transaction on the server: NOT local-first). Resolves with what was done and
  // counts the recipe as used (the current app does: opening a recipe and importing it are both use); REJECTS when the
  // write cannot be made, and counts nothing.
  importIntoCalculator(recipe: CatalogueRecipe, marketOrderTitle: string): Promise<ImportAction>;
}

// A row as Firestore will take it: a key holding `undefined` makes the whole write throw, so it is left out.
function withoutUndefined(row: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row ?? {})) if (value !== undefined) out[key] = value;
  return out;
}

// A map read back from storage: a plain object, or nothing (corrupt, an array, a number…).
function asMap(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asUsage(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, count] of Object.entries(asMap(value))) {
    if (typeof count === 'number' && Number.isFinite(count) && count > 0) out[id] = count;
  }
  return out;
}

// A stored ingredient list → id → document, the price keys dropped (a copy written by an older app).
function asIngredients(value: unknown): Record<string, StoredDoc> {
  const out: Record<string, StoredDoc> = {};
  if (!Array.isArray(value)) return out;
  for (const item of value) {
    if (item && typeof item === 'object' && typeof (item as StoredDoc).id === 'string' && (item as StoredDoc).id) {
      out[(item as StoredDoc).id] = withoutPrice(item as StoredDoc);
    }
  }
  return out;
}

// A stored label profile: a plain object, or null for anything else (none, corrupt, an array…).
function asLabelConfig(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : null;
}

// A row a batch came from as stored, or null: a key, a positive, finite amount and the unit it was typed in, nothing else.
function asScaledBy(value: unknown): ScaledBy | null {
  const by = asMap(value);
  return typeof by.key === 'string' && by.key !== '' && typeof by.amount === 'number' && Number.isFinite(by.amount) && by.amount > 0
    && typeof by.unit === 'string' && by.unit !== ''
    ? { key: by.key, amount: by.amount, unit: by.unit } : null;
}

function asScaled(value: unknown): Record<string, ScaledEntry> {
  const out: Record<string, ScaledEntry> = {};
  for (const [id, entry] of Object.entries(asMap(value))) {
    const e = asMap(entry);
    if (typeof e.target !== 'number' || typeof e.ts !== 'number') continue;
    const by = asScaledBy(e.by);
    out[id] = by === null ? { target: e.target, ts: e.ts } : { target: e.target, ts: e.ts, by };
  }
  return out;
}

export function createRecipesStore(source: RecipesSource, deps: RecipesDeps): RecipesStore {
  // A corrupt or unavailable copy reads as «none»; the listener fills it in.
  function readJson(key: string): unknown {
    try {
      const raw = deps.storage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  // The stored text, or undefined when there is none (or storage refuses).
  function readRaw(key: string): string | undefined {
    try {
      return deps.storage?.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  }
  // Parsed, or undefined when the text is not JSON (a corrupt copy is no answer).
  function parseOr(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  function writeJson(key: string, value: unknown): void {
    try {
      deps.storage?.setItem(key, JSON.stringify(value));
    } catch {
      // Storage full or blocked: the copy in memory still works this session.
    }
  }

  const bootRecipes = readJson(RECIPES_KEY);
  // ⚠️ ONLY A COPY THAT SAYS «NO RECIPES» MAY LET AN EMPTY CACHED ANSWER STAND (see believable()).
  const bootSaidNone = Array.isArray(bootRecipes) && bootRecipes.length === 0;

  // How each recipe's last save ended, by id: true once the SERVER acknowledged it, false when it was refused (whenWritten).
  const writes = new Map<string, Promise<boolean>>();
  let recipes: readonly CatalogueRecipe[] = normalizeStoredRecipes(bootRecipes);
  let recipesLoaded = Array.isArray(bootRecipes);
  let recipesFromServer = false;
  let streamBroken = false;
  const bootIngredients = readJson(INGREDIENTS_KEY);
  const bootSaidNoIngredients = Array.isArray(bootIngredients) && bootIngredients.length === 0;
  let ingredients: Readonly<Record<string, StoredDoc>> = asIngredients(bootIngredients);
  let ingredientsLoaded = Array.isArray(bootIngredients);
  let ingredientsFromServer = false;
  let ingredientsUnreadable = false;
  // ⚠️ «THE KEY HOLDS null» AND «THERE IS NO KEY» ARE TWO ANSWERS: the first is a copy saying the venue
  // has no label profile (the defaults are right), the second is a phone that has never been told.
  const bootLabelRaw = readRaw(LABEL_CONFIG_KEY);
  const bootLabel = bootLabelRaw === undefined ? undefined : parseOr(bootLabelRaw);
  let labelConfig: Record<string, unknown> | null = asLabelConfig(bootLabel);
  let labelConfigKnown = bootLabel === null || labelConfig !== null;
  let labelConfigFromServer = false;
  // The label profile's local writes (saveLabelProfile): a running number per patch, and which patch last set each key.
  let labelPatchNumber = 0;
  // Per key, while some patch on it is still in the air: the value it held before the first of them (`base`, the
  // confirmed one) and every patch's value with how it ended.
  type KeyEntry = { n: number; value: unknown; state: 'pending' | 'ok' | 'refused' };
  // The allergen book choices the database refused (id → wanted state), kept for as long as the store lives.
  const refusedBook = new Map<string, boolean>();
  const labelKeyLog = new Map<string, { base: { had: boolean; value: unknown }; entries: KeyEntry[] }>();
  // Whether the venue had no label document when the first patch in the air was made.
  let labelNoneBeforeLog = false;
  let printAgents: readonly StoredDoc[] = [];
  let suppliers: Readonly<Record<string, StoredDoc>> = asIngredients(readJson(SUPPLIERS_KEY));
  // The counts are kept even when a corrupt entry is dropped: they are a nicety, not data.
  let usage: Readonly<Record<string, number>> = asUsage(readJson(USAGE_KEY));
  let scaled: Readonly<Record<string, ScaledEntry>> = asScaled(readJson(SCALED_KEY));

  const listeners = new Set<() => void>();
  const messageListeners = new Set<(message: RecipesMessage) => void>();
  let stops: Array<() => void> = [];
  let started = false;

  // The categories are worked out again only when the label profile object changes, so a snapshot about something else keeps
  // the same list (a screen that depends on it is not redrawn for nothing).
  let categoriesOf: Record<string, unknown> | null | undefined;
  let categories: readonly string[] = [];
  // The rename in the air, if any: the old word (to be swapped out of every snapshot), the new one and the recipes it moves.
  let renaming: RenameInAir | null = null;
  // The last snapshots of the database as they came, WITHOUT the rename laid over them: what the state is re-derived from when the rename
  // ends. undefined / null: none yet.
  let rawRecipes: typeof recipes | null = null;
  let rawLabel: Record<string, unknown> | null | undefined;

  let snapshot: RecipesSnapshot = build();

  function build(): RecipesSnapshot {
    if (categoriesOf !== labelConfig) {
      categoriesOf = labelConfig;
      categories = normalizeRecipeCategories(labelConfig?.recipeCategories);
    }
    return { recipes, recipesLoaded, recipesFromServer, streamBroken, ingredients, ingredientsLoaded, ingredientsUnreadable, usage,
      scaled, labelConfig, labelConfigKnown, labelConfigFromServer, categories, renaming: renaming !== null, printAgents, suppliers };
  }

  // The venue's list changed on this phone, ahead of the database: into the label profile object and the phone's copy, and
  // announced. The profile may not exist yet (a venue that never saved a label setting): it starts as just the list.
  function setLocalCategories(list: readonly string[]): void {
    labelConfig = { ...(labelConfig ?? {}), recipeCategories: [...list] };
    writeJson(LABEL_CONFIG_KEY, labelConfig);
    changed();
  }

  function changed(): void {
    snapshot = build();
    for (const listener of [...listeners]) listener();
  }

  function say(message: RecipesMessage): void {
    for (const listener of [...messageListeners]) listener(message);
  }

  // ⚠️ AN EMPTY ANSWER FROM THE BROWSER'S OWN DATABASE IS NOT THE TRUTH unless the local copy agreed
  // there were none: that database can be empty because this phone never synced the recipes, and
  // believing it would show «No recipes yet» over a venue that has forty.
  //
  // ⚠️ NOR IS ONE THAT LACKS A RECIPE ALREADY HELD, until the server has spoken once: that database can
  // hold only the few recipes the Calculator read one by one, and believing it would shrink the list,
  // say «Recipe deleted.» about one that exists, and save the shrunken list over the full local copy.
  // (A save or a delete made on this phone cannot be mistaken here: Firestore's local view, which every answer comes
  // from, already holds the pending write, so it agrees with the list the store changed at once.)
  function believable(list: readonly StoredDoc[], meta: RecipesMeta): boolean {
    if (meta.fromServer) return true;
    if (recipesFromServer) return list.length > 0 || bootSaidNone;
    if (list.length === 0) return bootSaidNone;
    const ids = new Set(list.map(doc => doc.id));
    return recipes.every(recipe => ids.has(recipe.id));
  }

  // The same judgement for the ingredients, against their own copy and their own server word.
  function believableIngredients(list: readonly StoredDoc[], meta: RecipesMeta): boolean {
    if (meta.fromServer) return true;
    if (ingredientsFromServer) return list.length > 0 || bootSaidNoIngredients;
    if (list.length === 0) return bootSaidNoIngredients;
    const ids = new Set(list.map(doc => doc.id));
    return Object.keys(ingredients).every(id => ids.has(id));
  }

  // ⚠️ «NO DOCUMENT» FROM THE BROWSER'S OWN DATABASE IS NOT THE TRUTH unless the local copy said so too:
  // that database may simply never have read config/labels, and believing it would lay a label out on
  // the DEFAULT paper (76 × 51) for a venue that prints on 57 × 32 — a label that prints wrong with
  // nothing saying why. A cached document that EXISTS is believed (it is the venue's own, maybe old).
  function believableLabel(data: Record<string, unknown> | null, meta: RecipesMeta): boolean {
    if (meta.fromServer || labelConfigFromServer) return true;
    if (data !== null) return true;
    return labelConfigKnown && labelConfig === null;
  }

  // ⚠️ THREE STEPS, IN THIS ORDER, EACH WAITING FOR THE ONE BEFORE, so no failure leaves a recipe under a word the list has not got:
  //   1. `arrayUnion(new)`; refused → nothing was written, everything done here is taken back and the promise REJECTS (the
  //      message «put back» is true);
  //   2. every recipe's `category` ALONE (a merge each), and `haccpCategory` when it was the old word, all settled;
  //   3. only when every one of those was accepted, `arrayRemove(old spellings)`.
  // Some of step 2 refused → the old word is left on the list beside the new one, only the refused recipes (or the HACCP choice)
  // go back to the old word, and the promise rejects with RenameNotFinished. The local state moves at once (local-first).
  async function renameCategoryNow(oldWord: string, newWord: string, ctx: RenameInAir): Promise<void> {
    const key = categoryKey(oldWord);
    const stored = Array.isArray(labelConfig?.recipeCategories) ? labelConfig.recipeCategories as unknown[] : [];
    const oldSpellings = stored.filter((held): held is string => typeof held === 'string' && categoryKey(held) === key && held !== newWord);
    const held = recipesHoldingWord(recipes, oldWord);
    const before = new Map(held.map(recipe => [recipe.id, storedCategoryOf(recipe)] as const));
    const listBefore = [...categories];
    const haccpBefore = labelConfig?.haccpCategory;
    const haccpMoves = ctx.haccpMoves;
    // The failure paths below put things back on the phone only while somebody is still waiting: after the soft timeout or a stop the
    // state is re-derived from the database (finishRename), or the store is gone.
    const live = (): boolean => !ctx.stopped && !ctx.late;
    const send = (write: () => Promise<void>): Promise<void> => {
      try { return write(); } catch (err) { return Promise.reject(err); }
    };
    const setLocalHaccp = (value: unknown): void => {
      labelConfig = { ...(labelConfig ?? {}), haccpCategory: value };
      writeJson(LABEL_CONFIG_KEY, labelConfig);
      changed();
    };
    const fileBack = (recipeId: string): void => {
      const now = recipes.find(candidate => candidate.id === recipeId);
      if (!now || categoryKey(storedCategoryOf(now)) !== categoryKey(newWord)) return;
      upsertLocal({ ...(now as unknown as Record<string, unknown>), category: before.get(recipeId) ?? '' });
    };
    const withOld = (list: readonly string[]): string[] => (list.some(word => categoryKey(word) === key) ? [...list] : [...list, oldWord]);

    setLocalCategories([...removeCategory(categories, oldWord), newWord]);
    for (const recipe of held) upsertLocal({ ...(recipe as unknown as Record<string, unknown>), category: newWord });
    if (haccpMoves) setLocalHaccp(newWord);

    try {
      await send(() => source.addRecipeCategoryWord(newWord));
    } catch (err) {
      deps.warn('Recipe category rename did not sync to Firestore:', err);
      if (live()) setLocalCategories(listBefore);
      if (live()) for (const recipe of held) fileBack(recipe.id);
      if (haccpMoves && live()) setLocalHaccp(haccpBefore);
      throw err;
    }

    const writes = [
      ...held.map(recipe => send(() => source.saveRecipeDoc(recipe.id, { category: newWord }))),
      ...(haccpMoves ? [send(() => source.saveLabelConfig({ haccpCategory: newWord }))] : []),
    ];
    const results = await Promise.allSettled(writes);
    const refused = results.some(result => result.status === 'rejected');
    if (refused) deps.warn('Recipe category rename did not sync to Firestore:', results.find(result => result.status === 'rejected'));
    held.forEach((recipe, at) => { if (live() && results[at]?.status === 'rejected') fileBack(recipe.id); });
    if (haccpMoves && live() && results[held.length]?.status === 'rejected') setLocalHaccp(haccpBefore);
    if (refused) {
      if (live()) setLocalCategories(withOld(categories));
      throw new RenameNotFinished();
    }

    try {
      await send(() => source.removeRecipeCategoryWords(oldSpellings.length > 0 ? oldSpellings : [oldWord]));
    } catch (err) {
      deps.warn('Recipe category rename did not sync to Firestore:', err);
      if (live()) setLocalCategories(withOld(categories));
      throw new RenameNotFinished();
    }
  }

  // The rename is over (done, refused, or no longer waited for): the recipes and the label profile are what the database last said,
  // with nothing laid over them, so the phone shows what the server holds. Nothing yet heard (no snapshot since the store started) keeps
  // what is held.
  function rederiveFromDatabase(): void {
    if (rawRecipes !== null) {
      recipes = rawRecipes;
      writeJson(RECIPES_KEY, recipes);
    }
    if (rawLabel !== undefined) {
      labelConfig = rawLabel;
      writeJson(LABEL_CONFIG_KEY, labelConfig);
    }
    changed();
  }

  // ⚠️ WHILE A RENAME IS IN THE AIR (its first write has not been answered, so the later ones are not even sent) a snapshot of the
  // database still holds the OLD word: adopting it would bring the old word back on the list and the recipes back under it, a half
  // rename on screen. So a snapshot is laid over with the rename as it will leave things: the old word swapped for the new on the list
  // and in the HACCP choice, and the recipes it moves under the new word.
  function overlayRenameLabel(config: Record<string, unknown> | null): Record<string, unknown> | null {
    if (renaming === null) return config;
    const out: Record<string, unknown> = { ...(config ?? {}) };
    out.recipeCategories = [...removeCategory(normalizeRecipeCategories(out.recipeCategories), renaming.oldWord), renaming.word];
    if (renaming.haccpMoves && typeof out.haccpCategory === 'string' && categoryKey(out.haccpCategory) === categoryKey(renaming.oldWord)) out.haccpCategory = renaming.word;
    return out;
  }
  function overlayRename<T extends { readonly id: string }>(list: readonly T[]): T[] {
    if (renaming === null) return [...list];
    const { oldWord, word, ids } = renaming;
    return list.map(recipe => (
      ids.has(recipe.id) && categoryKey(storedCategoryOf(recipe)) === categoryKey(oldWord) ? { ...recipe, category: word } : recipe
    ));
  }

  // Puts a recipe into the list (replacing the one with its id), normalised as the current app stores it, and into the
  // phone's copy. Announced.
  function upsertLocal(raw: Record<string, unknown>): void {
    const norm = normalizeStoredRecipe(raw);
    if (!norm) return;
    const at = recipes.findIndex(recipe => recipe.id === norm.id);
    const next = recipes.slice();
    if (at >= 0) next[at] = norm; else next.push(norm);
    recipes = next;
    writeJson(RECIPES_KEY, recipes);
    changed();
  }

  function removeLocal(id: string): void {
    recipes = recipes.filter(recipe => recipe.id !== id);
    writeJson(RECIPES_KEY, recipes);
    changed();
  }

  // Drops the counts and the batches of recipes that no longer exist, and the batches older than
  // 12 hours, so neither map grows for ever. Only on the server's word (header).
  function prune(): void {
    const ids = new Set(recipes.map(r => r.id));
    const nextUsage: Record<string, number> = {};
    for (const [id, count] of Object.entries(usage)) if (ids.has(id)) nextUsage[id] = count;
    if (Object.keys(nextUsage).length !== Object.keys(usage).length) {
      usage = nextUsage;
      writeJson(USAGE_KEY, usage);
    }
    const now = deps.now();
    const nextScaled: Record<string, ScaledEntry> = {};
    for (const [id, entry] of Object.entries(scaled)) {
      if (ids.has(id) && isScaledEntryFresh(entry, now)) nextScaled[id] = entry;
    }
    if (Object.keys(nextScaled).length !== Object.keys(scaled).length) {
      scaled = nextScaled;
      writeJson(SCALED_KEY, scaled);
    }
  }

  function bumpUsage(id: string): void {
    if (!id) return;
    usage = { ...usage, [id]: (usage[id] ?? 0) + 1 };
    writeJson(USAGE_KEY, usage);
    changed();
  }

  const store: RecipesStore = {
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
      stops.push(source.watchRecipes(
        (remote, meta) => {
          if (meta.fromServer) recipesFromServer = true;
          if (!believable(remote, meta)) return;
          rawRecipes = normalizeStoredRecipes(remote);
          recipes = overlayRename(rawRecipes);
          recipesLoaded = true;
          writeJson(RECIPES_KEY, recipes);
          if (meta.fromServer) prune();
          changed();
        },
        err => {
          deps.warn('Catalogue live sync failed:', err);
          streamBroken = true;
          // A dead stream still ends the wait: the list shows what it has, and says why it may be old.
          recipesLoaded = true;
          changed();
          say({ kind: 'recipes-stream-broken' });
        },
      ));
      stops.push(source.watchIngredients(
        (remote, meta) => {
          if (meta.fromServer) ingredientsFromServer = true;
          if (!believableIngredients(remote, meta)) return;
          // The source already removed the prices; removed again so no path can store one.
          const clean = remote.filter(doc => doc && typeof doc.id === 'string' && doc.id).map(withoutPrice);
          ingredients = asIngredients(clean);
          ingredientsLoaded = true;
          ingredientsUnreadable = false;
          writeJson(INGREDIENTS_KEY, clean);
          changed();
        },
        err => {
          deps.warn('Ingredients unavailable:', err);
          // Only when nothing was ever held: a copy or an earlier answer stays on screen as the data.
          if (!ingredientsLoaded) {
            ingredientsLoaded = true;
            ingredientsUnreadable = true;
            changed();
          }
        },
      ));
      stops.push(source.watchLabelConfig(
        (remote, meta) => {
          if (meta.fromServer) labelConfigFromServer = true;
          if (!believableLabel(remote, meta)) return;
          rawLabel = asLabelConfig(remote);
          labelConfig = overlayRenameLabel(rawLabel);
          labelConfigKnown = true;
          writeJson(LABEL_CONFIG_KEY, labelConfig);
          changed();
        },
        err => {
          deps.warn('Label settings unavailable:', err);
          // Quiet, as the current app: what is held stays; with nothing held the defaults are used —
          // the wait must end, or a refused read would leave Print dead for ever.
          if (!labelConfigKnown) {
            labelConfigKnown = true;
            changed();
          }
        },
      ));
      stops.push(source.watchPrintAgents(
        remote => {
          printAgents = Array.isArray(remote) ? remote : [];
          changed();
        },
        err => {
          // Quiet, as the current app: «nothing is listening» is the honest answer for a venue that runs no
          // agent, or whose read was refused.
          deps.warn('Print agents unavailable:', err);
          printAgents = [];
          changed();
        },
      ));
      stops.push(source.watchSuppliers(
        (remote, meta) => {
          // An empty answer from the browser's own database over suppliers already held is not believed (it may never
          // have read them). Only names, so nothing worse than a missing supplier beside an article is at stake.
          if (!meta.fromServer && remote.length === 0 && Object.keys(suppliers).length > 0) return;
          const clean = remote.filter(doc => doc && typeof doc.id === 'string' && doc.id);
          suppliers = asIngredients(clean);
          writeJson(SUPPLIERS_KEY, clean);
          changed();
        },
        err => {
          // Quiet, as the current app: a venue without Orders has no suppliers.
          deps.warn('Suppliers unavailable:', err);
        },
      ));
    },

    stop() {
      started = false;
      // ⚠️ A rename in the air is ABANDONED: its failure paths write nothing to the phone any more (the section is gone).
      if (renaming !== null) renaming.stopped = true;
      for (const stop of stops) stop();
      stops = [];
    },

    bumpUsage,

    // A pure read: an entry past its 12 hours reads as none, and is tidied away by the next prune
    // (the original tidied it on read; reading from a render must not write).
    scaledTarget(id) {
      const entry = scaled[id];
      return entry && isScaledEntryFresh(entry, deps.now()) ? entry.target : null;
    },

    scaledBy(id) {
      const entry = scaled[id];
      return entry && isScaledEntryFresh(entry, deps.now()) ? entry.by ?? null : null;
    },

    setScaledTarget(id, grams, by) {
      if (!id || !(grams > 0) || !Number.isFinite(grams)) return;
      const row = by === undefined ? null : asScaledBy(by);
      scaled = { ...scaled, [id]: row === null ? { target: grams, ts: deps.now() } : { target: grams, ts: deps.now(), by: row } };
      writeJson(SCALED_KEY, scaled);
      changed();
    },

    clearScaledTarget(id) {
      if (scaled[id] == null) return;
      const next = { ...scaled };
      delete next[id];
      scaled = next;
      writeJson(SCALED_KEY, scaled);
      changed();
    },

    queuePrintJob: job => source.queuePrintJob(job),
    watchPrintJob: (id, onChange, onError) => source.watchPrintJob(id, onChange, onError),
    printQueueBusy: () => source.printQueueBusy(),
    withdrawPrintJob: id => source.withdrawPrintJob(id),
    watchReadyLabels: (onChange, onError) => source.watchReadyLabels(onChange, onError),

    recordLabelOverride(entry) {
      let written: Promise<void>;
      try {
        written = source.recordLabelOverride(entry);
      } catch (err) {
        written = Promise.reject(err);
      }
      // The code only: the entry names a recipe and a person's uid, which a log must not carry.
      written.catch((err: unknown) => { deps.warn('Label override record did not sync to Firestore:', (err as { code?: unknown } | null)?.code ?? 'unknown'); });
    },

    saveLabelOverride(id, change, onRefused) {
      const prev = recipes.find(candidate => candidate.id === id) ?? null;
      if (!prev) return false;
      const held = prev as unknown as Record<string, unknown>;
      const next: Record<string, unknown> = { ...held };
      if (change === null) {
        delete next.labelIngredientsOverride;
        delete next.labelIngredientsBasis;
      } else {
        next.labelIngredientsOverride = change.text;
        next.labelIngredientsBasis = change.basis;
      }
      upsertLocal(next);
      let written: Promise<void>;
      try {
        written = source.saveRecipeDoc(id, change === null
          ? { labelIngredientsOverride: null, labelIngredientsBasis: null }
          : { labelIngredientsOverride: change.text, labelIngredientsBasis: change.basis });
      } catch (err) {
        written = Promise.reject(err);
      }
      written.catch((err: unknown) => {
        deps.warn('Recipe label override did not sync to Firestore:', err);
        upsertLocal(held);
        say({ kind: 'recipe-not-saved', name: prev.name });
        onRefused?.();
      });
      return true;
    },

    readMember: uid => source.readMember(uid),
    readIngredientPrices: () => source.readIngredientPrices(),
    watchLabelLogo: (onChange, onError) => source.watchLabelLogo(onChange, onError),
    saveLabelLogo: logo => source.saveLabelLogo(logo),
    removeLabelLogo: () => source.removeLabelLogo(),

    // ⚠️ THE WRITES ARE NOT CHAINED, AND THAT IS ON PURPOSE (the current app chains them behind each other). Each call
    // asks the source at once, in the order the taps were made: Firestore commits ONE client's writes in the order
    // they were made, and keeps the ones it has not sent in its own persistent queue across a reload while offline.
    // A chain held in memory would keep the later changes in the page, and a reload while offline would lose them —
    // after the screen had shown them as saved. (The defect the chain was made for, a height landing before a width,
    // came from two writes with no ordering; one client's writes have one.)
    //
    // ⚠️ ON A REFUSAL ONLY THE KEYS OF THE REFUSED PATCH ARE PUT BACK — and a key a LATER patch (still in the air, or
    // accepted) has set since keeps that later value: taking the whole document back would also undo a change the person
    // made after. A key is put back to the value of the most recent EARLIER patch on it that was not itself refused,
    // else to the value it held before the first patch in the air (the confirmed one): two refused patches on one key,
    // in whichever order they are refused, never leave the first one's refused value behind.
    saveLabelProfile(patch) {
      const keys = Object.keys(patch);
      if (labelKeyLog.size === 0) labelNoneBeforeLog = labelConfig === null;
      const current: Record<string, unknown> = labelConfig ?? {};
      const mine = ++labelPatchNumber;
      for (const key of keys) {
        let log = labelKeyLog.get(key);
        if (!log) {
          log = { base: { had: key in current, value: current[key] }, entries: [] };
          labelKeyLog.set(key, log);
        }
        log.entries.push({ n: mine, value: patch[key], state: 'pending' });
      }
      // Forgets a key's history once nothing on it is in the air.
      const tidy = () => {
        for (const [key, log] of [...labelKeyLog]) {
          if (!log.entries.some(entry => entry.state === 'pending')) labelKeyLog.delete(key);
        }
      };
      const settle = (state: 'ok' | 'refused') => {
        for (const key of keys) {
          const entry = labelKeyLog.get(key)?.entries.find(candidate => candidate.n === mine);
          if (entry) entry.state = state;
        }
      };

      labelConfig = { ...current, ...patch };
      writeJson(LABEL_CONFIG_KEY, labelConfig);
      changed();

      let written: Promise<void>;
      try {
        written = source.saveLabelConfig(patch);
      } catch (err) {
        written = Promise.reject(err);
      }
      return written.then(() => {
        settle('ok');
        tidy();
      }, (err: unknown) => {
        settle('refused');
        const next: Record<string, unknown> = { ...(labelConfig ?? {}) };
        for (const key of keys) {
          const log = labelKeyLog.get(key);
          if (!log) continue;
          const mineAt = log.entries.findIndex(entry => entry.n === mine);
          // A later patch that was not refused owns the key now.
          if (log.entries.slice(mineAt + 1).some(entry => entry.state !== 'refused')) continue;
          const earlier = log.entries.slice(0, mineAt).filter(entry => entry.state !== 'refused').at(-1);
          if (earlier) next[key] = earlier.value;
          else if (log.base.had) next[key] = log.base.value;
          else delete next[key];
        }
        tidy();
        // A venue that had no document goes back to having none, not to an empty one.
        labelConfig = Object.keys(next).length === 0 && labelNoneBeforeLog ? null : next;
        writeJson(LABEL_CONFIG_KEY, labelConfig);
        changed();
        throw err;
      });
    },

    // ⚠️ THE FIELDS ARE LISTED BY HAND, as in the current app: this object becomes the Firestore document and the rules
    // whitelist its keys by name, so spreading the recipe would send `id` (and anything else it carries) and every save
    // would be refused. What is NOT sent is in KEPT_FIELDS, with why.
    // ⚠️ SAVE IS THE ONE PLACE ROW IDS ARE MINTED (withRowIds): a mixing step or a Calculator tab that points at a row by
    // its `rid` still finds it after a rename or a row inserted above it. A row that has one keeps it.
    saveRecipe(recipe) {
      const rows = withRowIds(recipe.ingredients.map(withoutUndefined));
      const data = recipeDataOf(recipe, rows);
      const id = recipe.id || newRecipeId();
      const prev = recipes.find(candidate => candidate.id === id) ?? null;
      // ⚠️ A NEW RECIPE MAY ARRIVE WITH A PROCEDURE (a duplicate): shaped exactly as saveProcedure shapes it, and a step
      // names only rows that exist in what is saved (the rows were just given their ids, a row the person deleted from the
      // copy takes its mention out of the steps). Never for an existing recipe: the merge would overwrite its procedure.
      if (!prev && (recipe.steps !== undefined || recipe.endNote !== undefined)) {
        const saved = new Set(rows.map(ridOf));
        data.steps = normalizeSteps(normalizeSteps(recipe.steps).map(step => ({ ...step, rows: step.rows.filter(rid => saved.has(rid)) })));
        data.endNote = normalizeEndNote(recipe.endNote);
      }
      const kept: Record<string, unknown> = {};
      if (prev) {
        const held = prev as unknown as Record<string, unknown>;
        for (const key of KEPT_FIELDS) if (held[key] !== undefined) kept[key] = held[key];
        // The image label's texts this save does not send stay as the phone held them, until the next snapshot — and so do the
        // category (when not sent) and the archived flag (never sent by a save: an archived recipe edited stays archived).
        // The allergen book's flag is never sent by a save either (saveBookChoices owns it): the phone's copy keeps it.
        // The hand-written ingredients line is never part of a save either (saveLabelOverride owns it).
        for (const key of [...LABEL_TEXT_FIELDS, ...LABEL_OVERRIDE_FIELDS, 'category', 'archived', 'inBook'] as const) {
          if (!(key in data) && held[key] !== undefined) kept[key] = held[key];
        }
      }
      upsertLocal({ ...kept, id, ...data });
      let written: Promise<void>;
      try {
        written = source.saveRecipeDoc(id, data);
      } catch (err) {
        written = Promise.reject(err);
      }
      written.catch((err: unknown) => {
        deps.warn('Recipe did not sync to Firestore:', err);
        if (prev) upsertLocal(prev as unknown as Record<string, unknown>); else removeLocal(id);
        say({ kind: 'recipe-not-saved', name: recipe.name });
      });
      writes.set(id, written.then(() => true, () => false));
      return id;
    },

    // ⚠️ Offline this waits (the write is queued until the server answers); a recipe this store never saved answers false.
    whenWritten: id => writes.get(id) ?? Promise.resolve(false),

    // ⚠️ ONLY `steps` AND `endNote` TRAVEL (a merge), written even when EMPTY: a merge never deletes a field it is not
    // sent, so an omitted empty procedure would leave the old steps in the document (the current app's reason).
    // ⚠️ THE ROWS TRAVEL ONLY WHEN THE RECIPE HOLDS A ROW WITH NO ID (or one sharing an earlier row's). The current app
    // rewrites every row from the copy the steps editor opened with, which takes back a row added on another phone
    // meanwhile; here a recipe whose rows all have ids (every recipe saved by either app's editor since row ids exist) keeps
    // its rows untouched. When ids must be stored, they are put on the rows AS THIS PHONE HOLDS THEM NOW, matched to the
    // editor's copy by place and name; a step whose row cannot be matched says «no longer in the recipe» instead of naming
    // the wrong ingredient. Left as the current app: saved OFFLINE on a copy that still lacks the ids, the rows go from that
    // copy and win over another phone's row edits when the save reaches the server (a transaction would need the network).
    saveProcedure(procedure) {
      const prev = recipes.find(candidate => candidate.id === procedure.id) ?? null;
      if (!prev) return false;
      const held = prev.ingredients as unknown as readonly Readonly<Record<string, unknown>>[];
      // A held row's id counts only when it is there and not shared with an earlier row (withRowIds' own test): a row
      // with none, or with a duplicate, needs one stored.
      const unique = new Set<string>();
      const usable = held.map(row => {
        const rid = ridOf(row);
        if (!rid || unique.has(rid)) return '';
        unique.add(rid);
        return rid;
      });
      // The editor ticked its rows by the ids of ITS copy. A row of that copy whose id the recipe does not hold is matched
      // to the held row at the same place with the same name: when that row has an id of its own (another phone stored
      // one since the editor opened), the steps are pointed at it; when it has none, it takes the editor's.
      const remap = new Map<string, string>();
      const given = new Map<number, string>();
      procedure.rows.forEach((twin, i) => {
        const rid = ridOf(twin);
        const row = held[i];
        if (!rid || unique.has(rid) || !row) return;
        if (String(twin.label ?? '').trim() !== String(row.label ?? '').trim()) return;
        if (usable[i]) remap.set(rid, usable[i]!);
        else if (![...given.values()].includes(rid)) given.set(i, rid);
      });
      const steps = normalizeSteps(procedure.steps).map(step => ({ ...step, rows: step.rows.map(rid => remap.get(rid) ?? rid) }));
      const data: Record<string, unknown> = {
        // normalizeSteps again: two ids remapped onto one row must not name it twice.
        steps: normalizeSteps(steps),
        endNote: normalizeEndNote(procedure.endNote),
      };
      if (usable.some(rid => !rid)) {
        const matched = held.map((row, i) => (usable[i] ? row : given.has(i) ? { ...row, rid: given.get(i)! } : row));
        data.ingredients = withRowIds(matched.map(withoutUndefined));
      }
      upsertLocal({ ...(prev as unknown as Record<string, unknown>), ...data });
      let written: Promise<void>;
      try {
        written = source.saveRecipeDoc(procedure.id, data);
      } catch (err) {
        written = Promise.reject(err);
      }
      written.catch((err: unknown) => {
        deps.warn('Procedure did not sync to Firestore:', err);
        upsertLocal(prev as unknown as Record<string, unknown>);
        say({ kind: 'recipe-not-saved', name: procedure.name });
      });
      return true;
    },

    deleteRecipe(id) {
      const prev = recipes.find(candidate => candidate.id === id) ?? null;
      if (usage[id] != null) {
        const next = { ...usage };
        delete next[id];
        usage = next;
        writeJson(USAGE_KEY, usage);
      }
      if (scaled[id] != null) {
        const next = { ...scaled };
        delete next[id];
        scaled = next;
        writeJson(SCALED_KEY, scaled);
      }
      removeLocal(id);
      let removed: Promise<void>;
      try {
        removed = source.removeRecipeDoc(id);
      } catch (err) {
        removed = Promise.reject(err);
      }
      removed.catch((err: unknown) => {
        deps.warn('Recipe delete did not sync to Firestore:', err);
        if (prev) upsertLocal(prev as unknown as Record<string, unknown>);
        say({ kind: 'recipe-not-deleted' });
      });
    },

    // ⚠️ THE FLAG TRAVELS ALONE (a merge): an archive is not a save of the recipe, and sending its name or rows from this
    // phone's copy could put back an older version over a colleague's edit. A restore REMOVES the flag («not archived» is no
    // field). On a refusal the recipe goes back as this phone held it just before, flag included.
    setArchived(id, archived) {
      const prev = recipes.find(candidate => candidate.id === id) ?? null;
      if (!prev || isArchivedRecipe(prev) === archived) return false;
      const held = prev as unknown as Record<string, unknown>;
      const next: Record<string, unknown> = { ...held };
      if (archived) next.archived = true; else delete next.archived;
      upsertLocal(next);
      let written: Promise<void>;
      try {
        written = source.saveRecipeDoc(id, { archived: archived ? true : null });
      } catch (err) {
        written = Promise.reject(err);
      }
      written.catch((err: unknown) => {
        deps.warn('Recipe archive did not sync to Firestore:', err);
        // Only when the flag is still where this call put it: a later archive or restore made since owns it.
        const now = recipes.find(candidate => candidate.id === id);
        if (now && isArchivedRecipe(now) === archived) {
          const back: Record<string, unknown> = { ...(now as unknown as Record<string, unknown>) };
          if (archived) delete back.archived; else back.archived = true;
          upsertLocal(back);
        }
        say({ kind: 'recipe-not-archived', name: prev.name, archived });
      });
      return true;
    },

    // ⚠️ EACH FLAG TRAVELS ALONE, like setArchived: a merge of `inBook: true`, or a removal (null → deleteField in the source).
    // Only the ids whose stored state differs are written. On a refusal the recipe goes back as it was, and the choice is remembered so the pencil screen can reopen from it.
    saveBookChoices(changes) {
      const attempts: Array<{ id: string; inBook: boolean; written: Promise<void> }> = [];
      for (const change of changes) {
        const prev = recipes.find(candidate => candidate.id === change.id) ?? null;
        if (!prev || isInBook(prev) === change.inBook) continue;
        const next: Record<string, unknown> = { ...(prev as unknown as Record<string, unknown>) };
        if (change.inBook) next.inBook = true; else delete next.inBook;
        upsertLocal(next);
        let written: Promise<void>;
        try {
          written = source.saveRecipeDoc(change.id, { inBook: change.inBook ? true : null });
        } catch (err) {
          written = Promise.reject(err);
        }
        attempts.push({ id: change.id, inBook: change.inBook, written });
      }
      return Promise.allSettled(attempts.map(attempt => attempt.written)).then(results => {
        let refused = false;
        results.forEach((result, index) => {
          const attempt = attempts[index];
          if (!attempt) return;
          if (result.status === 'fulfilled') {
            refusedBook.delete(attempt.id);
            return;
          }
          refused = true;
          deps.warn('Recipe allergen book flag did not sync to Firestore:', result.reason);
          refusedBook.set(attempt.id, attempt.inBook);
          const now = recipes.find(candidate => candidate.id === attempt.id);
          if (now) {
            const back: Record<string, unknown> = { ...(now as unknown as Record<string, unknown>) };
            if (attempt.inBook) delete back.inBook; else back.inBook = true;
            upsertLocal(back);
          }
        });
        if (refused) say({ kind: 'book-not-saved' });
        return !refused;
      });
    },

    refusedBookChoices() {
      return new Map(refusedBook);
    },

    forgetRefusedBookChoices() {
      refusedBook.clear();
    },

    addRecipeCategory(word) {
      setLocalCategories([...categories, word]);
      let written: Promise<void>;
      try {
        written = source.addRecipeCategoryWord(word);
      } catch (err) {
        written = Promise.reject(err);
      }
      return written.catch((err: unknown) => {
        deps.warn('Recipe category did not sync to Firestore:', err);
        setLocalCategories(removeCategory(categories, word));
        throw err;
      });
    },

    removeRecipeCategory(word) {
      // Every spelling stored: two phones offline may each have added the word in its own case.
      const stored = Array.isArray(labelConfig?.recipeCategories) ? labelConfig.recipeCategories as unknown[] : [];
      const spellings = stored.filter((held): held is string => typeof held === 'string' && categoryKey(held) === categoryKey(word));
      setLocalCategories(removeCategory(categories, word));
      let written: Promise<void>;
      try {
        written = source.removeRecipeCategoryWords(spellings.length > 0 ? spellings : [word]);
      } catch (err) {
        written = Promise.reject(err);
      }
      return written.catch((err: unknown) => {
        deps.warn('Recipe category did not sync to Firestore:', err);
        if (!categories.some(held => categoryKey(held) === categoryKey(word))) setLocalCategories([...categories, word]);
        throw err;
      });
    },

    // The three steps are renameCategoryNow's; this holds the «in the air» mark around them (see overlayRename). A second rename
    // while one is in the air is refused (the dialog disables its actions anyway).
    async renameRecipeCategory(oldWord, newWord) {
      if (renaming !== null) throw new Error('A category rename is already in the air.');
      const ids = new Set(recipesHoldingWord(recipes, oldWord).map(recipe => recipe.id));
      const stored = labelConfig?.haccpCategory;
      const current: RenameInAir = {
        oldWord, word: newWord, ids, late: false, stopped: false,
        haccpMoves: typeof stored === 'string' && categoryKey(stored) === categoryKey(oldWord),
      };
      renaming = current;
      changed();
      // ⚠️ A WRITE THAT NEVER ANSWERS must not hold the dialog for ever: after RENAME_SOFT_MS the screen stops waiting (the promise
      // rejects with RenameNotConfirmed), and what it shows is re-derived from the database. The steps still running keep their own
      // outcome handling and touch nothing on the phone.
      const work = renameCategoryNow(oldWord, newWord, current);
      work.catch(() => undefined);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tooLong = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { current.late = true; reject(new RenameNotConfirmed()); }, RENAME_SOFT_MS);
      });
      try {
        await Promise.race([work, tooLong]);
      } finally {
        clearTimeout(timer);
        if (renaming === current) {
          renaming = null;
          if (!current.stopped) rederiveFromDatabase();
        }
      }
    },

    calculatorImportOf(id) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<CalculatorImportKind | null>(resolve => { timer = setTimeout(() => resolve(null), IMPORT_CHECK_MS); });
      let read: Promise<CalculatorImportKind | null>;
      try {
        read = source.getCalculatorConfig().then(config => calculatorImportKind(config, id), () => null);
      } catch {
        read = Promise.resolve(null);
      }
      return Promise.race([read, late]).finally(() => clearTimeout(timer));
    },

    async importIntoCalculator(recipe, marketOrderTitle) {
      const action = await source.importIntoCalculator(recipe, marketOrderTitle);
      bumpUsage(recipe.id);
      return action;
    },
  };
  return store;
}

export function browserRecipesDeps(): RecipesDeps {
  let storage: KeyValueStorage | null = null;
  try { storage = window.localStorage; } catch { /* blocked site data */ }
  return {
    storage,
    now: () => Date.now(),
    warn: (message, detail) => console.warn(message, detail),
  };
}
