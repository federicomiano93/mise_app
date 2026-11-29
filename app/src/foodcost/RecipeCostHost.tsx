import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { cakeIdOfProduct } from '@mise/shared/cake-model';
import type { Product } from '@mise/shared/foodcost-model';
import { recipeProductId } from '@mise/shared/from-recipes';
import { useT } from '../i18n/useT';
import { sectionById } from '../shell/sections';
import { useOnline } from '../shell/useOnline';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { FoodcostProvider, useFoodcost, useFoodcostStore } from './FoodcostContext';
import { useCopyWait } from './copyWait';
import { rankedCards } from './cardFigures';
import { ScrollTopContext } from './foodcostNav';
import { NO_ORIGIN } from './foodcostPath';
import { HandBackProvider, useHandBackState } from './handBack';
import { useHeldCostStore } from './heldCostStore';
import type { CostStoreSlot } from './heldCostStore';
import { MarginHistory } from './MarginHistory';
import { ProductEditor } from './ProductEditor';
import { recipesOnLinesHere, waitsForTables } from './productEditorModel';
import { cardsOfRecipe } from './recipeCards';
import { ProductRead } from './ProductRead';
import { ProductRoutesProvider, useUpLeave } from './productRoutes';
import type { ProductRoutes } from './productRoutes';
import styles from './RecipeCostHost.module.css';

// THE FOOD COST SHEET OF A RECIPE, drawn over the recipe inside the Ricettario (step A, 28 Nov 2026; the sheet, step B1, 29 Nov 2026).
//
// ⚠️ A DECLARED EXCEPTION to «a feature never imports another feature's folder»: recipes/ loads THIS ONE module, lazily (the way
// recipes/ already reaches suppliers/CreateIngredientOverlay), and `import type`s from it. Everything else of Food cost stays behind it;
// recipes/foodcostHost.spec.ts pins that nothing else in recipes/ names ../foodcost.
//
// The modal frame (ui/SheetDialog) is drawn by recipes/CostScreen, so it is there before this chunk is; THIS is its content, which follows the address:
// the preview of a card, its editor, a new card, its margin history.
// The recipe stays mounted under it, untouched, so closing the sheet is instant and the recipe is where it was. The editor, the read view and
// the history are the very screens of Food cost (ProductEditor, ProductRead, ProductForm, MarginHistory); what differs — every address, every
// Back — comes in through the ProductRoutes the Ricettario builds (recipes/recipeCostRoutes.ts).
//
// The data is the visit's ONE store (heldCostStore.ts), already listened to by the figures on the recipe page: the preview is drawn from the
// phone's copy at once, and only the FORM and the creation of a card wait for the server's word (they write, and a copy can be a stale one).

// The screen of the address (recipes/recipesPath.ts `CostScreen`, structurally the same).
export type CostScreenView =
  | { readonly kind: 'sheet'; readonly cardId: string | null }
  | { readonly kind: 'edit'; readonly cardId: string }
  | { readonly kind: 'new' }
  | { readonly kind: 'history'; readonly cardId: string };

// What the Ricettario tells the host about its own addresses.
export interface CostLinks {
  // The routes of a screen: `at` is where it sits — the sheet's preview (its parent is the recipe) or one level below it (the editor, a
  // history, a new card: their parent is the preview).
  routes(at: 'sheet' | 'below'): ProductRoutes;
  // The addresses the host's own screens open.
  card(cardId: string): string;
  newCard: string;
  sheet: string;
  recipe: string;
}

export type { ProductRoutes } from './productRoutes';

export type { CostStoreSlot } from './heldCostStore';

export { CostFigures } from './RecipeCostFigures';
export type { CostFiguresProps } from './RecipeCostFigures';

export interface RecipeCostHostProps {
  recipeId: string;
  slot: CostStoreSlot;
  screen: CostScreenView;
  links: CostLinks;
}

export default function RecipeCostHost({ recipeId, slot, screen, links }: RecipeCostHostProps) {
  const store = useHeldCostStore(slot);
  return (
    <FoodcostProvider held={store}>
      <Sheet recipeId={recipeId} screen={screen} links={links} />
    </FoodcostProvider>
  );
}

function Sheet({ recipeId, screen, links }: Omit<RecipeCostHostProps, 'slot'>) {
  const handBack = useHandBackState();
  const sheetRoutes = useMemo(() => links.routes('sheet'), [links]);
  const belowRoutes = useMemo(() => links.routes('below'), [links]);
  // What scrolls is the sheet's frame, above this: each screen of the sheet starts at its top (a long editor must not leave the history, or the
  // preview, scrolled to where the editor was), and a switch between read and form asks for the top too.
  const body = useRef<HTMLDivElement>(null);
  const scrollTop = useCallback(() => {
    for (let node = body.current?.parentElement ?? null; node !== null && node !== document.body; node = node.parentElement) node.scrollTop = 0;
  }, []);
  const shownCard = 'cardId' in screen ? screen.cardId : null;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    scrollTop();
  }, [screen.kind, shownCard, scrollTop]);
  return (
    <div ref={body}>
      <HandBackProvider value={handBack}>
        <ScrollTopContext value={scrollTop}>
          {screen.kind === 'sheet' ? <Preview recipeId={recipeId} cardId={screen.cardId} links={links} routes={sheetRoutes} below={belowRoutes} /> : null}
          {screen.kind === 'edit' ? (
            <ProductRoutesProvider value={belowRoutes}>
              <ProductEditor id={screen.cardId} origin={NO_ORIGIN} focusTitle form />
            </ProductRoutesProvider>
          ) : null}
          {screen.kind === 'new' ? <NewCard recipeId={recipeId} routes={belowRoutes} /> : null}
          {screen.kind === 'history' ? (
            <ProductRoutesProvider value={belowRoutes}>
              <MarginHistory id={screen.cardId} origin={NO_ORIGIN} focusTitle />
            </ProductRoutesProvider>
          ) : null}
        </ScrollTopContext>
      </HandBackProvider>
    </div>
  );
}

function Loading() {
  const { t } = useT();
  return (
    <section className={styles.loading} aria-busy="true">
      <p>{t('session.loading')}</p>
    </section>
  );
}

// «+ New card» and «Create card» act on the SERVER'S word that no card is there already (or when the wait is over: offline, a slow line): a tap
// before is remembered and acted on once, then forgotten — never lost, never made twice, never kept for a later moment.
function useHeldTap(ready: boolean, act: () => void): () => void {
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!wanted || !ready) return;
    setWanted(false);
    act();
  }, [wanted, ready, act]);
  return () => { if (ready) act(); else setWanted(true); };
}

// The marks a new card's entry carries (the host's own, read by NewCard): `costDraft` — made by «Create card», so while untouched it gives way to a
// card that turns out to exist; `fromCostPreview` — pushed over a preview, whose own state it keeps so that saving can put the card where the
// preview was.
function newCardState(below: ProductRoutes, previewState: unknown, draft: boolean): Record<string, unknown> {
  return { ...below.below, fromCostPreview: { previewState }, ...(draft ? { costDraft: true } : {}) };
}

// The preview: the card of the address, or the first of the recipe (its own card first); with several, a row of their names above it.
function Preview({ recipeId, cardId, links, routes, below }: { recipeId: string; cardId: string | null; links: CostLinks; routes: ProductRoutes; below: ProductRoutes }) {
  const { t } = useT();
  const navigate = useNavigate();
  const { state } = useLocation();
  const online = useOnline();
  const store = useFoodcostStore();
  const { products, productsFromServer, recipes, recipesLoaded, recipesFromServer, recipesFailed, ingredientsLoaded, tables } = useFoodcost();
  const cards = useMemo(() => rankedCards(products, recipeId, tables), [products, recipeId, tables]);
  const answered = useCopyWait(productsFromServer);
  const recipesAnswered = useCopyWait(recipesFromServer);
  const title = useRef<HTMLHeadingElement>(null);
  const goBack = useUpLeave(routes, cardId, () => undefined);
  // The chip that was pressed: the preview is drawn again for the other card (keyed on it), so the same chip is given the focus again there.
  const pressed = useRef<string | null>(null);

  const id = cardId ?? cards[0]?.product.id ?? null;
  const product = id === null ? null : products.find(candidate => candidate.id === id) ?? null;
  // The last version seen: a card deleted while the sheet is open keeps drawing while it says so and leaves (ProductRead).
  const [seen, setSeen] = useState<Product | null>(null);
  if (product !== null && product !== seen) setSeen(product);
  const lastSeen = product ?? (seen !== null && seen.id === id ? seen : null);

  // The title takes the focus once, when the preview opens; switching cards moves the focus to the chip that was pressed instead.
  useEffect(() => { title.current?.focus(); }, []);

  const pushNew = useCallback((draft: boolean) => { void navigate(links.newCard, { state: newCardState(below, state, draft) }); }, [navigate, links.newCard, below, state]);
  const createFirst = useHeldTap(answered, useCallback(() => { pushNew(true); }, [pushNew]));
  const createExtra = useHeldTap(answered, useCallback(() => { pushNew(false); }, [pushNew]));

  // A card the address names that is not there, once the server has said so (and no first save of it is in the air): leave quietly — a delete
  // made in the editor lands here and has said «deleted» already.
  // A card named by `waitFor` (the new card's fixed id turned out to be taken: it is on the server, not yet in this phone's list) is waited for a
  // moment, not given up on.
  const expected = typeof state === 'object' && state !== null && 'waitFor' in state && state.waitFor === id;
  const patient = useCopyWait(false);
  const missing = id !== null && lastSeen === null && answered && store.firstSave(id) !== 'sending' && (!expected || patient);
  useEffect(() => { if (missing) goBack(); }, [missing, goBack]);

  if (id === null) {
    if (!productsFromServer && !answered) return <Loading />;
    return (
      <section className={styles.empty} aria-label={t('cat.fc.title')}>
        <FormBar backLabel={t('cat.fc.close')} backIcon="close" onBack={goBack} title={t('cat.fc.title')} titleRef={title} />
        <div className={styles.emptyBody}>
          <p className={styles.none}>{t('cat.fc.none')}</p>
          <Button variant="primary" aria-disabled={!answered} onPress={createFirst}>{t('cat.fc.create')}</Button>
        </div>
      </section>
    );
  }
  if (lastSeen === null) return <Loading />;

  // ⚠️ THE FORM'S TRUST, as ProductEditor decides it (the legacy cards' recipes must be the server's): the pencil is held, with a sentence, until
  // the form may open; the read view opens on the copy after the wait.
  const waits = waitsForTables(lastSeen);
  const tablesIn = recipesLoaded && ingredientsLoaded;
  const copyWillDo = (recipesFailed || !online) && recipesOnLinesHere(lastSeen, recipes);
  const formTrusted = !waits || (tablesIn && (recipesFromServer || copyWillDo));
  const readable = !waits || (tablesIn && (formTrusted || recipesAnswered));
  if (!readable) return <Loading />;
  // A cake's own card is read here, never edited (Cakes writes it).
  const cakeId = cakeIdOfProduct(id);
  const cakeHref = cakeId === null ? null : `${sectionById('cakes').path}/${encodeURIComponent(cakeId)}`;

  const chips: ReactNode = cards.length < 2 ? null : (
    <nav className={styles.chips} aria-label={t('cat.fc.cards')}>
      <span className={styles.chipsLabel}>{t('cat.fc.cards')}</span>
      {cards.map(card => (
        <Button
          key={card.product.id}
          variant="bare"
          className={styles.chip}
          aria-current={card.product.id === id ? 'true' : undefined}
          ref={node => {
            if (node !== null && pressed.current === card.product.id) { pressed.current = null; node.focus({ preventScroll: true }); }
          }}
          // Switching cards REPLACES the entry (no Back step), keeping what the entry knew about where Back goes.
          onPress={() => {
            if (card.product.id === id) return;
            pressed.current = card.product.id;
            void navigate(links.card(card.product.id), { replace: true, state });
          }}
        >
          {card.product.name === '' ? t('fc.untitledProduct') : card.product.name}
        </Button>
      ))}
    </nav>
  );
  const foot = (
    <div className={styles.foot}>
      <Button variant="secondary" aria-disabled={!answered} onPress={createExtra}>{t('cat.fc.newCard')}</Button>
    </div>
  );
  return (
    <ProductRoutesProvider value={routes}>
      <ProductRead
        key={id}
        id={id}
        product={lastSeen}
        gone={product === null}
        origin={NO_ORIGIN}
        titleRef={title}
        onEdit={() => {
          if (!formTrusted || cakeHref !== null) return;
          void navigate(routes.edit?.(id) ?? links.card(id), { state: routes.pushState?.(state) ?? below.below });
        }}
        editWaits={formTrusted ? null : recipesFailed ? 'failed' : 'coming'}
        cakeHref={cakeHref}
        above={chips}
        foot={cakeHref === null ? foot : null}
      />
    </ProductRoutesProvider>
  );
}

// A new card with this recipe on its first line. It saves as `recipe-<id>` (so the card follows the recipe's name and category) when no card
// has that id, else under a random id: decided once, when the form opens. The fixed id is created only on the server's word that nothing is
// at it (ProductForm), so a card made on another phone is never written over.
//
// ⚠️ THE DRAFT GIVES WAY (Step A's rule, kept): made by «Create card», an UNTOUCHED form gives way when the server reveals a card that uses the
// recipe (a slow first load, another phone) — that card's preview takes its place, since saving would be a duplicate with a margin history of its
// own. Once anything is typed it never does. «+ New card» (an extra card on purpose) never does. A fixed id found taken at the save shows that card.
//
// Wherever the new entry leaves for (the saved card, the card that exists), it REPLACES itself — and when it was pushed over a preview it first
// steps back over it, so no second preview entry piles up and Close reaches the recipe in one step.
function NewCard({ recipeId, routes }: { recipeId: string; routes: ProductRoutes }) {
  // ⚠️ THE ID IS DECIDED ON A LIST THAT HAS ARRIVED: opened by its address before any copy of the cards is here, `recipe-<id>` would look free when a
  // card holds it, and the save would then be refused as «already there» for a card that does not use the recipe.
  const { productsLoaded } = useFoodcost();
  if (!productsLoaded) return <Loading />;
  return <NewCardForm recipeId={recipeId} routes={routes} />;
}

function NewCardForm({ recipeId, routes }: { recipeId: string; routes: ProductRoutes }) {
  const { products } = useFoodcost();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [saveAs] = useState(() => {
    const own = recipeProductId(recipeId);
    return own === '' || products.some(product => product.id === own) ? null : own;
  });
  const [draft] = useState(() => typeof state === 'object' && state !== null && 'costDraft' in state);
  const replaceWith = useCallback((to: string, waitFor?: string) => {
    const { costDraft: _draft, fromCostPreview, ...rest } = (typeof state === 'object' && state !== null ? state : {}) as Record<string, unknown>;
    if (typeof fromCostPreview === 'object' && fromCostPreview !== null && 'previewState' in fromCostPreview) {
      const previewState = (fromCostPreview as { previewState: unknown }).previewState;
      void (async () => {
        await navigate(-1);
        await navigate(to, { replace: true, state: waitFor === undefined ? previewState ?? undefined : { ...(typeof previewState === 'object' && previewState !== null ? previewState : {}), waitFor } });
      })();
    } else {
      void navigate(to, { replace: true, state: waitFor === undefined ? rest : { ...rest, waitFor } });
    }
  }, [navigate, state]);
  const newCard = useMemo(() => ({
    recipeId,
    saveAs,
    yields: draft ? (held: readonly Product[]) => cardsOfRecipe(held, recipeId).length > 0 : () => false,
    onYield: () => { replaceWith(routes.up(null)); },
    onCreated: (id: string) => { replaceWith(routes.card(id)); },
    onExists: (id: string) => { replaceWith(routes.card(id), id); },
  }), [recipeId, saveAs, draft, replaceWith, routes]);
  return (
    <ProductRoutesProvider value={routes}>
      <ProductEditor id={null} origin={NO_ORIGIN} focusTitle newCard={newCard} />
    </ProductRoutesProvider>
  );
}
