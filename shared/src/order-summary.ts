// order-summary.ts — PURE: what one supplier's tablet summary sheet shows.
//
// TypeScript port of js/orders/order-summary.js for Mise 2. Behaviour is identical, input for input:
// order-summary.spec.ts runs every test against BOTH files and parity.spec.ts compares their exports.
// The comments below are the ones the original paid for in bugs.
//
// ⚠️⚠️ THE SAME SELECTION, THE SAME LINES, AS THE WHATSAPP MESSAGE. This calls
// order-text's orderedItems() — the exact selection the send screen calls too — and builds
// its lines through order-text's own summaryLines(), the same function the message itself
// is built from. Two independent implementations of "what does this supplier's order
// look like" would be two places they could quietly disagree; a summary that
// showed one number while the message that actually reaches the supplier said
// another would be worse than no summary at all.
//
// ⚠️ MONEY NEVER REACHES order-text (29 Sep 2026). The amount is computed
// HERE, alongside the lines, and never folded into buildOrderMessage's output:
// adding a price to an ingredient cannot change one byte of what a supplier receives.

import { compareLabels, orderedRows, sortItems, summaryLines, itemLabel } from './order-text';
import { supplierLabel } from './supplier-label';
import { ingredientDisplayName } from './ingredient-name';
import { lineUnitCost, orderCost, type OrderCostResult } from './order-cost';
import { entryUnit } from './order-unit';

// ⚠️ MISE 2 ONLY: `pack` is the package word of a line that shows no unit of its own («bottiglia»), carried from order-text's
// summaryLines so the sheet can say «2 bottiglie» like the message does. Absent for every line the current app also draws alike.
export interface SummaryLine { label: string; qty: number; unit?: string; pack?: string }

export interface SummaryCostLine {
  label: string;
  qty: number;
  unit?: string;
  pack?: string;
  unitCost: number | null;
  vatRate: number | null;
}

export interface SupplierSummary {
  name: string;
  lines: SummaryLine[];
  costLines: SummaryCostLine[];
  totals: OrderCostResult;
}

interface Ing { id: string; name?: unknown; weight?: unknown; vatRate?: unknown }

// supplier: { id, name } | null; ingredients: that supplier's products,
// already lensed the way the Orders screen produces them — AFTER price-model's withPrices(), so an
// ingredient this account may read the price of already carries priceUnit/
// pricePerUnit/vatRate; one an employee may not simply has none, and its cost
// comes back null the same way an ingredient nobody has priced yet always has.
// entries: the draft ({ id: { qty, stock } }).
export function supplierSummary(supplier?: unknown, ingredients?: readonly unknown[] | null, entries?: unknown): SupplierSummary {
  const byId = entries as Record<string, unknown> | null | undefined;
  // ⚠️ PAIRED BY INGREDIENT, NOT BY LABEL (Mise 2, two names): two products whose invoice text is the same (it happens: one
  // description for two packs) used to collapse into one price. Every row carries the ingredient it came from, so each line keeps
  // its own name and its own price. `lines` stay the message's own text, in the message's own order (sortItems).
  const rows = orderedRows(ingredients, entries);
  const sorted = sortItems(rows.map(row => ({ ...row.item, row })));
  const lines = summaryLines(sorted.map(({ row: _row, ...item }) => item));

  // ⚠️ THE UNIT PRICES THE LINE — a busta costs a quarter of the cartone — so the line's
  // own unit (from the draft entry, found by the same ingredient) is what is priced,
  // and it travels on the cost line for the screens that show it.
  const costLines = sorted.map(({ row }, index): SummaryCostLine => {
    const { qty, unit, pack } = lines[index] as SummaryLine;
    const ing = row.ingredient as Ing;
    // The price of ONE of THIS line's unit; lineUnitCost() says «no price» rather than guess
    // when the chosen unit cannot be priced from the card.
    // ⚠️ `lines` above stay the message's own text (what the supplier reads); the sheet SHOWS the name to show.
    return {
      label: itemLabel(ingredientDisplayName(ing), ing.weight || ''),
      qty,
      ...(unit ? { unit } : {}),
      ...(pack ? { pack } : {}),
      unitCost: lineUnitCost(ing, ing, entryUnit(byId?.[ing.id], ing)),
      vatRate: ing.vatRate != null ? Number(ing.vatRate) : null,
    };
  // The sheet is read by the label it SHOWS, so it is sorted by it (the message's order follows the text sent, which can differ).
  }).sort((x, y) => compareLabels(x.label, y.label));

  return { name: supplierLabel(supplier), lines, costLines, totals: orderCost(costLines) };
}
