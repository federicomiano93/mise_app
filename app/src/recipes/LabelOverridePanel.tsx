import { useLayoutEffect, useRef } from 'react';
import { cleanOverrideText, overrideBasisOf } from '@mise/shared/label-override';
import type { CheckIssue, CheckResult } from '@mise/shared/label-text-check';
import { useT } from '../i18n/useT';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/useConfirm';
import { draftChanged, draftLine, draftText, overrideDraftOf } from './labelOverrideDraft';
import type { OverrideDraft } from './labelOverrideDraft';
import { LabelOverrideDialog } from './LabelOverrideDialog';
import { useRecipesStore } from './RecipesContext';
import styles from './LabelOverridePanel.module.css';

// The standard label's ingredients line written by hand (step 1b, 30 Nov 2026) — recipes only (a cake's label is built from a synthetic
// recipe with nothing stored: it never mounts this).
//
// ⚠️ EVERYBODY WHO SEES THE LABEL SEES THAT THE LINE IS HAND-WRITTEN (the chip), and when the recipe changed after it was written, that it
// is out of date. A person who runs the place may rebuild it, keep it, or edit it; anybody else is told to ask them, and the screen holds
// Print, Copy and Send until somebody has (LabelBody).
//
// ⚠️ THE LINE IS EDITED IN A DIALOG, ONE ROW PER INGREDIENT (LabelOverrideDialog.tsx, 13 Dec 2026); what is stored is still ONE string. A line
// that was not touched is saved, or not, exactly as it was opened: the rows are compared, never the texts (label-override-rows.ts).
//
// ⚠️ EDITING WORKS ON A COPY: the draft lives in the LABEL SCREEN (so it survives this panel being unmounted while the screen stays open,
// and so the screen's own leave guard can ask), nothing is saved until «Save», and Save asks first (P20: a hand-written line is printed on
// the person's own responsibility). A save the database refuses gives the typed text back in the box.
export function LabelOverridePanel({ recipeId, stored, automaticLine, stale, canManage, canEdit, draft, onDraftChange, staleId, checkOf, describe, overridden }: {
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
  // The allergen check of a line, as LabelBody holds a hand-written line against the recipe; its sentences; and whether «Print anyway» was chosen.
  checkOf: (text: string) => CheckResult | null;
  describe: (issue: CheckIssue) => string;
  overridden: boolean;
}) {
  const { t } = useT();
  const store = useRecipesStore();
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
    onDraftChange(overrideDraftOf(stored?.text ?? automaticLine, automaticLine));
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
    // ⚠️ A LINE THAT WAS NOT TOUCHED IS SAVED AS IT WAS OPENED, not as the rows compose it (draftText: the one function for the text).
    // ⚠️ THE AUTOMATIC LINE IS THE ONE THE EDITOR OPENED WITH (`typed.automatic`): a recipe that changed while the dialog was open is then out of
    // date after this save, and the stale panel says so, instead of the save claiming to have been written from the new recipe.
    const text = draftText(typed);
    // Nothing written, or exactly the automatic line: a hand-written line emptied (or set back to the automatic text) is a removal, as an
    // emptied box is for every label text. With no hand-written line before, there is nothing to keep or to ask.
    const removing = text === '' || text === cleanOverrideText(typed.automatic);
    if (removing && stored === null) {
      refocus.current = true;
      onDraftChange(null);
      return;
    }
    if (!(await ask(removing))) return;
    refocus.current = true;
    // ⚠️ REFUSED: the editor opens again holding what was typed (the store has put the recipe back) — but only if it is closed or still holds
    // the very text that was saved (the COMPOSED texts are compared, not the rows: a row moved and put back is the same text): whatever the person has typed since is newer and stays.
    const giveBack = () => {
      const now = draftRef.current;
      if (now === null || draftLine(now) === draftLine(typed)) onDraftChange(typed);
    };
    if (!store.saveLabelOverride(recipeId, removing ? null : { text, basis: overrideBasisOf(typed.automatic) }, giveBack)) refocus.current = false;
    onDraftChange(null);
  };

  // «Cancel» throws the copy away: asked first when it holds something that was typed (P20).
  const cancel = async () => {
    if (draft !== null && draftChanged(draft) && !(await confirm({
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
      {/* ⚠️ THE BUTTON STAYS WHILE THE DIALOG IS OPEN: it is what the focus comes back to when the dialog closes. */}
      {canManage && canEdit ? (
        <Button variant="secondary" ref={openRef} onPress={open}>{t('label.edit.open')}</Button>
      ) : null}
      {canManage && canEdit && draft !== null ? (
        <LabelOverrideDialog
          draft={draft}
          onChange={onDraftChange}
          onSave={() => { void save(); }}
          onCancel={() => { void cancel(); }}
          checkOf={checkOf}
          describe={describe}
          overridden={overridden}
          recipeChanged={draft.automatic !== automaticLine}
        />
      ) : null}
      {dialog}
    </div>
  );
}
