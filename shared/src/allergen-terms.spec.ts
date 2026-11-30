// Unit tests for the allergen vocabulary (P15). Nothing in tests/ targets js/allergen-terms.js
// directly (its words are exercised through tests/allergen-match.test.mjs, ported to
// allergen-match.spec.ts), so this file pins the port to the original itself:
//   · every exported table deep-equals the original's, word for word and in the same order
//     (a lost word is a missed allergen, and the matching order depends on the list order);
//   · all 26 allergen codes have words in BOTH languages in the port;
//   · the freezing is the original's: the tables and their entries are frozen, the word arrays
//     inside TERMS are plain arrays (parity.spec.ts compares the frozen tree as well).

import { describe, expect, test } from 'vitest';
import * as ported from './allergen-terms';
import * as legacyJs from '../../js/allergen-terms.js';
import { ALLERGENS } from './allergen-model';

const legacy = legacyJs as unknown as typeof ported;

// ⚠️ THE ONE PLANNED DIFFERENCE (30 Nov 2026): words Mise 2 added after the review of the one-tap «No allergens» — real
// pack words the list missed. The rollback copy (js/) is not rebuilt for them: rolling back loses them, which is how it was.
// The port must be the original PLUS EXACTLY THESE, each in this place in its language's list.
const MISE2_ADDED: Readonly<Record<string, { en: readonly string[]; it: readonly string[] }>> = {
  'gluten-wheat': { en: [], it: ['farina 00', 'farina tipo 00', 'farina 0', 'farina tipo 0', 'farina tipo 1', 'farina tipo 2'] },
  eggs: { en: ['egg whites', 'egg yolks', 'yolk', 'yolks'], it: ['albumi', 'tuorli'] },
  milk: { en: ['cheeses', 'cheddar'], it: ['formaggi'] },
  sulphites: {
    en: ['e 220', 'e 221', 'e 222', 'e 223', 'e 224', 'e 226', 'e 227', 'e 228'],
    it: ['e 220', 'e 221', 'e 222', 'e 223', 'e 224', 'e 226', 'e 227', 'e 228'],
  },
};
const withoutAdded = (code: string, lang: 'en' | 'it', words: readonly string[]): string[] =>
  words.filter(word => !(MISE2_ADDED[code]?.[lang] ?? []).includes(word));

describe('allergen-terms: the port is the original, word for word', () => {
  test('the same exports', () => {
    expect(Object.keys(ported).sort()).toStrictEqual(Object.keys(legacy).sort());
    expect(Object.keys(legacy).sort()).toStrictEqual(['AMBIGUOUS', 'NEGATIVE_PHRASES', 'REMAPS', 'TERMS', 'TRACES_MARKERS']);
  });

  test.each(['NEGATIVE_PHRASES', 'TRACES_MARKERS'] as const)('%s deep-equals the original', (name) => {
    expect(ported[name]).toStrictEqual(legacy[name]);
  });

  test('TERMS is the original plus exactly the Mise 2 additions, in the original’s order', () => {
    expect(Object.keys(ported.TERMS)).toStrictEqual(Object.keys(legacy.TERMS));
    for (const code of Object.keys(legacy.TERMS)) {
      const mine = ported.TERMS[code]!;
      const theirs = legacy.TERMS[code]!;
      expect(withoutAdded(code, 'en', mine.en), `${code} en`).toStrictEqual(theirs.en);
      expect(withoutAdded(code, 'it', mine.it), `${code} it`).toStrictEqual(theirs.it);
    }
  });

  // ⚠️ THE SECOND PLANNED DIFFERENCE (30 Nov 2026, the tree-nut family): the plural category word, and the peanut spellings that would
  // otherwise read as the family. Exactly these, nothing else.
  const ADDED_REMAPS = ['monkey nuts', 'ground nut', 'ground nuts'];
  const ADDED_AMBIGUOUS = ['frutti a guscio'];

  test('REMAPS and AMBIGUOUS are the original plus exactly the 30 Nov 2026 words, in the original’s order', () => {
    expect(ported.REMAPS.filter(r => !ADDED_REMAPS.includes(r.phrase))).toStrictEqual(legacy.REMAPS);
    expect(ported.AMBIGUOUS.filter(a => !ADDED_AMBIGUOUS.includes(a.phrase))).toStrictEqual(legacy.AMBIGUOUS);
    expect(ported.REMAPS.filter(r => ADDED_REMAPS.includes(r.phrase))).toStrictEqual(ADDED_REMAPS.map(phrase => ({ phrase, code: 'peanuts' })));
    expect(ported.AMBIGUOUS.filter(a => ADDED_AMBIGUOUS.includes(a.phrase))).toStrictEqual([{ phrase: 'frutti a guscio', kind: 'category', could: [] }]);
    for (const phrase of [...ADDED_REMAPS, ...ADDED_AMBIGUOUS]) {
      expect(JSON.stringify(legacy.REMAPS) + JSON.stringify(legacy.AMBIGUOUS), phrase).not.toContain(`"${phrase}"`);
    }
  });

  test('every Mise 2 addition is in the port and none was in the original', () => {
    for (const [code, langs] of Object.entries(MISE2_ADDED)) {
      for (const lang of ['en', 'it'] as const) {
        for (const word of langs[lang]) {
          expect(ported.TERMS[code]![lang], `${code} ${lang} ${word}`).toContain(word);
          expect(legacy.TERMS[code]![lang], `${code} ${lang} ${word}`).not.toContain(word);
        }
      }
    }
  });

  test('the tables are frozen as the original freezes them', () => {
    for (const [table, original] of [[ported.TERMS, legacy.TERMS], [ported.NEGATIVE_PHRASES, legacy.NEGATIVE_PHRASES],
      [ported.REMAPS, legacy.REMAPS], [ported.AMBIGUOUS, legacy.AMBIGUOUS], [ported.TRACES_MARKERS, legacy.TRACES_MARKERS]] as const) {
      expect(Object.isFrozen(table)).toBe(Object.isFrozen(original));
      expect(Object.isFrozen(table)).toBe(true);
    }
    for (const entry of [...ported.REMAPS, ...ported.AMBIGUOUS, ...Object.values(ported.TERMS)]) expect(Object.isFrozen(entry)).toBe(true);
    for (const langs of Object.values(ported.TERMS)) {
      expect(Object.isFrozen(langs.en)).toBe(false);
      expect(Object.isFrozen(langs.it)).toBe(false);
    }
  });
});

describe('allergen-terms: coverage', () => {
  test('all 26 allergen codes with a word have words in BOTH languages in the port (the traces-only 27th has none: the matcher finds it)', () => {
    // ⚠️ An English bakery buys Italian-labelled packs, so an English-only entry is a silent gap.
    // 26 with words, plus the traces-only 27th (`nuts-unspecified`, 30 Nov 2026) which has none: the matcher finds it, not a word.
    expect(ALLERGENS.length).toBe(27);
    for (const { code } of ALLERGENS.filter(a => a.code !== 'nuts-unspecified')) {
      const entry = ported.TERMS[code];
      expect(entry, code).toBeTruthy();
      expect(entry?.en.length, `${code} en`).toBeGreaterThan(0);
      expect(entry?.it.length, `${code} it`).toBeGreaterThan(0);
    }
    expect(Object.keys(ported.TERMS).length).toBe(26);
  });

  test('the spot words that share no letters with their allergen are all there', () => {
    // The ones the header of the original names as the silent misses.
    const all = (code: string): string[] => [...(ported.TERMS[code]?.en ?? []), ...(ported.TERMS[code]?.it ?? [])];
    expect(all('milk')).toEqual(expect.arrayContaining(['caseinato', 'siero', 'lattosio']));
    expect(all('eggs')).toContain('lisozima');
    expect(all('gluten-wheat')).toContain('semola');
    expect(all('sesame')).toContain('tahina');
    expect(all('sulphites')).toContain('metabisolfito');
    expect(ported.REMAPS.find(r => r.phrase === 'noccioline')?.code).toBe('peanuts');
  });
});
