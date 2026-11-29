import { createContext, useCallback, useContext } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { KEEP_FOCUS } from '../shell/Page';
import { SPLIT_QUERY } from '../ui/split';
import { useMediaQuery } from '../ui/useMediaQuery';
import { historyPath, productPath } from './foodcostPath';
import type { Origin } from './foodcostPath';
import { FROM_PRODUCT, cameFromProduct, keepDepth, pushDepth } from './foodcostNav';

// Where a product's screens step to when they are NOT drawn by Food cost itself.
//
// The editor, the read view and the margin history are written for Food cost's own addresses (`/food-cost/product/<id>…`, with a list
// beside them on the split). The Ricettario hosts the same screens under a recipe (`/recipes/<rid>/cost…`, step A of 28 Nov 2026), where
// every address, every Back and every «open another card» differs. This context says how, and nothing else in the screens changes.
//
// ⚠️ THE DEFAULT, `null`, IS FOOD COST EXACTLY AS IT WAS: every hook below returns the old behaviour for it, so the sections that never
// mount a provider (Food cost, Cakes) need nothing.
export interface ProductRoutes {
  // The address of a card's screen, and of its margin history, from where the screen is.
  card(id: string): string;
  history(id: string): string;
  // The address of a card's editor (the Food cost sheet has one of its own; the screens that decide read ↔ form themselves leave it out).
  edit?(id: string): string;
  // One level up from the screen of card `id` (`null`: the form of a new card): the address a screen reached by its address alone
  // REPLACES itself with.
  up(id: string | null): string;
  // The navigation state of a push one level down (a card opened from a list, a history opened from its card).
  readonly below: Readonly<Record<string, unknown>>;
  // Does this state say that the entry behind is the screen one level up, so that Back is the browser's Back?
  cameFromAbove(state: unknown): boolean;
  // Where a card DELETED from its editor goes: that many entries back, or to an address (replacing the editor). Left out: one level up.
  // The navigation state of a push one level down from the screen whose own state is `state` (the sheet's editor remembers how far the recipe is, so a
  // delete can close the whole sheet). Left out: `below`.
  pushState?(state: unknown): Readonly<Record<string, unknown>>;
  deleteExit?(state: unknown): { readonly steps: number } | { readonly to: string };
}

const ProductRoutesContext = createContext<ProductRoutes | null>(null);
export const ProductRoutesProvider = ProductRoutesContext.Provider;

export function useProductRoutes(): ProductRoutes | null {
  return useContext(ProductRoutesContext);
}

// How a screen steps up (a Back, a delete, a card gone elsewhere): `onLeaving` runs first, so the screen can say which button opened it.
// Used by useProductExit for a hosted screen; the address is replaced only when nothing is behind to step back to.
export function useUpLeave(routes: ProductRoutes | null, id: string | null, onLeaving: () => void): () => void {
  const navigate = useNavigate();
  const { state } = useLocation();
  const above = routes !== null && routes.cameFromAbove(state);
  return useCallback(() => {
    if (routes === null) return;
    onLeaving();
    if (above) void navigate(-1);
    else void navigate(routes.up(id), { replace: true, state: KEEP_FOCUS });
  }, [navigate, routes, above, id, onLeaving]);
}

// «Used in» and the history button open another screen of the card one level down: in Food cost replacing what is open on the split (the
// list is beside it), one level down on a phone; hosted, there is no list of cards beside, so ALWAYS one level down.
export function useOpenBelow(origin: Origin): { openCard: (cardId: string) => void; openHistory: (id: string) => void } {
  const routes = useProductRoutes();
  const navigate = useNavigate();
  const { state } = useLocation();
  const split = useMediaQuery(SPLIT_QUERY);
  const go = (to: string) => {
    if (routes !== null) void navigate(to, { state: routes.below });
    else void navigate(to, split ? { replace: true, state } : { state: { ...FROM_PRODUCT, ...pushDepth(state) } });
  };
  return {
    openCard: cardId => { go(routes === null ? productPath(cardId) : routes.card(cardId)); },
    openHistory: id => { go(routes === null ? historyPath(id, origin) : routes.history(id)); },
  };
}

// The margin history steps up to its card. Food cost: on a phone it was opened from the card, so Back is the browser's Back; on the split,
// or by its address, there is no card entry behind it, so the card takes its place. Hosted: the browser's Back when the card is the entry
// behind, otherwise the card replaces the history.
export function useHistoryLeave(id: string, origin: Origin): () => void {
  const routes = useProductRoutes();
  const navigate = useNavigate();
  const { state } = useLocation();
  const split = useMediaQuery(SPLIT_QUERY);
  return () => {
    if (routes !== null) {
      if (routes.cameFromAbove(state)) void navigate(-1);
      else void navigate(routes.card(id), { replace: true, state: KEEP_FOCUS });
    } else if (!split && cameFromProduct(state)) {
      void navigate(-1);
    } else {
      void navigate(productPath(id, origin), { replace: true, state: split ? state : { ...KEEP_FOCUS, ...keepDepth(state) } });
    }
  };
}

// Was this address reached by the first Save of a new card? (hosted only: the editor is then drawn afresh and must show the card read)
export function cameFromFirstSave(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'justSaved' in state && (state as { justSaved: unknown }).justSaved === true;
}

// A new card has been saved for the first time: it gets its own address, REPLACING the new-card entry, so Back still goes where the new
// card came from and a reload comes back to the card. `onCreated`: the host shows the saved card itself (the hub's draft has no address
// of its own to leave).
export function useAfterFirstSave(origin: Origin): (savedId: string, onCreated?: (id: string) => void) => void {
  const routes = useProductRoutes();
  const navigate = useNavigate();
  const { state } = useLocation();
  return (savedId, onCreated) => {
    if (onCreated !== undefined) onCreated(savedId);
    // Hosted, the editor may be drawn afresh at the card's address (the Ricettario can remount it), so the state says it was just saved; the
    // editor takes that mark off the entry once it has read it (ProductEditor).
    else void navigate(routes === null ? productPath(savedId, origin) : routes.card(savedId), { replace: true, state: routes === null ? state : { ...(typeof state === 'object' && state !== null ? state : {}), justSaved: true } });
  };
}

// After a card is deleted from its editor: hosted by the Ricettario the whole sheet closes to the recipe (the card the editor was on is gone, and
// the preview under it would show the next card or an empty sheet). Otherwise the screen's one step up.
export function useAfterDelete(routes: ProductRoutes | null, up: () => void): () => void {
  const navigate = useNavigate();
  const { state } = useLocation();
  return useCallback(() => {
    const exit = routes?.deleteExit?.(state);
    if (exit === undefined) up();
    else if ('steps' in exit) void navigate(-exit.steps);
    else void navigate(exit.to, { replace: true, state: KEEP_FOCUS });
  }, [navigate, routes, state, up]);
}
