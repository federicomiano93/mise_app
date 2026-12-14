// The addresses of Food cost, in one place so the section, the list's rows and the screens one
// level down cannot disagree.
//
//   /food-cost                       the list of products
//   /food-cost/product/<id>          one product (the id percent-encoded)
//   /food-cost/product/<id>/history  that product's margin history
//   /food-cost/settings              the hourly labour cost (whoever runs the place)
//   /food-cost/prices                the suggested selling prices of every finished product; its filters are in the query
//                                    (?cat=<group>&q=<text>, see pricesModel.ts)
//   /food-cost/expenses              the costs register (13 Dec 2026), for whoever runs the place in an Italian venue; its month is in the query
//                                    (?month=YYYY-MM)
//   anything else                    unknown: the section goes back to /food-cost
//
// ⚠️ FOOD COST IS VIEW-ONLY (step B2, 29 Nov 2026): a card is made and edited in the Ricettario. The addresses that used to make one here —
// `/food-cost/new`, the recipe's entry `/food-cost?recipe=<rid>` and the narrowed list `/food-cost?using=<rid>` — now go to the list, and so
// does a `?recipe=` or `?using=` on a card (a link somebody saved, a phone's history): nothing 404s, the query is simply gone.
import { recipeIdParam } from '@mise/shared/recipe-link';

export const FOODCOST_PATH = '/food-cost';

export type FoodcostView =
  | { readonly kind: 'list' }
  | { readonly kind: 'product'; readonly id: string }
  | { readonly kind: 'history'; readonly id: string }
  | { readonly kind: 'settings' }
  | { readonly kind: 'prices' }
  | { readonly kind: 'expenses' }
  | { readonly kind: 'unknown' };

export const settingsPath = `${FOODCOST_PATH}/settings`;
export const pricesPath = `${FOODCOST_PATH}/prices`;
export const expensesPath = `${FOODCOST_PATH}/expenses`;
export const productPath = (id: string): string => `${FOODCOST_PATH}/product/${encodeURIComponent(id)}`;
export const historyPath = (id: string): string => `${FOODCOST_PATH}/product/${encodeURIComponent(id)}/history`;

// A segment as it was typed, back to the id it stands for; null when it is not valid percent-
// encoding («%», «%E0%A4%A»).
function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

// `rest` is what follows /food-cost in the address AS IT IS WRITTEN (the location's pathname with
// the section's path cut off): each segment is split first and decoded after, so a product id with
// a slash, a percent sign or a space in it (it is a Firestore document id) comes back whole. React
// Router's own «*» parameter is not used for this: it has already decoded the address once, and a
// «%» in an id would be decoded a second time.
export function parseFoodcostPath(rest: string | undefined): FoodcostView {
  const parts = (rest ?? '').split('/').filter(part => part !== '');
  const [first, second, third] = parts;
  if (parts.length === 0) return { kind: 'list' };
  if (parts.length === 1 && first === 'settings') return { kind: 'settings' };
  if (parts.length === 1 && first === 'prices') return { kind: 'prices' };
  if (parts.length === 1 && first === 'expenses') return { kind: 'expenses' };
  if (first === 'product' && second !== undefined && (parts.length === 2 || (parts.length === 3 && third === 'history'))) {
    const id = decoded(second);
    // An empty id is not a product (and not a Firestore document id either).
    if (id !== null && id !== '') return parts.length === 2 ? { kind: 'product', id } : { kind: 'history', id };
  }
  return { kind: 'unknown' };
}

// A sheet takes the whole width and hides the list: the prices overview and the costs register.
export const isSheet = (view: { readonly kind: string }): boolean => view.kind === 'prices' || view.kind === 'expenses';

// The views that are drawn: an unknown address is only ever a redirect.
export type ShownView = Exclude<FoodcostView, { readonly kind: 'unknown' }>;

export type Resolved = { readonly redirect: string } | { readonly view: ShownView };

// `search` is the address's query string as it is written. The prices sheet's filters are its own query and stay; on any other view a
// `?recipe=` or `?using=` is the old way in from a recipe, and the address is replaced by the same one without it.
export function resolveFoodcostPath(rest: string | undefined, search: string = ''): Resolved {
  const view = parseFoodcostPath(rest);
  if (view.kind === 'unknown') return { redirect: FOODCOST_PATH };
  if (view.kind === 'settings' || view.kind === 'prices' || view.kind === 'expenses') return { view };
  if (recipeIdParam(search, 'recipe') !== null || recipeIdParam(search, 'using') !== null) {
    return { redirect: view.kind === 'list' ? FOODCOST_PATH : view.kind === 'product' ? productPath(view.id) : historyPath(view.id) };
  }
  return { view };
}
