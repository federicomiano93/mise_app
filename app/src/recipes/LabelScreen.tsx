import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { BlockerFunction } from 'react-router';
import type { CatalogueRecipe } from '@mise/shared/catalogue-model';
import { useT } from '../i18n/useT';
import { markBusy } from '../session/busy';
import { FormBar } from '../ui/FormBar';
import { useConfirm } from '../ui/useConfirm';
import { ImageLabelBody } from './ImageLabelBody';
import { imageLabelChoice, isImageTemplate } from './imageLabelData';
import { LabelBody } from './LabelBody';
import { draftChanged } from './labelOverrideDraft';
import type { OverrideDraft } from './labelOverrideDraft';
import { LeaveBlocker } from './LeaveBlocker';
import { useRecipes } from './RecipesContext';
import styles from './LabelScreen.module.css';

type Props = {
  recipe: CatalogueRecipe;
  titleRef: Ref<HTMLHeadingElement>;
  onBack: () => void;
};

// The label screen: Back and the recipe's name, then the body (LabelBody.tsx, which the whole cake's label shares). One level below
// the recipe it was opened from.
export function LabelScreen({ recipe, titleRef, onBack }: Props) {
  const { t } = useT();
  const titleId = useId();
  // ⚠️ THE MODEL IS THE VENUE'S CHOICE (config/labels `template`), and it is believed only once the label settings have
  // arrived: until then the standard screen is drawn, exactly as before this model existed. The image label has its own
  // screen and no allergens / nutrition switch (its text is typed, not worked out).
  const { labelConfig, labelConfigKnown } = useRecipes();
  const image = labelConfigKnown && isImageTemplate(imageLabelChoice(labelConfig).template);
  // ⚠️ THE HAND-WRITTEN INGREDIENTS LINE HOLDS A COPY WHILE IT IS EDITED, AND THE COPY LIVES HERE, not in the panel: the body can be
  // replaced while this screen stays open (the label model switched, the ingredients arriving again) and a copy kept in the panel went
  // with it. Back asks first when the copy was changed, and so does every other way out (the router's blocker, the browser's own
  // «leave this page?»). The screen is mounted per recipe, so a change of recipe starts clean, and with it «Print anyway» (never saved).
  const [draft, setDraft] = useState<OverrideDraft | null>(null);
  const dirty = draft !== null && draftChanged(draft);
  // Back has asked and been answered «leave»: the router's blocker must not ask a second time. It is put back at the next change of the
  // copy, so a move that did not happen cannot leave the guard off for good.
  const leaving = useRef(false);
  const asking = useRef(false);
  const changeDraft = useCallback((next: OverrideDraft | null) => {
    leaving.current = false;
    setDraft(next);
  }, []);
  const [confirm, dialog] = useConfirm();
  useEffect(() => (dirty ? markBusy() : undefined), [dirty]);
  const discardQuestion = useCallback(() => confirm({
    title: t('cat.discardChanges'),
    message: t('label.edit.discardBody'),
    okLabel: t('ui.discard'),
    cancelLabel: t('common.cancel'),
    danger: true,
  }), [confirm, t]);
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
    [dirty],
  );
  const back = async () => {
    if (dirty) {
      if (!(await discardQuestion())) return;
      leaving.current = true;
    }
    onBack();
  };
  return (
    <section className={styles.screen} aria-labelledby={titleId}>
      <FormBar
        backLabel={t('ui.back')}
        onBack={() => { void back(); }}
        title={recipe.name === '' ? t('cat.label') : recipe.name}
        titleId={titleId}
        titleRef={titleRef}
        sub={<span className={styles.sub}>{t('cat.label')}</span>}
      />
      {image
        ? <ImageLabelBody recipe={recipe} />
        : <LabelBody recipe={recipe} shelfLifeDays={recipe.shelfLifeDays} netWeightG={recipe.netWeightG} editable draft={draft} onDraftChange={changeDraft} />}
      {dirty ? <LeaveBlocker shouldBlock={shouldBlock} ask={discardQuestion} asking={asking} /> : null}
      {dialog}
    </section>
  );
}
