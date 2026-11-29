import { describe, expect, it } from 'vitest';
import { normalizeProduct } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';
import { cardsOfRecipe } from './recipeCards';

// The cards a recipe's Food cost screens offer (step B2: its own `recipe-<rid>` card even with no line using it).
const card = (id: string, recipeIds: string[] = []): Product => {
  const product = normalizeProduct({ id, name: id, components: recipeIds.map(recipeId => ({ recipeId, qtyKg: 1 })), model: 4 });
  if (product === null) throw new Error('the fixture is not a product');
  return product;
};
const ids = (cards: Product[]) => cards.map(product => product.id);

describe('cardsOfRecipe', () => {
  it('the cards that use the recipe on a line', () => {
    expect(ids(cardsOfRecipe([card('a', ['r1']), card('b', ['r2']), card('c', ['r1', 'r2'])], 'r1'))).toEqual(['a', 'c']);
  });

  it('the recipe’s own card comes even when no line uses the recipe', () => {
    expect(ids(cardsOfRecipe([card('recipe-r1'), card('b', ['r2'])], 'r1'))).toEqual(['recipe-r1']);
  });

  it('the recipe’s own card comes first, once, whether or not a line uses it', () => {
    const products = [card('a', ['r1']), card('recipe-r1', ['r1']), card('b', ['r1'])];
    expect(ids(cardsOfRecipe(products, 'r1'))).toEqual(['recipe-r1', 'a', 'b']);
    expect(ids(cardsOfRecipe([card('a', ['r1']), card('recipe-r1', ['r2'])], 'r1'))).toEqual(['recipe-r1', 'a']);
  });

  it('a cake’s own card is never offered', () => {
    expect(ids(cardsOfRecipe([card('cake-1', ['r1']), card('a', ['r1'])], 'r1'))).toEqual(['a']);
  });

  it('nothing for a recipe nobody uses and with no card of its own', () => {
    expect(cardsOfRecipe([card('a', ['r2'])], 'r1')).toEqual([]);
    expect(cardsOfRecipe([], 'r1')).toEqual([]);
  });
});
