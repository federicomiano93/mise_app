import type { Product } from '@mise/shared/foodcost-model';
import { useT } from '../i18n/useT';
import { useFoodcost } from './FoodcostContext';
import { CAKES_TARGET, NONE_TARGET, categoryTarget, targetKeyOf } from './targetsModel';
import { useCardCategories } from './useCardCategories';

export interface CategoryTargetInfo {
  // How the screen names the category: the Ricettario's word, or «Cakes» / «No category».
  readonly name: string;
  // One of the two groups that are no word of the Ricettario: the screen quotes its name instead of saying «the … category».
  readonly fixed: boolean;
  // What the category says, or null.
  readonly target: number | null;
}

// What a card's category says about its target, for the screens that show or edit one card (the card's editor, its read view, the cake's
// cost card). ⚠️ THE CATEGORY IS THE ONE THE PRODUCT HOLDS NOW: the editor hands in its working copy, so a category picked and not yet saved
// already moves the note.
export function useCategoryTarget(product: Product): CategoryTargetInfo {
  const { t } = useT();
  const { targets } = useFoodcost();
  const categories = useCardCategories();
  const key = targetKeyOf(product, categories);
  const fixed = key === CAKES_TARGET || key === NONE_TARGET;
  const name = key === CAKES_TARGET ? t('fc.cat.cakes') : key === NONE_TARGET ? t('fc.cat.none') : categories.wordOf(product);
  return { name, fixed, target: categoryTarget(product, categories, targets) };
}
