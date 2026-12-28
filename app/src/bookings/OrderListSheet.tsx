import { bookingTimeLabel } from './bookingModel';
import type { Booking } from './bookingModel';
import { slipLineParts } from './bookingWords';
import type { UnitWords } from './bookingWords';
import './booking-slip.css';
import './order-list.css';

// «Elenco» of «Stampa fascia»: every order of the chosen slots one under the other on A4, drawn into the print host
// (slipHost.tsx), never on screen. ⚠️ NO PRICE, NO DEPOSIT, NO VENUE NAME, NO TICK BOX (the owner's choice). The interface's words
// are handed in (the host is its own React root); dates and units follow the slips' paper locale.

export type OrderListWords = {
  readonly title: string;
  readonly count: string;
  // The chosen slots, when they are several but not the whole day.
  readonly slots: string | null;
  readonly tel: string;
  // Printed too, not only said in the dialog: a list that looks complete and is not loses a customer.
  readonly incomplete: string | null;
  readonly number: (n: number) => string;
};

type Props = {
  readonly bookings: readonly Booking[];
  readonly words: OrderListWords;
  readonly locale: string;
  readonly unitWord: UnitWords;
};

export function OrderListSheet({ bookings, words, locale, unitWord }: Props) {
  return (
    <div className="bk-list">
      <div className="bk-list-head">
        <h1>{words.title}</h1>
        <p>{words.count}</p>
      </div>
      {words.slots === null ? null : <p className="bk-list-slots">{words.slots}</p>}
      {words.incomplete === null ? null : <p className="bk-list-notice">{words.incomplete}</p>}
      {bookings.map(booking => (
        <div key={booking.id} className="bk-list-order">
          <div className="bk-list-row">
            <div className="bk-list-who">
              <p className="bk-list-name">{booking.customerName}</p>
              <p className="bk-list-time">
                <strong>{bookingTimeLabel(booking)}</strong>
                {/* 0 is a number that could not be read. */}
                {booking.number > 0 ? ` · ${words.number(booking.number)}` : ''}
              </p>
              <p className="bk-list-phone">
                {`${words.tel} `}
                {booking.phone.trim() === '' ? <span className="bk-list-blank" /> : <strong>{booking.phone}</strong>}
              </p>
              {booking.mode === 'delivery' && booking.address.trim() !== '' ? <p className="bk-list-address">{booking.address}</p> : null}
            </div>
            <div className="bk-list-what">
              {booking.lines.map((line, n) => {
                const parts = slipLineParts(line, locale, unitWord, 'always');
                return (
                  <div key={n} className="bk-list-line">
                    <span className="bk-list-qty">{parts.qty}</span>
                    <div className="bk-list-product">
                      <p>{parts.size === '' ? parts.name : `${parts.name} · ${parts.size}`}</p>
                      {line.note === '' ? null : <p className="bk-list-note">{line.note}</p>}
                    </div>
                  </div>
                );
              })}
              {booking.notes.trim() === '' ? null : <p className="bk-list-general">{booking.notes}</p>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
