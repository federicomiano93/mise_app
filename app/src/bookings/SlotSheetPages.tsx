import type { PlacedSlip } from './slotSheet';
import './booking-slip.css';
import './slot-sheet.css';

// The A4 sheets of «Stampa fascia», drawn into the print host (slipHost.tsx), never on screen. ⚠️ PLAIN CLASS NAMES FROM GLOBAL
// STYLESHEETS, as BookingSlips.tsx; black on white. ⚠️ No phone, price, address or booking number: only whose piece it is and how it
// is made.

function Changes({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <p className="bk-sheet-changes">
      {notes.map((note, n) => (
        <span key={n}>
          {n > 0 ? ' ' : null}
          <span className="bk-slip-hl">{note}</span>
        </span>
      ))}
    </p>
  );
}

function Slip({ placed }: { placed: PlacedSlip }) {
  const { slip, col, row, span, rows, size } = placed;
  return (
    <div className={`bk-sheet-slip bk-sheet-col${col} bk-sheet-row${row} bk-sheet-w${span} bk-sheet-h${rows} bk-sheet-size${size}`}>
      <div className="bk-sheet-top">
        <p className="bk-sheet-name">{slip.name}</p>
        <span className="bk-sheet-count">{slip.count}</span>
      </div>
      {slip.product !== '' ? (
        <p className="bk-sheet-product">{slip.qty !== '' ? `${slip.qty} ` : null}<strong>{slip.product}</strong></p>
      ) : null}
      {slip.weight !== '' ? <p className="bk-sheet-weight">{slip.weight}</p> : null}
      <Changes notes={slip.notes} />
      <Changes notes={slip.general} />
    </div>
  );
}

// `heading` («mercoledì 30 dicembre, 19:00–19:30») and `summary` («4 ordinazioni, 8 pezzi») on every page, with «1/2» when there
// is more than one.
export function SlotSheetPages({ pages, heading, summary }: { pages: readonly (readonly PlacedSlip[])[]; heading: string; summary: string }) {
  return (
    <>
      {pages.map((page, index) => (
        <div key={index} className="bk-sheet-page">
          <div className="bk-sheet-head">
            <span className="bk-sheet-when">{heading}</span>
            <span>{pages.length > 1 ? `${summary} · ${index + 1}/${pages.length}` : summary}</span>
          </div>
          {page.map((placed, n) => <Slip key={n} placed={placed} />)}
        </div>
      ))}
    </>
  );
}
