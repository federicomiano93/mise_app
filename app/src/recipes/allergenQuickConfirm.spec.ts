import { describe, expect, test } from 'vitest';
import type { CatalogueRecipe } from '@mise/shared/catalogue-model';
import { confirmPayload, hasVerifyIngredient, quickOffer, undoPayload } from './allergenQuickConfirm';
import type { AllergenTables } from './allergenTables';

describe('quickOffer', () => {
  test('no text, a blank text or a waited-for sheet: only Open', () => {
    expect(quickOffer({ name: 'x' })).toEqual({ kind: 'open-only' });
    expect(quickOffer({ name: 'x', packIngredients: '   ' })).toEqual({ kind: 'open-only' });
    expect(quickOffer({ name: 'x', packIngredients: 'zucchero', sheetStatus: 'waiting' })).toEqual({ kind: 'open-only' });
  });

  test('a clean text is offered, a «verify» sheet still is', () => {
    expect(quickOffer({ packIngredients: 'zucchero, sale' })).toEqual({ kind: 'offer', warnings: [] });
    expect(quickOffer({ packIngredients: 'zucchero', sheetStatus: 'verify' })).toEqual({ kind: 'offer', warnings: [] });
  });

  test('the warnings come with the offer', () => {
    expect(quickOffer({ packIngredients: 'uvetta, margarina' })).toEqual({ kind: 'offer', warnings: ['sulphites', 'margarine'] });
  });

  test('an allergen, a trace or a doubtful word turns the offer into a line of names', () => {
    const allergen = quickOffer({ packIngredients: 'farina di frumento' });
    expect(allergen.kind).toBe('names');
    const trace = quickOffer({ packIngredients: 'zucchero. Può contenere tracce di latte' });
    expect(trace).toMatchObject({ kind: 'names', codes: ['milk'] });
    const doubtful = quickOffer({ packIngredients: 'noci' });
    expect(doubtful.kind).toBe('names');
  });
});

describe('what is written', () => {
  test('the tap: four keys and nothing else', () => {
    const item = { id: 'a', name: 'Flour', packIngredients: 'x', nutrition: { kcal: 1 }, allergens: ['milk'] };
    const payload = confirmPayload(item, '2026-11-29T10:00:00.000Z');
    expect(payload).toEqual({ name: 'Flour', allergens: [], mayContain: [], allergensCheckedAt: '2026-11-29T10:00:00.000Z' });
    expect(Object.keys(payload).sort()).toEqual(['allergens', 'allergensCheckedAt', 'mayContain', 'name']);
  });

  test('undo: what was there, and an empty stamp when there was none', () => {
    expect(undoPayload({ name: 'A', allergens: ['milk'], mayContain: ['eggs'], allergensCheckedAt: '2026-01-01' }))
      .toEqual({ name: 'A', allergens: ['milk'], mayContain: ['eggs'], allergensCheckedAt: '2026-01-01' });
    expect(undoPayload({ name: 'A' })).toEqual({ name: 'A', allergens: [], mayContain: [], allergensCheckedAt: '' });
  });
});

describe('hasVerifyIngredient', () => {
  const recipe = (id: string, rows: Array<Record<string, unknown>>) => ({ id, name: id, ingredients: rows, lossPct: 0 }) as unknown as CatalogueRecipe;
  const tables = (ingredients: Record<string, Record<string, unknown>>, recipes: CatalogueRecipe[] = []): AllergenTables => ({
    recipes: new Map(recipes.map(r => [r.id, r] as const)),
    ingredients: Object.fromEntries(Object.entries(ingredients).map(([id, doc]) => [id, { id, ...doc }])),
  });

  test('finds a verify ingredient, also inside a sub-recipe, and ignores waiting', () => {
    const sub = recipe('sub', [{ label: 'a', refId: 'a' }]);
    const top = recipe('top', [{ label: 'sub', kind: 'recipe', refId: 'sub' }]);
    expect(hasVerifyIngredient(top, tables({ a: { sheetStatus: 'verify' } }, [sub]))).toBe(true);
    expect(hasVerifyIngredient(top, tables({ a: { sheetStatus: 'waiting' } }, [sub]))).toBe(false);
    expect(hasVerifyIngredient(top, tables({ a: {} }, [sub]))).toBe(false);
  });

  test('a recipe that contains itself does not loop', () => {
    const loop = recipe('loop', [{ label: 'me', kind: 'recipe', refId: 'loop' }]);
    expect(hasVerifyIngredient(loop, tables({}, [loop]))).toBe(false);
  });
});
