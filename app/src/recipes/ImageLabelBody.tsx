import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Printer } from 'lucide-react';
import type { CatalogueRecipe } from '@mise/shared/catalogue-model';
import { inkLikePillow, measureLikePillow, unsupportedChars } from '@mise/shared/label-image-fonts';
import type { LabelMetrics } from '@mise/shared/label-image-fonts';
import {
  BODY_PX, SMALL_BOLD_PX, S, ingredientWords, layoutLogoLabel, producedOnWord,
} from '@mise/shared/label-image-layout';
import { layoutNoLogoLabel } from '@mise/shared/label-image-layout-nologo';
import type { NoLogoLabelInput, NoLogoLabelLayout } from '@mise/shared/label-image-layout-nologo';
import type { AllergenCode } from '@mise/shared/allergen-model';
import type { LogoLabelInput, LogoLabelLayout } from '@mise/shared/label-image-layout';
import type { Bitmap } from '@mise/shared/label-image-raster';
import { checkLabelText, runsOf } from '@mise/shared/label-text-check';
import type { CheckIssue } from '@mise/shared/label-text-check';
import { normalizeLabelProfile } from '@mise/shared/label-template-model';
import { canPrintLabel, outputLanguage } from '@mise/shared/market';
import { anywayAllergens } from '@mise/shared/label-override';
import { canLabel, recipeAllergens } from '@mise/shared/recipe-allergen-model';
import { imageAgentState, imageLabelJob } from '@mise/shared/image-label-print';
import { MAX_IMAGE_COPIES, MAX_JOB_CHARS, imageLabelZpl } from '@mise/shared/zpl-z64';
import { allergensOn } from '@mise/shared/venue-features';
import type { MessageKey } from '../i18n/en';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';
import { announceAction } from '../telemetry/usage';
import { copyToClipboard } from '../ui/clipboard';
import { useAllergenTables } from './allergenTables';
import { useIssueText } from './useIssueText';
import { imageLabelChoice } from './imageLabelData';
import { browserDeflate } from './labelDeflate';
import { bitmapPng, loadLogoImage, paintBitmap, renderLogoLabelBitmap, renderNoLogoLabelBitmap } from './labelCanvas';
import { useLabelFonts } from './labelFonts';
import { labelTextsOf, labelTitleOf } from './labelTexts';
import { IncompleteLine, PrintAnywayButton, usePrintAnyway } from './PrintAnyway';
import { closePrintHost, openImagePrintHost } from './printHost';
import { useRecipes, useRecipesStore } from './RecipesContext';
import { useLabelLogo } from './useLabelLogo';
import { useLabelMetrics } from './useLabelMetrics';
import { usePresenceClock } from './usePresenceClock';
import { useStillWaiting } from './useStillWaiting';
import styles from './LabelScreen.module.css';
import own from './ImageLabelBody.module.css';

// The label screen for the two image models, «with logo» and «without logo»: the product label, 80 × 60 mm, drawn as an IMAGE (the
// owner's script, ported in shared/src/label-image-*.ts; the model decides the layout and whether there is a logo at all) and put on paper through the shop computer's print queue, through the system's
// print dialog, or as the Zebra's own code to paste into its setup program. NEW IN MISE 2 (no original in js/).
//
// ⚠️⚠️ THE ROAD OF PRINT IS THE SHOP COMPUTER'S HEARTBEAT, NOT THE VENUE'S PRINTER SETTING (shared/image-label-print.ts).
// The standard label asks the venue whether its printer is a Zebra; the image label IS a Zebra label by construction and
// its settings hide that card, so the only question is whether a computer that knows this label is listening right now.
// If it is, Print queues the job; if not, Print opens the system's dialog as it always did, and says why when a computer
// has reported before (a venue that never had one is told nothing).
//
// ⚠️ THE QUEUE ROAD CAN ONLY SAY «SENT», NEVER «PRINTED»: raw bytes to a printer come back with nothing. It re-judges the
// heartbeat at tap time and refuses a second send while one is in flight, exactly as the standard label does.
//
// ⚠️⚠️ WHAT YOU SEE IS WHAT THE PRINTER GETS. The preview is the very 640 × 480 dots the printer receives (and the print
// dialog's picture is a PNG of the same dots), never a second drawing of the same text: the screen cannot show a label
// that the printer would then draw differently.
//
// ⚠️⚠️ TOO LONG, TOO WIDE OR WITH A LETTER THE FONTS DO NOT HOLD IS REFUSED, NEVER SHRUNK AND NEVER CUT: the layout says so
// (`refused`), the screen names every reason in one sentence, draws nothing and offers no Copy and no Print. The
// ingredients are printed at the smallest size the law allows; a label with less is not a label.
//
// ⚠️⚠️ THE FOOD WORDS ARE THE COUNTRY'S (`outputLanguage`, declared once in each of the two components, read while
// drawing), the sentences that tell somebody what to tap are the interface's (`t()`). The text CHECK reads Italian only
// (the owner's lists are Italian): any other language gets a plain note, never an Italian check pretending to read
// English. It does not replace the HACCP consultant, and the caveat below says so on every label.
//
// ⚠️ ERRORS STOP THE PRINTING, WARNINGS DO NOT. An allergen in small letters, a beer without ORZO, a lecithin of unsaid
// origin, an allergen or a trace Mise knows the recipe holds that the text never names: Copy and Print are off, beside
// the sentence that says why. Wine, chocolate and margarine only ask to be verified.
//
// ⚠️⚠️ A RECIPE WHOSE ALLERGENS ARE NOT FULLY DECLARED GETS NO LABEL, exactly as on the standard label: the reason, and
// nothing to print or copy. The typed text is somebody's own words, and with an ingredient Mise knows nothing about there
// is nothing to hold them against — an allergen the text forgot would go on the food unnoticed. (Until 25 Oct 2026 this
// was only a warning; the owner chose the block.)

// What the screen needs of either layout (the «with logo» one and the «no logo» one): what to draw and why it may be refused.
type ImageLayout = Pick<LogoLabelLayout, 'elements' | 'titleLines' | 'titleSize' | 'tooLong' | 'tooWide' | 'unmeasurable' | 'refused'>
  & Partial<Pick<NoLogoLabelLayout, 'missing'>>;
type ImageInput = Pick<LogoLabelInput, 'ingredients' | 'header' | 'producedOn'>;

// 80 mm in CSS pixels (96 to the inch): the width the preview has when the screen is wide enough to show it real size.
const ACTUAL_PX = (80 * 96) / 25.4;

// A note under the buttons: the key and its words, translated while drawing so a language switch is followed.
type Note = { readonly key: MessageKey; readonly params?: Readonly<Record<string, string | number>> } | null;

// Copies, whole and from 1 to the print queue's limit. Never NaN: anything that is not a number is one copy.
export function clampCopies(text: string): number {
  const n = Math.floor(Number(text));
  return Number.isFinite(n) ? Math.min(MAX_IMAGE_COPIES, Math.max(1, n)) : 1;
}

// The characters of the label's texts that its fonts cannot print, each once and in the order they first appear. The
// size does not change WHICH characters are missing, only that the size is in the table, so each face is asked at a size
// the layout really uses.
function missingChars(metrics: LabelMetrics, input: ImageInput, layout: ImageLayout): string[] {
  const found: string[] = [];
  const add = (list: string[]) => { for (const ch of list) if (!found.includes(ch)) found.push(ch); };
  for (const line of layout.titleLines) add(unsupportedChars(metrics, line, 'title', layout.titleSize * S));
  for (const line of input.header) add(unsupportedChars(metrics, line.normalize('NFC').trim(), 'regular', BODY_PX));
  for (const word of ingredientWords(input.ingredients.normalize('NFC'))) {
    for (const run of runsOf(word)) add(unsupportedChars(metrics, run.text, run.bold ? 'bold' : 'regular', BODY_PX));
  }
  add(unsupportedChars(metrics, input.producedOn, 'bold', SMALL_BOLD_PX));
  return found;
}

const blocked = (title: string, sentences: readonly string[]): ReactNode => (
  <div className={styles.blocked}>
    <p className={styles.blockedTitle}>{title}</p>
    {sentences.map(sentence => <p key={sentence} className={styles.blockedText}>{sentence}</p>)}
  </div>
);

// The screen's first half: the refusals that need no logo and no font. Everything that loads (the logo, the typeface,
// the width table) belongs to the second half, so a venue that cannot print this label downloads none of it.
export function ImageLabelBody({ recipe }: { recipe: CatalogueRecipe }) {
  const { t } = useT();
  const { location } = useSession();
  const { recipes, ingredients, ingredientsLoaded, labelConfig } = useRecipes();
  const tables = useAllergenTables(recipes, ingredients);
  const stillWaiting = useStillWaiting(!ingredientsLoaded);
  // What the recipe is known to contain and may contain as a trace: the same answer the standard label is gated on.
  const declared = useMemo(() => recipeAllergens(recipe, tables), [recipe, tables]);

  const lang = outputLanguage(location);
  const allergens = allergensOn(location);
  const printable = canPrintLabel(location) && lang !== null;
  const typed = labelTextsOf(recipe).labelIngredientsText;
  const complete = canLabel(declared);
  // ⚠️ THE ALLERGENS THE TYPED TEXT IS HELD AGAINST are the ones the standard label prints anyway: the declared ingredients, and the declared
  // ones inside a sub-recipe that is itself incomplete too (a bigger, never a smaller, list). null: nothing could be printed at all (nothing
  // with a weight, a sub-recipe that cannot be walked) — never overridden.
  // ⚠️ NO WEIGHT NEEDED HERE: the label prints the typed text, so the only question is whether the recipe can be walked (no cycle, nothing
  // too deep, no sub-recipe missing). The standard label, which prints the rows, also needs one with a weight.
  const walk = useMemo(() => (complete ? null : anywayAllergens(recipe, tables)), [complete, recipe, tables]);
  const held: Held = useMemo(
    () => (walk !== null ? { allergens: walk.allergens, mayContain: walk.mayContain } : { allergens: declared.allergens, mayContain: declared.mayContain }),
    [walk, declared],
  );
  const issueText = useIssueText();

  // ⚠️ «PRINT ANYWAY» (step 1b): the reasons as the screen shows them — the ingredients nobody has declared (while the recipe is not
  // complete) and the findings of the text check — are what the record keeps as `missing`.
  const checkFor = useMemo(
    () => checkLabelText(typed, { lang, declared: held.allergens, mayContain: held.mayContain }),
    [typed, lang, held],
  );
  const errorTexts = checkFor.errors.map(issueText);
  const reasons = [...new Set([...(complete ? [] : declared.gaps.map(gap => gap.label)), ...(walk === null ? [] : walk.unnamed), ...errorTexts])];
  // What the person says «Print» to, whole: every missing row with the reason it is missing, the unnamed rows at any depth, whether the
  // recipe can still be walked, and the check errors. Any change consumes the confirmation (PrintAnyway.tsx).
  // The allergens the text is held against are part of it too: an ingredient inside a sub-recipe that loses its check asks again.
  const signature = JSON.stringify([complete ? [] : declared.gaps.map(gap => [gap.label, gap.reason]), walk === null ? null : walk.unnamed, errorTexts,
    [held.allergens, held.mayContain]]);
  const anyway = usePrintAnyway({
    recipeId: (recipe as { id?: unknown }).id, recipeName: recipe.name, model: imageLabelChoice(labelConfig).template, reasons, signature,
  });

  let content: ReactNode;
  if (!allergens) {
    content = blocked(t('label.blocked'), [t('label.blocked.allergensOff')]);
  } else if (lang === null || !printable) {
    content = blocked(t('label.blocked'), [t('label.blocked.noCountry')]);
  } else if (!ingredientsLoaded) {
    content = (
      <div>
        <p className={styles.checking} aria-busy="true">{t('recipes.allergensChecking')}</p>
        {stillWaiting ? <p className={styles.checking}>{t('recipes.allergensStillWaiting')}</p> : null}
      </div>
    );
  } else if (!complete && !anyway.active) {
    // Not declared with no row to name means no rows at all: «0 ingredients are not declared» would say nothing.
    // ⚠️ ONLY THE UNDECLARED INGREDIENTS CAN BE PRINTED ANYWAY, and only when there is a text to print: «no rows» is the no-weight refusal
    // and «no text» is the empty-text one, and neither is ever overridden (no button then). And the button waits for the label to be laid out
    // and drawn (ImageLabelReady): a layout refusal is never overridden either, and nothing may be recorded for a label that cannot come out.
    const mayOverride = anyway.may && walk !== null && declared.gaps.length > 0 && typed.trim() !== '';
    const refusal = (button: ReactNode): ReactNode => (
      <div className={styles.blocked}>
        <p className={styles.blockedTitle}>{t('label.blocked')}</p>
        <p className={styles.blockedText}>
          {declared.gaps.length === 0 ? t('label.blocked.noWeights') : t('label.blocked.notDeclared', { n: declared.gaps.length })}
        </p>
        {declared.gaps.length > 0 && typed.trim() === '' ? <p className={styles.blockedText}>{t('label.image.noText')}</p> : null}
        {button}
      </div>
    );
    // ⚠️ DIFFERENT KEYS FOR THE REFUSAL AND THE LABEL: the canvas only exists once the label is shown, and the effects that paint and measure it
    // run when the component mounts, so the one that drew while the refusal stood would never paint the canvas that appears after the choice.
    content = mayOverride ? <ImageLabelReady key="locked" recipe={recipe} typed={typed} held={held} anyway={anyway} locked={refusal} /> : refusal(null);
  } else if (typed.trim() === '') {
    content = blocked(t('label.blocked'), [t('label.image.noText')]);
  } else {
    content = <ImageLabelReady key="open" recipe={recipe} typed={typed} held={held} anyway={anyway} locked={null} />;
  }
  return <div className={styles.body}>{content}{anyway.dialog}</div>;
}

// The allergens and traces the text is held against.
type Held = { readonly allergens: readonly AllergenCode[]; readonly mayContain: readonly AllergenCode[] };

// `held` is what the recipe is fully declared as, unless it is not (then, once the person who runs the place has chosen «Print anyway», the
// allergens declared, the undeclared ingredients left out) and the text is printed as typed. `locked` is the refusal still standing before
// that choice: this component draws and measures the label meanwhile, and gives the refusal its button only when the label would be drawn.
function ImageLabelReady({ recipe, typed, held, anyway, locked }: {
  recipe: CatalogueRecipe; typed: string; held: Held; anyway: ReturnType<typeof usePrintAnyway>; locked: ((button: ReactNode) => ReactNode) | null;
}) {
  const { t } = useT();
  const { location, locationId, user } = useSession();
  const { labelConfig, printAgents } = useRecipes();
  const store = useRecipesStore();
  // ⚠️ THE «NO LOGO» LABEL HAS NO LOGO: none is watched, waited for or asked for (`useLabelLogo(false)` answers «none» at once).
  const noLogo = imageLabelChoice(labelConfig).template === 'nologo';
  const logo = useLabelLogo(!noLogo);
  const fonts = useLabelFonts();
  const metrics = useLabelMetrics();
  const checkId = useId();
  const copiesId = useId();
  const copiesNoteId = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // `layout` and `logoPng` say WHAT the drawing was made from, so a drawing made from something else can be told apart.
  const [drawn, setDrawn] = useState<{
    readonly bitmap: Bitmap; readonly png: string; readonly layout: ImageLayout; readonly logoPng: string;
  } | null>(null);
  const [drawFailed, setDrawFailed] = useState(false);
  const [shownWidth, setShownWidth] = useState<number | null>(null);
  const [copiesText, setCopiesText] = useState('1');
  const [note, setNote] = useState<Note>(null);
  // A job is on its way to the shop computer: Print is dead until it has landed or failed. The ref is the real guard (two
  // taps in one frame both see the state as it was); the state only draws the button off.
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);

  // The shop computer's heartbeat judged against a clock that moves while this screen is open.
  const { now, refresh: refreshClock } = usePresenceClock(printAgents.length > 0);
  const agentState = imageAgentState(printAgents, now);
  const road = agentState === 'ready' ? 'agent' : 'dialog';
  // ⚠️ WHEN THE ROAD CHANGES, THE LAST ANSWER GOES: «Sent to the shop computer» beside «not answering» describes a road
  // that is no longer on offer. A send that lands after the change is not shown either (see sendToShopComputer).
  const roadRef = useRef(road);
  roadRef.current = road;
  const [noteRoad, setNoteRoad] = useState(road);
  if (noteRoad !== road) {
    setNoteRoad(road);
    if (note !== null) setNote(null);
  }

  const lang = outputLanguage(location);
  const profile = useMemo(() => normalizeLabelProfile(labelConfig), [labelConfig]);
  const choice = imageLabelChoice(labelConfig);
  const logoData = logo.status === 'ready' ? logo.logo : null;
  const usable = metrics !== null && metrics !== 'failed' ? metrics : null;

  // ⚠️⚠️ THE DRAWING DEPENDS ON PLAIN VALUES, NEVER ON THE OBJECTS THEY CAME IN. Every Firestore snapshot (the watches ask
  // for metadata changes too, so one arrives when the server confirms a write nobody changed) hands down NEW objects for
  // the recipe, the label settings and the logo. Keyed on those objects, the layout would be made again, the drawing
  // thrown away and drawn again, and the picture, Print, Copy and the Copies box would vanish and come back — the Copies
  // box losing what was being typed, Print going from under the finger. Strings and numbers are equal when nothing changed.
  const title = labelTitleOf(recipe);
  const businessName = profile.businessName;
  const businessAddress = profile.businessAddress;
  const logoPng = logoData === null ? null : logoData.png;
  const logoWidth = logoData === null ? 0 : logoData.width;
  const logoHeight = logoData === null ? 0 : logoData.height;

  const logoInput: LogoLabelInput | null = useMemo(() => {
    if (noLogo || logoPng === null) return null;
    return {
      title,
      ingredients: typed,
      header: [businessName, businessAddress],
      logo: { width: logoWidth, height: logoHeight },
      producedOn: producedOnWord(lang),
    };
  }, [noLogo, title, typed, businessName, businessAddress, logoPng, logoWidth, logoHeight, lang]);
  const noLogoInput: NoLogoLabelInput | null = useMemo(() => {
    if (!noLogo) return null;
    return { title, ingredients: typed, header: [businessName, businessAddress], producedOn: producedOnWord(lang) };
  }, [noLogo, title, typed, businessName, businessAddress, lang]);
  const input: ImageInput | null = logoInput ?? noLogoInput;

  const layout: ImageLayout | null = useMemo(() => {
    if (usable === null) return null;
    const measure = (text: string, font: 'regular' | 'bold' | 'title', px: number) => measureLikePillow(usable, text, font, px);
    if (noLogoInput !== null) {
      const laid: NoLogoLabelLayout = layoutNoLogoLabel(noLogoInput, measure, (text, font, px) => inkLikePillow(usable, text, font, px));
      return laid;
    }
    return logoInput === null ? null : layoutLogoLabel(logoInput, measure);
  }, [logoInput, noLogoInput, usable]);
  // What a drawing is told apart by: the logo's picture, or nothing for the label that has none.
  const logoKey = noLogo ? '' : logoPng;

  // The dots, drawn once the logo, the typeface, the widths and a layout that may be printed are all there. A result that
  // arrives after any of them changed is dropped.
  // ⚠️ THE PREVIOUS DRAWING STAYS ON SCREEN WHILE THE NEW ONE IS MADE (Print and Copy off meanwhile, see `drawing`) and is
  // replaced when the new one lands: clearing it first made the whole screen blink on every change. It is cleared only
  // when the inputs no longer make a label that may be printed.
  useEffect(() => {
    setDrawFailed(false);
    if (layout === null || layout.refused || usable === null || logoKey === null || fonts !== 'ready') {
      setDrawn(null);
      return undefined;
    }
    let alive = true;
    void (async () => {
      try {
        // The «no logo» label has no picture: its layout has no image element, and none is loaded.
        const bitmap = noLogo || logoPng === null
          ? renderNoLogoLabelBitmap(layout, usable)
          : renderLogoLabelBitmap(layout, usable, await loadLogoImage(logoPng));
        const png = bitmapPng(bitmap);
        // ⚠️ DECODED BEFORE PRINT IS PRESSED: window.print() does not wait for a picture that is still being decoded, and
        // a label printed blank is a wasted label. The result is not used; it only warms the browser's own copy.
        await loadLogoImage(png).catch(() => undefined);
        if (alive) setDrawn({ bitmap, png, layout, logoPng: logoKey });
      } catch {
        if (alive) setDrawFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [layout, usable, logoKey, logoPng, noLogo, fonts]);

  // A label that may be printed, drawn from exactly what is in the screen now. Anything else is either not there
  // (refused, or still to load) or a drawing from before the last change, which stays visible but cannot be used.
  const mayDraw = layout !== null && !layout.refused && logoKey !== null && fonts === 'ready';
  const drawing = mayDraw && drawn !== null && (drawn.layout !== layout || drawn.logoPng !== logoKey);
  const current = drawn !== null && !drawing && mayDraw ? drawn : null;

  useEffect(() => {
    if (drawn === null || canvasRef.current === null) return;
    try {
      paintBitmap(canvasRef.current, drawn.bitmap);
    } catch {
      setDrawFailed(true);
    }
  }, [drawn]);

  // Is the preview shown at its real 80 mm, or smaller to fit a narrow screen? Measured, never assumed.
  const showing = drawn !== null && mayDraw && !drawFailed;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!showing || canvas === null) {
      setShownWidth(null);
      return undefined;
    }
    const measure = () => {
      const width = canvas.getBoundingClientRect().width;
      setShownWidth(width > 0 ? width : null);
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(canvas);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [showing]);

  // The text is held against what the recipe contains AND what it may contain as a trace.
  const check = useMemo(
    () => checkLabelText(typed, { lang, declared: held.allergens, mayContain: held.mayContain }),
    [typed, lang, held],
  );
  const hasErrors = check.errors.length > 0;
  const issueText = useIssueText();
  // ⚠️ ERRORS STOP THE PRINTING, EXCEPT FOR A PERSON WHO RUNS THE PLACE AND HAS CHOSEN «Print anyway» (asked every time).
  const stopsPrint = hasErrors && !anyway.active;

  const copyZpl = async () => {
    if (current === null || stopsPrint) return;
    setNote(null);
    let zpl: string;
    try {
      zpl = await imageLabelZpl(current.bitmap, { copies: clampCopies(copiesText), rotate180: choice.rotate180 }, browserDeflate);
    } catch (error) {
      setNote({ key: error instanceof Error && error.message === 'no-compression' ? 'label.image.noCompression' : 'label.copyFailed' });
      return;
    }
    // ⚠️ A JOB THE QUEUE WOULD REFUSE IS STOPPED HERE, in words, before anything is copied: pasted into the printer's setup
    // program it would not be refused by anything and the label would simply not come out right.
    if (zpl.length > MAX_JOB_CHARS) {
      setNote({ key: 'label.image.zplTooLong', params: { n: zpl.length, max: MAX_JOB_CHARS } });
      return;
    }
    const ok = await copyToClipboard(zpl);
    if (ok) announceAction('label-printed');
    setNote({ key: ok ? 'label.image.zplCopied' : 'label.copyFailed' });
  };

  // ⚠️ THE HOST IS THE PRINT'S, NOT THIS SCREEN'S (printHost.tsx explains why it outlives the screen).
  const print = () => {
    if (current === null || stopsPrint) return;
    openImagePrintHost(current.png);
    try {
      window.print();
      announceAction('label-printed');
    } catch {
      closePrintHost();
    }
  };

  // The agent road: the label's ZPL goes into the queue the shop computer reads.
  const sendToShopComputer = async () => {
    if (current === null || stopsPrint || sendingRef.current) return;
    // ⚠️ RE-JUDGED AT TAP TIME: the 30 s clock may be behind (a phone woken from sleep). A job queued for a computer that
    // stopped answering is a tap that looks like it worked. Queue nothing; re-read the clock so the screen redraws.
    if (imageAgentState(printAgents, Date.now()) !== 'ready') {
      refreshClock();
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setNote(null);
    let answer: Note = null;
    try {
      const copies = clampCopies(copiesText);
      let payload: string;
      try {
        payload = await imageLabelZpl(current.bitmap, { copies, rotate180: choice.rotate180 }, browserDeflate);
      } catch (error) {
        answer = { key: error instanceof Error && error.message === 'no-compression' ? 'label.image.noCompression' : 'label.print.queueFailed' };
        return;
      }
      // A job the queue would refuse is stopped here, in words, before anything is written.
      if (payload.length > MAX_JOB_CHARS) {
        answer = { key: 'label.image.zplTooLong', params: { n: payload.length, max: MAX_JOB_CHARS } };
        return;
      }
      const job = imageLabelJob({ payload, copies, createdBy: user?.uid, bakery: locationId, now: Date.now() });
      if (job === null) {
        answer = { key: 'label.print.queueFailed' };
        return;
      }
      try {
        await store.queuePrintJob(job as unknown as Record<string, unknown>);
        announceAction('label-printed');
        answer = { key: 'label.print.queued' };
      } catch {
        answer = { key: 'label.print.queueFailed' };
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
      // ⚠️ AN ANSWER FOR A ROAD THAT IS NO LONGER ON OFFER IS NOT SHOWN: a send that lands after the heartbeat went stale
      // would put «Sent to the shop computer» back beside «not answering».
      if (roadRef.current === 'agent') setNote(answer);
    }
  };

  const pressPrint = () => {
    if (road === 'agent') void sendToShopComputer();
    else print();
  };

  const neutral = (key: MessageKey): ReactNode => <p className={styles.checking} aria-busy="true">{t(key)}</p>;

  // Missing parts, in the order somebody can fix them: the text is checked by the first half, then the logo, the typeface
  // and the widths.
  let content: ReactNode;
  if (!noLogo && (logo.status === 'none' || logo.status === 'unreadable')) {
    content = blocked(t('label.blocked'), [t('label.image.noLogo')]);
  } else if (!noLogo && logo.status === 'loading') {
    content = neutral('label.image.logoLoading');
  } else if (!noLogo && logo.status === 'failed') {
    content = blocked(t('label.blocked'), [t('label.image.logoFailed')]);
  } else if (fonts === 'failed') {
    content = blocked(t('label.blocked'), [t('label.preview.fontMissing')]);
  } else if (metrics === 'failed') {
    content = blocked(t('label.blocked'), [t('label.image.metricsFailed')]);
  } else if (fonts === 'loading' || usable === null || layout === null) {
    content = neutral('label.image.preparing');
  } else if (layout.refused) {
    const reasons: string[] = [];
    // ⚠️ THESE TWO ARE NEVER OVERRIDDEN: «Print anyway» only steps over the ingredient and allergen refusals, and a refused layout shows no button.
    if (layout.missing?.includes('header')) reasons.push(t('label.image.headerMissing'));
    if (layout.missing?.includes('ingredients')) reasons.push(t('label.image.noText'));
    if (layout.tooLong) reasons.push(t('label.image.tooLong'));
    if (layout.tooWide.includes('header')) reasons.push(t(noLogo ? 'label.image.headerTooWideNoLogo' : 'label.image.headerTooWide'));
    if (layout.tooWide.includes('title')) reasons.push(t('label.image.titleTooWide'));
    if (layout.tooWide.includes('word')) reasons.push(t('label.image.wordTooWide'));
    if (layout.unmeasurable && input !== null) {
      reasons.push(t('label.image.unsupportedChars', { chars: missingChars(usable, input, layout).join(' ') }));
    }
    content = blocked(t('label.image.refused'), reasons);
  } else if (drawFailed) {
    content = blocked(t('label.blocked'), [t('label.image.drawFailed')]);
  } else if (drawn === null) {
    content = neutral('label.image.preparing');
  }

  const measured = shownWidth === null ? null : shownWidth < ACTUAL_PX - 1;
  const mm = { w: '80', h: '60' };
  const picture = showing ? (
    <>
      <canvas ref={canvasRef} className={own.preview} data-image-label="" role="img" aria-label={t('label.image.previewName', mm)} />
      <p className={own.previewNote} hidden={measured === null}>
        {measured === null ? '' : t(measured ? 'label.preview.scaled' : 'label.preview.actualSize', mm)}
      </p>
    </>
  ) : null;

  // The check is shown whenever the label is (or would be) drawn, refused or not: a text that cannot be printed still has
  // mistakes worth knowing about.
  const checkCard = layout !== null ? (
    <section id={checkId} className={own.checkCard} aria-labelledby={`${checkId}-title`}>
      <h3 id={`${checkId}-title`} className={own.checkTitle}>{t('label.image.checkTitle')}</h3>
      {!check.available ? <p className={own.checkNote}>{t('label.image.checkOnlyItalian')}</p> : null}
      {check.available && hasErrors ? (
        <div className={`${own.issues} ${own.errors}`}>
          <p className={own.issuesTitle}>{t('label.image.errorsTitle')}</p>
          <ul className={own.issueList}>
            {check.errors.map((issue, index) => <li key={index}>{issueText(issue)}</li>)}
          </ul>
          {anyway.active ? null : <p className={own.fixFirst}>{t('label.image.fixErrors')}</p>}
          {/* ⚠️ ONLY WHEN THE LABEL IS DRAWN (a layout refusal — too long, too wide — is never overridden) and only for a person who
              runs the place; the errors are the one thing «Print anyway» steps over. */}
          {showing && anyway.may && !anyway.active ? <PrintAnywayButton onPress={() => { void anyway.ask(); }} /> : null}
        </div>
      ) : null}
      {check.available && check.warnings.length > 0 ? (
        <div className={`${own.issues} ${own.warnings}`}>
          <p className={own.issuesTitle}>{t('label.image.warningsTitle')}</p>
          <ul className={own.issueList}>
            {check.warnings.map((issue, index) => <li key={index}>{issueText(issue)}</li>)}
          </ul>
        </div>
      ) : null}
      {check.available && !hasErrors && check.warnings.length === 0 ? (
        <p className={own.checkNote}>{t('label.image.checkClean')}</p>
      ) : null}
    </section>
  ) : null;

  // Off while the drawing on screen is from before the last change (it is being replaced), and while the text has errors.
  const off = !showing || drawing || stopsPrint;
  const why = stopsPrint ? checkId : undefined;
  const printLabelKey: MessageKey = road === 'agent' ? 'label.print.viaAgent'
    : agentState === 'none' ? 'label.print' : 'label.print.viaSystem';
  // The sentence about the shop computer; empty when there is nothing to say.
  let printerSentence: ReactNode = null;
  if (agentState === 'ready') printerSentence = <p className={own.printerReady}>{t('label.image.printerReady')}</p>;
  else if (agentState === 'offline') printerSentence = <p className="lab-nofit">{t('label.image.printerOffline')}</p>;
  else if (agentState === 'outdated') printerSentence = <p className="lab-nofit">{t('label.image.agentOutdated')}</p>;

  if (locked !== null) {
    // ⚠️ THE BUTTON ONLY WHEN THE LABEL IS DRAWN (a layout refusal, a missing logo or typeface: nothing would come out).
    return (
      <>
        {locked(showing && anyway.may ? <PrintAnywayButton onPress={() => { void anyway.ask(); }} /> : null)}
        <div role="status" className={own.live}>{content}</div>
      </>
    );
  }

  return (
    <>
      {/* ⚠️ THE STATUS REGION IS ALWAYS THERE, EMPTY OR NOT: only a region that already exists announces what is put into
          it, so the screen reader is told when the label becomes ready or is refused, as the label screen's why-sentence is. */}
      <div role="status" className={own.live}>{content}</div>
      {anyway.active && showing ? <IncompleteLine /> : null}
      {picture}
      {checkCard}
      {showing ? (
        <div className={styles.caveat}>
          <p className={styles.caveatTitle}>{t('label.caveat.title')}</p>
          <p className={styles.caveatText}>{t('label.caveat.body')}</p>
        </div>
      ) : null}
      {/* ⚠️ ALWAYS THERE WHILE THE LABEL IS SHOWN, EMPTY OR NOT, so a change of road is announced. */}
      {showing ? <div role="status">{printerSentence}</div> : null}
      {showing ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={`${styles.button} ${styles.printButton}`}
            // ⚠️ ONLY THE QUEUE ROAD waits for a send in flight (code review, 26 Oct 2026): an offline tablet's write
            // never lands (no timeout, by decision), and once the beat goes stale the button becomes the print dialog,
            // which must work — as on the standard label.
            disabled={off || (sending && road === 'agent')}
            aria-describedby={why}
            onClick={pressPrint}
          >
            <Printer aria-hidden="true" />
            <span>{t(printLabelKey)}</span>
          </button>
          <div className={own.zplGroup}>
            <div className={own.copies}>
              <label htmlFor={copiesId}>{t('label.image.copies')}</label>
              <input
                id={copiesId}
                aria-describedby={copiesNoteId}
                type="number"
                min="1"
                max={MAX_IMAGE_COPIES}
                step="1"
                inputMode="numeric"
                className={own.copiesInput}
                value={copiesText}
                onChange={event => { setCopiesText(event.target.value); }}
                onBlur={() => { setCopiesText(String(clampCopies(copiesText))); }}
              />
            </div>
            <p id={copiesNoteId} className={own.copiesNote}>{t(road === 'agent' ? 'label.image.copiesNoteQueue' : 'label.image.copiesNote')}</p>
            <button
              type="button"
              className={styles.button}
              disabled={off}
              aria-describedby={why}
              onClick={() => { void copyZpl(); }}
            >
              <span>{t('label.image.copyZpl')}</span>
            </button>
          </div>
          <span role="status" className={styles.status}>{note === null ? '' : t(note.key, note.params)}</span>
        </div>
      ) : null}
    </>
  );
}
