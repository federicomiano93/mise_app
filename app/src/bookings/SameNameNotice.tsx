import { TriangleAlert } from 'lucide-react';
import { useT } from '../i18n/useT';
import { bookingTimeLabel } from './bookingModel';
import type { Booking } from './bookingModel';
import { lineQtyText } from './bookingWords';
import type { UnitWords } from './bookingWords';
import type { NameMatch } from './sameName';
import styles from './SameNameNotice.module.css';

// The most bookings the notice lists; the rest are only counted.
const MAX_ROWS = 3;

// Stands where the name goes in the translated phrase, so the name can be drawn bold wherever the language puts it.
const NAME_HOLE = '\u0000';

// A booking's products in one line of words, written as the list writes them.
export function useProductsText(): (booking: Booking) => string {
  const { t, locale } = useT();
  const words: UnitWords = {
    unit: unit => t(unit === 'kg' ? 'bookings.unit.kg' : 'bookings.unit.pcs'),
    packs: n => t('bookings.unit.packs', { n }),
  };
  return booking => booking.lines.map(line => `${lineQtyText(line, locale, words)} ${line.name}`).join(', ');
}

// Under «Nome cliente»: who is already booked that day with this name, or one like it. ⚠️ The live region is ALWAYS in the page,
// empty or not: a region that appears together with its words is often not read out.
export function SameNameNotice({ matches }: { readonly matches: readonly NameMatch[] }) {
  const { t } = useT();
  const productsText = useProductsText();
  const [before, after] = t('bookings.form.already', { name: NAME_HOLE }).split(NAME_HOLE);
  const more = matches.length - MAX_ROWS;
  return (
    <div aria-live="polite">
      {matches.length === 0 ? null : (
        <div className={styles.notice}>
          <span className={styles.icon}><TriangleAlert aria-hidden="true" /></span>
          <ul className={styles.rows}>
            {matches.slice(0, MAX_ROWS).map(({ booking }) => (
              <li key={booking.id}>
                <span>{before}<strong>{booking.customerName}</strong>{after} · {bookingTimeLabel(booking)}</span>
                <span className={styles.products}>{productsText(booking)}</span>
              </li>
            ))}
            {more > 0 ? <li>{t('bookings.form.alreadyMore', { n: more })}</li> : null}
          </ul>
        </div>
      )}
    </div>
  );
}
