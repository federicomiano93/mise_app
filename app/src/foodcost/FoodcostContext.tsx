import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { useDataServices } from '../data/DataContext';
import { markBusy } from '../session/busy';
import { dropOrphanLabDrafts } from '../session/pendingLabWork';
import { useSession } from '../session/SessionContext';
import { browserFoodcostDeps, createFoodcostStore } from './foodcostStore';
import type { FoodcostDeps, FoodcostSnapshot, FoodcostStore } from './foodcostStore';

// One Food cost store for as long as the section is on screen: created from the open venue's
// source, started on mount and stopped on unmount — so the listeners exist only while somebody is
// in Food cost (P14).
//
// The venue cannot change under it: a venue switch reloads the whole app (session.ts). Nor can the
// role: it is read once, here, and decides only whether the labour rate is asked for.
const FoodcostContext = createContext<FoodcostStore | null>(null);

//
// `held` (the Ricettario, 29 Nov 2026): a store somebody else owns — it is started and stopped by its owner, never here — so the recipe's
// figures and its Food cost sheet read ONE set of listeners for the whole visit to the Ricettario (recipes/costStoreSlot.ts). `quiet`
// leaves out the orphan-lab-drafts guard (one holder is enough); a held store's unsent-write marker is its owner's (heldCostStore.ts).
export function FoodcostProvider({ children, deps, held, quiet = false }: { children: ReactNode; deps?: FoodcostDeps; held?: FoodcostStore; quiet?: boolean }) {
  const services = useDataServices();
  const { locationId, canManage } = useSession();
  // Food cost is drawn only for a ready session (SectionRoute), so a venue is always open here.
  if (!locationId) throw new Error('Food cost needs an open venue.');
  const [store] = useState(() => held ?? createFoodcostStore(
    services.foodcost(locationId), { canManage }, deps ?? browserFoodcostDeps(),
  ));

  useEffect(() => {
    if (held !== undefined) return undefined;
    store.start();
    return () => store.stop();
  }, [store, held]);

  return (
    <FoodcostContext.Provider value={store}>
      {quiet || held !== undefined ? null : <BusyWhileUnsent />}
      {quiet ? null : <DropOrphanLabDrafts locationId={locationId} />}
      {children}
    </FoodcostContext.Provider>
  );
}

// The store the Ricettario's slot holds, made the way `FoodcostProvider` makes its own.
export function useMakeHeldStore(): () => FoodcostStore {
  const services = useDataServices();
  const { locationId, canManage } = useSession();
  if (!locationId) throw new Error('Food cost needs an open venue.');
  return () => createFoodcostStore(services.foodcost(locationId), { canManage }, browserFoodcostDeps());
}

// ⚠️ A SAVE NOT YET ANSWERED IS AN UNSAVED EDIT (architecture rule 2): Firestore is loaded lazily,
// and a self-started reload in that moment would throw the product away before it reached the
// browser's own database. The marker is held until the write is ANSWERED by the server — offline that
// is until the section is left — which is broader than «handed over to the browser's database», but
// safe: the app only waits longer to reload by itself.
// ⚠️ A QUIET HOLD: it keeps a self-started reload away, but a CLOSED window loses nothing (Firestore's offline cache keeps the write), so the
// browser's «leave this page?» question ignores it (session/busy.ts).
function BusyWhileUnsent() {
  const { unsent } = useFoodcost();
  useEffect(() => (unsent ? markBusy({ quiet: true }) : undefined), [unsent]);
  return null;
}

// ⚠️ A LAB DRAFT OF A PRODUCT THAT NO LONGER EXISTS (deleted on another device) is removed once the SERVER has answered about the products:
// before that, a missing product may only be a partial local copy. Otherwise the sign-out would ask about it for ever, with nobody able to
// cancel it (the banner lives on the product's card, which is gone).
function DropOrphanLabDrafts({ locationId }: { locationId: string }) {
  const { products, productsFromServer } = useFoodcost();
  useEffect(() => {
    if (productsFromServer) dropOrphanLabDrafts(locationId, new Set(products.map(product => product.id)));
  }, [locationId, products, productsFromServer]);
  return null;
}

export function useFoodcostStore(): FoodcostStore {
  const store = useContext(FoodcostContext);
  if (!store) throw new Error('useFoodcostStore must be used inside a <FoodcostProvider>.');
  return store;
}

// The current data. The store hands back the SAME object until something changes.
export function useFoodcost(): FoodcostSnapshot {
  const store = useFoodcostStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
