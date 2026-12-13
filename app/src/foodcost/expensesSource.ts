// expensesSource.ts — the database half of the costs register page («Spese», NEW in Mise 2, docs/parity/foodcost.md «Expenses — as built»).
// The register is WRITTEN by the invoice import (suppliers/invoiceImport/importSource.ts); this page reads it and writes one thing, the
// category a supplier is filed under (`expense-settings/main`).
//
// ⚠️ NEVER A FALSE «NO INVOICES». getDocs would answer from the cache while the server is unreachable, and an empty or partial cache reads
// as «nothing was spent». So the server is asked first (when the browser thinks it is online, and bounded: a connection that says it is up
// and carries nothing would leave the page on «Loading…» for ever); only when that fails does the cache answer, and an EMPTY cache answer
// is a rejection (the page says the connection is bad), never an empty list.
// ⚠️ A range and an orderBy on the SAME single field (`date`) need no composite index.
// ⚠️ FIRESTORE COMES FROM THE SESSION'S BACKEND (`firestore()`), never from getFirestore() (src/firestore-access.spec.ts).
// ⚠️ NO ROLE IS READ HERE: the rules read both collections only for Food cost's «manage» (owner, manager, sales owner); the door is courtesy.
import { buildPath } from '@mise/shared/location-id';
import { EXPENSE_CATEGORIES, MAX_NET, isDay, isExpenseCategory } from '@mise/shared/expenses-model';
import type { CategoryChoices, ExpenseCategory, ExpenseEntry } from '@mise/shared/expenses-model';
import type { Query } from 'firebase/firestore';
import type { FirestoreKit } from '../session/firebaseBackend';

const EXPENSES = 'expenses';
const SETTINGS = 'expense-settings';
const SETTINGS_DOC = 'main';

export const SERVER_READ_TIMEOUT_MS = 15_000;

export interface ExpensesSource {
  // The day of the newest invoice, null when the register holds none.
  newestDay(): Promise<string | null>;
  // Every invoice dated in the month (YYYY-MM), as stored (the choices are NOT applied: categoryOf does that).
  listMonth(month: string): Promise<ExpenseEntry[]>;
  // The venue's own category per supplier; {} when none was ever chosen.
  readChoices(): Promise<CategoryChoices>;
  // One supplier's category, for the whole venue (merge-written: a leaf path of its own, no other supplier is touched).
  saveCategory(supplierKey: string, category: ExpenseCategory, updatedAt: string): Promise<void>;
}

export interface ExpensesEnvironment {
  // Whether the browser says it is offline now (navigator.onLine === false). A spec passes its own.
  readonly isOffline: () => boolean;
}

const BROWSER: ExpensesEnvironment = {
  isOffline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
};

type Snapshot = { docs: Array<{ id: string; data: () => Record<string, unknown> }> };

// A stored document as an entry; null when it is not one this page can show (a malformed one is left out, never drawn as 0).
export function entryOf(id: string, data: Record<string, unknown>): ExpenseEntry | null {
  const { date, supplierKey, supplierName, net, guess } = data;
  if (!isDay(date) || typeof supplierKey !== 'string' || typeof supplierName !== 'string') return null;
  if (typeof net !== 'number' || !Number.isFinite(net) || Math.abs(net) > MAX_NET) return null;
  return {
    id,
    bakery: typeof data.bakery === 'string' ? data.bakery : '',
    date,
    supplierKey,
    supplierName,
    net,
    guess: isExpenseCategory(guess) ? guess : 'other',
  };
}

// The choices as stored: only a known category for a text key.
export function choicesOf(raw: unknown): CategoryChoices {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if ((EXPENSE_CATEGORIES as readonly unknown[]).includes(value)) out[key] = value as string;
  }
  return out;
}

export function createFirestoreExpensesSource(
  firestore: () => Promise<FirestoreKit>,
  locationId: string,
  env: ExpensesEnvironment = BROWSER,
): ExpensesSource {
  // Throws on a venue id that could point a read anywhere else (@mise/shared/location-id).
  const path = buildPath(locationId, EXPENSES);
  const settingsPath = buildPath(locationId, SETTINGS);

  function bounded<T>(promise: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('expenses:server-timeout')), SERVER_READ_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  // The server's answer, or the cache's when the server cannot be reached; an empty cache is no answer at all.
  async function serverFirst(build: (kit: FirestoreKit) => Query): Promise<Snapshot> {
    const kit = await firestore();
    const q = build(kit);
    if (!env.isOffline()) {
      try {
        return await bounded(kit.fs.getDocsFromServer(q));
      } catch (err) {
        console.warn('Expenses: the server could not be read, using the cache:', err);
      }
    }
    const cached = await kit.fs.getDocsFromCache(q);
    if (cached.docs.length === 0) throw new Error('expenses:no-answer');
    return cached;
  }

  return {
    async newestDay() {
      const snap = await serverFirst(({ fs, db }) => fs.query(fs.collection(db, path), fs.orderBy('date', 'desc'), fs.limit(1)));
      const first = snap.docs[0];
      const date = first ? first.data().date : null;
      return isDay(date) ? date : null;
    },

    async listMonth(month) {
      const snap = await serverFirst(({ fs, db }) => fs.query(
        fs.collection(db, path),
        fs.where('date', '>=', `${month}-01`),
        fs.where('date', '<=', `${month}-31`),
        fs.orderBy('date'),
      ));
      const entries: ExpenseEntry[] = [];
      for (const doc of snap.docs) {
        const entry = entryOf(doc.id, doc.data());
        if (entry) entries.push(entry);
      }
      return entries;
    },

    async readChoices() {
      const { fs, db } = await firestore();
      const ref = fs.doc(db, settingsPath, SETTINGS_DOC);
      let snap;
      if (!env.isOffline()) {
        try {
          snap = await bounded(fs.getDocFromServer(ref));
        } catch (err) {
          console.warn('Expenses: the categories could not be read from the server, using the cache:', err);
        }
      }
      // A cache that never held the document throws here: the page then says the connection is bad, which is true.
      snap ??= await fs.getDocFromCache(ref);
      return snap.exists() ? choicesOf((snap.data() as Record<string, unknown>)['categories']) : {};
    },

    async saveCategory(supplierKey, category, updatedAt) {
      const { fs, db } = await firestore();
      await fs.setDoc(
        fs.doc(db, settingsPath, SETTINGS_DOC),
        { bakery: locationId, categories: { [supplierKey]: category }, updatedAt },
        { merge: true },
      );
    },
  };
}
