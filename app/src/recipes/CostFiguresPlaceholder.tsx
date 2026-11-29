import { ChevronRight } from 'lucide-react';
import { fcMoney, fcNumber } from '@mise/shared/fc-number';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import styles from './CostFiguresPlaceholder.module.css';

// THE EMPTY FRAME OF THE «FOOD COST» CARD while its figures load (the lazy chunk, then the cards' first copy): the same structure as the one-card
// button of foodcost/RecipeCostFigures (three lines and the «Open» row), as a div, with every word hidden. The frame is visible, so the page
// shows an empty card of the height the real one will have and nothing below it jumps (drive-mise2-cost-sheet.mjs checks that).
//
// Only the FINISHED one-card case with all three lines is matched. «No card yet», the several-cards list, a semi card, a card without a cost per
// piece or a suggested price, and a shorter status word in the narrow split view may still move what is below by a line: accepted.
// Its metrics are copied in CostFiguresPlaceholder.module.css, which must stay in step with RecipeCostFigures.module.css.
export function CostFiguresPlaceholder() {
  const { t } = useT();
  const money = useMoney();
  // ⚠️ THE HIDDEN VALUES ARE AS WIDE AS REAL ONES (the venue's own layout, through the same shared formatters as the real card): the first line
  // «Food cost 5,71% On target» wraps to two lines in the narrow split view exactly when the real one does, so the heights match there too.
  const pct = `${fcNumber(88.88, money)}%`;
  const price = fcMoney(88.88, money);
  return (
    <div className={styles.card} aria-busy="true">
      <div className={styles.content} aria-hidden="true">
        <span className={styles.lines}>
          <span className={styles.line}>
            <span className={styles.label}>{t('fc.foodCost')}</span>
            <span className={styles.value}>{pct}</span>
            <span className={styles.light}>
              <span className={styles.dot} />
              {t('fc.onTarget')}
            </span>
          </span>
          <span className={styles.line}>
            <span className={styles.label}>{t('cat.fc.costPiece')}</span>
            <span className={styles.value}>{price}</span>
          </span>
          <span className={styles.line}>
            <span className={styles.label}>{t('fc.suggestedPrice')}</span>
            <span className={styles.value}>{price}</span>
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
