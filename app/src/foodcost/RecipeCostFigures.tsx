import { useEffect, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { ChevronRight } from 'lucide-react';
import { fcMoney } from '@mise/shared/fc-number';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { Button } from '../ui/Button';
import { FoodcostProvider, useFoodcost } from './FoodcostContext';
import { cardFigures, rankedCards } from './cardFigures';
import type { CardFigures, RankedCard } from './cardFigures';
import { useCopyWait } from './copyWait';
import { percentText, statusWord } from './productRowModel';
import { useHeldCostStore } from './heldCostStore';
import type { CostStoreSlot } from './heldCostStore';
import styles from './RecipeCostFigures.module.css';

// THE FIGURES ON THE RECIPE'S «FOOD COST» CARD (step B1, 29 Nov 2026, his decision D2), drawn from the phone's own copy of the cards at once —
// the store starts from it (foodcostStore.ts) and the server's answer only replaces it. Nothing here writes: the only things that wait for
// the server's word are «Create card» and, further on, the form.
//
//  - one card      «Food cost» with its light and word, the cost per piece / kg / pack, the price that would hit the target
//  - a semi card   its cost per kilo
//  - several       one row each (name · % · light), the recipe's own card first, then by food cost, three at most and «+ N more»
//  - none          «No card yet» and «Create card»
// The whole card is ONE button (it opens the sheet); with no card the button is «Create card».
const MAX_ROWS = 3;

const COST_WORD = {
  piece: 'cat.fc.costPiece',
  kg: 'cat.fc.costKg',
  pack: 'cat.fc.costPack',
} as const satisfies Record<'piece' | 'kg' | 'pack', MessageKey>;

export interface CostFiguresProps {
  recipeId: string;
  slot: CostStoreSlot;
  // The whole card was pressed: open the sheet.
  onOpen: () => void;
  // «Create card» (no card uses the recipe): open the sheet on a new card.
  onCreate: () => void;
  // The card's button, so the Ricettario can give it the focus back when the sheet closes.
  openRef: Ref<HTMLButtonElement>;
  // Drawn until the cards' first copy is here: the Ricettario's empty frame (recipes/CostFiguresPlaceholder), the SAME one it shows while this
  // chunk downloads, so the card is one steady block from the first frame to the figures. It comes in as a prop because recipes/ owns it and
  // foodcost/ may not import recipes/.
  placeholder: ReactNode;
}

export function CostFigures({ recipeId, slot, onOpen, onCreate, openRef, placeholder }: CostFiguresProps) {
  const store = useHeldCostStore(slot);
  return (
    <FoodcostProvider held={store} quiet>
      <Figures recipeId={recipeId} onOpen={onOpen} onCreate={onCreate} openRef={openRef} placeholder={placeholder} />
    </FoodcostProvider>
  );
}

function Figures({ recipeId, onOpen, onCreate, openRef, placeholder }: Omit<CostFiguresProps, 'slot'>) {
  const { t } = useT();
  const { products, productsLoaded, productsFromServer, recipesLoaded, recipesFromServer, ingredientsLoaded, tables } = useFoodcost();
  const cards = rankedCards(products, recipeId, tables);
  // «Create card» is held until the SERVER has said no card uses the recipe (or the wait is over: offline, a slow line): the copy may be a
  // partial one, and a second card for the recipe is what that answer prevents. A tap in the meantime is remembered and acted on.
  const mayCreate = useCopyWait(productsFromServer);
  const [wanted, setWanted] = useState(false);
  // ⚠️ A REMEMBERED TAP IS ACTED ON ONCE AND THEN FORGOTTEN: when a card turns out to exist it is dropped (the person asked for a card that was not
  // there), so a card deleted later never opens a form out of a tap made minutes before.
  useEffect(() => {
    if (!wanted) return;
    if (cards.length > 0) { setWanted(false); return; }
    if (!mayCreate) return;
    setWanted(false);
    onCreate();
  }, [wanted, mayCreate, cards.length, onCreate]);

  // ⚠️ NEVER A NEGATIVE STATE FROM A COPY NOBODY HAS CONFIRMED. The figures read the cards AND the recipes and ingredients they are made of; until
  // all three have arrived the sums are not the real ones, so the placeholder stays. And a copy that is empty or partial (a first visit, a
  // half-filled local database) would flash «No card yet» / «To complete» / «Incomplete» and then change its mind when the server answers,
  // changing the card's height under the person's eyes. So a NEGATIVE result waits for the server's word (or the copy wait: offline it still ends on
  // «No card yet» after about 1.2 s); a complete result from the copy is shown at once.
  const answered = useCopyWait(productsFromServer && recipesFromServer);
  if (!productsLoaded || !recipesLoaded || !ingredientsLoaded) return placeholder;
  const lone = cards.length === 1 ? cards[0] : undefined;
  const negative = cards.length === 0 || (lone !== undefined && (lone.figures.todo || lone.figures.partial));
  if (negative && !answered) return placeholder;
  if (cards.length === 0) {
    return (
      <div className={styles.empty}>
        <p className={styles.none}>{t('cat.fc.none')}</p>
        <Button
          ref={openRef}
          variant="secondary"
          aria-disabled={!mayCreate}
          onPress={() => { if (mayCreate) onCreate(); else setWanted(true); }}
        >
          {t('cat.fc.create')}
        </Button>
      </div>
    );
  }
  const only = cards.length === 1 ? cards[0] : undefined;
  return (
    <button ref={openRef} type="button" className={styles.card} onClick={onOpen}>
      {only !== undefined ? <One card={only} /> : <Several cards={cards} />}
      <span className={styles.open}>
        {t('cat.fc.openWord')}
        <ChevronRight aria-hidden="true" />
      </span>
    </button>
  );
}

// The light is a dot AND a word, never colour alone (P18): the word is written beside it, or — in a row — said to a screen reader.
function Light({ figures, written = true }: { figures: CardFigures; written?: boolean }) {
  const { t } = useT();
  if (figures.kind !== 'finished' || figures.status === null) return null;
  const word = statusWord(t, figures.status);
  return written
    ? <><span className={styles.dot} data-status={figures.status} aria-hidden="true" />{word}</>
    : <span className={styles.dot} data-status={figures.status} role="img" aria-label={word} />;
}

function Partial({ figures }: { figures: CardFigures }) {
  const { t } = useT();
  return figures.partial && !figures.todo ? <span className={styles.partial}>{t('cat.fc.partial')}</span> : null;
}

function One({ card }: { card: RankedCard }) {
  const { t } = useT();
  const money = useMoney();
  const { figures } = card;
  if (figures.todo) return <span className={styles.todo}>{t('cat.fc.todo')}</span>;
  if (figures.kind === 'semi') {
    return (
      <span className={styles.lines}>
        <span className={styles.line}>
          <span className={styles.label}>{t('cat.fc.costKg')}</span>
          <span className={styles.value}>{figures.materialsPerKg === null ? '—' : fcMoney(figures.materialsPerKg, money)}</span>
        </span>
        <Partial figures={figures} />
      </span>
    );
  }
  return (
    <span className={styles.lines}>
      <span className={styles.line}>
        <span className={styles.label}>{t('fc.foodCost')}</span>
        <span className={styles.value}>{figures.pct === null ? '—' : percentText(figures.pct, money)}</span>
        <span className={styles.light}><Light figures={figures} /></span>
      </span>
      {figures.unitCost === null ? null : (
        <span className={styles.line}>
          <span className={styles.label}>{t(COST_WORD[figures.unit ?? 'piece'])}</span>
          <span className={styles.value}>{fcMoney(figures.unitCost, money)}</span>
        </span>
      )}
      {figures.suggested === null ? null : (
        <span className={styles.line}>
          <span className={styles.label}>{t('fc.suggestedPrice')}</span>
          <span className={styles.value}>{fcMoney(figures.suggested, money)}</span>
        </span>
      )}
      <Partial figures={figures} />
    </span>
  );
}

function Several({ cards }: { cards: readonly RankedCard[] }) {
  const { t } = useT();
  const money = useMoney();
  const shown = cards.slice(0, MAX_ROWS);
  const more = cards.length - shown.length;
  return (
    <span className={styles.lines}>
      {shown.map(({ product, figures }) => (
        <span key={product.id} className={styles.row}>
          <span className={styles.name}>{product.name === '' ? t('fc.untitledProduct') : product.name}</span>
          <span className={styles.value}>
            {figures.todo ? t('cat.fc.todo')
              : figures.kind === 'semi' ? (figures.materialsPerKg === null ? '—' : `${fcMoney(figures.materialsPerKg, money)}/kg`)
                : figures.pct === null ? '—' : percentText(figures.pct, money)}
          </span>
          <span className={styles.light}><Light figures={figures} written={false} /></span>
        </span>
      ))}
      {more > 0 ? <span className={styles.more}>{t('cat.fc.more', { n: more })}</span> : null}
    </span>
  );
}

// Re-exported for the sheet, which lists the same figures in its chips.
export { cardFigures };
