import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Printer, Send, ZoomIn } from 'lucide-react';
import { useNavigate } from 'react-router';
import { normalizeShelfLifeDays } from '@mise/shared/catalogue-model';
import { dateText, normalizeLabelProfile, resolveLabel, sizeIdFor, useByDate } from '@mise/shared/label-template-model';
import type { ResolvedLabel } from '@mise/shared/label-template-model';
import { toZpl, zplFits } from '@mise/shared/label-zpl';
import { allergenName, canPrintLabel, outputLanguage } from '@mise/shared/market';
import { buildJob, printerPresence } from '@mise/shared/print-queue-model';
import { roadsFor, whyNoRoad } from '@mise/shared/print-roads';
import type { RoadContext } from '@mise/shared/print-roads';
import { buildLabelAnyway, overrideIsStale, unnamedRows, storedOverrideOf, withIngredientsOverride } from '@mise/shared/label-override';
import { composeIngredientLine } from '@mise/shared/label-pack-text';
import type { PackGapReason, PackNoticeReason } from '@mise/shared/label-pack-text';
import { checkLabelText } from '@mise/shared/label-text-check';
import { buildLabel, declarationText, ingredientLine, LABEL_SHOWS } from '@mise/shared/recipe-label-model';
import type { DraftLabel, LabelShows, RecipeLabelTables } from '@mise/shared/recipe-label-model';
import { ingredientCardAddress } from '@mise/shared/recipe-link';
import { allergensOn } from '@mise/shared/venue-features';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { visibleSectionIds } from '../session/visibility';
import { announceAction } from '../telemetry/usage';
import { Button } from '../ui/Button';
import { copyToClipboard } from '../ui/clipboard';
import { useSendSheet } from '../ui/SendSheet';
import { useAllergenTables } from './allergenTables';
import { useIssueText } from './useIssueText';
import { LabelCard } from './LabelCard';
import { LabelCheckCard } from './LabelCheckCard';
import { LabelOverridePanel } from './LabelOverridePanel';
import type { OverrideDraft } from './labelOverrideDraft';
import { IncompleteLine, PrintAnywayButton, usePrintAnyway } from './PrintAnyway';
import { LabelSheet } from './LabelSheet';
import type { SheetSource } from './LabelSheet';
import { LabelFullScreen } from './LabelFullScreen';
import { useLabelFontPreload } from './labelFontPreload';
import { openPrintHost, closePrintHost } from './printHost';
import { useRecipes, useRecipesStore } from './RecipesContext';
import { maybeQueued } from './recipesSource';
import { useLabelShows } from './labelShows';
import { TO_INGREDIENT_CARD } from './recipesNav';
import { usePresenceClock } from './usePresenceClock';
import { useSheetFit } from './useSheetFit';
import { useStillWaiting } from './useStillWaiting';
import styles from './LabelScreen.module.css';

// What each button of the switch says. KEYS, resolved while drawing: a constant holding the words would freeze the
// language the page booted in (the v1.57.0 defect), and no venue is open when a module is first evaluated.
const SHOW_KEYS: Readonly<Record<LabelShows, MessageKey>> = {
  allergens: 'label.shows.allergens',
  nutrition: 'label.shows.nutrition',
  both: 'label.shows.both',
};

// Why an ingredient could not be written from its pack text, in the interface's words (a KEY, resolved while drawing).
const PACK_REASON_KEYS: Readonly<Record<PackGapReason, MessageKey>> = {
  'no-pack': 'label.pack.noPack',
  brackets: 'label.pack.brackets',
  'no-allergen': 'label.pack.noAllergen',
};

// Why an ingredient was written with the card's own name in front of its list: a NOTICE, never a block.
const PACK_NOTICE_KEYS: Readonly<Record<PackNoticeReason, MessageKey>> = {
  'no-name': 'label.pack.noName',
  traces: 'label.pack.traces',
  'unticked-allergens': 'label.pack.untickedAllergens',
  'unticked-traces': 'label.pack.untickedTraces',
};

// A resolved label that could be laid out (the other answer is «no paper», which is not «no screen»).
type Laid = Extract<ResolvedLabel, { ok: true }>;

// Millimetres as somebody writes them: «76», not «76.0», and «76.5» when it is.
const fmtMm = (n: number): string => String(Math.round(n * 10) / 10);

// ⚠️⚠️ IT IS A DRAFT FOR A HUMAN TO CHECK, AND THE SCREEN SAYS SO ONCE, PLAINLY, AND NEVER SCROLLS IT AWAY. The app
// knows what it was told about its ingredients. It does not know what else was on the bench this morning, what was
// substituted when the van did not come, or that a supplier quietly changed a recipe. A screen that looks like a
// finished label without saying that is the one way this feature can do harm. (The caveat is on every label
// that is drawn.)
//
// ⚠️ THE SWITCH DECIDES WHAT IS WORKED OUT, not merely what is displayed (buildLabel): asking for allergens only does
// not compute a nutrition table that is then hidden, so an ingredient with no nutrition cannot block an allergen label.
//
// ⚠️ FOUR REFUSALS, EACH WITH A TITLE AND ONE SENTENCE, in this order: allergens off; no country (or one the app does
// not support) — deliberately NOT a fallback to English, an English allergen label in Italy is not «a bit off», it is
// non-compliant; the recipe is not fully declared (a REAL plural over how many ingredients, never `n === 1 ?`, which
// is English's rule written into the code); nothing has a weight. Each is read while drawing, so a switch thrown on
// another phone, or a declaration lost there, shows on the next draw instead of a stale label.
//
// ⚠️ THE FOOD WORDS ARE THE VENUE'S COUNTRY'S (`outputLanguage`, read here while drawing) and everything that tells
// somebody what to tap is the interface's (`t()`). What is copied and sent is `declarationText` WITH the nutrition
// table, in the country's language: a copy in English pasted onto Italian packaging is the defect that rule prevents.
//
// ⚠️ UNTIL THE INGREDIENTS HAVE ARRIVED there is no label and no verdict, only a neutral line (every linked row would
// read «not declared» only because nothing had come yet). UNTIL THE PAPER IS KNOWN (`labelConfigKnown`) the card, Copy
// and Send work, the preview says the size has not arrived, and Print is off: a label laid out on the default paper
// could be the wrong paper, and nothing says so on the paper that comes out.
//
// ⚠️ ONE BODY FOR TWO SUBJECTS (23 Nov 2026): a recipe's label screen and the whole cake's. What differs is handed in, never
// copied: the thing buildLabel reads (`recipe`; for a cake, one synthetic recipe), its shelf life and net weight, and optionally the
// tables to judge it by (`source`: a cake judges by Food cost's recipes and ingredients, which it already holds). The rest — the switch,
// the paper, the three print roads, copy and send — is this one function.
export type LabelBodySource = {
  readonly tables: RecipeLabelTables;
  // The recipes and the ingredients have answered.
  readonly loaded: boolean;
  // They cannot be read by this person (the database refused): a sentence instead of a label.
  readonly unreadable: boolean;
};

export type LabelBodyProps = {
  readonly recipe: unknown;
  readonly shelfLifeDays?: unknown;
  readonly netWeightG?: unknown;
  readonly source?: LabelBodySource;
  // Above the switch, always drawn (a cake says what it is made of).
  readonly intro?: ReactNode;
  // Instead of the label, once the ingredients are known: why it cannot be made. null / absent = the recipe's own sentences.
  readonly refusal?: ReactNode | null;
  // Straight under the label card (a cake lists the cards it came from).
  readonly afterCard?: ReactNode;
  // A RECIPE's label screen (step 1b): its ingredients line can be written by hand («Edit by hand», for a person who runs the place) and
  // is read from the recipe. A cake's label has no stored fields and is never editable. The editor's copy (`draft`) is held by the
  // screen, which asks before it is thrown away.
  readonly editable?: boolean;
  readonly draft?: OverrideDraft | null;
  readonly onDraftChange?: (draft: OverrideDraft | null) => void;
  // The door to an ingredient's card from a «no pack text» row. Absent on a recipe's own label: the screen goes there itself. A cake label
  // (`source` given) has only the door its editor hands in (it parks the unsaved cake first), and none at all when it hands none.
  readonly onOpenIngredient?: (ingredientId: string) => void;
};

// Nothing to tell: the default of a screen that does not care.
const NO_CHANGE = (): void => undefined;

export function LabelBody({ recipe, shelfLifeDays, netWeightG, source, intro, refusal, afterCard, editable = false, draft = null, onDraftChange = NO_CHANGE, onOpenIngredient }: LabelBodyProps) {
  const { t } = useT();
  const { location, locationId, user, canManage, role } = useSession();
  const navigate = useNavigate();
  const store = useRecipesStore();
  const { recipes, ingredients, ingredientsLoaded: ownLoaded, labelConfig, labelConfigKnown, printAgents } = useRecipes();
  const ownTables = useAllergenTables(recipes, ingredients);
  const tables = source?.tables ?? ownTables;
  const ingredientsLoaded = source ? source.loaded : ownLoaded;
  const [shows, setShows] = useLabelShows();
  const [send, sendSheet] = useSendSheet();
  const [note, setNote] = useState<MessageKey | null>(null);
  // A job is on its way to the shop computer: Print is dead until it has landed or failed. The ref is the real
  // guard (two taps in one frame both see the state as it was); the state only draws the button off.
  const [sending, setSending] = useState(false);
  // The magnifier: the view is open for exactly the label (`signature`) it was opened on, so it ends by itself when the label changes under it.
  const [zoomedOn, setZoomedOn] = useState<string | null>(null);
  const zoomButton = useRef<HTMLButtonElement>(null);
  const sendingRef = useRef(false);
  const reasonId = useId();
  const stillWaiting = useStillWaiting(!ingredientsLoaded);
  useLabelFontPreload();

  const lang = outputLanguage(location);
  // ⚠️ ONLY WHO MAY OPEN SUPPLIERS GETS A DOOR TO AN INGREDIENT'S CARD (the same question the rail and the allergen card ask).
  const mayOpenSuppliers = visibleSectionIds(location, canManage, role).has('suppliers');
  const goToIngredient = (id: string) => {
    const address = ingredientCardAddress(id);
    if (address !== null) void navigate(address, { state: TO_INGREDIENT_CARD });
  };
  const door = onOpenIngredient ?? (source === undefined && mayOpenSuppliers ? goToIngredient : undefined);
  const allergens = allergensOn(location);
  const printable = canPrintLabel(location) && lang !== null;
  const profile = useMemo(() => normalizeLabelProfile(labelConfig), [labelConfig]);

  const label = useMemo(() => buildLabel(recipe, tables, { shows }), [recipe, tables, shows]);

  // ⚠️ «PRINT ANYWAY» AND THE HAND-WRITTEN LINE (step 1b, 30 Nov 2026) — see PrintAnyway.tsx and label-override.ts. `anywayLabel` is the label
  // built although some ingredients are not declared (null when it cannot be made at all: nothing has a weight, which is never overridden).
  const anywayLabel = useMemo(
    () => (!label.ok && label.reason === 'not-declared' && label.gaps.length > 0 ? buildLabelAnyway(recipe, tables, { shows }) : null),
    [label, recipe, tables, shows],
  );
  // ⚠️ THE HAND-WRITTEN LINE EXISTS ONLY WHERE THE LABEL TEXT CAN BE CHECKED (Italian output): elsewhere nothing would bold the allergen words
  // or hold the text against the recipe's allergens. A line already stored for such a venue is NOT printed: the automatic line is.
  const checkAvailable = lang !== null && checkLabelText('', { lang, declared: [], mayContain: [] }).available;
  const stored = useMemo(() => (editable && checkAvailable ? storedOverrideOf(recipe) : null), [editable, checkAvailable, recipe]);
  // The label whose allergens the typed line is held against, whether or not «Print anyway» has been chosen yet.
  const judged: DraftLabel | null = label.ok ? label : anywayLabel;
  // ⚠️ THE INGREDIENTS LINE IS COMPOSED FROM THE PACK TEXTS (30 Nov 2026, the owner's «opzione A»; shared/label-pack-text.ts): each ingredient
  // prints the list he typed from its packaging, not its invoice-ish name. It is done only where the Italian text check exists — the one
  // language the composer's capitals and the check read; elsewhere the line stays the names, exactly as before. An ingredient with no pack
  // text, with brackets not closed, or with an allergen the text does not name in capitals, is a GAP: the label is not complete until it is
  // closed (or printed anyway). Several components with NO name in front (1 Dec 2026) is only a NOTICE: the card's own name is put in front,
  // the label is drawn and printed as it is, and the notice above it holds the door to the card.
  const composeOn = checkAvailable;
  const composedJudged = useMemo(
    () => (composeOn && judged !== null ? composeIngredientLine(judged, tables) : null),
    [composeOn, judged, tables],
  );
  // ⚠️ A STORED HAND LINE GETS PAST THE PACK GAPS: what is printed is the person's own text (held against the recipe by its own check below),
  // so an ingredient with no pack text has nothing to hold the label back for. The stale test still reads the composed line.
  const packGaps = stored !== null ? [] : (composedJudged?.gaps ?? []);
  // ⚠️ NOTICES NEVER HOLD THE LABEL: not in `shown`, not in `reasons`, not in `overrideSignature` (nobody is asked «Print anyway» about them).
  // A stored hand line replaces the composed line, so `no-name` and `traces` (about that line) go with it; the two `unticked-*` notices are
  // about the ticks, which still build the «Contains» and «May contain» lines under a hand-written one, so they stay.
  const packNotices = (composedJudged?.notices ?? []).filter(notice => stored === null || notice.reason === 'unticked-allergens' || notice.reason === 'unticked-traces');
  const check = useMemo(() => {
    if (judged === null || lang === null) return null;
    if (stored !== null) return checkLabelText(stored.text, { lang, declared: judged.allergens, mayContain: judged.mayContain });
    // ⚠️ `mayContain` IS EMPTY ON PURPOSE: the trace sentences are stripped from the composed list and the «May contain» line under it is built
    // from the ticked codes, so demanding the traces inside the list would raise a false ERROR for every trace.
    return composedJudged === null ? null : checkLabelText(composedJudged.line, { lang, declared: judged.allergens, mayContain: [] });
  }, [stored, judged, lang, composedJudged]);
  const issueText = useIssueText();
  const errorTexts = check === null ? [] : check.errors.map(issueText);
  const packReasons = packGaps.map(gap => `${gap.name} · ${t(PACK_REASON_KEYS[gap.reason])}`);
  // ⚠️ WHAT THE PERSON SAYS «Print» TO IS THE WHOLE OF IT: the top-level undeclared rows, the unnamed rows at any depth, and the check errors.
  // The signature adds why each top-level row is missing, so a sub-recipe deleted (a new reason) asks again.
  const nested = useMemo(() => (label.ok ? [] : (unnamedRows(recipe, tables, 1) ?? [])), [label, recipe, tables]);
  const gapLabels = label.ok ? [] : label.gaps.map(gap => gap.label);
  const reasons = [...new Set([...gapLabels, ...nested, ...packReasons, ...errorTexts])];
  // The allergens the label will name are part of it too: an ingredient INSIDE a sub-recipe that loses its check changes no gap and no
  // unnamed row, but it changes what «Contains» says — and that asks again.
  const overrideSignature = JSON.stringify([label.ok ? [] : label.gaps.map(gap => [gap.label, gap.reason]), nested, packGaps.map(gap => [gap.id, gap.reason]), errorTexts, anywayLabel === null,
    anywayLabel === null ? null : [anywayLabel.allergens, anywayLabel.mayContain]]);
  const anyway = usePrintAnyway({ recipeId: (recipe as { id?: unknown } | null)?.id, recipeName: (recipe as { name?: unknown } | null)?.name, model: 'standard', reasons, signature: overrideSignature });
  // What is drawn: the complete label, or — once chosen — the one built although it is not complete. A label whose ingredients are all
  // declared but one of which has no usable pack text is NOT complete either.
  const shown: DraftLabel | null = label.ok && packGaps.length === 0 ? label : (anyway.active ? judged : null);
  // ⚠️ THE LABEL IS LAID OUT AND MEASURED BEFORE «Print anyway» IS CHOSEN (the preview of the blocked label is drawn out of sight): the
  // button is offered only when that label would really print — it fits the paper and a road to print it exists.
  const candidate: DraftLabel | null = shown ?? (canManage ? judged : null);
  // The composed line of the label that is drawn: `candidate` is `judged` or nothing, so the line worked out on `judged` is its line.
  const composedLine = candidate === null || composedJudged === null ? '' : composedJudged.line;
  const automaticLine = candidate === null ? '' : (composeOn ? composedLine : ingredientLine(candidate));
  const typedLine = stored !== null && candidate !== null ? stored.text : null;
  // The ingredients line the paper, the card, the copy and the message say: the hand-written one, else the composed one, else (null) the names.
  const printedLine = typedLine ?? (composeOn && candidate !== null ? composedLine : null);
  // ⚠️ ERRORS OF THE TYPED LINE STOP THE PRINTING, as on the image label, until «Print anyway» is chosen.
  const checkStops = check !== null && check.errors.length > 0 && !anyway.active;
  // ⚠️ A HAND-WRITTEN LINE THAT THE RECIPE HAS OUTGROWN IS HELD BACK FROM EVERYBODY WHO MAY NOT RESOLVE IT: a person who runs the place
  // may rebuild it or keep it; anybody else sees it, is told to ask, and cannot print, copy or send it meanwhile.
  const stale = stored !== null && overrideIsStale(stored.basis, automaticLine);
  const heldBack = stale && !canManage;
  const checkId = useId();
  const staleId = useId();
  // Print, Copy and Send are off for either reason; the sentence that says why is the one they point at.
  const stopsPrint = checkStops || heldBack;
  const whyStopped = heldBack ? staleId : (checkStops ? checkId : undefined);

  // ⚠️ THE DATE IS WORKED OUT FROM TODAY, EVERY TIME THIS SCREEN DRAWS. The recipe knows how long the food keeps;
  // only the morning knows when it was made. A date stored on the recipe would be yesterday's the moment somebody
  // came in. And a recipe with no shelf life produces NO date at all, never today's (useByDate refuses a missing
  // one rather than reading it as zero days, which would print today as a USE BY on food that keeps for a week).
  const due = useByDate(normalizeShelfLifeDays(shelfLifeDays));
  const dateLine = due !== null && lang !== null ? dateText(due, lang) : '';
  // A refusal the caller names (a cake with a card that cannot be walked) means NO paper: the label drawn from what is left would be
  // a complete-looking one over rows that are missing.
  const refused = refusal !== undefined && refusal !== null;

  const laid: ResolvedLabel | null = useMemo(() => {
    if (candidate === null || refused || lang === null || !labelConfigKnown || !allergens || !printable) return null;
    const resolved = resolveLabel(candidate, profile, { netWeightG, dateText: dateLine }, lang);
    // The hand-written line, else the line composed from the pack texts, takes the place of the automatic ingredients block on the paper
    // and in the printer's code (the same plain text + bold runs path: the printer's code reads `text`).
    return resolved.ok && printedLine !== null ? withIngredientsOverride(resolved, printedLine) : resolved;
  }, [candidate, printedLine, refused, lang, labelConfigKnown, allergens, printable, profile, netWeightG, dateLine]);
  const sheet: Laid | null = laid !== null && laid.ok ? laid : null;
  // Everything the fit depends on, as one string: the measurement is taken again when it changes, not on every draw.
  // «Is it the real preview or the one out of sight» is part of it: the node that is measured changes with that.
  const signature = useMemo(() => JSON.stringify([sheet, shown !== null]), [sheet, shown]);
  const { hostRef, sheetRef, face, fit } = useSheetFit(sheet, signature);
  // ⚠️ THE ZOOM VIEW ENDS WITH ITS LABEL, AND THE FOCUS COMES BACK TO THE MAGNIFIER ON EVERY ROAD OUT (×, Escape, the label changing under it):
  // the dialog is already closed when this runs (a modal page behind is inert, focus() would do nothing). A stale `zoomedOn` is cleared so the
  // view can never reopen by itself if the label comes back to the same signature. Never focus a detached node.
  const zoomOpen = sheet !== null && zoomedOn === signature;
  const wasZoomOpen = useRef(false);
  useEffect(() => {
    if (zoomedOn !== null && zoomedOn !== signature) setZoomedOn(null);
    if (wasZoomOpen.current && !zoomOpen && zoomButton.current?.isConnected) zoomButton.current.focus({ preventScroll: true });
    wasZoomOpen.current = zoomOpen;
  }, [zoomOpen, zoomedOn, signature]);

  // ⚠️ THREE ROADS, DECIDED BY THE SHARED PORT (print-roads.ts) from what is true RIGHT NOW. `printerReady` is the
  // shop computer's heartbeat judged against a clock that moves while this screen is open (usePresenceClock); it
  // is never stored by the app. Firestore's own offline cache can replay the last print-agents document to a phone
  // that opened offline, and the 12-minute stale limit in printerPresence bounds how long that is believed.
  // `zplFits` is the ZPL writer's own estimate (no browser can measure the printer's paper). What the DEVICE can do
  // is asked at draw time, never cached: a road offered that is not there is a button that fails on tap.
  const isZebra = sheet !== null && sheet.printerLanguage === 'zpl';
  const { now, refresh: refreshClock } = usePresenceClock(isZebra);
  const roadContext: RoadContext = {
    printerReady: printerPresence(printAgents, now).ready,
    zplFits: resolved => zplFits(resolved as ResolvedLabel),
    device: { canPrint: typeof window.print === 'function', hasClipboard: typeof navigator !== 'undefined' && !!navigator.clipboard },
  };
  const roads = sheet !== null ? roadsFor(sheet, roadContext) : [];
  // The label as laid out would really come out: it fits the paper (MEASURED, never estimated) and there is a road to print it.
  const wouldPrint = sheet !== null && fit !== null && fit.measured && fit.fits && roads.length > 0;
  // ⚠️ WHEN THE ROAD CHANGES, THE LAST ANSWER GOES. «Copied — paste it onto the printer» beside a button that now
  // says Print, or «Sent to the shop computer» beside «the shop computer is not answering», describes a road that is
  // no longer the one on offer (driven 14 Oct 2026). Cleared while drawing, the React way to follow a changed input.
  const firstRoad = roads[0]?.id ?? null;
  // The first road as of the latest draw, for an answer that arrives after an await (see press()).
  const firstRoadRef = useRef(firstRoad);
  firstRoadRef.current = firstRoad;
  const [noteRoad, setNoteRoad] = useState(firstRoad);
  if (noteRoad !== firstRoad) {
    setNoteRoad(firstRoad);
    if (note !== null) setNote(null);
  }

  // ⚠️ The copied and sent text says what the paper says: with a hand-written line, or the line composed from the pack texts, that line
  // stands where the ingredients were.
  const copyText = (): string => {
    if (shown === null || lang === null) return '';
    const said = printedLine === null ? shown : { ...shown, ingredients: [{ id: 'by-hand', name: printedLine, grams: 0, allergens: [], emphasise: false }] };
    return declarationText(said, lang);
  };

  const copy = async () => {
    if (stopsPrint) return;
    const ok = await copyToClipboard(copyText());
    setNote(ok ? 'label.copied' : 'label.copyFailed');
  };

  // Put the sheet on paper through the system's dialog.
  //
  // ⚠️ THE HOST IS BUILT NOW AND IS NOT THIS SCREEN'S (printHost.tsx): a direct child of <body> (label-print.css hides
  // everything else with one derived rule), at the size the MEASUREMENT chose, taken away once the print is over AND
  // the person is back in the page. On Android Chrome window.print() returns at once and the dialog stays up while
  // the page carries on; a host that went with this screen would print a blank page. It is NOT called `.preview-overlay`: that class holds back a
  // compulsory update for as long as it exists in the current app, and the habit is kept.
  const print = () => {
    if (stopsPrint || sheet === null || fit === null || !fit.measured || !fit.fits || roads[0]?.id !== 'os-print') return;
    openPrintHost(sheet as SheetSource, fit.fontMm, sizeIdFor(profile));
    try {
      window.print();
      announceAction('label-printed');
    } catch {
      closePrintHost();
    }
  };

  // The agent road: the label's ZPL goes into the queue the shop computer reads.
  //
  // ⚠️ IT CAN ONLY EVER SAY «SENT», NEVER «PRINTED»: raw bytes to a printer come back with nothing, so the app cannot
  // know the paper came out and must not imply it. And it is NOT local-first (the source awaits the write): a tap
  // that reported success without the job having reached the database would leave somebody standing at a printer
  // that never moves. `createdBy` is the signed-in account and `bakery` the open venue, both read at tap time —
  // the rules check them against the account and against the folder the job lands in.
  const sendToShopComputer = async (resolved: Laid): Promise<boolean | 'unknown'> => {
    const payload = toZpl(resolved, { copies: 1 });
    const job = payload === '' ? null : buildJob({ payload, copies: 1, createdBy: user?.uid, bakery: locationId, now: Date.now() });
    if (job === null) return false;
    try {
      await store.queuePrintJob(job as unknown as Record<string, unknown>);
      return true;
    } catch (error) {
      // Only the answer was lost: the label may be coming out, so nobody is told to try again.
      return maybeQueued(error) ? 'unknown' : false;
    }
  };

  // The ZPL road: the printer's own language to the clipboard, to be dropped onto the printer on the shop computer.
  // ⚠️ copyToClipboard, never navigator.clipboard.writeText: the write can hang when the page loses focus.
  const copyPrinterCode = async (resolved: Laid): Promise<boolean> => {
    const payload = toZpl(resolved, { copies: 1 });
    return payload !== '' && await copyToClipboard(payload);
  };

  // The Print button, by the road it is showing. Still needs a measured fit that fits, as the system's dialog does.
  const press = async () => {
    const road = roads[0];
    if (stopsPrint || sheet === null || fit === null || !fit.measured || !fit.fits || road === undefined) return;
    if (road.id === 'os-print') {
      print();
      return;
    }
    // ⚠️ ONLY A SECOND AGENT SEND IS REFUSED while one is in flight: queueing is a network round trip, two taps are
    // two labels, and the second one is the one nobody wanted. The guard is on the agent road ALONE because a send
    // still waiting for its answer (up to 20 seconds) must not also kill the
    // clipboard fallback the screen offers once the heartbeat has gone stale.
    if (road.id === 'agent' && sendingRef.current) return;
    if (road.id === 'agent') {
      // ⚠️ RE-JUDGED AT TAP TIME: the 30 s clock may be behind (a phone woken from sleep whose interval has not
      // fired yet). A job queued for a computer that stopped answering is a tap that looks like it worked. Queue
      // nothing, and re-read the clock so the screen redraws with the true road and the «not answering» sentence.
      if (!printerPresence(printAgents, Date.now()).ready) {
        refreshClock();
        return;
      }
      sendingRef.current = true;
      setSending(true);
    }
    // The old sentence goes first, so an answer is never mistaken for the one before it.
    setNote(null);
    let ok: boolean | 'unknown' = false;
    try {
      ok = road.id === 'agent' ? await sendToShopComputer(sheet) : await copyPrinterCode(sheet);
    } finally {
      if (road.id === 'agent') {
        sendingRef.current = false;
        setSending(false);
      }
    }
    if (ok === true) announceAction('label-printed');
    // ⚠️ AN ANSWER FOR A ROAD THAT IS NO LONGER ON OFFER IS NOT SHOWN: the note is cleared when the road changes
    // (above), and a send that lands afterwards would put «Sent to the shop computer» back beside «not answering».
    if (firstRoadRef.current !== road.id) return;
    if (road.id === 'agent') setNote(ok === 'unknown' ? 'print.outcome.unconfirmed' : ok ? 'label.print.queued' : 'label.print.queueFailed');
    else setNote(ok ? 'label.print.zplCopied' : 'label.copyFailed');
  };

  const blocked = (sentence: string) => (
    <div className={styles.blocked}>
      <p className={styles.blockedTitle}>{t('label.blocked')}</p>
      <p className={styles.blockedText}>{sentence}</p>
    </div>
  );

  // The notices, above the label (and above the blocked panel when another gap holds it too). The same row as a gap's, in the warning ground.
  const noticeStrip = packNotices.length === 0 ? null : (
    <ul className={styles.notices}>
      {packNotices.map(notice => (
        <li key={`${notice.id}-${notice.reason}`} className={styles.packGap}>
          <span className={styles.packGapWords}>
            <span className={styles.packGapName}>{notice.name}</span>
            {' · '}
            <span className={styles.packGapReason}>
              {t(PACK_NOTICE_KEYS[notice.reason], { list: (notice.codes ?? []).map(code => allergenName(code, lang)).join(', ') })}
            </span>
          </span>
          {door !== undefined ? (
            <Button aria-label={t('cat.alg.openFor', { name: notice.name })} onPress={() => { door(notice.id); }}>{t('cat.alg.open')}</Button>
          ) : null}
        </li>
      ))}
    </ul>
  );

  let content;
  let measuring: ReactNode = null;
  if (!allergens) {
    content = blocked(t('label.blocked.allergensOff'));
  } else if (lang === null || !printable) {
    content = blocked(t('label.blocked.noCountry'));
  } else if (source?.unreadable === true) {
    // ⚠️ A person who may not read the ingredients or the recipes gets this sentence, never a label drawn from what happened to arrive.
    content = blocked(t('cakes.label.unreadable'));
  } else if (!ingredientsLoaded) {
    content = (
      <div>
        <p className={styles.checking} aria-busy="true">{t('recipes.allergensChecking')}</p>
        {stillWaiting ? <p className={styles.checking}>{t('recipes.allergensStillWaiting')}</p> : null}
      </div>
    );
  } else if (refusal !== undefined && refusal !== null) {
    // The caller names what stands in the way in its own words (a cake names cards, not one recipe's rows).
    content = refusal;
  } else if (shown === null) {
    // `label` is not ok here (shown is the label whenever it is). ⚠️ ONLY THE UNDECLARED INGREDIENTS CAN BE PRINTED ANYWAY, and only
    // by a person who runs the place: «no ingredients with a weight» (anywayLabel is null then) never is.
    // A label that is `ok` but is held here has only pack-text gaps: the «not declared» sentence would be untrue.
    const sentence = label.ok ? null : (label.reason === 'no-ingredients' || label.gaps.length === 0)
      ? t('label.blocked.noWeights')
      // Not declared with no row to name is a recipe with no rows at all: say that, not «0 ingredients…».
      : t('label.blocked.notDeclared', { n: label.gaps.length });
    content = (
      <>
      {noticeStrip}
      <div className={styles.blocked}>
        {/* Only pack gaps: one title, the approved mockup's «Etichetta non completa», not two in a row. */}
        <p className={styles.blockedTitle}>{t(sentence === null ? 'label.incomplete' : 'label.blocked')}</p>
        {sentence === null ? null : <p className={styles.blockedText}>{sentence}</p>}
        {packGaps.length === 0 ? null : (
          <div className={styles.packGaps}>
            {sentence === null ? null : <p className={styles.packGapsTitle}>{t('label.incomplete')}</p>}
            <ul className={styles.packGapList}>
              {packGaps.map(gap => (
                <li key={gap.id} className={styles.packGap}>
                  <span className={styles.packGapWords}>
                    <span className={styles.packGapName}>{gap.name}</span>
                    {' · '}
                    <span className={styles.packGapReason}>{t(PACK_REASON_KEYS[gap.reason])}</span>
                  </span>
                  {door !== undefined ? (
                    <Button aria-label={t('cat.alg.openFor', { name: gap.name })} onPress={() => { door(gap.id); }}>{t('cat.alg.open')}</Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        {judged !== null && anyway.may && wouldPrint ? <PrintAnywayButton onPress={() => { void anyway.ask(); }} /> : null}
      </div>
      </>
    );
    // ⚠️ OUT OF SIGHT, NOT OUT OF LAYOUT: the label that could be printed anyway is drawn here only so the browser can measure it.
    measuring = sheet === null ? null : (
      <div aria-hidden="true" className={styles.measuring}>
        <div className="lab-preview" ref={hostRef}>
          <LabelSheet ref={sheetRef} resolved={sheet as SheetSource} fontMm={fit?.fontMm ?? sheet.fontMm} />
        </div>
      </div>
    );
  } else {
    const width = sheet === null ? '' : fmtMm(sheet.widthMm);
    const height = sheet === null ? '' : fmtMm(sheet.heightMm);
    const tooBig = sheet === null ? '' : t('label.print.tooBig', { w: width, h: height });

    // ⚠️ FOUR REASONS, FOUR SENTENCES, IN THIS ORDER. «It will not fit» sends somebody to buy bigger labels; «the shop
    // computer is not answering» sends them to switch it on; «this device cannot reach a printer» sends them to a
    // computer that can. One sentence for all of them sends most people to the wrong place. And the venue's printer
    // decides which roads exist, not only the device. A fallback road may replace the road; never the explanation.
    let why: string | null = null;
    if (sheet !== null) {
      const reason = whyNoRoad(sheet, roadContext);
      if (face === 'failed') why = t('label.preview.fontMissing');
      else if (fit !== null && fit.measured && !fit.fits) why = tooBig;
      else if (reason === 'too-big-for-printer') why = tooBig;
      else if (sheet.printerLanguage === 'zpl' && roadContext.printerReady !== true) why = t('label.print.printerOffline');
      else if (roads.length === 0) why = t('label.print.noRoad');
    }

    // ⚠️ DISABLED, NOT HIDDEN: a missing button is a feature somebody goes looking for; a disabled one beside the
    // sentence explaining it is an answer. And it is the MEASUREMENT that enables it — never the estimate, and
    // never an answer from a node nothing could measure.
    const canPress = wouldPrint && !stopsPrint;
    // ⚠️ THE BUTTON SAYS WHAT IT WILL DO: on a Zebra it queues or copies instead of opening a dialog, and a button
    // called «Print» that silently copies is a button nobody trusts twice. The road carries its own words (a KEY).
    const reasonIds = [labelConfigKnown ? null : `${reasonId}-paper`, why === null ? null : `${reasonId}-why`]
      .filter((id): id is string => id !== null).join(' ');
    const printWords: MessageKey = roads[0] === undefined ? 'label.print' : roads[0].labelKey as MessageKey;
    const measured = fit !== null && fit.measured && sheet !== null ? fit : null;

    content = (
      <>
        {/* ⚠️ ON SCREEN ONLY, above the preview: never on the paper, in the printer's code or in the copied text. */}
        {noticeStrip}
        {anyway.active ? <IncompleteLine /> : null}
        {sheet !== null ? (
          <div className={styles.zoomRow}>
            <button
              ref={zoomButton}
              type="button"
              className={styles.zoomButton}
              aria-label={t('label.zoom')}
              onClick={() => { setZoomedOn(signature); }}
            >
              <ZoomIn aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {sheet !== null ? (
          <div className="lab-preview" ref={hostRef}>
            <LabelSheet ref={sheetRef} resolved={sheet as SheetSource} fontMm={fit?.fontMm ?? sheet.fontMm} />
          </div>
        ) : null}
        {sheet !== null ? (
          <p className="lab-preview-note" hidden={measured === null}>
            {measured === null ? '' : t(measured.factor < 1 ? 'label.preview.scaled' : 'label.preview.actualSize', { w: width, h: height })}
          </p>
        ) : null}
        {/* ⚠️ THE WHY IS A POLITE LIVE REGION, AND THE REGION IS ALWAYS THERE: the sentence inside it comes and goes (a
            resize, the typeface arriving), and only a region that already exists announces what is put into it — once,
            not on every draw. The Print button points at the sentence when it is off for a reason. */}
        <div role="status">
          {labelConfigKnown ? null : <p className="lab-nofit" id={`${reasonId}-paper`}>{t('label.preview.paperUnknown')}</p>}
          {why === null ? null : <p className="lab-nofit" id={`${reasonId}-why`}>{why}</p>}
        </div>

        {/* Nothing to show (an employee with no stored line; a venue whose labels are not Italian): no panel, no empty box. */}
        {editable && (stored !== null || (canManage && checkAvailable)) ? (
          <LabelOverridePanel
            recipeId={String((recipe as { id?: unknown } | null)?.id ?? '')}
            stored={stored}
            automaticLine={automaticLine}
            stale={stale}
            canManage={canManage}
            canEdit={checkAvailable}
            draft={draft}
            onDraftChange={onDraftChange}
            staleId={staleId}
            checkOf={text => (judged === null || lang === null ? null : checkLabelText(text, { lang, declared: judged.allergens, mayContain: judged.mayContain }))}
            describe={issueText}
            overridden={anyway.active}
          />
        ) : null}
        <LabelCard label={shown} shows={shows} {...(printedLine === null ? {} : { ingredientsText: printedLine })} />
        {check !== null ? (
          <LabelCheckCard
            id={checkId}
            check={check}
            describe={issueText}
            overridden={anyway.active}
            action={anyway.may && !anyway.active && wouldPrint ? <PrintAnywayButton onPress={() => { void anyway.ask(); }} /> : null}
          />
        ) : null}
        {afterCard}
        {sheet !== null && zoomOpen ? (
          <LabelFullScreen
            name={shown.name || t('label.zoom')}
            resolved={sheet as SheetSource}
            fontMm={fit?.fontMm ?? sheet.fontMm}
            onClose={() => { setZoomedOn(null); }}
          />
        ) : null}

        <div className={styles.actions}>
          {/* A paper that could not be laid out has no Print button at all (no paper is not no screen); an unknown
              paper has one, off. */}
          {laid !== null && !laid.ok ? null : (
            <button
              type="button"
              className={`${styles.button} ${styles.printButton}`}
              disabled={!canPress || (sending && roads[0]?.id === 'agent')}
              aria-describedby={!canPress && (reasonIds !== '' || stopsPrint) ? [reasonIds, whyStopped ?? ''].filter(Boolean).join(' ') : undefined}
              onClick={() => { void press(); }}
            >
              <Printer aria-hidden="true" />
              <span>{t(printWords)}</span>
            </button>
          )}
          <button type="button" className={styles.button} disabled={stopsPrint} aria-describedby={stopsPrint ? whyStopped : undefined} onClick={() => { void copy(); }}>
            <span>{t('label.copy')}</span>
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={stopsPrint}
            aria-describedby={stopsPrint ? whyStopped : undefined}
            onClick={() => { send({ subject: shown.name || '', text: copyText() }); }}
          >
            <Send aria-hidden="true" />
            <span>{t('ui.send')}</span>
          </button>
          <span role="status" className={styles.status}>{note === null ? '' : t(note)}</span>
        </div>
        {/* The mail road OPENS the mail app, it does not send: the sheet says so where it is read. */}
        {sendSheet}
      </>
    );
  }

  return (
    <div className={styles.body}>
      {intro}
      <div className={styles.switch} role="group" aria-label={t('label.whatItShows')}>
        {LABEL_SHOWS.map(key => (
          <button
            key={key}
            type="button"
            className={key === shows ? `${styles.switchButton} ${styles.switchOn}` : styles.switchButton}
            aria-pressed={key === shows}
            onClick={() => { setShows(key); }}
          >
            {t(SHOW_KEYS[key])}
          </button>
        ))}
      </div>
      {content}
      {measuring}
      {anyway.dialog}
    </div>
  );
}
