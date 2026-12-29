import { describe, expect, it } from 'vitest';
import { changesOf, extraMeant, ingredientMeant, noteParts } from './booking-changes';

describe('the note of a line', () => {
  it('splits at the commas, never inside a decimal number', () => {
    expect(noteParts(' senza cipolla, + 0,5 kg ricotta,, ben cotta ')).toEqual(['senza cipolla', '+ 0,5 kg ricotta', 'ben cotta']);
    expect(noteParts('')).toEqual([]);
  });

  it('only what says it is a change is one, in either language and any case', () => {
    expect(changesOf('Senza cipolla, +provola, without onion, no olives, ben cotta, senzaglutine, +')).toEqual([
      { kind: 'without', name: 'cipolla' }, { kind: 'extra', name: 'provola' }, { kind: 'without', name: 'onion' }, { kind: 'without', name: 'olives' },
    ]);
  });

  it('a forgotten comma is still two changes', () => {
    expect(changesOf('senza cipolla + acciughe; senza olive')).toEqual([
      { kind: 'without', name: 'cipolla' }, { kind: 'extra', name: 'acciughe' }, { kind: 'without', name: 'olive' },
    ]);
  });

  it('⚠️ what sounds like a change and is not understood is said, never dropped', () => {
    for (const note of ['poca cipolla', 'più tuma', '1 senza cipolla', 'aggiungere acciughe', 'half onion']) expect(changesOf(note), note).toEqual([{ kind: 'other', name: note }]);
    for (const note of ['ben cotta', 'per Mario', 'tagliata a pezzi', 'pochette']) expect(changesOf(note), note).toEqual([]);
  });
});

describe('which ingredient a change means', () => {
  it.each([
    ['cipolla', ['Tuma', 'Cipolle'], 'Cipolle'],
    ['olive', ['Olio di oliva', 'Olive nere'], 'Olive nere'],
    ['acciuga', ['Acciughe'], 'Acciughe'],
    ['spinaci', ['Spinaci saltati', 'Tuma'], 'Spinaci saltati'],
    ['Pâté', ['pate'], 'pate'],
    ['prosciutto cotto', ['Prosciutto', 'Prosciutto cotto'], 'Prosciutto cotto'],
  ])('%s', (name, names, meant) => { expect(ingredientMeant(name, names)).toEqual([meant]); });

  it('the singular and the plural of two recipes are both it', () => {
    expect(ingredientMeant('cipolla', ['Cipolle', 'Tuma', 'Cipolla'])).toEqual(['Cipolle', 'Cipolla']);
  });

  it.each([
    ['prosciutto', ['Prosciutto cotto', 'Prosciutto crudo']],
    ['olive', ['Olio di oliva']],
    ['cipolletta', ['Cipolla']],
    ['di', ['Tuma']],
    // It says more than the ingredient: not it.
    ['olive nere', ['Olive']],
    ['cipolla e olive', ['Cipolla', 'Olive nere']],
    ['cipolla in uno solo', ['Cipolla']],
    ['farina di mandorle', ['Farina']],
    ['tuma', []],
  ])('⚠️ nobody, never a guess: %s', (name, names) => { expect(ingredientMeant(name, names)).toEqual([]); });

  it('of the extras, the very name wins', () => {
    const extras = [{ name: 'Provola' }, { name: 'Provola affumicata' }, { name: 'Mela' }, { name: 'Mele' }];
    expect(extraMeant('provola affumicata', extras)?.name).toBe('Provola affumicata');
    expect(extraMeant('Mele', extras)?.name).toBe('Mele');
    expect(extraMeant('acciughe 200 g', [{ name: 'Acciughe' }])).toBeNull();
  });
});
