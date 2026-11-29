import { isCakeProductId } from '@mise/shared/cake-model';
import { productsUsingRecipe } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';
import { recipeProductId } from '@mise/shared/from-recipes';

// The cards of the recipe, for its Food cost screens: the card made from it itself (`recipe-<rid>`) — even with no line using the recipe, as
// production holds some (step B2) — first, then the cards that use it on a line. A cake's own card is edited in Cakes, never offered.
export function cardsOfRecipe(products: readonly Product[], recipeId: string): Product[] {
  const own = recipeProductId(recipeId);
  const used = productsUsingRecipe(products, recipeId).filter(product => !isCakeProductId(product.id));
  const ownCard = own === '' ? undefined : products.find(product => product.id === own);
  if (ownCard === undefined || isCakeProductId(ownCard.id)) return used;
  return [ownCard, ...used.filter(product => product.id !== own)];
}
