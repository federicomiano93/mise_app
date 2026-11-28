import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useNavigationType } from 'react-router';
import { isCakeProductId } from '@mise/shared/cake-model';
import { productsUsingRecipe } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';
import { recipeProductId } from '@mise/shared/from-recipes';
import { useT } from '../i18n/useT';
import { KEEP_FOCUS } from '../shell/Page';
import { Button } from '../ui/Button';
import { useStatusMessage } from '../ui/StatusMessage';
import { FoodcostProvider, useFoodcost, useFoodcostStore } from './FoodcostContext';
import { useCopyWait } from './copyWait';
import { messageText } from './foodcostMessages';
import { ScrollTopContext } from './foodcostNav';
import { NO_ORIGIN } from './foodcostPath';
import { HandBackProvider, useHandBackState } from './handBack';
import { MarginHistory } from './MarginHistory';
import { ProductEditor } from './ProductEditor';
import { ProductRoutesProvider } from './productRoutes';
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
  newCard: string;
  hub: string;
}

export type { ProductRoutes } from './productRoutes';

export interface RecipeCostHostProps {
  recipeId: string;
  screen: CostScreenView;
  links: CostLinks;
  // The Ricettario owns the scroll: a screen that turns read ↔ form asks for the top.
  onScrollTop: () => void;
}

export default function RecipeCostHost({ recipeId, screen, links, onScrollTop }: RecipeCostHostProps) {
  return (
    <FoodcostProvider key={`cost:${recipeId}`}>
      <StoreMessages />
      <Screens recipeId={recipeId} screen={screen} links={links} onScrollTop={onScrollTop} />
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

// The cards that use the recipe: a cake's own card is edited in Cakes, never offered here.
export function cardsOfRecipe(products: readonly Product[], recipeId: string): Product[] {
  return productsUsingRecipe(products, recipeId).filter(product => !isCakeProductId(product.id));
}

function Screens({ recipeId, screen, links, onScrollTop }: RecipeCostHostProps) {
  const handBack = useHandBackState();
  const navigationType = useNavigationType();
  // ⚠️ A MOVE FORWARD gives the screen's title the focus; a Back (a POP) gives it to the row or button that opened the screen.
  const focusTitle = navigationType !== 'POP';
  return (
    <HandBackProvider value={handBack}>
      <ScrollTopContext value={onScrollTop}>
        {screen.kind === 'hub' ? <Hub recipeId={recipeId} links={links} focusTitle={focusTitle} /> : null}
        {screen.kind === 'card' ? <Card cardId={screen.cardId} links={links} focusTitle={focusTitle} /> : null}
        {screen.kind === 'new' ? <NewCard recipeId={recipeId} links={links} focusTitle={focusTitle} /> : null}
        {screen.kind === 'history' ? <History recipeId={recipeId} cardId={screen.cardId} links={links} focusTitle={focusTitle} /> : null}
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

function Loading() {
  const { t } = useT();
  return (
    <section className={styles.loading} aria-busy="true">
      <p>{t('session.loading')}</p>
    </section>
  );
}

function Hub({ recipeId, links, focusTitle }: { recipeId: string; links: CostLinks; focusTitle: boolean }) {
  const { products } = useFoodcost();
  const { decision, redecide, set } = useDecision(recipeId);
  const navigate = useNavigate();
  const { t } = useT();
  const directId = decision?.mode === 'single' ? decision.id : null;
  const hubRoutes = useMemo(() => links.routes('hub', directId), [links, directId]);
  const belowRoutes = useMemo(() => links.routes('below', null), [links]);

  if (decision === null) return <Loading />;
  if (decision.mode === 'list') return null;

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
          },
        } : {})}
      />
      {decision.mode === 'single' ? (
        <div className={styles.below}>
          <Button
            variant="secondary"
            onPress={() => { void navigate(links.newCard, { state: belowRoutes.below }); }}
          >
            {t('fc.recipeCards.new')}
          </Button>
        </div>
      ) : null}
    </ProductRoutesProvider>
  );
}

function Card({ cardId, links, focusTitle }: { cardId: string; links: CostLinks; focusTitle: boolean }) {
  const routes = useMemo(() => links.routes('below', null), [links]);
  return (
    <ProductRoutesProvider value={routes}>
      <ProductEditor id={cardId} origin={NO_ORIGIN} focusTitle={focusTitle} />
    </ProductRoutesProvider>
  );
}

// «New product with this recipe»: prefilled, a random id, and it never gives way to a card that is already there.
function NewCard({ recipeId, links, focusTitle }: { recipeId: string; links: CostLinks; focusTitle: boolean }) {
  const routes = useMemo(() => links.routes('below', null), [links]);
  return (
    <ProductRoutesProvider value={routes}>
      <ProductEditor
        id={null}
        origin={NO_ORIGIN}
        focusTitle={focusTitle}
        newCard={{ recipeId, saveAs: null, yields: () => false }}
      />
    </ProductRoutesProvider>
  );
}

// A card's margin history. At `/cost/history` (no card in the address) it is the card the hub shows directly: when there is not exactly one,
// there is nothing to show and the address goes to the hub.
function History({ recipeId, cardId, links, focusTitle }: { recipeId: string; cardId: string | null; links: CostLinks; focusTitle: boolean }) {
  const { products, productsFromServer } = useFoodcost();
  const answered = useCopyWait(productsFromServer);
  const only = cardId === null ? cardsOfRecipe(products, recipeId) : [];
  const directId = cardId ?? (only.length === 1 ? only[0]?.id ?? null : null);
  const routes = useMemo(() => (cardId === null ? links.routes('hub', directId) : links.routes('below', null)), [links, cardId, directId]);
  if (cardId === null && !answered) return <Loading />;
  if (directId === null) return <Navigate to={links.hub} replace state={KEEP_FOCUS} />;
  return (
    <ProductRoutesProvider value={routes}>
      <MarginHistory id={directId} origin={NO_ORIGIN} focusTitle={focusTitle} />
    </ProductRoutesProvider>
  );
}
