// expenses-build.ts — an invoice as read → its entry in the costs register («Spese»): the ids, the first guess of the category, the
// signed amount. NEW in Mise 2. Pure: no DOM, no Firebase, no clock. Loaded only by the invoice import (it carries the reader's word
// lists); what the page needs is expenses-model.ts.

import { classify } from './invoice-zip/classify';
import { B_END, B_START } from './invoice-zip/py-compat';
import { FOOD_MORE_RE, FOOD_RE } from './invoice-zip/keywords';
import type { InvoiceDocument, InvoiceLine } from './invoice-zip/fatturapa';
import { sha256Hex } from './invoice-zip/sha256';
import { EXPENSE_CATEGORIES, MAX_NAME, UNNAMED, fromCents, isDay, monthOf, oldestKept, retentionDay, toCents } from './expenses-model';
import type { ExpenseCategory, ExpenseEntry } from './expenses-model';

// The document types that are costs. TD04 (a credit note) is a cost with the opposite sign; anything else (TD16 and the like
// repeat an invoice already counted) is skipped and counted.
export const COST_TYPES: ReadonlySet<string> = new Set([
  'TD01', 'TD02', 'TD03', 'TD05', 'TD06', 'TD17', 'TD18', 'TD19', 'TD24', 'TD25', 'TD26', 'TD28',
]);
export const CREDIT_NOTE = 'TD04';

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
    // A credit note may carry its amounts with either sign: what counts here is how much, not which way.
    const cents = toCents(line.total);
    sums.set(category, (sums.get(category) ?? 0) + (docType === CREDIT_NOTE ? Math.abs(cents) : cents));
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

// The invoices of somebody who SELLS: one seller, two buyers or more. A venue's purchases have one buyer, the venue. The reader drops
// the owner's own sales only when it can tell who the owner is (fatturapa.ts ownerVatOf), and a file of sales alone hides that: without
// this a wrong file would enter the venue's income as its costs, and no screen takes an entry out of the register.
export function looksLikeSales(documents: readonly InvoiceDocument[]): boolean {
  const sellers = new Set(documents.map((doc) => doc.supplierKey));
  const buyers = new Set(documents.map((doc) => doc.buyerVat).filter(Boolean));
  return sellers.size === 1 && buyers.size > 1;
}

// The documents the reader found (all of them, BEFORE the import log sets any aside) → one entry per distinct invoice.
export function buildExpenseEntries(documents: readonly InvoiceDocument[], options: ExpensesOptions): ExpensesBuild {
  const { venueId, now } = options;
  const oldest = oldestKept(now);
  const thisMonth = monthOf(retentionDay(now));
  const entries = new Map<string, ExpenseEntry>();
  let unread = 0;
  if (looksLikeSales(documents)) return { entries: [], unread: documents.length };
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
