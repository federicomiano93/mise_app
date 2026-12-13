import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Ref } from 'react';
import { BookOpen, Check } from 'lucide-react';
import { Radio, RadioGroup } from 'react-aria-components';
import { useBlocker } from 'react-router';
import type { BlockerFunction } from 'react-router';
import {
  PACK_UNITS, cardsUsing, currentProduct, labourBatchCost, productCooking, productsUsingRecipe, totalLabourBatchCost, vatRatesFor, vatSelection,
} from '@mise/shared/foodcost-model';
import { isCakeProductId } from '@mise/shared/cake-model';
import { followedName } from '@mise/shared/card-name';
import { fcMoney } from '@mise/shared/fc-number';
import { otherProductsUsing, readWeighing, weighingPatches } from '@mise/shared/foodcost-weighing';
import type { LineUnit, PackUnit, Product, ProductDraft, ProductKind, SellingMode } from '@mise/shared/foodcost-model';
import type { KiloLineUnit } from '@mise/shared/line-quantity';
import { normalizeLossPct } from '@mise/shared/catalogue-model';
import { countryOf } from '@mise/shared/market';
import { firstInvalidNumber } from '@mise/shared/product-limits';
import { isSectionAllowed } from '@mise/shared/sections';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { markBusy } from '../session/busy';
import { useSession } from '../session/SessionContext';
import { useMoney } from '../session/useMoney';
import { announceAction } from '../telemetry/usage';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { useStatusMessage } from '../ui/StatusMessage';
import { useConfirm } from '../ui/useConfirm';
import { useFoodcost, useFoodcostStore } from './FoodcostContext';
import { useCardCategories } from './useCardCategories';
import { useOpenBelow } from './productRoutes';
import { useHandBack } from './handBack';
import { LineRow } from './LineRow';
import type { LineKind } from './LineRow';
import { ingredientOf, lineMoney, lineName, lineNote, semiLineView } from './lineNotes';
import { lineUnits, openingUnit } from './lineUnits';
import { supplierOf } from './supplierOf';
import { MadeOfFoot } from './MadeOfFoot';
import { NameSuggest } from './NameSuggest';
import { NumberBox } from './NumberBox';
import { PickDialog } from './PickDialog';
import type { Choice, PickMode } from './PickDialog';
import { CardSection, CardStack } from './CardSection';
import { CookingSection } from './CookingSection';
import { ProductActions } from './ProductActions';
import { SemiCostBlock, UsedInBlock } from './SemiSections';
import { deleteQuestion } from './semiWords';
import { SuggestedPrice } from './SuggestedPrice';
import { TargetField } from './TargetField';
import { PerKgBlock } from './PerKgBlock';
import { ProductSummary } from './ProductSummary';
import {
  NUMBER_KEY, RECIPE_LINE_OPENS_IN, clearNumber, costable, emptyWorking, firstBadMarkup, firstBadResaleQty, firstBadWeight, followsTotal, hasRecipeLine, isNumberField, isResaleLine,
  isShown, marginPointFor, newLineKey,
  packSizeShown, piecesShown, plainNumber, rawBoxText, recipeLineKg, recipeLossHint, recipeWeighing, resaleUnfinished, settleRaw, toProduct, vatRateOf,
  workingFrom, workingFromDraft,
} from './productEditorModel';
import type { NumberField, WeightField, Working, WorkingComponent } from './productEditorModel';
import { clearDraft, labDraftKey } from './lab/labDraft';
import { VatGuideDialog } from './VatGuideDialog';
import { useProductExit } from './useProductExit';
import shell from './ProductEditor.module.css';
import styles from './ProductForm.module.css';

type Props = {
  // The open product's id, or null for a new one.
  id: string | null;
  // The product as the list holds it now: null when it is not there (a new one, or one deleted on
  // another phone while this screen stayed open).
  product: Product | null;
  // A new product started from a recipe (draftFromRecipe), or null.
  draft: ProductDraft | null;
  titleRef: Ref<HTMLHeadingElement>;
  // Saved: the screen has nothing more to say, and the read view of the saved product (a new one included) takes its place.
  onSaved: (id: string) => void;
  // Opened with the pencil from the read view of the same product: Back returns to it (one level up) instead of leaving. Null for
  // a form opened straight (a new product, one with nothing costed), which has no read view below it.
  onBackToRead: (() => void) | null;
  // Hosted by the Ricettario (ProductEditor's `newCard`): the id a NEW card saves under (`recipe-<rid>`) instead of a random one; whether
  // the products now held make this draft a duplicate (`yields`) and what to do then (`onYield`).
  saveAs?: string | null;
  yields?: (products: readonly Product[]) => boolean;
  onYield?: () => void;
  // A new card with a FIXED id (`saveAs`) is created on the server's word; the id turned out to be taken: show that card (the host decides how).
  onExists?: (id: string) => void;
};

type Picking = { mode: PickMode; query: string; apply: (choice: Choice) => void };

// The words that name each number, for «Check “…”» and for the box's own name.
const NUMBER_LABEL = {
  piecesPerBatch: 'fc.howManyPiecesCome',
  packSize: 'fc.packHoldsAs',
  labourMinutes: 'fc.labourMinutes',
  labourPeople: 'fc.labourPeople',
  sellingPrice: 'fc.sellingPriceIncludingVat',
  vatRate: 'fc.anotherVatRateAs',
  foodCostTarget: 'fc.foodCostTargetAs',
  rawGrams: 'fc.rawDough',
  cookedGrams: 'fc.cookedDough',
} as const satisfies Record<NumberField | WeightField, MessageKey>;

const PACKAGING_PER = {
  piece: 'fc.packagingPer.piece',
  pack: 'fc.packagingPer.pack',
  weight: 'fc.packagingPer.kg',
} as const satisfies Record<SellingMode, MessageKey>;

// Keys, resolved when the menu is drawn.
const VAT_WORDS: Readonly<Record<string, MessageKey>> = {
  'fc.vat.standard': 'fc.vat.standard',
  'fc.vat.reduced': 'fc.vat.reduced',
  'fc.vat.minimum': 'fc.vat.minimum',
  'fc.vat.zero': 'fc.vat.zero',
};

// One product, on one page.
//
// ONE PAGE, NOT A WIZARD (the design's decision): the fields that only apply to one way of selling
// appear and disappear with the choice, rather than the product being built through a sequence nobody
// can go back through.
//
// The editing pattern is the app's own (P20): work on a COPY, nothing touches the stored product until
// Save, Save is confirmed, the required field is validated before saving, Delete is low-key and
// confirmed, and leaving with unsaved edits asks first. A port of js/foodcost/foodcost-editor.js,
// decision for decision.
//
// ⚠️ THE COPY IS MADE ONCE, WHEN THIS FORM MOUNTS — and ProductEditor mounts it only once the product
// is in the list (the Pastries' editor-copies-too-early trap). A product changed elsewhere afterwards
// NEVER replaces the copy; the lines and every answer pick up new recipes and prices as they arrive.
export function ProductForm({ id, product, draft, titleRef, onSaved, onBackToRead, saveAs = null, yields, onYield, onExists }: Props) {
  const { t, locale } = useT();
  const store = useFoodcostStore();
  const snap = useFoodcost();
  const cardCategories = useCardCategories();
  const { canManage, location, locationId } = useSession();
  const money = useMoney();
  const say = useStatusMessage();
  const handBack = useHandBack();
  const [confirm, confirmDialog] = useConfirm();
  const ids = useId();
  const titleId = `${ids}-title`;

  // ⚠️ ASKED HERE, WHERE THE FIELDS ARE DRAWN: the venue — and so its country — arrives with the session, and decides the VAT menu.
  const country = countryOf(location);
  // ⚠️ THE VENUE'S SECTION, NOT THE ROLE'S: a product made of one recipe writes that recipe's weighing too, and only a venue that has the
  // catalogue section may (a venue with Food cost on and the catalogue off can read its recipes but not write them, and a write that is
  // always refused would still record a margin point). The owner of the sales side has no catalogue role and may still write these three
  // numbers (weighsRecipeLoss in firestore.rules): asking the role's sections would hide the write from the very person meant to make it.
  const canWeigh = isSectionAllowed(location, 'catalogue');

  // What the product was when this form opened: what a margin point is compared with. ⚠️ THE CONVERTED PRODUCT (model 3): a product
  // saved before holds finished kilos on its recipe lines, and the copy below must hold the raw kilos they now mean. ProductEditor
  // mounts the form only once the server has answered about the recipes (waitsForTables) — or, with no signal or a recipes
  // stream that died, on this phone's copy, which is then all there will be, and only when it holds every recipe on the product's
  // lines (recipesOnLinesHere).
  const [initial] = useState(() => (product === null ? null : currentProduct(product, snap.tables)));
  const [working, setWorking] = useState<Working>(() => {
    if (initial) return workingFrom(initial, country);
    return draft ? workingFromDraft(draft) : emptyWorking();
  });
  // The id the card is saved under: its own, or — a new card the host gives a fixed id — that one. '' makes the store mint a random one.
  const productId = id ?? saveAs ?? '';
  // The recipe's name when this card follows one (shared/card-name.ts): shown as text, and what a Save writes.
  const followedNameText = followedName({ id: productId }, snap.recipes);
  // ⚠️ DIRTY IS «SOMETHING WAS TYPED SINCE THE LAST SAVE», also kept in a ref: the router's blocker
  // reads it at the moment of a navigation, and a state value read there could be one render behind.
  // `touched` NEVER goes back to false: a product deleted elsewhere closes this screen only while
  // nobody has typed anything on it.
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const touched = useRef(false);
  const setDirtyBoth = (value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  };
  const edit = (change: (current: Working) => Working) => {
    touched.current = true;
    setDirtyBoth(true);
    setWorking(change);
  };

  // Unsaved edits: a reload the app starts by itself waits (session/busy.ts).
  useEffect(() => (dirty ? markBusy() : undefined), [dirty]);

  const asking = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // Set once this screen is on its way out (saved, deleted, or gone), so nothing asks or says twice.
  const leaving = useRef(false);

  // Delete and Back leave for the list (hosted by the Ricettario, one step up).
  const { leave, goBack, afterDelete } = useProductExit(id);

  // ── What is typed, and what it costs ───────────────────────────────────────────────────────────
  const [showNameError, setShowNameError] = useState(false);
  // Save was refused for want of a recipe line (D8): the «Made of» section is red until one is added.
  const [showLinesError, setShowLinesError] = useState(false);
  const [badNumber, setBadNumber] = useState<NumberField | WeightField | null>(null);
  // The resale line whose «Markup ×» Save refused (its key), or null.
  const [badMarkup, setBadMarkup] = useState<string | null>(null);
  // The resale line whose quantity Save refused (empty or zero), by its key, or null.
  const [badResaleQty, setBadResaleQty] = useState<string | null>(null);
  // «By the piece» filled the pieces box with 1 and nobody has typed in it since: leaving the way of selling takes the 1 away again.
  const autoPieces = useRef(false);
  const [nameNote, setNameNote] = useState('');
  const [picking, setPicking] = useState<Picking | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const costed = useMemo(() => costable(working, productId), [working, productId]);
  // The lines' raw total in grams: what the raw box shows while nothing is typed apart, and what «use the total» brings back.
  const cooking = productCooking(costed, snap.tables);
  const totalGrams = cooking.rawTotalKg * 1000;

  // A product deleted on another phone while this screen is open and nobody has typed on it: say so
  // and go back to the list. With typing on it, it is kept (Save would put it back).
  // ⚠️ NOT WHEN IT IS A NEW PRODUCT'S OWN FIRST SAVE that went wrong: still in the air it waits (a stale snapshot may only lack it for
  // a moment), refused it leaves without a word — the store has said «… wasn't saved», and «Product deleted.» would overwrite it.
  const firstSave = id === null ? null : store.firstSave(id);
  useEffect(() => {
    if (id === null || product !== null || touched.current || leaving.current || firstSave === 'sending') return;
    leaving.current = true;
    if (firstSave === null) say(t('fc.productDeleted'));
    leave();
  }, [id, product, firstSave, say, t, leave]);

  // ⚠️ THE DRAFT GIVES WAY (the current app's reconsiderDraft). A product made with the recipe that was not
  // known when this draft opened (a slow first load, another phone) must win: saving the draft would be a
  // DUPLICATE with a margin history of its own. So, while NOTHING has been typed and no save is under way,
  // the host decides again — it shows the real product. The host says when (`yields`) and what happens (`onYield`).
  const madeWithIt = yields !== undefined && draft !== null && yields(snap.products);
  useEffect(() => {
    if (!madeWithIt) return;
    if (touched.current || leaving.current || asking.current || askingLeave.current) return;
    onYield?.();
  }, [madeWithIt]);

  // ── Leaving with unsaved changes ───────────────────────────────────────────────────────────────
  const discardQuestion = () => confirm({
    title: t('fc.discardChanges'),
    message: t('fc.youHaveUnsavedChanges'),
    okLabel: t('ui.discard'),
    cancelLabel: t('common.cancel'),
    danger: true,
  });

  // ⚠️ EVERY WAY OUT GOES THROUGH THE ROUTER'S BLOCKER, not through the Back button: the browser's
  // Back, a product picked in the split's list, the rail and the tab bar all navigate. Staying on
  // the same address is never blocked.
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => dirtyRef.current && currentLocation.pathname !== nextLocation.pathname,
    [],
  );
  const blocker = useBlocker(shouldBlock);
  const latestBlocker = useRef(blocker);
  const askingLeave = useRef(false);
  useEffect(() => {
    latestBlocker.current = blocker;
    if (blocker.state !== 'blocked' || askingLeave.current) return;
    askingLeave.current = true;
    void (async () => {
      try {
        const discard = await discardQuestion();
        // The form went away while the question was open: the router has dropped its blocker.
        if (!mounted.current) return;
        const current = latestBlocker.current;
        if (current.state !== 'blocked') return;
        if (discard) {
          current.proceed();
        } else {
          // Staying: the Back button had already said whose button is owed the focus.
          handBack.forget();
          current.reset();
        }
      } finally {
        askingLeave.current = false;
      }
    })();
  });

  // ⚠️ THE BACK BUTTON ASKS FOR ITSELF, BEFORE IT NAVIGATES: its navigate(-1) is a POP, and the
  // router's blocker fails silently on a POP to an entry it did not create (a page opened by its
  // address). Once answered the form is clean, so the blocker does not ask again.
  async function back() {
    if (asking.current || askingLeave.current) return;
    if (dirtyRef.current) {
      asking.current = true;
      try {
        const discard = await discardQuestion();
        if (!discard || !mounted.current) return;
      } finally {
        asking.current = false;
      }
      setDirtyBoth(false);
    }
    // A form opened by the pencil goes back to the read view it came from; any other leaves.
    if (onBackToRead !== null) onBackToRead();
    else goBack();
  }

  // ── Focus ──────────────────────────────────────────────────────────────────────────────────────
  const nameBox = useRef<HTMLInputElement>(null);
  const addLineButton = useRef<HTMLButtonElement>(null);
  const rawBox = useRef<HTMLInputElement>(null);
  const cookedBox = useRef<HTMLInputElement>(null);
  const numberBoxes = useRef<Partial<Record<NumberField, HTMLInputElement | null>>>({});
  const boxRef = (field: NumberField) => (node: HTMLInputElement | null) => { numberBoxes.current[field] = node; };
  const qtyBoxes = useRef(new Map<string, HTMLInputElement>());
  const registerQty = useCallback((key: string, node: HTMLInputElement | null) => {
    if (node) qtyBoxes.current.set(key, node); else qtyBoxes.current.delete(key);
  }, []);
  const markupBoxes = useRef(new Map<string, HTMLInputElement>());
  const registerMarkup = useCallback((key: string, node: HTMLInputElement | null) => {
    if (node) markupBoxes.current.set(key, node); else markupBoxes.current.delete(key);
  }, []);
  // The line just added: straight to its amount, the next thing a person fills in.
  const focusQtyOf = useRef<string | null>(null);
  useLayoutEffect(() => {
    const key = focusQtyOf.current;
    if (key === null) return;
    const node = qtyBoxes.current.get(key);
    if (!node) return;
    focusQtyOf.current = null;
    node.focus();
  });

  const reveal = (node: HTMLElement | null | undefined) => {
    if (!node) return;
    node.focus();
    if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'center' });
  };

  // ── Editing ────────────────────────────────────────────────────────────────────────────────────
  const setNumber = (field: NumberField, text: string) => {
    if (badNumber === field) setBadNumber(null);
    if (field === 'piecesPerBatch') autoPieces.current = false;
    edit(current => ({ ...current, [NUMBER_KEY[field]]: text }));
  };

  // ⚠️ A TYPED BOX IS «A PERSON TYPED IN COTTURA» (cookingTyped): only then does a product made of one recipe write that recipe's weighing.
  const setRaw = (text: string) => {
    if (badNumber === 'rawGrams') setBadNumber(null);
    edit(current => ({ ...current, rawText: text, cookingTyped: true }));
  };

  const setCooked = (text: string) => {
    if (badNumber === 'cookedGrams') setBadNumber(null);
    edit(current => ({ ...current, cookedText: text, cookingTyped: true }));
  };

  // Leaving the raw box: empty, or within 0.05 g of the total, goes back to following the total. Not a change a person made, so it marks nothing.
  const settleRawBox = () => { setWorking(current => settleRaw(current, totalGrams)); };

  const useTotal = () => {
    if (badNumber === 'rawGrams') setBadNumber(null);
    edit(current => ({ ...current, rawText: null, cookingTyped: true }));
    // The button disappears: the focus goes where the weight it brought back is.
    rawBox.current?.focus();
  };

  const setVatSelect = (value: string) => {
    if (badNumber === 'vatRate') setBadNumber(null);
    edit(current => {
      if (value !== 'other') return { ...current, vatSelect: value };
      // ⚠️ THE BOX SHOWS THE RATE THAT WILL BE SAVED: going back to «another rate» after picking one
      // from the menu left the box on its OLD number while Save stored the one just picked.
      const rate = vatRateOf(current);
      return { ...current, vatSelect: 'other', vatOther: rate === null || Number.isNaN(rate) ? '' : String(rate) };
    });
  };

  // A rate chosen in the guide goes through the SAME rule the menu opens with: a rate the country's
  // menu does not offer — Italy's 5% — lands in «another rate», unchanged.
  const applyVat = (rate: number) => {
    const selection = vatSelection(rate, country);
    if (badNumber === 'vatRate') setBadNumber(null);
    edit(current => ({ ...current, vatSelect: selection.select, vatOther: selection.other }));
  };

  const addLine = () => {
    setPicking({
      // Model 4: a line may be a recipe, an ingredient or a semi-finished card, whether or not the card has lines yet.
      mode: 'line',
      query: '',
      apply: choice => {
        const key = newLineKey();
        edit(current => ({
          ...current,
          components: [...current.components, choice.kind === 'semi'
            ? { key, kind: 'semi', productId: choice.id, qty: '' }
            : choice.kind === 'recipe'
              ? { key, kind: 'recipe', recipeId: choice.id, qty: '', unit: RECIPE_LINE_OPENS_IN }
              : { key, kind: 'ingredient', ingredientId: choice.id, qty: '', unit: openingUnit(ingredientOf(snap.tables, choice.id)) }],
        }));
        focusQtyOf.current = key;
      },
    });
  };

  const addPackaging = () => {
    setPicking({
      mode: 'packaging',
      query: '',
      apply: choice => {
        const key = newLineKey();
        edit(current => ({ ...current, packaging: [...current.packaging, { key, ingredientId: choice.id, qty: '' }] }));
        focusQtyOf.current = key;
      },
    });
  };

  // A resale item: the same list as the packaging, the line told apart by its (empty, required) markup box.
  const addResale = () => {
    setPicking({
      mode: 'resale',
      query: '',
      apply: choice => {
        const key = newLineKey();
        edit(current => ({ ...current, packaging: [...current.packaging, { key, ingredientId: choice.id, qty: '1', markup: '' }] }));
        focusQtyOf.current = key;
      },
    });
  };

  const setMarkup = (key: string, text: string) => {
    if (badMarkup === key) setBadMarkup(null);
    edit(current => ({
      ...current,
      packaging: current.packaging.map(line => (line.key === key && line.markup !== undefined ? { ...line, markup: text } : line)),
    }));
  };

  // Point an existing line at something else of the same kind.
  const changeLine = (key: string, kind: LineKind) => {
    setPicking({
      mode: kind,
      query: '',
      apply: choice => {
        edit(current => ({
          ...current,
          components: current.components.map<WorkingComponent>(line => {
            if (line.key !== key) return line;
            if (line.kind === 'semi') return { ...line, productId: choice.id };
            return line.kind === 'recipe' ? { ...line, recipeId: choice.id } : { ...line, ingredientId: choice.id };
          }),
          packaging: current.packaging.map(line => (line.key === key ? { ...line, ingredientId: choice.id } : line)),
        }));
      },
    });
  };

  const setQty = (key: string, text: string) => {
    if (badResaleQty === key) setBadResaleQty(null);
    edit(current => ({
      ...current,
      components: current.components.map(line => (line.key === key ? { ...line, qty: text } : line)),
      packaging: current.packaging.map(line => (line.key === key ? { ...line, qty: text } : line)),
    }));
  };

  const setUnit = (key: string, unit: LineUnit) => {
    edit(current => ({
      ...current,
      components: current.components.map<WorkingComponent>(line => (line.key === key && line.kind === 'ingredient' ? { ...line, unit } : line)),
    }));
  };

  // ⚠️ A RECIPE LINE'S g/kg SWITCH KEEPS THE TYPED NUMBER and changes what it means (owner, 8 Nov 2026: «quando cambio da kg
  // a g la quantità non deve cambiare»; current app a7f4c75d): 522 in g → kg still shows 522 and stores 522 kg. So the
  // stored kilos DO change and the form is dirty — unless they do not (an empty box): then only the unit moves, which is
  // never saved, and nothing is marked.
  const setRecipeUnit = (key: string, unit: KiloLineUnit) => {
    const line = working.components.find(one => one.key === key);
    if (!line || line.kind !== 'recipe' || line.unit === unit) return;
    const moved = (current: Working): Working => ({
      ...current,
      components: current.components.map<WorkingComponent>(one => (one.key === key && one.kind === 'recipe' ? { ...one, unit } : one)),
    });
    if (recipeLineKg({ ...line, unit }) === recipeLineKg(line)) setWorking(moved);
    else edit(moved);
  };

  const removeLine = (key: string) => {
    edit(current => ({
      ...current,
      components: current.components.filter(line => line.key !== key),
      packaging: current.packaging.filter(line => line.key !== key),
    }));
  };

  // A recipe picked for the name: the product is named after it (the name can still be edited) and
  // the recipe goes first in «Made of».
  const useRecipeForName = (recipeId: string) => {
    const recipe = snap.recipes[recipeId];
    if (!recipe) return;
    const name = String(recipe.name ?? '').trim();
    const present = working.components.some(line => line.kind === 'recipe' && line.recipeId === recipeId);
    const key = present ? (working.components[0]?.key ?? newLineKey()) : newLineKey();
    edit(current => ({
      ...current,
      name,
      components: current.components.some(line => line.kind === 'recipe' && line.recipeId === recipeId)
        ? current.components
        : [{ key, kind: 'recipe', recipeId, qty: '', unit: RECIPE_LINE_OPENS_IN }, ...current.components],
    }));
    // Said, never prevented: two products on one recipe is normal (a small and a large loaf), but
    // making the same one twice by accident is what this catches.
    const others = productsUsingRecipe(snap.products.filter(other => other.id !== id), recipeId).length;
    setNameNote(others > 0 ? t('fc.recipeAlreadyUsed', { n: others, name }) : '');
    focusQtyOf.current = key;
  };

  const seeAllRecipes = (typed: string) => {
    setPicking({ mode: 'recipe', query: typed, apply: choice => { useRecipeForName(choice.id); } });
  };

  // ── Save and delete ────────────────────────────────────────────────────────────────────────────
  async function save() {
    if (asking.current || askingLeave.current || leaving.current) return;

    // The ONE required field. Everything else may be missing — the answer panel says what, and
    // refusing the save would mean losing the work.
    const name = followedNameText ?? working.name.trim();
    if (name === '') {
      setShowNameError(true);
      reveal(nameBox.current);
      say(t('fc.pleaseEnterAProduct'));
      return;
    }

    // ⚠️ A CARD NEEDS A RECIPE LINE (step B2, D8): a card is edited from its recipe, and one with none could be reached from nowhere. The same
    // way the name is required: the save stops, the section is shown red, «Add» takes the focus and the line says why. Only THIS FORM refuses —
    // the store takes a card with no lines (Cakes writes its own, `createProductsFromRecipes` too). A cake's card is edited in Cakes, never here.
    if (!isCakeProductId(productId) && !hasRecipeLine(working)) {
      setShowLinesError(true);
      reveal(addLineButton.current);
      say(t('fc.pleaseAddARecipe'));
      return;
    }

    // ⚠️⚠️ A NUMBER THE DATABASE WILL REFUSE STOPS THE SAVE HERE, WHILE THE WORK IS ON SCREEN
    // (shared/product-limits). Past this point the save is local-first: the editor leaves, the
    // refusal arrives later, and the rollback throws the product away. A value in a box that is not
    // shown (pieces on a product sold by weight) means nothing, so it is cleared rather than asked
    // about — nobody could find the box to correct it.
    // ⚠️ A RAW WEIGHT WITHIN 0.05 g OF THE TOTAL IS THE TOTAL, settled here as well as at blur: Save never depends on the box having lost the focus.
    let next = settleRaw(working, totalGrams);
    let invalid = firstInvalidNumber(toProduct(next, productId, name));
    while (invalid !== null && isNumberField(invalid) && !isShown(next, invalid)) {
      next = clearNumber(next, invalid);
      invalid = firstInvalidNumber(toProduct(next, productId, name));
    }
    if (invalid !== null) {
      const field = isNumberField(invalid) ? invalid : null;
      setBadNumber(field);
      reveal(field === null ? null : numberBoxes.current[field]);
      say(t('fc.checkNumber', { field: field === null ? invalid : t(NUMBER_LABEL[field]) }));
      return;
    }
    // The two weights of «Cottura» are numbers the products rules bound too (above 0, at most ten tonnes).
    const badWeight = firstBadWeight(toProduct(next, productId, name));
    if (badWeight !== null) {
      setBadNumber(badWeight);
      reveal(badWeight === 'rawGrams' ? rawBox.current : cookedBox.current);
      say(t('fc.checkNumber', { field: t(NUMBER_LABEL[badWeight]) }));
      return;
    }
    // ⚠️ A RESALE LINE NEEDS ITS MARKUP (1 to 20): an item with none would be costed as packaging, so its price would never reach the
    // suggested price. The same way as a number box: stop, jump to it, mark it, say it.
    const badMarkupKey = firstBadMarkup(next);
    if (badMarkupKey !== null) {
      setBadMarkup(badMarkupKey);
      reveal(markupBoxes.current.get(badMarkupKey));
      say(t('fc.checkMarkup'));
      return;
    }
    // …AND ITS QUANTITY (above 0): a resale item with none costs nothing and would sell for nothing. Same way: stop, jump, mark, say.
    const badQtyKey = firstBadResaleQty(next);
    if (badQtyKey !== null) {
      setBadResaleQty(badQtyKey);
      reveal(qtyBoxes.current.get(badQtyKey));
      say(t('fc.checkResaleQty'));
      return;
    }
    if (next !== working) setWorking(next);

    // ⚠️ A COOKED WEIGHT HEAVIER THAN THE RAW ONE NEVER BLOCKS THE SAVE (owner, Nov 2026: «in ogni caso posso salvare lo stesso»). It is
    // pointed at — scrolled to, focused, named — and then the usual question says so in its own words, so one tap on Save keeps the
    // numbers as typed.
    const heavier = productCooking(costable(next, productId), snap.tables).heavier;
    if (heavier) {
      reveal(cookedBox.current);
      say(t('fc.cooking.check'));
    }

    asking.current = true;
    try {
      const ok = await confirm({
        title: t('fc.saveProduct'),
        message: heavier ? t('fc.cooking.saveAnyway').split('\n') : t('fc.saveTheseChanges'),
        okLabel: t('ui.save'),
        cancelLabel: t('common.cancel'),
      });
      if (!ok || !mounted.current) return;
    } finally {
      asking.current = false;
    }

    const clean = toProduct(next, productId, name);
    // The margin point (productEditorModel.marginPointFor): only when the price or the composition changed.
    const point = marginPointFor(initial, clean, snap.tables, new Date().toISOString());

    // ⚠️ A NEW CARD AT A FIXED ID (`recipe-<rid>`, the Ricettario's hub) IS CREATED ON THE SERVER'S WORD, never set from a copy that may be
    // stale: a card another phone made there since would be overwritten whole (the store's header says why). Offline it is refused and the
    // form stays as typed; if the id is taken nothing is written and that card is shown. Later saves of the card are ordinary ones.
    if (id === null && saveAs !== null) {
      asking.current = true;
      let created = false;
      try {
        created = await store.createProductIfAbsent(clean);
      } catch {
        if (mounted.current) say(t('fc.fromBook.failed', { n: 1 }));
        return;
      } finally {
        asking.current = false;
      }
      if (!created) {
        leaving.current = true;
        setDirtyBoth(false);
        say(t('fc.recipeCards.already'));
        onExists?.(saveAs);
        return;
      }
    }

    // Saved: nothing is unsaved any more, so leaving asks nothing.
    leaving.current = true;
    setDirtyBoth(false);
    // ⚠️ BACK TO THE READ VIEW OF THE SAVED PRODUCT, not the list (7 Nov 2026). saveProduct returns the id — minted for a new
    // product — so the page can find it again.
    // ⚠️ A PRODUCT OF ONE RECIPE WRITES THAT RECIPE'S WEIGHING TOO, only when a person typed in «Cottura» here (recipeWeighing): a converted
    // product's cooked weight is the product's, and opening and saving it must not move the recipe.
    const weighing = canWeigh ? recipeWeighing(next, totalGrams, snap.recipes) : null;
    const lossPatches = weighing === null ? {} : weighingPatches(snap.recipes, { [weighing.recipeId]: weighing.state }, [weighing.recipeId]);
    const savedId = store.saveProduct({ product: clean, snapshot: point, lossPatches });
    announceAction('foodcost-saved');
    say(initial === null ? t('fc.productAdded') : t('fc.productSaved'));
    onSaved(savedId);
  }

  async function remove() {
    if (id === null || asking.current || askingLeave.current || leaving.current) return;
    asking.current = true;
    try {
      const ok = await confirm({
        title: t('fc.deleteProduct'),
        message: deleteQuestion(t, initial?.name || t('fc.thisProduct'), cardsUsing(snap.products, id).length),
        okLabel: t('ui.delete'),
        cancelLabel: t('common.cancel'),
        danger: true,
      });
      if (!ok || !mounted.current) return;
    } finally {
      asking.current = false;
    }
    leaving.current = true;
    setDirtyBoth(false);
    // A production left open for a card that is gone could never be resumed: drop it (sign-out and a venue switch ask about drafts).
    clearDraft(labDraftKey(locationId ?? '', id));
    store.deleteProduct(id);
    say(t('fc.productDeleted'));
    afterDelete();
  }

  // ── What is drawn ──────────────────────────────────────────────────────────────────────────────
  const modeKey = working.sellingMode === '' ? null : working.sellingMode;
  const packagingLines = working.packaging.filter(line => !isResaleLine(line));
  const resaleLines = working.packaging.filter(isResaleLine);
  const vatChoices = vatRatesFor(country);
  const nameInvalid = showNameError && working.name.trim() === '';
  const linesInvalid = showLinesError && !hasRecipeLine(working);
  const labourNeedsRate = (costed.labourMinutes ?? 0) > 0 && canManage && snap.settingsLoaded && !(Number(snap.tables.labourCostPerHour) > 0);
  const semiCard = working.kind === 'semi';
  // A resale line with no markup or quantity yet: no suggested price (the models would read it as packaging and answer by the old formula).
  const resaleHeld = resaleUnfinished(working);
  const usedIn = id === null ? 0 : cardsUsing(snap.products, id).length;
  // The category is a WORD of the Ricettario's list (categoriesModel.ts). A card made from a recipe takes its recipe's and only says
  // it; any other card picks one. A name that is no word, or a document that is gone, reads as none.
  const recipeCard = id !== null && cardCategories.followsRecipe({ id });
  const categoryWord = cardCategories.wordOf({ id: id ?? '', categoryId: working.categoryId === '' ? null : working.categoryId });
  // ⚠️ A WORD WITH NO CATEGORY DOCUMENT YET gets one now (the existing create path, local-first) and the card holds its id. The word
  // is on the Ricettario's list, so the group appears at once; the document is Food cost's own link between a card and a word.
  const pickCategory = (word: string) => {
    // Made out here, never inside the updater: React may run an updater twice, and that would make two documents.
    const categoryId = word === '' ? '' : cardCategories.docOf(word)?.id ?? store.saveCategory(word);
    edit(current => ({ ...current, categoryId }));
  };
  // Model 4: the labour of the semi-finished cards inside, apart from the card's own work (said only when both exist).
  const ownLabour = labourBatchCost(costed, snap.tables);
  const allLabour = totalLabourBatchCost(costed, snap.tables);
  const labourSplit = ownLabour !== null && allLabour !== null && ownLabour > 0 && allLabour - ownLabour > 0.00005
    ? { own: ownLabour, semi: allLabour - ownLabour }
    : null;
  // «Used in» opens another card the way the history button does: replacing on the split, one level down on a phone.
  const { openCard, openHistory } = useOpenBelow();
  const heading = id === null ? t('fc.newProduct') : (initial?.name ?? '') || t('fc.untitledProduct');

  // A phone with no local copies has not heard the recipes or the prices yet: a line is not «gone»
  // until what it points at has been asked for.
  const loaded = { recipes: snap.recipesLoaded, ingredients: snap.ingredientsLoaded, products: snap.productsLoaded };

  const renderLine = (line: WorkingComponent | Working['packaging'][number], kind: LineKind) => (
    <LineRow
      key={line.key}
      rowKey={line.key}
      kind={kind}
      {...('markup' in line && line.markup !== undefined
        ? { markup: line.markup, markupInvalid: badMarkup === line.key, registerMarkup, onMarkup: (text: string) => { setMarkup(line.key, text); } }
        : {})}
      name={lineName(t, line, snap.tables, loaded)}
      supplier={'kind' in line && line.kind === 'ingredient' ? supplierOf(ingredientOf(snap.tables, line.ingredientId), snap.suppliers) : ''}
      cost={lineMoney(t, money, line, snap.tables).text}
      note={lineNote(t, money, line, snap.tables, loaded)}
      {...('kind' in line && line.kind === 'semi' ? { semi: semiLineView(t, money, line, snap.tables, loaded) } : {})}
      qty={line.qty}
      qtyInvalid={kind === 'resale' && badResaleQty === line.key}
      unit={'unit' in line ? line.unit : undefined}
      units={'kind' in line && line.kind === 'ingredient' ? lineUnits(ingredientOf(snap.tables, line.ingredientId), line.unit) : undefined}
      registerQty={registerQty}
      onPick={() => { changeLine(line.key, kind); }}
      onQty={text => { setQty(line.key, text); }}
      onUnit={unit => { setUnit(line.key, unit); }}
      onRecipeUnit={unit => { setRecipeUnit(line.key, unit); }}
      onRemove={() => { removeLine(line.key); }}
    />
  );

  // Every box has a visible <label htmlFor>, which names it; only the «another VAT rate» box has none, so
  // only it carries a name of its own.
  // The rate's own word; an unknown kind shows the rate alone — never another kind's word.
  const vatOptionText = (key: string, rate: number) => {
    const word = VAT_WORDS[key];
    return word === undefined ? `${plainNumber(rate, locale)}%` : t(word, { rate: String(rate) });
  };

  // The note under the pair: this Save changes the recipe's loss, and a product saved before the switch is still costed through it.
  const recipeWrite = canWeigh ? recipeWeighing(working, totalGrams, snap.recipes) : null;
  const recipeReading = recipeWrite === null ? null : readWeighing(snap.recipes[recipeWrite.recipeId], recipeWrite.state);
  // ⚠️ ONLY WHEN THE LOSS ITSELF MOVES: two new weights that work out to the loss the recipe already holds change nothing for anyone.
  const patchedLoss = recipeReading?.patch?.lossPct;
  const storedLoss = recipeWrite === null ? 0 : normalizeLossPct((snap.recipes[recipeWrite.recipeId] as { lossPct?: unknown } | null | undefined)?.lossPct);
  const sharedWith = recipeWrite !== null && recipeReading !== null && !recipeReading.keepsOnly
    && patchedLoss !== undefined && patchedLoss !== storedLoss
    ? otherProductsUsing(snap.products, recipeWrite.recipeId, id)
    : 0;

  const numberBox = (field: NumberField, domId: string, placeholder?: string, unlabelled = false) => (
    <NumberBox
      id={domId}
      {...(unlabelled ? { label: t(NUMBER_LABEL[field]) } : {})}
      value={working[NUMBER_KEY[field]]}
      invalid={badNumber === field}
      inputRef={boxRef(field)}
      onChange={text => { setNumber(field, text); }}
      {...(placeholder === undefined ? {} : { placeholder })}
    />
  );

  return (
    <section className={shell.editor} aria-labelledby={titleId}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={() => { void back(); }}
        title={heading}
        titleId={titleId}
        titleRef={titleRef}
        action={
          <Button variant="primary" onPress={() => { void save(); }}>
            <Check aria-hidden="true" />
            {t('ui.save')}
          </Button>
        }
      />

      <div className={shell.body}>
        {semiCard ? null : <ProductSummary product={costed} tables={snap.tables} holdIdeal={resaleHeld} />}

        {/* The sections, in the order they are filled (11 Nov 2026: no «Full card» box around them any more, the figures are the
            summary's and the last section is the closed «Cost breakdown»). Nothing here can be closed, so a field Save checks can
            never sit hidden. */}
        <CardSection title={t('fc.section.product')} help={t('fc.help.prod')}>
          <div className={styles.field}>
            {followedNameText === null ? (
              <>
                <label htmlFor={`${ids}-name`} className={styles.label}>{t('fc.name')}</label>
                <NameSuggest
                  id={`${ids}-name`}
                  value={working.name}
                  invalid={nameInvalid}
                  enabled={working.components.length === 0}
                  recipes={snap.recipes}
                  inputRef={nameBox}
                  onChange={text => { edit(current => ({ ...current, name: text })); }}
                  onPick={useRecipeForName}
                  onSeeAll={seeAllRecipes}
                />
                <p className={styles.nameNote} aria-live="polite">{nameNote}</p>
              </>
            ) : (
              <>
                {/* ⚠️ A CARD MADE FROM A RECIPE (`recipe-<rid>`) IS CALLED WHAT THE RECIPE IS CALLED: the name is changed in the recipe,
                    and a Save writes the name shown. */}
                <span className={styles.label}>{t('fc.name')}</span>
                <p className={styles.fixedName}>{followedNameText}</p>
                <p className={styles.nameNote}>{t('fc.nameFollowsRecipe')}</p>
              </>
            )}
          </div>

          {/* Model 4: the kind of card and its category. The caption under the kind says what the choice means. */}
          <div className={styles.field}>
            <RadioGroup
              className={styles.kind}
              aria-label={t('fc.kind.label')}
              value={working.kind}
              onChange={value => { edit(current => ({ ...current, kind: value as ProductKind })); }}
            >
              <span className={styles.label} aria-hidden="true">{t('fc.kind.label')}</span>
              <div className={styles.segments}>
                <Radio value="finished" className={styles.segment}>{t('fc.kind.finished')}</Radio>
                <Radio value="semi" className={styles.segment}>{t('fc.kind.semi')}</Radio>
              </div>
            </RadioGroup>
            <p className={styles.note}>{t(working.kind === 'semi' ? 'fc.kind.semiHint' : 'fc.kind.finishedHint')}</p>
            {/* A semi-finished card that other cards use, about to become a finished product: said here, no dialog. */}
            {initial?.kind === 'semi' && working.kind === 'finished' && usedIn > 0
              ? <p className={styles.note} data-testid="kind-used-note">{t('fc.kind.semiUsedToFinished', { n: usedIn })}</p>
              : null}
          </div>

          <div className={styles.field}>
            {recipeCard
              ? <span className={styles.label}>{t('fc.category.label')}</span>
              : <label htmlFor={`${ids}-category`} className={styles.label}>{t('fc.category.label')}</label>}
            {recipeCard ? (
              <p className={styles.note}>
                {t('fc.cat.fromBook', { name: categoryWord === '' ? t('fc.cat.none') : categoryWord })}
              </p>
            ) : (
              <select
                id={`${ids}-category`}
                className={styles.select}
                value={categoryWord}
                onChange={event => { pickCategory(event.target.value); }}
              >
                <option value="">{t('fc.cat.none')}</option>
                {cardCategories.words.map(word => <option key={word} value={word}>{word}</option>)}
              </select>
            )}
          </div>

          {/* How it is sold is for a card that is sold: a semi-finished one has no selling price, no pieces and no pack. */}
          {semiCard ? null : (<>
          <div className={styles.field}>
            <label htmlFor={`${ids}-mode`} className={styles.label}>{t('fc.sold')}</label>
            <select
              id={`${ids}-mode`}
              className={styles.select}
              value={working.sellingMode}
              // ⚠️ «BY THE PIECE» STARTS THE PIECES BOX AT 1 (13 Dec 2026), only on this choice by the person: an empty box is filled, one already
              // typed never replaced, and opening a card fills nothing. Not for packs.
              // When the way of selling leaves the pieces box off the page, an automatic 1 goes with it (back to what the box held: nothing).
              onChange={event => {
                const mode = event.target.value as SellingMode | '';
                const fill = mode === 'piece' && working.piecesPerBatch.trim() === '';
                const wasAuto = autoPieces.current;
                autoPieces.current = fill || (wasAuto && piecesShown({ ...working, sellingMode: mode }));
                edit(current => {
                  const next = { ...current, sellingMode: mode };
                  if (fill) return { ...next, piecesPerBatch: '1' };
                  return wasAuto && !piecesShown(next) ? { ...next, piecesPerBatch: '' } : next;
                });
              }}
            >
              <option value="">{t('fc.choose')}</option>
              <option value="piece">{t('fc.byThePiece')}</option>
              <option value="weight">{t('fc.byWeightPerKg')}</option>
              <option value="pack">{t('fc.byThePack')}</option>
            </select>
          </div>

          {/* «By the pack»: what one pack holds, as a weight or as a number of pieces. */}
          {packSizeShown(working) ? (
            <div className={styles.field}>
              <label htmlFor={`${ids}-packsize`} className={styles.label}>{t('fc.packHolds')}</label>
              <div className={styles.row}>
                {numberBox('packSize', `${ids}-packsize`)}
                <select
                  className={styles.select}
                  aria-label={t('fc.aria.unit')}
                  value={working.packUnit}
                  onChange={event => {
                    const packUnit = event.target.value as PackUnit | '';
                    const wasAuto = autoPieces.current;
                    autoPieces.current = wasAuto && piecesShown({ ...working, packUnit });
                    edit(current => {
                      const next = { ...current, packUnit };
                      return wasAuto && !piecesShown(next) ? { ...next, piecesPerBatch: '' } : next;
                    });
                  }}
                >
                  <option value="">{t('fc.choose')}</option>
                  {PACK_UNITS.map(unit => (
                    <option key={unit} value={unit}>{unit === 'pcs' ? t('fc.unit.pieces') : unit}</option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}

          {/* The pieces box exists for what is sold by the piece, or by a pack counted in pieces; for anything else it is a
              number that would mean nothing and invite being filled in. */}
          {piecesShown(working) ? (
            <div className={styles.field}>
              <label htmlFor={`${ids}-pieces`} className={styles.label}>{t('fc.piecesPerBatch')}</label>
              {numberBox('piecesPerBatch', `${ids}-pieces`)}
            </div>
          ) : null}
          </>)}
        </CardSection>

        <CardSection title={t('fc.madeOf')} help={t('fc.help.made')} invalid={linesInvalid}>
          {working.components.length === 0 ? null : (
            <ul className={styles.lines}>
              {working.components.map(line => renderLine(line, line.kind))}
            </ul>
          )}
          <MadeOfFoot product={costed} tables={snap.tables} />
          {/* A LASTING LINE, not only the status message that goes away: the red section says THAT something is missing, this says what. */}
          {linesInvalid ? <p id={`${ids}-lines-error`} className={styles.fieldError}>{t('fc.pleaseAddARecipe')}</p> : null}
          <Button ref={addLineButton} className={styles.add} onPress={addLine} aria-describedby={linesInvalid ? `${ids}-lines-error` : undefined}>
            {t('fc.addRecipeIngredientSemi')}
          </Button>
        </CardSection>

        {/* The product's own baking, for EVERY product (step 2b): the loss is the product's, not its recipes'. */}
        <CardSection title={t('fc.cooking.title')} help={t('fc.help.bake')}>
          <CookingSection
            product={costed}
            tables={snap.tables}
            rawText={rawBoxText(working, totalGrams)}
            cookedText={working.cookedText}
            totalGrams={totalGrams}
            rawApart={totalGrams > 0 && working.rawText !== null && !followsTotal(working.rawText, totalGrams)}
            invalid={{ raw: badNumber === 'rawGrams', cooked: badNumber === 'cookedGrams' }}
            hint={recipeLossHint(working, snap.recipes)}
            sharedWith={sharedWith}
            onRaw={setRaw}
            onCooked={setCooked}
            onRawBlur={settleRawBox}
            onUseTotal={useTotal}
            rawRef={rawBox}
            cookedRef={cookedBox}
          />
        </CardSection>

        {semiCard ? null : (
        <CardSection title={t('fc.packaging')} help={t('fc.help.pack')}>
          {packagingLines.length === 0 ? null : (
            <>
              <p className={styles.label}>
                {t('fc.packagingQtyFor', { per: t(modeKey === null ? 'fc.packagingPer.unit' : PACKAGING_PER[modeKey]) })}
              </p>
              <ul className={styles.lines}>
                {packagingLines.map(line => renderLine(line, 'packaging'))}
              </ul>
            </>
          )}
          <Button className={styles.add} onPress={addPackaging}>{t('fc.addPackaging')}</Button>
        </CardSection>
        )}

        {/* Resale (13 Dec 2026): something bought and sold as it is, with a markup of its own. Hidden wherever packaging is. */}
        {semiCard ? null : (
        <CardSection title={t('fc.resale')} help={t('fc.help.resale')}>
          {resaleLines.length === 0 ? null : (
            <>
              <p className={styles.label}>
                {t('fc.packagingQtyFor', { per: t(modeKey === null ? 'fc.packagingPer.unit' : PACKAGING_PER[modeKey]) })}
              </p>
              <ul className={styles.lines}>
                {resaleLines.map(line => renderLine(line, 'resale'))}
              </ul>
            </>
          )}
          <Button className={styles.add} onPress={addResale}>{t('fc.addResale')}</Button>
        </CardSection>
        )}

        <CardSection title={t('fc.labour')} help={t('fc.help.work')}>
          <div className={styles.pair}>
            <div className={styles.field}>
              <label htmlFor={`${ids}-minutes`} className={styles.label}>{t('fc.labourMinutes')}</label>
              {numberBox('labourMinutes', `${ids}-minutes`)}
            </div>
            <div className={styles.field}>
              <label htmlFor={`${ids}-people`} className={styles.label}>{t('fc.labourPeople')}</label>
              {numberBox('labourPeople', `${ids}-people`, '1')}
            </div>
          </div>
          {/* Minutes typed but no rate to turn them into money: say where the rate is set — and only to somebody who can set
              it; an employee is simply shown no labour money. */}
          <p className={styles.note} aria-live="polite">{labourNeedsRate ? t('fc.labourSetRate') : ''}</p>
          {/* Model 4: the labour of the semi-finished cards inside is part of this card's labour; both halves are said when both exist. */}
          {labourSplit === null ? null : (
            <p className={styles.note}>{t('fc.labourSplit', { semi: fcMoney(labourSplit.semi, money), own: fcMoney(labourSplit.own, money) })}</p>
          )}
        </CardSection>

        {semiCard ? (
          <>
            <SemiCostBlock product={costed} tables={snap.tables} labourNote={labourNeedsRate ? t('fc.labourSetRate') : ''} />
            {id === null ? null : <UsedInBlock cardId={id} onOpen={openCard} />}
            {/* The price fields are kept in the working copy (they come back if the card is switched back to a finished product),
                but are neither drawn nor required while it is semi-finished. */}
            <CardSection title={t('fc.section.price')} help={t('fc.help.price')}>
              <p className={styles.note}>{t('fc.semi.noPriceSection')}</p>
            </CardSection>
          </>
        ) : (
        <>
        {/* The price first, then the VAT it includes and the target it is worked against; under them, the price those suggest
            (13 Sep 2026). */}
        <CardSection title={t('fc.section.price')} help={t('fc.help.price')}>
          <div className={styles.field}>
            <label htmlFor={`${ids}-price`} className={styles.label}>{t('fc.sellingPriceVat', { currency: money.symbol })}</label>
            {numberBox('sellingPrice', `${ids}-price`)}
          </div>

          <div className={styles.field}>
            <label htmlFor={`${ids}-vat`} className={styles.label}>{t('fc.vatRate')}</label>
            <div className={styles.row}>
              <select
                id={`${ids}-vat`}
                className={styles.select}
                value={working.vatSelect}
                onChange={event => { setVatSelect(event.target.value); }}
              >
                <option value="">{t('fc.choose')}</option>
                {vatChoices.map(choice => (
                  <option key={choice.rate} value={String(choice.rate)}>
                    {vatOptionText(choice.key, choice.rate)}
                  </option>
                ))}
                <option value="other">{t('fc.anotherRate')}</option>
              </select>
              <Button
                className={styles.guide}
                aria-label={t('fc.vatGuide.open')}
                onPress={() => { setGuideOpen(true); }}
              >
                <BookOpen aria-hidden="true" />
              </Button>
            </div>
            {working.vatSelect === 'other' ? numberBox('vatRate', `${ids}-vatother`, undefined, true) : null}
          </div>

          <TargetField
            id={`${ids}-target`}
            text={working[NUMBER_KEY.foodCostTarget]}
            invalid={badNumber === 'foodCostTarget'}
            inputRef={boxRef('foodCostTarget')}
            onChange={text => { setNumber('foodCostTarget', text); }}
            product={costed}
          />

          <CardStack>
            <SuggestedPrice
              product={costed}
              tables={snap.tables}
              sellingPrice={costed.sellingPrice}
              held={resaleHeld}
              onUse={price => { setNumber('sellingPrice', String(price)); }}
            />
          </CardStack>
        </CardSection>
        </>
        )}
        <PerKgBlock product={costed} tables={snap.tables} />

        {/* History and Delete stay at the bottom of the box, small and low-key; a new product has neither. */}
        {id === null ? null : (
          <ProductActions
            onHistory={() => { openHistory(id); }}
            onDelete={canManage ? () => { void remove(); } : null}
          />
        )}
      </div>

      {picking === null ? null : (
        <PickDialog
          mode={picking.mode}
          initialQuery={picking.query}
          cardId={productId}
          usedSemiIds={working.components.flatMap(line => (line.kind === 'semi' ? [line.productId] : []))}
          onChoose={choice => {
            const { apply } = picking;
            setPicking(null);
            apply(choice);
          }}
          onClose={() => { setPicking(null); }}
        />
      )}
      {guideOpen ? (
        <VatGuideDialog
          country={country}
          currentRate={vatRateOf(working)}
          onUse={rate => {
            setGuideOpen(false);
            applyVat(rate);
          }}
          onClose={() => { setGuideOpen(false); }}
        />
      ) : null}
      {confirmDialog}
    </section>
  );
}
