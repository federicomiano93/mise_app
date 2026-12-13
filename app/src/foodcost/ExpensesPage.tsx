import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { barShare, categoryOf } from '@mise/shared/expenses-model';
import type { CategoryTotal, ExpenseCategory, ExpenseEntry } from '@mise/shared/expenses-model';
import { fcMoney } from '@mise/shared/fc-number';
import type { Money } from '@mise/shared/currency';
import { isMonthId, nextMonth, previousMonth } from '@mise/shared/inventory-model';
import { useDataServices } from '../data/DataContext';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { visibleSectionIds } from '../session/visibility';
import { useMoney } from '../session/useMoney';
import { KEEP_FOCUS } from '../shell/Page';
import { Button } from '../ui/Button';
import { useStatusMessage } from '../ui/StatusMessage';
import { FormBar } from '../ui/FormBar';
import { SPLIT_QUERY } from '../ui/split';
import { useMediaQuery } from '../ui/useMediaQuery';
import { CATEGORY_TEXT, CategoryDialog } from './CategoryDialog';
import { FOODCOST_PATH } from './foodcostPath';
import { cameFromList, useLeave } from './foodcostNav';
import { EXPENSES_OPENER, useHandBack } from './handBack';
import { useExpenses } from './useExpenses';
import styles from './ExpensesPage.module.css';

// «October 2026» in the interface language's own words (day 1 at midday keeps the date clear of both clock changes).
function monthLabel(month: string, locale: string): string {
  const [year = 1970, mon = 1] = month.split('-').map(Number);
  return new Date(year, mon - 1, 1, 12, 0, 0).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
}

// «12 Oct» / «12 ott».
function dayLabel(date: string, locale: string): string {
  const [year = 1970, mon = 1, day = 1] = date.split('-').map(Number);
  return new Date(year, mon - 1, day, 12, 0, 0).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

// A signed difference: «+12,00 €», «−3,50 €»; zero has no sign.
function signedMoney(amount: number, money: Money): string {
  const text = fcMoney(Math.abs(amount), money);
  return amount > 0 ? `+${text}` : amount < 0 ? `−${text}` : text;
}

// «Expenses» (13 Dec 2026; NEW in Mise 2, not a port — docs/parity/foodcost.md «Expenses — as built»): what the venue spent, month by
// month, from the invoices the import filed. Reads only what it shows (the month and the one before it);
// its one write is the category of a supplier, chosen by hand (CategoryDialog).
//
// ⚠️ THE MONTH LIVES IN THE ADDRESS (`?month=YYYY-MM`, written with replace), so a reload keeps it and Back leaves the page in ONE step.
export function ExpensesPage() {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const money = useMoney();
  const services = useDataServices();
  const { locationId, location, canManage, role } = useSession();
  if (!locationId) throw new Error('Expenses needs an open venue.');
  const source = useMemo(() => services.expenses(locationId), [services, locationId]);
  const say = useStatusMessage();
  const wide = useMediaQuery(SPLIT_QUERY);
  // The way to the import, only for somebody the venue shows Suppliers to (the sales owner has none).
  const mayImport = useMemo(() => visibleSectionIds(location, canManage, role).has('suppliers'), [location, canManage, role]);
  const title = useRef<HTMLHeadingElement>(null);
  const previousArrow = useRef<HTMLButtonElement>(null);
  const nextArrow = useRef<HTMLButtonElement>(null);

  const asked = new URLSearchParams(search).get('month');
  const { state: view, retry, choose } = useExpenses(source, asked !== null && isMonthId(asked) ? asked : null);

  const onLeaving = useCallback(() => { handBack.expect(EXPENSES_OPENER); }, [handBack]);
  const leave = useLeave(FOODCOST_PATH, onLeaving);
  // Opened from the list, the page does not move the focus (FROM_LIST): it goes to this title. Only on arrival, never on a Back.
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);

  // Which category's invoices are open: beside the categories from 1000px (the largest at first), under the tapped one below it.
  const [picked, setPicked] = useState<ExpenseCategory | null>(null);

  // The invoice whose supplier's category is being chosen.
  const [editing, setEditing] = useState<ExpenseEntry | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const close = () => {
    setEditing(null);
    // The focus goes back to the invoice, or to the title when the row has moved to another category: it must not fall to the page.
    // ⚠️ TWO FRAMES: the dialog gives the focus back one frame after it leaves, and only if nobody has taken it.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (document.activeElement !== null && document.activeElement !== document.body) return;
        (opener.current?.isConnected ? opener.current : title.current)?.focus();
      });
    });
  };

  const goTo = (month: string) => {
    setPicked(null);
    const carried = typeof state === 'object' && state !== null ? state : {};
    void navigate(`${pathname}?month=${month}`, { replace: true, state: { ...carried, ...KEEP_FOCUS } });
  };

  const body = (() => {
    if (view.kind === 'loading') return <p className={styles.loading} aria-busy="true">{t('session.loading')}</p>;
    if (view.kind === 'failed') {
      return (
        <div className={styles.notice}>
          <p role="alert">{t('fc.exp.failed')}</p>
          <Button onPress={retry}>{t('fc.exp.retry')}</Button>
        </div>
      );
    }
    if (view.kind === 'none') {
      return (
        <div className={styles.notice}>
          <p className={styles.noticeTitle}>{t('fc.exp.empty')}</p>
          {mayImport ? <Button variant="primary" onPress={() => { void navigate('/suppliers/import'); }}>{t('fc.exp.import')}</Button> : null}
        </div>
      );
    }
    if (view.monthFailed) {
      return (
        <div className={styles.notice}>
          <p role="alert">{t('fc.exp.failed')}</p>
          <Button onPress={retry}>{t('fc.exp.retry')}</Button>
        </div>
      );
    }
    const { totals } = view;
    const categories = totals?.categories ?? [];
    const open = wide ? (categories.find(c => c.category === picked) ?? categories[0])?.category ?? null : picked;
    const largest = categories.reduce((most, c) => Math.max(most, c.amount), 0);
    const diff = totals !== null && view.previousTotal !== null && view.previousMonth !== null
      ? t('fc.exp.diff', { amount: signedMoney(totals.total - view.previousTotal, money), month: monthLabel(view.previousMonth, locale) })
      : null;
    const rowsOf = (entries: readonly ExpenseEntry[]) => (
      <ul className={styles.rows}>
        {entries.map(entry => (
          <li key={entry.id}>
            <button type="button" className={styles.row} onClick={event => { opener.current = event.currentTarget; setEditing(entry); }}>
              <span className={styles.supplier}>{entry.supplierName}</span>
              <span className={styles.day}>
                {dayLabel(entry.date, locale)}
                {entry.net < 0 ? <span className={styles.credit}>{t('fc.exp.credit')}</span> : null}
              </span>
              <span className={styles.amount}>{fcMoney(entry.net, money)}</span>
            </button>
          </li>
        ))}
      </ul>
    );
    const button = (c: CategoryTotal) => (
      <button
        type="button"
        className={styles.cat}
        {...(wide ? { 'aria-pressed': c.category === open } : { 'aria-expanded': c.category === open })}
        onClick={() => { setPicked(!wide && c.category === picked ? null : c.category); }}
      >
        <span className={styles.catLine}>
          <span>{t(CATEGORY_TEXT[c.category])}</span>
          <span className={styles.amount}>{fcMoney(c.amount, money)}</span>
        </span>
        <span className={styles.track} aria-hidden="true">
          <span className={styles.fill} style={{ width: `${Math.round(barShare(c.amount, largest) * 100)}%` }} />
        </span>
      </button>
    );
    return (
      <div className={styles.two}>
        <div className={styles.left}>
          {/* Nothing is drawn as 0 while the month is on its way. The arrows keep the focus, so the new total is read out from here. */}
          <div aria-live="polite">
            {totals === null ? null : (
              <>
                <p className={styles.caption}>{t('fc.exp.total')}</p>
                <p className={styles.total}>{fcMoney(totals.total, money)}</p>
                {diff === null ? null : <p className={styles.diff}>{diff}</p>}
              </>
            )}
          </div>
          {totals === null ? <p className={styles.loading} aria-busy="true">{t('session.loading')}</p> : null}
          {totals !== null && categories.length === 0 ? <p className={styles.empty}>{t('fc.exp.monthEmpty')}</p> : null}
          <ul className={styles.cats}>
            {categories.map(c => (
              <li key={c.category}>
                {button(c)}
                {!wide && c.category === open ? rowsOf(c.entries) : null}
              </li>
            ))}
          </ul>
        </div>
        {wide && open !== null ? (
          <div className={styles.right}>
            <h3 className={styles.rightTitle}>{t(CATEGORY_TEXT[open])}</h3>
            {rowsOf(categories.find(c => c.category === open)?.entries ?? [])}
          </div>
        ) : null}
      </div>
    );
  })();

  const month = view.kind === 'ready' ? view.month : null;
  const before = month === null ? null : previousMonth(month);
  const after = month === null ? null : nextMonth(month);
  const atStart = view.kind !== 'ready' || month === null || month <= view.oldest || before === null;
  const atEnd = view.kind !== 'ready' || month === null || month >= view.current || after === null;

  return (
    <section className={styles.page} aria-labelledby="fc-expenses-title">
      <FormBar backLabel={t('ui.back')} onBack={leave} title={t('fc.exp.title')} titleId="fc-expenses-title" titleRef={title} />
      <div className={styles.body}>
        {month === null ? null : (
          <div role="group" aria-label={t('stock.monthNav')} className={styles.months}>
            <Button
              ref={previousArrow}
              variant="bare"
              className={styles.arrow}
              aria-label={t('stock.previousMonth')}
              isDisabled={atStart}
              onPress={() => {
                if (before === null) return;
                // A shut button cannot keep the focus: it goes to the other arrow first.
                if (view.kind === 'ready' && before <= view.oldest) nextArrow.current?.focus();
                goTo(before);
              }}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <h3 className={styles.month} aria-live="polite">{monthLabel(month, locale)}</h3>
            <Button
              ref={nextArrow}
              variant="bare"
              className={styles.arrow}
              aria-label={t('stock.nextMonth')}
              isDisabled={atEnd}
              onPress={() => {
                if (after === null) return;
                if (view.kind === 'ready' && after >= view.current) previousArrow.current?.focus();
                goTo(after);
              }}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        )}
        {body}
      </div>
      {editing === null || view.kind !== 'ready' ? null : (
        <CategoryDialog
          supplier={editing.supplierName}
          current={categoryOf(editing, view.choices)}
          onCancel={close}
          onSave={category => {
            close();
            // Already the venue's choice for this supplier: nothing to write. (A category that was only guessed is written when saved:
            // another invoice of the supplier may have been guessed differently, and this one answer is for all of them.)
            if (view.choices[editing.supplierKey] === category) return;
            // Shown at once, put back if the save is refused (useExpenses.choose).
            setPicked(category);
            void choose(editing.supplierKey, category).then(saved => { if (!saved) say(t('fc.exp.notSaved')); });
          }}
        />
      )}
    </section>
  );
}
