import { useEffect, useState } from 'react';
import { useMakeHeldStore } from './FoodcostContext';
import type { FoodcostStore } from './foodcostStore';

// The Ricettario's slot for the ONE store of a visit (recipes/costStoreSlot.ts): it holds what the lazy module makes, without knowing what
// it is.
export interface CostStoreSlot {
  // The value held, or — the first time — the one `make` makes, held with the way to stop it.
  obtain(make: () => { value: unknown; stop: () => void }): unknown;
  // The Ricettario closes: stop what is held and let go of it.
  close(): void;
}

// ⚠️ THE STORE OF THE VISIT (step B1, F2): made here the first time a recipe page needs it, kept by the Ricettario's slot, started by whoever
// shows it (start() is idempotent) and stopped ONLY by the slot when the Ricettario closes. Every consumer asks the slot in its render, so two
// parts drawn in the same commit never make two stores (two sets of listeners); the effect asks again, because StrictMode's clean-up of the
// section lets the slot go of a store its children are still holding.
export function useHeldCostStore(slot: CostStoreSlot): FoodcostStore {
  const make = useMakeHeldStore();
  const [store] = useState(() => slot.obtain(() => { const made = make(); return { value: made, stop: () => { made.stop(); } }; }) as FoodcostStore);
  useEffect(() => {
    slot.obtain(() => ({ value: store, stop: () => { store.stop(); } }));
    store.start();
  }, [slot, store]);
  return store;
}

