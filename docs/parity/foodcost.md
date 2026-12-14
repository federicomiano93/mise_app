# Parity list — Food cost

What Mise 2's Food cost must do because the current app does it. Built from
`tests/foodcost-*.test.mjs`, `tests/recipe-cost-model.test.mjs`, `tests/line-unit-cost.test.mjs`,
`js/foodcost/` (model, store, data layer, list, editor, settings, weighing, VAT guide, product
limits), the root modules it reads (`js/vat-rates.js`, `js/ingredient-kind.js`,
`js/ingredient-name.js`, `js/price-model.js`, `js/recipe-link.js`) and the catalogue's pure models
it borrows (`js/catalogue/recipe-cost-model.js`, `js/catalogue/catalogue-model.js`),
`firestore.rules` (`products`, `products/{id}/snapshots`, `foodcost-settings`, `recipes`,
`ingredient-prices`, `cardAccess`), the smoke test and the release history (13 Sep 2026: ingredient
lines, packs, labour, suggested price, production cost, weighing on the product, the VAT guide;
14 Sep: the save limits; 29 Sep: Italian VAT menu and the tablet split). Each line is a
requirement; the ones marked **spec** are pinned by a test in Mise 2 (a port runs the current app's
tests against both files). Differences from the current app are listed at the end, each with its
reason.

## Who sees it

1. **Gated on the Food cost section and its own card**: owners and managers always; employees only
   where the venue shows them the card (`staffShownCards.foodcost`). The rules decide every read and
   write (`cardAccess(lid, 'foodcost', 'foodcost')`). **spec** (visibility)
2. **Food cost is VIEW-ONLY since step B2 (29 Nov 2026)** — it reads cards, their margin history, the prices sheet and (whoever runs the place) the labour rate; it writes only the labour rate and the DELETE of an orphan card (one no recipe leads back from, `canManage`, not `isOwner` — a manager runs the place). Cards are made and edited in the Ricettario, by whoever is shown it AND Food cost (an employee shown Food cost, the venue's own choice, «tutto il Food cost», edits there too when the venue shows them the Ricettario; Delete in the editor is for whoever runs the place only, as ever). A person shown Food cost and NOT the Ricettario (the sales owner, or an employee of a venue that hides Recipes from staff) therefore reads only: the two buttons to the Ricettario are not drawn (decision D9, B9-1: for now). *Before step B2 an employee shown Food cost read and wrote products here; that is the part that moved.*
3. **The hourly labour cost is a wage figure: only whoever runs the place reads, writes or is shown
   it.** `foodcost-settings/main` is read only for them (an employee's listener would be refused);
   the rate is never written to the phone's storage; Settings is drawn only for them; every labour
   money figure is absent for anybody else. The MINUTES and PEOPLE on a product are not money and
   are shown to whoever edits it. **spec**
4. **Who is looking is known before Settings or Delete is drawn**: until the session answers,
   neither appears.

## Data

5. **Products**, `locations/{lid}/products/{id}`, written WHOLE (a merge would keep a removed line
   alive), the fields listed by hand (spreading would send `id` and be refused): `name`,
   `components`, `packaging`, `sellingMode`, `piecesPerBatch`, `packSize`, `packUnit`,
   `sellingPrice`, `vatRate`, `foodCostTarget`, `labourMinutes`, `labourPeople`, `model`, and
   `bakery` stamped by the data layer. **spec** (`toProductDocument`)
6. **Every save carries `model: 2`** (`PRODUCT_MODEL`): the rules refuse a save without it over a
   product that has it, so an old phone cannot delete ingredient lines and packs in silence.
   **spec**
7. **A new product's id is made on the phone** before the write, so it appears at once, offline
   too; the write uses THAT id, never a second one minted by the data layer.
8. **A margin point is appended in the SAME batch as the product** (`products/{id}/snapshots/{auto}`):
   both land or neither. Only when the change is worth recording (price, VAT, way of selling,
   pieces, pack, composition — a reordered list is not a change; a rename is not) or a weighing was
   typed, and only when there is a real food cost to record. The snapshot freezes the VAT rate and
   the price of every ingredient behind the answer, through the recipes. **spec**
   (`snapshotWorthTaking`, `productSnapshot`)
9. **A weighing typed on a recipe line is written onto the RECIPE**: three fields (`lossPct`,
   `rawGrams`, `cookedGrams`) with `updateDoc` (a deleted recipe fails instead of coming back
   nameless) and the `bakery` stamp; ONE write per recipe, never inside the product's batch (the
   rules' read budget). A refused weighing puts back only what it changed, and only if nothing newer
   has landed (`restoreAfterRefusal`); a field the recipe did not have is removed, never set to 0.
   **spec**
10. **The weighing boxes are offered only where the venue's catalogue is on** (`sections.catalogue`
    explicitly `true`, as the current `canWriteRecipes()`): a venue with Food cost on and the
    catalogue off can read its recipes but not write them.
11. **Deleting a product** (whoever runs the place, confirmed) removes it locally at once; a
    refused delete puts it back and says «Couldn’t delete the product».
12. **Local-first** (P20): a save shows at once and the editor returns to the list; a REFUSED write
    rolls back (the old product, or the new one removed) and names the product. Offline a write
    waits, it never fails.
13. **Three live listeners while the section is open**: `products` (a failure says «Live updates
    interrupted…»), `recipes` and `ingredients`+`ingredient-prices` (both QUIET on failure: they
    belong to other sections, and an unpriced line already says so). Nothing is emitted from the
    ingredients until they have arrived (the prices can land first). A price on the ingredient
    document itself is never used, only `ingredient-prices` (`withPrices`). **spec**
14. **The labour rate is watched only for whoever runs the place**, after the session says so. Saved
    as a MERGE `{ labourCostPerHour, updatedAt, bakery }` (null clears it); the document is never
    deleted. Local-first: a refused save puts the old rate back and says «Couldn’t save».
15. **Local copies** `foodcost-products`, `foodcost-recipes`, `foodcost-ingredients` (the current
    app's keys and shapes), painted before the network answers; a venue switch wipes them (not in
    `KEEP_PREFIXES`). The labour rate is never stored.
16. **Reading is forgiving** (`normalizeProduct`): missing stays missing (null, never 0 — «no VAT
    chosen» and «zero-rated» are different answers); junk lines dropped; a recipe line keeps its
    old shape `{recipeId, qtyKg}` exactly; an ingredient line `{kind:'ingredient', ingredientId,
    qty, unit}`; packaging `{ingredientId, qtyPcs}`. **spec**
17. **The margin history is read on demand**, never watched: newest first, ordered by the
    `recordedAt` FIELD (never by id), at most 30. Failure says «Couldn’t load the history».

## The maths

18. **A product is a batch**: kilos of recipes, ingredients added straight to it (grams, kilos or
    pieces) and packaging counted PER UNIT SOLD. **spec**
19. **A recipe costs per kilo of what comes OUT of it** (`costRecipe`): a priced row adds cost and
    weight, an unpriced row neither and makes it partial; the oven loss divides the yield; sub-recipes
    up to 4 deep; a cycle or a missing sub-recipe is named. **spec**
20. **An ingredient line** (`ingredientLineCost`): by weight at the price per kilo; in pieces at the
    price each, or at the piece weight × price per kilo; an unpriced line adds no weight either and
    says why (no price / no piece weight / no piece price). **spec**
21. **Packaging adds cost, never weight**, and only what is bought by the piece; anything else is
    named, not guessed. **spec**
22. **Sold by the piece, by weight, or by the pack** (a weight or a number of pieces). There is no
    default. **spec**
23. **The production cost answers with no price and no VAT** (`productionCost`): the batch, the
    cost per unit once the units are known, never «£0.00» (no line priced = no box at all), and
    «partly priced» whenever a line is missing — the cost is then too LOW. **spec**
24. **The food cost is worked out on the NET price**: the selling price is typed GROSS (the number
    on the label) and the VAT is taken out; a VAT rate of 0 is a real answer. **spec**
25. **Production cost and food cost divide by the SAME number**, in every way of selling. **spec**
26. **The traffic light**: green up to the target, amber up to a tenth above, red beyond; no target,
    no colour. Shown as a dot AND a word. **spec**
27. **What is missing is a checklist**, all of it, in the order a person fills it in; never a 0%.
    **spec** (`costProduct` blockers)
28. **Labour** = minutes × people (empty = 1) × the hourly rate, per batch, divided like the
    materials; never inside the food cost %, shown beside it («Labour X% · everything Y%»). No time
    or no rate = no labour figure, never zero. **spec**
29. **The suggested price** puts the food cost exactly at the target, VAT added back, ROUNDED UP to
    the cent (floating dust ignored); none without the unit cost, the VAT rate and a target; «Use
    this price» fills the price; when the price already equals it, «This is the price in use». A
    partly priced product says the price that hits the target is higher. **spec**

## The list

30. **Worst food cost first**; products that cannot be costed LAST, by name; junk never throws.
    **spec** (`sortByMargin`)
31. **Each row**: the name (or «Untitled product»), the food cost % (or «—»), the dot, and ONE line:
    status · cost · margin, or the first thing still missing.
32. **Empty**: «No products yet», a line on what a product is, and a button that adds one.
33. **«+» adds a product** (the list's one way to add, beside the empty state's button).

## The product

34. **One page, not a wizard**: the production cost and the food cost answer at the top, live; the
    name; «Made of» (recipe and ingredient lines, then the weighings LAST); packaging (with «per
    piece / per pack / per kg» said once there is a line); labour (minutes, people, a note; «set the
    hourly cost in Settings» only to whoever can); how it is sold (mode, pack size + unit, pieces per
    batch — each shown only when it means something); VAT (the COUNTRY's menu + «another rate» + the
    guide); food cost target; selling price with the venue's currency in the label; the suggested
    price; margin history and Delete, small and low-key.
35. **No money in «Made of»**: neither under a recipe line nor in the chooser. A line says only what
    stops it being costed («not priced», «partly priced», «no longer exists»). Packaging lines show
    the price each and the line total.
36. **The chooser is a search screen**, not a menu: recipes first while the product is made of
    nothing, then «a recipe or an ingredient»; ingredients offered are never packaging, packaging
    offered is only packaging (`isPackaging`), inactive and nameless items are left out; packaging
    priced another way is shown but flagged. A line's name opens the chooser again to point it at
    something else of its kind. A line just added puts the focus in its quantity.
37. **The name suggests recipes** while «Made of» is empty (2+ characters, 5 at most, «See all»): a
    tap names the product after the recipe, puts the recipe first, and says when other products
    already use it.
38. **Typing a quantity never rebuilds the row it is typed in**; it refreshes that line's note and
    the answers.
39. **The weighings**: one raw/cooked pair per RECIPE on the product (named when there are several),
    the raw box following the recipe's total until typed, the cooked box empty unless weighed;
    «loses X%», «not weighed yet», warnings for cooked heavier and capped; «changes N other
    products» said the moment it is true; the box under the finger is never rewritten. **spec**
    (`foodcost-weighing`)
40. **VAT**: the venue's COUNTRY's rates (GB 20/5/0, IT 22/10/4; unknown → GB); a stored rate the
    menu lacks opens in «another rate», unchanged; switching to «another rate» shows the rate that
    will be saved. **spec** (`vatSelection`, `vatRatesFor`)
41. **The VAT guide** (country's law, food words in the COUNTRY's language, interface words in the
    interface language): opens with «your accountant confirms», the rates highest first with their
    items, notes, sources and the day checked; «Use X%» on a rate puts it through the same rule as
    the menu; a group that says nothing takes that rate offers no button. **spec** (`vat-guide`)
42. **Save**: the name is the one required field (blocked, highlighted, «Please enter a product
    name.»); a number the rules would refuse stops the save BEFORE the question, names the box and
    highlights it; a value in a box that is not shown is cleared, not asked about; then «Save
    product? / Save these changes?»; then «Product saved.» / «Product added.» and the list.
    **spec** (`firstInvalidNumber`)
43. **Leaving with changes asks «Discard changes?»**, whatever the way out. A product opened and
    left untouched asks nothing.
44. **A product changed elsewhere never replaces the working copy**; the lines and the answers pick
    up new recipes and prices as they arrive (a line is never stuck on «no longer exists» for a
    recipe that was merely late). A product deleted elsewhere while open and untouched closes with
    «Product deleted».

## Settings

45. **One number, the hourly labour cost**, in the venue's currency: empty clears it; 0 or over
    10,000 is refused BEFORE the question («between 0 and 10,000»); «Save the hourly labour cost?»;
    «Saved»; leaving with a changed number asks first. **spec** (`labourRateAllowed`)

## Margin history

46. **Each point**: the food cost %, «cost X · price Y · VAT Z%», the date; and the note that a point
    exists only where somebody changed something (ingredient prices drifting leave no mark).
    Nothing yet: its own sentence.

## Money and numbers

47. **Money follows the venue's COUNTRY** (symbol and layout), whatever the interface language;
    nothing is converted. Since 28 Nov 2026 a cost per unit also shows two decimals (`formatRate`; a tiny non-zero rate keeps its first significant digit, and two neighbouring prices that would print alike get more, `formatRateRun`), like a total
    (`formatMoney`). **spec** (currency, market)
48. **Dates and numbers follow the interface language.**

## Everywhere

49. Interface words follow the interface language; product, recipe and ingredient names are what
    people typed; the VAT guide's items follow the COUNTRY.
50. Usage record: the list, a product, its history and Settings are separate screens; a save is the
    action `foodcost-saved`.
51. A part that fails to draw never stops the data.

## Differences from the current app, on purpose

- **Addresses**: a product, a new product, its margin history and Settings each have one
  (`/food-cost/product/<id>`, `/food-cost/new`, `/food-cost/product/<id>/history`,
  `/food-cost/settings`), so a reload comes back to them. A product address waits for the products'
  first answer before opening its copy (the editor-copies-too-early trap of the Pastries).
- **Tablet**: from 1000px the list stays on the left and the product, its history or Settings opens
  on the right; with nothing chosen the right side says «Tap a product to see its figures.». On a
  phone each is its own screen, as today.
- **Opened from a recipe** (`#recipe=<id>`) waits for step 3d: Mise 2 has no catalogue yet, so
  nothing can link here. The model half (`productsUsingRecipe`, `draftFromRecipe`) is ported now;
  the address and its Back to the recipe come with the catalogue.
- **Messages** are announced in a status region that exists before it changes, instead of a toast.
- **The chooser and the VAT guide are dialogs** (focus kept inside, Esc closes), not overlays drawn
  over the page.

## «Finished product, no weight loss» as built (8 Nov 2026)

Port of the current app's step 1 switch (`bb1e0ede`, item 4 of `docs/mise2-port-owed.md`). Before it a Mise 2 save of a product
(a WHOLE write) removed the flag and the recipes' oven loss started counting again.
- `noWeightLoss` is read only as a literal `true` (`normalizeProduct`) and written only when true; switching it off removes the key.
- The cost of a recipe line lays the recipe's own loss aside for that product alone (`batchTotals`); the recipe keeps its number.
- The product form shows the switch, with its hint, only while the product has a recipe line. While it is on no weighing box is
  drawn, nothing typed earlier is written onto the recipes, and the live figures are the lossless ones. Toggling it on a saved
  product records a margin point. A finished product is not counted in «it changes N other products too» (`otherProductsUsing`).
- Still owed (section E of the checklist): the per-kilo block, the per-line rate and the read view, which also honour the flag in
  the current app.

## Recipe line in grams as built (8 Nov 2026)

Port of the current app's #488 (`a7f4c75d`, item 27 of `docs/mise2-port-owed.md`), with the g/kg select on recipe lines it needs
from step 1 (#455, item 21). On 8 Nov 2026 production had 16 «Made of» lines in 11 products with grams typed into a box that
opened on kilos: every one of those costs ×1000.
- A recipe line OPENS IN GRAMS, every time (3.233 kg reads «3233»), and offers g or kg (`KILO_LINE_UNITS`); it is still stored as
  `qtyKg`, in kilos, six decimals at most (`shared/src/line-quantity.ts`, a full port, paired). The unit lives only in the working
  copy (`productEditorModel.ts`: a recipe line has `unit`, and `recipeLineKg` is its only way to kilos); it is never saved.
- Switching the unit KEEPS THE TYPED NUMBER and changes what it means (522 g → 522 kg): the stored kilos change and the form is
  dirty. On an empty box nothing changes, so nothing is marked and Back asks nothing (the current app's `kilos === entry.qtyKg`).
- A line asking for more than 20 whole batches of its recipe (`tooMuchOfRecipe`, `wholeRecipeKg`: the weighable rows less the
  oven loss) gets a note, FIRST under the line: «{qty}, but the recipe makes {whole}: did you mean {grams}?», the three weights
  through `fcWeight` (two decimals, the venue's layout; `shared/src/fc-number.ts` ports only `fcNumber` and `fcWeight`). It never
  blocks Save. A recipe of pieces only never warns.
- The quantity box of a recipe line is named «Quantity» like the current app's (it was «Kilos»; `fc.aria.kilos` is gone).
- Differences, on purpose: Mise 2's other notes under a recipe line stay as they were (no price / partly priced; the current app's
  per-line money is item 26). The box keeps Mise 2's width (the current app's `9ch` width is item 21's, deferred). A typed comma is
  a decimal mark (Mise 2's `readQty`); the current app's number box takes no comma.
- Not ported (deferred until after the switch): the rest of item 21 (empty raw box, kept wrong weighings in red, wider boxes) and
  items 22–26 and 28.

## Weighing units and two decimals as built (10 Nov 2026)

Items 21 and 28 of `docs/mise2-port-owed.md` (current app `df7e6313` and `151ea191`), branch `feature/mise2-next-foodcost-units`. This
SUPERSEDES the "not ported" lines of the two sections above (the empty raw box, the kept wrong weighings in red and the wider boxes are
now in; items 22-26 are still not).

**Item 21: the weighing boxes.**
- `shared/src/foodcost-weighing.ts` is a full port again and paired in `parity.spec.ts` (the item-21 `PORT OWED` keys are gone, also from
  `odd-inputs.spec.ts`). The raw box no longer follows the recipe's ingredient total (`rawTyped` and `rawShown` are gone): both boxes open
  EMPTY unless the recipe was weighed, and a loss is worked out only when BOTH weights hold a number. One box alone says
  `fc.lossNeedBoth`. A cooked weight above the raw one is KEPT: `readWeighing` returns `keepsOnly: true` and a patch with only
  `rawGrams` and `cookedGrams` - no `lossPct` at all, because this phone's copy of the loss could overwrite another phone's weighing.
  `weighingsChangeCost` is true only for a patch that moves the cost, so a kept pair records no margin point. An untouched kept pair
  opens red again with its numbers in the boxes.
  `restoreAfterRefusal` rolls back only the fields the patch carried; `otherProductsUsing` does not count finished products.
- `foodcostSource.saveRecipeLoss` leaves `lossPct` out of the `updateDoc` when the patch has none (never `undefined`: `updateDoc`
  throws on it); `RecipeLossPatch.lossPct` is optional. No rules change: the three keys were already allowed one by one.
- `WeighingPair.tsx`: placeholder `0` in both boxes; the cooked box is framed in red and `aria-invalid` while its warning stands (both
  warnings, "cooked heavier" and "capped", are about the cooked weight); the warning text is `--danger-ink` (above 4.5:1 on the card,
  pinned in `foodcostCss.spec.ts`); the sentences go through `weighingParams`, so the percentage reads "12,00%".
- `ProductForm.tsx` Save: a wrong weighing never blocks. It focuses the cooked box (`reveal`), says `fc.checkWeighing`, and the usual
  question becomes `fc.saveWithWeightWarnings` (one paragraph per line, "Save anyway?"); one tap on Save keeps the numbers as typed.
  The margin point is taken for `snapshotWorthTaking || weighingsChangeCost || a changed noWeightLoss`. A finished product has no
  boxes, so no warnings and no patches.
- Boxes: `LineRow.module.css .qty` is `calc(9ch + 2 * var(--s3) + 3px)` (it was 120px) and `WeighingPair.module.css .input` has
  `min-width: calc(9ch + 2 * var(--s2) + 3px)` with `--s2` padding; the pair wraps under itself rather than cut a weight. The current
  app's `-webkit-appearance` rules for spin buttons are not needed: Mise 2's boxes are `type="text"`.

**Item 28: two decimals.**
- `shared/src/fc-number.ts` is a full, ADAPTED port: `fcNumber`, `fcMoney`, `fcWeight`, `weighingParams`, each handed the venue's
  `Money` as the last argument (the original reads `js/currency.js`). So it is not paired; `fc-number.spec.ts` runs each export against
  both files in Italy, Britain and a layout without grouping.
- Drawn through it, in the venue's layout and not the interface language's: the list row (`productRowModel.ts`: "40,00%", "0,20 €",
  `percentText` now takes the `Money`), the answer panel (production cost, whole batch, materials/labour split, total, food cost, net
  price, margin, the labour line "120,00% ... 140,00%"), the suggested price and its basis (VAT and target as percentages), the
  weighing sentences, the margin history (percentage, cost, price, VAT) and its date line unchanged, the chooser's "price each", and the
  packaging note under a line ("£0.25 each · £0.50"). A real cost under a cent reads "< 0,01 €", never "0,00 €". Totals stay exact.
- `price-model` is untouched: the Suppliers and the Stocktake keep their decimals (pinned in `fc-number.spec.ts`).
- The VAT menu's option words (`fc.vat.standard` with its rate) are menu labels, not figures; they are not changed, as in the current app.
- Specs: existing ones updated for the new text (`FoodcostSection.*.spec.tsx`, `productRowModel.spec.ts`); new
  `FoodcostSection.twoDecimals.spec.tsx` (list row, answer, labour line, suggested price, weighing sentence, packaging note in
  Italy and Britain), the weighing cases in `FoodcostSection.editor.lines.spec.tsx` (empty boxes, one box alone, red box, kept pair
  Save with the question and no `lossPct`, no margin point) and `foodcostSource.spec.ts`.

**Differences from the current app, on purpose or by necessity**
- Mise 2 draws the percentage of the VAT/target basis and the history with the venue's layout through the same `fcNumber`; the current
  app does exactly that, so no difference there. The difference is the Save question: Mise 2's `useConfirm` takes paragraphs, so the
  dictionary text with its `\n` is split into paragraphs instead of one multi-line string.
- The packaging note is Mise 2's own (the current app draws a line-cost view instead, item 26). It now uses `fcMoney`; item 26 will
  replace it.
- `foodcost-model.js`'s marker in `odd-inputs.spec.ts` named items 26 and 28; the commit of item 28 never touched that file (the
  changes are the preview model, "Which?" and the money guard), so the marker now says items 24 and 26.

**Later slices drew through `fc-number` from the first day:** the list preview (24), the read sections with the card layout (25), the cost on every line and
"Which?" (26) and the kilos in the "create from the recipe book" dialog (29, `from-recipes-view`): see the sections at the end.

## Cost per 1 kg as built (10 Nov 2026)

Item 22 of `docs/mise2-port-owed.md` (current app `574a0e3c`, `f0735d88`, `9af66dd5`; the figures as `151ea191` draws them). Branch
`feature/mise2-next-foodcost-per-kg`.

- **The model**: `shared/src/per-kg-model.ts` is a FULL port of `js/foodcost/per-kg-model.js` (`costPerKg`, `PER_KG_REASONS`, plus the types
  `PerKgRow`, `PerKgResult`, `PerKgReason`), paired in `parity.spec.ts` and run against both files by `per-kg-model.spec.ts` (the 19
  tests of `tests/foodcost-per-kg.test.mjs`, each against its own `foodcost-model`, plus a row-by-row comparison of the two on fourteen
  products). It reuses `foodcost-model`, `recipe-cost-model`, `catalogue-model`, `price-model` and `ingredient-name`; no calculation is copied.
  The total is the card's own cost (`productionCost`'s batch cost over the batch kilos), never a second sum.
- **The block**: `app/src/foodcost/PerKgBlock.tsx` + `PerKgBlock.module.css`, drawn in `ProductForm.tsx` right under the answer panel
  (production cost, food cost) and above the name: the current app puts it after the answer in the results card, and Mise 2's answer panel is
  the top of the page. Never inside «Made of». A native `<details>` with its `<summary>` (keyboard and screen reader for free): «Cost per
  1 kg» and the figure; closed by default. It is ONE element that stays mounted, `hidden` while there is no total (nothing costed, nothing
  weighed, never «0,00»), so it keeps open/closed through every repaint and a focused summary keeps its focus while the figures follow the
  boxes typed on the card. A fault in `costPerKg` hides the block and nothing else (P17).
- **Inside**: one line per ingredient (flour in the dough and in the cream is one line): its name, what the line costs, then `weight · price
  per kilo` (`1,25 kg · 2,00 € / kg`), or for pieces `10,00 pz · 0,25 € al pezzo`; a line not counted has no cost and says why
  («nessun prezzo, non conteggiato», «non pesato…», «ricetta senza prezzo…», «manca il peso di un pezzo…», «manca il prezzo al pezzo…»). The
  total «Totale per 1 kg», then the notes: «Alcune righe non sono conteggiate: il costo di 1 kg non è ancora esatto.» (neutral, never «more»: the
  kilo can read too HIGH as well as too low), «Confezione non conteggiata: scegli come si vende.», and the oven-loss note when the weights pass 1 kg.
- **Two decimals from the first day**: every figure goes through `fc-number` with the venue's `Money` (`fcMoney`, `fcWeight`, `fcNumber`); a
  weight under a kilo is in grams (`19,61 g`), from a kilo in kilos; a real cost under a cent reads «< 0,01 €». Rows and total are both in cents, so
  the rows may differ from the total by a cent (accepted, 8 Nov 2026).
- **Texts**: eleven keys `fc.perKg.title`, `.total`, `.pieces`, `.noPrice`, `.notWeighed`, `.noRecipe`, `.noPieceWeight`, `.noPiecePrice`, `.partial`,
  `.packagingLeftOut`, `.lossNote` in `en.ts` and `it.ts`, word for word from `js/i18n.js`; the price each reuses `sup.perEach` (the current app's
  `price.perEach`, same text).
- **Specs**: `FoodcostSection.perKg.spec.tsx` (position, closed by default, the rows, hidden while nothing is costed and back on the first line,
  the unpriced row and its neutral note, live following with the open state kept, packaging by the kilo and left out, the oven-loss note, Italy).

**Differences from the current app, on purpose or by necessity**
- The current app pins the block by reading the editor's source (`tests/foodcost-per-kg-screen.test.mjs`); Mise 2 pins what the screen DOES. The
  one-element, never-rebuilt-summary rule is kept by React's identity instead of by `replaceChildren`.
- The look is Mise 2's own (tokens, `--sunken` ground like the answer panels, a lucide chevron), not `foodcost.css`.
- `odd-inputs.spec.ts` marks `costPerKg` as PORT OWED together with `productionCost`: the original lets a null table through, the port's
  `batchTotals` throws. Items 24 and 26 port that change; remove the key then.
- The read-first card (item 25, built later the same day) draws this block once, in its «Calculated costs» card, in the read view and in the form
  alike (the same component, `PerKgBlock`; no second implementation). The current app does the same: its summary at the top has no per-kilo block, so
  "a second time" meant "also in the read view".

## List search and product preview as built (10 Nov 2026)

Item 24 of `docs/mise2-port-owed.md` (current app PR #482: `beb1adfd`, `e81a2617`, `39f192ac`; the figures as `151ea191` draws them). Branch
`feature/mise2-next-foodcost-preview`. This is the FIRST half of the current app's preview: the eight-figure panel. The four-figure summary with
«Details» (`39080577`), the margin moved under the cost (`56b2c90c`) and the read-first card (`18679a38`, `d491c7ca`, `f8770132`) are item 25;
the cost on every line and «Which?» (#485) are item 26.

- **The model** (`shared/src/foodcost-model.ts`, paired against `js/` in `foodcost-model.spec.ts` and `odd-inputs.spec.ts`): `suggestedNetPrice` (the
  price WITHOUT VAT, rounded up to the cent on its own), `productPreview` (the eight figures from `productionCost`, `costProduct` and the two
  suggested prices: nothing is added up a second time), `nameMatches` (accents, capitals and outer spaces do not count; nothing typed matches
  everything) and two more blockers, `no-target` and `no-packaging-price`, whose keys `fc.preview.needTarget` / `fc.preview.needPackagingPrice` sit in
  `BLOCKER_TEXT`. `normalizeSearchText` is the catalogue's own. An unpriced box is unknown, never «0,00 €» (`39f192ac`): its figure is `null` and the line
  to fix is named. The original also returns `unpriced` (the «Which?» list, item 26): the port does not, and the specs compare every other field.
- **The search**: `FoodcostList.tsx`, a `type="search"` box (name «Search products», 48px) between the buttons and the rows, drawn only once the list has
  products. It filters AFTER `sortByMargin`, so the rows that stay keep the worst-first order; nothing is debounced (the sort is memoised, the filter is a
  string compare). The box is a controlled input in a part that stays mounted, so a data update never replaces it or the text; the text lives in the list,
  which stays mounted while a product is open on a phone, so Back finds the same search. «No product name contains “x”.» is a small line in a `role="status"`
  region that is there before it speaks. Applies to the list narrowed to a recipe's products too.
- **When the preview appears**: below 1000px (`SPLIT_QUERY`, the section's own split), a tap on a row opens `ProductPreviewDialog` (the app's `Dialog`: focus kept
  inside, Escape and a press on the backdrop close it) instead of the card; its main button «Open the card» does what the tap did before, «Close» (or Escape)
  returns the focus to the row. From 1000px the card opens beside the list as it always did (the pane IS the preview there). The preview is over by itself when
  the page moves on (Back, the tablet turned to the split). On a phone the products of a narrowed list behave the same.
- **The panel** (`PreviewPanel.tsx`): price (VAT included, as typed), raw materials, packaging («None» without a line), labour (only when the figure exists, which
  needs the hourly rate only whoever runs the place is sent), total cost, food cost against its target (the percentages through `fcNumber`), margin («before
  labour» when the labour row is there), ideal price with VAT and without, «For a 25,00% food cost.», the partial warning, and «Still missing:» with the blockers.
  Every money figure is `fcMoney` in the venue's layout, unknown is «—». Caption «Summary per piece / per kg / per pack» is the dialog's description.
- **Texts**: twenty-three keys `fc.search`, `fc.searchNone`, `fc.preview.*` in `en.ts` and `it.ts`, worded as the current app had them when the preview shipped
  (`e81a2617` with the Italian names of `39f192ac`: «Imballaggio», «Lavoro»). `39080577` later changed them for the four-figure summary: it ADDED `fc.preview.cost`,
  `.ideal`, `.idealSub` and `.details`, DELETED `.total`, `.idealGross`, `.idealNet` and `.idealBasis`, and ⚠️ REWORDED `fc.preview.price` under the same key
  («Selling price» / «Prezzo di vendita», without «(VAT incl.)»): **DONE by item 25 (10 Nov 2026), all three, the rewording included** — see the last section. No test
  compares `app/src/i18n` with `js/i18n.js`, so the keys were checked by hand against the current dictionary.
- **Specs**: `FoodcostSection.preview.spec.tsx` (the search: names, order, the empty line, no box without products, the same box through a data update, the text
  through a product and Back; the dialog: figures, open the card, close and its focus, Escape, a price that arrives, a product deleted, the tablet turned; the
  split opens the card; dashes and the checklist, no target, no VAT, an unpriced and a priced box, a partial product; labour for a manager; Italy; the net ideal price in the
  suggested-price box of the card, with and without a VAT rate, and not without a target). Existing specs
  that tap a row on a PHONE now press «Open the card» first (`list`, `recipeBack`, `recipeFixes`, `recipeTrip`, `scroll`, `strict`): that is the ported behaviour.

**Differences from the current app, on purpose or by necessity**
- The light is a dot AND a word (the list's rule, P18): the status word («On target») follows the food cost line; the current app draws the dot alone.
- The dialog focuses itself, not a button: the current app focused the last button and had to scroll its box back to the top; here a tall preview simply opens at
  its top.
- The figures follow the data while the dialog is open (computed on every draw), and a product deleted elsewhere closes it saying «Product deleted.» — the current
  app froze the figures and said «Product deleted» only on «Open the card».
- The caption is the dialog's description, not a separate line.
- **The top of the card**: the current app drew the same panel as a summary above the card (`e81a2617`). Mise 2's top of the product already says the production
  cost, the food cost with the net price and the margin, and the suggested price with VAT; the one figure it lacked was the ideal price WITHOUT VAT, which now
  sat in the suggested-price box (a single line, also when no VAT rate is chosen yet). **Superseded by item 25**: the card's top is now the four-figure summary (which says the
  net price underneath the ideal price) and the suggested-price box has no net row, as in the current app.
- `productPreview`'s `partial`, `missing` and the null-tables gap of `batchTotals` (item 26) still differ from the original on a null table: `productPreview` joins
  `productionCost` and `costProduct` in the `PORT OWED` keys of `odd-inputs.spec.ts`, now naming item 26 only.

## Read-first card and four-figure summary as built (10 Nov 2026)

Item 25 of `docs/mise2-port-owed.md` (current app `39080577`, `56b2c90c`, `18679a38`, `d491c7ca`, `f8770132`, #484 `08d00ba9`; every figure as `151ea191` draws it).
Branch `feature/mise2-next-foodcost-card`, on top of item 24. NOT in this slice: item 26 (#485: the cost on every «Made of» line, «No price», «Which?»).

**What opens, and how the two views switch** (`ProductEditor.tsx` decides, once per product on screen; the choice never changes under somebody's fingers when data arrives):
- **An existing product with something costed** (the model's batch cost is not null: `summaryShows`) opens to READ: `ProductRead.tsx`.
- **A NEW product, and an existing one with nothing costed yet**, open straight in the FORM (the current app's `mode: 'auto'`: there is nothing to read). Back from such a
  form is what it always was (leave). Since 11 Nov 2026 one exception: a product saved before model 3 still waiting for the recipes opens to read, its pencil held
  («The product's own oven loss as built»).
- **The pencil** (an icon button named «Edit product» / «Modifica il prodotto», in the bar where Save is in the form) mounts the form on a fresh copy of the stored product.
  **Back** from a form opened by the pencil returns to the read view after the usual «Discard changes?» question, asked only if something was typed (`onBackToRead`); the next Back leaves.
- **Save** (after its usual question) returns to the read view of the SAVED product: `onSaved`. For an existing product the address does not change. For a NEW one the new-product
  entry is REPLACED by the product's own address (`/food-cost/product/<id>`), so Back goes to the list (not to an empty form) and a reload comes back to the product. A product
  saved this way is read even with nothing costed, as the current app forces it, and its box starts open (`justSaved`).
- **Addresses chosen**: read and form share the product's address. The current app keeps the mode in the page, not in the address, and so does Mise 2: nothing in `foodcostPath.ts`
  changed. The consequence: the phone's own back gesture (the browser's Back) from a form opened by the pencil goes to the list, one level further than the Back button; typed edits
  are still protected (the router's blocker asks first), nothing is lost silently.
- **Focus**: to the new view's own title (the bar's h2) after the pencil, after Save and after Back from the form, never to the page.
- **Tablet**: from 1000px the same `ProductEditor` sits beside the list; a row opens the READ view, the pencil edits it there, Save returns to read there. Picking another product
  while one is in READ shows the other; while a form has typed edits the blocker asks, as before.
- **The read view follows the STORED product, live** (`f8770132`): it holds nothing typed, so a price, a recipe or the product itself changing elsewhere redraws it with no copy and
  no question; the open/closed state of «Full card» survives. A product deleted elsewhere says «Product deleted.» and leaves, on a phone and on the split alike. A form keeps its copy
  (never replaced), as before.
- **Margin history asks before dropping typed edits (#484)**: Mise 2 already did. The history is another address, so the router's blocker (`shouldBlock`, any move to another
  pathname while dirty) asks «Discard changes?» first; «Cancel» stays in the form with everything typed, «Discard» goes on. Pinned in `FoodcostSection.readMode.spec.tsx`. The read view is never dirty and
  asks nothing. (On the split the history also replaces the product, so the same question comes there, where the current app keeps its editor alive instead: Mise 2 asks, the current app does
  not need to. Safe, and not changed.)

**Review fixes (10 Nov 2026)**
- A NEW product made from a recipe keeps the recipe in its address once saved (`/food-cost/product/<id>?recipe=<rid>`), so Back from its read view goes to the recipe in one step, as the current app's `entryEditor`/`fromRecipe` do.
- A first save the database refuses is not 'Product deleted.'. The store keeps the state of a NEW product's first save only (`firstSave(id)`: 'sending' while in the air, 'refused' after a refusal; cleared by the save's success and by a delete; an existing product's refused save is never flagged, it rolls back, so a later remote delete is still announced). 'Refused': the read view, the form and `ProductEditor` leave to the list without saying it was deleted — the store's «… wasn't saved» stays (the current app also ends at the list). 'Sending': they WAIT (Loading / the read view stays) so the next snapshot can put the product back; a stale snapshot never bounces the person off a product that was saved. Not specced: the guard in `ProductEditor`'s `gone` for a product never drawn while 'sending' (needs a snapshot between the save and the new address).
- Read to form, form to read and Save each put the scroll back at the top (the phone's page, or the split's right-hand side; the list keeps its place), through `ScrollTopContext` provided by the section — the address does not change in those moves, so the section's own reset never saw them.
- «Full card» opens when a product stops being costed while it is read (`openNow`, current app `refreshRead`); a person who closed it while a summary showed is not argued with.
- `justSaved` is cleared whenever the id on screen changes to anything but the product just saved (another product, New, the list), so on the split a product saved with nothing costed opens to its form again later.
- Specs: `FoodcostSection.readFixes.spec.tsx`.

**The summary** (`PreviewPanel.tsx`, shared by the phone's dialog and the top of the card through `ProductSummary.tsx`): five rows in sight — selling price, cost (materials and
packaging, plus the work where there is a figure), margin (the app's margin: net price less materials and packaging; «before labour» where a labour row exists), food cost against
its target (a dot AND a word), ideal price — with the same price without VAT and its target underneath («0,80 € senza IVA, per un food cost del 25,00%»); raw materials, packaging and labour
behind a closed «Details» (a real button with `aria-expanded`, not `<details>`: the dialog's focus trap walks buttons). The card's summary is drawn only while something is costed (never a
frame of dashes), keeps «Details» open across repaints (`ProductSummary` stays mounted), shows the caption line («Summary per piece») and leaves out «Still missing:» (the answer panel below
has the checklist), except one line when there is no target. The dialog keeps its title, its description (the caption) and the checklist.
Every figure goes through `fc-number`; the suggested-price box lost the net-price row item 24 had put there (the current app's has none; the summary says it).

**«Full card»** (`FullCard.tsx`): ONE box under the summary holding six framed cards in the order they are filled in, results last — Product (name, how it is sold, pack, pieces), Made of (the lines
and, under the sub-heading «Weight and oven loss», the switch and the weighings), Packaging, Work time, Price (VAT, target, price, suggested price), Calculated costs (production cost, food cost,
«Cost per 1 kg»). History and Delete follow, low-key, in both views. Read: a native `<details>`, closed until pressed — open from the start only when there is no summary above it (decided once,
at mount). Form: the same box with a plain label, never collapsible, so a field Save checks can never sit hidden inside a closed box. Only the box's own chevron turns.
This moved the form's old layout: the answer panel and «Cost per 1 kg» used to be at the very top, above the name, and «How it is sold» held the sale mode, the pack, the pieces, the VAT, the target and
the price; now the summary is at the top and the answer panel is the last card.

**The read sections** (`ReadSections.tsx`, words in `readText.ts`): a description list per card (label left in muted ink, value right). Nothing in it is a control. A missing value is «Not set»
(«Non inserito») in muted text, never «0» or «0,00 €» (a price of 0 is «Not set»; a VAT of 0 is a real «0,00%»). Quantities: a recipe line through `fcWeight` («12,50 g», «1,25 kg»), an ingredient
and a pack through `amountText` («2,50 kg», pieces as «3,00 pz» / «3.00 pcs» — never «pezzi» after a 1), minutes and people as the person typed them («7,5»), percentages and money through `fcNumber` /
`fcMoney`. Each line carries the name and the note the form shows under it (`lineName`, `lineNote`: «This recipe is not priced yet», «no longer exists», the packaging's price each and total — item 26
will replace the packaging note). The weighings show raw and cooked grams, the sentence the form shows, and the red warning of a wrong pair (cooked heavier), with the cooked value in red;
«Finished product — no weight loss» replaces the pair. The labour sentence («Set the hourly labour cost in Settings…») is said only to whoever can set the rate. «Nothing yet» («Ancora niente»)
for an empty list.

**Texts** (`en.ts` / `it.ts`, word for word from the current `js/i18n.js`):
- ADDED `fc.preview.cost` Cost / Costo, `fc.preview.ideal` Ideal price / Prezzo ideale, `fc.preview.idealSub` «{net} without VAT, for a {target}% food cost» / «{net} senza IVA, per un food cost del {target}%»,
  `fc.preview.details` Details / Dettagli; `fc.fullCard` Full card / Scheda completa, `fc.editProduct` Edit product / Modifica il prodotto, `fc.section.product` Product / Prodotto,
  `fc.section.weighing` Weight and oven loss / Peso e calo in cottura, `fc.section.price` Price / Prezzo, `fc.section.results` Calculated costs / Costi calcolati, `fc.notSet` Not set / Non inserito,
  `fc.read.nothingYet` Nothing yet / Ancora niente.
- DELETED `fc.preview.total`, `fc.preview.idealGross`, `fc.preview.idealNet`, `fc.preview.idealBasis`.
- REWORDED `fc.preview.price` under the same key: «Selling price» / «Prezzo di vendita» (was «… (VAT incl.)» / «… (IVA inclusa)»).
- `fc.howItIsSold` is no longer drawn (the section it titled is split between Product and Price); the key stays in the dictionaries, as in the current app.

**Specs**: new `FoodcostSection.readMode.spec.tsx` (which view opens; the pencil, Back, Save and the focus; the new product's address; the six cards in order in both views; the box's details
behaviour; no control in the read view; «Not set»; two decimals and the venue's layout in Italy; pieces; the weighing pair and its warning; the line notes; the labour hint; «Cost per 1 kg» once;
the suggested price without its button; the read view following the store, the deletion on phone and split; the tablet; the history guard and Delete), new `readText.spec.ts`, and the summary tests
rewritten in `FoodcostSection.preview.spec.tsx` (the dialog's five figures and «Details», dashes, the checklist, Italy; the card's summary: its rows, no VAT, partial, no target, «Details» kept open,
not drawn while nothing is costed). Existing specs changed for the ported behaviour (a costed product now opens to read, so they press the pencil first through
`intoForm()` in `testing/foodcostEditorFixtures.ts`): `editor`, `editor.lines`, `editor.vat`, `perKg`, `perKgFault`, `archivedRecipes`, `recipeBack`, `recipeFixes`, `product`.

**Differences from the current app, on purpose or by necessity**
- The mode lives in the page's state, not in a function-level `activeEditor`; the read view and the form are two components (`ProductRead`, `ProductForm`) under `ProductEditor`, which owns the choice.
- The pencil and Save are the bar's buttons on a phone and on the split alike (the current app builds a second bar for the tablet's pane).
- The look is Mise 2's own (tokens, `--sunken` ground for the cards and the summary, lucide icons), not `foodcost.css`.
- The summary row of the food cost keeps the dot AND the word (item 24's rule); the current app's dot is alone.
- The old form kept the answer panel and «Cost per 1 kg» at the very top; the current app, after #483, puts them in the last card. Mise 2 now does the same.
- A weight in the oven-loss pair reads «1000.00 g» (two decimals, grouping per the venue's layout), as `fcNumber` writes every plain number.
- The phone's own back gesture from a pencil form goes to the list, not to the read view (see above).
- The read-or-form choice is made when the product first appears. If a product's recipes and prices have not arrived at that moment (a reload straight at a product address), a costed product can
  open in the form; the current app has the same race. The pencil/Back path is unaffected.

## Line costs and «Which?» as built (10 Nov 2026)

Item 26 of `docs/mise2-port-owed.md` (current-app PR #485: `02839278`, `ec896ccf`, `b38e34cb`; #490's two decimals already in `line-cost.js`). Branch
`feature/mise2-next-foodcost-line-costs`, cut from the read-first card (item 25).

**Ported**
- `shared/src/foodcost-model.ts`: `componentLineCost`, `packagingLineCost`, `unpricedParts`, `unpricedReasonText`; `batchTotals` and `packagingPerUnit` now cost each line through the first two,
  exactly as the original (ONE place a line is costed: the card's money and the batch total cannot disagree). This also closes the old gap where a null table made the port's `batchTotals` throw:
  `batchTotals`, `productionCost`, `costProduct`, `sortByMargin`, `productPreview` and `costPerKg` agree with the original on every odd input again (the `PORT_OWED` set of `odd-inputs.spec.ts` is
  empty). `productPreview` gains `unpriced` (the «Which?» list). `productionCost` itself did not change in #485.
- `app/src/foodcost/lineCost.ts` (`lineCostView`): `{ text, noPrice }`, every figure through `fcMoney`. Drawn in its own element above the note under every «Made of» line (recipe and
  ingredient) and every packaging line, in the form (`LineRow.tsx`, `lineMoney()` in `lineNotes.ts`, caught to «no money» on a fault like the summary) and in the read view (`ReadSections.tsx`).
  `lineNote` is #485's: a recipe says only «Only part of this recipe has a price», an ingredient never repeats «no price», a packaging item says only «Priced by weight…» (the old
  «each · money» note is gone). «— No price» is the money line's, so the note that said the same is left out. The look: `.cost` in `LineRow.module.css` and `ReadSections.module.css`
  (muted `--ink-2`, `--fs-sm`, wraps).
- «Which?» in `PreviewPanel.tsx`, under the partial warning: a bare `Button` with `aria-expanded` / `aria-controls`, a ≥ 44px target (`--hit`), closed by default, each item the name plus
  «reason» or «reason in “recipe”». The card (`ProductSummary.tsx`) keeps its open state across redraws like «Details»; the phone dialog (`ProductPreviewDialog.tsx`) lets the panel keep its own. #485 put the
  list nowhere else (the answer panel does not list it).
- i18n: sixteen keys in `en.ts` / `it.ts` worded as `js/i18n.js` today (`fc.preview.which`, `fc.unpriced.*`, `fc.line.perKg/each/withAmount/notExact/noPrice`), plus the nine the recipe-row reasons
  of «Which?» need and Mise 2 did not have: `cat.cost.*` (eight) and `cat.notWeighedPiecesSpoons` (the catalogue's `COST_REASON_TEXT`, which `costReasonLabel` looks up in the original).

**Differences from the current app**
- ADAPTED, as `price-model.ts`: the translator is the LAST argument of `unpricedParts(product, tables, t)`, `productPreview(product, tables, t)` and `unpricedReasonText(reason, t)`. The app hands in
  `foodcostTranslate(t)` (`foodcostWords.ts`), which only narrows the type; `foodcostWords.spec.ts` asks for every key in both languages. `costReasonLabel` is NOT ported: `unpricedReasonText`
  looks `COST_REASON_TEXT` up itself (the same keys, the same words under the same dictionary). The arity check of `foodcost-model.spec.ts` lets these three take one more argument.
- `UNPRICED_REASON_TEXT` stays module-private, like the original's (the names-equal check pins the exports).
- `lineCostView(t, money, entry, kind, tables, options)`: translator and money first (the app's convention), and it also reads a Map of ingredients; the original reads a plain object.
- The ingredient line's money is no longer refreshed by hand on every keystroke (the original's `refreshLive`): React draws it from the working copy.
- `.note[data-kind="packaging"]` (muted colour for the old «each · money» note) is gone: the packaging note is now a warning like the others.
- Item 22's `PerKgBlock` and `per-kg-model.ts` were already in step with #485's per-kg change (a comment only).

**Specs**: `shared/src/foodcost-line-costs.spec.ts` (the model half of `tests/foodcost-line-costs.test.mjs`, both files), the preview test of `foodcost-model.spec.ts` compares `unpriced` too, the
`odd-inputs.spec.ts` entries for the four new functions and the rewired `batchTotals` / `productPreview`; `app/src/foodcost/lineCost.spec.ts`, `foodcostWords.spec.ts`,
`FoodcostSection.lineCosts.spec.tsx` (the form, the read view, «Which?» on the card, in the dialog, by click and keyboard, redraws), the CSS spec, and four existing specs reworded for the new notes
(`editor.lines`, `readMode`, `twoDecimals`).

## Narrowed list on the split as built (item 23, 10 Nov 2026)

- Current app 35b1f3e0 (#478): a recipe used by several products opens, on a tablet or PC, the product the narrowed list shows first beside it; a phone keeps
  the narrowed list. Mise 2: `RecipeEntry.tsx` decides it once, on the server's word, and REPLACES the entry with `/food-cost/product/<id>?using=<recipe>` when
  the split query matches (the list ranks with `sortByMargin`, so the same product is on top), else `/food-cost?using=<recipe>` as before. It waits for the
  recipes and ingredients first (an emulator drive found the first tap ranking with empty tables, by name), not for the labour rate (it never enters the
  food cost %); the source passes the ingredients on only once their prices have answered too (`foodcostSource.ts`); known and harmless: a local copy answers at once, with yesterday's prices.
  That product sits at depth 1 and not «from the list»: its own Back / Save / Delete replace it with the narrowed list CARRYING the depth (`useLeave`,
  code review), so the list's Back still reaches the recipe in one step, by a POP. Spec: `FoodcostSection.recipe.spec.tsx`, «on the split, opens the product the narrowed list shows first beside it».
- Back landing on the recipe's Food cost card (35b1f3e0's `&at=foodcost`) needs nothing here: the recipe screen restores its place on a POP from Food cost
  (`recipes/recipeReturn.ts`, origin 'cost').

## Products from the recipe book as built (item 29, 10 Nov 2026)

Item 29 of `docs/mise2-port-owed.md` (current-app PR #415: `5f2fcb67` the model, `b5cf999e` the box and the choice, `f8d54f35` «only after the server says they are not there»,
`f8e64a6a` readable rows and 24px ticks; `js/foodcost/from-recipes.js`, `from-recipes-view.js`, `createProductsFromRecipes` / `createProductIfAbsent`). Branch
`feature/mise2-next-foodcost-from-recipes`, cut from the items 30-31 branch.

**Ported**
- `shared/src/from-recipes.ts`: FULL (it held only `wholeRecipeKg`): `recipeProductId`, `recipeIdOfProduct`, `productFromRecipe`, `recipesWithoutProducts` beside it. Paired in `parity.spec.ts`
  («all eighty-two models»; the «partial» note is gone) and fed the same junk as the original in `odd-inputs.spec.ts`; `from-recipes.spec.ts` mirrors
  `tests/foodcost-cards-from-recipes.test.mjs` against both files. ⚠️ THE LINK IS THE DOCUMENT ID (`products/recipe-<recipeId>`), never a field; a hand-made product that uses the recipe or bears
  its name is only a «maybe», unticked; a recipe without a name or with a `/` in its id makes no product.
- Data layer: `FoodcostSource.createProductIfAbsent(id, data)` (a `runTransaction`: read the SERVER, `tx.set` only when absent, stamped with the venue; offline it rejects instead of queueing) and
  `FoodcostStore.createProductsFromRecipes(recipes)` → `{ made, skipped, failed }`. Each product is built by the store's own `toProductDocument` (the same fields and the same `model` as a normal
  save), one transaction per product (so one refusal costs only itself, and each has its own rules read budget), nothing in the local copy is touched (the live list brings the new products in).
  `productsFromServer`/`recipesFromServer` are NOT what decides the box (see the differences); the transaction is the guard.
- Screen: `FromBookBox.tsx` (the box above the list: icon, «N recipes without a product», the sub line, a full-width button of `--hit` height) and `FromBookDialog.tsx` (a `ui/Dialog`: the intro, «To create · N»
  with «Tick all» / «Untick all», «Maybe already in Food cost · N», the Create button with its count, Back). Each row is a `<label>` of at least `--hit` (48px) around a 24px checkbox, the recipe's name and a
  line saying what it would start as (`Whole recipe: 1.53 kg` through `fcNumber`, `Whole recipe: weight to fill in`, `Already used in “…”`, `There is already a product with this name`).
  Confirm (`useConfirm`, «Create N products?», Cancel the safe default), then «N products created» in the status region, or «They were already in Food cost», or an alert («N products were not created: this needs an
  internet connection…») with the choice left open and its ticks as they were. While the server answers, the ticks, Back and Escape are off.
- `FoodcostList.tsx` owns the dialog's state (the box goes when the last product lands, the dialog must not go with it) and the focus: closed unused → the box's button, after creating → «New product».
- i18n: twenty-two `fc.fromBook.*` keys in `en.ts` / `it.ts`, worded exactly as `js/i18n.js` (`boxTitle`, `boxSub`, `boxAction`, `title`, `intro`, `toCreate`, `maybe`, `untickAll`, `tickAll`, `wholeRecipe`, `noWeight`, `usedIn`,
  `sameName`, `create`, `none`, `confirmTitle`, `confirmMsg`, `confirmOk`, `done`, `creating`, `already`, `failed`).

**The rule that accepts the write** (`firestore.rules`, `match /products/{id}`, `allow create, update`): `cardAccess(lid, 'foodcost', 'foodcost') != 'none'`, `stampedFor(lid)` (the source stamps `bakery`),
`keys().hasOnly([bakery, name, components, packaging, sellingMode, piecesPerBatch, packSize, packUnit, sellingPrice, vatRate, foodCostTarget, model, labourMinutes, labourPeople, noWeightLoss])`, `name` a string of
1 to 200 characters, the lists at most 100 long, every optional number `null` (accepted), `model` an int from 1 to 2 (the app writes 2). A transaction's `set` on a missing document is a `create`, so the old-phone
guard's `resource == null` branch applies. `foodcostStore.spec.ts` reads the whitelist from `firestore.rules` and checks every key the store writes is in it. `firestore.rules` is untouched.

**Differences from the current app**
- The choice is a dialog (the app's `ui/Dialog`, like the VAT guide and the chooser), not a full-screen overlay with its own header; the current app's was not an address either, so neither is this. The lists scroll
  inside it and Back / Create stay in its footer, where the overlay had a sticky bar.
- The box asks `productsFromServer && recipesFromServer` (the server's own answer on both lists, never the phone's local copy, which `productsLoaded` already counts at start-up; this is the current app's
  `hasLiveProducts` / `hasLiveRecipes`, and it also hides the box offline, where Create is certain to fail), whoever runs the place (`session.canManage`, as `canManageHere()`), and a list that is not narrowed to a
  recipe. Even so the create asks the server again: the transaction answers «already there» and writes nothing for a product that exists.
- ADDED: the store holds the busy marker while the transactions run (a self-started reload in the middle would cut them off); a recipe handed over twice is created once; anything that goes wrong that is not a counted
  refusal reads as «none created» and keeps the screen open, never as a silent close.
- The «done» message is the section's status region (a live region), not a toast.
- f8e64a6a's dashed border for an incomplete row has nothing to port: Mise 2's `ProductRow` never faded a row (the rows are one card with dividers), so the «what is missing» line was never taken below 4.5:1.
- The tick's accessible name carries a space between the recipe's name and its line (a flex item adds none).

**Specs**: `shared/src/from-recipes.spec.ts`, the `parity.spec.ts` / `odd-inputs.spec.ts` entries; `foodcostSource.spec.ts` (the transaction: server read first, write whole and stamped, nothing in a batch or a snapshot,
offline rejects), `foodcostStore.spec.ts` (made / skipped / failed, the whitelist, a recipe twice, busy while running, no local copy touched); `FoodcostSection.fromBook.spec.tsx` (the box: shown, singular, who sees it,
hidden when narrowed or before the products arrive; the choice: ticks, maybes, order, tick all, Back and Escape, keyboard, snapshot, 24px / 48px from the CSS; creating: the confirm, Cancel, Escape taken by the confirm,
what is written, the new rows and the box following, focus, no duplicate, offline and refused with a retry, holding still; Italian). Fakes: `fakeFoodcostSource.createProductIfAbsent` (`refuse.create`).

## The product's own oven loss as built (step 2, 11 Nov 2026)

Step 2 of the approved Food cost plan (10 Nov 2026, «il calo è del prodotto»). NOT a port: the current app keeps the loss on the recipe; Mise 2
moves it to the product. Branch `feature/mise2-next-product-loss`.

**The model (product model 3, `shared/src/foodcost-model.ts`)**
- A recipe line's `qtyKg` is RAW kilos, costed at the recipe's raw price per kilo (`costRecipe` with `lossPct: 0`). Ingredient and packaging
  lines are unchanged.
- The product owns its weighing: `cookedGrams` (the batch weighed out of the oven; null = no loss) and `rawGrams` (a raw weight typed apart
  from the lines' total, for a dough made double; null = the total). `productCooking` answers the raw total, the raw weight, the cooked one,
  the loss and the output kilos: the cooked weight, or the lines' total × cooked ÷ raw when the raw weight was typed. `productLossPct` has
  two decimals.
- The batch's kilos (`batchTotals`) are the output kilos, so `unitsPerBatch`, the weight-sold cost and `per-kg-model` count on the cooked
  weight. A line whose weight is known counts in the raw total even without a price, so a partial product's kilo figure is usually too low
  («più di»; a row with no price inside a recipe adds neither weight nor cost, so it can be too high as well). A
  cooked weight heavier than the raw one gives no output kilos and the blocker `cooked-heavier`; a product sold by the piece is not blocked.
- `compositionKey` (when a save records a margin point) also reads the two weights.

**Products saved before (model 1, 2 or none) are converted on read**
- `isLegacyProduct`, `fromLegacyProduct`, `currentProduct`: every cost function converts first. A product nobody saves again keeps following
  its recipes' loss; a product saved by Mise 2 no longer does.
- A recipe line becomes the raw kilos that keep its cost, as a weight a person could have typed: the ROUNDEST one (whole grams first,
  then tenths, hundredths and thousandths of a gram) whose cost, rounded to four decimals like every line cost, equals the old line's,
  looked for next to q × finished price ÷ raw price. That exact figure is used only within 0.1% of the plain q ÷ (1 − loss); otherwise (a
  recipe under about 10 cents a raw kilo, mostly water, where four decimals are a coarse rounding of the two prices) the roundest weight
  on the cost is looked for next to the plain one, and failing that it is the plain one to the milligram — as it is for a line with no
  price or a price that rounds to nothing. A recipe so dear (over 100 € a kilo) that no typable weight lands on the cost keeps the exact
  weight, and so does a priced line under about a gram (a tenth of a gram of a 10% loss is 0.11111 g). ⚠️ Never lighter than the kilos
  the line held, and never more than 0.1% (or about half a milligram) from the plain weight (code reviews, 11 Nov 2026: with a loss of a
  few hundredths of a percent the roundest weight on the cost could be lighter, and the product lost its loss; on a small line of a cheap
  recipe it was far from the dough's — 5 g of a 10% loss became 6 g raw, and «Cottura» showed 16.67%). So, from about a gram up, the
  loss «Cottura» shows is the recipe's to within a tenth of a point. Found driving the app: the exact figure showed «1030.449734 g» in the box, and
  0.9 kg of a 10%-loss dough became «999.99 g» instead of 1 kg.
- The cooked weight is the sum of the old kilos in line order, nudged so its kilos round to the old batch kilos. «Finished product, no
  weight loss» (`noWeightLoss`) converts to its lines as they were and no cooked weight; a line of a missing recipe keeps its kilos; a
  product with no loss gets no `cookedGrams`. ⚠️ A pair past the rules' ten tonnes (grams typed into the old kilo box) keeps its ratio a
  thousand times lighter — as often as it takes — with the raw weight written apart (`fittedWeighing`): the batch is the lines' total ×
  cooked ÷ raw, so every line cost stays the current app's and so does the batch weight but in its fourth decimal (a tenth of a gram on
  tens of tonnes, third code review), and once somebody corrects the line the two weights are the ones that were meant (second code
  review, 11 Nov 2026: dropping the cooked weight took the loss away, a cost per kilo too low by the loss, for ever after a Save).
- The batch cost and every line cost stay identical for every product whose recipes cost about 10 cents a raw kilo or more, and for a
  product with every line priced every figure does (production cost, food cost, preview, what has no price, one kilo). Under that, the
  weight wins: a line may move by at most 0.00005 × (1 ÷ (1 − loss) + 1) a kilo plus a hundredth of a cent — about a hundredth of a
  cent a kilo for the usual losses, half a cent at a 99% one. Proven by `shared/src/foodcost-product-loss.spec.ts` (5000 random products; in the 4000 whose kilos are stored as
  the editor stores them, every converted recipe line is a whole number of thousandths of a gram; section 4 sweeps the edges the code
  reviews found, each pinned by a mutation run), and by a read-only comparison on one venue's real data, re-run on 11 Nov 2026 after the
  second review: 48 products, all model 2, 8 with a loss, no difference either read or saved as model 3; its 56 recipe lines convert to
  whole grams (48) or one or two gram decimals (8), none lighter than before and none more than 0.008% from the plain weight; no line
  past ten tonnes; each of its 33 products made of one recipe alone shows the recipe's loss to within a tenth of a point (an ingredient
  added beside the recipe loses nothing in the oven, so a product with one shows less). The data was read with GET requests into the
  session's scratch folder and deleted; nothing of it is in the repo.
- The recipe's own weighing (the catalogue card, `foodcost-weighing`, `catalogue-model.weightLoss`) is unchanged. `otherProductsUsing` («it
  changes N other products too») counts only legacy products, the ones that still follow it.
- `from-recipes.productFromRecipe`: the whole recipe in RAW kilos, `cookedGrams` the recipe's finished weight (to 0.1 g; none when it
  rounds to nothing, and past ten tonnes the same ratio a thousand times lighter, `fittedWeighing`), model 3.

**Diverging on purpose from the original** (the pairs stay paired by name, constants and arity)
- Every TS-only branch says `POST-SWITCH (10 Nov 2026, «il calo è del prodotto»)`; a test that holds only for the original runs with
  `test.runIf(m !== ported)`.
- `odd-inputs.spec.ts` `POST_SWITCH`: `normalizeProduct(s)` is compared through a lens that takes the two new fields off; `batchTotals`,
  `productionCost`, `costProduct`, `productPreview`, `unpricedParts`, `costPerKg`, `sortByMargin`, `productFromRecipe` and
  `recipesWithoutProducts` must throw where the original throws and make no new NaN.
- `foodcost-model.spec.ts` lists the seven names only Mise 2 has (`lineRawKg`, `productLossPct`, `productCooking`, `isLegacyProduct`,
  `fromLegacyProduct`, `currentProduct`, `fittedWeighing`). `componentLineCost` takes two parameters: the original's third, `{ noWeightLoss }`, has nothing to
  do in model 3.

**Rules** (`match /products/{id}`)
- `rawGrams` and `cookedGrams` join the whitelist: optional, a number above 0 and at most 10,000,000. `null` is refused, so the store writes
  them only with a value. `noWeightLoss` stays whitelisted: products saved before carry it; Mise 2 never writes it again, and a whole-document
  save drains it.
- The `model` ceiling is 3. ⚠️ Reverting cannot undo it: the old-phone guard refuses a lower `model` over a higher one, so the current app
  (model 2) can no longer save over a product Mise 2 saved, and it reads such a product's raw lines as finished kilos (a batch and unit cost
  too high by the loss). Deploy the rules FIRST at go-live. `tests/model-ceiling.test.mjs` and `shared/src/model-ceiling.spec.ts`: the
  ceiling equals Mise 2's `PRODUCT_MODEL`, the current app's sits at or under it. `tests/rules/firestore-rules-check.mjs`: the two weights
  accepted and refused, a model-2 or model-less save over a model-3 product refused, model 2 or none → 3 accepted.

**App (2a)**
- `ProductEditor` and a legacy product with recipe lines (`waitsForTables`), once the recipes and the priced ingredients are in: the
  FORM opens on the server's word about the recipes — or, with no signal or a recipes stream that died (`recipesFailed`), on this
  phone's copy, which is then all there will be, but only when it holds every recipe of the lines (`recipesOnLinesHere`; third code
  review: a copy missing one would be saved as a line that loses nothing). The READ view, which saves nothing and re-converts on every
  change, opens on the copy after `COPY_WAIT_MS`, its pencil held with «You can edit it once the latest recipes arrive.» under the name
  (`fc.editWaitsForRecipes`) until the form may open, so a server that never answers still shows the product; with a recipes stream
  that died and a recipe of the lines missing here it says «The recipes didn’t load: leave Food cost and come back to edit it.»
  (`fc.editRecipesFailed`), since only a new visit to Food cost listens again (verify pass of the third review). Converted on a copy older
  than the server's, a recipe line would keep its finished kilos (a recipe added since) or move (a loss changed since), and Save would
  write it, a wrong cost for ever (code reviews, 11 Nov 2026; `FoodcostSection.productLoss.spec.tsx` (v)–(xi)). The held pencil is
  `aria-disabled`, never `disabled`: it keeps its place and the focus, a tap says the sentence in the status line, and no press is left
  half-begun — browsers send a tap's pointer events to a disabled button, and React Aria's press begun there swallowed the first tap once
  it was free (found by spec (vi)). The form copies `currentProduct(...)`, so its recipe boxes show raw grams, and Save writes model 3
  (`toProductDocument`: the two weights only with a value, never `noWeightLoss`).
- ⚠️ 2a does not go live without 2b (third code review): on its own it can neither enter a loss nor correct one. A new product made
  from a recipe that loses weight is costed as losing nothing, and a converted product whose recipe line is replaced by an ingredient
  keeps a cooked weight nobody can see or change. Mise 2 reaches `main` all at once, so 2b is in before the switch.
- Known limit (third code review, LOW): the ingredients have no «from the server» flag. A piece weight added on another phone since
  this phone's copy, in a form opened before this phone has the server's ingredients (offline, or in the moment before they arrive)
  and then saved, would keep a cooked weight without that line's kilos (the batch then weighs less than it should). A stale price only
  moves the chosen raw weight within the 0.1%.
- The switch «Finished product, no weight loss» and the per-recipe weighing pairs left the product form; slice 2b (below) puts the product's own
  «Cottura» there. Until then the form and the read view showed the read-only «Cottura» block (`ReadCooking`): raw dough, cooked dough and
  loss; «No oven loss.» without a cooked weight; the red «The cooked dough cannot weigh more than the raw dough.» when it is heavier,
  read out as it appears (a polite live region present whenever a cooked weight is shown, so a screen reader hears it — in the form,
  as a line is typed).
- The «too much of a recipe» note compares the raw line with the raw whole recipe.
- New texts: `fc.cooking.title`, `fc.cooking.lossLabel`, `fc.cooking.none`, `fc.cooking.blockHeavier`, `fc.editWaitsForRecipes`,
  `fc.editRecipesFailed`.

**The product's own «Cottura» boxes as built (step 2b, 11 Nov 2026)**
- ⚠️ 2a and 2b go live together. The form has a «Cottura» card for EVERY product, right after «Made of» (`CookingSection`, the old per-recipe
  `WeighingPair` made over): «Raw dough» and «Cooked dough», in grams, side by side only where both boxes can show a whole nine-character weight
  (from about 400 px wide, as on the tablet's split screen); on a phone narrower than that (driven at 360 and 296 px) the cooked box goes under
  the raw one. A cell is never allowed to shrink below its box (`min-width: 0` was taken off `.cell` after the 360 px drive showed the raw box
  running 23 px under the cooked one). «use the total» is a frameless underlined text button (a `bare` button has no look of its own). The
  result line is itself a polite live region (heard as the weights and lines are typed, as the 2b brief asked), and ONE more always-mounted
  polite region holds the warning, the hint and the note.
- Raw box: while nothing is typed apart it SHOWS the lines' total (at most one decimal) and follows the lines live. A weight typed stays as
  typed. On blur an empty box, or one within 0.05 g of the EXACT total, goes back to following it; Save does the same (`settleRaw`, one
  helper for both), so Save never depends on a blur. Past 0.05 g the link-style button «use the total (grams)» appears (a 44 px target); it
  brings the total back and gives the focus to the raw box. Cooked box: the text as typed, empty means no loss, placeholder «—».
- Result line, only while the materials cost something and the pair is not heavier: «No oven loss: 1 kg costs X», or «Oven loss P% · 1 kg
  cooked costs X» (Italian «Calo»); X is the figure of «Cost per 1 kg» and reads «more than X» when that is partial.
- Heavier (cooked above raw): the red line with the alert icon in the polite region, the cooked box `aria-invalid` and red, the result line
  empty. It NEVER blocks the save: Save focuses the cooked box, says «Check the baking weights.» and the usual question becomes «The cooked
  dough weighs more than the raw dough. Save anyway?» (one OK keeps the numbers as typed).
- The hint (third code review): with the cooked box EMPTY and a recipe line whose recipe loses weight, the same region names the FIRST such
  recipe: «Name loses P% in the oven: weigh the cooked dough.» So a new product from a recipe that loses weight never shows a no-loss cost
  unannounced. A new product from a recipe still starts with no kilos and no cooked weight.
- The working copy keeps the boxes' TEXT (`rawText` null = follows the total, `cookedText`) and what they opened with. ⚠️ UNTOUCHED MEANS
  UNCHANGED: a box as it opened hands the stored grams back exactly (416.6667 stays 416.6667 through a rename, no margin point). A weight is
  refused at Save (reveal, focus, «Check “Raw dough”…», `aria-invalid`) unless it is empty or above 0 and at most ten tonnes:
  `weighingAllowed` in `foodcost-model.ts` (a TS-only name), pinned to the products block of `firestore.rules` in `model-ceiling.spec.ts`.
  `product-limits.ts` is untouched (a port compared with `js/`).
- A product made of ONE recipe (exactly one line, a recipe that exists; packaging does not count) writes that recipe's weighing too, as today
  (raw = the product's raw weight, cooked = its cooked one), through `saveProduct`'s `lossPatches` — but only when a person typed in
  «Cottura» (or tapped «use the total») on that screen, and only where the VENUE has the catalogue section (not the role: the sales-side owner
  writes these numbers, `weighsRecipeLoss`). A wrong pair only keeps its two numbers. Under the pair, the note «The recipe's loss changes
  too: N other product still uses it.» counts only products saved before the switch (`otherProductsUsing`).
- Three rules from the code review: «use the total» is offered only while the lines weigh something (`totalGrams > 0`; with no lines there is
  no total to go back to); the note «The recipe's loss changes too» shows only when the recipe's loss actually changes (the patch's `lossPct`
  differs from the stored one, read with `normalizeLossPct`; two new weights that work out to the same loss say nothing); and the raw total
  written onto the recipe is rounded to a thousandth of a gram (2.01 kg is 2010, not 2009.9999999999998), a typed weight never.
- Read view: «Cottura» is its own card after «Made of», shown whenever the product has any line OR stores a weight, so a converted product whose
  recipe line was replaced by an ingredient still shows its cooked weight (and the pencil opens it in the cooked box).
- Past ten tonnes: a pair stored with its raw weight apart shows that weight in the raw box, offers «use the total», and keeps its loss;
  correcting the line and taking the total gives the pair that was meant.
- New texts: `fc.cooking.useTotal`, `noLossCost`, `cookedKgCost`, `moreThan`, `heavier`, `check`, `saveAnyway`, `recipeLosesHint`; `fc.lossSharedWith`
  reworded (the loss no longer belongs to the recipe). Removed as dead: `fc.section.weighing`, `fc.weighFor`, `fc.checkWeighing`,
  `fc.weightWarningLine`, `fc.saveWithWeightWarnings`, `fc.noWeightLoss`, `fc.noWeightLossHint`. Kept: `fc.lossCookedHeavier` (the weighing
  warning type names it) and `fc.cooking.blockHeavier` (the cost model's blocker text).
- Specs: `FoodcostSection.cooking.spec.tsx` (the screens), `productEditorModel.spec.ts` (the pure rules).

## Tidy card and «?» as built (step 3a, 11 Nov 2026)

Mise 2 only, post-switch: this is NOT a port, the current app keeps its «Full card». The product's screen (read view and form) was tidied
(Federico's approved mockup).

- **Order, top to bottom:** the summary («Summary per piece / per kg / per pack» with a «?»), then Product, Made of, Baking, Packaging, Work,
  Price (each a `CardSection` with a «?» from `ui/HelpToggle.tsx`), then the closed «Cost breakdown» (`PerKgBlock`, now a section with a
  real button, `aria-expanded` / `aria-controls`, not a `details`), then «Margin history» and Delete. No «Full card» frame (`FullCard`
  gone; `FullCard.tsx` became `CardSection.tsx`), no «Calculated costs» card (`ProductAnswer`'s box gone; `ProductAnswer.tsx` became
  `SuggestedPrice.tsx`, which keeps only the «Suggested price» box).
- **Summary** (`PreviewPanel`, shared with the phone's dialog, which has no «?» and keeps its title and checklist): the five rows, then the kilo
  row («1 kg cooked costs X» with a cooked weight, «1 kg costs (no oven loss)» without; X is `costPerKg`, the figure of the «Baking» result line
  and of «Cost breakdown», a dash while the cooked weight is heavier), then the partial warning, «Which?», and «Still missing:». `summaryExtras.ts`
  carries the figures `productPreview` does not (kilo, whole batch, pieces of a batch sold by the piece, net price, labour shares).
- **A partial cost:** «more than X» on Cost, Food cost, Ideal price and its net line, Raw materials, the kilo and the whole batch; «less than X» on
  the margin; one line «1 line has no cost: the real cost is higher.» / «N lines have no cost: …» (N = the «Which?» entries) replaces
  `fc.costPartial`.
- **«Still missing:»** is in the card's summary now (the preview's list: blockers plus packaging price plus target). When nothing is costed no
  summary is drawn and a small card with only that list takes its place (read view and form).
- **«Details»** holds: Raw materials, Packaging, Labour (only with a labour figure), Price without VAT (new row: the net price of the removed
  box's «answer» sentence), Whole batch («Whole batch (N pieces)» when sold by the piece), and the line «Labour X% · everything Y% of the net price»
  (`fc.labourPctLine`, wording unchanged) when the labour share is known.
- **Explanations moved behind the «?»** (`fc.help.*`, mockup wording; «Made of» without the supplier and «on the right» sentences for now):
  the pack-size note, the pieces note, the packaging note, the labour note, the target note and the price note (all dropped as sentences, the
  «?» texts say them); the summary's «?» says what the figures are per and what the food cost is. Warnings stay in sight: «Which?», cooked
  heavier than raw, the oven-loss hint, the hourly cost not set, items that no longer exist.
- **Renamed:** «Venduto/Sold» → «Come si vende / How it is sold»; «Tempo di lavoro / Work time» → «Lavoro / Work». The price section's fields
  now run price, VAT (with its guide), target.
- **Texts removed:** `fc.fullCard`, `fc.section.results`, `fc.productionCost`, `fc.wholeBatch`, `fc.wholeBatchWord`, `fc.costPartial`,
  `fc.partOfThisProduct`, `fc.costSplit`, `fc.costTotal`, `fc.answerBasis`, `fc.perKg.title`, `fc.slightlyOverTarget`, `fc.packHoldsNote`,
  `fc.howManyFinishedPieces`, `fc.packagingPerNote`, `fc.labourNote`, `fc.theShareOfThe`, `fc.thePriceOnThe`. Added: `ui.explanation`,
  `fc.help.*`, `fc.preview.moreThan` / `lessThan` / `partialLines` / `kgNoLoss` / `netPrice` / `batch` / `batchPieces`, `fc.detail.*`.
- **Specs:** `ui/HelpToggle.spec.tsx`, `FoodcostSection.tidyCard.spec.tsx` (new); `readMode`, `readFixes`, `editor*`, `perKg*`, `lineCosts`,
  `preview`, `product`, `productLoss`, `twoDecimals` adapted to the summary and the new section names.

### Step 3b — the lines of «Made of» and of the packaging (11 Nov 2026)

- **The money moved into the amount row:** each line's `lineCostView` text now sits after the unit, right-aligned (`margin-left: auto`,
  weight 650, tabular figures), in the form (`LineRow`) and in the read view (`ReadSections`' `ReadLines`: the name on its own row, then
  the amount with the money, then the note). The amount row wraps, so at 296px the money drops under the box, never sideways. Packaging
  lines too. The note stays under the row. The rate stays in the same text for now: moving it under the name is step 4.
- **«Raw dough» foot** (`MadeOfFoot.tsx` over `madeOfFootModel.ts`), the last thing of the lines, before «+ Add», read view and form, only
  with at least one line: `productCooking`'s raw total through `fcWeight` (the very figure the «Baking» raw box follows) and `batchTotals`'
  cost of the lines, packaging left out; «more than X» when `batchTotals` says partial, «—» when not one line is costed. On `--bg`, bold.
- **Units an ingredient line offers** (`lineUnits.ts`, from the model's own `priceUnit` and `unitWeightKg`): priced per kilo or litre →
  g, kg, plus pieces only with a piece weight; priced per piece → pieces, plus g and kg only with a piece weight; no price basis → all
  three (nothing to convert from). The line's own unit is always offered, so a saved line outside the set keeps it. A single unit is
  fixed text, like packaging. A new line opens on grams, or on pieces when grams do not convert (`openingUnit`). Recipe lines keep g/kg.
- **Notes:** a pieces line with a quantity whose ingredient has no piece weight (`lineRawKg` null) says «No piece weight: it doesn’t
  count in the raw dough.» instead of «Bought by weight — say what one piece weighs…» (one note, not two; with no quantity the old note
  stays). Bought by the kilo, that line has no cost either, so its note reads «… doesn’t count in the raw dough or in the cost. Add it in
  Ingredients and suppliers, or count it in grams.» (code review). The foot shows «—» also while the priced lines have no amount yet.
  The Packaging «?» names the unit sold (a piece, a pack or 1 kg), no longer «each piece». A recipe line whose recipe is gone says «Recipe deleted: choose another or remove the line.» (was a second «This recipe no
  longer exists» under the name that already said it).
- **«?»:** «Made of» gained «On the right is what the amount written costs.»; the read view has its own texts where the form's spoke of
  typing: `fc.help.madeRead`, `fc.help.bakeRead`, `fc.help.workRead`. Product, Packaging, Price and the summary read the same in both.
- **Fixed on the way:** a read-view line that no longer exists is red again (`.row dt.missing`; the bare `.missing` lost to `.row dt`).
- **Specs:** `FoodcostSection.lineRows.spec.tsx`, `lineUnits.spec.ts` (new); `tidyCard`, `editor.lines`, `lineCosts`, `foodcostCss`
  adapted.

## Cost of 1 kg = dough only (11 Nov 2026)

Federico's decision («Solo l'impasto», 11 Nov 2026): the cost of 1 kg counts the DOUGH only — the lines of «Made of» (ingredients and
recipes) — and NO packaging. NOT a port: the current app's «Cost per 1 kg» counts the packaging. Lands in PR #535 (step 3).

- **Why:** a product with 2.00 of flour and a 0.30 box on each of its 10 pieces, 900 g out of the oven, read «1 kg cooked costs 5.56»
  ((2.00 + 3.00) ÷ 0.9). It now reads 2.22 (2.00 ÷ 0.9). The packaging is per unit sold, not per kilo of dough.
- **The model** (`shared/src/per-kg-model.ts`): `costPerKg(product, tables, { packaging: false })` — total = `batchTotals`' cost of the
  lines ÷ the batch's kilos (the cooked weight when there is one); `partial` = the lines' own (`batch.partial`), so only a line of «Made
  of» without a cost makes it «more than», never a packaging item without a price per piece or a product with no way of selling; no
  `packaging` row; `packagingLeftOut` always false. A cooked weight heavier than the raw one still gives no kilo. `PerKgOptions` is a
  type only.
- **The same figure in three places:** the summary's kilo row («1 kg cooked costs» / «1 kg costs (no oven loss)», card and phone dialog,
  `summaryExtras.ts`), the «Baking» result line (`CookingSection.tsx`) and «Cost breakdown» (`PerKgBlock.tsx`: its rows are the lines of
  «Made of», recipes still opened into their own ingredients, one row per ingredient; the total is the same figure; the sentence
  «Packaging not counted: choose how it is sold.» is gone with its key `fc.perKg.packagingLeftOut`). The summary's kilo row no longer says
  «more than» because the PIECE's cost is partial (`PreviewPanel.tsx`): only `perKgPartial`, the dough's.
- **Unchanged on purpose:** the packaging per unit sold («Details» → «Packaging», the Packaging section, the piece's cost, food cost,
  margin, ideal price, whole batch). A product SOLD BY THE KILO keeps its cost per kilo sold (`productionCost` / `costProduct`'s `unitCost`,
  the summary's «Cost» row) WITH the packaging: that is what one kilo sold costs, not the dough's kilo, so on such a product the two rows
  differ by the packaging.
- **Texts:** the summary's «?» (`fc.help.sum`) now ends «The last line is what the dough costs for 1 kg of cooked product, packaging
  excluded.» / «L’ultima riga è quanto costa l’impasto per 1 kg di prodotto cotto, imballaggio escluso.»
- **Diverging on purpose** (marked `POST-SWITCH (11 Nov 2026, «solo l'impasto»)`): the pair stays paired by name and arity (the third
  parameter has a default, `costPerKg.length` is still 1), and without the option the answer is still the original's, so every existing
  both-files test and the odd-inputs comparison of `costPerKg` are unchanged. `per-kg-model.spec.ts` has a port-only block for the
  option (js/ has none); `odd-inputs.spec.ts` holds `costPerKg (dough only)` to the `guards` rule; `parity.spec.ts` says why the arity
  still matches.
- **Specs:** `shared/src/per-kg-model.spec.ts` (Federico's example, packaging ignored, partial, no loss, cooked heavier → none, junk
  options); `app/src/foodcost/FoodcostSection.doughKilo.spec.tsx` (new: the card, the dialog, the «Baking» line and «Cost breakdown» on a
  product with packaging, 2,22 € everywhere, no packaging row; an unpriced packaging leaves the kilo exact; an unpriced line still says
  «più di»); `FoodcostSection.perKg.spec.tsx` adapted (the packaging rows and the «not counted» sentence are gone; the piece-count layout
  is pinned on a counted ingredient instead).

## Step 4 — supplier in the chooser and under the lines as built (11 Nov 2026)

Federico's words: «Composto da deve essere molto intuitivo, e quando scegli un ingrediente deve dirti il fornitore». Mise 2 only,
POST-SWITCH: NOT a port, the current app's Food cost never names a supplier. Stacked on step 3 (PR #535).

- **The chooser** (`PickDialog.tsx`): each INGREDIENT option shows its supplier on a second, smaller line under the name (`--ink-2`,
  `--fs-sm`, one line cut with «…», so a long legal name never makes the dialog scroll sideways at 296px). Ingredients «not in use»
  too. A recipe shows none (bought from nobody), packaging shows none (its line already says its price). An ingredient with no
  supplier shows nothing at all — no «—», no empty line. The supplier is INSIDE the option's button, so it is part of its spoken
  name: «Flour, Molino Rossi» (a visually hidden comma keeps the two names apart for the ear, and one more before a pack weight:
  «Salt, Bianchi, 1 kg»; an option without a supplier is spoken as before).
- **The lines of «Made of»** (`LineRow.tsx`, form only): under an ingredient line's name, its supplier in small secondary text, one
  line with «…», between the name's row and the amount's row. It sits OUTSIDE the name's button (whose name is «Change: …») and is
  that button's `aria-describedby`. Nothing for recipe lines, packaging lines or a missing supplier; `LineRow` checks the kind
  itself, so a caller cannot put a supplier under a recipe.
- **The link:** an ingredient has ONE supplier, its own `supplierId` (the ingredient card writes it, Orders files the ingredient
  under it, the Recipe catalogue's link chooser names it the same way, `recipes/linkModel.ts`). No multi-supplier rule is needed. An
  order line sent to another supplier «for this order only» (`line-supplier.ts`) is Orders' business and never moves the
  ingredient. `NO_SUPPLIER_ID` is never a document, so «no supplier» shows nothing. A supplier switched off is still the one the
  ingredient is bought from, so it is still named, as the Recipe catalogue does. `supplierOf.ts` is the one lookup (an OWN key, so
  an id like `constructor` names nothing).
- **The name** always through `supplierLabel()` (`@mise/shared/supplier-label`): the short name when there is one, else the name.
  Supplier names are data, never translated.
- **The data:** no supplier listener runs while Food cost is on screen (every section owns its data while it is open; the Recipe
  catalogue's and Orders' listeners live only inside their sections), so `foodcostSource.ts` gained `watchSuppliers`, through
  `backend.firestore()` like its other listeners, QUIET (warn) like the ingredients. The rule that lets a person read the suppliers
  is the one Food cost already passes for the ingredients (`canReadOrdersData`): no rules change. The store holds them by id in
  MEMORY ONLY (`suppliers`, `{}` until they arrive; no local copy, so no new storage key and nothing for `KEEP_PREFIXES`; Firestore's
  own offline copy answers the listener offline), outside `tables` (names, not costs: nothing memoised on the tables recomputes). A
  failure keeps what was held and says nothing. It is stopped with the section's other listeners.
- **Never waits:** the chooser and the lines draw at once and gain the supplier when it arrives; offline with no copy, refused, or a
  venue without Orders, they simply show none.
- **«?» of «Made of»** (form): «Under an ingredient is whom it is bought from.» / «Sotto un ingrediente c’è il suo fornitore.» — the
  sentence step 3 held back. The read view's «?» is unchanged: the read view does not show the supplier (see below).
- **Choices made for Federico, which he must hear about:** (1) the READ view of the card does not show the supplier yet — only the
  form and the chooser, as the approved design describes the row with the weight box; say if he wants it on the read view too.
  (2) The chooser does not SEARCH by supplier (typing «Rossi» finds nothing new); say if he wants it. (3) Packaging names no
  supplier, in the chooser or on its lines.
- **Specs:** `FoodcostSection.supplier.spec.tsx` (new: chooser and lines, short name through `supplierLabel()`, recipe and packaging
  none, no supplier / «no supplier» / unknown / `constructor` nothing, inactive ones named, before the suppliers arrive, a refused
  read, Italian, a rename followed live, the box under the finger kept), `LineRow.spec.tsx` (new: the kind guard, the description),
  `supplierOf.spec.ts` (new); `foodcostSource.spec.ts` and `foodcostStore.spec.ts` (the listener: path, quiet failure, stop, memory
  only); `tidyCard` and `lineRows` adapted to the new «?» sentence.

## Lab mode as built (step 5, 12 Nov 2026)

Federico's words: the lab tablet needs a way to produce a batch step by step and put the real weights, the cooked weight, the pieces, the
time and the people into the product's card. Mise 2 only, POST-SWITCH: NOT a port (the current app has no lab mode). Stacked on steps 2-4
(`feature/mise2-next`). Code: `app/src/foodcost/lab/`.

- **The door** (`LabEntry.tsx`, in `ProductRead.tsx` right under the summary): a big full-width «Produci in laboratorio» (Lucide `Scale`); with
  a production open, a tinted banner above it, «In laboratorio · 0:12:34» (live clock) and «Riprendi». The big button never starts a second
  production over an open one: it opens the open one. Held (`aria-disabled`, the same sentence in the status line) while the pencil is held.
- **Unsaved card edits: the safe option.** The lab opens from the SAVED product, and only from the READ view, which holds no edits. The edit
  form has no button, so nothing typed on the card can be lost or mixed in, and the form's stale working copy can never overwrite what the
  lab saved. A product that opens straight in the form (nothing costed yet) reaches the lab after its first Save.
- **The flow** (`LabMode.tsx`, `LabSteps.tsx`): Inizia, Ingredienti, Impasto crudo, In forno, Impasto cotto, Pezzi ottenuti (only when sold by
  the piece or in a pack counted in pieces: `soldByPieces`), Tempo e persone, Risultato. Full screen on React Aria's `ModalOverlay`, so the
  ingredient chooser (`PickDialog`, reused) and the save question stack on it. Top bar: «Esci», the step dots (buttons named by the step,
  `aria-current="step"`; on a phone a row of their own under the bar) or the product's name before the start, the clock. Bottom bar: «Indietro»
  from the second step, «Avanti», «Salva nella scheda» on the last.
- **Keypad** (`Keypad.tsx`, `keypadRules.ts`): 7 8 9 / 4 5 6 / 1 2 3 / , 0 ⌫ (⌫ named «Cancella una cifra»), six digits at most, one comma, no
  leading zero; the boxes are BUTTONS (the tablet's keyboard never opens), the selected one has the accent border; a physical keyboard types
  digits, `,`/`.` and Backspace too (a native `window` listener, off while a dialog is open or the focus is in a text field). The comma does
  nothing in pieces and minutes. A digit typed into a box that shows a preset REPLACES it; ⌫ eats from it.
- **Ticks:** a 60px button, «Fatto: <name>», `aria-pressed`. Ticking without typing puts the planned weight; ticking moves the selection to the
  next unticked line. A line added in the lab shows «nuovo» as planned and cannot be ticked until something is weighed. Under a line's name:
  its supplier (`supplierOf` → `supplierLabel()`), or «Ricetta» for a recipe line.
- **Giving a production up** (review, 12 Nov 2026): a small «Annulla produzione» in the card's banner, next to «Riprendi», asks first
  («Annullare la produzione in corso?» — «I pesi scritti finora si perdono. La scheda non cambia.» — «No» / «Annulla produzione», danger) and
  clears the draft. A draft older than 24 hours does not let «Tempo» follow the timer: the card's minutes stand (still editable), «Dal cronometro»
  types the timer's reading in on request.
- **Lab mode holds the app and the screen** like the Recipe book's mix (`markBusy()` + the screen wake lock, owner `foodcost-lab`), released on
  leaving and on unmount.
- **Raw:** preset with the total of the lines; a number typed apart offers «Usa il totale (X g)», else «È il totale degli ingredienti». The
  total counts EVERY line: weighed lines at their weight, lines never weighed at their saved amount (what the save would leave in the card).
- **The clock** (`labClock.ts`; the labour clock is that minus the oven time, below): `now − startedAt`, repainted every second and on `visibilitychange`/`focus`, so screen-off, leaving the app
  and a reload lose nothing. A start in the future (clock set back) reads 0:00:00. The labour minutes follow the timer (whole minutes, at least
  1); leaving «Tempo e persone» without typing freezes the reading so the Result and the Save do not grow under the eyes; typing a number turns
  the timer off for it, «Dal cronometro» puts it back.
- **The oven pauses the labour clock** (the owner's decision, 12 Nov 2026, «No, fermalo» to «should oven time count as labour?»; it SUPERSEDES the
  approved design's «il cronometro continua»). The draft stores `ovenSince` (the instant «In forno» was entered, null on any other step) and
  `ovenPausedMs` (the oven time of the visits already left); the labour clock is `now − startedAt − oven time` (`labourMs`), never a count of ticks.
  Leaving the oven by ANY route (Avanti, Indietro, a dot) goes through `goToStep`, which adds the visit to the total; entering starts a new one.
  Exiting the lab on «In forno» keeps it paused until the person comes back and leaves the step; screen-off and reload read the same two instants.
  A draft without the fields reads as zero paused time. The top-bar clock and the card banner show the labour clock; on the oven step the top
  clock is frozen and muted (accessible name «Cronometro, in pausa mentre è in forno»), the banner appends «· in forno», and the big clock of
  «In forno» is the oven visit («In forno da»). «Dal cronometro» minutes are the labour clock only (whole minutes, at least 1); the 24-hour rule
  for old drafts still counts the wall time since «Inizia».
- **Phones, below 720px** (emulator drive of 12 Nov 2026: 360 and 296 failed, 1024 was clean; the tablet rules are untouched, the phone rules are
  a block at the end of `LabMode.module.css`): the step's content is ONE scroll area above the keypad, docked under it with 52px keys, so nothing
  can sit under the keypad. Steps with a keypad scroll their `fields`; «Inizia», «In forno» and «Risultato» scroll their own `ScrollRegion`. Every
  scroll area is a labelled region and a tab stop (axe `scrollable-region-focusable`). The selected box is scrolled into view (`nearest`).
  An ingredient is two rows: the name across the full width, wrapping by words (supplier under it, «…» only when really long), then the 48px
  tick, the planned amount and the weighed box. «Tempo» and its note share a line and «Persone» sits on one line beside its stepper right under the
  box, so the stepper is always above the fold. The bottom buttons share the width; under 360px «Indietro» is a 56px arrow with its name kept.
  `labNarrowCss.spec.ts` pins these and the tablet's old values.
- **The draft** (`labDraft.ts`): step, weights, ticks, added lines, raw, cooked, pieces, minutes, people, start instant, in `localStorage` under
  `foodcost-lab-draft:<venue>:<product>`, written at every change once «Inizia» is pressed (never before) and by «Esci». Parsed field by field,
  numbers clamped, an unsound draft is none (and removed). ⚠️ **Not under `KEEP_PREFIXES`, on purpose** (the brief said to use it): a key under
  it survives a sign-out and a venue switch, so a venue's half-made batch would outlive the person and the venue it belongs to; every other
  per-venue key of Mise 2 (Recipe book's mix, Food cost's copies) is wiped by them. The cost: signing out or switching venue mid-production drops the draft, so BOTH ASK FIRST when a
  draft exists for the open venue (`session/pendingLabWork.ts`, a step in `useLeaveFlow`/`LeaveDialog`: «C'è una produzione in laboratorio non salvata:
  uscendo si perde.» — «Resta» / «Esci comunque»; after the unsent-changes question when both apply). The
  key carries the venue and the product. Adding a keep prefix would also mean editing `js/local-data.js` (bug-fix-only current app) and the
  shared list; say if he wants it kept across a sign-out.
- **The numbers are the card's** (`labModel.labNumbers`): `applyLab` lays the day's weights on a COPY of the saved product, and `productCooking`,
  `productionCost` and `summaryExtras` read it — the very functions the card reads. Three tiles: «Calo» (two decimals like the card; «—» with
  «il cotto pesa più del crudo» / «cotto non pesato»), «1 kg di cotto» (the dough only, `summaryExtras.perKg`; «1 kg di impasto» when no cooked
  weight is typed), «1 pezzo» / «1 kg venduto» / «1 confezione» (`productionCost.unitCost`, sub-line «con il lavoro X» from `totalUnitCost`; the
  tile is left out while the way of selling is not said). A line without a cost prefixes «più di» (the existing `fc.preview.moreThan`) and says
  «manca un prezzo».
- **Save** (`labSave.ts`, `LabMode.save`): the question lists «Composto da: i pesi di oggi, N righe cambiano» (or «resta uguale»), «Cottura»,
  «Pezzi per infornata» (by the piece only) and «Lavoro»; an alertdialog, Escape cancels. After «Salva» the plan is made AGAIN on the product as
  it is NOW, then written by `store.saveProduct` — the card's own local-first path (a cloud failure is the store's: it takes the product back and
  says so). Checks as the card's Save: the number limits (`firstInvalidNumber`) and the two weights (`firstBadWeight`) stop the save while the
  work is on screen; a cooked weight heavier than the raw one does not (the question adds «Vuoi salvare lo stesso?»).
  - **Lines** keep their own unit: a kilo line gets kilos (6 decimals at most), a gram line grams, a piece line pieces, a recipe line kilos.
  - **Latest product, lines matched by what they are** (the recipe, or the ingredient and its unit; the nth of a kind to the nth), because a
    saved line has no id: a line deleted elsewhere meanwhile gets no weight and is NOT brought back (the other change wins); a line added
    elsewhere keeps its saved amount; a line never weighed keeps its saved amount; a line added in the lab with nothing weighed is dropped.
  - **Raw** is stored only when the typed raw differs from the lines' total by more than 0.05 g (else empty, as the card does). **Cooked**
    empty KEEPS THE CARD'S OVEN LOSS (review, 12 Nov 2026; first version wrote «not weighed», which erased the loss of every converted
    product and recorded a fake margin improvement): the card's cooked weight is scaled to the new raw total (cooked x new raw / old raw, four
    decimals), the card's own number when the raw weight did not move; a product with no cooked weight stays without one. The cooked step, the
    Result («calo della scheda») and the save question («Cottura: crudo X g, cotto Y g (calo della scheda, 12,00%)») say so. **Pieces** only when entered (> 0) and only
    for a product sold by pieces. **Minutes** always. **People**: the card's number UNTOUCHED until the stepper is pressed (1.5 stays 1.5, 25 stays 25, none stays none); a press moves it by one from the rounded value, within 1 to 20.
  - **A line ticked without typing writes back EXACTLY its stored quantity** (the planned text is rounded for the screen; the saved number is not touched), so «N righe cambiano» counts only real changes. **More than 100 lines** (the rules' limit) stops the save with a message and keeps the draft; the draft is cleared only once `saveProduct` has accepted the write locally. A raw weight the card held apart is replaced by the lab's.
  - **Raw untouched and no line weight changed keeps the card's raw AND cooked weights exactly** (second review): a product converted from grams
    typed in a kilo box holds a raw weight APART from its lines' total, and dropping it scaled the cooked weight to a total in the tonnes, past the
    rules' ten-tonne limit. A scaled weight still out of the limits is refused with a message naming the cooked (or raw) weight.
  - **A line ticked as planned** is compared with the LATEST saved line's own planned text, so a weight changed meanwhile on another device is
    overwritten by what was weighed here, not silently kept. **The stepper's unavailable buttons do nothing** (25 on the card is not lowered to 20);
    a fractional number of people is written in the venue's number format.
  - **Orphan drafts:** only a draft that parses counts for the sign-out question; once the SERVER has answered about the products, Food cost removes
    the drafts of this venue whose product no longer exists (`dropOrphanLabDrafts`).
  - **Known limit:** a refusal by the server after the local save arrives later, as with the card's own Save (the store takes the product back and
    says so); the lab has already cleared its draft by then.
  - **The save question margin note** («Lo Storico dei margini ne tiene traccia.») is shown only when a margin point will really be recorded.
  - **A resumed step that no longer exists** (e.g. «Pezzi ottenuti» after the way of selling changed) is mapped to the next one first; the selected box and the minutes freeze follow the mapped step.
  - **The step dots** are at least 44px wide; under 360px (they would need 332px) they give way to the step name and its number.
  - **Margin history:** the same `marginPointFor` the card's Save now calls (extracted into `productEditorModel.ts`, one decision): a point
    when the price or the composition changes, and the two weights are part of the composition; nothing for a change of the work only.
  - **Recipe weighing:** a product made of ONE recipe does NOT write the recipe's loss from the lab (the card does, only when a person typed
    in «Cottura» on that screen). The lab saves the product's own weights; the recipe is not moved.
- **After the save:** «Salvato nella scheda», «Calo, costi e tempo sono nella scheda di X.», «Nuova produzione» (a fresh draft, back at Inizia)
  and «Torna alla scheda»; the draft is cleared. «Esci» mid-production keeps everything and shows «La produzione resta aperta: la riprendi
  dalla scheda.»
- **Not built / to know:** no service worker (step 5 of the release); no new field and no rules change (every written field already exists:
  `components`, `rawGrams`, `cookedGrams`, `piecesPerBatch`, `labourMinutes`, `labourPeople`); the draft is not synced between tablets.
- **Specs:** `labClock.spec.ts` (clock from the start instant, a reload, a start in the future), `keypadRules.spec.ts`, `labModel.spec.ts` (steps
  with / without pieces, ticks, typing, the mapping onto the product, the lab's figures equal to the shared model on the card's own working
  copy, the counts, the minutes), `labDraft.spec.ts` (round trip, corrupt, clamps, no storage, not under `KEEP_PREFIXES`), `labSave.spec.ts`,
  `LabMode.spec.tsx` (the whole flow on the real card with the fake source: door, steps, keypad and keyboard, tick, add a line, the save
  question, the write and its margin point, Esci / Riprendi, a clock after a reload, a corrupt draft, Italian). They do NOT measure layout
  (jsdom): 1024, 360 and 296 wide, the real tablet's Chrome 101 and the feel of the keypad are for a driver and Federico.

## Categories and semi-finished cards — as built (20 Nov 2026)

Step 1 of the «Torte» plan. Mise 2 only: the rollback copy (`js/`) is not changed and still writes model 2, which the rules now refuse over a
model-4 card (rules commit `cbeaa819`: `kind`, `categoryId`, `foodcost-categories`, model ceiling 4).

**Data.** `products/{id}` gains `kind` ('finished' | 'semi'; absent = finished) and `categoryId` (string 1–64 or null); `PRODUCT_MODEL` is 4;
`toProductDocument` writes both on every save and `createProductIfAbsent` too. A model-3 card is read as it is (the raw-kilos conversion is keyed on
the new constant `RAW_LINES_MODEL = 3`, not on `PRODUCT_MODEL`, so a model-3 card is never converted twice). `foodcost-categories/{id}` =
`{ bakery, name, rank }`; rank = the clock at creation, always after the last one. Removing a category deletes its document only.

**The maths** (`shared/src/foodcost-model.ts`, `per-kg-model.ts`; specs `semi-finished.spec.ts`). A semi line costs qtyKg × materials per kilo of the
referenced card (its batch's lines' cost ÷ its batch's kilos = `costPerKg(...).total`), and weighs qtyKg. Labour per kilo = the card's total labour ÷
the same kilos; `productionCost().labourBatchCost` = own labour + Σ semi lines' labour, `labourUnitCost` / `totalUnitCost` follow, `unitCost` and the food cost %
never include it, and with no labour rate every labour figure stays null. No card → `'no-card'`; a loop or a chain deeper than 4 → `'card-loop'`; no price →
`'card-no-price'` (a card priced only in part is costed and partial). `semiReachable` / `wouldLoop` / `cardsUsing` / `semiCardCost` /
`totalLabourBatchCost` are new exports (Mise 2 additions in `foodcost-model.spec.ts`); `PRODUCT_MODEL` differs from the original again (4 / 2). `odd-inputs.spec.ts`'s
lens also takes `kind` and `categoryId` off a normalised card. `frozenPricesFor` walks into the semi cards (same guard); `snapshotWorthTaking` counts a
change of semi lines, not of kind or category; a semi card takes no margin point. `priceItemOf` returns null for a semi card, and Bookings' product list
skips it.

**Screens.** The list is grouped once the venue has a category (all groups closed, a search opens the matching ones, the open card's group opens by itself,
state in the component only); a semi row shows «€/kg» and «materials · labour». «Categories» opens the dialog (rename, remove after a question that says how many
cards move, duplicate and empty names refused). The editor has «Card type» (React Aria `RadioGroup`) and «Category»; a semi card hides How it is sold, packaging and the
price fields (kept in the working copy; their invalid values never stop its Save — `isShown`), says there is no selling price, and gets «Cost per kg» and «Used in».
The chooser is always the combined one (recipes, ingredients, semi-finished) with kind chips and category chips; the card itself, one already on the card and a loop
are shown and disabled with their reason. A semi line's row has a tag on its own line, «€/kg · labour included» and the cost split into materials and labour.
«Cards from the recipe book» asks for a kind per ticked recipe (none chosen at first; block, jump to, outline, say). The labour section says «A from semi-finished cards + B own
work» when both exist. Lab mode accepts semi lines (weighed in grams like a recipe).

**Decisions taken while building.** (1) The first line of a card can now be a semi-finished card or an ingredient: the chooser is the combined one from the start (it used
to offer recipes only until a line existed). (2) A semi line's kilo box is not required to save, like every other line's quantity (an empty one is 0). (3) A semi card has no
Packaging section. (4) In the read view the semi row's money is one text line (rate · amount) and its split goes in the note. (5) The labour split is drawn under the Work
section, not in the summary panel (a semi card has no summary).

**Not covered by the specs** (jsdom, no layout): the row at 1024 beside the list, 360 and 296 wide; the look of the group headers and chips; Chrome 101 on the tablet.

## Cakes (Mise 2 only, 20 Nov 2026)

A new section with no original in the current app: a cake is a Food cost price-list card (`products/cake-<id>`, shown in the list with a «Torta» tag and opened READ-ONLY, with a link «Apri nelle Torte») plus its own document in `cakes/`, saved in the same batch. Its cost and food cost come from this section's engine (`costProduct` on the product built from the cake); «Cosa serve» is `cakeNeeds`, which opens each semi-finished card with `costPerKg` (dough only), so a card with no price is named «non aperta». How it is built: `docs/architecture.md`, the `cakes/` bullet.

## Finished products | Semi-finished tabs — as built (22 Nov 2026)

- **Tabs.** `FoodcostList` shows two tabs under «New product» and «Categories»; the list below is the chosen kind (`kindOf(product)`, in `categoriesModel.ts`: a
  cake's card is always finished). Each list keeps its worst-first order; changing the tab clears the search (a search that finds nothing says how many it
  finds in the other list). The choice lives in the list's state only: a new visit starts on «Finished products».
- **Which tab opens.** A card of the other kind opened by address (a recipe's link, Cakes) moves the tab to its kind once. The list narrowed to a recipe
  (`?using=`) starts on «Finished products» if it has any, else «Semi-finished», decided once — but an OPEN card of the narrowed list decides the tab, in
  whichever order the products, recipes and prices arrive. «Open in Food cost» from a recipe with several products opens, on the split, the first FINISHED product,
  else the first semi-finished card.
- **«New product»** carries the tab's kind in the navigation state (`newKind`); on the split, pressed from the other tab while an UNTOUCHED new card is open, the card
  takes the new kind; a card with typed edits keeps both its text and its kind.

## Categories follow the Ricettario — as built (28 Nov 2026)

- **Food cost makes no category any more.** The «Categories» button and its dialog are gone (the dialog moved to the Ricettario, parity/catalogue.md).
  The store still holds `saveCategory`/`deleteCategory` (the card editor creates a document through the first; the second is now unused).
- **The words** are read live from `config/labels.recipeCategories` (`source.watchRecipeCategories`, snapshot `recipeWords`); QUIET on failure, and a
  document missing in the phone's own database is not an answer. `null` = unavailable.
- **The grouping is `cardCategories` (`categoriesModel.ts`, hook `useCardCategories`)**, used by the list, the chooser's chips and sections, the read view
  and the editor: groups = the words alphabetical (interface language), then «Cakes», then «No category».
  A card made from a recipe (`recipe-<id>`) is in ITS RECIPE's category (`categoryOf`: a missing recipe, no category or a word off the list = none; its stored
  `categoryId` is ignored, so moving the recipe moves the card with no write). Any other card: the NAME of its `foodcost-categories` document matched to a
  word, with the Ricettario's own fold (`categoryKey`: capitals and repeated spaces ignored, accents NOT: a looser fold would match words the Ricettario keeps apart); no match = none. **Fallback** when the words are unavailable: the documents' names in their own rank order, for every card.
- **Card editor «Category»:** a recipe's card shows «<word> · from the recipe book» (read-only; «No category · …» for none); any other card picks a word
  or «No category». A word with no document yet creates one at the pick (`saveCategory`, the existing path, local-first) and the card stores its id.
  ⚠️ That document is made when the word is picked, not at Save (a discarded edit leaves an unused document: harmless, nothing reads it).
- **Group header** is `ui/CollapsibleGroup` (shared with the Ricettario's list); behaviour unchanged.
- **No migration and no heal in the app**: the production move of categories was done separately. `snapshotWorthTaking`, the cost maths and the «Cakes» group are untouched.
- **Not covered by specs:** the real read of `config/labels` under the rules for a Food cost-only role, and the editor's discard after a picked word.

## Suggested prices list — as built (28 Nov 2026)

- A new screen, `/food-cost/prices` (button «Suggested prices» / «Prezzi consigliati» beside «New product», hidden while the list is narrowed to a recipe; same gate as the list). Reads only what the store holds; no rules, no writes, no storage keys.
- ⚠️ **Since 13 Dec 2026 the page is the «Overview» and its row shows more than the price: see «Overview — as built» at the end; this bullet and the order below describe the first version.**
- Rows: finished products only (`kindOf`, cake cards included), the name and the suggested gross price with its unit (`pricesModel.priceRow`, the same sum as `SuggestedPrice.tsx`). No price: «—» with «no cost yet» or «no VAT or target», after the priced rows. A partly priced product carries an amber «incomplete» tag (its accessible name says the right price is higher).
- Groups and order as the list (`groupRows`): the Ricettario's words, «Cakes», «No category»; priced rows A to Z in the interface language, then the «—» rows. No categories: one flat list, no chips.
- Filters live in the address (`?cat=<group>&cat=…&q=…`, written with replace and KEEP_FOCUS): search by name, chips «All» + one per group (several on at once; none on = «All»), a polite count. Unknown category keys are ignored.
- Back: opened from the list it steps back with `navigate(-1)` (`useLeave`); a product opened from the sheet is pushed with `FROM_LIST` on the phone AND on the split (the split's lateral replace is skipped for this view), so Back returns to the sheet with the same filters and the focus on the row. The split hides the list column for this view (`data-view="prices"`).
- **Not covered by specs:** the real two-column flow of the groups on a tablet (jsdom has no layout); the scroll place restored on Back.

## The editor inside the Ricettario — as built (28 Nov 2026, step A)

- **Hostable screens:** `ProductEditor`, `ProductRead`, `ProductForm` and `MarginHistory` take their addresses and Backs from `ProductRoutes` (`productRoutes.ts`); with no provider (Food cost, Cakes) nothing changed. New optional props: `ProductEditor` `newCard` / `focusTitle`, `ProductForm` `saveAs` / `yields` / `onYield`. A hosted editor is drawn afresh at every address, so the first Save of a new card marks the new address's state `justSaved` and the card opens read.
- **The name follows the recipe:** `shared/src/card-name.ts`; `foodcostStore.build()` hands the screens the derived list (memoised, unchanged cards are the same objects), the raw list stays the one cached, rolled back and saved. `fc.labourSetRate` now says «the Food cost settings» (in the Ricettario «Impostazioni» is the label gear).
- Food cost's own section is unchanged in this step; its entry `/food-cost?recipe=` still works by address.

## Food cost view-only — as built (29 Nov 2026, step B2) — differs from the current app ON PURPOSE

His decisions D5–D11 of 29 Nov 2026 (mockup approved). No data model change, **no Firestore rules change**, no new storage key.

- **A card is only READ in Food cost** (`FoodcostDetail` → `ProductEditor viewOnly` → `ProductRead viewOnly`): no pencil and never the form — not with nothing costed, not by a typed address (D5/D6). **Lab mode** (the door «Produce in the lab» and the «Resume» banner) lives ONLY in the Ricettario's Food cost sheet; a production left open on a tablet is offered there (pinned in `FoodcostSection.sheetLab.spec.tsx`) and its draft key (`foodcost-lab-draft:<venue>:<product>`) is the same, so nothing is lost.
- **Delete** in Food cost is drawn only on an ORPHAN card (D7/D8), for whoever runs the place. Everything else is deleted from the editor in the Ricettario.
- **Two buttons** on a card that is not a cake's and not an orphan, only for somebody the venue shows the Ricettario to: «Edit in Recipes» (opens that card's editor inside the sheet over its recipe: `/recipes/<rid>/cost/<pid>/edit`) and «Open the recipe» (`/recipes/<rid>`); `<rid>` is `recipeOfCard` (the card's own `recipe-<rid>` recipe while it exists, else the first existing recipe on a line). A cake's card keeps «Open in Cakes».
- **Back:** the Ricettario is pushed with `FROM_FOODCOST_CARD`, so Save and Back from that editor, and the recipe's Back, return to THIS card (the browser's Back: no entry added). `foodcostReturn.ts` brings the card back with the scroll it had (the page, the split's right-hand side, the list behind a phone's card) and the focus on the button that was pressed. A card deleted meanwhile (in that editor, or on another phone) lands on the list with «Product deleted.».
- **The list:** no «New product», no box of cards from the recipe book (D11: no replacement; Cakes keeps the store method `createProductsFromRecipes`). Empty: «No cards yet» / «Cards are made from recipes.» + «Open Recipes» (only if the Ricettario is shown to the person) (D10; IT «Ancora nessuna scheda» / «Le schede si fanno dalle ricette.» / «Apri il Ricettario»). Kept: the two tabs, the search, the groups, «Suggested prices», the history, the preview dialog, «Used in», the labour-rate gear.
- **Addresses:** `/food-cost/new`, `/food-cost?recipe=` and `/food-cost?using=` REPLACE themselves with `/food-cost`; a `?recipe=`/`?using=` on a card or its history is dropped the same way. Removed: `RecipeEntry`, the narrowed list and its bar, `FromBookBox`/`FromBookDialog`, `Origin`, `recipeDepth`/`useBackToRecipe`, `foodCostForRecipePath`.
- **P20 / drafts:** the card form keeps what is typed in memory only (never a stored draft), so there is no unsaved form to carry over from the old Food cost editor to the Ricettario's; the lab draft is the one stored thing and its key is shared.
- **Roles (specs):** manager and employee shown both → two buttons; employee shown Food cost but not the Ricettario, and the sales owner → read-only, no buttons (`FoodcostSection.viewOnly.spec.tsx`). The sales owner cannot edit cards anywhere for now (D9, B9-1); `ROLE_CARDS` is unchanged.
- **Production pre-check (29 Nov 2026, read-only):** no employee is shown Food cost, no sales or kitchen owner exists; 4 true orphans (their Delete is the only action) and 4 `recipe-<rid>` cards with no lines whose recipe exists (not orphans: they read, and open in the Ricettario's editor, which refuses Save until a recipe line is added).
- **After the code review (29 Nov 2026):** «No recipe» and Delete are said ONLY on the server's word about the recipes (not on an empty local copy, not after the recipes stream died: the card then reads plain, with no edit links and no Delete). A card with an open lab production (a draft on this tablet) shows the «Resume» banner on Food cost's read view, and the button opens the card in the Ricettario's sheet (`/recipes/<rid>/cost/<pid>`, `FROM_FOODCOST_CARD`), where lab mode lives; there is no door to start one and no «Cancel production» in Food cost. Deleting a card (an orphan in Food cost, or the Ricettario's editor) drops its lab draft. The editor's «Made of» section says «Add at least one recipe» as a lasting line (the Add button is described by it) on top of the red. Back from the Ricettario to a card whose recipe was deleted meanwhile gives the focus to the card's title. A carried place is forgotten when the person leaves the card before it draws. The recipe heading behind the Food cost sheet no longer takes the focus.

## Food cost target per category — as built (12 Dec 2026)

His decision, mockup approved: the target is set once per category and a card with no target of its own follows it. Mise 2 only; the current app is untouched.

- **Data:** `foodcost-targets/main` = `{ bakery, targets, updatedAt }`, `targets` a map KEY → percentage (more than 0, at most 100); the key is the Ricettario's word folded as `categoryKey` folds it, behind `c:`, plus the two fixed groups `cakes` and `none`. Read by whoever is shown the cards, written only by whoever runs the place (`firestore.rules`). A Ricettario rename moves the key (`renameCategoryTarget`).
- **One place decides:** `effectiveTarget(product, tables)` (`shared/foodcost-model.ts`): the card's own number, else its category's (`tables.targetOf`), else none; a semi-finished card never has one. The light, the summary, the suggested price, the prices sheet, the cake's cost line and the read view all ask it, so none can follow the category while another does not.
- **Settings:** a first card, «Food cost target (%)», one row per category in the list's order (`targetRows`), the number of sold cards under each name, the cakes row (`From the Cakes section · N cards`, always told apart from a Ricettario word of the same name) and «No category» (said «All products» where the venue has no word). The form waits for `settingsLoaded && targetsLoaded`, reads the stored numbers once and keeps the typed text per key. A box that is not empty and not in (0, 100] blocks before any question. Save writes only what changed (`saveLabourRate` / `saveTargets`), and of the targets only the changed KEYS, merged: two people saving, or a save that waited for the signal, never undo each other's numbers. A number typed under a word that is renamed or taken off meanwhile keeps its row.
- **The question:** when some sold cards carry a number of their own under a category SET in this save (`cardsWithOwnTarget`; never a category nobody touched, and not while the recipes or categories cannot be read), Save asks ONE three-button question (`OwnTargetQuestion`) instead of the plain one: «Yes, follow the category» → `saveTargets(edits, ids)`, «No, keep their own» → `saveTargets(edits)`, Cancel or Escape → nothing saved. ⚠️ The followers wait for the SERVER to take the targets: offline, the cards change when the signal is back, while the app is still open (the store hands them over after the write is acknowledged).
- **The card's and the cake's box:** `TargetField`: an empty box shows the category's number as its placeholder with the note «From the {name} category» (the two fixed groups: «From “{name}”»); a number typed says «For this product only» and, where the category has a number, offers «Back to {name} (N%)», which empties the box and keeps the focus on it. The note is the box's accessible description. It follows the category picked in the form BEFORE saving (the working copy is handed in). The cake's cost line reads `effectiveTarget`. The read view says «30.00% · from the {name} category» (two decimals, as every figure there).
- **The guide:** `FoodCostGuideDialog`, opened by a 44px «?» (`FoodCostGuideButton`) beside the target in the settings, the editor, the cake's cost card and the read view's row; focus returns to it. Its product names and example money are the venue's COUNTRY (`shared/foodcost-guide.ts`, `foodcostGuideFor`, UK fallback like `vatGuideFor`); the sentences follow the interface language. The values are the trade's orientation, and the guide says so.
- **Known limits:** the kitchen's partial owner may rename a Ricettario word but is kept out of Food cost, so its target stays under the old word (as its category document does): close it before giving anybody that role. An app older than this release, or a rollback, shows «no target» on the cards handed to their category: their own number is gone.
- **Wording changed:** `fc.settings.saveQ` and `fc.settings.saved` are now generic («Save the Food cost settings?», «Food cost settings saved.»); the rate's own refusal text is unchanged.

## Resale lines and pieces from 1 — as built (13 Dec 2026)

His case: a bought jar of cream (190 g, 3.35 € each) goes in the box of the pistachio panettone. Costed as a raw material, the card's food cost and suggested price were wrong. Mise 2 only; the current app and the rules are untouched.

- **Data:** a line of `products/{id}.packaging` WITH a `markup` (number, 1 to 20) is a RESALE line; without one it is ordinary packaging, as before. `firestore.rules` checks only that `packaging` is a list of at most 100, so there is no rules change and no `PRODUCT_MODEL` change. `normalizePackaging` keeps the key only for a finite number from 1 to 20 and leaves it OUT otherwise (never null), so documents without it normalise byte for byte as before. ⚠️ A phone still on the previous version drops the markup when it saves such a card (its normaliser does not know the key): the jar then reads as ordinary packaging until the card is saved again from a current phone.
- **Costs:** resale stays in `packagingPerUnit().cost` (per unit sold, no weight), so `unitCost`, the margin, `partial` and the food cost % remain true totals. `PackagingTotals.resaleCost` / `resaleNet` (Σ cost × markup) and `PackagingRow.resale` exist ONLY when the card has a resale line, so a card without one answers exactly as before (the parity specs compare it with `js/`). `resaleLineCost` costs a resale item priced each like packaging and one bought by weight through `ingredientLineCost`'s piece logic when the weight of one piece is known (ordinary packaging keeps «only what is bought by the piece»).
- **Suggested price, one place:** `suggestedGrossPrice` / `suggestedNetPrice` take optional `resaleCost`, `resaleNet`: net = (unitCost − resaleCost) / (target / 100) + resaleNet, gross = net × (1 + VAT), rounded UP to the cent. Absent or zero, the answer is today's to the digit. Every caller passes `resaleFigures(product, tables)`: `SuggestedPrice`, `cardFigures`, `pricesModel`, `productPreview`, `cake-model` (cakes never carry a markup, so theirs is unchanged). Worked example: 9.00 + a 3.35 jar at ×2.5, target 25%, VAT 10% → net 36 + 8.375 = 44.375 → 44.38, gross 48.82.
- **The light:** `measuredTarget(product, tables, unitCost, packaging?)` = the card's own/category target with no resale line; with one, the BLENDED target unitCost / unrounded suggested net × 100, rounded UP to two decimals (like the % it is compared with), so a card sold at exactly the suggested price is green. `costProduct().status` and `productPreview().targetPct` use it. `effectiveTarget` is unchanged and still what the target box, its read row and the suggested price's «based on» line show.
- **Preview:** `ProductPreview.hasResale` and `resaleUnitCost`; `packagingUnitCost` is the ordinary packaging only, so the two add up. An unpriced resale item makes the card partial and names the item (`unpricedParts`), under the existing «Give every packaging item a price per piece» line.
- **History:** `compositionKey` carries the markup (`:x2.5`) only when present; `frozenPricesFor` also freezes a resale item bought by weight.
- **Editor:** a «Resale» section right after «Packaging» (finished cards only), button «+ Add resale item», the chooser `PickDialog` mode `'resale'` (food and «Resale»-kind items; packaging and «Other» never), `LineRow` kind `'resale'` with a «Markup ×» box (placeholder 2.5 / 2,5, EMPTY on a new line). The working copy keeps resale lines in `working.packaging` with a `markup` text (`isResaleLine`); the markup is REQUIRED: Save stops, jumps to the box, marks it, says «Check “Markup ×”: it must be between 1 and 20» and keeps what was typed (`firstBadMarkup`). The read view draws a «Resale» section only when there are such lines («×2.5»); the preview's «Details» a «Resale» row only then. Every writer of a product keeps the key: `toProductDocument` writes `packaging` as it is, the lab (`planLabSave`) works on the stored card, cake cards never carry one.
- **Pieces from 1:** choosing «By the piece» in the editor sets an EMPTY «Pieces per batch» box to `1`. Only on that choice by the person: opening a card never fills it, a number already typed is never replaced, a pack is not touched.
- **Specs:** `shared/src/foodcost-resale.spec.ts`; `FoodcostSection.resale.spec.tsx`; additions to `productEditorModel.spec.ts`, `pricesModel.spec.ts`, `labSave.spec.ts`. The parity specs against `js/` strip the two new preview keys (`resaleUnitCost`, `hasResale`) and list the five new exports as post-switch names.
- **After the review (13 Dec 2026):** a new resale line starts at quantity 1 and Save refuses an empty or zero quantity exactly as it refuses a bad markup (jump, red box, linked message `fc.checkResaleQty`, text kept); ordinary packaging is not asked. The section shows the same «Quantity per piece / pack / kg» label as the packaging, and its «?» says the quantity is for each unit sold. While a resale line has an unreadable markup or quantity (`resaleUnfinished`) there is NO suggested price: `SuggestedPrice` (`held`) and the live summary's ideal price (`holdIdeal`) show «—», and no «Use this price» (the models read such a line as packaging and would answer by the old formula). Where the target is the blended one the words say so: `SuggestedPrice` «… for a 25% food cost + resale», the preview «target 38,70% with resale», its ideal-price line «… with resale». `toProduct` of a semi-finished card never writes a markup that is not 1 to 20 (the working copy keeps the typed text for the way back to finished). «Pieces per batch» auto-1 is remembered as automatic: when the way of selling no longer shows the box (weight, a pack not counted in pieces) and the person has not typed in it, it is emptied again; a typed number, or one the card held, is kept. The «Markup ×» box is as wide as the quantity box.
- **Known limits / left as they are:** `costPerKg(card, tables)` with packaging (its default, used by no Mise 2 screen) still counts a resale line as packaging; the cake cost card shows `effectiveTarget` (a cake has no resale). The `no-packaging-price` line says «packaging» also for an unpriced resale item.

## Overview — as built (13 Dec 2026)

His note of 10 Dec: «nella pagina food cost voglio una pagina di overview per controllare il food cost di tutti i prodotti e poter filtrare». The «Suggested prices» page (`/food-cost/prices`, `FoodcostPrices.tsx`, `pricesModel.ts`) IS that page: one page, not two, the route, the Back / focus / `handBack` behaviour, the groups, the search and the category chips as before. Mise 2 only; no rules, no data, no storage key.

- **Names:** the list's button and the page title read «Overview» / «Panoramica» (the keys `fc.prices.open` and `fc.prices.title` kept, their text changed).
- **A row** (`PriceRow` now carries `result = costProduct(...)` and `target = measuredTarget(...)`; no second sum): the name (the «incomplete» tag and its sentence as before); the food cost % with the traffic-light dot AND its target, «31,50% / 30%» (a whole target without decimals, a blended resale one with two; «—» when there is none); the selling price as typed (VAT included); the suggested price with its unit (still shown on a card that cannot be costed); the margin. Unknown is «—», never 0. A card that cannot be costed shows «—» and its first blocker (`BLOCKER_TEXT`, the list's own line) under the name. The light is never colour alone: the dot is hidden from a screen reader and the word (`statusWord`) is in the row's accessible name.
- **Layout:** one button per row (a real list, the whole row opens the product, 48px at least). From 700px each group is a card with a header row (Product · Food cost · Price · Suggested · Margin, hidden from a screen reader) over a five-column grid, numbers right-aligned and tabular; the cells keep their labels for a screen reader only. Under 700px the name and the food cost % share the first line and the three labelled figures wrap under them.
- **Status filter:** a second group of single-choice chips, «All · Over target · Close · On target · To complete» (IT «Tutti · Sopra l’obiettivo · Vicino · A posto · Da completare»), each with its count; pressing the one that is on turns it off. «To complete» = no food cost % or no target (no light). Counts follow the search and the category chips, never the status itself. Address: `light=red|amber|green|todo` (absent = all; an unknown value is ignored), written with replace + KEEP_FOCUS.
- **Order:** inside each group, worst first = food cost % ÷ its OWN target, highest first; then the cards costed with no target by % high to low; then the ones that cannot be costed A to Z. A two-button toggle «Sort: Worst first / Name» (`sort=name`, default absent) puts a group A to Z. The toggle is two `aria-pressed` buttons in the chips' look, not the Ricettario's `SegmentedChoice` (a feature never imports another's folder).
- **Specs:** `pricesModel.spec.ts` (lights, counts, order, target text, address round trip incl. old addresses, a resale card measured against its blended target), `FoodcostSection.prices.spec.tsx` (row figures and accessible names, the not-costed row, status chips and their counts, combining, sort, Back keeping the filters and the focus, one Italian render).
- **After the review (13 Dec 2026):** the header and the rows share one set of tracks in `rem` (em differed with the font size); a costed row that is partly priced says «incomplete» even with no suggested price (its sentence: «Part of this product is not priced yet.»); a card with a resale item carries a neutral «with resale» / «con rivendita» tag, because its % is measured against the blended target; at 340px and less the food cost takes its own line under the name; under 700px each group of chips is ONE line that scrolls sideways inside itself (padding for the focus ring, chips never shrink, a chip that is on when the page opens is scrolled into view), from 700px they wrap.
- **Not covered by specs:** the real grid on a tablet and the wrap at 296 and 360px (jsdom has no layout; the CSS text and the scroll arithmetic are pinned, not the pixels); axe.

## Expenses — as built (13 Dec 2026) — NEW in Mise 2, not a port

The old app has no costs register: nothing here is ported, there is no `js/` file to pair and no parity spec.

- **What it is:** a page of Food cost, `/food-cost/expenses?month=YYYY-MM`, that shows what an Italian venue spent each month, by category, from the invoices the import files. Two collections under the venue, both in `.claude/skills/firestore-rules/data-model.md`: `expenses/{id}` (one document per invoice: `bakery, date, supplierKey, supplierName, net, guess`, nothing else) and `expense-settings/main` (`categories` per supplier, `bakery`, `updatedAt`). Retention: the nightly job deletes an invoice dated more than 24 months ago (`functions/retention-model.js`, the `expenses` kind, ON from the first night).
- **Who:** read and delete are Food cost's «manage» (owner, manager, sales owner). The kitchen's owner and an employee read nothing; the import writes with `managesPrices`, so the kitchen's owner fills the register without seeing it. The button and the address are drawn only for `canManage`, not the kitchen's owner, in an IT venue (`useMayOpenExpenses.ts`); anybody else on the address is sent back to the list. The rules are the real gate.
- **Filling it** (`suppliers/invoiceImport/expensesWrite.ts`): written after the invoice log, in batches of 20, never before the person confirms (except when every invoice of the file was read before). A failure, a refusal, being offline or a timeout never changes the import's own result: one line says «Expenses not updated: load the same file again»; loading the same file again completes it (the id is a hash of the venue, the supplier, the type, the date and the number, so a second load changes nothing). The net is the sum of `ImponibileImporto` (the lines when absent), a credit note is stored negative, TD16 and the like are skipped and counted as unread, and so is a simplified invoice. A file where one seller names two buyers or more is somebody's SALES: nothing of it enters (`looksLikeSales`), every invoice is counted as unread. While an old zip fills the register `markBusy()` is held and Back waits. Working the entries out never throws into the import (`expensesFailed`).
- **The first guess** (`shared/src/expenses-build.ts` `guessCategory`; that file carries the reader's word lists and is loaded only by the import, `expenses-model.ts` is what the page and the first screen load): the invoice's category is the one with the most money among its lines (energy and water, maintenance and services by their words, the rest by the import's own classifier). It is only a guess; the venue's choice per supplier is applied when READING (`categoryOf`), so one write moves past and future invoices alike.
- **Reading** (`expensesSource.ts`, `useExpenses.ts`): the newest invoice (one read) picks the first month, then the month shown and the one before it are read and kept in memory; the arrows reach the current month and the 23 before it. ⚠️ An EMPTY answer from the cache is a rejection, shown as «Expenses could not be read. Check the connection.», never as «No invoices», and no total is drawn while a month is on its way. A month that fails says so under its arrows, which stay, and is asked again when shown again; a month BEFORE that fails only leaves the difference out.
- **Drawing** (`ExpensesPage.tsx`): only the categories that have invoices, the largest first; the bar is `max(0, amount) / largest`. From 1000px two columns (categories left, the chosen category's invoices right, the largest chosen at first); below that the invoices open under the tapped category. No difference line for the unfinished current month, nor when the month before holds nothing.
- **Category by hand** (`CategoryDialog.tsx`): tap an invoice, choose one of seven radio rows, Save. It is for the WHOLE venue: one merge write of one leaf (`categories.<supplierKey>`), shown at once and put back with «Category not saved. Try again.» when refused: what comes back is what the database holds, and only when no later choice for the same supplier is on its way. Saving a category that was only guessed writes it (it settles the supplier's other invoices too). The focus returns to the invoice, or to the page's title when the row has moved. The dialog holds `markBusy()` while open.
- **Specs:** `shared/src/expenses-model.spec.ts`, `ExpensesPage.spec.tsx` (the way in, roles, totals, a negative category, month limits, offline, Back and focus, the category dialog), `expensesSource.spec.ts`, `InvoiceImport.expenses.spec.tsx`, `tests/rules/firestore-rules-check.mjs` (`expensesRegister`), `tests/rules/retention-check.mjs`.
- **Not covered:** the real tablet and the wrap at 296 and 360px (jsdom has no layout), axe, the emulator with real zips, and the phone.
