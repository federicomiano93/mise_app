// slotSheet.ts — «Stampa fascia»: the slips of every booking of one time slot on A4 sheets to cut out (28 Dec 2026). Pure: no React,
// no dictionary.
//
// The same slips as «Uno per pezzo» (labSlips.ts), of all the bookings of a slot, laid on rectangles of 65 × 35 mm, 3 a row, 7 rows a
// page.
//
// ⚠️⚠️ A NOTE IS NEVER CUT OR HIDDEN (it may be about an ingredient the customer cannot have). The text steps down to a readable
// minimum and then the slip takes more rectangles. How much room a text needs is ESTIMATED here (no DOM measuring), on purpose
// generously: a slip that takes a rectangle too many costs paper, one that takes too few prints over its neighbour.

import { isOpen } from './bookingModel';
import type { Booking } from './bookingModel';
import type { Slot } from './bookingSettings';
import { slipLineParts } from './bookingWords';
import type { UnitWords } from './bookingWords';
import { SLIPS_REFUSE_ABOVE, labSlips, noteParts, pieceCount } from './labSlips';

// ── Which bookings, in which slot ──

// The day's bookings to print: still to hand over. Cancelled and collected ones are left out.
export const sheetBookings = (bookings: readonly Booking[], day: string): Booking[] =>
  bookings.filter(booking => booking.date === day && isOpen(booking.status));

export type SlotGroup = {
  readonly key: string;
  readonly start: string;
  readonly end: string;
  // By time, then customer name, then booking number: one customer's slips stay together.
  readonly bookings: readonly Booking[];
};

// The hour a booking outside every slot is grouped in: 19:40 → 19:00–20:00.
function hourOf(time: string): Slot {
  const hour = Number(time.slice(0, 2));
  const two = (n: number) => String(n).padStart(2, '0');
  return { start: `${two(hour)}:00`, end: `${two(hour + 1)}:00` };
}

const byBooking = (a: Booking, b: Booking): number =>
  a.time.localeCompare(b.time) || a.customerName.localeCompare(b.customerName) || a.number - b.number;

// ⚠️ EVERY BOOKING LANDS IN A GROUP: the venue's slot holding its time, else (none does, or the venue has no slots) its hour.
export function slotGroups(bookings: readonly Booking[], slots: readonly Slot[] | null): SlotGroup[] {
  const groups = new Map<string, { slot: Slot; bookings: Booking[] }>();
  for (const booking of bookings) {
    const slot = slots?.find(s => booking.time >= s.start && booking.time < s.end) ?? hourOf(booking.time);
    const key = `${slot.start}-${slot.end}`;
    const group = groups.get(key) ?? { slot, bookings: [] };
    group.bookings.push(booking);
    groups.set(key, group);
  }
  return [...groups.entries()]
    .map(([key, group]) => ({ key, start: group.slot.start, end: group.slot.end, bookings: [...group.bookings].sort(byBooking) }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

// «Elenco»: the orders of the chosen slots as one list, by time then booking number (a slot outside the venue's own can overlap one).
export const listBookings = (groups: readonly SlotGroup[]): Booking[] =>
  groups.flatMap(group => group.bookings).sort((a, b) => a.time.localeCompare(b.time) || a.number - b.number);

// The slot chosen when the dialog opens: on today, the first one not yet ended; otherwise the first.
export function defaultGroup(groups: readonly SlotGroup[], isToday: boolean, now: string): SlotGroup | null {
  return (isToday ? groups.find(group => group.end > now) : undefined) ?? groups[0] ?? null;
}

// What is ticked in the dialog: the whole day (a slot that appears later is in it), or these slots by key.
export type SlotChoice = 'all' | readonly string[];

export const chosenGroups = (groups: readonly SlotGroup[], choice: SlotChoice): readonly SlotGroup[] =>
  choice === 'all' ? groups : groups.filter(group => choice.includes(group.key));

// One slot ticked or unticked. Out of the whole day, the others of the day stay.
export function toggleSlot(groups: readonly SlotGroup[], choice: SlotChoice, key: string): SlotChoice {
  const keys = chosenGroups(groups, choice).map(group => group.key);
  return keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key];
}

// The pieces of a group, counted without building the slips: the sum of the numbers its bookings' slips carry.
export const groupPieces = (group: SlotGroup, perPiece: ReadonlySet<string>): number =>
  group.bookings.reduce((sum, booking) => sum + pieceCount(booking, perPiece), 0);

// ⚠️ A mistyped quantity is ONE booking past the lab slips' own limit; a busy slot is many honest ones, so its sum has a far higher one.
export const SHEET_REFUSE_ABOVE = 1000;
export const sheetRefused = (group: SlotGroup, perPiece: ReadonlySet<string>): boolean =>
  groupPieces(group, perPiece) > SHEET_REFUSE_ABOVE || group.bookings.some(booking => pieceCount(booking, perPiece) > SLIPS_REFUSE_ABOVE);
// Several honest slots together past the same limit: fewer at a time, nobody mistyped anything.
export const tooManyTogether = (groups: readonly SlotGroup[], perPiece: ReadonlySet<string>): boolean =>
  groups.reduce((sum, group) => sum + groupPieces(group, perPiece), 0) > SHEET_REFUSE_ABOVE;

// The customers with the same product in two different weights in one booking: without the weight their slips look the same.
export function sameProductTwoWeights(bookings: readonly Booking[]): string[] {
  const names = bookings.filter(booking => {
    const weights = new Map<string, number | null>();
    return booking.lines.some(line => {
      const product = line.productId ?? line.name.trim().toLocaleLowerCase();
      const seen = weights.get(product);
      if (seen !== undefined && seen !== line.weightKg) return true;
      weights.set(product, line.weightKg);
      return false;
    });
  }).map(booking => booking.customerName);
  return [...new Set(names)];
}

// ── The slips ──

export type SheetSlip = {
  readonly name: string;
  // The pieces of the whole booking, the same number on each of its slips.
  readonly count: number;
  // The quantity written before the product («12 ×», «1,5 kg»), '' for one piece.
  readonly qty: string;
  readonly product: string;
  // The weight of one piece, '' when there is none or the switch is off.
  readonly weight: string;
  readonly notes: readonly string[];
  // The booking's general note, on every slip.
  readonly general: readonly string[];
};

// ⚠️ A no-break space (a note pasted from a chat) would not wrap on paper where the estimate below wraps it.
const plainSpaces = (text: string): string => text.replace(/[\u00a0\u2007\u202f]/g, ' ');

export function sheetSlips(
  bookings: readonly Booking[],
  perPiece: ReadonlySet<string>,
  { locale, unitWord, showWeight }: { locale: string; unitWord: UnitWords; showWeight: boolean },
): SheetSlip[] {
  return bookings.flatMap(booking => {
    const base = { name: plainSpaces(booking.customerName), count: pieceCount(booking, perPiece), general: noteParts(plainSpaces(booking.notes)) };
    const slips = labSlips(booking, perPiece, 'perPiece');
    // A booking with no readable line still gets its slip: none is lost.
    if (slips.length === 0) return [{ ...base, qty: '', product: '', weight: '', notes: [] }];
    return slips.flatMap(lines => lines.map(line => {
      const parts = slipLineParts(line, locale, unitWord, 'many');
      return { ...base, qty: parts.qty, product: plainSpaces(parts.name), weight: showWeight ? parts.size : '', notes: noteParts(plainSpaces(line.note)) };
    }));
  });
}

// ── How many rectangles a slip takes ──

export const RECT = Object.freeze({ width: 65, height: 35, columns: 3, rows: 7 });

// The sizes a slip's text steps through, in points, largest first; the last is the readable minimum.
export const SIZES = Object.freeze([
  { name: 13, product: 11, note: 11 },
  { name: 12, product: 10, note: 10 },
  { name: 11, product: 9.5, note: 9.5 },
  { name: 10, product: 9, note: 9 },
  { name: 9, product: 8, note: 8 },
]);

const NUMBER_PT = 18;
const MM_PER_PT = 0.3528;
const GAP = 0.8;

// A character's width in ems, rounded UP for the fonts the sheet uses (Roboto, Segoe UI).
function charEm(char: string): number {
  if (char === ' ') return 0.3;
  if ('MWmw@%'.includes(char)) return 0.95;
  if ('ijl.,:;\'!|’'.includes(char)) return 0.34;
  if (char >= '0' && char <= '9') return 0.62;
  // Beyond Latin letters (other scripts, emoji): a full square and more.
  if (char.charCodeAt(0) > 0x24f && !'–—×“”‘€'.includes(char)) return 1.2;
  return char !== char.toLowerCase() ? 0.76 : 0.6;
}

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(word => word !== '');

// The lines words of these widths (ems) wrap onto, `max` ems a line; a word longer than a line is broken (overflow-wrap).
function wrappedLines(words: readonly number[], max: number): number {
  let lines = words.length > 0 ? 1 : 0;
  let used = 0;
  for (const width of words) {
    if (used > 0 && used + 0.3 + width <= max) {
      used += 0.3 + width;
      continue;
    }
    if (used > 0) lines += 1;
    // Each line of a broken word can end up to one wide letter short of the edge: 1.2 ems kept spare.
    const broken = max - 1.2;
    const extra = width > max ? Math.ceil(width / broken) - 1 : 0;
    lines += extra;
    used = width - extra * broken;
  }
  return lines;
}

const emWidth = (word: string): number => [...word].reduce((sum, char) => sum + charEm(char), 0);

// The room a line has, in ems of a size: 5% kept spare.
const emsIn = (widthMm: number, pt: number, bold: boolean): number => (widthMm * 0.95) / (pt * MM_PER_PT * (bold ? 1.07 : 1));

const linesOf = (text: string, pt: number, widthMm: number, bold: boolean): number =>
  wrappedLines(wordsOf(text).map(emWidth), emsIn(widthMm, pt, bold));

// A highlighted paragraph: each piece carries 1 mm of black on each side.
function noteLines(pieces: readonly string[], pt: number, widthMm: number): number {
  const side = 1.2 / (pt * MM_PER_PT);
  const words = pieces.flatMap(piece => {
    const widths = wordsOf(piece).map(emWidth);
    return widths.map((width, i) => width + (i === 0 ? side : 0) + (i === widths.length - 1 ? side : 0));
  });
  return wrappedLines(words, emsIn(widthMm - 2.4, pt, true));
}

// The height a slip's content needs in a box `widthMm` wide, at a size.
export function slipHeight(slip: SheetSlip, size: (typeof SIZES)[number], widthMm: number): number {
  const line = (pt: number, leading: number) => pt * MM_PER_PT * leading;
  const boxWidth = String(slip.count).length * 0.66 * NUMBER_PT * MM_PER_PT + 4;
  const head = Math.max(linesOf(slip.name, size.name, widthMm - boxWidth - 2, true) * line(size.name, 1.2), line(NUMBER_PT, 1.1) + 1);
  let height = head;
  const product = [slip.qty, slip.product].filter(text => text !== '').join(' ');
  if (product !== '') height += GAP + linesOf(product, size.product, widthMm, true) * line(size.product, 1.2);
  if (slip.weight !== '') height += GAP + line(size.product, 1.2);
  for (const pieces of [slip.notes, slip.general]) {
    if (pieces.length > 0) height += GAP + noteLines(pieces, size.note, widthMm) * line(size.note, 1.4);
  }
  return height;
}

export type SlipBox = { readonly span: number; readonly rows: number; readonly size: number };

// One rectangle, then two side by side, then the full row, then more full rows; in each, the largest text that fits.
export function slipBox(slip: SheetSlip): SlipBox {
  const boxes = [
    { span: 1, rows: 1 }, { span: 2, rows: 1 },
    ...Array.from({ length: RECT.rows }, (_, i) => ({ span: RECT.columns, rows: i + 1 })),
  ];
  for (const box of boxes) {
    // Inside the padding and the cut line.
    const width = box.span * RECT.width - 4.6;
    const height = box.rows * RECT.height - 3.6;
    const size = SIZES.findIndex(candidate => slipHeight(slip, candidate, width) <= height);
    if (size >= 0) return { ...box, size };
  }
  // Beyond a whole page: only texts longer than the form accepts.
  return { span: RECT.columns, rows: RECT.rows, size: SIZES.length - 1 };
}

// ── Pages ──

export type PlacedSlip = SlipBox & { readonly slip: SheetSlip; readonly col: number; readonly row: number };

// The slips in order, left to right and top to bottom. ⚠️ A slip never splits across pages: one that does not fit in what is left of
// a row starts the next one, and the rectangles left blank are not drawn.
export function sheetPages(slips: readonly SheetSlip[]): PlacedSlip[][] {
  const pages: PlacedSlip[][] = [];
  let page: PlacedSlip[] = [];
  let row = 0;
  let col = 0;
  for (const slip of slips) {
    const box = slipBox(slip);
    if (col + box.span > RECT.columns) { row += 1; col = 0; }
    if (row + box.rows > RECT.rows) {
      pages.push(page);
      page = [];
      row = 0;
      col = 0;
    }
    page.push({ ...box, slip, col, row });
    if (box.rows > 1) { row += box.rows; col = 0; } else col += box.span;
    if (col >= RECT.columns) { row += 1; col = 0; }
  }
  if (page.length > 0) pages.push(page);
  return pages;
}
