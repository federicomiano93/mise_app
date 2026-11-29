import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { product } from '../testing/renderFoodcost';
import { madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';

// Step A (28 Nov 2026): the hub's new-card draft gives way, as Food cost's own draft always did, to a card that uses the recipe and shows up
// while NOTHING has been typed (a slow first load, another phone) — and never once something has.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const LOAF = product('hand-1', { name: 'Loaf', components: madeWith('r1') });

function open() {
  const food = editorSource([], { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  const view = renderRecipes('/recipes/r1/cost', { source: sourceWith([recipe('r1', { name: 'Focaccia' })]), data: { foodcost: () => food } });
  return { ...view, food };
}

// Another phone saved a card made with the recipe.
const arrives = (food: ReturnType<typeof open>['food']) => act(async () => {
  food.products.set(LOAF.id, LOAF);
  food.push();
});

describe('the hub’s draft', () => {
  it('gives way to a card that appears while nothing was typed: that card is shown instead', async () => {
    const { food } = open();
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await arrives(food);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(screen.queryByRole('heading', { level: 2, name: 'New product' })).not.toBeInTheDocument();
  });

  it('does not give way once something was typed', async () => {
    const { food, user } = open();
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.selectOptions(screen.getByLabelText('How it is sold'), 'piece');
    await arrives(food);
    await new Promise(resolve => { setTimeout(resolve, 200); });
    expect(screen.getByRole('heading', { level: 2, name: 'New product' })).toBeInTheDocument();
    expect(screen.getByLabelText('How it is sold')).toHaveValue('piece');
    await waitFor(() => { expect(screen.queryByRole('heading', { level: 2, name: 'Loaf' })).not.toBeInTheDocument(); });
  });
});
