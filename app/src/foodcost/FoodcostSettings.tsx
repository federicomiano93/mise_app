import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Navigate, useBlocker, useLocation } from 'react-router';
import type { BlockerFunction } from 'react-router';
import { labourRateAllowed } from '@mise/shared/product-limits';
import { positiveNumber } from '@mise/shared/price-model';
import { useT } from '../i18n/useT';
import { markBusy } from '../session/busy';
import { useSession } from '../session/SessionContext';
import { useMoney } from '../session/useMoney';
import { KEEP_FOCUS } from '../shell/Page';
import { Button } from '../ui/Button';
import { FormBar } from '../ui/FormBar';
import { useStatusMessage } from '../ui/StatusMessage';
import { useConfirm } from '../ui/useConfirm';
import { useFoodcost, useFoodcostStore } from './FoodcostContext';
import { FOODCOST_PATH } from './foodcostPath';
import { cameFromList, useLeave } from './foodcostNav';
import { FoodCostGuideButton } from './FoodCostGuideButton';
import { SETTINGS_OPENER, useHandBack } from './handBack';
import { OwnTargetQuestion } from './OwnTargetQuestion';
import type { OwnTargetAnswer } from './OwnTargetQuestion';
import { CAKES_TARGET, NONE_TARGET, cardsWithOwnTarget, targetAllowed, targetRows, withinBound } from './targetsModel';
import type { TargetRow } from './targetsModel';
import { useCardCategories } from './useCardCategories';
import styles from './FoodcostSettings.module.css';

// What a box holds → the rate it stands for: null for an empty box (clears the rate), NaN for
// something that is not a number. ⚠️ A COMMA TYPED IS A DECIMAL POINT: an Italian keyboard offers
// one, and the box is plain text (a number box returns '' for «12,5» in some browsers, which would
// read as «clear the rate»).
function readRate(raw: string): number | null {
  const text = raw.trim().replace(',', '.');
  if (text === '') return null;
  return /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
}

// The Food cost settings: the food cost target of each category, and what an hour of work costs this venue.
//
// ⚠️ ONLY WHOEVER RUNS THE PLACE REACHES THIS SCREEN, and the rules say the same whatever it draws
// (P2): the rate is a wage figure, and an employee shown Food cost does not see it. An employee who
// types the address is sent to the list, and nothing of it is drawn for them.
//
// ⚠️ THE FORM WAITS FOR THE RATE AND THE TARGETS. Opened by its address, they may not have arrived: a box
// copied now would be empty, and a Save would clear them over the real ones
// (`settingsLoaded` and `targetsLoaded` in the store; the Pastries' editor-copies-too-early trap).
export function FoodcostSettings() {
  const { t } = useT();
  const { canManage } = useSession();
  const { settingsLoaded, targetsLoaded } = useFoodcost();

  if (!canManage) return <Navigate to={FOODCOST_PATH} replace state={KEEP_FOCUS} />;
  if (!settingsLoaded || !targetsLoaded) {
    return (
      <section className={styles.settings} aria-busy="true">
        <p className={styles.loading}>{t('session.loading')}</p>
      </section>
    );
  }
  return <SettingsForm />;
}

// ⚠️ EVERYTHING HAPPENS ON A WORKING COPY (P20): nothing is saved until Save is pressed and
// confirmed, and leaving with a changed number asks first. The stored rate and targets are read once, when the
// form opens: a colleague's change never rewrites a box somebody is typing in. The text typed is kept PER KEY, so a row that
// appears later (the Ricettario's words arriving late) shows its stored number and nothing typed elsewhere is lost.
function SettingsForm() {
  const { t } = useT();
  const store = useFoodcostStore();
  const { products, productsLoaded, recipesLoaded, recipesFailed, categoriesLoaded } = useFoodcost();
  const categories = useCardCategories();
  const money = useMoney();
  const say = useStatusMessage();
  const handBack = useHandBack();
  const [confirm, confirmDialog] = useConfirm();
  const { state } = useLocation();
  const ids = useId();
  const titleId = `${ids}-title`;
  const inputId = `${ids}-rate`;
  const noteId = `${ids}-note`;
  const errorId = `${ids}-targets-error`;

  const [stored] = useState(() => positiveNumber(store.getSnapshot().labourCostPerHour));
  const [text, setText] = useState(stored === null ? '' : String(stored));
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const [storedTargets] = useState(() => store.getSnapshot().targets);
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const [badKeys, setBadKeys] = useState<readonly string[]>([]);
  const boxes = useRef(new Map<string, HTMLInputElement>());
  const listed = targetRows(products, categories, storedTargets);
  // ⚠️ A ROW WITH A NUMBER TYPED IN IT NEVER LEAVES THE FORM: its word may be renamed or taken off by a colleague meanwhile, and the number
  // would be dropped in silence under a «saved».
  const [typedRows, setTypedRows] = useState<Readonly<Record<string, TargetRow>>>({});
  const rows = [...listed, ...Object.values(typedRows)
    .filter(row => !listed.some(one => one.key === row.key) && readRate(typed[row.key] ?? '') !== (storedTargets[row.key] ?? null))
    .map(row => ({ ...row, cards: 0 }))];
  const shownKeys = rows.map(row => row.key);
  const storedText = (key: string): string => (Object.hasOwn(storedTargets, key) ? String(storedTargets[key]) : '');
  const [ownQuestion, setOwnQuestion] = useState<{ count: number; answer: (answer: OwnTargetAnswer) => void } | null>(null);
  // A question still open when the form goes away answers «cancel» (nothing is saved).
  const openAnswer = useRef<((answer: OwnTargetAnswer) => void) | null>(null);
  useEffect(() => () => { openAnswer.current?.('cancel'); }, []);

  // ⚠️ DIRTY IS «A NUMBER DIFFERS FROM THE STORED ONE» (the rate or any target), also kept in a ref: the router's blocker
  // reads it at the moment of a navigation, and a state value read there could be one render behind.
  const differs = (rateText: string, texts: Readonly<Record<string, string>>): boolean =>
    readRate(rateText) !== stored
    || Object.entries(texts).some(([key, value]) => readRate(value) !== (storedTargets[key] ?? null));
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const setDirtyBoth = (value: boolean) => {
    dirtyRef.current = value;
    setDirty(value);
  };

  // Unsaved edits: a reload the app starts by itself waits (session/busy.ts).
  useEffect(() => (dirty ? markBusy() : undefined), [dirty]);

  const asking = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const onLeaving = useCallback(() => { handBack.expect(SETTINGS_OPENER); }, [handBack]);
  const leave = useLeave(FOODCOST_PATH, onLeaving);

  // Opened from the list, the page does not move the focus (FROM_LIST): it goes to this title.
  useEffect(() => {
    if (cameFromList(state)) title.current?.focus();
  }, []);

  const discardQuestion = () => confirm({
    title: t('fc.discardChanges'),
    message: t('fc.youHaveUnsavedChanges'),
    okLabel: t('ui.discard'),
    cancelLabel: t('common.cancel'),
    danger: true,
  });

  // ── Leaving with unsaved changes ──────────────────────────────────────────────────────────
  //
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
    leave();
  }

  function askOwn(count: number): Promise<OwnTargetAnswer> {
    return new Promise(resolve => {
      const answer = (value: OwnTargetAnswer) => {
        openAnswer.current = null;
        setOwnQuestion(null);
        resolve(value);
      };
      openAnswer.current = answer;
      setOwnQuestion({ count, answer });
    });
  }

  async function save() {
    if (asking.current || askingLeave.current) return;
    // ⚠️ A TARGET THE RULES (AND THE COST MODEL) WOULD REFUSE STOPS THE SAVE BEFORE ANY QUESTION: an empty box is a real answer
    // («no target»), a number outside (0, 100] is not. The first wrong box takes the focus (the browser scrolls it into view).
    const wrong = shownKeys.filter(key => {
      const value = readRate(typed[key] ?? storedText(key));
      return value !== null && !targetAllowed(value);
    });
    if (wrong.length > 0) {
      setBadKeys(wrong);
      boxes.current.get(wrong[0] ?? '')?.focus();
      say(t('fc.targets.invalid'));
      return;
    }
    const rate = readRate(text);
    // ⚠️ ASKED BEFORE «Save?», NOT AFTER. A 0 used to clear the stored rate in silence (it reads as
    // «no rate»), and a rate over the rules' ceiling said «saved» and was then refused. An EMPTY box
    // still clears the rate: that is a real answer.
    if (rate !== null && !labourRateAllowed(rate)) {
      setInvalid(true);
      input.current?.focus();
      say(t('fc.settings.rateOutOfRange'));
      return;
    }
    // Only what the person changed is written, so a Save never touches a number somebody else set meanwhile.
    const changed: Record<string, number | null> = {};
    for (const key of shownKeys) {
      const value = Object.hasOwn(typed, key) ? readRate(typed[key] ?? '') : (storedTargets[key] ?? null);
      if (value !== (storedTargets[key] ?? null)) changed[key] = value;
    }
    const targetsChanged = Object.keys(changed).length > 0;
    const rateChanged = rate !== stored;
    let followers: string[] = [];
    asking.current = true;
    try {
      // ⚠️ ONE QUESTION, NEVER TWO: when cards carry a target of their own under a category that now has one, the three-button question
      // replaces the plain «Save?» (each of its answers but Cancel saves).
      // ⚠️ NOT ASKED WHILE A CARD'S CATEGORY CANNOT BE TOLD (the recipes have not arrived, or their stream died): the cards keep their number.
      const told = productsLoaded && recipesLoaded && !recipesFailed && categoriesLoaded;
      const own = targetsChanged && told ? cardsWithOwnTarget(products, categories, changed) : [];
      if (own.length > 0) {
        const answer = await askOwn(own.length);
        if (answer === 'cancel' || !mounted.current) return;
        if (answer === 'follow') followers = own.map(product => product.id);
      } else {
        const ok = await confirm({
          title: t('fc.settings.saveQ'),
          message: t('fc.saveTheseChanges'),
          okLabel: t('ui.save'),
          cancelLabel: t('common.cancel'),
        });
        if (!ok || !mounted.current) return;
      }
    } finally {
      asking.current = false;
    }
    // Saved: nothing is unsaved any more, so leaving asks nothing.
    setDirtyBoth(false);
    if (rateChanged) store.saveLabourRate(rate);
    if (targetsChanged) store.saveTargets(withinBound(store.getSnapshot().targets, changed, shownKeys), followers);
    say(t('fc.settings.saved'));
    leave();
  }

  return (
    <section className={styles.settings} aria-labelledby={titleId}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={() => { void back(); }}
        title={t('fc.settings.title')}
        titleId={titleId}
        titleRef={title}
        action={
          <Button variant="primary" onPress={() => { void save(); }}>
            <Check aria-hidden="true" />
            {t('ui.save')}
          </Button>
        }
      />

      <div className={styles.body}>
        <section className={styles.card} aria-labelledby={`${ids}-targets`}>
          <div className={styles.cardHead}>
            <h3 id={`${ids}-targets`} className={styles.cardTitle}>{t('fc.foodCostTarget')}</h3>
            <FoodCostGuideButton />
          </div>
          <ul className={styles.targets}>
            {rows.map(row => {
              const name = row.key === CAKES_TARGET ? t('fc.cat.cakes')
                : row.key === NONE_TARGET ? t(categories.words.length === 0 ? 'fc.targets.allProducts' : 'fc.cat.none')
                  : row.name ?? '';
              const cards = t('fc.cat.cards', { n: row.cards });
              const small = row.key === CAKES_TARGET ? t('fc.targets.fromCakes', { cards }) : cards;
              const bad = badKeys.includes(row.key);
              return (
                <li key={row.key} className={styles.target}>
                  <span className={styles.targetName}>
                    {name}
                    <span className={styles.targetCards}>{small}</span>
                  </span>
                  <input
                    ref={node => {
                      if (node === null) boxes.current.delete(row.key); else boxes.current.set(row.key, node);
                    }}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    aria-label={t('fc.targets.boxAs', { name })}
                    aria-invalid={bad ? true : undefined}
                    aria-describedby={bad ? errorId : undefined}
                    value={typed[row.key] ?? storedText(row.key)}
                    className={`${styles.targetBox} ${bad ? styles.isError : ''}`}
                    onChange={event => {
                      const next = { ...typed, [row.key]: event.target.value };
                      setTyped(next);
                      setTypedRows(held => ({ ...held, [row.key]: row }));
                      setBadKeys(keys => keys.filter(key => key !== row.key));
                      setDirtyBoth(differs(text, next));
                    }}
                  />
                </li>
              );
            })}
          </ul>
          {badKeys.length === 0 ? null : <p id={errorId} className={styles.error}>{t('fc.targets.invalid')}</p>}
        </section>

        <section className={styles.card} aria-labelledby={`${ids}-costs`}>
          <h3 id={`${ids}-costs`} className={styles.cardTitle}>{t('fc.settings.costsTitle')}</h3>
          <label htmlFor={inputId} className={styles.label}>
            {t('fc.settings.labourRate', { currency: money.symbol })}
          </label>
          <input
            ref={input}
            id={inputId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            value={text}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={noteId}
            className={`${styles.input} ${invalid ? styles.isError : ''}`}
            onChange={event => {
              setText(event.target.value);
              setInvalid(false);
              setDirtyBoth(differs(event.target.value, typed));
            }}
          />
          <p id={noteId} className={styles.note}>{t('fc.settings.labourRateNote')}</p>
        </section>
      </div>

      {confirmDialog}
      {ownQuestion === null ? null : (
        <OwnTargetQuestion count={ownQuestion.count} onAnswer={ownQuestion.answer} />
      )}
    </section>
  );
}
