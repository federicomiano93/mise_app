import { useState } from 'react';
import { CircleHelp } from 'lucide-react';
import { useT } from '../i18n/useT';
import { Button } from '../ui/Button';
import { FoodCostGuideDialog } from './FoodCostGuideDialog';
import styles from './FoodCostGuideButton.module.css';

// The guide's «?» and the guide it opens, in one piece, so the four places that offer it (the settings, the card's editor, its read view
// and the cake's cost card) cannot differ. The dialog hands the focus back to this button when it closes (React Aria's Modal).
export function FoodCostGuideButton() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="bare" className={styles.button} aria-label={t('fc.guide.open')} onPress={() => { setOpen(true); }}>
        <CircleHelp aria-hidden="true" className={styles.icon} />
      </Button>
      {open ? <FoodCostGuideDialog onClose={() => { setOpen(false); }} /> : null}
    </>
  );
}
