import { useId, useRef, useState } from 'react';
import { composeOverrideRows, overrideRowsOver } from '@mise/shared/label-override-rows';
import { overrideRuns } from '@mise/shared/label-override';
import type { CheckIssue, CheckResult } from '@mise/shared/label-text-check';
import { useT } from '../i18n/useT';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { SheetDialog } from '../ui/SheetDialog';
import { LabelCheckCard } from './LabelCheckCard';
import { appendedRow, insertedRow, movedRow, retyped, rowTexts, steppedRow, withoutRow } from './labelOverrideDraft';
import type { OverrideDraft, OverrideRow } from './labelOverrideDraft';
import { OverrideRowsList } from './OverrideRowsList';
import type { RowFocus } from './OverrideRowsList';
import styles from './LabelOverrideDialog.module.css';

type Props = {
  draft: OverrideDraft;
  onChange: (draft: OverrideDraft) => void;
  onSave: () => void;
  // Close, ×, Escape and a press on the scrim: the panel asks first when something was changed.
  onCancel: () => void;
  // The allergen check of the line as it would be printed: the SAME call LabelBody makes for a hand-written line.
  checkOf: (text: string) => CheckResult | null;
  describe: (issue: CheckIssue) => string;
  // «Print anyway» was chosen: the check card then stops saying the errors must be fixed first.
  overridden: boolean;
};

// «Edit by hand» for the standard label's ingredients line: a dialog with one row per ingredient (13 Dec 2026, the owner's mockup).
// Centred on a tablet, the whole screen on a phone; the bar at the top and Cancel / Save at the bottom stay in reach while the rows scroll.
//
// ⚠️ EDITING WORKS ON A COPY (P20), kept by the LABEL SCREEN (`draft`): nothing is saved until Save, and the panel asks before saving and
// before throwing a change away. «Contains» and «May contain» are not here: they stay automatic, from the recipe's ticks.
// ⚠️ A ROW REMOVED CAN BE PUT BACK until the next edit (the line under the rows, which is itself the polite announcement of the removal),
// and every move is announced politely too.
// ⚠️ AN EMPTY ROW IS NEVER PRINTED (it is dropped when the rows are composed), and a line longer than the database accepts blocks Save with the
// number of characters to take off, never a silent cut.
export function LabelOverrideDialog({ draft, onChange, onSave, onCancel, checkOf, describe, overridden }: Props) {
  const { t } = useT();
  const titleId = useId();
  const previewId = useId();
  const checkId = useId();
  const [removed, setRemoved] = useState<{ readonly row: OverrideRow; readonly index: number } | null>(null);
  const [said, setSaid] = useState('');
  const [focus, setFocus] = useState<RowFocus | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  const texts = rowTexts(draft);
  const line = composeOverrideRows(texts);
  const over = overrideRowsOver(texts);
  const check = checkOf(line);
  const nameOf = (row: OverrideRow): string => {
    const text = row.text.trim();
    return text === '' ? t('label.edit.row', { n: draft.rows.findIndex(candidate => candidate.key === row.key) + 1 }) : text;
  };

  const type = (key: number, text: string) => {
    setRemoved(null);
    onChange(retyped(draft, key, text));
  };

  const remove = (key: number) => {
    const index = draft.rows.findIndex(row => row.key === key);
    const row = draft.rows[index];
    if (row === undefined) return;
    setRemoved({ row, index });
    onChange(withoutRow(draft, key));
    // The focus goes to the row that took its place (or the one before it), and to «Add» when none is left.
    const near = draft.rows[index + 1] ?? draft.rows[index - 1];
    if (near === undefined) addRef.current?.focus();
    else setFocus({ key: near.key, part: 'box' });
  };

  const undo = () => {
    if (removed === null) return;
    setRemoved(null);
    onChange(insertedRow(draft, removed.row, removed.index));
    setFocus({ key: removed.row.key, part: 'box' });
  };

  const add = () => {
    setRemoved(null);
    const next = appendedRow(draft);
    onChange(next.draft);
    setFocus({ key: next.key, part: 'box' });
  };

  const announceMove = (next: OverrideDraft, key: number) => {
    const row = next.rows.find(candidate => candidate.key === key);
    if (row === undefined) return;
    setSaid(t('label.edit.moved', { name: nameOf(row), n: next.rows.indexOf(row) + 1, total: next.rows.length }));
  };

  const step = (key: number, delta: -1 | 1) => {
    const next = steppedRow(draft, key, delta);
    setFocus({ key, part: 'grip' });
    if (next === draft) return;
    setRemoved(null);
    onChange(next);
    announceMove(next, key);
  };

  const drop = (key: number, target: number, position: 'before' | 'after' | 'on') => {
    const next = movedRow(draft, key, target, position);
    setFocus({ key, part: 'grip' });
    if (next === draft) return;
    setRemoved(null);
    onChange(next);
    announceMove(next, key);
  };

  const enter = (key: number) => {
    const index = draft.rows.findIndex(row => row.key === key);
    const next = draft.rows[index + 1];
    if (next !== undefined) {
      setFocus({ key: next.key, part: 'box' });
      return;
    }
    const here = draft.rows[index];
    if (here !== undefined && here.text.trim() !== '') add();
  };

  return (
    <SheetDialog label={t('label.edit.title')} dismissable onClose={onCancel}>
      <div className={styles.sheet}>
        <FormBar backLabel={t('label.edit.close')} backIcon="close" onBack={onCancel} title={t('label.edit.title')} titleId={titleId} />
        <div className={styles.body}>
          <OverrideRowsList
            rows={draft.rows}
            label={t('label.edit.title')}
            onType={type}
            onRemove={remove}
            onStep={step}
            onDrop={drop}
            onEnter={enter}
            onEscape={onCancel}
            focus={focus}
          />
          {/* ⚠️ THE REGION IS ALWAYS THERE: only a region that already exists announces what is put into it. */}
          <div role="status" className={styles.undoRow}>
            {removed === null ? null : (
              <>
                <span className={styles.removed}>{t('label.edit.removed', { name: nameOf(removed.row) })}</span>
                <Button variant="quiet" aria-label={t('label.edit.undoFor', { name: nameOf(removed.row) })} onPress={undo}>{t('label.edit.undo')}</Button>
              </>
            )}
          </div>
          <Button variant="secondary" ref={addRef} className={styles.add} onPress={add}>{t('label.edit.add')}</Button>

          <section className={styles.preview} aria-labelledby={previewId}>
            <h3 id={previewId} className={styles.previewTitle}>{t('label.edit.preview')}</h3>
            <p className={styles.line} translate="no">
              {overrideRuns(line).map((run, index) => (
                <span key={index} className={run.bold ? styles.allergen : undefined}>{run.text}</span>
              ))}
            </p>
          </section>
          {check === null ? null : <LabelCheckCard id={checkId} check={check} describe={describe} overridden={overridden} action={null} />}
        </div>
        <div className={styles.footer}>
          {/* The same always-present region: the sentence comes and goes. */}
          <div role="status" className={styles.tooLong}>
            {over > 0 ? <p id={`${checkId}-long`}>{t('label.edit.tooLong', { n: over })}</p> : null}
          </div>
          <div className={styles.buttons}>
            <Button variant="secondary" onPress={onCancel}>{t('common.cancel')}</Button>
            <Button variant="primary" isDisabled={over > 0} aria-describedby={over > 0 ? `${checkId}-long` : undefined} onPress={onSave}>{t('ui.save')}</Button>
          </div>
        </div>
        <p role="status" className="visually-hidden">{said}</p>
      </div>
    </SheetDialog>
  );
}
