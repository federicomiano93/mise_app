import { useEffect, useId, useRef, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { canStep, scaleOf, stepBy } from '@mise/shared/zoom-steps';
import { useT } from '../i18n/useT';
import { readZoomStep, saveZoomStep } from './zoomStorage';
import styles from './RecipeFullScreen.module.css';

type Props = {
  name: string;
  // Each row's label, and its number and unit SEPARATELY (the caller knows its units): the view draws «unit · number · name» in three
  // columns. `num` is '' for a unit-only amount (the Recipe book's «as needed» kind): the unit shows, the number cell stays empty.
  // `dividerAfter`: a line under the row (the Recipe book's dividers; the Calculator passes none, as its card draws none).
  // `note`: a second line under the row, ALREADY WRITTEN (the Recipe book's «→ 625 g + 625 g» of a row split in two; the Calculator passes none).
  rows: readonly { name: string; num: string; unit: string; dividerAfter?: boolean; note?: string }[];
  // The closing line («Total dough», «Total»), in the same three columns, set apart from the list.
  total: { name: string; num: string; unit: string };
  // The localStorage key the text size is remembered under (ui/zoomStorage.ts).
  storageKey: string;
  // Closing hands the focus back to whatever opened the view (it may have been replaced meanwhile).
  onClose: () => void;
};

// A recipe, full screen (the Calculator's confirmed dough, the catalogue's recipe): only the rows and the total, large, for a tablet propped up in the
// kitchen. A native modal <dialog> (the Fullscreen API is refused by iOS for anything but video): the page
// behind is inert, Tab stays inside, and it is named by the recipe.
//
// Layout (owner's ask, 8 Dec 2026: on the tablet the names and the quantities were too far apart): a real <table> whose columns are
// UNIT · NUMBER · NAME, as wide as its longest line and centred, so the units line up on the left, the numbers by digit and the names after
// them. No pale line between ingredients; the recipe's own dividers stay (2px). The total sits apart, in its own pale band, in the same columns.
// A table, not a grid: Chrome 101 on the lab tablet has no subgrid.
//
// Opened by the visible button — in the Calculator also by a tap on the list or the total, in the Recipe book NEVER by a tap on a row
// (that opens the row's menu, 7 Nov 2026) — never by Copy or Send (ResultCard). It
// closes with ×, with Escape and when the configuration changes under it (ResultCard unmounts it): it is a copy
// of the grams, and a baker must never keep weighing from numbers that no longer hold.
//
// The text size is six steps (shared/src/zoom-steps.ts), remembered on this device. The pair of buttons use
// `aria-disabled`, never `disabled`: a disabled button drops out of the Tab order, and the focus would be lost
// at the end of the range.
export function RecipeFullScreen({ name, rows, total, storageKey, onClose }: Props) {
  const { t } = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [step, setStep] = useState(() => readZoomStep(storageKey));

  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);

  // ⚠️ CLOSE THE DIALOG FIRST, THEN SAY SO: the page behind a modal dialog is inert, so whoever takes the focus
  // back (ResultCard) must find it already closed. × and Escape take this one road.
  const close = () => {
    if (dialog.current?.open) dialog.current.close();
    onClose();
  };

  const change = (delta: number) => {
    if (!canStep(step, delta)) return;
    const next = stepBy(step, delta);
    setStep(next);
    saveZoomStep(storageKey, next);
  };

  return (
    <dialog
      ref={dialog}
      className={styles.view}
      aria-labelledby={titleId}
      style={{ fontSize: `calc(var(--fs-2xl) * ${scaleOf(step)})` }}
      // The browser's own Escape would close it without telling us; this way there is one road out.
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close(); } }}
      onCancel={event => { event.preventDefault(); close(); }}
    >
      <div className={styles.top}>
        <h2 id={titleId} className={styles.name}>{name}</h2>
        <button type="button" className={styles.close} autoFocus aria-label={t('calc.exitFullScreen')} onClick={close}>
          <X aria-hidden="true" />
        </button>
      </div>
      {/* Focusable: a keyboard alone can scroll a long recipe (axe: scrollable-region-focusable). */}
      <div className={styles.scroll} tabIndex={0}>
        <table className={styles.table} aria-labelledby={titleId}>
          {rows.map((row, index) => {
            const divided = row.dividerAfter === true && index < rows.length - 1;
            return (
              <tbody
                key={index}
                className={divided ? `${styles.row} ${styles.divided}` : styles.row}
                data-divider-after={divided ? 'true' : undefined}
              >
                <tr>
                  <td className={styles.unit}>{row.unit}</td>
                  <td className={styles.num}>{row.num}</td>
                  <td className={styles.label}>{row.name}</td>
                </tr>
                {row.note === undefined ? null : (
                  <tr className={styles.noteRow}>
                    <td colSpan={2} />
                    <td className={styles.note}>{row.note}</td>
                  </tr>
                )}
              </tbody>
            );
          })}
          <tfoot>
            <tr className={styles.gap} aria-hidden="true"><td colSpan={3} /></tr>
            <tr className={styles.total}>
              <td className={styles.unit}>{total.unit}</td>
              <td className={styles.num}>{total.num}</td>
              <td className={styles.label}>{total.name}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div role="group" aria-label={t('calc.textSize')} className={styles.zoom}>
        <button
          type="button"
          className={styles.step}
          aria-label={t('calc.textSmaller')}
          aria-disabled={!canStep(step, -1)}
          onClick={() => { change(-1); }}
        >
          <Minus aria-hidden="true" />
        </button>
        <button
          type="button"
          className={styles.step}
          aria-label={t('calc.textLarger')}
          aria-disabled={!canStep(step, 1)}
          onClick={() => { change(1); }}
        >
          <Plus aria-hidden="true" />
        </button>
      </div>
    </dialog>
  );
}
