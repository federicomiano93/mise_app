import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { monthTotals, monthOf } from '@mise/shared/expenses-model';
import type { CategoryChoices, ExpenseCategory, ExpenseEntry, MonthTotals } from '@mise/shared/expenses-model';
import { isMonthId, shiftMonth } from '@mise/shared/inventory-model';
import type { ExpensesSource } from './expensesSource';

// The months the register keeps and shows: the current one and the 23 before it (the nightly retention keeps 24).
export const MONTHS_SHOWN = 24;

export type ExpensesState =
  // The newest invoice and the venue's choices are being read.
  | { readonly kind: 'loading' }
  // Something could not be read: the connection, NEVER «no invoices» (an empty cache answer is a rejection, expensesSource.ts).
  | { readonly kind: 'failed' }
  // The server says the register holds nothing yet.
  | { readonly kind: 'none' }
  | {
    readonly kind: 'ready';
    readonly month: string;
    readonly current: string;
    // The oldest month the arrows reach.
    readonly oldest: string;
    // null while the month is being read.
    readonly totals: MonthTotals | null;
    // The month before's total; null when that month is empty, not read yet, or this month is the unfinished current one.
    readonly previousTotal: number | null;
    readonly previousMonth: string | null;
    readonly choices: CategoryChoices;
  };

export interface Expenses {
  readonly state: ExpensesState;
  readonly retry: () => void;
  // One supplier's category, for the whole venue. The page shows it at once; resolves false when the save was refused (and the old
  // category is back).
  readonly choose: (supplierKey: string, category: ExpenseCategory) => Promise<boolean>;
}

const dayOf = (now: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
};

// Reads the register one month at a time: the newest invoice (one read) picks the first month, then the month shown and the one
// before it are read and kept in memory, so the arrows never ask twice. `requested` is the month in the address, if any.
export function useExpenses(source: ExpensesSource, requested: string | null, now: () => Date = () => new Date()): Expenses {
  const current = monthOf(dayOf(now()));
  const oldest = shiftMonth(current, -(MONTHS_SHOWN - 1)) ?? current;
  const [attempt, setAttempt] = useState(0);
  const [start, setStart] = useState<{ newest: string | null; choices: CategoryChoices } | 'failed' | null>(null);
  const [months, setMonths] = useState<Readonly<Record<string, readonly ExpenseEntry[]>>>({});
  const [monthFailed, setMonthFailed] = useState(false);
  // The choices after the person's own changes; null until they are read.
  const [mine, setMine] = useState<CategoryChoices | null>(null);
  const mineNow = useRef<CategoryChoices | null>(null);
  const put = (next: CategoryChoices | null) => { mineNow.current = next; setMine(next); };
  // The months asked for since the last start, so a month is never asked twice while its answer is on the way.
  const asked = useRef(new Set<string>());
  const generation = useRef(0);

  useEffect(() => {
    let live = true;
    generation.current += 1;
    asked.current = new Set();
    setStart(null);
    setMonths({});
    setMonthFailed(false);
    Promise.all([source.newestDay(), source.readChoices()]).then(
      ([newestDay, choices]) => {
        if (!live) return;
        put(choices);
        setStart({ newest: newestDay === null ? null : monthOf(newestDay), choices });
      },
      () => { if (live) setStart('failed'); },
    );
    return () => { live = false; };
  }, [source, attempt]);

  const first = start !== null && start !== 'failed' ? start.newest : null;
  // A month in the address that is not one, or that is out of reach, is the newest month instead.
  const month = useMemo(() => {
    const inReach = (id: string) => isMonthId(id) && id >= oldest && id <= current;
    if (requested !== null && inReach(requested)) return requested;
    return first !== null && inReach(first) ? first : current;
  }, [requested, first, oldest, current]);
  const before = month > oldest ? shiftMonth(month, -1) : null;

  const ready = start !== null && start !== 'failed' && start.newest !== null;
  useEffect(() => {
    if (!ready) return;
    const mine2 = generation.current;
    for (const id of [month, ...(before !== null ? [before] : [])]) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      source.listMonth(id).then(
        entries => { if (generation.current === mine2) setMonths(held => ({ ...held, [id]: entries })); },
        () => { if (generation.current === mine2) setMonthFailed(true); },
      );
    }
  }, [ready, month, before, source]);

  // Local-first: the new category shows at once and is put back only if the save is refused.
  const choose = useCallback(async (supplierKey: string, category: ExpenseCategory): Promise<boolean> => {
    const held = mineNow.current?.[supplierKey];
    put({ ...(mineNow.current ?? {}), [supplierKey]: category });
    try {
      await source.saveCategory(supplierKey, category, new Date().toISOString());
      return true;
    } catch (err) {
      console.warn('The category was not saved:', err instanceof Error ? err.message : 'refused');
      const back = { ...(mineNow.current ?? {}) };
      if (held === undefined) delete back[supplierKey];
      else back[supplierKey] = held;
      put(back);
      return false;
    }
  }, [source]);

  const retry = useCallback(() => { setAttempt(n => n + 1); }, []);

  const state = useMemo<ExpensesState>(() => {
    if (start === 'failed' || monthFailed) return { kind: 'failed' };
    if (start === null || mine === null) return { kind: 'loading' };
    if (start.newest === null) return { kind: 'none' };
    const here = months[month];
    const totals = here === undefined ? null : monthTotals(here, month, mine);
    const before2 = before === null ? undefined : months[before];
    const previous = before2 === undefined ? null : monthTotals(before2, before ?? '', mine);
    // ⚠️ NO DIFFERENCE for the unfinished current month, or when the month before holds nothing.
    const previousTotal = month === current || previous === null || previous.categories.length === 0 ? null : previous.total;
    return { kind: 'ready', month, current, oldest, totals, previousTotal, previousMonth: before, choices: mine };
  }, [start, monthFailed, mine, months, month, before, current, oldest]);

  return { state, retry, choose };
}
