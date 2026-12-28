import { vi } from 'vitest';
import type { CatalogueRecipe, ImportAction } from '@mise/shared/catalogue-model';
import type { RecipesMeta, RecipesSource, StoredDoc } from '../recipes/recipesSource';

// A Recipe catalogue source for the specs of screens, in memory: the recipes and the ingredients are
// plain maps, and every live watcher is told when they change, like Firestore would. The store itself
// is covered against its own fake in recipesStore.spec.ts; a screen's spec only needs a database that
// behaves.
type Listener = { onChange: (list: StoredDoc[], meta: RecipesMeta) => void; onError: (err: unknown) => void };
// This fake is a database that is online: every answer comes from the server.
const FROM_SERVER: RecipesMeta = { fromServer: true };

export type FakeRecipesSource = RecipesSource & {
  recipes: Map<string, StoredDoc>;
  // The ingredients the allergen gate reads (no prices: the real source strips them).
  ingredients: Map<string, StoredDoc>;
  // The label profile (config/labels) as stored; null = the venue has none (the defaults).
  labelConfig: Record<string, unknown> | null;
  // The next watch fails (the rules refused it, or the stream died).
  refuse: { recipes: boolean; ingredients: boolean; labelConfig: boolean; printAgents: boolean; queue: boolean; labelSave: boolean };
  // The shop computers' heartbeats (print-agents) as the watch reports them.
  printAgents: StoredDoc[];
  // Replaces the agents and tells every watcher at once, as a new heartbeat would. Does NOT go through push():
  // a heartbeat arrives on its own.
  setPrintAgents(list: StoredDoc[]): void;
  // Every job the screen put in the queue, in order, as it was handed over (refused ones are not here).
  jobs: Record<string, unknown>[];
  // Changes a queued job as the shop computer would (null = deleted) and tells whoever follows it.
  setJob(id: string, doc: { status?: string; error?: string; confirmed?: boolean } | null): void;
  // The ready labels as stored; `refuseReadyLabels` makes the next watch fail.
  readyLabels: StoredDoc[];
  refuseReadyLabels: boolean;
  // Every label-overrides record the screen wrote («Stampa comunque»), in order, as it was handed over. `refuseOverrideRecords` makes
  // the next ones reject (the rules said no): nothing is recorded then.
  labelOverrides: Record<string, unknown>[];
  refuseOverrideRecords: boolean;
  // The next queue writes wait until the returned function is called (a slow network); the job is recorded then.
  holdQueue(): () => void;
  // Tells every watcher again (as another phone's write would).
  push(): void;
  // Tells the RECIPES watchers alone, whatever `hold()` says: `fromServer: false` is the phone's own copy answering before the
  // server has (the list given instead of the stored recipes when it differs, as an older local copy would be).
  pushRecipes(fromServer: boolean, list?: StoredDoc[]): void;
  // Kills every live RECIPES stream, as a lost permission would.
  breakStream(): void;
  // Holds back the first answers until release() (Firestore still loading).
  hold(): void;
  release(): void;
  // Holds back ONLY the label profile's answer (the paper is not known yet) until releaseLabelConfig().
  holdLabelConfig(): void;
  // `releaseLabelConfig(false)` answers from the phone's own copy (the server has not spoken yet); calling it again with no
  // argument is the server's word.
  releaseLabelConfig(fromServer?: boolean): void;
  // Every label-profile patch the screen sent, in the order it was sent (refused ones are not here). A merge write:
  // each is folded into `labelConfig`, and the watchers are told.
  labelSaves: Record<string, unknown>[];
  // Every recipe-category write, in the order it was sent (refused ones are not here): one word added, or the stored spellings
  // of one word removed. Each is folded into `labelConfig.recipeCategories` like arrayUnion / arrayRemove, and the watchers are
  // told. They wait on holdLabelSaves() and are refused by `refuse.labelSave`, like a label patch.
  categoryWrites: ({ add: string } | { remove: string[] })[];
  // The next label saves wait until the returned function is called (a slow network); the patch is merged then.
  holdLabelSaves(): () => void;
  // The suppliers the link chooser names.
  suppliers: Map<string, StoredDoc>;
  // The image label's logo (label-assets/logo) as stored; null = none. `refuseLogo` makes the next logo watch fail and
  // `refuseLogoWrites` the next save / remove; every write that landed is in `logoWrites` ({ png, width, height } or
  // { removed: true }). A write is shown to the watchers at once, as Firestore shows its own writes.
  logo: Record<string, unknown> | null;
  refuseLogo: boolean;
  refuseLogoWrites: boolean;
  logoWrites: Array<Record<string, unknown>>;
  // The next logo writes wait until the returned function is called (a slow network).
  holdLogoWrites(): () => void;
  // Every recipe write, in order, as it was handed over: { id, data } for a save, { id, deleted: true } for a delete
  // (refused ones are not here). A save is merged into `recipes` (a null field removed), and the watchers are told.
  recipeWrites: Array<{ id: string; data?: Record<string, unknown>; deleted?: true }>;
  // The next recipe saves / deletes are refused (the rules said no).
  refuseRecipeWrites: { save: boolean; remove: boolean };
  // Saves of THESE recipe ids are refused, the others accepted (one recipe of several refused).
  refuseRecipeIds: string[];
  // The next recipe writes wait until the returned function is called (offline, or a slow network).
  holdRecipeWrites(): () => void;
  // config/calculator as stored (null = none), what the delete warning reads; `calculatorHold` makes the read hang.
  calculatorConfig: Record<string, unknown> | null;
  // The venue's roster lines by uid (readMember).
  members: Record<string, Record<string, unknown>>;
  // The ingredient prices (ingredient-prices) the recipe editor reads once, by ingredient id; the real source strips them from
  // the ingredients on purpose. `refusePrices` makes the read answer null (the rules said no); `priceReads` counts the reads.
  prices: Record<string, Record<string, unknown>> | null; // null = the seed gave no `prices` key at all: the read answers null
  refusePrices: boolean;
  priceReads: number;
  holdCalculatorRead(): () => void;
  // Every import into the Calculator, in order, as it was handed over (refused ones are not here), and what the next
  // ones answer. `refuseImport` makes the next imports reject with that error (null = they succeed); `holdImport`
  // makes them wait until the returned function is called.
  imports: Array<{ recipe: CatalogueRecipe; marketOrderTitle: string }>;
  importResult: ImportAction;
  refuseImport: unknown;
  holdImport(): () => void;
};

export function fakeRecipesSource(
  seed: {
    recipes?: StoredDoc[]; ingredients?: StoredDoc[]; labelConfig?: Record<string, unknown> | null; printAgents?: StoredDoc[];
    suppliers?: StoredDoc[]; calculatorConfig?: Record<string, unknown> | null;
    members?: Record<string, Record<string, unknown>>; logo?: Record<string, unknown> | null;
    prices?: Record<string, Record<string, unknown>>;
  } = {},
): FakeRecipesSource {
  const recipes = new Map((seed.recipes ?? []).map(doc => [doc.id, doc] as const));
  const ingredients = new Map((seed.ingredients ?? []).map(doc => [doc.id, doc] as const));
  const suppliers = new Map((seed.suppliers ?? []).map(doc => [doc.id, doc] as const));
  const watchers = new Set<Listener>();
  const ingredientWatchers = new Set<Listener>();
  const supplierWatchers = new Set<Listener>();
  let recipeWriteHold: Promise<void> | null = null;
  let calculatorHold: Promise<void> | null = null;
  let importHold: Promise<void> | null = null;
  type LabelListener = {
    onChange: (data: Record<string, unknown> | null, meta: RecipesMeta) => void;
    onError: (err: unknown) => void;
  };
  const labelWatchers = new Set<LabelListener>();
  const categoriesOf = (config: Record<string, unknown> | null): string[] => (
    Array.isArray(config?.recipeCategories) ? (config.recipeCategories as string[]) : []
  );
  const agentWatchers = new Set<{ onChange: (list: StoredDoc[]) => void; onError: (err: unknown) => void }>();
  const logoWatchers = new Set<LabelListener>();
  let logoWriteHold: Promise<void> | null = null;
  const tellLogo = () => { for (const w of logoWatchers) w.onChange(fake.logo, FROM_SERVER); };
  const refuse = { recipes: false, ingredients: false, labelConfig: false, printAgents: false, queue: false, labelSave: false };
  let queueHold: Promise<void> | null = null;
  // The queued jobs by id, as the shop computer sees them, and who follows each.
  const jobDocs = new Map<string, { status?: string; error?: string; confirmed?: boolean }>();
  const jobWatchers = new Map<string, Set<() => void>>();
  let labelSaveHold: Promise<void> | null = null;
  let held = false;
  let labelHeld = false;
  const refused = () => Object.assign(new Error('permission-denied'), { code: 'permission-denied' });

  // Like onSnapshot: the first answer arrives after the call returns.
  function watch(set: Set<Listener>, refusedNow: () => boolean, current: () => StoredDoc[]) {
    return (onChange: Listener['onChange'], onError: Listener['onError']) => {
      const listener: Listener = { onChange, onError };
      set.add(listener);
      queueMicrotask(() => {
        if (!set.has(listener)) return;
        if (refusedNow()) {
          set.delete(listener);
          onError(refused());
        } else if (!held) {
          onChange(current(), FROM_SERVER);
        }
      });
      return () => { set.delete(listener); };
    };
  }

  const fake: FakeRecipesSource = {
    recipes, ingredients, refuse, suppliers,
    labelConfig: seed.labelConfig ?? null,
    printAgents: seed.printAgents ?? [],
    jobs: [],
    labelOverrides: [],
    refuseOverrideRecords: false,
    labelSaves: [],
    categoryWrites: [],
    recipeWrites: [],
    refuseRecipeWrites: { save: false, remove: false },
    refuseRecipeIds: [],
    calculatorConfig: seed.calculatorConfig ?? null,
    members: seed.members ?? {},
    prices: seed.prices ?? null,
    refusePrices: false,
    priceReads: 0,
    logo: seed.logo ?? null,
    refuseLogo: false,
    refuseLogoWrites: false,
    logoWrites: [],
    holdLogoWrites() {
      let release: () => void = () => undefined;
      logoWriteHold = new Promise<void>(resolve => { release = resolve; });
      return () => { logoWriteHold = null; release(); };
    },
    imports: [],
    importResult: 'added',
    refuseImport: null,
    holdImport() {
      let release: () => void = () => undefined;
      importHold = new Promise<void>(resolve => { release = resolve; });
      return () => { importHold = null; release(); };
    },
    holdRecipeWrites() {
      let release: () => void = () => undefined;
      recipeWriteHold = new Promise<void>(resolve => { release = resolve; });
      return () => { recipeWriteHold = null; release(); };
    },
    holdCalculatorRead() {
      let release: () => void = () => undefined;
      calculatorHold = new Promise<void>(resolve => { release = resolve; });
      return () => { calculatorHold = null; release(); };
    },
    holdLabelSaves() {
      let release: () => void = () => undefined;
      labelSaveHold = new Promise<void>(resolve => { release = resolve; });
      return () => { labelSaveHold = null; release(); };
    },
    setPrintAgents(list) {
      fake.printAgents = list;
      for (const w of agentWatchers) w.onChange(list);
    },
    holdQueue() {
      let release: () => void = () => undefined;
      queueHold = new Promise<void>(resolve => { release = resolve; });
      return () => { queueHold = null; release(); };
    },
    push() {
      if (held) return;
      for (const w of watchers) w.onChange([...recipes.values()], FROM_SERVER);
      for (const w of ingredientWatchers) w.onChange([...ingredients.values()], FROM_SERVER);
      for (const w of supplierWatchers) w.onChange([...suppliers.values()], FROM_SERVER);
      if (!labelHeld) for (const w of labelWatchers) w.onChange(fake.labelConfig, FROM_SERVER);
      tellLogo();
    },
    pushRecipes(fromServer, list) {
      for (const w of watchers) w.onChange(list ?? [...recipes.values()], fromServer ? FROM_SERVER : { fromServer: false });
    },
    breakStream() {
      for (const w of [...watchers]) {
        watchers.delete(w);
        w.onError(refused());
      }
    },
    hold() { held = true; },
    release() { held = false; fake.push(); },
    holdLabelConfig() { labelHeld = true; },
    releaseLabelConfig(fromServer = true) {
      labelHeld = false;
      if (!held) for (const w of labelWatchers) w.onChange(fake.labelConfig, fromServer ? FROM_SERVER : { fromServer: false });
    },

    watchRecipes: vi.fn<RecipesSource['watchRecipes']>(
      watch(watchers, () => refuse.recipes, () => [...recipes.values()]),
    ),
    watchIngredients: vi.fn<RecipesSource['watchIngredients']>(
      watch(ingredientWatchers, () => refuse.ingredients, () => [...ingredients.values()]),
    ),
    watchLabelConfig: vi.fn<RecipesSource['watchLabelConfig']>((onChange, onError) => {
      const listener: LabelListener = { onChange, onError };
      labelWatchers.add(listener);
      queueMicrotask(() => {
        if (!labelWatchers.has(listener)) return;
        if (refuse.labelConfig) {
          labelWatchers.delete(listener);
          onError(refused());
        } else if (!held && !labelHeld) {
          onChange(fake.labelConfig, FROM_SERVER);
        }
      });
      return () => { labelWatchers.delete(listener); };
    }),
    watchPrintAgents: vi.fn<RecipesSource['watchPrintAgents']>((onChange, onError) => {
      const listener = { onChange, onError };
      agentWatchers.add(listener);
      queueMicrotask(() => {
        if (!agentWatchers.has(listener)) return;
        if (refuse.printAgents) {
          agentWatchers.delete(listener);
          onError(refused());
        } else {
          onChange(fake.printAgents);
        }
      });
      return () => { agentWatchers.delete(listener); };
    }),
    queuePrintJob: vi.fn<RecipesSource['queuePrintJob']>(async job => {
      if (queueHold) await queueHold;
      if (refuse.queue) throw refused();
      fake.jobs.push({ ...job });
      const id = `job-${fake.jobs.length}`;
      jobDocs.set(id, { status: 'queued' });
      return id;
    }),
    setJob(id, doc) {
      if (doc === null) jobDocs.delete(id);
      else jobDocs.set(id, { ...jobDocs.get(id), ...doc });
      for (const tell of jobWatchers.get(id) ?? []) tell();
    },
    watchPrintJob: vi.fn<RecipesSource['watchPrintJob']>((id, onChange) => {
      const tell = () => {
        const doc = jobDocs.get(id);
        onChange({
          exists: doc !== undefined, status: doc?.status ?? null, error: doc?.error ?? null,
          confirmed: doc?.confirmed === true, fromServer: true,
        });
      };
      const held = jobWatchers.get(id) ?? new Set<() => void>();
      jobWatchers.set(id, held.add(tell));
      queueMicrotask(() => { if (held.has(tell)) tell(); });
      return () => { held.delete(tell); };
    }),
    printQueueBusy: vi.fn<RecipesSource['printQueueBusy']>(async () => false),
    withdrawPrintJob: vi.fn<RecipesSource['withdrawPrintJob']>(async id => {
      if (jobDocs.get(id)?.status !== 'queued') return false;
      fake.setJob(id, null);
      return true;
    }),
    readyLabels: [],
    refuseReadyLabels: false,
    watchReadyLabels: vi.fn<RecipesSource['watchReadyLabels']>((onChange, onError) => {
      let stopped = false;
      queueMicrotask(() => {
        if (stopped) return;
        if (fake.refuseReadyLabels) onError(refused());
        else onChange(fake.readyLabels, FROM_SERVER);
      });
      return () => { stopped = true; };
    }),
    recordLabelOverride: vi.fn<RecipesSource['recordLabelOverride']>(async entry => {
      if (fake.refuseOverrideRecords) throw refused();
      fake.labelOverrides.push({ ...entry });
    }),
    saveLabelConfig: vi.fn<RecipesSource['saveLabelConfig']>(async patch => {
      if (labelSaveHold) await labelSaveHold;
      if (refuse.labelSave) throw refused();
      fake.labelSaves.push({ ...patch });
      fake.labelConfig = { ...(fake.labelConfig ?? {}), ...patch };
      fake.push();
    }),
    addRecipeCategoryWord: vi.fn<RecipesSource['addRecipeCategoryWord']>(async word => {
      if (labelSaveHold) await labelSaveHold;
      if (refuse.labelSave) throw refused();
      fake.categoryWrites.push({ add: word });
      const held = categoriesOf(fake.labelConfig);
      fake.labelConfig = { ...(fake.labelConfig ?? {}), recipeCategories: held.includes(word) ? held : [...held, word] };
      fake.push();
    }),
    removeRecipeCategoryWords: vi.fn<RecipesSource['removeRecipeCategoryWords']>(async words => {
      if (labelSaveHold) await labelSaveHold;
      if (refuse.labelSave) throw refused();
      fake.categoryWrites.push({ remove: [...words] });
      fake.labelConfig = { ...(fake.labelConfig ?? {}), recipeCategories: categoriesOf(fake.labelConfig).filter(held => !words.includes(held)) };
      fake.push();
    }),
    watchSuppliers: vi.fn<RecipesSource['watchSuppliers']>(
      watch(supplierWatchers, () => false, () => [...suppliers.values()]),
    ),
    watchLabelLogo: vi.fn<RecipesSource['watchLabelLogo']>((onChange, onError) => {
      const listener: LabelListener = { onChange, onError };
      logoWatchers.add(listener);
      queueMicrotask(() => {
        if (!logoWatchers.has(listener)) return;
        if (fake.refuseLogo) {
          logoWatchers.delete(listener);
          onError(refused());
        } else if (!held) {
          onChange(fake.logo, FROM_SERVER);
        }
      });
      return () => { logoWatchers.delete(listener); };
    }),
    saveLabelLogo: vi.fn<RecipesSource['saveLabelLogo']>(async logo => {
      if (logoWriteHold) await logoWriteHold;
      if (fake.refuseLogoWrites) throw refused();
      fake.logoWrites.push({ png: logo.png, width: logo.width, height: logo.height });
      fake.logo = { png: logo.png, width: logo.width, height: logo.height };
      tellLogo();
    }),
    removeLabelLogo: vi.fn<RecipesSource['removeLabelLogo']>(async () => {
      if (logoWriteHold) await logoWriteHold;
      if (fake.refuseLogoWrites) throw refused();
      fake.logoWrites.push({ removed: true });
      fake.logo = null;
      tellLogo();
    }),
    // A merge, like setDoc(…, { merge: true }): the fields handed over replace the stored ones, a null one is removed,
    // and every other stored field stays.
    saveRecipeDoc: vi.fn<RecipesSource['saveRecipeDoc']>(async (id, data) => {
      if (recipeWriteHold) await recipeWriteHold;
      if (fake.refuseRecipeWrites.save || fake.refuseRecipeIds.includes(id)) throw refused();
      fake.recipeWrites.push({ id, data: { ...data } });
      const merged: Record<string, unknown> = { ...(recipes.get(id) ?? {}), ...data, id };
      for (const [key, value] of Object.entries(data)) if (value === null) delete merged[key];
      recipes.set(id, merged as StoredDoc);
      fake.push();
    }),
    removeRecipeDoc: vi.fn<RecipesSource['removeRecipeDoc']>(async id => {
      if (recipeWriteHold) await recipeWriteHold;
      if (fake.refuseRecipeWrites.remove) throw refused();
      fake.recipeWrites.push({ id, deleted: true });
      recipes.delete(id);
      fake.push();
    }),
    importIntoCalculator: vi.fn<RecipesSource['importIntoCalculator']>(async (recipe, marketOrderTitle) => {
      if (importHold) await importHold;
      if (fake.refuseImport !== null) throw fake.refuseImport;
      fake.imports.push({ recipe, marketOrderTitle });
      return fake.importResult;
    }),
    getCalculatorConfig: vi.fn<RecipesSource['getCalculatorConfig']>(async () => {
      if (calculatorHold) await calculatorHold;
      return fake.calculatorConfig;
    }),
    readMember: vi.fn<RecipesSource['readMember']>(async uid => fake.members[uid] ?? null),
    readIngredientPrices: vi.fn<RecipesSource['readIngredientPrices']>(async () => {
      fake.priceReads += 1;
      // ⚠️ NO `prices` KEY IN THE SEED = THE READ ANSWERS NULL (as a refused one): a spec that never mentions prices must not see every
      // linked row crossed out. A seeded `prices: {}` is a venue with zero price documents and answers `{}` (every costable row marked).
      return fake.refusePrices || fake.prices === null ? null : { ...fake.prices };
    }),
  };
  return fake;
}
