# Mise 2 — architecture

Mise 2 is the rewrite of Mise as ONE tablet-first single-page app in React + TypeScript + Vite.
It lives in this repository beside the old app, which is now the rollback copy: phones run Mise 2
since v2.0.0 (15 Nov 2026). This file is the map: what
is where, why it is that way, and the rules a new screen must follow.

> ⚠️ GitHub Pages builds this repository with Jekyll. A double curly brace or a curly brace
> followed by a percent sign anywhere in a committed Markdown file fails the whole Pages build
> (`tests/mise2-isolation.test.mjs` pins it). Write JSX examples without them.

## The layout

| Folder | What | Package |
|---|---|---|
| `js/`, `*.html`, `*.css`, `sw.js`, `dist/` | the old app, now the ROLLBACK copy (touched only when a task names it) | root, zero dependencies |
| `functions/` | Cloud Functions, shared by both apps | its own |
| `shared/` | pure TypeScript logic, ported from `js/` | `@mise/shared` |
| `app/` | Mise 2 itself | `mise2-app` |
| `docs/` | this file | — |

`app/` and `shared/` are self-contained npm packages, each with its own lockfile and an `.npmrc`
that sets `ignore-scripts=true` (no package runs code at install) and `save-exact=true` (every
version written down exactly). The root `package.json` stays the current app's: no workspaces,
nothing of Mise 2 in its lockfile (`tests/mise2-isolation.test.mjs`).

## Living beside the current app

Mise 2 is served from the SAME origin as the current app. That is deliberate (one sign-in serves
both, and the switch keeps the address) and it has consequences that every change must respect:

- **One IndexedDB.** Auth's record of who is signed in and Firestore's offline cache are shared.
  The npm `firebase` package is pinned to exactly the gstatic version `js/firebase.js` loads, and
  `tests/mise2-ci.test.mjs` fails if they differ; Auth starts with `initializeAuth` and getAuth()'s
  persistence list in its order (`tests/auth-start.test.mjs` pins both apps).
- **One localStorage.** Mise 2 uses the current app's keys with the current app's meaning:
  `active-location`, `offline-cache-uid`, `device-id`, `device-ping-*`, `error-reports`, `usage-*`.
  Either app's sign-out or venue switch runs the same keep-list (`KEEP_PREFIXES`, in
  `js/local-data.js` and `shared/src/local-data.ts`) over the other's keys: a key Mise 2 must keep
  across a venue switch starts with one of those prefixes, in both files. The Stocktake's three keys
  are NOT kept: `inventory-<lid>-<YYYY-MM>` (the month as last seen),
  `inventory-unsaved-<lid>-<YYYY-MM>` (counts typed here that the browser's own database has not
  shown back yet) and `inventory-seen-<lid>-<YYYY-MM>` (this phone has read that month for itself,
  which is what lets a month counted offline be closed offline); the venue is in the key, so a switch wipes them and they cannot cross venues.
  `orders-list-copy` (the current app's key, shape and meaning; `shared/src/list-copy.ts`) is NOT kept either, and must stay
  outside those prefixes on purpose: it holds one venue's supplier and ingredient names, so sign-out and a venue switch must
  wipe it. The keep-list says what SURVIVES; a shared key that must be wiped simply never joins it (`list-copy.spec.ts` pins
  this through both files' `keysToClear`).
  `orders-draft-claims` (the current app's key and shape; `shared/src/draft-journal.ts`, F-15) is NOT kept either, for the same
  reason: one venue's typed Orders quantities that have not reached Firestore's queue yet, wiped by sign-out and a venue switch
  with Firestore's own queue of unsent writes (`draft-journal.spec.ts` pins it through both files' `keysToClear`).
  `bookings-printer-host` and `bookings-printer-plain` (Mise 2 only, `app/src/bookings/printerHost.ts`, bookings step 3: the
  receipt printer's address on the shop's network and «plain letters only», a setting of THIS device) are NOT kept either: the
  printer belongs to a venue's network, so sign-out and a venue switch forget it and the device asks again.
  `orders-draft-refused` (Mise 2 only, `app/src/orders/refusedNote.ts`: a draft write the server refused after the person had left
  Orders, said at the next opening; stamped with the venue and the person) is NOT kept either, for the same reason
  (`shared/src/local-data.spec.ts` pins it through both files' `keysToClear`).
- **One service worker, at one address.** Mise 2's worker is built as `sw.js` at the root of its build
  (`app/sw-plugin.ts` writes the build's constants above `app/sw/worker.js`; hand-written, not Workbox — the
  plugin's header says why), so at the switch it answers at the current app's own address and every installed
  phone updates to it through the current app's own update banner (`{action: 'skipWaiting'}`, honoured
  unchanged). It precaches the whole build but jsPDF's never-loaded optional parts, takes over the current
  app's caches (`theitalianclub-v…`, `firebase-sdk-…`) and touches nothing else: IndexedDB and localStorage are
  the person's (Auth, the offline copy, unsent writes) and only `KEEP_PREFIXES` decides what a sign-out keeps.
  The page (`shell/serviceWorker.ts`) lets ANY waiting worker in when `isBusy()` is false — which is also the
  rollback: the current app's `sw.js` with a higher `CACHE_NAME` takes every phone back. The current app's
  pages answer with their Mise 2 screen (`app/sw/legacy-routes.json`), `order.html` and `reset-password.html`
  go to the network untouched. Built at `/mise2/` beside the current app (the old preview), it leaves the
  current app's caches alone.
- **No App Check, no reCAPTCHA** (his decision, PR #212) — in either app.
- **The same kind of Content-Security-Policy** (`app/csp-plugin.ts`): a classic script right after `<meta charset>`
  first hides the page if another site frames it (frame-buster, security plan B1-2, as on `order.html`,
  `reset-password.html` and `install-guide.html`), then writes the `<meta>` policy, byte-identical on every host but localhost, where the emulators (9099, 8080, 5001) are
  added — as the current app's pages do — with ONE exception since bookings step 3: a device that saved a receipt printer
  (`bookings-printer-host`) adds `https://<that address>` to `connect-src`, only when it matches the strict pattern of a private
  network address (`app/src/bookings/printerHost.ts`, the same pattern the screen checks). `script-src 'self'` (the SDK is bundled, no gstatic), `connect-src` Firestore,
  Auth, the production functions host and `https://www.gov.uk` (bank holidays), `img-src 'self' data:`, and `style-src
  'self'` plus the hashes of the two rules React Aria injects (`touch-action` on pressables; on iOS, `overscroll-behavior`
  while a modal is open; `csp.spec.ts` finds every such rule in the installed library). No `www.google.com`. Built only
  (the dev server's own inline tags would be refused). Loaded in Chromium with the policy, signed in on the emulator,
  every section: no violation (the iOS rule is not on Chromium's path: it is allowed by its hash, unseen there).
  Not allowed, as in the current app: a `blob:` worker, which fflate would start only for a spreadsheet part over
  160 KB (a recipe export is far smaller).
- **The preview publishes only what is allowed.** `build-mise2` (`.github/workflows/preview.yml`)
  builds Mise 2 in a job that holds no Google credential and hands the built files to the deploy
  job, which builds nothing (`tests/preview-hosting.test.mjs`). A branch that carries the switch's Pages build
  (`scripts/build-pages-site.mjs`: the release branch and the PRs into it) previews the site it would put live, at
  `<preview>/mise_app/` — Mise 2 with its service worker and CSP, the current app's `order.html` and reset page, the
  stubs — built by the same script as `pages.yml`; every other branch keeps the current app at the root and Mise 2
  at `/mise2/`. Mise 2 draws no «test data» ribbon there: it is the live page, on the preview project's fake data.

## The stack, and why

| Piece | Version | Why |
|---|---|---|
| React | 19.3.0 | components end the stale-screen bugs of the current app |
| TypeScript | 7.0.2 (`tsc` native) | a missing translation or a wrong field is a build error |
| Vite | 8.3.4 | build target `chrome101, edge101, firefox104, safari16`: the lab tablet (SM-T550, Chrome 101 — its ceiling on Google Play) and iPhone Safari 16.4 |
| React Aria Components | 1.21.1 | accessible controls (focus, keyboard, screen readers) without writing them |
| react-router | 8.4.0 | hash routing (`#/orders`), because GitHub Pages cannot rewrite deep links |
| lucide-react | 1.48.0 | the icon set of the design |
| Firebase | 12.19.0 | the same SDK as the current app (see above) |
| jspdf | 4.2.1 | the recipe export's PDF; loaded only when someone taps Export |
| write-excel-file | 4.1.1 | the recipe export's Excel file; loaded only when someone taps Export |
| Vitest + Testing Library + jsdom | — | specs |
| fflate | 0.8.2 (runtime, `app/` only — the version the current app vendors; ⚠️ NOT 0.8.3, which walks a forged ZIP64 count: see the header of `zipRead.ts` before any upgrade) | opens the zip archives of the invoice import (`app/src/suppliers/invoiceImport/zipRead.ts`; `shared/` has no runtime dependency, so the zip reader is app code); specs also use it to unzip the .xlsx the recipe export wrote |
| Geist / Geist Mono | @fontsource-variable | bundled, so the app starts offline and no third party sees who opens it |

Preact was evaluated in step 2c and NOT adopted: React is about a fifth of the bundle, and React
Aria does not support Preact. The numbers are below.

## `app/src`, folder by folder

- `main.tsx` — loads the phone's language, creates the Firebase backend once, the session store,
  starts telemetry BEFORE the session (so an error during start-up is caught), then renders
  `AppBoundary › I18nProvider › SessionProvider › SessionGate › RouterProvider`.
- `i18n/` — typed messages without a library. `en.ts` is the source of the keys (`as const`);
  `it.ts` is typed against it, so a missing or extra Italian key fails `tsc` and therefore the
  build. `{name}` interpolation; plurals through Intl.PluralRules with the count passed as `n`
  (the current app's name); Italian is a lazy chunk loaded before the first render. Curly
  apostrophes only (a spec refuses `'`).
- `session/` — who is signed in and which venue is open. `session.ts` is the session half of
  `js/firebase.js`, decision for decision, behind an injected backend (`backend.ts`), so every trap
  is a spec with a fake backend (`session.spec.ts`). `firebaseBackend.ts` is the real one.
  `visibility.ts` decides which sections a person sees (the current app's page gate, asked with the session's ROLE: a partial
  owner `canManage` and is told apart from an owner by the role alone) and `readsPurchasePrices` (the rules' `cardAccess(lid,
  'foodcost', 'prices')`: the venue has Food cost and the person runs a side or is shown the card). The session carries `role` (any of
  the five values), `canManage` (an owner, a manager and BOTH partial owners) and `canManageVenue` (owner and manager only: Settings'
  «The venue», the ingredient panel switches, the recipe photo switch). The screens above a venue (sign-in, picker, no access, error)
  and `SessionGate` live here too. Staff slice 1 (13 Nov 2026, `docs/parity/staff-plan.md`) adds joining with a code or a link for an
  account already signed in: `joinLinkBoot.ts` is main.tsx's FIRST import (main.spec.ts pins it) and takes a `#join=<token>` out of the
  address bar and the history entry before the router or the telemetry exist, and again on `popstate`/`hashchange` for a link opened in
  a running tab (that entry becomes the screen the app was on, with the router's own history state, and the event is stopped
  before the router hears it); `joinFlow.ts` holds the invitation (sessionStorage `pending-invite`, the
  current app's key; NOT a localStorage key, so not a KEEP_PREFIXES matter) and the form's state, forgotten after joining, on
  Cancel/«Not now» and on sign-out (session.ts `signOut` clears the stored copy; SessionGate forgets it when a signed-in session goes
  signed-out); `JoinScreen.tsx` is the form (it stays on screen until the server answers: `joinShown` + `keepJoinForm`, fix
  9e0a2dac), `joinErrors.ts` says every refusal in the app's words, `InviteQuestion.tsx` asks somebody already in a venue first
  (through `useLeaveFlow`, waiting while anybody is typing), and `session.ts` gained `redeemJoinCode` (the live callable, through
  `backend.callFunction`, now in `SessionBackend`) and `openJoinedVenue` (the new venue read from the SERVER; a switch with a reload
  when another venue is open). The code never reaches the console, an error report or a usage line (the screen is named `join`).
  Staff slice 2 (13 Nov 2026) adds joining with a NEW account: signed out, «I have a join code» on the sign-in screen (or a link)
  opens `JoinScreen` in its new-account kind (email and password twice, `@mise/shared/credentials`); `session.signUp` creates and
  signs in the account and HOLDS that sign-in (`signUpHeld`: no read, no wipe, no reload) until the join ends — a yes wipes a
  previous person's copy if any, marks `just-joined` and reloads; leaving the form calls `releaseSignUp`. `InstallGuideLink` is the
  door to the current app's `install-guide.html` (`installGuide.ts`), and `home/InstallHint.tsx` asks once on the Home after a
  join. Since the same day a change of venue first sets `leaving` (the gate draws the loading screen, `env.letScreensClose()`
  waits) so every section's listeners stop BEFORE Firestore is terminated.
- `shell/` — the frame: the dark rail (700px and wider: the sections spread over its height, a thin rule and Settings at the foot, no brand letter and no account; its height steps add up in `railHeight.spec.ts`, and since the allergen book (27 Nov 2026) the fullest rail is 13 places: the lab tablet's 648px shows 9 sections, «More» and Settings, while a rail of 12 places still shows all of them with no «More»), the phone tab bar, the ONE top bar since 22 Nov 2026 (left to right: the section's title and gear, which `Page` draws into the bar's slot from 700px through a portal (`titleSlot.ts`, one h1, still focused after a navigation; a booking's own h1 leaves the section's name as plain text and no gear) · the venue and the date, truly centred by a `1fr minmax(0, auto) 1fr` grid, the date hidden under 1000px · «Standby» · the connection, its word hidden under 800px · the account's letter (`AccountMenu`: a link to Settings, on a kiosk Home a menu with «Account» and «Exit», the exit logic in `kiosk/useKioskExit.ts`); in the installed PC app with Window Controls Overlay the bar is the drag region and clears the window buttons; the bar's details: (venue,
  date, connection; on EVERY section from 700px since 21 Nov 2026 (it was the Home's only from 16 Nov; no `data-topbar`, `--topbar-h` is never zeroed), the venue a SWITCH BUTTON on the Home only and the plain name everywhere else (a switch reloads the app, and an editor open in another section would lose its edits without the router asking); with kiosk mode on it also holds `KioskPills`, «Standby» alone (Exit is in the account menu), right before the connection, and shows on a phone too, `data-kiosk` on the shell: word pills from 960px, 48px round icon buttons under it; on a phone the date is dropped and the connection is its dot alone, the words kept for a screen reader, while a long venue name shortens with dots), `Page` (one h1, the tab title, focus on navigation; an optional `action` — ONE small control on the title line, today only Settings' «Log out», whose failure message wraps under the line (from 700px: a row of its own at the right under the bar) — a `gear`, the ONE `SettingsGear` right beside the title (it goes into the bar with it), or a `band`, the OTHER controls of the title line: Orders' sticky row (under the bar from 700px, `--band-h` 64px); on a phone all three follow the title on its line (`shell/SettingsGear.tsx`, an icon-only 48px square, drawn only for who sees the settings; on a phone, in Recipes, Suppliers and Food cost, only on the section's list view); under the title the offline strip, `OfflineBanner`, hidden from 700px everywhere since the bar says the connection), the placeholders, More,
  Not found, Not available. Step 3g-2 adds the holiday, held here so the Home, Settings and the reminder agree:
  `away/` (`awayStore.ts` + `AwayContext.tsx`'s `AwayProvider`, wrapped round the shell by `AppShell`; `useAskComeBack.tsx`,
  `useFocusOnBack.ts`, `awayWords.ts`, and `AwayRefusalAlert.tsx`, the ONE place a refused holiday write is said, in a dialog,
  wherever the person is when the answer lands), `AwayReminder.tsx` (the once-a-day question, mounted once) and `useTodayKey.ts`
  (the device's local day, moved here from `home/`). The `clients` section (the sales owner's, a phone tab, the rail after the Calculator) is in `sections.ts`
  with `screenNameFor` names `clients`, `clients-editor`, `clients-orders`, `clients-ordering`; `SectionRoute` sends that role from a hidden Calculator
  address to `/clients/orders` (`pageWhenRefused`), and `app/sw/legacy-routes.json` maps `clients.html` to `/clients`.
  ⚠️ THE RAIL OF THIRTEEN PLACES AND «MORE» (Cakes, 20 Nov 2026; the allergen book, 27 Nov 2026): with `cakes` the rail could have 12 places,
  with `allergenBook` the fullest has 13 (`RAIL_PLACES_SHORT` = 11 is what a short screen shows). `arrangeSections` returns `railSpill`, the
  last sections of `railTop` that do not fit a short screen (with 13: Stocktake, Food cost and Cakes; with 12: Food cost and Cakes); the rail carries `data-items` (how many places) and every spilled link `data-spill`, and the NUMBERS stay in
  `AppShell.module.css`: data decides which links CAN go under «More», CSS decides WHEN (the steps of the height, the last at 682px (13 places) or 632px (12) and
  below, where the spilled links hide and the «More» link of the rail shows). No script measures the screen. `MorePage` lists the
  sections of the phone's «More» (`data-phone`) and the spilled ones (`data-spill`) and shows by width which are meant: under 700px the
  phone's, from 700px the spilled ones (or «all in the rail»). `railHeight.spec.ts` adds up every step, for 11, 12 and 13 places. ⚠️ The honest consequence: on the lab tablet's 648px a venue that shows everything sees 9 sections,
  «More» and Settings (11 places); only a rail of 12 or fewer places shows all of its sections there.
- `errors/` — `PartBoundary` (a part that fails shows «This part didn't load / Reload», the rest
  keeps working), `RootError` and `AppBoundary` (the whole app).
- `telemetry/` — error reports, the daily device line, the usage record: ports of
  `js/error-report.js`, `js/device-ping.js`, `js/usage.js`, writing through `sinks.ts` exactly the
  shapes `firestore.rules` accepts. Screens are named `m2:<section>` and the build is stamped
  `m2-<7-char commit>`, so the owner's statistics tell the two apps apart.
  The usage line also carries `hours` (active seconds per local hour, `'00'`…`'23'`, each at most
  3600; 6 Nov 2026, current app PR #472), and the day's record keeps the release it last sent, so a
  send that cannot learn its own never wipes it: both apps write the SAME record (`usage-*`), so
  each must keep what the other added.
- `data/` — where every section gets its data from (`DataContext`): one source factory per
  section, built once in `main.tsx` on the session's backend (`createDataServices`), so a screen
  never reaches for Firestore itself. A spec passes fakes instead (`testing/renderApp.tsx`, with
  `testing/fakePastriesSource.ts`), so no screen needs a database to be tested. A section's own
  `*Source.ts` is the only file that knows its collections' paths and shapes.
- `home/` — the Home and its «Da fare» card (step 3g-1, a NEW feature with no original in the current app; `docs/parity/home.md`). `HomeSection` is the section `home`, first in `SECTIONS`, always shown to everybody with the venue open (`visibleSectionIds`, like Settings), so the app opens on it (`StartRedirect`); the phone's tab bar is Home, Orders, Recipes, Calculator, More (the Stocktake moved under «More»). `todosSource.ts` is the data layer (`locations/{lid}/todos`, every key on every document; a tick writes `expireAt` = now + 30 days for Firestore's TTL policy, an untick clears it), `todosStore.ts` + `TodosContext.tsx` hold ONE listener while the Home is on screen and answer `{ status: 'loading' | 'ready' | 'error', items }`; a write is fire-and-forget (the store only listens for a rejection and reports `not-saved` / `no-access`, which the screen says as a status message). `todoModel.ts` is the pure grouping (overdue, today, the next seven days, «Later», «Done»; a ticked item older than 30 days hidden; days moved by calendar days) and `todoWords.ts` the day words; the device's local day as `YYYY-MM-DD` is `shell/useTodayKey.ts` (moved there in 3g-2). `TodoCard` draws the groups (React Aria `Checkbox` per row, the text a button that opens the form, «Later» and «Done» in `ui/FoldedGroup` closed by default) and `TodoForm` is the add/edit form in `ui/FormDialog` (no address; Save closes at once with no question, Back asks «Discard changes?» only with typing, Delete asks; `markBusy` and one `useBlocker` while typed). The fake source is `testing/fakeTodosSource.ts`. Staff slice 6's «Standby» and «Exit» are NOT in the Home any more: since 19 Nov 2026 they are two small pills in the shell's top bar (`shell/KioskPills.tsx`), on the Home and only while kiosk mode is on. Step 3g-2 adds the holiday band above the card (`AwayBand`, a button in the warn tokens that asks «Back already?»; its `onBack` arms `useFocusOnBack`, so after «I am back» the focus goes to the card's Add; the holiday itself is `shell/away/awayStore.ts`, held by the shell), and the once-a-day reminder is `shell/AwayReminder.tsx`, mounted ONCE in `AppShell`: while away, the first time each day a section other than the Home and Settings that this person is SHOWN (`useVisibleSections`) is entered (the rail, the tabs, «More», a door, or the app opened straight into it) it writes today into `away-reminded-date` first and asks, «I am back» the primary button and Continue or Escape keeping the holiday; the section is open behind the question either way. Since the Orders redesign of 16 Nov 2026 the Home also draws «Ordini da fare» (`OrdersDueCard`, the suppliers still to order today, one row each, a tap opens that supplier's order): its data is `useOrdersDue` over `ordersDueSource.ts` (read-only: suppliers, today's `orders-history`, `drafts/current.skipped`), called inside `OrdersDuePart` in its own `PartBoundary`, which tells `HomeSection` only whether the card is drawn (two columns from 1000px only then). So the Home now holds the to-do listener plus these three, the three only for somebody the venue shows Orders to, and none of them for a junk address under `/home`.
- `bookings/` — «Bookings» / «Prenotazioni» (section id `bookings`, 18 Nov 2026, NEW IN MISE 2; `docs/parity/bookings.md`): customers' orders taken at the counter, built the Pastries way — `bookingsSource.ts` (`locations/{lid}/bookings`, one bounded listener; since step 2 the published price list `price-list/bookings` for the editor, its shape in `shared/src/price-list.ts`), `bookingsStore.ts` + `BookingsContext.tsx` (one listener while the section is open; a refused save kept in memory and offered back), `bookingModel.ts` (the pure half: the working copy, the required-field check, what is written, the days), the screens `BookingsSection` (list + booking split from 1000px), `BookingsList`, `BookingDetail`, `BookingEditor`, and the two slips printed from their own host in `<body>` (`slipHost.tsx`, `booking-slip.css`, `booking-slip-page.css` switched on only while printing, scoped by the `slip-printing` class on `<html>`). Its card id `bookings` is in `STAFF_CARDS` (the current app never draws it), its venue switch `sections.bookings` is read by `session/visibility.ts` `venueHasSection`. The Home's «Prenotazioni di oggi» is `home/BookingsTodayPart.tsx`. Deleted 30 days after the booking's day by the scheduled function `deleteOldBookings` (`functions/booking-cleanup-model.js`). Since the bookings settings (the rebuild's step 1) the venue's settings document `config/bookings` (`bookingSettings.ts`: phone asked, WhatsApp reminder, modes, time slots and places per slot, per-piece slips, «Da aggiungere»; every field optional, defaults = the form as before) is held by `BookingsContext.tsx` (`useBookingSettings`, one listener while the section is open) and obeyed by the editor and the booking page; it is edited in «Impostazioni prenotazioni» (`BookingSettingsScreen.tsx`, `/bookings/settings`, whoever manages bookings; it opens only on the server's answer), whose Products group (`SettingsProductsGroup.tsx`, `settingsProducts.ts`) PUBLISHES the price list on Save — Food cost's «Listino prenotazioni» is gone. Since step 3 the two slips can go straight from the device to the shop's receipt printer (Epson FP-81 II RT, a non-fiscal document of its XML protocol over `https://`): `receiptPrinter.ts`, `slipText.ts`, `PrinterScreen.tsx` (`/bookings/printer`, the address kept on the device), and `csp-plugin.ts` adds that address to `connect-src` at load. Since the rebuild's step 2 the form takes the whole width on the split (`fullForm`), its products are compact cards (`ProductCard.tsx`) added one at a time through the product window (`ProductPicker.tsx`, pure half `productPickerModel.ts`: favourites, search or a free name → weight → changes), and a line may carry `weightKg` (the weight of one piece). Since step 4 a booking still to come has «WhatsApp reminder», a `wa.me` link with the message written (`reminderText.ts`: the number with the venue's country code, the message); WhatsApp on the device sends it, nothing goes through a server. Since the rebuild's step 3 the list is a month calendar (`BookingsCalendar.tsx`) over ONE day's rows with «Cerca per nome» and a one-tap «Ritirata» / «Annulla» (the store lays the tap over the listener's copy until the server answers), the products drawn one per line by `BookingLines.tsx`; the ONE listener reads one calendar month (`store.watchMonth`: the calendar's, or an open form's day's), the booking page takes the whole width with the customer's name as its h1 (`Page ownHeading`, `FormBar level={1}`), and a stored `todo` or `ready` both read as open. Since the rebuild's step 4 the slips are the owner's paper ones: «Laboratorio» asks «Uno per pezzo» / «Tutto insieme» (`SlipChoice.tsx` in `useConfirm`) only when the venue's `perPieceSlips` is on and the booking holds a product marked «Chiedi per pezzo»; `labSlips.ts` (pure) gives the slips — one per piece of such a product, one for any other line, or one with everything — and the [N] after the name; the booking page reads the published list through `usePriceList.ts` (shared with the editor); each lab slip is a page of its own (the per-piece ones on the 100 mm page `booking-slip-piece-page.css`) or its own non-fiscal document on the printer, where a note is double size (`receiptPrinter.ts` style `big`) instead of the browser's white-on-black highlight. Name suggestions (19 Nov 2026, Italian venues only): `commonNames.ts` (two lists of WORDS, never people), `nameSuggestions.ts` (pure: `suggestNames`, `applyName`), `CustomerNameField.tsx` (`useNameSuggest`, the floating combobox under «Nome cliente», plugged into the editor's `TextField` by its `suggest` prop).
- `cakes/` — «Cakes» / «Torte» (section id `cakes`, path `/cakes`, 20-21 Nov 2026, NEW IN MISE 2; the plan: memory `piano-torte`): a cake is
  one price-list card in Food cost AND its own document, saved together in ONE batch. Data: the collections `locations/{lid}/cakes/{cakeId}`
  (the whole cake, written whole by `toCakeDocument`: measures, `lines` per tier and part, packaging, price, `ref`, `model` 1; its card is
  `products/cake-<cakeId>`) and `locations/{lid}/cake-settings/reference` (the venue's STANDARD CAKE, since step 4 of the rework (22 Nov 2026) a table of grams per diameter: `rows`, plus `grams` = the table at 22 cm for phones not yet updated; pure half `shared/src/cake-standard.ts`; managers write, whoever sees Food
  cost reads); `cakesSource.ts` listens and saves the standard (`saveStandard`, whole, exactly what `toStandardDocument` builds; the store keeps `standard`, local-first with a rollback), while the cake itself is written by Food cost's `saveProduct` with a
  `companion` (the cake's document in the same batch) and removed by `removeProduct` with one. The pure half is `shared/src/cake-model.ts`
  (the grams rule, `cakeProduct`, `cakeTotals`, `cakeNeeds`, `cakeGeometry`): ONE money engine, every figure comes from Food cost's
  `costProduct` on the product built from the cake. Screens: `CakesSection` (every cake screen is a full page one level down from the list, at every width; from 700px an open cake (never the settings) is a `position: fixed` LAYER over the whole column, the rail left alone, with its own scroll and, under Window Controls Overlay, a drag strip above it (`CakesSection.module.css`); the top bar under it is made `inert` (aria-hidden + tabindex -1 on Chrome 101) by `shell/useCoverBar.ts`; the cake's form is in two columns from 1000px; in Food cost, when the venue has categories, cake cards sit in a display-only «Cakes» group — never saved, a cake carries `categoryId: null`),
  `CakesList` (its «New cake» asks «How do you want to start?»: a standard cake takes the standard table's figures AT ITS OWN DIAMETER (`referenceFor`), one from scratch takes none, `ref: null`; the answer travels in the navigation state, `cakesPath.startOf`), `ReferenceScreen` + `referenceModel.ts` («La torta standard»: the table as text, grey figures worked out live from the nearest typed diameter, add/remove a diameter, the column check; a cake that follows the table keeps following it when its diameter changes, `followStandard` in `cakeEditorModel.ts`), `CakeEditor` / `CakeForm` (working copy + `cakeEditorModel.ts`), `MeasuresCard` (name, diameter with «cm» inside its box, tiers, discs, the disc height (`discHeightCm`, decimal): typed, taken when the box is left; it FOLDS to one summary line, open for a new cake and folded for a saved one, the state held by `CakeForm` so Save with an empty name can open it), `TierParts` (the GUIDED STEPS: base, soak, filling, coating, decoration, then packaging; each recipe row has a ✓ that closes its step and opens the next, the last one opening the «Cost and price» card, which is a card of its own in `CakeForm` (closed at start, body `CostCard`) beside the «Parts of the cake» card, both folding with `FoldTitle` (the Measures card's pattern, with a one-line summary when folded); one step open at a time, UI state only in `cakeStepsModel.ts`, a new cake opens on step 1 and a saved one with every step closed; each open step is a `RecipeCombo`, React Aria's combo box, over `foodcost/useSemiRows` — the same rows Food cost's chooser offers), `CostCard`,
  `CakeStage` (the seam: the lazy `Cake3D`, with `CakeSection2D` as its fallback only — no switch since 21 Nov 2026; ⚠️ three.js is imported ONLY by `Cake3D.tsx` with `import()` and lives in its own `three` chunk that the worker does not precache (`sw-plugin.ts` `ON_DEMAND_PACKAGES`, pinned by `threeLoading.spec.ts` and `shell/worker.spec.ts`); `cake3dModel.ts` is the pure half (layout, home view, picking, labels evenly spaced either side of the cake with leader lines that never cross, what a change makes appear, the fallback decision), `cake3dScene.ts` the meshes — a part that goes from no card to a card in the editor plays a short build animation on its existing meshes (never on opening a cake, no replay), and its callouts say only the recipe name and «g · €» with the raw-material total over the stage; no WebGL, a failed load or reduced motion fall back to the flat drawing with a note), and «What you need» (`NeedDialog`, `needModel.ts`: per semi-finished card or
  down to the ingredients for 1-99 cakes, from the WORKING copy; the PDF through `ui/ExportSheet`, jsPDF loaded lazily; the sheet printed
  from its own host in `<body>`, `needPrintHost.tsx` + `need-print.css`, scoped by the `need-printing` class on `<html>`, the booking slip's
  road). ⚠️ DECLARED EXCEPTION to «a feature never imports another's folder»: `cakes/` imports from `foodcost/` (the provider and store,
  `toProductDocument`, `marginPointFor`, `PickDialog`, `SuggestedPrice`, `NumberBox`, messages), the same kind as `clients/` → `calculator/`
  and `labels/` → `recipes/`; and, since 22 Nov 2026 (cakes step 5), from `recipes/` (`recipeDocument.ts`, `newRecipeId`, `editPath`, `FROM_CAKE`) for «+ New recipe». ⚠️ «+ NEW RECIPE “…”» (the last option of a step's search box, `RecipeCombo`'s `newRecipe`, only for a typed name no card has (a name that is a RECIPE with no card offers «+ “…” from Recipes» instead — the card only, `createProductsFromRecipes`, no alert; a recipe whose card exists offers nothing), only for whoever is shown Recipes — `visibleSectionIds(...).has('recipes')`) makes, in ONE batch (`FoodcostSource.createRecipeWithCard`, the store's local-first `createRecipeWithCard`), the catalogue's own document for a name alone (`recipes/recipeDocument.ts`, the very function `saveRecipe` builds its document with; `recipeDocument.spec.ts` pins its keys against `firestore.rules`) and its semi card `recipe-<id>` (`productFromRecipe(…, 'semi')` + `toProductDocument`, ⚠️ with its ONE line forced to `qtyKg: 1` and no weighing, so the card prices itself the day the recipe is filled in); a refusal takes both off and the cake's line with them (`recipe-not-created`). The card is put on the step and a dialog says so («Recipe created»); «Open in Recipes» PARKS the unsaved cake (`cakeParking.ts`: ⚠️ MODULE-LEVEL memory, because Cakes' providers are unmounted while the person is in the Recipes; since 22 Nov 2026 a dirty cake form (and every parked copy) is ALSO written to `localStorage` under `cake-unsaved-v1` (no kept prefix, so a sign-out or venue switch wipes it; 500 ms after the last change, at once when the page is hidden; read back field by field for the same uid and venue only, a broken copy thrown away; removed at Save, Discard, Delete and when the shell clears the shelf) and `restoreCakesFromDevice` puts it back on the shelf when Cakes opens, so a close nobody could stop still ends in «Unsaved cake: …»; NO `markBusy` on purpose, see `session/busy.ts`; every copy carries its uid and venue and is returned only to them, and the shell clears the shelf when either changes; a new cake's id rides in the history entry's state, `parkedCake`) and opens `/recipes/<id>/edit` with `FROM_CAKE` (Back and Save there are the browser's Back, to the cake; the cake's blocker stays quiet for that move). The cake form takes its parked copy back when it mounts and drops it; the list shows «Unsaved cake: <name>» (Resume / Discard, asked first, the buttons named after the cake) for a copy left parked; a restored copy drops a line whose `recipe-` card is gone, and Resume with a new cake already open remounts the form (the blocker asks first when it is dirty). A card with no cost reads «cost incomplete» in the 3D callout (not «no price»). ⚠️ THE OTHER WAY NEVER: Food cost imports NOTHING from `cakes/`; its read-only card for a cake builds the link
  from `sectionById('cakes').path` and the shared `cakeIdOfProduct`. ONE localStorage key, `cake-unsaved-v1` (`cakes/cakeParking.ts`): while a cake form is dirty a copy of the unsaved cake is
  written there (read back field by field, for the same account and venue only), so a close nobody could stop (a tablet's recent apps) still
  finds «Unsaved cake: …» in the list. ⚠️ DELIBERATELY NOT UNDER `KEEP_PREFIXES`: it holds a venue's cake, so a sign-out or a venue switch wipes it
  (`cakeParking.device.spec.tsx` pins that with `keysToClear`). Everything else is memory and Firestore's offline cache. The section's gate is Food cost's (`session/visibility.ts`, no card id of its own).
  ⚠️ THE WHOLE CAKE'S LABEL (Torte step 2b, 23 Nov 2026; `shared/src/cake-label-model.ts`, `cakes/CakeLabelRow.tsx`, `CakeLabelView.tsx`, `useCakeLabel.ts`): NO LABEL LAW IS WRITTEN FOR CAKES. `cakeLabelRecipe` turns the cake
  (`resolveLines`: every tier and part, packaging never) into ONE synthetic recipe — each card scaled by `readyKg ÷ productCooking(card).outputKg` into its RAW components (a recipe line stays a recipe row,
  an ingredient an ingredient row, pieces keep their unit and end the list without a weight, a semi line is the same walk one level down, depth `MAX_SEMI_DEPTH`, a chain guard), `lossPct` = what the cards together lose in the oven — and hands it to
  `buildLabel` / `recipeAllergens`, so the gate (one unchecked ingredient anywhere refuses the label), the weight order, contains / may contain and the nutrition per 100 g of the FINISHED cake are the recipe label's own code.
  `cakeLabel` answers `empty` / `blocked` / `ready`; a card that cannot be walked (gone, no weights, a loop, too deep) is a PROBLEM that refuses the label (its rows are missing, so the verdict over the rest would look complete), and
  every refused row is mapped back to the card that holds it (`rowCard`). The row «Cake label» sits under «Cost and price» (a button in an h3, summary line: «Contains: …» / what is missing); it opens a full-screen VIEW INSIDE the form (state,
  not a route: `CakeForm` hides its own `<section>` with `hidden`, so nothing typed is remounted or lost; Back and Escape close it, the focus returns to the row and the scroll to where it was; works on an unsaved cake). The view's body is
  `recipes/LabelBody.tsx`, factored out of `LabelScreen` and shared (props: the `recipe` buildLabel reads, `shelfLifeDays`, `netWeightG`, `source` = the tables to judge by + loaded + unreadable, `intro`, `refusal`, `afterCard`): the switch,
  the paper at real size, the three print roads and copy / send are the SAME function, started under its own `RecipesProvider` ONLY while the view is open (label settings, paper, the shop computer's heartbeat: P14), while the cake is JUDGED by
  the recipes and ingredients Food cost already holds (`FoodcostSnapshot.ingredientsFailed` is new: a refused ingredients stream means «cannot be read», never a label from what is held). «Open the ingredient» (`/suppliers/ingredient/<id>`,
  `ingredientCardPath`, pinned to `suppliersPath` by `CakeLabelView.spec.tsx`) and «Open in Recipes» go through `CakeForm.parkAndGo` (the unsaved copy is set aside, as for «+ New recipe»), each only for whoever is shown that section.
- `kiosk/` — kiosk mode for the lab tablet (staff slice 5, `docs/parity/staff-plan.md`): a setting of ONE DEVICE, never written to
  Firestore. `kioskSettings.ts` reads and saves `kiosk-mode` (the current app's key and JSON shape, through `@mise/shared/kiosk-model`;
  `kiosk-` is in KEEP_PREFIXES) and hears another tab's change; `kioskController.ts` is the runtime of `js/kiosk.js` behind an injected
  environment (the idle → rest → night timeline on a 15 s tick, the screen lock per state, the reload rules of #406); `wakeTap.ts`
  swallows the waking tap at the window in the capture phase and lifts the cover only after the finger has lifted; `RestScreen.tsx`
  draws the black cover on `<body>` above every layer (z-index 400), a button named «Tap to continue»; `Kiosk.tsx` is mounted ONCE in
  `main.tsx` beside `SessionGate`, so it sees every state of the session. ⚠️ The cover HOLDS `markBusy()` (and, on a kiosk tablet whose
  screen is held on, so does 30 seconds without a touch), so neither the service worker's update nor the session's copy check reloads
  under it; at the rest→night tick, with a release waiting and nobody else busy, it lets go of its hold after writing the night resume
  (`kiosk-resume` in sessionStorage), and the shell's ONE update path (`shell/serviceWorker.ts`, which asks `isBusy()`) lets the worker
  in; a release that waited under the cover is let in the same way by the waking tap, the cover saying «reloading»; `session/busy.ts`
  gained `isBusyApartFrom()` for it. `<Kiosk />` has its own `PartBoundary`. Staff slice 6 adds the cover's Orders lines, only for somebody the venue shows Orders to: `restOrders.ts` (the port of
  `js/kiosk-orders.js`: `fetchRestSections` through `orders/kioskFeed.ts`, and `createRestOrdersFeed`, one-time reads while resting,
  every 15 minutes, an answer younger than that reused) over `kioskOrdersSource.ts` (`kioskOrders` in the data services: config/orders,
  suppliers, this work week's orders-history, drafts/current, read-only), or the open Orders section's live answer
  (`liveOrdersLines.ts`, registered by `orders/OrdersContext.tsx`, when nothing is read); and «Rest now» (`restNow.ts`, a tiny register
  the Home's band calls; the controller's `restNow()` arms the waking tap only after `REST_NOW_GUARD_MS`).
  Since 20 Nov 2026 the cover is TWO HALVES below the corner block: «To do today» on the left (every role, not gated by Orders: `kioskTodosSource.ts` one `where('done','==',false)` read of `locations/{lid}/todos`, `kioskTodos` in the data services; `restTodos.ts` the pure filter/sort/cap-4 (`day <= work day`, overdue first and marked «overdue»); `restTodosFeed.ts` the same 15-minute timing as the Orders feed) and the Orders sections on the right (the Italian arrivals title is «In consegna oggi» in Mise 2 only), a 1px `--kiosk-line` divider, stacked under 700px; one half alone is centred as before. ⚠️ `kioskTodosSource.ts` repeats the collection name of `home/todosSource.ts` (a feature never imports another's source).
  ⚠️ **Four deliberate exceptions to «a feature never imports another feature's folder»**, all for the kiosk, whose cover lives outside every section:
  `orders/OrdersContext.tsx` imports `kiosk/liveOrdersLines` (the open section registers its live answer for the cover, one tiny register);
  `kiosk/restOrders.ts` imports `orders/kioskFeed` (the cover must use Orders' own rules, so it can never disagree with the section);
  `shell/KioskPills.tsx` imports `kiosk/*` (the top bar's «Standby» and «Exit» ask the kiosk, which owns the cover and the setting), and `shell/AppShell.tsx` reads `kiosk/kioskSettings` to know the bar carries them;
  `settings/DeviceCard.tsx` imports `kiosk/*` (the card edits the kiosk's one-device setting through its own reader and writer).
- `pastries/` — the first real section, and the pattern for the next: a source (`pastriesSource.ts`,
  the Firestore half, a port of `js/pastries/firebase-pastries.js`), a store (`pastriesStore.ts`,
  plain TypeScript with no React: the seven days, tonight's confirmations and the lock, the
  records), a context that starts it when the section opens and stops it when it closes
  (`PastriesContext.tsx`), and the screens: `PastriesSection` (the frame and the address),
  `DaysNav`, `DayPanel`, `Editor`, `Records`. `shell/sectionScreens.ts` lists it, so its code is
  fetched only when somebody opens it. Its parity list is `docs/parity/pastries.md`.
- `stocktake/` — the Stocktake («Magazzino»), the second section, built the same way: a source
  (`stocktakeSource.ts`, a port of `js/inventory/firebase-inventory.js`: one month's document, the
  ingredients, their prices, a month's orders read once), a store (`stocktakeStore.ts`: ONE month at
  a time — `openMonth()` follows the month in the address — with the outbox of `inventory-outbox`,
  local-first and never rolled back, a closed month refusing every change, and nothing typed into
  a box until the month has answered once; a close, a carry and a fill wait for `ready`, and the list's words for
  `listStatus`, both decided by `@mise/shared/inventory-model` — `monthReady`, `listStatus`, `withoutEmptyMaps`, the
  current app's PR #440/#442), a context (`StocktakeContext.tsx`), and the screens:
  `StocktakeSection` (the frame, the address `/stocktake/<YYYY-MM>[/product/<id>|/cost]`, the
  split from 1000px), `MonthBar`, `CountList` with `ProductRow` and `CountBox`, `StocktakeProduct`,
  `StocktakeCost`, `MonthActions`. The money comes from the venue's country through
  `session/useMoney.ts`. Its parity list is `docs/parity/stocktake.md`.
- `foodcost/` — Food cost, the third section. ⚠️ **Since step B2 (29 Nov 2026) FOOD COST IS VIEW-ONLY**: a card is made and edited in the Ricettario (the recipe's Food cost sheet). `FoodcostDetail` draws `ProductEditor viewOnly` — always the read view (`ProductRead`: no pencil, no lab mode, never the form, even with nothing costed or by a typed address); Delete only on an ORPHAN (a card with no recipe left, `recipeOfCard.ts` / `isOrphanCard`: «No recipe», whoever runs the place); and, for whoever is shown the Ricettario (`visibleSectionIds(...).has('recipes')`) and a card that is not a cake's nor an orphan, two buttons: «Edit in Recipes» (`/recipes/<rid>/cost/<pid>/edit`, `shared/recipe-link` `recipeCostEditAddress`) and «Open the recipe» (`/recipes/<rid>`), both pushed with `FROM_FOODCOST_CARD`, so Save and Back from that editor — and the recipe's Back — are the browser's Back, which returns to THIS card (`recipes/recipeCostRoutes.ts` `cameFromAbove` / `deleteExit`, `RecipesDetail`). `foodcostReturn.ts` carries what an address cannot (module state, the section being unmounted meanwhile): the card, how far the page, the split's right-hand side and the list behind a phone's card were scrolled, and which of the two buttons is owed the focus; a card deleted meanwhile lands on the list with «Product deleted.». The list has no «New product» and no box of cards from the recipe book; an empty list says «No cards yet / Cards are made from recipes.» with «Open Recipes» (only for whoever is shown the Ricettario). `/food-cost/new`, `/food-cost?recipe=` and `/food-cost?using=` (and a `?recipe=`/`?using=` on a card) all REPLACE themselves with the clean address (`resolveFoodcostPath`). Removed with it: `RecipeEntry.tsx`, the narrowed list and its bar, `FromBookBox`/`FromBookDialog`, the `Origin` plumbing, `recipeDepth`/`useBackToRecipe` (`createProductsFromRecipes` stays on the store: Cakes uses it). The editing screens (`ProductEditor`, `ProductForm`, `ProductRead` without `viewOnly`) live on only inside the Ricettario's sheet, and in the specs through `testing/renderCardEditor.tsx`. ⚠️ Step A (28 Nov 2026): its product screens can be HOSTED by the Ricettario: `productRoutes.ts` (`ProductRoutes` ⚠️ `testing/renderCardEditor.tsx` mounts the editor WITHOUT `ProductRoutes` (the host's addresses): the in-place exit branch of `ProductEditor` (`routes === null`: Save and Back step out inside the screen) is now reached ONLY by the specs, since Food cost no longer draws the editor — kept for now, to be removed in a later step.
  context, null = Food cost as it was; `useProductExit`, `useOpenBelow`, `useHistoryLeave`, `useAfterFirstSave` branch on it), `RecipeCostHost.tsx` (the
  lazy host, since step B1 (29 Nov 2026) the Food cost SHEET of a recipe: the CONTENT of the modal `recipes/CostScreen` draws with `ui/SheetDialog` — the preview through `ProductRead` with its sheet bar, the editor through `ProductEditor form`, a new card, the margin history — over the ONE store of the Ricettario visit, no `FoodcostProvider` of its own), `RecipeCostFigures.tsx` + `cardFigures.ts` (the figures of the recipe page's card, the models' numbers only), `heldCostStore.ts` (the slot's store: made once per visit, its messages and its unsent-write marker held for the whole visit), `recipeCards.ts` (`RecipeCostList.tsx` is gone); `ProductRoutes` also carries `edit`, `pushState` and `deleteExit` for the sheet; and
  `shared/src/card-name.ts` derives the name a `recipe-<id>` card is SHOWN under (its recipe's) in `foodcostStore.build()`, with no data write. Built the same way: a source (`foodcostSource.ts`, a
  port of `js/foodcost/firebase-foodcost.js`: products written whole with their margin point in the
  same batch, a product made from the recipe book created by a transaction that reads the SERVER first — `createProductIfAbsent`, which fails offline instead of queueing —, the recipes and the ingredients with their prices read to cost a product, the suppliers read for their names only (step 4, POST-SWITCH: `watchSuppliers`, quiet, kept in the store's memory, never in the phone's storage), the hourly
  labour cost, a product's history read once), a store (`foodcostStore.ts`: local-first and never
  stuck, a refused write rolled back and said as a `FoodcostMessage`, an empty answer from the
  browser's own database not believed over a copy that had products, the labour rate watched only
  for whoever runs the place, and `createProductsFromRecipes`, the one write that is NOT local-first: it waits for the server, counts made / skipped / failed and writes nothing offline), a context (`FoodcostContext.tsx`) and the screens: `FoodcostSection`
  (the frame, the split from 1000px, the scroll it owns and the hand-back of the focus),
  `FoodcostList` with `ProductRow` (worst food cost first, the light as a dot AND a word; a search box over the names; below 1000px a
  tap on a row opens `ProductPreviewDialog` with `PreviewPanel` — five figures, the rest behind «Details», and under the partial-price warning a closed «Which?» list of what has no price (`unpricedParts`), read-only — and «Open the card» goes on to the product,
  from 1000px the card opens beside the list),
  (`FromBookBox` + `FromBookDialog`, item 29, were removed in step B2: the bulk «Cards from the recipe book» has no replacement; `docs/parity/foodcost.md`, «Products from the recipe book as built», is history), `ProductEditor` (the product's own screen: a wrapper that follows the id in the address and waits
  for the product, and — in the Ricettario's sheet and in the editor's specs — shows it to READ first — `ProductRead`: `ProductSummary`, then the sections as plain text from `ReadSections` (since 11 Nov 2026 no «Full card» frame: each section is a `CardSection` with a «?» from `ui/HelpToggle`; «Made of», «Baking» and «Work» have a read-view «?» text, `fc.help.*Read`) and a closed «Cost breakdown» (`PerKgBlock`), following the stored product live; the pencil swaps it for
  `ProductForm` and Save/Back swap it back, the choice kept in the wrapper's state and not in the address, a new product and one with nothing costed opening straight in the form (but a product saved before model 3 still waiting for the recipes, which opens to read, its pencil held) — around `ProductForm`, keyed on the id, which copies the product once and works on
  that copy, laid out in the same six `CardSection`s — with `SuggestedPrice` (the old `ProductAnswer` box is gone: its figures are the summary's, `summaryExtras.ts` adds the kilo, the whole batch, the net price and the labour share to `PreviewPanel`), `LineRow` (each line draws its money, `lineCost.ts`'s rate and amount, at the right-hand end of its amount row, in the read view too; `lineMoney()` in `lineNotes.ts` guards it; ⚠️ «— No price» replaces the note that said the same, never 0; an ingredient line offers only the units its price converts to, `lineUnits.ts`, plus its own saved unit, and one unit alone is fixed text), `MadeOfFoot` (the «Raw dough» foot of «Made of», form and read view: `madeOfFootModel.ts` takes the raw total from `productCooking` and the money from `batchTotals`, no packaging), `CookingSection` (the product's own «Cottura» boxes; it was `WeighingPair`), `NameSuggest`, `NumberBox`, the
  chooser `PickDialog` (an ingredient option names its supplier on a second line, and `LineRow` names it under an ingredient line's name — both through `supplierOf.ts` and `supplierLabel()`, step 4; `docs/parity/foodcost.md`, «Step 4 — supplier …») and the `VatGuideDialog`; the working copy's rules are in
  `productEditorModel.ts`; ⚠️ a recipe line carries a `unit` (g or kg, memory only, opened on grams) and its `qty` is the text in
  that unit — `recipeLineKg` is the only way to its stored kilos; `docs/parity/foodcost.md`, «Recipe line in grams as built»), `MarginHistory`, `FoodcostSettings` (the hourly labour cost, only for
  whoever runs the place; it waits for the rate before it copies it). Addresses, in
  `foodcostPath.ts` (ids split before they are decoded): `/food-cost`, `/product/<id>`,
  `/product/<id>/history`, `/settings`, `/prices`; anything else (`/new` too) goes back to the list. The usage record names
  four screens: `foodcost`, `foodcost-product`, `foodcost-history`,
  `foodcost-settings`. `foodcostNav.ts` and `handBack.ts` are this section's copies of the
  Stocktake's (a feature never imports from another feature's folder). The money comes from the
  venue's country (`session/useMoney.ts`), the percentages and dates from the interface language.
  Its parity list is `docs/parity/foodcost.md`.
  ⚠️ PRODUCT MODEL 4 — CATEGORIES AND SEMI-FINISHED CARDS (the cakes plan, step 1, 20 Nov 2026): a card has a `kind` ('finished', the default, or
  'semi') and a `categoryId`; a line of «Made of» may be `{kind:'semi', productId, qtyKg}`, another card used inside this one. The maths stays ONE
  engine in `shared/`: `componentLineCost` costs a semi line at qtyKg × the card's cost per kilo (the figure `costPerKg(card, tables, {packaging:false})`
  gives, its own loss inside), its labour per kilo is the card's total labour (own + its semi cards', recursively) ÷ its kilos and stays beside the
  materials, `semiCardCost` is the same figure for the list, the chooser and the editor, `semiReachable` / `wouldLoop` grey out what would make a loop
  (a loop or a chain deeper than `MAX_SEMI_DEPTH` = 4 reads `'card-loop'`, never a cost of 0), `costPerKg` opens a semi line into the card's own rows
  (the reusable opening the cakes' shopping list will read), `CostTables.products` carries every card by id (the store builds it). In `app/src/foodcost/`:
  `categoriesModel.ts` (reading the `foodcost-categories` documents, `cardCategories`: the groups are the Ricettario's WORDS (`config/labels.recipeCategories`, the source's
  `watchRecipeCategories`, read only; the hook `useCardCategories`) and a recipe's card follows its recipe, any other card the word its document's name matches (`categoryKey`) —
  falling back to the documents' own names when the words cannot be read; which groups are open), NO categories dialog (it moved to `recipes/`: Food cost makes no category;
  the card editor creates a document through `foodcostStore.saveCategory` when it picks a word that has none), the list in groups (`ui/CollapsibleGroup`, all closed to begin with),
  `SemiSections` («Cost per kg» and «Used in»), `semiWords.ts` (the pill and «materials · labour» words), the chooser's semi-finished choice (`PickDialog`) and
  a kind choice per recipe in «Cards from the recipe book» (since B2 only Cakes' store call keeps that write). `docs/parity/foodcost.md`, «Categories and semi-finished cards — as built».
  «Suggested prices» (28 Nov 2026, `/food-cost/prices`, view `{ kind: 'prices' }` of `foodcostPath.ts`): `FoodcostPrices.tsx` + `.module.css` (every FINISHED card with only its suggested gross price, grouped as the list is, full width on every size: the section hides the list column for this view), `pricesModel.ts` (the pure half: `priceRow` is the sum of `SuggestedPrice.tsx`, the order, the filters written in the address query `?cat=…&q=…`). Opened with `FROM_LIST`; a product opened from it is a PUSH (never the split's lateral replace), so its Back and the browser's return to the sheet with its filters; `handBack.viaPrices()` gives the focus back to the sheet's own row. `docs/parity/foodcost.md`, «Suggested prices list — as built».
  ⚠️ LAB MODE (step 5 of the Food cost plan, `app/src/foodcost/lab/`, 12 Nov 2026): a full-screen, one-step-at-a-time flow for producing a batch,
  opened ONLY from the READ view of a saved product — since step B2 only in the Ricettario's Food cost sheet, never in Food cost's own card (`LabEntry` under the summary: a big «Produce in the lab» and, when a production is open, a
  banner with the live clock and «Resume»; the edit form has no door, so unsaved edits can never be lost or mixed in) and drawn by `LabMode` +
  `LabSteps` on React Aria's `ModalOverlay` (so the chooser and the save question stack on it). Pure parts, all under Node: `labModel.ts` (the steps
  with / without «Pieces made», the draft and its moves, `applyLab` — the LATEST saved product with the day's weights laid on it — and `labNumbers`,
  which reads every figure from the SAME shared functions the card reads, so the lab has no sum of its own), `labClock.ts` (the clock is
  `now − startedAt`, never a count of ticks), `keypadRules.ts` (six digits, one comma, Backspace), `labDraft.ts` (the draft in `localStorage` under
  `foodcost-lab-draft:<venue>:<product>`, parsed field by field, clamped, a corrupt one removed — NOT under `KEEP_PREFIXES`, so a sign-out or a
  venue switch wipes it, like the Recipe book's mix in progress; both ask first when one exists, `session/pendingLabWork.ts`) and `labSave.ts` (the plan of «Save to the card»: same limits and the same
  margin point as the card's Save, `marginPointFor` of `productEditorModel.ts`, written through `store.saveProduct`). `docs/parity/foodcost.md`,
  «Lab mode as built».
  ⚠️ PRODUCT MODEL 3 (step 2 of the Food cost plan, 11 Nov 2026): a product's recipe line is RAW kilos and the product owns its oven
  loss (`rawGrams`, `cookedGrams`). Products saved before are converted on read (`currentProduct`, which every cost function calls), so
  `ProductEditor` opens a legacy product with recipe lines as a FORM only on the server's word about the recipes (or, with no signal
  or a dead stream, on this phone's copy when it holds every recipe of the lines), and to READ on the copy after `COPY_WAIT_MS`, its
  pencil held until the form may open; every save writes
  model 3, which the current app (model 2) cannot save over (`docs/parity/foodcost.md`, «The product's own oven loss as built»).
  Step 3d-7 slice B (a recipe opening Food cost through `?recipe=` / `?using=`, `RecipeEntry`, `recipeDepth`) is HISTORY: step A moved the recipe's cost screens into the Ricettario and step B2 retired the old addresses (they redirect to the list). `copyWait.ts` is the wait before the read view and the form trust a copy only this phone holds (`COPY_WAIT_MS`). The way back from the Ricettario to a Food cost card is `foodcostReturn.ts` (see the first paragraph); the recipe side (the sheet, `recipeReturn.ts` bringing the recipe back with its focus and scroll) is in the `recipes/` entry below. ⚠️ Food cost target PER CATEGORY (12 Dec 2026): `targetsModel.ts` (keys, rows, `cardsWithOwnTarget`), the store's `targets` / `saveTargets`, the first card of `FoodcostSettings` (with `OwnTargetQuestion`, the three-answer Save), `TargetField` (the card's and the cake's box: placeholder, note, «Back to …») and `FoodCostGuideButton` / `FoodCostGuideDialog` (the «?»; its food names come from `shared/foodcost-guide.ts` by COUNTRY); which target a card is measured against is decided ONLY by `effectiveTarget` (`shared/foodcost-model.ts`).
- `calculator/` — the Calculator, the fourth section, built the same way. Step 3c-1 is in slices; after
  slice A it holds the data layer (`calculatorSource.ts`, a port of the Calculator's half of
  `js/firebase.js`; `calculatorStore.ts`: the configuration, the linked catalogue recipes watched one by
  one and the 30 days of logs, local-first, with the current app's `calculator-config` and `logs-cache`
  copies; `CalculatorContext.tsx`) and the work view: `CalculatorSection` (the frame and the address),
  `RecipeTabs` (a tab list for two to four recipes, a plain h2 for one), `RecipePanel` (a recipe's entries
  by its logic — the leavening knob, trays, total, orders, extra dough — and its scaled recipe),
  `OrderCards`, `NumberField` (the current app's number-box behaviour: a 0 empties on tap, an empty box
  comes back as 0), `ResultCard` (rows, total, divisor, crates, and the sentence of a recipe that cannot
  be calculated). Since 8 Nov 2026 (port of the current app's #424) every `RecipePanel` STARTS with a status line saying
  why a linked tab cannot be calculated (`showsSourceProblem`: linked, a problem, not still loading), shown before anything
  is typed, and a tab with a problem closes its `ResultCard`; Settings › Recipes counts a linked recipe's own rows
  (`ingredientCount`). `docs/parity/calculator.md`, «Linked recipes with litres, the problem line and the row count as built». Since 9 Nov 2026 `calculatorSource.saveClients` and the store option `clientsOnly` (`CalculatorProvider clientsOnly`) save ONLY the clients (a transaction with `update`, refused before any write by `needsCalculatorSave`) and watch no logs, for the sales owner; no screen uses them until the Clients section (`docs/parity/calculator.md`, «Clients-only save as built»). Addresses, in `calculatorPath.ts` (ids split before they are decoded): `/calculator` and
  `/calculator/<recipeId>`; an unknown or hidden recipe goes to the first visible one by replacing the
  address, and picking a tab REPLACES the entry too. The usage record names one screen, `calculator`. From
  1000px the entries are on the left and the recipe on the right, sticking to the top (`RecipePanel.module.css`).
  What each tab remembers lives in the current app's own `localStorage` keys (`calculatorTabState.ts`,
  spelled by `shared/src/calculator-tab-keys.ts`): both apps read each other's numbers, `touched-<rid>` is
  written only where a number is typed or an option picked, and the new-work-day sweep (4 am) clears a stale
  tab before it is first drawn and when the app comes back to the foreground — never while it is on screen
  (`TabStateContext.tsx`). The maths is the shared ports (`calculateTab` in `calculatorResult.ts` only wires
  them). Slice B adds the rest of the work view. The recipe is shown only once the dough was confirmed
  (`revealed-<rid>`, and `lock-<rid>` `{"locked":bool,"logId":string|null}`, both the current app's keys: a
  tab confirmed there is confirmed here), and then it is the FIRST node of the panel (moved, never reordered
  with CSS), otherwise it sits just before «Reset all fields». Confirm (`runConfirm` of `shared/src/confirm-flow.ts`:
  a Today/Tomorrow dialog unless `askDoughDay` is off) builds the version in `calculatorSave.ts` from the
  recipe the screen shows (`sheetRecipe`), hands it to the store's `confirmDough`, writes `revealed` and
  `lock`, locks every box but the divisor and tells the usage record (`dough-confirmed`); a tab that cannot be
  calculated is refused in a dialog with the screen's own sentence; a full log leaves the tab open. Edit asks,
  then unlocks keeping the link; Reset asks (danger) and goes through the ONE forget function. The store's
  messages (`calculatorMessages.ts`) reach the section's `StatusMessage`. `ResultCard` also holds the
  full-screen view (`RecipeFullScreen`: a native `<dialog>`, six text sizes in `mise.calcZoomStep`), Copy
  (`clipboard.ts`, raced against 2 s) and Send (`ui/SendSheet.tsx`, the shared «which road» sheet: WhatsApp
  with no recipient, or the mail app). jsdom has no modal `<dialog>`: `testing/setup.ts` gives it
  `showModal`/`close`. Step 3c-2 adds Settings, one level below the work view: a Settings button at the top of the
  work view and of the empty states (none while «Loading…»; «Add a recipe» and «Choose which to show» beside it),
  and the addresses `/calculator/settings` (the hub, `CalculatorSettings`, with the two switches that save on the
  tap and show «Saved ✓»), `/extra`, `/divisor[/<recipeId>]`, `/log`, `/clients[/<id>]` and
  `/recipes[/<id>|/new]`; `settings` as the first segment always means Settings. The usage record names every
  address under Settings `settings` (`calculatorScreenName` in `shell/sections.ts`). Extra, Divisor and Log are each
  a `SettingsEditor` (a working copy, Save disabled until it differs, the question, the discard question through
  `useBlocker`, `markBusy` while dirty, a second tap ignored while a save is in the air); Clients
  (`ClientsEditor` › `ClientList` with a React Aria `GridList` drag-and-drop reorder, `ClientScreen`,
  `ProductCard`) and Recipes (`RecipesEditor` › `RecipeList`, an accordion, `AddRecipeScreen` — the choice at `/recipes/new`, the recipe
  book's recipes first, 12 Nov 2026 — and `RecipeScreen` with `SourceBox`, `LeaveningBox`, the `CataloguePicker` and, for a
  recipe's own rows, a Reorder mode that reuses `recipes/ReorderRows`) hold ONE working copy ABOVE their list and detail, so moving between
  them keeps the edits, and ONE blocker each (a router supports one) asking both «leave without saving?» and
  «discard this new …?». All of them save through ONE path, `useSaveConfig` (a port of `saveConfigOrSay`), and
  write over the LATEST configuration only what they own. ⚠️ They open only once the SERVER has answered
  (`configFromServer` in the store, `SettingsScreens`): the browser's own database answers at once with whatever
  this phone last saw, and a tablet reopening straight onto an editor would otherwise save yesterday's address book
  over today's; the store also sends nothing before that answer. Linking a recipe to the Catalogue stamps row ids in
  a transaction on the recipe AS THE SERVER HOLDS IT (`stampRowIds`), never on the picker's copy. Back hands the
  focus to the button that opened the screen (`handBack.ts`, a stack, because each level is a fresh screen). The
  browser's Back cannot be stopped from leaving an editor when the history entry was made by typing an address
  (React Router can only block entries it created) — in-app moves always ask. The ordering link on a
  client (`OrderingLink`, drawn by `ClientScreen`; step 3c-4b, slice C2), the republishing of the clients' ordering menus on save
  (the store's `onConfigSaved`) and the hub's Client ordering door with its deadline editor (`CutoffEditor`, at
  `/calculator/settings/ordering`) are built. The market order (3c-4a, slice B) is a third door, «Send order» (`SendOrder.tsx`: the door, the picker of
  lists and direct clients and the «Send to» question, all dialogs), and `OrderForm` (a dialog with its own scrolling body: the quantities start from
  `prefillFromLogs` worked out ONCE when it opens, or from nothing and a sentence when the logs have not arrived; closing it with hand-changed
  quantities asks and holds `markBusy`; `orderModel.ts` is its pure half). The message is `shared/src/calculator-order-text.ts`, handed to the
  shared send sheet. Its usage record names no screen of its own. Its parity list is `docs/parity/calculator.md`.

  Slice C adds the WhatsApp lists editor, a door «WhatsApp» in the hub (the lists the market order is sent from). Addresses, in
  `calculatorPath.ts`: `/calculator/settings/whatsapp` (the top: `WhatsappTop` — the prefill window, the lists and the direct
  clients, a delete icon each, no Save; both apply at once over the LATEST configuration), `/list/<id>` (`WhatsappListScreen`),
  `/list/<id>/add` (`WhatsappClientChooser`), `/list/<id>/client/<clientId>` and `/direct/<id>` (`WhatsappLinesScreen`: products
  and free lines), their `/add` pickers (`WhatsappPicker`), and `/list/new` and `/direct/new`, which make an empty item and replace
  themselves with its address. `WhatsappEditor` holds ONE working copy of THE ONE ITEM being edited (a list with its entries, or a
  direct client) above those screens, with one blocker and `markBusy` while dirty; Save writes only that item over the latest
  configuration (`whatsappModel.ts`, the pure half) and returns to the top in one step (each pushed screen carries its depth in the
  navigation state, `calculatorNav.ts`). A free line's id is settled by the store's normaliser at save, never while typing.

  Step 3c-3 adds the Dough history (slice C1), a button «Dough history» beside Settings at the top of the work view,
  one level down: `DoughHistory` (the frame: the list and the open log side by side from 1000px, one at a time on a
  phone; it OWNS THE SCROLL like the Stocktake, rule 9), `LogList` › `LogCard` (one card per log, the dough's name a
  button stretched over the card, no action buttons on it), `LogOne` (the log read-only: `LogBody` › `LogOrder` and
  `LogSheet`, which borrows `ResultCard.module.css` so the two cannot drift; History, Edit for a manual log only, and a
  small Delete icon that asks), `LogHistory` and `LogVersionScreen` (`LogHistoryScreens.tsx`: the versions newest first,
  one version drawn like the log, Restore on top), `DayBadge` + `logDay.ts` (the words of the day, tone coloured),
  `logsModel.ts` (what the list shows). Addresses, in `calculatorPath.ts`: `/calculator/log`, `/log/new`, `/log/<id>`,
  `/log/<id>/edit`, `/log/<id>/history`, `/log/<id>/history/<n>` (1-based); `log` as the first segment always means the
  Dough history. The usage record names them `log` and, for the history and a version, `log-history`. The detail's hand-back
  is scoped (`isListOpener`) because the list stays mounted beside it: a screen that appears next to a mounted one must not
  take the focus that belongs to the one that stays. A log deleted or a version restored replaces the opener on top of the
  stack with the title of the screen it lands on (`replaceTop`). A log deleted elsewhere while open shows «Dough not found.»;
  one bad card is skipped (`SkipBoundary`), never fatal.

  Slice C2 adds the two editors, drawn in the same right-hand pane: `LogAdd` (`/log/new`: a recipe, Today or Tomorrow, then
  trays / a total / quantities by the recipe's logic) and `LogEdit` (`/log/<id>/edit`, a log made by hand only; any other
  log's address goes to the log). Both are `SettingsEditor`'s form (a working copy, Save disabled until something
  changed, the question, the discard question on every way out) with its `commit` and `beforeSave` props instead of a
  configuration `build`; they share `LogQtyRows` (one card per client, as `js/log-qty.js` is shared), `LogAmountFields`
  (trays with «= N g», the typed total) and `LogEditor.module.css`. What they save is `logVersions.ts`; the sentence for a
  recipe that cannot be saved is `recipeProblemSentence`, the work view's own. Edit takes its copy ONCE, when the log is
  first on screen and the settings have answered, and reads the log again at Save for the version it appends to. After Add
  the list takes the focus back on the Add button; after Edit, the log's own screen on the Edit button.

  Step 3c-4b adds the clients' own orders, the bakery's side (slice C1; slice C2 added the deadline editor and the ordering link). The
  data layer is `clientOrdersSource.ts` (the Firestore half, a port of `js/client-orders-data.js`, including the second-app
  account that mints an ordering link) and `clientOrdersStore.ts` (plain TypeScript: the client orders and the deadline are
  watched while the Calculator is open, the deadline and «this order was used» are written local-first with a refusal said as a
  `ClientOrdersMessage`, the links are read and minted only when a client's screen asks, and the clients' menus are republished
  from the configuration store's `onConfigSaved`); `CalculatorContext` starts both stores and `useClientOrders()` reads them.
  The screens: `OrdersBanner` (the link above the tabs), the door «Client orders» in the work view's `Doors`, `OrdersReceived` (the
  frame: title, the two-link view switch, the list of orders still coming), `ClientOrderCard` (`OrderCard` with the button,
  `PastOrderCard` without), `OrdersHistory` (read on demand, «Show older»), `useApplyOrder` (inspect, ask, write through the tab
  memory, then mark used) over `clientOrdersView.ts` (the pure half). Addresses, in `calculatorPath.ts`: `/calculator/orders` and
  `/calculator/orders/history`; `orders` as the first segment always means this screen. The usage record names both
  `client-orders`. Slice C2 adds `CutoffEditor` (a `SettingsEditor` with `commit`: it copies the deadline only once
  `cutoffFromServer` is true, saves local-first through `store.saveCutoff` and steps back) and `OrderingLink` (a labelled group on
  `ClientScreen`: only a sentence while the Clients editor is dirty, a read of the links on mount and after a save, Copy and Send
  for everybody, Create/Replace/Turn off only for `canManage`, no Create when the read failed); both share
  `ClientOrdering.module.css`. `applied-not-recorded` is an alert dialog (`clientOrdersMessageDelivery`), `cutoff-not-saved` a
  status message; the work view's door is «Client orders». Its parity list is `docs/parity/calculator.md` (the section for slice C1).
  Roles slice 4: the client screens (`ClientsEditor`, `ClientList`, `ClientScreen`, `OrdersReceived`, `CutoffEditor`, `OrdersBanner`) read their
  addresses from `clientsPaths.tsx` (`useClientsPaths`; the DEFAULT is this section's own constants, so inside the Calculator nothing changes) and
  are also drawn by `clients/`; `OrdersReceived readOnly` skips `useApplyOrder` and `OrderCard` without `onApply` has no button; the snapshot
  gained `configShape` (`unknown | missing | retired | ready`, from the SERVER's document and `needsCalculatorSave`); `Door` takes `disabled`;
  `StoreMessages.tsx` is the stores' messages, shared by both sections.
- `clients/` — the Clients section (id `clients`, path `/clients`, roles plan slice 4, 9 Nov 2026; `docs/parity/calculator.md`, «Clients page
  for the sales owner as built»): the page of the sales owner (`owner-sales`), who runs the clients but has no Calculator. It draws the
  Calculator's OWN client screens (`ClientsEditor`, `OrdersReceived`, `CutoffEditor`, `OrdersBanner`) over a `CalculatorProvider clientsOnly`,
  never copies. `ClientsSection.tsx` resolves the address (`clientsPath.ts`: `/clients`, `/clients/list[/<id>]`, `/clients/orders[/history]`,
  `/clients/ordering`; anything else, WhatsApp included, goes back to the page) and holds the providers (`ClientsPathsProvider`, `TabStateProvider`,
  `StatusMessageProvider`, `StoreMessages`); `ClientsHub.tsx` is the page: the waiting-orders line and a card of three doors, the Clients door
  disabled until the SERVER has answered and the document can take a clients-only save (`configShape`), saying `clients.noConfigYet` when it cannot;
  `ConfigGate` gives a typed address the same answer. ⚠️ Nothing drawn here may call what the clientsOnly store still exposes (`confirmDough`,
  `addLog`, `editLog`, `deleteLog`, `listCatalogueRecipes`, `stampRowIds`) or wait for the logs: the rules refuse them to this role.
  `ClientsSection.spec.tsx` pins it (no logs listener, no catalogue read, no stamp, no log written). The notification tap is `SectionRoute`
  (a hidden section whose `pageWhenRefused` is `clients.html#orders` is replaced by `/clients/orders`).
- `recipes/` — the Recipe catalogue (section id `recipes`, step 3d, built in slices; its parity list is
  `docs/parity/catalogue.md`). ⚠️ Since 29 Nov 2026 (step B1) the recipe's «Food cost» card shows the card's figures at once (a lazy part over the visit's one store) and opens a
  SHEET over the recipe, which stays mounted (`RecipesDetail`): `/recipes/<id>/cost` (the first card, or «No card yet»), `/cost/<cardId>` (a card; switching
  REPLACES the entry), `/cost/<cardId>/edit`, `/cost/new` and `/cost/<cardId>/history`; the retired `/cost/history` redirects (`recipesPath.ts` `costPath`…,
  `CostScreen.tsx` the gate, the ONE modal frame and the chunk's loader — also preloaded at idle by `usePreloadCostHost` —, `costStoreSlot.ts` the slot of the
  visit's store, `recipeCostRoutes.ts` the addresses and Backs handed to the host). `recipeReturn` has no `cost` place any more, only `registerCostCard` /
  `focusCostCard`. The screens are `foodcost/RecipeCostHost` (second declared import, below). ⚠️ Since 27 Nov 2026 the NEW-recipe editor can make the recipe's empty Food cost card (`recipeCard.ts`): it
  reaches Food cost only through `useDataServices().foodcost(...).createProductIfAbsent` and the shared `product-document.ts` (no import
  from `foodcost/`), after `recipesStore.whenWritten(id)` says the server acknowledged the recipe. ⚠️ Step B2 (29 Nov 2026): a Food cost CARD opens this section with itself as the entry behind (`shared/recipe-link` `FROM_FOODCOST_CARD`, «Edit in Recipes» at `/cost/<cardId>/edit` and «Open the recipe» at `/recipes/<id>`): there Back — and, from the editor, Save and Delete — are the browser's Back, which returns to that card (`recipeCostRoutes.ts` `cameFromAbove` / `deleteExit`, `RecipesDetail`'s `cameFromListOrGap`); lab mode lives only in this sheet. The data layer: `recipesSource.ts` (the Firestore half, read-only so far: the
  recipes, live, while the section is open), `recipesStore.ts` (plain TypeScript: the recipes stored NORMALISED
  under the current app's `catalogue-recipes`, the open counts `catalogue-usage` and the remembered batches
  `catalogue-scaled`, an empty answer from the browser's own database not believed, counts pruned only on the
  server's word) and `RecipesContext.tsx`. Step 3d-1 adds the screens: `RecipesSection` (the frame, the split from
  1000px, the scroll it owns and the hand-back of the focus, as Food cost), `RecipesList` (the search box, mounted
  once and never redrawn by a snapshot, over the recipes most opened first; the counts that decide the ORDER are
  frozen while a recipe is open beside the list), `RecipesDetail` (the prompt, or a recipe followed live: «Loading…»
  until the server has answered, then not found; deleted elsewhere goes back to the list and says so),
  `RecipeView` (the bar and the ingredient list as a table, tapped for the full screen) and `BatchCard` (grams, the
  confirm that spells the amount both ways and raises its voice for an absurd batch, Clear, 12 h). Addresses, in
  `recipesPath.ts`: `/recipes`, `/recipes/<id>` and (3d-2) `/recipes/allergens` and (3d-3) `/recipes/<id>/label` and (3d-5) `/recipes/settings`; `new` and `photo` are reserved words (3d-9: `/recipes/photo` is the photo screen; 3d-6: `/recipes/new` and `/recipes/<id>/edit` are the editor's; 3d-8: `/recipes/<id>/steps` and `/recipes/<id>/mix`). The usage record names nine screens, `recipes`, `recipes-detail`, `recipes-allergens`, `recipes-settings`, `recipes-label`, `recipes-editor`, (3d-8) `recipes-steps` and `recipes-run`, and (3d-9) `recipes-photo`. `recipesNav.ts` and
  `handBack.ts` are this section's copies of Food cost's. Step 3d-2 adds the allergen screens: `AllergenCard` and
  `DeclarationCard` on the recipe screen (a verdict only once the store's `ingredientsLoaded`, a neutral «checking» line before
  it; Copy through `ui/clipboard` and Send through `ui/SendSheet`), `AllergenSheet` at `/recipes/allergens` (gated again by
  `allergensOn` in `RecipesSection`, door at the foot of the list, drawn in the right-hand pane on the split) and
  `allergenTables.ts` / `allergenText.ts`. Step 3d-3 adds the label: the door «Make a label» in the folded body of a COMPLETE
`AllergenCard` (it navigates, with `FROM_RECIPE`, to `/recipes/<id>/label`, one level below the recipe: Back is the browser's
Back, and a label opened by its address replaces itself with the recipe), `LabelScreen` (the switch, the four refusals, the
paper preview with its notes, `LabelCard` — the label as words —, the language note, the caveat, Print · Copy · Send; the switch
is kept for the section in `labelShows.tsx`), `LabelSheet` (the paper, drawn from the shared `sheetModel`; ⚠️ its markup is
compared byte for byte with the current app's `buildSheet()` for the whole label corpus, and its classes are plain global ones
in `label-print.css`, which is not a CSS module and sets the sheet in Manrope, the current app's face, so the fit and the paper are
the same in both apps) and `useSheetFit` (the DOM half of the measurement over the shared `fitFont` / `fitWidthFactor`: an
unmeasured sheet never fits, it is measured again on resize and when the typeface arrives). Printing through the system's dialog
is a host built at print time in `document.body` with its own React root (`printHost.tsx`: `#labelPrint` + the `lab-printing` class on `<html>` that scopes the print rule — never `:has`, the lab tablet's Chrome 101 lacks it; removed only after `afterprint` AND the next pointer or key, because Android fires `afterprint` before its print screen has laid the page out); the zebra (ZPL), the shop computer's
queue and the other roads arrive in 3d-4. The usage record names the screen `recipes-label` and the action `label-printed`. Every allergen verdict is the shared model's; `label-separation.spec.ts` (in `app/src`)
  pins that a screen that prints a food word asks the venue's country and never the interface language. `ui/RecipeFullScreen` and `ui/zoomStorage` are shared with the Calculator
  and take a storage key (`mise.calcZoomStep` / `mise.catZoomStep`).
  Step 3d-5 adds the label Settings (`LabelSettings`, `SegmentedChoice`, `/recipes/settings`, drawn like the Allergen sheet: the right-hand pane on the split, its own screen on a phone, one level below the list, Back hands the focus to its door `SETTINGS_OPENER`). The door «Settings» (Lucide `Settings`) stands at the foot of the list after the Allergen sheet's, ONLY for `canManage`; an employee who types the address is sent to the list by `RecipesSection`. Two cards (the paper and printer; what else goes on the label) save ON THE TAP, no Save button, through the store's `saveLabelProfile` and the source's `saveLabelConfig` (a merge write of `config/labels`, stamped with the venue). ⚠️ The store changes first (its copy and the current app's `catalogue-label-config` copy, announced at once) and then asks the source; the writes are NOT chained behind each other, though the current app chains them: Firestore commits one client's writes in the order they were made and keeps unsent ones in its own persistent queue across an offline reload, while a chain would hold the later changes in memory where such a reload loses them. A refused write puts back only the keys of its own patch (the values just before it), never a key a later patch set since, and rejects so the screen can say «Could not save — the change has been put back». The screen draws from `normalizeLabelProfile(labelConfig)`, so it and the label screen always agree; a text box and the two millimetre boxes keep their own typing while focused, save when left (trimmed, only if different; the size as ONE write 350 ms after focus left BOTH boxes, stopped by focus or typing in either, written at once when the page is hidden; a value that is empty or outside 20–300 mm is never sent: the saved size comes back and `label.settings.sizeRange` says why), hold `markBusy` while they differ, and are written at once if the screen goes first (the store outlives it). `ui/SettingSwitch` moved here from the Calculator for it. Step 3d-6 slice A1 writes recipes: a «New recipe» button (since 10 Dec 2026 a square icon-only «+» beside the search box at every width — ⚠️ nothing else may share that line: with two worded buttons there the 384px column left the box 0px to type in), «Edit» on a recipe's bar and a delete (a low-key button in the editor, a small icon after Export on the page, `canManage` only) at `/recipes/new` and `/recipes/<id>/edit` (usage screen `recipes-editor`). `RecipeEditorScreen` waits for the recipe (the server's word, or `COPY_WAIT_MS`) and keys `RecipeEditor` on the id, which copies the recipe ONCE into the working copy of `editorModel.ts` (rows spread so links and row ids survive; the two label boxes untouched = the stored value passes through), checks with `findInvalidRecipe` (the first wrong box is marked, focused and said), asks before Save, saves local-first through `store.saveRecipe`, and leaves for the list; one `useBlocker`, `markBusy` while dirty. `useDeleteRecipe` is the ONE delete (Calculator warning raced against 2.5 s, «Recipe deleted.» said once): it marks the id in `recipeDeletions.ts` so `RecipeScreen`, which says the same sentence when a recipe vanishes, stays quiet for a delete made here. Slice A2 links a row: `LinkSuggest.tsx` (a hook: the combobox attributes for the name box and the in-flow listbox under the row, over `suggestLinks`), the link line in `IngredientRow` (text from `linkModel.ts`, no price) and `LinkDialog.tsx` (the chooser over `linkOptions`: chosen / `null` removed / closed = nothing changes); `editorModel.linkRowTo` is the ONE write of a link (applyLink on a COPY of the row), then the focus goes to that row's amount box after the render (a `requestAnimationFrame`, so it lands after the dialog has given the focus back); the name box is now a `combobox`, not a `textbox`, for tests. Slice B reorders the rows as a MODE (`Reorder` / `Done` in the ingredients head, two or more rows): `ReorderRows.tsx` draws a React Aria `GridList` of grip, name and amount, and `editorModel.moveWorkingRow` / `stepWorkingRow` / `dropWorkingRow` (over the shared `moveRow`) move the very same `EditRow` objects, so a row keeps its link and its `rid`; the arrow keys on a grip are caught in the capture phase above the list, because a grid row swallows them first. Step 3d-7 slice A links the recipe to the other sections. Import goes through the SOURCE's transaction (`importIntoCalculator`: `config/calculator` read again inside it, the recipe merged into what the server holds now, `configRev` + 1, `configModel` and the venue stamped after the spread; not local-first, so offline it rejects and the screen says so; the store counts the recipe as used on success only). The recipe page now reads: ingredients · batch · a Food cost card · allergens · declaration · Export · Import into Calculator with its hint (it LINKS the Calculator to the recipe, 18 Oct 2026, and refuses a recipe with a row the Calculator cannot follow: not by weight, or with no amount) · Duplicate with its hint (`canManage`; opens the new-recipe editor filled in from the recipe, handed over like a photo read, 18 Oct 2026) · the owner's Delete icon. The Food cost card is a DOOR, drawn only when `mayOpenFoodCost(location, canManage)` of `shared/recipe-link` says yes (the question Food cost's own gate asks; `recipes/foodcostDoor.spec.ts` pins that it agrees with `visibleSectionIds`), and its button opens `/food-cost?recipe=<id>` with the state `FROM_RECIPE_LINK`; Import is a WRITE, so it is judged by the venue's Calculator section alone: its `markBusy` is held until the store's promise settles, even if the screen is left meanwhile. Back from Food cost brings the recipe back with the focus on that button and the scroll where it was, through the same `recipeReturn.ts` as the label and the editor (origin `cost`); because Food cost is another section the place is also kept in a module variable (`carryPlace`) and taken only by a recipes screen that appears by a POP. Step 3d-8 slice A writes the mixing procedure: `ProcedureCard` (after the declaration card, before Export: «Write the mixing steps» with its hint when there are none, otherwise the step count and timers, the «not in any step» warning and «Edit the steps»; a comment at the top of that state marks where slice B puts Resume / Guided mixing / Start again) and the steps editor at `/recipes/<id>/steps` (usage screen `recipes-steps`, one level below the recipe, drawn in the right-hand pane on the split). `StepsEditorScreen` waits for the recipe exactly as `RecipeEditorScreen` does, around `StepsEditor`, which copies ONCE (`stepsEditorModel.ts`: the rows with ids minted into the copy, the steps, the closing message) and hands `store.saveProcedure` the typed values; Back and Save return to the recipe through `useLeave` with `cameFromRecipe` (no second recipe entry), and `recipeReturn` has a fourth origin, `steps`, so the recipe comes back with the focus on the card's button and the scroll where it was. Anyone who sees the section may write steps. ⚠️ `cat.notInAnyStep` is the card's «Not in any step: {list}»; the current dictionary defines the key twice and the later, list-less run-end text wins there, so the run's finish card uses its own key, `cat.notInAnyStepCheck`. Step 3d-8 slice B runs the mix at `/recipes/<id>/mix` (usage screen `recipes-run`; one level below the recipe like the steps editor: Back returns to the recipe with no second entry for it and the focus on the card's first mix button, `recipeReturn` origin `mix`). ⚠️ THE RUN IS FULL WIDTH AT EVERY WIDTH: `RecipesSection` marks the layout `data-view="run"` and the stylesheet hides the list and gives the right-hand side the whole row, so there is no list beside a mix. ⚠️ THE SAVED SESSION IS THE CURRENT APP'S, key and shape (`guidedSession.ts`: `catalogue-guided-run` = `{ recipeId, snapshot: { name, ingredients, steps, endNote, targetGrams }, stepIndex, endsAt, startedAt }`), so a mix started in one app is resumable in the other; every storage access is in a try/catch and `resumableSession` demands `isResumable` AND the recipe still held. ⚠️ A MIX STARTS RELOAD-SAFE: the card's «Guided mixing» / «Start again» WRITES a fresh session (a snapshot of the recipe as shown, with the batch the page is scaled to, 0 when none) and then navigates; «Resume — step N of M» checks `resumableSession` at the tap (stale: cleared, `cat.thatMixIsNo`, the card redraws). `GuidedRunScreen` always runs from the STORED session: with none for this recipe (an address typed) it replaces itself with the recipe; with a stale one it clears it, says so and leaves; a recipe it cannot find waits for the server (or `COPY_WAIT_MS`) before calling the mix stale, because the phone's copy can be partial. `GuidedRun` is the run against the FROZEN snapshot; `guidedRunModel.ts` is its pure state (timers are the instant they END, nothing counts seconds; the 250 ms interval only repaints and `visibilitychange` repaints at once; a change of speed is marked against the step just left and nothing is announced for the first step of a resumed mix); the shared model does the rows, amounts, clock words and resume rule. Two quiet always-mounted live regions say a speed change and «Time is up» once; the countdown is never a live region. Leaving asks (the router's blocker, Leave / Cancel) and KEEPS the session; finishing clears it and leaves without asking; `markBusy` and the wake lock are held while the mix is open and not finished. `guidedAlarm.ts` is a port of `guided-alarm.js` (`alarm.wav` imported with `?url` — a real file, never a `data:` URI —, unlocked muted at the tap that starts a timer, rung once per timer, 60 s at most, vibration repeated every 2 s, `isRinging()` for the drivers) and `ui/wakeLock.ts` of `js/wake-lock.js` (counted by owner, asked for again when the page turns visible). `ResumeOffer` asks «Carry on mixing?» at most once per app opening when the list is on screen (a module flag, set when the question is ANSWERED so StrictMode's abandoned first run cannot swallow it; «Not now» keeps the session; «Carry on» pushes the recipe and then the run, so Back is the recipe and then the list). The timer also books a server push (parity item 99, notifications step 2): on a tap of Start or «+1 min», `GuidedRun` asks `useTimerPush().schedule(...)` (never awaited, never throws) for a `push-timers/{recipeId-startedAt-stepIndex-endsAt}` document, remembers the id it gets back in a ref, and cancels it (`active: false`) on Done early, finishing, «+1 min» (which then books anew), leaving, or when the booking comes back after the step changed; a mix picked up on a running timer (mounted with `endsAt` in the future, phone registered for this person) cancels the possibly still-active old id and books a fresh `…-r<time>` one (under 30 s left: nothing new, the old id is only remembered), with a per-mount check so StrictMode's double mount leaves one booking; a page discarded AFTER a resume booking leaves that booking uncancellable (accepted). `GuidedPushNote` draws the line under the controls in three states: «It will also send a notification» (this phone is registered for this person), a button that registers it from the tap, or the reason it cannot, always with the honest «keep this screen open» line. Step 3d-9 reads a recipe from photographs (`photoSource.ts`, the two Cloud Functions behind `useDataServices().photo(locationId)`; `shared/photo-model` and `shared/catalogue-photo-model` for the sizes and the sentences). Three pieces. THE SWITCH is the first card of the label Settings (`PhotoCard` in `LabelSettings.tsx`): it shows only a literal `recipePhoto === true` from the session (`photoGate.ts`), asks with the cost sentence, calls `setRecipePhoto`, then `sessionStore.refreshLocation()`, holds the new value until the session shows it, and holds `markBusy` for the call even if Settings is left. «FILL THIS IN FROM A PHOTO» is the last thing in the NEW-recipe editor only (a venue with the reader on); the typed copy travels in the navigation state of the editor's own history entry and is taken off once read. THE PHOTO SCREEN is `/recipes/photo` (`PHOTO_PATH`, usage screen `recipes-photo`, drawn like the editor in the right-hand pane; `RecipesSection` sends a venue without the reader to the list): `PhotoScreen.tsx` (up to 5 photographs, a real file input inside a button-looking label, offline → a sentence and no call, `markBusy` held until the call settles even if the screen is left) over `photoImage.ts` (the DOM half: `createImageBitmap` with the EXIF flag, a canvas, JPEG 0.82 then 0.7). ⚠️ A READ SAVES NOTHING: the answer becomes the working copy of the new-recipe editor (`editorModel.workingFromDraft`) and the editor starts DIRTY. `photoCarry.ts` holds what travels: the typed copy (`withTypedCopy` / `typedCopyOf`, re-keyed by `restoreWorking` because a history entry can survive a reload) and the read draft (`handOver` / `peekHandover` / `forgetHandover`: a history move cannot carry a state, so the photo screen steps back onto the editor's entry and the draft is handed over in a module variable that the editor looks at while drawing and takes off in an effect — StrictMode safe). The history ends with ONE editor entry holding the draft. Details and the differences from the current app: `docs/parity/catalogue.md`, «3d-9 as built».
  Labels step 1a part 2 adds the «with logo» IMAGE label (the owner's Zebra script, 80 × 60 mm at 203 dpi, ported in the shared `label-image-*.ts`, `label-text-check.ts` and `zpl-z64.ts`). The model is two keys of `config/labels` read by `imageLabelData.ts` (`template` 'standard' | 'logo', anything else = standard; `rotate180`, ^POI unless stored false), NOT by `normalizeLabelProfile`, which stays the current app's. The recipe carries `labelName` and `labelIngredientsText`: the store normalises with the shared `normalizeCatalogueRecipe` and puts the two back (`labelTexts.ts`), a save sends them only when the editor handed them over, an emptied box is a removal (`CLEARABLE_RECIPE_FIELDS`). The logo is `label-assets/logo` (`recipesSource.watchLabelLogo` / `saveLabelLogo`, written whole / `removeLabelLogo`), watched only by the screen that shows it (`useLabelLogo.ts`) and never stored by the store; `logoUpload.prepareLogo` turns any picture into the script's logo (grey, autocontrast, ink box, 1320 wide, PNG data address). `LabelScreen` draws `ImageLabelBody.tsx` for the logo model: refusals (allergens off, no country, allergens not fully declared — the standard label's own gate —, no text, no logo, a layout that is too long, too wide or holds a character the fonts lack — never shrunk, never cut), the preview canvas that IS the printer's 640 × 480 dots (`labelCanvas.ts`, the three label typefaces loaded by `labelFonts.ts` on this screen only, the width table fetched by dynamic import), the Italian text check (errors stop Copy and Print, warnings do not; every allergen AND every trace the recipe holds must be named in capitals), copies, «Copy the printer code (ZPL)» (Z64 through `CompressionStream`, `labelDeflate.ts`; refused over `MAX_JOB_CHARS`) and Print through the same print host with an image (`openImagePrintHost`, its own page file `label-page-image.css`: 80 × 60 mm for every browser, because Chrome 101 ignores named pages). `LabelSettings` gains «Which label to print» (model + «Print turned round»), and for the logo model the Header and Logo cards in place of the paper and «what else» cards; `RecipeEditor` gains «Label with logo» (the two texts) for that model only. Driven against the script's own bitmaps on the fake corpus: every word in the same place, 0.06–0.2 % of the dots different on the glyph edges (0.75 % on the densest label), the bold fix of defect (a) on purpose.

  Labels step 1b (30 Nov 2026) adds «Print anyway» and the hand-written ingredients line (`shared/label-override.ts`, new in Mise 2, not paired: the FNV-1a fingerprint, `buildLabelAnyway`, `withIngredientsOverride`, `overrideRecordOf`). `PrintAnyway.tsx` (`usePrintAnyway`: `canManage`, `confirmDialog` asked EVERY time, the record written at «Print», screen state only — never saved on the recipe) lifts exactly two refusals: undeclared ingredients (standard and image label) and the text check's ERRORS (image label; the standard label's hand-written line); allergens off, no country, no weight, no text and every layout refusal stay blocked with no button. The record is `label-overrides/{autoId}` (`recipesSource.recordLabelOverride`, `addDoc` with `serverTimestamp()`, never awaited by the print: `store.recordLabelOverride` only warns). The standard label's line: `LabelOverridePanel.tsx` (recipes only, `canManage`; editing on a copy, `LeaveBlocker` + `markBusy` + the screen's own Back ask; «recipe changed after your edit» when the basis no longer matches), saved ALONE by `store.saveLabelOverride` (merge, both fields removed together); the sheet draws it through `withIngredientsOverride` (a plain block carrying `runs`, read by `label-sheet.ts` only, bold by the image label's own `runsOf`), `LabelCheckCard.tsx` shows the same Italian check as the image label. The cake's label never gets either the editor or the stored fields.
  The standard label's ingredients line from the PACK TEXTS (30 Nov 2026, the owner's «opzione A»): `shared/label-pack-text.ts` (new, not paired) composes the line from each ingredient's `packIngredients` over the list `buildLabel` / `buildLabelAnyway` made (`composeIngredientLine`, `packPieceOf`: trace sentences dropped, including «Il prodotto può contenere…» and a trace phrase after a `;`; traces anywhere else in the text are a NOTICE, never a gap, and the text prints as typed (the owner, 8 Dec 2026: «me lo deve segnalare ma non bloccare»); `untickedFromPack` adds two more notices, `unticked-allergens` and `unticked-traces`, for what the pack text names and the card has not ticked; allergen words capitalised by `capitaliseAllergenWords` in `label-text-check.ts`, which owns the word lists). `buildLabel` and `label-override.ts` are UNTOUCHED on purpose: `recipe-label-model` is a parity port of `js/` whose spec compares both files, so the order, the flattening and the summing stay its own and only the words are swapped. It runs only where the Italian text check exists (`LabelBody.tsx` `composeOn`); an ingredient with no pack text, or with brackets not closed (`brackets`), is a pack gap, and so is an allergen-bearing ingredient whose own pack text does not name its allergen in capitals (`no-allergen`: another ingredient naming it would otherwise excuse it); a stored hand-written line gets past pack gaps (it is the person's own text); the label is held back like an undeclared ingredient (listed with a door to the ingredient's card, «Print anyway» for a manager), and the composed line is checked with `mayContain: []` because the traces live in the «May contain» line. `DeclarationCard.tsx` sends the same composed line. Several components with NO «Name (…)» in front (1 Dec 2026) are no gap but a NOTICE (`composeIngredientLine` returns `notices` beside `gaps`): the card's own name, first letter lowered, is put in front («divina mm (…)»), the own-allergen check reads the components only, and `LabelBody` draws the notice as a strip with a door to the card above the label, never holding it nor asking «Print anyway». A magnifier on every drawn label opens `LabelFullScreen.tsx` (a native modal `<dialog>` like `ui/RecipeFullScreen`: the same `LabelSheet` scaled by the six `zoom-steps`, a transform in a wrapper sized to the scaled paper so it scrolls; the step is kept under `LABEL_ZOOM_KEY` in `ui/zoomStorage.ts`).
  Labels step 2 (30 Nov 2026) adds the third image model, `'nologo'` (the sale label without a logo; `docs/parity/catalogue.md` «Step 2 — the no-logo sale label»): `shared/label-image-layout-nologo.ts` ports the script's `disegna()` beside the logo layout, measured by ink through `inkLikePillow` (label-image-fonts.ts; the metrics table holds each character's Pillow box at the sizes it uses, 265 KB, still fetched only by an image label). `imageLabelData.ts` reads three models (`isImageTemplate`); `ImageLabelBody.tsx` picks the layout by model and, for `'nologo'`, never watches or loads a logo (`useLabelLogo(false)`), drawing through `renderNoLogoLabelBitmap`.
  Image labels step 2 adds the HACCP label (`shared/haccp-label.ts`, docs/parity/catalogue.md «Image labels 2»), drawn by the SAME engine: `labelCanvas.drawElements` / `renderLayoutBitmap` take the canvas size, the «with logo» functions are thin wrappers over them. Settings gain the card `HaccpSettingsCard.tsx` (size menu, list filter, eleven three-way rows; every tap writes the whole `haccpFields` map), the recipe editor a «Storage (HACCP label)» box (only when that field is printed), and the recipe list a door for everybody to `/recipes/haccp` (`HaccpList.tsx`, drawn like the Allergen sheet; archived recipes and, when chosen, other categories left out) and `/recipes/<id>/haccp` (`HaccpLabelScreen.tsx` + `HaccpLabelBody.tsx`: the boxes of this print, the preview of the very dots, the refusals, one Print button through `openHaccpPrintHost`). The print page of each of the five sizes is a static file `label-page-haccp-<size>.css` linked and switched by `printHost.tsx` exactly like the image label's (the page CSP forbids CSS built at run time); the roster's first name for «prepared by» is read once through `store.readMember`.
  Slice «recipe categories + archive» (`docs/parity/catalogue.md`, last section) lays the list out with `shared/recipe-shelf`'s `shelveRecipes`: after the search and the usage order, one heading (`h2`) and one `<ul>` per category in the interface language's alphabetical order, «No category» last and headed only when another group is shown (no category in use = the list as it always was), and the archived recipes in a `ui/FoldedGroup` «Archived (N)» before the two doors, for everybody (open state `useFoldedOpen`, opened by a matching search or by an open archived recipe; `handBack.ts` opens a closed fold before it focuses a row). `FoldedGroup` moved here from `suppliers/` (it was `NotInUseGroup`; the caller draws the title). The editor's «Category» menu is drawn only when the venue has a category, and ⚠️ the category reaches `saveRecipe` only when the choice MOVED (`Working.category` against `categoryStart`; the stored word is kept out of `rest`), so an unrelated save never strips a word that left the list; `RecipeEditorScreen` waits for the label profile (it holds the list) before it makes the copy of an existing recipe. (28 Nov 2026) The groups are `ui/CollapsibleGroup`s, all closed to begin with (a search, or the open recipe, opens them; `handBack.ts` opens a closed one before it focuses a row). The Settings' card «Recipe categories» is GONE: a «Categories» door, the first at the foot of the list since 10 Dec 2026 (managers only, disabled until the label profile has arrived) opens `RecipeCategoriesDialog` (add, rename, remove through `store.addRecipeCategory` / `renameRecipeCategory` / `removeRecipeCategory`; the rename also renames the Food cost documents through `renameFoodcostCategory`, which reaches Food cost's source only through the data services). Archive and Restore live on the recipe page (`RecipeView.tsx`): «Archive» (owner and manager, after «Duplicate», before the Delete icon, with its hint) asks, then `store.setArchived` writes the flag alone and the page STAYS open with a calm neutral banner at its top (the focus goes to the banner's «Restore»); «Restore» asks nothing and puts the focus on the title; an employee sees the banner without the button, and «Import into Calculator» is hidden on an archived recipe (it makes a NEW link). ⚠️ The rule for the pickers is «offered = `withoutArchived`, named = the full list»: the editor's `LinkSuggest`/`LinkDialog` (the row's link line and «Remove the link» still read the full list), the Calculator's `CataloguePicker` and Food cost's `PickDialog` and `NameSuggest` leave archived recipes out, while a tab, a line or a sub-recipe row already pointing at one keeps naming and costing it by id. Two marks on a recipe row's link line in the editor (10 Nov 2026, items 30 and 31): `NoPriceMark.tsx`, a crossed-out euro drawn when `unpricedRowFlags` (shared) says Food cost cannot price the row, fed by `recipesSource.readIngredientPrices` (ONE-SHOT `getDocs` of `ingredient-prices`, asked only when `mayOpenFoodCost`, held in the editor's state, never in the store), and the amber stale-link note (`staleLinkName`, shared; the editor keeps each row's opened name in a Map by row key, every pick moves it, one hidden polite live region announces a row turning stale).
  The ingredient list (item 32, 10 Nov 2026; `docs/parity/catalogue.md`, «Row menu and full screen as built»): the full screen opens from its button ONLY;
  an ingredient's NAME is a button (`RowMenu.tsx`: React Aria `MenuTrigger` / `Popover` / `Menu`, the menu named «Actions for {name}» by a hidden element)
  with «Split into 2 parts» (display only, kept by row key, `shared/row-actions-model`) and «Order», and a tap anywhere on the row presses the name.
  «Order» pushes `/orders/supplier/<id>?recipe=…&ingredient=…` (`shared/recipe-link` `ordersForIngredientPath`); `recipeReturn.ts` has the origin
  `'order'`, carried in the module like Food cost's, so Back brings the recipe with the same row focused, the scroll and the splits.
  The ingredient book (part 2 of the owner's plan, 14 Nov 2026; `docs/parity/catalogue.md`, «Ingredient book as built»): `IngredientBook.tsx`
  at `/recipes/ingredients` (view `ingredients`, usage screen `recipes-ingredients`, a reserved word), drawn like the HACCP list and
  reached from a door at the foot of the list for everybody — NOT a section of the app's menu: the rail holds ten items at most on
  the lab tablet, and has ten since «Labels» (`shell/railHeight.spec.ts`). Read-only, from the store's recipes and ingredients (no listener of its own), through
  `shared/src/ingredient-usage.ts`. A recipe opened from it carries `fromIngredients` (`recipesNav.ts`): its Back is the browser's,
  the focus is owed to the link (`ingredientUseOpener`), and the editor's two-step return does not count it as «from the list».
- `labels/` — «Labels» (section id `labels`, 13 Nov 2026; `docs/parity/home.md`, «Labels card as built»): the owner's one way in to the product label and the HACCP label. A COMPANION of Recipes: right after it in `SECTIONS`, behind the catalogue's very gate in `session/visibility.ts` (no card id of its own, nothing in `STAFF_CARDS`). `/labels` is the two choices, `/labels/product` and `/labels/haccp` the recipes with a search box (the Recipe catalogue's store, `RecipesProvider`); a tap opens the catalogue's OWN label screen at `/recipes/<id>/label` or `/recipes/<id>/haccp` with `FROM_LABELS_PRODUCT` / `FROM_LABELS_HACCP` (`recipes/recipesNav.ts`), so its Back is the browser's Back to the list. Back is one level at a time up to the Home; the focus owed on each return is promised when the next screen opens.
- `allergenBook/` — «Allergen book» («Libro allergeni», section id `allergenBook`, rail and «More» name «Allergens», 27 Nov 2026; `docs/parity/catalogue.md`, «Allergen book as built»): the products a venue sells loose, with their allergens, in one printable book kept at the counter. NEW IN MISE 2, no original. A COMPANION of Recipes: right after Labels in `SECTIONS`, behind the catalogue's very gate (`session/visibility.ts`; no card id of its own, nothing in `STAFF_CARDS`). Two addresses (`allergenBookPath.ts`): `/allergen-book` (the book, read by anybody shown it) and `/allergen-book/choose` («Prodotti nel libro», the pencil screen, `canManage` only: an employee is sent back to the book, the rules are the guard); a junk address goes back to the book. ONE `RecipesProvider` around both screens, so the store and the choices the database refused survive book → pencil → book. ⚠️ THE FLAG IS `recipes/{id}.inBook`, only `true` (absent = not in the book), written ONLY by `RecipesStore.saveBookChoices` as a merge of `{ inBook: true }` or a delete-field on its own (never with an editor save, which keeps it in the local copy and never sends it); the rules ask `canManage(catalogue)` only when it moves. A refused write puts the recipe back, says `book-not-saved` and keeps the person's choices in memory (`refusedBookChoices`), from which the pencil reopens, dirty. `bookShelf.ts` (pure, no words): who is in the book (not archived), the Recipe book's order, the incomplete products apart, and the pencil's list. ⚠️ THE ONE LABEL FILE is `bookEntry.ts` (on `LABEL_FILES`): a product as words (name, ingredient line as runs with the allergens bold, Contains, May contain, complete or the label's own refusal) and the paper's own words in the venue COUNTRY's language from a small table in that file (`market.ts` is a paired port and does not grow); `BookProduct`, `BookSheet`, `BookScreen` and the rest only draw its strings. Complete = the product label can be made (`isBookComplete`); a hand-typed ingredients text wins only when its check ran and found no error. Print: `bookPrintHost.tsx` is the label's and the booking slip's host again (own React root on `<body>` that outlives the screen, `afterprint` only arms the removal, the class `book-printing` on `<html>` and the A4 page file `allergen-book-page.css` live exactly as long as the host) with the plain global `allergen-book-print.css` (black on white, no page numbers: Chrome 101 cannot number pages from CSS); with incomplete products a question asks whether to print only the complete ones or all of them (the incomplete ones boxed «Allergens to be checked: ask the staff» instead of Contains).
- `ui/` — the shared controls: `CollapsibleGroup` (28 Nov 2026: one group of a grouped list, a framed card with a header button `aria-expanded` that opens and closes its rows, `hidden` while closed; the open state lives in the list; used by Food cost's card list and the Ricettario's recipe list), `HelpToggle` (`HelpHead`: a section title with its «?», a bare 44px button that opens the explanation under it, closed at mount, never stored), `Button`, `Dialog` and `useConfirm` (a question that waits for an
  answer; never the browser's `confirm()`; an optional third value, `dismiss`, closes a question the world made pointless), `StatusMessage` (one short message at a time, in a
  live region that exists before it speaks), `FormBar` (Back, title, the one primary action: the
  top of an editor), `SettingSwitch` (an on/off switch, shared by the Calculator's and the Recipe catalogue's Settings and Settings' «Sections for employees»), `FormDialog` (a whole form in a modal above the screen that opened it; no Escape, the form asks `Discard changes?` itself), `SheetDialog` (a sheet over the screen that opened it, ~640px on a scrim from 700px and the whole screen below; closable by Escape and the scrim only while `dismissable`, i.e. while it holds no form: the recipe's Food cost), `useMediaQuery` (only for attributes that must agree with a stylesheet's
  media query; layout is always CSS).
  `wakeLock.ts` is the Screen Wake Lock counted by owner (a port of `js/wake-lock.js`: `guided-mix`, `foodcost-lab`, `kiosk`), with
  #406's `refreshWakeLock()` since staff slice 5 (a lock the browser dropped without hiding the page, or a refused request, is asked
  for again; the kiosk calls it on every tick).
  The recipe export (PDF / Excel) is two files here: `recipeExport.ts` (`buildPdfBlob`, `buildXlsxBlob`, the
  impure half of `js/recipe-export.js`; the pure half is `@mise/shared/recipe-export`) and `ExportSheet.tsx`
  (`useExportSheet()`, the dialog: choose, preparing, «File ready» with a real Download link, Share for the PDF
  only, the errors; since 16 Nov 2026 no rounding question: the files print the amounts they are handed, the recipe book's rows
  already rounded once to a clean step by `shared/src/clean-step.ts`). The Calculator's `ResultCard` and the Recipe catalogue's `IngredientsCard` each build their
  model from the very rows they draw (`recipes/recipeExportModel.ts` for the catalogue). ⚠️ `jspdf` and
  `write-excel-file` are npm dependencies loaded ONLY by `import()` inside the two builders, so each is a chunk of
  its own that no page preloads; `recipeExport.spec.ts` fails on a static import anywhere in `app/src`. ⚠️ There is
  precached by the service worker with the rest of the build, so the export works offline. ⚠️ jsPDF's optional
  dependencies (html2canvas, canvg, dompurify) are installed and Vite emits them as chunks (~380 KB) that are never
  loaded: the worker leaves out every chunk made only of those packages, by the modules it holds
  (`sw-plugin.ts`, `NEVER_LOADED_PACKAGES`), and `sw/verify-build.mjs` fails if a precached file imports one. ⚠️ Excel is always a download: Chrome's Web Share has no Office types, so
  Share is offered for the PDF only, and only when `navigator.canShare` accepts the real file. A failure is
  reported with fixed words only (`Recipe export failed:`, the file kind, `library` or `build`), never the recipe.
  `RecipeFullScreen` rows take an optional `note` (the Recipe book's «→ 625 g + 625 g» under a split row).
- `suppliers/` — Ingredients & suppliers (section id `suppliers`, step 3e, built in slices; its parity list is
  `docs/parity/suppliers.md`). Slice A looks (the three lists and a supplier's own screen), slice B writes suppliers and adds
  Settings; 3e-2 onwards is the ingredient card, the pack photo, the invoice import. The invoice import is built end to end: the door, step 1 (the file), step 2 (the suppliers), step 3 (the ingredients: `IngredientsStep`, `ingredientsRun.ts`) and the summary (`SummaryStep`). The data layer: `suppliersSource.ts` (the
  Firestore half: suppliers, ingredients, prices, `config/orders`, today's order records (`orders-history`, `date >= today`) and `drafts/current` (its `skipped` map only) for the «To order today» tag and order of the Suppliers tab, and the one Cloud Function `setIngredientPanels`), `suppliersStore.ts`
  (plain TypeScript, local-first writes, `SuppliersMessage` kinds that `suppliersMessages.ts` words), `SuppliersContext.tsx`
  (started on mount, stopped on unmount, P14). Addresses, in `suppliersPath.ts`: `/suppliers` (Ingredients tab), `/suppliers/suppliers`,
  `/suppliers/packaging`, `/suppliers/supplier/<id>`, `/suppliers/supplier/<id>/edit`, `/suppliers/supplier/new` (`new` is never an id) and
  `/suppliers/settings`; the usage record names `suppliers`, `suppliers-supplier`, `suppliers-supplier-edit` and `suppliers-settings`.
  The frame (`SuppliersSection.tsx`) is the recipes' shape: the list on the left, one level down on the right from 1000px, the
  section owns the scroll, `handBack.ts` gives the focus back to the button or row that opened a screen (`NEW_OPENER`,
  `SETTINGS_OPENER`, a supplier's row, and `wantEdit`/`takeEdit` for «Edit» after the card). ⚠️ SETTINGS ARE FULL WIDTH AT EVERY
  WIDTH: the layout is marked `data-view="wide"` and the stylesheet hides the list; an employee who types the address is replaced by the
  list. `SupplierCardScreen` waits for the server (or `COPY_WAIT_MS`, `copyWait.ts`) and keys `SupplierCard` on the id, which copies the
  supplier ONCE (`supplierModel.ts`: the working copy and the exact payload of parity S82 — `shortName` as `''` when blank, weekdays as
  English keys in week order, `active` kept, `vatNumber` through `normalizeVat`), checks the one rule (a name), asks before Save, saves
  local-first through `store.saveSupplier` and leaves one level up without asking: a new supplier to the list, an existing one to the
  supplier's screen. One `useBlocker`, `markBusy` while dirty. `SupplierScreen` has «Edit», «Switch off» / «Switch on» (everybody; off
  asks) and, for `canManage`, the Delete icon through `useDeleteSupplier`, which asks (with the products sentence of decision F2),
  marks the id in `supplierDeletions.ts` so the screen's own «no longer exists» stays quiet, and says «Supplier deleted.» once.
  `SuppliersSettings` has the two panel switches (allergens asks before OFF; the Cloud Function is called through the store, then
  `sessionStore.refreshLocation()`, and the new value is held until the session shows it) and the categories card (every bin disabled
  until `configLoaded`). `copyWait.ts`, `handBack.ts`, `suppliersNav.ts` and `supplierDeletions.ts` are copies of the recipes'/Food cost's
  files: a feature never imports from another feature's folder. The deliberate exception: `clients/` reuses `calculator/`'s client screens over `CalculatorProvider clientsOnly` (decided in the roles plan: reuse, do not copy), so lifting the Calculator takes Clients with it.
  Step 3e-2 adds the ingredient card's PRODUCT DATA (no price, allergen or nutrition yet: those keys are never sent, so a merge
  leaves them as stored). Addresses, in `suppliersPath.ts`: `/suppliers/ingredient/<id>`, `/suppliers/ingredient/new`,
  `?kind=packaging` for a new packaging item and `?supplier=<id>` to start a NEW item on a supplier (never an existing one);
  `new` is never an id; the usage record names both `suppliers-ingredient`. Every ingredient and packaging row is a button
  (`ItemRow`), «New ingredient» / «New packaging» / «New supplier» stand under the search box by tab, and a supplier's screen has
  «Add ingredient» and rows that open the card. The list shown beside a card is the tab it was opened from (`fromListTab` in the
  navigation state), the Suppliers tab when opened from a supplier's screen (`fromSupplierScreen`), else the tab of its kind; Back
  is one level up and `handBack.ts` owes the focus to the row, to «New …», or (`wantOn`/`takeOn`) to the row or «Add ingredient» on
  the supplier's screen. `IngredientCardScreen` is the wrapper: it copies the item ONCE after the ingredients AND suppliers came from
  the server (or `COPY_WAIT_MS`, or offline), says «This ingredient no longer exists.» unless this phone deleted it
  (`ingredientDeletions.ts`), saves local-first with `unitChangedFrom`, and `useDeleteIngredient` counts what uses the item (the
  store's `ingredientUsage`), asks with the three sentences of decision F5 and deletes with the price document only for
  `canManage` AND the Food cost section on. «+ New supplier…» draws the supplier card (`SupplierCard` with a `host`) in a
  `ui/FormDialog` above the ingredient card.
- `records/` — cards shared by the sections that open the same record (step 3e-2 starts it with the ingredient card; the Recipe
  catalogue opens it later). `IngredientCard.tsx` is driven only by props and imports NOTHING from `suppliers/` (the supplier card in
  its dialog comes in as `renderNewSupplier`); `ingredientCardModel.ts` is its pure half (the working copy, the dirty rule, the
  refusal order, the exact payload and `unitChangedFrom`), pinned by its spec. ⚠️ The price's «Weight of one piece» box is in GRAMS
  and `unitWeightKg` stays in kilos: `pieceWeight.ts` (`gramsOfKg`, `kgTextOfGrams`) is the only conversion, used by
  `priceCardModel.ts` and `legacyPriceModel.ts` (8 Nov 2026, port of the current app's #489; `docs/parity/suppliers.md`,
  «Piece weight in grams as built»).
  Mise 2 only, 9 Nov 2026: the card's optional «Che confezione è?» menu for a single pack (`pack-type.ts`, `pack-words.ts` in `shared/src`; `typeMayRewrite`,
  `savedOrderFields`, `packTypeVisible` in the model; `docs/parity/suppliers.md`, «Che confezione è?» as built): it writes `unit = packUnit = word` only where no price can move.
  Step 3e-4 adds the card's three folding sections — the pack's own ingredient list, the allergens, the nutrition (parity C98–C116) —
  as `AllergenSections.tsx`, drawn only for an ingredient, never for packaging. It is a LABEL FILE (on `LABEL_FILES` in
  `label-separation.spec.ts`): it reads the venue from the session itself, `const lang = outputLanguage(location)` once, so the allergen
  names, the group headings and the nutrient names follow the venue's COUNTRY while «has», «traces» and «I have checked…» follow `t()`.
  The two panels are read LIVE from the session (`allergensOn` / `nutritionOn`); a hidden panel is not drawn and its part of the working
  copy never changes, so nothing of it is written. All the rules are in `allergenCardModel.ts` (read its header): the working copy is
  made once at open, and a save writes the declaration (`allergens` + `mayContain` + `allergensCheckedAt`, always together), the pack
  text and the nutrition ONLY when that group differs from the item as opened — never all five keys on every save as the current app
  does — and a new ingredient writes all five. The pack text proposes after a 450 ms pause or at once on leaving the box, never on the
  first draw. The folds open closed on every open. Mise 2 has no «?» sheet yet, so ONE safety sentence («This only ticks boxes…») is
  drawn inline under the pack box; the other help text waits for the shared «?».
  Step 3e-5b adds «Not in use at the moment»: a switch at the end of the card (existing items only) on the working copy's
  `notInUse`, written as `active` by `activePatch` only when it moved. The lists of `suppliers/` put switched-off items last in the
  folded `ui/FoldedGroup` (`<details>`, once `NotInUseGroup`); `suppliers/handBack.ts` opens a closed group before it focuses one of its rows and carries the
  focus to a row redrawn in the same commit. The recipe link and Food cost's chooser offer them last (`inactiveLast`), never hidden.
  Details and the difference from the current app (which hides them): `docs/parity/suppliers.md`, «Step 3e-5b as built».
  Step 3e-7 adds «Price changes» and «Merge another pack…». `priceChanges/priceChangesSource.ts` reads `price-changes` read-only, the
  server first and the cache only as a flagged fallback (never a false «no changes»), its server read bounded; `PriceChangesScreen` is
  full width at `/suppliers/price-changes`, behind the import's gate (`useMayImport`), its weeks cut at the store's `weekStartsOn`.
  `merge/mergeSource.ts` (lazy through `lazyMergeSource.ts`) is the network-only port of `ingredient-merge-data.js`: server reads after
  `waitForPendingWrites`, refused offline, every call bounded, the usage checked again before the first write, B deleted last, a
  `MergeError` with `code` and `committed` (the honest words); for `owner-kitchen` (who may not read `products`) the usage asks the callable
  `productsUsingIngredient` through `KitchenUsage` (role asked at each check, from `createDataServices(…, currentRole)`). `merge/MergeScreen` is one level below A's card
  (`/suppliers/ingredient/<id>/merge`), reached from the card's `onMerge` door (price writers, an existing ingredient, refused with
  unsaved edits); while it writes it holds `markBusy` and a router blocker, and a finished merge steps back onto A's card with the
  focus on its door (`MERGE_OPENER` in `handBack.ts`). Details and the differences: `docs/parity/suppliers.md`,
  «Step 3e-7 as built».
  Step 3e-8 adds «Fill from a photo» of a packet (13 Dec 2026). `suppliers/packPhotoSource.ts` (`DataServices.packPhoto`) holds the two Cloud
  Functions, `readPackIngredientsFromPhotos` (150 s client wait) and `setPackPhoto`; `shared/src/pack-photo-model.ts` the table of phrases for
  C127's codes and `readPackAnswer` (text + `nutrition {per, values}`; the server reads the table too). `records/PackPhotoSheet.tsx` is the
  `SheetDialog` over the untouched card (camera, gallery, five photos, then WHAT WAS READ with a checkbox per half) and `AllergenSections`
  draws its button above the folds when `packPhotoOn(location)` (`records/packPhotoGate.ts`) and the card was given `packPhoto` (only
  `IngredientCardScreen`, never from another section). «Use on the card» writes the working copy only and runs `propose()` at once; it never
  ticks «I have checked». The venue's switch is the third row of Settings' ingredient card (asks with the cost on the way ON only).
  Details: `docs/parity/suppliers.md`, «3e-8 — as built».
  The import log (Mise 2 only): `invoiceImport/importLog.ts` is its pure half (records, the summary and the missing months, the
  verdict «A new, B already imported», and the record a run may write — an invoice only when every row holding a price of it was seen
  through); `importSource.ts` reads `invoice-imports` from the server and writes one record per run, create-only. The reader sets the
  already-imported invoices aside before anything is built (`readInvoiceFiles(…, alreadyImported)` → the Mise-2-only option of
  `shared/invoice-zip/build-import`). The «From invoice» tag of the lists is `suppliers/invoiceTag.ts`, derived from the keys only the
  import writes (no field, no read). Details: `docs/parity/suppliers.md`, «Import log … as built».
  ⚠️ **The TWO exceptions to «a feature never imports another feature's folder»**, both of `recipes/`. (2) Step A, 28 Nov 2026: `recipes/` loads
  `../foodcost/RecipeCostHost` lazily (`recipes/CostScreen.tsx`, `lazyPart` of `shell/sectionScreens.ts`) and takes its types
  (`recipes/recipeCostRoutes.ts`), and NOTHING else from `foodcost/` (`recipes/foodcostHost.spec.ts` fails on any other): the Food cost
  editor drawn under the recipe at `/recipes/<id>/cost…`. (1) T15, «+ Add "…" as an ingredient»: `recipes/` may
  import `../suppliers/CreateIngredientOverlay` and NOTHING else from `suppliers/` (`RecipesSection.createIngredient.spec.tsx`
  fails on any other). Since step 1a of the label work (30 Nov 2026) `recipes/AllergenCard.tsx` takes `useSuppliersWriter` from
  that same file (a re-export) and writes the one-tap «No allergens» through the write-only store too — the only other writer. The overlay draws `records/IngredientCard` hosted (`host`: no router blocker of its own, its Back handed
  to the editor through a ref) in a `FormDialog` (`phoneFull`: a card from 700px, the whole screen below). It saves through
  the **write-only Suppliers store** (`SuppliersWritesProvider`: created, never started, so it opens no listener and reads no
  price — the Catalogue loads no money); `CreateIngredientProvider` sits inside the Catalogue's `StatusMessageProvider` and
  says the store's refusals there. The ingredients and suppliers the card needs are handed in by the editor from the
  Catalogue's own store.
- `orders/` — «Orders» (section id `orders`, step 3f, built in slices; its parity list is `docs/parity/orders.md`). Slice 3f-1 is
  the supplier list and the shared order in progress. The data layer: `ordersSource.ts` (the Firestore half: four listeners —
  suppliers, ingredients WITHOUT prices, `config/orders`, `drafts/current` — and one write, a merge of the changed lines and days),
  `draftSync.ts` (the port of `js/orders/draft.js`: only the keys this phone changed are sent — quantity, unit and «this time» supplier always together — its unsent typing is laid over every
  snapshot, 800 ms pause, `flush()`), `ordersStore.ts` (plain TypeScript: `editLine` stamps the day the lines are FOR — never for a
  stock-only edit — and settles whose order a line is in; `stop()` sends a change still waiting at once), `ordersLens.ts` (pure: the
  ONE place that decides which supplier a line sits under; «Not in use» lines LAST, decision F6), `OrdersContext.tsx` (started on
  mount, stopped on unmount, P14). No localStorage copy of `config/orders` (T14). `useListCopy.ts` keeps the supplier list's own copy, outside the store: only `OrdersSection`'s `earlyLens` reads it, to DRAW the list until the live lists land, and nothing can be typed, sent or read for alerts from it (parity «List copy as built»). Addresses, in `ordersPath.ts`: `/orders`,
  `/orders/supplier/<id>` (`no-supplier` is a valid id) and `/orders/supplier/<id>/items`; the usage record names `orders`,
  `orders-supplier` and `orders-supplier-items`. The frame (`OrdersSection.tsx`) is the suppliers' shape: the list on the left, the
  supplier beside it from 1000px, the section owns the scroll, `handBack.ts` gives the focus back to the row, the list icon or the
  «What they sell» button that opened a screen. `OrderLine` + `NumberBox`: ⚠️ A BOX THAT HAS THE FOCUS IS NEVER OVERWRITTEN by a
  snapshot from another phone; the steppers and the × write through the box's handle. Nothing in 3f-1 is role-gated (L2). Slice 3f-2's SCREENS sit on the data layer above: `DayLine` (the «Order:» select under a supplier's bar, `dayChoices` for a supplier with order days, the new `weekChoices` for one without; the store's `setDay`), «Order placed…» / «Clear quantities…» after the rows, and the addresses `/orders/supplier/<id>/confirm`, `/orders/place-all`, `/orders/place-all/confirm` (the ticked ids travel in the navigation state; opened without them it replaces itself with the picker) and `/orders/clear` (usage screens `orders-confirm`, `orders-place-all`, `orders-place-all-confirm`, `orders-clear`). `PlaceConfirmScreen` is ONE component for one supplier and for several: it reads the day's records, refuses a unit clash BEFORE it opens (`unitConflictText.ts`), takes the working copy ONCE (`confirmCopy.ts`, never re-read from the live order), asks «Did you send the order?» (Cancel keeps the screen and the corrections) and only a Yes calls `store.place`; a supplier already recorded leaves the screen, so a later failure never records it twice. `useBlocker` covers every way out while a number was corrected. A recorded order goes back to the LIST, however far it is (`confirmState` writes `toList` into the state, `useLeaveToList` walks the history back that far). `SupplierPicker` is the tick list of both pickers; `useClearQuantities` is the one clear flow. The section wraps itself in `StatusMessageProvider` (`say(text, ms)` takes a longer time for a sentence that names what was not saved). Slice 3f-2b adds a FIFTH listener, the live window of `orders-history` (`date >=` two calendar months back, the current app's `watchRecentHistory`), and `suggester.ts`: the store keeps ONE engine per snapshot of the records and the cards in its snapshot (`suggester`), asked by the row's line («Suggested: N» / «Much more than usual (about N)», never both), by the Stock box (`fillFor`: it fills the Order box only when that is empty or still holds the previous reading's suggestion — decision 1 of 3f-2b; done inside `editLine`, never on a row ordered elsewhere) and by the confirm screen (`usualFor`, with the unit the row shows). Slice 3f-3 adds the send screens: the arrow in the list's head opens `/orders/send` (usage screen `orders-send`; `SendScreen`: nothing ticked at first, «By supplier» / «One list», `draftSendRows`), `useSendOrder` is the ONE send flow (the send screen's «Send» and the confirm screen's «Send it now»): it offers the roads (`sendOffers`, the in-app manager road filtered out only on a re-send from History), takes a single road in the same tick as the press and otherwise draws `RoadChooser` on the shared `Dialog`, whose road button calls `takeRoad` in its own press; `SendDialogs` holds the photo-or-text and one-picture dialogs, `useSentCheck` the three-answer «Did you send it?» (Yes / Send it now / Cancel). A send that reached suppliers opens the confirm screen with `afterSend` in the state («Order sent» / «Mark as placed», Back goes to the list). Slice 3f-4 adds Settings and History: a gear in the list's head opens `/orders/settings` (usage screen `orders-settings`), and the door beside it, «History» (moved out of Settings on 3 Nov 2026, his decision), opens `/orders/history` (`orders-history`), and from History `/orders/history/day/<date>` (`orders-history-day`, sending a whole day again) and `/orders/history/<recordId>` (`orders-history-edit`; `day` is never a record id); each is drawn in the detail pane, one level below the one before, and Back goes ONE level up. `HistoryScreen` merges the live window with the older pages (`mergeHistory`), groups the days, parks the days beyond `historyDays` behind «Show older orders» (`showingOlder` lives while the screen does and is put back when `historyDays` changes) and loads older pages on demand with the focus kept on the button; `HistoryCard` is the collapsible card (legacy weekly records are grouped by each line's current supplier). History stays MOUNTED, hidden, under the editor and the day screen, so its open cards and older days survive, and the section writes down its scroll place (`historyPlace`) when one opens and restores it on Back. «Send again» calls `useSendOrder.send` with `recordSendRows` and `resend: true` straight from the press (the same road chooser as the send arrow, no same-day unit check, nothing recorded); `SendPicker` is the picking body (ticks, format, the Send button, the pending guard) shared by `SendScreen` and `DaySendScreen`, which differ only in what follows a send that reached somebody. `HistoryEditScreen` edits a COPY taken once as `opened` (`historyEdit.ts editRows`) and writes through the store's guarded `correctRecord` / `deleteRecord`, answering `saved`, `changed`, `gone`, `empty`, `offline` and `failed`; `markBusy` and `useBlocker` hold the screen while a number differs from the copy or a write is in the air, and a result arriving after the screen went moves nobody. Slice 3f-5 adds Incoming: `useDeliveryView` is the ONE place that derives the records asked about (`askedAbout` over the switch `snapshot.deliveryCheck`), the debt (`unansweredBefore`) and the re-order list (`stillToReorder`), read by `DeliveryDoors` (the debt banner and the two doors under the list's head, drawn only while the switch is on and config/orders has answered), `IncomingScreen` (`/orders/incoming`, usage `orders-incoming`: the debt first, then late / due today / coming; a row asks «Everything arrived?» in a `Dialog` whose Escape answers nothing, and the answer is NOT awaited — local-first), `IncomingMissingScreen` (`/orders/incoming/<recordId>`, `orders-incoming-missing`: a copy of the record taken once, a tick list, Save with no second question, `useBlocker` for a changed tick; Incoming stays mounted, hidden, under it) and `ReorderScreen` (`/orders/reorder`, `orders-reorder`: a card per line with put back / another supplier / resolved). `useKeepFocus` repairs a focus lost when the item that held it goes (a row answered here or on another phone). With the switch off the three addresses replace themselves with `/orders`; the switch itself is in `SettingsScreen` (locked for a person without `canManage` and until config/orders has answered; turning it on asks first when `turningOnForgets` says the orders before today will no longer be asked about). `ReorderScreen` ignores every press for 600 ms after an action, so a double tap never acts on the card that slid under the finger. `dayTranslate` hands the year to the day words as digits, not as a formatted quantity («2,026»). Slice 3f-7 adds order lists: a SIXTH listener, the last 120 of `order-requests` (`requests`, `requestsLoaded`, `requestsBroken` in the snapshot); `ListsDoor` under the list's head, for everybody, hidden only by `config.orderLists === false`, independent of the delivery switch and going through `whenLive`; `OrderListsScreen` (`/orders/lists`, usage `orders-lists`, mounted and hidden under one list) and `OrderListScreen` (`/orders/lists/<id>`, kind `request`, usage `orders-list`), whose ticks hold no state of their own and write ONE merge of the keys named with no venue stamp (the rules' only update). `senderOf` is the one place that prints who sent a list, and never an address. The manager road in `useSendOrder`: «Sending…» at the tap, `store.whoIsAway` (advice, it can never stop a send) and the name read (`prepareSender` on mount) each within 3 s, the question when nobody will hear, then `store.sendList`, which answers `sent`, `queued` (offline, or no answer within 5 s), `nothing`, `too-many` or `failed`; a screen left before anything was written stops the send, and a list that did leave is still said from `SendPicker`. A list never clears the order and is never followed by the record question. `phoneMute.ts` reads the current app's two phone keys for the Settings switch. Slice 3f-8b adds the flat view at `/orders/ingredients` (kind `ingredients`, usage `orders-ingredients`; `IngredientsList.tsx` over `flatView.ts`, the shared `OrdersHead.tsx` and `OrdersFilter.tsx`; the swap REPLACES the entry and is drawn only at the list level; full width only while nothing is open beside it, otherwise it stays mounted in the list column — which list is there comes from the entry's state, `column` in `ordersNav.ts`, carried by every push and lateral replace from the flat view) and the doors to the cards of «Ingredients & suppliers»: `CardDoors.tsx` hands the `mayEditRecords` answer to the screens, a door PUSHES the Suppliers address with a state from `shared/records-link` (that section's own Back, Save or delete is then the browser's Back), and `cardTrip.ts` keeps, in module state, where Orders was (address, history entry key, door, scroll, the flat view's search and frozen set) for the Orders section that mounts again by a POP on that entry. `FormBar` gained an optional title door (`onTitle`).
  **Opened from a recipe row's «Order»** (item 32): `recipeOrigin.ts` reads `?recipe=&ingredient=` strictly (`recipeIdParam`) and `useBackToRecipe`
  (a copy of Food cost's, depth 1: the recipe's entry is right behind, so Back is `navigate(-1)`; with no state it replaces itself with the recipe).
  `SupplierOrderScreen` focuses the ingredient's quantity box once (`OrderLine` carries `data-ingredient`) or says `ord.fromRecipe.notFound`. ⚠️ Back
  does NOT wait for the typed quantity to be sent, as the current app's does: `ordersStore.stop()` sends it at once; a write the
  server refuses after the screen is gone is kept on the device and said at the next opening («Quantity not saved»,
  `refusedNote.ts`, `RefusedEarlierAlert.tsx`; the parity doc, «Refused after leaving Orders as built»).
  **The tablet redesign** (16 Nov 2026, `docs/mockups/orders-tablet-2026-11.md`): `OrdersBand` in the page's band, `OrdersGrid` (the 2×2 split),
  `supplierGroups`, the notices in the pane, the open supplier's own head and `OrderLine compact`, `ORDER_PHOTO_ON`, the forced «Ordine inviato?»;
  the parity doc, «Tablet redesign (16 Nov 2026) — as built».
  **This phone's push token, kept fresh** (18 Nov 2026): `pushTokenRefresh.ts`, started once in `main.tsx` beside the telemetry.
  The nightly retention function (`functions/retention.js`) deletes an `fcm-tokens` document whose `updatedAt` is 60 days old,
  and only the current app's tap writes it (a timer only when the stored owner differs; Mise 2 registers no phone yet), so once a venue is open, at most every 7
  days, never offline and never visibly, it UPDATES (never re-creates: a row the server deleted on purpose stays deleted, and `not-found` is final) `{ bakery, uid, updatedAt }` on this phone's token, and only when notifications are granted (`Notification.permission`; a blocked phone's row ages out), when `push-token-uid`
  (the current app's owner key, read through `phoneMute.ts`) is the person signed in. Its stamp `push-token-refreshed` is NOT
  kept by `KEEP_PREFIXES`: it belongs to one registration, which a sign-out or a venue switch wipes with it.
  **This phone's push registration** (20 Nov 2026): `phonePush.ts` (`createPhonePush`, with every browser and Firebase call injected), given to
  the screens by `PhonePushContext.tsx` (built once in `main.tsx`; a missing provider throws; specs pass `testing/fakePhonePush.ts` through
  `renderApp({ phonePush })`). ⚠️ These files live in `app/src/push/` (shared infrastructure like `session/` and `ui/`, moved out of `orders/` so
  Recipes can use them without a cross-feature import), with `phoneKeys.ts` (the three storage keys, imported by `orders/phoneMute.ts`) and
  `timerPush.ts` (`createTimerPush`: `schedule({id, fireAt, title, body})` creates `locations/{lid}/push-timers/{id}` and answers the id or `''`,
  only for a phone registered to the person signed in, online, 30 s to 12 h ahead, never throwing, with a time limit; `cancel(id)` marks `active: false`;
  provided by the same `PhonePushProvider` as `useTimerPush()`, faked by `testing/fakeTimerPush.ts` through `renderApp({ timerPush })`). Before it, Settings' «Enable notifications» only asked the browser's permission and Mise 2 never put a phone on
  the server's list, so a phone set up since Mise 2 got no order-list request or client order with the app closed and the «do not buzz this
  phone» switch stayed locked. `pushSupport` → `'granted' | 'ask' | 'blocked' | 'install-first' | 'unsupported' | 'not-configured'` (js/push.js's tests; no
  VAPID key, i.e. the preview project, is `not-configured`). `register()`, called only from the tap: asks the permission when it is `default`,
  gets the token (`backend.pushToken`: ⚠️ ON A LOCAL ADDRESS NEVER the real `getToken` — an `emulator-push-<16 hex>` token instead, `session/pushToken.ts`,
  so a test page cannot register a real installation with production; on a real host `getToken` is handed the app's own service-worker
  registration, never a second worker), then MERGES `{ bakery, uid, updatedAt }` into `locations/{lid}/fcm-tokens/{token}` (never a whole write:
  the document carries `muteOrderRequests`), stores `push-token` / `push-token-uid` (the current app's keys, not under `KEEP_PREFIXES`) and deletes
  a rotated token's old row without waiting. Offline answers `'failed'` and writes nothing; a failure logs the error code only (the path is the token);
  a write the server does not confirm in 15 s answers `'failed'`. The screen shows the button when permission is `default` OR granted but the
  phone is not registered FOR THIS PERSON (`onForMe(uid)`), the status line when it is, and the mute switch follows «registered for me». The
  VAPID public key is `vapidKeyForHost` in `shared/src/firebase-target.ts` (a Mise 2 addition beside the config, `parity.spec.ts`
  `MISE2_ADDITIONS`). `firestore-access.spec.ts` pins that `firebase/messaging` is imported only dynamically, only by `firebaseBackend.ts`.
- `push/` — shared infrastructure for this phone's push, used by `orders/` (Settings' registration) and `recipes/` (the guided mix's timer): `phonePush.ts` + `PhonePushContext.tsx` (registration, provider and hooks), `phoneKeys.ts` (the three storage keys), `timerPush.ts` (books and cancels `push-timers`; see the Orders push bullet and the guided-mix part of `recipes/`). Not a feature: a feature may import from it, as from `session/` and `ui/`.
- `feedback/` — «Nota per Claude» (28 Nov 2026, `docs/parity/home.md`): `FeedbackContext.tsx` (provider in `AppShell`: `useFeedback`, `usePlaceName`), `FeedbackButton.tsx` (the bar's icon and the «More» row), `FeedbackDialog.tsx`, `feedbackModel.ts` (limits mirroring the rules), `feedbackSource.ts` (the one create-only write, `feedback` in the data services). ⚠️ Shared infrastructure like `session/`, `ui/` and `push/`, not a feature: a section may import `usePlaceName` from it (today `recipes/RecipesDetail.tsx`) to name its open item in a note. The dialog is declared by `FeedbackHost` under the shell's status provider, whose ONE region is a sibling of `main` (inside it, a modal kept the scrolling `main` visible with its content hidden: axe `scrollable-region-focusable`) (`ui/StatusMessage.tsx`: a provider inside another draws no region and hands its messages up, so two messages never overlap). `home/` also holds `CalculatorCard`/`PocketCalculator` (maths in `shared/src/pocket-calc.ts`).
- `settings/` — Settings (step 3g-2; `docs/parity/home.md`). `SettingsSection` owns `/settings/*` and has no gate for the page itself (everybody has it): `SettingsPage` is three cards by WHO a row is about — «You» (the holiday row, everybody), «The venue» (only `canManageVenue`, so not a partial owner: the doors «App language» and «Sections for employees») and «Account» (unchanged) and, since staff slice 5, «This device» (`DeviceCard`, everybody, an employee too: kiosk mode for this tablet or phone — the switch, «Dim after» and «Screen off after» as React Aria toggle-button groups, the note; saved on the tap with ONE «Saved ✓» on the card's title line, into the current app's localStorage key `kiosk-mode` and shape through `kiosk/kioskSettings.ts`; a refused write said in a `useAlert` dialog, the control showing the stored value again; the app's version is not there yet) — and the two screens below it, `/settings/language` (`LanguageScreen`) and `/settings/sections` (`StaffSectionsScreen`), are for an owner or a manager only (`canManageVenue`): anybody else, a partial owner included, and any other address under `/settings`, is REPLACED by the page. `settingsPath.ts` holds the addresses and the usage names (`settings`, `settings-language`, `settings-sections`, `settings-people`); `SettingsSubScreen` is the card with Back and an h2 (the h1 stays «Settings»): opened from the page (`FROM_SETTINGS` in the state) it opens on its title (on that PUSH only: the state survives a reload) and Back is the browser's Back; opened by its address it leaves the focus to the skip link and Back REPLACES it with the page, marked `BACK_TO_SETTINGS`; the door that opened it is promised the focus when the screen OPENS (`settingsHandBack.ts`), and the page hands it over only on a RETURN (a POP, or that mark), never when Settings is tapped in the rail. `pageReload.reloadWhenIdle()` reloads only when nobody holds the busy marker. «Who can get in» (`/settings/people`, staff slice 3) is a third door of «The venue», for the full owner ONLY (`isOwner`; a manager, a head chef and a partial owner are replaced by the page like everybody else): `PeopleScreen` holds `InviteCard` and, under it, `PeopleList` (staff slice 4), each in its own `PartBoundary`, the six `ROLE_CHOICES` of `shared/src/membership.ts` as native radio rows with none chosen at the start and none after Done, `createInvitation` on the settings source (the live `createJoinCode`; the answer is checked by `invitationOf` and what is SHOWN is the server's role and shape), refusals through `inviteRefusal.ts`, and `markBusy()` while a code is being made or is on screen until it expires (the time left is read again every minute and on returning to the foreground). `PeopleList` is the roster (`watchMembers` on the settings source, held by `peopleStore.ts` while on screen; the order and names in `peopleModel.ts`), most power first then by name, your own row with no buttons, and on every other row «Change role» (`RolePicker`, six buttons with the current one marked, then a question), «Rename» (`RenameDialog`) and a remove icon, each asking first and calling only the live `setMemberRole` / `setMemberName`; refusals through `inviteRefusal.ts` `memberRefusal`, one change at a time, `markBusy()` while one is with the server; the role words of both cards are `roleWords.ts`. «New business» (`/settings/new-business`, 23 Nov 2026, port of `js/staff/new-customer.js`) is a door of its own for the APP's ADMINISTRATOR only (`isAppAdmin`, an `admins/{uid}` document: not a role in any venue, so an owner who is not an administrator is replaced by the page): the last card of the page, «Businesses you run», one row. `NewBusinessScreen` starts EMPTY (no name, no «Who gets in?», no country, no section: P20, and the current app's two scars), blocks on the first missing one with an inline message, asks «Create “…”?», then `createBusiness` on the settings source (the live `createWorkspace`, 60 s, answer checked by `createdBusinessOf`, refusals through `businessRefusal.ts`). A customer's link (`joinLinkFor`) is shown ONCE as text with Copy and, only where `navigator.share` exists, Share: until it is copied or shared, leaving asks (the router's blocker) and holds a non-quiet `markBusy`; the business of your own has no link, no question, and «Open …» goes through the session's `openJoinedVenue` (the join's way into a venue: `switchLocation` checks the membership read at start, which cannot hold the new venue), after the usual «Not sent yet» check. `settingsHandBack.ts` `useBackToSettings` is the one step up shared by `SettingsSubScreen` and the result's «Done». `SettingsRow` is the one row look (title, sentence, chevron, the whole row the target; a link for a door, a button for a dialog). `settingsSource.ts` is the ONLY file that knows the paths: the holiday document `away/{uid}` (one `getDoc`, never a listener; written as exactly `bakery, uid, until, updatedAt` through `buildAwayDoc`, `until` empty meaning «I am back», never a delete) and the Cloud Functions `setLocationLanguage`, `setStaffCard` and `createJoinCode` (60 s: a cold function's first call outlives anything shorter), the first two each followed by a read of the venue document FROM THE SERVER so the phone's copy hears of it before a reload (the screens then also call the session's `refreshLocation`, a second read of the same document on a save made a few times a year); the fake is `testing/fakeSettingsSource.ts` (`holdWrites` keeps a holiday write in the air and answers reads as `getDoc` does, the write on top, `pending`). The holiday lives in `shell/away/` (`awayStore.ts`, `AwayContext.tsx`, `useAskComeBack.tsx`, `awayWords.ts`, `useFocusOnBack.ts`: shared by Home and Settings, which never import each other) and is held by `AppShell` (`AwayProvider`) so the Home's band, Settings' row and the reminder agree: one read when the venue opens, a write shows at once and only a rejection is reported (the change's `saved` promise says false, the state is put back, the store asks the server again at once and tells `onRefused`, which `AwayRefusalAlert` says in a dialog), `away` re-derived from the clock when the day changes; it is read again on a new day and when the tablet returns to the foreground (at most every ten minutes, never over a write still in the air), and a refusal puts back the last state the server is known to hold (`confirmed`; a read that carries this phone's own unconfirmed write, `hasPendingWrites`, is never taken as confirmed). `AwayRow` is the row (disabled until the one read has answered) and its date dialog (the platform's `input type=date`, `min` today, `max` a year ahead; a picked day holds `markBusy()`; an empty or out-of-range day shows `away.badDate` in a live region and writes nothing), `useAskComeBack` the «Back already?» question (never danger red; it closes itself, as the reminder's does, when the holiday ends while it is open; `useFocusOnBack` is armed by the screen's own «I am back», and only while away). `LanguageScreen` is a port of `js/staff/language.js`: each language named in itself (its button labelled by that name and its own words), the sentence about the labels naming the country in the INTERFACE's words (facts about the label only, no label-word import), then a reload through `pageReload.reloadWhenIdle()` (an object, so a spec can spy on it). `StaffSectionsScreen` ports the switches of `js/staff/home-cards-screen.js` (no order: the sections' order is fixed): one switch per `STAFF_CARDS` card whose venue section the venue has, named with the section's label, asking before hiding any and before showing a money one, showing the new state only after the server agreed (a failed call whose change the server turns out to hold counts as saved), focus kept on the switch pressed, and its state (the session's copy, then the server's answer) living only as long as the screen.
- `styles/` — `tokens.css` (every colour, size, radius, shadow) and `base.css`.
- `testing/` — `renderApp`, the fake session store and other spec helpers.

## `shared/src`

Pure logic only, no DOM types. Each module is a PORT of a `js/` file, and its spec runs every test
against BOTH files (`describe.each` over the TypeScript port and the `js/` original), so the two
apps cannot drift apart while both are live. `parity.spec.ts` compares the full ports export by
export (names, constants, frozen-ness, function names and arity); a partial port (`membership`,
`location-id`, `pastries-model`, `recipe-allergen-model`, `price-model`, `inventory-value`, `catalogue-model`, `recipe-link`, `records-link`, `recipe-cost-model`, `foodcost-model`, `list-copy`, `list-status`) is not paired and its spec says why, and
compares what it does port with the `js/` file itself. `records-link` (step 3f-8b) has NO original at all: the addresses and navigation states of the doors from Orders to the cards of «Ingredients & suppliers» (`ingredientCardAddress`, `newIngredientAddress`, `supplierScreenAddress`, `fromOrdersList`, `fromOrdersSupplier`); `app/src/suppliers/ordersDoors.spec.ts` pins them against `suppliersPath.ts` and `suppliersNav.ts`. `currency` is an ADAPTED port, also not paired:
the original keeps the venue's money in a module variable (`setCurrency`), and Mise 2 never keeps a
venue fact in a module variable, so the port is stateless (`moneyOf(symbol, layout)` returns the
`Money` that the formatting functions are handed, as `formatMoney` and `formatRate` of `price-model`
are); its spec runs each case against the `js/` module after `setCurrency` and against the port with
`moneyOf`, and demands the same text. `odd-inputs.spec.ts` feeds every export odd inputs and compares
the two. A quirk of the original that no real input can reach is
copied, not tidied, and marked where it sits: fixing it is a bug fix to BOTH files at once, and
`odd-inputs.spec.ts` fails until they agree. Today: join-code, join-hold (full, paired: staff slice 1), join-link (partial: `JOIN_PAGE`, `joinLinkFor`, `readJoinToken`, `kindOfTyped`; leaves out `codeShapeHint` and `expiresInWords`, which use the dictionary; not paired), credentials (FULL since staff slice 2, and adapted: `nameProblem`, `passwordProblem`, `confirmProblem` and `emailConfirmProblem` return the dictionary KEY; not paired), install-hint (full, paired: staff slice 2; the once-only install-guide question after a join, its key `just-joined` NOT in the keep-list), push-model, home-cards, away-model, away-reminder (full, paired: step 3g-2; the once-a-day rule and `dayFromISO`; its key `away-reminded-date` is NOT in the keep-list),
allergen-model, unpriced-rows (full, paired: which recipe rows Food cost cannot price, booleans only; 10 Nov 2026), row-actions-model (full, paired: the recipe row's menu, `splitAmount`, `splitBlockReason`, `orderTargetOf`, `rowKeysOf`; item 32, 10 Nov 2026), sections, firebase-target, local-data, same-data, error-model, device-model,
usage-model, venue-features, market, recipe-label-model, membership (the five roles, `canManage`, `canManageVenue`, `worksOnClients`, the six `ROLE_CHOICES`), location-id, pastries-model, pastries-log-model, pastries-lock, pack-size,
order-unit, ingredient-name, order-cost, inventory-model, inventory-outbox, inventory-purchases,
vat-rates, ingredient-kind, product-limits, vat-guide, foodcost-weighing, photo-model (full, paired: the sizes of a photograph and `errorKey` / `answerKey`, which return message KEYS from a table the feature hands in),
catalogue-photo-model (the Catalogue's table of those keys and its two lookups `photoErrorKey` / `noRecipeKey`; not paired, it also exports the table),
calculator-dough-math, calculator-recipe-source, calculator-order-text, calculator-order-prefill (adapted: `prefillNote` takes the translate function as an argument, so it is not paired), client-order-model (adapted: `orderRows` takes the deleted-product word as an argument, so it is not paired), client-order-history (adapted: `linesLabel` and `emptyWords` take the translate function as an argument, so it is not paired), calculator-recipe-text (one documented difference: the line
`Flour uniqua blue`, one venue's data, is written like every other), confirm-flow, log-time,
calculator-config (partial: the read side, plus `moveIngredient`; leaves out the save path `reconcileConfigWrite` / `saveFailureKey` and
`orderPrefillLabel`; `formatGrams` and `normalizeConfig` take the language as an argument), log-model (partial: the
write half, `workDayIndex`, `typedTotalOf` and `doughAmountLine`; leaves out the list and edit half, the legacy migration and `dayLabel`;
`buildLogText` takes its two words as an argument), guided-model (the whole model; `stepRows`, `overdueText` and `progressText` take their word / the translator as an argument), zoom-steps (partial: the
arithmetic; leaves out the storage and DOM halves), calculator-tab-keys (new in Mise 2, no original: the
`localStorage` keys of a Calculator tab and the stale-tab and lock decisions, pinned against the current app's
source),
recipe-allergen-model (partial: everything but `incompleteText`, which uses the dictionary — the app says it from `result.gaps.length`; `blockingIngredients` takes the word for an unknown ingredient as a third argument), price-model (partial: the reading half, not the writing half or the dictionary lookups),
inventory-value (partial: everything but `formatTotal`, which reads the money from a module variable;
the app writes money with `formatMoney(value, money)` of `price-model`), currency (adapted, stateless),
catalogue-model (partial; since 10 Nov 2026 it has the stale-link rule `staleLinkName`, `namesResemble`, `labelResemblesLink`, `linkedItemNames`, `normalizeNameForCompare`; everything but `unitText`, `formatAmount` and `exportModelOf`, which use the dictionary or the screen's number; `batchWarning` takes the translator, and the Calculator import — `toCalculatorRecipe`, `nonWeighableLabels`, `mergeImportedRecipe`, `importFailureKey` — came with 3d-7; and the Mise-2-only `inactiveLast` option of `linkOptions`, `suggestLinks` and `nameTaken`, which offers a switched-off ingredient last instead of leaving it out), recipe-link (partial: `mayOpenFoodCost`, `mayOpenOrders` and `recipeIdFromHash`; it leaves out the current app's page addresses — `recipeHash`, `foodCostHref`, `recipeHref`, `recipeSpotFromHash`, `ordersHref`, `ordersIngredientHref`, `catalogueOriginFromHash`, `orderIngredientFromHash` — and adds, new in Mise 2 with no original, the route builders `recipeCostEditAddress` and `recipeCostCardAddress` (a Food cost card's editor and preview inside its recipe's sheet), `ordersForIngredientPath` (a recipe row's «Order», item 32) and `recipeAddress`, the reader `recipeIdParam` and the navigation markers `FROM_RECIPE_LINK`, `FROM_FOODCOST_CARD` and its reader `cameFromFoodcostCard`), recipe-cost-model (partial: `costRecipe` and its constants; it leaves
out `costReasonLabel` and `partialCostText`, which use the dictionary — the app resolves `COST_REASON_TEXT`
through its own typed i18n), foodcost-model (partial: everything but `blockerText`, which uses the dictionary —
the app resolves `BLOCKER_TEXT` likewise; item 26 added `componentLineCost` and `packagingLineCost` (paired) and ADAPTED `unpricedParts`, `unpricedReasonText` and `productPreview` to take the translator LAST — the app hands in `foodcostTranslate(t)`, `foodcostWords.ts`), and, for the Suppliers page (step 3e-1), supplier-label, vat-number, favourite-suppliers (its two heading keys, `orders.favourites.title` / `.others`, are data the app maps to its own words), record-choices and category-batches (all full, paired), and ingredient-search (partial: only `normalizeText` and `filterSuppliers`; it leaves out `letterOf`, `matchesQuery`, `flatRows` and `orderSummary`, the Orders list's row builders, which use order-text; not paired, its spec compares names and arity with the `js/` file). For the ingredient card's product data (step 3e-2): ingredient-edit-model (full, paired), pack-format (adapted: `formatSummary` and `formatChanged` take the translate function and the locale as arguments, so it is not paired; its spec runs them against the original after `setLanguage`, with the original's own `t` and `localeTag()` handed to the port), order-request-model (partial: only `remainingIds`) and ingredient-merge (partial until step 3e-7, FULL and paired since: `findUsage`, the month keys and the merge plan — `mergeCandidates`, `pointIdOnA`, `mergedCodes`, `planMerge`, `deletionBatches`). For the pack-list allergen reader (step 3e-4): allergen-terms (the vocabulary of the 26 allergens in both languages, word for word) and allergen-match (`readPackIngredients`, `reconcileTicks`, `splitTraces`, `tickKey`, `normaliseWithMap`), both full, paired. For the Recipe catalogue's «+ Add … as an ingredient» (T15): records (full, paired: `mayEditRecords`, `NO_SUPPLIER_ID` — who may add a supplier or an ingredient, asked identically by both sections). For the Orders section (step 3f-1, the pure core): send-routes, supplier-order, orders-config, line-supplier, order-text and order-day (all full, paired), ingredient-search (now FULL and paired: it gained `letterOf`, `matchesQuery`, `flatRows` and `orderSummary` through the ported order-text, so the earlier note that it is partial no longer holds), day (adapted: the arithmetic is identical; `spellDay`, `spellShortDate`, `spellLongDate`, `dayLabel`, `daySpoken`, `dayWhen` and `dayPhrase` take the translate function as their LAST argument, with the same keys as the original, so it is not paired), no-supplier (adapted: `noSupplier(name)` and `orderSuppliers(active, resolved, name)` are handed the pseudo-supplier's word, and the constant `NO_SUPPLIER` the original builds at import is left out; not paired) and archive (partial: `wholeNumber`, `historyDocId`, `ingredientsOf`, `supplierHasItems`, `ingredientLabel`, `ingredientDisplayLabel`, `compareByLabel`, `sortByLabel`, `quantityPathsFor`, `changedEntries`, `changedDays`; it leaves out the archive builder, the merge, `recordedName`, the sends, the unit conflicts and the history grouping, which come with slices 3f-2 and 3f-4; not paired). order-text is also on the label-word list of `label-separation.spec.ts`, because its title and headings follow the venue's country, never the screen. For the summary (step 3f-8c): order-summary (full, paired: the lines of the message and the money beside them). For the Food cost recipe line in grams (8 Nov 2026): line-quantity (full, paired), fc-number (adapted and FULL since 10 Nov 2026: `fcNumber`, `fcMoney`, `fcWeight` and `weighingParams`, each handed the money, because the original reads the venue from module state; every Food cost figure has two decimals; not paired, its spec runs both files) and from-recipes (FULL and paired since item 29, 10 Nov 2026: `recipeProductId`, `recipeIdOfProduct`, `wholeRecipeKg`, `productFromRecipe`, `recipesWithoutProducts` — the products made from the recipe book, whose link is the document id `recipe-<recipeId>`). foodcost-weighing is full and paired again (kept wrong weighings, `weighingsChangeCost`). Since 11 Nov 2026 foodcost-model, per-kg-model, from-recipes and foodcost-weighing diverge ON PURPOSE from their originals for product model 3 (marked `POST-SWITCH` in code and specs, still paired by name and arity; `docs/parity/foodcost.md`, «The product's own oven loss as built»). Since 14 Nov 2026 ingredient-kind diverges ON PURPOSE from its original: two more item kinds, `'resale'` and `'other'`, kept by `kindOf`, plus `isResale`, `isOther` and `isFood` (listed in `parity.spec.ts` as Mise 2 additions; `docs/parity/suppliers.md`, «Item kinds Resale/Other — as built»). per-kg-model (10 Nov 2026) is full and paired: `costPerKg` and `PER_KG_REASONS`, one kilo of a product line by line, drawn by `app/src/foodcost/PerKgBlock.tsx`; since 11 Nov 2026 («solo l'impasto») every Mise 2 screen asks it for the DOUGH only (`costPerKg(product, tables, { packaging: false })`, no packaging; the two-argument call is still the original's, `docs/parity/foodcost.md`, «Cost of 1 kg = dough only»); its odd inputs agree with the original, null tables included, since item 26 rewired `batchTotals` through `componentLineCost`. For the note of typed Orders quantities that outlives the page (F-15, 8 Nov 2026): draft-journal (full, paired: the note in `localStorage`, one venue's, 24 hours, `orderedSince`; `app/src/orders/draftSync.ts` decides what it holds and when it comes back). For the suggestion hint (step 3f-2b): suggestions (`computeSuggestion`, `indexHistoryByIngredient`, `isUnusualQuantity`, `unusualQuantities` and the two thresholds) and history-window (the live window `HISTORY_LIVE_MONTHS` / `liveHistoryStart`, and the paging and History foot that slice 3f-4 will use), both full, paired; history-window declares the one `console.error` it makes, since shared/ compiles without DOM or Node types. For the ingredient book (14 Nov 2026): ingredient-usage (`ingredientBook`, `searchBook`), NEW IN MISE 2 with no original, so not paired. For bookings step 2 (18 Nov 2026): price-list (the bookings price list Food cost publishes and Bookings reads: `priceItemOf`, `readPriceList`, `itemsToStore`, `itemIsStale`, `lineAmount`, `itemNamed`, `sharedNames`), NEW IN MISE 2, not paired. A partial port keeps, in its header, the list of what it leaves out.

`fixtures/label-corpus.ts` is the fixture corpus of the whole label chain (33 recipes, four venues, four values of the label's switch), run through the `js/` originals and the ports by `label-corpus.spec.ts` and compared with the committed `fixtures/label-golden.json`, written once from `js/` by `fixtures/make-label-golden.mjs` (plain node) so the ports stay pinned after `js/` is deleted; a later step (labels, ZPL) adds a field to the chain and regenerates the file. `label-separation.spec.ts` reads the source of `market`, `recipe-label-model` and `recipe-allergen-model` and fails if one imports the dictionary or `app/`, or names the interface language.

`pack-type.ts` and `pack-words.ts` are new in Mise 2 (no `js/` original, so no pairing): the package word of a single pack («Che confezione è?»), its guard
against changing a price, and the plurals the order says (`«2 bottiglie»`). `order-text` / `order-summary` gain an optional `pack` field from them, the second
intended difference of `order-text` from the original (`docs/parity/orders.md`, «The package word in the order as built»). Both are on `LABEL_FILES`.

## The session

Statuses: `loading`, `signed-out`, `choose-location`, `no-access`, `error`, `ready`. The decisions,
and where each comes from:

- A leftover anonymous session is dropped, never treated as a person.
- Another person's offline copy is wiped before any read of theirs, at ANY sign-in. This is the
  one deliberate difference from the current app, which waits for the next page load: Mise 2 is
  one page that never reloads by itself.
- A cached "users/{uid} does not exist" is not trusted; a cached "admins/{uid} does not exist" is.
- One venue opens straight in; a remembered venue opens if it is still yours; otherwise the picker.
- The venue's language is loaded before the venue is shown.
- The phone's copy is checked against the server behind it; a difference reloads, at most once in
  30 seconds, and never while somebody is editing (`busy.ts`).
- Sign-out and a venue switch wipe both copies and reload; both ask first, and warn when something
  typed has not reached the server.
- Sign-out first deletes this phone's push row in the open venue (`phonePush.forgetThisPhone`, audit A2-1): only the
  signer's own row (or one with no recorded owner), only online, at most 3 s, never blocking the sign-out. Leaving a venue
  (a switch, or opening a venue just joined) does the same in the venue being left (his decision, 24 Nov 2026).
- A registration refused as somebody else's row (A2-1 step 2: the rules update a row only under its stored owner) drops the
  token (`backend.dropPushToken`, Firebase `deleteToken`, only after a `pushToken()` on the same page) and registers a new one,
  once per tap, only on `permission-denied` and only while the same session holds (`phonePush.register`).
- It is NOT a security boundary (P2): `firestore.rules` judges every read and write.

## Rules for every new screen (step 3 onwards)

1. **Data only through the backend.** A section's data layer gets Firestore from the session's
   backend, never from `getFirestore()`: Firestore's settings are fixed by its first use.
2. **An editor marks itself busy.** Every screen that holds unsaved edits calls `markBusy()` while
   it does (`session/busy.ts`), or a self-started reload throws the typing away. The same mark makes the browser ask «leave this page?»
   when the window is closed or reloaded (ONE `beforeunload` listener, `shell/useLeaveWarning.ts`) — but only where closing would LOSE something: a hold marked
   `markBusy({ quiet })` (the kiosk's rest, and the offline «not sent yet» holds of Food cost, Cakes and the Stocktake, whose writes
   Firestore's offline cache keeps; the lab's open hold is quiet until a production is really in progress) still keeps a self-started reload
   away but never asks. The app's own deliberate reloads call `markLeavingOnPurpose()` first (`session/busy.ts`), so they never ask.
3. **Every part in a `PartBoundary`.** A list and a detail are two parts; one failing must not
   take the other down.
4. **Text through `t()`, food words through the country.** A word a person taps follows the
   interface language; a word that names a FOOD follows the venue's country (the current app's
   `i18n-labels` rule).
5. **CSS modules and tokens only.** One `Name.module.css` per component; colours, fonts, radii and
   shadows only as `var(--token)` from `tokens.css`. `css-modules.spec.ts` fails on a class a module
   does not define and on a token `tokens.css` does not define. Light theme only.
6. **Accessibility is part of done:** one `main` and one `h1` per screen, labelled navigation,
   48px targets, a visible focus ring, errors announced, live regions present before they change.
7. **Specs are `*.spec.ts(x)`, never `*.test.*`, never in a folder named `test/`**: the root
   `node --test` would run them and fail. A port runs its tests against both apps.
8. **Load sections lazily** once they are real, so the first screen stays light: a built section is
   listed in `shell/sectionScreens.ts`, which loads it on first use, behind `SectionRoute`'s gate.
9. **The shell has ONE scroll area (its `main`) and resets it to the top at every address.** That
   is right between sections and wrong inside one whose list and detail are separate addresses
   (the Stocktake: a product opened from a long list). Such a section owns the scroll with
   `useOwnScrollArea()` (`shell/scrollArea.tsx`): the shell then resets only when the SECTION
   changes (leaving an owner for another section resets as ever), and the section must handle EVERY
   move inside itself. On a phone, where the detail replaces the list: write the list's place down
   before opening the detail, restore it on Back, and put every other new screen at the top. On the
   split, where both are on screen: leave the list alone. A section that does not own the scroll
   needs nothing. Specs plant the position on the `main` element (jsdom does not scroll):
   `StocktakeSection.scroll.spec.tsx`.

## Browser floor: Chrome 101 (the lab tablet's ceiling)

The lab tablet (SM-T550) gets nothing newer than Chrome 101 from Google Play (measured over adb, 13 Oct 2026).
lightningcss lowers oklch, nesting and media ranges; it does not lower everything. The rules:

- **Hover only inside `@media (hover: hover)`** — a `:hover` look sticks after a tap on a touch screen
  (`styles/touchHover.spec.ts`).
- **Viewport heights only through `var(--vh100)`.** The token is `100vh`, switched to `100dvh` in an `@supports`
  block in `tokens.css`, and `shell/viewportHeight.ts` sets it inline on `<html>` where dvh is unknown (Chrome < 108).
  Never write a `dvh`/`svh`/`lvh` line, and never a second declaration whose value holds `var()` as a "fallback":
  such a value is thrown out at computed-value time and the property becomes its initial value, not the line above
  (measured: computed `max-height: none`). `styles/viewportUnits.spec.ts` and `styles/fallbackTrap.spec.ts` pin it.
- **A React Aria hidden input needs a positioned ancestor** (see `SettingSwitch`), or it sits at the page's origin
  and makes the page scroll.
- **No feature newer than Chrome 101 without a feature check.** `styles/chrome101.spec.ts` (with `shared/src/chrome101-tokens.ts`, which lists the CSS and JS
  tokens with the Chrome version that introduced each) fails on any of the LISTED tokens in our source, comments
  excepted. It does not scan library code (`node_modules`, `js/vendor`), and a feature that is not on the list is not
  caught: add it to the list when you meet it.

## Testing and CI

- `app/`: `npm run typecheck`, `npm test` (Vitest, jsdom), `npm run build` (`tsc` first). Vitest
  processes only `?raw` CSS (`vite.config.ts`): with every stylesheet applied, jsdom hides the
  rail, because it ignores the media query that shows it.
- `shared/`: `npm run typecheck`, `npm test`.
- CI job `mise2` (a required check on `main` since 10 Oct 2026): installs both packages with
  `npm ci --ignore-scripts`, then typecheck, specs, build and the vulnerability gate
  `node scripts/audit-vite-trees.mjs shared|app` (plain `npm audit` until 17 Nov 2026, when an
  unfixable picomatch advisory needed accepting by name). It may
  only read the repository and holds no credential. `deploy-functions` still waits only on `test`
  and `rules`.
- Driving it: build with `--base=/mise2/` (from Git Bash: `MSYS_NO_PATHCONV=1`, or the path is
  rewritten), serve with `vite preview`, and on localhost it talks to the emulator. The full
  procedure is the local `drive-app` skill, «Mise 2».
- **GitHub Pages after the switch** (`.github/workflows/pages.yml`, not a required check): today Pages publishes
  the committed files of `main`; from the switch it publishes the site `scripts/build-pages-site.mjs` assembles —
  Mise 2 built with `--base=/mise_app/` at the root (its `sw.js` at the current app's address), the current app's
  `order.html`, `reset-password.html` and `install-guide.html` with every file they load, a stub at every other old
  page (`app/sw/legacy-routes.json`), nothing internal. Built where no credential exists, deployed only from `main`
  by a job that installs nothing; on every PR the site is built and its file list kept (`site-listing`). It takes
  effect only when the release PR merges AND his Pages source is «GitHub Actions» (`docs/switch-runbook.md`);
  `scripts/verify-live-site.mjs` checks the live result, and `tests/pages-site.test.mjs` runs both scripts.
- **The gates before a PR are the `mise2-check` skill**, not `smoke-test` or `ui-check`, which know
  only the current app.

## Performance (step 2c, 11 Oct 2026)

Phone profile: 360x800, CPU slowed 6 times, slow 4G (150 ms, 1.6 Mbps down). Time until the
sign-in form is usable, on the preview's CDN, medians of 2 runs:

| | current app | Mise 2 (step 2b-3) |
|---|---|---|
| first visit | 5.85 s | 4.12 s |
| second visit | 1.26 s | 1.47 s |
| later visits | 1.56 s | 1.96 s |

Mise 2's first visit is faster (5 files instead of 18). Later visits are slower by 0.2 to 0.4 s:
the cost is running the code (about 1 s of script at that CPU), over half of it Firestore (its
file is 554 KB of about 1.1 MB: Firestore 554, React 219, Firebase Auth 97, router 93, React Aria
81, the app 67).

What step 2c changed:
- **Firestore is loaded only when it is needed** (`session/firebaseBackend.ts`): the sign-in form
  needs none of it, so it is fetched while the password is typed, or by the signed-in session's
  first read.
- **The libraries have chunks of their own** (`vite.config.ts`): a release re-downloads Mise 2's
  own ~67 KB, not the whole bundle, and the browser can keep the libraries' compiled code.
- **Preact: not adopted.** React is about a fifth of the code and React Aria does not support it.
- **The service worker of step 5** will give Mise 2 the compiled-code cache that makes the
  current app's later visits fast.

Measured locally (served by `vite preview`, emulator; 3 runs, medians):

| | before 2c | after 2c |
|---|---|---|
| first visit | 8.6 s | 3.6 s |
| later visits | 3.4 s | 2.3 s |
| sign-in until the shell | 2.6 s | 2.6 s |

On the preview's CDN after 2c, both apps measured in the same session (3 runs, medians; the PC
was busier than for the first table, so compare the two columns, not the tables):

| | current app | Mise 2 after 2c |
|---|---|---|
| first visit | 4.99 s | 3.24 s |
| second visit | 1.80 s | 2.11 s |
| later visits | 1.96 s | 1.80 s |

Mise 2 is now faster on a first visit and level afterwards; the remaining 0.3 s on a second visit
is the compiled-code cache the current app gets from its service worker, which Mise 2 gets in
step 5. Verdict of step 2c: no change of framework; go on with the sections.

## Traps already paid for

- A tab's accessible name comes from its content, never from an `aria-label` that differs from the
  words drawn (axe `label-content-name-mismatch`). Text that is only for assistive technology uses
  the one `.visually-hidden` recipe in `base.css`, never `display: none`, which would take it out of
  the name.
- A sticky bar sticks only if nothing between it and the scroll area (the shell's `main`) has an
  `overflow`; `pastries/pastriesCss.spec.ts` reads the stylesheets and pins it.
- The status message sits 65px above the phone's tab bar, a copy of the bar's height;
  `ui/statusOffset.spec.ts` adds the bar up from its own stylesheet and fails when the two drift.
- An editor that copies its data when it opens must wait for the data: opened by its address, the
  store may still hold only an empty local copy (`daysLoaded` in the Pastries store).
- A screen that blocks leaving (unsaved edits) uses the router's `useBlocker`, which covers every
  way out (Back, the browser's Back, the rail, a day picked in a list), not the Back button alone.
- On a split, the right-hand side sticks to the top of the scroll area and scrolls on its own
  (never taller than the screen less `--topbar-h`): otherwise a detail opened from far down a long
  list opens out of sight (`stocktake/StocktakeSection.module.css`).
- The focus owed to the button that opened a detail is promised when the detail OPENS, not when
  its own Back is pressed: a phone's back gesture is the browser's Back and runs no code of the
  screen it leaves (`stocktake/handBack.ts`).
- A bar stuck to the bottom of a phone takes the rows' room: at 296×668 the Stocktake's month bar
  hid every product of the first screen. Stick a bar on a phone only for the screen's primary
  action (Pastries' Confirm); secondary actions go after the list.

- Vitest empties CSS, even `?raw`, unless told otherwise.
- Git Bash rewrites `--base=/mise2/` into a Windows path.
- jsdom applies `display: none` but not the media query that undoes it.
- A CSS custom property invented in a component fails the token guard: use layout that needs none.
- React 19 logs caught render errors with `console.error`, and React Router's boundary logs them
  again: the router's `onError` keeps it to one report.
- A live region inserted already filled is not announced reliably: render it empty first.
