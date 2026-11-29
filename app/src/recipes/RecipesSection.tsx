import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { mayOpenFoodCost } from '@mise/shared/recipe-link';
import { Navigate, useLocation, useNavigate, useNavigationType } from 'react-router';
import { allergensOn } from '@mise/shared/venue-features';
import { PartBoundary } from '../errors/PartBoundary';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { KEEP_FOCUS, Page } from '../shell/Page';
import { SettingsGear } from '../shell/SettingsGear';
import { useOwnScrollArea } from '../shell/scrollArea';
import { SPLIT_QUERY } from '../ui/split';
import { StatusMessageProvider, useStatusMessage } from '../ui/StatusMessage';
import { useMediaQuery } from '../ui/useMediaQuery';
import { CreateIngredientProvider } from '../suppliers/CreateIngredientOverlay';
import { usePreloadCostHost } from './CostScreen';
import { CostStoreSlotProvider, createCostStoreSlot, useCostStoreSlot } from './costStoreSlot';
import { RecipesProvider, useRecipesStore } from './RecipesContext';
import { RecipesDetail } from './RecipesDetail';
import { RecipesList } from './RecipesList';
import { ResumeOffer } from './ResumeOffer';
import { ALLERGENS_OPENER, HACCP_OPENER, HandBackProvider, INGREDIENTS_OPENER, NEW_OPENER, SETTINGS_OPENER, haccpRowOpener, ingredientUseOpener, recipeOpener, useHandBackState } from './handBack';
import { LabelShowsProvider } from './labelShows';
import { createRecipeDeletions, RecipeDeletionsProvider } from './recipeDeletions';
import { recipePhotoOn } from './photoGate';
import { messageText } from './recipesMessages';
import { RecipeReturnProvider, carriedGaps, carriedPlace, carryGaps, carryPlace, forgetCarriedGaps, forgetCarriedPlace } from './recipeReturn';
import type { GapPlace } from './recipeReturn';
import type { Place, RecipeReturn } from './recipeReturn';
import { FROM_HACCP, FROM_LIST, FROM_SHEET, cameFromIngredients, cameFromList, fromIngredients } from './recipesNav';
import { ALLERGENS_PATH, HACCP_PATH, INGREDIENTS_PATH, NEW_PATH, RECIPES_PATH, SETTINGS_PATH, haccpPath, recipePath, resolveRecipesPath } from './recipesPath';
import type { ShownView } from './recipesPath';
import styles from './RecipesSection.module.css';

// The Recipe catalogue: the recipes most opened first and, beside them from 1000px, the chosen
// recipe. Loaded only when somebody opens it (shell/sectionScreens.ts), and only for a person the
// venue shows it to (SectionRoute).
//
// Its data lives exactly as long as it is on screen: RecipesProvider starts the listener on mount and
// stops it on unmount (P14).
//
// Steps 3d-1 to 3d-5 look at recipes: the list, a recipe with its allergen cards, the Allergen sheet, a recipe's label (on
// screen, and printed through the system's own dialog) and the label Settings. Step 3d-6 writes them: a «New recipe» button
// above the list, «Edit» on a recipe, and delete (docs/parity/catalogue.md).
export default function RecipesSection() {
  // ⚠️ THE FOOD COST STORE OF THIS VISIT (step B1, F2): held in a slot the lazy Food cost module fills the first time a recipe page shows its
  // card; the slot stops it when this section goes (sign-out, venue switch, leaving the Ricettario), so no listener outlives the visit (P14).
  const slot = useMemo(createCostStoreSlot, []);
  useEffect(() => () => { slot.close(); }, [slot]);
  const { location, canManage, role } = useSession();
  // The Food cost chunk is fetched while the phone is idle, only for whoever may open Food cost (the same gate as the card).
  usePreloadCostHost(mayOpenFoodCost(location, canManage, role));
  return (
    <CostStoreSlotProvider value={slot}>
    <RecipesProvider>
      <StatusMessageProvider>
        <StoreMessages />
        {/* The write-only Suppliers store for «+ Add "…" as an ingredient» (T15): it reads nothing, above all no price. INSIDE the
            status message, which says what the database refuses after the card has closed. */}
        <CreateIngredientProvider>
          <LabelShowsProvider>
            <RecipesScreen />
          </LabelShowsProvider>
        </CreateIngredientProvider>
      </StatusMessageProvider>
    </RecipesProvider>
    </CostStoreSlotProvider>
  );
}

// What the store reports (a dead stream) goes to the status message.
function StoreMessages() {
  const { t } = useT();
  const store = useRecipesStore();
  const say = useStatusMessage();
  const slot = useCostStoreSlot();
  useEffect(() => store.onMessage(message => { say(messageText(t, message)); }), [store, say, t]);
  // The Food cost store of this visit says what it reports through the same status message, for as long as the Ricettario is on screen.
  useEffect(() => {
    if (slot === null) return undefined;
    const voice = { say, t };
    slot.voice.current = voice;
    return () => { if (slot.voice.current === voice) slot.voice.current = null; };
  }, [slot, say, t]);
  return null;
}

function RecipesScreen() {
  const { pathname, state } = useLocation();
  const navigationType = useNavigationType();
  const { location, canManage } = useSession();
  // The address as it is written, not React Router's «*»: a recipe id is split before it is decoded
  // (recipesPath.ts).
  const resolved = resolveRecipesPath(pathname.slice(RECIPES_PATH.length));

  // ⚠️ THE REDIRECT MUST KEEP THE MEANING OF THE MOVE THAT CAUSED IT: on a POP the app is arranging
  // itself, so KEEP_FOCUS; on any other move the state of the address being replaced is passed on.
  if ('redirect' in resolved) {
    return <Navigate to={resolved.redirect} replace state={navigationType === 'POP' ? KEEP_FOCUS : state} />;
  }
  // ⚠️ THE SHEET RE-CHECKS ITS OWN GATE: a venue that has switched allergens off has no sheet, whatever address is in
  // the bar (a bookmark, a link, Back; a switch thrown on another phone is seen after a reload, because the venue document is
  // read once when the venue opens and is not live in Mise 2). A gate on a door is a
  // gate on everything later put behind it.
  if (resolved.view.kind === 'allergens' && !allergensOn(location)) {
    return <Navigate to={RECIPES_PATH} replace state={KEEP_FOCUS} />;
  }
  // ⚠️ SETTINGS ARE FOR WHOEVER RUNS THE PLACE: an employee who types the address is sent to the list, and nothing of the
  // screen is drawn. The rules are the real guard (config/labels is written by canManage only); this is courtesy.
  if (resolved.view.kind === 'settings' && !canManage) {
    return <Navigate to={RECIPES_PATH} replace state={KEEP_FOCUS} />;
  }
  // ⚠️ THE PHOTO SCREEN RE-CHECKS ITS OWN GATE: it costs money per read, so a venue that has not switched the reader on has no
  // photo screen, whatever address is in the bar (a bookmark, Back after the switch was turned off on another phone). Only a
  // literal true counts (photoGate.ts).
  if (resolved.view.kind === 'photo' && !recipePhotoOn(location)) {
    return <Navigate to={RECIPES_PATH} replace state={KEEP_FOCUS} />;
  }
  return <RecipesLayout view={resolved.view} />;
}

function RecipesLayout({ view }: { view: ShownView }) {
  const { t } = useT();
  const { canManage } = useSession();
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const split = useMediaQuery(SPLIT_QUERY);
  const handBack = useHandBackState();
  const gearNode = useCallback((node: HTMLButtonElement | null) => { handBack.register(SETTINGS_OPENER, node); }, [handBack]);
  // The recipes this phone's own screens are deleting (recipeDeletions.ts).
  const deletions = useMemo(createRecipeDeletions, []);

  // ⚠️ THE CATALOGUE OWNS THE SCROLL for the moves inside itself (shell/scrollArea.tsx), because its
  // list and its recipes are separate addresses: the shell's reset to the top at every address would
  // send the list back to the top at each recipe on the split, and bring Back on a phone to the top of
  // the list while the focus went to a row far below. The effects below handle every move.
  const scrollArea = useOwnScrollArea();
  // Where the list was scrolled to when a recipe opened over it on a phone, until Back restores it.
  const listTop = useRef<number | null>(null);
  const detail = useRef<HTMLDivElement>(null);

  // Where a recipe was when its label opened, until the move after Back (recipeReturn.ts).
  // Back (a POP) from Food cost brings the place written before the trip, which the section that wrote it took away with it.
  const arrivedBy = useNavigationType();
  const place = useRef<Place | null>(arrivedBy === 'POP' ? carriedPlace() : null);
  // The gap rows tapped on the way (recipeReturn.ts `rememberGap`); Back from Suppliers brings the stack written before the trip.
  const gaps = useRef<readonly GapPlace[]>(arrivedBy === 'POP' ? carriedGaps() : []);
  useEffect(() => { forgetCarriedPlace(); forgetCarriedGaps(); }, []);
  // ⚠️ A gap row has taken the focus on a return (the gap stack has no `place` to carry the flag): the recipe screen must not move it to
  // its title. Cleared at every move, so it only ever speaks for the move that set it.
  const gapDelivered = useRef(false);
  // The recipe's Food cost card button (recipeReturn.registerCostCard): it gets the focus back when the sheet closes.
  const costCard = useRef<HTMLElement | null>(null);
  // This move opened or closed (or moved inside) the recipe's Food cost sheet: the recipe is mounted under it and nothing of it moves.
  const sheetMove = useRef(false);
  const recipeReturn = useMemo<RecipeReturn>(() => ({
    remember(recipeId, origin = 'label', trip) {
      place.current = { id: recipeId, origin, area: scrollArea()?.scrollTop ?? null, detail: detail.current?.scrollTop ?? null, delivered: false, ...(trip === undefined ? {} : { trip }) };
      // Orders is another SECTION: this one is unmounted while the person is there. Food cost is not one any more — the recipe's cost screens
      // are drawn inside this section (step A, 28 Nov 2026) — so its place stays here.
      if (origin === 'order') carryPlace(place.current);
    },
    rememberGap(recipeId, row, carry) {
      // This recipe's own earlier entry (and anything deeper) is stale: its row is the one tapped now.
      const at = gaps.current.findIndex(entry => entry.id === recipeId);
      const kept = at < 0 ? gaps.current : gaps.current.slice(0, at);
      gaps.current = [...kept, { id: recipeId, row, area: scrollArea()?.scrollTop ?? null, detail: detail.current?.scrollTop ?? null }];
      if (carry) carryGaps(gaps.current);
    },
    pendingGap: recipeId => gaps.current.find(entry => entry.id === recipeId)?.row ?? null,
    registerCostCard(node) { costCard.current = node; },
    focusCostCard() { costCard.current?.focus({ preventScroll: true }); },
    pendingOrder: recipeId => (place.current !== null && place.current.id === recipeId && place.current.origin === 'order' ? place.current.trip ?? null : null),
    restoreScroll(recipeId) {
      const written = place.current !== null && place.current.id === recipeId ? place.current : gaps.current.find(entry => entry.id === recipeId) ?? null;
      if (written === null) return;
      const area = scrollArea();
      if (area !== null && written.area !== null) area.scrollTop = written.area;
      if (detail.current !== null && written.detail !== null) detail.current.scrollTop = written.detail;
    },
    pending: recipeId => place.current !== null && place.current.id === recipeId && place.current.origin === 'label',
    pendingEdit: recipeId => place.current !== null && place.current.id === recipeId && place.current.origin === 'edit',
    pendingDuplicate: recipeId => place.current !== null && place.current.id === recipeId && place.current.origin === 'duplicate',
    pendingSteps: recipeId => place.current !== null && place.current.id === recipeId && place.current.origin === 'steps',
    pendingMix: recipeId => place.current !== null && place.current.id === recipeId && place.current.origin === 'mix',
    markDelivered() {
      if (place.current !== null) place.current.delivered = true;
      gapDelivered.current = true;
    },
    wasDelivered: () => place.current?.delivered === true || gapDelivered.current,
  }), [scrollArea]);
  // Set by the scroll effect below for the detail effect after it: this move is Back from a label (or the editor) to its recipe.
  const backFromLabel = useRef<Place | null>(null);

  // A recipe opens one level down, so Back steps up to the list. On the split, with a recipe already
  // open beside the list, picking another is lateral and replaces it — and keeps whatever the entry it
  // replaces knew about where Back goes.
  const openRecipe = (id: string) => {
    handBack.expect(recipeOpener(id));
    if (split && view.kind !== 'list') {
      void navigate(recipePath(id), { replace: true, state: cameFromList(state) ? FROM_LIST : KEEP_FOCUS });
    } else {
      // On a phone the list is hidden behind the recipe, and the page shrinks to it: the place in the
      // list is written down now, while the list is what is on screen.
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(recipePath(id), { state: FROM_LIST });
    }
  };

  // The Allergen sheet opens one level down, from the door at the foot of the list. On the split it takes the right-hand
  // pane (the list stays beside it); with a recipe already open there, picking it is lateral and replaces the recipe.
  const openSheet = () => {
    if (view.kind === 'allergens') return;
    handBack.expect(ALLERGENS_OPENER);
    if (split && view.kind !== 'list') {
      void navigate(ALLERGENS_PATH, { replace: true, state: cameFromList(state) ? FROM_LIST : KEEP_FOCUS });
    } else {
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(ALLERGENS_PATH, { state: FROM_LIST });
    }
  };

  // A new recipe opens the same way as the sheet: one level down, in the right-hand pane on the split.
  const openNew = () => {
    if (view.kind === 'new') return;
    handBack.expect(NEW_OPENER);
    if (split && view.kind !== 'list') {
      void navigate(NEW_PATH, { replace: true, state: cameFromList(state) ? FROM_LIST : KEEP_FOCUS });
    } else {
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(NEW_PATH, { state: FROM_LIST });
    }
  };

  // The label Settings open the same way as the sheet: one level down, in the right-hand pane on the split.
  const openSettings = () => {
    if (view.kind === 'settings') return;
    handBack.expect(SETTINGS_OPENER);
    if (split && view.kind !== 'list') {
      void navigate(SETTINGS_PATH, { replace: true, state: cameFromList(state) ? FROM_LIST : KEEP_FOCUS });
    } else {
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(SETTINGS_PATH, { state: FROM_LIST });
    }
  };

  // The HACCP list opens the same way as the sheet: one level below the list, in the right-hand pane on the split.
  const openHaccp = () => {
    if (view.kind === 'haccp') return;
    handBack.expect(HACCP_OPENER);
    if (split && view.kind !== 'list') {
      void navigate(HACCP_PATH, { replace: true, state: cameFromList(state) ? FROM_LIST : KEEP_FOCUS });
    } else {
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(HACCP_PATH, { state: FROM_LIST });
    }
  };

  // The ingredient book (14 Nov 2026) opens the same way as the HACCP list: one level below the list, in the right-hand pane on the
  // split.
  const openIngredients = () => {
    if (view.kind === 'ingredients') return;
    handBack.expect(INGREDIENTS_OPENER);
    // ⚠️ A RECIPE OPENED FROM THE BOOK is one entry above the book: the door steps back to it rather than replacing the recipe with a
    // second copy of the book, which would leave [list, book, book] and a Back that seems to do nothing.
    if (view.kind === 'recipe' && cameFromIngredients(state)) {
      void navigate(-1);
      return;
    }
    if (split && view.kind !== 'list') {
      void navigate(INGREDIENTS_PATH, { replace: true, state: cameFromList(state) ? FROM_LIST : KEEP_FOCUS });
    } else {
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(INGREDIENTS_PATH, { state: FROM_LIST });
    }
  };

  // A recipe link of the ingredient book opens that recipe one level down, ALWAYS as a new entry, so Back returns to the book with
  // the same ingredient open and the focus owed to that link (the recipe's own Back expects it again, RecipesDetail).
  const openFromIngredients = (ingredientId: string, recipeId: string) => {
    const opener = ingredientUseOpener(ingredientId, recipeId);
    handBack.expect(opener);
    void navigate(recipePath(recipeId), { state: fromIngredients(opener) });
  };

  // A row of the HACCP list opens that recipe's HACCP label one level down, ALWAYS as a new entry, so Back returns to the list
  // and the focus is owed to that row.
  const openFromHaccp = (id: string) => {
    handBack.expect(haccpRowOpener(id));
    void navigate(haccpPath(id), { state: FROM_HACCP });
  };

  // A row of the sheet opens its recipe one level down, ALWAYS as a new entry, so Back returns to the sheet.
  const openFromSheet = (id: string) => {
    void navigate(recipePath(id), { state: FROM_SHEET });
  };

  // Where the scroll area goes at every move inside the section. Before the hand-back below, so the
  // place is back when the row takes the focus: focusing a row that is in view scrolls nothing.
  //  - On the split the list keeps its place (the right-hand side starts at its own top, below).
  //  - On a phone, Back to the list restores the place written down when a recipe opened; any other
  //    move is a new screen and starts at the top.
  //  - The first render does nothing: the shell reset the area when the section was entered.
  const shown = useRef<{ pathname: string; kind: ShownView['kind']; id: string | null } | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { pathname, kind: view.kind, id: 'id' in view ? view.id : null };
    gapDelivered.current = false;
    const area = scrollArea();
    // The same address twice is StrictMode running the effect again, not a move.
    backFromLabel.current = null;
    sheetMove.current = false;
    if (before === null || before.pathname === pathname) return;
    // ⚠️ THE FOOD COST SHEET IS A MODAL OVER THE RECIPE (step B1): opening it, switching its card, its editor, closing it — none of these moves the
    // recipe's scroll, the list's place, the written places or the gap stack.
    const nowId = 'id' in view ? view.id : null;
    if ((before.kind === 'recipe' || before.kind === 'cost') && (view.kind === 'recipe' || view.kind === 'cost') && before.id === nowId) {
      sheetMove.current = true;
      return;
    }
    // Back from a label (or an editor) to its recipe keeps the place written down when it opened. Any other move forgets it
    // (the opening move itself, recipe → label or recipe → editor, is the one that must not).
    const written = place.current;
    // ⚠️ THE GAP STACK: a recipe opened afresh (any move but Back) has no gap row owed, and neither has anything deeper; Back to a recipe
    // drops what was opened above it (a sub-recipe's own gap); the list drops all. A stale entry must never fire on a later, unrelated open.
    if (view.kind === 'list') {
      gaps.current = [];
    } else if (view.kind === 'recipe') {
      const at = gaps.current.findIndex(entry => entry.id === view.id);
      if (at >= 0) gaps.current = gaps.current.slice(0, arrivedBy === 'POP' ? at + 1 : at);
    }
    const returning = (before.kind === 'label' || before.kind === 'new' || before.kind === 'edit' || before.kind === 'steps' || before.kind === 'mix') && view.kind === 'recipe' && written !== null && written.id === view.id;
    if (returning) backFromLabel.current = written;
    else if (view.kind !== 'label' && view.kind !== 'new' && view.kind !== 'edit' && view.kind !== 'steps' && view.kind !== 'mix') place.current = null;
    if (area === null) return;
    if (split) {
      listTop.current = null;
    } else if (returning && written.area !== null) {
      area.scrollTop = written.area;
    } else if (view.kind === 'list' && before.kind !== 'list' && listTop.current !== null) {
      area.scrollTop = listTop.current;
      listTop.current = null;
    } else {
      area.scrollTop = 0;
    }
  }, [pathname]);

  // Back out of a recipe (its own Back, or the phone's back gesture): the row that opened it takes
  // the focus, once the list is on screen again (on a phone it was hidden behind the recipe, not
  // unmounted).
  // The same from a recipe that was opened from a row of the Allergen sheet: the sheet comes back, and its row is owed it.
  const lastKind = useRef(view.kind);
  useLayoutEffect(() => {
    const before = lastKind.current;
    lastKind.current = view.kind;
    // The sheet closed: the focus goes back to the card's button that opened it.
    if (before === 'cost' && view.kind === 'recipe') recipeReturn.focusCostCard();
    if (view.kind === 'list' || (view.kind === 'allergens' && before === 'recipe') || (view.kind === 'haccp' && before === 'haccpLabel')
      || (view.kind === 'ingredients' && before === 'recipe')) handBack.deliver();
  }, [view.kind, handBack, recipeReturn]);

  // On the split the right-hand side scrolls on its own (RecipesSection.module.css), and it stays
  // mounted from one recipe to the next: another recipe starts at its top instead of where the last
  // one was left. On a phone it is not a scroll area and this is a no-op.
  useLayoutEffect(() => {
    if (sheetMove.current) return;
    if (detail.current) detail.current.scrollTop = backFromLabel.current?.detail ?? 0;
  }, [pathname]);

  return (
    <HandBackProvider value={handBack}>
      <RecipeReturnProvider value={recipeReturn}>
      <RecipeDeletionsProvider value={deletions}>
      <Page
        title={t('section.recipes')}
      // ⚠️ THE GEAR EXISTS ONLY FOR WHOEVER RUNS THE PLACE (owner or manager): a screen of switches that an employee could not save would be
      // worse than no screen. The address is checked again by the section, and the rules are the real guard. `null` keeps the title row
      // one white band either way.
      gear={canManage && (split || view.kind === 'list') ? <SettingsGear ref={gearNode} aria-current={view.kind === 'settings' ? 'true' : undefined} onPress={openSettings} /> : null}
      >
        {/* A mix left unfinished is offered back once per opening, when the list is what is on screen. */}
        {view.kind === 'list' ? <ResumeOffer /> : null}
        <div className={styles.layout} data-view={view.kind === 'list' ? 'list' : view.kind === 'mix' ? 'run' : 'detail'}>
          <div className={styles.list}>
            <PartBoundary>
              <RecipesList
                openRecipeId={view.kind === 'recipe' || view.kind === 'label' || view.kind === 'edit' || view.kind === 'steps' || view.kind === 'mix' || view.kind === 'cost' ? view.id : null}
                split={split}
                onOpenRecipe={openRecipe}
                sheetOpen={view.kind === 'allergens'}
                onOpenSheet={openSheet}
                haccpOpen={view.kind === 'haccp'}
                onOpenHaccp={openHaccp}
                ingredientsOpen={view.kind === 'ingredients'}
                onOpenIngredients={openIngredients}
                newOpen={view.kind === 'new'}
                onNew={openNew}
              />
            </PartBoundary>
          </div>
          <div ref={detail} className={styles.detail}>
            <PartBoundary resetKey={pathname}>
              <RecipesDetail view={view} onOpenFromSheet={openFromSheet} onOpenFromHaccp={openFromHaccp} onOpenFromIngredients={openFromIngredients} />
            </PartBoundary>
          </div>
        </div>
      </Page>
      </RecipeDeletionsProvider>
      </RecipeReturnProvider>
    </HandBackProvider>
  );
}
