import { describe, expect, it } from 'vitest';
import { cardName, followedName, followsRecipeName, withRecipeNames } from './card-name';

const recipes = { r1: { name: ' Focaccia ' }, r2: { name: '   ' }, r3: {} };

describe('card-name', () => {
  it('shows a recipe card under its recipe name, trimmed', () => {
    expect(cardName({ id: 'recipe-r1', name: 'Old name' }, recipes)).toBe('Focaccia');
    expect(followsRecipeName({ id: 'recipe-r1', name: 'Old name' }, recipes)).toBe(true);
  });

  it('keeps the stored name when the recipe is missing, unnamed or the card is a hand-made one', () => {
    expect(cardName({ id: 'recipe-r2', name: 'Mine' }, recipes)).toBe('Mine');
    expect(cardName({ id: 'recipe-r3', name: 'Mine' }, recipes)).toBe('Mine');
    expect(cardName({ id: 'recipe-gone', name: 'Mine' }, recipes)).toBe('Mine');
    expect(cardName({ id: 'abc', name: 'Hand made' }, recipes)).toBe('Hand made');
    expect(cardName({ id: 'cake-r1', name: 'Cake' }, recipes)).toBe('Cake');
    expect(followedName({ id: 'recipe-r1', name: 'x' }, null)).toBeNull();
    expect(cardName(null, recipes)).toBe('');
  });

  it('caps the name at 200 characters', () => {
    expect(cardName({ id: 'recipe-r', name: 'x' }, { r: { name: 'a'.repeat(300) } })).toHaveLength(200);
  });

  it('returns the same array when nothing changes, and the same objects for the cards that do not', () => {
    const list = [{ id: 'recipe-r1', name: 'Focaccia' }, { id: 'abc', name: 'Hand made' }];
    expect(withRecipeNames(list, recipes)).toBe(list);
    const renamed = [{ id: 'recipe-r1', name: 'Old' }, { id: 'abc', name: 'Hand made' }];
    const result = withRecipeNames(renamed, recipes);
    expect(result).not.toBe(renamed);
    expect(result[0]?.name).toBe('Focaccia');
    expect(result[1]).toBe(renamed[1]);
    expect(renamed[0]?.name).toBe('Old');
  });

  it('reuses the copy it made while the source and the name stay the same', () => {
    const memo = new WeakMap<object, { name: string; out: object }>();
    const list = [{ id: 'recipe-r1', name: 'Old' }];
    const first = withRecipeNames(list, recipes, memo);
    const second = withRecipeNames(list, { r1: { name: 'Focaccia' } }, memo);
    expect(second[0]).toBe(first[0]);
    expect(withRecipeNames(list, { r1: { name: 'Pane' } }, memo)[0]).not.toBe(first[0]);
  });
});
