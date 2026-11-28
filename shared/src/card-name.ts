// card-name.ts — the name a Food cost card is SHOWN under.
//
// NEW IN MISE 2, NO ORIGINAL (step A of the Food cost editor in the Ricettario, 28 Nov 2026): not paired with a `js/` file.
//
// A card made from a recipe lives at `products/recipe-<recipeId>` (from-recipes.ts). Its name FOLLOWS the recipe: the Ricettario is where
// the name is edited, so the card shows the recipe's name whenever the recipe is held with one, and its own stored name otherwise (a
// recipe not read yet, a recipe deleted since). The name is DERIVED for the screen — nothing is written to the database; a Save of the
// card writes the name it shows.
import { recipeIdOfProduct } from './from-recipes';

// The rules cap a product's name at 200 characters.
const MAX_NAME = 200;

type Named = { readonly id?: unknown; readonly name?: unknown };
type RecipeBook = Readonly<Record<string, object | null | undefined>> | null | undefined;

// The name of the recipe a `recipe-<rid>` card follows, or null for any other card or a recipe without a usable name.
export function followedName(product: Named | null | undefined, recipes: RecipeBook): string | null {
  if (!product || !recipes) return null;
  const recipeId = recipeIdOfProduct(product.id);
  if (recipeId === '') return null;
  const name = (recipes[recipeId] as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed === '' ? null : trimmed.slice(0, MAX_NAME);
}

// The name a card is shown under: its recipe's when it follows one, else its own.
export function cardName(product: Named | null | undefined, recipes: RecipeBook): string {
  const followed = followedName(product, recipes);
  if (followed !== null) return followed;
  return typeof product?.name === 'string' ? product.name : '';
}

// Whether a card's name is the recipe's (shown read-only: it is changed in the recipe).
export function followsRecipeName(product: Named | null | undefined, recipes: RecipeBook): boolean {
  return followedName(product, recipes) !== null;
}

// The products with each recipe card under its recipe's name. The SAME array comes back when no name changes, and an object whose name
// does not change is the same object (a card is never copied for nothing); `memo` keeps the copies made for the ones that do, so a later
// call with the same source and the same name hands back the same copy.
export function withRecipeNames<T extends Named>(
  products: readonly T[],
  recipes: RecipeBook,
  memo?: WeakMap<object, { name: string; out: object }>,
): readonly T[] {
  let out: T[] | null = null;
  products.forEach((product, index) => {
    const followed = followedName(product, recipes);
    if (followed === null || followed === product.name) return;
    const kept = memo?.get(product);
    const copy = kept !== undefined && kept.name === followed ? (kept.out as T) : { ...product, name: followed };
    memo?.set(product, { name: followed, out: copy });
    out ??= products.slice();
    out[index] = copy;
  });
  return out ?? products;
}
