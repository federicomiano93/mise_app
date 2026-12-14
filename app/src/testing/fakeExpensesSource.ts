import type { CategoryChoices, ExpenseCategory, ExpenseEntry } from '@mise/shared/expenses-model';
import type { ExpensesSource } from '../foodcost/expensesSource';

// The costs register's source for the specs of screens, in memory. `fail` makes the next reads (or the next save) fail the way an
// unreachable server with an empty cache does; `saves` is every category write that reached it.
export type FakeExpensesSource = ExpensesSource & {
  entries: ExpenseEntry[];
  choices: Record<string, string>;
  fail: { read: boolean; save: boolean };
  // Months that cannot be read, while they are in the set.
  failMonths: Set<string>;
  // While set, a month (or a save) waits for it before it answers: a spec holds an answer back and lets it go.
  wait: { month: Promise<void> | null; save: (() => Promise<void>) | null };
  saves: { supplierKey: string; category: ExpenseCategory; updatedAt: string }[];
  // The months asked for, in order (a spec proves how much was read).
  asked: string[];
  newestAsked: number;
};

export function fakeExpensesSource(init: { entries?: ExpenseEntry[]; choices?: Record<string, string> } = {}): FakeExpensesSource {
  const source: FakeExpensesSource = {
    entries: [...(init.entries ?? [])],
    choices: { ...(init.choices ?? {}) },
    fail: { read: false, save: false },
    failMonths: new Set<string>(),
    wait: { month: null, save: null },
    saves: [],
    asked: [],
    newestAsked: 0,
    async newestDay() {
      source.newestAsked += 1;
      if (source.fail.read) throw new Error('expenses:no-answer');
      return source.entries.reduce<string | null>((best, entry) => (best === null || entry.date > best ? entry.date : best), null);
    },
    async listMonth(month) {
      source.asked.push(month);
      if (source.wait.month) await source.wait.month;
      if (source.fail.read || source.failMonths.has(month)) throw new Error('expenses:no-answer');
      return source.entries.filter(entry => entry.date.startsWith(`${month}-`)).map(entry => ({ ...entry }));
    },
    async readChoices(): Promise<CategoryChoices> {
      if (source.fail.read) throw new Error('expenses:no-answer');
      return { ...source.choices };
    },
    async saveCategory(supplierKey, category, updatedAt) {
      if (source.wait.save) await source.wait.save();
      if (source.fail.save) throw new Error('permission-denied');
      source.saves.push({ supplierKey, category, updatedAt });
      source.choices[supplierKey] = category;
    },
  };
  return source;
}

// An invented invoice for a spec.
export function expense(id: string, date: string, supplier: string, net: number, guess: ExpenseCategory = 'ingredients'): ExpenseEntry {
  return { id, bakery: 'bakery', date, supplierKey: supplier.toLowerCase().replace(/\s+/g, '-'), supplierName: supplier, net, guess };
}
