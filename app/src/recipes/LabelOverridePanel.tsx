import { useId, useLayoutEffect, useRef } from 'react';
import { cleanOverrideText, OVERRIDE_TEXT_MAX, overrideBasisOf } from '@mise/shared/label-override';
import { useT } from '../i18n/useT';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/useConfirm';
import { useRecipesStore } from './RecipesContext';
import styles from './LabelOverridePanel.module.css';

// What the box holds while it is open: a copy of what it opened with (`opened`) and what is typed now (`text`).
export type OverrideDraft = { readonly text: string; readonly opened: string };

// The standard label's ingredients line written by hand (step 1b, 30 Nov 2026) — recipes only (a cake's label is built from a synthetic
// recipe with nothing stored: it never mounts this).
//
// ⚠️ EVERYBODY WHO SEES THE LABEL SEES THAT THE LINE IS HAND-WRITTEN (the chip), and when the recipe changed after it was written, that it
// is out of date. A person who runs the place may rebuild it, keep it, or edit it; anybody else is told to ask them, and the screen holds
// Print, Copy and Send until somebody has (LabelBody).
//
// ⚠️ EDITING WORKS ON A COPY: the draft lives in the LABEL SCREEN (so it survives this panel being unmounted while the screen stays open,
// and so the screen's own leave guard can ask), nothing is saved until «Save», and Save asks first (P20: a hand-written line is printed on
// the person's own responsibility). A save the database refuses gives the typed text back in the box.
export function LabelOverridePanel({ recipeId, stored, automaticLine, stale, canManage, canEdit, draft, onDraftChange, staleId }: {
  recipeId: string;
  // What the recipe holds, or null for no hand-written line.
  stored: { readonly text: string; readonly basis: string } | null;
  // The automatic ingredients line the label would print today (allergens already in capitals).
  automaticLine: string;
  // The recipe changed after the line was written.
  stale: boolean;
  // The person runs the place.
  canManage: boolean;
  // The venue's labels can be held against the allergen check (Italian ones): only then may the line be written by hand.
  canEdit: boolean;
  draft: OverrideDraft | null;
  onDraftChange: (draft: OverrideDraft | null) => void;
  // The id the sentence that holds Print back is given, for the buttons to point at.
  staleId: string;
}) {
  const { t } = useT();
  const store = useRecipesStore();
  const fieldId = useId();
  const [confirm, dialog] = useConfirm();
  const rootRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  // ⚠️ A BUTTON THAT WAS PRESSED AND IS GONE TAKES THE FOCUS WITH IT: after Save, Cancel, Keep and Rebuild it goes to «Edit by hand»
  // (or to the panel itself when that button is not there), never to the page.
  const refocus = useRef(false);
  // The copy as of the latest draw: a refusal that arrives later is judged against what is in the box THEN.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (openRef.current ?? rootRef.current)?.focus();
  });

  const open = () => {
    const text = stored?.text ?? automaticLine;
    onDraftChange({ text, opened: text });
  };

  const ask = (removing: boolean) => confirm({
    title: t(removing ? 'label.edit.removeAsk.title' : 'label.edit.saveAsk.title'),
    message: t(removing ? 'label.edit.rebuildAsk' : 'label.edit.saveAsk.body'),
    okLabel: t('ui.save'),
    cancelLabel: t('common.cancel'),
  });

  const save = async () => {
    if (draft === null) return;
    const typed = draft;
    const text = cleanOverrideText(typed.text);
    // Nothing written, or exactly the automatic line: a hand-written line emptied (or set back to the automatic text) is a removal, as an
    // emptied box is for every label text. With no hand-written line before, there is nothing to keep or to ask.
    const removing = text === '' || text === cleanOverrideText(automaticLine);
    if (removing && stored === null) {
      refocus.current = true;
      onDraftChange(null);
      return;
    }
    if (!(await ask(removing))) return;
    refocus.current = true;
    // ⚠️ REFUSED: the editor opens again holding what was typed (the store has put the recipe back) — but only if it is closed or still holds
    // the very text that was saved: whatever the person has typed since is newer and stays.
    const giveBack = () => {
      const now = draftRef.current;
      if (now === null || now.text === typed.text) onDraftChange(typed);
    };
    if (!store.saveLabelOverride(recipeId, removing ? null : { text, basis: overrideBasisOf(automaticLine) }, giveBack)) refocus.current = false;
    onDraftChange(null);
  };

  // «Cancel» throws the copy away: asked first when it holds something that was typed (P20).
  const cancel = async () => {
    if (draft !== null && draft.text !== draft.opened && !(await confirm({
      title: t('cat.discardChanges'),
      message: t('label.edit.discardBody'),
      okLabel: t('ui.discard'),
      cancelLabel: t('common.cancel'),
      danger: true,
    }))) return;
    refocus.current = true;
    onDraftChange(null);
  };

  const rebuild = async () => {
    const yes = await confirm({
      title: t('label.edit.rebuild'),
      message: t('label.edit.rebuildAsk'),
      okLabel: t('label.edit.rebuild'),
      cancelLabel: t('common.cancel'),
      danger: true,
    });
    if (!yes) return;
    refocus.current = true;
    if (!store.saveLabelOverride(recipeId, null)) refocus.current = false;
  };

  const keep = async () => {
    if (stored === null || !(await ask(false))) return;
    refocus.current = true;
    if (!store.saveLabelOverride(recipeId, { text: stored.text, basis: overrideBasisOf(automaticLine) })) refocus.current = false;
  };

  return (
    <div className={styles.panel} ref={rootRef} tabIndex={-1}>
      {stored !== null ? <p className={styles.chip}>{t('label.edit.chip')}</p> : null}
      {stored !== null && stale ? (
        <div className={styles.stale}>
          <p className={styles.staleText} id={staleId}>{t('label.edit.stale')}</p>
          {canManage ? (
            <div className={styles.row}>
              <Button variant="danger" onPress={() => { void rebuild(); }}>{t('label.edit.rebuild')}</Button>
              <Button variant="secondary" onPress={() => { void keep(); }}>{t('label.edit.keep')}</Button>
            </div>
          ) : <p className={styles.staleText}>{t('label.edit.askManager')}</p>}
        </div>
      ) : null}
      {canManage && canEdit && draft === null ? (
        <Button variant="secondary" ref={openRef} onPress={open}>{t('label.edit.open')}</Button>
      ) : null}
      {canManage && canEdit && draft !== null ? (
        <div className={styles.editor}>
          <label htmlFor={fieldId} className={styles.editorLabel}>{t('label.edit.field')}</label>
          <textarea
            id={fieldId}
            className={styles.field}
            value={draft.text}
            maxLength={OVERRIDE_TEXT_MAX}
            spellCheck={false}
            onChange={event => { onDraftChange({ text: event.target.value, opened: draft.opened }); }}
          />
          <div className={styles.row}>
            <Button variant="primary" onPress={() => { void save(); }}>{t('ui.save')}</Button>
            <Button variant="secondary" onPress={() => { void cancel(); }}>{t('common.cancel')}</Button>
          </div>
        </div>
      ) : null}
      {dialog}
    </div>
  );
}
