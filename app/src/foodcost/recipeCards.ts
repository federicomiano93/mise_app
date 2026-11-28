import { isCakeProductId } from '@mise/shared/cake-model';
import { productsUsingRecipe } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';

// The cards that use the recipe on a line, for the recipe's Food cost screens (step A): a cake's own card is edited in Cakes, never offered.
export function cardsOfRecipe(products: readonly Product[], recipeId: string): Product[] {
  return productsUsingRecipe(products, recipeId).filter(product => !isCakeProductId(product.id));
}
