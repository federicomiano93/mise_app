import { ChevronRight } from 'lucide-react';
import { useT } from '../i18n/useT';
import styles from './CostFiguresPlaceholder.module.css';

// THE EMPTY FRAME OF THE «FOOD COST» CARD while its figures load (the lazy chunk, then the cards' first copy): the same structure as the one-card
// button of foodcost/RecipeCostFigures (three lines and the «Open» row), as a div, with every word hidden. The frame is visible, so the page
// shows an empty card of the height the real one will have and nothing below it jumps (drive-mise2-cost-sheet.mjs checks that).
//
// Only the ONE-CARD case is matched. «No card yet» and the several-cards list differ in height and may move what is below: accepted.
// Its metrics are copied in CostFiguresPlaceholder.module.css, which must stay in step with RecipeCostFigures.module.css.
export function CostFiguresPlaceholder() {
  const { t } = useT();
  return (
    <div className={styles.card} aria-busy="true">
      <div className={styles.content} aria-hidden="true">
        <span className={styles.lines}>
          <span className={styles.line}>
            <span className={styles.label}>{t('fc.foodCost')}</span>
            <span className={styles.value}>—</span>
            <span className={styles.light}>
              <span className={styles.dot} />
              {t('fc.onTarget')}
            </span>
          </span>
          <span className={styles.line}>
            <span className={styles.label}>{t('cat.fc.costPiece')}</span>
            <span className={styles.value}>—</span>
          </span>
          <span className={styles.line}>
            <span className={styles.label}>{t('fc.suggestedPrice')}</span>
            <span className={styles.value}>—</span>
          </span>
        </span>
        <span className={styles.open}>
          {t('cat.fc.openWord')}
          <ChevronRight aria-hidden="true" />
        </span>
      </div>
    </div>
  );
}
