// card-categories.ts — the category a Food cost card is in (Mise 2 only; moved here from app/src/foodcost/categoriesModel.ts on
// 28 Dec 2026, when Bookings began to need it too: one feature never imports another's folder). PURE.

import { recipeIdOfProduct } from './from-recipes';
import type { Product } from './foodcost-model';
import { categoryKey, categoryOf, sortedCategories } from './recipe-shelf';

// A document as a source hands it over: its id beside its fields.
type StoredDoc = { readonly id: string } & Readonly<Record<string, unknown>>;

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly rank: number;
}

// The categories as the source hands them over: a document without a usable name is dropped, a rank that is not a number
// counts as 0. In the order of the list: rank, then name, then id (so two made in the same millisecond keep a stable order).
export function readCategories(list: unknown): Category[] {
  if (!Array.isArray(list)) return [];
  const out: Category[] = [];
  for (const item of list as StoredDoc[]) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (name === '') continue;
    const rank = typeof item.rank === 'number' && Number.isFinite(item.rank) ? item.rank : 0;
    out.push({ id: item.id, name, rank });
  }
  return out.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// ── The Ricettario's words (28 Nov 2026) ──
// Categories are made ONLY in the Ricettario (`config/labels.recipeCategories`, a list of words) and Food cost follows them:
//   • a card born from a recipe (`recipe-<id>`) is in ITS RECIPE's category, so moving the recipe moves the card and no card is
//     written; a recipe with no category, or a word that is not on the list, puts the card in «No category»;
//   • any other card holds the id of a `foodcost-categories` document, and that document's NAME, matched to a word (capitals and
//     accents not counting), is its category; a name that is no word reads as «No category».
// ⚠️ When the words cannot be read (`words` null: the catalogue is off for this role, or they have not arrived) Food cost falls back to
// the names of its own category documents, in their own order, for every card: nothing breaks.

// ⚠️ THE RICETTARIO'S OWN FOLD, NOT A LOOSER ONE: capitals and repeated spaces do not count, ACCENTS DO (`categoryKey`). A looser fold in Food cost
// would match a document to a word the Ricettario treats as another one («Più» and «Piu» are two words there), and making
// `categoryKey` ignore accents would merge such words on the venues that hold both.
const fold = categoryKey;

export interface CardCategories {
  // The group names in the order they are drawn: the Ricettario's words alphabetically, or (fallback) the documents' names.
  readonly words: readonly string[];
  // Whether the words are the Ricettario's (false: the fallback).
  readonly fromRecipeBook: boolean;
  // The word a card is grouped under, spelled as `words` spells it, or '' for none.
  wordOf(product: Pick<Product, 'id' | 'categoryId'>): string;
  // Whether a card's category is its recipe's (read-only in the card's editor).
  followsRecipe(product: Pick<Product, 'id'>): boolean;
  // The `foodcost-categories` document that carries a word, or null when there is none yet.
  docOf(word: string): Category | null;
}

export function cardCategories(input: {
  readonly words: readonly string[] | null;
  readonly categories: readonly Category[];
  readonly recipes: Readonly<Record<string, StoredDoc>>;
  readonly locale?: string;
}): CardCategories {
  const { categories, recipes } = input;
  const book = input.words !== null;
  const words = input.words !== null ? sortedCategories(input.words, input.locale) : categories.map(category => category.name);
  const wordOfName = (name: string): string => words.find(word => fold(word) === fold(name)) ?? '';
  const followsRecipe = (product: Pick<Product, 'id'>): boolean => book && recipeIdOfProduct(product.id) !== '';
  return {
    words,
    fromRecipeBook: book,
    followsRecipe,
    wordOf(product) {
      if (followsRecipe(product)) {
        const recipe = recipes[recipeIdOfProduct(product.id)];
        return recipe ? categoryOf(recipe, words) : '';
      }
      const doc = product.categoryId === null ? undefined : categories.find(category => category.id === product.categoryId);
      return doc ? wordOfName(doc.name) : '';
    },
    docOf: word => categories.find(category => fold(category.name) === fold(word)) ?? null,
  };
}
