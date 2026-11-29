import { useCallback } from 'react';
import { FOODCOST_PATH, usingPath } from './foodcostPath';
import type { Origin } from './foodcostPath';
import { useBackToRecipe, useLeave } from './foodcostNav';
import { NEW_OPENER, productOpener, useHandBack } from './handBack';
import { useAfterDelete, useProductRoutes, useUpLeave } from './productRoutes';

// How a product's screen (the read view and the form alike) steps back up.
//
// `leave` goes to the list — the narrowed one when that is where the product was opened from — and is what Save, Delete and a
// product deleted elsewhere use. `goBack` is the Back button: it returns to the recipe instead, when the recipe opened this screen.
// Both say first which button opened the screen, so the focus is handed back to it once the list is on screen again.
//
// Hosted by the Ricettario (productRoutes.ts) both are the same one step up: the screen's parent, whatever opened it.
export function useProductExit(id: string | null, origin: Origin): { leave: () => void; goBack: () => void; afterDelete: () => void } {
  const handBack = useHandBack();
  const routes = useProductRoutes();
  const onLeaving = useCallback(() => {
    handBack.expect(id === null ? NEW_OPENER : productOpener(id));
  }, [handBack, id]);
  const leave = useLeave(origin.using === null ? FOODCOST_PATH : usingPath(origin.using), onLeaving, origin.using !== null);
  const backToRecipe = useBackToRecipe(origin.recipe);
  const up = useUpLeave(routes, id, onLeaving);
  const afterDelete = useAfterDelete(routes, up);
  if (routes !== null) return { leave: up, goBack: up, afterDelete };
  return { leave, goBack: origin.recipe === null ? leave : backToRecipe, afterDelete: leave };
}
