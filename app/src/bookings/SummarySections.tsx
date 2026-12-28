import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { useT } from '../i18n/useT';
import type { SummaryContent, SummaryOrder, SummaryProduct, SummaryRow } from './summaryWords';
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

// Name, how many, and a button that opens who ordered it.
function Products({ products, orders }: { products: readonly SummaryProduct[]; orders: ReadonlyMap<string, readonly SummaryOrder[]> }) {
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
        const shown = open.has(product.key);
        return (
          <li key={product.key}>
            <span className={styles.name}>{product.name}</span>
            <span className={styles.count}>{product.count}</span>
            <span className={styles.more}>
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
            </span>
            {shown ? (
              <ul id={`${ids}-${n}`} className={styles.orders}>
                {(orders.get(product.key) ?? []).map(order => (
                  <li key={order.key}>
                    <span className={styles.when}>{order.when}</span>
                    <span className={styles.customer}>{order.customer}</span>
                    <span>{order.figure}</span>
                    {order.note !== '' ? <span className={styles.note}>{order.note}</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function SummarySections({ content, orders }: { content: SummaryContent; orders: ReadonlyMap<string, readonly SummaryOrder[]> }) {
  const { t } = useT();
  return (
    <>
      <Section title={t('bookings.summary.bookings')}>
        {content.orders.map(line => <p key={line} className={styles.line}>{line}</p>)}
      </Section>
      <Section title={t('bookings.summary.products')}>
        <Products products={content.products} orders={orders} />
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
