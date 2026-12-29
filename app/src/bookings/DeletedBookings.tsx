import { useEffect, useId, useRef, useState } from 'react';
import { Trash2, Undo2 } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { useT } from '../i18n/useT';
import { useOnline } from '../shell/useOnline';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { useStatusMessage } from '../ui/StatusMessage';
import { useConfirm } from '../ui/useConfirm';
import { KEEP_DAYS, bookingTimeLabel } from './bookingModel';
import type { DeletedBooking } from './bookingModel';
import { BookingLines } from './BookingLines';
import { useBookingsStore } from './BookingsContext';
import { cameFromList } from './bookingsNav';
import { BOOKINGS_PATH } from './bookingsPath';
import { clockTime, shortDay, spellDate } from './bookingWords';
import type { UnitWords } from './bookingWords';
import { DELETED_LIMIT } from './bookingsSource';
import { useTapLockout } from './tapLockout';
import { useDeletedBookings } from './useDeletedBookings';
import styles from './DeletedBookings.module.css';

// «Prenotazioni eliminate» (29 Dec 2026): the bookings somebody deleted, the last first. Each can be put back as it was (one tap, no
// question) or deleted for good (asks first): the way a customer's «delete my data» is honoured. It edits nothing, so it marks
// nothing busy.
export function DeletedBookings() {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { state } = useLocation();
  const store = useBookingsStore();
  const say = useStatusMessage();
  const online = useOnline();
  const ids = useId();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (cameFromList(state)) title.current?.focus();
  }, []);
  const { status, items, confirmed } = useDeletedBookings();
  const [confirm, confirmDialog] = useConfirm();
  const taps = useTapLockout();
  const words: UnitWords = {
    unit: unit => t(unit === 'kg' ? 'bookings.unit.kg' : 'bookings.unit.pcs'),
    packs: n => t('bookings.unit.packs', { n }),
  };

  // ⚠️ AFTER A CARD GOES the focus moves to the next one's «Put back», else the one before, else the title: the control that held it
  // is gone and the focus would fall to the page's top. The neighbours are noted on the tap, while the card is still there.
  const list = useRef<HTMLUListElement>(null);
  const leaving = useRef<{ readonly id: string; readonly after: readonly string[] } | null>(null);
  const noteLeaving = (id: string) => {
    const at = items.findIndex(b => b.id === id);
    leaving.current = { id, after: [items[at + 1]?.id, items[at - 1]?.id].filter((other): other is string => other !== undefined) };
  };
  useEffect(() => {
    const gone = leaving.current;
    if (gone === null || items.some(b => b.id === gone.id)) return;
    leaving.current = null;
    const cards = [...(list.current?.querySelectorAll<HTMLElement>('[data-deleted]') ?? [])];
    const next = gone.after.map(id => cards.find(card => card.dataset.deleted === id)).find(card => card !== undefined);
    (next?.querySelector('button') ?? title.current)?.focus();
  }, [items]);

  // The one being put back, while the server is asked.
  const [busy, setBusy] = useState<string | null>(null);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);
  async function putBack(booking: DeletedBooking) {
    // ⚠️ ONE KEY FOR EVERY CARD: the card goes at once and the next one slides under the finger, so a double tap would put back two.
    if (busy !== null || taps.locked('restore')) return;
    // With no signal the database itself takes ten seconds to say so.
    if (!online) {
      say(t('bookings.deleted.restoreFailed'), 5000);
      return;
    }
    taps.lock('restore');
    noteLeaving(booking.id);
    setBusy(booking.id);
    const outcome = await store.restore(booking.id);
    if (outcome !== 'done') leaving.current = null;
    if (shown.current) {
      setBusy(null);
      // Again from the answer: the next card may only now slide under the finger.
      taps.lock('restore');
    }
    say(outcome === 'done' ? t('bookings.deleted.restored', { name: booking.customerName, date: shortDay(booking.date, locale) })
      : outcome === 'gone' ? t('bookings.deleted.notThere') : t('bookings.deleted.restoreFailed'), outcome === 'done' ? undefined : 5000);
  }

  async function erase(booking: DeletedBooking) {
    const ok = await confirm({
      title: t('bookings.deleted.erase.title'),
      message: t('bookings.deleted.erase.body', { name: booking.customerName }),
      okLabel: t('ui.delete'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (!ok) return;
    noteLeaving(booking.id);
    store.erase(booking.id);
    say(t('bookings.deleted.erased'));
  }

  const back = () => {
    if (cameFromList(state)) void navigate(-1);
    else void navigate(BOOKINGS_PATH, { replace: true });
  };

  // From this device's copy alone, or with the signal gone: an empty list is not «there are none».
  const unchecked = status === 'ready' && (!online || !confirmed);

  return (
    <section className={styles.screen} aria-labelledby={`${ids}-title`}>
      <FormBar backLabel={t('ui.back')} onBack={back} title={t('bookings.deleted.title')} titleId={`${ids}-title`} titleRef={title} />
      <div className={styles.body}>
        <p className={styles.line}>{t('bookings.deleted.kept', { days: KEEP_DAYS })}</p>
        {/* ⚠️ ON THE PAGE EVEN WHEN EMPTY: a live region inserted already filled is not announced reliably. */}
        <div role="status" className={styles.notices}>
          {status === 'error' ? <p className={styles.broken}>{t('bookings.streamError')}</p> : null}
          {items.length >= DELETED_LIMIT ? <p className={styles.broken}>{t('bookings.deleted.cut', { n: DELETED_LIMIT })}</p> : null}
          {unchecked ? <p className={styles.broken}>{t('bookings.summary.incomplete')}</p> : null}
        </div>
        {status === 'loading' ? <p className={styles.line}>{t('bookings.loading')}</p>
          : items.length === 0 ? (status === 'ready' && !unchecked ? <p className={styles.line}>{t('bookings.deleted.empty')}</p> : null)
            : (
              <ul ref={list} className={styles.cards}>
                {items.map(booking => (
                  <li key={booking.id} className={styles.card} data-deleted={booking.id}>
                    <h3 className={styles.name}>{booking.customerName}</h3>
                    <p className={styles.when}>{spellDate(booking.date, locale)} · {bookingTimeLabel(booking)}</p>
                    <BookingLines lines={booking.lines} locale={locale} words={words} notes />
                    {booking.status === 'cancelled' ? <span className={styles.cancelled}>{t('bookings.status.cancelled')}</span> : null}
                    {booking.deletedAt !== null ? (
                      <p className={styles.gone}>
                        {t('bookings.deleted.when', { day: shortDay(booking.deletedAt, locale), time: clockTime(booking.deletedAt, locale) })}
                      </p>
                    ) : null}
                    <div className={styles.actions}>
                      <Button
                        variant="secondary"
                        aria-label={t('bookings.deleted.putBackName', { name: booking.customerName })}
                        aria-disabled={busy === booking.id ? true : undefined}
                        onPress={() => { void putBack(booking); }}
                      >
                        <Undo2 aria-hidden="true" className={styles.icon} />
                        <span>{t('bookings.deleted.putBack')}</span>
                      </Button>
                      <Button
                        variant="bare"
                        className={styles.erase}
                        aria-label={t('bookings.deleted.eraseName', { name: booking.customerName })}
                        onPress={() => { void erase(booking); }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
      </div>
      {confirmDialog}
    </section>
  );
}
