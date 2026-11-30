import type { ReactNode } from 'react';
import type { CheckIssue, CheckResult } from '@mise/shared/label-text-check';
import { useT } from '../i18n/useT';
import styles from './LabelCheckCard.module.css';

// The allergen check of the hand-written ingredients line (the same findings and words as the image label's check card). ERRORS stop
// the printing until a person who runs the place chooses «Print anyway» (`overridden`: then the «fix first» sentence goes, it would
// be untrue); `action` is that button, drawn inside the errors.
export function LabelCheckCard({ id, check, describe, overridden, action }: {
  id: string;
  check: CheckResult;
  // One finding as a sentence (the allergen's name inside it is in the venue's country's language: useIssueText).
  describe: (issue: CheckIssue) => string;
  overridden: boolean;
  action: ReactNode;
}) {
  const { t } = useT();
  const hasErrors = check.errors.length > 0;
  return (
    <section id={id} className={styles.card} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className={styles.title}>{t('label.image.checkTitle')}</h3>
      {!check.available ? <p className={styles.note}>{t('label.image.checkOnlyItalian')}</p> : null}
      {check.available && hasErrors ? (
        <div className={`${styles.issues} ${styles.errors}`}>
          <p className={styles.issuesTitle}>{t('label.image.errorsTitle')}</p>
          <ul className={styles.list}>
            {check.errors.map((issue, index) => <li key={index}>{describe(issue)}</li>)}
          </ul>
          {overridden ? null : <p className={styles.fixFirst}>{t('label.image.fixErrors')}</p>}
          {action}
        </div>
      ) : null}
      {check.available && check.warnings.length > 0 ? (
        <div className={`${styles.issues} ${styles.warnings}`}>
          <p className={styles.issuesTitle}>{t('label.image.warningsTitle')}</p>
          <ul className={styles.list}>
            {check.warnings.map((issue, index) => <li key={index}>{describe(issue)}</li>)}
          </ul>
        </div>
      ) : null}
      {check.available && !hasErrors && check.warnings.length === 0 ? <p className={styles.note}>{t('label.image.checkClean')}</p> : null}
    </section>
  );
}
