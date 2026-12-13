import { useId, useRef } from 'react';
import { localNumber } from '@mise/shared/currency';
import type { Product } from '@mise/shared/foodcost-model';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { Button } from '../ui/Button';
import { FoodCostGuideButton } from './FoodCostGuideButton';
import { NumberBox } from './NumberBox';
import { useCategoryTarget } from './useCategoryTarget';
import styles from './TargetField.module.css';

type Props = {
  id: string;
  // What is typed in the box.
  text: string;
  invalid: boolean;
  maxLength?: number;
  inputRef: (node: HTMLInputElement | null) => void;
  onChange: (text: string) => void;
  // The card AS IT IS NOW, edits included: the category the person has just picked, not the saved one.
  product: Product;
};

// The food cost target of ONE card (the editor's, the cake's), with the guide's «?» and the note that tells whose number it is.
//
// ⚠️ AN EMPTY BOX IS NOT «NO TARGET» ANY MORE: it follows the category (effectiveTarget), so the category's number is the box's
// placeholder and a note says so. A number typed is the card's own and stays «for this product only»; «Back to …» empties the box.
// The note is the box's accessible description, so a screen reader hears where the number comes from.
export function TargetField({ id, text, invalid, maxLength, inputRef, onChange, product }: Props) {
  const { t } = useT();
  const money = useMoney();
  const noteId = useId();
  const box = useRef<HTMLInputElement | null>(null);
  const category = useCategoryTarget(product);
  const own = text.trim() !== '';
  const inherited = category.target === null ? null : localNumber(String(category.target), money, false);

  let note: string | null = null;
  if (own) note = t('fc.targetNote.own');
  else if (inherited !== null) note = t(category.fixed ? 'fc.targetNote.fromGroup' : 'fc.targetNote.fromCategory', { name: category.name });

  return (
    <div className={styles.field}>
      <div className={styles.labelRow}>
        <label htmlFor={id} className={styles.label}>{t('fc.foodCostTarget')}</label>
        <FoodCostGuideButton />
      </div>
      <NumberBox
        id={id}
        value={text}
        invalid={invalid}
        {...(inherited === null || own ? {} : { placeholder: inherited })}
        {...(maxLength === undefined ? {} : { maxLength })}
        {...(note === null ? {} : { describedBy: noteId })}
        inputRef={node => {
          box.current = node;
          inputRef(node);
        }}
        onChange={onChange}
      />
      {note === null ? null : <p id={noteId} className={styles.note}>{note}</p>}
      {own && inherited !== null ? (
        <Button
          variant="bare"
          className={styles.back}
          onPress={() => {
            onChange('');
            box.current?.focus();
          }}
        >
          {t('fc.targetNote.back', { name: category.name, target: inherited })}
        </Button>
      ) : null}
    </div>
  );
}
