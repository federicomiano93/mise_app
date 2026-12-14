// Unit tests for the pure half of the recipe export (P15 — the owner cannot read a PDF's internals, so these pin
// what he would see: one page, every row, dots that never touch the words, numbers that stay exact), run against
// BOTH implementations: the TypeScript port in shared/ and js/recipe-export.js, which the live app uses today.
// Ported from tests/recipe-export.test.mjs, tests/catalogue-export-model.test.mjs and the export-error tests of
// tests/recipe-export-wiring.test.mjs; the two must stay equal until the switch to Mise 2.
//
// recipe-export.ts is a PARTIAL port, so parity.spec.ts does not pair it: the original also exports
// `buildPdfBlob` and `buildXlsxBlob` (they load the vendored libraries, which belong to the app), and the port
// adds `LIBRARY_ERROR` and `libraryError` (private to the original's loader). The last block of this file stands
// in for what pairing would have checked: the same names, constants, frozen-ness and function shapes.
//
// PORTED from tests/recipe-export.test.mjs: every test that does not build a real file (the layout, the names,
// the sheet description, the rows). NOT PORTED: 'a real PDF…' and 'a real .xlsx…' (they run `buildPdfBlob` /
// `buildXlsxBlob`; the app's own spec builds the files through the libraries it loads).
// PORTED from tests/catalogue-export-model.test.mjs: the kg / litre decimal tests, with the rows written out by
// hand where the original builds them with `exportModelOf` / `scaleCatalogue` (catalogue-model, not ported yet).
// From tests/recipe-export-wiring.test.mjs: the two export-error tests.
//
// Fake recipe names only — the repo is public (tests/fixtures/recipe-export-fixtures.mjs).

import { describe, expect, test } from 'vitest';
import * as ported from './recipe-export';
import * as legacyJs from '../../js/recipe-export.js';
import { jsPDF } from '../../js/vendor/jspdf.esm.js';
import { SIX, TRAYS, LONG_ROW, SIXTY, AWKWARD_NAME, MIXED, MIXED_DRIFT, ONLY_PIECES } from '../../tests/fixtures/recipe-export-fixtures.mjs';

const legacy = legacyJs as unknown as typeof ported;

// The fixtures are plain data in two row shapes: they are handed to functions that read ANY value.
type Loose = any;

describe.each([
  ['shared/ (TypeScript)', ported],
  ['js/ (current app)', legacy],
] as const)('%s', (_name, m) => {
  const {
    exportTitle, exportFileName, rowText, pdfLayout, rowTextOf, exportRow, pdfSafe, pdfMeasurer, sheetNameOf, xlsxSheet,
    exportErrorKey, exportErrorCode, PAGE_W, PAGE_H,
  } = m;

  const doc = new (jsPDF as Loose)({ unit: 'pt', format: 'a4' });
  // The width of what a Tj really draws: no kerning (see pdfMeasurer).
  const measure = pdfMeasurer(doc);
  // Written out here too, so the test does not trust the code it checks.
  const drawnWidth = (text: string, size: number, bold: boolean): number => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    return [...text].reduce((w, ch) => w + (doc.getTextWidth(ch) as number), 0);
  };
  const layoutOf = (model: Loose): ported.PdfLayout => pdfLayout({
    title: exportTitle(model),
    rows: model.rows.map((r: Loose) => ({ name: r.name, text: rowText(r.grams) })),
  }, measure);
  const EPS = 1e-6;
  // ⚠️ The first row sits at 158 in Mise 2 (FIRST_ROW_GAP 88, the owner's decision of 16 Nov 2026) and at 118 in js/, so a list keeps
  // the 30 pt leading up to 21 rows in Mise 2 and 23 in js/.
  const isPort = m === ported;
  const FIRST_ROW_Y = isPort ? 158 : 118;
  const ROWS_AT_30 = isPort ? 21 : 23;

  test('title: the recipe\'s name only, with trays and with a total; the file name keeps both', () => {
    expect(exportTitle(TRAYS)).toBe('Pizza di prova');
    expect(exportTitle(SIX)).toBe('Impasto di prova');
    expect(exportTitle({ name: undefined, trays: 2, totalG: 5, rows: [] })).toBe('');
    expect(exportFileName(TRAYS, 'pdf')).toBe('Pizza_di_prova_x3.pdf');
    expect(exportFileName(SIX, 'xlsx')).toBe('Impasto_di_prova_24000g.xlsx');
  });

  test('file name: trays or grams, unsafe characters gone, spaces become underscores', () => {
    expect(exportFileName(TRAYS, 'pdf')).toBe('Pizza_di_prova_x3.pdf');
    expect(exportFileName({ name: 'Focaccia', trays: 0, totalG: 24000, rows: [] }, 'xlsx')).toBe('Focaccia_24000g.xlsx');
    expect(exportFileName(AWKWARD_NAME, 'pdf')).toBe('Focaccia_piùmeno_prova_1000g.pdf');
    expect(exportFileName({ name: ' \\/:*?"<>| ', trays: 2, totalG: 5, rows: [] }, 'pdf')).toBe('recipe_x2.pdf');
    expect(exportFileName({ name: 'a\u0007b\n c', trays: 0, totalG: 5, rows: [] }, 'pdf')).toBe('ab_c_5g.pdf');
  });

  test('row text is what the result card shows: rounded grams, recipe order kept', () => {
    expect(rowText(14400.4)).toBe('14400 g');
    expect(rowText(8640.5)).toBe('8641 g');
    expect(rowText(0)).toBe('0 g');
    const { items } = layoutOf(SIX);
    const first = items[0];
    const weights = items.filter(i => i.bold && i !== first).map(i => i.text);
    expect(weights).toStrictEqual(SIX.rows.map((r: Loose) => rowText(r.grams)));
    const names = items.filter(i => !i.bold && !/^\.+$/.test(i.text)).map(i => i.text);
    expect(names).toStrictEqual(SIX.rows.map((r: Loose) => r.name));
  });

  test('pdfSafe keeps Italian accents and typographic quotes, replaces what Helvetica cannot draw', () => {
    expect(pdfSafe('Più è ’buono’ — “sì” €')).toBe('Più è ’buono’ — “sì” €');
    expect(pdfSafe('Farina 全 ✓')).toBe('Farina ? ?');
  });

  const NAME_X = (PAGE_W - 300) / 2;
  const WEIGHT_RIGHT = NAME_X + 300;

  function checkGeometry(model: Loose): ported.PdfLayout {
    const lay = layoutOf(model);
    const [title, ...rest] = lay.items as [ported.PdfItem, ...ported.PdfItem[]];
    const firstRest = rest[0] as ported.PdfItem;
    expect(title.x >= -EPS && title.x + measure(title.text, title.size, true) <= PAGE_W + EPS, 'title inside the page').toBe(true);
    expect(lay.titleSize >= 14 && lay.fontSize >= 6).toBe(true);
    const gap = measure(' ', lay.fontSize, false);
    for (let i = 0; i < model.rows.length; i++) {
      const row = rest.filter(it => Math.abs(it.y - (firstRest.y + i * lay.leading)) < EPS);
      const name = row.find(it => Math.abs(it.x - NAME_X) < EPS);
      const weight = row.find(it => it.bold);
      const dots = row.find(it => /^\.+$/.test(it.text));
      if (!name || !weight || !dots) throw new Error(`row ${i} has no name, dots or weight`);
      expect(dots.text.length >= 3, `row ${i} keeps at least three dots`).toBe(true);
      const nameEnd = name.x + measure(name.text, name.size, false);
      const dotsEnd = dots.x + measure(dots.text, dots.size, false);
      const weightEnd = weight.x + measure(weight.text, weight.size, true);
      expect(name.x >= NAME_X - EPS && weightEnd <= WEIGHT_RIGHT + EPS, `row ${i} inside the 300 pt block`).toBe(true);
      expect(nameEnd + gap <= dots.x + EPS, `row ${i}: name then a gap then dots`).toBe(true);
      expect(dotsEnd + gap <= weight.x + EPS, `row ${i}: dots then a gap then the weight`).toBe(true);
      expect(Math.abs(weightEnd - WEIGHT_RIGHT) < 1e-6, `row ${i}: weight right-aligned at the block's right edge`).toBe(true);
    }
    return lay;
  }

  test('layout of a normal recipe: 20 pt rows, 30 pt apart, title at 70, the first row under it, a 300 pt block centred', () => {
    const lay = checkGeometry(SIX);
    expect(Math.abs(NAME_X - 147.64) < 0.01 && Math.abs(WEIGHT_RIGHT - 447.64) < 0.01).toBe(true);
    expect((lay.items[0] as ported.PdfItem).y).toBe(70);
    expect((lay.items[0] as ported.PdfItem).size).toBe(28);
    expect((lay.items[1] as ported.PdfItem).y).toBe(FIRST_ROW_Y);
    expect(lay.fontSize <= 20 && lay.fontSize >= 9).toBe(true);
    expect(lay.leading).toBe(30);
    const names = lay.items.filter(i => !i.bold && !/^\.+$/.test(i.text));
    expect(names.every(i => Math.abs(i.x - 147.64) < 0.01)).toBe(true);
    const weights = lay.items.slice(1).filter(i => i.bold);
    expect(weights.every(i => Math.abs(i.x + measure(i.text, i.size, true) - 447.64) < 0.01)).toBe(true);
  });

  test('a long list still keeps the 30 pt leading, and a long name never overflows the block', () => {
    const rows = Array.from({ length: ROWS_AT_30 }, (_, i) => ({ name: `Ingrediente di prova ${i + 1}`, grams: 100 + i }));
    const lay = checkGeometry({ ...SIX, rows });
    expect(lay.leading).toBe(30);
    checkGeometry(LONG_ROW);
  });

  test('layout with a long name: the whole list shrinks to one size and every row keeps its dots', () => {
    const lay = checkGeometry(LONG_ROW);
    expect(lay.fontSize >= 9 && lay.fontSize < 20).toBe(true);
    expect(lay.items.some(i => i.text.endsWith('…')), 'nothing is cut while it fits at 9 pt').toBe(false);
  });

  test('a name too long even at 9 pt is cut with «…», never pushed into the weight', () => {
    const huge = { ...SIX, rows: [...SIX.rows, { name: 'Confettura di ciliegie della prova lunghissima '.repeat(4), grams: 1500 }] };
    const lay = checkGeometry(huge);
    expect(lay.fontSize).toBe(9);
    expect(lay.items.filter(i => i.text.endsWith('…')).length).toBe(1);
  });

  test('names that kern badly are measured as drawn, so the gap before the dots survives (also truncated at 9 pt)', () => {
    const names = ['Torta Tyrolese di prova', 'Yogurt AVVolto', 'Torta Tyrolese di prova '.repeat(6), 'Yogurt AVVolto To Ty '.repeat(6)];
    // The two measures really differ for these names, or the test would prove nothing.
    doc.setFont('helvetica', 'normal'); doc.setFontSize(19);
    expect(doc.getTextWidth('Yogurt AVVolto') !== drawnWidth('Yogurt AVVolto', 19, false), 'kerning is present in getTextWidth').toBe(true);
    const kerned = { ...SIX, rows: names.map((name, i) => ({ name, grams: 1000 + i })) };
    const lay = layoutOf(kerned);
    expect(lay.fontSize).toBe(9);
    const rows = lay.items.slice(1);
    const firstY = (rows[0] as ported.PdfItem).y;
    for (let i = 0; i < names.length; i++) {
      const y = firstY + i * lay.leading;
      const row = rows.filter(it => Math.abs(it.y - y) < EPS);
      const name = row.find(it => Math.abs(it.x - NAME_X) < EPS);
      const dots = row.find(it => /^\.+$/.test(it.text));
      if (!name || !dots) throw new Error(`row ${i} has no name or dots`);
      const gap = drawnWidth(' ', 9, false);
      expect(name.x + drawnWidth(name.text, 9, false) + gap <= dots.x + EPS, `row ${i}: drawn name + gap reaches the dots`).toBe(true);
      expect(dots.text.length >= 3).toBe(true);
    }
  });

  test('file and sheet names: the fallback words come from the caller; unusable sheet names fall back', () => {
    expect(exportFileName({ name: '///', trays: 0, totalG: 5, rows: [] }, 'pdf', 'ricetta')).toBe('ricetta_5g.pdf');
    expect(sheetNameOf('', 'Ricetta')).toBe('Ricetta');
    expect(sheetNameOf("'Torta'", 'R')).toBe('Torta');
    expect(sheetNameOf('’Torta’', 'R')).toBe('Torta');
    expect(sheetNameOf("'", 'R')).toBe('R');
    expect(sheetNameOf('History', 'R')).toBe('R');
    expect(sheetNameOf(' hIsToRy ', 'R')).toBe('R');
    expect(sheetNameOf('History of bread', 'R')).toBe('History of bread');
    expect(sheetNameOf("Torta di mele e cannella della nonna'", 'R')).toBe('Torta di mele e cannella della');
  });

  test('layout of 60 rows fits one page with the bottom margin, one size for all rows', () => {
    const lay = checkGeometry(SIXTY);
    const lastY = Math.max(...lay.items.map(i => i.y));
    expect(lastY <= PAGE_H - 60 + EPS, `last baseline ${lastY}`).toBe(true);
    expect(lay.fontSize >= 6 && lay.fontSize < 20).toBe(true);
    expect(lay.leading >= 1.25 * lay.fontSize - EPS).toBe(true);
    expect(new Set(lay.items.slice(1).map(i => i.size)).size).toBe(1);
  });

  test('a long title shrinks to fit, then is cut, and stays centred inside the page', () => {
    const long = { ...SIX, name: 'Impasto di prova '.repeat(12) };
    const lay = layoutOf(long);
    const title = lay.items[0] as ported.PdfItem;
    expect(measure(title.text, title.size, true) <= 483 + EPS).toBe(true);
    expect(title.text.endsWith('…') && lay.titleSize === 14).toBe(true);
  });

  test('xlsxSheet: merged bold title, exact numbers, a SUM formula on the last row', () => {
    const { data, options } = xlsxSheet({ title: 'T', name: 'A/B:[x]', rows: SIX.rows, totalLabel: 'Total' });
    const cell = (r: number, c: number): Loose => (data[r] as Loose)[c];
    expect(cell(0, 0).columnSpan).toBe(2);
    expect(cell(0, 0).fontWeight).toBe('bold');
    expect(cell(0, 1)).toBeNull();
    expect(data[1]).toStrictEqual([]);
    expect(cell(2, 1).value).toBe(14400.4);
    expect(data.length).toBe(2 + SIX.rows.length + 1);
    expect(cell(data.length - 1, 1).value).toBe(`SUM(B3:B${SIX.rows.length + 2})`);
    expect(options.sheet).toBe('ABx');
    expect(options.orientation).toBe('portrait');
    expect(xlsxSheet({ title: '', rows: [], totalLabel: 'x' }).options.sheet).toBe('Recipe');
    expect(xlsxSheet({ title: 'x'.repeat(50), rows: [], totalLabel: 'x' }).options.sheet.length).toBe(31);
  });

  test('xlsxSheet: the column widths follow the longest name, between 18 and 60, and the second is 12', () => {
    expect(xlsxSheet({ title: 'T', rows: [{ name: 'A', grams: 1 }], totalLabel: 'Tot' }).options.columns).toStrictEqual([{ width: 18 }, { width: 12 }]);
    expect(xlsxSheet({ title: 'T', rows: [{ name: 'x'.repeat(30), grams: 1 }], totalLabel: 'Tot' }).options.columns[0]).toStrictEqual({ width: 34 });
    expect(xlsxSheet({ title: 'T', rows: [{ name: 'x'.repeat(200), grams: 1 }], totalLabel: 'Tot' }).options.columns[0]).toStrictEqual({ width: 60 });
  });

  // ── Rows in their own unit (the Recipe catalogue) ───────────────────────────────────────

  test('exportRow: a Calculator row is grams with factor 1; a catalogue row keeps its unit', () => {
    const none = { decimals: 0, text: null };
    expect(exportRow({ name: 'A', grams: 12.5 })).toStrictEqual({ name: 'A', value: 12.5, unit: 'g', factor: 1, ...none });
    expect(exportRow({ name: 'B', value: null, unit: 'q.b.', factor: 0 })).toStrictEqual({ name: 'B', value: null, unit: 'q.b.', factor: 0, ...none });
    expect(exportRow({ name: 'C', value: 2, unit: 'kg', factor: 1000 })).toStrictEqual({ name: 'C', value: 2, unit: 'kg', factor: 1000, ...none });
    expect(exportRow({ name: 'D', value: 1.846, unit: 'kg', factor: 1000, decimals: 3, text: '1,846' }))
      .toStrictEqual({ name: 'D', value: 1.846, unit: 'kg', factor: 1000, decimals: 3, text: '1,846' });
  });

  test('exportRow: odd inputs fall back to safe values, never NaN', () => {
    expect(exportRow(null)).toStrictEqual({ name: null, value: 0, unit: 'g', factor: 1, decimals: 0, text: null });
    expect(exportRow(undefined)).toStrictEqual({ name: undefined, value: 0, unit: 'g', factor: 1, decimals: 0, text: null });
    expect(exportRow({ name: 'x', value: 'abc', unit: 'kg', factor: -3, decimals: 9, text: '' }))
      .toStrictEqual({ name: 'x', value: 0, unit: 'kg', factor: 0, decimals: 3, text: null });
    expect(exportRow({ name: 'x', value: 1, decimals: -2, text: 5 }).decimals).toBe(0);
    expect(exportRow({ name: 'x', value: 1 }).unit).toBe('');
  });

  test('PDF row text: the number and its own unit, «to taste» is the unit word alone', () => {
    expect((MIXED.rows as Loose[]).map(row => rowTextOf(row))).toStrictEqual(['500 ml', '2 kg', '3 pz', '250 g', 'q.b.']);
    expect(rowTextOf({ name: 'x', grams: 14400.4 })).toBe('14400 g');
  });

  test('title and file name: a recipe with no weight is just its name', () => {
    expect(exportTitle(ONLY_PIECES)).toBe('Decori di prova');
    expect(exportFileName(ONLY_PIECES, 'pdf')).toBe('Decori_di_prova.pdf');
    expect(exportFileName(ONLY_PIECES, 'xlsx')).toBe('Decori_di_prova.xlsx');
    expect(exportTitle(MIXED)).toBe('Crema di prova');
    expect(exportFileName(MIXED, 'pdf')).toBe('Crema_di_prova_2750g.pdf');
  });

  test('xlsxSheet with units: each number keeps its unit format, «to taste» is text', () => {
    const { data } = xlsxSheet({ title: 'T', rows: MIXED.rows, totalLabel: 'Total', totalG: MIXED.totalG });
    const cell = (r: number): Loose => (data[r] as Loose)[1];
    expect(cell(2).format).toBe('0 "ml"');
    expect(cell(3).format).toBe('0 "kg"');
    expect(cell(4).format).toBe('0 "pz"');
    expect(cell(5).format).toBe('0 "g"');
    expect([cell(6).value, cell(6).type]).toStrictEqual(['q.b.', String]);
    expect(cell(6).format).toBeUndefined();
    const odd = xlsxSheet({ title: 'T', rows: [{ name: 'x', value: 1, unit: 'a"b', factor: 0 }], totalLabel: 'T' });
    expect(((odd.data[2] as Loose)[1]).format).toBe('0 "ab"');
  });

  test('xlsx total: weighable rows only, converted to grams, as a formula', () => {
    const last = (rows: Loose[], totalG: number): Loose => {
      const { data } = xlsxSheet({ title: 'T', rows, totalLabel: 'Total', totalG });
      return (data[data.length - 1] as Loose)[1];
    };
    const total = last(MIXED.rows, MIXED.totalG);
    expect(total.value).toBe('B3+B4*1000+B6');
    expect(total.type).toBe('Formula');
    expect(total.format).toBe('0 "g"');
    expect(total.fontWeight).toBe('bold');
    const milli = [{ name: 'a', value: 500, unit: 'mg', factor: 0.001 }, { name: 'b', value: 10, unit: 'g', factor: 1 }];
    expect(last(milli, 11).value).toBe('B3*0.001+B4');
  });

  test('⚠️ xlsx total equals the screen total: a formula that would not round to it becomes the plain number', () => {
    const { data } = xlsxSheet({ title: 'T', rows: MIXED_DRIFT.rows, totalLabel: 'Total', totalG: MIXED_DRIFT.totalG });
    const total = (data[data.length - 1] as Loose)[1];
    expect([total.value, total.type, total.format, total.fontWeight]).toStrictEqual([1841, Number, '0 "g"', 'bold']);
  });

  test('xlsx total: no weighable row → no Total row in Mise 2 (a plain 0 in js/); gram-only rows keep SUM exactly', () => {
    const lastOf = (rows: Loose[], totalG: number): Loose => {
      const { data } = xlsxSheet({ title: 'T', rows, totalLabel: 'Total', totalG });
      return (data[data.length - 1] as Loose)[1];
    };
    const pieces = xlsxSheet({ title: 'T', rows: ONLY_PIECES.rows, totalLabel: 'Total', totalG: 0 }).data;
    if (isPort) {
      // The title, the blank line and the rows: nothing after the last row, and no cell says «Total» anywhere.
      expect(pieces).toHaveLength(2 + ONLY_PIECES.rows.length);
      expect((pieces[pieces.length - 1] as Loose)[0].value).toBe((ONLY_PIECES.rows.at(-1) as Loose).name);
      expect(pieces.flat().some((cell: Loose) => cell?.value === 'Total')).toBe(false);
      // With no Total row, a long Total word does not widen the first column either.
      const widthOf = (label: string) => (xlsxSheet({ title: 'T', rows: ONLY_PIECES.rows, totalLabel: label, totalG: 0 }).options as Loose).columns[0].width;
      expect(widthOf('A very long word for the total of a dough')).toBe(widthOf('Total'));
    } else {
      const none = lastOf(ONLY_PIECES.rows, 0);
      expect([none.value, none.type, none.format]).toStrictEqual([0, Number, '0 "g"']);
    }
    const grams = [{ name: 'a', value: 5, unit: 'g', factor: 1 }, { name: 'b', value: 7, unit: 'g', factor: 1 }];
    expect(lastOf(grams, 12).value).toBe('SUM(B3:B4)');
  });

  test('⚠️ grams and ml rows (all 1:1) that the screen totals differently are not a SUM either', () => {
    // On screen a g + ml recipe rounds each row on its own: 333 + 333 + 333, while the Total says 1000.
    const rows = [
      { name: 'a', value: 333, unit: 'g', factor: 1 },
      { name: 'b', value: 333, unit: 'ml', factor: 1 },
      { name: 'c', value: 333, unit: 'g', factor: 1 },
    ];
    const lastOf = (totalG: number): Loose => {
      const { data } = xlsxSheet({ title: 'T', rows, totalLabel: 'T', totalG });
      return (data[data.length - 1] as Loose)[1];
    };
    expect([lastOf(1000).value, lastOf(1000).type]).toStrictEqual([1000, Number]);
    expect(lastOf(999).value).toBe('SUM(B3:B5)');
  });

  // ── kg and litres keep their decimals in the files too (fix/catalogue-kg-litre-decimals) ──

  // What exportModelOf makes of a 3000 g batch of a 0.4 kg + 1.25 l + 2 pcs recipe in Italian: the amounts
  // 0.727 kg and 2.273 l (3 decimals, the screen's own text) and 4 pieces.
  const DECIMAL_ROWS = [
    { name: 'Farina di prova', value: 0.727, unit: 'kg', factor: 1000, decimals: 3, text: '0,727' },
    { name: 'Latte di prova', value: 2.273, unit: 'l', factor: 1000, decimals: 3, text: '2,273' },
    { name: 'Uova di prova', value: 4, unit: 'pz', factor: 0, decimals: 0, text: null },
  ];

  test('⚠️ a 1.846 kg row is «1,846 kg» in the PDF (as on the Italian screen), never «2 kg»', () => {
    expect(DECIMAL_ROWS.map(row => rowTextOf(row))).toStrictEqual(['0,727 kg', '2,273 l', '4 pz']);
    expect(rowTextOf({ name: 'D', value: 1.846, unit: 'kg', factor: 1000, decimals: 3, text: '1,846' })).toBe('1,846 kg');
  });

  test('⚠️ in Excel a kg / l cell holds the decimals and its format does not round them away', () => {
    const { data } = xlsxSheet({ title: 'T', rows: DECIMAL_ROWS, totalLabel: 'Totale', totalG: 3000 });
    const cell = (r: number): Loose => (data[r] as Loose)[1];
    expect([cell(2).value, cell(2).format]).toStrictEqual([0.727, 'General "kg"']);
    expect([cell(3).value, cell(3).format]).toStrictEqual([2.273, 'General "l"']);
    expect(cell(4).format).toBe('0 "pz"');
    // 0.727 kg + 2.273 l = 3000 g, the screen's total: the spreadsheet computes it itself.
    expect([cell(data.length - 1).value, cell(data.length - 1).type]).toStrictEqual(['B3*1000+B4*1000', 'Formula']);
  });

  test('the Calculator rows are untouched: whole grams, «0 "g"»', () => {
    expect(rowTextOf({ name: 'a', grams: 14400.4 })).toBe('14400 g');
    const { data } = xlsxSheet({ title: 'T', rows: [{ name: 'a', grams: 14400.4 }], totalLabel: 'T', totalG: 14400 });
    expect(((data[2] as Loose)[1]).format).toBe('0 "g"');
  });

  test('the PDF prints a row as it receives it: the number, or the screen\'s own text, and its unit', () => {
    expect(rowTextOf({ name: 'a', value: 293, unit: 'g', factor: 1, text: '293' })).toBe('293 g');
    expect(rowTextOf({ name: 'a', value: 1597, unit: 'g', factor: 1 })).toBe('1597 g');
    expect(rowTextOf({ name: 'Farina di prova', grams: 104.6 }), 'the Calculator card\'s whole gram').toBe('105 g');
  });

  // ── Library failures ─────────────────────────────────────────────────────────────────────

  test('only a library that would not load WHILE OFFLINE asks for a connection', () => {
    const lib = { code: 'export/library' };
    expect(exportErrorKey(lib, false)).toBe('export.needsConnection');
    expect(exportErrorKey(lib, true)).toBe('export.failed');
    expect(exportErrorKey(lib)).toBe('export.failed');
    expect(exportErrorKey(new Error('boom'), false)).toBe('export.failed');
    expect(exportErrorKey(null, false)).toBe('export.failed');
  });

  test('the code that goes into the error report is one of two fixed words', () => {
    expect(exportErrorCode({ code: 'export/library' })).toBe('library');
    expect(exportErrorCode(new Error('Torta di prova secret'))).toBe('build');
    expect(exportErrorCode(undefined)).toBe('build');
  });
});

// ── What the port adds ───────────────────────────────────────────────────────────────────

describe('the error the app\'s loader makes', () => {
  test('libraryError is what both error functions recognise, and keeps the cause', () => {
    const cause = new Error('network');
    const err = ported.libraryError(cause);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe(ported.LIBRARY_ERROR);
    expect(err.code).toBe('export/library');
    expect(err.cause).toBe(cause);
    expect(ported.exportErrorKey(err, false)).toBe('export.needsConnection');
    expect(ported.exportErrorKey(err, true)).toBe('export.failed');
    expect(ported.exportErrorCode(err)).toBe('library');
    // The original's functions recognise it too, so the two apps agree on one error.
    expect(legacy.exportErrorKey(err, false)).toBe('export.needsConnection');
    expect(legacy.exportErrorCode(err)).toBe('library');
  });
});

// ── The PDF's Total row and its first row lower (Mise 2 only, the owner's decision of 16 Nov 2026) ─────────────────────────────

describe('Mise 2 PDF: the first row lower, and a Total row', () => {
  const doc = new (jsPDF as Loose)({ unit: 'pt', format: 'a4' });
  const measure = ported.pdfMeasurer(doc);
  const NAME_X = (ported.PAGE_W - 300) / 2;
  const WEIGHT_RIGHT = NAME_X + 300;
  const EPS = 1e-6;
  // The rows as the PDF builder hands them over, and the Total it adds.
  const layoutWithTotal = (model: Loose, label = 'Totale') => {
    const rows = model.rows.map((r: Loose) => ({ name: String(ported.exportRow(r).name), text: ported.rowTextOf(r), dividerAfter: r.dividerAfter === true }));
    const grams = ported.printedTotalGrams(model.rows);
    return ported.pdfLayout({ title: ported.exportTitle(model), rows, total: grams === null ? null : { label, text: `${grams} g` } }, measure);
  };
  const printedNumber = (text: string): number => Number(text.replace(',', '.').split(' ')[0]);

  test('the first row is 88 pt under the title: at 158', () => {
    const lay = ported.pdfLayout({ title: 'Pane di prova', rows: [{ name: 'Farina di prova', text: '1000 g' }] }, measure);
    expect(lay.items[0]!.y).toBe(70);
    expect(lay.items[1]!.y).toBe(158);
  });

  test('the Total is the rows as printed, added up: several recipes and batches', () => {
    // The Calculator's unrounded grams print as whole grams: 14400 + 8641 + 288 + 73 + 480 + 118.
    expect(ported.printedTotalGrams(SIX.rows)).toBe(14400 + 8641 + 288 + 73 + 480 + 118);
    // 500 ml + 2 kg + 250 g; the eggs and the salt do not weigh.
    expect(ported.printedTotalGrams(MIXED.rows)).toBe(2750);
    expect(ported.printedTotalGrams(MIXED_DRIFT.rows)).toBe(2001);
    // A three-decimal kg row counts its grams.
    expect(ported.printedTotalGrams([{ name: 'a', value: 0.727, unit: 'kg', factor: 1000, decimals: 3, text: '0,727' }, { name: 'b', value: 1597, unit: 'g', factor: 1, text: '1597' }])).toBe(2324);
    for (const model of [SIX, TRAYS, MIXED, MIXED_DRIFT, LONG_ROW, SIXTY]) {
      const lay = layoutWithTotal(model);
      const weights = lay.items.slice(1).filter(i => i.bold && i.x > NAME_X + EPS).map(i => i.text);
      const total = weights.pop()!;
      const printed = model.rows.map((r: Loose) => ported.exportRow(r)).map((r: Loose, i: number) => (r.factor > 0 && r.value !== null ? printedNumber(weights[i]!) * r.factor : 0));
      expect(printedNumber(total), model.name).toBe(Math.round(printed.reduce((a: number, b: number) => a + b, 0)));
    }
  });

  test('nothing weighable: no Total row', () => {
    expect(ported.printedTotalGrams(ONLY_PIECES.rows)).toBe(null);
    expect(ported.printedTotalGrams([])).toBe(null);
    const lay = layoutWithTotal(ONLY_PIECES);
    expect(lay.items.some(i => i.text === 'Totale')).toBe(false);
    expect(lay.lines).toStrictEqual([]);
  });

  test('the Total row: label and weight bold, no line above it, 65 pt under the last ingredient', () => {
    const plain = ported.pdfLayout({ title: 'T', rows: [{ name: 'Farina di prova', text: '1000 g' }, { name: 'Acqua di prova', text: '700 g' }] }, measure);
    const lay = ported.pdfLayout({ title: 'T', rows: [{ name: 'Farina di prova', text: '1000 g' }, { name: 'Acqua di prova', text: '700 g' }], total: { label: 'Totale', text: '1700 g' } }, measure);
    const label = lay.items.find(i => i.text === 'Totale')!;
    const weight = lay.items.find(i => i.text === '1700 g')!;
    expect(label.bold).toBe(true);
    expect(weight.bold).toBe(true);
    expect(label.y).toBe(weight.y);
    expect(label.x).toBe(NAME_X);
    const lastRowY = plain.items.at(-1)!.y;
    expect(label.y - lastRowY).toBeCloseTo(30 + 2.5 * 14, 9);
    expect(lay.lines).toStrictEqual([]);
    // The ingredient rows stay where they were.
    plain.items.forEach((item, i) => { expect(lay.items[i]).toStrictEqual(item); });
  });

  test('a divider on the last ingredient is not drawn, and changes nothing: it would sit right above the Total', () => {
    const rows = [{ name: 'Farina di prova', text: '1000 g' }, { name: 'Acqua di prova', text: '700 g' }];
    const marked = [rows[0]!, { ...rows[1]!, dividerAfter: true }];
    const total = { label: 'Totale', text: '1700 g' };
    const lay = ported.pdfLayout({ title: 'T', rows: marked, total }, measure);
    expect(lay.lines).toStrictEqual([]);
    expect(lay).toStrictEqual(ported.pdfLayout({ title: 'T', rows, total }, measure));
  });

  test('the lines between the groups stay as they were: 0.75 pt, as wide as the block, 14 pt of air', () => {
    const rows = [{ name: 'Farina', text: '1000 g', dividerAfter: true }, { name: 'Acqua', text: '700 g' }, { name: 'Sale', text: '20 g' }];
    const lay = ported.pdfLayout({ title: 'T', rows, total: { label: 'Totale', text: '1720 g' } }, measure);
    const y = (text: string): number => lay.items.find(i => i.text === text)!.y;
    expect(lay.lines).toHaveLength(1);
    expect(lay.lines[0]).toMatchObject({ x1: NAME_X, x2: WEIGHT_RIGHT, width: 0.75 });
    expect(lay.lines[0]!.y > y('Farina') && lay.lines[0]!.y < y('Acqua')).toBe(true);
    expect(y('Acqua') - y('Farina')).toBeCloseTo(44, 9);
    expect(y('Sale') - y('Acqua')).toBeCloseTo(30, 9);
    expect(y('Totale') - y('Sale')).toBeCloseTo(65, 9);
  });

  test('a Total with no ingredient above it sits on the first row', () => {
    const lay = ported.pdfLayout({ title: 'T', rows: [], total: { label: 'Totale', text: '0 g' } }, measure);
    expect(lay.items.find(i => i.text === 'Totale')!.y).toBe(158);
  });

  // Every list from 1 to 300 ingredients, with no groups, a few and one under every row.
  test.each([['no groups', 0], ['a line every 10 rows', 10], ['a line under every row', 1]] as const)('1 to 300 ingredients, %s: one A4 page, the Total never closer than two groups', (_name, every) => {
    for (let count = 1; count <= 300; count += 1) {
      const rows = Array.from({ length: count }, (_, i) => ({ name: 'Farina', text: '100 g', dividerAfter: every > 0 && (i + 1) % every === 0 }));
      const lay = ported.pdfLayout({ title: 'T', rows, total: { label: 'Totale', text: '1 g' } }, measure);
      const ys = lay.items.filter(i => i.x === NAME_X).map(i => i.y);
      expect(ys, String(count)).toHaveLength(count + 1);
      expect(ys.at(-1)!, String(count)).toBeLessThanOrEqual(ported.PAGE_H - 60 + EPS);
      const gaps = ys.slice(1).map((y, i) => y - ys[i]!);
      const above = gaps.pop()!;
      // Between two groups, or between two rows where the list has no group.
      expect(above, String(count)).toBeGreaterThanOrEqual(Math.max(0, ...gaps) - EPS);
      // The space follows the leading; from 12 pt of leading down it is a divider's 14 pt, until that gives way too.
      const extra = above - lay.leading;
      if (lay.leading > 12) expect(extra, String(count)).toBeCloseTo((lay.leading * 35) / 30, 9);
      else expect(extra, String(count)).toBeLessThanOrEqual(14 + EPS);
    }
  });

  test('the Total row takes part in the vertical fit: a long recipe and its Total still end above the bottom margin', () => {
    const lay = layoutWithTotal(SIXTY);
    const lastY = Math.max(...lay.items.map(i => i.y));
    expect(lastY).toBeLessThanOrEqual(ported.PAGE_H - 60 + EPS);
    expect(lay.items.at(-1)!.y).toBe(lastY);
    // 21 rows keep the 30 pt leading alone; with the Total row and its space they no longer do.
    const rows = Array.from({ length: 21 }, (_, i) => ({ name: `Ingrediente ${i + 1}`, text: `${100 + i} g` }));
    expect(ported.pdfLayout({ title: 'T', rows }, measure).leading).toBe(30);
    expect(ported.pdfLayout({ title: 'T', rows, total: { label: 'Totale', text: '2310 g' } }, measure).leading).toBeLessThan(30);
  });

  test('the Total row takes part in the horizontal fit: its label is measured bold', () => {
    const rows = [{ name: 'Farina', text: '1000 g' }];
    // A label that fits at 20 pt in the regular face but not in bold makes the whole list a size smaller.
    let label = 'Totale';
    while (measure(label, 20, false) + measure(' ', 20, false) * 2 + measure('.', 20, false) * 3 + measure('1000 g', 20, true) <= 300) label += 'o';
    label = label.slice(0, -1);
    expect(measure(label, 20, true) + measure(' ', 20, false) * 2 + measure('.', 20, false) * 3 + measure('1000 g', 20, true)).toBeGreaterThan(300);
    const lay = ported.pdfLayout({ title: 'T', rows, total: { label, text: '1000 g' } }, measure);
    expect(lay.fontSize).toBeLessThan(20);
    const drawn = lay.items.find(i => i.text === label)!;
    expect(drawn.bold).toBe(true);
    const dots = lay.items.filter(i => /^\.+$/.test(i.text) && i.y === drawn.y)[0]!;
    expect(drawn.x + measure(drawn.text, drawn.size, true) + measure(' ', drawn.size, false)).toBeLessThanOrEqual(dots.x + EPS);
  });

  test('weights of 1, 2, 3 and 4 digits, and the Total, share one right edge (within 0.1 pt)', () => {
    const rows = [{ name: 'Vaniglia', text: '5 g' }, { name: 'Sale', text: '22 g' }, { name: 'Burro', text: '310 g' }, { name: 'Farina', text: '1000 g' }];
    const lay = ported.pdfLayout({ title: 'T', rows, total: { label: 'Totale', text: '1337 g' } }, measure);
    const weights = lay.items.slice(1).filter(i => i.bold && i.x > NAME_X + EPS);
    expect(weights.map(i => i.text)).toStrictEqual(['5 g', '22 g', '310 g', '1000 g', '1337 g']);
    // Measured as the PDF draws them: character by character, no kerning.
    const drawnRight = (i: ported.PdfItem) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(i.size);
      return i.x + [...i.text].reduce((w, ch) => w + (doc.getTextWidth(ch) as number), 0);
    };
    for (const w of weights) expect(Math.abs(drawnRight(w) - WEIGHT_RIGHT), w.text).toBeLessThan(0.1);
  });
});

// ── The recipe book's file name (Mise 2 only, 16 Nov 2026) ──────────────────────────────────────────────────────────────────────

describe('titleFileName: the recipe book names the file after the recipe, as written', () => {
  test('a plain title keeps its spaces and capitals', () => {
    expect(ported.titleFileName('Torta Di Prova', 'pdf')).toBe('Torta Di Prova.pdf');
    expect(ported.titleFileName('Torta Di Prova', 'xlsx')).toBe('Torta Di Prova.xlsx');
  });

  test('accents and apostrophes are kept', () => {
    expect(pdfName('Crème brûlée dell’orto di prova')).toBe('Crème brûlée dell’orto di prova.pdf');
    expect(pdfName("Pane d'altri tempi di prova")).toBe("Pane d'altri tempi di prova.pdf");
    expect(pdfName('Più è buona: sì')).toBe('Più è buona- sì.pdf');
  });

  test('each character a file system refuses becomes «-»; control characters are stripped, a tab or a line break is a space', () => {
    expect(pdfName('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j.pdf');
    expect(pdfName('Riga\nnuova\tdi prova\u007f')).toBe('Riga nuova di prova.pdf');
    // C0 (other than the whitespace ones), DEL and C1 controls leave nothing behind.
    expect(pdfName('Pa\u0000ne\u0007 di\u001b prova\u0080\u009f')).toBe('Pane di prova.pdf');
    // The other line breaks (next line, line and paragraph separators) are spaces too.
    expect(pdfName('Pane\u0085di\u2028prova\u2029bis')).toBe('Pane di prova bis.pdf');
  });

  test('the invisible direction marks and overrides are stripped: a title can never make its file read backwards', () => {
    // U+202E (right-to-left override) before «fdp.exe» would make the file read «Torta di provaexe.pdf» in a file list.
    expect(pdfName('Torta di prova\u202Efdp.exe')).toBe('Torta di provafdp.exe.pdf');
    for (const mark of ['\u061C', '\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069']) {
      expect(pdfName(`Pane${mark} di prova${mark}`), mark.codePointAt(0)!.toString(16)).toBe('Pane di prova.pdf');
    }
    // Only marks: the fallback word.
    expect(ported.titleFileName('\u202E\u2066\u200F', 'pdf', 'ricetta')).toBe('ricetta.pdf');
    // A zero-width joiner is NOT a direction mark: it holds a composite emoji together, and stays.
    expect(pdfName('Torta 👨‍🍳 di prova')).toBe('Torta 👨‍🍳 di prova.pdf');
  });

  test('leading dots and spaces, trailing dots and spaces are trimmed; 80 characters at most', () => {
    expect(pdfName('..Nascosto di prova')).toBe('Nascosto di prova.pdf');
    expect(pdfName('  Torta di prova. . ')).toBe('Torta di prova.pdf');
    const long = 'Torta della prova lunghissima '.repeat(5);
    const out = pdfName(long);
    expect(out.length).toBeLessThanOrEqual(80 + '.pdf'.length);
    expect(out.endsWith(' .pdf')).toBe(false);
    // An emoji at the 80th character is kept whole or left out, never cut in half.
    const emoji = pdfName(`${'a'.repeat(79)}🍞🍞`);
    expect(emoji).toBe(`${'a'.repeat(79)}🍞.pdf`);
  });

  test('the 80 are counted by grapheme: a composite emoji (a family, a flag, a skin tone) is one, and is never cut', () => {
    const family = '👨‍👩‍👧'; // three people and two zero-width joiners: five code points, one character on screen
    expect(pdfName(`${'a'.repeat(79)}${family}${family}`)).toBe(`${'a'.repeat(79)}${family}.pdf`);
    expect(pdfName(`${'a'.repeat(79)}🇮🇹🇮🇹`)).toBe(`${'a'.repeat(79)}🇮🇹.pdf`);
    expect(pdfName(`${'a'.repeat(79)}👍🏽👍🏽`)).toBe(`${'a'.repeat(79)}👍🏽.pdf`);
    // Each counts one character, but the name stops at 200 bytes: a family is 18 bytes, so 11 of them (198), never a broken twelfth.
    expect(pdfName(family.repeat(85))).toBe(`${family.repeat(11)}.pdf`);
    // A letter under a pile of accents is ONE character of 1001 bytes: it does not fit, and is left out whole.
    expect(pdfName(`Pane di prova ${'a'}${'\u0301'.repeat(500)}`)).toBe('Pane di prova.pdf');
    // Plain letters reach the 80 long before the 200 bytes; accented ones (2 bytes) too.
    expect(pdfName('è'.repeat(90))).toBe(`${'è'.repeat(80)}.pdf`);
  });

  test('where Intl.Segmenter is missing, the 80 are counted by code point: never half a surrogate pair', () => {
    const real = Intl.Segmenter;
    try {
      Reflect.deleteProperty(Intl, 'Segmenter');
      expect((Intl as { Segmenter?: unknown }).Segmenter).toBeUndefined();
      expect(pdfName(`${'a'.repeat(79)}🍞🍞`)).toBe(`${'a'.repeat(79)}🍞.pdf`);
      const out = pdfName(`${'a'.repeat(79)}👍🏽`);
      expect(out).toBe(`${'a'.repeat(79)}👍.pdf`);
      expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    } finally {
      Object.defineProperty(Intl, 'Segmenter', { value: real, configurable: true, writable: true, enumerable: false });
    }
    expect(Intl.Segmenter).toBe(real);
  });

  test('nothing usable left: the caller\'s translated word', () => {
    expect(ported.titleFileName('', 'pdf', 'ricetta')).toBe('ricetta.pdf');
    expect(ported.titleFileName('  ', 'xlsx', 'ricetta')).toBe('ricetta.xlsx');
    expect(ported.titleFileName('///', 'pdf', 'ricetta')).toBe('ricetta.pdf');
    expect(ported.titleFileName(null, 'pdf')).toBe('recipe.pdf');
  });

  test('the Calculator keeps its own names, with the batch in them', () => {
    expect(ported.exportFileName(TRAYS, 'pdf')).toBe('Pizza_di_prova_x3.pdf');
    expect(ported.exportFileName({ name: 'Focaccia di prova', trays: 0, totalG: 12000, rows: [] }, 'pdf')).toBe('Focaccia_di_prova_12000g.pdf');
  });

  function pdfName(name: string): string { return ported.titleFileName(name, 'pdf'); }
});

// ── The current app's lab rounding (js/ only) ────────────────────────────────────────────────────────────────────────────
// Mise 2 has no rounding option any more: the recipe book's scaling rounds each row once to a clean step and the file prints what
// it receives (the owner's decision, 16 Nov 2026). js/ is the rollback copy and keeps its switch, so these run against it alone.

describe('js/ (current app): the lab rounding of the PDF', () => {
  const { rowTextOf, roundLabWeight, hasRoundableRows } = legacyJs as Loose;

  test('roundLabWeight: 1 g under 10, 5 g under 100, else 10 g; half always up; never NaN', () => {
    const cases = [[6, 6], [44, 45], [59, 60], [110, 110], [220, 220], [293, 290], [769, 770], [1979, 1980],
      [2345, 2350], [4397, 4400], [9.6, 10], [99.9, 100], [0, 0], [2.5, 3], [12.5, 15], [97.5, 100], [105, 110], [14404.9, 14400]];
    for (const [input, want] of cases) expect(roundLabWeight(input), String(input)).toBe(want);
    for (const junk of [NaN, Infinity, -Infinity, -5, undefined, null, 'abc', {}]) expect(roundLabWeight(junk), String(junk)).toBe(0);
  });

  test('rowTextOf rounded: grams only; ml, kg, pcs, spoons and «to taste» print as before', () => {
    const g = { name: 'a', value: 293, unit: 'g', factor: 1, text: '293' };
    expect(rowTextOf(g, { rounded: true })).toBe('290 g');
    expect(rowTextOf({ name: 'a', value: 44, unit: 'g', factor: 1 }, { rounded: true })).toBe('45 g');
    const others = [
      { name: 'b', value: 293, unit: 'ml', factor: 1 },
      { name: 'c', value: 0.727, unit: 'kg', factor: 1000, decimals: 3, text: '0,727' },
      { name: 'd', value: 3, unit: 'pz', factor: 0 },
      { name: 'e', value: 2, unit: 'tbsp', factor: 0 },
      { name: 'f', value: null, unit: 'q.b.', factor: 0 },
    ];
    expect(others.map(r => rowTextOf(r, { rounded: true }))).toStrictEqual(['293 ml', '0,727 kg', '3 pz', '2 tbsp', 'q.b.']);
    expect(others.map(r => rowTextOf(r, { rounded: true }))).toStrictEqual(others.map(r => rowTextOf(r)));
    expect(rowTextOf(g)).toBe('293 g');
    expect(rowTextOf(g, {})).toBe('293 g');
  });

  test('the rounding starts from the number the card shows: 14404.9 reads 14405 and prints 14410', () => {
    const row = { name: 'Farina di prova', grams: 14404.9 };
    expect(rowTextOf(row)).toBe('14405 g');
    expect(rowTextOf(row, { rounded: true })).toBe('14410 g');
  });

  test('the Calculator and the Recipe book print the same weight for the same row', () => {
    const calculator = { name: 'Farina di prova', grams: 104.6 };
    const book = { name: 'Farina di prova', value: 105, unit: 'g', factor: 1, text: '105' };
    expect(rowTextOf(calculator)).toBe('105 g');
    expect(rowTextOf(calculator, { rounded: true })).toBe('110 g');
    expect(rowTextOf(book, { rounded: true })).toBe('110 g');
  });

  test('hasRoundableRows: true only with a row in grams that has a value', () => {
    expect(hasRoundableRows(SIX)).toBe(true);
    expect(hasRoundableRows(MIXED)).toBe(true);
    expect(hasRoundableRows(ONLY_PIECES)).toBe(false);
    expect(hasRoundableRows({ rows: [{ name: 'a', value: 5, unit: 'ml', factor: 1 }, { name: 'b', value: null, unit: 'g', factor: 1 }] })).toBe(false);
    expect(hasRoundableRows({ rows: [] })).toBe(false);
    expect(hasRoundableRows(null)).toBe(false);
  });

});

// ── What pairing would have checked ──────────────────────────────────────────

describe('the port against the original', () => {
  // The two builders that load the libraries; and the PDF's «round the weights» rule and its question, which Mise 2 no longer has
  // (the owner's decision, 16 Nov 2026: the recipe book rounds once, to a clean step, and the file prints what it receives).
  const LEFT_OUT = ['buildPdfBlob', 'buildXlsxBlob', 'roundLabWeight', 'hasRoundableRows'];
  // `printedTotalGrams`: the PDF's Total row; `titleFileName`: the recipe book's file name (Mise 2 only, 16 Nov 2026).
  const ADDED = ['LIBRARY_ERROR', 'libraryError', 'printedTotalGrams', 'titleFileName'];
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
    expect(Object.isFrozen(ported.XLSX_FONT)).toBe(true);
  });

  test('every function has the same name and the same number of required parameters', () => {
    for (const name of shared) {
      const mine = port[name];
      const theirs = original[name];
      if (typeof mine !== 'function' || typeof theirs !== 'function') continue;
      expect(mine.name, name).toBe(theirs.name);
      expect(mine.length, `${name}: arity`).toBe(theirs.length);
    }
  });
});
