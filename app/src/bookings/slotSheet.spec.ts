import { describe, expect, it } from 'vitest';
import { bookingFixture, priceListOf } from '../testing/fakeBookingsSource';
import type { Booking, BookingLine } from './bookingModel';
import { generateSlots } from './bookingSettings';
import { slipUnitWords } from './bookingWords';
import { perPieceProducts } from './labSlips';
import {
  RECT, SIZES, defaultGroup, groupPieces, sameProductTwoWeights, sheetBookings, sheetPages, sheetSlips, slipBox, slipHeight, slotGroups,
} from './slotSheet';
import type { SheetSlip } from './slotSheet';

// «Stampa fascia»: the grouping, the slips and their places on the A4 sheets, worked by hand. ⚠️ Fake customers and products.

const line = (over: Partial<BookingLine>): BookingLine => ({
  recipeId: null, productId: null, unitPrice: null, packSize: null, packUnit: null, weightKg: null, name: 'X', qty: 1, unit: 'pcs', note: '',
  ...over,
});
const SCACCIATA = line({ productId: 'pS', name: 'Scacciata broccoli', qty: 3, weightKg: 1.5 });
const CANNOLI = line({ productId: 'pC', name: 'Cannoli siciliani', qty: 12 });
const PER_PIECE = perPieceProducts(priceListOf([
  { productId: 'pS', name: 'Scacciata broccoli', price: 16, per: 'kg', perPiece: true },
  { productId: 'pC', name: 'Cannoli siciliani', price: 2, per: 'piece' },
]).items, true);

const booking = (id: string, over: Partial<Booking> = {}) => bookingFixture({
  id, customerName: `Cliente ${id}`, date: '2026-12-30', time: '19:00', lines: [SCACCIATA], notes: '', ...over,
});
const SLOTS = generateSlots('18:00', '20:00', 30);
const OPTIONS = { locale: 'it-IT', unitWord: slipUnitWords({ country: 'IT' }), showWeight: true };
const slipsOf = (bookings: readonly Booking[], showWeight = true) => sheetSlips(bookings, PER_PIECE, { ...OPTIONS, showWeight });

const slip = (over: Partial<SheetSlip> = {}): SheetSlip => ({
  name: 'Anna Finta', count: 1, qty: '', product: 'Scacciata', weight: '1,5 kg', notes: [], general: [], ...over,
});
const words = (length: number) => 'senza cipolla e provola '.repeat(Math.ceil(length / 24)).slice(0, length).trim();
const WORST = slip({
  name: words(80), count: 123, product: words(200), notes: [words(300)], general: [words(500)],
});

describe('which bookings', () => {
  it('the day\'s, still to hand over: cancelled, collected and other days are left out', () => {
    const all = [
      booking('a'), booking('b', { status: 'ready' }), booking('c', { status: 'cancelled' }), booking('d', { status: 'collected' }),
      booking('e', { date: '2026-12-31' }),
    ];
    expect(sheetBookings(all, '2026-12-30').map(b => b.id)).toEqual(['a', 'b']);
  });
});

describe('the slots', () => {
  it('a booking belongs to the slot holding its time, the end excluded; outside every slot, to its hour; none is lost', () => {
    const bookings = [
      booking('a', { time: '19:00' }), booking('b', { time: '19:29' }), booking('c', { time: '19:30' }),
      booking('d', { time: '20:00' }), booking('e', { time: '07:45' }), booking('f', { time: '23:10' }),
    ];
    const groups = slotGroups(bookings, SLOTS);
    expect(groups.map(g => [g.key, g.bookings.map(b => b.id).join('')])).toEqual([
      ['07:00-08:00', 'e'], ['19:00-19:30', 'ab'], ['19:30-20:00', 'c'], ['20:00-21:00', 'd'], ['23:00-24:00', 'f'],
    ]);
    expect(groups.flatMap(g => g.bookings)).toHaveLength(bookings.length);
  });

  it('a venue with no slots groups by the hour', () => {
    const groups = slotGroups([booking('a', { time: '19:00' }), booking('b', { time: '19:59' }), booking('c', { time: '20:00' })], null);
    expect(groups.map(g => [g.start, g.end, g.bookings.length])).toEqual([['19:00', '20:00', 2], ['20:00', '21:00', 1]]);
  });

  it('inside a slot: by time, then name, then number', () => {
    const [group] = slotGroups([
      booking('z', { time: '19:10', customerName: 'Anna' }),
      booking('y', { time: '19:00', customerName: 'Bruno', number: 1 }),
      booking('x', { time: '19:00', customerName: 'Anna', number: 9 }),
      booking('w', { time: '19:00', customerName: 'Anna', number: 2 }),
    ], SLOTS);
    expect(group?.bookings.map(b => b.id)).toEqual(['w', 'x', 'y', 'z']);
  });

  it('chosen at the start: today the first slot not yet ended, else the first', () => {
    const groups = slotGroups([booking('a', { time: '18:00' }), booking('b', { time: '19:00' })], SLOTS);
    expect(defaultGroup(groups, true, '18:29')?.start).toBe('18:00');
    expect(defaultGroup(groups, true, '18:30')?.start).toBe('19:00');
    expect(defaultGroup(groups, true, '22:00')?.start).toBe('18:00');
    expect(defaultGroup(groups, false, '18:45')?.start).toBe('18:00');
    expect(defaultGroup([], true, '18:45')).toBeNull();
  });
});

describe('the slips', () => {
  it('3 scacciate give 3 slips, each with 3', () => {
    const slips = slipsOf([booking('a')]);
    expect(slips).toHaveLength(3);
    expect(slips.map(s => s.count)).toEqual([3, 3, 3]);
    expect(slips[0]).toMatchObject({ qty: '', product: 'Scacciata broccoli', weight: '1,5 kg' });
  });

  it('2 scacciate and 1 line of 12 cannoli: 3 on all three; the 12 cannoli are one slip with their quantity', () => {
    const two = booking('a', { lines: [{ ...SCACCIATA, qty: 2 }, CANNOLI] });
    const slips = slipsOf([two]);
    expect(slips.map(s => s.count)).toEqual([3, 3, 3]);
    expect(slips[2]).toMatchObject({ qty: '12 ×', product: 'Cannoli siciliani', weight: '' });
    const [group] = slotGroups([two, booking('b')], SLOTS);
    expect(group === undefined ? 0 : groupPieces(group, PER_PIECE)).toBe(6);
  });

  it('the line\'s note in pieces and the booking\'s note on every slip', () => {
    const slips = slipsOf([booking('a', { lines: [{ ...SCACCIATA, qty: 2, note: 'senza cipolla, + provola' }], notes: 'ben cotta' })]);
    for (const s of slips) expect([s.notes, s.general]).toEqual([['senza cipolla', '+ provola'], ['ben cotta']]);
  });

  it('with the switch off no weight; a quantity in kilos is the order and stays', () => {
    expect(slipsOf([booking('a')], false).map(s => s.weight)).toEqual(['', '', '']);
    expect(slipsOf([booking('a', { lines: [line({ name: 'Focaccia', qty: 1.5, unit: 'kg' })] })], false)[0]?.qty).toBe('1,5 kg');
  });

  it('a booking with no readable line still has its slip', () => {
    expect(slipsOf([booking('a', { lines: [] })])).toMatchObject([{ name: 'Cliente a', product: '' }]);
  });

  it('⚠️ one product in two weights in one booking is named', () => {
    const two = booking('a', { lines: [SCACCIATA, { ...SCACCIATA, weightKg: 2 }] });
    expect(sameProductTwoWeights([two, booking('b', { lines: [SCACCIATA, SCACCIATA] }), booking('c', { lines: [SCACCIATA, CANNOLI] })]))
      .toEqual(['Cliente a']);
  });
});

describe('the room a slip takes', () => {
  it('a usual slip takes one rectangle at the largest size', () => {
    expect(slipBox(slip({ notes: ['senza cipolla'] }))).toEqual({ span: 1, rows: 1, size: 0 });
  });

  it('a longer note steps the text down before taking a second rectangle, then takes more', () => {
    const boxes = [20, 90, 200, 300].map(length => slipBox(slip({ notes: [words(length)] })));
    expect(boxes[0]).toEqual({ span: 1, rows: 1, size: 0 });
    expect(boxes[1]?.size).toBeGreaterThan(0);
    expect(boxes[1]?.span).toBe(1);
    expect(boxes[2]?.span).toBe(2);
    expect(boxes[3]?.span).toBeGreaterThan(1);
  });

  it('⚠️ the worst texts the form accepts fit a box on one page, also written all in wide capitals', () => {
    for (const worst of [WORST, { ...WORST, name: 'W'.repeat(80), product: 'W'.repeat(200), notes: ['W'.repeat(300)], general: ['W'.repeat(500)] }]) {
      const box = slipBox(worst);
      expect(box.span).toBe(3);
      expect(box.rows).toBeLessThan(RECT.rows);
      expect(slipHeight(worst, SIZES[box.size] ?? SIZES[0]!, box.span * RECT.width - 4.6)).toBeLessThanOrEqual(box.rows * RECT.height - 3.6);
    }
  });
});

describe('the pages', () => {
  const many = (n: number) => Array.from({ length: n }, () => slip());
  // Two rectangles side by side.
  const DOUBLE = slip({ notes: [words(200)] });
  const places = (slips: SheetSlip[]) => sheetPages(slips).map(page => page.map(p => [p.row, p.col, p.span, p.rows]));

  it('0, 1, 21 and 22 slips', () => {
    expect(sheetPages([])).toEqual([]);
    expect(places(many(1))).toEqual([[[0, 0, 1, 1]]]);
    const full = places(many(21));
    expect(full).toHaveLength(1);
    expect(full[0]?.[20]).toEqual([6, 2, 1, 1]);
    const over = places(many(22));
    expect(over.map(page => page.length)).toEqual([21, 1]);
    expect(over[1]).toEqual([[0, 0, 1, 1]]);
  });

  it('a double slip that does not fit at the end of a row starts the next one', () => {
    expect(slipBox(DOUBLE)).toMatchObject({ span: 2, rows: 1 });
    expect(places([slip(), slip(), DOUBLE, slip()])).toEqual([[[0, 0, 1, 1], [0, 1, 1, 1], [1, 0, 2, 1], [1, 2, 1, 1]]]);
  });

  it('a double slip at the end of a page starts the next page; so does a slip of several rows', () => {
    const pages = places([...many(20), DOUBLE]);
    expect(pages.map(page => page.length)).toEqual([20, 1]);
    expect(pages[1]).toEqual([[0, 0, 2, 1]]);
    const rows = slipBox(WORST).rows;
    expect(rows).toBeGreaterThan(1);
    const tall = places([...many(19), WORST, slip()]);
    expect(tall[1]).toEqual([[0, 0, 3, rows], [rows, 0, 1, 1]]);
  });
});

describe('no-break spaces', () => {
  it('are plain spaces on the slip, so the text wraps where the estimate wraps it', () => {
    const [first] = slipsOf([booking('N1', { customerName: 'Anna\u00a0Finta', notes: 'ben\u202fcotta' })]);
    expect(first?.name).toBe('Anna Finta');
    expect(first?.general).toEqual(['ben cotta']);
  });
});
