import { createContext, useContext } from 'react';

// Back from a recipe's label returns to the recipe AS IT WAS LEFT: the allergen card's fold open, the focus on «Make a
// label», and the scroll where it was. Back from the recipe's editor (step 3d-6) is the same without the fold: the focus
// on «Edit» and the scroll where it was. The recipe screen is a different screen from the label (keyed on the kind), so
// it is drawn again from nothing; this is what carries the three things across.
//
// The section writes the place down when «Make a label» is pressed (it owns the scroll, and reads both scroll boxes),
// the card reads `pending()` while drawing its first time to open its fold, and takes the focus back with
// `delivered()` so the recipe screen does not also move the focus to its title. The section forgets the place at the
// next move that is not the return, so a recipe opened afresh later does not reopen its fold.
//
// «Food cost» (step A, 28 Nov 2026) is the same trip, and it stays INSIDE this section now: the recipe's cost screens are drawn here, so
// the place written down ('cost') lives in the section like the label's and is NOT carried (before step A it was: Food cost was another
// section and this one was unmounted while the person was away). The recipe screen puts the focus on the button and the scroll back once
// its page is drawn (the data arrives after the section does).
//
//
// «Order» on an ingredient row (item 32, 10 Nov 2026) is the same trip to ANOTHER section, so it is carried the same way, and the
// place also remembers WHICH ROW opened the menu and which rows were split in two (display only, kept by their row keys): the
// recipe comes back with the focus on that row, the scroll where it was and the splits still shown.

export interface RecipeReturn {
  // «Make a label» (or «Edit», `origin` 'edit') of this recipe is about to open: write down where the screen is.
  // `trip`: only for 'order' — the row key that opened the menu and the keys of the rows split in two.
  remember(recipeId: string, origin?: Origin, trip?: OrderTrip): void;
  // Is this recipe being returned to from its label? Read while drawing; it changes nothing.
  pending(recipeId: string): boolean;
  // Is this recipe being returned to from its editor? Read while drawing; it changes nothing.
  pendingEdit(recipeId: string): boolean;
  // Is this recipe being returned to from the new-recipe editor its «Duplicate» opened? Read while drawing; it changes nothing.
  pendingDuplicate(recipeId: string): boolean;
  // Is this recipe being returned to from its mixing steps editor (step 3d-8)? Read while drawing; it changes nothing.
  pendingSteps(recipeId: string): boolean;
  // Is this recipe being returned to from its guided mix (step 3d-8, slice B)? Read while drawing; it changes nothing.
  pendingMix(recipeId: string): boolean;
  // Is this recipe being returned to from its Food cost screens? Read while drawing; it changes nothing.
  pendingCost(recipeId: string): boolean;
  // Is this recipe being returned to from Orders (a row's «Order»)? The row that opened the menu and the rows split in two, or null.
  // Read while drawing; it changes nothing.
  pendingOrder(recipeId: string): OrderTrip | null;
  // A gap row of this recipe's allergen card was tapped (an ingredient's card in Suppliers, a sub-recipe, its editor): write down which, and
  // where the screen is. Kept in a STACK of its own, apart from `remember`'s single place, so a detour made on the way (the sub-recipe's own
  // editor or label) cannot overwrite it. `carry` only for a trip to another SECTION (the place would die with this one).
  rememberGap(recipeId: string, row: string, carry: boolean): void;
  // The key of the gap row (allergenGaps.ts) this recipe is being returned to, or null. Read while drawing; it changes nothing.
  pendingGap(recipeId: string): string | null;
  // Put the scroll area (and the split's right-hand side) back where `remember` found them. The recipe screen asks once its
  // page is drawn, because a scroll box cannot be scrolled past the content that is not there yet.
  restoreScroll(recipeId: string): void;
  // The card has put the focus back on the button: the recipe screen has nothing left to focus.
  markDelivered(): void;
  wasDelivered(): boolean;
}

// What the person pressed to leave the recipe.
export type Origin = 'label' | 'edit' | 'steps' | 'mix' | 'cost' | 'duplicate' | 'order';

// What a trip to Orders must bring back: the row (shared/row-actions-model `rowKeysOf`) whose menu was opened, and the rows split in two.
export interface OrderTrip {
  readonly row: string;
  readonly split: readonly string[];
}

const NOTHING: RecipeReturn = {
  remember() { /* no section around: nothing to come back to */ },
  pending: () => false,
  pendingEdit: () => false,
  pendingDuplicate: () => false,
  pendingSteps: () => false,
  pendingMix: () => false,
  pendingCost: () => false,
  pendingOrder: () => null,
  rememberGap() { /* ditto */ },
  pendingGap: () => null,
  restoreScroll() { /* ditto */ },
  markDelivered() { /* ditto */ },
  wasDelivered: () => false,
};

const RecipeReturnContext = createContext<RecipeReturn>(NOTHING);
export const RecipeReturnProvider = RecipeReturnContext.Provider;

export function useRecipeReturn(): RecipeReturn {
  return useContext(RecipeReturnContext);
}

// The place written down for a trip to ANOTHER section (Orders), until the recipes section appears again. Module state on purpose: the
// section that wrote it is gone by then.
let carried: Place | null = null;
export function carryPlace(place: Place): void { carried = place; }
export function carriedPlace(): Place | null { return carried; }
export function forgetCarriedPlace(): void { carried = null; }

// The gap rows tapped, outermost recipe first (a sub-recipe's own gap comes after its parent's). Carried the same way as the place, but ONLY
// for a trip to Suppliers: every other trip stays inside this section.
export interface GapPlace {
  readonly id: string;
  readonly row: string;
  readonly area: number | null;
  readonly detail: number | null;
}
let carriedGapStack: readonly GapPlace[] = [];
export function carryGaps(stack: readonly GapPlace[]): void { carriedGapStack = stack; }
export function carriedGaps(): readonly GapPlace[] { return carriedGapStack; }
export function forgetCarriedGaps(): void { carriedGapStack = []; }

// The place written down: the recipe, how far the shell's scroll area and the split's right-hand side were scrolled.
export interface Place {
  readonly id: string;
  readonly origin: Origin;
  readonly area: number | null;
  readonly detail: number | null;
  // Only on an 'order' place.
  readonly trip?: OrderTrip;
  delivered: boolean;
}
