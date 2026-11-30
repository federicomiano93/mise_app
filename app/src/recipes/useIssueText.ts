import type { CheckIssue } from '@mise/shared/label-text-check';
import { allergenName, outputLanguage } from '@mise/shared/market';
import { useT } from '../i18n/useT';
import { useSession } from '../session/SessionContext';

// One finding of the allergen check of a typed ingredients text, as a sentence — the image label's and the standard label's
// hand-written line say the same words. The sentence is the interface's (`t()`); the allergen's NAME inside it is a FOOD word, in
// the language of the venue's country (`outputLanguage`, declared here and nowhere else in this file), never the screen's.
export function useIssueText(): (issue: CheckIssue) => string {
  const { t } = useT();
  const { location } = useSession();
  const lang = outputLanguage(location);
  return issue => {
    switch (issue.kind) {
      case 'lowercase': return t('label.image.issue.lowercase', { word: issue.word });
      case 'hidden': return t('label.image.issue.hidden', { word: issue.word });
      case 'lecithin': return t('label.image.issue.lecithin');
      case 'declared-missing': return t('label.image.issue.declaredMissing', { allergen: allergenName(issue.code, lang) });
      case 'trace-missing': return t('label.image.issue.traceMissing', { allergen: allergenName(issue.code, lang) });
      case 'sulphites': return t('label.image.issue.sulphites');
      case 'chocolate': return t('label.image.issue.chocolate');
      case 'margarine': return t('label.image.issue.margarine');
    }
  };
}
