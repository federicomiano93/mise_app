// targetsModel.ts — the food cost target of each category (Federico, 12 Dec 2026), the pure half.
//
// `foodcost-targets/main` = { bakery, targets, updatedAt }, where `targets` maps a KEY to a percentage. A card with no target of its own
// follows its category's: nothing is copied onto the card, so changing one number here moves every card of the group at once.
// Which target a card is measured against is decided in ONE place, effectiveTarget (shared/foodcost-model.ts); this file only answers
// «what does this card's category say?» (`targetOf`, handed to the cost model inside the tables).
//
// ⚠️ THE KEY OF A CATEGORY IS ITS WORD, folded as the Ricettario folds it (`categoryKey`), behind a prefix: a venue's word can then never
// be taken for one of the two fixed groups, and can never be a name Firestore refuses (`__…__`). Renaming the word moves the key
// (foodcostSource.renameCategoryTarget, called by the Ricettario's rename).

import { CAKE_PRODUCT_PREFIX } from '@mise/shared/cake-model';
import type { Product } from '@mise/shared/foodcost-model';
import { categoryKey } from '@mise/shared/recipe-shelf';
import { kindOf } from './categoriesModel';
import type { CardCategories } from './categoriesModel';

export type CategoryTargets = Readonly<Record<string, number>>;

// Every cake's card, and every card with no category: the two groups of the list that are no word of the Ricettario.
export const CAKES_TARGET = 'cakes';
export const NONE_TARGET = 'none';
export const TARGET_MAX = 100;
// The rules' bound on the map (firestore.rules, foodcost-targets).
export const MAX_TARGETS = 200;

export const wordTargetKey = (word: string): string => `c:${categoryKey(word)}`;

// A percentage the app may use: more than 0, at most 100.
export const targetAllowed = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= TARGET_MAX;

// ⚠️ THE RULES CANNOT LOOK INSIDE THE MAP, so it is made safe here: whatever is not a usable percentage is no target.
export function readTargets(value: unknown): CategoryTargets {
  const out: Record<string, number> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, target] of Object.entries(value)) if (targetAllowed(target)) out[key] = target;
  return out;
}

// The group a card takes its target from: the same group the list draws it in (groupRows).
// ⚠️ THE PREFIX, NOT isCakeProductId: a cake not saved yet has no id after it, and is a cake all the same.
export function targetKeyOf(product: Product, categories: CardCategories): string {
  if (product.id.startsWith(CAKE_PRODUCT_PREFIX)) return CAKES_TARGET;
  const word = categories.wordOf(product);
  return word === '' ? NONE_TARGET : wordTargetKey(word);
}

// What the card's category says, or null.
export function categoryTarget(product: Product, categories: CardCategories, targets: CategoryTargets): number | null {
  const key = targetKeyOf(product, categories);
  return Object.hasOwn(targets, key) ? targets[key] ?? null : null;
}

// One row of the settings: a category and how many sold cards it holds.
export interface TargetRow {
  readonly key: string;
  // The Ricettario's word, or null for the two fixed groups (the screen names them).
  readonly name: string | null;
  readonly cards: number;
}

// The words in the order the list draws them, then the cakes (only where there is one, or a target already set), then «No category».
// Semi-finished cards are never sold: they are not counted.
export function targetRows(products: readonly Product[], categories: CardCategories, targets: CategoryTargets): TargetRow[] {
  const counts = new Map<string, number>();
  for (const product of products) {
    if (kindOf(product) === 'semi') continue;
    const key = targetKeyOf(product, categories);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const row = (key: string, name: string | null): TargetRow => ({ key, name, cards: counts.get(key) ?? 0 });
  const rows = categories.words.map(word => row(wordTargetKey(word), word));
  if (counts.has(CAKES_TARGET) || Object.hasOwn(targets, CAKES_TARGET)) rows.push(row(CAKES_TARGET, null));
  rows.push(row(NONE_TARGET, null));
  return rows;
}

// The sold cards that carry a target of their own although their category has one: what Save asks about.
// ⚠️ ONLY THE CATEGORIES BEING SET IN THIS SAVE: asked about every category, a «Yes» meant for the bread would wipe the numbers of the
// cakes somebody had just chosen to keep, and nothing could bring them back.
export function cardsWithOwnTarget(products: readonly Product[], categories: CardCategories, edits: TargetEdits): Product[] {
  return products.filter(product => {
    if (kindOf(product) === 'semi' || product.foodCostTarget === null) return false;
    const key = targetKeyOf(product, categories);
    return Object.hasOwn(edits, key) && edits[key] !== null;
  });
}

// The targets a person changed, and nothing else: key → the new number, or null to take it off.
export type TargetEdits = Readonly<Record<string, number | null>>;

// What is held, with the changed ones laid over it.
// ⚠️ EVERY OTHER KEY IS KEPT, the ones no row shows included: a word taken off the Ricettario's list may come back, and its target with it.
export function withEdits(stored: CategoryTargets, edits: TargetEdits): CategoryTargets {
  const out: Record<string, number> = { ...stored };
  for (const [key, target] of Object.entries(edits)) {
    if (target === null) delete out[key]; else out[key] = target;
  }
  return out;
}

// The rules hold at most MAX_TARGETS: past it the ones no row shows go too, or the save would be refused.
export function withinBound(stored: CategoryTargets, edits: TargetEdits, shownKeys: readonly string[]): TargetEdits {
  const all = Object.keys(withEdits(stored, edits));
  if (all.length <= MAX_TARGETS) return edits;
  return { ...edits, ...Object.fromEntries(all.filter(key => !shownKeys.includes(key)).map(key => [key, null])) };
}

// A word of the Ricettario renamed: its target goes with it. The same object when there is nothing to move.
export function renamedTargets(targets: CategoryTargets, oldWord: string, newWord: string): CategoryTargets {
  const from = wordTargetKey(oldWord);
  const to = wordTargetKey(newWord);
  if (from === to || !Object.hasOwn(targets, from)) return targets;
  const { [from]: moved, ...rest } = targets;
  return moved === undefined ? targets : { ...rest, [to]: moved };
}
