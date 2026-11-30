import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { INGREDIENT_DRAINED_FIELDS } from '@mise/shared/price-model';
import { fakeRecipesSource } from '../testing/fakeRecipesSource';
import { fakeSuppliersSource } from '../testing/fakeSuppliersSource';
import { renderApp } from '../testing/renderApp';
import { LOAD } from '../testing/renderRecipes';
import type { StoredDoc } from './recipesSource';

// Step 1a: the allergen card's undeclared ingredients carry «No allergens» (one tap, the person's own confirmation) and «Open».
// ⚠️ The tap writes exactly four keys and Undo writes back what was there; the pack text alone never declares anything.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const row = (label: string, refId: string) => ({ label, grams: 100, unit: 'g', refId });
const ing = (id: string, name: string, extra: Record<string, unknown> = {}): StoredDoc => ({ id, name, ...extra });

const INGREDIENTS: StoredDoc[] = [
  ing('sugar', 'Sugar', { packIngredients: 'zucchero', supplierId: 's1', weight: '1 kg' }),
  ing('biscuit', 'Biscuit', { packIngredients: 'farina di frumento, latte' }),
  ing('wine', 'Wine', { packIngredients: 'vino bianco' }),
  ing('choc', 'Chocolate', { packIngredients: 'cioccolato fondente' }),
  ing('marg', 'Margarine', { packIngredients: 'margarina vegetale' }),
  ing('wait', 'Waiting', { packIngredients: 'zucchero', sheetStatus: 'waiting' }),
  ing('bare', 'Bare'),
  ing('trace', 'Trace', { packIngredients: 'zucchero. Può contenere tracce di nocciole' }),
  ing('old', 'Old', { packIngredients: 'sale', allergens: ['milk'], allergensCheckedAt: '' }),
];
const SUPPLIERS: StoredDoc[] = [{ id: 's1', name: 'Mill Co', active: true }];
const RECIPE: StoredDoc = { id: 'r', name: 'R', ingredients: INGREDIENTS.map(i => row(i.name as string, i.id)) };
const single = (doc: StoredDoc): StoredDoc[] => [{ id: 'r', name: 'R', ingredients: [row(doc.name as string, doc.id)] }];

async function open(options: Parameters<typeof renderApp>[1] = {}, ingredients: StoredDoc[] = INGREDIENTS, recipes: StoredDoc[] = [RECIPE]) {
  const recipeSource = fakeRecipesSource({ recipes, ingredients, suppliers: SUPPLIERS });
  const supplierSource = fakeSuppliersSource({ ingredients, suppliers: SUPPLIERS });
  const view = renderApp('/recipes/r', { ...options, data: { recipes: () => recipeSource, suppliers: () => supplierSource, ...options.data } });
  await screen.findByRole('table', undefined, LOAD);
  await view.user.click(within(screen.getByRole('main')).getByRole('button', { name: /^(Allergens|Allergeni)/ }));
  return { ...view, recipeSource, supplierSource };
}

const list = () => within(screen.getByRole('list', { name: /^(Ingredients? with no allergen information|Ingredient.* senza allergeni)/ }));
const item = (name: string) => within(list().getAllByRole('listitem').find(li => within(li).queryByRole('button', { name: `Open ${name}` }) !== null)!);

describe('what is offered', () => {
  it('«No allergens» only where the pack text is present, reads clean, and the sheet is not awaited', async () => {
    await open();
    for (const name of ['Sugar', 'Wine', 'Chocolate', 'Margarine']) expect(item(name).getByRole('button', { name: `No allergens: ${name}` })).toBeVisible();
    // «Old» has Milk ticked on its card, not yet checked: the tap would erase it, so only Open.
    for (const name of ['Biscuit', 'Waiting', 'Bare', 'Trace', 'Old']) {
      expect(item(name).queryByRole('button', { name: /^No allergens/ })).not.toBeInTheDocument();
      expect(item(name).getByRole('button', { name: `Open ${name}` })).toBeVisible();
    }
  });

  it('a text that names an allergen or a trace says what it names, and offers only Open', async () => {
    await open();
    expect(item('Biscuit').getByText('The text names: Wheat, Milk')).toBeVisible();
    expect(item('Trace').getByText(/^The text names: .*Hazelnut/)).toBeVisible();
  });

  it('shows the pack text, the supplier and the pack weight, and the sheet chip', async () => {
    await open();
    expect(item('Sugar').getByText('zucchero')).toBeVisible();
    expect(item('Sugar').getByText('Mill Co · 1 kg')).toBeVisible();
    expect(item('Waiting').getByText('Waiting for spec sheet')).toBeVisible();
  });

  it('warns on sulphites, chocolate and margarine but still offers the button', async () => {
    await open();
    expect(item('Wine').getByText('Possible sulphites')).toBeVisible();
    expect(item('Chocolate').getByText('Chocolate: check traces')).toBeVisible();
    expect(item('Margarine').getByText('Margarine: check for milk')).toBeVisible();
    expect(item('Sugar').queryByText(/Possible|check/)).not.toBeInTheDocument();
  });

  it('says the warnings in Italian too', async () => {
    await open({ lang: 'it', session: { language: 'it' } });
    expect(screen.getByText('Possibili solfiti')).toBeVisible();
    expect(screen.getByText('Cioccolato: controlla le tracce')).toBeVisible();
    expect(screen.getByText('Margarina: controlla il latte')).toBeVisible();
    expect(screen.getAllByRole('button', { name: /^Nessun allergene: / }).length).toBeGreaterThan(0);
  });

  it('someone who cannot open Suppliers sees plain names, no buttons', async () => {
    await open({ session: { location: { country: 'GB', sections: { orders: false } } } });
    expect(list().queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('the tap and Undo', () => {
  it('a tap the server refuses does not stay green: the row offers the tap again', async () => {
    const { user, supplierSource } = await open();
    supplierSource.refuseWrites.ingredientSave = true;
    await user.click(item('Sugar').getByRole('button', { name: 'No allergens: Sugar' }));
    await waitFor(() => { expect(list().queryByText('Sugar · No allergens')).not.toBeInTheDocument(); });
    expect(item('Sugar').getByRole('button', { name: 'No allergens: Sugar' })).toBeVisible();
  });

  it('writes exactly four keys, turns the row green with Undo, and Undo writes back what was there', async () => {
    const { user, supplierSource } = await open();
    await user.click(item('Sugar').getByRole('button', { name: 'No allergens: Sugar' }));
    expect(supplierSource.writes).toHaveLength(1);
    const first = supplierSource.writes[0] as unknown as { op: string; id: string; data: Record<string, unknown> };
    expect(first.op).toBe('ingredient-save');
    expect(first.id).toBe('sugar');
    const drained: readonly string[] = INGREDIENT_DRAINED_FIELDS;
    expect(Object.keys(first.data).filter(key => !drained.includes(key)).sort()).toEqual(['allergens', 'allergensCheckedAt', 'mayContain', 'name']);
    expect(first.data.allergens).toEqual([]);
    expect(first.data.mayContain).toEqual([]);
    expect(first.data.name).toBe('Sugar');
    expect(Date.parse(first.data.allergensCheckedAt as string)).not.toBeNaN();

    expect(list().getByText('Sugar · No allergens')).toBeVisible();
    expect(list().queryByRole('button', { name: 'No allergens: Sugar' })).not.toBeInTheDocument();
    const undo = list().getByRole('button', { name: 'Undo: Sugar' });
    await waitFor(() => { expect(undo).toHaveFocus(); });

    await user.click(undo);
    const second = supplierSource.writes[1] as unknown as { id: string; data: Record<string, unknown> };
    expect(second.id).toBe('sugar');
    expect(second.data).toMatchObject({ name: 'Sugar', allergens: [], mayContain: [], allergensCheckedAt: '' });
  });

  it('an ingredient with a box already ticked (not yet checked) is never offered the tap, and says what is ticked', async () => {
    const half = ing('half', 'Half', { packIngredients: 'sale', allergens: [], mayContain: ['milk'], allergensCheckedAt: '' });
    const { supplierSource } = await open({}, [half], single(half));
    expect(screen.queryByRole('button', { name: 'No allergens: Half' })).not.toBeInTheDocument();
    expect(item('Half').getByText('The text names: Milk')).toBeVisible();
    expect(supplierSource.writes).toHaveLength(0);
  });

  it('keeps the confirmed row and its Undo when the last gap is done and the card turns complete', async () => {
    const one = ing('one', 'One', { packIngredients: 'sale' });
    const { user } = await open({}, [one], single(one));
    await user.click(screen.getByRole('button', { name: 'No allergens: One' }));
    expect(within(screen.getByRole('list', { name: 'Allergens' })).getByText('One · No allergens')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo: One' })).toBeVisible();
  });
});

describe('the «to verify» line', () => {
  it('shows one quiet line when a linked ingredient is marked to verify, and never for waiting', async () => {
    const declared = { allergens: [], allergensCheckedAt: '2026-11-01T10:00:00.000Z' };
    const verify = ing('a', 'A', { ...declared, sheetStatus: 'verify' });
    await open({}, [verify], single(verify));
    expect(screen.getByText('Contains ingredients to verify')).toBeVisible();
    cleanup();
    const waiting = ing('a', 'A', { ...declared, sheetStatus: 'waiting' });
    await open({}, [waiting], single(waiting));
    expect(screen.queryByText('Contains ingredients to verify')).not.toBeInTheDocument();
  });
});
