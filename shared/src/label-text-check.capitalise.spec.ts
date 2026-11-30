// capitaliseAllergenWords: the allergen words of a typed pack list in CAPITALS, by the same words, boundary and exceptions as the check.
import { describe, expect, test } from 'vitest';
import { capitaliseAllergenWords, checkLabelText, namesAllergen } from './label-text-check';

describe('capitaliseAllergenWords', () => {
  test('a small-letter allergen word becomes capitals, the rest is left alone', () => {
    expect(capitaliseAllergenWords('farina di grano tenero, zucchero, burro')).toBe('farina di GRANO tenero, zucchero, BURRO');
  });

  test('a word already in capitals, or mixed, is read the same way as the check reads it', () => {
    expect(capitaliseAllergenWords('GRANO, Latte')).toBe('GRANO, LATTE');
  });

  test('the phrases that are not allergens are left as they are', () => {
    expect(capitaliseAllergenWords('burro di cacao, latte di cocco, grano saraceno, noce moscata')).toBe('burro di cacao, latte di cocco, grano saraceno, noce moscata');
    expect(capitaliseAllergenWords('burro di cacao e burro')).toBe('burro di cacao e BURRO');
  });

  test('only whole words: a longer word that contains one is not touched', () => {
    expect(capitaliseAllergenWords('maltodestrina, pannello, lattosio')).toBe('maltodestrina, pannello, LATTOSIO');
    expect(capitaliseAllergenWords('già latte più soia')).toBe('già LATTE più SOIA');
  });

  test('an apostrophe is a boundary: «d’uovo»', () => {
    expect(capitaliseAllergenWords('tuorlo d’uovo')).toBe('TUORLO d’UOVO');
  });

  test('what it makes passes the small-letter rule of the check', () => {
    const typed = 'farina di grano, burro, uova, latte di cocco, soia';
    const result = checkLabelText(capitaliseAllergenWords(typed), { lang: 'it', declared: [], mayContain: [] });
    expect(result.errors).toEqual([]);
  });

  test('a text with no allergen word comes back unchanged', () => {
    expect(capitaliseAllergenWords('acqua, sale')).toBe('acqua, sale');
    expect(capitaliseAllergenWords('')).toBe('');
  });
});

describe('namesAllergen', () => {
  test('true for a capital word of the code, false for small letters or another allergen, null for a code with no words', () => {
    expect(namesAllergen('farina di GRANO', 'gluten-wheat')).toBe(true);
    expect(namesAllergen('mozzarella (LATTE)', 'milk')).toBe(true);
    expect(namesAllergen('mozzarella', 'milk')).toBe(false);
    expect(namesAllergen('farina di grano', 'gluten-wheat')).toBe(false);
    expect(namesAllergen('LATTE', 'gluten-wheat')).toBe(false);
    expect(namesAllergen('LATTEX', 'milk')).toBe(false);
    expect(namesAllergen('LATTE', 'made-up-code' as never)).toBeNull();
  });
});
