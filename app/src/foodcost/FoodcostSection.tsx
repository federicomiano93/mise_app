import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useNavigationType } from 'react-router';
import { PartBoundary } from '../errors/PartBoundary';
import { useT } from '../i18n/useT';
import { KEEP_FOCUS, Page } from '../shell/Page';
import { useOwnScrollArea } from '../shell/scrollArea';
import { SettingsGear } from '../shell/SettingsGear';
import { useSession } from '../session/SessionContext';
import { SPLIT_QUERY } from '../ui/split';
import { StatusMessageProvider, useStatusMessage } from '../ui/StatusMessage';
import { useMediaQuery } from '../ui/useMediaQuery';
import { FoodcostProvider, useFoodcostStore } from './FoodcostContext';
import { FoodcostDetail } from './FoodcostDetail';
import { FoodcostList } from './FoodcostList';
import { messageText } from './foodcostMessages';
import { FROM_LIST, FROM_PRICES, ScrollTopContext, cameFromList, cameFromPrices } from './foodcostNav';
import { FOODCOST_PATH, expensesPath, isSheet, pricesPath, productPath, resolveFoodcostPath, settingsPath } from './foodcostPath';
import type { ShownView } from './foodcostPath';
import { FoodcostReturnProvider, carriedCard, carryCard, forgetCarriedCard } from './foodcostReturn';
import type { CardOpener, FoodcostReturn } from './foodcostReturn';
import { HandBackProvider, EXPENSES_OPENER, PRICES_OPENER, SETTINGS_OPENER, productOpener, useHandBackState } from './handBack';
import { ProductPreviewDialog } from './ProductPreviewDialog';
import { useMayOpenExpenses } from './useMayOpenExpenses';
import styles from './FoodcostSection.module.css';

// Food cost: the products worst food cost first and, beside them from 1000px, the chosen product,
// its margin history or Settings. Loaded only when somebody opens it (shell/sectionScreens.ts), and
// only for a person the venue shows it to (SectionRoute).
//
// Its data lives exactly as long as it is on screen: FoodcostProvider starts the listeners on mount
// and stops them on unmount (P14). A write already in the air is not cut short by that: Firestore
// finishes it, and the marker of FoodcostProvider keeps the app from reloading while it is.
export default function FoodcostSection() {
  return (
    <FoodcostProvider>
      <StatusMessageProvider>
        <StoreMessages />
        <FoodcostScreen />
      </StatusMessageProvider>
    </FoodcostProvider>
  );
}

// What the store reports (a refused save, a broken stream) goes to the status message.
function StoreMessages() {
  const { t } = useT();
  const store = useFoodcostStore();
  const say = useStatusMessage();
  useEffect(() => store.onMessage(message => { say(messageText(t, message)); }), [store, say, t]);
  return null;
}

function FoodcostScreen() {
  const { pathname, search, state } = useLocation();
  const navigationType = useNavigationType();
  // The address as it is written, not React Router's «*»: a product id is split before it is
  // decoded (foodcostPath.ts). A query that used to say a recipe sent us here is a redirect now.
  const resolved = resolveFoodcostPath(pathname.slice(FOODCOST_PATH.length), search);

  // ⚠️ THE REDIRECT MUST KEEP THE MEANING OF THE MOVE THAT CAUSED IT (see StocktakeSection): on a
  // POP the app is arranging itself, so KEEP_FOCUS; on any other move the state of the address being
  // replaced is passed on.
  if ('redirect' in resolved) {
    return <Navigate to={resolved.redirect} replace state={navigationType === 'POP' ? KEEP_FOCUS : state} />;
  }
  return <GatedLayout view={resolved.view} state={state} navigationType={navigationType} />;
}

// The costs register is for whoever runs the place in an Italian venue (the rules read it for nobody else): anybody else who opens its
// address is sent to the list, never to a page that could only say «could not be read».
function GatedLayout({ view, state, navigationType }: { view: ShownView; state: unknown; navigationType: string }) {
  const may = useMayOpenExpenses();
  if (view.kind === 'expenses' && !may) {
    return <Navigate to={FOODCOST_PATH} replace state={navigationType === 'POP' ? KEEP_FOCUS : state} />;
  }
  return <FoodcostLayout view={view} />;
}

function FoodcostLayout({ view }: { view: ShownView }) {
  const { t } = useT();
  const navigate = useNavigate();
  const { pathname, search, state } = useLocation();
  // One move of the section is a new pathname OR a new query.
  // ⚠️ The prices sheet writes its filters in the query with a replace: typing is not a move (no scroll reset, no fresh boundary).
  const place = isSheet(view) ? pathname : pathname + search;
  const split = useMediaQuery(SPLIT_QUERY);
  const handBack = useHandBackState();
  const { canManage } = useSession();
  const gearNode = useCallback((node: HTMLButtonElement | null) => { handBack.register(SETTINGS_OPENER, node); }, [handBack]);

  // ⚠️ FOOD COST OWNS THE SCROLL for the moves inside itself (shell/scrollArea.tsx), because its
  // list and its screens are separate addresses: the shell's reset to the top at every address
  // sent the list back to the top at each product on the split, and brought Back on a phone to the
  // top of the list while the focus went to a row far below. The effects below handle every move.
  const scrollArea = useOwnScrollArea();
  // Where the list was scrolled to when a screen opened over it on a phone, until Back restores it.
  const listTop = useRef<number | null>(null);
  // The same for the prices sheet (a push to a product, on a phone and on the split).
  const pricesTop = useRef<number | null>(null);

  // A product, a new product or Settings opens one level down, so Back steps up to the list. On the
  // split, with something already open beside the list, picking another is lateral and replaces it
  // — and keeps whatever the entry it replaces knew about where Back goes.
  const openScreen = (to: string, extra: object = {}) => {
    // «Overview» is a screen of its own, not a detail beside the list: a product opened from it is one level down (a push), so
    // Back — the card's and the browser's — returns to the sheet with its filters, on the split too.
    if (split && view.kind !== 'list' && !isSheet(view)) {
      void navigate(to, { replace: true, state: { ...(cameFromList(state) ? FROM_LIST : KEEP_FOCUS), ...(cameFromPrices(state) ? FROM_PRICES : {}), ...extra } });
    } else {
      // On a phone the list is hidden behind what opens, and the page shrinks to it: the place in
      // the list is written down now, while the list is what is on screen.
      if (!split && view.kind === 'list') listTop.current = scrollArea()?.scrollTop ?? null;
      if (view.kind === 'prices') pricesTop.current = scrollArea()?.scrollTop ?? null;
      void navigate(to, { state: { ...FROM_LIST, ...extra } });
    }
  };
  const goToProduct = (id: string) => {
    handBack.expect(productOpener(id));
    openScreen(productPath(id));
  };
  // ⚠️ ON A PHONE A TAP ON A ROW SHOWS THE PREVIEW FIRST (Federico, 7 Nov 2026), in a dialog whose main button opens the card; from 1000px
  // the card opens beside the list as it always did (the pane IS the preview there). Same breakpoint as the split itself.
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewing = !split && view.kind === 'list' ? previewId : null;
  // The page moved on (Back, a rotation to the split, another address): the preview is over, not waiting to come back.
  useEffect(() => {
    if (previewing === null && previewId !== null) setPreviewId(null);
  }, [previewing, previewId]);
  const openProduct = (id: string) => {
    if (split) { goToProduct(id); return; }
    handBack.expect(productOpener(id));
    setPreviewId(id);
  };
  // «Close»: the row that opened the preview takes the focus again (or «Overview» if it is gone), once the dialog has gone —
  // a focus given while the dialog still holds it would be pulled back into it.
  const closed = useRef(false);
  const closePreview = () => {
    closed.current = true;
    setPreviewId(null);
  };
  useEffect(() => {
    if (previewing === null && closed.current) {
      closed.current = false;
      handBack.deliver();
    }
  }, [previewing, handBack]);
  const openPrices = () => {
    // ⚠️ A product opened FROM the sheet has the sheet right behind it, filters and all: step back to it, never add or replace an entry
    // (a replace would leave the sheet twice in the history, the second one bare).
    if (cameFromPrices(state) && (view.kind === 'product' || view.kind === 'history')) {
      handBack.expect(productOpener(view.id));
      handBack.viaPrices();
      void navigate(-1);
      return;
    }
    handBack.expect(PRICES_OPENER);
    openScreen(pricesPath);
  };
  // A row of the prices sheet opens the product's card at once (no preview dialog: the sheet is the overview).
  const openPricedProduct = (id: string) => {
    handBack.expect(productOpener(id));
    handBack.viaPrices();
    openScreen(productPath(id), FROM_PRICES);
  };
  const openExpenses = () => {
    handBack.expect(EXPENSES_OPENER);
    openScreen(expensesPath);
  };
  const openSettings = () => {
    // The gear of the Settings view itself (on the split): already here, nothing to open.
    if (view.kind === 'settings') return;
    handBack.expect(SETTINGS_OPENER);
    openScreen(settingsPath);
  };

  // Where the scroll area goes at every move inside the section. Before the hand-back below, so
  // the place is back when the row's button takes the focus: focusing a row that is in view
  // scrolls nothing.
  //  - On the split the list keeps its place (the right-hand side starts at its own top, below).
  //  - On a phone, Back to the list restores the place written down when a screen opened; any
  //    other move is a new screen and starts at the top.
  //  - The first render does nothing: the shell reset the area when the section was entered.
  const shown = useRef<{ place: string; kind: ShownView['kind'] } | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { place, kind: view.kind };
    const area = scrollArea();
    // The same address twice is StrictMode running the effect again, not a move.
    if (before === null || before.place === place || area === null) return;
    if (view.kind === 'expenses') {
      area.scrollTop = 0;
    } else if (view.kind === 'prices') {
      // Back to the sheet finds its place again; arriving from the list starts at the top.
      area.scrollTop = before.kind !== 'prices' && pricesTop.current !== null ? pricesTop.current : 0;
      pricesTop.current = null;
    } else if (before.kind === 'prices' && split && view.kind !== 'list') {
      // A product opened from the sheet on the split starts at its own top.
      area.scrollTop = 0;
    } else if (split) {
      listTop.current = null;
    } else if (view.kind === 'list' && before.kind !== 'list' && listTop.current !== null) {
      area.scrollTop = listTop.current;
      listTop.current = null;
    } else {
      area.scrollTop = 0;
    }
  }, [place]);

  // Back out of a screen (its own Back, or the phone's back gesture): the button that opened it
  // takes the focus, once the list is on screen again (on a phone it was hidden behind the screen,
  // not unmounted).
  useLayoutEffect(() => {
    if (view.kind === 'list') handBack.deliver();
    else if (view.kind === 'prices') handBack.deliver(true);
  }, [view.kind, handBack]);

  // On the split the right-hand side scrolls on its own (FoodcostSection.module.css), and it stays
  // mounted from one product to the next: another screen starts at its top instead of where the
  // last one was left. On a phone it is not a scroll area and this is a no-op.
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (detail.current) detail.current.scrollTop = 0;
  }, [place]);

  // ⚠️ BACK FROM THE RICETTARIO (step B2, foodcostReturn.ts): «Edit in Recipes» and «Open the recipe» on a card leave this section, which is unmounted
  // while the person is there. The place is written down when the button is pressed; this section reads it ONCE, if it opens on that very card,
  // and the card (ProductRead) asks for the scroll and the focus when it is drawn. Anything written for another address is forgotten.
  const [comingBack] = useState(() => {
    const place = carriedCard();
    return place !== null && view.kind === 'product' && place.id === view.id ? place : null;
  });
  const pendingReturn = useRef(comingBack);
  useEffect(() => { forgetCarriedCard(); }, []);
  // ⚠️ A PLACE LEFT PENDING: the person left the card (or opened another) before it drew — nothing is owed to it any more, and the next
  // card drawn must not be handed a scroll and a focus written for this one.
  const openCardId = view.kind === 'product' ? view.id : null;
  useEffect(() => {
    if (pendingReturn.current !== null && pendingReturn.current.id !== openCardId) pendingReturn.current = null;
  }, [openCardId]);
  const openerButtons = useRef(new Map<CardOpener, HTMLElement>());
  const cardReturn = useMemo<FoodcostReturn>(() => ({
    remember(id, opener) {
      carryCard({ id, opener, area: scrollArea()?.scrollTop ?? null, detail: detail.current?.scrollTop ?? null, list: listTop.current });
    },
    register(opener, node) {
      if (node) openerButtons.current.set(opener, node);
      else openerButtons.current.delete(opener);
    },
    returningTo: id => pendingReturn.current !== null && pendingReturn.current.id === id,
    arrived(id, fallback) {
      const place = pendingReturn.current;
      if (place === null || place.id !== id) return;
      pendingReturn.current = null;
      // The shell resets its scroll area at the section's entry, in an effect that may run after this one: the place is put back twice.
      // ⚠️ ONLY WHILE A CARD IS STILL SHOWN: a card found deleted leaves for the list at once, and the second put-back (the card's scroll,
      // 0 when it was opened from the top) would land on the list after the list's own restore and send it to the top.
      const restore = () => {
        if (shown.current !== null && shown.current.kind !== 'product') return;
        const area = scrollArea();
        if (area !== null && place.area !== null) area.scrollTop = place.area;
        if (detail.current !== null && place.detail !== null) detail.current.scrollTop = place.detail;
      };
      restore();
      requestAnimationFrame(restore);
      // The list behind the card on a phone comes back to where it was when the card was opened.
      listTop.current = place.list;
      (openerButtons.current.get(place.opener) ?? fallback?.() ?? null)?.focus({ preventScroll: true });
    },
  }), [scrollArea]);

  // Read to form and back change no address, so the effects above never see them: the product's screen asks for the top itself.
  // On a phone the page scrolls (the shell's area); on the split only the right-hand side does, and the list keeps its place.
  const scrollToTop = () => {
    if (!split) {
      const area = scrollArea();
      if (area !== null) area.scrollTop = 0;
    }
    if (detail.current) detail.current.scrollTop = 0;
  };

  return (
    <HandBackProvider value={handBack}>
      <FoodcostReturnProvider value={cardReturn}>
      <ScrollTopContext value={scrollToTop}>
      <Page
        title={t('section.foodcost')}
        // ⚠️ THE GEAR IS DRAWN ONLY FOR WHOEVER RUNS THE PLACE (`canManage`): Settings holds a wage figure. The session is known before
        // this screen exists (SectionRoute), so it is never drawn and then taken away. `null` keeps the title row one white band either way.
        // On a phone the gear is the LIST's: a detail fills the page and has its own Back (on the split it stays on every view).
        gear={canManage && !isSheet(view) && (split || view.kind === 'list') ? <SettingsGear ref={gearNode} aria-current={view.kind === 'settings' ? 'true' : undefined} onPress={openSettings} /> : null}
      >
        <div className={styles.layout} data-view={view.kind === 'list' ? 'list' : isSheet(view) ? 'prices' : 'detail'}>
          <div className={styles.list}>
            <PartBoundary>
              <FoodcostList
                openProductId={view.kind === 'product' || view.kind === 'history' ? view.id : null}
                onOpenProduct={openProduct}
                onOpenPrices={openPrices}
                onOpenExpenses={openExpenses}
              />
            </PartBoundary>
          </div>
          <div ref={detail} className={styles.detail}>
            <PartBoundary resetKey={place}>
              <FoodcostDetail view={view} onOpenProduct={openPricedProduct} />
            </PartBoundary>
          </div>
        </div>
        {previewing === null ? null : (
          // Keyed on the product: a panel that failed to draw must not stay failed for the next row tapped.
          <PartBoundary resetKey={previewing}>
            <ProductPreviewDialog
              id={previewing}
              onOpen={() => { setPreviewId(null); goToProduct(previewing); }}
              onClose={closePreview}
            />
          </PartBoundary>
        )}
      </Page>
      </ScrollTopContext>
      </FoodcostReturnProvider>
    </HandBackProvider>
  );
}
