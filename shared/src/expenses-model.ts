// expenses-model.ts — the costs register («Spese» / «Expenses»): what one invoice becomes in the register, which category it
// is guessed to be, and the totals of a month. NEW in Mise 2 (not a port: the old app has no costs register).
// Pure: no DOM, no Firebase, no clock (`now` is always handed in).
//
// ONE DOCUMENT PER INVOICE, `locations/{lid}/expenses/{id}` = { bakery, date, supplierKey, supplierName, net, guess } and
// NOTHING else (firestore.rules lists exactly these keys). Never stored: a VAT number, a tax code, an address, the invoice
// number, a line text, the file name, who imported it. 37 of the invoices measured on real zips come from natural persons.
//
// ⚠️ THE CATEGORY A PERSON CHOOSES IS NOT HERE. `guess` is only the first guess; the venue's choice per supplier lives in
// `expense-settings/main` and is applied when READING (`categoryOf`), so one write moves past and future invoices alike.

import { classify } from './invoice-zip/classify';
import { B_END, B_START } from './invoice-zip/py-compat';
import { FOOD_MORE_RE, FOOD_RE } from './invoice-zip/keywords';
import type { InvoiceDocument, InvoiceLine } from './invoice-zip/fatturapa';
import { sha256Hex } from './invoice-zip/sha256';

export const EXPENSE_CATEGORIES = ['ingredients', 'packaging', 'resale', 'energy', 'maintenance', 'services', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const isExpenseCategory = (value: unknown): value is ExpenseCategory =>
  typeof value === 'string' && (EXPENSE_CATEGORIES as readonly string[]).includes(value);

// The document as stored (the rules' whitelist).
export interface ExpenseDoc {
  bakery: string;
  date: string;
  supplierKey: string;
  supplierName: string;
  net: number;
  guess: ExpenseCategory;
}

export interface ExpenseEntry extends ExpenseDoc { id: string }

// The document types that are costs. TD04 (a credit note) is a cost with the opposite sign; anything else (TD16 and the like
// repeat an invoice already counted) is skipped and counted.
export const COST_TYPES: ReadonlySet<string> = new Set([
  'TD01', 'TD02', 'TD03', 'TD05', 'TD06', 'TD17', 'TD18', 'TD19', 'TD24', 'TD25', 'TD26', 'TD28',
]);
export const CREDIT_NOTE = 'TD04';

// The register keeps two years (the nightly retention, functions/retention-model.js: `expenses`, 24 months).
export const KEEP_MONTHS = 24;
// The rules' bounds on `net` and on the name.
export const MAX_NET = 10_000_000;
export const MAX_NAME = 200;
// A name nobody can read still needs a stored value: the rules refuse an empty one.
export const UNNAMED = '?';

// ── money ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Cents of an amount; anything that is not a finite number is 0 (never NaN).
export function toCents(amount: unknown): number {
  return typeof amount === 'number' && Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

// An amount of cents as euros, rounded once, within the rules' bounds.
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  const value = Math.round(cents) / 100;
  return Math.max(-MAX_NET, Math.min(MAX_NET, value));
}

// ── ids ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const hex40 = (text: string): string => sha256Hex(text).slice(0, 40);

// The supplier as the register knows it: a hash that carries the venue, so the key says nothing outside this venue.
export function expenseSupplierKey(venueId: string, readerKey: string): string {
  return hex40(`${venueId}|${readerKey}`);
}

// ⚠️ NOT THE SDI ID: a copy downloaded without its metadata file still counts once, and an invoice with no SDI id still counts.
export function expenseId(venueId: string, readerKey: string, docType: string, date: string, number: string): string {
  return hex40(`${venueId}|${readerKey}|${docType}|${date}|${number}`);
}

// ── dates ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

// A real calendar day written as YYYY-MM-DD.
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DAY_SHAPE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return year >= 2000 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

// The month of a day, YYYY-MM; '' for anything that is not a day.
export const monthOf = (date: unknown): string => (isDay(date) ? date.slice(0, 7) : '');

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

// Today on the calendar the nightly retention uses (London), as YYYY-MM-DD. The writer and the deleter must agree on the day,
// or the register would write what the night then removes.
export function retentionDay(now: unknown): string {
  const ms = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(ms)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms));
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

// The same day `months` months earlier; a day the earlier month lacks becomes its last day (functions/retention-model.js).
export function monthsBefore(day: string, months: number): string {
  const m = DAY_SHAPE.exec(day);
  if (!m) return '';
  const index = Number(m[1]) * 12 + (Number(m[2]) - 1) - months;
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(Number(m[3]), daysInMonth(year, month)))}`;
}

// The oldest day the register keeps: a day dated exactly this is kept, an older one goes at night.
export function oldestKept(now: unknown): string {
  const today = retentionDay(now);
  return today ? monthsBefore(today, KEEP_MONTHS) : '';
}

// ── the first guess ──────────────────────────────────────────────────────────────────────────────────────────────────

const ENERGY_UNITS: ReadonlySet<string> = new Set(['kwh', 'mwh', 'smc', 'sm3', 'mc', 'm3', 'gj']);
const ENERGY_WORDS = new RegExp(
  `${B_START}(?:energia|kwh|smc|luce|gas|metano|acquedotto|fognatura|depurazione|servizio\\s+idrico|consumo\\s+acqua|fornitura\\s+acqua)${B_END}`
  + '|componente\\s+(?:ui|fognatura|energia|acquedotto|depurazione)|quota\\s+(?:fissa|variabile|potenza)|oneri di sistema|accise', 'iu');
const MAINTENANCE_WORDS = new RegExp(`${B_START}(?:manutenzion|riparazion|ricambi|ricambio|intervento|interventi)`, 'iu');
const SERVICE_WORDS = new RegExp(`${B_START}(?:canone|consulen|noleggio|telefon|commission|smaltiment)`, 'iu');

const unitKey = (unit: string): string => String(unit || '').replace(/[\s.]+/g, '').toLowerCase();
const hasFoodWord = (low: string): boolean => FOOD_RE.test(low) || FOOD_MORE_RE.test(low);

// The category one line stands for.
function lineCategory(line: InvoiceLine): ExpenseCategory {
  const low = String(line.description || '').trim().toLowerCase();
  const food = hasFoodWord(low);
  if (ENERGY_UNITS.has(unitKey(line.unit)) || (!food && ENERGY_WORDS.test(low))) return 'energy';
  if (!food && MAINTENANCE_WORDS.test(low)) return 'maintenance';
  if (!food && SERVICE_WORDS.test(low)) return 'services';
  const [type] = classify(line.description, line.quantity, line.total);
  if (type === 'packaging') return 'packaging';
  if (type === 'rivendita') return 'resale';
  if (type === 'ingrediente') {
    // classify() files every unknown word as an ingredient; a bill at 22 % VAT with no food word in it is not one.
    return !food && line.vatRate === 22 ? 'other' : 'ingredients';
  }
  return 'other';
}

// ⚠️ ONE CATEGORY PER INVOICE: the type with the most money (a split would show amounts nobody finds on the paper invoice).
// A tie goes to the category listed first in EXPENSE_CATEGORIES, so the answer never depends on the order of the lines.
export function guessCategory(lines: readonly InvoiceLine[], docType = ''): ExpenseCategory {
  if (docType === 'TD06') return 'services';
  const sums = new Map<ExpenseCategory, number>();
  for (const line of lines) {
    const category = lineCategory(line);
    sums.set(category, (sums.get(category) ?? 0) + toCents(line.total));
  }
  let best: ExpenseCategory = 'other';
  let bestSum = 0;
  for (const category of EXPENSE_CATEGORIES) {
    const sum = sums.get(category) ?? 0;
    if (sum > bestSum) {
      best = category;
      bestSum = sum;
    }
  }
  return best;
}

// ── the invoices of a file → the register's entries ─────────────────────────────────────────────────────────────────

// The net of an invoice as the register counts it: a credit note is minus, whatever sign the file gave it.
export function signedNet(docType: string, net: unknown): number {
  const cents = toCents(net);
  return fromCents(docType === CREDIT_NOTE ? -Math.abs(cents) : cents);
}

export interface ExpensesBuild {
  entries: ExpenseEntry[];
  // Invoices that were NOT counted: another document type, no readable date, or dated in a month to come.
  unread: number;
}

export interface ExpensesOptions {
  venueId: string;
  // The clock: invoices older than the retention period are never written.
  now: unknown;
}

// The documents the reader found (all of them, BEFORE the import log sets any aside) → one entry per distinct invoice.
export function buildExpenseEntries(documents: readonly InvoiceDocument[], options: ExpensesOptions): ExpensesBuild {
  const { venueId, now } = options;
  const oldest = oldestKept(now);
  const thisMonth = monthOf(retentionDay(now));
  const entries = new Map<string, ExpenseEntry>();
  let unread = 0;
  for (const doc of documents) {
    const credit = doc.docType === CREDIT_NOTE;
    if (!credit && !COST_TYPES.has(doc.docType)) {
      unread += 1;
      continue;
    }
    if (!isDay(doc.date) || (thisMonth && monthOf(doc.date) > thisMonth)) {
      unread += 1;
      continue;
    }
    if (oldest && doc.date < oldest) continue;
    const id = expenseId(venueId, doc.supplierKey, doc.docType, doc.date, doc.number);
    if (entries.has(id)) continue;
    const lineSum = fromCents(doc.lines.reduce((sum, line) => sum + toCents(line.total), 0));
    const name = String(doc.supplierName || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    entries.set(id, {
      id,
      bakery: venueId,
      date: doc.date,
      supplierKey: expenseSupplierKey(venueId, doc.supplierKey),
      supplierName: name || UNNAMED,
      net: signedNet(doc.docType, typeof doc.net === 'number' ? doc.net : lineSum),
      guess: guessCategory(doc.lines, doc.docType),
    });
  }
  return { entries: [...entries.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), unread };
}

// The fields of an entry that are stored, and only those (the rules refuse any other key).
export function storedFields(entry: ExpenseEntry): ExpenseDoc {
  const { bakery, date, supplierKey, supplierName, net, guess } = entry;
  return { bakery, date, supplierKey, supplierName, net, guess };
}

// ── reading the register ─────────────────────────────────────────────────────────────────────────────────────────────

// The venue's choices, supplier by supplier (`expense-settings/main.categories`).
export type CategoryChoices = Readonly<Record<string, string | undefined>>;

// ⚠️ THE CHOICE IS APPLIED WHEN READING, so one change moves every invoice of the supplier, past and future.
export function categoryOf(entry: Pick<ExpenseDoc, 'supplierKey' | 'guess'>, choices: CategoryChoices | null | undefined): ExpenseCategory {
  const chosen = choices ? choices[entry.supplierKey] : undefined;
  if (isExpenseCategory(chosen)) return chosen;
  return isExpenseCategory(entry.guess) ? entry.guess : 'other';
}

export interface CategoryTotal {
  category: ExpenseCategory;
  amount: number;
  count: number;
  entries: ExpenseEntry[];
}

export interface MonthTotals {
  month: string;
  total: number;
  // Only the categories that have invoices, largest first (a tie in the order of EXPENSE_CATEGORIES).
  categories: CategoryTotal[];
}

// The totals of one month. Sums in cents, rounded once at the end. An entry of another month is left out.
export function monthTotals(entries: readonly ExpenseEntry[], month: string, choices: CategoryChoices | null | undefined): MonthTotals {
  const sums = new Map<ExpenseCategory, { cents: number; entries: ExpenseEntry[] }>();
  let all = 0;
  for (const entry of entries) {
    if (monthOf(entry.date) !== month) continue;
    const category = categoryOf(entry, choices);
    const slot = sums.get(category) ?? { cents: 0, entries: [] };
    const cents = toCents(entry.net);
    slot.cents += cents;
    slot.entries.push(entry);
    sums.set(category, slot);
    all += cents;
  }
  const categories = EXPENSE_CATEGORIES
    .filter((category) => sums.has(category))
    .map((category): CategoryTotal => {
      const slot = sums.get(category) as { cents: number; entries: ExpenseEntry[] };
      const sorted = [...slot.entries].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.id < b.id ? -1 : 1)));
      return { category, amount: fromCents(slot.cents), count: slot.entries.length, entries: sorted };
    })
    .sort((a, b) => b.amount - a.amount);
  return { month, total: fromCents(all), categories };
}

// The width of a category's bar: its amount against the largest one, never below 0 and never above 1.
export function barShare(amount: number, largest: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(largest) || largest <= 0) return 0;
  return Math.max(0, Math.min(1, Math.max(0, amount) / largest));
}
