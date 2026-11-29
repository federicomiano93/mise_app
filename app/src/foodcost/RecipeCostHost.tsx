import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useNavigationType } from 'react-router';
import type { Product } from '@mise/shared/foodcost-model';
import { recipeProductId } from '@mise/shared/from-recipes';
import { useT } from '../i18n/useT';
import { KEEP_FOCUS } from '../shell/Page';
import { Button } from '../ui/Button';
import { useStatusMessage } from '../ui/StatusMessage';
import { FoodcostProvider, useFoodcost, useFoodcostStore, useMakeHeldStore } from './FoodcostContext';
import { useCopyWait } from './copyWait';
import { messageText } from './foodcostMessages';
import type { FoodcostStore } from './foodcostStore';
import { ScrollTopContext } from './foodcostNav';
import { NO_ORIGIN } from './foodcostPath';
import { HandBackProvider, NEW_OPENER, useHandBack, useHandBackState } from './handBack';
import { MarginHistory } from './MarginHistory';
import { ProductEditor } from './ProductEditor';
import { ProductRoutesProvider } from './productRoutes';
import { cardsOfRecipe } from './recipeCards';
import { RecipeCostList } from './RecipeCostList';
import type { ProductRoutes } from './productRoutes';
import styles from './RecipeCostHost.module.css';

// THE FOOD COST SCREENS OF A RECIPE, drawn inside the Ricettario (step A, 28 Nov 2026).
//
// ⚠️ A DECLARED EXCEPTION to «a feature never imports another feature's folder»: recipes/ loads THIS ONE module, lazily (the way
// recipes/ already reaches suppliers/CreateIngredientOverlay), and `import type`s from it. Everything else of Food cost stays behind it;
// recipes/foodcostHost.spec.ts pins that nothing else in recipes/ names ../foodcost.
//
// It mounts a FoodcostProvider of its own, only while a cost screen is shown, so the products, recipes and prices are listened to
// exactly as long as somebody is there (P14), and Food cost and the Ricettario are never mounted together. The editor, the read view and
// the margin history are the very screens of Food cost (ProductEditor, ProductRead, ProductForm, MarginHistory); what differs — every
// address, every Back — comes in through the ProductRoutes the Ricettario builds (recipes/recipeCostRoutes.ts).

// The screen of the address (recipes/recipesPath.ts `CostScreen`, structurally the same).
export type CostScreenView =
  | { readonly kind: 'hub' }
  | { readonly kind: 'card'; readonly cardId: string }
  | { readonly kind: 'new' }
  | { readonly kind: 'history'; readonly cardId: string | null };

// What the Ricettario tells the host about its own addresses.
export interface CostLinks {
  // The routes of a screen: `at` is where it sits — on the hub itself (a card shown directly, the new-card draft: their parent is the
  // recipe) or one level below it (a card of the list, a new card: their parent is the hub). `directId`: the card the hub shows directly.
  routes(at: 'hub' | 'below', directId: string | null): ProductRoutes;
  // The addresses the host's own screens open.
  card(cardId: string): string;
  history(cardId: string): string;
  newCard: string;
  hub: string;
}

export type { ProductRoutes } from './productRoutes';

// The Ricettario's slot for the ONE store of a visit (recipes/costStoreSlot.ts): it holds what the lazy module makes, without knowing what
// it is.
export interface CostStoreSlot {
  // The value held, or — the first time — the one `make` makes, held with the way to stop it.
  obtain(make: () => { value: unknown; stop: () => void }): unknown;
  // The Ricettario closes: stop what is held and let go of it.
  close(): void;
}

// ⚠️ THE STORE OF THE VISIT (step B1, F2): made here the first time a recipe page needs it, kept by the Ricettario's slot, started by whoever
// shows it (start() is idempotent) and stopped ONLY by the slot when the Ricettario closes. Every consumer asks the slot in its render, so two
// parts drawn in the same commit never make two stores (two sets of listeners); the effect asks again, because StrictMode's clean-up of the
// section lets the slot go of a store its children are still holding.
export function useHeldCostStore(slot: CostStoreSlot): FoodcostStore {
  const make = useMakeHeldStore();
  const [store] = useState(() => slot.obtain(() => { const made = make(); return { value: made, stop: () => { made.stop(); } }; }) as FoodcostStore);
  useEffect(() => {
    slot.obtain(() => ({ value: store, stop: () => { store.stop(); } }));
    store.start();
  }, [slot, store]);
  return store;
}

export interface RecipeCostHostProps {
  recipeId: string;
  slot: CostStoreSlot;
  screen: CostScreenView;
  links: CostLinks;
  // The Ricettario owns the scroll: a screen that turns read ↔ form asks for the top.
  onScrollTop: () => void;
}

export default function RecipeCostHost({ recipeId, slot, screen, links, onScrollTop }: RecipeCostHostProps) {
  const store = useHeldCostStore(slot);
  return (
    <FoodcostProvider held={store}>
      <StoreMessages />
      <Screens recipeId={recipeId} slot={slot} screen={screen} links={links} onScrollTop={onScrollTop} />
    </FoodcostProvider>
  );
}

// What the store reports (a refused save, a broken stream) goes to the Ricettario's status message.
function StoreMessages() {
  const { t } = useT();
  const store = useFoodcostStore();
  const say = useStatusMessage();
  useEffect(() => store.onMessage(message => { say(messageText(t, message)); }), [store, say, t]);
  return null;
}

function Screens({ recipeId, screen, links, onScrollTop }: RecipeCostHostProps) {
  const handBack = useHandBackState();
  return (
    <HandBackProvider value={handBack}>
      <ScrollTopContext value={onScrollTop}>
        {screen.kind === 'hub' ? <Hub recipeId={recipeId} links={links} /> : null}
        {screen.kind === 'card' || screen.kind === 'new'
          ? <Single recipeId={recipeId} cardId={screen.kind === 'card' ? screen.cardId : null} links={links} />
          : null}
        {screen.kind === 'history' ? <History recipeId={recipeId} cardId={screen.cardId} links={links} /> : null}
      </ScrollTopContext>
    </HandBackProvider>
  );
}

// What the hub shows, decided ONCE (and again only when an untouched draft gives way).
type Decision = { readonly mode: 'draft' } | { readonly mode: 'single'; readonly id: string } | { readonly mode: 'list' };

function decide(products: readonly Product[], recipeId: string): Decision {
  const using = cardsOfRecipe(products, recipeId);
  if (using.length === 0) return { mode: 'draft' };
  const only = using[0];
  if (using.length === 1 && only !== undefined) return { mode: 'single', id: only.id };
  return { mode: 'list' };
}

// ⚠️ THE HUB DECIDES ON THE SERVER'S WORD, NOT ON THE LOCAL COPY ALONE (RecipeEntry did the same): a stale partial copy would offer a
// duplicate draft for a card that exists. The ranking needs the prices, so it waits for what the list waits for (the recipes and the
// ingredients with their prices); COPY_WAIT_MS stays the offline fallback. Once decided it does not flip under the person's fingers.
function useDecision(recipeId: string): { decision: Decision | null; redecide: () => void; set: (decision: Decision) => void } {
  const { products, productsFromServer, recipes, recipesFromServer, recipesLoaded, ingredientsLoaded } = useFoodcost();
  const ready = useCopyWait(productsFromServer && (recipes[recipeId] !== undefined || recipesFromServer) && recipesLoaded && ingredientsLoaded);
  const [decision, setDecision] = useState<Decision | null>(null);
  if (ready && decision === null) setDecision(decide(products, recipeId));
  return { decision, redecide: () => { setDecision(null); }, set: setDecision };
}

// ⚠️ THE HUB'S, ASKED ONCE WHEN IT APPEARS: a move forward gives its title the focus; a Back (a POP) gives it to the row or button that
// opened the screen above — when one is owed it (the list row, «New product with this recipe»). A Back that owes nobody (from the history of
// the card the hub shows) puts the focus on the title, as Food cost does. Asked once: delivering the owed focus empties the debt.
function useFocusTitle(): boolean {
  const type = useNavigationType();
  const handBack = useHandBack();
  const [focusTitle] = useState(() => type !== 'POP' || !handBack.owes());
  return focusTitle;
}

function Loading() {
  const { t } = useT();
  return (
    <section className={styles.loading} aria-busy="true">
      <p>{t('session.loading')}</p>
    </section>
  );
}

function Hub({ recipeId, links }: { recipeId: string; links: CostLinks }) {
  const focusTitle = useFocusTitle();
  const handBack = useHandBack();
  const newRef = useCallback((node: HTMLButtonElement | null) => { handBack.register(NEW_OPENER, node); }, [handBack]);
  const { products } = useFoodcost();
  const { decision, redecide, set } = useDecision(recipeId);
  const navigate = useNavigate();
  const { t } = useT();
  const directId = decision?.mode === 'single' ? decision.id : null;
  const hubRoutes = useMemo(() => links.routes('hub', directId), [links, directId]);
  const belowRoutes = useMemo(() => links.routes('below', null), [links]);
  // Back from «New product with this recipe» (the one card shown directly) gives the focus back to that button, once it is on screen.
  const single = decision?.mode === 'single';
  useLayoutEffect(() => { if (single) handBack.deliver(); }, [single, handBack]);

  if (decision === null) return <Loading />;
  if (decision.mode === 'list') {
    return (
      <ProductRoutesProvider value={hubRoutes}>
        <RecipeCostList recipeId={recipeId} links={links} routes={belowRoutes} focusTitle={focusTitle} />
      </ProductRoutesProvider>
    );
  }

  // The recipe card is `recipe-<rid>` so it follows the recipe; if a card of that id is already there (one that no longer uses the recipe), the
  // new card gets a random id rather than writing over it.
  const cardId = recipeProductId(recipeId);
  const saveAs = cardId === '' || products.some(product => product.id === cardId) ? null : cardId;
  return (
    <ProductRoutesProvider value={hubRoutes}>
      {/* The same element for the draft and for the card it becomes once saved: the editor keeps what it knows (a card just saved is read). */}
      <ProductEditor
        id={decision.mode === 'single' ? decision.id : null}
        origin={NO_ORIGIN}
        focusTitle={focusTitle}
        {...(decision.mode === 'draft' ? {
          newCard: {
            recipeId,
            saveAs,
            yields: (held: readonly Product[]) => cardsOfRecipe(held, recipeId).length > 0,
            onYield: redecide,
            onCreated: (id: string) => { set({ mode: 'single', id }); },
            onExists: (id: string) => { set({ mode: 'single', id }); },
          },
        } : {})}
      />
      {decision.mode === 'single' ? (
        <div className={styles.below}>
          <Button
            ref={newRef}
            variant="secondary"
            onPress={() => { handBack.expect(NEW_OPENER); void navigate(links.newCard, { state: belowRoutes.below }); }}
          >
            {t('fc.recipeCards.new')}
          </Button>
        </div>
      ) : null}
    </ProductRoutesProvider>
  );
}

// A card of the list, or — `cardId` null — «New product with this recipe»: prefilled, a random id, and it never gives way to a card that is
// already there. ⚠️ ONE COMPONENT FOR BOTH, so the editor survives the move from /cost/new to the address its first Save gives the card (it
// remembers that the card was just saved and shows it read, as Food cost's own editor does).
function Single({ recipeId, cardId, links }: { recipeId: string; cardId: string | null; links: CostLinks }) {
  // Always the title: a card is reached by a move forward, or by a Back from its history, which owes nobody anything (the debt of the row
  // that opened the card is paid when the LIST comes back).
  const focusTitle = true;
  const routes = useMemo(() => links.routes('below', null), [links]);
  const newCard = useMemo(() => ({ recipeId, saveAs: null, yields: () => false }), [recipeId]);
  return (
    <ProductRoutesProvider value={routes}>
      <ProductEditor id={cardId} origin={NO_ORIGIN} focusTitle={focusTitle} {...(cardId === null ? { newCard } : {})} />
    </ProductRoutesProvider>
  );
}

// A card's margin history, always at the card's own address. `/cost/history` (no card in it) is only an address typed by hand: it goes to
// the history of the one card that uses the recipe, or to the hub when there is not exactly one.
function History({ recipeId, cardId, links }: { recipeId: string; cardId: string | null; links: CostLinks }) {
  const focusTitle = true;
  const { products, productsFromServer } = useFoodcost();
  const answered = useCopyWait(productsFromServer);
  const routes = useMemo(() => links.routes('below', null), [links]);
  if (cardId === null) {
    if (!answered) return <Loading />;
    const only = cardsOfRecipe(products, recipeId);
    const one = only.length === 1 ? only[0] : undefined;
    return <Navigate to={one === undefined ? links.hub : links.history(one.id)} replace state={KEEP_FOCUS} />;
  }
  return (
    <ProductRoutesProvider value={routes}>
      <MarginHistory id={cardId} origin={NO_ORIGIN} focusTitle={focusTitle} />
    </ProductRoutesProvider>
  );
}
