import { describe, expect, it } from 'vitest';
import { resolveLabel } from './label-template-model';
import { sheetModel } from './label-sheet';
import {
  OVERRIDE_TEXT_MAX, anywayAllergens, buildLabelAnyway, cleanOverrideText, fnv1a32Hex, missingText, overrideBasisOf, overrideIsStale,
  overrideRecordOf, overrideRuns, storedOverrideOf, withIngredientsOverride,
} from './label-override';
import { buildLabel, ingredientLine } from './recipe-label-model';

const STAMP = '2026-01-01';
const tables = {
  ingredients: {
    flour: { id: 'flour', name: 'Flour', allergens: ['gluten-wheat'], allergensCheckedAt: STAMP },
    butter: { id: 'butter', name: 'Butter', allergens: ['milk'], allergensCheckedAt: STAMP, mayContain: ['nuts-hazelnut'] },
    salt: { id: 'salt', name: 'Salt', allergens: [], allergensCheckedAt: STAMP },
    // Nobody has said: no stamp. Its own list must never be read.
    mystery: { id: 'mystery', name: 'Mystery', allergens: ['eggs'] },
  },
  recipes: {},
};
const row = (label: string, refId: string | undefined, grams: number) => ({ label, grams, unit: 'g', ...(refId === undefined ? {} : { refId }) });

const COMPLETE = { id: 'r1', name: 'Bread', ingredients: [row('Flour', 'flour', 500), row('Salt', 'salt', 10)] };
const GAPPY = { id: 'r2', name: 'Cake', ingredients: [row('Flour', 'flour', 500), row('Butter', 'butter', 200), row('Mystery', 'mystery', 50), row('Vanilla', undefined, 0)] };
const NO_WEIGHT = { id: 'r3', name: 'Nothing', ingredients: [row('Flour', 'flour', 0), row('Mystery', 'mystery', 0)] };

describe('the fingerprint', () => {
  it('is FNV-1a 32 bits: the published test vectors', () => {
    expect(fnv1a32Hex('')).toBe('811c9dc5');
    expect(fnv1a32Hex('a')).toBe('e40c292c');
    expect(fnv1a32Hex('foobar')).toBe('bf9cf968');
  });

  it('is eight hex digits and moves with a single letter', () => {
    expect(overrideBasisOf('Flour, Salt')).toMatch(/^[0-9a-f]{8}$/);
    expect(overrideBasisOf('Flour, Salt')).not.toBe(overrideBasisOf('Flour, salt'));
  });

  it('judges the automatic line of the label: unchanged is fresh, a changed recipe is stale', () => {
    const built = buildLabel(COMPLETE, tables);
    const basis = overrideBasisOf(ingredientLine(built));
    expect(overrideIsStale(basis, ingredientLine(built))).toBe(false);
    const changed = buildLabel({ ...COMPLETE, ingredients: [...COMPLETE.ingredients, row('Butter', 'butter', 100)] }, tables);
    expect(overrideIsStale(basis, ingredientLine(changed))).toBe(true);
    expect(overrideIsStale('', ingredientLine(built))).toBe(true);
  });
});

describe('the text as stored', () => {
  it('is composed, trimmed, without one closing full stop, and cut to the rules\' bound', () => {
    expect(cleanOverrideText('  farina di GRANO, sale.  ')).toBe('farina di GRANO, sale');
    expect(cleanOverrideText('a'.repeat(2500))).toHaveLength(OVERRIDE_TEXT_MAX);
    expect(cleanOverrideText('   ')).toBe('');
    expect(cleanOverrideText(7)).toBe('');
    expect(cleanOverrideText('più')).toBe('più');
  });

  it('is read from a recipe only when it is a real text', () => {
    expect(storedOverrideOf({ labelIngredientsOverride: 'GRANO, sale', labelIngredientsBasis: 'abc12345' })).toEqual({ text: 'GRANO, sale', basis: 'abc12345' });
    expect(storedOverrideOf({ labelIngredientsOverride: '  ' })).toBeNull();
    expect(storedOverrideOf({ labelIngredientsOverride: 3 })).toBeNull();
    expect(storedOverrideOf({ labelIngredientsOverride: 'x' })).toEqual({ text: 'x', basis: '' });
    expect(storedOverrideOf(null)).toBeNull();
  });

  it('puts the allergen words in bold, by the image label\'s list, and joins back to the very text', () => {
    const text = 'farina di GRANO, burro (LATTE), sale, d’AVENA';
    const runs = overrideRuns(text);
    expect(runs.map(r => r.text).join('')).toBe(text);
    expect(runs.filter(r => r.bold).map(r => r.text)).toEqual(['GRANO', 'LATTE', 'AVENA']);
  });
});

describe('the sheet draws the hand-written line', () => {
  const resolved = resolveLabel(buildLabel(COMPLETE, tables), {}, {}, 'it');
  if (!resolved.ok) throw new Error('fixture');

  it('replaces the ingredients block only, with the whole line as its text and bold runs for the sheet', () => {
    const over = withIngredientsOverride(resolved, 'farina di GRANO, sale');
    const block = over.blocks.find(b => b.role === 'ingredients') as unknown as { text: string; parts: unknown; runs: { text: string; bold: boolean }[] };
    expect(block.text).toBe('Ingredienti: farina di GRANO, sale.');
    expect(block.parts).toBeNull();
    expect(block.runs.filter(r => r.bold).map(r => r.text)).toEqual(['GRANO']);
    expect(over.blocks.map(b => b.role)).toEqual(resolved.blocks.map(b => b.role));
    expect(over.blocks.filter(b => b.role !== 'ingredients')).toEqual(resolved.blocks.filter(b => b.role !== 'ingredients'));
  });

  it('sheetModel draws it as parts with no separator and a bold class on the allergen words', () => {
    const model = sheetModel(withIngredientsOverride(resolved, 'farina di GRANO, sale'));
    const ing = model.blocks.find(b => b.role === 'ingredients')!;
    expect(ing.parts?.map(p => p.text).join('')).toBe('farina di GRANO, sale');
    expect(ing.parts?.filter(p => p.allergen).map(p => p.text)).toEqual(['GRANO']);
    expect(ing.prefix).toBe('Ingredienti: ');
    expect(ing.separator).toBe('');
    expect(ing.closing).toBe('.');
  });

  it('draws no bold on a printer that emphasises by capitals (the words are capitals already)', () => {
    const zebra = resolveLabel(buildLabel(COMPLETE, tables), { printerLanguage: 'zpl' }, {}, 'it');
    if (!zebra.ok) throw new Error('fixture');
    const ing = sheetModel(withIngredientsOverride(zebra, 'farina di GRANO')).blocks.find(b => b.role === 'ingredients')!;
    expect(ing.parts?.some(p => p.allergen)).toBe(false);
  });
});

describe('the label built although it is not complete', () => {
  it('is null for a complete recipe (buildLabel answers that one) and for one with no weight at all', () => {
    expect(buildLabelAnyway(COMPLETE, tables)).toBeNull();
    expect(buildLabelAnyway(NO_WEIGHT, tables)).toBeNull();
    expect(buildLabelAnyway(null, tables)).toBeNull();
  });

  it('lists every ingredient, emphasises only the declared allergen carriers, and names the unlinked row at the end', () => {
    const label = buildLabelAnyway(GAPPY, tables)!;
    expect(label.ok).toBe(true);
    expect(label.ingredients.map(i => [i.name, i.emphasise])).toEqual([
      ['Flour', true], ['Butter', true], ['Mystery', false], ['Vanilla', false],
    ]);
    expect(ingredientLine(label)).toBe('FLOUR, BUTTER, Mystery, Vanilla');
    expect(label.gaps.map(g => g.label)).toEqual(['Mystery', 'Vanilla']);
  });

  it('declares the allergens that ARE declared and never the ones of an unchecked ingredient', () => {
    const label = buildLabelAnyway(GAPPY, tables)!;
    expect(label.allergens).toEqual(['gluten-wheat', 'milk']);
    expect(label.allergens).not.toContain('eggs');
    expect(label.mayContain).toEqual(['nuts-hazelnut']);
  });

  it('keeps the declared allergens of a sub-recipe that is itself incomplete (a bigger list, never a smaller one)', () => {
    const sub = { id: 'sub', name: 'Filling', ingredients: [row('Butter', 'butter', 100), row('Mystery', 'mystery', 10)] };
    const parent = { id: 'p', name: 'Tart', ingredients: [row('Flour', 'flour', 300), { label: 'Filling', grams: 110, unit: 'g', refId: 'sub', kind: 'recipe' }] };
    const label = buildLabelAnyway(parent, { ...tables, recipes: { sub } })!;
    expect(label.allergens).toEqual(['gluten-wheat', 'milk']);
    expect(label.ingredients.map(i => i.name)).toEqual(['Flour', 'Butter', 'Mystery']);
  });

  const subRow = (refId: string, grams = 100) => ({ label: 'Filling', grams, unit: 'g', refId, kind: 'recipe' });

  it('names an unlinked row inside a sub-recipe, and one inside a sub-recipe of a sub-recipe', () => {
    const inner = { id: 'inner', name: 'Glaze', ingredients: [row('Salt', 'salt', 5), row('Rum essence', undefined, 0)] };
    const sub = { id: 'sub', name: 'Filling', ingredients: [row('Butter', 'butter', 100), subRow('inner', 5)] };
    const parent = { id: 'p', name: 'Tart', ingredients: [row('Flour', 'flour', 300), subRow('sub', 105)] };
    const label = buildLabelAnyway(parent, { ...tables, recipes: { sub, inner } })!;
    expect(label.ingredients.map(i => i.name)).toEqual(['Flour', 'Butter', 'Salt', 'Rum essence']);
    expect(label.ingredients[3]!.emphasise).toBe(false);
    expect(label.allergens).toEqual(['gluten-wheat', 'milk']);
  });

  it('names a row whose ingredient is gone, inside a sub-recipe', () => {
    const sub = { id: 'sub', name: 'Filling', ingredients: [row('Butter', 'butter', 100), row('Old jam', 'deleted', 20)] };
    const parent = { id: 'p', name: 'Tart', ingredients: [row('Flour', 'flour', 300), subRow('sub', 120)] };
    const label = buildLabelAnyway(parent, { ...tables, recipes: { sub } })!;
    expect(label.ingredients.map(i => i.name)).toEqual(['Flour', 'Butter', 'Old jam']);
  });

  it('is not offered when a sub-recipe cannot be walked: missing, a cycle, or too deep', () => {
    const missing = { id: 'p', name: 'Tart', ingredients: [row('Flour', 'flour', 300), subRow('nowhere'), row('Vanilla', undefined, 0)] };
    expect(buildLabelAnyway(missing, tables)).toBeNull();
    const loop = { id: 'loop', name: 'Loop', ingredients: [row('Flour', 'flour', 300), subRow('loop'), row('Vanilla', undefined, 0)] };
    expect(buildLabelAnyway(loop, { ...tables, recipes: { loop } })).toBeNull();
    const chain: Record<string, unknown> = {};
    for (let i = 0; i < 12; i++) chain[`c${i}`] = { id: `c${i}`, name: `C${i}`, ingredients: [row('Flour', 'flour', 10), subRow(`c${i + 1}`, 10), row('Vanilla', undefined, 0)] };
    expect(buildLabelAnyway(chain.c0, { ...tables, recipes: chain })).toBeNull();
  });

  it('⚠️ a linked sub-recipe that gives nothing (no rows, or rows that are not a list) is named by its row, or by its own name when the row has none', () => {
    const empty = { id: 'empty', name: 'Empty filling', ingredients: [] };
    const broken = { id: 'broken', name: 'Broken filling', ingredients: 'oops' };
    const parent = { id: 'p', name: 'Tart', ingredients: [row('Flour', 'flour', 300), subRow('empty', 10), { ...subRow('broken', 10), label: '' }] };
    const label = buildLabelAnyway(parent, { ...tables, recipes: { empty, broken } })!;
    expect(label.ingredients.map(i => i.name)).toEqual(['Flour', 'Filling', 'Broken filling']);
    expect(label.ingredients.slice(1).every(i => !i.emphasise)).toBe(true);
  });

  it('anywayAllergens needs no weight, but still refuses a recipe that cannot be walked', () => {
    const noWeight = { id: 'nw', name: 'Nw', ingredients: [row('Butter', 'butter', 0), row('Vanilla', undefined, 0)] };
    expect(anywayAllergens(noWeight, tables)).toMatchObject({ allergens: ['milk'], unnamed: ['Vanilla'] });
    expect(buildLabelAnyway(noWeight, tables)).toBeNull();
    expect(anywayAllergens({ id: 'x', ingredients: [subRow('gone')] }, tables)).toBeNull();
  });

  it('honours the switch like buildLabel: allergens only has no nutrition', () => {
    expect(buildLabelAnyway(GAPPY, tables, { shows: 'allergens' })!.nutrition).toBeNull();
    expect(buildLabelAnyway(GAPPY, tables, { shows: 'nonsense' })!.shows).toBe('both');
  });
});

describe('the record', () => {
  it('joins the reasons with «; » and cuts them to the rules\' bound', () => {
    expect(missingText(['Mystery', ' Vanilla ', ''])).toBe('Mystery; Vanilla');
    expect(missingText(['x'.repeat(3000)])).toHaveLength(2000);
    expect(missingText([])).toBe('');
  });

  it('carries exactly the four fields the screen owes (the source adds `by`, `at` and `bakery`)', () => {
    expect(overrideRecordOf('r2', ' Cake ', 'standard', ['Mystery'])).toEqual({ recipeId: 'r2', recipeName: 'Cake', model: 'standard', missing: 'Mystery' });
    expect(overrideRecordOf('', 'Cake', 'standard', [])).toBeNull();
    expect(overrideRecordOf(7, 'Cake', 'logo', [])).toBeNull();
    expect(overrideRecordOf('i'.repeat(200), 'n'.repeat(300), 'logo', [])).toMatchObject({ recipeId: 'i'.repeat(128) });
    expect(overrideRecordOf('r', 'n'.repeat(300), 'nologo', [])!.recipeName).toHaveLength(200);
  });
});
