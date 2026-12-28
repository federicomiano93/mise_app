// booking-needs.ts — what the bookings of a few days ask of the kitchen (Mise 2 only, bookings summary, 28 Dec 2026).
//
// NEW IN MISE 2, no original in the current app. PURE: no Firebase, no DOM, no dictionary, no order for the reader's language.
//
//   line → units sold (kilos, pieces, packs) → × what one unit takes (the price list's `makes`, RAW grams)
//        → each recipe opened down to its base ingredients.
//
// ⚠️ A RECIPE INSIDE A RECIPE IS ASKED FOR FINISHED: a row «250 g of cream» wants 250 g of cream as it comes off the stove, so what goes
// into the pot is 250 ÷ (1 − the cream's loss) — the rule costRecipe prices by. The recipes in `makes` are raw already.
// ⚠️ NOTHING IS LEFT OUT IN SILENCE: whatever cannot be worked out is in `uncounted`, with why.
// ⚠️ A customer's change («senza cipolla») moves no weight: the quantities are the recipe's, and `withChanges` says how many have one.

import { ingredientGrams, isWeighableUnit, linkOf, normalizeLossPct, unitOf } from './catalogue-model';
import { foldName, itemNamed } from './price-list';
import type { PriceItem } from './price-list';
import { MAX_RECIPE_DEPTH } from './recipe-cost-model';

export type NeedLine = {
  readonly productId: string | null;
  readonly name: string;
  readonly qty: number;
  readonly unit: 'pcs' | 'kg';
  readonly weightKg: number | null;
  readonly packSize: number | null;
  readonly packUnit: 'g' | 'kg' | 'pcs' | null;
  readonly note: string;
};
export type NeedBooking = { readonly status: string; readonly total: number | null; readonly lines: readonly NeedLine[] };

// How many of a product, in one way of selling it: 6 pieces of 1.5 kg, 3 kg, 2 packs of 250 g.
export type NeedVariant = {
  readonly qty: number;
  readonly unit: 'pcs' | 'kg' | 'pack';
  readonly weightKg: number | null;
  readonly packSize: number | null;
  readonly packUnit: 'g' | 'kg' | 'pcs' | null;
};
export type Quantities = { readonly pieces: number; readonly packs: number; readonly kg: number };
export type NeedProduct = Quantities & {
  readonly key: string;
  readonly name: string;
  readonly category: string | null;
  readonly variants: readonly NeedVariant[];
};
export type NeedWeight = { readonly key: string; readonly name: string; readonly grams: number };

export type UncountedReason =
  // A line: typed by hand; a product no longer on the list; one with no recipe published; sold in a way the list no longer says.
  | 'free-text' | 'not-listed' | 'no-recipe' | 'other-unit'
  // A recipe: gone; with no weight in it; holding itself; too many recipes one inside the other.
  | 'recipe-gone' | 'recipe-empty' | 'recipe-loop' | 'recipe-deep'
  // A row of a recipe: an ingredient at 0; one in pieces, spoons or «to taste».
  | 'row-zero' | 'row-no-weight';
export type Uncounted = { readonly reason: UncountedReason; readonly name: string; readonly within: string | null };

export type BookingNeeds = Quantities & {
  readonly bookings: number;
  readonly withChanges: number;
  readonly takings: number;
  // Bookings with no price in all: `takings` leaves them out.
  readonly withoutTotal: number;
  readonly products: readonly NeedProduct[];
  // Raw kilos to weigh out, heaviest first.
  readonly preparations: readonly NeedWeight[];
  readonly ingredients: readonly NeedWeight[];
  readonly uncounted: readonly Uncounted[];
};

type Recipe = { readonly name?: unknown; readonly lossPct?: unknown; readonly ingredients?: unknown };
type RecipeTable = ReadonlyMap<string, unknown>;

const amount = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// The units of the list's price a line asks for (kilos, pieces, packs), or null when the line and the list no longer speak alike.
function unitsOf(line: NeedLine, item: PriceItem): number | null {
  const qty = amount(line.qty);
  if (item.per === 'kg') {
    if (line.packSize !== null) return null;
    if (line.unit === 'kg') return qty;
    return amount(line.weightKg) > 0 ? qty * amount(line.weightKg) : null;
  }
  if (line.unit !== 'pcs') return null;
  if (item.per === 'pack') return line.packSize === item.packSize && line.packUnit === item.packUnit ? qty : null;
  return line.packSize === null ? qty : null;
}

export function variantOf(line: NeedLine): NeedVariant {
  const qty = amount(line.qty);
  if (line.unit === 'kg') return { qty, unit: 'kg', weightKg: null, packSize: null, packUnit: null };
  if (line.packSize !== null) return { qty, unit: 'pack', weightKg: null, packSize: line.packSize, packUnit: line.packUnit };
  return { qty, unit: 'pcs', weightKg: line.weightKg, packSize: null, packUnit: null };
}

const quantitiesOf = (variants: Iterable<NeedVariant>): Quantities => {
  let pieces = 0;
  let packs = 0;
  let kg = 0;
  for (const variant of variants) {
    if (variant.unit === 'kg') kg += variant.qty;
    else if (variant.unit === 'pack') packs += variant.qty;
    else {
      pieces += variant.qty;
      kg += variant.qty * amount(variant.weightKg);
    }
  }
  return { pieces: round3(pieces), packs: round3(packs), kg: round3(kg) };
};

// The bookings that count: every one that was not cancelled, collected ones included (they were made too).
export const countedBookings = <T extends { readonly status: string }>(bookings: readonly T[]): T[] =>
  bookings.filter(booking => booking.status !== 'cancelled');

// Which product a line is of. A line typed by hand whose name is exactly a product's is that product, as the form itself takes it.
export function productOfLine(line: NeedLine, items: readonly PriceItem[]): { readonly key: string; readonly item: PriceItem | null } {
  const item = line.productId === null ? itemNamed(line.name, items) : items.find(one => one.productId === line.productId) ?? null;
  return { key: item?.productId ?? line.productId ?? `name:${foldName(line.name)}`, item };
}

export function bookingNeeds(bookings: readonly NeedBooking[], items: readonly PriceItem[], recipes: RecipeTable): BookingNeeds {
  const counted = countedBookings(bookings);
  const products = new Map<string, { name: string; category: string | null; variants: Map<string, NeedVariant> }>();
  const uncounted = new Map<string, Uncounted>();
  const miss = (reason: UncountedReason, name: string, within: string | null = null): void => {
    uncounted.set(JSON.stringify([reason, foldName(name), within]), { reason, name, within });
  };
  // What every unit sold asks for, before any recipe is opened: the products a recipe is for are kept to name one that is gone.
  const asked = new Map<string, { grams: number; products: Set<string> }>();
  const linked = new Map<string, { name: string; grams: number }>();
  const unlinked = new Map<string, { name: string; grams: number }>();
  const add = (map: Map<string, { name: string; grams: number }>, key: string, name: string, grams: number): void => {
    const held = map.get(key);
    if (held) held.grams += grams;
    else map.set(key, { name, grams });
  };

  for (const line of counted.flatMap(booking => booking.lines)) {
    const { key, item } = productOfLine(line, items);
    const name = item?.name ?? line.name;
    const product = products.get(key) ?? { name, category: item?.category ?? null, variants: new Map<string, NeedVariant>() };
    products.set(key, product);
    const variant = variantOf(line);
    const variantKey = JSON.stringify([variant.unit, variant.weightKg, variant.packSize, variant.packUnit]);
    product.variants.set(variantKey, { ...variant, qty: round3(variant.qty + (product.variants.get(variantKey)?.qty ?? 0)) });

    if (item === null) { miss(line.productId === null ? 'free-text' : 'not-listed', name); continue; }
    if (item.makes === null) { miss('no-recipe', name); continue; }
    const units = unitsOf(line, item);
    if (units === null) { miss('other-unit', name); continue; }
    for (const make of item.makes) {
      const grams = make.grams * units;
      if ('ingredientId' in make) { add(linked, make.ingredientId, make.name, grams); continue; }
      const held = asked.get(make.recipeId) ?? { grams: 0, products: new Set<string>() };
      held.grams += grams;
      held.products.add(name);
      asked.set(make.recipeId, held);
    }
  }

  const preparations = new Map<string, { name: string; grams: number }>();
  // `grams` RAW grams of a recipe: added to the preparations, its rows shared out in proportion.
  const open = (id: string, recipe: Recipe, name: string, grams: number, branch: readonly string[]): void => {
    add(preparations, id, name, grams);
    const rows = Array.isArray(recipe.ingredients) ? (recipe.ingredients as unknown[]).filter(row => row !== null && typeof row === 'object') : [];
    const weightOf = (row: unknown): number => (isWeighableUnit(unitOf(row)) ? amount(ingredientGrams(row)) : 0);
    const total = rows.reduce<number>((sum, row) => sum + weightOf(row), 0);
    if (!(total > 0)) { miss('recipe-empty', name); return; }
    for (const row of rows) {
      const label = textOf((row as { label?: unknown }).label);
      const weight = weightOf(row);
      if (weight === 0) {
        if (label !== '') miss(isWeighableUnit(unitOf(row)) ? 'row-zero' : 'row-no-weight', label, name);
        continue;
      }
      const share = grams * weight / total;
      const link = linkOf(row);
      if (link === null) { add(unlinked, foldName(label), label, share); continue; }
      if (link.kind === 'ingredient') { add(linked, link.refId, label, share); continue; }
      const sub = recipes.get(link.refId) as Recipe | undefined;
      const subName = textOf(sub?.name) || label;
      if (branch.includes(link.refId)) miss('recipe-loop', subName, name);
      else if (!sub) miss('recipe-gone', subName, name);
      else if (branch.length >= MAX_RECIPE_DEPTH) miss('recipe-deep', subName, name);
      else open(link.refId, sub, subName, share / (1 - normalizeLossPct(sub.lossPct) / 100), [...branch, link.refId]);
    }
  };
  for (const [id, { grams, products: users }] of asked) {
    const recipe = recipes.get(id) as Recipe | undefined;
    if (recipe) open(id, recipe, textOf(recipe.name) || [...users].join(', '), grams, [id]);
    else for (const user of users) miss('recipe-gone', user);
  }
  // A row nobody linked joins the linked ingredient of the same name, when there is exactly one: two «Farina 00» would each read short.
  const byName = new Map<string, string[]>();
  for (const [id, { name }] of linked) byName.set(foldName(name), [...(byName.get(foldName(name)) ?? []), id]);
  for (const [key, { name, grams }] of unlinked) {
    const same = byName.get(key) ?? [];
    if (same.length === 1) add(linked, same[0]!, name, grams);
    else add(linked, `name:${key}`, name, grams);
  }

  const heaviest = (map: Map<string, { name: string; grams: number }>): NeedWeight[] => [...map.entries()]
    .map(([key, { name, grams }]) => ({ key, name, grams: round3(grams) }))
    .sort((a, b) => b.grams - a.grams || a.name.localeCompare(b.name));
  const list = [...products.entries()].map(([key, { name, category, variants }]) => ({
    key, name, category, variants: [...variants.values()], ...quantitiesOf(variants.values()),
  }));
  return {
    ...quantitiesOf(list.flatMap(product => product.variants)),
    bookings: counted.length,
    withChanges: counted.filter(booking => booking.lines.some(line => line.note.trim() !== '')).length,
    takings: Math.round(counted.reduce((sum, booking) => sum + amount(booking.total), 0) * 100) / 100,
    withoutTotal: counted.filter(booking => booking.total === null).length,
    products: list,
    preparations: heaviest(preparations),
    ingredients: heaviest(linked),
    uncounted: [...uncounted.values()],
  };
}
