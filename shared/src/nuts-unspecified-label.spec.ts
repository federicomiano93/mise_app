// The traces-only tree-nut family (`nuts-unspecified`, «Frutta a guscio» / «Tree nuts», 30 Nov 2026) through the whole label chain:
// the recipe's roll-up, the label's «may contain» line, the declaration text, the typed-text check of an image label and the
// label printed anyway. Mise 2 only: the rollback copy has no such code (allergen-model.spec.ts pins that difference).
//
// ⚠️ WHAT THESE PIN: the family prints in «may contain» in the country's word; it prints BESIDE a specific nut and beside a
// «contains» nut, never merged or replaced; it never reaches a «contains» line, whatever list it came in.

import { describe, expect, test } from 'vitest';
import { anywayAllergens } from './label-override';
import { checkLabelText } from './label-text-check';
import { recipeAllergens } from './recipe-allergen-model';
import { buildLabel, containsLine, declarationText, mayContainLine } from './recipe-label-model';

const STAMP = '2026-11-30T09:00:00.000Z';
const FAMILY = 'nuts-unspecified';
type Obj = Record<string, any>;

const tables = (): Obj => ({
  ingredients: {
    FLOUR: { name: 'Flour', allergens: ['gluten-wheat'], mayContain: [], allergensCheckedAt: STAMP, nutrition: { kj: 1, kcal: 1, fat: 1, saturates: 1, carbs: 1, sugars: 1, protein: 1, salt: 1 } },
    CHOC: { name: 'Chocolate', allergens: [], mayContain: [FAMILY, 'sesame'], allergensCheckedAt: STAMP },
    ALMOND: { name: 'Almond paste', allergens: ['nuts-almond'], mayContain: [FAMILY], allergensCheckedAt: STAMP },
    MAYALMOND: { name: 'Praline', allergens: [], mayContain: ['nuts-almond'], allergensCheckedAt: STAMP },
    UNCHECKED: { name: 'Mystery', allergens: [], mayContain: [FAMILY] },
  },
  recipes: {},
});
const row = (refId: string, label: string): Obj => ({ label, grams: 100, unit: 'g', kind: 'ingredient', refId });
const recipeOf = (...rows: Obj[]): Obj => ({ id: 'R', name: 'Panettone', ingredients: rows });

describe('the tree-nut family in the recipe roll-up', () => {
  test('a traces-only ingredient makes the recipe may-contain the family, and contain nothing', () => {
    const out = recipeAllergens(recipeOf(row('FLOUR', 'Flour'), row('CHOC', 'Chocolate')), tables());
    expect(out.complete).toBe(true);
    expect(out.allergens).toStrictEqual(['gluten-wheat']);
    expect(out.mayContain).toStrictEqual([FAMILY, 'sesame']);
  });

  test('a recipe that CONTAINS a nut still carries the family trace: a different statement, not removed', () => {
    const out = recipeAllergens(recipeOf(row('ALMOND', 'Almond paste')), tables());
    expect(out.allergens).toStrictEqual(['nuts-almond']);
    expect(out.mayContain).toStrictEqual([FAMILY]);
  });

  test('a specific nut AND the family as traces: both stay, side by side', () => {
    const out = recipeAllergens(recipeOf(row('MAYALMOND', 'Praline'), row('CHOC', 'Chocolate')), tables());
    expect(out.mayContain).toStrictEqual(['nuts-almond', FAMILY, 'sesame']);
  });

  test('a family code stored by hand under «contains» still reaches the label as a trace', () => {
    const t = tables();
    t.ingredients.HAND = { name: 'Hand edited', allergens: [FAMILY], mayContain: [], allergensCheckedAt: STAMP };
    const out = recipeAllergens(recipeOf(row('HAND', 'Hand edited')), t);
    expect(out.allergens).toStrictEqual([]);
    expect(out.mayContain).toStrictEqual([FAMILY]);
  });

  test('an ingredient nobody has checked contributes nothing, the family included (the three states are unchanged)', () => {
    const out = recipeAllergens(recipeOf(row('UNCHECKED', 'Mystery')), tables());
    expect(out.complete).toBe(false);
    expect(out.mayContain).toStrictEqual([]);
  });
});

describe('the label line', () => {
  const label = (...rows: Obj[]) => buildLabel(recipeOf(...rows), tables(), { shows: 'allergens' });

  test('the family prints in the country’s word, capitalised like its neighbours', () => {
    const l = label(row('FLOUR', 'Flour'), row('CHOC', 'Chocolate'));
    expect(mayContainLine(l, 'it')).toBe('Può contenere: Frutta a guscio, Sesamo');
    expect(mayContainLine(l, 'en')).toBe('May contain: Tree nuts, Sesame');
  });

  test('it never reaches the «contains» line', () => {
    const l = label(row('FLOUR', 'Flour'), row('CHOC', 'Chocolate'));
    expect(containsLine(l, 'it')).toBe('Contiene: Grano');
    expect(containsLine(l, 'en')).not.toContain('Tree nuts');
  });

  test('beside a nut the recipe contains, both print: the nut under «contains», the family under «may contain»', () => {
    const l = label(row('ALMOND', 'Almond paste'));
    expect(containsLine(l, 'it')).toBe('Contiene: Mandorle');
    expect(mayContainLine(l, 'it')).toBe('Può contenere: Frutta a guscio');
  });

  test('beside a specific nut in traces, both print, unmerged', () => {
    expect(mayContainLine(label(row('MAYALMOND', 'Praline'), row('CHOC', 'Chocolate')), 'en')).toBe('May contain: Almond, Tree nuts, Sesame');
  });

  test('the declaration text (the message and the cake label) carries it too', () => {
    const l = label(row('FLOUR', 'Flour'), row('CHOC', 'Chocolate'));
    expect(declarationText(l, 'it', { withNutrition: false })).toContain('Può contenere: Frutta a guscio, Sesamo');
  });
});

describe('the label printed anyway, and the typed text of an image label', () => {
  test('the anyway roll-up keeps the family', () => {
    const out = anywayAllergens(recipeOf(row('FLOUR', 'Flour'), row('UNCHECKED', 'Mystery'), row('CHOC', 'Chocolate')), tables());
    expect(out?.mayContain).toContain(FAMILY);
    expect(out?.allergens).not.toContain(FAMILY);
  });

  test('a typed text must say the family in capitals when the recipe may contain it', () => {
    const missing = checkLabelText('Cioccolato, zucchero', { lang: 'it', declared: [], mayContain: [FAMILY] });
    expect(missing.errors).toContainEqual({ kind: 'trace-missing', code: FAMILY });
    const said = checkLabelText('Cioccolato, zucchero. Può contenere FRUTTA A GUSCIO', { lang: 'it', declared: [], mayContain: [FAMILY] });
    expect(said.errors.filter(e => e.kind === 'trace-missing')).toStrictEqual([]);
    const small = checkLabelText('Può contenere frutta a guscio', { lang: 'it', declared: [], mayContain: [FAMILY] });
    expect(small.errors).toContainEqual({ kind: 'trace-missing', code: FAMILY });
  });

  test('a generic «FRUTTA A GUSCIO» still does not name the almond the supplier declared', () => {
    const out = checkLabelText('Può contenere FRUTTA A GUSCIO', { lang: 'it', declared: [], mayContain: ['nuts-almond'] });
    expect(out.errors).toContainEqual({ kind: 'trace-missing', code: 'nuts-almond' });
  });
});
