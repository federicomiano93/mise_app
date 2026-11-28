import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { product } from '../testing/renderFoodcost';
import { madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';
import { FROM_RECIPE } from './recipesNav';

// Step A (28 Nov 2026): the hub when SEVERAL cards use the recipe — the list «Cards with this recipe», what is left out of it, a row
// and Back with the focus handed back, and «New product with this recipe».

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const FOCACCIA = recipe('r1', { name: 'Focaccia' });
const CARDS = [
  product('b-hand', { name: 'Big loaf', components: madeWith('r1') }),
  product('a-hand', { name: 'Small loaf', components: madeWith('r1'), sellingPrice: 3 }),
  product('recipe-r1', { name: 'Old name', components: madeWith('r1') }),
  product('cake-c1', { name: 'Sacher', components: madeWith('r1') }),
  product('Tart', { name: 'Tart' }),
];

function open(options: Parameters<typeof renderRecipes>[1] = {}) {
  const food = editorSource(CARDS, { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  const view = renderRecipes('/recipes/r1/cost', {
    source: sourceWith([FOCACCIA]),
    data: { foodcost: () => food },
    entries: ['/recipes/r1', { pathname: '/recipes/r1/cost', state: FROM_RECIPE }],
    ...options,
  });
  return { ...view, food };
}

const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;
const rows = () => within(within(screen.getByRole('region', { name: 'Cards with this recipe' })).getByRole('list'));
const rowNames = () => rows().getAllByRole('button').map(button => button.textContent ?? '');

describe('the list of cards that use the recipe', () => {
  it('has the card made from the recipe first, under the recipe’s name, then the others; no cake, no card without the recipe', async () => {
    open();
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    const names = rowNames();
    expect(names).toHaveLength(3);
    expect(names[0]).toMatch(/^Focaccia/);
    expect(names.join('|')).toMatch(/Big loaf/);
    expect(names.join('|')).toMatch(/Small loaf/);
    expect(names.join('|')).not.toMatch(/Sacher|Tart|Old name/);
  });

  it('a row opens its card one level down; Back returns to the list with the focus on that row', async () => {
    const { user, router } = open();
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    await user.click(rows().getByRole('button', { name: /^Big loaf/ }));
    await screen.findByRole('heading', { level: 2, name: 'Big loaf' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost/b-hand');
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost');
    await waitFor(() => { expect(rows().getByRole('button', { name: /^Big loaf/ })).toHaveFocus(); });
  });

  it('its history opens one level below the card and Back steps up to it', async () => {
    const { user, router } = open();
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    await user.click(rows().getByRole('button', { name: /^Big loaf/ }));
    await screen.findByRole('heading', { level: 2, name: 'Big loaf' }, LOAD);
    await user.click(await screen.findByRole('button', { name: /history/i }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Margin history' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost/b-hand/history');
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await screen.findByRole('heading', { level: 2, name: 'Big loaf' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost/b-hand');
  });

  it('«New product with this recipe» opens a prefilled card with a fresh id, and Back returns to the list with the focus on the new card', async () => {
    const { user, router, food } = open();
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'New product with this recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost/new');
    expect(screen.getByRole('combobox', { name: 'Name' })).toHaveValue('Focaccia');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(food.saved.find(write => write.kind === 'product')?.id).toMatch(/^fake-/); });
    await waitFor(() => { expect(where(router)).toMatch(/^\/recipes\/r1\/cost\/fake-/); });
    // The saved card is shown read, at its own address.
    await screen.findByRole('button', { name: 'Edit product' }, LOAD);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    // The focus goes to the row of the card just made (it uses the recipe now), which is where the person left.
    await waitFor(() => { expect(rows().getAllByRole('button').filter(button => button === document.activeElement)).toHaveLength(1); });
  });

  it('Back from an untouched new card gives the focus to «New product with this recipe»', async () => {
    const { user, router } = open();
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'New product with this recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await screen.findByRole('heading', { level: 2, name: 'Cards with this recipe' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost');
    await waitFor(() => { expect(screen.getByRole('button', { name: 'New product with this recipe' })).toHaveFocus(); });
  });
});
