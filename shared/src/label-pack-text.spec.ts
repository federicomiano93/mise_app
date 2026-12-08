// The ingredients line composed from the pack texts (the owner's «opzione A», 30 Nov 2026). Made-up products only.
import { describe, expect, test } from 'vitest';
import { composeIngredientLine, packPieceOf, untickedFromPack } from './label-pack-text';
import { buildLabel } from './recipe-label-model';
import type { LabelIngredient } from './recipe-label-model';

const piece = (text: unknown): string | null => {
  const result = packPieceOf(text);
  return result.ok ? result.text : null;
};
const reason = (text: unknown): string | null => {
  const result = packPieceOf(text);
  return result.ok ? null : result.reason;
};

describe('packPieceOf', () => {
  test('one component is printed as typed, with its allergen words in capitals', () => {
    expect(piece('burro')).toBe('BURRO');
    expect(piece('acqua')).toBe('acqua');
    expect(piece('uvetta sultanina (uva sultanina, olio di girasole)')).toBe('uvetta sultanina (uva sultanina, olio di girasole)');
  });

  test('«Nome (…)» keeps the commas inside its parentheses', () => {
    expect(piece('Preparato per colomba (farina di grano tenero, zucchero, sale). Può contenere tracce di SOIA.'))
      .toBe('preparato per colomba (farina di GRANO tenero, zucchero, sale)');
  });

  test('every kind of trace sentence is dropped', () => {
    for (const trace of ['Può contenere tracce di soia.', 'Puo\' contenere soia.', 'Puo contenere soia.', 'Contiene tracce di soia.', 'Tracce di soia.',
      'Prodotto in uno stabilimento che usa soia.', 'May contain soy.', 'può contenere SOIA.']) {
      expect(piece(`Mix Gamma (zucchero, sale). ${trace}`)).toBe('mix Gamma (zucchero, sale)');
    }
  });

  test('a trace sentence in the middle goes and the rest stays, joined by a single space', () => {
    expect(piece('Canditi Delta (arancia, sciroppo).   Può contenere soia.  Conservare al fresco.')).toBe('canditi Delta (arancia, sciroppo). Conservare al fresco');
  });

  test('a full stop inside a parenthesis or a decimal is not a sentence end', () => {
    expect(piece('Mix Gamma (zucchero 70.5%. sale)')).toBe('mix Gamma (zucchero 70.5%. sale)');
    expect(piece('cioccolato 70.5%. Può contenere latte')).toBe('cioccolato 70.5%');
  });

  test('«Ingredienti:» and «Ingredients:» in front are dropped, in any case', () => {
    expect(piece('Ingredienti: zucchero')).toBe('zucchero');
    expect(piece('INGREDIENTS:   sugar')).toBe('sugar');
  });

  test('a decimal comma is not a component break', () => {
    expect(piece('cioccolato fondente 70,5%')).toBe('cioccolato fondente 70,5%');
  });

  test('nested parentheses keep their commas inside', () => {
    expect(piece('Crema Delta (latte, zucchero (canna, bianco), aroma)')).toBe('crema Delta (LATTE, zucchero (canna, bianco), aroma)');
  });

  test('nothing, blanks or only traces: no pack text', () => {
    for (const empty of ['', '   ', 'Può contenere tracce di soia.', 'Ingredienti:', undefined, null, 42]) expect(reason(empty)).toBe('no-pack');
  });

  test('several components with no name in front: ok, flagged as needing the card name; traces stripped', () => {
    expect(packPieceOf('farina, zucchero, sale')).toEqual({ ok: true, text: 'farina, zucchero, sale', needsName: true });
    expect(packPieceOf('Ingredienti: farina di grano, sale. Può contenere soia.')).toEqual({ ok: true, text: 'farina di GRANO, sale', needsName: true });
    expect(packPieceOf('Mix Gamma (a, b)')).toEqual({ ok: true, text: 'mix Gamma (a, b)' });
    expect(packPieceOf('burro')).toEqual({ ok: true, text: 'BURRO' });
  });

  test('a trailing comma or an empty piece does not make a second component', () => {
    expect(reason('zucchero,')).toBeNull();
    expect(piece('zucchero,')).toBe('zucchero');
    expect(piece('zucchero ;: . ,  ')).toBe('zucchero');
  });

  test('capitals follow the check: «burro di cacao» and «latte di cocco» stay, «tuorlo d’uovo» is capitalised', () => {
    expect(piece('burro di cacao')).toBe('burro di cacao');
    expect(piece('latte di cocco')).toBe('latte di cocco');
    expect(piece('tuorlo d’uovo')).toBe('TUORLO d’UOVO');
  });

  test('the first letter is lower-case unless the first word is all capitals', () => {
    expect(piece('Farina di grano')).toBe('farina di GRANO');
    expect(piece('Zucchero')).toBe('zucchero');
    expect(piece('UHT panna')).toBe('UHT PANNA');
    expect(piece('E300 acido')).toBe('E300 acido');
    expect(piece('1a scelta')).toBe('1a scelta');
    expect(piece('Burro')).toBe('BURRO');
  });

  test('text pasted with separate accent marks is composed first', () => {
    expect(piece('Perlá di zucchero')).toBe('perlá di zucchero');
  });
});

const ing = (id: string, name: string, emphasise = false, allergens: LabelIngredient['allergens'] = []): LabelIngredient => ({ id, name, grams: 100, allergens, emphasise });

describe('the line-break, trace and parenthesis rules', () => {
  test('a line break is a sentence boundary, and whitespace inside a piece collapses to one space', () => {
    expect(piece('zucchero\nPuò contenere soia')).toBe('zucchero');
    expect(piece('Mix Gamma (zucchero,\n   sale)')).toBe('mix Gamma (zucchero, sale)');
    expect(piece('acqua\r\nsale')).toBe('acqua sale');
  });

  test('«puó contenere» and «potrebbe contenere» are trace sentences too', () => {
    expect(piece('zucchero. Puó contenere soia.')).toBe('zucchero');
    expect(piece('zucchero. Potrebbe contenere soia.')).toBe('zucchero');
  });

  test('unbalanced parentheses are a gap: brackets', () => {
    expect(reason('Mix Gamma (zucchero, sale')).toBe('brackets');
    expect(reason('zucchero, sale)')).toBe('brackets');
    expect(reason('Mix Gamma (zucchero (sale)')).toBe('brackets');
  });
});

describe('⚠️ traces: dropped in their own sentence, a NOTICE anywhere else (never a gap), never cut or guessed at', () => {
  test.each([
    'burro, può contenere tracce di uova, soia',
    'farina di grano, sale, può contenere tracce di soia, latte, uova',
    'farina di grano, può contenere tracce di soia, zucchero, sale',
    'Mix (zucchero, sale), può contenere soia, latte e uova',
    'Mix (zucchero, sale, può contenere tracce di soia, latte)',
    'burro, può contenere tracce di\nsoia',
    'farina di grano, zucchero, può\ncontenere tracce di soia',
    'burro, può  contenere soia',
    'burro, può\u00a0contenere soia',
    'zucchero, sale e può contenere soia',
    'zucchero, sale.Può contenere soia',
    'zucchero, può inoltre contenere soia',
    'zucchero, possibili tracce di soia',
    'zucchero, prodotto in un laboratorio che usa soia',
    'zucchero, may contain soy',
    'zucchero, sale. Può contenere altri cereali, fr. a guscio, soia',
    'zucchero. Può contenere soia\nLATTE',
    'zucchero. Può contenere soia. Latte.',
    'Mix (zucchero, sale). Può contenere soia. Frutta a guscio.',
    'farina di grano,\npuò contenere tracce di soia,\nzucchero,\nsale',
    'zucchero\npuò contenere soia\nsale',
    'Preparato per colomba\nPuò contenere soia\nfarina di grano, zucchero',
    'zucchero, sale. Nello stabilimento si lavora anche latte',
    'zucchero, sale. Non si esclude la presenza di latte',
    'zucchero, traccia di latte',
  ])('printed as typed, with the traces notice: %j', text => {
    const result = packPieceOf(text);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.tracesInside).toBe(true);
      // Never cut: the trace words are still in the text.
      expect(result.text.toLowerCase()).toMatch(/pu[oòó]|tracc|stabilimento|laboratorio|may contain|possibil|presenza|esclude/u);
    }
  });

  test('the text is printed whole: title and trailing punctuation off, allergen words in capitals, first letter lowered', () => {
    expect(packPieceOf('Ingredienti: Burro, può contenere tracce di soia, latte.')).toMatchObject({ ok: true, text: 'BURRO, può contenere tracce di SOIA, LATTE', needsName: true, tracesInside: true });
    expect(packPieceOf('zucchero, sale e può contenere soia')).toMatchObject({ ok: true, text: 'zucchero, sale e può contenere SOIA', needsName: true, tracesInside: true });
  });

  test('brackets still win over the traces notice: a gap', () => {
    expect(reason('Mix (zucchero, può contenere soia')).toBe('brackets');
  });

  test.each([
    ['zucchero, pasta di cacao, emulsionante: lecitina (di SOIA), aromi. Il prodotto può contenere altra FRUTTA A GUSCIO.', 'zucchero, pasta di cacao, emulsionante: lecitina (di SOIA), aromi'],
    ['zucchero, pasta di cacao, emulsionante: lecitina (di SOIA), aromi. Il prodotto può contenere FRUTTA A GUSCIO.', 'zucchero, pasta di cacao, emulsionante: lecitina (di SOIA), aromi'],
    ['zucchero, pasta di cacao, burro di cacao, emulsionante: lecitine (soia); Può contenere: Latte;', 'zucchero, pasta di cacao, burro di cacao, emulsionante: lecitine (SOIA)'],
    ['zucchero, sale. Questo prodotto può contenere soia.', 'zucchero, sale'],
    ['sugar, salt. This product may contain soy.', 'sugar, salt'],
    ['zucchero; può contenere soia', 'zucchero'],
  ])('a trace sentence in a new wording is dropped, no notice: %j', (text, expected) => {
    const result = packPieceOf(text);
    expect(result.ok && result.tracesInside).toBeFalsy();
    expect(piece(text)).toBe(expected);
  });

  test.each([
    ['Mix (zucchero, sale). Può contenere tracce di\nsoia', 'mix (zucchero, sale)'],
    ['Mix (zucchero, sale). Può contenere soia,\nlatte,\r\nuova', 'mix (zucchero, sale)'],
    ['farina di grano, zucchero. Può contenere soia, latte e\nuova.', 'farina di GRANO, zucchero'],
    ['farina di grano, sale. Può contenere tracce di soia, latte, uova.', 'farina di GRANO, sale'],
    ['zucchero\npuò contenere soia', 'zucchero'],
    ['zucchero,\nPuò contenere soia', 'zucchero'],
    ['zucchero. Può inoltre contenere soia. Possibili tracce di latte.', 'zucchero'],
    ['zucchero. Può\u00a0contenere soia.', 'zucchero'],
    ['farina,\nsale', 'farina, sale'],
    ['zucchero, sale. Prodotto in stabilimento che utilizza latte', 'zucchero, sale'],
    ['zucchero, sale. Possibile presenza di latte.', 'zucchero, sale'],
    ['zucchero, sale. Può contenere soia e\nfrutta a guscio, senape.', 'zucchero, sale'],
    ['Farina di grano tenero tipo 0. Può contenere tracce di SOIA. Origine del grano: UE e non UE.', 'farina di GRANO tenero tipo 0. Origine del GRANO: UE e non UE'],
    ['cioccolato 70,5%', 'cioccolato 70,5%'],
  ])('printed without them: %j', (text, expected) => { expect(piece(text)).toBe(expected); });
});

describe('composeIngredientLine', () => {
  const tables = {
    ingredients: {
      A: { name: 'Burro cake 82%', packIngredients: 'burro', allergens: ['milk'] },
      B: { name: 'Farina 00 Gamma', packIngredients: 'Farina di grano tenero', allergens: ['gluten-wheat'] },
      C: { name: 'Preparato Gamma', packIngredients: 'Preparato per colomba (farina di grano tenero, zucchero, sale). Può contenere tracce di SOIA.', allergens: ['gluten-wheat'], mayContain: ['soybeans'] },
      D: { name: 'Zucchero Delta', packIngredients: '' },
      E: { name: 'Uova Delta', packIngredients: 'uova, tuorlo', allergens: ['eggs'] },
      F: { name: 'Acqua', packIngredients: 'acqua' },
    },
  };

  test('the line joins the pieces in the list order, with a capital on the very first letter and no full stop', () => {
    const result = composeIngredientLine({ ingredients: [ing('B', 'Farina 00 Gamma', true), ing('F', 'Acqua'), ing('A', 'Burro cake 82%', true)] }, tables);
    expect(result).toEqual({ line: 'Farina di GRANO tenero, acqua, BURRO', gaps: [], notices: [] });
  });

  test('a Map of tables works as well as a plain object', () => {
    const map = { ingredients: new Map(Object.entries(tables.ingredients)) };
    expect(composeIngredientLine({ ingredients: [ing('F', 'Acqua')] }, map).line).toBe('Acqua');
  });

  test('a gap is printed by its name (upper-case when it carries an allergen) and reported in list order', () => {
    const result = composeIngredientLine({ ingredients: [ing('D', 'Zucchero Delta'), ing('F', 'Acqua'), ing('E', 'Uova Delta', true)] }, tables);
    expect(result.line).toBe('Zucchero Delta, acqua, UOVA Delta (UOVA, TUORLO)');
    expect(result.gaps).toEqual([{ id: 'D', name: 'Zucchero Delta', reason: 'no-pack' }]);
  });

  test('components with no name: the card name goes in front as written, a notice and no gap', () => {
    const result = composeIngredientLine({ ingredients: [ing('E', 'Uova Delta')] }, tables);
    expect(result).toEqual({ line: 'UOVA Delta (UOVA, TUORLO)', gaps: [], notices: [{ id: 'E', name: 'Uova Delta', reason: 'no-name' }] });
  });

  test('an all-capitals card name keeps its capitals', () => {
    const result = composeIngredientLine({ ingredients: [ing('F', 'Acqua'), ing('E', 'MIX DELTA')] }, tables);
    expect(result.line).toBe('Acqua, MIX DELTA (UOVA, TUORLO)');
  });

  test('trace sentences stay stripped inside the brackets', () => {
    const t = { ingredients: { T: { packIngredients: 'farina, sale. Può contenere soia.' } } };
    expect(composeIngredientLine({ ingredients: [ing('T', 'Mix Gamma')] }, t).line).toBe('Mix Gamma (farina, sale)');
  });

  test('a card name with an allergen word has it in capitals; the own-allergen check still reads the components only', () => {
    expect(composeIngredientLine({ ingredients: [ing('E', 'Uova Delta')] }, tables).line).toBe('UOVA Delta (UOVA, TUORLO)');
  });

  test('⚠️ a trace never stands in for the ingredient’s own allergen: the text is not cut, and the label is not blocked', () => {
    for (const packIngredients of ['zucchero, sale, può contenere tracce di soia, latte', 'zucchero, sale, può contenere tracce di\nlatte', 'Mix (zucchero, sale). Può contenere soia\nLATTE']) {
      const result = composeIngredientLine({ ingredients: [ing('T', 'Mix Gamma', true, ['milk'])] }, { ingredients: { T: { packIngredients } } });
      expect(result.gaps).toEqual([{ id: 'T', name: 'Mix Gamma', reason: 'no-allergen' }]);
    }
  });

  test('the own-allergen check reads the part before the traces; the whole text is still printed', () => {
    const t = { ingredients: { T: { packIngredients: 'latte, sale, può contenere tracce di soia' } } };
    const result = composeIngredientLine({ ingredients: [ing('T', 'Mix Gamma', true, ['milk'])] }, t);
    expect(result.gaps).toEqual([]);
    expect(result.line).toBe('Mix Gamma (LATTE, sale, può contenere tracce di SOIA)');
  });

  test.each([
    ['zucchero; tracce di soia; sale', ['zucchero', 'sale']],
    ['farina; Può contenere: Latte; zucchero, nocciole', ['farina', 'zucchero', 'NOCCIOLE']],
    ['cioccolato; può contenere: latte.\nZucchero', ['cioccolato', 'Zucchero']],
  ])('a «;» before a trace phrase that does not run to the end is never cut: %j', (text, words) => {
    const result = packPieceOf(text);
    expect(result.ok && result.tracesInside).toBe(true);
    for (const word of words) expect(piece(text)).toContain(word);
  });

  test('a broken-bracket pack text is a blocking gap, printed by its name', () => {
    const t = { ingredients: { T: { packIngredients: 'Mix (zucchero, sale' } } };
    const result = composeIngredientLine({ ingredients: [ing('T', 'Mix Gamma')] }, t);
    expect(result.gaps).toEqual([{ id: 'T', name: 'Mix Gamma', reason: 'brackets' }]);
    expect(result.notices).toEqual([]);
  });

  test('a multi-component pack with its name is one piece', () => {
    const result = composeIngredientLine({ ingredients: [ing('C', 'Preparato Gamma', true)] }, tables);
    expect(result).toEqual({ line: 'Preparato per colomba (farina di GRANO tenero, zucchero, sale)', gaps: [], notices: [] });
  });

  test('a «gap:» row and an ingredient with no card are printed by their name and are not pack gaps', () => {
    const result = composeIngredientLine({ ingredients: [ing('gap:cannella', 'cannella'), ing('GONE', 'Spezia Delta'), ing('F', 'Acqua')] }, tables);
    expect(result).toEqual({ line: 'Cannella, Spezia Delta, acqua', gaps: [], notices: [] });
  });

  test('an empty list composes an empty line', () => {
    expect(composeIngredientLine({ ingredients: [] }, tables)).toEqual({ line: '', gaps: [], notices: [] });
  });

  test('end to end on a label buildLabel made: sub-recipe flattened, the same ingredient twice is one piece', () => {
    const ingredients = {
      A: { id: 'A', name: 'Burro cake 82%', allergens: ['milk'], allergensCheckedAt: 1, packIngredients: 'burro' },
      B: { id: 'B', name: 'Farina 00 Gamma', allergens: ['gluten-wheat'], allergensCheckedAt: 1, packIngredients: 'Farina di grano tenero' },
      F: { id: 'F', name: 'Acqua', allergens: [], allergensCheckedAt: 1, packIngredients: 'acqua' },
    };
    const filling = { id: 'FILL', name: 'Ripieno', ingredients: [
      { label: 'Burro', grams: 100, unit: 'g', kind: 'ingredient', refId: 'A' },
      { label: 'Acqua', grams: 50, unit: 'g', kind: 'ingredient', refId: 'F' },
    ] };
    const dough = { id: 'DOUGH', name: 'Impasto', ingredients: [
      { label: 'Farina', grams: 1000, unit: 'g', kind: 'ingredient', refId: 'B' },
      { label: 'Burro', grams: 100, unit: 'g', kind: 'ingredient', refId: 'A' },
      { label: 'Ripieno', grams: 150, unit: 'g', kind: 'recipe', refId: 'FILL' },
    ] };
    const tables2 = { ingredients, recipes: { FILL: filling, DOUGH: dough } };
    const label = buildLabel(dough, tables2);
    expect(label.ok).toBe(true);
    if (!label.ok) return;
    expect(composeIngredientLine(label, tables2)).toEqual({ line: 'Farina di GRANO tenero, BURRO, acqua', gaps: [], notices: [] });
  });
});

describe('an allergen-bearing ingredient names its own allergen', () => {
  const tables = {
    ingredients: {
      B: { packIngredients: 'burro', allergens: ['milk'] },
      M: { packIngredients: 'mozzarella', allergens: ['milk'] },
      M2: { packIngredients: 'mozzarella (latte)', allergens: ['milk'] },
      X: { packIngredients: 'sciroppo' },
    },
  };

  test('another ingredient naming the allergen does not excuse one that does not: a gap, printed by its name', () => {
    const result = composeIngredientLine({ ingredients: [ing('B', 'Burro', true, ['milk']), ing('M', 'Mozzarella Kappa', true, ['milk'])] }, tables);
    expect(result.line).toBe('BURRO, MOZZARELLA KAPPA');
    expect(result.gaps).toEqual([{ id: 'M', name: 'Mozzarella Kappa', reason: 'no-allergen' }]);
  });

  test('«mozzarella (latte)» is written in capitals and passes', () => {
    const result = composeIngredientLine({ ingredients: [ing('M2', 'Mozzarella Kappa', true, ['milk'])] }, tables);
    expect(result).toEqual({ line: 'Mozzarella (LATTE)', gaps: [], notices: [] });
  });

  test('the allergen word only in the card name does not count: the components are read, a gap', () => {
    const t = { ingredients: { Q: { packIngredients: 'farina, zucchero' } } };
    const result = composeIngredientLine({ ingredients: [ing('Q', 'Burro cake', true, ['milk'])] }, t);
    expect(result.gaps).toEqual([{ id: 'Q', name: 'Burro cake', reason: 'no-allergen' }]);
    expect(result.notices).toEqual([]);
    expect(result.line).toBe('BURRO CAKE');
  });

  test('a code with no words is not looked for; an ingredient with no allergens is never a gap', () => {
    const odd = ing('X', 'Sciroppo Delta', true, ['made-up-code' as never]);
    expect(composeIngredientLine({ ingredients: [odd, ing('X', 'Sciroppo Delta')] }, tables).gaps).toEqual([]);
  });
});

describe('⚠️ untickedFromPack: what the pack names and the card has not ticked (a warning, never a gap)', () => {
  test('a trace named on the pack and not ticked', () => {
    expect(untickedFromPack({ packIngredients: 'farina. Può contenere tracce di FRUTTA A GUSCIO.', mayContain: ['soybeans'] })).toEqual({ allergens: [], traces: ['nuts-unspecified'] });
  });

  test('a trace that is ticked is not reported', () => {
    expect(untickedFromPack({ packIngredients: 'farina. Può contenere tracce di FRUTTA A GUSCIO.', mayContain: ['nuts-unspecified'] }).traces).toEqual([]);
  });

  test('a trace already ticked as «contains» is not reported', () => {
    expect(untickedFromPack({ packIngredients: 'farina. Può contenere soia.', allergens: ['soybeans'] }).traces).toEqual([]);
  });

  test('a composition allergen that is not ticked', () => {
    expect(untickedFromPack({ packIngredients: 'sale, SEDANO', allergens: [] })).toEqual({ allergens: ['celery'], traces: [] });
    expect(untickedFromPack({ packIngredients: 'sale, SEDANO', allergens: ['celery'] }).allergens).toEqual([]);
  });

  test('no pack text, nothing', () => {
    expect(untickedFromPack({})).toEqual({ allergens: [], traces: [] });
    expect(untickedFromPack({ packIngredients: '   ' })).toEqual({ allergens: [], traces: [] });
  });

  test('a pack with several traces, only some ticked', () => {
    const pack = 'farina di GRANO (FRUMENTO), enzimi. Può contenere tracce di SESAMO, UOVA, SOIA, SENAPE e FRUTTA A GUSCIO.';
    const result = untickedFromPack({ packIngredients: pack, allergens: ['gluten-wheat'], mayContain: ['eggs', 'mustard', 'sesame', 'soybeans'] });
    expect(result).toEqual({ allergens: [], traces: ['nuts-unspecified'] });
  });

  test('composeIngredientLine reports one notice per list with its codes, never a gap, and the line is untouched', () => {
    const tables = { ingredients: { T: { packIngredients: 'sale, SEDANO. Può contenere tracce di SOIA.', allergens: [], mayContain: [] } } };
    const result = composeIngredientLine({ ingredients: [ing('T', 'Mix Gamma')] }, tables);
    expect(result.gaps).toEqual([]);
    expect(result.line).toBe('Mix Gamma (sale, SEDANO)');
    expect(result.notices).toEqual([
      { id: 'T', name: 'Mix Gamma', reason: 'unticked-allergens', codes: ['celery'] },
      { id: 'T', name: 'Mix Gamma', reason: 'unticked-traces', codes: ['soybeans'] },
      { id: 'T', name: 'Mix Gamma', reason: 'no-name' },
    ]);
  });

  test('the notices come even when the piece is a gap, and a «gap:» row or a missing card has none', () => {
    const tables = { ingredients: { T: { packIngredients: 'Mix (sale, SEDANO', allergens: [] } } };
    const result = composeIngredientLine({ ingredients: [ing('T', 'Mix Gamma'), ing('gap:x', 'x'), ing('GONE', 'Gone')] }, tables);
    expect(result.gaps).toEqual([{ id: 'T', name: 'Mix Gamma', reason: 'brackets' }]);
    expect(result.notices).toEqual([{ id: 'T', name: 'Mix Gamma', reason: 'unticked-allergens', codes: ['celery'] }]);
  });

  test('a label built from such cards stays ok in buildLabel', () => {
    const ingredients = { A: { id: 'A', name: 'Farina Gamma', allergens: ['gluten-wheat'], mayContain: [], allergensCheckedAt: 1, packIngredients: 'farina di grano tenero. Può contenere frutta a guscio.' } };
    const recipe = { id: 'R', name: 'Pane', ingredients: [{ label: 'Farina', grams: 100, unit: 'g', kind: 'ingredient', refId: 'A' }] };
    const label = buildLabel(recipe, { ingredients, recipes: {} });
    expect(label.ok).toBe(true);
    if (!label.ok) return;
    const result = composeIngredientLine(label, { ingredients });
    expect(result.gaps).toEqual([]);
    expect(result.notices).toEqual([{ id: 'A', name: 'Farina Gamma', reason: 'unticked-traces', codes: ['nuts-unspecified'] }]);
  });
});
