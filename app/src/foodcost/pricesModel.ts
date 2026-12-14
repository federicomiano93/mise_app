// pricesModel.ts — the «Overview» page (it was «Suggested prices» until 13 Dec 2026), the pure half: which products it lists, what each
// row shows (the food cost against its target, the selling price, the suggested price, the margin), the status filter, the order, and the
// filters that live in the address (`/food-cost/prices?cat=<group>&q=<text>&light=<red|amber|green|todo>&sort=name`). Plain data in, plain
// data out. ⚠️ NO SECOND SUMS: the figures are `costProduct`'s, the target beside the % is `measuredTarget`, the price is `priceRow`'s.

import { costProduct, effectiveTarget, measuredTarget, nameMatches, productionCost, resaleFigures, suggestedGrossPrice } from '@mise/shared/foodcost-model';
import type { CostResult, CostTables, Product, SaleUnit } from '@mise/shared/foodcost-model';
import type { Money } from '@mise/shared/currency';
import { kindOf } from './categoriesModel';
import { percentText } from './productRowModel';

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
  // What the list shows for the same product: its food cost %, light, margin and what is still missing.
  readonly result: CostResult;
  // The target the food cost % is measured against (a card with a resale item has a blended one); null when there is none.
  readonly target: number | null;
  // The card has a resale item, so `target` is the BLENDED one (measuredTarget), not the number the person set.
  readonly resale: boolean;
}

// ⚠️ THE SAME SUM AS SuggestedPrice.tsx: the cost per unit first, then the price from the VAT rate and the food cost target.
export function priceRow(product: Product, tables: CostTables): PriceRow {
  const result = costProduct(product, tables);
  const target = measuredTarget(product, tables, result.unitCost, result.packaging);
  const resale = (result.packaging.resaleCost ?? 0) > 0;
  const cost = productionCost(product, tables);
  if (cost.unitCost === null) return { product, price: null, unit: null, missing: 'cost', partial: cost.partial, result, target, resale };
  const price = suggestedGrossPrice({ unitCost: cost.unitCost, vatRate: product.vatRate, targetPct: effectiveTarget(product, tables), ...resaleFigures(product, tables) });
  return { product, price, unit: cost.unit, missing: price === null ? 'target' : null, partial: cost.partial, result, target, resale };
}

// Every FINISHED product (a cake's card counts, a semi-finished card never does), priced.
export function finishedPriceRows(products: readonly Product[], tables: CostTables): PriceRow[] {
  return products.filter(product => kindOf(product) === 'finished').map(product => priceRow(product, tables));
}

export const filterByName = (rows: readonly PriceRow[], query: string): PriceRow[] => rows.filter(row => nameMatches(row.product, query));

// ── The status filter ──

// The light of a row. «todo» is a product with no food cost % (it cannot be costed) or with no target to measure it against.
export type Light = 'red' | 'amber' | 'green' | 'todo';
export const LIGHTS: readonly Light[] = ['red', 'amber', 'green', 'todo'];

export function lightOf(row: PriceRow): Light {
  const { foodCostPct, status } = row.result;
  return foodCostPct === null || status === null ? 'todo' : status;
}

export const filterLight = (rows: readonly PriceRow[], light: Light | null): PriceRow[] => (light === null ? [...rows] : rows.filter(row => lightOf(row) === light));

export function lightCounts(rows: readonly PriceRow[]): Record<Light, number> {
  const counts: Record<Light, number> = { red: 0, amber: 0, green: 0, todo: 0 };
  for (const row of rows) counts[lightOf(row)] += 1;
  return counts;
}

// ── The order ──

export type SortMode = 'worst' | 'name';

// Worst first = how far above ITS OWN target the food cost is (food cost % / target, highest first); then the products costed with no
// target, by food cost % high to low; then the ones that cannot be costed, A to Z. «name» is plain A to Z in the interface language.
export function sortOverviewRows(rows: readonly PriceRow[], sort: SortMode, locale: string): PriceRow[] {
  const byName = (a: PriceRow, b: PriceRow): number => a.product.name.localeCompare(b.product.name, locale) || a.product.id.localeCompare(b.product.id);
  if (sort === 'name') return [...rows].sort(byName);
  const rank = (row: PriceRow): 0 | 1 | 2 => (row.result.foodCostPct === null ? 2 : row.target === null ? 1 : 0);
  const badness = (row: PriceRow): number => {
    const pct = row.result.foodCostPct ?? 0;
    return row.target === null ? pct : pct / row.target;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? 0 : badness(b) - badness(a)) || byName(a, b));
}

// ── What the cell beside the food cost % says ──

// «30%» for a whole number, two decimals otherwise («22,17%», a card with a resale item has a blended target); «—» when there is none.
export function targetText(target: number | null, money: Money): string {
  if (target === null) return '—';
  return Number.isInteger(target) ? `${target}%` : percentText(target, money);
}

// ── The filters in the address ──

export interface PricesFilter {
  readonly q: string;
  // The group keys switched on, in the order they were written; none = «All».
  readonly cats: readonly string[];
  // The status chosen; null = «All». An unknown word in the address is ignored.
  readonly light: Light | null;
  readonly sort: SortMode;
}

export function parseFilter(search: string): PricesFilter {
  const params = new URLSearchParams(search);
  const cats = [...new Set(params.getAll('cat').filter(key => key !== ''))];
  const light = LIGHTS.find(known => known === params.get('light')) ?? null;
  return { q: params.get('q') ?? '', cats, light, sort: params.get('sort') === 'name' ? 'name' : 'worst' };
}

// '' for no filter, else the query string with its «?».
export function filterSearch(filter: PricesFilter): string {
  const params = new URLSearchParams();
  for (const key of filter.cats) params.append('cat', key);
  if (filter.q !== '') params.set('q', filter.q);
  if (filter.light !== null) params.set('light', filter.light);
  if (filter.sort === 'name') params.set('sort', 'name');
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
