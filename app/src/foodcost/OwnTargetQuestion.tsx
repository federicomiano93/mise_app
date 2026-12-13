import { useT } from '../i18n/useT';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import styles from './OwnTargetQuestion.module.css';

export type OwnTargetAnswer = 'follow' | 'keep' | 'cancel';

// «These cards already have a target written by hand: should they follow their category too?» — the question Save asks when a category's
// target is set or changed and some of its cards carry a number of their own. It stands in for the plain «Save?» question, so each answer
// but the last also saves. Escape and Cancel save nothing.
export function OwnTargetQuestion({ count, onAnswer }: { count: number; onAnswer: (answer: OwnTargetAnswer) => void }) {
  const { t } = useT();
  return (
    <Dialog
      isOpen
      role="alertdialog"
      title={t('fc.targets.ownTitle', { n: count })}
      message={t('fc.targets.ownMessage', { n: count })}
      onClose={() => { onAnswer('cancel'); }}
      actions={
        <div className={styles.answers}>
          <Button variant="primary" block onPress={() => { onAnswer('follow'); }}>{t('fc.targets.ownYes', { n: count })}</Button>
          <Button block onPress={() => { onAnswer('keep'); }}>{t('fc.targets.ownNo', { n: count })}</Button>
          {/* The safe choice takes the focus, as in every other question (ui/useConfirm). */}
          <Button variant="quiet" block autoFocus onPress={() => { onAnswer('cancel'); }}>{t('common.cancel')}</Button>
        </div>
      }
    />
  );
}
