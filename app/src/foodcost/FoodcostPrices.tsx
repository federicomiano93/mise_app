import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { Search } from 'lucide-react';
import type { SaleUnit } from '@mise/shared/foodcost-model';
import { fcMoney } from '@mise/shared/fc-number';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { KEEP_FOCUS } from '../shell/Page';
import { FormBar } from '../ui/FormBar';
import { CAKES_GROUP_ID, NO_CATEGORY_KEY, groupRows, grouped } from './categoriesModel';
import { useFoodcost } from './FoodcostContext';
import { FOODCOST_PATH } from './foodcostPath';
import { cameFromList, useLeave } from './foodcostNav';
import { PRICES_OPENER, SHEET_TITLE, priceOpener, useHandBack } from './handBack';
import {
  activeCats, filterByName, filterSearch, finishedPriceRows, parseFilter, sortPriceRows, toggleCat,
} from './pricesModel';
import type { PriceRow } from './pricesModel';
import { useCardCategories } from './useCardCategories';
import styles from './FoodcostPrices.module.css';

// Resolved when drawn: a `t()` here at module load would freeze the language the page booted in.
const UNIT_TEXT = {
  piece: 'fc.perPiece',
  kg: 'fc.perKg',
  pack: 'fc.perPack',
} as const satisfies Record<SaleUnit, MessageKey>;

const groupKey = (id: string | null): string => id ?? NO_CATEGORY_KEY;

type Props = { onOpenProduct: (id: string) => void };

// «Suggested prices» (28 Nov 2026): every finished product with ONLY the price to sell it at, grouped as the list is, so the ideal
// prices can be read together. Reads what the store already holds and writes nothing.
//
// ⚠️ THE FILTERS LIVE IN THE ADDRESS (`?cat=…&q=…`, written with replace), so Back from a product finds them and a reload keeps
// them. The typed text is also held here, so a keystroke never waits for the router.
export function FoodcostPrices({ onOpenProduct }: Props) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const { products, productsLoaded, recipesLoaded, ingredientsLoaded, tables } = useFoodcost();
  const categories = useCardCategories();
  const title = useRef<HTMLHeadingElement>(null);
  const ready = productsLoaded && recipesLoaded && ingredientsLoaded;

  const onLeaving = useCallback(() => { handBack.expect(PRICES_OPENER); }, [handBack]);
  const leave = useLeave(FOODCOST_PATH, onLeaving);

  // Opened from the list, the page does not move the focus (FROM_LIST): it goes to this title.
  // ⚠️ ONLY ON ARRIVAL (a push): coming back from a product is a POP, and the row that opened it is owed the focus (handBack).
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);
  // What the focus falls back to when the row it is owed is gone: «New product» is on the hidden list.
  useEffect(() => {
    handBack.register(SHEET_TITLE, title.current);
    return () => { handBack.register(SHEET_TITLE, null); };
  }, [handBack]);

  const filter = parseFilter(search);
  const [text, setText] = useState(filter.q);
  const write = (next: { q: string; cats: readonly string[] }) => {
    // ⚠️ KEEP_FOCUS: the page moves the focus to its heading at every new location unless the state says the app is arranging itself,
    // which would take the focus out of the search box at each key. The rest of the state (FROM_LIST) is carried on for Back.
    const carried = typeof state === 'object' && state !== null ? state : {};
    void navigate(pathname + filterSearch(next), { replace: true, state: { ...carried, ...KEEP_FOCUS } });
  };

  const all = useMemo(() => sortPriceRows(finishedPriceRows(products, tables), locale), [products, tables, locale]);
  const isGrouped = grouped(categories);
  // Every group that has a finished product, whatever the filters say: the chips do not come and go as the person types.
  const present = useMemo(
    () => (isGrouped ? groupRows(all, categories).map(group => ({ key: groupKey(group.id), id: group.id, name: group.name })) : []),
    [all, categories, isGrouped],
  );
  const presentKeys = present.map(group => group.key);
  const cats = activeCats(filter.cats, presentKeys);

  const shown = useMemo(() => filterByName(all, text), [all, text]);
  const catsKey = cats.join('\u0000');
  const groups = useMemo(() => {
    if (!isGrouped) return null;
    const wanted = catsKey === '' ? null : new Set(catsKey.split('\u0000'));
    return groupRows(shown, categories).filter(group => wanted === null || wanted.has(groupKey(group.id)));
  }, [shown, categories, isGrouped, catsKey]);
  const count = groups === null ? shown.length : groups.reduce((sum, group) => sum + group.items.length, 0);
  const labelOf = (id: string | null, name: string | null): string => (id === CAKES_GROUP_ID ? t('fc.cat.cakes') : name ?? t('fc.cat.none'));

  const rowOf = (row: PriceRow) => (
    <PriceItem key={row.product.id} row={row} onOpen={() => { onOpenProduct(row.product.id); }} />
  );

  return (
    <section className={styles.prices} aria-labelledby="fc-prices-title">
      <FormBar
        backLabel={t('ui.back')}
        onBack={leave}
        title={t('fc.prices.title')}
        titleId="fc-prices-title"
        titleRef={title}
      />
      <div className={styles.body}>
        {!ready ? (
          <p className={styles.loading} aria-busy="true">{t('session.loading')}</p>
        ) : (
          <>
            <div className={styles.search}>
              <Search aria-hidden="true" />
              <input
                type="search"
                autoComplete="off"
                className={styles.input}
                aria-label={t('fc.prices.search')}
                placeholder={t('fc.prices.search')}
                value={text}
                onChange={event => {
                  setText(event.target.value);
                  write({ q: event.target.value, cats });
                }}
              />
            </div>

            {present.length > 0 ? (
              <div role="group" aria-label={t('fc.prices.categories')} className={styles.chips}>
                <button
                  type="button"
                  className={styles.chip}
                  aria-pressed={cats.length === 0}
                  onClick={() => { write({ q: text, cats: [] }); }}
                >
                  {t('fc.prices.all')}
                </button>
                {present.map(group => (
                  <button
                    key={group.key}
                    type="button"
                    className={styles.chip}
                    aria-pressed={cats.includes(group.key)}
                    onClick={() => { write({ q: text, cats: toggleCat(cats, group.key, presentKeys) }); }}
                  >
                    {labelOf(group.id, group.name)}
                  </button>
                ))}
              </div>
            ) : null}

            <p role="status" aria-live="polite" className={styles.count}>{t('fc.prices.count', { n: count })}</p>

            {count === 0 ? (
              <p className={styles.none}>{t('fc.prices.none')}</p>
            ) : groups === null ? (
              <ul className={styles.rows}>{shown.map(rowOf)}</ul>
            ) : (
              <div className={styles.groups}>
                {groups.map(group => (
                  <div key={groupKey(group.id)} className={styles.group}>
                    <h3 className={styles.groupName}>{labelOf(group.id, group.name)}</h3>
                    <ul className={styles.rows}>{group.items.map(rowOf)}</ul>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function PriceItem({ row, onOpen }: { row: PriceRow; onOpen: () => void }) {
  const { t } = useT();
  const money = useMoney();
  const handBack = useHandBack();
  const { product } = row;
  // Back from this product's card hands the focus back to this button.
  const opener = useCallback((node: HTMLButtonElement | null) => {
    handBack.register(priceOpener(product.id), node);
  }, [handBack, product.id]);

  return (
    <li className={styles.item}>
      <button ref={opener} type="button" className={styles.row} onClick={onOpen}>
        <span className={styles.name}>
          {product.name === '' ? t('fc.untitledProduct') : product.name}
          {/* Only beside a price: «the right price is higher than this» says nothing about a row that shows none. */}
          {row.partial && row.price !== null ? (
            <>
              {' '}
              <span className={styles.tag}>{t('fc.prices.partial')}</span>
              <span className={styles.srOnly}>{t('fc.suggestedPricePartial')}</span>
            </>
          ) : null}
        </span>
        {row.price === null ? (
          <span className={styles.figure}>
            <span className={styles.dash}>—</span>
            <span className={styles.unit}>{t(row.missing === 'cost' ? 'fc.prices.noCost' : 'fc.prices.noTarget')}</span>
          </span>
        ) : (
          <span className={styles.figure}>
            <span className={styles.num}>{fcMoney(row.price, money)}</span>
            <span className={styles.unit}>{row.unit === null ? '' : t(UNIT_TEXT[row.unit])}</span>
          </span>
        )}
      </button>
    </li>
  );
}
