import { useId, useRef, useState } from 'react';
import { useT } from '../i18n/useT';
import { isSummaryDay, rangeAfter } from './summaryWords';
import type { SummaryRange } from './summaryWords';
import styles from './BookingsSummary.module.css';

// «Dal» / «Al». ⚠️ Each field keeps what is in it while it is being typed (a date input reports '' and half-typed years on the way):
// the range only takes a whole date, and leaving a field shows the range again.
export function SummaryDates({ range, onRange }: { range: SummaryRange; onRange: (next: SummaryRange) => void }) {
  const { t } = useT();
  const ids = useId();
  const [typed, setTyped] = useState<{ readonly from?: string; readonly to?: string }>({});
  const [capped, setCapped] = useState(false);
  // ⚠️ THE RANGE AS IT WAS WHEN THE FIELD WAS ENTERED: typed on a keyboard, «31» passes through the 3rd, and an end moved along with that
  // half-typed day would stay moved.
  const entered = useRef(range);

  const change = (which: 'from' | 'to', value: string) => {
    if (!isSummaryDay(value)) {
      setTyped({ [which]: value });
      return;
    }
    const { capped: cut, ...next } = rangeAfter(entered.current, which, value);
    setTyped({});
    setCapped(cut);
    onRange(next);
  };

  return (
    <div>
      <div className={styles.dates}>
        {(['from', 'to'] as const).map(which => (
          <div key={which} className={styles.date}>
            <label className={styles.label} htmlFor={`${ids}-${which}`}>{t(which === 'from' ? 'bookings.summary.from' : 'bookings.summary.to')}</label>
            <input
              id={`${ids}-${which}`}
              className={styles.input}
              type="date"
              value={typed[which] ?? range[which]}
              onChange={event => { change(which, event.currentTarget.value); }}
              onFocus={() => { entered.current = range; }}
              onBlur={() => { setTyped({}); }}
            />
          </div>
        ))}
      </div>
      <p className={styles.max} role="status">{capped ? t('bookings.summary.max') : ''}</p>
    </div>
  );
}
