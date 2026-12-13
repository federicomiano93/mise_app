import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { BookOpen, Pencil } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { cardsUsing, currentProduct, labourBatchCost, productionCost, totalLabourBatchCost } from '@mise/shared/foodcost-model';
import type { CostTables, Product } from '@mise/shared/foodcost-model';
import { countryOf } from '@mise/shared/market';
import { FROM_FOODCOST_CARD, recipeAddress, recipeCostCardAddress, recipeCostEditAddress } from '@mise/shared/recipe-link';
import { useT } from '../i18n/useT';
import { KEEP_FOCUS } from '../shell/Page';
import { useSession } from '../session/SessionContext';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { useStatusMessage } from '../ui/StatusMessage';
import { useConfirm } from '../ui/useConfirm';
import { useFoodcost, useFoodcostStore } from './FoodcostContext';
import { CardSection, CardStack } from './CardSection';
import { useFoodcostReturn } from './foodcostReturn';
import type { CardOpener } from './foodcostReturn';
import { useOpenBelow, useProductRoutes } from './productRoutes';
import { LabEntry } from './lab/LabEntry';
import { clearDraft, labDraftKey } from './lab/labDraft';
import { LabMode } from './lab/LabMode';
import { PerKgBlock } from './PerKgBlock';
import { SemiCostBlock, UsedInBlock } from './SemiSections';
import { deleteQuestion } from './semiWords';
import { ProductActions } from './ProductActions';
import { SuggestedPrice } from './SuggestedPrice';
import { workingFrom } from './productEditorModel';
import { ProductSummary } from './ProductSummary';
import { ReadLabour, ReadMadeOf, ReadPackaging, ReadPrice, ReadProduct, ReadCooking, ReadResale, hasResale } from './ReadSections';
import { useCardCategories } from './useCardCategories';
import { useProductExit } from './useProductExit';
import shell from './ProductEditor.module.css';

type Props = {
  id: string;
  // The product as the list holds it now — or, once it has left the list, the last version seen (`gone`).
  product: Product;
  // The product was deleted elsewhere while this screen was open: say so and leave.
  gone: boolean;
  titleRef: Ref<HTMLHeadingElement>;
  // The pencil: the SAME product, as the form.
  onEdit: () => void;
  // The form may not open yet (a product saved before the switch, ProductEditor): the pencil is held and a sentence under the
  // name says why — 'coming' while the server's recipes may still arrive; 'failed' when the recipes stream died with a recipe of
  // the product's lines missing from this phone (only a new visit to Food cost listens again, so «once they arrive» would be a lie).
  editWaits?: 'coming' | 'failed' | null;
  // A cake's own card (its id starts with `cake-`): the address of its editor in Cakes. Set, the card is READ-ONLY here — no pencil,
  // no lab mode, no delete — and a band sends the person to Cakes, where the cake is changed. null: an ordinary card.
  cakeHref?: string | null;
  // An ORPHAN (step B2): no recipe of the card exists any more. Read-only like a cake's card — no pencil, no lab mode — saying «No recipe»; whoever
  // runs the place can still delete it.
  orphan?: boolean;
  // Food cost's own screen (step B2): nothing here edits the card — no pencil, no lab mode, no delete but an orphan's. Left out, the read view of the
  // Ricettario's sheet (and the editor's specs).
  viewOnly?: boolean;
  // The recipe this card is edited in, when the person may open the Ricettario: the two buttons «Edit in Recipes» and «Open the recipe». Food cost's
  // own screen only (`viewOnly`); null, none.
  bookRecipe?: string | null;
  // The Food cost sheet of a recipe adds its own rows: the other cards of the recipe above the summary, «+ New card» at the foot.
  above?: ReactNode;
  foot?: ReactNode;
};

// Whether the summary has anything to show: something is costed. A fault in the cost model counts as «nothing».
export function summaryShows(product: unknown, tables: CostTables): boolean {
  try {
    return productionCost(product, tables).batchCost !== null;
  } catch {
    return false;
  }
}

// A product opened to READ (Federico, 7 Nov 2026; current app 18679a38): the summary, then the sections — Product, Made of, Baking,
// Packaging, Work, Price — as plain text, then a closed «Cost breakdown»; the pencil in the bar turns the same product into the form.
// Since 11 Nov 2026 there is no «Full card» box around them: every section sits right under the summary, and each explains itself
// behind its «?».
//
// ⚠️ IT FOLLOWS THE STORED PRODUCT, LIVE (f8770132): a read view holds nothing typed, so a price, a recipe or the product itself
// changing elsewhere simply redraws it — no copy, no question. A product deleted elsewhere closes it, on a phone and on the
// split alike.
// ⚠️ NOTHING IN IT IS A CONTROL BUT THE BAR'S BUTTONS, THE «?» OF EACH SECTION, «DETAILS», «WHICH?», «COST BREAKDOWN», HISTORY AND
// DELETE: a box sneaking in would be a form that looks like text.
export function ProductRead({ id, product: stored, gone, titleRef, onEdit, editWaits = null, cakeHref = null, orphan = false, viewOnly = false, bookRecipe = null, above = null, foot = null }: Props) {
  const { t } = useT();
  const store = useFoodcostStore();
  const snap = useFoodcost();
  const cardCategories = useCardCategories();
  const { canManage, location, locationId } = useSession();
  const say = useStatusMessage();
  const [confirm, confirmDialog] = useConfirm();
  // Lab mode on screen (Food cost plan step 5). It opens from the SAVED product, so the read view — which holds no edits — is its only door.
  const [labOpen, setLabOpen] = useState(false);
  const { leave, goBack } = useProductExit(id);
  // ⚠️ DRAWN IN THE RICETTARIO'S FOOD COST SHEET (productRoutes.ts): its bar closes the sheet and says «Edit» in words, and there is no delete here —
  // that is the editor's, at its foot.
  const hosted = useProductRoutes() !== null;
  const titleId = useId();
  const waitId = useId();
  const country = countryOf(location);
  const waitNote = editWaits === 'failed' ? t('fc.editRecipesFailed') : editWaits === 'coming' ? t('fc.editWaitsForRecipes') : '';

  // ⚠️ THE CURRENT PRODUCT (model 3): one saved before holds finished kilos on its recipe lines; every section below reads the
  // converted one, so the lines show raw kilos, as the form will after the pencil. ProductEditor opens it only on recipes and
  // prices it can trust (waitsForTables).
  const product = useMemo(() => currentProduct(stored, snap.tables) ?? stored, [stored, snap.tables]);
  // The product as the form would open it: it gives each line the name and the note the form shows under it.
  const working = useMemo(() => workingFrom(product, country), [product, country]);
  const loaded = { recipes: snap.recipesLoaded, ingredients: snap.ingredientsLoaded, products: snap.productsLoaded };
  const semiCard = product.kind === 'semi';
  // Model 4: the labour of the semi-finished cards inside, apart from the card's own work (said only when both exist).
  const ownLabour = labourBatchCost(product, snap.tables);
  const allLabour = totalLabourBatchCost(product, snap.tables);
  const labourSplit = ownLabour !== null && allLabour !== null && ownLabour > 0 && allLabour - ownLabour > 0.00005
    ? { own: ownLabour, semi: allLabour - ownLabour }
    : null;
  // «Used in» opens another card the way the history button does: replacing on the split, one level down on a phone.
  const { openCard, openHistory } = useOpenBelow();
  const leaving = useRef(false);
  const asking = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // ⚠️ A PRODUCT THAT LEFT BECAUSE ITS OWN FIRST SAVE WAS REFUSED was not deleted: the store has already said (or is about to say)
  // «… wasn't saved», and «Product deleted.» would overwrite it; the person still lands on the list, like the current app. While that
  // save is still in the air the product may only be missing from a stale snapshot: wait, the next one puts it back.
  const firstSave = store.firstSave(id);
  useEffect(() => {
    if (!gone || leaving.current || firstSave === 'sending') return;
    leaving.current = true;
    if (firstSave === null) say(t('fc.productDeleted'));
    leave();
  }, [gone, say, t, leave, firstSave]);

  // «Edit in Recipes» / «Open the recipe» (step B2): the Ricettario opens with THIS card behind it, so its Back — and the editor's Save — return here.
  // The place (scroll, which button) is written down first: Food cost is unmounted while the person is there.
  const navigate = useNavigate();
  const foodcostReturn = useFoodcostReturn();
  const editAddress = bookRecipe === null ? null : recipeCostEditAddress(bookRecipe, id);
  const recipeLink = bookRecipe === null ? null : recipeAddress(bookRecipe);
  // A production left open on this tablet (a lab draft) is resumed in the Ricettario's sheet of this card, where lab mode lives.
  const labAddress = bookRecipe === null ? null : recipeCostCardAddress(bookRecipe, id);
  const openBook = (opener: CardOpener, to: string) => {
    foodcostReturn.remember(id, opener);
    void navigate(to, { state: { ...KEEP_FOCUS, ...FROM_FOODCOST_CARD } });
  };
  // The card is drawn: scroll and focus go back to where the person left them, once (a no-op unless they come back from the Ricettario).
  useLayoutEffect(() => { foodcostReturn.arrived(id, () => document.getElementById(titleId)); }, [foodcostReturn, id, titleId]);
  const bookLinks = !viewOnly || (editAddress === null && recipeLink === null) ? null : (
    <div className={shell.bookLinks}>
      {editAddress === null ? null : (
        <Button variant="secondary" ref={node => { foodcostReturn.register('edit', node); }} onPress={() => { openBook('edit', editAddress); }}>
          <Pencil aria-hidden="true" />
          {t('fc.editInBook')}
        </Button>
      )}
      {recipeLink === null ? null : (
        <Button variant="secondary" ref={node => { foodcostReturn.register('recipe', node); }} onPress={() => { openBook('recipe', recipeLink); }}>
          <BookOpen aria-hidden="true" />
          {t('fc.openRecipe')}
        </Button>
      )}
    </div>
  );

  async function remove() {
    if (asking.current || leaving.current) return;
    asking.current = true;
    try {
      const ok = await confirm({
        title: t('fc.deleteProduct'),
        message: deleteQuestion(t, product.name || t('fc.thisProduct'), cardsUsing(snap.products, id).length),
        okLabel: t('ui.delete'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (!ok || !mounted.current) return;
    } finally {
      asking.current = false;
    }
    leaving.current = true;
    // A production left open for a card that is gone could never be resumed: drop it, or sign-out and a venue switch would ask about it.
    clearDraft(labDraftKey(locationId ?? '', id));
    store.deleteProduct(id);
    say(t('fc.productDeleted'));
    leave();
  }

  // Minutes typed but no rate to turn them into money: say where the rate is set — and only to somebody who can set it.
  const labourNeedsRate = (product.labourMinutes ?? 0) > 0 && canManage && snap.settingsLoaded && !(Number(snap.tables.labourCostPerHour) > 0);

  return (
    <section className={shell.editor} aria-labelledby={titleId}>
      <FormBar
        backLabel={hosted ? t('cat.fc.close') : t('ui.back')}
        backIcon={hosted ? 'close' : 'back'}
        onBack={goBack}
        title={product.name || t('fc.untitledProduct')}
        titleId={titleId}
        titleRef={titleRef}
        sub={waitNote ? <p id={waitId} className={shell.sub}>{waitNote}</p> : undefined}
        action={cakeHref !== null || orphan || viewOnly ? undefined : (
          // ⚠️ HELD WITH aria-disabled, NEVER THE disabled ATTRIBUTE (spec and third code review, 11 Nov 2026): browsers send a
          // tap's pointer events to a disabled button, and React Aria starts a press on them that no click ever ends — the first
          // tap once the pencil was free went into finishing that press and opened nothing; and a disabled button drops the focus.
          // Held, it stays where it was, says why under the name and, tapped, in the status line (ProductEditor refuses it too).
          <Button
            variant="primary"
            {...(hosted ? {} : { 'aria-label': t('fc.editProduct') })}
            aria-describedby={waitNote ? waitId : undefined}
            aria-disabled={waitNote !== ''}
            onPress={waitNote ? () => say(waitNote) : onEdit}
          >
            <Pencil aria-hidden="true" />
            {hosted ? t('ui.edit') : null}
          </Button>
        )}
      />

      <div className={shell.body}>
        {above}
        {cakeHref === null ? null : (
          // ⚠️ THE CAKE'S OWN CARD IS A VIEW OF THE CAKE: Cakes writes both, and an edit here would be overwritten by the next cake
          // Save. The link carries `fromFoodcost` so Back from the cake returns to this card.
          <div className={shell.cakeBand}>
            <h3 className={shell.cakeTitle}>{t('fc.cakeCard.title')}</h3>
            <p className={shell.cakeBody}>{t('fc.cakeCard.body')}</p>
            <Link to={cakeHref} state={{ ...KEEP_FOCUS, fromFoodcost: true }} className={shell.cakeOpen}>{t('fc.cakeCard.open')}</Link>
          </div>
        )}
        {orphan ? (
          // ⚠️ NOTHING LEADS BACK TO A RECIPE, and a card is edited from its recipe: all that is left to do here is delete it.
          <div className={shell.cakeBand}>
            <h3 className={shell.cakeTitle}>{t('fc.noRecipe')}</h3>
          </div>
        ) : null}
        {semiCard ? null : <ProductSummary product={product} tables={snap.tables} />}
        {bookLinks}
        {cakeHref === null && !orphan && !viewOnly ? <LabEntry productId={id} held={waitNote} onHeld={() => say(waitNote)} onOpen={() => { setLabOpen(true); }} /> : null}
        {viewOnly && labAddress !== null ? (
          <LabEntry
            productId={id}
            held=""
            onHeld={() => undefined}
            viewOnly
            resumeRef={node => { foodcostReturn.register('lab', node); }}
            onOpen={() => { openBook('lab', labAddress); }}
          />
        ) : null}
        <CardSection title={t('fc.section.product')} help={t('fc.help.prod')}>
          <ReadProduct product={product} working={working} category={cardCategories.wordOf(product)} />
        </CardSection>
        <CardSection title={t('fc.madeOf')} help={t('fc.help.madeRead')}>
          <ReadMadeOf product={product} working={working} tables={snap.tables} loaded={loaded} />
        </CardSection>
        {/* ⚠️ WHENEVER THERE IS ANYTHING TO WEIGH OR A WEIGHT STORED (step 2b): a converted product whose recipe line was replaced
            by an ingredient still holds a cooked weight, and a card that needed a recipe line hid it from the person who must
            re-weigh it. */}
        {product.components.length > 0 || product.rawGrams !== null || product.cookedGrams !== null ? (
          <CardSection title={t('fc.cooking.title')} help={t('fc.help.bakeRead')}>
            <ReadCooking product={product} tables={snap.tables} />
          </CardSection>
        ) : null}
        {semiCard ? null : (
          <CardSection title={t('fc.packaging')} help={t('fc.help.pack')}>
            <ReadPackaging product={product} working={working} tables={snap.tables} loaded={loaded} />
          </CardSection>
        )}
        {semiCard || !hasResale(product) ? null : (
          <CardSection title={t('fc.resale')} help={t('fc.help.resale')}>
            <ReadResale product={product} working={working} tables={snap.tables} loaded={loaded} />
          </CardSection>
        )}
        <CardSection title={t('fc.labour')} help={t('fc.help.workRead')}>
          <ReadLabour product={product} note={labourNeedsRate ? t('fc.labourSetRate') : ''} split={labourSplit} />
        </CardSection>
        {semiCard ? (
          <>
            <SemiCostBlock product={product} tables={snap.tables} labourNote={labourNeedsRate ? t('fc.labourSetRate') : ''} />
            <UsedInBlock cardId={id} onOpen={hosted ? null : openCard} />
            <CardSection title={t('fc.section.price')} help={t('fc.help.price')}>
              <p>{t('fc.semi.noPriceSection')}</p>
            </CardSection>
          </>
        ) : (
          <CardSection title={t('fc.section.price')} help={t('fc.help.price')}>
            <CardStack>
              <ReadPrice product={product} tables={snap.tables} />
              <SuggestedPrice product={product} tables={snap.tables} sellingPrice={product.sellingPrice} onUse={null} />
            </CardStack>
          </CardSection>
        )}
        <PerKgBlock product={product} tables={snap.tables} />
        <ProductActions
          onHistory={() => { openHistory(id); }}
          // Food cost's own screen deletes only a card nothing leads back from; the Ricettario's editor deletes all the rest (at its foot).
          onDelete={canManage && cakeHref === null && !hosted && (!viewOnly || orphan) ? () => { void remove(); } : null}
        />
        {foot}
      </div>
      {confirmDialog}
      {labOpen ? <LabMode productId={id} onClose={() => { setLabOpen(false); }} /> : null}
    </section>
  );
}
