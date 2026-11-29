import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Ref } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { cakeIdOfProduct } from '@mise/shared/cake-model';
import { draftFromRecipe } from '@mise/shared/foodcost-model';
import type { Product } from '@mise/shared/foodcost-model';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { visibleSectionIds } from '../session/visibility';
import { sectionById } from '../shell/sections';
import { useOnline } from '../shell/useOnline';
import { FormBar } from '../ui/FormBar';
import { useStatusMessage } from '../ui/StatusMessage';
import { useFoodcost, useFoodcostStore } from './FoodcostContext';
import { useCopyWait } from './copyWait';
import { ScrollTopContext, wantsTitleFocus } from './foodcostNav';
import { useFoodcostReturn } from './foodcostReturn';
import { ProductForm } from './ProductForm';
import { recipesOnLinesHere, waitsForTables } from './productEditorModel';
import { cameFromFirstSave, useAfterFirstSave, useProductRoutes } from './productRoutes';
import { ProductRead, summaryShows } from './ProductRead';
import { isOrphanCard, recipeOfCard } from './recipeOfCard';
import { useProductExit } from './useProductExit';
import styles from './ProductEditor.module.css';

// What is on screen for one product: its READ view or the FORM. `fromRead`: the form was opened with the pencil from the read view
// of the same product, so Back returns to it.
type Mode = { id: string | null; edit: boolean; fromRead: boolean };

// A NEW card the host (the Ricettario, step A) starts for a recipe: the recipe it is prefilled from, the id it saves under (`recipe-<rid>`,
// or null for a random one), the rule by which the draft gives way (the products now held make it a duplicate: `yields`, then `onYield`
// asks the host to decide again) and what the host does once the card is saved (`onCreated`; without it the card replaces the new-card
// address, as in Food cost).
export type NewCard = {
  recipeId: string;
  saveAs: string | null;
  yields: (products: readonly Product[]) => boolean;
  onYield?: () => void;
  onCreated?: (id: string) => void;
  // The fixed id turned out to be taken on the server: the host shows that card.
  onExists?: (id: string) => void;
};

// The product's own screen: a product by its address, or a new one.
//
// ⚠️ A PRODUCT OPENS TO READ (Federico, 7 Nov 2026; current app 18679a38): the summary and a closed «Full card» of plain text; the
// pencil turns the same product into the form, on a copy; Save returns to the read view of the saved product (a new one gets its
// own address), Back from a form opened by the pencil returns to the read view. A NEW product, and a product with nothing costed
// yet (there is no summary to read), open straight in the form, as in the current app. The choice is made ONCE per product on
// screen — the data arriving afterwards never swaps a form for a read view under somebody's fingers.
//
// ⚠️ THREE THINGS THIS FILE KEEPS FROM THE PLACEHOLDER IT REPLACED:
//  - a product address WAITS for the first answer of the server (`productsFromServer`) before it
//    says the product no longer exists — a local copy can be a stale partial one;
//  - the section does NOT remount this component when the split goes from one product to another
//    (that would take the focus off the row that was pressed), so it follows `id` itself: the form
//    below is keyed on the id, and a form copies its product once, when it mounts;
//  - Back hands the focus to the button that opened it (`handBack`).
//  - `viewOnly` (Food cost's own screen, step B2 of 29 Nov 2026): the card is ALWAYS the read view — no pencil, no lab mode, never the form, even with
//    nothing costed and even by its typed address — and it is edited in the Ricettario, which two buttons open (`bookRecipe`). A card with no recipe
//    left is an ORPHAN: «No recipe», and the only thing to do is Delete (whoever runs the place). The Ricettario's sheet never shows such a card, and
//    the editor's own specs draw the editor without `viewOnly`.
//  - hosted by the Ricettario (productRoutes.ts) it takes `newCard` for a new card made from a recipe and `focusTitle` (the host knows
//    whether this is a move forward, which gives the title the focus, or a Back, which gives it to the row that opened the screen).
export function ProductEditor({ id, newCard, focusTitle, form, viewOnly = false }: { id: string | null; newCard?: NewCard; focusTitle?: boolean; form?: boolean; viewOnly?: boolean }) {
  const routes = useProductRoutes();
  const { t } = useT();
  const { state, pathname, search } = useLocation();
  const navigate = useNavigate();
  const { products, productsFromServer, recipes, recipesFromServer, recipesFailed, recipesLoaded, ingredientsLoaded, tables } = useFoodcost();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const say = useStatusMessage();
  const { location, canManage, role } = useSession();
  const foodcostReturn = useFoodcostReturn();

  const product = id === null ? null : products.find(candidate => candidate.id === id) ?? null;

  // ⚠️ A CAKE'S OWN CARD (`cake-<id>`) IS NEVER EDITED HERE: Cakes writes the card and the cake in one batch, and a form here would
  // be overwritten by the next cake Save. It is the READ view for everybody (an employee too), with a link to the cake in Cakes —
  // built from the section's address and the shared id rule, since Food cost imports nothing from `cakes/`.
  const cakeId = cakeIdOfProduct(id);
  const cakeHref = cakeId === null ? null : `${sectionById('cakes').path}/${encodeURIComponent(cakeId)}`;

  // A NEW product opened from a recipe is prefilled from it (draftFromRecipe). ⚠️ It waits for the recipe
  // like a product address waits for its product: the recipe in the store's recipes, or the server's word
  // that there is none, or the deadline. A recipe still missing then is a plain empty new product.
  // ⚠️ AN ORPHAN (step B2): a card none of whose recipes exists any more. Nowhere could it still be edited, so Food cost shows it READ-ONLY
  // with «Delete» (managers): no form, no pencil, no lab mode. `orphanHere` (the phone's copy of the recipes) also keeps it from opening
  // as a form before the server has answered; `orphan` (the SERVER's word alone: a copy that lacks a recipe, or a stream that died, proves nothing) is what the screen SAYS and offers Delete on.
  const orphanHere = viewOnly && product !== null && cakeHref === null && recipesLoaded && isOrphanCard(product, recipes);
  const orphan = orphanHere && recipesFromServer;

  const draftFor = id === null ? newCard?.recipeId ?? null : null;
  const recipeHere = draftFor !== null && recipes[draftFor] !== undefined;

  // ⚠️ AN EXISTING PRODUCT OPENS ON THE SERVER'S WORD, NOT ON THE LOCAL COPY ALONE (review finding):
  // the form copies its product ONCE and Save writes it WHOLE, so a form opened from a copy a week
  // old would write last week's price and lines back over another phone's changes. It waits for the
  // server's first answer — or, with no signal (or none after COPY_WAIT_MS), opens what this phone has.
  const answered = useCopyWait(id === null ? draftFor === null || recipeHere || recipesFromServer : productsFromServer);
  // A product just saved from the form of a NEW one is on screen at once: it was written here, nothing older can be on this phone.
  // (Hosted by the Ricettario the editor can be drawn afresh at the card's new address: the address's state says it was just saved.)
  const [justSaved, setJustSaved] = useState<string | null>(() => (id !== null && cameFromFirstSave(state) ? id : null));
  // ⚠️ SAID ONCE: the mark is taken off the history entry as soon as it is read (the same address, the same state without it, a replace so
  // nothing moves), or a reload — which keeps the entry's state — would open the card read without waiting for the server's word.
  useEffect(() => {
    if (!cameFromFirstSave(state)) return;
    const { justSaved: _read, ...rest } = state as Record<string, unknown>;
    void navigate({ pathname, search }, { replace: true, state: { ...rest, keepFocus: true } });
  }, [cameFromFirstSave(state)]);
  // Another product picked (the split keeps this component): the one just saved is no longer forced to read when it comes back.
  // (Also New → Back: the id changes to anything but the product just saved.)
  const [lastId, setLastId] = useState<string | null>(id);
  if (id !== lastId) {
    setLastId(id);
    if (justSaved !== null && justSaved !== id) setJustSaved(null);
  }
  // ⚠️⚠️ A LEGACY PRODUCT WITH RECIPE LINES IS CONVERTED WITH THE RECIPES (code reviews, 11 Nov 2026), and this phone's copy of
  // them can be older than the server's: a recipe added since is missing — its line keeps its finished kilos and loses nothing —
  // and a loss changed since moves every raw weight. The FORM copies the product once and Save writes it: a wrong cost for ever
  // (the current app cannot correct it, the rules keep it off a model-3 product). So, once the recipes and the prices are in
  // (ingredientsLoaded already means with their prices):
  //  - the FORM opens on the SERVER'S word about the recipes — or, with no signal or a recipes stream that died, on the copy, but
  //    only when it holds every recipe on the product's lines (third review: a copy missing one, offline, would be saved as a
  //    line that loses nothing);
  //  - the READ view, which re-converts on every change and saves nothing, opens on the copy after COPY_WAIT_MS, its pencil held
  //    with a sentence saying why until the form may open. So a server that never answers (a Wi-Fi with no internet) still
  //    shows the product, and nobody edits it on a stale recipe. A recipes stream that died without one of the lines' recipes
  //    says so instead of «once they arrive»: nothing listens again until a new visit to Food cost (FoodcostContext).
  const online = useOnline();
  const recipesAnswered = useCopyWait(recipesFromServer);
  const waits = product !== null && waitsForTables(product);
  const tablesIn = recipesLoaded && ingredientsLoaded;
  const copyWillDo = (recipesFailed || !online) && product !== null && recipesOnLinesHere(product, recipes);
  const formTrusted = !waits || (tablesIn && (recipesFromServer || copyWillDo));
  const readable = !waits || (tablesIn && (formTrusted || recipesAnswered));
  const canOpen = product !== null && (answered || justSaved === id) && readable;
  const draftWaiting = draftFor !== null && !answered;
  // ⚠️ DECIDED ONCE: a recipe that arrives after the form opened plain must not swap the form for a
  // prefilled one (the key would change and what was typed would be lost).
  const [draftSeen, setDraftSeen] = useState<ReturnType<typeof draftFromRecipe> | undefined>(undefined);
  if (draftFor !== null && answered && draftSeen === undefined) setDraftSeen(draftFromRecipe(recipes[draftFor]));
  const draft = draftSeen ?? null;
  const afterFirstSave = useAfterFirstSave();

  // The id whose form has been shown. A product that leaves the list while its form is open (deleted
  // on another phone) keeps the form on screen: the form decides what to do about it, because only it
  // knows whether anything was typed.
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (canOpen && shownFor !== id) setShownFor(id);

  // Waiting for the server: neither the screen of a product nor the sentence that it is gone.
  const hasForm = id === null || canOpen || shownFor === id;

  // The last version of the product seen in the list: the read view of a product deleted elsewhere keeps drawing it while it says so.
  const [seen, setSeen] = useState<Product | null>(null);
  if (product !== null && product !== seen) setSeen(product);
  const lastSeen = product ?? (seen !== null && seen.id === id ? seen : null);

  // Read or form, decided once for the id on screen.
  const [chosen, setChosen] = useState<Mode | null>(null);
  // ⚠️ A PRODUCT JUST SAVED FROM THE FORM OF A NEW ONE is read even with nothing costed (the current app forces it): the id arrives
  // with the new address, a render after the save, and the choice made for "no id yet" must not decide for it.
  const mode: Mode | null = chosen !== null && chosen.id === id
    ? chosen
    : !hasForm ? null
      : justSaved !== null && justSaved === id ? { id, edit: false, fromRead: false }
        // A product whose form may not open yet is read, whatever it shows (above).
        : { id, edit: !viewOnly && cakeHref === null && !orphanHere && formTrusted && (id === null || (form !== undefined ? form : product === null || !summaryShows(product, tables))), fromRead: false };
  if (mode !== null && mode !== chosen) setChosen(mode);

  // The focus follows a switch the person made (the pencil, Save, Back from the form): to the new view's own title.
  const switched = useRef(false);
  const scrollToTop = useContext(ScrollTopContext);
  useEffect(() => {
    if (!switched.current) return;
    switched.current = false;
    // The other view starts at the top (the current app's swap()), whatever the one before was scrolled to.
    scrollToTop();
    title.current?.focus();
  }, [mode?.edit, mode?.id]);
  const edit = () => {
    if (viewOnly || product === null || !formTrusted || cakeHref !== null || orphanHere) return;
    // The Food cost sheet has an address for its editor: the form is a screen of its own, one level below the preview. Already AT that address
    // (a reload on it, the form not yet trusted: this is the read view standing in) the switch is made in place — no second entry for it.
    if (routes?.edit !== undefined && form !== true) { void navigate(routes.edit(product.id), { state: routes.below }); return; }
    switched.current = true;
    setChosen({ id, edit: true, fromRead: true });
  };
  const backToRead = () => {
    switched.current = true;
    setChosen({ id, edit: false, fromRead: false });
  };
  // Saved: the read view of the saved product takes the form's place. A new product has no address yet — it gets its own, replacing
  // the new-product entry, so Back still goes to the list and a reload comes back to the product.
  const saved = (savedId: string) => {
    switched.current = true;
    setJustSaved(savedId);
    if (id === null) afterFirstSave(savedId, newCard?.onCreated);
    // The sheet's editor is its own address: a Save steps back up to the preview, which shows the saved figures.
    else if (form !== undefined) leave();
    else setChosen({ id, edit: false, fromRead: false });
  };
  // ⚠️ A FIRST SAVE STILL IN THE AIR keeps a product that is missing from the list «loading», never «gone»: a stale snapshot (a cold
  // start queued one before the write) lacks it for a moment and the next one puts it back.
  const store = useFoodcostStore();
  const firstSave = id === null ? null : store.firstSave(id);
  const gone = !hasForm && product === null && productsFromServer && firstSave !== 'sending';

  // ⚠️ A FIRST SAVE REFUSED BEFORE ITS PRODUCT WAS EVER DRAWN (the store took it back, or the stream did, in the render between the
  // save and the new address): there is no read view to say so and nothing to wait for. The store has said «… wasn't saved»; the
  // person goes to the list, like the current app.
  const { leave } = useProductExit(id);
  const refusedBeforeShown = justSaved !== null && justSaved === id && !hasForm && product === null && firstSave === 'refused';
  const left = useRef(false);
  useEffect(() => {
    if (!refusedBeforeShown || left.current) return;
    left.current = true;
    leave();
  }, [refusedBeforeShown, leave]);
  // ⚠️ COMING BACK FROM THE RICETTARIO to a card that was deleted meanwhile (there, or on another phone): not «no longer exists» on a dead
  // end, but the list, with «Product deleted.» (the same word as a card deleted elsewhere while it is open).
  const comingBack = viewOnly && foodcostReturn.returningTo(id);
  const leftGone = useRef(false);
  useEffect(() => {
    if (!gone || !comingBack || leftGone.current || id === null) return;
    leftGone.current = true;
    foodcostReturn.arrived(id);
    say(t('fc.productDeleted'));
    leave();
  }, [gone, comingBack, id, foodcostReturn, say, t, leave]);
  const waiting = draftWaiting || (!hasForm && !gone) || (gone && comingBack);
  const shown = !waiting;

  // The Ricettario, for a card that has a recipe and a person who can open it: the two buttons of the read view (`bookRecipe`). Never for a cake's
  // card (Cakes), nor for a card nothing leads back from (an orphan); nobody who is not shown the Ricettario (the sales owner) has them.
  const mayOpenRecipes = useMemo(() => visibleSectionIds(location, canManage, role).has('recipes'), [location, canManage, role]);
  const bookRecipe = viewOnly && mayOpenRecipes && recipesLoaded && cakeHref === null && lastSeen !== null ? recipeOfCard(lastSeen, recipes) : null;

  // Opened from the list, the page does not move the focus (FROM_LIST): it goes to this title. Only
  // when the screen first appears — picking another product beside it (the split) keeps the focus on
  // the row that was pressed.
  useEffect(() => {
    // Not on the way back from the Ricettario: the button that was pressed there is owed the focus (foodcostReturn.ts).
    if (shown && (focusTitle ?? (wantsTitleFocus(state) && !comingBack))) title.current?.focus();
  }, [shown]);

  if (waiting) {
    return (
      <section className={styles.editor} aria-busy="true">
        <p className={styles.loading}>{t('session.loading')}</p>
      </section>
    );
  }

  if (gone) return <Gone titleId={titleId} titleRef={title} id={id} />;
  const draftNew = newCard !== undefined && draft !== null;

  if (mode !== null && !mode.edit && lastSeen !== null && id !== null) {
    return (
      <ProductRead
        key={id}
        id={id}
        product={lastSeen}
        gone={product === null}
        titleRef={title}
        onEdit={edit}
        editWaits={viewOnly || formTrusted ? null : recipesFailed ? 'failed' : 'coming'}
        cakeHref={cakeHref}
        orphan={orphan}
        viewOnly={viewOnly}
        bookRecipe={bookRecipe}
      />
    );
  }

  // A view-only card is never the form: what is left here (nothing, in practice) is the same wait as above.
  if (viewOnly) {
    return (
      <section className={styles.editor} aria-busy="true">
        <p className={styles.loading}>{t('session.loading')}</p>
      </section>
    );
  }

  return (
    <ProductForm
      key={id ?? `new:${draft?.components[0]?.recipeId ?? ''}`}
      id={id}
      product={product}
      draft={draft}
      titleRef={title}
      onSaved={saved}
      onBackToRead={mode?.fromRead ? backToRead : null}
      {...(newCard === undefined ? {} : {
        // A host's new card with no recipe to start from (the recipe turned out not to exist) is a plain new card with a random id.
        saveAs: draftNew ? newCard.saveAs : null,
        yields: draftNew ? newCard.yields : () => false,
        ...(newCard.onYield === undefined ? {} : { onYield: newCard.onYield }),
        ...(newCard.onExists === undefined ? {} : { onExists: newCard.onExists }),
      })}
    />
  );
}

// A product address whose product is not among the products, once the server has said so.
function Gone({ titleId, titleRef, id }: { titleId: string; titleRef: Ref<HTMLHeadingElement>; id: string | null }) {
  const { t } = useT();
  const { goBack } = useProductExit(id);
  return (
    <section className={styles.editor} aria-labelledby={titleId}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={goBack}
        title={t('fc.productGone')}
        titleId={titleId}
        titleRef={titleRef}
      />
    </section>
  );
}
