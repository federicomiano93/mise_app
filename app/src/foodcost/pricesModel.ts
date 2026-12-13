// pricesModel.ts — the «Suggested prices» sheet, the pure half: which products it lists, the price each one gets, the order, and the
// filters that live in the address (`/food-cost/prices?cat=<group>&cat=<group>&q=<text>`). Plain data in, plain data out.

import { effectiveTarget, nameMatches, productionCost, resaleFigures, suggestedGrossPrice } from '@mise/shared/foodcost-model';
import type { CostTables, Product, SaleUnit } from '@mise/shared/foodcost-model';
import { kindOf } from './categoriesModel';

export interface PriceRow {
  readonly product: Product;
  // The suggested gross price, or null when it cannot be worked out.
  readonly price: number | null;
  // What the price is per; null while there is no cost per unit yet.
  readonly unit: SaleUnit | null;
  // Why there is no price: no cost per unit yet, or a missing VAT rate or target. null when there is a price.
  readonly missing: 'cost' | 'target' | null;
  // Part of the product has no price, so the right price is higher than the one shown.
  readonly partial: boolean;
}

// ⚠️ THE SAME SUM AS SuggestedPrice.tsx: the cost per unit first, then the price from the VAT rate and the food cost target.
export function priceRow(product: Product, tables: CostTables): PriceRow {
  const cost = productionCost(product, tables);
  if (cost.unitCost === null) return { product, price: null, unit: null, missing: 'cost', partial: cost.partial };
  const price = suggestedGrossPrice({ unitCost: cost.unitCost, vatRate: product.vatRate, targetPct: effectiveTarget(product, tables), ...resaleFigures(product, tables) });
  return { product, price, unit: cost.unit, missing: price === null ? 'target' : null, partial: cost.partial };
}

// Every FINISHED product (a cake's card counts, a semi-finished card never does), priced.
export function finishedPriceRows(products: readonly Product[], tables: CostTables): PriceRow[] {
  return products.filter(product => kindOf(product) === 'finished').map(product => priceRow(product, tables));
}

// A–Z in the interface language (what the list uses), the rows with a price first, the ones without (the «—» rows) after them.
export function sortPriceRows(rows: readonly PriceRow[], locale: string): PriceRow[] {
  return [...rows].sort((a, b) => {
    const priced = Number(a.price === null) - Number(b.price === null);
    return priced || a.product.name.localeCompare(b.product.name, locale) || a.product.id.localeCompare(b.product.id);
  });
}

export const filterByName = (rows: readonly PriceRow[], query: string): PriceRow[] => rows.filter(row => nameMatches(row.product, query));

// ── The filters in the address ──

export interface PricesFilter {
  readonly q: string;
  // The group keys switched on, in the order they were written; none = «All».
  readonly cats: readonly string[];
}

export function parseFilter(search: string): PricesFilter {
  const params = new URLSearchParams(search);
  const cats = [...new Set(params.getAll('cat').filter(key => key !== ''))];
  return { q: params.get('q') ?? '', cats };
}

// '' for no filter, else the query string with its «?».
export function filterSearch(filter: PricesFilter): string {
  const params = new URLSearchParams();
  for (const key of filter.cats) params.append('cat', key);
  if (filter.q !== '') params.set('q', filter.q);
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

// The keys that count: a key the venue has no group for (an old link, a category since removed) is ignored.
export function activeCats(cats: readonly string[], present: readonly string[]): string[] {
  return cats.filter(key => present.includes(key));
}

// A chip pressed: on becomes off and off becomes on; with none left on, the sheet is back to «All».
export function toggleCat(cats: readonly string[], key: string, present: readonly string[]): string[] {
  const active = activeCats(cats, present);
  return active.includes(key) ? active.filter(k => k !== key) : [...active, key];
}
