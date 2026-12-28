import { describe, expect, it } from 'vitest';
import { changesOf, ingredientMeant, noteParts } from './booking-changes';

describe('the note of a line', () => {
  it('splits at the commas, never inside a decimal number', () => {
    expect(noteParts(' senza cipolla, + 0,5 kg ricotta,, ben cotta ')).toEqual(['senza cipolla', '+ 0,5 kg ricotta', 'ben cotta']);
    expect(noteParts('')).toEqual([]);
  });

  it('only what says it is a change is one, in either language and any case', () => {
    expect(changesOf('Senza cipolla, +provola, without onion, no olives, ben cotta, senzaglutine, +, senza')).toEqual([
      { kind: 'without', name: 'cipolla' }, { kind: 'extra', name: 'provola' }, { kind: 'without', name: 'onion' }, { kind: 'without', name: 'olives' },
    ]);
  });
});

describe('which ingredient a change means', () => {
  it.each([
    ['cipolla', ['Tuma', 'Cipolle'], 'Cipolle'],
    ['olive', ['Olio di oliva', 'Olive nere'], 'Olive nere'],
    ['olive nere', ['Olive'], 'Olive'],
    ['acciuga', ['Acciughe'], 'Acciughe'],
    ['spinaci', ['Spinaci saltati', 'Tuma'], 'Spinaci saltati'],
    ['Pâté', ['pate'], 'pate'],
    ['prosciutto cotto', ['Prosciutto', 'Prosciutto cotto'], 'Prosciutto cotto'],
  ])('%s', (name, names, meant) => { expect(ingredientMeant(name, names)).toBe(meant); });

  it.each([
    ['prosciutto', ['Prosciutto cotto', 'Prosciutto crudo']],
    ['olive', ['Olio di oliva']],
    ['cipolletta', ['Cipolla']],
    ['di', ['Tuma']],
    ['tuma', []],
  ])('⚠️ nobody, never a guess: %s', (name, names) => { expect(ingredientMeant(name, names)).toBeNull(); });
});
