import { useId } from 'react';
import type { ReactNode } from 'react';
import { useT } from '../i18n/useT';
import type { SummaryContent, SummaryRow } from './summaryWords';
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

function Table({ rows, label }: { rows: readonly { key: string; name: string; figure: string }[]; label: string }) {
  return (
    <table className={styles.table} aria-label={label}>
      <tbody>
        {rows.map(row => (
          <tr key={row.key}>
            <th scope="row">{row.name}</th>
            <td>{row.figure}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Weights({ title, rows }: { title: string; rows: readonly SummaryRow[] }) {
  const { t } = useT();
  return (
    <Section title={title}>
      {rows.length === 0
        ? <p className={styles.line}>{t('bookings.summary.none')}</p>
        : <Table label={title} rows={rows.map(row => ({ key: row.key, name: row.name, figure: row.weight }))} />}
    </Section>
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
        <Table label={t('bookings.summary.products')} rows={content.products.map(p => ({ key: p.key, name: p.name, figure: p.variants }))} />
      </Section>
      <div className={styles.weights}>
        <Weights title={t('bookings.summary.preparations')} rows={content.preparations} />
        <Weights title={t('bookings.summary.ingredients')} rows={content.ingredients} />
      </div>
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
