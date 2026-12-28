import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '../i18n/useT';
import type { SummaryContent, SummaryProduct, SummaryRow } from './summaryWords';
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

// Name, how many, and a button that opens how many of each weight.
function Products({ products }: { products: readonly SummaryProduct[] }) {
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
      {products.map((product, n) => {
        const shown = open.has(product.key) && product.weights.length > 0;
        return (
          <li key={product.key}>
            <span className={styles.name}>{product.name}</span>
            <span className={styles.count}>{product.count}</span>
            <span className={styles.more}>
              {product.weights.length > 0 ? (
                <button
                  type="button"
                  className={styles.toggle}
                  aria-label={t('bookings.summary.detail', { name: product.name })}
                  aria-expanded={shown}
                  aria-controls={shown ? `${ids}-${n}` : undefined}
                  onClick={() => { toggle(product.key); }}
                >
                  <ChevronDown aria-hidden="true" className={styles.chevron} />
                </button>
              ) : null}
            </span>
            {shown ? (
              <ul id={`${ids}-${n}`} className={styles.weightLines}>
                {product.weights.map(weight => <li key={weight}>{weight}</li>)}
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
        <Products products={content.products} />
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
