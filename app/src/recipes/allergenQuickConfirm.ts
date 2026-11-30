import { readPackIngredients } from '@mise/shared/allergen-match';
import { checkedAt, normalizeMayContain } from '@mise/shared/allergen-model';
import { isFood } from '@mise/shared/ingredient-kind';
import type { AllergenCode } from '@mise/shared/allergen-model';
import { linkOf } from '@mise/shared/catalogue-model';
import type { CatalogueRecipe } from '@mise/shared/catalogue-model';
import { verifyKindsIn } from '@mise/shared/label-text-check';
import type { VerifyKind } from '@mise/shared/label-text-check';
import { sheetStatusOf } from '@mise/shared/sheet-status';
import type { AllergenTables } from './allergenTables';

// The recipe's allergen card: the one-tap «No allergens» on an ingredient nobody has declared (step 1a of the label work,
// 29 Nov 2026). The pure half — what is offered for an ingredient, what the tap writes, what «Undo» writes back.
//
// ⚠️ IT IS THE PERSON'S OWN CONFIRMATION, NEVER THE APP'S. The tap is the only new place that writes `allergensCheckedAt`; the
// pack text never writes it by itself. So the offer is made only where reading the text finds NOTHING to declare: one allergen, one
// trace or one doubtful word and the ingredient has to be done on its own card, where the boxes are.

export type QuickOffer =
  // «No allergens» is offered (with a warning chip for each DA VERIFICARE word the text has).
  | { readonly kind: 'offer'; readonly warnings: readonly VerifyKind[] }
  // The text names something: only «Open», and a line saying what. `codes` are allergens and traces and the codes a doubtful word
  // could mean; `words` are the doubtful words that could not be tied to any allergen.
  | { readonly kind: 'names'; readonly codes: readonly AllergenCode[]; readonly words: readonly string[] }
  // Only «Open»: no pack text, the sheet is awaited, or the item is not food (packaging never carries allergen keys).
  | { readonly kind: 'open-only' };

const packText = (item: unknown): string => {
  const raw = item && typeof item === 'object' ? (item as { packIngredients?: unknown }).packIngredients : undefined;
  return typeof raw === 'string' ? raw.trim() : '';
};

// What to offer for one undeclared ingredient. The caller has already checked that the person may open Suppliers (without that the
// row stays as it was, with no buttons).
export function quickOffer(ingredient: unknown): QuickOffer {
  const text = packText(ingredient);
  if (!isFood(ingredient) || text === '' || sheetStatusOf(ingredient) === 'waiting') return { kind: 'open-only' };
  // ⚠️ BOXES ALREADY TICKED ON THE CARD COUNT AS NAMED (review, 30 Nov 2026). The card saves ticks without the stamp — «ticked, not yet
  // checked» is a normal saved state — and the tap writes empty lists: offering it there would erase a declared allergen with one tap.
  // Any non-empty entry counts, even a code this app no longer knows (an old «gluten»): the lists are not ours to empty.
  const stored = ingredient as { allergens?: unknown; mayContain?: unknown };
  const tickedRaw = [
    ...(Array.isArray(stored.allergens) ? stored.allergens as unknown[] : []),
    ...(Array.isArray(stored.mayContain) ? stored.mayContain as unknown[] : []),
  ].filter(value => String(value ?? '').trim() !== '');
  const ticked = normalizeMayContain(tickedRaw);
  const read = readPackIngredients(text);
  const codes = normalizeMayContain([
    ...ticked, ...read.allergens, ...read.mayContain, ...read.questions.flatMap(question => question.could),
  ]);
  const words = read.questions.filter(question => question.could.length === 0).map(question => text.slice(question.from, question.to));
  if (tickedRaw.length > 0 || read.allergens.length > 0 || read.mayContain.length > 0 || read.questions.length > 0) {
    return { kind: 'names', codes, words };
  }
  return { kind: 'offer', warnings: verifyKindsIn(text) };
}

const nameOf = (item: unknown): string => {
  const raw = item && typeof item === 'object' ? (item as { name?: unknown }).name : undefined;
  return typeof raw === 'string' ? raw : '';
};

// ⚠️ EXACTLY THESE KEYS, and the venue's own `bakery` the source adds to every write: no price, no nutrition, no pack text. The save is
// a merge, so everything else on the ingredient stays as it is.
export function confirmPayload(item: unknown, now: string): { name: string; allergens: []; mayContain: []; allergensCheckedAt: string } {
  return { name: nameOf(item), allergens: [], mayContain: [], allergensCheckedAt: now };
}

// What was there before the tap, written back by «Undo»: the lists as stored, and `''` when there was no stamp.
export function undoPayload(item: unknown): { name: string; allergens: unknown[]; mayContain: unknown[]; allergensCheckedAt: string } {
  const stored = item && typeof item === 'object' ? (item as { allergens?: unknown; mayContain?: unknown }) : {};
  return {
    name: nameOf(item),
    allergens: Array.isArray(stored.allergens) ? [...stored.allergens as unknown[]] : [],
    mayContain: Array.isArray(stored.mayContain) ? [...stored.mayContain as unknown[]] : [],
    allergensCheckedAt: checkedAt(item),
  };
}

// Does the recipe hold an ingredient marked «to verify» (its own rows, and the rows of the recipes it contains)? One quiet line on the card.
export function hasVerifyIngredient(recipe: CatalogueRecipe, tables: AllergenTables): boolean {
  const seen = new Set<string>();
  const walk = (current: CatalogueRecipe): boolean => {
    if (seen.has(current.id)) return false;
    seen.add(current.id);
    for (const row of current.ingredients) {
      const link = linkOf(row);
      if (link === null) continue;
      if (link.kind === 'recipe') {
        const sub = tables.recipes.get(link.refId);
        if (sub !== undefined && walk(sub)) return true;
      } else if (sheetStatusOf(tables.ingredients[link.refId]) === 'verify') {
        return true;
      }
    }
    return false;
  };
  return walk(recipe);
}
