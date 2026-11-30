import { useId, useRef, useState } from 'react';
import type { Ref } from 'react';
import type { CatalogueRecipe } from '@mise/shared/catalogue-model';
import { useT } from '../i18n/useT';
import { FormBar } from '../ui/FormBar';
import { useConfirm } from '../ui/useConfirm';
import { ImageLabelBody } from './ImageLabelBody';
import { imageLabelChoice } from './imageLabelData';
import { LabelBody } from './LabelBody';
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
  const image = labelConfigKnown && imageLabelChoice(labelConfig).template === 'logo';
  // ⚠️ THE HAND-WRITTEN INGREDIENTS LINE HOLDS A COPY WHILE IT IS EDITED: the body tells this screen when it differs from what it opened
  // with, and Back asks first (every other way out goes through the router's blocker, which the body registers). The screen is mounted
  // per recipe, so a change of recipe starts clean, and with it «Print anyway» (screen state, never saved).
  const [editing, setEditing] = useState(false);
  // Back has asked and been answered «leave»: the router's blocker must not ask a second time.
  const leaving = useRef(false);
  const [confirm, dialog] = useConfirm();
  const back = async () => {
    if (editing && !(await confirm({
      title: t('cat.discardChanges'),
      message: t('label.edit.discardBody'),
      okLabel: t('ui.discard'),
      cancelLabel: t('common.cancel'),
      danger: true,
    }))) return;
    leaving.current = true;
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
        : <LabelBody recipe={recipe} shelfLifeDays={recipe.shelfLifeDays} netWeightG={recipe.netWeightG} editable onOverrideDirty={setEditing} leaving={leaving} />}
      {dialog}
    </section>
  );
}
