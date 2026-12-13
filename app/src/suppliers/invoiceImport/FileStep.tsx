import { useId } from 'react';
import type { ReactNode, Ref } from 'react';
import type { IngredientKind } from '@mise/shared/ingredient-kind';
import type { SelectionItem } from '@mise/shared/invoice-zip/selection';
import type { MessageKey } from '../../i18n/en';
import { useT } from '../../i18n/useT';
import { ExpensesLines } from './ExpensesLines';
import type { ExpensesNote } from './expensesWrite';
import { codeKeys } from './importWords';
import type { FileVerdict } from './importLog';
import type { ImportRun } from './importRun';
import { LogBlock } from './LogBlock';
import type { LogState } from './LogBlock';
import { dayWord, elided, invoicesWord, momentWord } from './logWords';
import styles from './InvoiceImportScreen.module.css';

// The groups that stay closed until opened (parity I86): [selection group, title, the tick-box that puts a product back].
// Mise 2 (14 Nov 2026): no «Packaging and resale» group with «Import as an ingredient» any more — every product is imported, with
// its kind (the groups by kind below).
const PRODUCT_GROUPS = [
  ['skippedByYou', 'sup.imp.zip.group.skippedByYou', 'sup.imp.zip.importAgain'],
] as const satisfies readonly (readonly [string, MessageKey, MessageKey])[];

// Mise 2 (14 Nov 2026): what goes in, by item kind, each a group that stays closed until opened, in the order of the kinds.
const KIND_GROUPS = [
  ['ingredient', 'sup.imp.zip.kind.ingredient'],
  ['packaging', 'sup.imp.zip.kind.packaging'],
  ['resale', 'sup.imp.zip.kind.resale'],
  ['other', 'sup.imp.zip.kind.other'],
] as const satisfies readonly (readonly [IngredientKind, MessageKey])[];

type Props = {
  headingRef: Ref<HTMLHeadingElement>;
  errorRef: Ref<HTMLParagraphElement>;
  resultRef: Ref<HTMLParagraphElement>;
  fileName: string;
  // A zip is being read: the picker is off.
  reading: boolean;
  // What is wrong, said in a red line (a refusal), or null.
  error: MessageKey | null;
  // What was read, or null.
  run: ImportRun | null;
  // The import log (the top of the step) and what the file just read holds against it, or null.
  log: LogState;
  verdict: FileVerdict | null;
  // What the costs register took from a file whose invoices were ALL imported before (the one case written without a confirmation).
  expenses: ExpensesNote | null;
  // Which groups the person has opened.
  open: Readonly<Record<string, boolean>>;
  onToggle: (group: string, open: boolean) => void;
  onFiles: (files: File[]) => void;
  // A product ticked / unticked; a remembered supplier ticked «import again».
  onTick: (productKey: string, on: boolean) => void;
  onSupplierTick: (supplierKey: string, on: boolean) => void;
};

// Step 1 of 3: choose the file. The explanation, the picker, and — once a zip is read — what the invoices held.
export function FileStep({
  headingRef, errorRef, resultRef, fileName, reading, error, run, log, verdict, expenses, open, onToggle, onFiles, onTick, onSupplierTick,
}: Props) {
  const { t, locale } = useT();
  const inputId = useId();
  const verdictId = useId();
  // Every invoice of the file was imported before: nothing to read further, and no way on (the person may choose another file).
  const allOld = !run && verdict !== null && verdict.newCount === 0 && verdict.oldCount > 0 ? verdict : null;
  const mixed = run && verdict !== null && verdict.newCount > 0 ? verdict : null;
  return (
    <>
      <LogBlock log={log} />
      <h3 ref={headingRef} tabIndex={-1} className={styles.heading}>{t('sup.imp.step.file')}</h3>
      <p className={styles.note}>{t('sup.imp.file.explain')}</p>
      {/* ONE input for the life of the screen: it is never drawn again (its value is emptied after each choice, so the same file can be chosen twice). The zip is the
          only file the screen speaks of (decision F6): a loose .xml or .p7m is read by the same reader, a .json is not offered. */}
      <div className={styles.file}>
        <input
          id={inputId}
          type="file"
          accept=".zip,.xml,.p7m"
          multiple
          className={`visually-hidden ${styles.fileInput ?? ''}`}
          // ⚠️ WHILE A ZIP IS BEING READ THE PICKER IS OFF: a second file chosen now would start a second read over the first
          // one's state. It comes back on every way out of the read.
          disabled={reading}
          aria-busy={reading ? true : undefined}
          onChange={event => {
            const files = Array.from(event.target.files ?? []);
            // The same file chosen again (after a read that failed offline, say) must start a read too: a browser fires no
            // change for an input that already holds it (review of 25 Oct 2026). The name stays on screen from the state.
            event.target.value = '';
            onFiles(files);
          }}
        />
        <label htmlFor={inputId} className={styles.fileButton} aria-disabled={reading ? true : undefined}>{t('sup.imp.file.label')}</label>
        {fileName ? <p className={styles.fileName}>{t('sup.imp.file.chosen', { name: fileName })}</p> : null}
      </div>
      {reading ? <p role="status" className={styles.note}>{t('sup.imp.file.reading')}</p> : null}
      {error ? <p ref={errorRef} role="alert" tabIndex={-1} className={`${styles.status} ${styles.error}`}>{t(error)}</p> : null}
      {allOld ? (
        <p ref={resultRef} role="status" tabIndex={-1} className={`${styles.status} ${styles.ok}`}>
          {allOldWord(allOld, t, locale)}
        </p>
      ) : null}
      {allOld ? <ExpensesLines note={expenses} /> : null}
      {mixed ? <p id={verdictId} className={styles.note}>{verdictWord(mixed, t, locale)}</p> : null}
      {/* The focus lands on the counts line after a read: it carries the verdict above as its description, so a screen reader also
          says how many invoices were set aside. */}
      {run ? (
        <p ref={resultRef} role="status" tabIndex={-1} aria-describedby={mixed ? verdictId : undefined} className={`${styles.status} ${styles.ok}`}>
          {`${t('sup.imp.zip.invoices', { n: run.selection.counts.invoices })} · ${t('sup.imp.file.found.suppliers', { n: run.file.suppliers.length })} · ${t('sup.imp.file.found.products', { n: run.file.ingredients.length })}`}
        </p>
      ) : null}
      {run ? <Selection run={run} open={open} onToggle={onToggle} onTick={onTick} onSupplierTick={onSupplierTick} /> : null}
    </>
  );
}

type Say = ReturnType<typeof useT>['t'];

// «This file: 3 invoices from X to Y — 2 new, 1 already imported».
function verdictWord(verdict: FileVerdict, t: Say, locale: string): string {
  const invoices = invoicesWord(t, verdict.total);
  const fresh = t('sup.imp.file.verdictNew', { n: verdict.newCount });
  const old = t('sup.imp.file.verdictOld', { n: verdict.oldCount });
  if (verdict.firstDate === '') return t('sup.imp.file.verdictNoDate', { invoices, fresh, old });
  if (verdict.firstDate === verdict.lastDate) {
    return elided(locale, t('sup.imp.file.verdictOneDay', { invoices, day: dayWord(locale, verdict.firstDate), fresh, old }));
  }
  return elided(locale, t('sup.imp.file.verdict', { invoices, from: dayWord(locale, verdict.firstDate), to: dayWord(locale, verdict.lastDate), fresh, old }));
}

function allOldWord(verdict: FileVerdict, t: Say, locale: string): string {
  const date = momentWord(locale, verdict.importedAt);
  return date === ''
    ? t('sup.imp.file.allOldNoDate', { n: verdict.oldCount })
    : elided(locale, t('sup.imp.file.allOld', { n: verdict.oldCount, date }));
}

// What the invoices held that is NOT in this import, each product with a tick-box that puts it back (or, for a remembered
// choice, takes it out of the memory). Ticking changes the selection at once, in memory — nothing is saved before the import
// is confirmed.
function Selection({ run, open, onToggle, onTick, onSupplierTick }: {
  run: ImportRun;
  open: Props['open'];
  onToggle: Props['onToggle'];
  onTick: Props['onTick'];
  onSupplierTick: Props['onSupplierTick'];
}) {
  const { t } = useT();
  const { groups, counts } = run.selection;
  const facts = [
    counts.excludedDocuments > 0 ? t('sup.imp.zip.excluded', { n: counts.excludedDocuments }) : '',
    counts.salesSkipped > 0 ? t('sup.imp.zip.sales', { n: counts.salesSkipped }) : '',
    counts.p7m > 0 ? t('sup.imp.zip.signed', { n: counts.p7m }) : '',
  ].filter(Boolean);

  const group = (id: string, title: string, rows: ReactNode) => (
    <details key={id} className={styles.group} open={open[id] === true} onToggle={event => { onToggle(id, event.currentTarget.open); }}>
      <summary className={styles.groupTitle}>{title}</summary>
      <ul className={styles.rows}>{rows}</ul>
    </details>
  );

  const byKind = groups.byKind;
  const kindGroups = byKind ? KIND_GROUPS.filter(([kind]) => byKind[kind].length > 0) : [];

  return (
    <>
      {facts.length > 0 ? <p className={styles.note}>{facts.join(' · ')}</p> : null}
      {/* What goes in, by kind (Mise 2). The type is only a proposal: one sentence says where it is changed. */}
      {byKind && kindGroups.length > 0 ? (
        <>
          <p className={styles.note}>{t('sup.imp.zip.kinds.hint')}</p>
          <div className={styles.groups}>
            {kindGroups.map(([kind, titleKey]) => group(`kind-${kind}`, t(titleKey, { n: byKind[kind].length }), byKind[kind].map(item => (
              <Row key={item.key} name={item.name || item.key} meta={[item.supplierName, item.description].filter(Boolean).join(' · ')} />
            ))))}
          </div>
        </>
      ) : null}
      <div className={styles.groups}>
        {PRODUCT_GROUPS.map(([id, titleKey, tickKey]) => {
          const list = groups[id];
          if (list.length === 0) return null;
          return group(id, t(titleKey, { n: list.length }), list.map(item => (
            <ProductRow key={item.key} item={item} tick={t(tickKey)} onTick={on => { onTick(item.key, on); }} />
          )));
        })}
        {groups.skippedSuppliers.length > 0
          ? group('skippedSuppliers', t('sup.imp.zip.group.skippedSuppliers', { n: groups.skippedSuppliers.length }),
            groups.skippedSuppliers.map(supplier => (
              <Row key={supplier.key} name={supplier.name || supplier.key} meta={t('sup.imp.zip.supplierProducts', { n: supplier.products })}>
                <Tick label={t('sup.imp.zip.importAgain')} checked={supplier.checked} onChange={on => { onSupplierTick(supplier.key, on); }} />
              </Row>
            )))
          : null}
        {groups.unreadable.length > 0
          ? group('unreadable', t('sup.imp.zip.group.unreadable', { n: groups.unreadable.length }),
            groups.unreadable.map(item => (
              // Never ticked: a product that cannot be read is not offered (canImport is false), it only says why.
              <ProductRow key={item.key} item={item} tick="" onTick={() => { /* nothing to tick */ }} />
            )))
          : null}
        {groups.skippedFiles.length > 0
          ? group('skippedFiles', t('sup.imp.zip.group.skippedFiles', { n: groups.skippedFiles.length }),
            groups.skippedFiles.map((file, index) => (
              <Row key={`${file.name}-${index}`} name={file.name} reason={codeKeys(file.reason).map(key => t(key)).join(' · ')} />
            )))
          : null}
      </div>
    </>
  );
}

type Item = SelectionItem;

function ProductRow({ item, tick, onTick }: { item: Item; tick: string; onTick: (on: boolean) => void }) {
  const { t } = useT();
  return (
    <Row name={item.name || item.key} meta={[item.supplierName, item.description].filter(Boolean).join(' · ')}
      reason={!item.canImport && item.reason ? codeKeys(item.reason).map(key => t(key)).join(' · ') : undefined}>
      {item.canImport ? <Tick label={tick} checked={item.checked} onChange={onTick} /> : null}
    </Row>
  );
}

// One row, named by its name (so its tick-box is found INSIDE it, whatever product it is).
function Row({ name, meta, reason, children }: { name: string; meta?: string; reason?: string; children?: ReactNode }) {
  const nameId = useId();
  return (
    <li className={styles.row} aria-labelledby={nameId}>
      <div className={styles.rowMain}>
        <span id={nameId} className={styles.name}>{name}</span>
        {meta ? <span className={styles.meta}>{meta}</span> : null}
      </div>
      {reason ? <p className={styles.reason}>{reason}</p> : null}
      {children}
    </li>
  );
}

function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={styles.tick}>
      <input type="checkbox" checked={checked} onChange={event => { onChange(event.target.checked); }} />
      <span>{label}</span>
    </label>
  );
}
