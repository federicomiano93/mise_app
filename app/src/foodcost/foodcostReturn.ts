import { createContext, useContext } from 'react';

// Back from the Ricettario to the Food cost CARD that sent the person there (step B2, 29 Nov 2026): «Edit in Recipes» and «Open the recipe» on a
// card. The card's address is the entry behind, so the browser's Back lands on it (shared/recipe-link FROM_FOODCOST_CARD); this carries what an
// address cannot — where the card and the list were scrolled to, and which of the two buttons is owed the focus.
//
// Food cost is a different SECTION from the Ricettario: it is unmounted while the person is there, so the place is written down in module state
// (the way recipes/recipeReturn.ts carries a trip to Orders) and read once, when the card is drawn again. It is only ever used when the address
// the section opens on is the very card it was written for — anything else forgets it.

// Which button of the card was pressed.
export type CardOpener = 'edit' | 'recipe' | 'lab';

export interface CardPlace {
  readonly id: string;
  readonly opener: CardOpener;
  // How far the shell's scroll area, the split's right-hand side and (on a phone, behind the card) the list were scrolled.
  readonly area: number | null;
  readonly detail: number | null;
  readonly list: number | null;
}

let carried: CardPlace | null = null;
export function carryCard(place: CardPlace): void { carried = place; }
export function carriedCard(): CardPlace | null { return carried; }
export function forgetCarriedCard(): void { carried = null; }

// What the section tells the card, through a context so the card needs no prop for it: the screen is a child of the section, but also drawn in
// the specs on its own, where nobody is returning.
export interface FoodcostReturn {
  // A button of the card is about to leave for the Ricettario: write the place down.
  remember(id: string, opener: CardOpener): void;
  // The card's buttons, so the one that was pressed can take the focus again (null when it goes).
  register(opener: CardOpener, node: HTMLElement | null): void;
  // Is the card `id` the one the person is coming back to?
  returningTo(id: string | null): boolean;
  // The card is drawn: put the scroll back and hand the focus to the button that was pressed — once. When that button is not there any more
  // (the recipe was deleted in the Ricettario: the card is now an orphan, or waits to be one) the focus goes to `fallback`, the card's title,
  // never to the page.
  arrived(id: string, fallback?: () => HTMLElement | null): void;
}

const NOTHING: FoodcostReturn = {
  remember() { /* no section around: nothing to come back to */ },
  register() { /* ditto */ },
  returningTo: () => false,
  arrived() { /* ditto */ },
};

const FoodcostReturnContext = createContext<FoodcostReturn>(NOTHING);
export const FoodcostReturnProvider = FoodcostReturnContext.Provider;

export function useFoodcostReturn(): FoodcostReturn {
  return useContext(FoodcostReturnContext);
}
