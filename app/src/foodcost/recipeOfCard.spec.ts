import { describe, expect, it } from 'vitest';
import { normalizeProduct } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';
import { isOrphanCard, recipeOfCard } from './recipeOfCard';

// Which recipe a Food cost card belongs to, and when it is an orphan (step B2, 29 Nov 2026).
const card = (id: string, recipeIds: string[] = []): Product => {
  const product = normalizeProduct({ id, name: id, components: recipeIds.map(recipeId => ({ recipeId, qtyKg: 1 })), model: 4 });
  if (product === null) throw new Error('the fixture is not a product');
  return product;
};
const RECIPES = { r1: { name: 'One' }, r2: { name: 'Two' }, old: { name: 'Archived', archived: true } };

describe('recipeOfCard', () => {
  it('a card made from a recipe belongs to it, with or without a line using it', () => {
    expect(recipeOfCard(card('recipe-r1', ['r1']), RECIPES)).toBe('r1');
    expect(recipeOfCard(card('recipe-r1'), RECIPES)).toBe('r1');
    expect(recipeOfCard(card('recipe-r1', ['r2']), RECIPES)).toBe('r1');
  });

  it('an archived recipe still counts', () => {
    expect(recipeOfCard(card('recipe-old'), RECIPES)).toBe('old');
    expect(recipeOfCard(card('hand-made', ['old']), RECIPES)).toBe('old');
  });

  it('a card made by hand belongs to the first recipe on its lines that exists', () => {
    expect(recipeOfCard(card('hand-made', ['gone', 'r2', 'r1']), RECIPES)).toBe('r2');
  });

  it('a card whose own recipe is gone falls back to a recipe on its lines', () => {
    expect(recipeOfCard(card('recipe-gone', ['r2']), RECIPES)).toBe('r2');
  });

  it('null when no recipe is left: the card is an orphan', () => {
    expect(recipeOfCard(card('recipe-gone'), RECIPES)).toBeNull();
    expect(recipeOfCard(card('hand-made', ['gone']), RECIPES)).toBeNull();
    expect(recipeOfCard(card('hand-made'), RECIPES)).toBeNull();
    expect(recipeOfCard(card('hand-made', ['r1']), {})).toBeNull();
  });

  it('an id only an object’s own machinery answers to is not a recipe', () => {
    expect(recipeOfCard(card('hand-made', ['constructor', '__proto__']), RECIPES)).toBeNull();
  });
});

describe('isOrphanCard', () => {
  it('is true for a card with no recipe left, false for one that has', () => {
    expect(isOrphanCard(card('hand-made', ['gone']), RECIPES)).toBe(true);
    expect(isOrphanCard(card('hand-made', ['r1']), RECIPES)).toBe(false);
    expect(isOrphanCard(card('recipe-r2'), RECIPES)).toBe(false);
  });

  it('⚠️ a cake’s own card is never an orphan: it is edited in Cakes', () => {
    expect(isOrphanCard(card('cake-1'), RECIPES)).toBe(false);
    expect(isOrphanCard(card('cake-1', ['gone']), {})).toBe(false);
  });
});
