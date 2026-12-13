import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router';
import { Search } from 'lucide-react';
import { BLOCKER_TEXT } from '@mise/shared/foodcost-model';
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
  LIGHTS, activeCats, filterByName, filterLight, filterSearch, finishedPriceRows, lightCounts, parseFilter, sortOverviewRows,
  targetText, toggleCat,
} from './pricesModel';
import type { Light, PriceRow, PricesFilter, SortMode } from './pricesModel';
import { percentText, statusWord } from './productRowModel';
import { useCardCategories } from './useCardCategories';
import styles from './FoodcostPrices.module.css';

// Resolved when drawn: a `t()` here at module load would freeze the language the page booted in.
const UNIT_TEXT = {
  piece: 'fc.perPiece',
  kg: 'fc.perKg',
  pack: 'fc.perPack',
} as const satisfies Record<SaleUnit, MessageKey>;

const LIGHT_TEXT = {
  red: 'fc.prices.statusRed',
  amber: 'fc.prices.statusAmber',
  green: 'fc.prices.statusGreen',
  todo: 'fc.prices.statusTodo',
} as const satisfies Record<Light, MessageKey>;

const SORT_TEXT = {
  worst: 'fc.prices.sortWorst',
  name: 'fc.prices.sortName',
} as const satisfies Record<SortMode, MessageKey>;

const SORTS: readonly SortMode[] = ['worst', 'name'];

const groupKey = (id: string | null): string => id ?? NO_CATEGORY_KEY;

type Props = { onOpenProduct: (id: string) => void };

// «Overview» (13 Dec 2026; it was «Suggested prices», 28 Nov 2026): every finished product with its food cost against its target, its
// selling price, the suggested price and the margin, grouped as the list is, to be filtered by search, category and status. Reads what the
// store already holds and writes nothing.
//
// ⚠️ THE FILTERS LIVE IN THE ADDRESS (`?cat=…&q=…&light=…&sort=…`, written with replace), so Back from a product finds them and a reload
// keeps them. The typed text is also held here, so a keystroke never waits for the router.
export function FoodcostPrices({ onOpenProduct }: Props) {
  const { t, locale } = useT();
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const { products, productsLoaded, recipesLoaded, ingredientsLoaded, tables } = useFoodcost();
  const categories = useCardCategories();
  const title = useRef<HTMLHeadingElement>(null);
  const catChips = useRef<HTMLDivElement>(null);
  const statusChips = useRef<HTMLDivElement>(null);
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

  // Under 700px each group of chips is one line that scrolls sideways: a chip that is on when the page opens (a filter in the address, Back
  // from a product) is brought into view. Only on arrival: the person sees the chip they press.
  useEffect(() => {
    if (!ready) return;
    for (const box of [catChips.current, statusChips.current]) {
      const chip = box?.querySelector<HTMLElement>('[aria-pressed="true"]:not(:first-child)');
      if (box && chip) box.scrollLeft = Math.max(0, chip.offsetLeft - (box.clientWidth - chip.offsetWidth) / 2);
    }
  }, [ready]);

  const filter = parseFilter(search);
  const [text, setText] = useState(filter.q);
  const write = (next: PricesFilter) => {
    // ⚠️ KEEP_FOCUS: the page moves the focus to its heading at every new location unless the state says the app is arranging itself,
    // which would take the focus out of the search box at each key. The rest of the state (FROM_LIST) is carried on for Back.
    const carried = typeof state === 'object' && state !== null ? state : {};
    void navigate(pathname + filterSearch(next), { replace: true, state: { ...carried, ...KEEP_FOCUS } });
  };

  // The order is made once, over every product; the filters below keep it.
  const all = useMemo(() => sortOverviewRows(finishedPriceRows(products, tables), filter.sort, locale), [products, tables, locale, filter.sort]);
  const isGrouped = grouped(categories);
  // Every group that has a finished product, whatever the filters say: the chips do not come and go as the person types.
  const present = useMemo(
    () => (isGrouped ? groupRows(all, categories).map(group => ({ key: groupKey(group.id), id: group.id, name: group.name })) : []),
    [all, categories, isGrouped],
  );
  const presentKeys = present.map(group => group.key);
  const cats = activeCats(filter.cats, presentKeys);
  const { light, sort } = filter;
  const next = (change: Partial<PricesFilter>): PricesFilter => ({ q: text, cats, light, sort, ...change });

  const shown = useMemo(() => filterByName(all, text), [all, text]);
  const catsKey = cats.join('\u0000');
  // What the search and the category chips leave: the status counts are taken from here, so they never follow the status itself.
  const scoped = useMemo(() => {
    if (!isGrouped) return [{ key: '', id: null as string | null, name: null as string | null, items: shown }];
    const wanted = catsKey === '' ? null : new Set(catsKey.split('\u0000'));
    return groupRows(shown, categories)
      .filter(group => wanted === null || wanted.has(groupKey(group.id)))
      .map(group => ({ key: groupKey(group.id), id: group.id, name: group.name, items: group.items }));
  }, [shown, categories, isGrouped, catsKey]);
  const counts = useMemo(() => lightCounts(scoped.flatMap(group => group.items)), [scoped]);
  const total = LIGHTS.reduce((sum, key) => sum + counts[key], 0);
  const groups = useMemo(
    () => scoped.map(group => ({ ...group, items: filterLight(group.items, light) })).filter(group => group.items.length > 0),
    [scoped, light],
  );
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  const labelOf = (id: string | null, name: string | null): string => (id === CAKES_GROUP_ID ? t('fc.cat.cakes') : name ?? t('fc.cat.none'));

  const rowOf = (row: PriceRow) => (
    <PriceItem key={row.product.id} row={row} onOpen={() => { onOpenProduct(row.product.id); }} />
  );
  const table = (key: string, name: string | null, items: readonly PriceRow[]) => (
    <div key={key} className={styles.group}>
      {name === null ? null : <h3 className={styles.groupName}>{name}</h3>}
      <div className={styles.card}>
        <div className={styles.head} aria-hidden="true">
          <span>{t('fc.prices.colName')}</span>
          <span className={styles.headNum}>{t('fc.prices.colFoodCost')}</span>
          <span className={styles.headNum}>{t('fc.prices.colPrice')}</span>
          <span className={styles.headNum}>{t('fc.prices.colSuggested')}</span>
          <span className={styles.headNum}>{t('fc.prices.colMargin')}</span>
        </div>
        <ul className={styles.rows}>{items.map(rowOf)}</ul>
      </div>
    </div>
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
                  write(next({ q: event.target.value }));
                }}
              />
            </div>

            {present.length > 0 ? (
              <div ref={catChips} role="group" aria-label={t('fc.prices.categories')} className={styles.chips}>
                <button
                  type="button"
                  className={styles.chip}
                  aria-pressed={cats.length === 0}
                  onClick={() => { write(next({ cats: [] })); }}
                >
                  {t('fc.prices.all')}
                </button>
                {present.map(group => (
                  <button
                    key={group.key}
                    type="button"
                    className={styles.chip}
                    aria-pressed={cats.includes(group.key)}
                    onClick={() => { write(next({ cats: toggleCat(cats, group.key, presentKeys) })); }}
                  >
                    {labelOf(group.id, group.name)}
                  </button>
                ))}
              </div>
            ) : null}

            <div ref={statusChips} role="group" aria-label={t('fc.prices.status')} className={styles.chips}>
              <button type="button" className={styles.chip} aria-pressed={light === null} onClick={() => { write(next({ light: null })); }}>
                {t('fc.prices.statusAll')} <span className={styles.chipCount}>{total}</span>
              </button>
              {LIGHTS.map(key => (
                <button
                  key={key}
                  type="button"
                  className={styles.chip}
                  aria-pressed={light === key}
                  onClick={() => { write(next({ light: light === key ? null : key })); }}
                >
                  {key === 'todo' ? null : <span className={styles.dot} data-status={key} aria-hidden="true" />}
                  {t(LIGHT_TEXT[key])} <span className={styles.chipCount}>{counts[key]}</span>
                </button>
              ))}
            </div>

            <div className={styles.sortLine}>
              <p role="status" aria-live="polite" className={styles.count}>{t('fc.prices.count', { n: count })}</p>
              <div role="group" aria-label={t('fc.prices.sort')} className={styles.sort}>
                <span className={styles.sortLabel} aria-hidden="true">{t('fc.prices.sort')}:</span>
                {SORTS.map(mode => (
                  <button
                    key={mode}
                    type="button"
                    className={styles.chip}
                    aria-pressed={sort === mode}
                    onClick={() => { write(next({ sort: mode })); }}
                  >
                    {t(SORT_TEXT[mode])}
                  </button>
                ))}
              </div>
            </div>

            {count === 0 ? (
              <p className={styles.none}>{t('fc.prices.none')}</p>
            ) : (
              <div className={styles.groups}>
                {groups.map(group => table(group.key, isGrouped ? labelOf(group.id, group.name) : null, group.items))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

// One product: a single button (the whole row opens it). Under 700px the name and the food cost share the first line and the three
// figures sit under them, each with its label; from 700px the same spans are the cells of a grid under the header, their labels kept for
// a screen reader only. ⚠️ THE LIGHT IS A DOT AND A WORD, NEVER COLOUR ALONE: the dot is hidden and the word is read.
function PriceItem({ row, onOpen }: { row: PriceRow; onOpen: () => void }) {
  const { t } = useT();
  const money = useMoney();
  const handBack = useHandBack();
  const { product, result } = row;
  // Back from this product's card hands the focus back to this button.
  const opener = useCallback((node: HTMLButtonElement | null) => {
    handBack.register(priceOpener(product.id), node);
  }, [handBack, product.id]);

  const costed = result.foodCostPct !== null;
  const firstBlocker = result.blockers[0];
  const missing = firstBlocker === undefined ? t('fc.notCostedYet') : t(BLOCKER_TEXT[firstBlocker]);
  const label = (key: MessageKey) => <span className={styles.label}>{t(key)}</span>;

  return (
    <li className={styles.item}>
      <button ref={opener} type="button" className={styles.row} onClick={onOpen}>
        <span className={styles.name}>
          {product.name === '' ? t('fc.untitledProduct') : product.name}
          {/* «The right price is higher than this» only beside a price; a costed row with none still says it is incomplete, in words that fit. A
              card that cannot be costed says what is missing instead. */}
          {row.partial && (row.price !== null || costed) ? (
            <>
              {' '}
              <span className={styles.tag}>{t('fc.prices.partial')}</span>
              <span className={styles.srOnly}>{t(row.price !== null ? 'fc.suggestedPricePartial' : 'fc.prices.partialNoPrice')}</span>
            </>
          ) : null}
          {/* The % beside it is measured against a blended target: say why. */}
          {row.resale ? (
            <>
              {' '}
              <span className={`${styles.tag} ${styles.tagNeutral}`}>{t('fc.prices.withResale')}</span>
            </>
          ) : null}
          {costed ? null : <>{' '}<span className={styles.todo}>{missing}</span></>}
        </span>
        {' '}
        <span className={styles.pct}>
          <span className={styles.srOnly}>{t('fc.prices.colFoodCost')}</span>{' '}
          {costed ? (
            <>
              <span className={styles.dot} data-status={result.status ?? 'none'} aria-hidden="true" />
              <span className={styles.pctText}>{percentText(result.foodCostPct ?? 0, money)} / {targetText(row.target, money)}</span>{' '}
              <span className={styles.srOnly}>{statusWord(t, result.status)}</span>
            </>
          ) : (
            <>
              <span className={styles.dot} data-status="none" aria-hidden="true" />
              <span className={styles.dash}>—</span>
            </>
          )}
        </span>
        {' '}
        <span className={styles.figs}>
          <span className={styles.cell}>
            {label('fc.prices.colPrice')}{' '}
            <span className={product.sellingPrice === null ? styles.dash : styles.num}>{product.sellingPrice === null ? '—' : fcMoney(product.sellingPrice, money)}</span>
          </span>
          {' '}
          <span className={styles.cell}>
            {label('fc.prices.colSuggested')}{' '}
            {row.price === null ? (
              <>
                <span className={styles.dash}>—</span>{' '}
                <span className={styles.unit}>{t(row.missing === 'cost' ? 'fc.prices.noCost' : 'fc.prices.noTarget')}</span>
              </>
            ) : (
              <>
                <span className={styles.num}>{fcMoney(row.price, money)}</span>{' '}
                <span className={styles.unit}>{row.unit === null ? '' : t(UNIT_TEXT[row.unit])}</span>
              </>
            )}
          </span>
          {' '}
          <span className={styles.cell}>
            {label('fc.prices.colMargin')}{' '}
            <span className={result.margin === null ? styles.dash : styles.num}>{result.margin === null ? '—' : fcMoney(result.margin, money)}</span>
          </span>
        </span>
      </button>
    </li>
  );
}
