import { useT } from '../../i18n/useT';
import type { ExpensesNote } from './expensesWrite';
import styles from './InvoiceImportScreen.module.css';

// What the costs register took from this file, in one to two short lines (the summary and the all-already-imported case share it):
// «12 invoices in Expenses.» and, only above zero, «3 documents not read.»; or, when the write failed, the one line that says what
// to do. Nothing here is drawn for a file with nothing for the register.
export function ExpensesLines({ note }: { note: ExpensesNote | null | undefined }) {
  const { t } = useT();
  if (!note) return null;
  if (note.failed) return <p role="alert" className={`${styles.status} ${styles.error}`}>{t('sup.imp.exp.failed')}</p>;
  return (
    <>
      {note.saved > 0 ? <p className={styles.note}>{t('sup.imp.exp.saved', { n: note.saved })}</p> : null}
      {note.unread > 0 ? <p className={styles.note}>{t('sup.imp.exp.unread', { n: note.unread })}</p> : null}
    </>
  );
}
