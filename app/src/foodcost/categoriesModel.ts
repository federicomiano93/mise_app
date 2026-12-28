// categoriesModel.ts — the groups the Food cost list is drawn in (Mise 2, model 4, 20 Nov 2026), the pure half.
//
// A category is `foodcost-categories/{id}` = { bakery, name, rank }. A card holds the category's id (`categoryId`); an id whose
// document is gone reads as «no category», so removing a category rewrites no card. `rank` is the order of the list (the order
// they were made, Date.now() at creation). Everything here is plain data in, plain data out: the store holds the state and the
// screens draw it.

import { isCakeProductId } from '@mise/shared/cake-model';
import type { CardCategories, Category } from '@mise/shared/card-categories';
import type { Product, ProductKind } from '@mise/shared/foodcost-model';
import { categoryKey } from '@mise/shared/recipe-shelf';

// The rules' bound on a category name (firestore.rules, foodcost-categories).
export const MAX_CATEGORY_NAME = 60;
// (The Ricettario's words stop at 40 characters, the rules allow 100 and a Food cost name 60: a word always fits a document's name. The
// limits are left as they are on purpose.)

// ⚠️ A CAKE'S CARD IS A FINISHED PRODUCT whatever its `kind` says: Cakes make them, and they sit in Food cost's own «Cakes» group.
export const kindOf = (product: Product): ProductKind => (isCakeProductId(product.id) ? 'finished' : product.kind);

export { cardCategories, readCategories } from '@mise/shared/card-categories';
export type { CardCategories, Category } from '@mise/shared/card-categories';

// The rank a new category takes: the clock, but always after every category there is (two phones' clocks may disagree).
export function nextRank(categories: readonly Category[], nowMs: number): number {
  const last = categories.reduce((max, category) => Math.max(max, category.rank), 0);
  return Math.max(Math.floor(nowMs), last + 1);
}

// The group every cake's card is drawn in, whatever category it may carry (his call, 21 Nov 2026: a cake has no category of its own,
// all cakes sit together). Not a category document: nothing is saved for it, and it cannot be renamed or removed.
export const CAKES_GROUP_ID = '__cakes__';

// One drawn group of the list. `id` null is «No category», CAKES_GROUP_ID is «Cakes».
export interface Group<T> {
  readonly id: string | null;
  readonly name: string | null;
  readonly items: readonly T[];
}

// The rows split into groups: the categories in order, then «Cakes» (every cake's card), then «No category» last. A group with no
// rows is not drawn. The screen calls this only when the venue has a category (see `grouped`); with none the list is flat and has no
// headers. `rows` keep their own order inside each group (the list's worst-first order).
export function groupRows<T extends { product: Product }>(rows: readonly T[], categories: CardCategories): Group<T>[] {
  const byId = new Map<string | null, T[]>();
  for (const row of rows) {
    const word = categories.wordOf(row.product);
    const id = isCakeProductId(row.product.id) ? CAKES_GROUP_ID : word === '' ? null : categoryKey(word);
    const bucket = byId.get(id);
    if (bucket) bucket.push(row); else byId.set(id, [row]);
  }
  const groups: Group<T>[] = [];
  for (const word of categories.words) {
    const items = byId.get(categoryKey(word));
    if (items) groups.push({ id: categoryKey(word), name: word, items });
  }
  const cakes = byId.get(CAKES_GROUP_ID);
  if (cakes) groups.push({ id: CAKES_GROUP_ID, name: null, items: cakes });
  const rest = byId.get(null);
  if (rest) groups.push({ id: null, name: null, items: rest });
  return groups;
}

// Whether the list is drawn in groups at all: only when the venue has at least one category. Without one the list stays flat (a
// cake's row keeps its «Cake» tag); with one, the cakes sit together in their own «Cakes» group.
export function grouped(categories: CardCategories): boolean {
  return categories.words.length > 0;
}

// Which groups are open. All start CLOSED (the owner's ask); a search shows the matching cards with their groups open; the group of
// the card that is open opens by itself. `userOpen` is the person's own taps, kept in the screen's state only.
export function isGroupOpen(
  groupId: string | null, group: { items: readonly { product: Product }[] },
  state: { userOpen: ReadonlySet<string>; searching: boolean; openProductId: string | null },
): boolean {
  if (state.searching) return true;
  const key = groupId ?? NO_CATEGORY_KEY;
  if (state.userOpen.has(key)) return true;
  return state.openProductId !== null && group.items.some(row => row.product.id === state.openProductId);
}

// The key of the «No category» group in the set of the person's taps.
export const NO_CATEGORY_KEY = '__none__';
