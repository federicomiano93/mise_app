import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { EXTRA_PIECE_KG } from '@mise/shared/booking-needs';
import { Pencil, Star, X } from 'lucide-react';
import { MAX_REMOVABLE, MAX_REMOVABLE_NAME, MAX_WEIGHTS, cleanRemovable, cleanWeights, formatWeight, parseWeight } from '@mise/shared/price-list';
import type { PriceItem, PriceList } from '@mise/shared/price-list';
import { formatMoney } from '@mise/shared/price-model';
import { categoryKey } from '@mise/shared/recipe-shelf';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { SettingSwitch } from '../ui/SettingSwitch';
import { MAX_EXTRA_GRAMS, MAX_EXTRA_LENGTH, addExtra, parseExtraGrams } from './bookingSettings';
import { useHelp } from './SettingHelp';
import { categoryGroups } from './productCategories';
import { choiceOf, removableOf, tickChoice } from './settingsProducts';
import type { ProductChoice, ProductDoc, ProductRow } from './settingsProducts';
import styles from './SettingsProductsGroup.module.css';

// The products of Bookings' «Impostazioni» (bookings settings, 18 Nov 2026): the master switch is the screen's; here, the
// header row with its column titles, one card per Food cost product with a selling price, the products without one, and the
// «Da aggiungere» list.
//
// ⚠️ ONLY WHOEVER RUNS FOOD COST CHANGES THE PRODUCTS (the rules publish the list for cardAccess 'manage'): anybody else who
// manages bookings sees the published list read only, with the line that says who can change it.

export type ProductsData =
  | { readonly kind: 'editable'; readonly products: readonly ProductDoc[]; readonly recipes: ReadonlyMap<string, unknown>; readonly published: PriceList }
  | { readonly kind: 'readOnly'; readonly published: PriceList | null }
  | { readonly kind: 'unavailable' };

type Props = {
  readonly data: ProductsData;
  readonly rows: readonly ProductRow[];
  readonly unpriced: readonly string[];
  readonly choices: ReadonlyMap<string, ProductChoice>;
  readonly onChoices: (next: ReadonlyMap<string, ProductChoice>) => void;
  // «Chiedi per pezzo» is shown only while the master switch «Biglietti per pezzo» is on.
  readonly perPieceShown: boolean;
  readonly stale: boolean;
  readonly gone: number;
  readonly extras: readonly string[];
  readonly onExtras: (extras: string[]) => void;
  // The text typed in the extras box and not added yet, kept by the screen: it counts as an unsaved change, and Save adds it.
  readonly extraText: string;
  readonly onExtraText: (text: string) => void;
  readonly extraError: string | null;
  readonly onExtraError: (error: string | null) => void;
  readonly extraInputId: string;
  // The grams typed beside each extra, by its name; empty or missing is none. The boxes' ids are `${extraInputId}-grams-${index}`.
  readonly gramsText: ReadonlyMap<string, string>;
  readonly onGramsText: (grams: ReadonlyMap<string, string>) => void;
  // True after a Save that found a wrong figure: each wrong box says so until it is right.
  readonly gramsChecked: boolean;
};

export function ProductsGroup({ data, rows, unpriced, choices, onChoices, perPieceShown, stale, gone, extras, onExtras, extraText, onExtraText, extraError, onExtraError, extraInputId, gramsText, onGramsText, gramsChecked }: Props) {
  const { t } = useT();
  const productsName = t('bookings.settings.products');
  const head = useHelp(productsName, t('bookings.settings.productsHelp'));
  const perPieceName = t('bookings.settings.colPerPiece');
  const perPieceHelp = useHelp(perPieceName, t('bookings.settings.colPerPieceHelp'));
  const [dialog, setDialog] = useState<{ kind: 'weights' | 'removable'; row: ProductRow } | null>(null);

  const change = (id: string, patch: Partial<ProductChoice>) => {
    const next = new Map(choices);
    next.set(id, { ...choiceOf(choices, id), ...patch });
    onChoices(next);
  };

  return (
    <>
      <div className={styles.headWrap}>
        <div className={styles.head}>
          <span className={styles.headName}>
            <span className={styles.name}>{productsName}</span>
            {head.toggle}
          </span>
          {data.kind === 'editable' && rows.length > 0 ? (
            <span className={styles.columns}>
              <span className={styles.column}>{t('bookings.settings.colFavourite')}</span>
              {perPieceShown ? (
                <span className={`${styles.column} ${styles.columnWide}`}>
                  <span>{perPieceName}</span>
                  {perPieceHelp.toggle}
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
        {head.box}
        {perPieceShown ? perPieceHelp.box : null}
      </div>

      {data.kind === 'readOnly' ? <ReadOnlyProducts published={data.published} /> : null}
      {data.kind === 'unavailable' ? <p className={styles.note}>{t('bookings.settings.productsUnavailable')}</p> : null}
      {data.kind === 'editable' ? (
        <>
          {stale ? <p className={styles.warn}>{t('bookings.settings.pricesChanged')}</p> : null}
          {gone > 0 ? <p className={styles.warn}>{t('bookings.settings.gone', { n: gone })}</p> : null}
          {rows.length === 0 ? <p className={styles.note}>{t('bookings.settings.noProducts')}</p> : (
            <CardList
              items={rows}
              itemOf={row => row.item}
              render={row => (
                <ProductCard
                  row={row}
                  choice={choiceOf(choices, row.item.productId)}
                  perPieceShown={perPieceShown}
                  onChange={patch => { change(row.item.productId, patch); }}
                  onTick={ticked => {
                    const next = new Map(choices);
                    next.set(row.item.productId, tickChoice(choiceOf(choices, row.item.productId), row, ticked));
                    onChoices(next);
                  }}
                  onWeights={() => { setDialog({ kind: 'weights', row }); }}
                  onRemovable={() => { setDialog({ kind: 'removable', row }); }}
                />
              )}
            />
          )}
          {unpriced.map(name => <p key={name} className={styles.note}>{t('bookings.settings.unpriced', { name })}</p>)}
        </>
      ) : null}

      <ExtrasEditor extras={extras} onExtras={onExtras} text={extraText} onText={onExtraText} error={extraError} onError={onExtraError} inputId={extraInputId}
        gramsText={gramsText} onGramsText={onGramsText} gramsChecked={gramsChecked} />

      {dialog?.kind === 'weights' ? (
        <WeightsDialog
          name={dialog.row.item.name}
          weights={choiceOf(choices, dialog.row.item.productId).weights}
          onDone={weights => { change(dialog.row.item.productId, { weights }); setDialog(null); }}
          onCancel={() => { setDialog(null); }}
        />
      ) : null}
      {dialog?.kind === 'removable' ? (
        <RemovableDialog
          name={dialog.row.item.name}
          prefill={dialog.row.prefill}
          chosen={removableOf(choiceOf(choices, dialog.row.item.productId), dialog.row)}
          onDone={removable => { change(dialog.row.item.productId, { removable }); setDialog(null); }}
          onCancel={() => { setDialog(null); }}
        />
      ) : null}
    </>
  );
}

// The product cards under the recipe book's categories; one flat list while no product has one.
function CardList<T>({ items, itemOf, render }: {
  items: readonly T[]; itemOf: (entry: T) => PriceItem; render: (entry: T) => ReactNode;
}) {
  const { t, locale } = useT();
  const ids = useId();
  const groups = categoryGroups(items, entry => itemOf(entry).category, locale);
  const cards = (list: readonly T[]) => list.map(entry => <li key={itemOf(entry).productId}>{render(entry)}</li>);
  if (!groups.some(group => group.category !== null)) {
    return <ul className={styles.cards} aria-label={t('bookings.settings.products')}>{cards(items)}</ul>;
  }
  return groups.map((group, index) => (
    <div key={categoryKey(group.category)} className={styles.category}>
      <h4 id={`${ids}-${String(index)}`} className={styles.categoryTitle}>{group.category ?? t('bookings.category.other')}</h4>
      <ul className={styles.cards} aria-labelledby={`${ids}-${String(index)}`}>{cards(group.items)}</ul>
    </div>
  ));
}

// «16,00 € al kg», «1,50 € al pezzo», «3,50 € a confezione»: the counter's own words for a price.
function usePriceWords(): (item: PriceItem) => string {
  const { t } = useT();
  const money = useMoney();
  return item => {
    const price = formatMoney(item.price, money);
    if (item.per === 'kg') return t('bookings.price.perKg', { price });
    if (item.per === 'piece') return t('bookings.price.perPiece', { price });
    return t('bookings.price.perPack', { price });
  };
}

function ProductCard({ row, choice, perPieceShown, onChange, onTick, onWeights, onRemovable }: {
  row: ProductRow;
  choice: ProductChoice;
  perPieceShown: boolean;
  onChange: (patch: Partial<ProductChoice>) => void;
  onTick: (ticked: boolean) => void;
  onWeights: () => void;
  onRemovable: () => void;
}) {
  const { t, locale } = useT();
  const priceWords = usePriceWords();
  const ids = useId();
  const { item } = row;
  // Only what was chosen is said: a product never opened in the dialog says so, and the dialog offers the recipe's ingredients.
  const removable = choice.removable;
  const weightsText = choice.weights.map(kg => formatWeight(kg, locale)).join(' · ');
  return (
    <div className={styles.card} data-checked={choice.ticked ? 'true' : undefined}>
      <label className={styles.tick}>
        <input
          type="checkbox"
          className={styles.check}
          checked={choice.ticked}
          aria-describedby={`${ids}-price`}
          onChange={event => { onTick(event.currentTarget.checked); }}
        />
        <span className={styles.productName}>{item.name}</span>
      </label>
      <div className={styles.side}>
        <button
          type="button"
          className={styles.star}
          aria-pressed={choice.favourite}
          aria-label={t('bookings.settings.favourite', { name: item.name })}
          disabled={!choice.ticked}
          onClick={() => { onChange({ favourite: !choice.favourite }); }}
        >
          <Star aria-hidden="true" fill={choice.favourite ? 'currentColor' : 'none'} />
        </button>
        {perPieceShown ? (
          <span className={styles.perPiece}>
            <span id={`${ids}-perPiece`} className="visually-hidden">{t('bookings.settings.perPiece', { name: item.name })}</span>
            <SettingSwitch
              selected={choice.perPiece}
              isDisabled={!choice.ticked}
              labelledBy={`${ids}-perPiece`}
              onChange={value => { onChange({ perPiece: value }); }}
            />
          </span>
        ) : null}
      </div>
      <div className={styles.details}>
        <span id={`${ids}-price`} className={styles.price}>{priceWords(item)}</span>
        {/* The two lines that open a dialog: only for a product the counter books. Weights only for one sold by the kilo. */}
        {choice.ticked && item.per === 'kg' ? (
          <Button variant="bare" className={styles.editLine} onPress={onWeights}>
            <Pencil aria-hidden="true" />
            <span>{weightsText === '' ? t('bookings.settings.weightsNone') : t('bookings.settings.weightsLine', { list: weightsText })}</span>
          </Button>
        ) : null}
        {choice.ticked ? (
          <Button variant="bare" className={styles.editLine} onPress={onRemovable}>
            <Pencil aria-hidden="true" />
            <span>
              {removable === null
                ? t('bookings.settings.removableUnchosen')
                : removable.length === 0
                  ? t('bookings.settings.removableNone')
                  : t('bookings.settings.removableLine', { list: removable.join(', ') })}
            </span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// The published list, read only (the person manages bookings but not Food cost).
function ReadOnlyProducts({ published }: { published: PriceList | null }) {
  const { t, locale } = useT();
  const priceWords = usePriceWords();
  return (
    <>
      <p className={styles.note}>{t('bookings.settings.productsReadOnly')}</p>
      {published !== null && published.items.length > 0 ? (
        <CardList
          items={published.items}
          itemOf={item => item}
          render={item => (
            <div className={styles.card} data-checked="true">
              <span className={styles.tick}>
                <span className={styles.productName}>{item.name}</span>
              </span>
              <div className={styles.side}>
                {item.favourite ? (
                  <span className={styles.starStatic} role="img" aria-label={t('bookings.settings.favourite', { name: item.name })}>
                    <Star aria-hidden="true" fill="currentColor" />
                  </span>
                ) : null}
              </div>
              <div className={styles.details}>
                <span className={styles.price}>{priceWords(item)}</span>
                {item.weights.length > 0
                  ? <span className={styles.price}>{t('bookings.settings.weightsLine', { list: item.weights.map(kg => formatWeight(kg, locale)).join(' · ') })}</span>
                  : null}
              </div>
            </div>
          )}
        />
      ) : null}
    </>
  );
}

// A chip with its ×. ⚠️ The caller moves the focus before the chip goes (to the add field), or it would fall to the page.
function Chip({ text, removeLabel, onRemove }: { text: string; removeLabel: string; onRemove: () => void }) {
  return (
    <li className={styles.chip}>
      <span>{text}</span>
      <Button variant="bare" className={styles.chipRemove} aria-label={removeLabel} onPress={onRemove}>
        <X aria-hidden="true" />
      </Button>
    </li>
  );
}

// «Pesi di <prodotto>»: the weights as chips, an input to add one, Annulla / Fatto. A working copy of its own: Annulla drops it.
function WeightsDialog({ name, weights, onDone, onCancel }: {
  name: string; weights: readonly number[]; onDone: (weights: number[]) => void; onCancel: () => void;
}) {
  const { t, locale } = useT();
  const ids = useId();
  const [list, setList] = useState<number[]>(() => cleanWeights(weights));
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The list with the typed weight in it, or null (with the box's error shown and the focus put back in it).
  const attempt = (): number[] | null => {
    const kg = parseWeight(text);
    const problem = kg === null ? 'bookings.settings.weightBad'
      : !list.includes(kg) && list.length >= MAX_WEIGHTS ? 'bookings.settings.weightsFull' : null;
    if (kg === null || problem !== null) {
      setError(t(problem ?? 'bookings.settings.weightBad'));
      document.getElementById(`${ids}-weight`)?.focus();
      return null;
    }
    return cleanWeights([...list, kg]);
  };
  const add = () => {
    const next = attempt();
    if (next === null) return;
    setList(next);
    setText('');
    setError(null);
  };
  // «Done» with a weight still in the box adds it first (never lost), unless it is not valid: then the dialog stays open.
  const done = () => {
    if (text.trim() === '') { onDone(list); return; }
    const next = attempt();
    if (next !== null) onDone(next);
  };
  return (
    <Dialog
      isOpen
      onClose={onCancel}
      title={t('bookings.settings.weightsTitle', { name })}
      actions={(
        <>
          <Button variant="secondary" onPress={onCancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={done}>{t('bookings.settings.done')}</Button>
        </>
      )}
    >
      {list.length === 0 ? <p className={styles.note}>{t('bookings.settings.weightsEmpty')}</p> : (
        <ul className={styles.chips}>
          {list.map(kg => {
            const text = formatWeight(kg, locale);
            return <Chip key={kg} text={text} removeLabel={t('bookings.settings.removeChip', { name: text })} onRemove={() => { document.getElementById(`${ids}-weight`)?.focus(); setList(list.filter(x => x !== kg)); }} />;
          })}
        </ul>
      )}
      <AddField
        id={`${ids}-weight`}
        label={t('bookings.settings.weight')}
        value={text}
        placeholder={t('bookings.settings.weightPlaceholder')}
        maxLength={12}
        error={error}
        onChange={value => { setText(value); setError(null); }}
        onAdd={add}
      />
    </Dialog>
  );
}

// «Cosa si può togliere da <prodotto>»: the recipe's ingredients (and any added by hand) ticked or not, and one more to add.
function RemovableDialog({ name, prefill, chosen, onDone, onCancel }: {
  name: string; prefill: readonly string[]; chosen: readonly string[]; onDone: (removable: string[]) => void; onCancel: () => void;
}) {
  const { t } = useT();
  const ids = useId();
  const [candidates, setCandidates] = useState<string[]>(() => cleanRemovable([...prefill, ...chosen]));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(cleanRemovable(chosen)));
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The candidates and ticks with the typed ingredient in them, or null when the list is full (error shown, focus in the box).
  const attempt = (): { candidates: string[]; ticked: ReadonlySet<string> } | null => {
    const [word] = cleanRemovable([text]);
    if (word === undefined) return { candidates, ticked };
    const known = candidates.find(c => c.toLocaleLowerCase() === word.toLocaleLowerCase());
    if (known === undefined && candidates.length >= MAX_REMOVABLE) {
      setError(t('bookings.settings.removableFull'));
      document.getElementById(`${ids}-ingredient`)?.focus();
      return null;
    }
    return { candidates: known === undefined ? [...candidates, word] : candidates, ticked: new Set([...ticked, known ?? word]) };
  };
  const add = () => {
    if (cleanRemovable([text]).length === 0) return;
    const next = attempt();
    if (next === null) return;
    setCandidates(next.candidates);
    setTicked(next.ticked);
    setText('');
    setError(null);
  };
  // «Done» with an ingredient still in the box adds it (ticked) first; if it cannot be added the dialog stays open.
  const done = () => {
    const next = attempt();
    if (next !== null) onDone(next.candidates.filter(c => next.ticked.has(c)));
  };
  const toggle = (word: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(word); else next.delete(word);
    setTicked(next);
  };
  return (
    <Dialog
      isOpen
      onClose={onCancel}
      title={t('bookings.settings.removableTitle', { name })}
      message={prefill.length > 0 ? t('bookings.settings.removableHint') : t('bookings.settings.removableNoRecipe')}
      actions={(
        <>
          <Button variant="secondary" onPress={onCancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={done}>{t('bookings.settings.done')}</Button>
        </>
      )}
    >
      {candidates.length > 0 ? (
        <ul className={styles.ticks}>
          {candidates.map(word => (
            <li key={word}>
              <label className={styles.tickRow}>
                <input type="checkbox" className={styles.check} checked={ticked.has(word)} onChange={event => { toggle(word, event.currentTarget.checked); }} />
                <span>{word}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      <AddField
        id={`${ids}-ingredient`}
        label={t('bookings.settings.removableAdd')}
        value={text}
        maxLength={MAX_REMOVABLE_NAME}
        error={error}
        onChange={value => { setText(value); setError(null); }}
        onAdd={add}
      />
    </Dialog>
  );
}

// «Da aggiungere»: one row an extra, with the grams that go on a piece of EXTRA_PIECE_KG, and a field to add one.
function ExtrasEditor({ extras, onExtras, text, onText, error, onError, inputId, gramsText, onGramsText, gramsChecked }: {
  extras: readonly string[]; onExtras: (extras: string[]) => void;
  text: string; onText: (text: string) => void; error: string | null; onError: (error: string | null) => void; inputId: string;
  gramsText: ReadonlyMap<string, string>; onGramsText: (grams: ReadonlyMap<string, string>) => void; gramsChecked: boolean;
}) {
  const { t } = useT();
  const ids = useId();
  const name = t('bookings.settings.extras');
  const help = useHelp(name, t('bookings.settings.extrasHelp'));
  const add = () => {
    const result = addExtra(extras, text);
    if (result.full) { onError(t('bookings.settings.extrasFull')); return; }
    if (!result.added) return;
    onExtras(result.extras);
    onText('');
    onError(null);
  };
  // ⚠️ The focus goes to the add field before the row goes, or it would fall to the page.
  const remove = (word: string) => {
    document.getElementById(inputId)?.focus();
    const grams = new Map(gramsText);
    grams.delete(word);
    onGramsText(grams);
    onExtras(extras.filter(e => e !== word));
  };
  return (
    <div className={styles.extras}>
      <span className={styles.headName}>
        <span id={`${ids}-title`} className={styles.name}>{name}</span>
        {help.toggle}
      </span>
      {help.box}
      {extras.length > 0 ? (
        <div>
          <div className={styles.extraRow}>
            <span className={styles.extraPiece}>
              {t('bookings.settings.extrasPiece', { kg: EXTRA_PIECE_KG })}
            </span>
          </div>
          <ul className={styles.extraList} aria-labelledby={`${ids}-title`}>
            {extras.map((word, index) => {
              const id = `${inputId}-grams-${String(index)}`;
              const typed = gramsText.get(word) ?? '';
              const wrong = gramsChecked && parseExtraGrams(typed) === 'invalid';
              return (
                <li key={word} className={styles.extraRow}>
                  <span className={styles.extraName}>{word}</span>
                  <input
                    id={id}
                    className={`${styles.input} ${styles.grams}`}
                    value={typed}
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={5}
                    placeholder="–"
                    aria-label={t('bookings.settings.extraGrams', { name: word })}
                    aria-invalid={wrong ? true : undefined}
                    aria-describedby={wrong ? `${id}-error` : undefined}
                    onChange={event => { onGramsText(new Map(gramsText).set(word, event.currentTarget.value.replace(/[^0-9]/g, ''))); }}
                  />
                  <span className={styles.unit} aria-hidden="true">g</span>
                  <Button variant="bare" className={styles.chipRemove} aria-label={t('bookings.settings.removeChip', { name: word })} onPress={() => { remove(word); }}>
                    <X aria-hidden="true" />
                  </Button>
                  {wrong ? <p id={`${id}-error`} className={`${styles.error} ${styles.extraError}`}>{t('bookings.settings.extraGramsBad', { max: String(MAX_EXTRA_GRAMS) })}</p> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <AddField
        id={inputId}
        label={t('bookings.settings.extraNew')}
        value={text}
        maxLength={MAX_EXTRA_LENGTH}
        error={error}
        onChange={value => { onText(value); onError(null); }}
        onAdd={add}
      />
    </div>
  );
}

// A box and «Aggiungi»; Enter adds too (and never submits anything).
function AddField({ id, label, value, placeholder, maxLength, error, onChange, onAdd }: {
  id: string; label: string; value: string; placeholder?: string; maxLength: number; error: string | null;
  onChange: (value: string) => void; onAdd: () => void;
}) {
  const { t } = useT();
  return (
    <div className={styles.addField}>
      <label className={styles.addLabel} htmlFor={id}>{label}</label>
      <div className={styles.addRow}>
        <input
          id={id}
          className={styles.input}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete="off"
          aria-invalid={error !== null ? true : undefined}
          aria-describedby={error !== null ? `${id}-error` : undefined}
          onChange={event => { onChange(event.currentTarget.value); }}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); onAdd(); } }}
        />
        <Button variant="secondary" className={styles.addButton} onPress={onAdd}>{t('bookings.settings.add')}</Button>
      </div>
      {error !== null ? <p id={`${id}-error`} className={styles.error}>{error}</p> : null}
    </div>
  );
}

