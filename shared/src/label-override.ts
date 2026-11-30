// label-override.ts — «Stampa comunque» and the hand-edited ingredients line of the standard label (step 1b, 30 Nov 2026).
// NEW IN MISE 2 (no original in js/), pure, asserted under Node.
//
// The owner's words (29 Nov 2026): «voglio poter stampare le etichette anche se non sono complete e modificare a mano gli
// ingredienti, prendendomi la responsabilità». It overrides two older rules — «with an ERROR you don't print» and the hard
// block on undeclared ingredients — ONLY in the ways written here, and only for a person who runs the place. What it never
// overrides (allergens off, no country, no ingredient with a weight, a layout that does not fit) is decided by the screens,
// which never ask this file for those.
//
// ⚠️ AN UNKNOWN ALLERGEN STATE NEVER BECOMES «NONE». The label built anyway prints the allergens that ARE declared and lists
// every other ingredient by name, not emphasised: nothing here says «contains no X» about an ingredient nobody has checked.
//
// ⚠️ THE FINGERPRINT (FNV-1a, 32 bits, as hex) is of the AUTOMATIC ingredients line at the moment the hand-written text was
// saved. When the recipe changes, today's automatic line no longer matches it and the screen says so — the owner's text is
// never silently kept as if it still described the recipe.

import { isDeclared, normalizeStoredLists } from './allergen-model';
import type { AllergenCode } from './allergen-model';
import { runsOf } from './label-text-check';
import type { TextRun } from './label-text-check';
import { linkOf } from './catalogue-model';
import { canLabel, recipeAllergens } from './recipe-allergen-model';
import { MAX_RECIPE_DEPTH } from './recipe-cost-model';
import type { AllergenRow } from './recipe-allergen-model';
import { flattenIngredients, LABEL_SHOWS, nutritionPer100g } from './recipe-label-model';
import type { DraftLabel, LabelIngredient, LabelShows, RecipeLabelTables } from './recipe-label-model';

// The rules' bounds (firestore.rules, `recipes`), repeated so a box never holds what the database would refuse.
export const OVERRIDE_TEXT_MAX = 2000;
export const OVERRIDE_BASIS_MAX = 64;
// The record's `missing` bound (firestore.rules, `label-overrides`).
export const OVERRIDE_MISSING_MAX = 2000;

// The models a label can be printed with, as the record names them.
export type OverrideModel = 'standard' | 'logo' | 'nologo';

// FNV-1a, 32 bits, over the UTF-16 code units of the text (no TextEncoder: shared compiles without DOM or Node types), as
// eight lower-case hex digits. A stable hash to notice a change, not a security device.
export function fnv1a32Hex(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

// The fingerprint of an automatic ingredients line (`ingredientLine(label)`: allergens already in capitals).
export function overrideBasisOf(automaticLine: string): string {
  return fnv1a32Hex(automaticLine);
}

// The text as it is stored and printed: composed, trimmed, one closing full stop taken off (the sheet and the copy add their
// own), cut to the rules' bound. '' when nothing is left.
export function cleanOverrideText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw.normalize('NFC').trim().replace(/\.$/u, '').trim();
  return text.slice(0, OVERRIDE_TEXT_MAX);
}

// What a stored recipe holds: the cleaned text, or null for none (an empty or a non-string field is no override).
export function storedOverrideOf(recipe: unknown): { readonly text: string; readonly basis: string } | null {
  if (!recipe || typeof recipe !== 'object') return null;
  const held = recipe as { labelIngredientsOverride?: unknown; labelIngredientsBasis?: unknown };
  const text = cleanOverrideText(held.labelIngredientsOverride);
  if (text === '') return null;
  const basis = typeof held.labelIngredientsBasis === 'string' ? held.labelIngredientsBasis.slice(0, OVERRIDE_BASIS_MAX) : '';
  return { text, basis };
}

// True when the recipe's automatic line is no longer the one the text was written from. A stored text with no basis at all
// counts as changed: nobody can say what it was written from.
export function overrideIsStale(basis: string, automaticLine: string): boolean {
  return basis !== overrideBasisOf(automaticLine);
}

// The ingredients text as runs of plain and bold text: an allergen word in capitals is bold, by the SAME list the image
// label prints bold (label-text-check.ts). Joined back, the runs are the text, character for character.
export function overrideRuns(text: string): TextRun[] {
  return runsOf(text);
}

// A resolved label's blocks (label-template-model) as far as this file reads and writes them.
interface BlockLike {
  role: string;
  text: string | null;
  parts: readonly { text: string; emphasise: boolean }[] | null;
  prefix: string;
  runs?: readonly TextRun[];
}

// A resolved label with its ingredients block replaced by the hand-written text. The block becomes a PLAIN one (`text` is the
// whole line, which is what the fit estimate and the printer's own code read) that also carries `runs`, which only the sheet
// reads, to draw the allergen words bold. Everything else — the paper, the other blocks, the font — is left as it was.
export function withIngredientsOverride<R extends { readonly blocks: readonly BlockLike[] }>(resolved: R, text: string): R {
  const blocks = resolved.blocks.map(block => {
    if (block.role !== 'ingredients') return block;
    return {
      role: block.role,
      text: `${block.prefix}${text}.`,
      parts: null,
      prefix: block.prefix,
      runs: overrideRuns(text),
    } satisfies BlockLike;
  });
  return { ...resolved, blocks };
}

// ── The label built although it is not complete ──────────────────────────────

export interface LabelBuiltAnyway extends DraftLabel {
  // The rows nobody has declared, in the order they appear: what the screen says is missing.
  readonly gaps: AllergenRow[];
}

// The same label buildLabel makes, for a recipe that is NOT fully declared. `null` when it still cannot be made: nothing was
// weighed (that refusal is never overridden), or the recipe is in fact complete (buildLabel answers that one).
//
//   • every ingredient is listed, heaviest first; the ones that are not declared (or whose row was never linked) are listed
//     by name and NOT emphasised, and contribute no allergen: nothing here claims they are free of anything;
//   • «Contains» and «May contain» are those of the DECLARED ingredients only — also the declared ones inside a sub-recipe
//     that is itself incomplete, which recipeAllergens leaves out altogether (a bigger, never a smaller, list).
// The allergens and traces a label printed anyway declares: the declared ingredients', also inside a sub-recipe that is itself incomplete
// (a bigger, never a smaller, list). `null` when a sub-recipe cannot be walked (cycle, too deep, missing). Needs NO weight: the image label
// prints its own typed text, so what it asks is only whether the recipe can be walked.
export function anywayAllergens(recipe: unknown, tables: RecipeLabelTables = {}, startDepth: number = 1): { readonly allergens: AllergenCode[]; readonly mayContain: AllergenCode[]; readonly unnamed: string[] } | null {
  const unnamed = unnamedRows(recipe, tables, startDepth);
  if (unnamed === null) return null;
  const declared = recipeAllergens(recipe, tables, startDepth);
  const found = new Set<AllergenCode>(declared.allergens);
  const traces = new Set<AllergenCode>(declared.mayContain);
  for (const item of flattenIngredients(recipe, tables, 1, startDepth)) {
    const ingredient = lookupIn(tables.ingredients, item.id) as { allergens?: unknown; mayContain?: unknown } | null;
    if (ingredient === null || !isDeclared(ingredient)) continue;
    const lists = normalizeStoredLists(ingredient.allergens, ingredient.mayContain);
    lists.allergens.forEach(code => found.add(code));
    lists.mayContain.forEach(code => traces.add(code));
  }
  for (const code of found) traces.delete(code);
  return { allergens: [...found].sort((a, b) => a.localeCompare(b)), mayContain: [...traces].sort((a, b) => a.localeCompare(b)), unnamed };
}

export function buildLabelAnyway(recipe: unknown, tables: RecipeLabelTables = {}, { shows = 'both', startDepth = 1 }: { shows?: unknown; startDepth?: number } = {}): LabelBuiltAnyway | null {
  const declared = recipeAllergens(recipe, tables, startDepth);
  if (canLabel(declared)) return null;

  const items = flattenIngredients(recipe, tables, 1, startDepth);
  if (!items.some(item => item.grams > 0)) return null;

  const found = new Set<AllergenCode>(declared.allergens);
  const traces = new Set<AllergenCode>(declared.mayContain);
  const ingredients: LabelIngredient[] = items.map(item => {
    const ingredient = lookupIn(tables.ingredients, item.id) as { allergens?: unknown; mayContain?: unknown } | null;
    const checked = ingredient !== null && isDeclared(ingredient) ? ingredient : null;
    const lists = checked === null ? null : normalizeStoredLists(checked.allergens, checked.mayContain);
    const own = lists === null ? [] : lists.allergens;
    if (lists !== null) {
      own.forEach(code => found.add(code));
      lists.mayContain.forEach(code => traces.add(code));
    }
    return { id: item.id, name: item.name, grams: Math.round(item.grams * 10) / 10, allergens: own, emphasise: own.length > 0 };
  });

  // A row nobody linked, or whose ingredient is gone, has no place in the flattened list: it is named at the end by the name it was
  // typed with, at ANY depth, so the label does not read as if the row were not there. A name already in the list is not said twice.
  // When a sub-recipe cannot be walked (cycle, too deep, missing) nobody can say what is missing: the label is not offered.
  const unnamed = unnamedRows(recipe, tables, startDepth);
  if (unnamed === null) return null;
  const known = new Set(ingredients.map(item => item.name.trim().toLowerCase()));
  for (const name of unnamed) {
    const key = name.trim().toLowerCase();
    if (key === '' || known.has(key)) continue;
    known.add(key);
    ingredients.push({ id: `gap:${key}`, name, grams: 0, allergens: [], emphasise: false });
  }
  for (const code of found) traces.delete(code);

  const wants: LabelShows = (LABEL_SHOWS as readonly unknown[]).includes(shows) ? shows as LabelShows : 'both';
  const nutrition = wants === 'allergens' ? null : nutritionPer100g(recipe, tables, startDepth);
  return {
    ok: true,
    reason: null,
    shows: wants,
    name: String(((recipe as { name?: unknown } | null | undefined) && (recipe as { name?: unknown }).name) || '').trim(),
    ingredients,
    allergens: [...found].sort((a, b) => a.localeCompare(b)),
    mayContain: [...traces].sort((a, b) => a.localeCompare(b)),
    nutrition,
    nutritionMissing: wants !== 'allergens' && nutrition === null,
    gaps: declared.gaps,
  };
}

// The typed names of every row nobody linked and every row whose ingredient is gone, in the order they appear, inside sub-recipes too.
// `null` when a sub-recipe cannot be walked (a cycle, too deep, missing). The same branch and depth guards as flattenIngredients; a blank
// line (no typed name) is not a gap, as in recipeAllergens.
export function unnamedRows(recipe: unknown, tables: RecipeLabelTables, depth: number, seen: ReadonlySet<string> = new Set<string>()): string[] | null {
  const card = recipe as { id?: unknown; ingredients?: unknown } | null | undefined;
  const rows: readonly unknown[] = (card && Array.isArray(card.ingredients)) ? card.ingredients : [];
  const branch: ReadonlySet<string> = card && card.id ? new Set([...seen, String(card.id)]) : seen;
  const names: string[] = [];
  for (const row of rows) {
    const label = String((row && (row as { label?: unknown }).label) || '').trim();
    const link = linkOf(row);
    if (!link) {
      if (label !== '') names.push(label);
      continue;
    }
    if (link.kind === 'recipe') {
      if (branch.has(link.refId) || depth >= MAX_RECIPE_DEPTH) return null;
      const sub = lookupIn(tables.recipes, link.refId);
      if (!sub) return null;
      const below = new Set([...branch, link.refId]);
      const inner = unnamedRows(sub, tables, depth + 1, below);
      if (inner === null) return null;
      names.push(...inner);
      // ⚠️ A SUB-RECIPE THAT GIVES NOTHING (no rows, or rows that are not a list) WOULD VANISH FROM THE LABEL: the row that points at it is
      // named instead, by its typed name, or by the sub-recipe's own name when the row has none.
      if (inner.length === 0 && flattenIngredients(sub, tables, 1, depth + 1, below).length === 0) {
        const own = label !== '' ? label : String((sub as { name?: unknown }).name || '').trim();
        if (own !== '') names.push(own);
      }
      continue;
    }
    if (!lookupIn(tables.ingredients, link.refId) && label !== '') names.push(label);
  }
  return names;
}

function lookupIn(table: unknown, id: unknown): unknown {
  if (!table || !id) return null;
  const t = table as { get?: unknown } & Record<PropertyKey, unknown>;
  if (typeof t.get === 'function') return (t.get as (id: unknown) => unknown).call(table, id) || null;
  return Object.prototype.hasOwnProperty.call(table, id as PropertyKey) ? t[id as PropertyKey] : null;
}

// The record's `missing` string: the reasons as the screen showed them, joined by «; », cut to the rules' bound.
export function missingText(reasons: readonly string[]): string {
  return reasons.map(reason => reason.trim()).filter(reason => reason !== '').join('; ').slice(0, OVERRIDE_MISSING_MAX);
}

// The record itself, exactly the keys the rules accept, apart from `at` (the source writes the server's time) and `by`.
export interface OverrideRecord {
  readonly recipeId: string;
  readonly recipeName: string;
  readonly model: OverrideModel;
  readonly missing: string;
}

export function overrideRecordOf(recipeId: unknown, recipeName: unknown, model: OverrideModel, reasons: readonly string[]): OverrideRecord | null {
  const id = typeof recipeId === 'string' ? recipeId.slice(0, 128) : '';
  if (id === '') return null;
  return { recipeId: id, recipeName: String(recipeName ?? '').trim().slice(0, 200), model, missing: missingText(reasons) };
}
