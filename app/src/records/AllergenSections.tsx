import { useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MutableRefObject, ReactNode, Ref } from 'react';
import { Camera, ChevronDown } from 'lucide-react';
import { readPackIngredients } from '@mise/shared/allergen-match';
import type { PackReading } from '@mise/shared/allergen-match';
import { ALLERGENS, ALLERGEN_GROUPS, NUTRIENTS, NUTRIENT_KEYS, isTracesOnly } from '@mise/shared/allergen-model';
import type { AllergenCode, NutrientKey } from '@mise/shared/allergen-model';
import type { SheetStatus } from '@mise/shared/sheet-status';
import { localNumber } from '@mise/shared/currency';
import { allergenGroupName, allergenName, nutrientName, outputLanguage } from '@mise/shared/market';
import { allergensOn, nutritionOn } from '@mise/shared/venue-features';
import { useT } from '../i18n/useT';
import { useMoney } from '../session/useMoney';
import { useSession } from '../session/SessionContext';
import { Button } from '../ui/Button';
import {
  allergenStatus, lapseForPhotoText, namedButNotTicked, nutritionMissing, proposeFromPack, proposedNote, tickByHand, withChecked, withNutrient, withPackText, withSheet,
} from './allergenCardModel';
import type { AllergenWorking, Column } from './allergenCardModel';
import type { ItemLike } from './ingredientCardModel';
import { PackPhotoSheet } from './PackPhotoSheet';
import type { PackPhotoChoice, PackPhotoReader } from './PackPhotoSheet';
import { packPhotoOn } from './packPhotoGate';
import styles from './AllergenSections.module.css';

// The ingredient card's pack list, allergens and nutrition (parity C98–C116): the drawing half of allergenCardModel.ts, which
// holds every rule. Nothing here decides an allergen: each tap hands the model's answer up through `onChange`.
//
// ⚠️ THE FOOD WORDS (the allergens, their group headings, the nutrients) ARE THE VENUE'S COUNTRY'S: `lang` is read here, while
// drawing, from the session's venue — never the interface language. A British bakery run by an Italian reads this card in
// Italian and still prints «Wheat». The words that tell somebody what to tap («has», «traces», «I have checked…») are `t()`.
// This is a LABEL FILE (app/src/label-separation.spec.ts).
//
// ⚠️ THE TWO PANELS ARE READ LIVE FROM THE SESSION, on every draw. A panel the venue hides is not drawn AT ALL; the working copy
// is untouched by that, so nothing of it is written (the display switch is never a data switch, C12, C115).
//
// ⚠️⚠️ THE PACK TEXT PROPOSES, IT NEVER DECLARES (C105). It runs by itself, with no button: after a 450 ms pause in typing, and
// at Save (`flushProposal`). ⚠️ DIFFERENCE FROM THE CURRENT APP, ON PURPOSE: LEAVING THE BOX DOES NOT PROPOSE (the current app
// does, C106) — the boxes still move within 450 ms of the last keystroke, but a blur can no longer race a tap on a tick box.
// A proposal never lands inside a tap on the sections either: a press holds it until its click (see `pressStarted`). NEVER on
// the first draw (C107): a saved item can hold pack text that says «latte» and a milk box somebody deliberately unticked.
// Leaving the box untouched proposes nothing for the same reason. The state word of the pack fold is NEVER green: green means
// «somebody verified this».
//
// ⚠️ FOLDS OPEN CLOSED ON EVERY OPEN and are never remembered. The answer (the status line and the note about what the app
// ticked) stays outside the allergen fold: the app moves boxes by itself while that fold is shut, and a change nobody is told
// about is the worst thing an automatic feature can do here.
//
// ⚠️ ONE SAFETY SENTENCE IS INLINE UNDER THE PACK BOX («This only ticks boxes…»): Mise 2 has no «?» yet (his decision, 22 Oct
// 2026). The other help text waits for the shared «?» (T14).

export const PAUSE_MS = 450;
// How long after the photo sheet closes its «Filled in» sentence is set, so it is announced.
export const USED_DELAY_MS = 300;
// After a finger lifts with no click following (a scroll, a release off the box), a held proposal runs after this long.
export const RELEASE_FALLBACK_MS = 700;

// What the card may ask of these sections from outside: open the nutrition fold so a refused box can take the focus.
export interface AllergenControls {
  openNutrition(): void;
  // Run a proposal that is still waiting (the pause has not ended, or a press is still down) NOW, so a save reads what the screen shows.
  flushProposal(): void;
}

export type NutrientBoxes = MutableRefObject<Partial<Record<NutrientKey, HTMLInputElement | null>>>;

type Props = {
  // The card's working copy of these sections (allergenWorkingFrom) and the item as the card opened on it.
  working: AllergenWorking;
  opened: ItemLike | null;
  // The moment a save would stamp «I have checked» with, for the date the status line shows.
  now: string;
  onChange(next: AllergenWorking): void;
  // The nutrition box Save refused, and where the card finds each box to focus it.
  refusedNutrient: { key: NutrientKey; reason: 'invalid' | 'thousands' } | null;
  nutrientBoxes: NutrientBoxes;
  controls: Ref<AllergenControls>;
  // «Fill from a photo» (step 3e-8): given only by the suppliers section's own card. The button is drawn when this is given AND the
  // venue's switch is on (read live, on every draw: the switch can be thrown on another phone) AND a half of these sections is on.
  packPhoto?: PackPhotoReader;
};

// Space on a focused checkbox toggles it on the key-up, like a tap: R2.
const isSpace = (event: { key: string }) => event.key === ' ' || event.key === 'Spacebar';
const isCheckbox = (target: EventTarget) => target instanceof HTMLInputElement && target.type === 'checkbox';

type Tone = 'neutral' | 'warn' | 'ok';

// The groups the law names individually (more than one member) get their own heading; the rest go under «The rest».
const GROUPED = ALLERGEN_GROUPS
  .map(group => ({ group, codes: ALLERGENS.filter(a => a.group === group).map(a => a.code) }))
  .filter(entry => entry.codes.length > 1);
const SINGLES = ALLERGENS.filter(a => ALLERGENS.filter(other => other.group === a.group).length === 1).map(a => a.code);

function Fold({ title, state, tone, open, onToggle, above, children }: {
  title: string;
  state: string;
  tone: Tone;
  open: boolean;
  onToggle(): void;
  // The answer, outside the fold.
  above?: ReactNode;
  children: ReactNode;
}) {
  const headId = useId();
  const bodyId = useId();
  return (
    <div className={styles.fold}>
      <h3 id={headId} className={styles.heading}>
        <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          {/* The words wrap as one group, so on a narrow phone the state drops whole under the title and the chevron keeps its
              place on the right (at 296px the three pieces did not fit on one row and the chevron was pushed past the edge). */}
          <span className={styles.words}>
            <span className={styles.title}>{title}</span>
            {/* A space between the two, or the accessible name reads «Allergensnot declared». */}
            {' '}
            <span className={`${styles.state} ${tone === 'warn' ? styles.warn : tone === 'ok' ? styles.ok : styles.neutral}`}>{state}</span>
          </span>
          <ChevronDown aria-hidden="true" className={styles.chevron} />
        </button>
      </h3>
      {above}
      <div id={bodyId} hidden={!open} className={styles.body}>{children}</div>
    </div>
  );
}

// «Spec sheet»: —, Waiting, To verify. One radio group (one value), the chosen one the only tab stop and the arrows moving the choice
// with the focus, as the Orders filter does. No description under it.
const SHEET_CHOICES: ReadonlyArray<{ value: SheetStatus | ''; key: 'sup.sheet.none' | 'sup.sheet.waiting' | 'sup.sheet.verify' }> = [
  { value: '', key: 'sup.sheet.none' },
  { value: 'waiting', key: 'sup.sheet.waiting' },
  { value: 'verify', key: 'sup.sheet.verify' },
];

function SheetChoice({ value, onChoose }: { value: SheetStatus | ''; onChoose(next: SheetStatus | ''): void }) {
  const { t } = useT();
  const titleId = useId();
  const radios = useRef(new Map<string, HTMLButtonElement>());
  function onKey(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = SHEET_CHOICES[(index + step + SHEET_CHOICES.length) % SHEET_CHOICES.length];
    if (next === undefined) return;
    onChoose(next.value);
    radios.current.get(next.value)?.focus();
  }
  return (
    <div className={styles.sheet}>
      <p id={titleId} className={styles.sheetTitle}>{t('sup.sheet.title')}</p>
      <div role="radiogroup" aria-labelledby={titleId} className={styles.sheetChoices}>
        {SHEET_CHOICES.map((choice, index) => (
          <button
            key={choice.value}
            ref={node => {
              if (node) radios.current.set(choice.value, node);
              else radios.current.delete(choice.value);
            }}
            type="button"
            role="radio"
            aria-checked={value === choice.value}
            tabIndex={value === choice.value ? 0 : -1}
            className={styles.sheetRadio}
            onClick={() => { onChoose(choice.value); }}
            onKeyDown={event => { onKey(event, index); }}
            // «—» reads as nothing to a screen reader: the none choice is named in words.
            aria-label={choice.value === '' ? t('sup.sheet.noneName') : undefined}
          >
            {t(choice.key)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function AllergenSections({ working, opened, now, onChange, refusedNutrient, nutrientBoxes, controls, packPhoto }: Props) {
  const { t } = useT();
  const { location } = useSession();
  const allergens = allergensOn(location);
  const nutrition = nutritionOn(location);
  const lang = outputLanguage(location);
  const money = useMoney();
  const ids = useId();
  const id = (name: string) => `${ids}-${name}`;

  const [packOpen, setPackOpen] = useState(false);
  const [algOpen, setAlgOpen] = useState(false);
  const [nutOpen, setNutOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoUsed, setPhotoUsed] = useState(false);
  // The allergens the photographed text names and the card does not carry (a box somebody unticked is theirs).
  const [photoNamed, setPhotoNamed] = useState<readonly AllergenCode[]>([]);
  const usedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The venue's switch as of the latest draw: a proposal still waiting when the venue hides allergens must do nothing.
  const allergensRef = useRef(allergens);
  allergensRef.current = allergens;

  // The latest copy, kept here as well as in the card: a tap right after typing must start from the typing.
  const latest = useRef(working);
  const emit = (next: AllergenWorking) => {
    latest.current = next;
    onChange(next);
  };

  // What the last reading was made of. The findings on the card are for THIS text: they change at the pause, as the boxes do.
  const lastRead = useRef(working.packText);
  const [reading, setReading] = useState<{ text: string; read: PackReading }>(
    () => ({ text: working.packText, read: readPackIngredients(working.packText) }),
  );
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };

  // ⚠️ A PROPOSAL NEVER LANDS INSIDE A TAP ON THE SECTIONS. A finger's order is pointerdown, pointerup, mousedown (the text box
  // blurs HERE), mouseup, click, change: a proposal that landed before the click would re-draw the box ticked, the click would
  // flip it OFF, and a box a person flipped is theirs for good. So a press (pointerdown anywhere in the sections) HOLDS the
  // proposal until its CLICK: the pause timer only marks it `deferred`. The press ends at whichever comes first, all listened
  // for on the window in CAPTURE, once per press: the click (a capture listener on the window runs BEFORE the checkbox's own
  // handlers, so the run waits a zero-delay timeout for its change to land first), a pointercancel, or — when the finger lifted
  // and no click followed (a scroll, a release off the box) — a 700 ms fallback after the pointerup. A SPACE on a focused box is a
  // press too: it starts at the keydown and ends at the click after the key-up (same fallback, from the key-up).
  // ⚠️ A tap that still lands just as the app ticked the same box keeps it ticked (tickByHand, RECENT_APP_TICK_MS).
  const pressed = useRef(false);
  const deferred = useRef(false);
  const afterPress = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopListening = useRef<(() => void) | null>(null);
  function runDeferred() {
    afterPress.current = null;
    if (!deferred.current) return;
    deferred.current = false;
    if (latest.current.packText !== lastRead.current) propose();
  }
  function endPress() {
    pressed.current = false;
    if (fallback.current !== null) clearTimeout(fallback.current);
    fallback.current = null;
    stopListening.current?.();
  }
  function pressEnded() {
    endPress();
    if (deferred.current && afterPress.current === null) afterPress.current = setTimeout(runDeferred, 0);
  }
  function onPause() {
    timer.current = null;
    if (pressed.current) {
      deferred.current = true;
      return;
    }
    propose();
  }
  function pressStarted() {
    pressed.current = true;
    if (fallback.current !== null) clearTimeout(fallback.current);
    fallback.current = null;
    if (stopListening.current) return;
    const lifted = () => {
      if (fallback.current !== null) clearTimeout(fallback.current);
      fallback.current = setTimeout(() => {
        endPress();
        runDeferred();
      }, RELEASE_FALLBACK_MS);
    };
    // A Space on a focused box is a press too: its click follows the key-up, with the same fallback if none comes.
    const liftedKey = (event: KeyboardEvent) => { if (isSpace(event)) lifted(); };
    window.addEventListener('click', pressEnded, true);
    window.addEventListener('pointercancel', pressEnded, true);
    window.addEventListener('pointerup', lifted, true);
    window.addEventListener('keyup', liftedKey, true);
    stopListening.current = () => {
      window.removeEventListener('click', pressEnded, true);
      window.removeEventListener('pointercancel', pressEnded, true);
      window.removeEventListener('pointerup', lifted, true);
      window.removeEventListener('keyup', liftedKey, true);
      stopListening.current = null;
    };
  }
  useEffect(() => () => {
    stopTimer();
    endPress();
    if (afterPress.current !== null) clearTimeout(afterPress.current);
    if (usedTimer.current !== null) clearTimeout(usedTimer.current);
  }, []);

  // ⚠️⚠️ «USE ON THE CARD» WRITES THE WORKING COPY ONLY, like typing — and NEVER the stamp or the «I have checked» box. The text goes
  // into the pack box and the proposal runs AT ONCE, through the same `propose()` a typed pause ends in (so the boxes are pre-ticked
  // and a stored check lapses exactly as it does for typing); a nutrient not read leaves its box as it was; 0 is a real value.
  // Nothing is saved until the card's Save.
  function applyPhoto(choice: PackPhotoChoice) {
    const before = latest.current.packText;
    let next = latest.current;
    if (choice.text !== null) next = withPackText(next, choice.text);
    if (choice.values !== null) {
      // ⚠️ THE TABLE REPLACES THE WHOLE TABLE: a figure the photo did not read EMPTIES its box. An old figure left beside new ones
      // would be a table of two packets. The nutrition head says how many are still empty, as for any incomplete table.
      for (const key of NUTRIENT_KEYS) {
        const value = choice.values[key];
        next = withNutrient(next, key, value === null ? '' : localNumber(String(value), money, false));
      }
      setNutOpen(true);
    }
    emit(next);
    if (choice.text !== null) {
      stopTimer();
      deferred.current = false;
      propose();
      // ⚠️ A NEW LIST, A NEW CHECK: see lapseForPhotoText. And the fold is opened, so the questions and the «nothing recognised» line
      // are seen, with the allergens the pack names and the card does not carry.
      emit(lapseForPhotoText(latest.current, before));
      setPhotoNamed(allergensRef.current ? namedButNotTicked(latest.current, choice.text) : []);
      setPackOpen(true);
    }
    setPhotoOpen(false);
    // ⚠️ SAID A MOMENT AFTER THE SHEET HAS CLOSED: a sentence set while the dialog still holds the page's «inert» is not announced.
    if (usedTimer.current !== null) clearTimeout(usedTimer.current);
    usedTimer.current = setTimeout(() => { usedTimer.current = null; setPhotoUsed(true); }, USED_DELAY_MS);
  }

  function propose() {
    stopTimer();
    deferred.current = false;
    if (!allergensRef.current) return;
    const text = latest.current.packText;
    lastRead.current = text;
    setReading({ text, read: readPackIngredients(text) });
    emit(proposeFromPack(latest.current, performance.now()));
  }

  useImperativeHandle(controls, () => ({
    openNutrition: () => { setNutOpen(true); },
    // Save asks for this first: whatever is waiting is run now, whether the pause or a press is what it waits for.
    flushProposal: () => {
      stopTimer();
      endPress();
      if (afterPress.current !== null) clearTimeout(afterPress.current);
      afterPress.current = null;
      deferred.current = false;
      if (latest.current.packText !== lastRead.current) propose();
    },
  }));

  // The door is read live: a switch thrown off on another phone closes the sheet (and it does not come back with the switch).
  const photoDoor = packPhoto !== undefined && packPhotoOn(location) && (allergens || nutrition);
  useEffect(() => { if (!photoDoor) setPhotoOpen(false); }, [photoDoor]);

  const status = allergenStatus(working, opened, now);
  const note = proposedNote(working);
  const missing = nutritionMissing(working);
  const hasPack = working.packText.trim().length > 0;

  function tickRow(code: AllergenCode) {
    // ⚠️ THE TRACES-ONLY FAMILY ROW (allergen-model.ts): its row says «Not specified», a word somebody reads on the card, so `t()`;
    // its tips and the printed label name it with the food word of the venue's country. It has NO «has» box (a dash holds the
    // column, so «traces» lines up with the rows above): what an ingredient CONTAINS must name the nut.
    const tracesOnly = isTracesOnly(code);
    const name = allergenName(code, lang);
    const shownName = tracesOnly ? t('sup.alg.unspecified') : name;
    const nameId = id(`alg-${code}`);
    const columns: ReadonlyArray<{ column: Column; word: string; tip: string }> = [
      { column: 'contains', word: t('sup.alg.has'), tip: t('sup.alg.containsTip', { name }) },
      { column: 'may', word: t('sup.alg.traces'), tip: t('sup.alg.tracesTip', { name }) },
    ];
    return (
      <div key={code} className={styles.row}>
        <span id={nameId} className={styles.name}>{shownName}</span>
        {columns.map(({ column, word, tip }) => {
          if (tracesOnly && column === 'contains') {
            // Not focusable and hidden from assistive technology; the invisible word keeps the column as wide as its neighbours'.
            return (
              <span key={column} className={`${styles.tick} ${styles.noBox}`} aria-hidden="true">
                <span className={styles.dash}>–</span>
                <span className={styles.ghost}>{word}</span>
              </span>
            );
          }
          const wordId = id(`alg-${code}-${column}`);
          return (
            <label key={column} className={styles.tick} title={tip}>
              {/* ⚠️ THE ACCESSIBLE NAME IS THE VISIBLE WORDS («Milk has»), name first: a name that does not contain the visible
                  word fails WCAG 2.5.3 for people who speak to the screen. The longer sentence stays as the tip. */}
              <input
                type="checkbox"
                aria-labelledby={`${nameId} ${wordId}`}
                checked={(column === 'contains' ? working.contains : working.may).includes(code)}
                onChange={event => { emit(tickByHand(latest.current, code, column, event.target.checked, performance.now())); }}
              />
              <span id={wordId}>{word}</span>
            </label>
          );
        })}
      </div>
    );
  }

  function findings() {
    const lines: string[] = [];
    if (reading.text.trim() !== '' && !reading.read.recognisedAnything) lines.push(t('sup.alg.pack.recognisedNothing'));
    if (photoNamed.length > 0) lines.push(t('sup.pack.alsoNames', { names: photoNamed.map(code => allergenName(code, lang)).filter(Boolean).join(', ') }));
    for (const question of reading.read.questions) {
      const word = reading.text.slice(question.from, question.to);
      const options = question.could.map(code => allergenName(code, lang)).filter(Boolean).join(' / ');
      if (question.kind === 'category') lines.push(t('sup.alg.pack.questionCategory', { word }));
      else if (options) lines.push(t('sup.alg.pack.questionWhich', { word, options }));
      else lines.push(t('sup.alg.pack.questionVague', { word }));
    }
    return lines;
  }

  const statusText = status.state === 'unknown'
    ? t('sup.alg.notChecked')
    : (() => {
      const what = status.state === 'none'
        ? t('sup.alg.containsNone')
        : status.codes.map(code => allergenName(code, lang)).join(', ');
      return status.date !== ''
        ? t('sup.alg.checkedOn', { date: status.date, what })
        : t('sup.alg.checkedNoDate', { what });
    })();
  const noteText = note.kind === 'none'
    ? ''
    : note.kind === 'voided'
      ? t('sup.alg.checkVoided')
      : t(note.kind === 'proposed' ? 'sup.alg.proposedTicks' : 'sup.alg.proposedAfterCheck', { n: note.n });

  if (!allergens && !nutrition) return null;

  return (
    <div className={styles.sections} onPointerDownCapture={pressStarted}
      onKeyDownCapture={event => { if (isSpace(event) && isCheckbox(event.target)) pressStarted(); }}>
      {/* ⚠️ OUTSIDE EVERY FOLD, at the top: a closed fold would hide the one door to it. The sentence under it is there, empty,
          before it speaks. */}
      {photoDoor ? (
        <div className={styles.photo}>
          <Button variant="secondary" className={styles.photoDoor} onPress={() => {
            if (usedTimer.current !== null) clearTimeout(usedTimer.current);
            usedTimer.current = null;
            setPhotoUsed(false);
            setPhotoOpen(true);
          }}>
            <Camera aria-hidden="true" />
            <span>{t('sup.pack.fill')}</span>
          </Button>
          <p role="status" className={photoUsed ? styles.note : styles.quiet}>{photoUsed ? t('sup.pack.used') : ''}</p>
        </div>
      ) : null}
      {photoDoor && packPhoto !== undefined && photoOpen ? (
        <PackPhotoSheet
          read={packPhoto.read}
          allergens={allergens}
          nutrition={nutrition}
          hasText={working.packText.trim() !== ''}
          hasNutrition={NUTRIENT_KEYS.some(key => working.nutrition[key].trim() !== '')}
          onUse={applyPhoto}
          onClose={() => { setPhotoOpen(false); }}
        />
      ) : null}
      {allergens ? (
        <>
          <Fold
            title={t('sup.alg.pack.title')}
            state={hasPack ? t('sup.alg.pack.filledIn') : t('sup.alg.pack.toFillIn')}
            tone={hasPack ? 'neutral' : 'warn'}
            open={packOpen}
            onToggle={() => { setPackOpen(!packOpen); }}
          >
            <textarea
              rows={4}
              maxLength={4000}
              className={`${styles.box} ${styles.packText}`}
              aria-label={t('sup.alg.pack.label')}
              aria-describedby={id('still-yours')}
              placeholder={t('sup.alg.pack.placeholder')}
              value={working.packText}
              onChange={event => {
                emit(withPackText(latest.current, event.target.value));
                setPhotoNamed([]);
                stopTimer();
                deferred.current = false;
                timer.current = setTimeout(onPause, PAUSE_MS);
              }}
            />
            {/* ⚠️ THE FINDINGS ARE ABOUT THIS PACK, so they are on the card and not behind a «?». A live region, there before it
                speaks. */}
            <div role="status" className={styles.findings}>
              {findings().map((line, index) => <p key={index} className={styles.finding}>{line}</p>)}
            </div>
            <p id={id('still-yours')} className={styles.hint}>{t('sup.alg.pack.stillYours')}</p>
          </Fold>

          <Fold
            title={t('sup.alg.title')}
            state={status.state === 'unknown' ? t('sup.alg.notDeclared') : t('sup.alg.declared')}
            tone={status.state === 'unknown' ? 'warn' : 'ok'}
            open={algOpen}
            onToggle={() => { setAlgOpen(!algOpen); }}
            above={(
              <>
                <p role="status" className={`${styles.status} ${status.state === 'unknown' ? styles.statusUnknown : styles.statusKnown}`}>
                  {statusText}
                </p>
                <p role="status" className={noteText === '' ? styles.quiet : styles.note}>{noteText}</p>
              </>
            )}
          >
            {GROUPED.map(({ group, codes }) => (
              <div key={group} role="group" aria-labelledby={id(`group-${group}`)}>
                <p id={id(`group-${group}`)} className={styles.group}>{allergenGroupName(group, lang) || group}</p>
                {codes.map(tickRow)}
              </div>
            ))}
            <div role="group" aria-labelledby={id('group-rest')}>
              <p id={id('group-rest')} className={styles.group}>{t('sup.alg.theRest')}</p>
              {SINGLES.map(tickRow)}
            </div>
            <label className={styles.checked}>
              <input
                type="checkbox"
                checked={working.checked}
                onChange={event => { emit(withChecked(latest.current, event.target.checked)); }}
              />
              <span>{t('sup.alg.iHaveChecked')}</span>
            </label>
          </Fold>

          {/* ⚠️ A REMINDER ONLY: it never declares anything and never replaces «I have checked». Saved with the card's own Save. */}
          <SheetChoice value={working.sheet} onChoose={sheet => { emit(withSheet(latest.current, sheet)); }} />
        </>
      ) : null}

      {nutrition ? (
        <Fold
          title={t('sup.nut.title')}
          state={missing === NUTRIENTS.length
            ? t('sup.nut.noneYet')
            : missing > 0 ? t('sup.nut.stillEmpty', { n: missing, total: NUTRIENTS.length }) : t('sup.nut.complete')}
          tone={missing === 0 ? 'ok' : 'neutral'}
          open={nutOpen}
          onToggle={() => { setNutOpen(!nutOpen); }}
        >
          <p className={styles.per100}>{t('sup.nut.per100g')}</p>
          <div className={styles.nutGrid}>
            {NUTRIENTS.map(nutrient => {
              const refused = refusedNutrient?.key === nutrient.key;
              return (
                <div key={nutrient.key} className={styles.nutField}>
                  <label htmlFor={id(`nut-${nutrient.key}`)} className={styles.nutLabel}>
                    {`${nutrientName(nutrient, lang)} (${nutrient.unit})`}
                  </label>
                  <input
                    ref={element => { nutrientBoxes.current[nutrient.key] = element; }}
                    id={id(`nut-${nutrient.key}`)}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className={styles.box}
                    aria-invalid={refused ? true : undefined}
                    aria-describedby={id(`nut-${nutrient.key}-error`)}
                    value={working.nutrition[nutrient.key]}
                    onChange={event => { emit(withNutrient(latest.current, nutrient.key, event.target.value)); }}
                  />
                  {/* ⚠️ THE LIVE REGION IS THERE, EMPTY, BEFORE IT SPEAKS. */}
                  <p id={id(`nut-${nutrient.key}-error`)} role="status" className={refused ? styles.error : styles.quiet}>
                    {refused ? t(refusedNutrient?.reason === 'thousands' ? 'sup.nut.noThousands' : 'sup.nut.invalid') : ''}
                  </p>
                </div>
              );
            })}
          </div>
        </Fold>
      ) : null}
    </div>
  );
}
