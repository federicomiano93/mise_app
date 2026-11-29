import { KEEP_FOCUS } from '../shell/Page';
import type { CostLinks, ProductRoutes } from '../foodcost/RecipeCostHost';
import { cameFromFoodcostCard } from '@mise/shared/recipe-link';
import { costCardPath, costEditPath, costHistoryPath, costNewPath, costPath, recipePath } from './recipesPath';

// The addresses and the steps of a recipe's Food cost sheet (steps A and B1), handed to the host (foodcost/RecipeCostHost.tsx), which knows
// none of the Ricettario's addresses.
//
// The «one level down» marker: a screen pushed over another of the sheet (the editor, a margin history, a new card) carries it, so its Back is
// the browser's Back. The sheet itself is pushed by the recipe's card with FROM_RECIPE (`fromRecipe`), so closing it is the browser's Back
// too, and the recipe — which stays mounted under it — is where it lands. An editor opened from a Food cost CARD (FROM_FOODCOST_CARD) has that card
// behind it instead: Back and Save are the browser's Back there too. A screen reached by its address has neither, and REPLACES itself
// with its parent instead: never a pile of duplicate entries.
export const COST_BELOW = { ...KEEP_FOCUS, fromCostAbove: true } as const;

function cameFromAbove(state: unknown): boolean {
  return cameFromFoodcostCard(state) || (typeof state === 'object' && state !== null && ('fromCostAbove' in state || 'fromRecipe' in state));
}

// `at` 'sheet': the preview of a card — its parent is the recipe. 'below': the editor, the history and a new card — their parent is the
// preview (of the card, or of the sheet's first card for a new one).
export function recipeCostRoutes(recipeId: string, at: 'sheet' | 'below'): ProductRoutes {
  return {
    card: id => costCardPath(recipeId, id),
    history: id => costHistoryPath(recipeId, id),
    edit: id => costEditPath(recipeId, id),
    up: id => (at === 'sheet' ? recipePath(recipeId) : id === null ? costPath(recipeId) : costCardPath(recipeId, id)),
    below: COST_BELOW,
    cameFromAbove,
    // The editor pushed from a preview that sits right above the recipe (opened by its card) is two entries from it: a delete goes straight there.
    pushState: state => (typeof state === 'object' && state !== null && 'fromRecipe' in state ? { ...COST_BELOW, toRecipe: 2 } : COST_BELOW),
    // An editor opened from a Food cost card has that card right behind it: a delete steps back to it, and it says the card is gone (Food cost).
    deleteExit: state => (cameFromFoodcostCard(state)
      ? { steps: 1 }
      : typeof state === 'object' && state !== null && 'toRecipe' in state && typeof state.toRecipe === 'number'
        ? { steps: state.toRecipe }
        : { to: recipePath(recipeId) }),
  };
}

export function recipeCostLinks(recipeId: string): CostLinks {
  return {
    routes: at => recipeCostRoutes(recipeId, at),
    card: cardId => costCardPath(recipeId, cardId),
    newCard: costNewPath(recipeId),
    sheet: costPath(recipeId),
    recipe: recipePath(recipeId),
  };
}
