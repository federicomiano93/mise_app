import type { SummaryContent, SummaryRow } from './summaryWords';
import './booking-slip.css';
import './booking-summary.css';

// The bookings summary as an A4 sheet for the kitchen, drawn into the print host (slipHost.tsx), never on screen. ⚠️ NEVER A
// CUSTOMER'S NAME, PHONE OR NOTE: it is made only of the sums. Every word is handed in (the host is its own React root).

export type SummarySheetWords = {
  readonly title: string;
  readonly dates: string;
  readonly notices: readonly string[];
  readonly bookings: string;
  readonly byType: string;
  readonly preparations: string;
  readonly ingredients: string;
  readonly uncounted: string;
  readonly none: string;
};

function Weights({ title, rows, none }: { title: string; rows: readonly SummaryRow[]; none: string }) {
  return (
    <>
      <h2>{title}</h2>
      {rows.length === 0 ? <p>{none}</p> : (
        <table>
          <tbody>
            {rows.map(row => (
              <tr key={row.key}>
                <th scope="row"><span className="bk-sum-tick" />{row.name}</th>
                <td>{row.weight}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function SummarySheet({ content, words }: { content: SummaryContent; words: SummarySheetWords }) {
  return (
    <div className="bk-sum">
      <h1>{words.title}</h1>
      <p>{words.dates}</p>
      {words.notices.map(notice => <p key={notice} className="bk-sum-notice">{notice}</p>)}
      <h2>{words.bookings}</h2>
      {content.orders.map(line => <p key={line}>{line}</p>)}
      <h2>{words.byType}</h2>
      {content.groups.map(group => (
        <div key={group.key}>
          {group.heading !== null ? <h3>{group.heading}</h3> : null}
          <table>
            <tbody>
              {group.products.map(product => (
                <tr key={product.key}>
                  <th scope="row">{product.name}</th>
                  <td className="bk-sum-variants">{product.variants}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <Weights title={words.preparations} rows={content.preparations} none={words.none} />
      <Weights title={words.ingredients} rows={content.ingredients} none={words.none} />
      {content.uncounted.length > 0 ? (
        <>
          <h2>{words.uncounted}</h2>
          <ul>
            {content.uncounted.map((line, n) => <li key={n}>{line}</li>)}
          </ul>
        </>
      ) : null}
    </div>
  );
}
