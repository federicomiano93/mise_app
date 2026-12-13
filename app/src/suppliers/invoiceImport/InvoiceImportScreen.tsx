import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import type { BlockerFunction } from 'react-router';
import { planSuppliers, supplierWrites } from '@mise/shared/invoice-import-model';
import { outputLanguage } from '@mise/shared/market';
import type { SupplierPlanEntry } from '@mise/shared/invoice-import-model';
import { applyDecisions, importTotals, waitingCount } from '@mise/shared/invoice-import-plan';
import { useDataServices } from '../../data/DataContext';
import type { MessageKey } from '../../i18n/en';
import { useT } from '../../i18n/useT';
import { markBusy } from '../../session/busy';
import { useSession } from '../../session/SessionContext';
import { ScrollAreaContext } from '../../shell/scrollArea';
import { Button } from '../../ui/Button';
import { FormBar } from '../../ui/FormBar';
import { announceAction } from '../../telemetry/usage';
import { useAlert } from '../../ui/useAlert';
import { useConfirm } from '../../ui/useConfirm';
import { IMPORT_OPENER, useHandBack } from '../handBack';
import { useSuppliers } from '../SuppliersContext';
import { cameFromList, useLeave } from '../suppliersNav';
import { SUPPLIERS_PATH } from '../suppliersPath';
import type { StoredDoc } from '../suppliersSource';
import { writeExpenses } from './expensesWrite';
import type { ExpensesNote } from './expensesWrite';
import { FileStep } from './FileStep';
import { answerConfirm, answerNew, answerQuestion, answerRename } from './ingredientAnswers';
import type { IngredientDecision } from './ingredientAnswers';
import { IngredientsStep } from './IngredientsStep';
import { fileVerdict, importedIds, logEntryOf, recordsOf, unfinishedWithoutRun } from './importLog';
import type { FileVerdict } from './importLog';
import { LeaveBlocker } from './LeaveBlocker';
import type { LogState } from './LogBlock';
import { NO_TICKS, browserParseXml, chooseFrom, failureKey, readInvoiceFiles } from './importRun';
import type { ImportRun, Ticks } from './importRun';
import {
  NO_ANSWERS, activeIngredients, decisionChangesOf, decisionCount, planIngredientStep, quietRows, runIngredientImport,
} from './ingredientsRun';
import type { IngredientAnswers, IngredientPlan, RunOutcome, RunProgress, RunWords } from './ingredientsRun';
import { reasonKey } from './importWords';
import { RunningStep } from './RunningStep';
import { SummaryStep } from './SummaryStep';
import type { SummaryLog } from './SummaryStep';
import { SuppliersStep } from './SuppliersStep';
import { decisionsNow, newProgress, pendingOps, saveSupplierOps } from './supplierStep';
import type { SupplierDecision } from './supplierStep';
import styles from './InvoiceImportScreen.module.css';

// «Import from invoices» — suppliers and ingredients, with their prices, from the supplier e-invoices the owner downloaded from
// the Agenzia delle Entrate (the port of js/orders/invoice-import-screen.js, docs/parity/suppliers.md items I1–I9, I24–I36,
// I83–I87, I98–I99). Step 3e-6, part B3a: the frame, step 1 (choose the file) and step 2 (the suppliers); part B3b: step 3 (the
// ingredients) and the summary.
//
// THE SCREEN DECIDES NOTHING ABOUT THE DATA. The model (@mise/shared/invoice-import-model) matches the file against what the venue
// holds and lists the writes, the plan (invoice-import-plan) applies the answers and re-checks, importSource.ts talks to Firestore.
// This file asks, shows and confirms.
//
// Three steps, one level: Choose the file → Suppliers → Ingredients (→ the summary). Back leaves the whole import (it asks first once
// a file is loaded and the import is not finished — P20); there is no Back inside it.
//
// ⚠️ NOTHING IS WRITTEN BEFORE THE CONFIRMATION OF ITS STEP, and a write never starts while a question is open. While suppliers are
// being written Back is off: a half-sent bulk import is the one thing here that cannot be put back by tapping Cancel.
// ⚠️ NOT LOCAL-FIRST, ON PURPOSE (decision T3): every read is from the server and a write is refused offline (importSource.ts).
// ⚠️ EVERY WORD IS ASKED INSIDE THE DRAWING, and this screen names no food: ingredient names are the file's own.

type Step = 'file' | 'suppliers' | 'ingredients' | 'summary';

// The summary has no number: it is the end, not a fourth step.
const STEP_NUMBER = { file: 1, suppliers: 2, ingredients: 3 } as const satisfies Partial<Record<Step, number>>;
const STEPS_IN_ALL = 3;

// What step 2 hands to step 3: which supplier each file supplier stands for.
type HandOver = { readonly supplierIdByKey: Readonly<Record<string, string>> };

export default function InvoiceImportScreen() {
  const { t } = useT();
  const { state } = useLocation();
  const navigationType = useNavigationType();
  const handBack = useHandBack();
  const scroll = useContext(ScrollAreaContext);
  const { locationId, location } = useSession();
  // The section is drawn only for a ready session (SectionRoute), so a venue is always open here.
  if (!locationId) throw new Error('Import from invoices needs an open venue.');
  const services = useDataServices();
  const [source] = useState(() => services.invoiceImport(locationId));
  const snapshot = useSuppliers();
  const [confirm, confirmDialog] = useConfirm();
  const [alert, alertDialog] = useAlert();
  const titleId = useId();
  const hintId = useId();

  const [step, setStep] = useState<Step>('file');
  const [live, setLive] = useState('');
  const [busy, setBusy] = useState(false);

  // Step 1
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState<MessageKey | null>(null);
  const [run, setRun] = useState<ImportRun | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // The import log (read when the screen opens, and again when a file is chosen) and what the file just read holds against it.
  const [log, setLog] = useState<LogState>({ status: 'loading' });
  const [verdict, setVerdict] = useState<FileVerdict | null>(null);
  const [logNote, setLogNote] = useState<SummaryLog>({ saved: false, failed: false, recorded: 0, newCount: 0 });
  // The costs register's answer for a file whose invoices were ALL imported before (written at once: no product, price or log entry is touched).
  const [fileExpenses, setFileExpenses] = useState<ExpensesNote | null>(null);
  const fileNames = useRef<string[]>([]);
  // A read made after a file was chosen is fresher than the one made on opening: the late one must not overwrite it.
  const logTouched = useRef(false);

  // Step 2
  const [supplierPlan, setSupplierPlan] = useState<SupplierPlanEntry[]>([]);
  const [answers, setAnswers] = useState<Record<string, SupplierDecision>>({});
  const [skips, setSkips] = useState<ReadonlySet<string>>(new Set());
  const [supplierError, setSupplierError] = useState<MessageKey | null>(null);
  const progress = useRef(newProgress());

  // Step 3
  const [handOver, setHandOver] = useState<HandOver | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<MessageKey | null>(null);
  const [plan, setPlan] = useState<IngredientPlan | null>(null);
  const [ingAnswers, setIngAnswers] = useState<IngredientAnswers>(NO_ANSWERS);
  const [filter, setFilter] = useState('all');
  const [ingOpen, setIngOpen] = useState<Record<string, boolean>>({});

  // The run and the end
  const [running, setRunning] = useState<RunProgress | null>(null);
  const [outcome, setOutcome] = useState<RunOutcome | null>(null);
  const [finished, setFinished] = useState(false);
  const isRunning = running !== null;

  // The same values, readable at once (the state is only read on the next render): the blocker and the async handlers use them.
  const runRef = useRef<ImportRun | null>(null);
  const busyRef = useRef(false);
  const working = useRef(false);
  const mounted = useRef(true);
  const leavingClean = useRef(false);
  // The import is over (the summary is on screen, or «Done» had nothing to import): Back and the router leave without a question.
  const finishedRef = useRef(false);
  const askingBack = useRef(false);
  const askingBlocked = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { runRef.current = run; }, [run]);

  // The list of past imports, read once on opening (from the server: offline it says so, and the file read refuses anyway).
  useEffect(() => {
    source.loadImportLog().then(
      docs => { if (mounted.current && !logTouched.current) setLog({ status: 'loaded', records: recordsOf(docs) }); },
      (error: unknown) => {
        console.error('The import log could not be read:', error);
        if (mounted.current && !logTouched.current) setLog({ status: 'failed' });
      },
    );
  }, [source]);

  // What the section knows of the venue now, read when a selection or a plan is drawn.
  const latest = useRef(snapshot);
  useEffect(() => { latest.current = snapshot; }, [snapshot]);
  const existing = () => ({ suppliers: latest.current.suppliers, ingredients: latest.current.ingredients });

  // ⚠️ A SELF-STARTED RELOAD WOULD THROW THE IMPORT AWAY: it waits while a file is loaded or something is being written.
  // Once the import is finished there is nothing left to lose.
  const holding = (run !== null && !finished) || busy;
  useEffect(() => {
    if (!holding) return undefined;
    return markBusy();
  }, [holding]);

  // ── Focus ────────────────────────────────────────────────────────────────────────────────────────────────────────
  const title = useRef<HTMLHeadingElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorLine = useRef<HTMLParagraphElement>(null);
  const resultLine = useRef<HTMLParagraphElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const focusHeading = useRef(false);
  const focusAfterRead = useRef(false);
  const refocusPrimary = useRef(false);

  // Opened from its door the page does not move the focus (FROM_LIST): it goes to this title.
  useEffect(() => {
    if (cameFromList(state) && navigationType !== 'POP') title.current?.focus();
  }, []);

  // After each step: the top, and the step's heading.
  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    const area = scroll.element();
    if (area) area.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step, scroll, isRunning]);

  // ⚠️ AFTER A READ the focus — which fell to the page when the picker was disabled — goes to the next thing to do: the line that
  // says how it went (the result, or the refusal), else the Next button (P18).
  useEffect(() => {
    if (reading || !focusAfterRead.current) return;
    focusAfterRead.current = false;
    const line = errorLine.current ?? resultLine.current;
    (line ?? primary.current)?.focus({ preventScroll: true });
    // The log above pushes the line down: on a phone it would sit under the bottom bar, focused but unseen. jsdom has no
    // scrollIntoView.
    if (typeof line?.scrollIntoView === 'function') line.scrollIntoView({ block: 'center' });
  }, [reading, run, fileError]);

  // The save button was off while the write ran: the focus comes back to it.
  useEffect(() => {
    if (busy || !refocusPrimary.current) return;
    refocusPrimary.current = false;
    primary.current?.focus({ preventScroll: true });
  }, [busy]);

  const goTo = (next: Step) => {
    focusHeading.current = true;
    setStep(next);
  };

  // ── Leaving ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const leaving = useCallback(() => { handBack.expect(IMPORT_OPENER); }, [handBack]);
  const leave = useLeave(SUPPLIERS_PATH, leaving);

  const leaveQuestion = () => confirm({
    title: t('sup.imp.discard.title'),
    message: t('sup.imp.discard.message'),
    okLabel: t('sup.imp.discard.ok'),
    cancelLabel: t('common.cancel'),
    danger: true,
  });

  // ⚠️ EVERY WAY OUT GOES THROUGH THE ROUTER'S BLOCKER once a file is loaded or something is being written: the browser's Back, the
  // rail and the tab bar all navigate. While the suppliers are being written it refuses without asking.
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => !leavingClean.current && !finishedRef.current && (runRef.current !== null || busyRef.current)
      && currentLocation.pathname !== nextLocation.pathname,
    [],
  );

  async function back() {
    if (busyRef.current || askingBack.current || askingBlocked.current) return;
    if (runRef.current !== null && !finishedRef.current) {
      askingBack.current = true;
      try {
        if (!(await leaveQuestion()) || !mounted.current) return;
      } finally {
        askingBack.current = false;
      }
    }
    leavingClean.current = true;
    leave();
  }

  // ── Step 1 · choose the file ─────────────────────────────────────────────────────────────────────────────────────

  function resetImport() {
    setRun(null);
    setSupplierPlan([]);
    setAnswers({});
    setSkips(new Set());
    setSupplierError(null);
    setHandOver(null);
    setChecking(false);
    setCheckError(null);
    setPlan(null);
    setIngAnswers(NO_ANSWERS);
    setFilter('all');
    setIngOpen({});
    setRunning(null);
    setOutcome(null);
    setFinished(false);
    setVerdict(null);
    setLogNote({ saved: false, failed: false, recorded: 0, newCount: 0 });
    setFileExpenses(null);
    finishedRef.current = false;
    progress.current = newProgress();
  }

  // The invoices the owner downloaded: read in memory, then the venue's remembered decisions (from the server, so offline refuses
  // like every other read of this import). Nothing is written.
  async function onFiles(files: File[]) {
    setFileError(null);
    resetImport();
    fileNames.current = files.map(file => file.name);
    setFileName(files.map(file => file.name).join(', '));
    if (files.length === 0) return;
    setReading(true);
    setLive(t('sup.imp.file.reading'));
    try {
      // Let the browser paint «reading» before the heavy, synchronous part starts.
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      // ⚠️ THE LOG IS READ FRESH BEFORE THE FILE: another phone may have imported these invoices a minute ago. If it cannot be
      // read the new invoices cannot be told from the old, so nothing is read (and nothing can be written twice).
      let records: ReturnType<typeof recordsOf>;
      try {
        records = recordsOf(await source.loadImportLog());
      } catch (error) {
        console.error('The import log could not be read:', error);
        if (mounted.current) setFileError(failureKey(error, 'sup.imp.file.logFailed'));
        return;
      }
      logTouched.current = true;
      if (mounted.current) setLog({ status: 'loaded', records });
      const built = await readInvoiceFiles(files, locationId as string, browserParseXml, importedIds(records));
      const verdictNow = fileVerdict(built, records);
      if (mounted.current) setVerdict(verdictNow);
      // Every invoice of the file was imported before: nothing to do with it, so no run, no Next, nothing to lose.
      // ⚠️ THE ONE WRITE MADE WITHOUT A CONFIRMATION, AND WHY IT IS SAFE: the log proves these invoices belong to THIS venue, and the
      // costs register is the only thing touched — no product, no price, no log entry. It is how his old zips fill the register.
      if (verdictNow.newCount === 0 && verdictNow.oldCount > 0) {
        // Two years of invoices are many batches: the app's own reload and a tap on Back wait for the last one, or the register would
        // stay half filled with nobody told.
        busyRef.current = true;
        if (mounted.current) setBusy(true);
        try {
          const written = await writeExpenses(source, built);
          if (mounted.current) setFileExpenses(written);
        } finally {
          busyRef.current = false;
          if (mounted.current) setBusy(false);
        }
        return;
      }
      let stored: StoredDoc[];
      try {
        stored = await source.loadDecisions();
      } catch (error) {
        console.error('The remembered decisions could not be read:', error);
        if (mounted.current) setFileError(failureKey(error, 'sup.imp.file.decisionsFailed'));
        return;
      }
      if (mounted.current) setRun(chooseFrom(built, stored, NO_TICKS, existing()));
    } catch (error) {
      // Whatever threw (the reader, the selection): the same plain message, never an unhandled rejection.
      console.error('The invoices could not be read:', error);
      if (mounted.current) {
        setRun(null);
        setFileError('sup.imp.file.invoicesUnreadable');
      }
    } finally {
      // ⚠️ The picker (off while reading) comes back on success AND on every failure.
      if (mounted.current) {
        setReading(false);
        setLive('');
        focusAfterRead.current = true;
      }
    }
  }

  // Ticking changes the selection at once, in memory — nothing is saved before the import is confirmed.
  function tick(change: (ticks: Ticks) => Ticks) {
    if (!run) return;
    setRun(chooseFrom(run.built, run.storedDecisions, change(run.ticks), existing()));
  }

  const onTick = (productKey: string, on: boolean) => {
    tick(ticks => {
      const overrides = { ...ticks.overrides };
      if (on) overrides[productKey] = 'ingredient';
      else delete overrides[productKey];
      return { ...ticks, overrides };
    });
  };

  const onSupplierTick = (supplierKey: string, on: boolean) => {
    tick(ticks => {
      const supplierOverrides = { ...ticks.supplierOverrides };
      if (on) supplierOverrides[supplierKey] = 'import';
      else delete supplierOverrides[supplierKey];
      return { ...ticks, supplierOverrides };
    });
  };

  // ⚠️ A PLAN DRAWN BEFORE THE LISTS HAVE ARRIVED WOULD CALL EVERYTHING NEW (suppliers included): the section's store must have the
  // suppliers, the ingredients and the prices from the SERVER. An empty venue is an answer too — the flags say «the server spoke»,
  // not «there is something» — so it never stays «loading».
  const ready = snapshot.suppliersFromServer && snapshot.ingredientsFromServer && snapshot.pricesFromServer;
  useEffect(() => {
    if (ready) setFileError(error => (error === 'sup.imp.notReady' ? null : error));
  }, [ready]);

  function startSuppliers() {
    if (!run) return;
    if (!ready) {
      setFileError('sup.imp.notReady');
      focusAfterRead.current = true;
      return;
    }
    // The lists have arrived now: what an article code already in Mise promotes is read again before planning.
    const again = chooseFrom(run.built, run.storedDecisions, run.ticks, existing());
    setRun(again);
    setSupplierPlan(planSuppliers(again.file.suppliers, existing().suppliers));
    setSupplierError(null);
    goTo('suppliers');
  }

  // ── Step 2 · the suppliers ───────────────────────────────────────────────────────────────────────────────────────

  const decisions = decisionsNow(answers, skips);
  const writes = supplierWrites(supplierPlan, decisions);
  const pending = pendingOps(writes.ops, progress.current);
  const blocked = writes.blocked.length;

  function finishSuppliers(done: ReturnType<typeof supplierWrites>) {
    const supplierIdByKey = { ...done.supplierIdByKey, ...progress.current.created };
    setHandOver({ supplierIdByKey });
    goTo('ingredients');
    void startIngredients(supplierIdByKey);
  }

  // ── Step 3 · the ingredients ─────────────────────────────────────────────────────────────────────────────────────

  // What the venue already holds comes from the section's store (from the server — step 1 refuses Next before that); which invoice
  // prices are already recorded is a server read per ingredient. A failed read is said, with «Try again» (parity I88).
  async function startIngredients(supplierIdByKey: Readonly<Record<string, string>>) {
    const current = runRef.current ?? run;
    if (!current) return;
    setCheckError(null);
    setPlan(null);
    setIngAnswers(NO_ANSWERS);
    setFilter('all');
    setChecking(true);
    setLive(t('sup.imp.ing.checking'));
    try {
      // ⚠️ `skips` are step 2's «do not import anything from this supplier» (the original's supplierSkips).
      const next = await planIngredientStep(source, activeIngredients(current.file, skips), {
        supplierIdByKey, ingredients: latest.current.ingredients, pricesById: latest.current.prices,
      });
      if (mounted.current) setPlan(next);
    } catch (error) {
      console.error('Checking the recorded invoice prices failed:', error);
      if (mounted.current) setCheckError(failureKey(error, 'sup.imp.ing.checkFailed'));
    } finally {
      if (mounted.current) {
        setChecking(false);
        setLive('');
      }
    }
  }

  const entries = useMemo(
    () => (plan
      ? applyDecisions(plan.plannedRows, ingAnswers.decisions, plan.ctx, ingAnswers.forgetKeys, ingAnswers.confirmKeys, ingAnswers.renames)
      : []),
    [plan, ingAnswers],
  );
  const waiting = waitingCount(entries);
  const totals = importTotals(entries);
  const canRecordChanges = quietRows(entries).length > 0;

  // ── Step 3 · confirm, write, and the end ─────────────────────────────────────────────────────────────────────────

  const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  const saidOffline = () => alert({ message: t('sup.imp.stop.offline'), okLabel: t('common.ok') });

  // The import is over: nothing left to lose, so the blocker lets go; the focus goes back to the door (IMPORT_OPENER).
  function exitFinished() {
    finishedRef.current = true;
    leavingClean.current = true;
    leave();
  }

  // The words a result row carries, chosen here so every one goes through t().
  const runWords = (): RunWords => ({
    reason: code => t(reasonKey(code)),
    changed: () => t('sup.imp.reason.changed'),
    writeFailed: code => t('sup.imp.reason.writeFailed', { code }),
    stop: kind => t(kind === 'permission' ? 'sup.imp.stop.permission' : 'sup.imp.stop.offline'),
  });

  // The rows are written one by one (ingredientsRun.ts); Back is off and the blocker refuses without asking, as for the suppliers.
  async function runRows() {
    if (!run || !plan || !handOver) return;
    busyRef.current = true;
    setBusy(true);
    focusHeading.current = true;
    setRunning({ done: 0, shown: 0, total: 0 });
    setLive('');
    try {
      const result = await runIngredientImport({
        source,
        entries,
        ctx: plan.ctx,
        file: run.file,
        supplierIdByKey: handOver.supplierIdByKey,
        answers: ingAnswers,
        decisionChanges: decisionChangesOf(run, skips, ingAnswers.forgetKeys),
        language: outputLanguage(location) ?? 'en',
        ingredientsNow: () => latest.current.ingredients,
        words: runWords(),
        onProgress: progressNow => {
          if (!mounted.current) return;
          setRunning(progressNow);
          setLive(progressNow.total > 0 ? t('sup.imp.progress', { done: progressNow.shown, total: progressNow.total }) : '');
        },
      });
      // ⚠️ THE RECORD IS WRITTEN WHILE THE SCREEN IS STILL BUSY, and a failure never undoes the import: the prices are in, the
      // create-only price points keep a second load from saving any twice. The summary says it.
      const entry = logEntryOf({
        built: run.built, file: run.file, unfinishedKeys: result.unfinishedKeys, fileNames: fileNames.current, now: new Date(),
      });
      let note: SummaryLog = { saved: false, failed: false, recorded: 0, newCount: verdict?.newCount ?? 0 };
      if (entry) {
        try {
          const id = await source.saveImportLog(entry);
          note = { ...note, saved: true, recorded: entry.invoiceIds.length };
          if (mounted.current) {
            setLog(current => (current.status === 'loaded' ? { status: 'loaded', records: [...current.records, ...recordsOf([{ ...entry, id }])] } : current));
          }
        } catch (error) {
          console.error('The import could not be added to the log:', error);
          note = { ...note, failed: true };
        }
      }
      // ⚠️ AFTER THE LOG, IN ITS OWN GUARD: whatever happens to the costs register leaves the import exactly as it was (expensesWrite.ts
      // never throws; the result above is already final).
      note = { ...note, expenses: await writeExpenses(source, run.built) };
      if (!mounted.current) return;
      setLogNote(note);
      finishedRef.current = true;
      setFinished(true);
      setOutcome(result);
      setRunning(null);
      setLive('');
      // The usage count: a run the connection or the rules stopped is not «an import» (parity I96).
      if (result.summary.stopped === null) announceAction('invoice-imported');
      goTo('summary');
    } catch (error) {
      console.error('The import failed:', error);
      if (mounted.current) {
        setRunning(null);
        setLive('');
        refocusPrimary.current = true;
        await alert({ message: t(failureKey(error, 'sup.imp.reason.unknown')), okLabel: t('common.ok') });
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function confirmAndRun() {
    if (!run || working.current) return;
    working.current = true;
    try {
      if (isOffline()) {
        await saidOffline();
        return;
      }
      const remembered = decisionCount(decisionChangesOf(run, skips, ingAnswers.forgetKeys));
      const ok = await confirm({
        title: t('sup.imp.ing.confirmTitle'),
        message: [
          totals.newIngredients > 0 ? t('sup.imp.ing.confirmNew', { n: totals.newIngredients }) : '',
          totals.pricesAdded > 0 ? t('sup.imp.ing.confirmPrices', { n: totals.pricesAdded }) : '',
          totals.namesSaved > 0 ? t('sup.imp.ing.confirmNames', { n: totals.namesSaved }) : '',
          t('sup.imp.ing.confirmChanges'),
          remembered > 0 ? t('sup.imp.decisions.confirmLine', { n: remembered }) : '',
        ].filter(Boolean),
        okLabel: t('sup.imp.ing.confirmOk'),
        cancelLabel: t('common.cancel'),
      });
      if (!ok || !mounted.current) return;
      await runRows();
    } finally {
      working.current = false;
    }
  }

  // Nothing is left to import: the person's «do not import» answers are still worth keeping, so they are confirmed and saved
  // before the screen closes. ⚠️ NOTHING IS WRITTEN WITHOUT A CONFIRMATION (P20): «Done» on a file with nothing new closes the
  // screen as it always did; recording the changes of the rows already in Mise is its own button.
  async function finishWithoutRows() {
    if (!run || working.current) return;
    working.current = true;
    try {
      const changes = decisionChangesOf(run, skips, ingAnswers.forgetKeys);
      const n = decisionCount(changes);
      // «Done» adds the file to the log: the rows wrote nothing, but the invoices were seen through.
      const entry = logEntryOf({
        built: run.built, file: run.file, unfinishedKeys: unfinishedWithoutRun(entries), fileNames: fileNames.current, now: new Date(),
      });
      if ((n > 0 || entry) && isOffline()) {
        await saidOffline();
        return;
      }
      if (n > 0) {
        const ok = await confirm({
          title: t('sup.imp.decisions.confirmTitle'),
          message: t('sup.imp.decisions.confirmLine', { n }),
          okLabel: t('ui.save'),
          cancelLabel: t('common.cancel'),
        });
        if (!ok || !mounted.current) return;
        busyRef.current = true;
        setBusy(true);
        try {
          await source.writeDecisions(changes);
        } catch (error) {
          console.error('Remembering the decisions failed:', error);
          busyRef.current = false;
          if (mounted.current) {
            setBusy(false);
            refocusPrimary.current = true;
            await alert({ message: t(failureKey(error, 'sup.imp.decisions.failed')), okLabel: t('common.ok') });
          }
          return;
        }
        busyRef.current = false;
      }
      if (entry) {
        busyRef.current = true;
        setBusy(true);
        try {
          await source.saveImportLog(entry);
        } catch (error) {
          // The import itself is finished: the screen still closes, after saying what the next load will look like.
          console.error('The import could not be added to the log:', error);
          if (mounted.current) await alert({ message: t('sup.imp.log.notSaved'), okLabel: t('common.ok') });
        }
        busyRef.current = false;
      }
      // The costs register takes the file's invoices too, whether or not a log entry was made. A failure is said, then the screen
      // closes all the same: the import is finished, and loading the file again completes the register.
      busyRef.current = true;
      setBusy(true);
      const expenses = await writeExpenses(source, run.built);
      busyRef.current = false;
      if (expenses?.failed && mounted.current) await alert({ message: t('sup.imp.exp.failed'), okLabel: t('common.ok') });
      exitFinished();
    } finally {
      busyRef.current = false;
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  // The second button of a file with nothing new: asks, then runs the pass over the rows already in Mise and ends on the summary,
  // which says how many price changes were recorded.
  async function recordChangesOnly() {
    if (!run || working.current) return;
    working.current = true;
    try {
      if (isOffline()) {
        await saidOffline();
        return;
      }
      const remembered = decisionCount(decisionChangesOf(run, skips, ingAnswers.forgetKeys));
      const ok = await confirm({
        title: t('sup.imp.ing.recordChangesTitle'),
        message: [
          t('sup.imp.ing.recordChangesConfirm'),
          remembered > 0 ? t('sup.imp.decisions.confirmLine', { n: remembered }) : '',
        ].filter(Boolean),
        okLabel: t('sup.imp.ing.recordChangesOk'),
        cancelLabel: t('common.cancel'),
      });
      if (!ok || !mounted.current) return;
      await runRows();
    } finally {
      working.current = false;
    }
  }

  const onDecision = (key: string, decision: IngredientDecision | null) => { setIngAnswers(current => answerQuestion(current, key, decision)); };
  const onNew = (key: string, forget: boolean) => { setIngAnswers(current => answerNew(current, key, forget)); };
  const onConfirm = (key: string, use: boolean) => { setIngAnswers(current => answerConfirm(current, key, use)); };
  const onRename = (key: string, pair: { stored: string; file: string } | null) => { setIngAnswers(current => answerRename(current, key, pair)); };

  async function saveSuppliers(done: ReturnType<typeof supplierWrites>, ops: ReturnType<typeof pendingOps>) {
    if (!run || working.current) return;
    // Taken before the first question: a second tap while the question is open or the write runs does nothing.
    working.current = true;
    try {
      // ⚠️ OFFLINE IS SAID BEFORE ANYTHING ELSE: the import needs the network (parity I8), and a question that ends in a refusal
      // is worse than the refusal.
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await alert({ message: t('sup.imp.stop.offline'), okLabel: t('common.ok') });
        return;
      }
      const creates = ops.filter(op => op.type === 'create-supplier').length;
      const links = ops.filter(op => op.type === 'link-supplier').length;
      const ok = await confirm({
        title: t('sup.imp.suppliers.confirmTitle'),
        message: [
          creates > 0 ? t('sup.imp.suppliers.confirmCreate', { n: creates }) : '',
          links > 0 ? t('sup.imp.suppliers.confirmLink', { n: links }) : '',
        ].filter(Boolean),
        okLabel: t('ui.save'),
        cancelLabel: t('common.cancel'),
      });
      if (!ok || !mounted.current) return;

      busyRef.current = true;
      setBusy(true);
      setSupplierError(null);
      setLive(t('sup.imp.suppliers.saving'));
      const outcome = await saveSupplierOps(source, run.file, supplierPlan, ops, progress.current);
      busyRef.current = false;
      if (!mounted.current) return;
      setLive('');
      if (outcome.kind === 'saved') {
        finishSuppliers(done);
      } else if (outcome.kind === 'changed') {
        // Nothing was written: the answers for the suppliers that changed are void, and the step is drawn again with the fresh plan.
        const changed = new Set(outcome.keys);
        setAnswers(current => Object.fromEntries(Object.entries(current).filter(([key]) => !changed.has(key))));
        setSkips(current => new Set([...current].filter(key => !changed.has(key))));
        setSupplierPlan(outcome.fresh);
        setSupplierError('sup.imp.suppliers.changed');
        refocusPrimary.current = true;
      } else {
        console.error('Saving the imported suppliers failed:', outcome.error);
        setSupplierError(failureKey(outcome.error, 'sup.imp.suppliers.failed'));
        refocusPrimary.current = true;
      }
    } finally {
      busyRef.current = false;
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const onAnswer = (key: string, decision: SupplierDecision | null) => {
    setAnswers(current => {
      const next = { ...current };
      if (decision === null) delete next[key];
      else next[key] = decision;
      return next;
    });
  };

  const onForget = (key: string, forget: boolean) => {
    setSkips(current => {
      const next = new Set(current);
      if (forget) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  // ── The frame ────────────────────────────────────────────────────────────────────────────────────────────────────

  let action = null;
  if (step === 'file' && run && !reading) {
    action = <Button ref={primary} variant="primary" onPress={startSuppliers}>{t('sup.imp.next')}</Button>;
  } else if (step === 'suppliers') {
    action = (
      <Button
        ref={primary}
        variant="primary"
        isDisabled={blocked > 0 || busy}
        aria-describedby={blocked > 0 ? hintId : undefined}
        onPress={() => { if (pending.length > 0) void saveSuppliers(writes, pending); else finishSuppliers(writes); }}
      >
        {pending.length > 0 ? t('sup.imp.suppliers.save', { n: pending.length }) : t('sup.imp.next')}
      </Button>
    );
  } else if (step === 'ingredients' && !checking && !isRunning && handOver) {
    if (checkError) {
      action = <Button ref={primary} variant="primary" onPress={() => { void startIngredients(handOver.supplierIdByKey); }}>{t('sup.imp.retry')}</Button>;
    } else if (plan) {
      action = waiting > 0 ? (
        <Button ref={primary} variant="primary" isDisabled aria-describedby={hintId}>{t('sup.imp.ing.import', { n: totals.rows })}</Button>
      ) : (
        <Button ref={primary} variant="primary" isDisabled={busy} onPress={() => { void (totals.rows === 0 ? finishWithoutRows() : confirmAndRun()); }}>
          {totals.rows === 0 ? t('sup.imp.done') : t('sup.imp.ing.import', { n: totals.rows })}
        </Button>
      );
    }
  } else if (step === 'summary') {
    action = <Button ref={primary} variant="primary" onPress={exitFinished}>{t('sup.imp.done')}</Button>;
  }

  return (
    // ⚠️ aria-busy sits on the STEP, never on the section that holds the live region: some screen readers hold back what a busy
    // region says, and «Importing n of N…» is said exactly while the screen is busy (review of 25 Oct 2026).
    <section className={styles.screen} aria-labelledby={titleId}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={() => { void back(); }}
        backDisabled={busy}
        title={t('sup.imp.title')}
        titleId={titleId}
        titleRef={title}
        sub={step === 'summary' ? undefined : <p className={styles.sub}>{t('sup.imp.stepOf', { n: STEP_NUMBER[step], total: STEPS_IN_ALL })}</p>}
        action={action}
      />
      <div className={styles.body}>
        <div className={styles.step} aria-busy={busy ? true : undefined}>
        {step === 'file' ? (
          <FileStep
            headingRef={heading}
            errorRef={errorLine}
            resultRef={resultLine}
            fileName={fileName}
            reading={reading}
            error={fileError}
            run={run}
            open={openGroups}
            onToggle={(group, open) => { setOpenGroups(current => (current[group] === open ? current : { ...current, [group]: open })); }}
            log={log}
            verdict={verdict}
            expenses={fileExpenses}
            onFiles={files => { void onFiles(files); }}
            onTick={onTick}
            onSupplierTick={onSupplierTick}
          />
        ) : null}
        {step === 'suppliers' ? (
          <SuppliersStep
            headingRef={heading}
            plan={supplierPlan}
            suppliers={snapshot.suppliers}
            answers={answers}
            skips={skips}
            error={supplierError}
            blocked={blocked}
            hintId={hintId}
            busy={busy}
            onAnswer={onAnswer}
            onForget={onForget}
          />
        ) : null}
        {step === 'ingredients' && run && handOver && running ? (
          <RunningStep headingRef={heading} done={running.done} total={running.total} />
        ) : null}
        {step === 'ingredients' && run && handOver && !running ? (
          <IngredientsStep
            headingRef={heading}
            file={run.file}
            suppliers={snapshot.suppliers}
            supplierIdByKey={handOver.supplierIdByKey}
            checking={checking}
            error={checkError}
            plan={plan}
            entries={entries}
            answers={ingAnswers}
            filter={filter}
            open={ingOpen}
            waiting={waiting}
            hintId={hintId}
            nothingToWrite={totals.rows === 0}
            canRecordChanges={canRecordChanges}
            onFilter={setFilter}
            onToggle={(group, open) => { setIngOpen(current => (current[group] === open ? current : { ...current, [group]: open })); }}
            onDecision={onDecision}
            onForget={onNew}
            onConfirm={onConfirm}
            onRename={onRename}
            onRecordChanges={() => { void recordChangesOnly(); }}
          />
        ) : null}
        {step === 'summary' && outcome ? (
          <SummaryStep headingRef={heading} summary={outcome.summary} decisionsWritten={outcome.decisionsWritten} decisionsFailed={outcome.decisionsFailed} log={logNote} />
        ) : null}
        </div>
        {/* Present, empty, before it speaks: a live region inserted already filled is announced unreliably. */}
        <div role="status" className="visually-hidden">{live}</div>
      </div>
      {confirmDialog}
      {alertDialog}
      <LeaveBlocker shouldBlock={shouldBlock} ask={() => (busyRef.current ? Promise.resolve(false) : leaveQuestion())} asking={askingBlocked} />
    </section>
  );
}
