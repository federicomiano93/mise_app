import { describe, expect, it } from 'vitest';
import { normalizeProduct } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';
import { cardCategories } from './categoriesModel';
import {
  CAKES_TARGET, MAX_TARGETS, NONE_TARGET, cardsWithOwnTarget, categoryTarget, readTargets, renamedTargets, targetKeyOf, targetRows,
  withEdits, withinBound, wordTargetKey,
} from './targetsModel';

const card = (fields: Record<string, unknown>): Product => normalizeProduct({ name: 'Card', model: 4, ...fields }) as Product;

const groups = cardCategories({
  words: ['Pane', 'Biscotti'],
  categories: [{ id: 'c1', name: 'biscotti', rank: 1 }],
  recipes: { r1: { id: 'r1', name: 'Filone', category: 'Pane' }, r2: { id: 'r2', name: 'Senza' } },
  locale: 'it',
});

describe('the categories’ targets', () => {
  it('reads only usable percentages: more than 0, at most 100', () => {
    expect(readTargets({ 'c:pane': 25, a: 0, b: -1, c: 101, d: '30', e: Number.NaN, f: null, g: 100, h: 27.5 }))
      .toEqual({ 'c:pane': 25, g: 100, h: 27.5 });
    for (const junk of [null, undefined, 'x', 5, [30]]) expect(readTargets(junk)).toEqual({});
  });

  it('⚠️ a card takes the target of the group the list draws it in', () => {
    expect(targetKeyOf(card({ id: 'recipe-r1' }), groups)).toBe('c:pane');
    expect(targetKeyOf(card({ id: 'p1', categoryId: 'c1' }), groups)).toBe('c:biscotti');
    expect(targetKeyOf(card({ id: 'recipe-r2' }), groups)).toBe(NONE_TARGET);
    expect(targetKeyOf(card({ id: 'p2' }), groups)).toBe(NONE_TARGET);
    expect(targetKeyOf(card({ id: 'cake-k1' }), groups)).toBe(CAKES_TARGET);
    // A cake not saved yet has no id after the prefix.
    expect(targetKeyOf({ ...card({ id: 'x' }), id: 'cake-' }, groups)).toBe(CAKES_TARGET);
  });

  it('a word never takes the place of a fixed group, and a name from Object is no target', () => {
    expect(wordTargetKey('Cakes')).toBe('c:cakes');
    expect(wordTargetKey('none')).not.toBe(NONE_TARGET);
    expect(categoryTarget(card({ id: 'recipe-r1' }), groups, {})).toBeNull();
    expect(categoryTarget(card({ id: 'recipe-r1' }), groups, { 'c:pane': 25 })).toBe(25);
  });

  it('the rows: the words in their order, the cakes only where there are some, then «No category»; semi-finished cards are not counted', () => {
    const products = [
      card({ id: 'recipe-r1' }), card({ id: 'p1', categoryId: 'c1' }), card({ id: 'p3', categoryId: 'c1' }),
      card({ id: 'p4', categoryId: 'c1', kind: 'semi' }), card({ id: 'p2' }),
    ];
    expect(targetRows(products, groups, {})).toEqual([
      { key: 'c:biscotti', name: 'Biscotti', cards: 2 }, { key: 'c:pane', name: 'Pane', cards: 1 }, { key: NONE_TARGET, name: null, cards: 1 },
    ]);
    expect(targetRows([card({ id: 'cake-k1' })], groups, {}).map(row => row.key)).toEqual(['c:biscotti', 'c:pane', CAKES_TARGET, NONE_TARGET]);
    expect(targetRows([], groups, { cakes: 35 }).map(row => row.key)).toContain(CAKES_TARGET);
  });

  it('⚠️ the cards Save asks about: sold, with a target of their own, in a category being SET in this save — never another one', () => {
    const products = [
      card({ id: 'p1', categoryId: 'c1', foodCostTarget: 38 }), card({ id: 'p2', categoryId: 'c1' }),
      card({ id: 'p3', categoryId: 'c1', foodCostTarget: 20, kind: 'semi' }), card({ id: 'recipe-r1', foodCostTarget: 30 }),
    ];
    expect(cardsWithOwnTarget(products, groups, { 'c:biscotti': 30 }).map(product => product.id)).toEqual(['p1']);
    expect(cardsWithOwnTarget(products, groups, { 'c:pane': 25 }).map(product => product.id)).toEqual(['recipe-r1']);
    expect(cardsWithOwnTarget(products, groups, { 'c:biscotti': null })).toEqual([]);
  });

  it('the edits are laid over what was stored, and a key no row shows is kept', () => {
    expect(withEdits({ 'c:pane': 25, 'c:tolta': 40 }, { 'c:pane': null, 'c:biscotti': 30 }))
      .toEqual({ 'c:tolta': 40, 'c:biscotti': 30 });
    const many = Object.fromEntries(Array.from({ length: MAX_TARGETS }, (_, i) => [`c:${i}`, 30]));
    expect(withEdits(many, withinBound(many, { 'c:new': 25 }, ['c:new']))).toEqual({ 'c:new': 25 });
    expect(withinBound({ 'c:tolta': 40 }, { 'c:new': 25 }, ['c:new'])).toEqual({ 'c:new': 25 });
  });

  it('a renamed word carries its target; a change of capitals alone moves nothing', () => {
    expect(renamedTargets({ 'c:pane': 25, none: 30 }, 'Pane', 'Pane rustico')).toEqual({ 'c:pane rustico': 25, none: 30 });
    const held = { 'c:pane': 25 };
    expect(renamedTargets(held, 'pane', 'PANE')).toBe(held);
    expect(renamedTargets(held, 'Dolci', 'Torte')).toBe(held);
  });
});
