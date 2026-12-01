# Parity list — Orders («Ordini»): the shared order, placing and sending, Incoming, History, order lists

What Mise 2's `/orders` section must do because the current app does it (step 3f of the plan). Built from
`orders.html` and everything it runs (`js/pages/orders.js`: `i18n-dom`, `auth-gate`, `sw-update`, `kiosk`, `boot` — the
splash only — `orders/orders-main`, `help-button`, `hold-to-zoom`): every file in `js/orders/` that `orders-main.js`
imports — `draft.js`, `order-day.js`, `day.js`, `archive.js`, `line-supplier.js`, `no-supplier.js`, `orders-config.js`,
`reminders.js`, `kiosk-lines.js`, `sent-check.js`, `sent-check-dialog.js`, `supplier-order.js`, `memo.js`,
`ingredients.js`, `suppliers.js`, `supplier-detail.js`, `ingredient-list.js`, `ingredient-search.js`, `suggestions.js`,
`order-text.js`, `send-routes.js`, `send-chooser.js`, `preview.js`, `supplier-picker.js`, `place-confirm.js`,
`order-image.js`, `untold-changes.js`, `untold-view.js`, `reminder-view.js`, `notifications.js`, `alert-dismissal.js`,
`holidays.js`, `holidays-it.js`, `deliveries.js`, `deliveries-view.js`, `history-window.js`, `history.js`,
`history-edit.js`, `firebase-orders.js` (the parts this page calls), `order-request-model.js`, `order-requests.js`,
`management.js`; `firestore.rules` (`drafts`, `orders-history`, `order-requests`, `config/orders`, `members`, `away`,
`fcm-tokens`); `functions/index.js` + `functions/push-model.js` (the order-list notification); the data model of the
`firestore-rules` skill (orders part); and the tests listed in «Tests read».

**Out of scope** (other steps): the Suppliers page, the ingredient card, invoice import, price changes, ingredient merge
and the pack photo (step 3e, `docs/parity/suppliers.md`); `order.html` (step 3h); the Calculator's client orders
(`notifyClientOrder`, `client-orders`); the kiosk itself (step 3g — this page only FEEDS it, item M14).

**How to read it.** Items are numbered by area: **L** = the page, the supplier list and the shared draft; **D** = the
order day; **X** = placing and sending; **H** = the order record and History; **V** = deliveries (Incoming); **R** =
reminders, the alerts bell and order lists; **M** = management, settings and the rest of the page. Each item is one
requirement with `file:line` references. `main` = `js/orders/orders-main.js`; a bare file name (`draft.js`) is in
`js/orders/`; `rules` = `firestore.rules`. Line numbers are those of commit **`e04bf993`** — every one was checked to
exist, and the ones that name an identifier were checked to sit at or near it; read the code before trusting a
number. Items marked **spec** are pinned by a current test (named after it, in `tests/`); a port runs that test
against both files, or re-states it as a behaviour spec where the original reads source text. ⚠️ marks a trap that
was paid for in a bug. «Already in Mise 2» names what exists and must be reused, not rebuilt.

Nothing in the L/D/X/H/V/R/M lists is decided for Mise 2 unless it says so. What needs deciding is in «Decisions»
(T = technical, taken with the recommended option and listed for Federico; F = his — seven of them already decided,
written as the DIFFERENCE they make), what was found while reading is in «Findings», and the split into steps is in
«Proposed slices».

⚠️ **Two parts of this section can do real harm.** (1) **The shared order is one live document for the whole venue**
(`drafts/current`): every phone types into it at once, and a careless write erases what a colleague typed a second
ago (L30–L41). (2) **Placing an order writes a record and clears the draft**: a record built from the wrong numbers,
or a clear that runs when the record failed, loses an order that was really sent to a supplier (X1–X14, H1–H12).

## Already in Mise 2 (reuse, do not rebuild)

- **The section and its gate**: `/orders` in `app/src/shell/sections.ts:46` (rail top, in the phone tab bar), gate
  section `orders` + card `orders` in `app/src/session/visibility.ts:22`; no Orders screen yet. ⚠️ Not to be confused
  with the Calculator's `orders` sub-path (`app/src/shell/sections.ts:187-188`, client orders, step 3h).
- **Readers of the same collections** (`app/src/suppliers/`): `suppliersSource.ts` watches `suppliers`, `ingredients`,
  `ingredient-prices` (the `readable` flag) and `config/orders`; `suppliersStore.ts` exposes `suppliers`,
  `ingredients` (prices laid on with `withPrices` for whoever may read them), `pricesReadable`, `storedCategories`,
  `favourites`, `configLoaded`, `weekStartsOn` (`app/src/suppliers/suppliersStore.ts:46-85`). Orders needs the same
  three streams plus `drafts/current`, `orders-history` (bounded), `order-requests` (bounded); reuse the source, do not
  open a second listener on the same documents in the same screen tree.
- **Shared ports** (`shared/src`): `order-unit` (full: `cleanUnit`, `hasUnitChoice`, `unitChoices`, `entryUnit`,
  `isDefaultUnit`, `lineUnit`, `recordUnit`, `qtyWithUnit`, `inPackages`, `addableInPackages`, `storedUnitFor`),
  `order-cost` (full: `lineUnitCost`, `orderCost`, …), `favourite-suppliers` (full), `work-week` (full: `weekStartOf`,
  `isValidWeekStart`, `weekStart`, `inCurrentWeek`, `beforeCurrentWeek`), `supplier-label` (full), `records`,
  `away-model` (full, incl. `whoWillBeTold`, `nobodyWillBeTold`, `awayNames`), `push-model` (full:
  `orderRequestNotification`, `targetPage('orderRequest') = './orders.html'`, `PUSH_KINDS`), `category-batches`;
  `order-request-model` (full since 3f-7, «Step 3f-7 as built»); **partial**: `ingredient-search` (only `normalizeText`,
  `filterSuppliers`); `catalogue-model`'s `linkOptions({ inactiveLast })` (`shared/src/catalogue-model.ts:238`, the
  `inactive` list at 271) for decision F6.
- **App pieces**: `ui/` (`Button`, `Dialog`, `useConfirm`, `useAlert`, `FormBar`, `StatusMessage`, `SettingSwitch`,
  `SendSheet`, `FoldedGroup`, `split`, `clipboard`, `wakeLock`), the list + detail split from 1000 px with its hand-back
  of the focus (`app/src/suppliers/handBack.ts`), `session/busy.ts`, `shell/scrollArea.tsx`, `session/useMoney.ts`.

## The order list: The page, who sees it, the gate

L1. **Gate = section `orders` + card `orders`.** `<body data-section="orders" data-card="orders">`
(`orders.html:79`); the auth gate sends the person Home when the section is off or the card hidden from staff (same
mechanism as the Suppliers page, `docs/parity/suppliers.md` S2). Already in Mise 2: `app/src/session/visibility.ts:22`.
L2. **No role gate on the way in.** Every member with the section types, places, sends and confirms deliveries; the
role narrows only: Settings controls (M2–M6), deleting an order list (R21), the untold banner's tap (R9), the roads
(X16). `canManageHere()` = `currentSession().canManage === true` = owner OR manager (`firebase-orders.js:476`).
L3. **The header** (`orders.html:120-146`): reorder `#orders-reorder-btn` (always drawn, disabled until the first
draw, V14), bell `#orders-alerts-btn` with its panel `#orders-alerts-panel` (`orders.html:131`, `160`; R11),
order lists `#orders-lists-btn` (hidden when `orderLists` is off, `orders.html:139`; R16), send
`#orders-wa-btn` (`orders.html:146`) — ONE arrow, Federico's choice of 14 Aug 2026 (**spec** `one-send-arrow`: no
paper plane, no WhatsApp brand mark or colour anywhere).
L4. **Tabs Order / Incoming** (`orders.html:219-231`, panels `#tab-order` 248 and `#tab-deliveries` 302), the
Incoming badge at `orders.html:230`; `setupTabs` (`main:2673`). Banner hosts above the list, in this order:
`#orders-owed` (V12), `#orders-untold` (R9), `#orders-pending` (R5), `#orders-today` (R1) (`orders.html:263-272`).
L5. **Page status line** `#orders-status` (`orders.html:189`), `setStatus` / `clearStatusIf` (`main:2726`, `2761`);
the draft-save error has its own key `DRAFT_SAVE_ERROR_KEY` (`main:2707`) so a later success clears only that message.
⚠️ `liveDataLost` (`main:2751`) is handed a function that asks `t()` at the moment the stream drops, never a string
captured at load (**spec** `live-data-lost`).
L6. **Offline bar** (`orders.html:346`, `setupOfflineIndicator` `main:2771`). Typing works offline (Firestore's cache);
placing does not (X3).
L7. **The page draws in parts**: one draw per animation frame (`scheduleRender` `main:486`), each part drawn on its own
inside a try/catch so one failing part does not stop the others (`drawPart` `main:502`), and `setRenderPaused`
(`main:492`) while an overlay owns the screen (**spec** `orders-render-scheduler`). In React this is the ordinary
render; the requirement that survives is «one broken banner never blanks the order list» (an error boundary per part,
T6).
L8. **First draw waits for the data**: suppliers, ingredients and the draft must have arrived before the empty state
(«no suppliers yet») may be shown (`renderEmptyState` `main:937`); the reorder button is enabled only after the first
draw (`orders.html:120`).
L9. **Back from the Catalogue**: `#from=` in the address puts a back link to the screen the person came from
(`setupCatalogueBack` `main:224`).

## The order list: Suppliers, search, views

L10. **The suppliers shown are the ACTIVE ones** (`active !== false`, `main:305-310`), sorted by the venue's own order
(`config/orders.supplierOrder`, `sortSuppliersByOrder` `supplier-order.js:27`; M8), plus the pseudo-supplier
«No supplier» LAST and only when something is filed under it (`orderSuppliers` `no-supplier.js:98`). **spec**
`supplier-order`, `ingredient-search`.
L11. **«No supplier»** (`NO_SUPPLIER_ID = 'no-supplier'`, no order days, `no-supplier.js:36`): an ingredient whose
supplier was deleted, or that was saved without one, is filed there (`resolveSuppliers` `no-supplier.js:82`) — never
lost. ⚠️ Nothing is reclassified until the suppliers have really arrived (otherwise every ingredient would flash under
«No supplier» on a cold start). Resolving never mutates the stored ingredient. **spec** `ingredient-search`.
L12. **The lens** (`resolveLens` `main:291`): the ingredients as Orders files them — resolved suppliers, then the
per-line overrides (`withLineSuppliers` `line-supplier.js:55`; L38). Memoised on the inputs AND the override signature
(`memoLast` `memo.js:12`, `overrideSignature` `line-supplier.js:72`), because typing mutates the entries in place
(`main:289-294`). **spec** `orders-memo`, `line-supplier`.
L13. **Inactive ingredients are not on the order screens at all** (`main:335`, `355`, `789`), but ARE included when a
supplier's order is placed or cleared (`ingredientsOf(…, { activeOnly: false })` `main:2070`, `2217`; `archive.js:54`)
so a quantity left on a product switched off since cannot survive a placed order. **spec** `orders-archive`
(«ingredientsOf hides deactivated products by default, but can list them all»). Changed by decision F6.
L14. **The supplier list** (`mountSupplierList` `suppliers.js:127`): a search box and an All / Ordering filter (a radio
group, not tabs: it filters one list, `suppliers.js:139-149`), Favourites first when the venue starred some
(`favouriteGroups`, `suppliers.js:25`), each row with its name, how many lines are filled, the next order day and a
«for later» tag when the stamp is in the future (`buildSupplierRow` `suppliers.js:237`, `paintForDay` `59`,
`supplierStats` `69`). The box and the filter are built once and only the rows repaint (`suppliers.js:17`), so typing
in the search never loses the keyboard. **spec** `orders-favourites-and-shortcut`, `orders-list-readability`.
L15. **Search** matches name, weight, brand, supplier and category, ignoring accents and capitals
(`normalizeText` `ingredient-search.js:23`, `matchesQuery` `41`, `filterSuppliers` `61`); an empty search matches
everything. **spec** `ingredient-search`.
L16. **A supplier row ALWAYS opens its screen, never toggles** (`openSupplier` `main:581`); Back (`closeSupplier`
`main:590`, `leaveSupplier` `611`) returns to the list with the focus on the row that opened it.
L17. **The flat view («by ingredient»)**: one A→Z list of every ingredient of every supplier, each row naming its
supplier (`renderFlatList` `main:915`, `flatRows` `ingredient-search.js:83`), with a letter index (`letterOf` `33`).
The view switch is a swap button in the toolbar (`setupViewSwitch` `main:1033`, `setView` `969`); the old segmented
switch at `orders.html:241-244` stays hidden. ⚠️ The view is NOT remembered between visits (`main:1029`).
L18. **«Only what I am ordering»** freezes the set of filled lines when switched on, so a line taken to 0 does not
vanish under the finger (`setOrderFilter` `main:1050`); re-entering refreshes the frozen set. **spec**
`orders-ingredient-sticky-search`.
L19. **The summary** (`openSummary` `main:815`, `renderSummary` `868`, `orderSummary` `ingredient-search.js:127`):
every filled line grouped by supplier; opened over a supplier screen with the screen below made `inert`
(`openSummaryOverSupplier` `main:830`). **spec** `orders-order-summary`.
L20. **Tablet**: list + detail side by side, the summary button per supplier row (`suppliers.js:280`), the order's money
only on a tablet AND only for whoever may read prices (`paintMoney` `main:567`, `order-cost` port). **spec**
`orders-tablet-layout`, `orders-tablet-display-pairs`, `tablet-width`, `order-cost`, `line-unit-cost`.
L21. **Sticky search head** with its height published as a CSS variable, observers ended by `destroy()`
(`ingredient-list.js:133-147`). **spec** `orders-sticky-focus-and-observers`.

## The order list: A supplier's screen and its rows

L22. **The supplier screen** (`buildSupplierDetail` `supplier-detail.js:43`): header with Back, the name and «+ add an
ingredient» (only when `mayEditRecords`, hidden — not disabled — otherwise, `supplier-detail.js:55-65`); a polite live
region announcing the day choice (`supplier-detail.js:70`); the day line (D6); the rows; «Order placed…» disabled
while nothing is filled and «Clear quantities…» (X1, X13). `renderOpenSupplier` `main:720`. **spec**
`supplier-detail-builds`.
L23. **«What they sell»**: a read-only list of the supplier's own items (without per-order overrides), opened from the
supplier screen (`openSupplierItems` `main:764`, `renderSupplierItems` `778`). **spec** `orders-supplier-items`.
L24. **Rows: one A→Z list, no category headings** (`buildIngredientList` `ingredients.js:81`), sorted by the label a
person reads (`compareByLabel` `archive.js:147`, numeric-aware). **spec** `orders-sort-by-label`.
L25. **A row** (`buildRow` `ingredients.js:132`): the name (a button that opens the ingredient card for whoever may
edit records, a plain span otherwise, same look — `ingredients.js:284-293`), the quantity box with − / + steppers
(`ingredients.js:342`), the clear × (`ingredients.js:317`), the unit select only when the card offers a choice
(`ingredients.js:265`, `paintUnitSelect` `71`), the Stock box (hidden venue-wide by M3, class `stock-field`). **spec**
`orders-ingredient-rows`, `orders-unit-choice-data`, `order-unit`.
L26. **Quantities are whole, never negative, never NaN, never Infinity** (`wholeNumber` `archive.js:29`) — Firestore
refuses a non-finite number. **spec** `orders-archive`.
L27. **The suggestion hint** «Suggested: N» once an ingredient has at least 4 past orders, averaged over the last 8
(`MIN_ORDERS`, `WINDOW_ORDERS` `suggestions.js:28-29`, `computeSuggestion` `83`), unit-aware: no hint in a non-default
unit (`ingredients.js:191-206`). The history index is memoised (`main:2428-2434`). **spec** `suggestions`,
`suggestions-index`.
L28. **Typing a Stock reading fills the suggested quantity** when the box is empty and the suggestion is active
(`ingredients.js:224-232`), and a stock-only change is saved WITHOUT restamping the day (`stockOnly`,
`ingredients.js:228-230`, `main:176`): counting shelves says nothing about which order the rows are for.
L29. **«Much more than usual»**: a quantity more than 4× the usual and 10 above it is flagged on the row and on the
place-confirm screen (`UNUSUAL_FACTOR`, `UNUSUAL_MARGIN` `suggestions.js:118-121`), recomputed on every keystroke so
correcting the digit removes it (`place-confirm.js:125-131`). The hint and the warning never show together
(`ingredients.js:189`).
L30. **Add / edit / delete an ingredient from Orders** opens the shared ingredient card (step 3e) over the page
(`openAddIngredient` `main:626`, `openEditIngredient` `687`, gated by `mayAddIngredient` `622`); deleting it also
cleans its draft row (`deleteIngredientAndDraftRow` `main:664`, `clearIngredientFromDraft` `draft.js:274`); a unit
change on the card freezes the old unit on a typed line (`freezeUnitInDraft` `draft.js:297`). Focus comes back to the
row (`restoreFocusAfterCard` `main:675`). **spec** `orders-add-ingredient`, `orders-edit-ingredient`,
`draft-freeze-unit`.

## The order list: The shared draft (`drafts/current`)

L31. **One live document per venue**: `drafts/current` = `{ entries: { <ingredientId>: { qty, stock, unit?,
supplierId? } }, days: { <supplierId>: 'YYYY-MM-DD' }, updatedAt }` (`DRAFT_ID` `draft.js:28`; rules `rules:1143-1166`:
keys `bakery, entries, days, updatedAt, weekId`, `entries` ≤ 2000, `days` ≤ 200, delete never). `weekId` is retired
and still allowed for old phones.
L32. ⚠️ **Only the keys this phone changed are sent**, through a merge write with field paths
(`changedEntries` `archive.js:227`, `changedDays` `268`, `quantityPathsFor` `191`, `saveDraftNow` `draft.js:116`).
Just looking at a supplier stores nothing; a row taken DOWN to zero is a real change; an empty field is not a change
from zero; a colleague's rows are never rewritten. **spec** `orders-archive`, `draft-override`.
L33. **Autosave debounced at 800 ms** (`SAVE_DELAY_MS` `draft.js:29`, `scheduleDraftSave` `97`), flushed before any
archive or clear (`flushDraftSave` `draft.js:162`).
L34. ⚠️ **`known` is the baseline the autosave compares with, and it is a DETACHED copy** (`draft.js:41`, `detach`
`66`): typing mutates the live objects in place, so a shared reference would make every change look already saved.
L35. ⚠️ **`pending` holds what this phone typed and has not seen confirmed** (`draft.js:55`), re-applied on top of every
snapshot (`watchDraft` `draft.js:170`, `main:2878-2903`), so a colleague's snapshot arriving mid-typing cannot erase a
digit just typed.
L36. ⚠️ **A merge write cannot delete a nested key**: `unit: ''` and `supplierId: ''` are sent on purpose to clear them,
and read back as «none» (`cleanSupplierId` `line-supplier.js:23`). **spec** `line-supplier`, `draft-override`.
L37. **A failed save is said** (the page status, L5) and retried by the next change; the typed values stay on screen
(they are in `pending`). Reporter: `setDraftSaveReporter` (`draft.js:83`).
L38. **Per-line «order from another supplier»** (`entries.<id>.supplierId`, set from Incoming, V17): the line moves to
the other supplier while it has a quantity, else back to its usual supplier (`lineSupplierId` `line-supplier.js:43`);
an override to a supplier that is gone, switched off, or the pseudo one falls back — the line never vanishes; placing
or «start again» for the other supplier clears the line AND its override (`main:2222`). **spec** `line-supplier`,
`draft-override`.
L39. **The lens is redrawn when the override signature changes** (`main:2882-2888`), never when only a number is typed.
L40. **Deleted ingredients leave the draft** (`dropDeletedIngredientFromDraft` `draft.js:268`).
L41. **`syncInputsFromState`** (`main:407`) repaints the boxes from the state after a remote snapshot WITHOUT touching
the box that has the focus.

## Order day: The day model and the day line

D1. **The rule** (`order-day.js:10-20`, `targetDayFor` `65`, `stampFor` `74`): a supplier with NO order days → today;
today is one of its order days → today; otherwise → its NEXT order day. A stamp that is today or later is kept; a stale
or missing one is recomputed. No history is needed. **spec** `order-day`.
D2. **Typing a quantity stamps the supplier's day** (`stampNow` `main:1939`, `hooks.afterChange` `main:168-189`); a
stock-only change does not (L28).
D3. **`rawDayFor`** (`main:1923`) = the stored stamp, or the local day of the draft's `updatedAt`, or today — what the
screens and reminders read (it can be in the future). **`dayForSupplier`** (`main:1927`) =
`recordDay(rawDayFor, today)`: the day an order is RECORDED under (decision F3).
D4. **`recordDay(stamp, today)`** (`order-day.js:134`): a future stamp → today; a past or today stamp → unchanged.
**spec** `order-day` («recordDay clamps a future stamp to today and leaves past and today alone»).
D5. **«For later»**: a supplier stamped for a later day is excluded from the untold-changes question and the pending
banner (`notForLater` `order-day.js:140`, `isFutureDay` `33`); its row carries a «for later» tag (L14). **spec**
`order-day`.
D6. **The day line** on a supplier screen (`buildDayLine` `supplier-detail.js:203`, a native select;
`dayInfoFor` `main:1962`; `dayChoices` `order-day.js:103`): options `today`; `past` (the stored stamp, gone by, only
while the supplier has items); `next` (the next order day, only with order days); `later` (a stored future stamp
that is not the next order day); sorted by date. ⚠️ **The line is shown only with two or more options**
(`main:1964`), so TODAY a supplier with no order days shows no line unless it has a past or later stamp. Changed by
decision F2.
D7. **Choosing a day restamps** (`setSupplierDay` `main:1988` → `restamp` `2569`); choosing `past` writes nothing; a
failed write is rolled back and the select redrawn from what is stored; the result is announced politely, focus stays
on the select.
D8. **The expected delivery** under the day line follows the day IN EFFECT: the supplier's next delivery day strictly
after the selected order day (`nextDeliveryAfter` `order-day.js:53`; owner's words at `main:1950-1954`).
D9. **Day words** (`day.js`): local dates everywhere (`parseISODate` lands on local midnight, DST-safe `addDays`),
«Today» / «Yesterday» / a spelled date with no year (`dayLabel` `day.js:108`, `spellShortDate` `88`, `spellLongDate`
`96`, `dayPhrase` `149`). ⚠️ `WEEKDAY_LONG` is DATA kept in English (`day.js:28`): it is compared with the stored
`orderDays`/`deliveryDays`; only what reaches the screen goes through the dictionary. **spec** `orders-day`,
`day-words`.

## Sending: Placing an order

X1. **«Order placed…» on a supplier screen** (`placeOrder` `main:2085`) is guarded against a double tap by a `placing`
set, disabled while nothing is filled (`supplier-detail.js:148-158`, `disablePlaceButton` `main:2320`).
X2. **The place-confirm screen** (`openPlaceConfirm` `main:2359`, `buildPlaceConfirm` `place-confirm.js:46`): a working
copy of the lines with their units FROZEN as shown; the quantity can be corrected; what today's order lists asked for
is shown beside each line when it differs (`place-confirm.js:99`); the unusual warning (L29); every line zeroed is
refused and said («nothing left to record», `place-confirm.js:156`). ⚠️ The CONFIRMED numbers are what is recorded,
never the live draft (a colleague may have typed since), a row set to 0 is recorded as 0, the caller's entries are
never mutated. **spec** `place-confirm`.
X3. **Placing is refused offline** and said (`main:2101`): a record and a clear that run in two different moments of
connectivity are how an order gets lost.
X4. **The sent-check «Did you send it?»** (`askSentCheck` `main:1811`, `sentCheckDialog` `sent-check-dialog.js:14`):
Yes / Send it now / Cancel; Escape and the backdrop = cancel, focus trapped and given back. «Send it now» only when a
road that reaches the SUPPLIER is open for this person, and it sends byte for byte the message of the send screen with
the CORRECTED numbers; after a send only the suppliers the road really reached are recorded (`suppliersToRecord`
`sent-check.js:41`, `outcomeOf` `32`). Not asked by the pending banner's «placed yesterday» path (`shouldAskSent`
`sent-check.js:12`). **spec** `order-sent-check`.
X5. **Then, in this order** (`main:2143-2191`): `flushDraftSave` → `archiveSupplier` (a transaction, H2) → forget the
rows locally (`forgetSupplierLocally` `main:2069`) → `clearSupplier` (clear only that supplier's fields,
`draft.js:220`). ⚠️ `main:2171` is the point of no return: before it a failure leaves the draft intact; after it the
record exists and a failed clear is only said, never rolled back. **spec** `place-confirm` («archiveSupplier is handed
the CONFIRMED entries, never state.entries»).
X6. **Placing clears the whole entry of every line in it**, overrides included (`draft-override`), and keeps the stock
readings of OTHER lines (`forgetQuantitiesLocally` keeps stock, `main:2214`).
X7. **Unit conflicts are refused before sending** (`refuseOnUnitConflict` `main:2022`, `unitConflictMessage` `2035`,
`unitConflicts` `archive.js:470`): today's record holds a line in one unit and the new order has it in another that
cannot be added in packages → said, nothing sent. The check is synchronous so a window opened by the send stays
inside the tap (`send-chooser.js:108-114`). **spec** `same-day-sends`.
X8. **Several suppliers at once** (`recordSuppliers` `main:1712`): the place-all screen (`openPlaceAllScreen`
`main:1880`, the supplier picker `buildSupplierPicker` `supplier-picker.js:121`), shown from 1 filled supplier in the
flat view and from 2 by supplier (`refreshPlaceAllButton` `main:1905`); each supplier recorded under its own
`dayForSupplier` (`main:1730`). **spec** `order-sent-check`.
X9. **The pending banner's answers record with `alreadySent: true` and the pinned day** (`recordPending` `main:2544`,
`placeOrder` uses `pinnedDate` at `main:2106`). R5.
X10. **Offer to record after a send** (`offerToRecordSent` `main:1701`): after the send screen sent orders, the app
asks whether to record them (the sent-check words for «already sent»).
X11. **Clear quantities** (`openClearScreen` `main:2291`, `clearQuantitiesFor` `2248`, `confirmClear` `2231`,
`clearQuantities` `draft.js:323`): a picker of suppliers, confirm, then clear quantities and keep the stock readings.
⚠️ Finding F-1 (hard-coded «Clear»).
X12. **Nothing is ever recorded for an empty order** (`supplierHasItems` `archive.js:61` counts ORDERED quantities,
not stock readings). **spec** `orders-archive`.
X13. **The «Clear quantities…» and «Order placed…» buttons under the list** (`orders.html:289`, `294`) appear only when
there is something to act on (`refreshClearAllButton` `main:2311`).
X14. **Status words name the day**: «recorded for Monday 3 Oct» via `dayPhrase` (**spec** `orders-day`: «every confirm
uses it»).

## Sending: Roads, the send screen, messages

X15. **Four roads** (`ROUTES` `send-routes.js:18`): `manager` (an order list inside the app, R16), `whatsapp` (one
message to any chat), `whatsappSupplier` (one chat per supplier), `email` (one mail per supplier). Defaults: manager
and whatsapp on, the two direct roads OFF (`DEFAULT_ROUTES` `send-routes.js:35`). **spec** `send-routes`.
X16. ⚠️ **A manager or owner keeps all four roads whatever the switches say**; an employee gets what is switched on
(`routesFor` `send-routes.js:70`). Order lists off removes the manager road for EVERYBODY (`effectiveRoutes` `83`).
The last road cannot be closed; a preference pointing at a closed road is moved; a corrupt or all-off document falls
back to the defaults (`normalizeSendRoutes` `44`, `validateRoutes` `122`). **spec** `send-routes`.
X17. **A direct road needs a contact**: no phone → no WhatsApp-to-supplier for that supplier, no email → no email; the
offer names who cannot be reached, never drops them silently (`routeAvailableFor` `send-routes.js:100`, `unreachable`
`107`, `offerFor` `send-chooser.js:36`).
X18. **With one road it asks nothing** (`send-chooser.js:79`); with none it says so (`send-chooser.js:73-77`). The
chooser lists the roads with their notes (`send-chooser.js:81-105`). Finding F-4 (no dialog semantics).
X19. **The send screen** (`openSendScreen` `main:1394`, `buildSendScreen` `preview.js:28`): pick the suppliers (nothing
preselected), see the message, the grouped/flat format switch (`supplier-picker.js:64`), send by the chosen road.
X20. **The message** (`buildOrderMessage` `order-text.js:192`): grouped by default (`GROUPED_BY_DEFAULT` `main:1301`);
a supplier heading only with several suppliers; no weight in a line unless two lines share a name (`messageLabels`
`order-text.js:103`); the title in the venue's COUNTRY language (`outputLanguage`, `orderTitle` `order-text.js:45`).
**spec** `order-text`, `order-language-callers`, `order-cost-message`.
X21. **WhatsApp**: `wa.me/?text=` for the any-chat road, `wa.me/<digits>?text=` per supplier, digits only
(`digitsOf` `send-chooser.js:357`, `whatsappUrl` `order-text.js:251`); never an empty chat (`send-chooser.js:124`).
X22. **Photo or text** for the WhatsApp roads when the browser can share a PNG (`askFormat` `send-chooser.js:291`,
`canSharePhotos` `order-image.js:169`): all pictures are drawn first, then one dialog per picture whose own tap starts
the share; Cancel / Escape sends and counts nothing (`runPhotoBatch` `send-chooser.js:230`, `photoDialog` `316`).
The picture: 1080 px wide, Manrope, ink on white (`order-image.js:18-25`, `layoutOrder` `56`). ⚠️ `navigator.share`
only for a FILE (the order picture), never for text. **spec** `order-image`, `send-chooser`, `one-send-arrow`.
⚠️ **Mise 2 differs on purpose (his decision, 9 Nov 2026): Text is the first, focused button and the photo the second**; the current app keeps the photo first (`SendDialogs.tsx` `FormatDialog`, pinned in `OrdersSection.send.spec.tsx`).
X23. **Email** opens the mail app with a subject and the text (`mailto` `send-chooser.js:364`, `emailSubject`
`order-text.js:137`); the Settings note says plainly that it opens the app and does not send (`management.js:331-335`).
Finding F-3.
X24. **A per-supplier road records only a window that really opened** (`sendTexts` `send-chooser.js:194`; a blocked
pop-up is not «sent»). **spec** `order-sent-check`.
X25. **Every clipboard write is raced against a clock in ONE place** (**spec** `one-send-arrow`).

## History: The order record

H1. **One record per day and supplier**: `orders-history/<YYYY-MM-DD>_<supplierId>` (`historyDocId` `archive.js:36`).
Fields (`buildSupplierArchive` `archive.js:74`): `date, supplierId, supplierName, quantities` (qty > 0 only), `stock,
names` (each label frozen, so a deleted ingredient still reads), `units?, sends, createdAt, updatedAt`; later
`deliveredAt, missing, missingResolved` (V). Rules `rules:1173-1264`: id shape, every key whitelisted, maps capped at
500, `sends` ≤ 50.
H2. **A second order the same day ADDS to the record** in a transaction (`archiveSupplier` `draft.js:201`,
`mergeArchives` `archive.js:287`): quantities add; different units add in packages when the card says how many
(1 cartone + 2 buste = 6 buste), otherwise `orders/unit-conflict` is thrown and nothing is merged; `missing` and
`missingResolved` carry over (`carriedMissing` `361`), `deliveredAt` is DROPPED (the new goods have not arrived).
**spec** `same-day-sends`, `orders-archive`.
H3. **Each order of the day is kept apart in `sends`** (`<sendId>: { at, quantities, units? }`, `sendIdFor`
`archive.js:371`), capped at 50 (`MAX_SENDS`, `capSends` `400-401`); a record from before `sends` becomes one send at
its creation time, or with NO time if it was rewritten after creation (`sendsBefore` `383`). **spec** `same-day-sends`.
H4. **The label in a record** is the one the person read the day it was ordered (`recordedName` `archive.js:164`,
`ingredientLabel` keeps the invoice name `132`).
H5. **Legacy weekly record** (`2026-W28`, `weekStart`, no `supplierId`): exactly one exists; still read, still
editable (`isLegacyRecord` `archive.js:41`, rules `rules:1277`), never a delivery. **spec** `history-window`,
`deliveries`.
H6. **Any member with Orders may write or delete a record** (`rules:1298`): it is how a person corrects their own work.

## History: The History screen and the editor

H7. **History is a door in Settings** (Federico moved it there on 24 Aug 2026, `management.js:123-131`), an overlay
deliberately not `.preview-overlay` (`orders.html:313-330`), status line `#history-status` (`orders.html:326`).
`openHistory` `main:1222`, `renderHistory` `history.js:75`.
H8. ⚠️ **Bounded read**: the page listens only to the last 2 calendar months (`HISTORY_LIVE_MONTHS`
`history-window.js:18`, `liveHistoryStart` `23`, `watchRecentHistory` `firebase-orders.js:139`, `date >=`); older
pages of 100 on demand FROM THE SERVER, never the offline cache (`getOlderHistory` `firebase-orders.js:160`), then the
legacy record last (`getLegacyHistory` `179`); merged by id with the live copy winning (`mergeHistory`
`history-window.js:32`). Footer: button / loading / retry (`olderFooterState` `50`). **spec** `history-window`,
`history-bounded-read`, `history-wiring`.
H9. **What History shows** is the `historyDays` window (default 15, max 365; `orders-config.js:28-29`), grouped by day
(`groupHistoryByDay` `archive.js:532`); it HIDES and never deletes. Empty states tell «nothing in the window» from
«nothing at all» (`historyEmptyKind` `history-window.js:62`).
H10. **A card** (`buildOrderCard` `history.js:283`): the lines with units; with two or more sends one section each
(first, later, correction) then the day total (`sendSections` `archive.js:445`, `sendHeading` `history.js:324`).
**spec** `same-day-sends`, `history-stacking`.
H11. **Send again**: a card's «Send on WhatsApp» and a whole day's send (`sendRecord` `main:1323`,
`openSendDayScreen` `1329`, `sendMessageFor` `1309`). ⚠️ Always WhatsApp — never the chooser (`history.js:45-52`, an
open question in the code; decision F8).
H12. **The editor** (`openHistoryEditor` `main:1347`, `buildHistoryEditor` `history-edit.js:37`): change quantities,
confirm, saved WHOLE (`saveHistoryRecord` `draft.js:341`, replace) with the change added as a «correction» send
(`withCorrection` `archive.js:411`); delete with confirmation (`deleteHistoryRecord` `draft.js:345`). Not role-gated,
and the rules agree (H6). **spec** `same-day-sends` («a correction is added only to a record that already keeps
sends»).

## Deliveries: Incoming, the debt, reorder

V1. **Derived, never stored as a list**: an order is «coming» until somebody says it arrived (`isDelivered`
`deliveries.js:39`: only a real `deliveredAt` stamp counts). The app is TOLD what arrived, never deduces it from
delivery days (`rules:1218-1225`). **spec** `deliveries`.
V2. **Only the current work week** (`weekStartsOn`, M5; `pendingDeliveries` `deliveries.js:93`); due today in its own
group; expected day = the next declared delivery day AFTER the order day (`expectedDeliveryOn` `65`); a supplier with no
delivery days is shown, never hidden, with no date invented; an order whose supplier was deleted still shows. **spec**
`deliveries`.
V3. **Incoming** (`renderIncoming` `main:1089`, `renderDeliveries` `deliveries-view.js:30`, `deliveryRow` `61`), its
tab badge (`refreshDeliveriesBadge` `main:1188`).
V4. **«Did it all arrive?»** (`openArrival` `deliveries-view.js:97`): All arrived → `confirmDelivery` patches
`deliveredAt`, `missing` (replaced whole), `updatedAt` (`draft.js:367`); «Something missing» → the missing picker.
⚠️ An order that already carries missing marks goes straight to the rows (a second order the same day must not let
«everything arrived» erase what somebody said earlier, `deliveries-view.js:101-105`). Finding F-11.
V5. **The missing picker** (`openMissingPickerScreen` `deliveries-view.js:128`, Save in the header, `confirm` `194`):
every row considered arrived until ticked missing. `missing` sits BESIDE `quantities` and never edits it (the
suggestions average over quantities; the evidence of what was ordered stays, `rules:1227-1232`).
V6. **The debt banner** (`renderOwedBanner` `deliveries-view.js:577`, `unansweredBefore` `deliveries.js:240`): orders
from before this week never answered, oldest first, one at a time (`openOwed` `594`); it never goes quiet by itself.
⚠️ A Monday start moves the window and the debt together. **spec** `deliveries`.
V7. **Bounded by the live window**: deliveries see only the last 2 months of records (H8; data model note).
V8. **«Da riordinare»** (`stillToReorder` `deliveries.js:159`): missing lines not yet resolved and not yet put back.
V9. **The reorder button** in the header (`renderReorderButton` `deliveries-view.js:212`) with its count, and the
reorder screen (`openReorderScreen` `280`, `reorderCard` `366`): per line «Put back» (onto its own supplier's order,
`putBackOne` `519`, `applyReorder` `deliveries.js:216`), «Another supplier» (V10), «Resolved» (asks first, merges
`missingResolved.<id>` = now, `resolveOne` `539`, `resolveMissing` `draft.js:379`). A line that already has a quantity is
said and nothing written; no «put back» for an ingredient that is gone, switched off, or whose supplier is not active;
names fall back to those frozen in the order. The overlay is a modal dialog named by its title, focus on Back, Escape
closes, focus returns to the button (or the Order tab, never `<body>`). **spec** `reorder-list`.
V10. **«Another supplier»** (`chooseOtherSupplier` `deliveries-view.js:441`, `otherSupplierChoices` `431`): writes the
per-line override (L38) with the quantity; `incomingContext.onOtherSupplier` (`main:1136-1145`).
V11. **«Resolved» stays separate from `missing`**: the line still did not arrive, so the stocktake must still not count
it as bought (`rules:1245-1250`).

## Reminders: Banners, the bell, holidays

R1. **Today's orders** (`renderTodayOrders` `reminder-view.js:21`, `todayOrders` `reminders.js:44`): the suppliers whose
order day is today, done ones ticked (`placedOn` `26`); nothing to order → no banner. **spec** `orders-reminders`.
R2. **Deactivated suppliers and products are never nagged about** (`orders-reminders`).
R3. `renderReminders` (`main:2443`) redraws R1 and R5 together.
R4. **Pending (yesterday's unplaced order)** (`pendingSuppliers` `reminders.js:65`, `checkPendingOnce` `main:2511`):
checked ONCE per page load (latched). Stock jotted down with nothing ordered is not an unplaced order; a draft from
before the app recorded days falls back to its own timestamp; several come back oldest first; a future stamp never
fires it. **spec** `orders-reminders`, `order-day`.
R5. **The pending banner** (`renderPending` `reminder-view.js:68`) has four answers: «placed on that day» (records with
`alreadySent`, X9), «it's today's» (`keepAsToday` `main:2554`), «for the next order» (`keepForNextOrder` `2561`, only
when today is not an order day, `nextOrderOffer` `order-day.js:128`), «discard» (`discardPending` `main:2587`).
R6. **Rollback on failure**: `restamp` (`main:2569`) writes only `days.<id>`; a failure restores the stamp and says so.
R7. **Untold changes** (`untoldChanges` `untold-changes.js:140`, `renderUntoldChanges` `main:2472`): after an order list
was sent today, an ingredient ADDED or a quantity RAISED is reported (with the difference); lowered or unchanged says
nothing; a row raised AFTER it was ordered is separated. ⚠️ Silence when nothing was sent and nothing ordered today;
quiet by itself once recorded and cleared, or once the list is sent again. `confirmedEntries` is THE rule
(`untold-changes.js:89`); the highest list of the day wins (`askedToday` `46`). **spec** `untold-changes`.
R8. **Not for «for later» suppliers** (`notForLater`, D5).
R9. **The untold banner** (`renderUntold` `untold-view.js:33`): for a manager it opens the supplier; for an employee it
is plain text with a «send again» button when they may resend (`untold-view.js:40-91`).
R10. **Calendar alerts** (`computeAlerts` `notifications.js:94`): «order to place today» (grouped, each line with
when they deliver), a public holiday within 7 days (`notifications.js:120`), a holiday landing on a supplier's delivery
day within 14 days (`CONFLICT_WINDOW_DAYS` `36`, `139`). The country decides the calendar (`venueCountry`
`main:1385`); `country = null` means no calendar (`notifications.js:90-93`). **spec** `notifications`.
R11. **The bell** (`renderAlerts` `notifications.js:237`, `showAlerts` `main:1389`): the panel lists them; only
calendar alerts can be dismissed, stored per phone in `localStorage['orders-alerts-dismissed']` and pruned by date
(`alert-dismissal.js:20-94`, `DISMISSED_KEY` `80`); with everything dismissed a small pill reopens them. **spec**
`alert-dismissal`.
R12. **Browser notifications** for new alerts when permission was granted (`maybeNotify` `notifications.js:173`), and
the per-phone switch (`renderNotificationSettings` `notifications.js:293`). Findings F-6, F-7.
R13. **Holidays**: GB fetched from `https://www.gov.uk/bank-holidays.json` (CSP `orders.html:36`) and cached as
`uk-bank-holidays`, with a built-in fallback (`holidays.js:30-44`, `refreshHolidays` `110`), fetched only after auth is
ready (`main:2871-2873`); Italy computed (Easter by the Gauss/Meeus rule, `easterSunday` `holidays-it.js:64`,
`italianHolidays` `108`). **spec** `holidays`, `holidays-it`. Finding F-8.

## Reminders: Order lists and who is away

R14. **An order list** (`order-requests/<id>`): somebody sends the order INSIDE the app to whoever runs the place
(`sendListToManagers` `main:1433`, `buildOrderRequest` `order-request-model.js:70`): `date, fromUid, fromName,
quantities, units?, names, supplierOf, supplierNames, done: {}, note, createdAt, updatedAt`. Lines at 0 never reach the
manager; an empty list does not exist; names and suppliers are frozen; capped at 500 lines (`MAX_LINES` `27`), said
before the rules refuse. **spec** `order-request-model`.
R15. ⚠️ **Nobody may send a list in somebody else's name** (`rules:1324`); it is born with no ticks (`rules:1352`).
The sender is named by first + last name from the roster, else the email, else «someone», NEVER the raw uid
(`senderName` `order-request-model.js:43`; `getOwnMemberRow` `firebase-orders.js:557`, which can never stop the send,
`main:1454-1455`).
R16. **The lists button** in the header (`renderListsButton` `main:1673`) with the count of waiting lists, hidden when
`orderLists` is off.
R17. **Before sending, the away warning** (`confirmIfNobodyIsListening` `main:1488`): if everyone who would be told
is away (`getRosterOnce`, `getAwayDaysOnce` `firebase-orders.js:614-626`; `nobodyWillBeTold` in the `away-model`
port), it asks first; ANY failure → send anyway. The status then says the list went to the managers (`main:1475`).
R18. **The list of lists** (`buildRequestListScreen` `order-requests.js:75`, `requestCard` `53`): the bounded listener
of the last 120 by `createdAt` desc (`REQUEST_LIMIT` `firebase-orders.js:487`, `watchOrderRequests` `499`); the screen
shows 15 days (`REQUEST_WINDOW_DAYS` `order-request-model.js:32`, `splitRequestsByAge` `252`).
R19. **A list** (`buildRequestScreen` `order-requests.js:183`, `itemRow` `124`): grouped by supplier
(`groupRequest` `order-request-model.js:171`), each line ticked as bought (`tickRequestItem` `main:1628`,
`setOrderRequestDone` `firebase-orders.js:530`, ONE key merged at a time); what is now in the draft beside it
(`liveDifference` `231`). ⚠️ The only update the rules allow is `done` + `updatedAt` (`rules:1367`).
R20. **«Finished» is deduced from the ticks, never stored** (`isRequestDone` `order-request-model.js:142`): a tick
that is not exactly `true` does not count; a tick on a line that is gone cannot finish a list. `confirmFinish`
(`order-requests.js:286`) ticks every line.
R21. **Delete only for owner / manager** (`order-requests.js:262`, `confirmDeleteRequest` `295`; `rules:1381`): a list is
work not yet done, so deleting it means the ingredients are never bought.
R22. **The push**: `notifyOrderRequest` (`functions/index.js:445-475`) buzzes ONLY owners and managers, never the
sender, never a phone that muted order lists (`muteOrderRequests === true`), never someone away; a failed role read
means do not send (`functions/index.js:406-443`). The title names the sender and the venue (`orderRequestNotification`
`functions/push-model.js:185`); a tap lands on `./orders.html`. **spec** `order-request-notify`.

## Management: Settings of this page (`management.js`)

M1. **One Settings panel, open to everybody; each control gated on its own** (`management.js:13-18`, `isAdmin = true`
at `39`; the footer button `main:2820-2824`). Sections (`render` `management.js:97`): Order lists (boss only), The order
screen, Week start (boss only), How orders are sent (boss only), Alerts (this phone), More (History, history days,
Help). A section with no rows is not drawn (`section` `136`).
M2. **Every switch saves on the tap**, optimistic, «Saved ✓» for 2 s that survives the redraw the save causes
(`savedChip` / `markSaved` `management.js:44-72`), put back with the reason said when the write is refused
(`switchRow` `162`).
M3. **«Show the Stock box»** for every phone (`config/orders.showStock`, `buildStockSwitch` `management.js:230`):
⚠️ shown to everybody, flipped only by the owner or a manager; for everybody else it is disabled with the line «Only an
owner or a manager can change this.» (`orders.onlyOwnerOrManager`, `js/i18n.js:671`, Italian `3740`) linked by
`aria-describedby`, and stays disabled after a save attempt (`management.js:193-194`, `189`). Paid for on 13 Oct 2026:
the shared lab tablet (an employee) tapped it and it sprang back. **spec** `orders-stock-switch-locked`.
M4. **«Days of past orders»** (`buildHistoryDaysField` `management.js:344`): 1–365, saved on `change` not per keystroke,
refused (not stored) when empty or out of range, the line «older orders are never deleted»; locked for employees
the same way (`management.js:350-352`, `374`). **spec** `orders-stock-switch-locked`, `orders-config`.
M5. **Week start** (`buildWeekStart` `management.js:261`): a select of the short weekday names, value checked before
the network (`isValidWeekStart`); boss only. Decides «this week» on Incoming (V2).
M6. **Roads** (`buildSendRoutes` `management.js:303`): one switch per road (manager only while order lists are on),
the last road cannot be closed (said), judged on the roads staff REALLY have; boss only. **Order lists on/off**
(`buildOrderListsSwitch` `207`): refused when lists are an employee's only road (`listsAreTheOnlyRoad`).
M7. **Mute order lists on this phone** (`buildMuteOrderRequests` `management.js:247`; `fcm-tokens.<token>.muteOrderRequests`,
`rules:2756-2772`): silences the buzz, never the work; a property of the phone, not the person.
M8. **The supplier order** (`openSupplierOrder` `main:2662`): a drag list of the active suppliers, saved as
`config/orders.supplierOrder` (≤ 300 ids, `normalizeSupplierOrder` `supplier-order.js:14`); boss only. **spec**
`supplier-order`.
M9. **Help** door (`showHelp('orders')`, `management.js:130`).
M10. **`config/orders`** (`normalizeOrdersConfig` `orders-config.js:38`): `showStock` (only an explicit false hides),
`historyDays`, `sendRoutes`/`preferredRoute`, `orderLists` (default on), `weekStartsOn`, `supplierOrder`; read by every
member, written only by `canManage(lid, 'orders')` (`rules:1746-1747`); keys whitelisted (`rules:1750-1778`). Saved by
merge (`saveOrdersConfig` → `saveDoc` `main:2659`). **spec** `orders-config`.
M11. **Local-first config**: the last config is cached in `localStorage['orders-config']` and applied before the
snapshot (`CONFIG_KEY` `main:209`, `readCachedConfig` `211`, `applyOrdersConfig` adds the `hide-stock` class `237`,
`watchOrdersConfig` `246`).
M12. **Away days are set from Home**, not here; Orders only reads them (R17).
M13. **Hold-to-zoom and the help button** are page scripts (`js/pages/orders.js`); in Mise 2 the shell's «?» help and
«Scrivi a Claude» cover every screen (decision F7).
M14. **The page feeds the kiosk's rest screen**: on `kiosk-rest-info` it sets `detail.live = true` and pushes «to order»
and «arriving» lines from the data it already holds (`main:2992-3003`, `kioskSectionsFromData` `kiosk-lines.js:52`,
max 4 suppliers `15`) — no read, no render. So **yes, the Orders page uses kiosk lines**; the kiosk itself is step 3g,
and in Mise 2 the shared Orders data layer should answer the same question. **spec** `kiosk-rest-orders`.

## Findings — things found while reading, not decided

F-1. **Hard-coded English on the clear picker**: `actionLabel: 'Clear'` (`main:2294`) is not a dictionary key; an Italian
venue reads «Clear».
F-2. **`AHEAD_DAYS` / the horizon has no effect** in `pendingDeliveries` (`deliveries.js:123-124`: both branches push to
`coming`), although the test «the horizon is a week, and it is exported so the screen cannot disagree» exists.
F-3. **Email counts as sent without checking the window opened** (`send-chooser.js:140-142`), unlike the WhatsApp roads
(`sendTexts`, X24). A blocked pop-up records an order as sent by email.
F-4. **The road chooser dialog has no `role="dialog"`, no Escape, no focus trap** (`send-chooser.js:81-105`), unlike
`modalShell` in the same file (`254`); the `one-send-arrow` test says so («which the chooser it copies does not»).
F-5. **The flat message format sorts with `localeCompare`**, not the numeric `compareLabels` (`order-text.js:157`,
`66`): «25 kg» before «5 kg».
F-6. **English words inside alerts**: `nextDeliveryLabel` returns `'tomorrow'` or the English weekday
(`notifications.js:78-89`), poured into an Italian banner; holiday texts get the raw ISO date
(`notifications.js:133-134`) — whether the dictionary formats it was not checked.
F-7. **Browser notifications fire for dismissed alerts too**: `maybeNotify(alerts)` is called with ALL alerts, not the
visible ones (`notifications.js:279`).
F-8. **The UK fallback list stops at 2026** (`holidays.js:40-43`): offline before the first fetch in 2027, no UK
holiday is known.
F-9. **History re-sends always use WhatsApp** (`history.js:45-52`, `main:1309`), even where only email is open —
already an open question in the code (decision F8).
F-10. **`note` exists on an order list but no screen fills it** (`order-request-model.js:70-126`, rules allow 500
characters).
F-11. **Escape on «Did it all arrive?» opens the missing picker**: the dialog's cancel label is «Something missing»
(`deliveries-view.js:111-115`), so Escape — meant as «not now» — leads into marking lines missing.
F-12. **Nothing is ever deleted automatically**: order records and order lists stay for ever (P13 section).
F-13. **Deliveries and suggestions see only 2 months**: an order older than that never appears in the debt (V7), by
design but unsaid on screen.
F-14. **The road chooser counts on `overlay.remove()` before `take()`**, so a slow `beforeSend` refusal leaves no
dialog on screen while it decides (`send-chooser.js:86-88`); harmless today because the check is synchronous.
F-15. **A quantity typed on Orders can be lost if the page goes away too soon: found in the current app — PORTED 8 Nov 2026,
see «Draft journal and corrections in flight as built» at the end.** Measured on the lab tablet in the current app on 1 Nov 2026 (302 ingredients): on a freshly opened page a write
reaches Firestore's queue in IndexedDB 4.5–5.5 s after the keystroke (0.8 s pause + a busy SDK queue; +0.95 s on a settled
page), and a reload before that lost the number for good, on the server too. `app/src/orders/draftSync.ts` has the same 0.8 s
pause, keeps its claims in memory only and has no `visibilitychange` flush in `app/src/orders/` (read, NOT measured: Mise 2 is
one page, so a section switch does not lose it, but a reload, a closed Chrome or the tablet going off should). The current
app's fix, branch `fix/orders-typed-quantity-lost`, to port before the switch: `js/orders/draft-journal.js` (a localStorage
note written in the keystroke, key `orders-draft-claims`, one venue's, deliberately NOT under `KEEP_PREFIXES`, dropped after
24 h) and `js/orders/draft.js` (`saveJournal`, `settleRestored`, `flushDraftWhenHidden`). ⚠️ The note is never sent on the word
of the offline copy: it waits for the first snapshot with `fromCache` false, and a claim goes out only where the server still
reads as it did when typed, or it would put back quantities of an order a colleague has placed. The twin's reviewed specs
should gain the cases of `tests/draft-journal.test.mjs`.

F-16. **A correction typed while the write it corrects is in the air (found 1 Nov 2026 on the current app) — PORTED 8 Nov
2026, see «Draft journal and corrections in flight as built» at the end.** Type 5, the write is sent, correct to 0 before a snapshot has shown the 5 (about 5 s on the lab tablet on a freshly
opened page): the 0 matches `known`, so nothing carried it, the 5 landed, and it came back on screen and on the server. Measured
on the current app's emulator, before and after. `differences` in `app/src/orders/draftSync.ts` (line 208) measures against
`known` alone, so reading it the same should happen in Mise 2. And changing one's mind twice: 5, 0, 5 again, with the first 5
answered inside the last pause, released the claim on the last 5 (the landing path, lines 297 and 302, has no `inAir` guard) and
ended with the phone showing 5, the server at 0 and the other phone empty. The refusal path (line 317) can also hand a refused 5
back over a 0 already in the air. The current app's fix, PR #444, to port before the switch, all in `js/orders/draft.js`:
`differences` also claims a field or a day a write in the air says differently, only for lines and days the page still holds;
the landing path releases nothing a later write in the air carries; the refusal path treats such a field as typed over. ⚠️ When
the F-15 note is ported, it needs this too: a correction matching `known` is still noted, with what the write in the air said
(`air`, `saveJournal`), because on the next open that write may have landed from Firestore's queue, and both readings count as
still ours (`stillOurs`); a correction that needed nothing does not count against a line's day stamp, unless an order names that
line (`settleRestored`). The twin's reviewed specs should gain the d1–d19 cases of `tests/draft-claims.test.mjs` and the
«correction in the air» block of `tests/draft-journal.test.mjs`.

## Decisions

### For Federico (they change what a screen shows or does)

- **F1. The plan** — the slices below, their order and sizes. *Open.*
- **F2. A supplier with NO order days gets a 7-day choice — ALREADY DECIDED (difference).** Today such a supplier has
  no day line at all unless a past or later stamp exists (D6: `dayChoices` offers `today` only). In Mise 2 its day
  line always shows seven options: «Oggi», «Domani», then weekday + date for the next five days (e.g. «Sabato 31
  ott»). Choosing one stamps `days.<id>` exactly as today (D7); a future choice makes the supplier «for later» (D5)
  and the expected delivery follows it (D8). If a past stamp with items exists, its `past` option stays at the top
  (parity, T9). Suppliers WITH order days keep `dayChoices` unchanged. The pseudo-supplier «No supplier» has no order
  days and gets the 7-day choice too.
- **F3. The record date is clamped to the day the order is sent — ALREADY DECIDED (difference made explicit).**
  Precisely: an order is recorded under `recordDay(stamp, today)` (D4) — the day line's stamp if it is today or
  earlier, TODAY if the stamp is later. So: stamped «Domani» (F2) and placed now → filed under today, the day it really
  left; the stamp only said which cycle the rows were for. Stamped yesterday and placed now (the pending banner's
  «placed on that day», X9, or an order typed yesterday and never restamped) → filed under yesterday. A record is
  NEVER filed under a day that has not come yet, so a future record cannot exist, cannot appear in Incoming before it
  was sent, and cannot be added to by a second order on its «real» day. The difference from today's code: none in the
  arithmetic (`recordDay` is kept); the difference is that with F2 a future choice becomes common, and Mise 2 must say
  it on the place-confirm screen («recorded as today, Monday 26 Oct»).
- **F4. A switch to turn off the goods-arrived check — DECIDED 29 Oct 2026 (Federico chose the three recommendations
  below: per venue, owner or manager only, off hides everything; built in 3f-5).** Some venues will not answer «did it all arrive?», and the
  debt banner then never goes quiet (V6). Questions: (a) per venue or per phone? (b) who may flip it? (c) what does
  Incoming show when it is off? **Recommended**: (a) **per venue**, a new `config/orders` key (e.g. `deliveryCheck`,
  absent = ON) — it changes what everybody sees and what the kiosk shows, so a per-phone switch would leave two
  phones disagreeing about what is owed; (b) **only owner or manager**, shown to everybody and locked with «Only an
  owner or a manager can change this.» exactly like M3 (rules: one more whitelisted key under the existing
  `canManage` write, deploy rules first); (c) **off hides the Incoming tab, its badge, the debt banner and the reorder
  button, and the kiosk «arriving» lines**; the tab bar disappears (Order only); nothing is deleted, `deliveredAt` /
  `missing` already written stay; turning it back ON counts the debt only from the day it was turned on (store
  `deliveryCheckFrom: 'YYYY-MM-DD'` with it), otherwise months of unanswered orders would flood the banner the moment
  it comes back.
- **F5. The two Orders settings locked for employees — ALREADY DECIDED (parity #355, kept).** «Show the Stock box» and
  «Days of past orders» stay visible to everybody, disabled for employees with «Only an owner or a manager can change
  this.» (M3, M4; `management.js:237`, `350-352`; `tests/orders-stock-switch-locked.test.mjs`). Mise 2 builds it with
  `SettingSwitch` + a described-by line; the same pattern serves F4.
- **F6. Orders pickers show «Non in uso» items last — ALREADY DECIDED (difference).** Today an ingredient switched
  off (`ingredients.<id>.active === false`) is ABSENT from every Orders list (L13). In Mise 2 the supplier screen's
  rows, the flat view and the search show active ingredients first, then the switched-off food ingredients last,
  marked «Non in uso» — the same split `linkOptions({ inactiveLast: true })` already makes
  (`shared/src/catalogue-model.ts:238`, `271`; packaging never). They can be typed into like any row (T10). Reminders,
  untold changes and the kiosk keep ignoring them (R2) unless a quantity is typed.
- **F7. Every screen gets the shell-level «?» help and «Scrivi a Claude» — ALREADY DECIDED.** The page's own help door
  (M9) becomes the shell's help with the Orders content.
- **F8. History «send again» uses the chooser — OPEN (F-9).** Today it is always WhatsApp. **Recommended**: the same
  chooser as the send arrow, so a venue on email re-sends by email; the record is not re-recorded.
- **F9. How long Orders data is kept — DECIDED by him, 3 Nov 2026 (P13).** Today nothing is ever deleted (F-12). Order records
  (business records, no person in them) stay as today; **order lists are deleted 3 months after they were sent** (the recommendation
  was 12), with a scheduled clean-up — a separate S task after 3f, flagged because a scheduled function costs a little (P14). Not
  built yet, so nothing is deleted until it is, and he can still change the figure.

### Technical (taken with the recommended option; listed for him at the end of each slice)

- **T1. Addresses and Back.** `/orders` (the supplier list), `/orders/flat`, `/orders/supplier/<id>`,
  `/orders/supplier/<id>/items`, `/orders/supplier/<id>/confirm`, `/orders/summary`, `/orders/place-all`,
  `/orders/clear`, `/orders/send`, `/orders/incoming`, `/orders/incoming/<recordId>` (the missing picker),
  `/orders/reorder`, `/orders/lists`, `/orders/lists/<id>`, `/orders/history`, `/orders/history/<recordId>`,
  `/orders/settings`, `/orders/settings/supplier-order`. Back goes ONE level up (P20); the split from 1000 px keeps the
  list beside the supplier.
- **T2. The draft data layer** is ported first and kept byte-compatible: the merge write of changed keys only (L32),
  the detached baseline (L34), `pending` re-applied over snapshots (L35), the empty-string clears (L36), 800 ms
  debounce + flush (L33). Parity spec: the current app's `orders-archive` and `draft-override` tests re-stated against
  the TS data layer with a fake Firestore.
- **T3. Local-first (P20)**: typing is saved to Firestore's offline cache at once and synced in the background, as
  today; placing stays refused offline (X3) — a record and a clear must happen in one connected moment.
- **T4. One listener per collection** across the Orders screen tree, shared with the Suppliers source where the
  documents are the same (P14). History stays bounded (H8); order lists stay limited to 120 (R18).
- **T5. Placing is a sequence in the data layer, not in a screen**: confirm → sent-check → flush → transaction →
  forget → clear, with the point of no return (X5) in one function, specced with a fake that fails at each step.
- **T6. One error boundary per page part** (list, banners, bell, Incoming) — the requirement behind L7.
- **T7. Fix the findings in the port, not in the current app**: F-1 (dictionary key), F-3 (email counted only when the
  window opened), F-4 (the chooser on the shared `Dialog`), F-5 (`compareLabels`), F-6 (dictionary words, formatted
  date), F-7 (notify only the visible alerts), F-11 (Escape = close, nothing marked). Each said in the slice's list.
  F-2: keep the behaviour (every pending order shown), drop the dead constant.
- **T8. Holidays**: the gov.uk fetch stays (CSP `connect-src` already allows it in the current app; Mise 2's CSP must
  add it); the fallback list is extended to 2027 when ported (F-8).
- **T9. The day line options** (F2): built by a new pure function beside `dayChoices` in the `order-day` port, with its
  own spec; `past` kept when it applies.
- **T10. A switched-off ingredient with a quantity** (F6) is ordered, placed and recorded like any other line; placing
  already includes inactive lines (L13).
- **T11. The order picture** is drawn on a canvas in the browser as today; `layoutOrder` is ported (pure), the canvas
  drawing stays a screen helper.
- **T12. Browser notifications** (R12) are kept per phone as today; push for calendar alerts is not added.
- **T13. The kiosk feed** (M14): the Orders data layer exposes `kioskSectionsFromData` over the data it holds; the
  kiosk wiring itself waits for 3g.

## Personal data (P13)

- **Order lists — the sender's name and uid.** `order-requests.fromUid` + `fromName` (first + last name from the roster,
  else the email address, `senderName` `order-request-model.js:43`) on every list. Where: `locations/<lid>/order-requests`.
  Kept: for ever (deleted only by an owner or manager, by hand, R21); the screen shows 15 days, Home reads 30.
  Finding: an email address can end up as `fromName` when a member has no name on the roster. **His decision, 3 Nov 2026: never an
  address in Mise 2.** With no name on the roster it stores `fromName: ''` and the screen prints the word for «someone», in the
  reader's language (the current app keeps the email until the switch: fixes only). Kept: 3 months once the clean-up exists (F9).
- **The push of an order list names the sender** (and the venue) in the notification title, on the managers' phones
  (`functions/push-model.js:185-205`). Kept: on the phone, by the operating system.
- **The roster** (`members/<uid>`: `email, firstName, lastName, joinedAt`) is READ by Orders to name the sender and to
  warn when everybody is away (`getOwnMemberRow`, `getRosterOnce`); Orders stores none of it except `fromName`.
- **Who is away** (`away/<uid>`: `uid, until, updatedAt`) — a member's holiday date, written from Home, read by Orders
  and by the push function. Kept: until overwritten (`until: ''` clears it); never deleted automatically.
- **Phones that muted order lists** (`fcm-tokens/<token>.muteOrderRequests`, with `uid`) — written from Orders
  Settings (M7). Kept: as long as the token.
- **Supplier contacts** (`suppliers.phone`, `.email`) are used to open `wa.me/<digits>` and `mailto:` — business
  contacts, but a sole trader's phone is a person's number; it travels in the address handed to WhatsApp or the mail
  app (the order text too). Nothing new is stored.
- **No person in the order record, the draft, deliveries or History**: `orders-history` and `drafts/current` carry no
  uid and no name (who placed or confirmed a delivery is not recorded). Kept: for ever, deletable by any member.
- **This phone only**: `localStorage['orders-config']`, `['orders-alerts-dismissed']`, `['uk-bank-holidays']` — no
  personal data.
- Not verified: whether Orders' usage events (the app-wide statistics) carry anything beyond screen names.

## Shared ports needed

Each a `shared/src` module, paired (its spec runs against the `js/` original and the port) unless marked; a partial port
keeps in its header the list of what it leaves out.

- **Small helpers first**: `day` (full; `WEEKDAY_LONG` stays English data, the words through the app's dictionary),
  `order-day` (full) + the new 7-day options (F2, Mise 2 only, marked so), `memo` (full, or React's `useMemo` with the
  same key — T), `supplier-order` (full), `orders-config` (full), `no-supplier` (full), `line-supplier` (full),
  `ingredient-search` (partial → full: `letterOf`, `matchesQuery`, `flatRows`, `orderSummary`), `reminders` (full),
  `sent-check` (full).
- **The record**: `archive` (full: `wholeNumber`, `historyDocId`, `isLegacyRecord`, `recordDate`, `ingredientsOf`,
  `supplierHasItems`, `buildSupplierArchive`, labels, `quantityPathsFor`, `changedEntries`, `changedDays`,
  `mergeArchives`, sends, `withCorrection`, `recordSends`, `sendSections`, `unitConflicts`, `splitHistoryByAge`,
  `groupHistoryByDay`), `history-window` (full but `createOlderLoader`, which becomes the data layer's).
- **The rest**: `suggestions` (full), `order-text` (full), `send-routes` (full), `untold-changes` (full),
  `deliveries` (full), `alert-dismissal` (full; storage injected), `holidays-it` (full), `holidays` (partial: the
  calendar lookups; the fetch and the cache are the data layer), `notifications`' `computeAlerts` + `isReminderDue`
  (partial), `order-request-model` (partial → full), `kiosk-lines` (full), `order-image`'s `layoutOrder`,
  `parseBold`, `plainLines`, `imageFileName` (partial), `send-chooser`'s `offerFor`, `sendOffers`, `digitsOf`,
  `mailto`, `settleOnce`, `afterShare` (partial).
- **Not ports** (rewritten as screens + data layer): `orders-main.js`, `draft.js` (data layer, T2), `firebase-orders.js`
  (the parts above), `suppliers.js`, `supplier-detail.js`, `ingredients.js`, `ingredient-list.js`, `preview.js`,
  `supplier-picker.js`, `place-confirm.js` (its rule, `confirmedRows`, is in `sent-check`), `sent-check-dialog.js`,
  `untold-view.js`, `reminder-view.js`, `deliveries-view.js`, `history.js`, `history-edit.js`, `order-requests.js`,
  `management.js`, the render scheduler.

## Proposed slices

Step 3f is about 12 000 lines of the current app. Eight slices, each **S or M**, each its own branch and stacked PR,
each ending in something that works alone on the preview (the current app shares the database, so what one slice does
not yet show is still there in the current app). Every slice: shared ports with specs against both files, the data
layer by the main session, the screens by the builder, driven on the emulator in English and Italian at 1024 / 360 /
296 px, axe, code review, PR.

1. **3f-1 — The order list and the shared draft (M, one session).** The person can open `/orders`, see the active
   suppliers in the venue's order with Favourites and «No supplier», search, filter «Ordering», open a supplier and
   type quantities, stock and units that every other phone sees live — saved local-first. Items L1–L16, L18,
   L22–L26, L31–L37, L40–L41, D1–D2 (the stamp only), M10–M11, F6, and L38's READ side (a line another phone moved to
   another supplier is drawn under that supplier; moving one is 3f-5's). The flat view (L17) and the summary (L19)
   moved to 3f-8 to keep this slice to one session. Ports: `orders-config`, `no-supplier`, `supplier-order`,
   `line-supplier`, `ingredient-search` (rest), `archive` (the change-detection half: `wholeNumber`, `quantityPathsFor`,
   `changedEntries`, `changedDays`, `ingredientsOf`, `supplierHasItems`), `day`, `order-day` (full). Data:
   `drafts/current` watch + merge write (rules unchanged), reuse the suppliers source. Order: specs → data layer →
   screens → drive → review.
2. **3f-2 — The day and placing an order (M).** The day line (with F2, F3), place-confirm, the sent-check (Yes /
   Cancel; «Send it now» arrives in 3f-3), the record transaction, clear quantities, place-all, the suggestion hint and
   the unusual warning. Items D3–D9, X1–X14 (not X4's send-now), H1–H4, L27–L29, L38–L39. Ports: `order-day` (rest + new
   options), `archive` (rest), `sent-check`, `suggestions`, `line-supplier`. Data: `orders-history` transaction, draft
   clears.
3. **3f-3 — Sending (M).** The send arrow, the road chooser, WhatsApp text and picture, per-supplier WhatsApp, email,
   «Send it now», the unit-conflict check, record-after-send. Items X4 (send-now), X15–X25. Ports: `order-text`,
   `send-routes`, `order-image` layout, `send-chooser` (pure half). Data: none new.
4. **3f-4 — History (M).** The History door, the live window and older pages, legacy record, send sections, send again
   (F8), the editor and delete. Items H5–H12. Ports: `history-window`. Data: bounded history read, server-only older
   pages, replace / delete.
5. **3f-5 — Incoming (M).** The Incoming tab and badge, «did it all arrive?», the missing picker, the debt banner,
   «Da riordinare» with put back / another supplier / resolved, and the goods-arrived switch (F4). Items V1–V11, L38's
   writer. Ports: `deliveries`. Data: `confirmDelivery` patch, `missingResolved` merge; rules: the F4 key (deploy rules
   first).
6. **3f-6 — Reminders and the bell (M).** Today's orders, the pending banner and its four answers, untold changes,
   calendar alerts with holidays (GB fetched, IT computed), dismissals, browser notifications. Items R1–R13. Ports:
   `reminders`, `untold-changes`, `notifications` (alerts), `alert-dismissal`, `holidays`, `holidays-it`. Data: the
   gov.uk fetch and its cache.
7. **3f-7 — Order lists (M).** Send to the manager, the away warning, the lists button, the list of lists, ticks,
   finish, delete for managers, the mute switch. Items R14–R22, M7. Ports: `order-request-model` (rest); `away-model`
   and `push-model` already there. Data: `order-requests` create / tick / delete, roster and away reads.
8. **3f-8 — Settings and the rest (S).** The Settings panel with the locks (F5), week start, roads, order lists switch,
   history days, the supplier order drag, Help (F7), the flat view's swap, the tablet summary and money, the add / edit
   ingredient doors, the kiosk feed hook (T13). Items L17 (the flat view and its swap), L19 (the summary), L20–L21, L30, M1–M9, M12–M14. Ports: `kiosk-lines`.
   Data: `config/orders` merge writes (rules unchanged).

## Tests read

Titles read for all; bodies read where I name behaviour. All under `tests/`.

### The order list and the draft

- `orders-archive.test.mjs` — whole quantities, no Infinity, only changed rows sent, looking stores nothing, zero is a
  change, stock-only is a change, day stamps, `historyDocId`, `ingredientsOf` active filter, `supplierHasItems`.
- `draft-override.test.mjs` — the per-line override in the one merge write, cleared with its quantity, placing clears it.
- `draft-freeze-unit.test.mjs` — a card's unit change freezes the old unit on typed lines.
- `line-supplier.test.mjs` — override rules, signature, fall-backs, «No supplier» lines.
- `ingredient-search.test.mjs` — «No supplier» filing, accent-free search, letters, supplier filter by name and category.
- `orders-memo.test.mjs`, `orders-render-scheduler.test.mjs` — the memoised lens and the per-part draw.
- `orders-ingredient-rows.test.mjs`, `orders-unit-choice-data.test.mjs`, `order-unit.test.mjs` — the row, the unit select.
- `orders-ingredient-sticky-search.test.mjs`, `orders-sticky-focus-and-observers.test.mjs` — sticky head, frozen filter,
  observers ended.
- `orders-favourites-and-shortcut.test.mjs`, `orders-list-readability.test.mjs`, `orders-layout.test.mjs`,
  `orders-sort-by-label.test.mjs`, `orders-order-summary.test.mjs`, `orders-supplier-items.test.mjs`,
  `supplier-detail-builds.test.mjs`, `supplier-order.test.mjs`.
- `orders-tablet-layout.test.mjs`, `orders-tablet-display-pairs.test.mjs`, `tablet-width.test.mjs`, `order-cost.test.mjs`,
  `line-unit-cost.test.mjs` — the tablet split and the money.
- `orders-add-ingredient.test.mjs`, `orders-edit-ingredient.test.mjs` — the card's doors from Orders.
- `orders-config.test.mjs` — defaults, explicit false, the history window capped, order lists default on.
- `live-data-lost.test.mjs` — the stream-lost message asks `t()` late.
- `suggestions.test.mjs`, `suggestions-index.test.mjs` — the suggestion and the unusual warning.

### The day, placing, sending

- `order-day.test.mjs` — the day rule, `stampFor`, `nextDeliveryAfter`, `recordDay`, «for later».
- `orders-day.test.mjs`, `day-words.test.mjs` — local dates, DST, «Today»/«Yesterday», spelled dates.
- `place-confirm.test.mjs` — confirmed numbers recorded, zeros, caller untouched, «asked» per supplier.
- `order-sent-check.test.mjs` — the three answers, «Send it now», only reached suppliers recorded, the dialog.
- `same-day-sends.test.mjs` — adding in packages, sends, legacy sends, History sections, corrections.
- `send-routes.test.mjs`, `send-chooser.test.mjs`, `one-send-arrow.test.mjs` — roads, the chooser, the one arrow, share
  only files, clipboard.
- `order-text.test.mjs`, `order-language-callers.test.mjs`, `order-cost-message.test.mjs`, `order-image.test.mjs`,
  `order-prefill.test.mjs` (Calculator prefill — read for the shared text rules only).

### History, Incoming, reminders, order lists, settings

- `history-window.test.mjs`, `history-bounded-read.test.mjs`, `history-wiring.test.mjs`, `history-stacking.test.mjs`.
- `deliveries.test.mjs` — the week, the debt, delivered stamps, expected days. `reorder-list.test.mjs` — the reorder
  screen, its three buttons, focus and Escape.
- `orders-reminders.test.mjs`, `untold-changes.test.mjs`, `notifications.test.mjs`, `alert-dismissal.test.mjs`,
  `holidays.test.mjs`, `holidays-it.test.mjs`.
- `order-request-model.test.mjs`, `order-request-notify.test.mjs`, `away-model.test.mjs`, `home-away.test.mjs`.
- `orders-stock-switch-locked.test.mjs` — the two locks (F5). `work-week.test.mjs` — the week start.
- `kiosk-rest-orders.test.mjs` — the page as the kiosk's live source (the other `kiosk-*` tests are step 3g).
- Cross-cutting: `run-in-order.test.mjs`, `store-notify-guarded.test.mjs`, `preconnect.test.mjs`,
  `screen-gutter.test.mjs`, `mise2-isolation.test.mjs` (no double curly brace or curly-percent in docs).

## Step 3f-1 as built — the order list and the shared draft

Items L1–L16, L18, L22–L26, L31–L37, L40–L41, D1–D2 (the stamp only), M10–M11, F6 and L38's read side. Rules unchanged: the
current app already reads `suppliers`, `ingredients`, `config/orders` and `drafts/current` and writes the draft's merge.

**Shared.** Ported in `bc7c1275`: `send-routes`, `supplier-order`, `orders-config`, `line-supplier`, `order-text`,
`ingredient-search` (full), `day` and the no-supplier helpers (adapted), `order-day` (full), `archive` (the change-detection half).

**Data.** `orders/ordersSource.ts` (four listeners while the section is on screen, one merge write; NO prices — the money line is
3f-8 and an employee must not load them), `orders/draftSync.ts` (the port of `draft.js`: changed keys only, unsent typing laid over
every snapshot, 800 ms, `flush`), `orders/ordersStore.ts`, `orders/ordersLens.ts`, `OrdersContext.tsx`; fake
`testing/fakeOrdersSource.ts`, handed out by `DataServices`.

**Screens.** `/orders` (the supplier list: search, the «Ordering» filter, Favourites, «No supplier», the count and the «for later»
tag), `/orders/supplier/<id>` (the rows: Order box with − / + and ×, the unit menu only when the card offers a choice, the Stock
box, «Not in use» folded at the foot, the «What they sell» button) and `/orders/supplier/<id>/items` (read-only). From 1000px the
supplier opens beside the list.

**Differences from the current app, on purpose (tell him):**
- O1. **Lines switched off («Not in use») are on the supplier's screen**, last, in a folded group that opens by itself when one of
  them has a quantity (F6, T10). The current app leaves them out of Orders altogether.
- O2. **Leaving the section sends unsaved typing at once** (`stop()` flushes the 800 ms pause). The current app can lose the last
  keystrokes when the page is left inside the pause.
- O3. **A box that has the focus is never rewritten by another phone**; it picks up the shared value when the finger leaves it.
- O4. **No copy of `config/orders` in this phone's storage** (T14): Firestore's offline database already answers at once. ⚠️ At this size it does not, behind 302 ingredients: see CP6 in «List copy as built», where the list copy waits for that document and its listener starts first.
- O5. **Moved to later slices to keep this one to a session**: the flat view (L17) and the tablet summary (L19) → 3f-8; the day
  line and placing → 3f-2; the supplier name as a door to its card → 3f-8. No progress bar.
- O6. **Back to 0 before the pause saves nothing for that line**: an empty line and 0 are the same thing (L26), so no write
  carries a zero for a line that was never saved.
- O7. **The shared order sends only the fields this phone changed, and lets go of a line put back** (`draftSync.ts`). What
  this phone claims is recomputed at every change as what differs from the server, field by field, and is what a save
  sends; a snapshot that agrees releases it (not while a write is in the air, so a refused write keeps the typing, L37).
  Quantity, unit and the «this time» supplier are ONE meaning and always travel together, `''` included (sent apart, a
  colleague switching the unit or moving the line in the same second turned «5 buste» into 5 of the card's unit); the
  stock goes on its own. After leaving the section the busy marker waits only for writes in the air, so a refused
  change cannot block the phone's self-started reloads for good.
  Three holes of the current app's `draft.js` that this closes, each able to bring back quantities of an order another
  phone had just placed: the claims only grew (a line corrected back inside the pause, or typed to the value another
  phone had just written, came back and was re-sent with the next keystroke); whole rows were sent (a stock count
  re-asserted this phone's copy of the quantity); and the waiting save kept the DAYS map of the keystroke
  (`orders-main.js` replaces `state.days` on each snapshot, so a stamp another phone's placing deleted is written back —
  the entries map is refilled in place there, so quantities are not affected by this last one). Found driving and
  reviewing 3f-1; the current-app fixes are their own branch.

**P13.** This slice stores no personal data: the draft holds no person. Order lists (3f-7) store the sender's name — flagged
before that slice is built.

## Step 3f-2 as built — the day and placing an order

Items D3–D8, X1–X3, X5–X14 (not X4's «Send it now», 3f-3), H1–H4, L27, L38–L39, and F2 and F3. Moved to **3f-2b**, to keep
this one to a session: the suggestion hint «Suggested: N», the stock filling the suggestion and the «much more than usual»
warning (L28–L29's hint side, `suggestions`). Rules unchanged: the current app already writes `orders-history` in a
transaction and clears the draft with `deleteField`. F4 (the goods-arrived switch) is not needed by this slice.

**Shared.** In `cd1a4f99`: `archive` (the rest: the supplier record, `mergeArchives`, the send ids and their cap, the unit
conflicts, `isUnitConflict`), `sent-check` (full), `untold-changes` (`confirmedEntries` only) and `order-day-choices`
(new, F2: `weekChoices`, `hasOrderDays`).

**Data** (`561174cf`). `ordersSource.ts`: `clearDraft` (dotted paths with `deleteField`), `readRecord`, `recordOrder` (a
transaction). `draftSync.ts`: `forget` (a placed or cleared line leaves the pending claims, the baseline and the shown copy
together, so no later save can bring it back). `ordersStore.ts`: `setDay`, `checkRecords`, `place`, `clearQuantities`, and
`placing` in the snapshot. One placing, in order: send the waiting typing → record what was CONFIRMED in a transaction
(adding to the same day's record) → forget the lines locally → clear them from the shared order. After the record nothing
may say «not saved»: a refused clear is said as «recorded, but the lines are still there».

**Screens** (`8356d31f`, `31b2ae15`). The day line under a supplier's bar; `/orders/supplier/<id>/confirm`, `/orders/place-all`
(the picker) and its confirm, `/orders/clear` (the picker for «Clear quantities…»).

**Differences from the current app, on purpose (tell him):**
- P1. **Suppliers without order days, and «No supplier», get seven days to choose from** (F2): Today, Tomorrow, then the
  weekday and its date. The current app offers today only. The expected delivery is under the line.
- P2. **An order stamped for a later day is recorded under today, and the confirm screen says so** (F3: «recorded as today,
  <date>»), instead of silently.
- P3. **The confirm screen stays open on Cancel at the sent-check**, with the corrected numbers, so nothing typed is lost.
  Leaving it with corrections asks «Discard the changes?» first (P20).
- P4. **A supplier already recorded leaves the confirm screen** of a place-all that failed half-way; when nothing is left the
  screen goes back by itself.
- P5. **The same day's record is read once when the confirm screen opens**, not watched live: the note «adds to the order
  already recorded» comes from that read, and the transaction adds safely whatever happened since.
- P6. **The status messages after placing stay 8 seconds** (errors and warnings), so they can be read on a tablet across the
  bench.
- P7. **The day line scrolls away; the bar and the column names stay** (the names' `top` is the bar's measured height): stuck with them, on a
  phone it took half the screen from the rows. On the confirm screen, under 480px, a name has its own line over its box.
- P8. **Italian «a Alpine Mills»**: a supplier's name takes no article, so the preposition stays plain.
- P9. **Placing never clears a line it did not record** (found in the review of 3f-2): a line that was not on the confirm
  screen and has a quantity when the record lands — a colleague typed it, or moved it here, meanwhile — stays in the order
  for next time. The current app deletes it, recorded nowhere.
- P10. **A supplier gone while the confirm screen was open is said as «NOT recorded»** (as the current app does), never
  skipped in silence; and an autosave still in the air is answered before anything is recorded, so a refused one can never
  bring a placed line back.
- P11. **The confirm screen cannot be left while the order is being recorded**: its message («NOT recorded», «recorded, but
  the lines are still there») would go with it. The result goes back to the list by itself.

**Left as in the current app** (from the review, low): a refused day choice puts the previous day back with a write of its
own, which can land over a colleague's newer day in the same second.

**P13.** This slice stores no personal data: an order record holds suppliers, ingredients, quantities and dates.

## Step 3f-2b as built — the suggestion and the unusual quantity

Items L27 (the hint itself), L28 and L29, and X2's unusual warning. Rules unchanged: the current app already reads `orders-history`
with the same query (`date >=` the window's start), allowed by `canUse(lid, 'orders')`.

**Shared.** `suggestions` (full, paired) and `history-window` (full, paired: the live window, and the paging and History foot
that 3f-4 will use).

**Data.** `ordersSource.ts`: a fifth listener, `watchRecentHistory` — the last two calendar months, as the current app.
`orders/suggester.ts` (pure): ONE engine per snapshot of the records and the cards, kept in the store's snapshot and asked by the
row, the Stock box and the confirm screen alike. `ordersStore.ts`: a Stock reading may fill the Order box (below); a fill stamps
the day like typing, a reading alone never does (L28).

**Screens.** The line under a row's name: «Suggerito: N» in the accent ink, or — taking its place, never both (L29) — «Molto più
del solito (circa N)» in the danger ink; the Order box is described by it. The confirm screen: «di solito circa N» under the row,
the box outlined, and «Controlla che non ci sia una cifra di troppo.» once above the suppliers while a row is unusual (a status
region present from the start); all recomputed on every keystroke.

**Differences from the current app, on purpose (tell him):**
- S1. **A Stock reading never overwrites a number typed by hand** (his decision, 28 Oct 2026). It fills the Order box only when the
  box is empty or still holds the suggestion of the previous reading — so typing a reading digit by digit follows it, and a
  number typed by hand stays, with the new «Suggerito: N» beside it. The current app overwrites the Order box at every reading.
- S2. **A reading that leaves the suggestion where the box already is writes no quantity and stamps no day** (the current app
  restamps the day at every reading while a suggestion is active, even when nothing changes).
- S3. **The confirm screen checks the unit the row SHOWS** (frozen when it opened), not the live line's unit.
- S4. **The warnings are read by a screen reader with the box** (`aria-describedby`); the current app's are visual only.

**Found in the review (tell him, low):**
- A reading that brings the suggestion to 0 on a line SENT HERE from its usual supplier puts the line back there (the «goes back
  at zero» rule of L23): the row leaves the screen under the finger. The current app does the same, more often.
- «A number typed by hand is never overwritten» holds on ONE tablet: a colleague's reading typed in the second before this
  tablet's number reaches theirs still fills their empty box, and the last write wins — as with any two people typing the same line.
- Fixed in the review: a history stream that dies is said on the status line («past orders», L5); the «extra digit» line is
  announced even when the screen opens with it; the read of `orders-history` is pinned as bounded (`ordersSource.history.spec.ts`,
  as the current app's `history-bounded-read` test).

**Left as in the current app:** «Suggerito: 0» shows when the shelf already holds the usual level; a supplier ordered monthly
seldom has 4 orders in the two-month window, so it seldom gets a suggestion (his trade-off of 4 Oct 2026).

**P13.** No personal data: the records hold suppliers, ingredients, quantities and dates.

## Step 3f-3 as built — sending an order

Items X4 («Send it now») and X15–X25: the send arrow, the road chooser, the message as text or picture, WhatsApp to the chat
I choose or straight to each supplier, email, the unit check at send time, and «Order sent» (record-after-send). Rules
unchanged: sending writes nothing; recording uses 3f-2's `orders-history` write.

**Shared.** `send-chooser` (partial: leaves out `chooseAndSend`, the screen) and `order-image` (partial: the layout, the colours
and the file name; leaves out the canvas, the font and the share sheet). Neither is paired in `parity.spec.ts`; each spec runs
every test against both files and compares the ported names, constants and arity with the original. `order-text` stays paired,
with one difference on purpose (F-5, below); `odd-inputs.spec.ts` compares its message with the flat list's order set aside.

**Logic.** `orders/sendFlow.ts`: the rows of a send (the list's order, a switched-off line with a quantity included — T10), the
windows of each road (matched by supplier ID, never by name), `openWindow` (answers whether a window REALLY opened), and
`takeRoad`. ⚠️ Every window opens inside a tap: the first before `takeRoad`'s first await, each further one inside the press of
its own dialog, a picture's share inside its own «Share». `ordersStore.conflictsNow`: the unit check at send time, synchronous,
from the live window of `orders-history`, never fatal. `orders/orderImage.ts`: the canvas and the share sheet.

**Screens.** The arrow «Manda» beside the search box → «Manda l'ordine» (nothing ticked at first, «Seleziona tutti i fornitori»,
«Per fornitore» / «Lista unica») → the road chooser on the shared `Dialog` (only when more than one road is open) → «Come lo
mandi?» (photo first, where the browser can share a picture) → «Ordine mandato», the confirm screen in after-send mode, whose
Back goes to the list and records nothing. The confirm screen's «Did you send it?» has a third answer, «Invialo ora».

**Decisions of this slice (his, 28 Oct 2026):**
- A. The arrow is a button with the icon and the word «Manda» / «Send».
- B. The in-app list road («manager») stays hidden until 3f-7; an employee whose only open road is that one is told no road is
  available.
- C. (F-3) An email counts as sent only when its window really opened. To check on a real phone: some mail apps open without
  the browser reporting a window.
- D. (F-4) The chooser is built on the shared `Dialog`: role, Escape, focus trap.
- E. (F-5) «Lista unica» sorts numerically («Farina 5kg» before «Farina 25kg»), fixed in the port only; `order-text.spec.ts`
  shows the one place the two files differ.
- F. The picture is drawn in Geist, Mise 2's one bundled font (the current app draws in Manrope).

**Differences from the current app, on purpose (tell him):**
- D1. **One window per tap.** A browser lets one tap open ONE window, so the current app's «email each supplier» and «WhatsApp
  straight to each supplier» reach only the first supplier on a real phone (found in the review). Mise 2 opens the first in the
  tap, then asks «Apri la chat per B (2 di 3)» for each further one, whose own «Apri» opens it; «Salta» and «Annulla» name what
  was not sent — the same pattern as the pictures. When the browser refused every window, only «Non si è aperto niente» is
  said (no second notice naming them).
- D2. **A ticked supplier the send did not reach is named** («Non inviato, ancora da fare: …»), on the send screen as after
  «Invialo ora»; the current app drops it silently.
- D3. **Nothing opened → «Non si è aperto niente»** and no record is offered (the current app offers to record a send that
  never left).
- D4. «Invialo ora» runs in a microtask after the dialog's press, as the current app: still inside the tap.

**Found in the review and fixed:** a save ending after the confirm screen had gone stepped back through the history from
wherever the person was (found driving; the screen now moves nobody once it has gone); the send screen's button locked after
a failure; focus pulled off a correctly focused button (it now goes back to «Manda» only when it was dropped on the page); a road could be taken twice by a double press; the «not reached»
sentence lost after a unit clash; tests pinning every window to its tap, the share sheet's answers, and Escape on «Did you
send it?».

**Left open (tell him):**
- «Invialo ora» is still offered on «Ordine mandato», right after a send: a second tap sends the supplier a second copy. Hiding
  it there changes what the screen offers — his call.
- The photo road to a supplier: the share sheet does not choose the chat; two suppliers with the same name get the same dialog
  title. Showing the saved number in the dialog would tell them apart.
- The send-time unit check passes in silence before the past orders have loaded once; the confirm screen's server read still
  refuses a real clash.
- To try on the tablet and an iPhone: the real share sheet, the picture, email from a real mail app, «Invialo ora» on Safari.

**Tests.** New flaky-under-load files seen in the full app run (each passes alone): Calculator logEditors, Foodcost editor,
Pastries editor.

**P13.** No new personal data: a supplier's phone and email travel only in the `wa.me` / `mailto:` link the person taps; the
picture and the logs carry no contact.

## Step 3f-4 as built — History

Items H7–H12: the door, the bounded read with older pages from the server and the legacy record, the window of `historyDays`,
the cards with their send sections, sending again (a card or a whole day), and the editor (correct, delete). Rules unchanged:
the correction and the delete write `orders-history` as the current app does (H6).

**Shared.** `archive` becomes an ADAPTED port (no longer paired): `recordedName` takes the word for a deleted ingredient as an
argument instead of reading the language; `withCorrection`, `recordSends`, `sendSections`, `splitHistoryByAge`, `countRecords`
and `groupHistoryByDay` are ported as they are. `archive.spec.ts` runs every test against both files; `odd-inputs.spec.ts`
feeds both the same odd inputs.

**Data.** `ordersSource.getOlderHistory` (`getDocsFromServer`, never the offline cache: `date < before`, newest first, 100 a
page after a cursor), `getLegacyHistory` (the records with a `weekStart`), `rewriteRecord` (one transaction: read, decide, write
or delete). `ordersStore`: the window's start is fixed once when the page starts, so the live listener and the older pages meet
exactly; `loadOlderHistory` (a second press while a page is on its way asks for nothing; a failed page keeps what was loaded
and the retry asks for the same page); `correctRecord` / `deleteRecord`, never offline, holding `markBusy` while they write; a
record in an older page (which no listener watches) is brought in step after the write. `orders/historyEdit.ts`: the editor's
rows, the record a correction writes (`correctedRecord`), and `sameOrder`.

**Logic.** `sendFlow.recordSendRows`: the rows of a recorded order sent again (the legacy record keeps its own id and the
fallback supplier name). `useSendOrder` takes `resend: true`, which skips the same-day unit check — the order was recorded
already.

**Screens.** A gear on the order list → «Impostazioni» with one door, «Ordini passati» («Mostra gli ultimi 15 giorni») →
History: the days of the window, today first, each day with two or more orders offering «Manda tutti»; the cards collapsed,
opening on the lines (with two or more sends: «Ordine · ore 9:10», «Aggiunta · ore 11:30», «Corretto · ore …», then «Totale del
giorno»), «Manda di nuovo» and «Correggi»; the days beyond `historyDays` behind «Mostra gli ordini precedenti (n)», then «Carica
ordini più vecchi» for the pages before the live window and the legacy week («Settimana intera — tutti i fornitori»). «Manda
tutti» → «Manda oggi», the send screen's body (`SendPicker`, now shared) with nothing ticked. «Correggi» → «Correggi l’ordine»:
edits on a copy, «Salva» with a confirm, Back with edits asks to discard, «Elimina questo ordine» with a confirm; after a save or
a delete, back to History. History stays mounted under the editor and the day screen, so its open cards and loaded pages are
kept; Back steps up one level at a time and hands the focus back to what opened the screen.

**Decisions of this slice (his, 29 Oct 2026):**
- A. History's door lives in a Settings screen opened from a gear on the list — where Federico moved it in the current app
  (H7). The door reads «Ordini passati» (the title of the screen it opens).
- B. (F8) «Manda di nuovo» and «Manda tutti» use the same road chooser as the send arrow, not always WhatsApp.

**Differences from the current app, on purpose (tell him):**
- E1. ⚠️ **A correction or a delete never overwrites a colleague's order.** The current app saves the edited record WHOLE: if
  another phone added a second order to that supplier after the editor opened, the save wipes it out (and a delete deletes it).
  Mise 2 checks, inside the transaction, that the stored record is still the order the editor opened (quantities, units, stock
  and sends; a delivery answer written meanwhile does not count); otherwise nothing is written and the editor says «Questo ordine
  è cambiato mentre lo correggevi…». A record deleted meanwhile is «non c’è più», and nothing is created.
- E2. A correction that leaves every line at 0 is not saved and never deletes the record: the editor says so and points to
  «Elimina questo ordine».
- E3. Correcting and deleting need the connection (they are refused at once offline, with a message): the check of E1 must read
  the server. Sending again works offline as the send arrow does.
- E4. «Salva» with nothing changed goes back to History and writes nothing (the current app adds a «Corretto» line that
  corrects nothing).

**Implementation choices (listed for him):** «Manda di nuovo» stays pressable while a send is on its way, and a second press is
ignored; the day heading reads like the order list's day line («Oggi», «ven 9 ott 2026»), the day screen's title says it in
words («Manda oggi»); a record whose supplier is unknown takes the fallback supplier name; extra messages for «nothing to send
for that order» and «you are offline: nothing was deleted».

**Found driving and in the review, fixed:** the order list's search box shrank under 44px at 296px once the gear stood beside
«Manda» (it now takes a line of its own there); «Manda di nuovo» said nothing when the browser blocked the window (now «Non si è
aperto niente», or the supplier a road could not reach is named); History counted the phone's own empty copy as loaded (offline
it said «no orders» and an editor opened by its address bounced back — it now waits for the server's first word or records in
hand); after a delete the focus landed on the deleted card's button a moment before it vanished (History's title takes it); the
Italian «changed» message read as «another phone added the order».

**Left open (tell him):**
- Leaving History with the phone's back gesture after coming back from the editor may not give the focus back to the «Ordini
  passati» door (found in the review, not confirmed; the on-screen Back does).
- A correction and a delete are checked against the rules only through the fake source; the emulator drive wrote both through
  the real rules.
- To try on the tablet: «Manda di nuovo» on WhatsApp and email from a real phone, and History offline.

**Tests.** Flaky under load in the full app run (each passes alone): RecipesSection haccpSettings, PastriesSection days,
SuppliersSection ingredient allergens.

**P13.** No new personal data: History shows what the records already hold (suppliers, ingredients, quantities, times); a
supplier's phone and email travel only in the link the person taps.

## Step 3f-5 as built — Incoming

Items V1–V11 and F4: the debt banner and the two doors on the order list, Incoming with its groups, «È arrivato da …?»,
«Cosa è arrivato?», «Da riordinare» (put back, another supplier, resolved) and the goods-arrived switch in Settings.
⚠️ **Rules changed: deploy them BEFORE Mise 2 goes live** (three new optional keys on `config/orders`; old phones never
send them, so an early deploy is safe).

**Shared.** `deliveries` is ported as it is (`isDelivered`, `shortfall`, `expectedDeliveryOn`, `pendingDeliveries`,
`resolvedOn`, `stillToReorder`, `applyReorder`, `unansweredBefore`); `deliveries.spec.ts` runs every test against both
files (except three that read the old file's source text) and the pair is in `parity.spec.ts`. New, with no original:
`delivery-check.ts` — the switch read from `config/orders` (`deliveryCheckOf`, absent = on), the patch a flip writes
(`deliveryCheckPatch`), `turningOnForgets` and `askedAbout` (no record when off; only records from `deliveryCheckFrom`
on).

**Data.** `ordersSource`: `confirmDelivery` (an `updateDoc` of `deliveredAt`, `missing` replaced whole, `updatedAt`, as
`draft.js:367`), `resolveMissing` (a merge of `missingResolved.<id>`), `mergeOrdersConfig`. `ordersStore`:
`confirmDelivery`, `resolveMissing`, `putBack`, `orderElsewhere` (the draft line written through the same local-first draft
sync as typing, the supplier's own day stamped), `setDeliveryCheck`; every outcome is `saved | refused | failed` or
`applied | skipped | gone`. Rules: `deliveryCheck` (bool), `deliveryCheckFrom` and `deliveryCheckOffOn` (a plain
`YYYY-MM-DD`) join the `config/orders` whitelist under the existing owner-or-manager write; cases in
`tests/rules/firestore-rules-check.mjs` (employee refused, manager and owner allowed, other venue refused, bad values
refused).

**Screens.** On the order list, under the day: the debt banner («1 ordine di prima di questa settimana»), then two doors,
«In arrivo» (its count of orders to confirm) and «Da riordinare (n)». «In arrivo» → the groups «Di prima di questa
settimana», «In ritardo», «Previsti oggi», «In arrivo», each order a row with its supplier and expected day; a tap asks «È
arrivato da …?» (all arrived / something missing). «Manca qualcosa» → «Cosa è arrivato?»: every line ticked as arrived,
untick what did not come, Save in the header; Back with changes asks to discard. «Da riordinare» → one card per missing
line, newest first: «Rimetti nell’ordine di …», «Ordina da un altro fornitore» (a chooser of the other active suppliers)
and «Risolto» (asks first). Settings gains «Controlla la merce arrivata» with its sentence; an employee sees it locked
with «Solo un titolare o un manager può cambiarlo.».

**Decisions of this slice (his, 29 Oct 2026 — F4):** per venue; owner or manager only (shown to everybody, locked for
employees); off hides the Incoming door and count, the debt banner, «Da riordinare» and (from 3f-8) the kiosk's arriving
lines; nothing is deleted.
- Taken for him (recommended option): turned back on, only orders from that day on are asked about (`deliveryCheckFrom`),
  and the switch asks first «Riattivare il controllo? — Gli ordini fatti prima di oggi non verranno più chiesti». ⚠️ But
  turned off and on again **the same day** (a slip of the finger) it forgets nothing and asks nothing: the day it went
  off is kept in `deliveryCheckOffOn`, and the old `deliveryCheckFrom` stays.
- Taken for him: «Da riordinare» is not reset by the switch. The lines somebody already said did not arrive are facts, not
  questions, so turned back on they are all there again; only the questions («È arrivato?», the debt) start from today.

**Differences from the current app, on purpose (tell him):**
- D1. The debt is a group of its own at the top of «In arrivo» («Di prima di questa settimana»), answered one order at a
  time like the others, instead of a chain of dialogs opened from the banner.
- D2. Escape on «È arrivato da …?» answers nothing.
- D3. Save on «Cosa è arrivato?» does not ask a second time (P20 exception, stated): the screen itself is the question,
  and it already took a tap per missing line.
- D4. «Rimetti» and «Ordina da un altro fornitore» stamp the supplier's own order day on the draft line, as typing does.
- D5. A put back that the rules refuse stays on the phone like refused typing (the draft's usual retry), never lost.
- D6. A double tap on «Rimetti» never puts back the next card: every card ignores a press for 600 ms after an action.
- D7. «Tutto arrivato» answers for the order as it is now: if a second order merged in while the question was open and
  brought «did not arrive» marks, it goes to «Cosa è arrivato?» instead of erasing them (V4, now also mid-question).
- D8. A day with a year writes the year in digits («2026», never «2.026») — fixed in `dayWords` for every screen.

**Left open (tell him):**
- ⚠️ **Coexistence:** the current app and its kiosk do not know the switch. While both apps run side by side, a venue
  that turns the check off in Mise 2 still sees «In arrivo» and the debt in the current app. The kiosk's arriving lines
  are built in 3f-8 (`kiosk-lines`), which must honour `deliveryCheck`.
- When another phone turns the switch off while a «Cosa è arrivato?» is open, the screen closes and the unsaved ticks are
  dropped (accepted: the check is off).
- A «Cosa è arrivato?» Save overwrites an answer a colleague gave meanwhile — exactly as the current app does.
- «Previsto Oggi» keeps the capital O of the current app's string.
- To try on the tablet: the whole flow with real deliveries, and the switch from an employee's account.

**P13.** No new personal data: who answered is not recorded; the three new keys are days and a yes/no.

## Step 3f-6 as built — reminders and the bell

Items R1–R13. Rules unchanged: everything is worked out from what Orders already reads (suppliers, ingredients, the draft, the
live window of the records); no new collection, no new field, no new read.

**Shared.** Paired full ports: `reminders` (`placedOn`, `suppliersStillToOrder`, `todayOrders`, `pendingSuppliers`),
`untold-changes` (now whole: `askedToday`, `orderedToday`, `untoldChanges` beside `confirmedEntries`), `alert-dismissal`
(the storage is an argument) and `holidays-it`. Adapted, not paired: `holidays` keeps no module state and reads no storage —
the UK list is an argument (default: the built-in list, now 2025–2028 as gov.uk publishes it, finding F-8), with
`ukDatesFromFeed` for the download; `notifications` ports only `computeAlerts` and `isReminderDue`, and `computeAlerts`
returns DATA (`order` lines with the next delivery, `holiday` with its day and how far, `conflict` with the supplier and the
day) — the words are the app's (finding F-6).

**Data.** `ukHolidays.ts`: the UK list = the phone's copy (`uk-bank-holidays`, the SAME key as the current app, kept across a
venue switch) joined with the built-in one; gov.uk is asked only by a UK venue and at most once a day (`uk-bank-holidays-fetched`),
a failed or empty answer keeps the copy and is not counted. `calendarNotices.ts`: the notices put away
(`orders-alerts-dismissed`, pruned by the date each is about), and the browser notification raised once per notice, only for
the ones still open (F-7), through the service worker registration when one controls the page (Chrome for Android refuses
`new Notification()`), else the constructor. `ordersStore.setDay` now answers whether the day was saved.

**Screens.** «Ordina oggi» above the delivery doors: the suppliers whose order day is today, ticked once recorded, the others
buttons that open their order; «Gli ordini di oggi sono tutti fatti» when every one is done; nothing before the records have
arrived. The bell on the Orders title line (on a phone only on the list; on the split on every screen) with its number, opening
a panel at the top of the list (not a dialog; Escape gives the focus back to the bell): the orders not placed, the untold
blocks, the calendar notices — closeable with «L’ho letto», then the pill «Rivedi gli avvisi» — or «Nessun avviso al momento.».
Settings gains «Avvisi (questo telefono)» with the four states of the browser permission.

**Differences from the current app, on purpose (tell him):**
- G1. Every word of a calendar notice in the reader's language, the date spelled whole («Fra 2 giorni è festivo (domenica 1
  novembre)»): the current app pours «tomorrow», «Sunday» and «2026-11-01» into Italian sentences (F-6).
- G2. A notice put away raises no browser notification (F-7).
- G3. The UK built-in list reaches 2028 (F-8).
- G4. Notifications through the service worker: on the lab tablet the current app's never appear. ⚠️ Not provable headless —
  to try on the tablet once Mise 2 runs under its service worker.
- G5. gov.uk at most once a day, not on every opening.
- G6. The bell sits on the title line, not among the search, send and gear buttons: there it pushed the gear onto a second line
  and cut the search box on a 360px phone.
- G7. The pending banner is latched once per OPENING of Orders (the current app: once per page load — the same moment, in a
  single-page app), then follows the data: «È di oggi» hides it at once, a refused save brings it back by itself.
- G8. «Effettuato ieri» opens the usual confirm screen filed under that day, without «did you send it?» (as the current app).
- G9. The untold blocks compare only with today's RECORD until the order lists arrive (3f-7): `requests: []`, and no «Rimanda
  la lista» button yet.

**After the review (opus):**
- The pending banners are latched only once the SERVER has answered for the suppliers, the ingredients and the draft
  (`serverSeen`): the first snapshot is often the phone's copy, which may still hold an order another phone placed this
  morning. Offline, or after 5 s, the copy is used.
- «Effettuato ieri» is asked again when the screen opens and at the tap (`stillPendingOn`): an order restamped, placed or
  cleared meanwhile opens the usual screen, or at the tap records nothing and says «Quest’ordine è cambiato nel frattempo».
  «Scarta» checks the same after its question.
- A switched-off line with a quantity counts in the pending banners and the untold blocks, as it does when recording (T10).
- On the split, «Effettuato ieri» beside an open supplier walks back to the list after recording instead of pushing it again.
- The focus: a pressed banner button, «L’ho letto» and the pill leave it on the panel; Back from the confirm screen gives it to
  «Effettuato …», or to the supplier's row once the order is recorded; the bell names the panel only while it is open.
- Put-away notices are joined with the ones on screen, so storage emptied meanwhile never reopens one; a notification the
  service worker refuses goes through the page, and one never raised is tried again.
- Noted: «Scarta» clears the quantities only — the stock readings stay, as the current app's «clear». A browser notification is
  raised once per notice per app session (a reload raises the still-open ones again, as the current app on every page load).

**Left open (tell him):**
- The browser notification for «order to place today» belongs to the Home (3g), as in the current app; the Settings sentence
  already mentions it.
- ⚠️ Mise 2's CSP (owed before the switch) must allow `https://www.gov.uk` in `connect-src`.
- At 296px the gear of the list head goes to a second line, as it already did before this slice.
- To try on the tablet: notifications (permission, the popup), the bell on a real finger.

**P13.** No new personal data: the notices are worked out on the phone; the two new phone keys hold public dates and keys of
notices.

## List copy as built

The current app's PR #433 (`js/orders/list-copy.js`), ported: the supplier list is drawn at once from this phone's own copy, and
everything else waits for the live data. `shared/src/list-copy.ts` (the copy's shape, the same in both apps), `useListCopy.ts`
(reads it once, writes it), `OrdersSection.tsx` (`earlyLens`, the hold), `OrdersList.tsx` (draws `earlyLens ?? lens`).

**The copy.** Key `orders-list-copy`, version 1, `{ v, lid, suppliers, ingredients }`, the same as the current app, so one
person's two apps share it. Only the fields the list draws: a supplier's id, name, short name, category, delivery days, order days
and active; an ingredient's id, name, supplier, kind and active (`shared/src/list-copy.ts` is the whitelist). No price, contact, allergen or pack list. A copy of another venue, of another
version or that cannot be read is no copy. ⚠️ The key is NOT under `KEEP_PREFIXES`, on purpose: it holds one venue's names, so
sign-out and a venue switch wipe it (`list-copy.spec.ts` pins this through both files' `keysToClear`). The keep-list says what
survives; `docs/architecture.md`, «One localStorage», says why.

**Behaviours that must not be lost:**
- CP1. On the copy nothing can be typed, sent or recorded: EVERY road to a supplier's screen goes through the hold (a row, an
  «Order today» chip, the notices panel). The address does not change, so no quantity box, items list or settings page can appear
  from an old list. A screen opened BY ITS ADDRESS still waits behind `Detail`'s `ready` gate.
- CP2. Shut while on the copy: the gear, the row's list icon, Incoming and To re-order. A shut door says the wait and leaves a held
  tap alone; the last supplier tapped wins. Send, record all and clear are not even drawn until the live lists are in. ⚠️ The order
  lists, the summary and the view switch are shut in the current app and do not exist here yet: when they arrive (3f-7 and after)
  they go through `whenLive` too.
- CP3. The ingredient card cannot open from the copy. The alerts and the re-order list's «put back» read nothing from it: only the
  live lens feeds them, so a banner never comes from an old list.
- CP4. A held tap opens the supplier by itself once everything is live. It is dropped if the person moved to another tab or a list,
  when a stream fails, when the notices panel opens, and when the search box takes the focus or changes. A supplier gone from the
  live list opens nothing.
- CP5. A failed suppliers, ingredients or draft stream removes the copy from the screen at once, even while the others are on their
  way: no live list will ever replace an old one that looks real. The status line says what happened. (A failed history or config
  stream leaves it: neither feeds the rows.)
- CP6. The copy waits for the FIRST WORD about `config/orders`, and that listener starts FIRST. The venue's supplier order and
  favourites live there, not in the copy (T14, O4). Measured before this rule: the document landed about a second after the first
  paint and the rows reordered under the finger. Measured after it, on the real tablet: no reorder in 14 of 14 runs. Any word will do
  (`configAnswered`, not `configLoaded`): a refusal, or «none» from this phone's own database, so a venue that never set an order
  gets the copy too, offline as well. A document created on another device since this phone last saw it can still reorder the rows
  once; rare, and no worse than the wait.
- CP7. A copy with only switched-off suppliers paints nothing, so «No suppliers yet» never flashes.
- CP8. The wait («Just a moment: loading the latest data.») is the status message, over the content, not a line above the list: a
  line appearing on the first tap pushes every row down, so a second tap lands on another supplier, and on a list scrolled down it
  would be out of sight. It leaves the moment the live lists land, and for good on leaving the screen. Every tap says it again and
  it stays up to a minute, so offline a door tapped later is never a dead button.
- CP9. The copy is written only after the SERVER has answered for suppliers and ingredients, and not during a venue switch: a list
  from this phone's own database could be old, and half a switch could write one venue's names under the other's key.

**Differences from the current app, on purpose (tell him):**
- H1. The rows wait for `config/orders` (CP6). The current app keeps `orders-config` in its storage (M11) and has no reorder to
  fear; Mise 2 has no such copy (T14), so its list comes a little later than it could.
- H2. The wait is said over the content (CP8). The current app's line sits above the list.
- H3. A held tap is also dropped on touching the search box (CP4).
- H4. Writes only after the server's answer and not during a venue switch (CP9). The current app has both weaknesses: worth its
  own small fix there.

**Measured** on the lab tablet (SM-T550, Chrome 101, 1 Nov 2026) against a separate emulator with 302 ingredients, 31 suppliers and
the venue's own supplier order; builds interleaved, 7 rounds each, medians in ms; the person taps the third row the moment the list
shows. 0 page errors.

| | Cold reload, before | Cold reload, after | Re-entry, before | Re-entry, after |
|---|---|---|---|---|
| List on screen, tappable | 7435 | **2711** | 4744 | **404** |
| Live lists landed | 7435 | 8378 | 4744 | 5361 |
| Quantity boxes of the tapped supplier | 8249 | 8966 | 5660 | 5854 |

⚠️ The price, in plain words: the list is about 4.7 s earlier from cold and 4.3 s earlier on re-entry, and the boxes about 0.7 s
later from cold and 0.2 s later on re-entry, most likely because the list is drawn twice (five more long tasks from cold: 25 against 20; a run with nobody tapping, on the PC only, was too noisy to settle it). The
tapped supplier opened by itself in all 14 runs. Those numbers are from just before #437 and #443 (the invoice reader, the stocktake) came in, neither of which touches Orders.

**Keeping the listeners alive across sections: measured, not built, not agreed.** Documents the server sends for Orders, on the
tablet against the emulator: a page load 363; each re-entry 361, whether away for 2, 10 or 60 s, or away during 20 draft saves by
another device (362); staying inside during those 20 saves, 20. ⚠️ The emulator resends everything on re-entry. Firestore's own
documents say a listener back within 30 minutes is charged only for what changed, and one away for longer as a new query, so
361 is what a long absence costs and not a short one; this cannot be measured on the emulator. Keeping them alive would cost one
read per change of those lists while in other sections, and would save up to 361 per return after 30 minutes. It is the only thing
left that would bring the BOXES forward on re-entry (5.9 s today); the risk is a store that lives on outside its section (today
started on mount, stopped on unmount, P14).

**Left open (tell him):**
- Driven on the real tablet: the seven rounds above (the tap held and opened by itself, no reorder, no page errors, the copy's fields
  read back from storage). The tablet then dropped off USB, so the rest was driven in Edge on this PC, slowed 6×: the wait said over the content without moving a row (also at 360 and 296 px, no sideways scroll), the gear saying it and leaving the hold alone, a quantity typed after the supplier opened by itself and still there after a reload, a held tap dropped on moving to another tab and on pressing the search box, a venue with no `config/orders` getting the copy first with the real SDK, 0 page errors. Still to see on the real tablet: those same steps, by finger.
- `list-copy.spec.ts`'s comparison with the original runs only once #433 is in this stack, since `js/orders/list-copy.js` is not on
  this branch yet; the two were compared by hand and they match.
- The hold has no end of its own: a device back online after a long time opens the supplier tapped long before. Offline with no
  cached draft it waits indefinitely, no worse than «Loading…».
- A bookmark to `/orders/incoming` on the split, where the cached `config/orders` says deliveries on and the server then says off:
  the redirect drops a held tap silently.
- On the split, reloading on a delivery record that is gone, with a door tapped on the copy: the wait's clearing can take away «order
  gone» in the same instant, so the person lands on Incoming without the explanation.
- The held row's `opacity: 0.6` copies the current app; short-lived, its contrast not measured.
- A hand-altered copy: the field types are not validated, so an odd `deliveryDays` could throw inside the section's boundary.

**P13.** No new kind of data, and nothing personal: names of suppliers and ingredients already on this phone, wiped on sign-out and
on a venue switch.

## Step 3f-7 as built — order lists

**What it is.** The door «Liste d'ordine» with the count of lists still to place; the lists (waiting first, older than 15 days behind
a button that says how many); one list with its ticks, the note, «adesso in lista: n», «ordinati: n», «Finito», «Segna come ordinato —
fornitore» (the confirm screen, then back to this list) and Delete for an owner or a manager; the road «A chi gestisce il locale» with
the away warning; «Rimanda la lista» for an employee in the bell's panel; «chiesti: n» on the confirm screen; «Non far suonare questo
telefono» in Settings. Port: `order-request-model` in full. No rule changed, and no new key on any saved shape.

**His decisions (3 Nov 2026, P13).**
- H1. No name on the roster: «Qualcuno», never an email. Mise 2 stores `fromName: ''` and each reader sees the word in their language.
  The roster read for the warning drops the address too, so no address can reach that screen. A list stored by the current app with an
  address in `fromName` also reads «Qualcuno» (`senderOf`, anything with an @): the same decision applied to what is already there.
- H2. Order lists are kept 3 months (F9). The clean-up is a separate S task and is not built: until it is, nothing is deleted. Up to the
  last 120 are reachable through «Mostra le liste più vecchie».

**Differences from the current app, for him to hear.**
- H3. The mute switch is OFF and DISABLED on a phone with no alert token, with a line saying there is nothing to silence (the current
  app shows a live switch that does nothing).
- H4. A bad connection. «Invio…» appears at the tap; who is away and the sender's name each get 3 seconds, so neither can hold a send;
  a list the server has not answered within 5 seconds says «Partirà quando torna la connessione» and goes back to the Orders list. Driven
  with a phone that believes it is connected: 8 seconds, and the list arrives once when the signal is back. It was 14 seconds of silence
  and a screen waiting for ever before review.
- H5. Back during a send stops what has not left: nothing is written, and sending again makes one list. What has left is still said,
  wherever the person has gone.
- H6. Delete does not wait for the server: the screen steps back at once; a refusal is said on the lists, and the list returns there.
- H7. The name is read when the send screen opens (`prepareSender`), one document read more for each opening (P14: negligible).
- H8. The empty-state hint names the road the chooser really shows, «A chi gestisce il locale»; the current app says «Manda al manager».

**Words written here (no original).** `ord.request.queued`, `ord.request.tooMany`, `ord.mute.noPhone`, `ord.live.lists`,
`ord.request.ordered` (from `orders.untold.ordered`).

**Taken for him, easy to change.**
- H9. A venue with lists switched off may see the door for a moment on a cold start, before config/orders answers: the door does not wait,
  because a door that appears late moves the whole list under the finger. Only a venue with lists off can see it.
- H10. Coming back from the confirm screen the older lists are folded again; the choice lives while the lists screen does.
- H11. After «Segna come ordinato» the focus lands on the list's title, not on the button that opened the confirm screen.

**Known and left.**
- A refusal arriving after «Partirà quando torna la connessione» reaches only the console (it takes a real refusal, such as access
  removed meanwhile). The order itself stays in the shared order.
- Somebody WITH a name, sending for the first time from a phone with no signal, goes out as «Qualcuno» for good, because the rules never
  let a list's name change. Their next list carries the name.
- A venue with no list at all, opening with no signal, gets the «nobody was told» blocks only once the server answers.
- `order-sent` (the usage statistic): DONE 13 Nov 2026 (port-owed item 47), once per recorded supplier from `PlaceConfirmScreen`;
  `order-request` was already in.
- On the split, one list open and a supplier tapped on the left, Back may land on the lists rather than on that list (suspected, the
  same shape as History's editor).
- For step 3g: the Home's badge (30 days) and a push tap landing on the lists. For step 3f-8: the `orderLists` switch itself.

**Driven.** 279/279 on a private emulator (`algprobe/mise-drive/drive-mise2-orders-7.mjs <base> <cdp-port> <fs-port> <auth-port>`): the
owner at 1024, 360 and 296 in Italian and in English, an employee with an empty roster row at 360, then OFFLINE and NOSIGNAL at 360. axe
clean, targets, no sideways scroll, one main and one h1, no permission error, at every step. **Not driven:** the real tablet (touch on the
ticks), keyboard alone end to end, and the empty and refused states, which only the specs cover.

**P13.** Lists carry the sender's uid and name, or no name, never an address (H1). `fcm-tokens/<token>.muteOrderRequests` is a yes/no about
a phone, already written by the current app. Nothing new is kept on the phone: `push-token` and `push-mute-order-requests` are the
current app's keys, outside `KEEP_PREFIXES`.

## History beside the gear (3 Nov 2026, his decision) — as built

Federico wrote from the tablet that he could not find the order history, and asked for it in Orders beside Settings.

**A difference from the current app (H7), asked by him.** The door left the Settings and sits on the list, beside the gear: the
current app keeps it inside Settings («Ordini passati»). The current app was not changed.

**Choices made for him, to tell him.**
- The word is «Storico» / «History», on the door and on the screen title alike: one dictionary key, so they cannot drift apart
  again. It was «Ordini passati» / «Past orders».
- The door has its word as well as its icon, unlike the gear: being found is its whole purpose.
- It MOVED rather than being doubled: Settings no longer holds it, and Back from History goes to the list, the focus on the door.
- The line «Mostra gli ultimi N giorni» under the old door is gone with it. The setting itself is not touched: `historyDays` still
  decides the window, and its field arrives with 3f-8.
- History and the gear are one block that wraps together. Loose, on the tablet column the gear fell alone onto a row of its own
  and the search box shrank to «Cerca u». On that column, and on a phone, the block has its own row and «Storico» fills it.

- While the list draws from the local copy, an empty place the size of «Manda» stands where it will appear (`.sendPlace`): arriving
  with the live data it would otherwise push the block onto a new row and every supplier 56px down, just as a finger lands.
- A visit through the door starts at the top of History. On the split, tapped from History's editor or day screen, the door is one
  step up, like their Back, so the next Back reaches the list at once.

**Driven:** `algprobe/mise-drive/drive-mise2-history-door.mjs` (owner IT 1280/1024/768/360/296, owner EN 1024/360/296, employee 360).
Not driven on the real tablet: no new CSS or JS feature is involved.

## Step 3f-8a — Settings and the kiosk lines (5 Nov 2026, plan agreed by him)

Slice 3f-8 as listed above is L, so it is split: **3f-8a** (this one) is Orders → Settings in full and the kiosk feed; **3f-8b**
(next) is the flat view and its swap (L17), the summary (L19), the tablet money (L20), the sticky head (L21), the supplier name as a
door to its card and the add / edit ingredient doors (L30).

**Items:** M1–M8, M10 (writes), M14 (the feed), F5. Port: `kiosk-lines` (full, paired). Data: `ordersStore.saveSetting` (one merge into
`config/orders` per change, decided by `orders/settingsPatch.ts`) and `ordersStore.kioskSections()` (`orders/kioskFeed.ts`). **No rule
changed**: every key is already whitelisted and typed under `config/orders` (`canManage`).

**Settings, top to bottom** (the current app's order; the two cards Mise 2 already had stay):
1. Order lists (owner/manager only): the switch; off refused while lists are an employee's only road (M6).
2. The order screen: «Show the Stock box» for everybody, locked for employees with «Only an owner or a manager can change this.»
   (M3, F5); the door «Supplier order» (owner/manager only) to `/orders/settings/supplier-order` (M8).
3. The working week (owner/manager only): a select of the short weekday names (M5).
4. How orders may be sent (owner/manager only): one switch per road, the manager road only while lists are on, the last road cannot
   be closed (said), the line about email opening the mail app (M6).
5. Check deliveries (3f-5, unchanged).
6. Alerts (this phone): notices and «Do not buzz this phone about order lists» (M7, 3f-6/3f-7, unchanged).
7. History: «Days of past orders shown in History», 1–365, saved on leaving the box, locked for employees (M4, F5).

**His choices (5 Nov 2026), taken with the recommendation:**
- A. The supplier order is saved at each move, like every other control on this screen and like the current app (no Save button).
- B. An employee does not see the sections for whoever runs the place (lists, week, roads, supplier order), as in the current app;
  the Stock box and the days of History are shown locked.
- C. No «Help» door in Settings (M9): the «?» help is the shell's, for every screen (F7), its own step.

**Differences from the current app:**
- S1. An empty or out-of-range «Days of past orders» is refused AND said; the current app puts the stored number back in silence.
- S2. The kiosk's «arriving» line honours the goods-arrived switch (F4 (c)): off, none; back on, only the orders recorded from that
  day (`askedAbout`), the same records Incoming reads. «To order today» reads every record, as today.
- S3. No Help door (choice C).

## Step 3f-8a as built

**What it is.** Orders → Settings in the agreed order (above), every control off until `config/orders` has arrived, saving on the
tap with «Salvato ✓» beside itself, following the data (a refusal leaves it as stored); the screen «Ordine dei fornitori» at
`/orders/settings/supplier-order` (`SupplierSequenceScreen.tsx`: React Aria drag by touch, mouse or keyboard, ArrowUp/ArrowDown on a
grip, each move saved at once, «Salvataggio…» then «Salvato ✓»); the kiosk feed (`ordersStore.kioskSections()`, `kioskFeed.ts`). Port:
`kiosk-lines` in full, paired. No rule changed and no new key.

**Taken for him, easy to change.**
- S4. «Accese: …» under the lists switch says «il pulsante «Liste d’ordine» è in cima a Ordini»: the current app's «nella fascia verde»
  names a bar Mise 2 does not have.
- S5. The section titles are h3 under the bar's h2 («Impostazioni»), the notices block an h4, as in the Suppliers and Calculator settings.
- S6. «Controlla la merce arrivata» also shows «Salvato ✓» now, like every other control of the screen.
- S7. Back from «Ordine dei fornitori» gives the focus back to its door; the title of Settings is focused only when opened from the list.
- S8. An employee who types the supplier-order address is sent back to Settings.

**Fixed after the review.**
- A failed supplier-order save puts the list back and says so on the status line, not in a dialog: a modal opened over the grid being
  re-ordered looped for ever in the specs (React Aria hiding the page behind it), and the status line also outlives Back.
- The suppliers not on the list (switched off) keep their place in the stored order: a move writes the shown ones first, then the others.
- A move that changes nothing writes nothing; one supplier alone has no grip; «Nessun fornitore» waits for the suppliers to arrive.
- Two switches tapped before the first write has come back are judged one on top of the other (`withPatch`), so two quick road closes
  cannot shut the last road between them.
- The days box shows the stored number again after any write that was not kept (refused, offline, by the rules) and on leaving it untouched.
- `kioskSections()` answers null until the suppliers, the records and `config/orders` have all arrived, so the kiosk never draws «nothing
  today» from a half-loaded store.

**Known and left.**
- Offline, a setting is laid over the screen at once by Firestore and «Salvato ✓» waits for the server, as the goods-arrived switch.
- The kiosk that draws the lines is step 3g; `kioskSections()` has no caller yet.
- Not driven: the real tablet (drag by a finger), OFFLINE.

**Driven.** 107/107 on a private emulator (`algprobe/mise-drive/drive-mise2-orders-8.mjs <base> <cdp-port> <fs-port> <auth-port>`,
ONLY=IT1024,…,STAFF): the owner in Italian and English at 1024, 360 and 296 (writes at IT 360 and EN 1024: Stock, week, a road, the days
of History good and refused, lists as the only road, the last road, lists off and on, a supplier moved by the keyboard), the employee at
360 (locked rows described, no boss sections, the address refused). axe clean, targets, nothing clipped, no sideways scroll, one main,
one h1, no console error, at every screen; config/orders put back at the end. Again 107/107 after the review fixes, plus 14/14 for a
REFUSED move (`drive-mise2-orders-8-refused.mjs`, same arguments): the owner opens «Ordine dei fornitori», becomes an employee in the
database while the screen still thinks owner, moves a supplier by the keyboard; the status line says it, no dialog, the list goes back,
nothing written, the page answers, Back works, in Italian at 360 and English at 1024; the role put back.

## Step 3f-8b — the flat view and the doors to the cards (6 Nov 2026, plan agreed by him)

The rest of slice 3f-8 is split again: **3f-8b** (this one) is the flat view and the doors; **3f-8c** (next, its own plan) is the
summary (L19) and the money (L20), the slice where Orders starts reading prices, only for whoever may.

**Items:** L17 (the flat view and its swap), L18 (its «only what I am ordering», frozen), L21 (the sticky head over it), L30 (add / edit /
delete an ingredient from Orders) and N1, new in Mise 2: the supplier's name on its order screen is a door to its screen in «Ingredients &
suppliers». **No rule changed, no new read.**

**His choice (6 Nov 2026): doors «A».** Every door opens the REAL screen of «Ingredients & suppliers» (`/suppliers/ingredient/<id>`,
`/suppliers/ingredient/new?supplier=<id>`, `/suppliers/supplier/<id>`), as the recipe's door to Food cost does; Back, a Save or a delete
there is the browser's Back, which lands on the same Orders screen with the focus on the door that was pressed and the scroll where it
was. Typing in the order is safe: leaving the section sends it at once (O2). The card already cleans the order's line of an ingredient it
deletes and freezes the unit of a typed line whose order unit it changes (`suppliersStore.ts`). The doors are drawn only where
`mayEditRecords` says yes, which is the very gate of the Suppliers section (`session/visibility.ts`), so a door never bounces.

**Taken for him (6 Nov 2026, told in the plan):**
- F-1. On the split the flat view takes the whole width (no detail pane): the rows need the room for their boxes.
- F-2. «Not in use» lines are in the flat view too, in a folded group at the foot that opens by itself when one of them has a quantity,
  as on a supplier's screen (O1). The current app leaves them out.
- F-3. The flat view is its own address, `/orders/ingredients`, at the list's level (the swap REPLACES the entry, so Back does not walk
  through views), so it survives a trip to a card and back. Opening Orders still lands on «by supplier» (the view is not remembered, L17).
- F-4. The flat view shows the head and the rows only: the notices panel, «Order today», the debt doors and «Order lists» stay on the
  supplier view, one tap away.
- F-5. The letter dividers stick under the head and the column names while their letter's rows scroll.

## Step 3f-8b as built

**What it is.** The flat view at `/orders/ingredients`: every line A→Z across suppliers (`flatRows`), each row naming its supplier and
drawn by the same `OrderLine` (edits go to the supplier the line is ordered from NOW), letter dividers, the column names and the letters
sticking under the search head (L21: measured heights set inline), «Not in use» folded at the foot, the All / Ordering radiogroup with the
frozen set (L18), the count line in four whole phrases. The swap button («Ingredienti» / «Fornitori») names the other view and replaces
the entry. The doors: the ingredient's name on a row (supplier screen, «Not in use», flat view), «+» in the supplier screen's bar and the
supplier's name in its title, each a push into «Ingredients & suppliers» with a state from `shared/records-link`; Back from there lands on
the same Orders entry with the focus on the door, the scroll back and the flat view's search and frozen set back (`cardTrip.ts`, tied to
the history entry). Drawn only where `mayEditRecords` says yes. No rule changed, no new read, no new key.

**Taken for him, easy to change (besides F-1…F-5 above).**
- B1. The head on every width: the words row («Manda», the swap, «Storico») above, scrolling away on a phone; only the search box, the
  gear and the All / Ordering filter stick. At 296 the words take two lines. (Before this slice the gear was at the end of one line; with
  the swap added it no longer fitted a phone.)
- B2. On the tablet, a screen opened from the flat view (History, Send, Settings) sits beside it, and the flat view keeps its search, its
  filter and its place (which list is in the column is written in the history entry, `column`, so it survives a trip to a card and a
  reload). The swap is offered only at the list level: while a screen is open beside the list its place is kept empty, and Back closes
  the screen first. The bell works from the flat view too.
- B3. The supplier's name in the bar shows a small arrow and is read as «Scheda di {supplier} in Ingredienti e fornitori»; on «Senza
  fornitore» there is no title door and «+» reads «Aggiungi un ingrediente senza fornitore».
- B4. Each order row is about 8px taller: the name's tap area grew to 44px without covering the line under it.

**Fixed after the review.** The head off the edge of a 296px phone (the gear and «Storico» out of sight: a sideways overflow inside the
shell's `main`, which the driver did not measure — it does now); the flat view losing its search and place on the tablet when a screen
opened beside it; a swap from an open screen leaving a duplicate entry (first fixed by stepping back, which a second review found could
stay armed after a «discard changes?» Cancel: replaced by offering the swap only at the list level); the bell dead on the tablet with the
flat view in the column; the words row growing 48px on a phone when the live data arrived; a long one-word supplier name not breaking in the title door; the
supplier row and the title door having the same name on the split; a trip replayed on a later visit to the same address; «N of M in this
order» counting lines of a stopped supplier; two layout values added as design tokens; the caption covering the bottom of the name's tap
area.

**Known and left.**
- Inside «Ingredients & suppliers» on the split, picking another supplier or «New» beside a card opened from Orders replaces the entry (the
  existing pattern there): that screen's own Back then goes to the Suppliers list; the browser's Back still returns to Orders.
- Found while driving, NOT this slice: on the ingredient card at 296px the fold headers «Elenco ingredienti da compilare», «Allergeni
  dichiarato», «Valori nutrizionali Completi» are cut (step 3e code, unchanged here).
- Not driven: the real tablet (finger taps on the doors), OFFLINE (a door opened offline: the card's own offline behaviour), EMPTY venue.

## Step 3f-8c — the summary and the money (6 Nov 2026, plan agreed by him)

The last part of slice 3f-8: **L19** (the summary) and **L20** (the order's money). The first slice where Orders reads prices.

**What the current app does, read again** (L19 as written above says «every filled line grouped by supplier»; the code is per supplier):
the summary is ONE supplier's current order, read-only (`order-summary.js` `supplierSummary`, drawn by `order-summary-view.js`), with
exactly the lines of the message the supplier receives (`orderedItems` + `summaryLines` of `order-text.js`). Two doors: the bar at the
foot of the supplier's screen, on every width, always shown, also with 0 items («N articoli nell’ordine · Riepilogo», his words of 3 Oct
2026: «così posso vedere tutto quello che ho selezionato senza tornare indietro»), and on a tablet a clipboard button on each supplier
row of the list, only while that supplier has quantities. The money, only for whoever may read prices (the read of `ingredient-prices`
SUCCEEDED, never from an empty map): in the summary, on every width, a cost line under each line («4 × 45,00 € = 180,00 € · IVA 4%»,
«nessun prezzo», «IVA non indicata») and the totals box (Net, one line per VAT rate, Order total, the warnings when a price or a rate is
missing; «nothing priced» instead of a zero); on the supplier's screen, tablet only, the totals box alone above «Order placed» (his
words of 28 Sep 2026: «devo vedere solo il totale alla fine»). The flat view and History show no money.

**Who reads prices.** `firestore.rules` `ingredient-prices`: `allow read: if cardAccess(lid, 'foodcost', 'foodcost') != 'none'` — an owner
or a manager, an employee only where the venue showed them Food cost. Mise 2 asks the same question on the phone (UX only, P2):
`visibleSectionIds(location, canManage).has('foodcost')`. Only then does Orders open a listener on `ingredient-prices`; for anybody else
NOTHING is read, and no money, no «no price», is drawn. A refused or failed read is «not readable» and draws no money either. No rule
changed. ⚠️ When main (with the partial owners and the `prices` pseudo-card) is merged into the stack, this gate must follow the rule
there (`cardAccess(lid, 'prices', 'prices')`): until then a kitchen owner would only miss the money, never see money they may not.

**His choices (6 Nov 2026), all four with the recommendation:**
- C1. On the supplier's screen the door «Riepilogo (N)» sits in the bar at the top, which sticks while the rows scroll, so it is always
  in reach (Mise 2 has no bar stuck at the foot of a phone: it took the rows' room). Shown also with 0 items.
- C2. On the split, each supplier row of the list has the summary button while that supplier has quantities, as today; the summary opens
  in the right-hand pane beside the list. Not on a phone's rows (as today).
- C3. The money in the summary is shown on every width to whoever may read prices, as today.
- C4. On the supplier's screen only the totals box, above «Order placed», only on the split (from 1000px), only for whoever may read
  prices, as today. No money in the flat view.

**Technical (taken with the recommendation).**
- The summary is its own address one level down: `/orders/supplier/<id>/summary`. Back steps up to where it was opened from (the
  supplier's screen, or the list on the split); nothing typed is lost (the draft lives in the store). Read-only: it writes nothing.
- Port `order-summary` (full, paired) — the same selection and lines as the message, so the summary can never say what the supplier
  will not receive.
- One listener on `ingredient-prices` for the whole Orders screen tree while the section is on screen (T4), opened only for a price
  reader. Cost (P14): a price reader's opening of Orders reads each priced ingredient once (the offline cache spares the repeats).

## Step 3f-8c as built

**What it is.** The read-only summary of ONE supplier's current order at `/orders/supplier/<id>/summary` (`SupplierSummaryScreen.tsx`),
its lines built by the port `order-summary` (full, paired) over the very lines the message uses (`lens.linesOf` + the draft, as
`sendFlow.draftSendRows`): each line its quantity and unit; for whoever may read prices, the cost line under it and the totals box
(`OrderTotals.tsx`: Net, one line per VAT rate, Order total, the warnings; «nothing priced» instead of a zero). Doors: «Riepilogo (N)» with a
clipboard icon in the supplier screen's sticky bar, always shown (C1); on the split, a clipboard button at the end of each supplier row
while it has quantities, an invisible spacer otherwise (C2). On the split the supplier screen shows the totals box alone above «Ordine
fatto…» (C4). The prices: `ordersSource.watchPrices` (ingredient-prices), opened by `ordersStore.setPriceReader` only while the section is
on screen AND `OrdersProvider` finds Food cost visible to this person; `pricesReadable` is the one gate of every amount (`orderMoney.ts`).
No rule changed, no new key, no new write.

**Taken for him, easy to change.**
- P1. ⚠️ On a phone the supplier screen's sticky bar now takes THREE lines (Back + name; «+» and «Cosa vendono»; «Riepilogo (N)»), about
  180px at 296 and 360 instead of about 125px: the three buttons do not fit beside each other below about 420px. Measured: nothing clipped,
  no sideways scroll, targets 48px. If it takes too much room on his phone, the alternatives are the door at the foot beside «Ordine
  fatto…» (choice C1's alternative) or icons without words on a phone.
- P2. The total on the supplier screen (C4) is the summary's own total (the message's lines), not a sum of the rows on screen as in the
  current app: the two can only differ for odd stored data, and this way the screen and the summary never disagree.
- P3. The summary opened from a row on the split marks that row as the open one, as a supplier screen does.

**Fixed after the review.** Back to the list owed to a row's summary button that went while the summary was open (another phone placed
or cleared the order, or the window narrowed below the split) now gives the focus to the supplier's row, not the page; a non-reader's lines
go through `withPrices` with no prices, which drains any old price key left on an ingredient (two layers, as the current app); specs for
the browser's copy answering with prices and the server then refusing (the money goes).

**Known and left.**
- The count on the door rounds the quantity (`filledFor`) while the summary lists any quantity above 0: a stored 0.4, which Mise 2 cannot
  type, would say «Riepilogo (0)» over one line (as before this slice on the rows).
- Offline, a person who lost Food cost keeps the money held in the browser's copy until the server refuses (as the Suppliers section and
  the current app).
- ⚠️ When main (the partial owners, the `prices` pseudo-card) is merged into the stack, the gate in `OrdersContext.tsx` must follow the
  rule there; until then a kitchen owner only misses the money.
- Not driven: the real tablet (finger taps on the row button), OFFLINE, EMPTY venue.

**Driven.** `algprobe/mise-drive/drive-mise2-orders-8c.mjs <base> <cdp-port> <fs-port> <auth-port>` on a private emulator (ONLY=IT1024,…,
STAFF360,STAFF1024): the owner of the Italian venue in Italian and English at 1024, 360 and 296 (three lines priced, unpriced and with no
VAT rate; row button and pane on the split, none on a phone; the door sticking while the rows scroll; the total above «Ordine fatto…» only on
the split; the summary from both doors, lines, money and totals; Back to the door; a price changed elsewhere moving the open total; the
summary writing nothing), the employee of «bakery» at 360 and 1024 (not shown Food cost: lines, no money, no price asked for; shown it: the
money appears). axe clean, targets, nothing clipped, no sideways scroll, one main, one h1, no console error, at every screen; all put back.

## Draft journal and corrections in flight as built (8 Nov 2026)

Item 6 of `docs/mise2-port-owed.md`: F-15 (the current app's `fix/orders-typed-quantity-lost`, PR #436) and F-16 (PR #444),
ported decision for decision. Data loss on both: a quantity typed and lost on a reload, or corrected and put back by the write
it corrected.

**F-16, a correction while its write is in the air** (`app/src/orders/draftSync.ts`):
- `differences` also claims a field (or a supplier's day) that a write in the air says differently, only for lines and days the
  screen still holds: a line just forgotten is an order placed, and a blank row written now would outlive its clear.
- A landing releases nothing a later write in the air still carries (5, 0, 5 again ended on 0).
- A refusal hands nothing back over a newer value already on its way (a refused 5 over a 0 in the air).
- Specs: the d1–d19 cases of `tests/draft-claims.test.mjs` (`draftSync.spec.ts`, «corrections while a write is in the air»);
  16 of them fail on the code before this port, the other four pin what the fix must NOT claim.

**F-15, the note that outlives the page**:
- `shared/src/draft-journal.ts`: a FULL, paired port of `js/orders/draft-journal.js` (key `orders-draft-claims`, version 1,
  one venue's, 24 hours, trusts nothing it reads, `orderedSince`, `historyLookBackDay`). Deliberately NOT under `KEEP_PREFIXES`:
  sign-out and a venue switch wipe it (pinned through both files' `keysToClear`).
- `draftSync.ts`: every claim is noted in the same keystroke with what the server held (`base`) and what corrected writes in the
  air said (`air`), until a snapshot shows it (`saveJournal`). What the last page left (`restored`) stays off the screen and out
  of every save until the SERVER's first snapshot; then only the lines that still read as typed, or as a corrected write in the
  air, and that no order placed since names (`orders-history` of the last seven days, read with `getDocsFromServer`) come back
  (`stillOurs`, `settleRestored`); day stamps only when every quantity came back. A refused write is not noted. Typing on the new
  page, a «clear» and a placed order all beat the note (`forgetRestored`). The orders unreadable: nothing comes back, and it asks
  again 30 s later.
- `ordersStore.ts`: the venue, `localStorage`, the server's first answer (`fromServer` of the draft listener), the server read
  of the orders (`ordersSource.getRecentHistoryFromServer`), and `draftCameBack`, which makes the section look again for orders
  typed on an earlier day and never placed (`pendingLatch.relook`, the current app's `pendingChecked = false`).
- `pageHidden.ts`: the page going out of sight while alive (switching app, locking the screen) sends a change still in its pause
  at once (`sendWaiting`); after `pagehide` (going away for good) it does not, because the note answers for that.
- A deleted product's line leaves the note too, in the two sources that clear it from the draft (`suppliersSource.clearDraftEntry`
  and the merge, `mergeSource.ts`), as the current app's `clearIngredientFromDraft`.
- Specs: `shared/src/draft-journal.spec.ts` (both files), `draftSync.journal.spec.ts` (every case of `tests/draft-journal.test.mjs`
  that drives the draft, the «correction in the air» block included), `ordersStore.journal.spec.ts`, `pageHidden.spec.ts`,
  `pendingLatch.spec.ts` («relook»). `testing/setup.ts` removes the note's key after every spec, so a screen spec never inherits
  another one's typing.

Differences from the current app, on purpose:
- **No second listener for the server's answer.** The current app opens a one-shot `watchServerAnswer` on `drafts/current`;
  Mise 2's draft listener already runs with `includeMetadataChanges` and says `fromServer`, so the note waits for that.
- **One page.** Mise 2 never reloads between sections, and leaving Orders already sends what waits (`stop()`): the note matters for
  a reload, a closed Chrome or the tablet going off. The page-hidden listener exists only while Orders is open.
- **Only an open Orders owns the note** (code review, 8 Nov 2026). The store of a closed Orders lives on until its last write is
  answered, and Orders opened again reads the same note in a new store. So `stop()` stops the note (`stopJournal`): no check, no
  30 s retry and no orders read still on its way brings anything back afterwards (it would judge on a frozen copy of the draft,
  and could write an old number over a colleague's, a correction or a «Clear quantities»), and the note is never written whole
  again from that store: a write answered after the close only takes its own fields out of the stored note (`releaseStored`).
  The current app cannot meet this: leaving Orders unloads its page.
- **A screen mounted again inside Orders does not look again** for orders never placed: the latch remembers the came-back count
  it has seen (`relook(count)`).
- **A deleted product's line always leaves the note.** The current app does it only from a page that holds no note of its own
  (Fornitori); in Mise 2 Orders is never on screen while «Ingredients & suppliers» deletes or merges a product.
- **Not in this item:** the current app's `sendBeforeLeaving` (Back from Orders opened from a recipe waits for the server), which
  belonged to item 32 of the checklist and is NOT ported, by design: leaving Orders already sends what waits (`stop()`), see
  `docs/parity/catalogue.md`, «Row menu and full screen as built» (10 Nov 2026), including the one open edge, a write the server refuses
  after the screen is gone (closed 12 Nov 2026: «Refused after leaving Orders as built», the last section).

## Closed as not ordered as built (8 Nov 2026)

Item 3 of `docs/mise2-port-owed.md`: the current app's PR #470 (9b9fdf3 and its review fix a710dcb, his tablet notes of 2–3 Nov
2026) and its rules commit f65d5c7. `drafts/current.skipped = { supplierId: 'YYYY-MM-DD' }`: a supplier whose order day it is, closed that day because
nothing was needed. The rules already allow it (an optional map, at most 200 keys); no rules change.

What it does, as the current app does:
- **Shared** (`shared/src/reminders.ts`, paired): `skippedOn` (only a close made TODAY counts, so last week's never hides this
  week's order and nothing is ever cleaned up), `todayOrders` and `suppliersStillToOrder` take the closes (a real order recorded
  after the close wins: never both), `closeOffer` ('skip' | 'reopen' | ''), and `dueTodayIds` (ported for item 12, which uses
  it). `shared/src/kiosk-lines.ts`: a closed supplier is not «to order» on the rest screen. The two `reminders` PORT OWED markers
  of `parity.spec.ts` are gone: the exports match.
- **The order summary** (`SupplierSummaryScreen.tsx`), under the lines: with quantities written, «Order placed…», the supplier
  screen's own confirm (offline it says so and opens nothing); with nothing written and the order day today, the hint and «Close
  as not ordered», asked first («Close {supplier} as not ordered?»), then back to the list with «{supplier} closed as not
  ordered.»; while closed, «Closed as not ordered today» with «Reopen» (no question; «{supplier} is back on today's orders.»), with
  or without quantities, so a close is never invisible. Asked of the data on every draw, so another phone's close shows at once.
- **The writes** (`ordersSource.ts`): `setSupplierSkipped` merges only `skipped.<id>` with the venue stamp; `clearSupplierSkipped`
  deletes that one key (a FieldPath). Never through the autosave, and never `updatedAt` (the draft's own stamp stands in for the
  day of rows saved before day stamps existed). Local-first: Firestore shows them at once, offline too; a refusal is said («Not
  saved — try again in a moment.») and Firestore takes it back.
- **A quantity typed for a supplier closed today reopens it** (`ordersStore.ts`, the current app's `reopenIfTyped`); a shelf count
  does not.
- **«Order today»** (`TodayOrders.tsx`): a closed supplier is a dashed chip, «{supplier} not ordered», that opens its summary.
  «Today's orders are all placed» only when every supplier of the day was really PLACED (a710dcb): with some only closed, the
  chips stay — the sentence would be false, and the closed chip is the way to «Reopen».
- Specs: `shared/src/reminders.spec.ts` and `kiosk-lines.spec.ts` (both files, every pure case of
  `tests/orders-close-not-ordered.test.mjs`), `OrdersSection.closeNotOrdered.spec.tsx` (the sheet and the strip),
  `ordersStore.skipped.spec.ts`, `ordersSource.skipped.spec.ts` (the shapes written).

Differences, on purpose:
- **The button with quantities reads «Order placed…» («Ordine fatto…»)**, the words of the supplier screen's green button in Mise
  2, because it is that button: the current app's sheet says «Ordine fatto» without the dots.
- **No Home badge to hand the closes to.** Mise 2's Home has no orders badge (its «Da fare» card is something else) and the bell
  leaves the «order today» notice out; the strip and the kiosk lines are the readers here. A Home orders badge, when it comes,
  must pass `skipped` to `suppliersStillToOrder`.
- **The buttons wait for the records and the draft**: before the records arrive a supplier placed this morning would offer the
  close; the current app's sheet asks the same question of its own state.
- **After the close, back to the list by walking the history back** (the summary may sit over the supplier's screen), or by
  replacing itself with the list when opened by its address; the focus is handed back to the summary's opener.
- **After «Reopen» the focus goes to the button that took its place** («Close as not ordered», or «Order placed…»), once the
  screen has stopped offering «Reopen» (Firestore reports the reopen a moment after the tap). Back from the confirm screen that
  «Order placed…» opened returns the focus to that button, as on the supplier's screen.
- **The close is asked of the data again after the question** (code review, 8 Nov 2026): quantities that arrived while «Close …
  as not ordered?» was open (a colleague typing), or the order placed meanwhile, and OK closes nothing. The current app closes
  anyway, and the strip and the kiosk then say nothing about an order that is typed.
- **«Order placed…» opens the confirm screen OVER the summary**, so Back from it returns to the summary. The current app closes its
  sheet first (a710dcb: the confirmation opened under the sheet, and a second tap could record twice); here the confirm screen is
  an address of its own, drawn in place of the summary, so there is nothing under it to tap.

### Closed as not ordered — extras from the second port (8 Nov 2026)

The item was ported twice: #495 (above) was merged, #496 was closed as a duplicate. Compared afterwards, four things #496 did
were missing here and are now added, as small changes on #495's code (`fix/mise2-order-done-extras`):
- **«Order today» and the kiosk lines wait for the draft too** (`TodayOrders.tsx`, `ordersStore.kioskSections`): before it, a
  supplier closed this morning flashed as «to order». A DIFFERENCE from the current app, whose strip draws before its draft
  arrives. A dead draft stream counts as arrived, and its closes are read as none, even those it delivered before it died (another
  phone may have reopened since): a «to order» too many is the safe side (the current app's kiosk reads a failed draft read the
  same way).
- **The summary offers nothing over a dead draft stream** (`SupplierSummaryScreen.tsx`), as over a dead records stream: with the
  draft gone, a supplier with quantities typed would look like «nothing needed» and be offered the close.
- **The busy marker** (`ordersStore.ts`): a close, a reopen and the reopen that typing sends are held busy until the server
  answers, so a self-started reload in that moment cannot drop the tap (F-15; offline it waits for the connection, as the day
  line's hold does).
- **Focus: Back from a summary opened by a closed chip goes back to that chip** (`todayOpener` in `handBack.ts`, `FROM_CHIP` in
  `ordersNav.ts`). A DIFFERENCE: the current app goes to the row. Reopened meanwhile, the chip is gone and the row takes it.

Already the same in both, so nothing to add: the shared rules (`skippedOn`, `closeOffer`, `todayOrders`, the kiosk lines), the
writes and their shapes, every draft write being a merge or a field update (so nothing drops `skipped`), and the re-check after
the question. #496 held its own close on screen until the snapshot showed it; here Firestore shows its pending write at once, so
that adds nothing. Nothing #495 has and #496 lacked is a defect.
Specs: `ordersStore.skipped.spec.ts` (the busy marker, the kiosk waiting for the draft, a dead draft, a refused close taking back
only its own key) and
`OrdersSection.closeNotOrdered.spec.tsx` («the second port's extras»).

## The package word in the order as built (9 Nov 2026)

New in Mise 2. A line of an ingredient whose card says what its single pack is (`unit = packUnit = word`, no `packCount`; `pack-type.ts packTypeOf`) reads
**«2 bottiglie» / «1 secchiello»** (a word the small plural tables do not know: «2 × damigiana») instead of the bare «2». The word follows the venue's
COUNTRY (`outputLanguage(location) ?? 'en'`), like the title of the message.
- `order-text.ts`: `OrderItem.pack`, set by `orderedItems` (via `linePackWord`: only when the line shows no unit of its own) and by `itemsFromQuantities`
  (no frozen unit: the live card's CURRENT word, so a re-send from History reads «2 bottiglie» even for an order placed before the type existed);
  `summaryLines` carries it; the flat list groups on label + unit + word. `order-summary.ts` carries `pack` on `SummaryLine` / `SummaryCostLine`.
  An ingredient without a word produces the same bytes as the current app. This is the **second intended difference** of `order-text` (the first is F-5, the flat list's order):
  no new export in any paired port; `parity.spec` / `odd-inputs.spec` stay green unchanged.
- Screens: `SupplierSummaryScreen` (the line's `pack`), `OrderListScreen` and `ReorderScreen` and `IncomingMissingScreen` (`shownQty`: the line's own unit, else the card's word),
  `HistoryCard` (a frozen unit as before, else the card's word). The order photo is the message's text, so it follows. Labels that show a unit
  (`OrderLine`, stocktake rows, `PlaceConfirmScreen`, `HistoryEditScreen`) now show the singular word where they showed a blank or «conf.».
- While both apps live the current app sends «- Panna: 2» for the same order.
- Specs: `order-text.spec.ts` («the package word»), `order-summary.spec.ts`, `pack-format.spec.ts` («Cartone da 4 secchielli da 5 kg (20 kg)»),
  `OrdersSection.supplier` / `summary` / `send` / `history` specs.

### Order today in both supplier lists — as built (10 Nov 2026)

Item 12 of `docs/mise2-port-owed.md` (the current app's PR #474, `feature/mise2-next-due-today`), plus his note of 9 Nov 2026 («metti i fornitori che si devono ordinare nel loro giorno di ordine tutti in alto nella lista dei fornitori»). Orders section: the list of suppliers (`OrdersList.tsx`).

- **The rule** is the one already in `shared/src/reminders.ts`: `dueTodayIds` (order day today, active, nothing recorded today, not closed as not ordered today). Both lists call it through ONE hook, `app/src/shell/useDueSuppliers.ts`, so a supplier is never lit in a list and ticked off in the «Order today» strip. Nobody is lit until the suppliers have arrived and the SERVER has answered for today's records and the draft (see below); a dead records stream lights nobody; a dead draft counts as arrived with no closes (the safe side, as the strip). The hook returns the SAME Set while its members do not change (the draft changes on every keystroke on another phone) and reads the day from `useTodayKey`, so the set is worked out again by itself at midnight (checked every minute and on waking, like the Home).
- **What a lit row shows:** the tag «To order today» / «Da ordinare oggi» INSIDE the row's button (so it is part of the accessible name; keys `ord.dueToday`, `sup.dueToday`) and a warm tint (`--warn-tint`, tag text `--warn-ink`, border `--warn`) — deliberately not the accent, which already means «the row open beside the list» and wins when a row is both (the current app's crust colours have no token in Mise 2).
- **NEW in Mise 2, a difference on purpose — due first:** in both lists the due suppliers come FIRST, each part keeping its usual order (`shared/src/due-first.ts`, `dueFirst`, a stable split; the current app only lights them and never reorders). Applied INSIDE each group the list already has: with starred suppliers the Favourites keep their heading and their due ones lead that group, and the due ones among the others lead the others. It works on what is shown (search, the Orders «Ordering» filter), and a switched-off supplier is never due. Rows are keyed by id, so the row open beside the list keeps its node, its `aria-current` and its focus when the order changes; `useKeepFocus` hands the focus back only if the browser dropped it to the page body.
- **Data:** Orders reads the store it already has (suppliers, the live window of records, the draft). The Suppliers section had none of it and may not import Orders, so its source gained two listeners, opened once for the whole screen: `watchPlaced(today)` (`orders-history` where `date >= today`, one field, no index) and `watchDraft` (`drafts/current`, only its `skipped` map is kept). Both through `backend.firestore()`, read with the rules' `canUse(lid, 'orders')` that the Suppliers section already needs; the store keeps only the date and supplier of each record and the closes, and tells the screen only when those change.
- **Lights only on the server's word (a difference from the current app, on purpose):** the tag and the reorder wait for the SERVER's answer for today's records and the draft (Orders: `serverSeen.history` and `serverSeen.draft`; Suppliers: `meta.fromServer`), not for the phone's saved copy. A copy can lack an order placed this morning on another phone, and the supplier would flash as due and jump to the top. Offline with no server answer nobody is lit and the usual order stays (the safe side); a dead draft stream still counts as arrived with no closes. The «Order today» strip is left as it was.
- **Known effect:** the list is drawn first in the usual order (from the saved copy or the first snapshot), so the due rows move up ONCE when the server answers.
- Specs: `shared/src/due-first.spec.ts`, `OrdersSection.dueToday.spec.tsx`, `SuppliersSection.dueToday.spec.tsx`, the source and store specs of Suppliers. The two old Orders specs that counted buttons by the exact name «Alpine Mills» now match the name's start, because a lit row's name ends with the tag.

## Refused after leaving Orders as built (12 Nov 2026)

Item 6 of `docs/mise2-port-owed.md`, its «STILL OPEN» paragraph (found 10 Nov 2026 by item 32). Data loss of one quantity:
leaving Orders sends what waits and does not wait for the answer (`ordersStore.stop()`), so a draft write the SERVER refused after
the person had left (the bottom bar, Back to a recipe, Home, any exit) was reported to listeners already gone, and the quantity
was lost without a word. The current app asks «Quantità non salvata» (`orders.fromRecipe.refusedTitle` / `refusedMessage`,
`js/orders/orders-main.js` `leaveSupplier`) before it lets the person go back to the recipe; Mise 2 does not wait on the way out,
so it says it on the way back in. Rare in practice (access taken away while a write is on its way).

**What happens now** (`app/src/orders/draftSync.ts`, `app/src/orders/refusedNote.ts`):
- A write refused after `stopJournal()` leaves the draft journal (as before: a refused value there would be replayed at every
  opening, for ever) and goes to a note of its own, `orders-draft-refused` (`noteRefused`): field group by field group, with what
  the server held when the write left (`base`, taken in `saveNow` before Firestore shows the write here) and, for «5, then 6»
  with both in the air, what the earlier write took as its base (`air`: when the 6 left, this phone already showed the 5). Not a
  group a later write still in the air carries (that one answers for itself), and not a value that already came back from this
  note on the same opening (`told`: final, see below). Its clock (`at`) starts when the number was first claimed
  (`claimedSince`), never when the refusal came: an offline tablet can hear it hours later, and «was it ordered since?» must count
  from the keystroke, as the journal's does.
- The next opening of Orders reads it at `startJournal()` (`lookForRefused`) and, if nobody has been told, marks it told and says
  so ONCE (`onRefusedEarlier` → the store's `refusedEarlier` → `RefusedEarlierAlert`, an alert dialog through `ui/useAlert`
  above the routes, so on whatever screen Orders opens). A reopening, or React's development mode starting twice, does not say
  it again.
- On the SERVER's first snapshot (never the phone's own copy) it is judged as the draft journal is judged (`judgeRefused`, with
  the journal's own `stillOurs` and `orderedSince` of the last seven days of orders, read from the server): a line comes back only
  where it still reads as it did when the write left and no order has named it since. A colleague's number, an order placed, a
  number typed on this opening, a «Clear quantities» and a write in the air all win (`forgetIn`, the hand-back's «typed over»).
  Day stamps only when every refused quantity came back. Orders unreadable: it waits, asked again 30 s later. Judged, the lines
  leave the stored note.
- What comes back is handed back EXACTLY as the refusal path (F-16) hands back a refusal on screen: in the claims, on screen, out
  of the journal (`refused` / `wasRefused`), `draftSaveFailed` and the message `draft-not-saved` (the status line's «Could not save
  the order…»), unsaved for rule 2 (`holdBusy`). Never sent by a timer: it goes with the next change, or on leaving.
- **A second refusal is final**, as it is for a refusal on screen (tried once more on leaving): a value that came back from the note
  and is refused again after leaving is not noted again (`told`). It was said twice by then (the alert and the status line); a value
  that can never be saved must not come back for ever. A NEW number typed on that line is a new refusal, and is said again.
- **Refused while a newer opening is already on screen** (the old store lives on until its last write is answered): the old store
  signals it (`refusedNoted`, a `window` event of the page, `mise:orders-draft-refused`), and the open one, listening only while
  started (`onRefusedNoted`), says it and judges it. ⚠️ Both stores share one Firestore, which lays the old store's queued write
  over the new listener too, and takes it back only in a snapshot AFTER the refusal: so when the open screen still shows the
  refused number it is judged on the next snapshot (`refusedOnNext`), never at once («already holding it» would read as «it
  arrived» and the number would vanish). When the draft journal of that opening has already brought the same number back, it is
  said and not handed back twice.

**The words** (`ord.refusedEarlier.title` / `.message`; the current app's title, word for word; its message without «if you go back
to the recipe now, it will be lost», which no longer applies): «Quantity not saved» — «The quantity you typed could not be saved in
Orders before you left. Check the order before you send it.»; «Quantità non salvata» — «Non sono riuscito a salvare in Ordini la
quantità che hai scritto prima di uscire. Controlla l’ordine prima di inviarlo.» One button, OK (`common.ok`): there is nothing to
choose. OK, Escape or leaving Orders all end it the same way.

**The note** (`refusedNote.ts`, new in Mise 2, no original): key `orders-draft-refused`, version 1, the draft journal's shape
(`entries[id] = { row, base }`, `days[id] = { day, base }`) plus `told`, stamped with the venue AND the person's uid; a note for
another venue or another person is thrown away unread; 24 hours, as the journal; trusts nothing it reads, never throws. A key of
its own because the journal is a FULL, paired port both apps read, whose reader drops what it does not know. NOT in
`KEEP_PREFIXES`: sign-out and a venue switch wipe it in both apps (`shared/src/local-data.spec.ts` runs both files).
`createOrdersStore` takes the person as a fourth argument (`OrdersContext` passes `user.uid`); without one nothing is noted.

**Specs:** `draftSync.refused.spec.ts` (kept with its base and out of the journal; said once at the next opening, before the
server's word, and handed back after it, not sent by itself; a reopening does not say it again; another venue and another person
never see it; refused again after coming back: final; a new number: said again; the main road, refused on screen and once more
on leaving; a colleague's number and an order placed keep it out; typing on the new opening beats it; orders unreadable, then
read; refused while a new opening is on screen, with and without the journal having brought it back; a later write in the air;
a write that lands; no person). `refusedNote.spec.ts` (venue, person, age, junk, keep-list). `ordersStore.journal.spec.ts` (the
flag, «not saved», the signal only while started, another person). `OrdersSection.fromRecipe.spec.tsx` (end to end: Order from a
recipe, 7, Back, refused; Orders again says it once, the 7 on its line as not saved; Italian).

**Known limits, accepted (code review, 12 Nov 2026), the same as a refusal on screen today:** a number handed back stays this
phone's claim while Orders stays open, judged once: a colleague placing that order later does not release it, and the next change
on that phone sends it (an unattended kiosk could hold it for hours); and when a later snapshot releases it (a colleague typed the
same number), «not saved» and the busy marker stay until the next save answers or Orders closes. Both are the refusal path's own
behaviour, left as the current app has it.

**Not covered by a spec:** a refusal that arrives when no Orders is opened again within 24 hours (the note ages out, as the draft
journal does: a number typed before a weekend is not put back into a live order); the alert on the lab tablet and a phone (axe
and the widths are the `mise2-check` drive, not run here); a refusal noted while the draft cannot be read at all on the next
opening (the alert is said, nothing can come back until the server answers).

**Review fixes (13 Nov 2026).** (1) The 24 hours are checked again when the refused number is put back, not only when the note is
read: a page that waited offline past the limit after the alert brings nothing back and the note is released (`draftSync.refused.spec.ts`,
both the first answer and the retry). (2) The alert no longer takes the focus away from the one-time moves of the supplier screen:
from the recipe door the ingredient's quantity box (and, from the list, the title) takes the focus only once the alert is settled
(`OrdersSection.fromRecipe.spec.tsx`; not checked on a real tablet). (3) «Second refusal is final» holds while the person keeps what
came back; clearing it and typing the same number again on purpose is a new act, and a refusal of it is noted and said. **One more
intended behaviour:** if the person leaves Orders before the server answers the opening that showed the alert, the next opening
puts the number back with only the status line and no second alert (pinned by «a reopening before the server answered does not say
it again»).

## Port of v1.145.0 — the iPad order fixes (15 Nov 2026) — plan

**Why.** On 14 Nov 2026 an order typed on Federico's iPad and sent from his phone reached the supplier with a whole product
missing. The fixes went live in the CURRENT app as `v1.145.0` (PRs #551 and #554, merged 15 Nov 2026; Firestore rules for
`drafts/current.awaitingSent` deployed first). His decision: build them in the current app first, then port them to Mise 2, which
must not lose them at the switch. ⚠️ This branch (`feature/mise2-next`) was cut from `main` on 8 Nov and does NOT contain those
PRs: read the originals with `git show origin/main:<path>` — `js/orders/draft.js` (sendWaitingDraft, onDraftSaveState,
setAwaitingSent, clearAwaitingSent, claimAwaitingSent, restoreAwaitingSentIfAbsent, clearSentLines), `js/orders/save-state-view.js`,
`js/orders/send-editor.js`, `js/orders/awaiting-sent.js`, `js/orders/reminder-view.js` (renderAwaiting, refocusAwaiting),
`js/orders/supplier-detail.js` (the send button), `js/orders/send-chooser.js` (viaEditor), `js/orders/preview.js`,
`js/orders/firebase-orders.js` (watchPendingWrites, saveFields, clearFieldsIf, saveFieldsIf), `js/orders/orders-main.js`
(sendOneSupplier, waitForAnswer, putQuestionHere, retryQuestions, currentAwaiting, awaitingQuestion, noteAwaitingSnapshot,
maybeAskHere, answerAwaitingSent, forgetAwaitingAfterRecording, withSentLines, placeOrder `sentOnly`, askSentCheck), and their
tests `tests/awaiting-sent.test.mjs`, `tests/send-editor.test.mjs`, `tests/draft-save-state.test.mjs`,
`tests/save-state-view.test.mjs`, `tests/order-sent-check.test.mjs`, `tests/awaiting-banner-focus.test.mjs`. `gh pr diff 551` /
`gh pr diff 554` show the whole change.

**Open decisions of his that touch this port (Controlli page, 15 Nov 2026, not answered):** the save line's wording («Non ancora
inviato» vs «Non ancora salvato»), WhatsApp choosing the chat by hand when a picture is shared, pack sizes always in the message.
The port uses the LIVE behaviour and wording; whatever he decides applies to both apps.

### What is ported (five pieces)

1. **Sent at once, and saying so.** Leaving a quantity or stock box (`NumberBox` onBlur, both boxes of `OrderLine`, every list
   that draws them), closing a supplier's screen (its unmount) and swapping the list view send what waits for the 800 ms pause AT
   ONCE (`draftSync.sendWaiting`, already there for the page going hidden): one write per box left, none per keystroke. A line
   «Salvato ✓» / «Non ancora inviato» says whether everything typed on THIS device has reached the server: «saved» only when
   nothing waits for the pause, nothing is in the air, nothing refused waits to go again (`hasUnsaved`), nothing the last page left
   in the device note is still waiting to come back (`restored` non-empty), Firestore reports no pending write on
   `drafts/current` (`snap.metadata.hasPendingWrites`, which outlives a page iOS threw away), and the device is online. Nothing is
   shown before the first snapshot of the draft (the line keeps its room). Placed in the Orders head (both views, in the sticky
   part) and under a supplier screen's bar. ⚠️ ONE VOICE: while a supplier screen is open (the split shows both), only ITS line
   is a live region and painted — the list's keeps its room, empty.
2. **The send editor.** Every road that hands an order over (both WhatsApp roads and email) goes through ONE editor per message:
   the text exactly as `buildOrderMessage` writes it, shown as WhatsApp shows it (`*bold*` drawn bold, built from nodes, never
   innerHTML; email shown plain), a labelled textarea to correct it, a hint («Le modifiche cambiano solo il messaggio: nello
   storico restano le quantità dell’ordine»), and ONE «Invia». On the WhatsApp roads where the browser can share a picture, the
   picture is drawn AHEAD of the tap from the box's text and redrawn (debounced 350 ms) while typing; «Invia» stays disabled until
   the picture matches the box, and its press hands the ready File to `sharePhoto` with NO await before it. A drawing that fails
   asks «Couldn’t share the photo, sending the text instead» (OK opens the EDITED text). No picture possible, and email: the edited
   text opens in the press (`openWindow`). Several messages: one editor after the other, «Salta» and «Annulla» as before, the ones
   not sent named at the end. Leaving with an edited text (Annulla, Salta, Escape) asks «Scartare le modifiche?» first; nothing
   leaves while the share sheet is open; coming back to the page (visibilitychange) re-enables «Invia». History keeps the
   CONFIRMED quantities: the edit changes only the words. This REPLACES `FormatDialog`, `PhotoDialog` and `OpenDialog`.
3. **«Invia» on a supplier's own screen**, in the bar LEFT of «+», an icon button (the `Share` glyph the head's «Manda» uses) with
   aria-label «Invia l’ordine a {supplier}», disabled while nothing is typed for that supplier (`lens.filledFor(id) === 0`), one
   send at a time (a second press while the chooser or editor is up does nothing). It sends that supplier's rows only
   (`draftSendRows(lens, draft, [id])`), through the same road chooser (the in-app list included), then «è partito?».
4. **«È partito?» on every device** — `drafts/current.awaitingSent.<supplierId>` = `{ at, date, quantities, units, draft? }`
   (`awaiting-sent.js awaitingEntry`), written whole per supplier (mergeFields, never a deep merge) the moment the editor hands an
   order over. Every device shows a persistent banner per waiting supplier («Ordine a {supplier} inviato alle {time}: è partito?»,
   with the day when it was not today) with «Sì» / «No», oldest first, only for suppliers Orders can record for. The device that
   sent it also asks with a dialog when the page comes back (share sheet answered while visible, or the window it opened returns);
   ⚠️ that dialog CLOSES ITSELF when another device has answered (the leftover found on the tablet in the current app). «Sì»
   claims the key in a TRANSACTION (only if `at` still matches) and only the winner records — the STORED quantities on the stored
   day, whatever the draft says now — then clears only the lines still reading what went (`linesToClear`, using `draft` when the
   review screen had corrected numbers), and the day stamp only when nothing of that supplier is left. «Sì» asks «Forse è già
   registrato» (Registra di nuovo / Non registrare) ONLY when History already holds that supplier's record for that day with every
   stored line at a quantity at least the stored one. A failed recording puts the question back in a transaction only if no newer
   question stands; offline that transaction rejects, so the question stays on THIS device and is retried on `online`. A write of
   the question that is refused keeps it on this device with «Non sono riuscito ad avvisare gli altri dispositivi…». «No» removes
   only the key; the quantities stay. Recording a supplier any other way («Ordine fatto» → «Sì, inviato», «Placed yesterday»)
   answers its waiting question (key removed). «Sì» offline is refused with the offline line.
5. **NEW (his ask): «Invia al fornitore» on an order LIST** received in the app (`OrderListScreen`): sends the list's lines that
   are not ticked yet, with the LIST's frozen quantities, names and units (built like `recordSendRows`), one editor per supplier of
   the list, only roads that reach a supplier (`supplierRoadsOnly`), then «è partito?» with exactly those quantities (no `draft`
   field: «Sì» clears only draft lines that still read the same). Hidden when every line is ticked or no road reaches a supplier.
   «Invia al fornitore» with one supplier, «Invia ai fornitori» with several.

**Where the confirm screen changes.** The send screen no longer goes on to «Ordine mandato» (the confirm screen in after-send
mode): after a send, back to the list, and «è partito?» on every device (as live). «Invialo ora» on «Hai inviato l’ordine?»
records NOTHING itself: what the road handed over waits for «è partito?» with the CONFIRMED quantities and, as `draft`, what the
draft said for those suppliers BEFORE the editor opened (snapshot taken first); the screen then goes to the list, saying who was
not reached. Nothing handed over: the screen stays, corrections kept (as today).

### Decisions taken in the port (to list for him)

- P1. The editor replaces Mise 2's «Testo / Foto» question, whose «text first» was his 9 Nov choice: his 14 Nov decision for the
  live app (see what the supplier gets, sent as a picture) is the newer one. Mise 2 keeps its own D1 (one window per tap — each
  editor's «Invia» is its own tap) and C (an email counts only when a window really opened; the current app counts it always).
- P2. The «è partito?» banners are always on the Orders page under the head (both views), not inside the bell's panel: an order
  handed over and never answered is the order that used to go unrecorded.
- P3. On the split, only the supplier screen's save line speaks while one is open.
- P4. The list's «Invia al fornitore» sends only the lines not ticked yet, with the list's own quantities, and asks «è partito?».

### Building it — shared, data, store, screens

- `shared/src/awaiting-sent.ts` — full port of `js/orders/awaiting-sent.js`. `shared/src/send-editor.ts` — the pure half of
  `js/orders/send-editor.js`: `previewLines`, `picturePrep`, `runSendBatch` (ADAPTED: the translator as an argument; it also
  reports `blocked` — windows were due and the browser refused them all — so Mise 2's «Non si è aperto niente» survives), and
  `editorTitle` (adapted: translator). `shared/src/save-state.ts` — `saveStateView` (Mise 2 keys). NOT PAIRED in `parity.spec.ts`:
  the originals are on `main` only; each spec ports the original's tests (and says so) — pair them when `main` is merged into the
  Mise 2 branch. ⚠️ That merge also removes `runPhotoBatch`, `sendTexts`, `settleOnce` and `afterShare` from
  `js/orders/send-chooser.js` (moved to `send-editor.js`): `shared/src/send-chooser.spec.ts` must follow then.
- `firestore.rules` and `tests/rules/firestore-rules-check.mjs`: ONLY the `awaitingSent` hunks of #554 (byte-identical to `main`,
  so the later merge is clean): optional map of at most 200, values not judged. `.claude/skills/firestore-rules/data-model.md`: the
  `awaitingSent` paragraph of #554.
- `ordersSource.ts`: `watchDraft` meta gains `pendingWrites` (`snap.metadata.hasPendingWrites`); `setAwaitingSent` (setDoc with
  `mergeFields: ['bakery', new FieldPath('awaitingSent', id)]` — an id is data, not a path), `clearAwaitingSent` (updateDoc
  FieldPath delete, as `clearSupplierSkipped`), `claimAwaitingSent` and `restoreAwaitingSentIfAbsent` (runTransaction, decide on
  the stored data; ⚠️ a transaction needs the network).
- `draftSync.ts`: `awaitingSent` in `DraftView` (kept across repaints like `skipped`), an optional `onStateChange` dep called
  wherever the original calls `announceSaveState`, and `noteWaiting()`. `ordersStore.ts`: `saveState` `{ ready, saved }` in the
  snapshot (online counted by the screen), `sendWaitingDraft()`, the awaiting API (wait, answer, local questions, retry on
  `online`), and `place` with a `sentOnly` item (record the stored quantities filed under that supplier even if a line moved,
  clear only `linesToClear`, the day only when nothing is left; nothing after the record may throw).
- Screens: `SaveStateLine`, `SendEditorDialog` (on the shared `Dialog`), `AwaitingBanners` (focus survives a rebuild and moves
  to the next «Sì» or the head when a row goes), the sender's dialog, the supplier screen's button, the list's button. Text through
  `t()` in both dictionaries (`ord.saveState.*`, `ord.sendEditor.*`, `ord.supplierSend*`, `ord.awaiting.*`, the list's button),
  words copied from `js/i18n.js` on `main`.

## «Did it go?» on every device, and «Send to the supplier» on a list — as built (15 Nov 2026)

Pieces 4 and 5 of the plan above, slice 4 of 4.

- **Data.** `ordersSource`: `setAwaitingSent` (setDoc, `mergeFields: ['bakery', FieldPath('awaitingSent', id)]`, the value whole),
  `clearAwaitingSent` (updateDoc FieldPath delete), `claimAwaitingSent` and `restoreAwaitingSentIfAbsent` (`runTransaction`, deciding with
  `claimDecision` / `restoreDecision`; ⚠️ both reject offline). `DraftView.awaitingSent` is the server's map, `{}` in `EMPTY_DRAFT`.
- **Store.** `OrdersSnapshot.awaiting` = `{ questions, busy, ask }`. `questions` is the draft's map plus the questions this device could not
  share (local, answered without a claim), through `awaitingList` over the live lens's suppliers, oldest first; `busy` is the set both banner
  buttons wait on; `ask` is the one question the sender's dialog should show now. `waitForAnswer(sent, handOff)` writes ONE entry per supplier
  with ONE `at` (a refused write keeps the question local and says `awaiting-not-shared`); `answerAwaiting(...)` is the shared `answerAwaiting`
  with the claim, the record (`place` with `sentOnly`), the restore (kept local and retried on `online` when it rejects) and the drop;
  `leaveAskToBanner` is Escape on the dialog. `place` gained `sentOnly` / `sentDraft` (records the STORED quantities filed under that supplier
  even when a line moved, clears only `linesToClear`, the day only when nothing is left, nothing after the record may throw) and a normal
  `place` removes the supplier's question (`forgetAwaitingAfterRecording`). `OrdersDeps` gained `page` (visible / onVisible) and `onOnline`.
- **Screens.** `AwaitingBanners` (under the head on both views, always on the page, rows keyed by supplier, `aria-disabled` while answering,
  focus to the next «Yes» or the search box), `AskHereDialog` (section level; one question at a time, no Cancel; Escape leaves it to the banner;
  never over another dialog — rechecked each second; closes itself and says «Already answered on another device.»), `useAnswerAwaiting` (the
  words of every outcome, «It may already be recorded» as a `useConfirm`).
- **Sends.** `SendPicker` captures `draftQuantities` at the press and calls `waitForAnswer`; `SendScreen` goes back to the list, the confirm
  screen's after-send mode is gone; the supplier screen's «Send» does the same for one supplier; «Send it now» snapshots the draft first and
  records NOTHING, only `waitForAnswer(…, handOff)` with `draft`, then leaves for the list saying who was not reached.
- **The list's button** (`OrderListScreen`): per supplier of the list, the lines not ticked, with the list's frozen quantities, names and units,
  only suppliers the live lens knows; `supplierRoadsOnly`; hidden with nothing left or no road to a supplier; the ticks are not touched.
- **Decisions taken while building.** (1) The question the claim could not make is worded with the live app's «Could not save the order — check
  your network and try again.» (new key `ord.awaiting.couldNotSave`). (2) `ord.orderSent` and `ord.markAsPlaced` were removed with the mode that
  used them. (3) A question this device could not share is asked in the dialog too when the send was a share (the take-back snapshot may
  arrive before the rejection). (4) The banner buttons are native `<button>`s with the Button look: the shared `Button` does not pass
  `aria-disabled`.

## Tablet redesign (16 Nov 2026) — as built

Piece A of `docs/mockups/orders-tablet-2026-11.md` (items 1–6 and the phone); piece B (the Home's «Ordini da fare») is a later PR.
No Firestore data, rules or queries changed: every point reads the streams Orders already had.

- **Shell.** The top bar (venue · date · connection) was drawn on the Home only (`AppShell`, `data-topbar`) when this was built; since 21-22 Nov 2026 it is
  on EVERY section from 700px (no `data-topbar`, `--topbar-h` is never 0, so the split panes keep room for it), and the venue is a switch button on the
  Home only. `Page` holds the offline strip (`OfflineBanner`, «Offline: salvo qui e invio appena torna la rete») under every title, hidden from
  700px everywhere (the bar says the connection). The rail is 104px, icons 27px stroke 2, labels 13.5px/500 in
  `--rail-ink-strong`; the short-window steps trim the padding and drop the brand letter from 755px (646px needed at 648).
- **Title band.** `Page` takes a `band`: white, no line, sticky on the split at exactly `--band-h` (72px; 0 on a phone, where it scrolls
  away and wraps). `OrdersBand`: settings, History, the bell, `ListsDoor` (icon, words, count; words visually hidden under 340px) and,
  at the far right, the send icon, hidden while a supplier is open. Gone: the word row of `OrdersHead`, `TodayOrders` (deleted with
  its keys) and the supplier list's `OrdersFilter`.
- **The grid.** `OrdersGrid` (in `OrdersSection.tsx`): on the split the list column spans both rows (`--orders-list-w`, 344px), `.top`
  holds `DeliveryDoors` and under them `DebtBanner` or «Scegli un fornitore» (`ord.pane.title`), `.detail` the open screen. The two
  lines meet because the list's head (tabs 48px, search 48px, s3/s4 padding) and `.top` are built of the same rows. On a phone the
  doors and the notices are drawn inside `OrdersList` instead (by `split`, as the summary button already was).
- **Tabs.** `OrdersHead` draws «Fornitori» / «Ingredienti» (`aria-pressed`, a `group` named «Vista»), always; `SWAP_OPENER` is the tab
  of the view that arrives. With a screen open beside the list a tab REPLACES that screen's entry with the other view.
- **Groups.** `supplierGroups` (ordersLens): «Da ordinare» (`dueTodayIds` once the server answered, or quantities typed; never one
  closed today), «Preferiti», «Altri fornitori»; each supplier once; no heading when only one group is left. A row moving group is a
  new node: the list hands the focus back to the same supplier's row. «N articoli» sits under the name beside «Da ordinare oggi».
- **«Riapri».** The row's summary button (split) is drawn for a supplier closed today too, and for one due today with nothing typed
  (its only door to «Chiudi come non ordinato» since the chips went; found driving the branch, 16 Nov 2026); on a phone the supplier's head keeps
  «Riepilogo (N)». `FROM_CHIP`, `cameFromChip` and `todayOpener` are gone with the chips.
- **Notices.** `NoticesPanel` has a head (X «Chiudi gli avvisi», «Avvisi»); on the split it takes the bottom-right pane, the open screen
  staying mounted and hidden behind it, and any move gives the pane back.
- **Open supplier.** `SupplierOrderScreen`'s own head: `[X] NAME ›` … `[send]` on the split (X = `useLeave`, named «Chiudi NAME»),
  `[←] NAME ›` … «Riepilogo (N)» `[send]` on a phone; «Cosa vendono» and «+» are gone from it (ITEMS_DOOR / ADD_DOOR no longer
  registered there). The slim bar: `DayLine slim` («Ordine per», `ord.day.deliveryShort`) and «Salvato ✓», then one line, the column
  names Articolo · Unità · Ordine · Giacenza, and `OrderLine compact`: name with the weight inside its button · unit · `[−] qty [+]` ·
  stock, 60px on the split, two levels on a phone, no ×, grey fields, only the block tinted by a quantity.
- **Sending.** `RoadChooser`: «Invia a», one word per road (`ord.send.to.*`), no notes. `SendEditorDialog`: the title is the name
  («ROSSI», «ROSSI (1 di 3)»; one supplier's WhatsApp-chat message is now named too), only the box, named «Messaggio a NAME». The photo
  is off by `ORDER_PHOTO_ON = false` (`orderImage.ts`; `useSendOrder` answers `canSharePhotos` false), its code untouched.
- **«Ordine inviato?».** `AskHereDialog` is the shared `Dialog` with `forced` (no Escape, no backdrop) and `small`: the name, «Ordine
  inviato?», «No» (focused) / «Sì». Every other device keeps the line (`AwaitingBanners`). Asked on any Orders screen.

## Phone push registration — as built (20 Nov 2026)

**The gap.** Mise 2's «Attiva le notifiche» (Orders → Settings) only asked the browser's permission (`askNoticePermission`); it never
registered the phone for server push (`js/push.js` `enablePush` → `rememberToken`). A phone set up since v2.0.0 therefore had no row under
`locations/{lid}/fcm-tokens`: no order-list request (`functions/index.js`), no client order (`notifyClientOrder`), and the «Non far suonare
questo telefono…» switch stayed locked with `ord.mute.noPhone`.

**Decided (the owner, 20 Nov 2026).** The button registers the phone: permission when it is `default`, then the token, then the merged row.
A phone that only granted the permission through the old button sees the button once more and one tap registers it (no prompt).

**Built.**
- `push/phonePush.ts` (+ spec): `pushSupport` reasons as `js/push.js` plus `not-configured` (no VAPID key); `register()` (merge of exactly
  `{ bakery, uid, updatedAt }`, `push-token` / `push-token-uid` kept, old row deleted on rotation, nothing offline, code-only logging, never throws,
  15 s limit on the write); `onForMe(uid)`. Context: `PhonePushContext.tsx`, built in `main.tsx`.
- `session/pushToken.ts` + `firebaseBackend.pushToken()`: Messaging loaded lazily; ⚠️ a local address gets an `emulator-push-<16 hex>` token and the
  real `getToken` is never called. Real hosts: `getToken` with the VAPID key (`vapidKeyForHost`) and `navigator.serviceWorker.ready`.
- Settings block: button (React Aria `isPending` while it works) / status line (focus moves to it after the tap) / `noticesBlocked` /
  `noticesUnsupported` (also for `not-configured`) / NEW `noticesInstallFirst`; failure → NEW `noticesFailed` in a polite live region;
  `noticesAbout` rewritten (the «only with the app open» note is no longer true for order lists and client orders).
- The mute switch's «has a token» is now «registered for me» and updates right after the tap.
- `askNoticePermission` (calendarNotices.ts) removed: nothing else used it.

**Not covered.** A real `getToken` on a real phone and a real push arriving; the iPhone Home-screen path; the preview project (no functions, so
`not-configured`).

**Review fixes (20 Nov 2026).**
- ⚠️ DELIBERATE DIFFERENCE from `js/push.js`: the merged row also carries `muteOrderRequests` = what the switch draws (`phoneMuted()`), so the server
  always matches the screen and a fresh device rings (a shared tablet: A mutes and signs out, the next person registers).
- A phone registered for me whose browser holds no push subscription any more (permission blocked then allowed again, or the server deleted the row)
  gets the button back: `verify()` asks `pushManager.getSubscription()` (local, 15 s limit, skipped on local addresses where the token is made up) and
  clears `push-token` / `push-token-uid`.
- The token step has the same 15 s limit as the write; the registration is remembered only if the session (venue + person) is still the one it was written for.
- `not-configured` and a browser with `Notification` but no `PushManager` still get the permission-only button (the in-app calendar notices need it); once
  granted the line says «on». Focus follows to the sentence that replaces the button (`tabIndex -1`) for blocked / unsupported / install-first too.
- A write cut off by the time limit stays in Firestore's queue (the same exposure as `pushTokenRefresh.ts`).

## The settings gear and the top bar on every section — as built (22 Nov 2026)

Federico, 21-22 Nov 2026: «the bar everywhere» and one settings door in the same place in every section. No Firestore data, rules or queries changed.

- **Top bar.** Drawn on every section from 700px (it was the Home's only since 16 Nov). The venue in it is the SWITCH button on the Home only and the plain
  name elsewhere: a switch reloads the app, and an editor open in another section would lose unsaved edits without the router's blocker ever seeing it.
  Switching stays a Home and Settings action. The offline strip under a title is hidden from 700px everywhere.
- **Gear.** `shell/SettingsGear.tsx` is passed as `Page`'s `band`: an icon-only 48px square right after the title, named «Settings» (the section's own name
  where it has one), `aria-current` while the settings are open beside the list, registered under the section's hand-back so Back lands on it (Bookings
  keeps its own small owed-focus ref for the same). Drawn only for who sees the settings (`canManage`; Bookings: whoever manages them).
- **On a phone** the gear is the section's LIST view's only in Recipes, Suppliers and Food cost (a detail fills the page and has its own Back); on the split it
  stays on every view, and pressing it on its own Settings view does nothing. Phone title bar: a lone gear takes a negative block margin like `.action > button`,
  so a page with it is as tall as one without; Orders' wrapping band keeps its lines apart instead.

## «Close as not ordered» on the supplier's own screen — as built (1 Dec 2026)

- The owner looked for the close on the supplier's screen on 30 Nov 2026; until then its only door was the list row's clipboard icon (split only), so a phone had none.
- `SupplierOrderScreen` asks `closeOffer` exactly as the summary does (only over live records AND a live draft). With nothing typed and the offer `skip`, «Close as not ordered» (the default button, as on the summary; no hint line) takes the place of the grey «Order placed…»; with `reopen`, the «Closed as not ordered today» strip and «Reopen» show (with nothing typed, no grey «Order placed…»; with quantities, the strip plus «Order placed…» and «Clear quantities…»). No offer: as before.
- The pseudo-supplier (no order days) and a supplier switched off (not in the lens) never get an offer, with no extra guard: `todayOrders` finds no order day for them.
- ONE shared hook, `useCloseNotOrdered`, holds the question, the ⚠️ re-check after the answer, the local-first write, the reopen and its refocus; both screens call it. After a close the supplier's screen leaves to the list (`leaveToList`, the focus on the supplier's row), also when opened from a recipe.
