// The costs register's model (expenses-model.ts, expenses-build.ts) and the two reader options behind it (`withNet`, `expenses`). NEW in Mise 2, so
// there is no js/ original to run against. Every invoice here is invented: the repository is public.

import { describe, expect, test } from 'vitest';
import { ported } from './invoice-zip/testing/implementations';
import { bytesOf, dump, invoiceXml, makeCase, metadataXml } from './invoice-zip/testing/invoice-builders';
import type { InvoiceCase, InvoiceSpec, LineSpec } from './invoice-zip/testing/invoice-builders';
import { buildExpenseEntries, expenseId, expenseSupplierKey, guessCategory, looksLikeSales, signedNet } from './expenses-build';
import {
  EXPENSE_CATEGORIES, barShare, categoryOf, fromCents, monthOf, monthTotals, monthsBefore, oldestKept, retentionDay, storedFields, toCents,
} from './expenses-model';
import type { ExpenseEntry } from './expenses-model';
import type { InvoiceLine } from './invoice-zip/fatturapa';
import { KINDS, cutoffFor, decide } from '../../functions/retention-model.js';

const VENUE = 'venue-test';
const NOW = new Date('2026-12-13T10:00:00Z');
const FLOUR: LineSpec = { desc: 'FARINA TIPO 00 KG 25', qty: 25, unit: 'KG', total: 100 };

// The invented invoice with a VAT summary (one `ImponibileImporto` per amount) after its lines.
function withSummary(xml: string, amounts: readonly number[]): string {
  const rows = amounts.map((a) => `<DatiRiepilogo><AliquotaIVA>4.00</AliquotaIVA><ImponibileImporto>${a}</ImponibileImporto></DatiRiepilogo>`).join('');
  return xml.replace('</DatiBeniServizi>', `${rows}</DatiBeniServizi>`);
}

const newCase = (): InvoiceCase => makeCase(ported.caseImpl);
const expensesOf = (c: InvoiceCase, extra: Record<string, unknown> = {}) =>
  c.build({ expenses: true, salt: VENUE, now: NOW, ...extra });

function line(description: string, total: number, extra: Partial<InvoiceLine> = {}): InvoiceLine {
  return {
    number: 1, articleCode: '', description, quantity: 1, unit: '', unitPrice: total, total, vatRate: 22, natura: '', hasDiscount: false, ...extra,
  };
}

describe('the net of an invoice (LoadOptions.withNet)', () => {
  test('without the option a document carries no net at all', () => {
    const c = newCase();
    c.add([FLOUR]);
    expect(c.load().documents.every((d) => !('net' in d))).toBe(true);
  });

  test('it is the sum of the VAT summary, which holds what the lines do not', () => {
    const c = newCase();
    c.writeInvoice('a', withSummary(invoiceXml([FLOUR]), [100, 20.5]), '9000000001');
    const [doc] = c.load({ withNet: true }).documents;
    expect(doc?.net).toBe(120.5);
  });

  test('without a summary it falls back to the line totals, in cents', () => {
    const c = newCase();
    c.add([{ ...FLOUR, total: 0.1 }, { ...FLOUR, desc: 'ZUCCHERO KG 10', total: 0.2 }]);
    expect(c.load({ withNet: true }).documents[0]?.net).toBe(0.3);
  });

  test('a withholding or a fund in the header changes nothing: only the summary counts', () => {
    const c = newCase();
    const xml = withSummary(invoiceXml([FLOUR]), [100]).replace(
      '</DatiGeneraliDocumento>',
      '<DatiRitenuta><TipoRitenuta>RT01</TipoRitenuta><ImportoRitenuta>20.00</ImportoRitenuta></DatiRitenuta></DatiGeneraliDocumento>',
    );
    c.writeInvoice('a', xml, '9000000002');
    expect(c.load({ withNet: true }).documents[0]?.net).toBe(100);
  });

  test('an invoice with nothing to add up is 0, never NaN', () => {
    const c = newCase();
    c.add([{ desc: 'NOTA', qty: null, total: null }]);
    expect(c.load({ withNet: true }).documents[0]?.net).toBe(0);
  });
});

describe('the entries of a file', () => {
  test('one entry per invoice with the six stored keys and nothing else', () => {
    const c = newCase();
    c.add([FLOUR], { name: 'MOLINO ESEMPIO SRL', vat: '01234567890', taxCode: 'RSSMRA80A01H501U', number: 'FT-77/2026', date: '2026-11-20' });
    const { expenses, expensesUnread } = expensesOf(c);
    expect(expenses).toHaveLength(1);
    expect(expensesUnread).toBe(0);
    const stored = storedFields(expenses?.[0] as ExpenseEntry);
    expect(Object.keys(stored).sort()).toEqual(['bakery', 'date', 'guess', 'net', 'supplierKey', 'supplierName']);
    expect(stored).toMatchObject({ bakery: VENUE, date: '2026-11-20', supplierName: 'MOLINO ESEMPIO SRL', net: 100, guess: 'ingredients' });
    // ⚠️ nothing personal or identifying anywhere in what would be written
    const written = dump(stored);
    for (const secret of ['01234567890', 'RSSMRA80A01H501U', 'FT-77/2026', 'FARINA', 'inv001']) expect(written).not.toContain(secret);
    expect(stored.supplierKey).toMatch(/^[0-9a-f]{40}$/);
    expect(expenses?.[0]?.id).toMatch(/^[0-9a-f]{40}$/);
  });

  test('the option off: neither key in the result', () => {
    const c = newCase();
    c.add([FLOUR]);
    const result = c.build({ now: NOW });
    expect('expenses' in result).toBe(false);
    expect('expensesUnread' in result).toBe(false);
  });

  test('a credit note is minus, whatever sign the file gives it', () => {
    const positive = newCase();
    positive.writeInvoice('n', withSummary(invoiceXml([FLOUR], { docType: 'TD04', number: '9' }), [50]), '9000000003');
    expect(expensesOf(positive).expenses?.[0]?.net).toBe(-50);
    const negative = newCase();
    negative.writeInvoice('n', withSummary(invoiceXml([FLOUR], { docType: 'TD04', number: '9' }), [-50]), '9000000004');
    expect(expensesOf(negative).expenses?.[0]?.net).toBe(-50);
    expect(signedNet('TD04', 12.34)).toBe(-12.34);
    expect(signedNet('TD01', -3)).toBe(-3);
  });

  test('a parcel with a fund (TD06) is services, and its net is the summary', () => {
    const c = newCase();
    c.writeInvoice('p', withSummary(invoiceXml([{ desc: 'PRESTAZIONE PROFESSIONALE', qty: 1, total: 400, vat: '22.00' }], { docType: 'TD06' }), [416]), '9000000005');
    const [entry] = expensesOf(c).expenses ?? [];
    expect(entry?.guess).toBe('services');
    expect(entry?.net).toBe(416);
  });

  test('another document type is skipped and counted, never added', () => {
    const c = newCase();
    c.add([FLOUR], { docType: 'TD16', number: '1' });
    c.add([FLOUR], { docType: 'TD01', number: '2' });
    const { expenses, expensesUnread } = expensesOf(c);
    expect(expenses).toHaveLength(1);
    expect(expensesUnread).toBe(1);
  });

  test('every counted type is added', () => {
    const c = newCase();
    for (const type of ['TD01', 'TD02', 'TD03', 'TD05', 'TD06', 'TD17', 'TD18', 'TD19', 'TD24', 'TD25', 'TD26', 'TD28', 'TD04']) {
      c.add([FLOUR], { docType: type, number: type });
    }
    expect(expensesOf(c).expenses).toHaveLength(13);
  });

  test('a p7m file and an unreadable file are counted as not read', () => {
    const c = newCase();
    c.add([FLOUR]);
    c.files.push({ name: 'signed.xml.p7m', bytes: bytesOf('x') });
    c.files.push({ name: 'broken.xml', bytes: bytesOf('<not xml') });
    const { expenses, expensesUnread } = expensesOf(c);
    expect(expenses).toHaveLength(1);
    expect(expensesUnread).toBe(2);
  });

  test('an invoice without an SDI id still counts, and a copy without its metadata counts once', () => {
    const withMeta = newCase();
    withMeta.add([FLOUR], { sdi: '9000000010', number: '5', base: 'one' });
    const without = newCase();
    without.add([FLOUR], { sdi: null, number: '5', base: 'two' });
    expect(expensesOf(without).expenses).toHaveLength(1);
    const both = newCase();
    both.files.push(...withMeta.files, ...without.files);
    const { expenses } = expensesOf(both);
    expect(expenses).toHaveLength(1);
    expect(expenses?.[0]?.id).toBe(expensesOf(withMeta).expenses?.[0]?.id);
  });

  test('two invoices in one file are two entries', () => {
    const c = newCase();
    const one = invoiceXml([FLOUR], { number: '1' });
    const body = /<FatturaElettronicaBody>.*<\/FatturaElettronicaBody>/s.exec(one)?.[0] as string;
    const two = one.replace('</p:FatturaElettronica>', `${body.replace('<Numero>1</Numero>', '<Numero>2</Numero>')}</p:FatturaElettronica>`);
    c.writeInvoice('both', two, '9000000011');
    expect(expensesOf(c).expenses).toHaveLength(2);
  });

  test('the same invoice in two files counts once, and loading again gives the same ids', () => {
    const c = newCase();
    c.add([FLOUR], { number: '3' });
    const first = expensesOf(c).expenses;
    const again = expensesOf(c).expenses;
    expect(again?.map((e) => e.id)).toEqual(first?.map((e) => e.id));
    const twice = newCase();
    twice.add([FLOUR], { number: '3', sdi: '9000000020', base: 'x1' });
    twice.add([FLOUR], { number: '3', sdi: '9000000021', base: 'x2' });
    expect(expensesOf(twice).expenses).toHaveLength(1);
  });

  test('the ids carry the venue: another venue gets other ids and another supplier key', () => {
    const c = newCase();
    c.add([FLOUR]);
    const a = expensesOf(c, { salt: 'venue-a' }).expenses?.[0];
    const b = expensesOf(c, { salt: 'venue-b' }).expenses?.[0];
    expect(a?.id).not.toBe(b?.id);
    expect(a?.supplierKey).not.toBe(b?.supplierKey);
  });

  test('the import log never hides an invoice from the register', () => {
    const c = newCase();
    c.add([FLOUR], { number: '8' });
    const first = expensesOf(c);
    const docId = c.load().documents[0]?.docId as string;
    const aside = expensesOf(c, { alreadyImported: new Set([docId]) });
    expect(aside.alreadyImported).toHaveLength(1);
    expect(aside.expenses).toEqual(first.expenses);
  });

  test('older than 24 months is never written; exactly 24 months ago is kept', () => {
    expect(retentionDay(NOW)).toBe('2026-12-13');
    expect(oldestKept(NOW)).toBe('2024-12-13');
    const c = newCase();
    c.add([FLOUR], { date: '2024-12-12', number: 'a' });
    c.add([FLOUR], { date: '2024-12-13', number: 'b' });
    c.add([FLOUR], { date: '2024-12-14', number: 'c' });
    const { expenses, expensesUnread } = expensesOf(c);
    expect(expenses?.map((e) => e.date).sort()).toEqual(['2024-12-13', '2024-12-14']);
    expect(expensesUnread).toBe(0);
  });

  test('a date that is not a day, or a month to come, is not written and is counted', () => {
    const c = newCase();
    c.add([FLOUR], { date: '2026-02-30', number: 'a' });
    c.add([FLOUR], { date: '2027-03-01', number: 'b' });
    c.add([FLOUR], { date: '2026-12-31', number: 'c' });
    const { expenses, expensesUnread } = expensesOf(c);
    expect(expenses?.map((e) => e.date)).toEqual(['2026-12-31']);
    expect(expensesUnread).toBe(2);
  });

  test('a supplier with no name is stored as «?» (the rules refuse an empty one) and a long one is cut', () => {
    const c = newCase();
    c.add([FLOUR], { name: '   ', number: 'a' });
    c.add([FLOUR], { name: 'X'.repeat(300), vat: '00000000002', number: 'b' });
    const names = (expensesOf(c).expenses ?? []).map((e) => e.supplierName).sort();
    expect(names).toEqual(['?', 'X'.repeat(200)]);
  });

  test('skipped products and an owner-sales invoice do not matter: a sales invoice is not a cost', () => {
    const c = newCase();
    c.add([FLOUR], { buyerVat: '99999999999', number: '1' });
    c.add([FLOUR], { buyerVat: '99999999999', number: '2' });
    c.add([FLOUR], { vat: '99999999999', buyerVat: '11111111111', number: '3' });
    expect(expensesOf(c).expenses).toHaveLength(2);
  });

  test('a file of sales alone is not a file of costs: nothing enters, every invoice is counted as not read', () => {
    const c = newCase();
    c.add([FLOUR], { vat: '99999999999', buyerVat: '11111111111', number: '1' });
    c.add([FLOUR], { vat: '99999999999', buyerVat: '22222222222', number: '2' });
    c.add([FLOUR], { vat: '99999999999', buyerVat: '33333333333', number: '3' });
    const { expenses, expensesUnread } = expensesOf(c);
    expect(expenses).toEqual([]);
    expect(expensesUnread).toBe(3);
    // Even when one client holds most of them, and so looks like the owner of the file.
    c.add([FLOUR], { vat: '99999999999', buyerVat: '11111111111', number: '4' });
    c.add([FLOUR], { vat: '99999999999', buyerVat: '11111111111', number: '5' });
    expect(expensesOf(c).expenses).toEqual([]);
  });

  test('one supplier alone, or a buyer nobody named, is a file of costs', () => {
    const c = newCase();
    c.add([FLOUR], { buyerVat: '11111111111', number: '1' });
    c.add([FLOUR], { buyerVat: '11111111111', number: '2' });
    c.add([FLOUR], { number: '3' });
    expect(expensesOf(c).expenses).toHaveLength(3);
    expect(looksLikeSales([])).toBe(false);
  });

  test('⚠️ two suppliers whose files read the same once the tax code is blanked are two costs (no SDI id)', () => {
    const c = newCase();
    const spec = { date: '2026-11-03', number: '7' };
    c.writeInvoice('ITRSSMRA80A01H501U_00001', invoiceXml([FLOUR], { ...spec, name: 'PRIMO ESEMPIO', vat: '', taxCode: 'RSSMRA80A01H501U' }), null);
    c.writeInvoice('ITVRDLGI75B02F205X_00001', invoiceXml([FLOUR], { ...spec, name: 'SECONDO ESEMPIO', vat: '', taxCode: 'VRDLGI75B02F205X' }), null);
    const result = expensesOf(c);
    expect((result.expenses ?? []).map((e) => e.supplierName).sort()).toEqual(['PRIMO ESEMPIO', 'SECONDO ESEMPIO']);
    // For the import of the products nothing changes: the second is still set aside, as before.
    const plain = c.build({ salt: VENUE, now: NOW });
    expect(result.duplicates).toBe(plain.duplicates);
    expect(result.documents).toEqual(plain.documents);
    expect(result.products).toEqual(plain.products);
  });

  test('a simplified invoice is counted as not read', () => {
    const c = newCase();
    c.add([FLOUR]);
    c.files.push({ name: 'semplificata.xml', bytes: bytesOf('<?xml version="1.0"?><p:FatturaElettronicaSemplificata xmlns:p="urn:x"></p:FatturaElettronicaSemplificata>') });
    expect(expensesOf(c)).toMatchObject({ expensesUnread: 1 });
  });

  test('⚠️ an error while the register is worked out never stops the import', () => {
    const c = newCase();
    c.add([FLOUR]);
    const plain = c.build({ salt: VENUE, now: NOW });
    const result = expensesOf(c, { salt: { toString() { throw new Error('boom'); } } as unknown as string, noVatKey: () => 'k' });
    expect(result.expensesFailed).toBe(true);
    expect(result.expenses).toEqual([]);
    expect(result.importFile).toEqual(plain.importFile);
  });

  test('a lone document without metadata still reads a metadata file when it has one', () => {
    const c = newCase();
    c.writeInvoice('m', invoiceXml([FLOUR]), null);
    c.files.push({ name: 'm_MT_001.xml', bytes: bytesOf(metadataXml('9000000030')) });
    expect(expensesOf(c).expenses).toHaveLength(1);
  });
});

describe('the first guess', () => {
  test('food is ingredients', () => {
    expect(guessCategory([line('FARINA TIPO 00 KG 25', 100, { vatRate: 4, unit: 'KG' })])).toBe('ingredients');
  });

  test('packaging, resale and other come from the line type', () => {
    expect(guessCategory([line('SCATOLA TORTA 30X30X12', 80)])).toBe('packaging');
    expect(guessCategory([line('COCA COLA LATTINA CL 33', 80, { vatRate: 10 })])).toBe('resale');
    expect(guessCategory([line('DETERSIVO PAVIMENTI', 80)])).toBe('other');
  });

  test('energy: by the unit or by the words', () => {
    expect(guessCategory([line('CONSUMO', 90, { unit: 'kWh' })])).toBe('energy');
    expect(guessCategory([line('Fornitura gas naturale', 90, { unit: 'Smc' })])).toBe('energy');
    expect(guessCategory([line('SERVIZIO IDRICO INTEGRATO', 90)])).toBe('energy');
    expect(guessCategory([line('Quota fissa', 90)])).toBe('energy');
  });

  test('«acqua» alone is a drink, not a water bill', () => {
    expect(guessCategory([line('ACQUA MINERALE 6X1,5L', 90, { vatRate: 10 })])).toBe('resale');
  });

  test('maintenance and services, only without a food word', () => {
    expect(guessCategory([line('INTERVENTO DI MANUTENZIONE FORNO', 300)])).toBe('maintenance');
    expect(guessCategory([line('RICAMBI FORNO', 300)])).toBe('maintenance');
    expect(guessCategory([line('CANONE NOLEGGIO MACCHINA CAFFE', 300)])).toBe('services');
    expect(guessCategory([line('CONSULENZA PAGHE', 300)])).toBe('services');
    expect(guessCategory([line('COMMISSIONI POS', 30)])).toBe('services');
    expect(guessCategory([line('NOLEGGIO FRIGO', 30)])).toBe('services');
    expect(guessCategory([line('FARINA PER INTERVENTO', 300, { vatRate: 4 })])).toBe('ingredients');
  });

  test('TD06 is services whatever the lines say', () => {
    expect(guessCategory([line('FARINA TIPO 00', 300, { vatRate: 4 })], 'TD06')).toBe('services');
  });

  test('an unknown word at 22 % VAT is other; at a food VAT it stays an ingredient', () => {
    expect(guessCategory([line('SERVIZIO VARIO XYZ', 300, { vatRate: 22 })])).toBe('other');
    expect(guessCategory([line('PRODOTTO XYZ', 300, { vatRate: 4 })])).toBe('ingredients');
  });

  test('mixed lines: the category with the most money wins, and a tie never depends on the order', () => {
    const food = line('FARINA TIPO 00', 300, { vatRate: 4 });
    const box = line('SCATOLA TORTA 30X30X12', 100);
    expect(guessCategory([box, food])).toBe('ingredients');
    expect(guessCategory([line('SCATOLA TORTA 30X30X12', 300), line('FARINA TIPO 00', 300, { vatRate: 4 })])).toBe('ingredients');
    expect(guessCategory([line('FARINA TIPO 00', 300, { vatRate: 4 }), line('SCATOLA TORTA 30X30X12', 300)])).toBe('ingredients');
  });

  test('a credit note with negative lines is filed with what it gives back', () => {
    expect(guessCategory([line('FARINA TIPO 00', -40, { vatRate: 4 })], 'TD04')).toBe('ingredients');
    expect(guessCategory([line('FARINA TIPO 00', 40, { vatRate: 4 })], 'TD04')).toBe('ingredients');
  });

  test('no lines, or no money, is other', () => {
    expect(guessCategory([])).toBe('other');
    expect(guessCategory([line('FARINA', 0)])).toBe('other');
  });
});

describe('money and dates', () => {
  test('cents: never NaN, rounded once', () => {
    expect(toCents(Number.NaN)).toBe(0);
    expect(toCents('12' as unknown as number)).toBe(0);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(fromCents(Number.POSITIVE_INFINITY)).toBe(0);
    expect(fromCents(1e12)).toBe(10_000_000);
    expect(fromCents(-1e12)).toBe(-10_000_000);
  });

  test('the writer and the nightly deleter agree on the oldest day, on every date tried', () => {
    const spec = KINDS.find((k: { kind: string }) => k.kind === 'expenses');
    expect(spec).toBeDefined();
    for (const iso of ['2026-12-13T10:00:00Z', '2026-06-30T23:30:00Z', '2026-03-31T00:30:00Z', '2028-02-29T12:00:00Z', '2027-01-01T00:00:00Z']) {
      const now = new Date(iso);
      expect(oldestKept(now)).toBe(cutoffFor(spec, now.getTime()));
      // what the writer keeps, the night keeps; what the writer refuses is older than the cutoff
      expect(decide(spec, { date: oldestKept(now) }, now.getTime())).toBe('keep');
    }
  });

  test('a month, and the retention day', () => {
    expect(monthOf('2026-12-13')).toBe('2026-12');
    expect(monthOf('2026-13-01')).toBe('');
    expect(monthOf(undefined)).toBe('');
    expect(monthsBefore('2028-02-29', 24)).toBe('2026-02-28');
    expect(oldestKept(new Date('2026-12-13T23:30:00Z'))).toBe('2024-12-13');
    expect(oldestKept('not a clock')).toBe('');
  });
});

describe('reading the register', () => {
  const entry = (id: string, date: string, supplierKey: string, net: number, guess: ExpenseEntry['guess']): ExpenseEntry => ({
    id, bakery: VENUE, date, supplierKey, supplierName: `S-${supplierKey}`, net, guess,
  });
  const entries = [
    entry('1', '2026-11-03', 'a', 100.1, 'ingredients'),
    entry('2', '2026-11-10', 'a', 0.2, 'ingredients'),
    entry('3', '2026-11-12', 'b', -30, 'packaging'),
    entry('4', '2026-11-15', 'c', 500, 'energy'),
    entry('5', '2026-10-15', 'c', 999, 'energy'),
  ];

  test('totals of a month, in cents, largest first, only categories that have invoices', () => {
    const totals = monthTotals(entries, '2026-11', {});
    expect(totals.total).toBe(570.3);
    expect(totals.categories.map((c) => [c.category, c.amount, c.count])).toEqual([
      ['energy', 500, 1], ['ingredients', 100.3, 2], ['packaging', -30, 1],
    ]);
    expect(totals.categories[1]?.entries.map((e) => e.id)).toEqual(['2', '1']);
  });

  test('a negative category is allowed, and its bar is empty', () => {
    expect(barShare(-30, 500)).toBe(0);
    expect(barShare(250, 500)).toBe(0.5);
    expect(barShare(900, 500)).toBe(1);
    expect(barShare(10, 0)).toBe(0);
    expect(barShare(Number.NaN, 5)).toBe(0);
  });

  test('the venue\'s choice moves every invoice of the supplier, past ones too', () => {
    const choices = { a: 'other', zzz: 'nonsense' };
    expect(categoryOf(entries[0] as ExpenseEntry, choices)).toBe('other');
    expect(categoryOf(entries[2] as ExpenseEntry, choices)).toBe('packaging');
    expect(categoryOf({ supplierKey: 'zzz', guess: 'energy' }, choices)).toBe('energy');
    expect(categoryOf({ supplierKey: 'q', guess: 'bad' as never }, null)).toBe('other');
    const moved = monthTotals(entries, '2026-11', choices);
    expect(moved.categories.find((c) => c.category === 'other')?.count).toBe(2);
  });

  test('every category is listed once', () => {
    expect(new Set(EXPENSE_CATEGORIES).size).toBe(7);
  });

  test('ids are 40 hex characters and differ with every part', () => {
    const base = expenseId('v', 'k', 'TD01', '2026-01-01', '1');
    expect(base).toMatch(/^[0-9a-f]{40}$/);
    for (const other of [
      expenseId('w', 'k', 'TD01', '2026-01-01', '1'), expenseId('v', 'l', 'TD01', '2026-01-01', '1'),
      expenseId('v', 'k', 'TD04', '2026-01-01', '1'), expenseId('v', 'k', 'TD01', '2026-01-02', '1'),
      expenseId('v', 'k', 'TD01', '2026-01-01', '2'),
    ]) expect(other).not.toBe(base);
    expect(expenseSupplierKey('v', 'k')).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('the documents straight from the reader', () => {
  test('buildExpenseEntries without a clock keeps every day and reads no month to come', () => {
    const c = newCase();
    c.add([FLOUR], { date: '2010-01-01' });
    const docs = c.load({ withNet: true }).documents;
    expect(buildExpenseEntries(docs, { venueId: VENUE, now: undefined }).entries).toHaveLength(1);
  });
});
