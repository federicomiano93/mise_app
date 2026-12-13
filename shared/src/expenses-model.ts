// expenses-model.ts — the costs register («Spese» / «Expenses»): its categories, what is stored, and the totals of a month. NEW in
// Mise 2 (not a port: the old app has no costs register). Pure: no DOM, no Firebase, no clock (`now` is always handed in).
//
// ⚠️ IT IMPORTS NOTHING FROM THE INVOICE READER: this file is part of the app's first load (DataContext), the reader is not. What turns
// an invoice into an entry, the first guess included, is expenses-build.ts, which only the import loads.
//
// ONE DOCUMENT PER INVOICE, `locations/{lid}/expenses/{id}` = { bakery, date, supplierKey, supplierName, net, guess } and
// NOTHING else (firestore.rules lists exactly these keys). Never stored: a VAT number, a tax code, an address, the invoice
// number, a line text, the file name, who imported it. 37 of the invoices measured on real zips come from natural persons.
//
// ⚠️ THE CATEGORY A PERSON CHOOSES IS NOT HERE. `guess` is only the first guess; the venue's choice per supplier lives in
// `expense-settings/main` and is applied when READING (`categoryOf`), so one write moves past and future invoices alike.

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
