import { useEffect, useId, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { fcMoney, fcNumber } from '@mise/shared/fc-number';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { FormBar } from '../ui/FormBar';
import { useFoodcost, useFoodcostStore } from './FoodcostContext';
import type { Origin } from './foodcostPath';
import { cameFromList, cameFromProduct } from './foodcostNav';
import { useHistoryLeave } from './productRoutes';
import { percentText } from './productRowModel';
import type { StoredDoc } from './foodcostSource';
import styles from './MarginHistory.module.css';

type Loaded =
  | { readonly id: string; readonly status: 'ready'; readonly entries: readonly StoredDoc[] }
  | { readonly id: string; readonly status: 'failed' };

// A product's margin history: each point the food cost, what it cost, what it sold for, and when —
// and, said out loud, that a point exists only where somebody changed something.
//
// ⚠️ READ ONCE, ON DEMAND, NEVER WATCHED (parity 17): a point is added by a save, and a save returns
// to the list. A read still in the air when the screen goes away, or when another product's history
// is asked for, is dropped — its answer must not land on the wrong product.
export function MarginHistory({ id, origin, focusTitle }: { id: string; origin: Origin; focusTitle?: boolean }) {
  const { t, locale } = useT();
  const money = useMoney();
  const { state } = useLocation();
  const leave = useHistoryLeave(id, origin);
  const store = useFoodcostStore();
  const { products } = useFoodcost();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    store.getProductHistory(id).then(
      entries => { if (!cancelled) setLoaded({ id, status: 'ready', entries }); },
      (error: unknown) => {
        console.error('Could not read the margin history:', error);
        if (!cancelled) setLoaded({ id, status: 'failed' });
      },
    );
    return () => { cancelled = true; };
  }, [store, id]);

  // Opened from the product (or from the list), the page does not move the focus: it goes here.
  useEffect(() => {
    if (focusTitle ?? (cameFromProduct(state) || cameFromList(state))) title.current?.focus();
  }, []);

  const product = products.find(candidate => candidate.id === id);
  const name = product?.name ?? '';
  const current = loaded !== null && loaded.id === id ? loaded : null;

  return (
    <section className={styles.history} aria-labelledby={titleId} aria-busy={current === null}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={leave}
        title={t('fc.marginHistory')}
        titleId={titleId}
        titleRef={title}
        sub={<p className={styles.sub}>{name === '' ? t('fc.productWord') : name}</p>}
      />

      <div className={styles.body}>
        {current === null ? (
          <p className={styles.note}>{t('session.loading')}</p>
        ) : current.status === 'failed' ? (
          <p className={styles.note}>{t('fc.couldNotLoadThe')}</p>
        ) : current.entries.length === 0 ? (
          <p className={styles.note}>{t('fc.nothingRecordedYetA')}</p>
        ) : (
          <>
            <ul className={styles.rows}>
              {current.entries.map(entry => (
                <li key={entry.id} className={styles.row}>
                  <span className={styles.pct}>
                    {typeof entry.foodCostPct === 'number' ? percentText(entry.foodCostPct, money) : '—'}
                  </span>
                  <span className={styles.detail}>
                    {t('fc.histDetail', {
                      cost: typeof entry.unitCost === 'number' ? fcMoney(entry.unitCost, money) : '—',
                      price: typeof entry.sellingPrice === 'number' ? fcMoney(entry.sellingPrice, money) : '—',
                      vat: typeof entry.vatRate === 'number' ? fcNumber(entry.vatRate, money) : '—',
                    })}
                  </span>
                  <span className={styles.when}>{dateText(entry.recordedAt, locale)}</span>
                </li>
              ))}
            </ul>
            {/* ⚠️ SAID OUT LOUD, because the gap is invisible otherwise: ingredient prices drifting
                leave no mark here, so a flat line does not mean a flat margin. */}
            <p className={styles.note}>{t('fc.aPointIsRecorded')}</p>
          </>
        )}
      </div>
    </section>
  );
}

// «14 Oct 2026» in the interface language: day numeric, month short, year numeric.
function dateText(iso: unknown, locale: string): string {
  const date = new Date(String(iso ?? ''));
  if (Number.isNaN(date.getTime())) return String(iso ?? '');
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}
