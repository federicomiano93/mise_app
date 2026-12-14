// ingredient-name.ts — the ONE place that decides which name of an ingredient the app SHOWS.
//
// TypeScript port of js/ingredient-name.js for Mise 2. Behaviour is identical, input for input:
// ingredient-name.spec.ts runs every test against BOTH files, parity.spec.ts compares their
// exports and odd-inputs.spec.ts feeds both the same strange values. The comments below are the
// ones the original paid for in bugs.
//
// An ingredient is SHOWN under TWO names (Mise 2, «two names», Dec 2026): `invoiceName` («nome in fattura») is the
// description as the supplier's invoice writes it, saved by the invoice import and never typed — it is how the import
// recognises the product, and the supplier reads it in the order; `name` («nome lista ordini») is the one name a person
// types and every other place uses. Old documents may still carry a third, `shortName`: it stays readable (the screens
// show it first, as before) and is drained card by card — a card saved for any reason writes its displayed name into
// `name` and clears `shortName` (ingredientCardModel.ts). Rule: every SCREEN shows the short name when there is one,
// else the name. Two things never follow it, on purpose:
//   * what is SENT to a supplier (the order text) and the names frozen into an order record say what the supplier
//     read on the day — supplierMessageName below;
//   * what is PRINTED on a label (the recipe label model) keeps `name`.
// Same model as supplier-label.js.
//
// PURE, one pure import (the lot rule of the invoice reader): shared by Orders, Inventory, Food cost and the Catalogue (a calculation
// shared by several features lives in the shared base).

import { stripLot } from './invoice-zip/lot-text';

// The three names an ingredient may carry. Anything at all may arrive (a document is data), so
// every field is `unknown`; `?.` is the original's own way of reading them, kept as it was.
interface NamedIngredient {
  name?: unknown;
  shortName?: unknown;
  invoiceName?: unknown;
  usualSupplierId?: unknown;
}

export function ingredientDisplayName(ing: unknown): string {
  const card = ing as NamedIngredient | null | undefined;
  const short = typeof card?.shortName === 'string' ? card.shortName.trim() : '';
  if (short) return short;
  return String(card?.name || '');
}

// ⚠️ MISE 2 ONLY (the current app sends `name`): the name the SUPPLIER reads in an order — the invoice name when the
// ingredient has one (the supplier's own wording, trimmed), else `name`. Used by the message, the frozen names of a sent
// order and the price match of the summary, so the three can never part.
export function supplierMessageName(ing: unknown): string {
  const card = ing as NamedIngredient | null | undefined;
  // ⚠️ A LINE SENT TO ANOTHER SUPPLIER (line-supplier.ts marks the copy with `usualSupplierId`): the invoice name is the USUAL
  // supplier's wording, so this supplier reads the name instead.
  if (typeof card?.usualSupplierId === 'string' && card.usualSupplierId !== '') return String(card.name || '');
  // Leading asterisks and spaces go: WhatsApp reads a pair of asterisks as bold, and an invoice line may well start with one.
  const stored = typeof card?.invoiceName === 'string' ? card.invoiceName.replace(/^[*\s]+/, '').trim() : '';
  // The lot and the expiry of ONE delivery are no part of the product's name: the import leaves them out since Dec 2026, the names it
  // saved before still carry them. A name that is nothing else is sent as it is.
  const bare = stripLot(stored);
  const invoice = bare === stored ? stored : bare.replace(/\s+/g, ' ').replace(/^[\s\-–,;:.]+|[\s\-–,;:]+$/g, '') || stored;
  if (invoice) return invoice;
  return String(card?.name || '');
}

// Does a typed search hit this ingredient by ANY of its three names? `normalize` is the caller's own
// text folding (case, accents); `query` is already normalized; an empty query matches everything.
export function ingredientNameMatches(ing: unknown, query: string, normalize: (value: unknown) => string): boolean {
  if (!query) return true;
  const card = ing as NamedIngredient | null | undefined;
  return [card?.name, card?.shortName, card?.invoiceName].some(v => normalize(v).includes(query));
}
