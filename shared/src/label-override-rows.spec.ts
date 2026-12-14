// The hand-written ingredients line as rows (13 Dec 2026). Made-up products only.
import { describe, expect, test } from 'vitest';
import { cleanOverrideText, OVERRIDE_TEXT_MAX } from './label-override';
import { composeOverrideRows, hasUnbalancedBrackets, openingRows, overCount, overrideRowsChanged, splitOverrideRows } from './label-override-rows';
import { composeIngredientLine } from './label-pack-text';
import type { LabelIngredient } from './recipe-label-model';

describe('splitOverrideRows', () => {
  test('cuts at the top-level commas and trims every row', () => {
    expect(splitOverrideRows('Farina di GRANO tenero, acqua ,BURRO')).toEqual(['Farina di GRANO tenero', 'acqua', 'BURRO']);
  });

  test('a comma inside parentheses or square brackets stays in its row, nested too', () => {
    expect(splitOverrideRows('crema (LATTE, zucchero (canna, bianco), aroma), sale [sodio, iodio], acqua'))
      .toEqual(['crema (LATTE, zucchero (canna, bianco), aroma)', 'sale [sodio, iodio]', 'acqua']);
  });

  test('a decimal comma between two digits is not a cut', () => {
    expect(splitOverrideRows('zucchero 1,5%, cioccolato 70,5%, sale')).toEqual(['zucchero 1,5%', 'cioccolato 70,5%', 'sale']);
  });

  test('a comma that is not between two digits is a cut', () => {
    expect(splitOverrideRows('uova 3,sale 2, aroma')).toEqual(['uova 3', 'sale 2', 'aroma']);
  });

  test('a semicolon separates only a line with no top-level comma', () => {
    expect(splitOverrideRows('farina; sale; acqua')).toEqual(['farina', 'sale', 'acqua']);
    expect(splitOverrideRows('lecitina; aromi, sale')).toEqual(['lecitina; aromi', 'sale']);
    expect(splitOverrideRows('crema (latte, sale); acqua')).toEqual(['crema (latte, sale)', 'acqua']);
  });

  test('brackets never closed: nothing is lost or reordered, the rest stays one row', () => {
    expect(splitOverrideRows('farina, crema (latte, zucchero, sale')).toEqual(['farina', 'crema (latte, zucchero, sale']);
    expect(splitOverrideRows('farina, crema [latte, (zucchero), sale, acqua')).toEqual(['farina', 'crema [latte, (zucchero), sale, acqua']);
  });

  test('a stray closing bracket is only a character', () => {
    expect(splitOverrideRows('farina), sale, acqua')).toEqual(['farina)', 'sale', 'acqua']);
    expect(splitOverrideRows('crema (latte], zucchero), sale')).toEqual(['crema (latte], zucchero)', 'sale']);
  });

  test('empty pieces are dropped, a row is not otherwise touched', () => {
    expect(splitOverrideRows(',, farina,,  , sale.,')).toEqual(['farina', 'sale.']);
    expect(splitOverrideRows('')).toEqual([]);
    expect(splitOverrideRows('   ')).toEqual([]);
    expect(splitOverrideRows(undefined)).toEqual([]);
  });

  test('every character of a line survives, in order', () => {
    const line = 'farina (a, b, c, tipo 0, sale (x, y)] [z, w, acqua';
    expect(splitOverrideRows(line).join(', ')).toBe(line);
  });
});

describe('composeOverrideRows', () => {
  test('joins the rows with a comma and a space, the first letter of the whole in capitals', () => {
    expect(composeOverrideRows(['farina di GRANO', 'acqua', 'sale'])).toBe('Farina di GRANO, acqua, sale');
  });

  test('the rest is not touched: an allergen in capitals stays, and so does a capital in the middle', () => {
    expect(composeOverrideRows(['burro', 'LATTE intero', 'Uova Delta'])).toBe('Burro, LATTE intero, Uova Delta');
    expect(composeOverrideRows(['BURRO', 'acqua'])).toBe('BURRO, acqua');
  });

  test('every row is trimmed and its inner whitespace is one space', () => {
    expect(composeOverrideRows(['  farina   di  grano ', '\tacqua  fredda '])).toBe('Farina di grano, acqua fredda');
  });

  test('stray commas, semicolons and full stops at the ends of a row are taken off', () => {
    expect(composeOverrideRows([', farina ;', '.sale,.', 'acqua. ', 'burro ;,'])).toBe('Farina, sale, acqua, burro');
  });

  test('a full stop that closes an abbreviation stays, and so do «)» and «%» at the end', () => {
    expect(composeOverrideRows(['sale q.b.', 'zucchero 3%', 'crema (latte).', 'mela s.p.a.', 'burro'])).toBe('Sale q.b., zucchero 3%, crema (latte), mela s.p.a., burro');
  });

  test('an abbreviation inside a row is not touched', () => {
    expect(composeOverrideRows(['crema (min. 10 g)', 'zucchero'])).toBe('Crema (min. 10 g), zucchero');
  });

  test('empty rows are dropped, and an empty list is an empty line', () => {
    expect(composeOverrideRows(['', 'farina', '   ', ',', 'sale'])).toBe('Farina, sale');
    expect(composeOverrideRows([])).toBe('');
    expect(composeOverrideRows(['', ' ', '.'])).toBe('');
  });

  test('the one closing full stop of the whole line goes, as for every stored line', () => {
    expect(composeOverrideRows(['farina', 'sale q.b.'])).toBe('Farina, sale q.b');
  });

  test('a decimal comma inside a row stays in it', () => {
    expect(composeOverrideRows(['zucchero 1,5%', 'sale'])).toBe('Zucchero 1,5%, sale');
  });

  test('cut at the stored bound', () => {
    expect(composeOverrideRows(['a'.repeat(OVERRIDE_TEXT_MAX + 50)]).length).toBe(OVERRIDE_TEXT_MAX);
  });
});

describe('overCount', () => {
  test('counts the characters over the stored bound, and is 0 when the line fits', () => {
    expect(overCount('a'.repeat(OVERRIDE_TEXT_MAX))).toBe(0);
    expect(overCount('a'.repeat(OVERRIDE_TEXT_MAX + 3))).toBe(3);
    expect(overCount('')).toBe(0);
  });
});

describe('a line break', () => {
  test('separates outside brackets, with or without commas, and not inside brackets', () => {
    expect(splitOverrideRows('farina\nsale\r\nacqua')).toEqual(['farina', 'sale', 'acqua']);
    expect(splitOverrideRows('farina, sale\nacqua')).toEqual(['farina', 'sale', 'acqua']);
    expect(splitOverrideRows('crema (latte\nsale), acqua')).toEqual(['crema (latte sale)', 'acqua']);
  });
});

describe('composing against the rows the line opened with', () => {
  const opened = openingRows('Aromi nat., vit. C., sale q.b');

  test('a row as it opened keeps its final stop, however it moves', () => {
    expect(opened).toEqual(['Aromi nat.', 'vit. C.', 'sale q.b.']);
    expect(composeOverrideRows(['sale q.b.', 'vit. C.', 'Aromi nat.'], opened)).toBe('Sale q.b., vit. C., aromi nat');
    expect(composeOverrideRows(['vit. C.', 'sale q.b.', 'Aromi nat.'], opened)).toBe('Vit. C., sale q.b., aromi nat');
  });

  test('a retyped row loses its stop as any other', () => {
    expect(composeOverrideRows(['Aromi', 'vit. D.'], opened)).toBe('Aromi, vit. D');
  });

  test('the row that was first and is not any more is lowered, unless its first word is an allergen in capitals; back on top the line is exact', () => {
    const rows = openingRows('Farina di GRANO, LATTE, sale');
    expect(composeOverrideRows(['LATTE', 'Farina di GRANO', 'sale'], rows)).toBe('LATTE, farina di GRANO, sale');
    expect(composeOverrideRows(['sale', 'Farina di GRANO'], rows)).toBe('Sale, farina di GRANO');
    const caps = openingRows('BURRO, sale');
    expect(composeOverrideRows(['sale', 'BURRO'], caps)).toBe('Sale, BURRO');
    expect(composeOverrideRows(rows, rows)).toBe('Farina di GRANO, LATTE, sale');
  });

  test('a retyped first row is left as typed', () => {
    const rows = openingRows('Farina, sale');
    expect(composeOverrideRows(['sale', 'Farina bianca'], rows)).toBe('Sale, Farina bianca');
  });
});

describe('hasUnbalancedBrackets', () => {
  test('tells a bracket never closed or never opened', () => {
    expect(hasUnbalancedBrackets('crema (latte, sale)')).toBe(false);
    expect(hasUnbalancedBrackets('crema (latte')).toBe(true);
    expect(hasUnbalancedBrackets('latte)')).toBe(true);
    expect(hasUnbalancedBrackets('a [b (c] d)')).toBe(true);
    expect(hasUnbalancedBrackets('a [b (c) d]')).toBe(false);
  });
});

describe('overrideRowsChanged', () => {
  test('the rows a line opens with are not a change', () => {
    expect(overrideRowsChanged(splitOverrideRows('Farina, acqua'), 'Farina, acqua')).toBe(false);
  });

  test('an empty row added and left empty is not a change', () => {
    expect(overrideRowsChanged(['Farina', 'acqua', ''], 'Farina, acqua')).toBe(false);
  });

  test('retyped, removed, added with text and moved rows are changes', () => {
    expect(overrideRowsChanged(['Farina', 'acqua fredda'], 'Farina, acqua')).toBe(true);
    expect(overrideRowsChanged(['Farina'], 'Farina, acqua')).toBe(true);
    expect(overrideRowsChanged(['Farina', 'acqua', 'sale'], 'Farina, acqua')).toBe(true);
    expect(overrideRowsChanged(['acqua', 'Farina'], 'Farina, acqua')).toBe(true);
  });

  test('a line that does not round-trip is still no change when its rows are left alone', () => {
    const odd = 'farina;  sale  ,acqua';
    expect(overrideRowsChanged(splitOverrideRows(odd), odd)).toBe(false);
  });
});

describe('the round trip over the automatic composer', () => {
  const ing = (id: string, name: string, emphasise = false, allergens: string[] = []): LabelIngredient => ({ id, name, grams: 100, allergens: allergens as LabelIngredient['allergens'], emphasise });
  const pack = (packIngredients: string, allergens?: string[]) => ({ name: 'Card', packIngredients, ...(allergens ? { allergens } : {}) });
  const tables = {
    ingredients: {
      A: pack('burro', ['milk']),
      B: pack('Farina di grano tenero', ['gluten-wheat']),
      C: pack('Preparato per colomba (farina di grano tenero, zucchero, sale). Può contenere tracce di SOIA.', ['gluten-wheat']),
      D: pack(''),
      E: pack('uova, tuorlo', ['eggs']),
      F: pack('acqua'),
      G: pack('cioccolato fondente 70,5%'),
      H: pack('Crema Delta (latte, zucchero (canna, bianco), aroma)', ['milk']),
      I: pack('zucchero, pasta di cacao, emulsionante: lecitina (di SOIA), aromi. Il prodotto può contenere altra FRUTTA A GUSCIO.'),
      J: pack('farina di grano, zucchero. Può contenere soia, latte e\nuova.', ['gluten-wheat']),
      K: pack('Mix (zucchero, sale). Può contenere tracce di\nsoia'),
      L: pack('Ingredienti: sale q.b.'),
      M: pack('zucchero 1,5%; sale'),
    },
  };
  const cases: readonly (readonly LabelIngredient[])[] = [
    [ing('B', 'Farina 00', true, ['gluten-wheat']), ing('F', 'Acqua'), ing('A', 'Burro', true, ['milk'])],
    [ing('C', 'Preparato', true, ['gluten-wheat']), ing('F', 'Acqua')],
    [ing('D', 'Zucchero Delta'), ing('F', 'Acqua'), ing('E', 'Uova Delta', true, ['eggs'])],
    [ing('G', 'Cioccolato'), ing('H', 'Crema', true, ['milk']), ing('F', 'Acqua')],
    [ing('I', 'Gianduia'), ing('F', 'Acqua')],
    [ing('J', 'Mix Gamma', true, ['gluten-wheat']), ing('K', 'Mix Kappa')],
    [ing('L', 'Sale'), ing('F', 'Acqua')],
    [ing('gap:cannella', 'cannella'), ing('GONE', 'Spezia Delta'), ing('F', 'Acqua')],
    [ing('F', 'Acqua')],
  ];

  test.each(cases.map((items, index) => [index, items] as const))('case %i: compose(split(line)) equals the cleaned line', (_index, items) => {
    const { line } = composeIngredientLine({ ingredients: items }, tables);
    expect(composeOverrideRows(splitOverrideRows(line))).toBe(cleanOverrideText(line));
  });

  test('the one line that does not come back (a pack text with its own semicolon) is still no change when left alone', () => {
    const { line } = composeIngredientLine({ ingredients: [ing('M', 'Mix')] }, tables);
    expect(overrideRowsChanged(splitOverrideRows(line), line)).toBe(false);
  });
});
