import { describe, expect, it } from 'vitest';
import { moneyOf } from '@mise/shared/currency';
import { bookingFixture } from '../testing/fakeBookingsSource';
import type { BookingLine } from './bookingModel';
import { slipUnitWords } from './bookingWords';
import { BIG_COLUMNS, COLUMNS, wrapLines } from './receiptPrinter';
import { customerSlipLines, labSlipDocuments, labSlipLines, twoColumns } from './slipText';

// The slips as lines for the receipt printer: the same content as the browser's slips (bookings rebuild step 4). ⚠️ Fake customers.

const money = moneyOf('€', { decimal: ',', group: '.', symbolAfter: true });
const words = {
  title: 'Prenotazione N. 12', when: 'Ritiro: gio 24 dic', time: 'dalle 09:00 alle 10:00',
  total: 'Totale', deposit: 'Acconto', toPay: 'Da pagare',
  privacy: 'Il tuo nome serve solo per questo ordine e viene cancellato 30 giorni dopo il ritiro.',
};
const line = (over: Partial<BookingLine>): BookingLine => ({
  recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name: 'X', qty: 1, unit: 'pcs', note: '',
  ...over,
});
const SCACCIATA = line({ productId: 'pS', name: 'Scacciata broccoli', qty: 2, weightKg: 1.5, unitPrice: 24, note: 'senza cipolla, + provola' });
const CANNOLI = line({ productId: 'pC', name: 'Cannoli siciliani', qty: 12, unitPrice: 2 });
const booking = bookingFixture({
  id: 'A', number: 12, customerName: 'Anna Finta', phone: '+39 333 000 0000', mode: 'pickup', address: '',
  date: '2026-12-24', time: '09:00', slotEnd: '10:00', total: 72, deposit: 20, notes: 'Suonare due volte',
  lines: [SCACCIATA, CANNOLI],
});
const paper = { locale: 'it-IT', units: slipUnitWords({ country: 'IT' }) };
// The money is written with a no-break space («48,00 €»); the printer gets a plain one (receiptPrinter's wrapLines).
const text = (lines: ReadonlyArray<{ text: string }>) => lines.map(l => l.text).join('\n').replace(/ /g, ' ');

describe('the lab slips for the receipt printer', () => {
  it('⚠️ one slip: the name and the pieces double size, a dashed line, the product bold, each piece of the note double size — nothing else', () => {
    const lines = labSlipLines({ ...paper, name: 'Anna Finta', count: 14, lines: [{ ...SCACCIATA, qty: 1 }] });
    expect(lines).toEqual([
      { text: 'Anna Finta         14', style: 'big' },
      { text: '-'.repeat(COLUMNS), style: 'normal' },
      { text: 'Scacciata broccoli', style: 'bold' },
      { text: '1,5 kg', style: 'bold' },
      { text: 'senza cipolla', style: 'big' },
      { text: '+ provola', style: 'big' },
    ]);
    const all = text(lines);
    // No date, no time, no number, no price, no phone, no address, no booking notes.
    for (const secret of ['24', '09:00', 'N. 12', '€', '48', '333', 'Suonare']) expect(all).not.toContain(secret);
  });

  it('«Uno per pezzo»: one document per slip, so each is cut on its own; a line of 12 cannoli says «12 ×»', () => {
    const docs = labSlipDocuments({ ...paper, name: 'Anna Finta', count: 3, slips: [[{ ...SCACCIATA, qty: 1 }], [{ ...SCACCIATA, qty: 1 }], [CANNOLI]] });
    expect(docs).toHaveLength(3);
    expect(docs.every(doc => doc[0]?.text === 'Anna Finta          3')).toBe(true);
    expect(docs[2]?.[2]).toEqual({ text: '12 × Cannoli siciliani', style: 'bold' });
  });

  it('«Tutto insieme»: one document with every product and its note', () => {
    const [doc] = labSlipDocuments({ ...paper, name: 'Anna Finta', count: 14, slips: [[SCACCIATA, CANNOLI]] });
    expect(text(doc ?? [])).toBe(['Anna Finta         14', '-'.repeat(COLUMNS), '2 × Scacciata broccoli', '1,5 kg', 'senza cipolla', '+ provola',
      '12 × Cannoli siciliani'].join('\n'));
  });
});

describe('the pieces beside the name', () => {
  const head = (name: string, count: number) => {
    const out = labSlipLines({ ...paper, name, count, lines: [CANNOLI] });
    return out.slice(0, out.findIndex(l => l.text.startsWith('-')));
  };

  it('⚠️ share the name\x27s line when both fit, else stand on their own line against the right edge, whole', () => {
    expect(BIG_COLUMNS).toBe(21);
    // 17 + 1 + 3 = 21: still one line. One letter more: two.
    expect(head('a'.repeat(17), 123)).toEqual([{ text: `${'a'.repeat(17)} 123`, style: 'big' }]);
    expect(head('a'.repeat(18), 123)).toEqual([{ text: 'a'.repeat(18), style: 'big' }, { text: `${' '.repeat(18)}123`, style: 'big' }]);
    const long = head('b'.repeat(80), 12);
    expect(long.at(-1)).toEqual({ text: `${' '.repeat(19)}12`, style: 'big' });
    // The printer\x27s own wrapping keeps the number\x27s line as it is, after the whole name.
    const printed = wrapLines(long);
    expect(printed.at(-1)?.text).toBe(`${' '.repeat(19)}12`);
    expect(printed.slice(0, -1).map(l => l.text).join('')).toBe('b'.repeat(80));
  });
});

describe('the booking\x27s general note on the receipt printer', () => {
  it('⚠️ is at the foot of EVERY lab slip, each comma piece double size, in both modes; blank prints nothing', () => {
    const generalNote = 'Suonare due volte, 0,5 kg extra';
    const one = labSlipLines({ ...paper, name: 'Anna Finta', count: 3, lines: [{ ...SCACCIATA, qty: 1 }], generalNote });
    expect(one.slice(-2)).toEqual([{ text: 'Suonare due volte', style: 'big' }, { text: '0,5 kg extra', style: 'big' }]);
    const docs = labSlipDocuments({ ...paper, name: 'Anna Finta', count: 3, slips: [[{ ...SCACCIATA, qty: 1 }], [CANNOLI]], generalNote });
    for (const doc of docs) expect(doc.slice(-2).map(l => l.text)).toEqual(['Suonare due volte', '0,5 kg extra']);
    const [together] = labSlipDocuments({ ...paper, name: 'x', count: 1, slips: [[SCACCIATA, CANNOLI]], generalNote });
    expect(together?.at(-1)).toEqual({ text: '0,5 kg extra', style: 'big' });
    expect(labSlipLines({ ...paper, name: 'x', count: 1, lines: [CANNOLI], generalNote: '  ' })).toEqual(labSlipLines({ ...paper, name: 'x', count: 1, lines: [CANNOLI] }));
  });

  it('is on the customer slip as plain text, after the lines and before the money', () => {
    const lines = customerSlipLines({ ...paper, booking, words, venueName: 'Panificio Prova', money });
    const at = lines.findIndex(l => l.text === 'Suonare due volte');
    expect(lines[at]?.style).toBe('normal');
    expect(lines[at - 1]?.text).toMatch(/Cannoli siciliani/);
    expect(lines.findIndex(l => l.text.startsWith('Totale'))).toBeGreaterThan(at);
    expect(customerSlipLines({ ...paper, booking: { ...booking, notes: ' ' }, words, venueName: '', money }).map(l => l.text)).not.toContain('Suonare due volte');
  });

  it('⚠️ a product note longer than the paper keeps its 3-space indent on every wrapped line', () => {
    const note = 'senza cipolla, con molta provola affumicata e un po\x27 di origano fresco';
    const lines = customerSlipLines({ ...paper, booking: { ...booking, lines: [{ ...SCACCIATA, note }] }, words, venueName: '', money });
    const noteLines = lines.filter(l => l.text.startsWith('   '));
    expect(noteLines.length).toBeGreaterThan(1);
    expect(noteLines.every(l => l.text.length <= COLUMNS && /^ {3}[^ ]/.test(l.text))).toBe(true);
    expect(noteLines.map(l => l.text.trim()).join(' ')).toBe(note);
  });
});

describe('the customer slip for the receipt printer', () => {
  const lines = customerSlipLines({ ...paper, booking, words, venueName: 'Panificio Prova', money });
  const customer = text(lines);

  it('the venue, «Prenotazione N. 12», the name double size, the day and the slot', () => {
    expect(lines.slice(0, 5)).toEqual([
      { text: 'Panificio Prova', style: 'bold' },
      { text: 'Prenotazione N. 12', style: 'bold' },
      { text: 'Anna Finta', style: 'big' },
      { text: 'Ritiro: gio 24 dic', style: 'bold' },
      { text: 'dalle 09:00 alle 10:00', style: 'bold' },
    ]);
  });

  it('the numbered lines with what each comes to, the note under its line', () => {
    expect(customer).toMatch(/^1\. 2 × Scacciata broccoli 1,5 kg +48,00 €$/m);
    expect(customer).toMatch(/^ {3}senza cipolla, \+ provola$/m);
    expect(customer).toMatch(/^2\. 12 × Cannoli siciliani +24,00 €$/m);
  });

  it('Totale and Acconto, then Da pagare double size against the edge of its half-width line', () => {
    expect(customer).toMatch(/^Totale +72,00 €$/m);
    expect(customer).toMatch(/^Acconto +20,00 €$/m);
    const due = lines.find(l => l.text.startsWith('Da pagare'));
    expect(due).toMatchObject({ style: 'big' });
    expect(due?.text).toHaveLength(BIG_COLUMNS);
    expect(customer.endsWith(words.privacy)).toBe(true);
    expect(customer).not.toContain('333');
    // Padded lines never pass the paper's width.
    expect(lines.filter(l => / {2,}\S/.test(l.text)).every(l => l.text.length <= COLUMNS)).toBe(true);
  });

  it('⚠️ «plain letters only» is applied before the layout: every price still sits on its line, against the right edge', () => {
    const plain = customerSlipLines({ ...paper, booking, words, venueName: 'Panificio Città', money, plain: true });
    const all = plain.map(l => l.text).join('\n');
    expect(all).toMatch(/^1\. 2 x Scacciata broccoli 1,5 kg +48,00 EUR$/m);
    expect(all).toContain("Panificio Citta'");
    expect(all).not.toMatch(/[^\x20-\x7e\n]/);
    expect(plain.filter(l => l.style !== 'big' && /\S {2,}\S/.test(l.text)).every(l => l.text.length === COLUMNS)).toBe(true);
    expect(plain.find(l => l.text.startsWith('Da pagare'))?.text).toMatch(/^Da pagare +52,00 EUR$/);
  });

  it('puts a figure against the right edge, on its own line when the words are too long', () => {
    expect(twoColumns('Totale', '42,50 €')[0]?.text).toHaveLength(COLUMNS);
    const long = twoColumns('x'.repeat(40), '42,50 €');
    expect(long).toHaveLength(2);
    expect(long[1]?.text).toBe(`${' '.repeat(COLUMNS - 7)}42,50 €`);
    expect(twoColumns('Solo', '')).toEqual([{ text: 'Solo', style: 'normal' }]);
  });
});
