import { fcMoney } from '@mise/shared/fc-number';
import { foodcostGuideFor } from '@mise/shared/foodcost-guide';
import { countryOf } from '@mise/shared/market';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { useMoney } from '../session/useMoney';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import styles from './FoodCostGuideDialog.module.css';

const LIGHTS = [
  { status: 'green', key: 'fc.guide.colours.green' },
  { status: 'amber', key: 'fc.guide.colours.amber' },
  { status: 'red', key: 'fc.guide.colours.red' },
] as const;

// «What is the food cost, and what should it be?», opened from the «?» beside every food cost target.
//
// ⚠️ TWO LANGUAGES ON ONE SCREEN, ON PURPOSE (as the VAT guide): the PRODUCT NAMES in the table name foods, so they follow the venue's
// COUNTRY (shared/foodcost-guide.ts); the sentences around them follow the interface language. The example's money is the venue's own.
// ⚠️ ORIENTATION, NOT A RULE: the table says so under itself.
export function FoodCostGuideDialog({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const { location } = useSession();
  const money = useMoney();
  const guide = foodcostGuideFor(countryOf(location));
  const { example } = guide;

  return (
    <Dialog isOpen onClose={onClose} title={t('fc.guide.title')} actions={<Button onPress={onClose}>{t('fc.preview.close')}</Button>}>
      {/* Reachable by Tab, or the keyboard cannot scroll it: nothing inside takes the focus. */}
      <div className={styles.body} role="region" tabIndex={0} aria-label={t('fc.guide.title')}>
        <section className={styles.section}>
          <h3 className={styles.heading}>{t('fc.guide.what.title')}</h3>
          <p>{t('fc.guide.what.text')}</p>
          <p className={styles.example}>
            {t('fc.guide.what.example', {
              cost: fcMoney(example.cost, money),
              gross: fcMoney(example.gross, money),
              vat: String(example.vat),
              net: fcMoney(example.net, money),
              pct: String(example.foodCostPct),
            })}
          </p>
        </section>

        <section className={styles.section}>
          <h3 className={styles.heading}>{t('fc.guide.howMuch.title')}</h3>
          <p>{t('fc.guide.howMuch.text')}</p>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t('fc.guide.col.product')}</th>
                <th scope="col" className={styles.num}>{t('fc.guide.col.good')}</th>
                <th scope="col" className={styles.num}>{t('fc.guide.col.over')}</th>
              </tr>
            </thead>
            <tbody>
              {guide.rows.map(row => (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  <td className={styles.num}>{`${row.goodFrom}–${row.goodTo}%`}</td>
                  <td className={styles.num}>{`${row.over}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={styles.small}>{t('fc.guide.howMuch.caveat')}</p>
        </section>

        <section className={styles.section}>
          <h3 className={styles.heading}>{t('fc.guide.colours.title')}</h3>
          <ul className={styles.colours}>
            {LIGHTS.map(light => (
              <li key={light.status} className={styles.colour}>
                <span className={styles.dot} data-status={light.status} aria-hidden="true" />
                <span>{t(light.key)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.section}>
          <h3 className={styles.heading}>{t('fc.guide.work.title')}</h3>
          <p>{t('fc.guide.work.text')}</p>
        </section>

        <section className={styles.section}>
          <h3 className={styles.heading}>{t('fc.guide.high.title')}</h3>
          <p>{t('fc.guide.high.text')}</p>
        </section>
      </div>
    </Dialog>
  );
}
