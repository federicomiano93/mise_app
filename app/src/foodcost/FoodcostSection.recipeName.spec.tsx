import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { editorSource, intoForm, recipe } from '../testing/foodcostEditorFixtures';
import { LOAD, product, renderFoodcost } from '../testing/renderFoodcost';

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
    const { user } = renderFoodcost('/food-cost/product/recipe-dough', { source: editorSource([card], { recipes: [recipe('dough', { name: 'Dough' })] }) });
    await screen.findByRole('heading', { level: 2, name: 'Dough' }, LOAD);
    await intoForm(user);
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    expect(screen.getByText('The name is the recipe’s name')).toBeInTheDocument();
    expect(screen.getAllByText('Dough').length).toBeGreaterThan(0);
  });

  it('keeps the name box on a hand-made card', async () => {
    const card = product('Loaf', { name: 'Loaf' });
    const { user } = renderFoodcost('/food-cost/product/Loaf', { source: editorSource([card], { recipes: [recipe('dough', { name: 'Dough' })] }) });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await intoForm(user);
    expect(screen.getByRole('combobox', { name: 'Name' })).toHaveValue('Loaf');
    expect(screen.queryByText('The name is the recipe’s name')).not.toBeInTheDocument();
  });
});
