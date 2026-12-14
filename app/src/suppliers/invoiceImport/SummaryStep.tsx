import type { Ref } from 'react';
import type { RunTotals } from '@mise/shared/invoice-import-plan';
import type { MessageKey } from '../../i18n/en';
import { useT } from '../../i18n/useT';
import { ExpensesLines } from './ExpensesLines';
import type { ExpensesNote } from './expensesWrite';
import styles from './InvoiceImportScreen.module.css';

// `saved`: the record is in the log; `failed`: writing it failed; `recorded`: its invoices; `newCount`: the new invoices the file held.
export type SummaryLog = {
  readonly saved: boolean; readonly failed: boolean; readonly recorded: number; readonly newCount: number;
  // What the costs register took from the file (expensesWrite.ts); absent or null = nothing to say.
  readonly expenses?: ExpensesNote | null;
};

type Props = {
  headingRef: Ref<HTMLHeadingElement>;
  summary: RunTotals;
  // How many remembered decisions the run wrote or deleted, and whether that write failed.
  decisionsWritten: number;
  decisionsFailed: boolean;
  // How the import log took this file: written or not, how many invoices it holds, how many of the file's new ones there were.
  log: SummaryLog;
};

// The end of the import: what was done, in plain counts. Part of the current app's summary that belongs to the .json file path
// (the workbook advice, the «remember with unisci con» hints) is not here: an invoice zip has no workbook (decision F6).
export function SummaryStep({ headingRef, summary, decisionsWritten, decisionsFailed, log }: Props) {
  const { t } = useT();
  const lines: [MessageKey, number][] = [
    ['sup.imp.summary.created', summary.created],
    ['sup.imp.summary.updated', summary.updated],
    ['sup.imp.summary.prices', summary.pricesAdded],
  ];
  if (summary.namesSaved > 0) lines.push(['sup.imp.summary.names', summary.namesSaved]);
  lines.push(
    ['sup.imp.summary.changes', summary.changesAdded],
    ['sup.imp.summary.unchanged', summary.unchanged],
    ['sup.imp.summary.skipped', summary.skipped],
  );
  if (summary.namesLost > 0) lines.push(['sup.imp.summary.namesLost', summary.namesLost]);
  if (decisionsWritten > 0) lines.push(['sup.imp.summary.decisions', decisionsWritten]);
  if (summary.codesFull > 0) lines.push(['sup.imp.summary.codesFull', summary.codesFull]);

  return (
    <>
      <h3 ref={headingRef} tabIndex={-1} className={styles.heading}>{t('sup.imp.step.summary')}</h3>
      {summary.stopped ? (
        <p role="alert" className={`${styles.status} ${styles.error}`}>
          {t(summary.stopped === 'permission' ? 'sup.imp.stop.permission' : 'sup.imp.stop.offline')}
          {summary.notRun > 0 ? ` ${t('sup.imp.summary.notRun', { n: summary.notRun })}` : ''}
        </p>
      ) : null}
      <ul className={`${styles.rows} ${styles.group} ${styles.list}`}>
        {lines.map(([key, n]) => (
          <li key={key} className={styles.row}><span className={styles.name}>{t(key, { n })}</span></li>
        ))}
      </ul>
      {summary.changesFailed > 0 ? (
        <p role="alert" className={`${styles.status} ${styles.error}`}>{t('sup.imp.summary.changesFailed', { n: summary.changesFailed })}</p>
      ) : null}
      {decisionsFailed ? <p role="alert" className={`${styles.status} ${styles.error}`}>{t('sup.imp.decisions.failed')}</p> : null}
      {summary.failed.length > 0 ? (
        <>
          <h3 className={styles.subheading}>{t('sup.imp.summary.failed', { n: summary.failed.length })}</h3>
          <ul className={`${styles.rows} ${styles.group} ${styles.list}`}>
            {summary.failed.map(failure => (
              <li key={failure.key} className={styles.row}>
                <span className={styles.name}>{failure.name}</span>
                <p className={styles.reason}>{failure.reason}</p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {log.failed ? <p role="alert" className={`${styles.status} ${styles.error}`}>{t('sup.imp.log.notSaved')}</p> : null}
      {log.saved && log.recorded < log.newCount ? <p className={styles.note}>{t('sup.imp.log.partial', { n: log.newCount - log.recorded })}</p> : null}
      {log.saved && log.recorded >= log.newCount ? <p className={styles.note}>{t('sup.imp.log.saved')}</p> : null}
      {!log.saved && !log.failed && log.newCount > 0 ? <p className={styles.note}>{t('sup.imp.log.noneDone')}</p> : null}
      <ExpensesLines note={log.expenses} />
      {/* ⚠️ «LOAD THE SAME FILE AGAIN» ONLY WHEN A SECOND LOAD CAN HELP: a write that failed, a timeout, a catalogue that changed.
          An entry that is invalid in the file stays invalid however often it is loaded. */}
      {summary.retryable > 0 || summary.stopped ? <p className={styles.note}>{t('sup.imp.summary.again')}</p> : null}
    </>
  );
}
