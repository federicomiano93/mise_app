import { useEffect, useId, useState } from 'react';
import { EXPENSE_CATEGORIES } from '@mise/shared/expenses-model';
import type { ExpenseCategory } from '@mise/shared/expenses-model';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { markBusy } from '../session/busy';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import styles from './CategoryDialog.module.css';

// Resolved when drawn: a `t()` here at module load would freeze the language the page booted in.
export const CATEGORY_TEXT = {
  ingredients: 'fc.exp.cat.ingredients',
  packaging: 'fc.exp.cat.packaging',
  resale: 'fc.exp.cat.resale',
  energy: 'fc.exp.cat.energy',
  maintenance: 'fc.exp.cat.maintenance',
  services: 'fc.exp.cat.services',
  other: 'fc.exp.cat.other',
} as const satisfies Record<ExpenseCategory, MessageKey>;

type Props = {
  supplier: string;
  // The category the supplier is filed under now: chosen at the start.
  current: ExpenseCategory;
  // Save with the category chosen (the same one included: nothing is written then, the page just closes it).
  onSave: (category: ExpenseCategory) => void;
  onCancel: () => void;
};

// «Category for {supplier}»: seven radio rows, Cancel and Save. The choice is for the WHOLE venue and for every invoice of this supplier,
// past and future (expense-settings/main, read when the page draws), so nothing is written until Save.
export function CategoryDialog({ supplier, current, onSave, onCancel }: Props) {
  const { t } = useT();
  const name = useId();
  const [chosen, setChosen] = useState<ExpenseCategory>(current);
  // An unsaved choice holds the app's own reload back while the dialog is open.
  useEffect(() => markBusy(), []);

  return (
    <Dialog
      isOpen
      role="dialog"
      title={t('fc.exp.category', { supplier })}
      onClose={onCancel}
      actions={
        <div className={styles.actions}>
          <Button onPress={onCancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={() => { onSave(chosen); }}>{t('ui.save')}</Button>
        </div>
      }
    >
      <div role="radiogroup" aria-label={t('fc.exp.category', { supplier })} className={styles.rows}>
        {EXPENSE_CATEGORIES.map(category => (
          <label key={category} className={styles.row} data-checked={category === chosen}>
            <input
              type="radio"
              name={name}
              value={category}
              checked={category === chosen}
              className={styles.radio}
              onChange={() => { setChosen(category); }}
            />
            <span className={styles.name}>{t(CATEGORY_TEXT[category])}</span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}
