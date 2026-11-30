import { readPackIngredients } from '@mise/shared/allergen-match';
import { allergenState, normalizeAllergens, normalizeMayContain } from '@mise/shared/allergen-model';
import { isFood } from '@mise/shared/ingredient-kind';
import { sheetStatusOf } from '@mise/shared/sheet-status';

// «To complete» (the Ingredients tab's filter, step 1a): the FOOD ingredients still in use whose allergens nobody has declared
// («nobody has said»), OR that carry a technical-sheet reminder, OR that were checked while the pack's own text warned about the
// tree-nut FAMILY in its traces part and neither list holds any nut (30 Nov 2026: before «Tree nuts» existed that warning had no
// box, so those ingredients were confirmed without it; they show here until somebody ticks it or names the nut and confirms again).
// Packaging, resale, other and the ones switched off are never in it.
// ⚠️ The caller draws the filter only while the venue shows allergens: with the switch off there is nothing to complete.
export function needsCompleting(item: unknown): boolean {
  if (!isFood(item) || (item as { active?: unknown }).active === false) return false;
  return allergenState(item) === 'unknown' || sheetStatusOf(item) !== '' || lostNutFamilyWarning(item);
}

function lostNutFamilyWarning(item: unknown): boolean {
  const { packIngredients, allergens, mayContain } = item as { packIngredients?: unknown; allergens?: unknown; mayContain?: unknown };
  if (typeof packIngredients !== 'string' || packIngredients.trim() === '') return false;
  if (!readPackIngredients(packIngredients).mayContain.includes('nuts-unspecified')) return false;
  const holdsANut = [...normalizeAllergens(allergens), ...normalizeMayContain(mayContain)].some(code => code.startsWith('nuts-'));
  return !holdsANut;
}
