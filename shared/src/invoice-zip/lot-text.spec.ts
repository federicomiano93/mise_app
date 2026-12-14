// MISE 2 ONLY (13 Dec 2026): lot and expiry text written inside a description, with no braces, is not part of a name; and a packaging
// product keeps its sizes. Every line is INVENTED.

import { describe, expect, test } from 'vitest';
import { cleanName, invoiceNameOf, normaliseName } from './classify';
import { stripLot } from './lot-text';
import { packagingName } from './packaging-name';
import { foldInvoiceName } from '../invoice-import-model';

describe('stripLot', () => {
  test('takes out «LOTTO code» and «SCAD. date», in their spellings', () => {
    expect(stripLot('SALSA ESEMPIO LOTTO A123 SCAD. 01/27').replace(/\s+/g, ' ').trim()).toBe('SALSA ESEMPIO');
    expect(stripLot('SALSA ESEMPIO LOT. B7/9').replace(/\s+/g, ' ').trim()).toBe('SALSA ESEMPIO');
    expect(stripLot('SALSA ESEMPIO lotto n. 4412 exp 12.2027').replace(/\s+/g, ' ').trim()).toBe('SALSA ESEMPIO');
    expect(stripLot('SALSA ESEMPIO TMC 05/06/2027').replace(/\s+/g, ' ').trim()).toBe('SALSA ESEMPIO');
    expect(stripLot('SALSA ESEMPIO SCADENZA: 01/27').replace(/\s+/g, ' ').trim()).toBe('SALSA ESEMPIO');
  });

  test('never a bare «L.» or «SC.», a lot without a code, or a word that only starts like one', () => {
    for (const text of ['FORMAGGIO L. PROVA 5', 'FORMAGGIO L.S ESEMPIO 100', 'PROVA SC. 12', 'LOTTO UNICO', 'ESEMPIO LOTION 12', 'ESEMPIO SCADENTE 12']) {
      expect(stripLot(text), text).toBe(text);
    }
  });
});

describe('names with lot text', () => {
  test('the proposed name, the name on the invoice and the key do not carry the lot', () => {
    const text = 'SALSA ESEMPIO LOTTO A123 SCAD. 01/27';
    expect(cleanName(text)).toBe('Salsa esempio');
    expect(invoiceNameOf(text)).toBe('SALSA ESEMPIO');
    expect(normaliseName(text)).toBe('salsa esempio');
    expect(normaliseName(text)).toBe(normaliseName('SALSA ESEMPIO LOTTO B999 SCAD. 05/28'));
  });

  test('a name that stays as it was: no lot text means no change at all', () => {
    expect(invoiceNameOf('  Farina  T.00 {LOTTO 5}  KG 25 ')).toBe('Farina T.00 KG 25');
    expect(invoiceNameOf('FORMAGGIO L.S ESEMPIO 100 -')).toBe('FORMAGGIO L.S ESEMPIO 100 -');
  });

  test('foldInvoiceName folds a saved name with lot text and the same name without it to the same text', () => {
    expect(foldInvoiceName('SALSA ESEMPIO LOTTO A123 SCAD. 01/27')).toBe(foldInvoiceName('Salsa  Esempio'));
  });
});

describe('packagingName: sizes and the word «Scatola» stay', () => {
  test('a box keeps its size and its word', () => {
    expect(packagingName('SCATOLA 33X33X5')).toBe('Scatola 33x33x5');
    expect(packagingName('SCATOLA TORTA 30X30X12 CM')).toBe('Scatola torta 30x30x12 cm');
  });

  test('a leading code goes when it mixes letters and digits or has four digits or more; a count stays', () => {
    expect(packagingName('88K VASO PROVA 700ML')).toBe('Vaso prova 700ml');
    expect(packagingName('12345 VASSOIO ORO')).toBe('Vassoio oro');
    expect(packagingName('300 COPRIPIATTI 18X26')).toBe('300 copripiatti 18x26');
    // Not codes: a size with its unit, a name that merely has a digit in it, a word glued to a count.
    expect(packagingName('60M FILM ESEMPIO')).toBe('60m film esempio');
    expect(packagingName('FORC.3 PROVA CM.9,4X500')).toBe('Forc.3 prova cm.9,4x500');
    expect(packagingName('BICC.CC.180X90 PROVA')).toBe('Bicc.cc.180x90 prova');
    expect(packagingName('2000BUSTINE ESEMPIO 12X20CM')).toBe('2000bustine esempio 12x20cm');
  });

  test('the article code and the lot text go too', () => {
    expect(packagingName('VASO ESEMPIO 850ML LOTTO A123', 'VE1')).toBe('Vaso esempio 850ml');
    expect(packagingName('VE1 VASO ESEMPIO', 'VE1')).toBe('Vaso esempio');
  });

  test('food keeps cleanName: the sizes go', () => {
    expect(cleanName('FARINA ESEMPIO SACCO KG 25')).toBe('Farina esempio');
  });
});
