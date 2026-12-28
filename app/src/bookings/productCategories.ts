// productCategories.ts — the bookable products under the recipe book's categories (bookings categories, 28 Dec 2026), for the
// product window and the bookings settings. NEW IN MISE 2. Plain TypeScript: the words are data, shown as stored; the products
// with none come last, as «Altro» on screen.

import { categoryKey, sortedCategories } from '@mise/shared/recipe-shelf';

export type CategoryGroup<T> = { readonly category: string | null; readonly items: T[] };

// Groups in the recipe book's order, never an empty one; the items keep their incoming order.
export function categoryGroups<T>(items: readonly T[], categoryOf: (item: T) => string | null, locale: string): CategoryGroup<T>[] {
  // By the book's own key (capitals and spaces aside): the first spelling met names the group.
  const named = new Map<string, { category: string; items: T[] }>();
  const none: T[] = [];
  for (const item of items) {
    const word = categoryOf(item);
    const key = categoryKey(word);
    if (word === null || key === '') {
      none.push(item);
      continue;
    }
    const group = named.get(key);
    if (group === undefined) named.set(key, { category: word, items: [item] });
    else group.items.push(item);
  }
  const words = sortedCategories([...named.values()].map(group => group.category), locale);
  const groups: CategoryGroup<T>[] = words.flatMap(word => named.get(categoryKey(word)) ?? []);
  if (none.length > 0) groups.push({ category: null, items: none });
  return groups;
}
