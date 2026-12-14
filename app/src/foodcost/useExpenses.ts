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
  // The register could not be opened: the connection, NEVER «no invoices» (an empty cache answer is a rejection, expensesSource.ts).
  | { readonly kind: 'failed' }
  // The server says the register holds nothing yet.
  | { readonly kind: 'none' }
  | {
    readonly kind: 'ready';
    readonly month: string;
    readonly current: string;
    // The oldest month the arrows reach.
    readonly oldest: string;
    // null while the month is being read, and when it could not be (`monthFailed`).
    readonly totals: MonthTotals | null;
    // The month SHOWN could not be read: the page says so under its arrows, which stay. A month before that could not be read only
    // leaves the difference out.
    readonly monthFailed: boolean;
    // The month before's total; null when that month is empty, not read yet, or this month is the unfinished current one.
    readonly previousTotal: number | null;
    readonly previousMonth: string | null;
    readonly choices: CategoryChoices;
  };

export interface Expenses {
  readonly state: ExpensesState;
  readonly retry: () => void;
  // One supplier's category, for the whole venue. The page shows it at once; resolves false when the save was refused and the category
  // the database holds is back on screen (true when a later choice for the same supplier has taken its place: that one answers).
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
  // The months whose last read failed. One of them is asked again when it is shown again, or on «Try again».
  const [failed, setFailed] = useState<Readonly<Record<string, true>>>({});
  const [again, setAgain] = useState(0);
  // The choices after the person's own changes; null until they are read.
  const [mine, setMine] = useState<CategoryChoices | null>(null);
  const mineNow = useRef<CategoryChoices | null>(null);
  const put = (next: CategoryChoices | null) => { mineNow.current = next; setMine(next); };
  // What the database is known to hold for each supplier, and the newest save of each: a refused save puts back the first, and only
  // when no later one is on its way.
  const confirmed = useRef<Record<string, string | undefined>>({});
  const newestSave = useRef<Record<string, number>>({});
  // The months in hand or on their way since the last start, so a month is never asked twice; one that failed leaves the list.
  const asked = useRef(new Set<string>());
  const generation = useRef(0);

  useEffect(() => {
    let live = true;
    generation.current += 1;
    asked.current = new Set();
    setStart(null);
    setMonths({});
    setFailed({});
    Promise.all([source.newestDay(), source.readChoices()]).then(
      ([newestDay, choices]) => {
        if (!live) return;
        confirmed.current = { ...choices };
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
      setFailed(({ [id]: was, ...rest }) => (was ? rest : { ...rest }));
      source.listMonth(id).then(
        entries => { if (generation.current === mine2) setMonths(held => ({ ...held, [id]: entries })); },
        () => {
          if (generation.current !== mine2) return;
          asked.current.delete(id);
          setFailed(held => ({ ...held, [id]: true }));
        },
      );
    }
  }, [ready, month, before, source, again]);

  // Local-first: the new category shows at once and is put back only if the save is refused.
  const choose = useCallback(async (supplierKey: string, category: ExpenseCategory): Promise<boolean> => {
    const turn = (newestSave.current[supplierKey] ?? 0) + 1;
    newestSave.current[supplierKey] = turn;
    put({ ...(mineNow.current ?? {}), [supplierKey]: category });
    try {
      await source.saveCategory(supplierKey, category, new Date().toISOString());
      confirmed.current[supplierKey] = category;
      return true;
    } catch (err) {
      console.warn('The category was not saved:', err instanceof Error ? err.message : 'refused');
      if (newestSave.current[supplierKey] !== turn) return true;
      const held = confirmed.current[supplierKey];
      const back = { ...(mineNow.current ?? {}) };
      if (held === undefined) delete back[supplierKey];
      else back[supplierKey] = held;
      put(back);
      return false;
    }
  }, [source]);

  // The whole start again when it failed; otherwise only the months that are missing.
  const retry = useCallback(() => {
    if (start === 'failed') setAttempt(n => n + 1);
    else setAgain(n => n + 1);
  }, [start]);

  const state = useMemo<ExpensesState>(() => {
    if (start === 'failed') return { kind: 'failed' };
    if (start === null || mine === null) return { kind: 'loading' };
    if (start.newest === null) return { kind: 'none' };
    const here = months[month];
    const totals = here === undefined ? null : monthTotals(here, month, mine);
    const before2 = before === null ? undefined : months[before];
    const previous = before2 === undefined ? null : monthTotals(before2, before ?? '', mine);
    // ⚠️ NO DIFFERENCE for the unfinished current month, or when the month before holds nothing.
    const previousTotal = month === current || previous === null || previous.categories.length === 0 ? null : previous.total;
    return { kind: 'ready', month, current, oldest, totals, monthFailed: failed[month] === true, previousTotal, previousMonth: before, choices: mine };
  }, [start, failed, mine, months, month, before, current, oldest]);

  return { state, retry, choose };
}
