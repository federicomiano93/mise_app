import { isCakeProductId } from '@mise/shared/cake-model';
import type { Product } from '@mise/shared/foodcost-model';
import { recipeIdOfProduct } from '@mise/shared/from-recipes';

// The recipe a Food cost card belongs to, or null: a card whose recipes are all gone is an ORPHAN (step B2, 29 Nov 2026) — Food cost says
// «No recipe» on it and offers only «Delete», since nowhere else could it still be edited.
//   1. a card made from a recipe (`recipe-<rid>`) belongs to recipe `<rid>` while that recipe exists — archived counts — WHETHER OR NOT a line
//      still uses it (a card made from a recipe may have no lines yet: production holds four, and they are not orphans);
//   2. otherwise the first recipe on one of its lines that exists;
//   3. otherwise null.
// ⚠️ A CAKE'S OWN CARD (`cake-<id>`) IS NEVER AN ORPHAN: it is edited in Cakes, which writes it with the cake. `recipeOfCard` does not answer for
// it (it has no recipe of its own, and null would read as «orphan»): callers skip a cake with `isCakeProductId` first, as `isOrphanCard` does.
export function recipeOfCard(product: Product, recipes: Readonly<Record<string, unknown>>): string | null {
  const exists = (id: string) => id !== '' && Object.prototype.hasOwnProperty.call(recipes, id) && recipes[id] != null;
  const own = recipeIdOfProduct(product.id);
  if (exists(own)) return own;
  for (const component of product.components) {
    if (component.kind !== 'ingredient' && component.kind !== 'semi' && exists(component.recipeId)) return component.recipeId;
  }
  return null;
}

// True for a card nothing leads back from: not a cake, and no recipe left.
export function isOrphanCard(product: Product, recipes: Readonly<Record<string, unknown>>): boolean {
  return !isCakeProductId(product.id) && recipeOfCard(product, recipes) === null;
}
