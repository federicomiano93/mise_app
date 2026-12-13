// Unit tests for the part of the recipe catalogue's model that Food cost reads (P15 — the owner cannot
// read code, so these tests are the safety net), run against BOTH implementations: the TypeScript port in
// shared/ and js/catalogue/catalogue-model.js, which the live app uses today. Ported from
// tests/catalogue-model.test.mjs, tests/link-suggestions.test.mjs and tests/recipe-cost-model.test.mjs;
// the two must stay equal until the switch to Mise 2.
//
// catalogue-model.ts is a PARTIAL port, so parity.spec.ts does not pair it: the original also holds the
// Calculator import. The last block of this file stands in for
// what pairing would have checked: the same names (plus the two the port adds, `unitTextKey` and `nameTaken`), the same
// constants, the same frozen-ness, the same function shapes (`batchWarning` excepted: it takes the translator).
//
// PORTED from tests/catalogue-model.test.mjs: 'unitOf / isWeighableUnit / weighableTotalGrams', the weighing
// tests ('two weighings become a percentage', '⚠️ the number SHOWN is the number STORED…', '⚠️⚠️ nothing gains
// weight in an oven…', '⚠️⚠️ a cooked weight of almost nothing is capped at 99…', '⚠️ an unanswered pair is
// null…', 'junk in, no throw and no NaN out') and, since step 3d-1, every test of the normalisers, the kg
// scaling, formatWeight, batchWarning (THE INCIDENT), isScaledEntryFresh, sortByUsage and filterByName;
// from tests/recipe-weights.test.mjs: '⚠️⚠️ a recipe with no shelf life stays WITHOUT one — absent is not
// zero' and 'labelFieldsOf'; from tests/guided-model.test.mjs the «row id survives the trip» property; from
// tests/recipe-cost-model.test.mjs 'normalising a recipe keeps its ingredient links' (and the no-link shape);
// from tests/link-suggestions.test.mjs: every test of suggestLinks and the suggestLinks half of '⚠️ packaging
// is never offered as a recipe ingredient'; from tests/recipe-unit-text.test.mjs the language tests, adapted
// to `unitTextKey` (the data-word and screen-source tests stay in the original's own suite). Added:
// normalizeSearchText, ingredientGrams (including the copied quirk) and the constants.
//
// `batchWarning` is run with the interface dictionary's own `t` handed to the port as the translator, which
// is exactly the words the original reads for itself.
//
// PORTED since step 3d-6: from tests/catalogue-model.test.mjs every test of findInvalidRecipe and
// findCalculatorImport; from tests/link-suggestions.test.mjs every applyLink test, the linkOptions half of
// '⚠️ packaging is never offered…', 'linkedItemName: the one name…' and '⚠️ choosing the link a row already
// has…'; from tests/catalogue-reorder.test.mjs the three moveRow tests; from tests/ingredient-name.test.mjs the
// linkOptions test; and `nameTaken` (tests/record-cards-shared.test.mjs and tests/ingredient-name.test.mjs,
// plus the cases of its doc comment), run against the port and against js/catalogue/ingredient-suggest.js.
//
// PORTED since step 3d-7: the import tests of tests/catalogue-model.test.mjs (toCalculatorRecipe,
// nonWeighableLabels, mergeImportedRecipe) and of tests/calculator-trays.test.mjs (a re-import keeps how the tab
// calculates; importFailureKey).
//
// NOT PORTED — the rest of the original: the tests that read the screens' source, the precache or the
// dictionary words.

import { describe, expect, test } from 'vitest';
import * as ported from './catalogue-model';
import { roundToCleanStep } from './clean-step';
import { resolveRecipe } from './calculator-recipe-source';
import * as legacyJs from '../../js/catalogue/catalogue-model.js';
import { nameTaken as legacyNameTaken } from '../../js/catalogue/ingredient-suggest.js';
import { DATA_WORDS, DEFAULT_LANGUAGE, _dictionaries, setLanguage, t } from '../../js/i18n.js';

const legacy = legacyJs as unknown as typeof ported;

const SUPPLIERS = { S1: { name: 'Brava Fresh' }, S2: { name: 'Latteria' } };
const INGREDIENTS = {
  B1: { id: 'B1', name: 'Burro Occelli', weight: '1 kg', supplierId: 'S1' },
  B2: { id: 'B2', name: 'Burro chiarificato', weight: '500 g', supplierId: 'S2' },
  P1: { id: 'P1', name: 'Pasta sfoglia al burro', supplierId: 'S1' },
  F1: { id: 'F1', name: 'Farina 00', supplierId: 'S1' },
  OLD: { id: 'OLD', name: 'Burro vecchio', active: false },
  CR: { id: 'CR', name: 'Crème fraîche', supplierId: 'S2' },
};
const RECIPES = [
  { id: 'R1', name: 'Crema al burro' },
  { id: 'SELF', name: 'Burro montato' },
];
const base = (over: Record<string, unknown> = {}): ported.SuggestOptions => ({
  ingredients: INGREDIENTS, recipes: RECIPES, suppliers: SUPPLIERS, excludeRecipeId: 'SELF', ...over,
});

describe.each([
  ['shared/ (TypeScript)', ported],
  ['js/ (current app)', legacy],
] as const)('%s', (_name, m) => {
  const names = (result: { items: { name: string }[] }): string[] => result.items.map(i => i.name);

  // ── Units ──────────────────────────────────────────────────────────────────

  test('unitOf / isWeighableUnit / weighableTotalGrams', () => {
    expect(m.unitOf({ grams: 1 })).toBe('g');                 // legacy row -> grams
    expect(m.unitOf({ grams: 1, unit: 'kg' })).toBe('kg');
    expect(m.unitOf({ grams: 1, unit: 'nope' })).toBe('g');   // unknown -> grams
    expect(m.isWeighableUnit('kg')).toBe(true);
    expect(m.isWeighableUnit('l')).toBe(true);
    expect(m.isWeighableUnit('pcs')).toBe(false);
    expect(m.isWeighableUnit('to taste')).toBe(false);
    // 1 kg (1000) + 500 g + 0.5 l (500) + 3 pcs (0) = 2000 g weighable
    expect(m.weighableTotalGrams({ ingredients: [
      { label: 'A', grams: 1, unit: 'kg' }, { label: 'B', grams: 500, unit: 'g' },
      { label: 'C', grams: 0.5, unit: 'l' }, { label: 'D', grams: 3, unit: 'pcs' },
    ] })).toBe(2000);
  });

  test('every weighable unit converts to grams, volume at 1 ml = 1 g; the rest weigh nothing', () => {
    const grams = (unit: string): number => m.ingredientGrams({ grams: 2, unit });
    expect(grams('g')).toBe(2);
    expect(grams('kg')).toBe(2000);
    expect(grams('mg')).toBe(0.002);
    expect(grams('ml')).toBe(2);
    expect(grams('cl')).toBe(20);
    expect(grams('dl')).toBe(200);
    expect(grams('l')).toBe(2000);
    for (const unit of ['pcs', 'tsp', 'tbsp', 'pinch', 'to taste']) expect(grams(unit), unit).toBe(0);
    expect(m.ingredientGrams({ grams: 'abc', unit: 'kg' }), 'a non-number weighs nothing, never NaN').toBe(0);
    expect(m.ingredientGrams({ unit: 'kg' })).toBe(0);
  });

  test('the weighable total of nothing is 0', () => {
    for (const odd of [null, undefined, {}, { ingredients: 'x' }, { ingredients: [] }, 5]) {
      expect(m.weighableTotalGrams(odd), String(odd)).toBe(0);
    }
  });

  test('the unit table is the one the editor offers', () => {
    expect(m.CATALOGUE_UNITS).toStrictEqual(['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l', 'pcs', 'tsp', 'tbsp', 'pinch', 'to taste']);
    expect(m.DEFAULT_UNIT).toBe('g');
  });

  // ── The link of a row ──────────────────────────────────────────────────────

  test('a junk link is treated as no link, never as a link to nothing', () => {
    expect(m.linkOf({ refId: '' })).toBe(null);
    expect(m.linkOf({ refId: '   ' })).toBe(null);
    expect(m.linkOf({})).toBe(null);
    expect(m.linkOf(null)).toBe(null);
    // An unknown kind falls back to 'ingredient', which is what every link the editor writes is unless it
    // says otherwise.
    expect(m.linkOf({ refId: 'X', kind: 'nonsense' })).toStrictEqual({ kind: 'ingredient', refId: 'X' });
  });

  test('a link keeps its kind, and a number id is read as text', () => {
    expect(m.linkOf({ refId: ' R1 ', kind: 'recipe' })).toStrictEqual({ kind: 'recipe', refId: 'R1' });
    expect(m.linkOf({ refId: 7 })).toStrictEqual({ kind: 'ingredient', refId: '7' });
    expect([...m.ROW_KINDS]).toStrictEqual(['ingredient', 'recipe']);
  });

  // ── The loss ───────────────────────────────────────────────────────────────

  test('a loss of 100% cannot divide the price by zero: it is capped at 99', () => {
    expect(m.normalizeLossPct(100)).toBe(m.MAX_LOSS_PCT);
    expect(m.normalizeLossPct(1000)).toBe(m.MAX_LOSS_PCT);
    expect(m.MAX_LOSS_PCT).toBe(99);
  });

  test('a nonsense loss is treated as none', () => {
    for (const bad of [undefined, null, '', 'abc', NaN, -5, -0.1]) {
      expect(m.normalizeLossPct(bad), String(bad)).toBe(0);
    }
    expect(m.normalizeLossPct('12.5')).toBe(12.5);
  });

  test('two weighings become a percentage', () => {
    expect(m.weightLoss(1000, 800).pct).toBe(20);
    expect(m.weightLoss(8380, 7374).pct).toBe(12);      // rounded to a tenth: 12.005 → 12
    expect(m.weightLoss(1000, 1000).pct).toBe(0);       // nothing lost IS an answer
    expect(m.weightLoss(1000, 800).problem).toBe(null);
  });

  test('⚠️ the number SHOWN is the number STORED — rounded to a tenth', () => {
    // 12.005% displayed as 12% while 12.005 sits in the database is a screen nobody can reconcile against
    // the figure it is supposed to explain.
    const { pct } = m.weightLoss(8380, 7373);
    expect(pct).toBe(12.0);
    expect(Math.round((pct as number) * 10) / 10, 'never more than one decimal').toBe(pct);
    expect(m.weightLoss(3000, 2555).pct).toBe(14.8);
  });

  test('⚠️⚠️ nothing gains weight in an oven, and that is NOT answered with zero', () => {
    // Zero would quietly turn a typo into «this recipe loses nothing» — the exact direction that makes a
    // product look cheaper than it is.
    const out = m.weightLoss(800, 1000);
    expect(out.pct).toBe(null);
    expect(out.problem).toBe('cookedHeavier');
  });

  test('⚠️⚠️ a cooked weight of almost nothing is capped at 99, and says so', () => {
    // 100 would divide the price per kilo by zero and make every product built on this recipe cost
    // Infinity. The cap is load-bearing, and the screen has to admit it rather than silently storing
    // something other than what was typed.
    const out = m.weightLoss(8380, 1);
    expect(out.pct).toBe(m.MAX_LOSS_PCT);
    expect(out.problem).toBe('capped');
    expect(out.pct as number).toBeLessThan(100);
  });

  test('⚠️ an unanswered pair is null, which is NOT zero', () => {
    // null means «these two numbers do not answer the question», and the editor must leave the recipe's
    // stored loss alone. Zero would overwrite it with «loses nothing».
    for (const [a, b] of [[0, 0], [1000, 0], [0, 800], ['', ''], [1000, ''], [null, null],
      ['abc', 'def'], [-5, 800], [1000, -5], [undefined, undefined]]) {
      const out = m.weightLoss(a, b);
      expect(out.pct, `weightLoss(${JSON.stringify(a)}, ${JSON.stringify(b)})`).toBe(null);
      expect(out.problem, 'an empty pair is not a MISTAKE, it is just unanswered').toBe(null);
    }
  });

  test('junk in, no throw and no NaN out', () => {
    for (const junk of [NaN, Infinity, -Infinity, {}, [], 'x', null, undefined]) {
      expect(m.normalizeWeight(junk)).toBe(0);
      expect(m.weightLoss(junk, junk).pct).toBe(null);
    }
    expect(m.normalizeWeight(1e12), 'bounded, so a runaway never reaches the database').toBe(m.MAX_WEIGHT_G);
    expect(m.normalizeWeight('850'), 'a string from an input box is a number').toBe(850);
  });

  // ── Search text ────────────────────────────────────────────────────────────

  test('normalizeSearchText lowers the case and strips accents, so «però» is found by «pero»', () => {
    expect(m.normalizeSearchText('  Però CRÈME fraîche ')).toBe('pero creme fraiche');
    expect(m.normalizeSearchText(null)).toBe('');
    expect(m.normalizeSearchText(undefined)).toBe('');
    expect(m.normalizeSearchText(5)).toBe('5');
  });

  // ── Suggesting a link while a name is typed ────────────────────────────────

  test('nothing is offered below two characters', () => {
    expect(m.SUGGEST_MIN_CHARS).toBe(2);
    for (const query of ['', 'b', ' b ', null, undefined]) {
      expect(m.suggestLinks(base({ query })), String(query)).toStrictEqual({ items: [], total: 0 });
    }
    expect(m.suggestLinks(base({ query: 'bu' })).items.length).toBeGreaterThan(0);
  });

  test('«burro» offers the butters first, then a product with a butter word, then recipes', () => {
    const out = m.suggestLinks(base({ query: 'burro' }));
    expect(names(out)).toStrictEqual([
      'Burro chiarificato', 'Burro Occelli',   // the name starts with it
      'Pasta sfoglia al burro',                // one of its words does
      'Crema al burro',                        // a recipe, after every ingredient
    ]);
    expect(out.total).toBe(4);
  });

  test('starts-with, then a word that starts with it, then anywhere inside', () => {
    const ingredients = {
      a: { id: 'a', name: 'Insalata' },
      b: { id: 'b', name: 'Olio di semi al sale' },
      c: { id: 'c', name: 'Salmone' },
      d: { id: 'd', name: 'Sale fino' },
    };
    expect(names(m.suggestLinks({ ingredients, recipes: [], query: 'sal' })))
      .toStrictEqual(['Sale fino', 'Salmone', 'Olio di semi al sale', 'Insalata']);
  });

  test('accents and capitals do not matter', () => {
    for (const query of ['creme', 'CRÈME', 'crème fr']) {
      expect(names(m.suggestLinks(base({ query }))), query).toStrictEqual(['Crème fraîche']);
    }
  });

  test('⚠️ the NAME only — not the supplier, not the pack weight', () => {
    // The full chooser searches those too; a name being typed must not bring up a supplier's whole range.
    expect(m.suggestLinks(base({ query: 'brava' })).items).toStrictEqual([]);
    expect(m.suggestLinks(base({ query: 'latteria' })).items).toStrictEqual([]);
    expect(m.suggestLinks(base({ query: '500 g' })).items).toStrictEqual([]);
  });

  test('a deactivated ingredient and the recipe being edited are never offered', () => {
    const all = names(m.suggestLinks(base({ query: 'bu', limit: 50 })));
    expect(all.includes('Burro vecchio'), 'nobody buys it any more').toBe(false);
    expect(all.includes('Burro montato'), 'a recipe cannot be made of itself').toBe(false);
  });

  test('at most five, with the total so the rest can be offered', () => {
    expect(m.SUGGEST_LIMIT).toBe(5);
    const ingredients: Record<string, { id: string; name: string }> = {};
    for (let i = 0; i < 12; i++) ingredients[`X${i}`] = { id: `X${i}`, name: `Zucchero ${i}` };
    const out = m.suggestLinks({ ingredients, recipes: [], query: 'zucchero' });
    expect(out.items.length).toBe(5);
    expect(out.total).toBe(12);
    expect(m.suggestLinks({ ingredients, recipes: [], query: 'zucchero', limit: 3 }).items.length).toBe(3);
    expect(m.suggestLinks({ ingredients, recipes: [], query: 'zucchero', limit: 'junk' }).items.length).toBe(5);
  });

  test('ingredients come before recipes even when a recipe matches better', () => {
    const out = m.suggestLinks({
      ingredients: { i: { id: 'i', name: 'Pane al miele' } },
      recipes: [{ id: 'r', name: 'Miele caramellato' }],
      query: 'miele',
    });
    expect(out.items.map(i => i.kind)).toStrictEqual(['ingredient', 'recipe']);
  });

  test('each suggestion carries what the screen shows, and a tick on the current link', () => {
    const out = m.suggestLinks(base({ query: 'burro', linked: { kind: 'ingredient', refId: 'B1' } }));
    const occelli = out.items.find(i => i.refId === 'B1');
    expect(occelli).toStrictEqual({
      kind: 'ingredient', refId: 'B1', name: 'Burro Occelli', displayName: 'Burro Occelli', weight: '1 kg', supplierName: 'Brava Fresh', linked: true,
    });
    expect(out.items.filter(i => i.linked).length, 'only the row’s own link is ticked').toBe(1);
    expect(m.suggestLinks(base({ query: 'burro', linked: { kind: 'recipe', refId: 'B1' } }))
      .items.filter(i => i.linked).length, 'the same id of the other kind is not the link').toBe(0);
  });

  test('a short name is what the list shows and is searched, the invoice name still is too', () => {
    const ingredients = { B1: { id: 'B1', name: 'Burro Président', shortName: 'Burro P.' } };
    const byShort = m.suggestLinks({ ingredients, recipes: [], query: 'burro p' });
    expect(byShort.items.map(i => [i.name, i.displayName])).toStrictEqual([['Burro Président', 'Burro P.']]);
    expect(m.suggestLinks({ ingredients, recipes: [], query: 'presid' }).total).toBe(1);
  });

  test('a supplier’s short name is the one shown beside a suggestion', () => {
    const suppliers = { S1: { name: 'Aldo Legacy Foods Ltd Wholesale', shortName: 'Aldo' } };
    const out = m.suggestLinks({ ingredients: { B: { id: 'B', name: 'Burro', supplierId: 'S1' } }, recipes: [], suppliers, query: 'burro' });
    expect(out.items[0]?.supplierName).toBe('Aldo');
  });

  test('⚠️ packaging is never offered as a recipe ingredient', () => {
    // An item filed under «Imballaggi» in Fornitori e ingredienti is a box, not food: linked to a recipe
    // row it would read as an ingredient with no allergens declared.
    const ingredients = {
      ...INGREDIENTS,
      BOX: { id: 'BOX', name: 'Burro box', kind: 'packaging', supplierId: 'S1' },
    };
    expect(names(m.suggestLinks({ ingredients, recipes: [], query: 'burro' })).includes('Burro box')).toBe(false);
    expect(names(m.suggestLinks({ ingredients, recipes: [], query: 'burro' })).includes('Burro Occelli')).toBe(true);
  });

  test('recipes may arrive as an object keyed by id as well as a list', () => {
    const out = m.suggestLinks({ ingredients: {}, recipes: { R1: { id: 'R1', name: 'Crema al burro' } }, query: 'crema' });
    expect(out.items.map(i => i.refId)).toStrictEqual(['R1']);
  });

  // ── The recipe, normalised (step 3d-1) ─────────────────────────────────────

  const FOCACCIA = {
    id: 'foc',
    name: 'Focaccia',
    ingredients: [
      { label: 'Flour uniqua blue', grams: 260 }, { label: 'Flour T65', grams: 290 }, { label: 'Malt', grams: 4 },
      { label: 'Sugar', grams: 10 }, { label: 'Salt', grams: 12 }, { label: 'Yeast', grams: 3.4 }, { label: 'Oil', grams: 50 },
      { label: '1° Water', grams: 340 }, { label: '2° Water', grams: 30 },
    ],
  };
  const sum = (arr: readonly (number | null)[]): number => arr.reduce<number>((a, b) => a + (b ?? 0), 0);

  test('normalizeCatalogueRecipe coerces junk safely (never NaN, never throws)', () => {
    const r = m.normalizeCatalogueRecipe({
      id: 42, name: '  Ciabatta  ',
      ingredients: [
        { label: 'Flour', grams: '500' },            // numeric string
        { name: 'Water', grams: -5 },                 // legacy `name`, negative -> 0
        { label: 'Salt', grams: 'abc' },              // non-numeric -> 0
        { label: 'Milk', grams: 2, unit: 'l' },       // valid unit preserved
        { label: 'Eggs', grams: 3, unit: 'pcs' },     // valid unit preserved
        { label: 'Bad', grams: 1, unit: 'xyz' },      // unknown unit -> grams
        null,                                          // dropped
        'garbage',                                     // dropped
      ],
    });
    expect(r?.id).toBe('42');
    expect(r?.name).toBe('Ciabatta');
    expect(r?.ingredients).toStrictEqual([
      { label: 'Flour', grams: 500, unit: 'g' },
      { label: 'Water', grams: 0, unit: 'g' },
      { label: 'Salt', grams: 0, unit: 'g' },
      { label: 'Milk', grams: 2, unit: 'l' },
      { label: 'Eggs', grams: 3, unit: 'pcs' },
      { label: 'Bad', grams: 1, unit: 'g' },
    ]);
  });

  test('normalizeCatalogueRecipe returns null for non-object input', () => {
    expect(m.normalizeCatalogueRecipe(null)).toBe(null);
    expect(m.normalizeCatalogueRecipe('x')).toBe(null);
  });

  test('normalizeCatalogueRecipes drops junk entries', () => {
    const list = m.normalizeCatalogueRecipes([FOCACCIA, null, 5, { name: 'X' }]);
    expect(list.length).toBe(2);
    expect(list[0]?.name).toBe('Focaccia');
    expect(list[1]?.name).toBe('X');
    expect(m.normalizeCatalogueRecipes('nope')).toStrictEqual([]);
  });

  test('normalising a recipe keeps its ingredient links', () => {
    // normalizeIngredient rebuilds every row, so a field it does not mention is dropped on the way in from
    // Firestore — and opening a recipe to fix a typo would wipe every link.
    const stored = { id: 'R1', name: 'Bread', lossPct: 12, ingredients: [
      { label: 'Flour', grams: 800, unit: 'g', kind: 'ingredient', refId: 'FLOUR' },
      { label: 'Cream', grams: 200, unit: 'g', kind: 'recipe', refId: 'CREAM' },
    ] };
    const out = m.normalizeCatalogueRecipe(stored);
    expect(out?.ingredients[0]).toStrictEqual({ label: 'Flour', grams: 800, unit: 'g', kind: 'ingredient', refId: 'FLOUR' });
    expect(out?.ingredients[1]).toStrictEqual({ label: 'Cream', grams: 200, unit: 'g', kind: 'recipe', refId: 'CREAM' });
    expect(out?.lossPct).toBe(12);
  });

  test('a row with no link stays exactly the shape it has always had', () => {
    const out = m.normalizeCatalogueRecipe({ id: 'R1', name: 'Old', ingredients: [{ label: 'Flour', grams: 500, unit: 'g' }] });
    expect(out?.ingredients[0]).toStrictEqual({ label: 'Flour', grams: 500, unit: 'g' });
  });

  test('⚠️ the row id survives the trip, trimmed, and is never minted', () => {
    // `rid` is the stable id a guided mixing step points at: dropped here, every step would be unhooked.
    const out = m.normalizeCatalogueRecipe({ id: 'r', name: 'B', ingredients: [
      { rid: ' ra ', label: 'Flour', grams: 1000, unit: 'g' }, { label: 'Water', grams: 500 }, { rid: '  ', label: 'Salt', grams: 5 }, { rid: 7, label: 'Oil', grams: 1 },
    ] });
    expect(out?.ingredients.map(row => row.rid)).toStrictEqual(['ra', undefined, undefined, '7']);
    expect('rid' in (out?.ingredients[1] ?? {}), 'no rid key at all on a row without one').toBe(false);
    expect(out?.ingredients[0]).toStrictEqual({ label: 'Flour', grams: 1000, unit: 'g', rid: 'ra' });
  });

  test('the guided procedure is carried as stored, and absent when there is none', () => {
    const steps = [{ id: 's1', text: 'Mix' }];
    expect(m.normalizeCatalogueRecipe({ id: 'r', name: 'B', steps, endNote: 'Done' })).toMatchObject({ steps, endNote: 'Done' });
    const bare = m.normalizeCatalogueRecipe({ id: 'r', name: 'B', steps: [], endNote: '   ' });
    expect('steps' in (bare ?? {})).toBe(false);
    expect('endNote' in (bare ?? {})).toBe(false);
  });

  test('⚠️ the weights are absent, not zero, on a recipe nobody has weighed', () => {
    const plain = m.normalizeCatalogueRecipe({ id: 'r', name: 'Bread', ingredients: [], lossPct: 12 });
    expect('rawGrams' in (plain ?? {}), 'no rawGrams key at all').toBe(false);
    expect('cookedGrams' in (plain ?? {}), 'no cookedGrams key at all').toBe(false);
    expect(plain?.lossPct, 'and its stored loss is untouched').toBe(12);

    const weighed = m.normalizeCatalogueRecipe({ id: 'r', name: 'Bread', ingredients: [], lossPct: 20, rawGrams: 1000, cookedGrams: 800 });
    expect(weighed?.rawGrams).toBe(1000);
    expect(weighed?.cookedGrams).toBe(800);
  });

  test('⚠️⚠️ a recipe with no shelf life stays WITHOUT one — absent is not zero', () => {
    const bare = m.normalizeCatalogueRecipe({ id: 'r', name: 'Bread', ingredients: [] });
    expect('shelfLifeDays' in (bare ?? {}), 'a recipe nobody has told must not gain the key').toBe(false);
    expect('netWeightG' in (bare ?? {}), 'nor a weight nobody weighed').toBe(false);

    expect(m.normalizeShelfLifeDays(undefined)).toBe(null);
    expect(m.normalizeShelfLifeDays(null)).toBe(null);
    expect(m.normalizeShelfLifeDays('')).toBe(null);
    expect(m.normalizeShelfLifeDays('   ')).toBe(null);
    expect(m.normalizeShelfLifeDays(true), 'a boolean is not a number of days: Number(true) is 1').toBe(null);
    expect(m.normalizeShelfLifeDays(-1)).toBe(null);
    expect(m.normalizeShelfLifeDays(99999)).toBe(null);
    expect(m.normalizeShelfLifeDays(0), 'a real zero, typed on purpose, is «today» and is kept').toBe(0);
    expect(m.normalizeShelfLifeDays('7')).toBe(7);
    expect(m.normalizeShelfLifeDays(m.MAX_SHELF_LIFE_DAYS)).toBe(3650);
    expect(m.normalizeShelfLifeDays(m.MAX_SHELF_LIFE_DAYS + 1)).toBe(null);
    expect(m.normalizeCatalogueRecipe({ id: 'r', name: 'B', ingredients: [], shelfLifeDays: 0 })?.shelfLifeDays).toBe(0);
  });

  test('labelFieldsOf: a number, or null for «nobody has said» — never 0 for a shelf life nobody typed', () => {
    expect(m.labelFieldsOf({ netWeightG: 250, shelfLifeDays: 3 })).toStrictEqual({ netWeightG: 250, shelfLifeDays: 3 });
    expect(m.labelFieldsOf({ netWeightG: '250', shelfLifeDays: '0' }), 'a shelf life of 0 is a real answer and must be kept')
      .toStrictEqual({ netWeightG: 250, shelfLifeDays: 0 });
    expect(m.labelFieldsOf({})).toStrictEqual({ netWeightG: null, shelfLifeDays: null });
    expect(m.labelFieldsOf({ netWeightG: 0, shelfLifeDays: '' }), 'an emptied box is a removal').toStrictEqual({ netWeightG: null, shelfLifeDays: null });
    expect(m.labelFieldsOf({ netWeightG: -5, shelfLifeDays: true }), 'junk is not a number of grams or days').toStrictEqual({ netWeightG: null, shelfLifeDays: null });
    expect(m.labelFieldsOf(null)).toStrictEqual({ netWeightG: null, shelfLifeDays: null });
  });

  // ── scaleCatalogue: the core invariant (integers sum EXACTLY to the target) ──

  test('scaleCatalogue keeps the base recipe when target equals its total', () => {
    const total = FOCACCIA.ingredients.reduce((s, i) => s + i.grams, 0); // 999.4 (raw, fractional)
    expect(sum(m.scaleCatalogue(FOCACCIA, total))).toBe(Math.round(total));
  });

  test('baseAmounts rounds to whole grams that sum to the rounded base total', () => {
    const out = m.baseAmounts(FOCACCIA);
    expect(out.every(Number.isInteger), 'every base amount is a whole number').toBe(true);
    const rawTotal = FOCACCIA.ingredients.reduce((s, i) => s + i.grams, 0); // 999.4
    expect(sum(out), 'rows add up to the shown total').toBe(Math.round(rawTotal)); // 999
  });

  test('baseAmounts on an empty recipe is []', () => {
    expect(m.baseAmounts({ ingredients: [] })).toStrictEqual([]);
  });

  // ⚠️ THE THREE WHOLE-GRAM TESTS BELOW ARE THE CURRENT APP'S ONLY: Mise 2 rounds a scaled gram row to a clean step (the owner's
  // decision, 16 Nov 2026; js/ is the rollback copy and does not change). The port's own are «clean-step rounding», further down.
  const wholeGramTest = (title: string, body: () => void): void => { if (m === legacy) test(title, body); };

  wholeGramTest('scaleCatalogue to 10 kg: proportional and sums to exactly 10000 g', () => {
    const out = m.scaleCatalogue(FOCACCIA, 10000);
    expect(sum(out)).toBe(10000);
    // proportionality: the larger flour stays larger, and each is ~10x its base (260 g, 290 g)
    expect((out[1] as number) > (out[0] as number)).toBe(true);
    expect((out[0] as number) > 2500 && (out[0] as number) < 2700 && (out[1] as number) > 2800 && (out[1] as number) < 3000).toBe(true);
  });

  wholeGramTest('scaleCatalogue sums to target across many weights (rounding residual absorbed)', () => {
    for (const kg of [0.5, 1, 3, 7, 12.5, 33]) {
      expect(sum(m.scaleCatalogue(FOCACCIA, kg * 1000)), `sum must equal target for ${kg} kg`).toBe(Math.round(kg * 1000));
    }
  });

  test('scaleCatalogue is defensive: empty recipe / non-positive / bad target -> zeros', () => {
    expect(m.scaleCatalogue({ ingredients: [] }, 10000)).toStrictEqual([]);
    expect(m.scaleCatalogue(FOCACCIA, 0).every(x => x === 0)).toBe(true);
    expect(m.scaleCatalogue(FOCACCIA, -5).every(x => x === 0)).toBe(true);
    expect(m.scaleCatalogue(FOCACCIA, NaN).every(x => x === 0)).toBe(true);
    expect(m.scaleCatalogue(null, 10000)).toStrictEqual([]);
  });

  test('scaleCatalogue mixed units: weighable + pieces scale by the same factor', () => {
    const recipe = { ingredients: [
      { label: 'Flour', grams: 1000, unit: 'g' }, { label: 'Eggs', grams: 2, unit: 'pcs' }, { label: 'Salt', grams: 0, unit: 'to taste' },
    ] };
    expect(m.scaleCatalogue(recipe, 2000)).toStrictEqual([2000, 4, null]); // factor 2; to-taste has no number
    expect(m.scaleCatalogue(recipe, 0), 'to taste stays null even when nothing can be scaled').toStrictEqual([0, 0, null]);
  });

  test('scaleCatalogue mixed: kg + l convert into the weighable total, then scale', () => {
    const recipe = { ingredients: [{ label: 'Flour', grams: 1, unit: 'kg' }, { label: 'Water', grams: 1, unit: 'l' }] };
    expect(m.scaleCatalogue(recipe, 4000)).toStrictEqual([2, 2]); // factor 2 -> 2 kg, 2 l
  });

  test('baseAmounts with non-weight units: whole numbers in each unit, null for to-taste', () => {
    expect(m.baseAmounts({ ingredients: [
      { label: 'Flour', grams: 500.4, unit: 'g' }, { label: 'Eggs', grams: 2, unit: 'pcs' }, { label: 'Salt', grams: 0, unit: 'to taste' },
    ] })).toStrictEqual([500, 2, null]);
  });

  test('isScaledEntryFresh: valid within 12h, expired after, junk-safe', () => {
    const now = 1_000_000_000_000;
    expect(m.isScaledEntryFresh({ target: 10000, ts: now - 1000 }, now)).toBe(true);
    expect(m.isScaledEntryFresh({ target: 10000, ts: now - (m.SCALED_TTL_MS - 1) }, now), 'just under 12h').toBe(true);
    expect(m.isScaledEntryFresh({ target: 10000, ts: now - m.SCALED_TTL_MS }, now), 'exactly 12h is stale').toBe(false);
    expect(m.isScaledEntryFresh({ target: 10000, ts: now - (m.SCALED_TTL_MS + 1) }, now)).toBe(false);
    expect(m.isScaledEntryFresh(null, now)).toBe(false);
    expect(m.isScaledEntryFresh({ target: 0, ts: now }, now), 'non-positive target').toBe(false);
    expect(m.isScaledEntryFresh({ target: 5000 }, now), 'missing ts').toBe(false);
    expect(m.SCALED_TTL_MS).toBe(43200000);
  });

  // ── sortByUsage / filterByName ──────────────────────────────────────────────

  test('sortByUsage: open-count desc, then name asc; does not mutate input', () => {
    const recipes = [{ id: 'a', name: 'Brioche' }, { id: 'b', name: 'Focaccia' }, { id: 'c', name: 'Sourdough' }];
    const snapshot = recipes.slice();
    const sorted = m.sortByUsage(recipes, { b: 5, c: 5, a: 1 });
    expect(sorted.map(r => r.id), 'b,c tie on 5 -> name asc').toStrictEqual(['b', 'c', 'a']);
    expect(recipes, 'original untouched').toStrictEqual(snapshot);
  });

  test('sortByUsage: missing counts treated as 0', () => {
    const sorted = m.sortByUsage([{ id: 'x', name: 'Zebra' }, { id: 'y', name: 'Apple' }], {});
    expect(sorted.map(r => r.name)).toStrictEqual(['Apple', 'Zebra']);
    expect(m.sortByUsage([{ id: 'x', name: 'Zebra' }, { id: 'y', name: 'Apple' }]).map(r => r.name)).toStrictEqual(['Apple', 'Zebra']);
  });

  test('filterByName: case-insensitive substring; empty query returns all', () => {
    const recipes = [{ name: 'Focaccia' }, { name: 'Brioche' }, { name: 'Sourdough' }];
    expect(m.filterByName(recipes, 'bri').map(r => r.name)).toStrictEqual(['Brioche']);
    expect(m.filterByName(recipes, 'O').length).toBe(3);
    expect(m.filterByName(recipes, '   ').length).toBe(3);
    expect(m.filterByName(recipes, '')).toBe(recipes);
  });

  // ── Batch size: readable weight + the mistyped-total guard ──────────────────
  // The real incident: the field took KILOGRAMS while every row read in grams, so typing 17500 (meaning 17500 g)
  // silently produced a 17.5-tonne batch. Sums to 14153 g, NOT the 14000 g (4 x 3500) its name promises.

  const CROISSANT = m.normalizeCatalogueRecipe({
    id: 'croissant', name: 'Croissant (4 x 3500gr.)',
    ingredients: [
      { label: 'Flour T45', grams: 7360, unit: 'g' }, { label: 'Caster sugar', grams: 955, unit: 'g' }, { label: 'Salt', grams: 148, unit: 'g' },
      { label: 'Fresh yeast', grams: 295, unit: 'g' }, { label: 'Fresh milk', grams: 1470, unit: 'g' }, { label: 'Water', grams: 1950, unit: 'g' },
      { label: 'Butter', grams: 505, unit: 'g' }, { label: 'Croissant scraps', grams: 1470, unit: 'g' },
    ],
  });
  // The interface dictionary in English: the original reads it itself, the port is handed it.
  const tr: ported.BatchWarningTranslate = (key, params) => t(key, params as Record<string, string | number>);
  const warn = (target: unknown, base: unknown): string | null => m.batchWarning(target, base, tr);

  test('the croissant weighs what its ingredients say (14153 g), not what its name says', () => {
    expect(m.weighableTotalGrams(CROISSANT)).toBe(14153);
  });

  test('formatWeight: names a weight the way a person would say it', () => {
    expect(m.formatWeight(500)).toBe('500 g');
    expect(m.formatWeight(17500)).toBe('17.5 kg');
    expect(m.formatWeight(18000), 'no trailing .0').toBe('18 kg');
    expect(m.formatWeight(17500000)).toBe('17.5 tonnes');
    expect(m.formatWeight(0)).toBe('0 g');
    expect(m.formatWeight('junk'), 'never NaN').toBe('0 g');
  });

  test('batchWarning: a normal batch passes without a warning', () => {
    const base = m.weighableTotalGrams(CROISSANT);
    expect(warn(17500, base)).toBe(null);
    expect(warn(base, base)).toBe(null);
    expect(warn(0, base), 'an empty field is not a warning').toBe(null);
  });

  test('batchWarning: THE INCIDENT — a tonne-scale total is flagged, not scaled in silence', () => {
    const base = m.weighableTotalGrams(CROISSANT);
    const w = warn(17500000, base); // what "17500 kg" used to mean
    expect(w, 'a 17.5-tonne batch must warn').toBeTruthy();
    expect(w).toMatch(/17\.5 tonnes/);
    expect(w).toMatch(/1236\.49×/);   // 17500000 / 14153
    expect(w).toMatch(/14\.15 kg/);   // compared against the recipe as written
    expect(w).toBe('That is 17.5 tonnes of dough — 1236.49× the recipe as written (14.15 kg). Check the amount before calculating.');
  });

  test('batchWarning: one extra zero (175 kg instead of 17.5 kg) is caught too', () => {
    const w = warn(175000, m.weighableTotalGrams(CROISSANT));
    expect(w, 'a fat-finger extra zero must warn').toBeTruthy();
    expect(w).toMatch(/175 kg/);
  });

  test('batchWarning: flags on absolute weight OR on the multiple of the recipe', () => {
    expect(warn(m.MAX_SANE_BATCH_G + 1, 50000)).toBeTruthy();
    expect(warn(m.MAX_SANE_BATCH_G, 50000), 'exactly at the line: fine').toBe(null);
    expect(warn(m.MAX_SANE_MULTIPLE * 100 + 100, 100)).toBeTruthy();
    expect(warn(m.MAX_SANE_MULTIPLE * 100, 100)).toBe(null);
  });

  test('batchWarning: with no recipe to compare to, the shorter sentence is used', () => {
    expect(warn(175000, 0)).toBe('That is 175 kg of dough. Check the amount before calculating.');
    expect(warn(175000, 'junk')).toBe('That is 175 kg of dough. Check the amount before calculating.');
  });

  wholeGramTest('scaleCatalogue: the scaling itself was never wrong — it reproduces the screenshot', () => {
    const rows = m.scaleCatalogue(CROISSANT, 17500000);
    expect(rows).toStrictEqual([9100543, 1180845, 183000, 364764, 1817636, 2411150, 624426, 1817636]);
    expect(sum(rows), 'and they sum EXACTLY').toBe(17500000);
    expect(sum(m.scaleCatalogue(CROISSANT, 17500))).toBe(17500);
  });

  test('the batch limits and the shelf-life ceiling are the original numbers', () => {
    expect(m.MAX_SANE_BATCH_G).toBe(100000);
    expect(m.MAX_SANE_MULTIPLE).toBe(50);
    expect(m.MAX_SHELF_LIFE_DAYS).toBe(3650);
  });

  // ── The chooser (step 3d-6) ────────────────────────────────────────────────

  test('⚠️ packaging is never offered as a recipe ingredient (the chooser half)', () => {
    const ingredients = {
      ...INGREDIENTS,
      BOX: { id: 'BOX', name: 'Burro box', kind: 'packaging', supplierId: 'S1' },
    };
    const all = m.linkOptions({ ingredients, recipes: [], suppliers: SUPPLIERS, query: '' }).ingredients.map(i => i.id);
    expect(all.includes('BOX'), 'the chooser leaves packaging out').toBe(false);
    expect(all.includes('B1'), 'and still lists the real ingredients').toBe(true);
  });

  test('the chooser shows the display name, searches both names, and still HANDS BACK the invoice name', () => {
    const ingredients = {
      f: { id: 'f', name: 'Caputo Rosso 00', shortName: 'Farina', weight: '25kg', supplierId: 'S1', active: true, unit: 'sacco' },
      b: { id: 'b', name: 'Butter', weight: '1kg', supplierId: 'S1', active: true, unit: '' },
    };
    const all = m.linkOptions({ ingredients, query: '' }).ingredients;
    const flour = all.find(o => o.id === 'f');
    expect(flour?.displayName).toBe('Farina');
    expect(flour?.name, 'the invoice name').toBe('Caputo Rosso 00');
    expect(m.linkOptions({ ingredients, query: 'farina' }).ingredients.map(o => o.id)).toStrictEqual(['f']);
    expect(m.linkOptions({ ingredients, query: 'caputo' }).ingredients.map(o => o.id)).toStrictEqual(['f']);
    const hits = m.suggestLinks({ ingredients, query: 'far' }).items;
    expect(hits[0]?.refId).toBe('f');
    expect(hits[0]?.displayName).toBe('Farina');
    expect(hits[0]?.name).toBe('Caputo Rosso 00');
    expect(m.suggestLinks({ ingredients, query: 'cap' }).items[0]?.refId).toBe('f');
  });

  test('the chooser: ingredients and recipes sorted, the recipe being edited left out, the supplier searched', () => {
    const out = m.linkOptions({ ingredients: INGREDIENTS, recipes: RECIPES, suppliers: SUPPLIERS, query: '', excludeRecipeId: 'SELF' });
    expect(out.ingredients.map(i => i.id), 'deactivated OLD is left out').toStrictEqual(['B2', 'B1', 'CR', 'F1', 'P1']);
    expect(out.recipes.map(r => r.id)).toStrictEqual(['R1']);
    expect(m.linkOptions({ ingredients: INGREDIENTS, suppliers: SUPPLIERS, query: 'brava' }).ingredients.map(i => i.id), 'the supplier is searched too')
      .toStrictEqual(['B1', 'F1', 'P1']);
    expect(m.linkOptions().ingredients).toStrictEqual([]);
    expect(m.linkOptions({ ingredients: null, recipes: 'x' }).recipes).toStrictEqual([]);
  });

  // ── Writing a row's link ───────────────────────────────────────────────────

  test('applyLink without a label: the typed name is left as it was (the old rule, for any other caller)', () => {
    const row = { label: 'burro', grams: 250, unit: 'g' };
    m.applyLink(row, { kind: 'ingredient', refId: 'B1', name: 'Burro Occelli' });
    expect(row).toStrictEqual({ label: 'burro', grams: 250, unit: 'g', kind: 'ingredient', refId: 'B1' });
  });

  test('⚠️⚠️ a pick sets the name to the one the link line shows — what was typed is overwritten (9 Oct 2026)', () => {
    const row = { label: 'burro', grams: 250, unit: 'g' };
    m.applyLink(row, { kind: 'ingredient', refId: 'B1', name: 'Burro Président' }, { label: 'Burro P.' });
    expect(row).toStrictEqual({ label: 'Burro P.', grams: 250, unit: 'g', kind: 'ingredient', refId: 'B1' });
    const plain = { label: 'burro' };
    m.applyLink(plain, { kind: 'ingredient', refId: 'B2', name: 'Burro Occelli' }, { label: 'Burro Occelli' });
    expect(plain.label, 'no short name: the ingredient name').toBe('Burro Occelli');
    const rec: Record<string, unknown> = { label: 'crema' };
    m.applyLink(rec, { kind: 'recipe', refId: 'R1', name: 'Crema al burro' }, { label: 'Crema al burro' });
    expect(rec.label).toBe('Crema al burro');
    expect(rec.kind).toBe('recipe');
  });

  test('applyLink mutates the row it is given and hands back that very object', () => {
    const row = { label: 'x' };
    expect(m.applyLink(row, { kind: 'ingredient', refId: ' B1 ' })).toBe(row);
    expect((row as Record<string, unknown>).refId, 'the id is trimmed').toBe('B1');
  });

  test('an empty label option, or a choice that is not one, never blanks or renames the row', () => {
    const row = { label: 'burro', kind: 'ingredient', refId: 'B1' };
    m.applyLink(row, { kind: 'ingredient', refId: 'B2', name: 'X' }, { label: '  ' });
    expect(row.label).toBe('burro');
    m.applyLink(row, { kind: 'supplier', refId: 'S1' }, { label: 'Nope' });
    expect(row.label).toBe('burro');
    expect(row.refId).toBe('B2');
  });

  test('a row with no name at all takes the chosen one', () => {
    for (const label of ['', '   ', undefined]) {
      const row: Record<string, unknown> = { label, grams: '', unit: 'g' };
      m.applyLink(row, { kind: 'recipe', refId: 'R1', name: 'Crema al burro' });
      expect(row.label).toBe('Crema al burro');
      expect(row.kind).toBe('recipe');
    }
  });

  test('applyLink(null) removes the link and keeps the name', () => {
    const row = { label: 'burro', kind: 'ingredient', refId: 'B1' };
    m.applyLink(row, null, { label: 'Burro P.' });
    expect(row).toStrictEqual({ label: 'burro' });
  });

  test('a choice that is not one changes nothing', () => {
    for (const junk of [undefined, {}, { kind: 'supplier', refId: 'S1' }, { kind: 'ingredient', refId: '  ' }]) {
      const row = { label: 'burro', kind: 'ingredient', refId: 'B1' };
      m.applyLink(row, junk);
      expect(row, JSON.stringify(junk)).toStrictEqual({ label: 'burro', kind: 'ingredient', refId: 'B1' });
    }
    expect(m.applyLink(null, { kind: 'ingredient', refId: 'B1' })).toBe(null);
  });

  test('linkedItemName: the one name a link line shows and a pick sets', () => {
    const ingredients = { B1: { id: 'B1', name: 'Burro Président', shortName: 'Burro P.' }, B2: { id: 'B2', name: 'Burro Occelli' } };
    const recipes = [{ id: 'R1', name: 'Crema al burro' }];
    expect(m.linkedItemName({ kind: 'ingredient', refId: 'B1', name: 'Burro Président' }, ingredients, recipes)).toBe('Burro P.');
    expect(m.linkedItemName({ kind: 'ingredient', refId: 'B2', name: 'x' }, ingredients, recipes)).toBe('Burro Occelli');
    expect(m.linkedItemName({ kind: 'recipe', refId: 'R1' }, ingredients, recipes)).toBe('Crema al burro');
    expect(m.linkedItemName({ kind: 'ingredient', refId: 'NEW', name: 'Lievito' }, ingredients, recipes), 'not loaded yet: the chosen name').toBe('Lievito');
    expect(m.linkedItemName({ kind: 'ingredient', refId: 'GONE' }, ingredients, recipes), 'nothing to show').toBe('');
    expect(m.linkedItemName({ kind: 'recipe', refId: 'GONE' }, ingredients, recipes)).toBe('');
    expect(m.linkedItemName({ kind: 'recipe', refId: 'GONE', name: ' Old copy ' }, ingredients, recipes), 'a recipe that is gone falls back to the chosen name').toBe('Old copy');
    expect(m.linkedItemName({ kind: 'supplier', refId: 'B1', name: 'x' }, ingredients, recipes), 'not a kind a row can link to').toBe('');
    expect(m.linkedItemName(null, ingredients, recipes)).toBe('');
    expect(m.linkedItemName('B1', ingredients, recipes)).toBe('');
    expect(m.linkedItemName({ kind: 'ingredient', refId: 'B1' }, null, null), 'no stores loaded yet').toBe('');
  });

  test('⚠️ choosing the link a row already has is not a new pick: it must not rename the row', () => {
    const ing = { kind: 'ingredient', refId: 'B1' };
    expect(m.isSameLink(ing, { kind: 'ingredient', refId: 'B1', name: 'Burro' })).toBe(true);
    expect(m.isSameLink(ing, { kind: 'ingredient', refId: 'B2' })).toBe(false);
    expect(m.isSameLink(ing, { kind: 'recipe', refId: 'B1' }), 'same id, other kind').toBe(false);
    expect(m.isSameLink(null, ing), 'a row with no link: every pick is new').toBe(false);
    expect(m.isSameLink(ing, null)).toBe(false);
    expect(m.isSameLink({ kind: 'ingredient', refId: 7 }, { kind: 'ingredient', refId: '7' }), 'a number id is read as text').toBe(true);
  });

  // ── A retyped name on a still-linked row (a84fa1ab, 94e0514e) ──────────────

  describe('the stale-link warning', () => {
    const items = {
      f1: { id: 'f1', name: 'Farina 0 Caputo', shortName: 'Farina' },
      b1: { id: 'b1', name: 'Unsalted Butter 250g', invoiceName: 'BURRO 82% 1KG' },
      t1: { id: 't1', name: 'Crème fraîche', shortName: '' },
    };
    const recipes = [{ id: 'r1', name: 'Crema pasticcera' }];
    const link = (kind: string, refId: string) => ({ kind, refId });
    const stale = (label: unknown, openedLabel: unknown, l: unknown): string =>
      m.staleLinkName({ label, openedLabel, link: l, ingredients: items, recipes });

    test('⚠️ names resemble by WHOLE words, in order — never a piece of a word', () => {
      expect(m.namesResemble('Salt', 'Unsalted Butter 250g'), '«salt» inside «unsalted» is not a match').toBe(false);
      expect(m.namesResemble('Drv farina', 'Drv farina trap')).toBe(true);
      expect(m.namesResemble('Drv farina', 'Drv farinata')).toBe(false);
      expect(m.namesResemble('Farina', 'Farina 0 Caputo')).toBe(true);
      expect(m.namesResemble('Farina, 0', 'farina 0 caputo'), 'punctuation is a separator').toBe(true);
      expect(m.namesResemble('', 'Farina')).toBe(false);
      expect(m.namesResemble('Latte di cocco', 'Latte'), 'the accepted limit: a name that only extends the other').toBe(true);
    });

    test('labelResemblesLink: any of the names counts; accents and spacing do not matter; an empty name never resembles', () => {
      expect(m.labelResemblesLink('farina', ['Farina 0 Caputo'])).toBe(true);
      expect(m.labelResemblesLink('  FARINA  0 ', ['farina 0 caputo'])).toBe(true);
      expect(m.labelResemblesLink('Burro', ['Farina 0 Caputo'])).toBe(false);
      expect(m.labelResemblesLink('creme   fraiche', ['Crème fraîche'])).toBe(true);
      expect(m.labelResemblesLink('Caputo', ['Farina', 'Farina 0 Caputo'])).toBe(true);
      expect(m.labelResemblesLink('', ['Farina'])).toBe(false);
      expect(m.labelResemblesLink('Farina', [])).toBe(false);
      expect(m.labelResemblesLink('Farina', 'not a list')).toBe(false);
      expect(m.normalizeNameForCompare('  Crème\t FRAÎCHE ')).toBe('creme fraiche');
    });

    test('linkedItemNames: display, full, short and invoice name of an ingredient; the name of a recipe', () => {
      expect(m.linkedItemNames(link('ingredient', 'f1'), items, recipes)).toStrictEqual(['Farina', 'Farina 0 Caputo']);
      expect(m.linkedItemNames(link('recipe', 'r1'), items, recipes)).toStrictEqual(['Crema pasticcera']);
      expect(m.linkedItemNames(link('ingredient', 'gone'), items, recipes)).toStrictEqual([]);
      expect(m.linkedItemNames(link('ingredient', 'b1'), items, recipes)).toContain('BURRO 82% 1KG');
    });

    test('it warns when the retyped name moved to something else, with the linked name to show', () => {
      expect(stale('Burro', 'Farina', link('ingredient', 'f1'))).toBe('Farina');
      expect(stale('Burro', 'Crema pasticcera', link('recipe', 'r1'))).toBe('Crema pasticcera');
    });

    test('no warning: unlinked, empty, the original name typed back, or a name that still resembles', () => {
      expect(stale('Burro', 'Farina', null)).toBe('');
      expect(stale('  ', 'Farina', link('ingredient', 'f1'))).toBe('');
      expect(stale('farina', 'Farina', link('ingredient', 'f1'))).toBe('');
      expect(stale('Caputo', 'Farina', link('ingredient', 'f1'))).toBe('');
    });

    test('no warning while the new name still resembles the OPENED one: the same thing, more precisely', () => {
      expect(stale('Burro 82%', 'Burro', link('ingredient', 'b1'))).toBe('');
      expect(stale('Margarina', 'Burro', link('ingredient', 'b1'))).toBe('Unsalted Butter 250g');
      expect(stale('Salt', 'Burro', link('ingredient', 'b1')), 'a half-typed word is not the old name').toBe('Unsalted Butter 250g');
    });

    test('the invoice description counts as one of the linked item’s names', () => {
      expect(stale('Burro 82%', 'Unsalted butter', link('ingredient', 'b1'))).toBe('');
    });

    test('no warning on opening, and none when the linked item cannot be named', () => {
      expect(stale('Unsalted butter', 'Unsalted butter', link('ingredient', 'f1'))).toBe('');
      expect(stale('Burro', 'Burro', link('ingredient', 'b1'))).toBe('');
      expect(stale('Burro', 'Farina', link('ingredient', 'gone'))).toBe('');
    });
  });

  // ── moveRow ────────────────────────────────────────────────────────────────

  test('a row moves to its new place, and the others close up around it', () => {
    const [a, b, c, d] = ['flour', 'water', 'salt', 'yeast'].map(label => ({ label }));
    expect(m.moveRow([a, b, c, d], 0, 2).map(r => r?.label)).toStrictEqual(['water', 'salt', 'flour', 'yeast']);
    expect(m.moveRow([a, b, c, d], 3, 0).map(r => r?.label)).toStrictEqual(['yeast', 'flour', 'water', 'salt']);
  });

  test('⚠️⚠️ the SAME row objects move, so a row keeps its link and its rid — the step that points at it', () => {
    const flour = { label: 'flour', rid: 'r1', kind: 'ingredient', refId: 'FLOUR' };
    const water = { label: 'water', rid: 'r2' };
    const out = m.moveRow<Record<string, unknown>>([flour, water], 0, 1);
    expect(out[1], 'not a copy: the very row').toBe(flour);
    expect(out[1]?.rid).toBe('r1');
    expect(out[1]?.refId).toBe('FLOUR');
  });

  test('a move that goes nowhere, or off the end, changes nothing and never throws', () => {
    const rows = [{ label: 'a' }, { label: 'b' }];
    for (const [from, to] of [[0, 0], [-1, 0], [0, 2], [5, 1], ['x', 1], [null, undefined]]) {
      expect(m.moveRow(rows, from, to), `${from} → ${to}`).toStrictEqual(rows);
    }
    expect(m.moveRow(rows, 0, 1), 'a new list, never the one it was given').not.toBe(rows);
    expect(m.moveRow(rows, 0, 0), 'also when nothing moves').not.toBe(rows);
    expect(m.moveRow(null, 0, 1)).toStrictEqual([]);
  });

  // ── The editor's validation ────────────────────────────────────────────────

  test('findInvalidRecipe flags blank name and no-named-ingredient, passes valid', () => {
    expect(m.findInvalidRecipe({ name: '', ingredients: [{ label: 'Flour', grams: 1 }] })).toBe('name');
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [] })).toBe('ingredients');
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [{ label: '  ', grams: 1 }] })).toBe('ingredients');
    expect(m.findInvalidRecipe(FOCACCIA)).toBe(null);
  });

  test('findInvalidRecipe flags an all-zero-weight recipe (cannot be scaled)', () => {
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [{ label: 'Flour', grams: 0 }] })).toBe('weight');
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [{ label: 'Flour', grams: 0 }, { label: 'Salt', grams: 0 }] })).toBe('weight');
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [{ label: 'Flour', grams: 5 }] })).toBe(null);
  });

  test('findInvalidRecipe is junk-safe, and the name is checked first', () => {
    for (const odd of [null, undefined, '', 0, {}, { name: '  ' }]) expect(m.findInvalidRecipe(odd), String(odd)).toBe('name');
    expect(m.findInvalidRecipe({ name: 'X' })).toBe('ingredients');
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [null, 5 as never, { label: 'A', grams: 'x' }] }), 'a non-number amount is 0').toBe('weight');
    expect(m.findInvalidRecipe({ name: 'X', ingredients: [{ label: 'Salt', grams: 1, unit: 'to taste' }] }), 'any unit counts').toBe(null);
  });

  // ── The delete warning (drives the «was this imported?» question) ──────────

  test('findCalculatorImport finds the imported copy by its cat-<id> provenance id', () => {
    const cfg = { recipes: [{ id: 'brioche' }, { id: 'cat-foc', name: 'Focaccia' }] };
    expect(m.findCalculatorImport(cfg, 'foc')).toBe(cfg.recipes[1]);
  });

  test('findCalculatorImport returns null when the recipe was never imported', () => {
    expect(m.findCalculatorImport({ recipes: [{ id: 'brioche' }, { id: 'cat-other' }] }, 'foc')).toBe(null);
  });

  test('findCalculatorImport is junk-safe (null config / missing recipes -> null)', () => {
    expect(m.findCalculatorImport(null, 'foc')).toBe(null);
    expect(m.findCalculatorImport({}, 'foc')).toBe(null);
    expect(m.findCalculatorImport({ recipes: 'x' }, 'foc')).toBe(null);
    expect(m.findCalculatorImport({ recipes: [null, 5, { id: 'cat-foc' }] }, 'foc')).toStrictEqual({ id: 'cat-foc' });
  });

  // ── The import into the Calculator ─────────────────────────────────────────

  test('toCalculatorRecipe converts weighable to grams and drops non-weighable', () => {
    const cr = m.toCalculatorRecipe({ id: 'r1', name: 'Mix', ingredients: [
      { label: 'Flour', grams: 1, unit: 'kg' },       // -> 1000 g
      { label: 'Water', grams: 0.5, unit: 'l' },      // -> 500 g
      { label: 'Eggs', grams: 3, unit: 'pcs' },       // dropped
      { label: 'Salt', grams: 0, unit: 'to taste' },  // dropped
    ] });
    expect(cr.ingredients).toStrictEqual([
      { label: 'Flour', grams: 1000 },
      { label: 'Water', grams: 500 },
    ]);
  });

  test('toCalculatorRecipe maps to a hidden pro-rata Calculator recipe, grams rounded', () => {
    const cr = m.toCalculatorRecipe(FOCACCIA);
    expect(cr.id).toBe('cat-foc');
    expect(cr.name).toBe('Focaccia');
    expect(cr.logic).toBe('total');
    expect(cr.visible).toBe(false);
    expect(cr.ingredients.length).toBe(FOCACCIA.ingredients.length);
    expect(cr.ingredients[0]).toStrictEqual({ label: 'Flour uniqua blue', grams: 260 });
    expect(cr.ingredients.find(i => i.label === 'Yeast')).toStrictEqual({ label: 'Yeast', grams: 3 });
  });

  test('toCalculatorRecipe copes with a recipe that has no ingredients', () => {
    expect(m.toCalculatorRecipe({ id: 'e', name: 'Empty' }).ingredients).toStrictEqual([]);
  });

  test('nonWeighableLabels lists only what the grams-only Calculator cannot take', () => {
    expect(m.nonWeighableLabels({ ingredients: [
      { label: 'Flour', grams: 1, unit: 'kg' },
      { label: 'Eggs', grams: 3, unit: 'pcs' },
      { label: 'Vanilla', grams: 0, unit: 'to taste' },
      { label: '', grams: 1, unit: 'pcs' }, // blank label ignored
    ] })).toStrictEqual(['Eggs', 'Vanilla']);
  });

  test('nonWeighableLabels is junk-safe', () => {
    for (const odd of [null, undefined, {}, { ingredients: 'x' }, 5]) expect(m.nonWeighableLabels(odd), String(odd)).toStrictEqual([]);
  });

  test('mergeImportedRecipe appends a new recipe (action: added)', () => {
    const cfg = { recipes: [{ id: 'focaccia' }] };
    const { config, action } = m.mergeImportedRecipe(cfg, m.toCalculatorRecipe(FOCACCIA));
    expect(action).toBe('added');
    expect(config.recipes.length).toBe(2);
    expect(config.recipes[1]!.id).toBe('cat-foc');
    expect(cfg.recipes.length, 'pure: the input is not changed').toBe(1);
  });

  test('mergeImportedRecipe on a config with no recipes starts the list', () => {
    const { config, action } = m.mergeImportedRecipe({}, m.toCalculatorRecipe(FOCACCIA)) as { config: { recipes: { id: string }[] }; action: string };
    expect(action).toBe('added');
    expect(config.recipes.map(r => r.id)).toStrictEqual(['cat-foc']);
  });

  test('mergeImportedRecipe updates in place, no duplicate, preserving order/visible', () => {
    const cfg = { recipes: [
      { id: 'focaccia' },
      { id: 'cat-foc', name: 'Old', order: 2, visible: true },
    ] };
    const updated = m.toCalculatorRecipe({ ...FOCACCIA, name: 'New name' });
    const { config, action } = m.mergeImportedRecipe(cfg, updated);
    const recipes = config.recipes as Record<string, unknown>[];
    expect(action).toBe('updated');
    expect(recipes.length).toBe(2); // no duplicate
    // The current app refreshes the name; Mise 2 keeps the tab whole and changes only the link and the rows (see the block below).
    expect(recipes[1]!.name).toBe(_name.startsWith('shared') ? 'Old' : 'New name');
    expect(recipes[1]!.order).toBe(2);    // preserved
    expect(recipes[1]!.visible).toBe(true); // preserved
  });

  test('re-importing from the Catalogue keeps how the tab calculates, and refreshes the rest', () => {
    const INGS = [
      { key: 'flour', label: 'Flour', grams: 600 },
      { key: 'water', label: 'Water', grams: 380 },
      { key: 'salt', label: 'Salt', grams: 20 },
    ];
    const existing = { id: 'cat-x', name: 'Old', logic: 'traysTotal', trayWeight: 1200, order: 3, visible: false, ingredients: INGS };
    const imported = { id: 'cat-x', name: 'New', logic: 'total', ingredients: [INGS[0]] };
    const { config, action } = m.mergeImportedRecipe({ recipes: [existing] }, imported);
    const r = (config.recipes as Record<string, unknown>[])[0]!;
    expect(action).toBe('updated');
    expect(r.name).toBe(_name.startsWith('shared') ? 'Old' : 'New');
    expect((r.ingredients as unknown[]).length).toBe(1);
    expect(r.logic).toBe('traysTotal');
    expect(r.trayWeight).toBe(1200);
    expect(r.order).toBe(3);
    expect(r.visible).toBe(false);
    // A recipe without a stored weight does not get an invented one.
    const bare = (m.mergeImportedRecipe({ recipes: [{ id: 'cat-x', order: 0, visible: true }] }, imported).config.recipes as Record<string, unknown>[])[0]!;
    expect('trayWeight' in bare).toBe(false);
    // The current app stamps its fresh import's logic on a tab that had none; Mise 2 leaves the tab as it was.
    expect(bare.logic).toBe(_name.startsWith('shared') ? undefined : 'total');
  });

  test('a refused Catalogue import says «out of date», any other failure says «connection»', () => {
    expect(m.importFailureKey({ code: 'permission-denied' })).toBe('calc.notSavedOutOfDate');
    for (const e of [{ code: 'unavailable' }, new Error('x'), null, undefined]) expect(m.importFailureKey(e)).toBe('cat.importFailedCheckYour');
  });
});

// ── «Use as base recipe» (Mise 2 only, 14 Nov 2026): no original in js/ ──────────────────────────────────────────
//
// The amounts saved must be the very numbers the screen showed at that batch, row by row and unit by unit. The screen draws
// from scaleCatalogue, so every expectation below is checked against scaleCatalogue's own answer as well as against the
// numbers a baker would read.

describe('rebaseAmounts: the batch shown becomes the recipe (Mise 2 only)', () => {
  const ALL_GRAMS = { id: 'b', name: 'Brioche', ingredients: [
    { label: 'Flour', grams: 2000, unit: 'g' }, { label: 'Butter', grams: 800, unit: 'g' }, { label: 'Sugar', grams: 800, unit: 'g' },
    { label: 'Eggs', grams: 775, unit: 'g' },
  ] };
  const MIXED = { id: 'm', name: 'Mixed', ingredients: [
    { label: 'Flour', grams: 250, unit: 'g' }, { label: 'Eggs', grams: 3, unit: 'pcs' }, { label: 'Milk', grams: 0.5, unit: 'l' },
    { label: 'Cream', grams: 120, unit: 'ml' }, { label: 'Butter', grams: 0.2, unit: 'kg' }, { label: 'Sugar', grams: 2, unit: 'tbsp' },
    { label: 'Salt', grams: 3, unit: 'to taste' }, { label: 'Base', grams: 330, unit: 'g', kind: 'recipe', refId: 'r9', rid: 'x1' },
  ] };

  test('all in grams: whole grams equal to the screen, adding up exactly to the batch', () => {
    const out = ported.rebaseAmounts(ALL_GRAMS, 4500)!;
    expect(out).toStrictEqual(ported.scaleCatalogue(ALL_GRAMS, 4500));
    expect(out.every(Number.isInteger)).toBe(true);
    expect(out.reduce((a, b) => a + b, 0)).toBe(4500);
  });

  test('mixed units: each row in its own unit as shown — pieces, ml, kg and litre decimals, a sub-recipe row', () => {
    const out = ported.rebaseAmounts(MIXED, 2000)!;
    const shown = ported.scaleCatalogue(MIXED, 2000);
    // 250 g + 0.5 l + 120 ml + 0.2 kg + 330 g = 1400 g, so ×(2000 / 1400): the gram rows on their clean step (357 → 355, 471 → 470).
    expect(out).toStrictEqual([355, 4, 0.714, 171, 0.286, 3, 3, 470]);
    out.forEach((value, i) => { if (shown[i] !== null) expect(value, String(i)).toBe(shown[i]); });
    expect(ported.unitDecimals('kg')).toBe(3);
  });

  test('a «to taste» row has no number on screen, so it keeps the amount it has', () => {
    expect(ported.rebaseAmounts(MIXED, 2000)![6]).toBe(3);
    expect(ported.scaleCatalogue(MIXED, 2000)[6]).toBe(null);
  });

  test('saving the result and drawing it at base reads the same numbers again (the round trip)', () => {
    const out = ported.rebaseAmounts(MIXED, 2000)!;
    const saved = { ...MIXED, ingredients: MIXED.ingredients.map((row, i) => ({ ...row, grams: out[i]! })) };
    const before = ported.scaleCatalogue(MIXED, 2000);
    const after = ported.baseAmounts(saved);
    expect(after).toStrictEqual(before);
  });

  test('nothing to make a base of: no target, a junk target, nothing weighable — null, never NaN', () => {
    for (const target of [0, -5, NaN, Infinity, 'abc', null, undefined]) expect(ported.rebaseAmounts(ALL_GRAMS, target), String(target)).toBe(null);
    expect(ported.rebaseAmounts({ ingredients: [{ label: 'Eggs', grams: 6, unit: 'pcs' }] }, 1000)).toBe(null);
    for (const odd of [null, undefined, 5, 'x', {}, { ingredients: 'x' }]) expect(ported.rebaseAmounts(odd, 1000), String(odd)).toBe(null);
  });

  test('⚠️ rowsLostByRebase: a row with an amount that a small batch rounds to 0 (or below) is named; «to taste» and 0 rows are not', () => {
    const FOCACCIA = { ingredients: [{ label: 'Flour', grams: 1000 }, { label: 'Water', grams: 700 }, { label: 'Salt', grams: 20 }, { label: 'Yeast', grams: 2 }] };
    // 400 g of a 1720 g recipe: 0.47 g of yeast reads 0 g.
    expect(ported.rowsLostByRebase(FOCACCIA, ported.rebaseAmounts(FOCACCIA, 400))).toStrictEqual([3]);
    expect(ported.rowsLostByRebase(FOCACCIA, ported.rebaseAmounts(FOCACCIA, 30))).toStrictEqual([2, 3]);
    expect(ported.rowsLostByRebase(FOCACCIA, ported.rebaseAmounts(FOCACCIA, 4500))).toStrictEqual([]);
    // Five rows of 200 g at 3 g read 1 g each: nothing is lost (the whole-gram rounding used to put −1 g on the first row).
    const FIVE = { ingredients: [1, 2, 3, 4, 5].map(n => ({ label: `R${n}`, grams: 200 })) };
    expect(ported.rebaseAmounts(FIVE, 3)).toStrictEqual([1, 1, 1, 1, 1]);
    expect(ported.rowsLostByRebase(FIVE, ported.rebaseAmounts(FIVE, 3))).toStrictEqual([]);
    expect(ported.rowsLostByRebase(FIVE, [-1, 1, 1, 1, 1]), 'a row below 0 is lost too').toStrictEqual([0]);
    // A pieces row going to 0, a «to taste» row and a row that had no amount are not «lost».
    const MIX = { ingredients: [{ label: 'Flour', grams: 1000 }, { label: 'Egg', grams: 1, unit: 'pcs' }, { label: 'Salt', grams: 0, unit: 'to taste' }, { label: 'Water', grams: 0 }] };
    expect(ported.rowsLostByRebase(MIX, ported.rebaseAmounts(MIX, 400))).toStrictEqual([1]);
    expect(ported.rowsLostByRebase(MIX, null)).toStrictEqual([]);
  });

  test('it answers amounts only and never touches the recipe it is handed', () => {
    const copy = JSON.parse(JSON.stringify(MIXED)) as typeof MIXED;
    ported.rebaseAmounts(MIXED, 2000);
    expect(MIXED).toStrictEqual(copy);
  });
});

// ── «Calculate from this ingredient» (Mise 2 only, 14 Nov 2026): no original in js/ ─────────────────────────────────

describe('scaleFromRow: the whole recipe from one ingredient’s amount (Mise 2 only)', () => {
  // The owner's recipe: sugar 800 g → 1000 g.
  const OWNER = { id: 'o', name: 'Brioche', ingredients: [
    { label: 'Flour', grams: 2000, unit: 'g' }, { label: 'Butter', grams: 800, unit: 'g' }, { label: 'Sugar', grams: 800, unit: 'g' },
    { label: 'Eggs', grams: 775, unit: 'g' },
  ] };
  const MIXED = { id: 'm', name: 'Mixed', ingredients: [
    { label: 'Flour', grams: 250, unit: 'g' }, { label: 'Eggs', grams: 3, unit: 'pcs' }, { label: 'Milk', grams: 0.5, unit: 'l' },
    { label: 'Cream', grams: 120, unit: 'ml' }, { label: 'Salt', grams: 0, unit: 'to taste' },
    { label: 'Base', grams: 330, unit: 'g', kind: 'recipe', refId: 'r9' },
  ] };
  const sum = (list: readonly (number | null)[]) => list.reduce<number>((a, b) => a + (b ?? 0), 0);

  test('the owner’s example: sugar 800 g → 1000 g gives butter 1000 g, flour 2500 g, eggs 970 g (968.75 on its 10 g step)', () => {
    const out = ported.scaleFromRow(OWNER, 2, 1000)!;
    expect(out.amounts).toStrictEqual([2500, 1000, 1000, 970]);
    expect(out.amount).toBe(1000);
    expect(out.target).toBeCloseTo(5468.75, 9);
    // No correction of the total from a row (the owner's decision, 16 Nov 2026): the Total shown is the rows added up.
    expect(sum(out.amounts)).toBe(5470);
  });

  test('⚠️ the chosen row is EXACT even when it is the largest row, and the others sit on their clean step', () => {
    const recipe = { ingredients: [{ label: 'A', grams: 333 }, { label: 'B', grams: 333 }, { label: 'C', grams: 334 }] };
    for (const wanted of [101, 500, 777, 1001, 12345]) {
      const out = ported.scaleFromRow(recipe, 2, wanted)!;
      expect(out.amounts[2], String(wanted)).toBe(wanted);
      for (const i of [0, 1]) expect(out.amounts[i], `${wanted}: row ${i}`).toBe(roundToCleanStep(333 * wanted / 334));
    }
  });

  test('the others are proportional, each rounded in its own unit as scaleCatalogue does today', () => {
    const out = ported.scaleFromRow(MIXED, 0, 500)!; // ×2
    expect(out.amounts).toStrictEqual([500, 6, 1, 240, null, 660]);
    expect(out.target).toBe(2400);
    const byTotal = ported.scaleCatalogue(MIXED, out.target);
    out.amounts.forEach((value, i) => { if (i !== 0) expect(value, String(i)).toBe(byTotal[i]); });
  });

  test('from a pieces row, a millilitre row, a litre row and a sub-recipe row', () => {
    expect(ported.scaleFromRow(MIXED, 1, 4)!.amounts[1]).toBe(4);
    expect(ported.scaleFromRow(MIXED, 1, 4)!.target).toBeCloseTo(1200 * 4 / 3, 9);
    expect(ported.scaleFromRow(MIXED, 3, 180)!.amounts).toStrictEqual([375, 5, 0.75, 180, null, 495]);
    expect(ported.scaleFromRow(MIXED, 2, 0.75)!.amounts[2]).toBe(0.75);
    expect(ported.scaleFromRow(MIXED, 5, 495)!.amounts).toStrictEqual([375, 5, 0.75, 180, null, 495]);
  });

  test('the amount typed is rounded only to what its unit shows: 3.6 pieces read 4, 1.23456 l reads 1.235', () => {
    expect(ported.scaleFromRow(MIXED, 1, 3.6)!.amount).toBe(4);
    expect(ported.scaleFromRow(MIXED, 2, 1.23456)!.amount).toBe(1.235);
  });

  test('nothing to scale from: no row there, «to taste», 0, a junk or tiny amount, nothing weighable — null, never NaN', () => {
    for (const index of [-1, 6, 1.5, '0', null, NaN]) expect(ported.scaleFromRow(MIXED, index, 100), String(index)).toBe(null);
    expect(ported.scaleFromRow(MIXED, 4, 5), '«to taste»').toBe(null);
    expect(ported.scaleFromRow({ ingredients: [{ label: 'A', grams: 0 }, { label: 'B', grams: 5 }] }, 0, 10), 'a row with no amount').toBe(null);
    for (const amount of [0, -3, 0.4, NaN, Infinity, 'abc', null, undefined]) expect(ported.scaleFromRow(OWNER, 2, amount), String(amount)).toBe(null);
    expect(ported.scaleFromRow({ ingredients: [{ label: 'Eggs', grams: 6, unit: 'pcs' }] }, 0, 12), 'nothing weighable').toBe(null);
    for (const odd of [null, undefined, 5, 'x', {}, { ingredients: 'x' }, { ingredients: [null] }]) expect(ported.scaleFromRow(odd, 0, 10), String(odd)).toBe(null);
  });

  test('scaledAmounts: from the row when it can, otherwise by the total as the batch box does', () => {
    expect(ported.scaledAmounts(OWNER, 5468.75, { index: 2, amount: 1000 })).toStrictEqual([2500, 1000, 1000, 970]);
    expect(ported.scaledAmounts(OWNER, 4500)).toStrictEqual(ported.scaleCatalogue(OWNER, 4500));
    expect(ported.scaledAmounts(OWNER, 4500, null)).toStrictEqual(ported.scaleCatalogue(OWNER, 4500));
    expect(ported.scaledAmounts(OWNER, 4500, { index: 9, amount: 1000 }), 'the row is gone').toStrictEqual(ported.scaleCatalogue(OWNER, 4500));
  });

  test('«Use as base recipe» on top of it saves the chosen row exactly, and the others as shown', () => {
    const out = ported.scaleFromRow(OWNER, 2, 1000)!;
    expect(ported.rebaseAmounts(OWNER, out.target, { index: 2, amount: 1000 })).toStrictEqual([2500, 1000, 1000, 970]);
    const mixed = ported.scaleFromRow(MIXED, 3, 180)!;
    expect(ported.rebaseAmounts(MIXED, mixed.target, { index: 3, amount: 180 })).toStrictEqual([375, 5, 0.75, 180, 0, 495]);
  });
});

// ── Clean-step rounding (Mise 2 only, the owner's decision of 16 Nov 2026): js/ keeps whole grams ────────────────────────────
// Invented recipes and amounts only (the repository is public).

describe('clean-step rounding inside the recipe-book scaling (Mise 2 only)', () => {
  // Weighable: 1200 + 380 + 260 + 300 ml + 12 + 4 + 2 = 2158 g; the eggs and the zest are not weighed.
  const MIXED = { id: 'cs', name: 'Torta di prova', ingredients: [
    { label: 'Farina di prova', grams: 1200, unit: 'g' }, { label: 'Burro di prova', grams: 380, unit: 'g' },
    { label: 'Zucchero di prova', grams: 260, unit: 'g' }, { label: 'Latte di prova', grams: 300, unit: 'ml' },
    { label: 'Lievito di prova', grams: 12, unit: 'g' }, { label: 'Sale di prova', grams: 4, unit: 'g' },
    { label: 'Vaniglia di prova', grams: 2, unit: 'g' }, { label: 'Uova di prova', grams: 6, unit: 'pcs' },
    { label: 'Scorza di prova', grams: 0, unit: 'to taste' },
  ] };

  test('a gram row is rounded once to its clean step; ml, pieces and «to taste» as before', () => {
    // ×(3000 / 2158): 1668.2 → 1670, 528.3 → 530, 361.4 → 360, 16.7 → 17, 5.6 → 6, 2.8 → 3; 417.0 ml → 417; 8.3 eggs → 8.
    expect(ported.scaleCatalogue(MIXED, 3000)).toStrictEqual([1670, 530, 360, 417, 17, 6, 3, 8, null]);
  });

  test('kg and litre rows keep their three decimals and are never put on a step', () => {
    const recipe = { ingredients: [{ label: 'Farina di prova', grams: 1.2, unit: 'kg' }, { label: 'Acqua di prova', grams: 0.8, unit: 'l' }] };
    expect(ported.scaleCatalogue(recipe, 3000)).toStrictEqual([1.8, 1.2]);
    expect(ported.scaleCatalogue(recipe, 2777)).toStrictEqual([1.666, 1.111]);
  });

  test('not scaled, or scaled to exactly its own total: the recipe as written (baseAmounts)', () => {
    const own = ported.weighableTotalGrams(MIXED);
    expect(ported.scaleCatalogue(MIXED, own)).toStrictEqual(ported.baseAmounts(MIXED));
    expect(ported.scaleCatalogue(MIXED, own + 0.3), 'the same whole gram').toStrictEqual(ported.baseAmounts(MIXED));
    expect(ported.scaleCatalogue(MIXED, own + 100)).not.toStrictEqual(ported.baseAmounts(MIXED));
    expect(ported.baseAmounts(MIXED)).toStrictEqual([1200, 380, 260, 300, 12, 4, 2, 6, null]);
    // An odd stored amount stays odd at its own total: 337 g is not quietly turned into 335 g.
    const odd = { ingredients: [{ label: 'Farina di prova', grams: 337 }, { label: 'Acqua di prova', grams: 251 }] };
    expect(ported.scaleCatalogue(odd, 588)).toStrictEqual([337, 251]);
  });

  test('from a row: the chosen row is exactly what was typed, every other gram row on its clean step', () => {
    const out = ported.scaleFromRow(MIXED, 4, 15)!; // ×1.25
    expect(out.amounts).toStrictEqual([1500, 475, 325, 375, 15, 5, 3, 8, null]);
    // 380 × 1.25 = 475 is already on its 5 g step; a typed 13 g (×13/12) moves the others off their whole grams.
    const odd = ported.scaleFromRow(MIXED, 4, 13)!;
    expect(odd.amounts[4]).toBe(13);
    expect(odd.amounts.slice(0, 3)).toStrictEqual([1300, 410, 280]);
  });

  test('from a row typed at its own amount: the recipe as written', () => {
    expect(ported.scaleFromRow(MIXED, 0, 1200)!.amounts).toStrictEqual(ported.baseAmounts(MIXED));
  });
});

describe('one correction of the total when scaling by TOTAL weight (Mise 2 only)', () => {
  // Invented: 2990 g, ten rows — under 10 g, 10 to 249 g, and at these batches 250 to 499 g and 500 g or more.
  const PROVA = { id: 'pv', name: 'Pane di prova', ingredients: ([
    ['Farina A di prova', 1000], ['Farina B di prova', 640], ['Acqua di prova', 720], ['Burro di prova', 310], ['Zucchero di prova', 180],
    ['Tuorli di prova', 95], ['Sale di prova', 22], ['Lievito di prova', 14], ['Malto di prova', 6], ['Vaniglia di prova', 3],
  ] as const).map(([label, grams]) => ({ label, grams, unit: 'g' })) };
  const sum = (list: readonly (number | null)[]): number => list.reduce<number>((a, b) => a + (b ?? 0), 0);

  test('corrected UP: the clean steps come to 3662 g for 3664 g, one gram each on the two rows it hurts least', () => {
    // The steps: 1230, 780, 880, 380, 221, 116, 27, 17, 7, 4. Sugar 220.58 → 222 and egg yolks 116.41 → 117 stay within 1%.
    const out = ported.scaleCatalogueResult(PROVA, 3664);
    expect(out).toStrictEqual({ amounts: [1230, 780, 880, 380, 222, 117, 27, 17, 7, 4], warning: null });
    expect(sum(out.amounts)).toBe(3664);
  });

  test('corrected DOWN: 4003 g for 4000 g, two grams off the sugar and one off the yolks; the vanilla is never touched', () => {
    const out = ported.scaleCatalogueResult(PROVA, 4000);
    expect(out).toStrictEqual({ amounts: [1340, 860, 960, 415, 239, 126, 29, 19, 8, 4], warning: null });
    expect(sum(out.amounts)).toBe(4000);
  });

  test('steps 2, 3 and 4 together: 4815 g for 4800 g — two grams, a 10 g step, then 3 g on the largest row', () => {
    // The steps: 1610, 1030, 1160, 500, 290, 153, 35, 22, 10, 5. Yolks 153 → 151; flour A 1610 → 1600 (−10 g, 0.33%); the 3 g
    // left go on flour A too, which reads 1597.
    const out = ported.scaleCatalogueResult(PROVA, 4800);
    expect(out).toStrictEqual({ amounts: [1597, 1030, 1160, 500, 290, 151, 35, 22, 10, 5], warning: null });
  });

  test('every batch adds up to the typed total to the gram', () => {
    for (let target = 1000; target <= 20000; target += 13) {
      const out = ported.scaleCatalogueResult(PROVA, target);
      expect(out.warning, String(target)).toBe(null);
      expect(sum(out.amounts), String(target)).toBe(target);
      expect(ported.scaleCatalogue(PROVA, target), String(target)).toStrictEqual(out.amounts);
    }
  });

  test('protection: a batch so small a row would go to 0 g → the rows as rounded, and a warning with the gap', () => {
    const FIVE = { ingredients: [1, 2, 3, 4, 5].map(n => ({ label: `Riga ${n} di prova`, grams: 200 })) };
    expect(ported.scaleCatalogueResult(FIVE, 3)).toStrictEqual({ amounts: [1, 1, 1, 1, 1], warning: { diff: -2 } });
  });

  test('pieces and «to taste» are not weighed, so the gram rows are still corrected to the total', () => {
    const recipe = { ingredients: [...PROVA.ingredients, { label: 'Uova di prova', grams: 4, unit: 'pcs' }, { label: 'Scorza di prova', grams: 0, unit: 'to taste' }] };
    const out = ported.scaleCatalogueResult(recipe, 3664);
    expect(out.amounts).toStrictEqual([1230, 780, 880, 380, 222, 117, 27, 17, 7, 4, 5, null]);
    expect(out.warning).toBe(null);
  });

  test('mixed units (a ml row): each row in its own unit, NO correction; here the rows happen to add up, so no warning', () => {
    const recipe = { ingredients: PROVA.ingredients.map((row, i) => (i === 2 ? { ...row, unit: 'ml' } : row)) };
    const out = ported.scaleCatalogueResult(recipe, 3664);
    // The clean steps and 882 ml as rounded, no gram moved: 3664 g, the batch exactly.
    expect(out).toStrictEqual({ amounts: [1230, 780, 882, 380, 221, 116, 27, 17, 7, 4], warning: null });
    expect(ported.shownTotalGrams(recipe, out.amounts)).toBe(3664);
    // At 4000 g the same rows read 1340, 860, 963 ml, 415, 241, 127, 29, 19, 8, 4: 4006 g, 6 g over.
    expect(ported.scaleCatalogueResult(recipe, 4000).warning).toStrictEqual({ diff: -6 });
  });

  // Invented: ten gram rows of 2523 g and 0.05 kg of yeast, 25280 g. At 5056 g (×0.2) every gram row is 504.6 g, which reads 510.
  const KG = { ingredients: [
    ...Array.from({ length: 10 }, (_, i) => ({ label: `Farina ${i + 1} di prova`, grams: 2523, unit: 'g' })),
    { label: 'Lievito di prova', grams: 0.05, unit: 'kg' },
  ] };

  test('mixed units (a kg row): 5056 g asked, the rows come to 5110 g — no correction, the warning says 54 g over', () => {
    const out = ported.scaleCatalogueResult(KG, 5056);
    expect(out.amounts).toStrictEqual([...Array.from({ length: 10 }, () => 510), 0.01]);
    expect(ported.shownTotalGrams(KG, out.amounts)).toBe(5110);
    expect(out.warning).toStrictEqual({ diff: -54 });
  });

  test('mixed units: no warning when the rows come to the batch, none from a row, none unscaled', () => {
    // ×0.25: 630.75 g → 631 → 630 each, and 12.5 g of yeast: 6300 + 12.5 = 6312.5 g → the Total 6313 g for 6320 asked.
    expect(ported.scaleCatalogueResult(KG, 6320).warning).toStrictEqual({ diff: 7 });
    // The recipe's own total reads as written: no batch, no warning.
    expect(ported.scaleCatalogueResult(KG, 25280)).toStrictEqual({ amounts: ported.baseAmounts(KG), warning: null });
    // A batch whose rows land on the batch exactly: no warning.
    const EXACT = { ingredients: [{ label: 'Farina di prova', grams: 1000, unit: 'g' }, { label: 'Latte di prova', grams: 1, unit: 'l' }] };
    expect(ported.scaleCatalogueResult(EXACT, 4000)).toStrictEqual({ amounts: [2000, 2], warning: null });
    const fromRow = ported.scaleFromRow(KG, 0, 510)!;
    expect(ported.scaledResult(KG, fromRow.target, { index: 0, amount: 510 }).warning).toBe(null);
  });

  test('typing the Total the screen shows is the recipe as written: no batch, no warning (half grams with a kg row)', () => {
    const HALF = { ingredients: [
      { label: 'Zucchero di prova', grams: 10.5, unit: 'g' }, { label: 'Sale di prova', grams: 10.5, unit: 'g' },
      { label: 'Farina di prova', grams: 1, unit: 'kg' },
    ] };
    // The rows as written read 11 g, 11 g and 1 kg: the screen and the editor show 1022; the typed amounts add up to 1021.
    expect(ported.shownTotalGrams(HALF, ported.baseAmounts(HALF))).toBe(1022);
    for (const target of [1022, 1021]) {
      expect(ported.scaleCatalogueResult(HALF, target), String(target)).toStrictEqual({ amounts: ported.baseAmounts(HALF), warning: null });
    }
  });

  test('shownTotalGrams: each row through the unit table, pieces and «to taste» left out, whole grams', () => {
    const recipe = { ingredients: [
      { label: 'Farina di prova', unit: 'g' }, { label: 'Latte di prova', unit: 'l' }, { label: 'Uova di prova', unit: 'pcs' },
      { label: 'Scorza di prova', unit: 'to taste' }, { label: 'Panna di prova', unit: 'ml' },
    ] };
    expect(ported.shownTotalGrams(recipe, [10.5, 0.714, 3, null, 0.4])).toBe(725);
    expect(ported.shownTotalGrams({ ingredients: [] }, [])).toBe(0);
  });

  test('from a row: never corrected, never a warning', () => {
    const fromRow = ported.scaleFromRow(PROVA, 4, 241)!;
    expect(ported.scaledResult(PROVA, fromRow.target, { index: 4, amount: 241 })).toStrictEqual({ amounts: fromRow.amounts, warning: null });
    expect(ported.scaledResult(PROVA, 4000)).toStrictEqual(ported.scaleCatalogueResult(PROVA, 4000));
  });

  test('«Use as base recipe» saves the corrected rows, and the guided run shows them too', () => {
    expect(ported.rebaseAmounts(PROVA, 4000)).toStrictEqual([1340, 860, 960, 415, 239, 126, 29, 19, 8, 4]);
  });
});

// ── The LINKED import (owner's decision, 18 Oct 2026): the port only, the current app still copies ──────────────────
//
// The tests above that run against both files stay true for both. These are what Mise 2 adds: the Calculator tab an
// import makes is linked to the catalogue recipe (`catalogueId`), the tab already standing for the recipe is found by its
// id OR its link, and the leavening a person chose survives only on a tab already linked to this recipe.

describe('the Calculator import links the tab (Mise 2 only)', () => {
  const REC = { id: 'foc', name: 'Focaccia', ingredients: [{ label: 'Flour', grams: 1, unit: 'kg' }, { label: 'Salt', grams: 20 }] };
  const recipesOf = (config: unknown) => (config as { recipes: Record<string, unknown>[] }).recipes;
  const merge = (recipes: Record<string, unknown>[], rec = REC) => ported.mergeImportedRecipe({ recipes }, ported.toCalculatorRecipe(rec));

  test('toCalculatorRecipe carries the link and still writes the weighable rows as the leftover copy', () => {
    const cr = ported.toCalculatorRecipe(REC);
    expect(cr.catalogueId).toBe('foc');
    expect(cr.id).toBe('cat-foc');
    expect(cr.ingredients).toStrictEqual([{ label: 'Flour', grams: 1000 }, { label: 'Salt', grams: 20 }]);
  });

  test('a new tab is appended, linked', () => {
    const { config, action } = merge([{ id: 'x' }]);
    expect(action).toBe('added');
    expect(recipesOf(config)[1]).toMatchObject({ id: 'cat-foc', catalogueId: 'foc', visible: false, logic: 'total' });
  });

  test('⚠️ an old unlinked copy becomes linked and LOSES NOTHING: only the link and the leftover rows change', () => {
    const old = {
      id: 'cat-foc', name: 'My name', order: 2, visible: true, logic: 'traysTotal', trayWeight: 1200, leaveningKey: 'yeast',
      leaveningDefaultPct: 0.7, baselinePct: 0.5, showLeavening: true, ingredients: [{ label: 'Old', grams: 3 }],
    };
    const { config, action } = merge([{ id: 'a' }, old]);
    expect(action).toBe('updated');
    expect(recipesOf(config)).toHaveLength(2);
    expect(recipesOf(config)[1]).toStrictEqual({
      ...old, catalogueId: 'foc', ingredients: [{ label: 'Flour', grams: 1000 }, { label: 'Salt', grams: 20 }],
    });
  });

  test('⚠️ the copy\'s yeast knob survives the link: its leavening row is found again in the recipe and becomes leaveningRid', () => {
    const rec = { id: 'foc', name: 'Focaccia', ingredients: [
      { label: 'Flour', grams: 1, unit: 'kg', rid: 'r-flour' }, { label: ' yeast ', grams: 7, rid: 'r-yeast' }, { label: 'Salt', grams: 20 },
    ] };
    const old = { id: 'cat-foc', name: 'Focaccia', leaveningKey: 'yeast', leaveningDefaultPct: 0.7, baselinePct: 0.5, showLeavening: true,
      ingredients: [{ key: 'flour', label: 'Flour', grams: 1000 }, { key: 'yeast', label: 'Yeast', grams: 7 }] };
    const linked = recipesOf(ported.mergeImportedRecipe({ recipes: [old] }, ported.toCalculatorRecipe(rec), rec.ingredients).config)[0]!;
    expect(linked).toMatchObject({ catalogueId: 'foc', leaveningRid: 'r-yeast', leaveningDefaultPct: 0.7, baselinePct: 0.5, showLeavening: true });
    // And the Calculator, reading the linked tab, really has the knob on that row.
    expect(resolveRecipe(linked, { foc: rec }).leaveningKey).toBe('r-yeast');
    // A row with no rid is keyed by its label, the same key resolveRecipe builds.
    const noRid = { ...rec, ingredients: [{ label: 'Flour', grams: 1000 }, { label: 'Yeast', grams: 7 }] };
    const byLabel = recipesOf(ported.mergeImportedRecipe({ recipes: [old] }, ported.toCalculatorRecipe(noRid), noRid.ingredients).config)[0]!;
    expect(byLabel.leaveningRid).toBe('Yeast');
    expect(resolveRecipe(byLabel, { foc: noRid }).leaveningKey).toBe('Yeast');
  });

  test('no leavening row left in the recipe, no rows given, or a rid already chosen: leaveningRid is not invented or replaced', () => {
    const old = { id: 'cat-foc', leaveningKey: 'yeast', ingredients: [{ key: 'yeast', label: 'Yeast', grams: 7 }] };
    expect(recipesOf(ported.mergeImportedRecipe({ recipes: [old] }, ported.toCalculatorRecipe(REC), REC.ingredients).config)[0]).not.toHaveProperty('leaveningRid');
    expect(recipesOf(merge([old]).config)[0]).not.toHaveProperty('leaveningRid');
    const chosen = { ...old, leaveningRid: 'mine' };
    const rows = [{ label: 'Yeast', grams: 7, rid: 'r-yeast' }];
    expect(recipesOf(ported.mergeImportedRecipe({ recipes: [chosen] }, ported.toCalculatorRecipe({ ...REC, ingredients: rows }), rows).config)[0]!.leaveningRid).toBe('mine');
  });

  test('a tab the owner linked by hand under its own id is "already" linked: nothing changes, nothing to write', () => {
    const byHand = { id: 'my-tab', name: 'Mine', order: 1, visible: true, catalogueId: 'foc', leaveningRid: 'r9', leaveningDefaultPct: 1, ingredients: [] };
    const cfg = { recipes: [byHand] };
    const { config, action } = ported.mergeImportedRecipe(cfg, ported.toCalculatorRecipe(REC));
    expect(action).toBe('already');
    expect(config).toBe(cfg);
  });

  test('⚠️ a tab linked to ANOTHER recipe is never hijacked, even under the id cat-<id>: the new tab takes the next free id', () => {
    const other = { id: 'cat-foc', name: 'Other', catalogueId: 'elsewhere', leaveningRid: 'r1', order: 0, visible: true };
    const first = merge([other]);
    expect(first.action).toBe('added');
    expect(recipesOf(first.config)[0]).toStrictEqual(other);
    expect(recipesOf(first.config)[1]).toMatchObject({ id: 'cat-foc-2', catalogueId: 'foc' });
    const second = merge([other, { id: 'cat-foc-2', catalogueId: 'again' }]);
    expect(recipesOf(second.config).map(r => r.id)).toStrictEqual(['cat-foc', 'cat-foc-2', 'cat-foc-3']);
  });

  test('the linked tab wins over an unlinked cat-<id> copy that is also there', () => {
    const copy = { id: 'cat-foc', name: 'Copy' };
    const linked = { id: 'mine', catalogueId: 'foc' };
    expect(merge([copy, linked]).action).toBe('already');
    expect(ported.findCalculatorImport({ recipes: [copy, linked] }, 'foc')).toBe(linked);
  });

  test('findCalculatorImport: a hand-linked tab, or an unlinked cat-<id> copy, never a cat-<id> tab linked elsewhere', () => {
    const cfg = { recipes: [{ id: 'a' }, { id: 'mine', catalogueId: 'foc' }, { id: 'cat-foc' }] };
    expect(ported.findCalculatorImport(cfg, 'foc')).toBe(cfg.recipes[1]);
    expect(ported.findCalculatorImport({ recipes: [{ id: 'cat-foc' }] }, 'foc')).toStrictEqual({ id: 'cat-foc' });
    expect(ported.findCalculatorImport({ recipes: [{ id: 'cat-foc', catalogueId: 'other' }] }, 'foc')).toBe(null);
    expect(ported.findCalculatorImport({ recipes: [{ id: 'x', catalogueId: '' }] }, '')).toBe(null);
  });

  test('calculatorImportKind: linked if ANY tab is linked to it, else copy if an unlinked cat-<id> exists, else null', () => {
    expect(ported.calculatorImportKind({ recipes: [{ id: 'mine', catalogueId: 'foc' }] }, 'foc')).toBe('linked');
    expect(ported.calculatorImportKind({ recipes: [{ id: 'cat-foc', catalogueId: 'foc' }] }, 'foc')).toBe('linked');
    expect(ported.calculatorImportKind({ recipes: [{ id: 'cat-foc' }, { id: 'z', catalogueId: 'foc' }] }, 'foc')).toBe('linked');
    expect(ported.calculatorImportKind({ recipes: [{ id: 'cat-foc' }] }, 'foc')).toBe('copy');
    expect(ported.calculatorImportKind({ recipes: [{ id: 'cat-foc', catalogueId: 'other' }] }, 'foc')).toBe(null);
    expect(ported.calculatorImportKind({ recipes: [{ id: 'cat-x' }] }, 'foc')).toBe(null);
    expect(ported.calculatorImportKind(null, 'foc')).toBe(null);
  });

  test('⚠️ calculatorRefusal is the Calculator’s own answer: kilos and litres are fine, pieces are not by weight, 0 g or 0 ml has no amount', () => {
    const rows = (...ingredients: unknown[]) => ({ ingredients });
    expect(ported.calculatorRefusal(rows({ label: 'Flour', grams: 1, unit: 'kg' }, { label: 'Salt', grams: 20, unit: 'g' }))).toBe(null);
    expect(ported.calculatorRefusal(rows({ label: 'A', grams: 5 }, { label: 'Eggs', grams: 3, unit: 'pcs' }))).toStrictEqual({ kind: 'notByWeight', row: 'Eggs' });
    // Since 8 Nov 2026 the Calculator weighs volumes at 1 ml = 1 g (the current app's e7f3dac0).
    expect(ported.calculatorRefusal(rows({ label: ' Milk ', grams: 100, unit: 'ml' })), 'millilitres are weighed').toBe(null);
    expect(ported.calculatorRefusal(rows({ label: 'Water', grams: 0.65, unit: 'l' }, { label: 'Malt', grams: 2, unit: 'dl' }))).toBe(null);
    for (const unit of ['ml', 'l', 'dl', 'cl', 'mg', 'GR', ' Kg ']) {
      expect(ported.calculatorRefusal(rows({ label: 'A', grams: 5 }, { label: 'Latte', grams: 0, unit })), unit)
        .toStrictEqual({ kind: 'noAmount', row: 'Latte' });
    }
    expect(ported.calculatorRefusal(rows({ label: 'Pinch', grams: 1, unit: 'pinch' }))).toStrictEqual({ kind: 'notByWeight', row: 'Pinch' });
    expect(ported.calculatorRefusal(rows({ label: 'Salt', grams: 0, unit: 'to taste' }))).toStrictEqual({ kind: 'notByWeight', row: 'Salt' });
    expect(ported.calculatorRefusal(rows({ label: 'A', grams: 5 }, { label: 'Salt', grams: 0, unit: 'g' }))).toStrictEqual({ kind: 'noAmount', row: 'Salt' });
    expect(ported.calculatorRefusal(rows({ label: 'Zero', grams: 0, unit: 'kg' }))).toStrictEqual({ kind: 'noAmount', row: 'Zero' });
    expect(ported.calculatorRefusal(rows({ label: '', grams: 1, unit: 'pcs' }))).toStrictEqual({ kind: 'empty' });
    for (const odd of [null, undefined, {}, { ingredients: 'x' }, 5]) expect(ported.calculatorRefusal(odd), String(odd)).toStrictEqual({ kind: 'empty' });
  });
});

// ── nameTaken: the port against js/catalogue/ingredient-suggest.js ───────────

describe.each([
  ['shared/ (TypeScript)', ported.nameTaken],
  ['js/ (current app: ingredient-suggest.js)', legacyNameTaken as typeof ported.nameTaken],
] as const)('nameTaken — %s', (_name, nameTaken) => {
  test('an ingredient of exactly that name already on file is not offered again', () => {
    const map = { a: { name: 'Burro' }, b: { name: 'Strong flour' } };
    expect(nameTaken(map, ' burro '), 'case and the spaces at the ends do not make a new ingredient').toBe(true);
    expect(nameTaken(Object.values(map), 'STRONG FLOUR'), 'a list works as well as the map').toBe(true);
    expect(nameTaken(map, 'Burro salato')).toBe(false);
    expect(nameTaken(null, 'Burro')).toBe(false);
    expect(nameTaken({ x: null, y: {} }, 'Burro')).toBe(false);
  });

  test('⚠️ ONLY WHAT A ROW CAN BE LINKED TO: a switched-off ingredient or a box does not count', () => {
    expect(nameTaken({ a: { name: 'Burro', active: false } }, 'Burro')).toBe(false);
    expect(nameTaken({ a: { name: 'Burro', kind: 'packaging' } }, 'Burro')).toBe(false);
    expect(nameTaken({ a: { name: 'Burro', kind: 'ingredient', active: true } }, 'Burro')).toBe(true);
    expect(nameTaken({ a: { name: 'Burro', active: 0 } }, 'Burro'), 'only an explicit false switches it off').toBe(true);
  });

  test('a short name counts too, and so does the invoice name', () => {
    const flour = { f: { id: 'f', name: 'Caputo Rosso 00', shortName: 'Farina', active: true } };
    expect(nameTaken(flour, 'farina')).toBe(true);
    expect(nameTaken(flour, 'Caputo Rosso 00')).toBe(true);
    expect(nameTaken(flour, 'Burro')).toBe(false);
    expect(nameTaken({ a: { name: 'Burro', shortName: ' Bur ' } }, 'bur'), 'the short name is trimmed').toBe(true);
  });

  test('exactly that name — not a part of it — and any junk is simply «not taken»', () => {
    expect(nameTaken({ a: { name: 'Burro salato' } }, 'burro')).toBe(false);
    expect(nameTaken({ a: { name: 'Burro' } }, undefined), 'QUIRK COPIED: a blank name matches the missing short name, so the callers guard against a blank').toBe(true);
    expect(nameTaken({ a: { name: 'Burro', shortName: 'Bur' } }, undefined), 'with both names filled, a blank matches nothing').toBe(false);
    expect(nameTaken({ a: { id: 'a' } }, '  '), 'a nameless ingredient equals a blank name (copied quirk)').toBe(true);
    expect(nameTaken(undefined, 'x')).toBe(false);
    expect(nameTaken('abc', 'a')).toBe(false);
    expect(nameTaken(5, 'x')).toBe(false);
    expect(nameTaken({ a: { name: 5 } }, '5'), 'a number name is read as text').toBe(true);
  });
});

// ── `inactiveLast` (Mise 2 only, 3e-5b): switched-off ingredients are offered LAST, not left out ──────────
// No original to compare with: the default behaviour is pinned by the both-files tests above.

describe('inactiveLast (Mise 2 only)', () => {
  const ingredients = {
    A1: { id: 'A1', name: 'Burro attivo', supplierId: 'S1' },
    Z9: { id: 'Z9', name: 'Burro zeta', active: false },
    O1: { id: 'O1', name: 'Burro antico', shortName: 'Antico', active: false, supplierId: 'S2' },
    FL: { id: 'FL', name: 'Farina spenta', active: false },
    BOX: { id: 'BOX', name: 'Burro scatola', kind: 'packaging', active: false },
  };
  const recipes = [{ id: 'R1', name: 'Crema al burro' }];
  const ids = (list: readonly { id: unknown }[] | undefined): unknown[] => (list ?? []).map(o => o.id);

  test('by default the switched-off ones are left out and there is no `inactive` key', () => {
    const out = ported.linkOptions({ ingredients, recipes, suppliers: SUPPLIERS, query: '' });
    expect(ids(out.ingredients)).toStrictEqual(['A1']);
    expect('inactive' in out).toBe(false);
    expect('inactive' in ported.linkOptions({ ingredients, inactiveLast: false })).toBe(false);
  });

  test('with the option they come in `inactive`: food only, sorted like the others, filtered by the query', () => {
    const all = ported.linkOptions({ ingredients, recipes, suppliers: SUPPLIERS, query: '', inactiveLast: true });
    expect(ids(all.ingredients)).toStrictEqual(['A1']);
    expect(ids(all.inactive), 'sorted by display name: Antico, Burro zeta, Farina spenta; the box never').toStrictEqual(['O1', 'Z9', 'FL']);
    expect(all.inactive?.[0]).toMatchObject({ name: 'Burro antico', displayName: 'Antico', supplierName: 'Latteria' });
    expect(ids(ported.linkOptions({ ingredients, query: 'farina', inactiveLast: true }).inactive)).toStrictEqual(['FL']);
    expect(ids(ported.linkOptions({ ingredients, suppliers: SUPPLIERS, query: 'latteria', inactiveLast: true }).inactive)).toStrictEqual(['O1']);
  });

  test('suggestLinks: active · recipes · inactive, `inactive: true` only on the last ones, limit and total count all', () => {
    const out = ported.suggestLinks({ ingredients, recipes, query: 'burro', inactiveLast: true });
    expect(out.items.map(i => i.refId)).toStrictEqual(['A1', 'R1', 'O1', 'Z9']);
    expect(out.items.map(i => i.inactive)).toStrictEqual([undefined, undefined, true, true]);
    expect(out.items.map(i => 'inactive' in i)).toStrictEqual([false, false, true, true]);
    expect(out.total).toBe(4);
    const limited = ported.suggestLinks({ ingredients, recipes, query: 'burro', inactiveLast: true, limit: 3 });
    expect(limited.items.map(i => i.refId)).toStrictEqual(['A1', 'R1', 'O1']);
    expect(limited.total).toBe(4);
  });

  test('suggestLinks without the option is unchanged: no inactive, no key', () => {
    const out = ported.suggestLinks({ ingredients, recipes, query: 'burro' });
    expect(out.items.map(i => i.refId)).toStrictEqual(['A1', 'R1']);
    expect(out.items.some(i => 'inactive' in i)).toBe(false);
    expect(out.total).toBe(2);
  });

  test('nameTaken counts a switched-off food ingredient only with the option, and never a box', () => {
    expect(ported.nameTaken(ingredients, 'Burro zeta')).toBe(false);
    expect(ported.nameTaken(ingredients, 'Burro zeta', { inactiveLast: false })).toBe(false);
    expect(ported.nameTaken(ingredients, 'Burro zeta', { inactiveLast: true })).toBe(true);
    expect(ported.nameTaken(ingredients, 'antico', { inactiveLast: true }), 'the short name too').toBe(true);
    expect(ported.nameTaken(ingredients, 'Burro scatola', { inactiveLast: true })).toBe(false);
    expect(ported.nameTaken(ingredients, 'Burro attivo', { inactiveLast: true })).toBe(true);
  });
});

// ── What a person reads for a unit ───────────────────────────────────────────
// ADAPTED from tests/recipe-unit-text.test.mjs: the original `unitText(unit)` against the port's `unitTextKey`
// (key, then the dictionary — or the unit itself for a metric symbol), in each language.

describe('unitText (the original) against unitTextKey (the port)', () => {
  const portedText = (unit: unknown): unknown => {
    const key = ported.unitTextKey(unit);
    return key ? t(key) : unit;
  };
  const legacyText = (unit: unknown): unknown => (legacyJs as unknown as { unitText: (u: unknown) => unknown }).unitText(unit);

  function inLanguage<R>(lang: string, fn: () => R): R {
    setLanguage(lang);
    try { return fn(); } finally { setLanguage(DEFAULT_LANGUAGE); }
  }

  describe.each([['shared/ (TypeScript)', portedText], ['js/ (current app)', legacyText]] as const)('%s', (_name, unitText) => {
    test('an Italian venue reads its units in Italian', () => {
      inLanguage('it', () => {
        expect(unitText('to taste')).toBe('q.b.');
        expect(unitText('pinch')).toBe('pizz.');
        expect(unitText('pcs')).toBe('pz');
      });
    });

    // ⚠️⚠️ THE EDITOR'S UNIT BOX LEAVES 41.2px FOR THE WORD. Measured widths of what ships, so a longer word is
    // a decision: q.b. 24.07 · pz 15.86 · pizz. 30.79 · tbsp 30.30 · tsp 21.85
    test('⚠️ every Italian unit label is one that was measured to fit the editor', () => {
      const MEASURED = new Map<unknown, number>([['q.b.', 24.07], ['pz', 15.86], ['pizz.', 30.79], ['tbsp', 30.30], ['tsp', 21.85]]);
      inLanguage('it', () => {
        for (const unit of ported.CATALOGUE_UNITS.filter(u => /[a-z]{2}/.test(u) && !/^(mg|ml|cl|dl|kg)$/.test(u))) {
          const label = unitText(unit);
          expect(MEASURED.has(label), `«${String(label)}» (${unit}) was never measured against the 41.2px box`).toBe(true);
          expect(MEASURED.get(label) as number).toBeLessThanOrEqual(41.2);
        }
        expect(unitText('tsp')).not.toBe(unitText('tbsp'));
      });
    });

    test('an English venue reads exactly what it always read', () => {
      inLanguage('en', () => {
        for (const unit of ported.CATALOGUE_UNITS) expect(unitText(unit)).toBe(unit);
      });
    });

    test('the metric symbols are the same in every language', () => {
      inLanguage('it', () => {
        for (const unit of ['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l']) expect(unitText(unit)).toBe(unit);
      });
    });

    test('an unknown word comes back as it is', () => {
      for (const odd of ['nope', '', 5, null, undefined]) expect(unitText(odd)).toBe(odd);
    });
  });

  test('⚠️ the stored units stay identifiers, protected as data words', () => {
    for (const unit of ['pcs', 'tsp', 'tbsp', 'pinch', 'to taste']) {
      expect((DATA_WORDS as readonly string[]).includes(unit), `${unit} must be a DATA_WORD`).toBe(true);
    }
  });

  test('every key unitTextKey answers exists in both dictionaries', () => {
    const dicts = _dictionaries() as Record<string, Record<string, unknown>>;
    for (const unit of ported.CATALOGUE_UNITS) {
      const key = ported.unitTextKey(unit);
      if (key) for (const lang of Object.keys(dicts)) expect(dicts[lang]?.[key], `${key} in ${lang}`).toBeTruthy();
    }
    expect(ported.unitTextKey('g')).toBe(null);
    expect(ported.unitTextKey('toString'), 'a name on the prototype is not a unit').toBe(null);
  });
});

// ── A quirk copied, not tidied ───────────────────────────────────────────────

describe('QUIRK COPIED: ingredientGrams of nothing', () => {
  test.each([['shared/ (TypeScript)', ported], ['js/ (current app)', legacy]] as const)(
    '%s throws a TypeError for a null or undefined row (unitOf answers «g», then `.grams` is read off nothing)',
    (_name, m) => {
      expect(() => m.ingredientGrams(null)).toThrow(TypeError);
      expect(() => m.ingredientGrams(undefined)).toThrow(TypeError);
      expect(() => m.weighableTotalGrams({ ingredients: [null] })).toThrow(TypeError);
    });
});

// ── kg and litres keep their decimals (14 Oct 2026, the current app's PR #361) ──

describe('kg and litre decimals', () => {
  // Made up: 0.4 kg flour + 1.25 l milk + 2 eggs + salt to taste = 1650 g weighable.
  const MIXED = { ingredients: [
    { label: 'Farina di prova', grams: 0.4, unit: 'kg' },
    { label: 'Latte di prova', grams: 1.25, unit: 'l' },
    { label: 'Uova di prova', grams: 2, unit: 'pcs' },
    { label: 'Sale di prova', grams: 0, unit: 'to taste' },
  ] };

  test('only kg, l, dl and cl have decimals, down to one gram or millilitre', () => {
    expect(['kg', 'l', 'dl', 'cl', 'g', 'mg', 'ml', 'pcs', 'tsp', 'to taste'].map(ported.unitDecimals))
      .toStrictEqual([3, 3, 2, 1, 0, 0, 0, 0, 0, 0]);
    expect(ported.roundInUnit(1.8375, 'kg')).toBe(1.838);
    expect(ported.roundInUnit(2.345, 'dl')).toBe(2.35);
    expect(ported.roundInUnit(2.4, 'g')).toBe(2);
    expect(ported.roundInUnit('junk', 'kg'), 'never NaN').toBe(0);
  });

  test('⚠️ the base recipe keeps 0.4 kg and 1.25 l (they read «0 kg» and «1 l»)', () => {
    expect(ported.baseAmounts(MIXED)).toStrictEqual([0.4, 1.25, 2, null]);
  });

  test('⚠️ scaled, kg and l keep their decimals (3000 g: 0.727 kg, 2.273 l)', () => {
    expect(ported.scaleCatalogue(MIXED, 3000)).toStrictEqual([0.727, 2.273, 4, null]);
  });

  test('the same numbers as the current app', () => {
    for (const target of [0, 1000, 3000, 7777]) {
      expect(ported.scaleCatalogue(MIXED, target), String(target)).toStrictEqual(legacy.scaleCatalogue(MIXED, target));
    }
    expect(ported.baseAmounts(MIXED)).toStrictEqual(legacy.baseAmounts(MIXED));
  });
});

// ── What pairing would have checked ──────────────────────────────────────────

describe('the port against the original', () => {
  // The rest of the original: `unitText`, which the port replaces by `unitTextKey`, and `formatAmount`, which needs the interface
  // language and so lives in the app (app/src/recipes/recipeAmounts.ts `amountNumber`), and `exportModelOf`, which
  // reads both of those (the unit word and the screen's number): the app builds the export model from its own
  // typed i18n, in the export slice.
  const LEFT_OUT = [
    'unitText', 'formatAmount', 'exportModelOf',
  ];
  // `supplierLabel` is js/supplier-label.js's, copied into the model and exported (step 3d-6 A2) for the link line.
  // `nameTaken` is not an export of catalogue-model.js: its original is in ingredient-suggest.js (tested above).
  // `calculatorImportKind` is new in Mise 2 with the linked import (18 Oct 2026).
  // `rebaseAmounts` and `rowsLostByRebase` are new in Mise 2 with «Use as base recipe», `scaleFromRow` and `scaledAmounts` with
  // «Calculate from this ingredient» (14 Nov 2026).
  // `scaleCatalogueResult` and `scaledResult` are new with the clean-step rounding (16 Nov 2026): the batch and its total's warning;
  // `shownTotalGrams` with the mixed-unit warning (16 Nov 2026): the one Total of the recipe book.
  const ADDED = ['unitTextKey', 'nameTaken', 'supplierLabel', 'calculatorImportKind', 'calculatorRefusal', 'rebaseAmounts',
    'rowsLostByRebase', 'scaleFromRow', 'scaledAmounts', 'scaleCatalogueResult', 'scaledResult', 'shownTotalGrams'];
  // One more parameter each: batchWarning's translator; mergeImportedRecipe's catalogue rows, so a linked copy keeps its
  // yeast knob (Mise 2 only, 18 Oct 2026).
  const ARITY_DIFFERS = ['batchWarning', 'mergeImportedRecipe'];
  const original = legacyJs as unknown as Record<string, unknown>;
  const port = ported as unknown as Record<string, unknown>;
  const shared = Object.keys(original).filter(name => !LEFT_OUT.includes(name)).sort();

  test('the original still exports everything this port leaves out', () => {
    // If it did not, the exclusion above would be hiding a rename instead of a decision.
    for (const name of LEFT_OUT) expect(original[name] !== undefined, name).toBe(true);
  });

  test('exports exactly the same names, except those', () => {
    expect(Object.keys(port).sort()).toStrictEqual([...shared, ...ADDED].sort());
  });

  test('every non-function export is strictly equal and frozen the same way', () => {
    for (const name of shared) {
      if (typeof original[name] === 'function') continue;
      expect(port[name], name).toStrictEqual(original[name]);
      expect(Object.isFrozen(port[name]), `${name}: frozen`).toBe(Object.isFrozen(original[name]));
    }
  });

  test('every function has the same name and the same number of required parameters', () => {
    for (const name of shared) {
      const mine = port[name];
      const theirs = original[name];
      if (typeof mine !== 'function' || typeof theirs !== 'function') continue;
      expect(mine.name, name).toBe(theirs.name);
      const expected = ARITY_DIFFERS.includes(name) ? theirs.length + 1 : theirs.length;
      expect(mine.length, `${name}: arity`).toBe(expected);
    }
  });
});

// ⚠️ MISE 2 ONLY (two names, review of Dec 2026): after the names collapse the old wording lives in `invoiceName`, so it stays searchable.
describe('catalogue-model: the invoice name is still found (Mise 2 only)', () => {
  const ingredients = { f: { id: 'f', name: 'Farina', invoiceName: 'CAPUTO ROSSO SACCO KG 25', weight: '25kg' } };

  test('the recipe link chooser and the suggestions find it', () => {
    expect(ported.linkOptions({ ingredients, query: 'caputo' }).ingredients.map(o => o.id)).toStrictEqual(['f']);
    expect(ported.suggestLinks({ ingredients, recipes: [], query: 'caputo rosso' }).items.map(o => o.refId)).toContain('f');
  });

  test('a typed name equal to the invoice name counts as taken, a blank one does not', () => {
    expect(ported.nameTaken(ingredients, 'caputo rosso sacco kg 25')).toBe(true);
    expect(ported.nameTaken({ f: { id: 'f', name: 'Farina', shortName: 'F' } }, '')).toBe(false);
  });
});
