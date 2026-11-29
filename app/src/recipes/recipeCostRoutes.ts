import { KEEP_FOCUS } from '../shell/Page';
import type { CostLinks, ProductRoutes } from '../foodcost/RecipeCostHost';
import { costCardPath, costHistoryPath, costNewPath, costPath, recipePath } from './recipesPath';

// The addresses and the steps of a recipe's Food cost screens (step A), handed to the host (foodcost/RecipeCostHost.tsx), which knows none
// of the Ricettario's addresses.
//
// The «one level down» marker: a screen below the hub is pushed with it, so its Back is the browser's Back. The hub itself is pushed by the
// recipe's «Food cost» button with FROM_RECIPE (`fromRecipe`), so the hub's Back is the browser's Back too. A screen reached by its address
// has neither, and REPLACES itself with its parent instead — never a pile of duplicate entries.
export const COST_BELOW = { ...KEEP_FOCUS, fromCostAbove: true } as const;

function cameFromAbove(state: unknown): boolean {
  return typeof state === 'object' && state !== null && ('fromCostAbove' in state || 'fromRecipe' in state);
}

// `at` 'hub': the screen sits ON the hub (the card it shows directly, the new-card draft): its parent is the recipe. 'below': a card of
// the list, a new card, a history under a listed card: its parent is the hub.
export function recipeCostRoutes(recipeId: string, at: 'hub' | 'below', directId: string | null): ProductRoutes {
  const onHub = at === 'hub';
  return {
    card: id => (onHub && id === directId ? costPath(recipeId) : costCardPath(recipeId, id)),
    // Always the card's own address: the hub's card may not be the only one by the time the history is opened again.
    history: id => costHistoryPath(recipeId, id),
    up: () => (onHub ? recipePath(recipeId) : costPath(recipeId)),
    below: COST_BELOW,
    cameFromAbove,
  };
}

export function recipeCostLinks(recipeId: string): CostLinks {
  return {
    routes: (at, directId) => recipeCostRoutes(recipeId, at, directId),
    card: cardId => costCardPath(recipeId, cardId),
    history: cardId => costHistoryPath(recipeId, cardId),
    newCard: costNewPath(recipeId),
    hub: costPath(recipeId),
  };
}
