import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '../i18n/useT';
import type { SummaryContent } from './summaryWords';
import styles from './BookingsSummary.module.css';

// The parts of the summary on screen (the paper is SummarySheet.tsx).

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h3 id={id} className={styles.heading}>{title}</h3>
      {children}
    </section>
  );
}

// Name, figure, and a button that opens how many of each weight.
type Row = { readonly key: string; readonly name: string; readonly figure: string; readonly weights: readonly string[] };
function Rows({ rows }: { rows: readonly Row[] }) {
  const { t } = useT();
  const ids = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) => {
    setOpen(now => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };
  return (
    <ul className={styles.products}>
      {rows.map((row, n) => {
        const shown = open.has(row.key) && row.weights.length > 0;
        return (
          <li key={row.key}>
            <span className={styles.name}>{row.name}</span>
            <span className={styles.count}>{row.figure}</span>
            <span className={styles.more}>
              {row.weights.length > 0 ? (
                <button
                  type="button"
                  className={styles.toggle}
                  aria-label={t('bookings.summary.detail', { name: row.name })}
                  aria-expanded={shown}
                  aria-controls={shown ? `${ids}-${n}` : undefined}
                  onClick={() => { toggle(row.key); }}
                >
                  <ChevronDown aria-hidden="true" className={styles.chevron} />
                </button>
              ) : null}
            </span>
            {shown ? (
              <ul id={`${ids}-${n}`} className={styles.weightLines}>
                {row.weights.map((weight, line) => <li key={line}>{weight}</li>)}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function SummarySections({ content }: { content: SummaryContent }) {
  const { t } = useT();
  return (
    <>
      <Section title={t('bookings.summary.bookings')}>
        {content.orders.map(line => <p key={line} className={styles.line}>{line}</p>)}
      </Section>
      <Section title={t('bookings.summary.products')}>
        <Rows rows={content.products.map(p => ({ key: p.key, name: p.name, figure: p.count, weights: p.weights }))} />
      </Section>
      <Section title={t('bookings.summary.toPrepare')}>
        {content.toPrepare.length === 0 ? <p className={styles.line}>{t('bookings.summary.none')}</p> : <Rows rows={content.toPrepare} />}
      </Section>
      {content.uncounted.length > 0 ? (
        <Section title={t('bookings.summary.uncounted')}>
          <ul className={styles.uncounted}>
            {content.uncounted.map((line, n) => <li key={n}>{line}</li>)}
          </ul>
        </Section>
      ) : null}
    </>
  );
}
