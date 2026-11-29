import { screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';
import type { StoredDoc } from '../foodcost/foodcostSource';
import { FLOUR, FLOUR_PRICES, sourceWith } from './renderFoodcost';
import type { FakeFoodcostSource } from './fakeFoodcostSource';

// The pieces the editor's specs are built from, on top of renderFoodcost's flour (£2.00 a kilo).

// A recipe of one kilo of flour: £2.00 a kilo.
const FLOUR_ROW = { kind: 'ingredient', refId: 'flour', unit: 'g', grams: 1000, label: 'Flour' };

export function recipe(id: string, fields: Record<string, unknown> = {}): StoredDoc {
  return { id, name: id, ingredients: [FLOUR_ROW], lossPct: 0, ...fields };
}

// A recipe whose only row points at something that does not exist: it cannot be priced.
export function unpricedRecipe(id: string): StoredDoc {
  return { id, name: id, ingredients: [{ kind: 'ingredient', refId: 'ghost', unit: 'g', grams: 500, label: 'Ghost' }], lossPct: 0 };
}

// A recipe with a priced row and an unpriced one: priced, but only in part.
export function halfPricedRecipe(id: string): StoredDoc {
  return {
    id,
    name: id,
    ingredients: [FLOUR_ROW, { kind: 'ingredient', refId: 'salt', unit: 'g', grams: 20, label: 'Salt' }],
    lossPct: 0,
  };
}

// An ingredient nobody has priced.
export const SALT = { id: 'salt', name: 'Salt', active: true, unit: 'kg', weight: '1 kg' } as const;

// Packaging bought by the piece (£0.25 each), packaging priced by weight, and one nobody priced.
export const BOX = { id: 'box', name: 'Box', kind: 'packaging', active: true } as const;
export const RIBBON = { id: 'ribbon', name: 'Ribbon', kind: 'packaging', active: true } as const;
export const TISSUE = { id: 'tissue', name: 'Tissue', kind: 'packaging', active: true } as const;
export const INACTIVE = { id: 'old', name: 'Old tin', kind: 'packaging', active: false } as const;

export const PACKAGING_PRICES = {
  box: { priceUnit: 'pcs', pricePerUnit: 0.25 },
  ribbon: { priceUnit: 'kg', pricePerUnit: 4 },
} as const;

// A source with the flour and the salt, the three packaging items, and the given products and recipes.
export function editorSource(
  products: StoredDoc[],
  extra: Parameters<typeof sourceWith>[1] = {},
): FakeFoodcostSource {
  return sourceWith(products, {
    ingredients: [FLOUR, SALT, BOX, RIBBON, TISSUE, INACTIVE],
    prices: { ...FLOUR_PRICES, ...PACKAGING_PRICES },
    ...extra,
  });
}

// ⚠️ STEP B2 (D8): Save refuses a card with no recipe line, and Food cost shows a card with no recipe left read-only. A spec that saves, or edits, a
// card made of ingredients alone gives it this recipe on a line: the recipe is priced like a kilo of flour and the line weighs nothing, so
// no figure moves.
export const ANCHOR_LINE = { recipeId: 'anchor', qtyKg: 0 } as const;
export const ANCHORED = {
  components: [{ kind: 'ingredient', ingredientId: 'flour', qty: 1000, unit: 'g' }, ANCHOR_LINE],
} as const;

// A source with the flour, the salt and the packaging, the anchor recipe, and the given products and recipes.
export function anchoredSource(products: StoredDoc[], extra: Parameters<typeof sourceWith>[1] = {}): FakeFoodcostSource {
  return editorSource(products, { ...extra, recipes: [...(extra.recipes ?? []), recipe('anchor', { name: 'Anchor' })] });
}

// A product opens to READ when something is costed (the pencil in the bar turns it into the form) and straight into the form when
// nothing is: wait for whichever came, and get to the form. A new product is already there.
const PENCIL = /^(Edit product|Modifica il prodotto)$/;
const NAME_BOX = /^(Name|Nome)$/;
// A card made from a recipe has no name box: its name is the recipe's, said in plain text (step A, 28 Nov 2026).
const NAME_FIXED = /^(The name is the recipe’s name|Il nome è quello della ricetta)$/;

// Puts the anchor recipe on a line of the form (the card then passes the «at least one recipe» check).
export async function addAnchor(user: UserEvent): Promise<void> {
  const made = screen.getByRole('region', { name: /^(Made of|Composto da)$/ });
  await user.click(within(made).getByRole('button', { name: /^(\+ Add recipe, ingredient or semi-finished|\+ Aggiungi ricetta, ingrediente o semilavorato)$/ }));
  const dialog = await screen.findByRole('dialog', undefined, { timeout: 10_000 });
  await user.click(await within(dialog).findByRole('button', { name: /^Anchor/ }, { timeout: 10_000 }));
}

export async function intoForm(user: UserEvent): Promise<void> {
  await waitFor(() => {
    expect(screen.queryByRole('combobox', { name: NAME_BOX }) ?? screen.queryByText(NAME_FIXED) ?? screen.queryByRole('button', { name: PENCIL })).not.toBeNull();
  }, { timeout: 10_000 });
  const pencil = screen.queryByRole('button', { name: PENCIL });
  if (pencil) await user.click(pencil);
  await waitFor(() => {
    expect(screen.queryByRole('combobox', { name: NAME_BOX }) ?? screen.queryByText(NAME_FIXED)).not.toBeNull();
  }, { timeout: 10_000 });
}
