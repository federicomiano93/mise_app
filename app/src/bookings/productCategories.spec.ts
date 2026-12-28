import { describe, expect, it } from 'vitest';
import { categoryGroups } from './productCategories';

// ⚠️ Fake products only.
type Fake = { readonly name: string; readonly category: string | null };
const of = (name: string, category: string | null): Fake => ({ name, category });
const groupsOf = (items: readonly Fake[]) => categoryGroups(items, item => item.category, 'it-IT')
  .map(group => [group.category, group.items.map(item => item.name)]);

describe('categoryGroups', () => {
  it('orders the groups as the recipe book does, the products with no category last', () => {
    const items = [of('Bignè', null), of('Cannolo', 'Pasticceria'), of('Crostata', 'dolci'), of('Pagnotta', 'Pane')];
    expect(groupsOf(items)).toEqual([
      ['dolci', ['Crostata']], ['Pane', ['Pagnotta']], ['Pasticceria', ['Cannolo']], [null, ['Bignè']],
    ]);
  });

  it('matches words as the book does (capitals and spaces aside), the first spelling winning, the items in their order', () => {
    const items = [of('Zeppola', 'Dolci  fritti'), of('Castagnola', 'dolci fritti'), of('Bombolone', ' DOLCI FRITTI ')];
    expect(groupsOf(items)).toEqual([['Dolci  fritti', ['Zeppola', 'Castagnola', 'Bombolone']]]);
  });

  it('keeps apart two words that differ by an accent', () => {
    expect(groupsOf([of('Uno', 'Più'), of('Due', 'Piu')])).toHaveLength(2);
  });

  it('one group with no word when nothing has a category, and no group for no items', () => {
    expect(groupsOf([of('Cannolo', null), of('Babà', '  ')])).toEqual([[null, ['Cannolo', 'Babà']]]);
    expect(groupsOf([])).toEqual([]);
  });
});
