import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { OWNER_KITCHEN } from '@mise/shared/sections';
import type { FirestoreKit } from '../session/firebaseBackend';
import { createFirestoreBookingsSource } from '../bookings/bookingsSource';
import type { BookingsSource } from '../bookings/bookingsSource';
import { createFirestoreCalculatorSource } from '../calculator/calculatorSource';
import type { CalculatorSource } from '../calculator/calculatorSource';
import { browserRandomBytes, createFirestoreClientOrdersSource } from '../calculator/clientOrdersSource';
import type { ClientOrdersSource } from '../calculator/clientOrdersSource';
import { createFirestoreCakesSource } from '../cakes/cakesSource';
import type { CakesSource } from '../cakes/cakesSource';
import { createFirestoreFoodcostSource } from '../foodcost/foodcostSource';
import type { FoodcostSource } from '../foodcost/foodcostSource';
import { createFirestoreExpensesSource } from '../foodcost/expensesSource';
import type { ExpensesSource } from '../foodcost/expensesSource';
import { createFirestoreSettingsSource } from '../settings/settingsSource';
import type { SettingsSource } from '../settings/settingsSource';
import { createFirestoreOrdersDueSource } from '../home/ordersDueSource';
import type { OrdersDueSource } from '../home/ordersDueSource';
import { createFirestoreKioskOrdersSource } from '../kiosk/kioskOrdersSource';
import type { KioskOrdersSource } from '../kiosk/kioskOrdersSource';
import { createFirestoreKioskTodosSource } from '../kiosk/kioskTodosSource';
import type { KioskTodosSource } from '../kiosk/kioskTodosSource';
import { createFirestoreFeedbackSource } from '../feedback/feedbackSource';
import type { FeedbackSource } from '../feedback/feedbackSource';
import { createFirestoreTodosSource } from '../home/todosSource';
import type { TodosSource } from '../home/todosSource';
import { createFirestorePastriesSource } from '../pastries/pastriesSource';
import type { PastriesSource } from '../pastries/pastriesSource';
import { createPhotoSource } from '../recipes/photoSource';
import type { PhotoSource } from '../recipes/photoSource';
import { createPackPhotoSource } from '../suppliers/packPhotoSource';
import type { PackPhotoSource } from '../suppliers/packPhotoSource';
import { createFirestoreOrdersSource } from '../orders/ordersSource';
import type { OrdersSource } from '../orders/ordersSource';
import { createFirestoreRecipesSource } from '../recipes/recipesSource';
import type { RecipesSource } from '../recipes/recipesSource';
import { createFirestoreStocktakeSource } from '../stocktake/stocktakeSource';
import type { StocktakeSource } from '../stocktake/stocktakeSource';
import { createFirestoreSuppliersSource } from '../suppliers/suppliersSource';
import type { SuppliersSource } from '../suppliers/suppliersSource';
import type { InvoiceImportSource } from '../suppliers/invoiceImport/importSource';
import { createLazyImportSource } from '../suppliers/invoiceImport/lazyImportSource';
import type { MergeSource } from '../suppliers/merge/mergeSource';
import { createLazyMergeSource } from '../suppliers/merge/lazyMergeSource';
import { createFirestorePriceChangesSource } from '../suppliers/priceChanges/priceChangesSource';
import type { PriceChangesSource } from '../suppliers/priceChanges/priceChangesSource';

// Where every section gets its data from: one factory per section, built once in main.tsx on the
// session's backend. A screen's spec passes fakes instead (testing/renderApp.tsx), so no screen
// ever needs a database to be tested — the same idea as the session's injected backend.
//
// ⚠️ EVERY FACTORY TAKES FIRESTORE FROM THE BACKEND (`firestore()`), never from getFirestore():
// its settings are fixed by its first use (src/firestore-access.spec.ts).
export interface DataServices {
  pastries(locationId: string): PastriesSource;
  stocktake(locationId: string): StocktakeSource;
  foodcost(locationId: string): FoodcostSource;
  // The costs register page of Food cost (Spese, 13 Dec 2026): the invoices of a month and the category of each supplier.
  expenses(locationId: string): ExpensesSource;
  // Cakes (20 Nov 2026): the cakes and the reference grams, read live. A cake is SAVED through foodcost() (one batch with its card).
  cakes(locationId: string): CakesSource;
  calculator(locationId: string): CalculatorSource;
  // The clients' own orders, the deadline, the menus and the ordering links (hosted by the Calculator).
  clientOrders(locationId: string): ClientOrdersSource;
  // The Recipe catalogue («Ricettario»).
  recipes(locationId: string): RecipesSource;
  // Reading a recipe from photographs and the venue's switch for it (step 3d-9): Cloud Functions, no Firestore.
  photo(locationId: string): PhotoSource;
  // Reading a packet's ingredient list and nutrition table from photographs, and the venue's switch for it (step 3e-8): Cloud Functions, no Firestore.
  packPhoto(locationId: string): PackPhotoSource;
  // «Ingredients & suppliers» (step 3e): the suppliers, the ingredients with their prices, config/orders, and the venue's
  // allergen and nutrition switches (a Cloud Function).
  suppliers(locationId: string): SuppliersSource;
  // «Import from invoices» (step 3e-6): network-only reads and writes (parity I8), made when the import screen opens.
  invoiceImport(locationId: string): InvoiceImportSource;
  // «Price changes» (step 3e-7): read-only, the server first and the cache only as a flagged fallback (parity I103).
  priceChanges(locationId: string): PriceChangesSource;
  // «Merge another pack…» (step 3e-7): network-only reads and writes (parity I127), made when the chooser opens.
  merge(locationId: string): MergeSource;
  // «Orders» (step 3f): the suppliers, the ingredients, config/orders and the shared order in progress (drafts/current).
  orders(locationId: string): OrdersSource;
  // The venue's «Da fare» list on the Home (step 3g-1).
  todos(locationId: string): TodosSource;
  // The Home's «Ordini da fare» card (16 Nov 2026): suppliers, today's order records and the draft's closes, read-only.
  ordersDue(locationId: string): OrdersDueSource;
  // The kiosk rest screen's Orders lines (staff slice 6): one-time reads of config/orders, suppliers, this week's records, the draft.
  kioskOrders(locationId: string): KioskOrdersSource;
  // The kiosk rest screen's «To do today» half: one read of the venue's to-dos not ticked yet.
  kioskTodos(locationId: string): KioskTodosSource;
  // Settings (step 3g-2): this person's holiday (read once), the venue's app language and the sections shown to employees.
  settings(locationId: string): SettingsSource;
  // Customer bookings at the counter (18 Nov 2026): the bookings, and the recipe names the editor suggests.
  bookings(locationId: string): BookingsSource;
  // «Nota per Claude» (the top bar's note button): one create-only write, never read back.
  feedback(locationId: string): FeedbackSource;
}

// What the data layers need from the backend besides Firestore: the account behind a client's ordering link is
// created on a second Firebase app (session/firebaseBackend.ts `createLinkAccount`), and the Cloud Functions are called
// through `callFunction` (the emulator's on a local address, never the real, paid ones).
export interface AuthServices {
  createLinkAccount(email: string, password: string): Promise<string>;
  callFunction(name: string, data: unknown, timeoutMs: number): Promise<unknown>;
}

// `currentRole` is asked when a check is made, not when the services are built (the role changes with the venue): the kitchen
// owner's merge asks a Cloud Function where everybody else reads `products`.
export function createDataServices(
  firestore: () => Promise<FirestoreKit>,
  auth: AuthServices,
  currentRole: () => unknown,
): DataServices {
  return {
    pastries: locationId => createFirestorePastriesSource(firestore, locationId),
    stocktake: locationId => createFirestoreStocktakeSource(firestore, locationId),
    foodcost: locationId => createFirestoreFoodcostSource(firestore, locationId),
    expenses: locationId => createFirestoreExpensesSource(firestore, locationId),
    cakes: locationId => createFirestoreCakesSource(firestore, locationId),
    calculator: locationId => createFirestoreCalculatorSource(firestore, locationId),
    clientOrders: locationId => createFirestoreClientOrdersSource(firestore, locationId, {
      createLinkAccount: (email, password) => auth.createLinkAccount(email, password),
      nowIso: () => new Date().toISOString(),
      randomBytes: browserRandomBytes,
    }),
    recipes: locationId => createFirestoreRecipesSource(firestore, locationId),
    photo: locationId => createPhotoSource((name, data, timeoutMs) => auth.callFunction(name, data, timeoutMs), locationId),
    packPhoto: locationId => createPackPhotoSource((name, data, timeoutMs) => auth.callFunction(name, data, timeoutMs), locationId),
    suppliers: locationId => createFirestoreSuppliersSource(firestore,
      (name, data, timeoutMs) => auth.callFunction(name, data, timeoutMs), locationId),
    invoiceImport: locationId => createLazyImportSource(firestore, locationId),
    priceChanges: locationId => createFirestorePriceChangesSource(firestore, locationId),
    merge: locationId => createLazyMergeSource(firestore, locationId, {
      isKitchen: () => currentRole() === OWNER_KITCHEN,
      callFunction: (name, data, timeoutMs) => auth.callFunction(name, data, timeoutMs),
    }),
    orders: locationId => createFirestoreOrdersSource(firestore, locationId),
    todos: locationId => createFirestoreTodosSource(firestore, locationId),
    ordersDue: locationId => createFirestoreOrdersDueSource(firestore, locationId),
    kioskOrders: locationId => createFirestoreKioskOrdersSource(firestore, locationId),
    kioskTodos: locationId => createFirestoreKioskTodosSource(firestore, locationId),
    settings: locationId => createFirestoreSettingsSource(firestore,
      (name, data, timeoutMs) => auth.callFunction(name, data, timeoutMs), locationId),
    bookings: locationId => createFirestoreBookingsSource(firestore, locationId),
    feedback: locationId => createFirestoreFeedbackSource(firestore, locationId),
  };
}

// ⚠️ THE DEFAULT IS null, NOT AN EMPTY SOURCE: a screen drawn outside the provider would
// otherwise show an empty venue and look fine; the error names the missing provider instead.
const DataContext = createContext<DataServices | null>(null);

export function DataProvider({ services, children }: { services: DataServices; children: ReactNode }) {
  return <DataContext.Provider value={services}>{children}</DataContext.Provider>;
}

// The same, or null outside the provider: for the kiosk, mounted beside the session gate, whose specs draw it without data.
export function useOptionalDataServices(): DataServices | null {
  return useContext(DataContext);
}

export function useDataServices(): DataServices {
  const services = useContext(DataContext);
  if (!services) throw new Error('useDataServices must be used inside a <DataProvider>.');
  return services;
}
