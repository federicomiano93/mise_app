// price-makes.ts — what one unit sold of a Food cost product is made of (Mise 2 only, bookings categories, 28 Dec 2026).
//
// NEW IN MISE 2, no original in the current app. PURE: no Firebase, no DOM, no dictionary.
//
// The booking form and its summary run for people who cannot open Food cost, so the owner's Save of the bookings settings copies onto
// the price list (`price-list/bookings`) how many RAW grams of each recipe, and of each ingredient added straight to the product, go
// into ONE unit sold: a kilo, a piece, a pack. ⚠️ WEIGHTS ONLY: never a cost, a margin or a loss percentage.
//
//   one batch puts in its lines' raw kilos and gives `unitsPerBatch` units, so one unit takes  line ÷ units.
//
// For a product sold by the kilo the units are the kilos that come OUT of the oven (productCooking), so the oven loss is already in the
// raw grams. A semi-finished card on a line is opened: Q finished kilos of it take Q ÷ its output of each of its own lines.
//
// ⚠️ NEVER GUESSED: anything not known (no pieces a batch, a cooked weight heavier than the raw one, a piece of unknown weight, a line of
// 0, a card gone, a loop) makes the whole answer null, and the summary lists the product as not worked out.

import { MAX_SEMI_DEPTH, currentProduct, isLegacyProduct, lineRawKg, productCooking, unitsPerBatch } from './foodcost-model';
import type { CostTables, Product, Table } from './foodcost-model';
import { ingredientDisplayName } from './ingredient-name';
import { MAX_MAKES, cleanMakes } from './price-list';
import type { PriceMake } from './price-list';

function lookup(table: Table | null | undefined, id: string): unknown {
  if (!table) return undefined;
  if (table instanceof Map) return table.get(id) as unknown;
  return Object.prototype.hasOwnProperty.call(table, id) ? (table as Record<string, unknown>)[id] : undefined;
}

class Unknown extends Error {}
class NotRead extends Error {}

type Part = { recipeId: string; grams: number } | { ingredientId: string; name: string; grams: number };

// The raw grams of every recipe and ingredient in `times` batches of a card.
function partsOf(product: Product, times: number, tables: CostTables, chain: readonly string[]): Part[] {
  if (product.components.length === 0) throw new Unknown();
  return product.components.flatMap((line): Part[] => {
    if (line.kind === 'semi') {
      if (chain.includes(line.productId) || chain.length > MAX_SEMI_DEPTH) throw new Unknown();
      const raw = lookup(tables.products, line.productId);
      const card = raw && typeof raw === 'object' ? readable({ ...raw, id: line.productId }, tables) : null;
      const output = card === null ? null : outputKgOf(card, tables);
      if (card === null || output === null || !(line.qtyKg > 0)) throw new Unknown();
      return partsOf(card, times * line.qtyKg / output, tables, [...chain, line.productId]);
    }
    if (line.kind === 'ingredient') {
      // ⚠️ No table at all is «not read here»; a table without the ingredient is an ingredient somebody deleted.
      if (!tables.ingredients) throw new NotRead();
      const ingredient = lookup(tables.ingredients, line.ingredientId);
      if (!ingredient) throw new Unknown();
      const kg = lineRawKg(line, tables);
      const name = ingredientDisplayName(ingredient);
      if (kg === null || !(kg > 0) || name === '') throw new Unknown();
      return [{ ingredientId: line.ingredientId, name, grams: kg * 1000 * times }];
    }
    if (!(line.qtyKg > 0) || (tables.recipes && !lookup(tables.recipes, line.recipeId))) throw new Unknown();
    return [{ recipeId: line.recipeId, grams: line.qtyKg * 1000 * times }];
  });
}

// The card with its lines raw. ⚠️ One saved before the switch holds FINISHED kilos, turned raw through its recipes' loss: with a recipe
// gone the raw kilos cannot be known. The prices are left out: Food cost rounds those raw kilos to keep the line's COST, and a weight
// that moved with the price of flour would read as «changed».
function readable(product: unknown, tables: CostTables): Product | null {
  const current = currentProduct(product, { ...tables, ingredients: undefined });
  if (current === null || !isLegacyProduct(product)) return current;
  const missing = current.components.some(line => line.kind === undefined && !lookup(tables.recipes, line.recipeId));
  return missing ? null : current;
}

// What a batch weighs once made, or null: a line of unknown weight would make it too light, and every unit too rich.
function outputKgOf(product: Product, tables: CostTables): number | null {
  if (product.components.some(line => lineRawKg(line, tables) === null)) return null;
  const { outputKg } = productCooking(product, tables);
  return outputKg !== null && outputKg > 0 ? outputKg : null;
}

// What one unit sold is made of; null when it cannot be known; undefined when it needs an ingredient and `tables.ingredients` was not handed
// in (not read here: the caller then keeps what is published).
export function productMakes(product: unknown, tables: CostTables): PriceMake[] | null | undefined {
  try {
    const card = readable(product, tables);
    if (card === null) return null;
    const parts = partsOf(card, 1, tables, [card.id]);
    const units = unitsPerBatch(card, { kg: outputKgOf(card, tables) ?? 0 });
    if (units === null || !(units > 0)) return null;
    const total = new Map<string, Part>();
    for (const part of parts) {
      const key = 'recipeId' in part ? `r:${part.recipeId}` : `i:${part.ingredientId}`;
      total.set(key, { ...part, grams: (total.get(key)?.grams ?? 0) + part.grams / units });
    }
    // More than the list holds: cutting some off would be a wrong total.
    if (total.size > MAX_MAKES) return null;
    const makes = cleanMakes([...total.values()]);
    return makes !== null && makes.length === total.size ? makes : null;
  } catch (err) {
    if (err instanceof NotRead) return undefined;
    if (err instanceof Unknown) return null;
    throw err;
  }
}
