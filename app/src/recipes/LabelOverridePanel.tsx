import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { BlockerFunction } from 'react-router';
import { cleanOverrideText, OVERRIDE_TEXT_MAX, overrideBasisOf, overrideIsStale } from '@mise/shared/label-override';
import { useT } from '../i18n/useT';
import { markBusy } from '../session/busy';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/useConfirm';
import { LeaveBlocker } from './LeaveBlocker';
import { useRecipesStore } from './RecipesContext';
import styles from './LabelOverridePanel.module.css';

// The standard label's ingredients line written by hand (step 1b, 30 Nov 2026) — recipes only, a person who runs the place only
// (a cake's label is built from a synthetic recipe with nothing stored: it never mounts this).
//
// ⚠️ EDITING WORKS ON A COPY: the box holds a draft, nothing is saved until «Save», and leaving with a changed draft asks — through the
// router's blocker for every way out, the label screen's own Back (it asks for itself, through `onDirtyChange`), and the browser's
// own «leave this page?» (markBusy). ⚠️ THE TEXT IS HIS RESPONSIBILITY: when the recipe changes after it was written the screen says
// so, and offers to rebuild from the recipe or to keep the text with today's fingerprint; printing stays possible meanwhile.
export function LabelOverridePanel({ recipeId, stored, automaticLine, onDirtyChange, leaving }: {
  recipeId: string;
  // What the recipe holds, or null for no hand-written line.
  stored: { readonly text: string; readonly basis: string } | null;
  // The automatic ingredients line the label would print today (allergens already in capitals).
  automaticLine: string;
  onDirtyChange: (dirty: boolean) => void;
  // The screen's Back has already asked: the blocker must not ask again.
  leaving?: { current: boolean };
}) {
  const { t } = useT();
  const store = useRecipesStore();
  const fieldId = useId();
  const [confirm, dialog] = useConfirm();
  // null = not editing. The draft is a copy of what the box opened with.
  const [draft, setDraft] = useState<{ readonly text: string; readonly opened: string } | null>(null);
  const asking = useRef(false);

  const dirty = draft !== null && draft.text !== draft.opened;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => { onDirtyChange(false); };
  }, [dirty, onDirtyChange]);
  useEffect(() => (dirty ? markBusy() : undefined), [dirty]);

  const discardQuestion = useCallback(() => confirm({
    title: t('cat.discardChanges'),
    message: t('label.edit.discardBody'),
    okLabel: t('ui.discard'),
    cancelLabel: t('common.cancel'),
    danger: true,
  }), [confirm, t]);
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => dirty && leaving?.current !== true && currentLocation.pathname !== nextLocation.pathname,
    [dirty],
  );

  const stale = stored !== null && overrideIsStale(stored.basis, automaticLine);

  const open = () => {
    const text = stored?.text ?? automaticLine;
    setDraft({ text, opened: text });
  };

  const save = () => {
    if (draft === null) return;
    const text = cleanOverrideText(draft.text);
    // Nothing written, or exactly the automatic line with no hand-written one before: there is nothing to keep. A hand-written
    // line emptied (or set back to the automatic text) is a removal, as an emptied box is for every label text.
    if (text === '' || text === cleanOverrideText(automaticLine)) {
      if (stored !== null) store.saveLabelOverride(recipeId, null);
    } else {
      store.saveLabelOverride(recipeId, { text, basis: overrideBasisOf(automaticLine) });
    }
    setDraft(null);
  };

  // «Cancel» throws the copy away: asked first when it holds something that was typed (P20).
  const cancel = async () => {
    if (dirty && !(await discardQuestion())) return;
    setDraft(null);
  };

  const rebuild = async () => {
    const yes = await confirm({
      title: t('label.edit.rebuild'),
      message: t('label.edit.rebuildAsk'),
      okLabel: t('label.edit.rebuild'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (yes) store.saveLabelOverride(recipeId, null);
  };

  const keep = () => {
    if (stored !== null) store.saveLabelOverride(recipeId, { text: stored.text, basis: overrideBasisOf(automaticLine) });
  };

  return (
    <div className={styles.panel}>
      {stored !== null ? <p className={styles.chip}>{t('label.edit.chip')}</p> : null}
      {stale ? (
        <div className={styles.stale}>
          <p className={styles.staleText}>{t('label.edit.stale')}</p>
          <div className={styles.row}>
            <Button variant="danger" onPress={() => { void rebuild(); }}>{t('label.edit.rebuild')}</Button>
            <Button variant="secondary" onPress={keep}>{t('label.edit.keep')}</Button>
          </div>
        </div>
      ) : null}
      {draft === null ? (
        <Button variant="secondary" onPress={open}>{t('label.edit.open')}</Button>
      ) : (
        <div className={styles.editor}>
          <label htmlFor={fieldId} className={styles.editorLabel}>{t('label.edit.field')}</label>
          <textarea
            id={fieldId}
            className={styles.field}
            value={draft.text}
            maxLength={OVERRIDE_TEXT_MAX}
            spellCheck={false}
            onChange={event => { setDraft({ text: event.target.value, opened: draft.opened }); }}
          />
          <div className={styles.row}>
            <Button variant="primary" onPress={save}>{t('ui.save')}</Button>
            <Button variant="secondary" onPress={() => { void cancel(); }}>{t('common.cancel')}</Button>
          </div>
        </div>
      )}
      {dirty ? <LeaveBlocker shouldBlock={shouldBlock} ask={discardQuestion} asking={asking} /> : null}
      {dialog}
    </div>
  );
}
