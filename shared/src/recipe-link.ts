// recipe-link.ts — the way from a recipe to its Food cost product, and back: the judgement both sides must make
// identically, and (new in Mise 2) the addresses.
//
// TypeScript PARTIAL port of js/recipe-link.js for Mise 2. Behaviour is identical, input for input, for the three
// functions ported; recipe-link.spec.ts runs every test against BOTH files. It is NOT paired in parity.spec.ts,
// because the original also holds the page addresses of the current app.
//
// PORTED: `mayOpenFoodCost`, `mayOpenOrders`, `recipeIdFromHash` (with its private `cleanId`).
//
// LEFT OUT: `recipeHash`, `foodCostHref`, `recipeHref`, `recipeSpotFromHash`, `ordersHref`, `ordersIngredientHref`,
// `catalogueOriginFromHash` and `orderIngredientFromHash` — they build and read the page addresses of the current app
// (`foodcost.html#recipe=…`, `orders.html#from=recipe:<id>&order=<id>`, 7 Nov 2026, PR #481); Mise 2 has routes instead. The
// ingredient a recipe row orders travels in the address's QUERY (`ordersForIngredientPath`, below), read back with
// `recipeIdParam`, which is as strict as the original's hash reader: an id with a slash, an empty one or one over 200
// characters is no id at all.
//
// NEW IN MISE 2, NO ORIGINAL: `ordersForIngredientPath`, `recipeAddress`, `recipeIdParam` and
// `ingredientCardAddress` (23 Nov 2026: a gap of the allergen card opens that ingredient in Suppliers; recipes/ may not import suppliers/) and
// `FROM_RECIPE_LINK`, `FROM_FOODCOST_CARD`, `cameFromFoodcostCard` and `recipeCostEditAddress` (step B2, 29 Nov 2026).
// Mise 2 is one page with real routes, so a recipe's Food cost is `/food-cost?recipe=<id>` (a query, not the
// fragment the current app needs for its service worker's sake: Mise 2's router owns the address) and the way
// back is `/recipes/<id>`.
//
// Federico, 13 Sep 2026: «aggiungi un tasto nella scheda ricetta che mi porta direttamente alla sua scheda food
// cost corrispondente».

import { isSectionAllowed } from './sections';
import { cardVisibleTo } from './home-cards';

// shared/ is compiled without the DOM types; URLSearchParams exists in every browser and in Node.
declare const URLSearchParams: new (init: string) => { get(name: string): string | null };

// A Firestore document id: not empty, no slash, not absurdly long. Anything else in the address is ignored
// rather than trusted — it only ever selects among ids already held.
function cleanId(value: unknown): string | null {
  const id = String(value ?? '').trim();
  return id && id.length <= 200 && !id.includes('/') ? id : null;
}

// The recipe id an address names, or null.
export function recipeIdFromHash(hash: unknown): string | null {
  const raw = String(hash ?? '').replace(/^#/, '');
  if (!raw) return null;
  let params: { get(name: string): string | null };
  try { params = new URLSearchParams(raw); } catch { return null; }
  return cleanId(params.get('recipe'));
}

// May this person open Orders in this venue? The same question js/auth-gate.js asks for orders.html: its section
// AND its card.
export function mayOpenOrders(locationDoc: unknown, canManage: unknown, role?: unknown): boolean {
  if (!locationDoc || typeof locationDoc !== 'object') return false;
  return isSectionAllowed(locationDoc, 'orders')
    && cardVisibleTo(locationDoc, canManage === true, 'orders', role);
}

// May this person open Food cost in this venue?
//
// ⚠️ THE SAME QUESTION js/auth-gate.js ASKS BEFORE IT LETS ANYBODY STAY ON foodcost.html — a page that names its
// card is judged by its section AND its card. A button that answered differently would be a door that bounces its
// user straight back Home.
//
// ⚠️ NO VENUE, NO. Before the session has opened a venue there is nothing to judge by, and allowedSections() alone
// would answer «allowed» for a document that is not there.
export function mayOpenFoodCost(locationDoc: unknown, canManage: unknown, role?: unknown): boolean {
  if (!locationDoc || typeof locationDoc !== 'object') return false;
  return isSectionAllowed(locationDoc, 'foodcost')
    && cardVisibleTo(locationDoc, canManage === true, 'foodcost', role);
}

// ── New in Mise 2, no original ────────────────────────────────────────────────

// The route state the recipe screen hands Food cost, so Food cost knows the recipe is the history entry behind it
// and Back can step to it instead of pushing a second copy.
export const FROM_RECIPE_LINK = Object.freeze({ fromRecipeLink: true });

// The state a Food cost CARD hands the Ricettario when it opens that card's recipe («Open the recipe») or its editor («Edit in Recipes»)
// (step B2, 29 Nov 2026): the card is the history entry behind, so Back — and Save, from the editor — is the browser's Back, which returns to
// THAT card. Read by `cameFromFoodcostCard`; the Ricettario and Food cost never import one another, so the word is spelled here once.
export const FROM_FOODCOST_CARD = Object.freeze({ fromFoodcostCard: true });

export function cameFromFoodcostCard(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'fromFoodcostCard' in state;
}

// The editor of Food cost card `cardId` inside the Food cost sheet of recipe `recipeId`, or null for an id that cannot be one. Food cost may not
// import recipes/, so the address is spelled here; app/src/recipes/recipesPath.spec.ts pins it against `costEditPath`, the section's own.
export function recipeCostEditAddress(recipeId: unknown, cardId: unknown): string | null {
  const recipe = cleanId(recipeId);
  const card = cleanId(cardId);
  // `new` and `history` are reserved under /cost (recipesPath.ts), never a card's id.
  return recipe && card && card !== 'new' && card !== 'history' ? `/recipes/${encodeURIComponent(recipe)}/cost/${encodeURIComponent(card)}/edit` : null;
}

// The PREVIEW of Food cost card `cardId` inside the Food cost sheet of recipe `recipeId` (where the card's lab draft is resumed), or null for an id
// that cannot be one. Spelled here for the same reason as the editor's; recipesPath.spec.ts pins it against `costCardPath`.
export function recipeCostCardAddress(recipeId: unknown, cardId: unknown): string | null {
  const edit = recipeCostEditAddress(recipeId, cardId);
  return edit === null ? null : edit.slice(0, -'/edit'.length);
}

// A recipe row's «Order» (Federico, 7 Nov 2026): that ingredient's supplier screen in Orders, with the recipe to go back to and the
// ingredient whose quantity box takes the focus. Null when any of the three ids cannot be one, never half of the longer address.
// ⚠️ THE SUPPLIER IS THE ONE THE RECIPE'S OWN COPY OF THE INGREDIENT NAMES; Orders re-checks that the ingredient is on that
// screen and says so when it is not. app/src/orders/OrdersSection.fromRecipe.spec.tsx («the address») pins this against `supplierPath`.
export function ordersForIngredientPath(supplierId: unknown, recipeId: unknown, ingredientId: unknown): string | null {
  const supplier = cleanId(supplierId);
  const recipe = cleanId(recipeId);
  const ingredient = cleanId(ingredientId);
  if (!supplier || !recipe || !ingredient) return null;
  return `/orders/supplier/${encodeURIComponent(supplier)}?recipe=${encodeURIComponent(recipe)}&ingredient=${encodeURIComponent(ingredient)}`;
}

// An ingredient's card in «Ingredients & suppliers», or null for an id that cannot be one (23 Nov 2026: a gap of a recipe's allergen
// card opens it). Recipes may not import suppliers/ (RecipesSection.createIngredient.spec.tsx guards it), so the address is spelled
// here, and app/src/suppliers/suppliersPath.spec.ts pins it against `ingredientPath`, the section's own.
export function ingredientCardAddress(ingredientId: unknown): string | null {
  const id = cleanId(ingredientId);
  return id && id !== 'new' ? `/suppliers/ingredient/${encodeURIComponent(id)}` : null;
}

// The recipe's own address, or null for an id that cannot be one.
export function recipeAddress(recipeId: unknown): string | null {
  const id = cleanId(recipeId);
  return id ? `/recipes/${encodeURIComponent(id)}` : null;
}

// The recipe id carried by one query (or fragment) parameter of an address's search string, or null. A leading `?`
// or `#` is allowed.
export function recipeIdParam(search: unknown, key: string): string | null {
  const raw = String(search ?? '').replace(/^[?#]/, '');
  if (!raw) return null;
  let params: { get(name: string): string | null };
  try { params = new URLSearchParams(raw); } catch { return null; }
  return cleanId(params.get(key));
}
