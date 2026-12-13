// Unit tests for the invoice line classifier (P15), run against BOTH implementations: the TypeScript port in
// shared/ and js/orders/invoice-zip/classify.js, which the live app uses today. Ported test for test from
// tests/invoice-zip-classify.test.mjs (itself a port of invoice-import/tests/test_classify.py); the two must stay
// equal until the switch to Mise 2. The module is a FULL port, so parity.spec.ts also compares its exports.
//
// PORTED: 28 of 28 tests of tests/invoice-zip-classify.test.mjs. Added: the «Nome in fattura» (invoiceNameOf).
// The keyword lists themselves are pinned against invoice-import/classify.py by keywords.spec.ts.

import { describe, expect, test } from 'vitest';
import * as ported from './classify';
import * as legacyJs from '../../../js/orders/invoice-zip/classify.js';

const legacy = legacyJs as unknown as typeof ported;

describe.each([
  ['shared/ (TypeScript)', ported],
  ['js/ (current app)', legacy],
] as const)('%s', (_name, m) => {
  // ⚠️ MISE 2 (14 Nov 2026): tools, clothing and cleaning are the line type «altro» in the port, still «packaging» in the frozen
  // current app (keywords.ts, NONFOOD_RE). Every such expectation below names this, so the two answers are both pinned.
  const NON_FOOD = _name.startsWith('shared/') ? 'altro' : 'packaging';
  const checkPack = (description: string, size: number, unit: ported.PackUnit, count: number | null = null): void => {
    expect(m.parsePack(description), description).toStrictEqual(m.packInfo(size, unit, count));
  };

  test('pack parsing: unit first, size times count', () => {
    checkPack('ML10X102 OLIO EVO MONODOSE', 10, 'ml', 102);
    checkPack('GR25X40 ZUCCHERO BUSTINE', 25, 'g', 40);
    checkPack('KG1X10 FARINA', 1, 'kg', 10);
    checkPack('CL 5 X 24 SCIROPPO', 50, 'ml', 24);
    checkPack('LT 1,5 x 6 ACETO', 1.5, 'l', 6);
  });

  test('pack parsing: a fraction of a unit is not its denominator', () => {
    checkPack('BRESAOLA STELLA 1/2KG', 0.5, 'kg');
    checkPack('SALAME 1/4 KG', 0.25, 'kg');
    checkPack('FARINA KG 25', 25, 'kg');
    expect(m.parsePack('BOH 1/0 KG'), 'a zero denominator does not crash (Python raised)')
      .toStrictEqual(m.packInfo(0, 'kg', null));
  });

  test('pack parsing: the unit does not match inside a word', () => {
    expect(m.parsePack('BUSTE ML')).toBe(null);
    expect(m.parsePack('DOLCE5X3')).toBe(null);
  });

  test('pack parsing: the prototype patterns', () => {
    checkPack('PASTA 2,5kg* 4pz', 2.5, 'kg', 4);
    checkPack('PASTA 85gr* 50pz', 85, 'g', 50);
    checkPack('PASTA PZ.50 GR.85', 85, 'g', 50);
    checkPack('BISCOTTI gr.70x6', 70, 'g', 6);
    checkPack('ZUCCHERO KG 25', 25, 'kg');
    checkPack('SEMOLA 2,5KG', 2.5, 'kg');
    checkPack('LIEVITO GR.250', 250, 'g');
    checkPack('SALE G.1000', 1000, 'g');
    checkPack('SALE GR 250', 250, 'g');
    checkPack('MANDORLE 500 g', 500, 'g');
    checkPack('OLIO LT 1', 1, 'l');
    checkPack('ACETO 1L', 1, 'l');
    checkPack('SCIROPPO ML 500', 500, 'ml');
  });

  test('pack parsing: the newer patterns', () => {
    checkPack('PASSATA kg 2,5 x 4', 2.5, 'kg', 4);
    checkPack('PASSATA KG.2,5X4', 2.5, 'kg', 4);
    checkPack('CAFFE GRANI 1kgx6', 1, 'kg', 6);
    checkPack('CAPSULE 7gx80', 7, 'g', 80);
    checkPack('POLVERE G 570 (X12PZ)', 570, 'g', 12);
    expect(m.parsePack('VITAMINA G 5')).toBe(null);
  });

  test('pack parsing: no size in the description', () => {
    expect(m.parsePack('BUSTE CARTA')).toBe(null);
    expect(m.parsePack('')).toBe(null);
  });

  test('pack parsing: an accented letter next to a unit is part of a word, as in Python', () => {
    // Python's \b treats «À» as a word character: «5GÀ» is not «5 G», «KGÈ 25» is not «KG 25».
    expect(m.parsePack('PASTA 5GÀ')).toBe(null);
    expect(m.parsePack('XKGÈ 25')).toBe(null);
    checkPack('PASTA 5G À', 5, 'g');
  });

  test('pack size formatting is dot decimal and has no trailing zeros', () => {
    expect(m.formatPackSize(2.5, 'kg')).toBe('2.5 kg');
    expect(m.formatPackSize(25.0, 'kg')).toBe('25 kg');
    expect(m.formatPackSize(250, 'g')).toBe('250 g');
  });

  test('typed weights', () => {
    expect(m.parsePackText('2,5 kg')).toStrictEqual([2.5, 'kg']);
    expect(m.parsePackText('250g')).toStrictEqual([250, 'g']);
    expect(m.parsePackText('1 l')).toStrictEqual([1, 'l']);
    expect(m.parsePackText('500 ML')).toStrictEqual([500, 'ml']);
    expect(m.parsePackText('un sacco')).toBe(null);
    expect(m.parsePackText('0 kg')).toBe(null);
    expect(m.parsePackText('')).toBe(null);
  });

  test('eggs: the count in the description', () => {
    expect(m.isEgg('UOVA FRESCHE DA 30 UOVA')).toBe(true);
    expect(m.eggsPerPack('UOVA FRESCHE DA 30 UOVA')).toBe(30);
    expect(m.eggsPerPack('30 UOVA CAT. M')).toBe(30);
    expect(m.eggsPerPack('UOVA CAT. M X30')).toBe(30);
    expect(m.eggsPerPack('UOVA CAT. M')).toBe(null);
    expect(m.isEgg('PASTA FRESCA')).toBe(false);
  });

  test('eggs: trays of trays are multiplied, the plain ways still work', () => {
    expect(m.eggsPerPack('UOVA 6 X 10 UOVA')).toBe(60);
    expect(m.eggsPerPack('UOVA CAT. M 6x10 UOVA')).toBe(60);
    expect(m.eggsPerPack('UOVA 2 * 15 UOVA')).toBe(30);
    expect(m.eggsPerPack('UOVA FRESCHE DA 30 UOVA')).toBe(30);
    expect(m.eggsPerPack('UOVA CAT. M X30')).toBe(30);
    expect(m.eggsPerPack('30 UOVA CAT. M')).toBe(30);
    expect(m.eggsPerPack('UOVA CAT. M')).toBe(null);
  });

  const kind = (description: string, qty = 1.0, total = 5.0) => m.classify(description, qty, total);

  test('classify: sugar in sacks is an ingredient, not packaging', () => {
    expect(kind('ZUCCHERO SACCHI DA KG 25')).toStrictEqual(['ingrediente', '']);
  });

  // 27 Nov 2026, real import: «perciasacchi» (a wheat) contains «sacch», so the flour fell through to packaging.
  test('classify: sfarinato is a flour, a real sack line is still packaging', () => {
    expect(kind('SFARINATO BIO INTEGRALE PERCIASACCHI')[0]).toBe('ingrediente');
    expect(kind('Sfarinato tipo 1 bio')[0]).toBe('ingrediente');
    expect(kind('SACCHI N.U. AMBRATI')[0]).toBe('packaging');
  });

  // 28 Nov 2026, real import: trays, jars and foil lines the reader filed as ingredients or «altro».
  test('classify: millerighe, vaschette, vaso cottura, alluminio and coprivassoi are packaging; a jar of honey is not', () => {
    for (const text of ['MILLERIGHE + FINESTRA PVC SICILIA 25X16X5', 'VASCH.CUORE NERO I DESS', 'VASO COTTURA',
      'ALLUMINIO ROT.RICAMBIO OTT', '500 COPRIVASSOI 21X31']) {
      expect(kind(text)[0], text).toBe('packaging');
    }
    expect(kind('MIELE VASO 500G')[0]).toBe('ingrediente');
  });

  // 28 Nov 2026: food in a tray is food («vasch» and «alluminio» are packaging words, the food word wins).
  test('classify: fruit and ice cream in a tray are ingredients', () => {
    for (const text of ['FRAGOLE VASCH. 250G', 'LAMPONI VASCHETTA GR 125', 'GELATO VASCHETTA 3KG', 'MIRTILLI VASCHETTA 125G']) {
      expect(kind(text)[0], text).toBe('ingrediente');
    }
  });

  test('classify: real packaging still is packaging', () => {
    expect(kind('SACCHETTI CARTA PANE')[0]).toBe('packaging');
    expect(kind('BUSTE PLASTICA')[0]).toBe('packaging');
    expect(kind('CARTA FORNO')[0]).toBe('packaging');
  });

  test('classify: beverages are resale, ready-made food is an ingredient', () => {
    expect(kind('ACQUA NATURALE 50 CL')[0]).toBe('rivendita');
    expect(kind('COCA COLA LATTINA')[0]).toBe('rivendita');
    expect(kind('CORNETTO ALLA CREMA')[0]).toBe('ingrediente');
    expect(kind('FECOLA DI PATATE')[0]).toBe('ingrediente');
  });

  // Mirrored word for word in invoice-import/tests/test_classify.py.
  test('classify: ready-made food is proposed as an ingredient, a potato peeler is packaging', () => {
    for (const text of ['CR.VUOTO 85gr* 50pz', 'PATATE FETTE 2,5kg* 4pz', 'CIPOLLE FETTE 2,5kg* 4pz',
      'PANZEROTTO CREMA 170gr* 25pz', 'PASTICCIOTTO AMARENA 110g* 30pz', 'TRECCIA NOCI 98g* 60pz']) {
      expect(kind(text)[0], text).toBe('ingrediente');
    }
    expect(kind('4 PELAPATATE ESEMPIO')[0]).toBe(NON_FOOD);
    expect(kind('LIQUIDO LAVASTOVIGLIE ESEMPIO')[0]).toBe(NON_FOOD);
    expect(kind('MICRONIZZATORE STD LT 1')[0]).toBe(NON_FOOD);
    for (const text of ['AVENA MICRONIZZATA KG 25', 'PATATE PADELLATE 2,5KG', 'PATATE SACCHETTO 2,5KG',
      'CORNETTO FANTASIA 85GR* 50PZ', 'TRECCIA ALLA BIRRA 98G* 60PZ']) {
      expect(kind(text)[0], text).toBe('ingrediente');
    }
    expect(m.cleanName('BRIOCHE mignon 35/40gr 2Kg* 55pz')).toBe('Brioche mignon');
    expect(m.cleanName('BRIOCHE mignon 35/40gr 2k* 55pz')).toBe('Brioche mignon');
    expect(m.cleanName('PATATE FETTE 4X2,5k* 4pz')).toBe('Patate fette');
  });

  // Mirrored word for word in invoice-import/tests/test_classify.py.
  test('pack parsing: a carton weight is not multiplied by its piece count', () => {
    checkPack('BRIOCHE mignon 35/40gr 2Kg* 55pz', 2, 'kg');
    checkPack('ESEMPIO 85gr 5Kg* 60pz', 5, 'kg');
    checkPack('ESEMPIO 35/40gr 2Kg* 6pz', 2, 'kg', 6);
    checkPack('PATATE 2,5kg* 4pz', 2.5, 'kg', 4);
    checkPack('PASTA 85gr* 50pz', 85, 'g', 50);
  });

  // Mirrored word for word in invoice-import/tests/test_classify.py.
  test('pack parsing: the count first, then grams each — sachets, never one 4 g pack', () => {
    checkPack('9014 Vergn zucchero bianco bustina 2000x4g', 4, 'g', 2000);
    checkPack('9164 Vergn zucchero grezzo bustina 1000x4g', 4, 'g', 1000);
    checkPack('542 Vergn caps FAP ginseng dolce 50x6,5g', 6.5, 'g', 50);
    checkPack('SO-FOR P.FIL SOL 5X 1KG', 1, 'kg', null); // kilos are not read count first
    checkPack('ZUCCHERO BUSTINA 1x4g', 4, 'g', null);
  });

  // Mirrored word for word in invoice-import/tests/test_classify.py.
  test('pieces: a count written as pieces next to grams of one piece', () => {
    const pieces = (text: string) => m.piecesOf(text);
    expect(pieces('SG.CR.1980 PF VUOTO 85gr* 50pz')).toStrictEqual({ count: 50, size: 85 });
    expect(pieces('CORNETTO RE BORBONE PZ.50 GR.85')).toStrictEqual({ count: 50, size: 85 });
    expect(pieces('CORNETTO RE BORBONE CEREALI GR.85X50P')).toStrictEqual({ count: 50, size: 85 });
    expect(pieces("PA Arancini BUFFET Ragu' 50gr* 150pz")).toStrictEqual({ count: 150, size: 50 });
    // The carton whose pieces add up to its weight: each piece is the carton shared out.
    expect(pieces('MI GRAFFA mignon 35/40gr 2Kg* 55pz')).toStrictEqual({ count: 55, size: 36.4 });
    expect(pieces('BRIOCHE mignon 35/40gr 2k* 55pz')).toStrictEqual({ count: 55, size: 36.4 });
    expect(pieces('ESEMPIO 85gr 5Kg* 60pz')).toStrictEqual({ count: 60, size: 83.3 });
    // Not pieces: kilos, no «pz», too heavy, no count, eggs.
    for (const text of [
      'DR CIPOLLE FETTE 2,5kg* 4pz', 'PATATE DIPPING STREEPS LW KG.2.5X4', 'SANTA LUCIA TRIS G 100X3 FLASH',
      'TONNO gr.60X6 OO MARE APERTO', '9014 Vergn zucchero bianco bustina 2000x4g', '99715 PULY CAF PLUS POLVERE G 570 (X12PZ)',
      'ESEMPIO 35/40gr 2Kg* 6pz', 'BRIOCHE 37,5gr 2Kg* 55pz', 'CORNETTI SFUSI 10 PZ', 'UOVA FRESCHE DA 30 PZ', 'PASTA 85gr* 1pz', '',
    ]) expect(pieces(text), text).toBe(null);
  });

  // Mirrored word for word in invoice-import/tests/test_classify.py.
  test('pack parsing: a bare K before the star is a kilo, nowhere else', () => {
    checkPack('PATATE FETTE 4X2,5k*    4pz', 2.5, 'kg', 4);
    checkPack('PANZEROTTI MIGNON2.5k*    1pz', 2.5, 'kg', 1);
    checkPack('BRIOCHE mignon 35/40gr 2k* 55pz', 2, 'kg');
    checkPack('SALAME 1/2k* 4pz', 0.5, 'kg', 4);
    checkPack('ART123K*5 FARINA KG 25', 25, 'kg');
    checkPack('PANINI 30GR 2KG*50PZ', 2, 'kg', 50);
    expect(m.parsePack('SERIE 5KX2')).toBeNull();
    expect(m.parsePack('T65K*10 FARINA')).toBeNull();
  });

  // Mirrored word for word in invoice-import/tests/test_classify.py.
  test('classify: bar, shelf and non-food goods are not ingredients', () => {
    for (const text of ['YOG. GR.125X2 FRAGOLA', 'KEFIR GR.150 FRAGOLA', 'DOLCIFICANTE PZ.150',
      'CAPS BAR DECAFF 7GX80', "CAFFE'CIALDEX15 ESEMPIO"]) {
      expect(kind(text)[0], text).toBe('rivendita');
    }
    // 28 Nov 2026: aluminium and tray covers are packaging in the port too.
    for (const text of ['ROT. ALLUMINIO KG 1 CM. 33', '500 COPRIVASSOI 18X24']) {
      expect(kind(text)[0], text).toBe('packaging');
    }
    for (const text of ['SET GREMBIULE PASTICCERIA', 'PALETTE BAMBOO 50X200',
      '100 CARTE PIZZO D35', 'SHOPPER BIO 35X10X65',
      'BORSA SPESA 45X37', 'ECO BAGS ROSSO SMALL', 'CARAFFA GRADUATA 2 LT',
      'COPPETTA CONICA CM 20', 'L2 ANTICALCARE ESEMPIO', 'DETERSIVO PAVIMENTI 5 L',
      'PENNELLO 60MM', 'ASCIUGAMANI RIPIEGATI', 'GUANTI NITRILE M', 'PADEL ALLUMINIO 24CM', 'PADEL ALLUMINIO ANTIAD 24CM', 'DETERSIVO VASCHE']) {
      expect(kind(text)[0], text).toBe(NON_FOOD);
    }
    // Food words still win, and a word inside another word is not the keyword.
    for (const text of ['OLIO EVO ML10X102', 'ZUCCHERO BUSTINA 4G', 'PAN DI SPUGNA KG 1', 'PEPERONI CAPSICUM']) {
      expect(kind(text)[0], text).toBe('ingrediente');
    }
  });

  test('classify: a food word glued to an accented letter is a different word, as in Python', () => {
    expect(kind('SALÈ BUSTE')[0]).toBe('packaging'); // «salè» is not the food word «sale»
    expect(kind('SALE GROSSO')[0]).toBe('ingrediente');
    expect(kind('ACQUÀ MINERALE')[0]).toBe('ingrediente'); // «acquà» is not «acqua»: not resale
    expect(kind('MANDORLE PELATE')[0]).toBe('ingrediente');
  });

  test('classify: noise and costs are excluded', () => {
    expect(m.classify('LOTTO 12345', null, null)).toStrictEqual(['excluded', 'info-line']);
    expect(m.classify('', 1, 5)).toStrictEqual(['excluded', 'info-line']);
    expect(m.classify('OFFERTA SPECIALE', 1, 5)).toStrictEqual(['excluded', 'info-line']);
    expect(m.classify('DESCRIZIONE QUALSIASI', 0, 0)).toStrictEqual(['excluded', 'info-line']);
    expect(m.classify('SPESE DI TRASPORTO', 1, 5)).toStrictEqual(['excluded', 'costs']);
    expect(m.classify('INCASSO CONTRASSEGNO', 1, 5)).toStrictEqual(['excluded', 'costs']);
  });

  test('classify: a discount line without a product', () => {
    expect(m.isUnattributedDiscount('SCONTO COMMERCIALE', null, -3.0)).toBe(true);
    expect(m.isUnattributedDiscount('QUALCOSA', null, -3.0)).toBe(true);
    expect(m.isUnattributedDiscount('FARINA', 5, -3.0)).toBe(false);
    expect(m.isUnattributedDiscount('FARINA', null, 3.0)).toBe(false);
    expect(m.isUnattributedDiscount('SCONTO SU FARINA', 5, -3.0)).toBe(true);
  });

  test('the normalised name', () => {
    expect(m.normaliseName('*Crème  brûlée {LOTTO 55 SCAD. 01/27}')).toBe('creme brulee');
    expect(m.normaliseName('FARINA T.00 / KG-25')).toBe('farina t 00 kg 25');
    expect(m.normaliseName('Perché è così_così')).toBe('perche e cosi cosi');
  });

  test('the key prefers the article code', () => {
    expect(m.productKey('IT1', 'F00-25', 'FARINA')).toBe('IT1|code:F00-25');
    expect(m.productKey('IT1', ' ', 'Farina {x}')).toBe('IT1|name:farina');
  });

  test('lot text does not change the key', () => {
    expect(m.productKey('IT1', '', 'BURRO {LOTTO 1}')).toBe(m.productKey('IT1', '', 'BURRO {LOTTO 2}'));
  });

  test('the proposed name', () => {
    expect(m.cleanName('ZUCCHERO SACCHI DA KG 25')).toBe('Zucchero');
    expect(m.cleanName('FARINA TIPO 00 SACCO KG 25', 'F00-25')).toBe('Farina tipo 00');
    expect(m.cleanName('*PASSATA 2,5kg* 4pz {LOTTO 7}')).toBe('Passata');
    expect(m.cleanName('OLIO EXTRA VERGINE LT 5')).toBe('Olio extra vergine');
    expect(m.cleanName('KG 25')).toBe('Kg 25');
    expect(m.cleanName('FARINA TIPO 00 F00-25 SACCO KG 25', 'F00-25')).toBe('Farina tipo 00');
    expect(m.cleanName('ÈLITE PASTA')).toBe('Èlite pasta');
  });

  test('the pack word', () => {
    expect(m.packWord('ZUCCHERO SACCHI DA KG 25')).toBe('sacco');
    expect(m.packWord('PASSATA BUSTE')).toBe('busta');
    expect(m.packWord('OLIO LATTA LT 5')).toBe('latta');
    expect(m.packWord('LATTE INTERO')).toBe('');
    expect(m.packWord('FARINA')).toBe('');
  });

  // ── Added ──────────────────────────────────────────────────────────────────

  test('the name on the invoice keeps case and punctuation, losing only the lot blocks and extra spaces', () => {
    expect(m.invoiceNameOf('  Farina  T.00 {LOTTO 5}  KG 25 ')).toBe('Farina T.00 KG 25');
    expect(m.invoiceNameOf(null)).toBe('');
    expect(m.invoiceNameOf(undefined)).toBe('');
  });
});

// ⚠️ MISE 2 ONLY (14 Nov 2026): the deliberate differences from the frozen current app, run against the port alone.
describe('Mise 2 only: non-food, soft drinks and the bare «1/2» of a drink', () => {
  const kind = (text: string) => ported.classify(text, 1, 1.0);

  test('real packaging stays packaging; tools, clothing and cleaning are «altro»', () => {
    for (const text of ['SACCHETTI CARTA PANE', 'BUSTE PLASTICA', 'CARTA FORNO', 'VASCHETTE ALLUMINIO NO']) {
      expect(kind(text)[0], text).toBe('packaging');
    }
    for (const text of ['DETERSIVO PAVIMENTI 5 L', 'GUANTI NITRILE M', 'SET GREMBIULE PASTICCERIA', '4 PELAPATATE ESEMPIO',
      'LIQUIDO LAVASTOVIGLIE ESEMPIO', 'MICRONIZZATORE STD LT 1', 'SGRASSATORE SPRAY ML 750']) {
      expect(kind(text)[0], text).toBe('altro');
    }
    // Food words still win.
    expect(kind('ZUCCHERO BUSTINA 4G')[0]).toBe('ingrediente');
  });

  test('soft drinks are resale (real lines once proposed as ingredients)', () => {
    for (const text of ['LIMONATA TOM LATTINA CL 33X24', 'TONICA SCHWEPPES LEMON CL 18X24', 'GASSOSA BOTTIGLIA CL 27X24',
      'SPUMA BIONDA CL 25X24', 'CEDRATA TASSONI CL 18X24', 'GINGER BEER CL 20X24']) {
      expect(kind(text)[0], text).toBe('rivendita');
      expect(legacy.classify(text, 1, 1.0)[0], `${text}: the frozen current app`).toBe('ingrediente');
    }
    // A food word still wins over a drink word.
    expect(kind('LATTE SPUMA LT 1')[0]).toBe('ingrediente');
  });

  test('the soft-drink words are whole words: candied ginger and sparkling wine are not soft drinks', () => {
    expect(kind('GINGER CANDITO KG 1')[0]).toBe('ingrediente');
    expect(kind('GINGERINO ESEMPIO')[0]).toBe('rivendita');
    expect(kind('GINGER ALE CL 20X24')[0]).toBe('rivendita');
    expect(kind('GINGER BEER CL 20X24')[0]).toBe('rivendita');
    expect(kind('TONICA SCHWEPPES CL 18X24')[0]).toBe('rivendita');
    // «spuma» is no longer found inside «spumante» (it is the same class as in the frozen current app).
    expect(kind('SPUMANTE BRUT ESEMPIO CL 75')[0]).toBe('ingrediente');
    expect(legacy.classify('SPUMANTE BRUT ESEMPIO CL 75', 1, 1.0)[0]).toBe('ingrediente');
    expect(kind('TONICHETTO ESEMPIO')[0]).toBe('ingrediente');
  });

  test('«1/2X12» on a drink is half a litre, twelve bottles; «LT 1/2X24» too (it read as one litre)', () => {
    expect(ported.parsePack('ACQUA SABRINELLA NAT 1/2X12')).toStrictEqual(ported.packInfo(0.5, 'l', 12));
    expect(ported.parsePack('ACQUA VERA NAT.1/2X24')).toStrictEqual(ported.packInfo(0.5, 'l', 24));
    expect(ported.parsePack('ACQUA VERA LT 1/2X24')).toStrictEqual(ported.packInfo(0.5, 'l', 24));
    expect(legacy.parsePack('ACQUA SABRINELLA NAT 1/2X12'), 'the frozen current app does not read it').toBeNull();
    expect(legacy.parsePack('ACQUA VERA LT 1/2X24'), 'the frozen current app reads one litre').toStrictEqual(legacy.packInfo(1, 'l', null));
    // Only on a drink: elsewhere a bare fraction says nothing certain.
    expect(ported.parsePack('TOVAGLIOLI 1/2X12')).toBeNull();
    // Never inside a longer number.
    expect(ported.parsePack('ACQUA NAT 11/2X12')).toBeNull();
  });

  test('«1 1/2X6» on a drink is a litre and a half, six bottles (it read half a litre); «0/2» is still no size', () => {
    expect(ported.parsePack('ACQUA NAT 1 1/2X6')).toStrictEqual(ported.packInfo(1.5, 'l', 6));
    expect(ported.parsePack('ACQUA NAT. 2  1/2X6')).toStrictEqual(ported.packInfo(2.5, 'l', 6));
    expect(ported.parsePack('ACQUA NAT 1/2X6')).toStrictEqual(ported.packInfo(0.5, 'l', 6));
    expect(ported.parsePack('ACQUA NAT 0/2X6')).toStrictEqual(ported.packInfo(0, 'l', 6));
    expect(ported.parsePack('ACQUA NAT 1 0/2X6')).toStrictEqual(ported.packInfo(1, 'l', 6));
    // A decimal in front is not a whole part.
    expect(ported.parsePack('ACQUA NAT 1,1 1/2X6')).toStrictEqual(ported.packInfo(0.5, 'l', 6));
  });

  test('«CL» above 100 on a drink is millilitres («CL 200X24» is 200 ml); up to 100 it stays centilitres', () => {
    for (const [text, ml] of [
      ['SUCCO BRAND PERA CL 200X24', 200], ['SUCCO BRAND CL 250X24', 250], ['THE BRAND LIMONE CL 400X12', 400],
      ['SUCCO BRAND CL 33X24', 330], ['SUCCO BRAND CL 66X12', 660], ['SUCCO BRAND CL 100X6', 1000], ['SUCCO BRAND 200 CL', 200],
    ] as const) {
      expect(ported.parsePack(text)?.size, text).toBe(ml);
      expect(ported.parsePack(text)?.unit, text).toBe('ml');
    }
    expect(ported.parsePack('SUCCO BRAND CL 200X24')).toStrictEqual(ported.packInfo(200, 'ml', 24));
    expect(legacy.parsePack('SUCCO BRAND CL 200X24'), 'the frozen current app reads two litres').toStrictEqual(legacy.packInfo(2000, 'ml', 24));
    // A line that is not a drink reads CL as before.
    expect(ported.parsePack('CREMA BRAND CL 200X24')).toStrictEqual(legacy.parsePack('CREMA BRAND CL 200X24'));
    expect(ported.parsePack('CREMA BRAND CL 200X24')).toStrictEqual(ported.packInfo(2000, 'ml', 24));
  });

  // ── 13 Dec 2026: what a real year of invoices showed the reader got wrong. Every line below is INVENTED. ──
  test('bills that are not goods are excluded as costs, at the start of the line only', () => {
    for (const text of ['CONTRIBUTO CONAI CARTA', 'COMPONENTE UI9 ESEMPIO', 'CANONE MENSILE ESEMPIO', 'QUOTA FISSA POTENZA',
      'ACCISE ENERGIA', 'DEPOSITO CAUZIONALE FUSTI', 'MANODOPERA INTERVENTO', 'DIRITTO DI CHIAMATA', 'SERVIZIO IDRICO', 'BUONI PASTO ESEMPIO',
      'RICARICA SIM ESEMPIO']) {
      expect(kind(text), text).toStrictEqual(['excluded', 'costs']);
    }
    expect(kind('SHOPPER MEDIA CONTRIBUTO CONAI ASSOLTO')[0]).toBe('altro');
    expect(kind('SERVIZIO PIATTI')[0]).not.toBe('excluded');
    expect(kind('RICARICA SIFONE')[0]).not.toBe('excluded');
  });

  test('packaging words win over a food word; the shape words count only at the start of the line', () => {
    for (const text of ['PORTA COLOMBA MIS 20,5X30X15 G.ESEMPIO', 'SCATOLA TORTA PANNA 30X30X12', 'PIROTTINI CIOCCOLATO', 'PIROTT. ESEMPIO BASSO', 'CONT.ALLUM.R60G', 'LACCETTI ESEMPIO',
      'NASTRO ESEMPIO', 'TOVAGLIOLI ESEMPIO', 'CANNUCCE ESEMPIO', '2 VASSOI ORO', 'CESTE ESEMPIO', 'FORCHETTE ESEMPIO', 'PIATTI CARTA ESEMPIO',
      '500 SCATOLE ESEMPIO']) {
      expect(kind(text)[0], text).toBe('packaging');
    }
    for (const text of ['TONNO SCATOLA', 'LASAGNE VASSOIO', 'CESTINI DI FROLLA', 'COLOMBA KG 1', 'BISCOTTI IN SCATOLA 500G', 'PIATTI PRONTI ESEMPIO',
      'BIRRA NASTRO AZZURRO CL 33X24']) {
      expect(kind(text)[0], text).not.toBe('packaging');
    }
    expect(kind('BISCOTTI IN SCATOLA 500G')[0]).toBe('ingrediente');
  });

  test('cleaning and personal-care goods are «altro»; a bare «gel», sponge cake and cleaned squid are not', () => {
    for (const text of ['GUANTI BLACK NITRO M', 'SPUGNE ABRASIVE', 'DEODORANTE ESEMPIO', 'SHAMPOO ESEMPIO', 'BAGNOSCHIUMA ESEMPIO', 'DETERGENTE ESEMPIO',
      'REPELLENTE ESEMPIO', 'OMBRELLONE ESEMPIO', 'SACCAPOCHE ESEMPIO', 'PULY ESEMPIO', 'PUL. ESEMPIO', 'GRIGLIA ESEMPIO']) {
      expect(kind(text)[0], text).toBe('altro');
    }
    for (const text of ['PAN DI SPUGNA KG 1', 'CALAMARI PUL. KG 1', 'POLLO GRIGLIA', 'GEL ESEMPIO']) {
      expect(kind(text)[0], text).toBe('ingrediente');
    }
  });

  test('food words the list lacked, and drinks that look like food', () => {
    expect(kind('PASTA DI PERCIASACCHI 500G')[0]).toBe('ingrediente');
    expect(kind('SPALLA COTTA SGRASSATA KG 4')[0]).toBe('ingrediente');
    expect(kind('SETTEVELI ESEMPIO')[0]).toBe('ingrediente');
    expect(kind('SGRASSATORE SPRAY ML 750')[0]).toBe('altro');
    expect(kind('SUCCO MIRTILLO ESEMPIO CL 20X24')[0]).toBe('rivendita');
    expect(kind('SUCCHI ESEMPIO')[0]).toBe('rivendita');
    expect(kind('COCA-COLA ESEMPIO')[0]).toBe('rivendita');
    expect(kind('COCA.COLA PROVA')[0]).toBe('rivendita');
    expect(kind('FRAGOLE AL SUCCO')[0], 'a food word still wins when «succo» is not at the start').toBe('ingrediente');
    expect(kind('ACQUA NATURALE LT 1,5X6')[0]).toBe('rivendita');
  });

  test('a box size is not a weight, unless a real unit follows or precedes it', () => {
    expect(ported.parsePack('PORTA COLOMBA MIS 20,5X30X15 G.ESEMPIO')).toBeNull();
    expect(ported.parsePack('SCATOLA TORTA PANNA 30X30X12')).toBeNull();
    expect(ported.parsePack('SCATOLA 33X33X5')).toBeNull();
    expect(ported.parsePack('BURRO 6X4X100G')).toStrictEqual(ported.packInfo(100, 'g', 4));
    expect(ported.parsePack('ACQUA NATURALE LT 1,5X6')).toStrictEqual(ported.packInfo(1.5, 'l', 6));
    expect(ported.parsePack('ZUCCHERO BUSTINA 1x4g')).toStrictEqual(ported.packInfo(4, 'g', null));
    // A box size that is not followed by a unit leaves the line's own weight alone.
    expect(ported.parsePack('SCATOLA 30X30X12 500G')).toStrictEqual(ported.packInfo(500, 'g', null));
  });

  test('no food word and no weight but a box size: packaging', () => {
    expect(kind('PORTA TORTA ESEMPIO 30X30X5')[0]).toBe('packaging');
    expect(kind('PRODOTTO ESEMPIO 20X30')[0]).toBe('ingrediente');
    expect(kind('BURRO 6X4X100G')[0]).toBe('ingrediente');
  });

  test('«CL.75» is 750 ml; one digit is no size', () => {
    expect(ported.parsePack('BIRRA ESEMPIO CL.75')).toStrictEqual(ported.packInfo(750, 'ml', null));
    expect(ported.parsePack('BIRRA ESEMPIO CL 33')).toStrictEqual(ported.packInfo(330, 'ml', null));
    expect(ported.parsePack('ESEMPIO CL.5')).toBeNull();
  });

  test('a box size is taken out only when no real unit follows it (spaces and a trailing «G» too)', () => {
    for (const text of ['BURRO 6X4X100G PANETTI', 'BURRO 6X4X100 G', 'WURSTEL 4X25X100G CONF.', 'TONNO ESEMPIO 3X80X24 GR']) {
      expect(ported.parsePack(text), text).not.toBeNull();
      expect(kind(text)[0], text).toBe('ingrediente');
    }
    expect(ported.parsePack('TONNO ESEMPIO 3X80X24 GR')).toStrictEqual(ported.packInfo(24, 'g', 80));
    expect(ported.parsePack('SCATOLA 30 X 30 X 12 G.ESEMPIO')).toBeNull();
    expect(kind('SCATOLA 30 X 30 X 12 G.ESEMPIO')[0]).toBe('packaging');
  });

  test('the start-of-line shape words give way to a real weight; «spugna» and «griglia» to a food word', () => {
    for (const text of ['SCATOLA CIOCCOLATINI KG 1', 'VASSOIO CORNETTI MISTI KG 2', 'CESTA FRAGOLE KG 2', 'SCATOLETTE ESEMPIO 3X80G', 'SPUGNA AL CACAO KG 1',
      'GRIGLIATE ESEMPIO KG 2', 'CIALDE ESEMPIO 2,5X10', 'DISCHI PIZZA 30X40X2']) {
      expect(kind(text)[0], text).toBe('ingrediente');
    }
    expect(kind('SCATOLA TORTA PANNA 30X30X12')[0]).toBe('packaging');
    expect(kind('BASE ESEMPIO 30X30X5')[0]).toBe('packaging');
    expect(kind('SPUGNA ESEMPIO')[0]).toBe('altro');
    expect(kind('DEODORANTE ESEMPIO')[0]).toBe('altro');
    expect(kind('BIRRA NASTRO AZZURRO ESEMPIO CL 33X24')[0]).toBe('rivendita');
  });
});
