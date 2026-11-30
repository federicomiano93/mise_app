import { allergenState } from '@mise/shared/allergen-model';
import { isFood } from '@mise/shared/ingredient-kind';
import { sheetStatusOf } from '@mise/shared/sheet-status';

// «To complete» (the Ingredients tab's filter, step 1a): the FOOD ingredients still in use whose allergens nobody has declared
// («nobody has said») OR that carry a technical-sheet reminder. Packaging, resale, other and the ones switched off are never in it.
// ⚠️ The caller draws the filter only while the venue shows allergens: with the switch off there is nothing to complete.
export function needsCompleting(item: unknown): boolean {
  if (!isFood(item) || (item as { active?: unknown }).active === false) return false;
  return allergenState(item) === 'unknown' || sheetStatusOf(item) !== '';
}
