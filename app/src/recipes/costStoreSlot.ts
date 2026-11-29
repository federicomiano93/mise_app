import { createContext, useContext } from 'react';
import type { CostStoreSlot } from '../foodcost/RecipeCostHost';

// ONE Food cost store for a whole visit to the Ricettario (29 Nov 2026, step B1, F2). The recipe page's figures and the Food cost sheet both
// read it, so the products, the prices and the recipes are listened to once, however many recipes are opened and closed, and the sheet
// opens on data that is already there.
//
// The Ricettario owns the SLOT, and does not know what is in it: the lazy module (foodcost/RecipeCostHost) makes the store the first time a
// recipe page shows the card and puts it in, with the way to stop it. The slot stops it when the Ricettario closes (a sign-out and a venue
// switch unmount the section too) and lets go of it, so the next visit starts from nothing and the listeners never outlive the section (P14).
export function createCostStoreSlot(): CostStoreSlot {
  let held: { value: unknown; stop: () => void } | null = null;
  return {
    voice: { current: null },
    obtain(make) {
      held ??= make();
      return held.value;
    },
    close() {
      const was = held;
      held = null;
      was?.stop();
    },
  };
}

const CostStoreSlotContext = createContext<CostStoreSlot | null>(null);
export const CostStoreSlotProvider = CostStoreSlotContext.Provider;

// null outside the Ricettario's own tree (a spec drawing a recipe page alone): the figures then draw nothing.
export function useCostStoreSlot(): CostStoreSlot | null {
  return useContext(CostStoreSlotContext);
}
