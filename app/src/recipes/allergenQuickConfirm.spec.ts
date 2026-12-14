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
    const nut = quickOffer({ packIngredients: 'noci' });
    expect(nut).toMatchObject({ kind: 'names', codes: ['nuts-walnut'] });
  });

  test('a doubtful word that could mean an allergen, and one tied to none, both turn into names', () => {
    // «lecitina» alone: soya or egg could be its origin — the code list carries what it could mean.
    const lecithin = quickOffer({ packIngredients: 'zucchero, lecitina' });
    expect(lecithin.kind).toBe('names');
    if (lecithin.kind === 'names') expect(lecithin.codes.length + lecithin.words.length).toBeGreaterThan(0);
  });

  test('boxes already ticked on the card are never emptied by the tap: only Open, with their names', () => {
    // «Ticked, not yet checked» is a normal saved state: the pack text alone would look clean.
    expect(quickOffer({ packIngredients: 'formaggio misto', allergens: ['milk'] }))
      .toMatchObject({ kind: 'names', codes: ['milk'] });
    expect(quickOffer({ packIngredients: 'zucchero', mayContain: ['eggs'] }))
      .toMatchObject({ kind: 'names', codes: ['eggs'] });
    // A code this app no longer knows still counts: the lists are not ours to empty.
    expect(quickOffer({ packIngredients: 'zucchero', allergens: ['gluten'] }).kind).toBe('names');
    // Empty or blank entries are nothing ticked.
    expect(quickOffer({ packIngredients: 'zucchero', allergens: [], mayContain: [''] }).kind).toBe('offer');
  });

  test('an item that is not food is never offered (packaging carries no allergen keys)', () => {
    expect(quickOffer({ kind: 'packaging', packIngredients: 'zucchero' })).toEqual({ kind: 'open-only' });
    expect(quickOffer({ kind: 'resale', packIngredients: 'zucchero' })).toEqual({ kind: 'open-only' });
  });

  test.each([
    ['formaggi misti', 'milk'],
    ['tuorli d’uovo pastorizzati', 'eggs'],
    ['albumi', 'eggs'],
    ['farina tipo 00, acqua', 'gluten-wheat'],
    ['farina 0', 'gluten-wheat'],
    ['vino, conservante: E 220', 'sulphites'],
    ['vino, conservante: E-224', 'sulphites'],
    ['cheddar cheese', 'milk'],
    ['egg yolks', 'eggs'],
  ])('a pack word the list once missed is named, never offered: %s', (text, code) => {
    expect(quickOffer({ packIngredients: text })).toMatchObject({ kind: 'names' });
    const offer = quickOffer({ packIngredients: text });
    if (offer.kind === 'names') expect(offer.codes).toContain(code);
  });

  test('«farina» of another grain is not made wheat by the new grades', () => {
    expect(quickOffer({ packIngredients: 'farina di riso' })).toEqual({ kind: 'offer', warnings: [] });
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

  // Two names (Dec 2026): the allergen card is not the ingredient card, so it must neither collapse nor change a name.
  test('⚠️ the tap and the undo leave every name alone: the stored name only, never shortName or invoiceName', () => {
    const item = { id: 'a', name: 'Mozzarella', shortName: 'Mozz', invoiceName: 'FORM. ESEMPIOFILANTE KG.2,5', allergens: ['milk'] };
    for (const payload of [confirmPayload(item, '2026-12-13T10:00:00.000Z'), undoPayload(item)]) {
      expect(payload.name).toBe('Mozzarella');
      expect('shortName' in payload).toBe(false);
      expect('invoiceName' in payload).toBe(false);
    }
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
