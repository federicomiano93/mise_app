import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { overrideRecordOf } from '@mise/shared/label-override';
import type { OverrideModel } from '@mise/shared/label-override';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { Button } from '../ui/Button';
import { useConfirm } from '../ui/useConfirm';
import { useRecipesStore } from './RecipesContext';
import styles from './PrintAnyway.module.css';

// «Print anyway» (step 1b, 30 Nov 2026): a person who runs the place may print a label that is not complete, on their own
// responsibility. The owner's words, which override two older rules (an ERROR never prints; an undeclared ingredient never prints)
// ONLY here: allergens switched off, no country, nothing with a weight, and every layout refusal stay blocked, with no button.
//
// ⚠️ ASKED EVERY TIME (no «don't ask again»), in the app's own dialog, never the browser's. ⚠️ THE OVERRIDE IS SCREEN STATE: it lasts
// until the person leaves the label screen or the recipe changes (the screen is mounted per recipe), and is never saved on the
// recipe. ⚠️ IT IS KEYED TO WHAT WAS OVERRIDDEN (the missing ingredients and the check errors, as one string): when the recipe changes and
// that string changes with it, the override is off again and the button asks again — a confirmation covers the label that was in front of
// the person, not whatever it turns into. ⚠️ THE RECORD IS WRITTEN AT THE MOMENT OF «Print», local-first: nothing waits for it, a failed write never stops the print.
// ⚠️ WHO: canManage, the venue's «runs the place» (an owner, a manager, a partial owner as the app treats them for recipes). The
// rules read the same word, so a person who is not one never gets as far as a write the database would refuse.
export function usePrintAnyway({ recipeId, recipeName, model, reasons, signature }: {
  readonly recipeId: unknown;
  readonly recipeName: unknown;
  readonly model: OverrideModel;
  // The blocked reasons as the screen shows them: what the record keeps as `missing`.
  readonly reasons: readonly string[];
  // EVERYTHING the person is saying «Print» to, as one string: the missing ingredients at any depth with the reason each is missing, and the
  // check errors. The confirmation holds for exactly this and is CONSUMED by any change of it.
  readonly signature: string;
}): { readonly may: boolean; readonly active: boolean; readonly ask: () => Promise<void>; readonly dialog: ReactNode } {
  const { t } = useT();
  const { canManage, user } = useSession();
  const store = useRecipesStore();
  const [confirm, dialog] = useConfirm();
  // What the person said «Print» to, or null: the override holds only while the reasons are still exactly these.
  const [overridden, setOverridden] = useState<string | null>(null);
  const missing = reasons.join('\u0000');
  // Only a person who runs the place: a role taken away while the screen is open ends the override at once.
  const active = canManage && overridden !== null && overridden === signature;
  // ⚠️ A CHANGE CONSUMES THE CONFIRMATION: going back to an earlier identical string asks again.
  useEffect(() => {
    if (overridden !== null && overridden !== signature) setOverridden(null);
  }, [overridden, signature]);

  const ask = useCallback(async () => {
    if (!canManage || active) return;
    const yes = await confirm({
      title: t('label.printAnyway.title'),
      message: t('label.printAnyway.body'),
      okLabel: t('label.printAnyway.ok'),
      cancelLabel: t('common.cancel'),
    });
    if (!yes) return;
    const record = overrideRecordOf(recipeId, recipeName, model, missing === '' ? [] : missing.split('\u0000'));
    if (record !== null && typeof user?.uid === 'string' && user.uid !== '') store.recordLabelOverride({ ...record, by: user.uid });
    setOverridden(signature);
  }, [canManage, active, confirm, t, recipeId, recipeName, model, missing, signature, user?.uid, store]);

  return { may: canManage, active, ask, dialog };
}

// The two things a refusal gets for a person who may override it.
export function PrintAnywayButton({ onPress }: { onPress: () => void }) {
  const { t } = useT();
  return (
    <div className={styles.bar}>
      <Button variant="primary" onPress={onPress}>{t('label.printAnyway')}</Button>
    </div>
  );
}

// ⚠️ ON SCREEN ONLY: it is not in the sheet, the picture, the printer's code or the copied text.
// It takes the focus when it appears (the button that opened the question is gone by then and the focus would fall to the page), but
// never from a control the person is already on.
export function IncompleteLine() {
  const { t } = useT();
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const take = () => {
      const on = document.activeElement;
      if (on === null || on === document.body) line.current?.focus();
    };
    take();
    // On a slow device the closing question can still hold the focus here, and drop it on the page a moment later.
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(take); });
    return () => { cancelAnimationFrame(frame); };
  }, []);
  return <p ref={line} tabIndex={-1} className={styles.incomplete}>{t('label.incomplete')}</p>;
}
