import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { addAnchor, anchoredSource, editorSource, intoForm, recipe } from '../testing/foodcostEditorFixtures';
import { LOAD, product } from '../testing/renderFoodcost';
import { madeWith } from '../testing/recipeLinkHelpers';
import { renderCardEditor } from '../testing/renderCardEditor';

// Step A (28 Nov 2026): a card made from a recipe (`recipe-<rid>`) is called what its recipe is called — shown as text in the form, never
// typed here. A hand-made card keeps its name box.

beforeAll(async () => { await import('./FoodcostSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('the name of a card made from a recipe', () => {
  it('is the recipe’s name, as plain text with the short note, and the name box is gone', async () => {
    const card = product('recipe-dough', { name: 'Old name' });
    const { user } = renderCardEditor('/food-cost/product/recipe-dough', { source: editorSource([card], { recipes: [recipe('dough', { name: 'Dough' })] }) });
    await screen.findByRole('heading', { level: 2, name: 'Dough' }, LOAD);
    await intoForm(user);
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.getByText('The name is the recipe’s name')).toBeInTheDocument();
    expect(screen.getAllByText('Dough').length).toBeGreaterThan(0);
  });

  it('keeps the name box on a hand-made card', async () => {
    const card = product('Loaf', { name: 'Loaf' });
    const { user } = renderCardEditor('/food-cost/product/Loaf', { source: editorSource([card], { recipes: [recipe('dough', { name: 'Dough' })] }) });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await intoForm(user);
    expect(screen.getByRole('combobox', { name: 'Name' })).toHaveValue('Loaf');
    expect(screen.queryByText('The name is the recipe’s name')).not.toBeInTheDocument();
  });

  it('⚠️ a Save writes the recipe’s CURRENT name, even when the recipe was renamed while the form was open', async () => {
    const card = product('recipe-dough', { name: 'Old name', components: madeWith('dough') });
    const source = editorSource([card], { recipes: [recipe('dough', { name: 'Dough' })] });
    const { user } = renderCardEditor('/food-cost/product/recipe-dough', { source });
    await screen.findByRole('heading', { level: 2, name: 'Dough' }, LOAD);
    await intoForm(user);
    await act(async () => {
      source.recipes.set('dough', { ...source.recipes.get('dough')!, name: 'Sourdough' });
      source.push();
    });
    await screen.findAllByText('Sourdough', undefined, LOAD);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(source.saved.find(write => write.kind === 'product')?.data).toMatchObject({ name: 'Sourdough' }); });
  });
});

describe('a new card opened with a recipe that does not exist (Food cost’s own entry)', () => {
  it('⚠️ after its first Save the card’s address does not keep ?recipe=', async () => {
    const source = anchoredSource([]);
    const { user, router } = renderCardEditor('/food-cost/new?recipe=ghost', { source });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.type(screen.getByRole('combobox', { name: 'Name' }), 'Plain');
    await addAnchor(user);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(router.state.location.pathname).toMatch(/^\/food-cost\/product\/fake-/); });
    expect(router.state.location.search).toBe('');
  });
});
