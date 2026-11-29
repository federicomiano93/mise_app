import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { product } from '../testing/renderFoodcost';
import { entriesBehind, madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';
import { FROM_RECIPE } from './recipesNav';

// Step A (28 Nov 2026): the Food cost editor inside the Ricettario, at /recipes/<id>/cost — what the hub shows (a new card, the one card,
// …), how Back steps, and the gate. The list of several cards is in RecipesSection.costOthers.spec.tsx.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);

beforeEach(() => { window.localStorage.clear(); });

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const FOCACCIA = recipe('r1', { name: 'Focaccia' });
const costSide = (products: ReturnType<typeof product>[] = []) => editorSource(products, { recipes: [costRecipe('r1', { name: 'Focaccia' })] });

function open(products: ReturnType<typeof product>[], options: Parameters<typeof renderRecipes>[1] = {}) {
  const food = costSide(products);
  const view = renderRecipes('/recipes/r1/cost', { source: sourceWith([FOCACCIA]), data: { foodcost: () => food }, ...options });
  return { ...view, food };
}

const where = (router: { state: { location: { pathname: string; search: string } } }) => router.state.location.pathname + router.state.location.search;

describe('the hub, with no card that uses the recipe', () => {
  it('opens a new card made from the recipe, its name the recipe’s, and a Save writes products/recipe-<id>', async () => {
    const { user, food, router } = open([]);
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(screen.getByText('The name is the recipe’s name')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(food.saved.some(write => write.kind === 'product' && write.id === 'recipe-r1')).toBe(true); });
    const written = food.saved.find(write => write.kind === 'product');
    expect(written?.data).toMatchObject({ name: 'Focaccia' });
    // The saved card is on screen at the hub's own address, read.
    expect(await screen.findByRole('button', { name: 'Edit product' }, LOAD)).toBeInTheDocument();
    expect(where(router)).toBe('/recipes/r1/cost');
  });

  it('Back from an untouched draft asks nothing: by its address it replaces itself with the recipe', async () => {
    const { user, router } = open([]);
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(router.state.historyAction).toBe('REPLACE');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('the hub, with one card that uses the recipe', () => {
  const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1') });

  it('opens that card directly, whatever its id', async () => {
    const { router } = open([LOAF, product('Tart', { name: 'Tart' })]);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost');
    expect(screen.getByRole('button', { name: 'New product with this recipe' })).toBeInTheDocument();
  });

  it('a cake’s card is not counted: the hub offers the new card instead', async () => {
    open([product('cake-c1', { name: 'Sacher', components: madeWith('r1') })]);
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
  });

  it('Back from the recipe’s button is the browser’s Back: the history does not grow', async () => {
    const { user, router } = open([LOAF], { entries: ['/recipes/r1', { pathname: '/recipes/r1/cost', state: FROM_RECIPE }] });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(router.state.historyAction).toBe('POP');
    expect(await entriesBehind(router)).toBe(0);
  });

  it('Back from the address alone replaces it with the recipe', async () => {
    const { user, router } = open([LOAF]);
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(router.state.historyAction).toBe('REPLACE');
  });
});

describe('the other addresses', () => {
  const LOAF = product('Loaf', { name: 'Loaf', components: madeWith('r1') });

  it('/cost/<id> opens that card, /cost/new a new one, and Back by address goes up to the hub', async () => {
    const { user, router } = renderRecipes('/recipes/r1/cost/Loaf', { source: sourceWith([FOCACCIA]), data: { foodcost: () => costSide([LOAF]) } });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost'); });
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('/cost/new opens a new card made from this recipe', async () => {
    renderRecipes('/recipes/r1/cost/new', { source: sourceWith([FOCACCIA]), data: { foodcost: () => costSide([LOAF]) } });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    // A hand-made card (a random id) keeps its own name box, prefilled with the recipe’s name.
    expect(screen.getByRole('combobox', { name: 'Name' })).toHaveValue('Focaccia');
  });

  it('the history of a card is /cost/<cardId>/history, and Back by address goes up to the card', async () => {
    const { user, router } = renderRecipes('/recipes/r1/cost/Loaf/history', { source: sourceWith([FOCACCIA]), data: { foodcost: () => costSide([LOAF]) } });
    await screen.findByRole('heading', { level: 2, name: 'Margin history' }, LOAD);
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/Loaf'); });
  });

  it('a recipe that does not exist says so', async () => {
    renderRecipes('/recipes/ghost/cost', { source: sourceWith([FOCACCIA]), data: { foodcost: () => costSide([]) } });
    expect(await screen.findByRole('heading', { level: 2, name: 'This recipe no longer exists.' }, LOAD)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'New product' })).not.toBeInTheDocument();
  });
});

describe('the gate', () => {
  it('an employee of a venue that does not show them Food cost is sent back to the recipe', async () => {
    const { router } = open([], { session: { role: 'staff', canManage: false, isOwner: false } });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); }, LOAD);
  });

  it('an employee of a venue that shows staff the Food cost card keeps it', async () => {
    open([], { session: { role: 'staff', canManage: false, isOwner: false, location: { staffShownCards: { foodcost: true } } } });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
  });
});

describe('the listeners', () => {
  it('⚠️ ONE set of listeners for the whole visit: made when a recipe page first shows its card, kept through the trips, never doubled', async () => {
    const { food, router } = open([], { entries: ['/recipes/r1'] });
    await screen.findByRole('heading', { level: 3, name: 'Ingredients' }, LOAD);
    await waitFor(() => { expect(food.watchProducts).toHaveBeenCalledTimes(1); }, LOAD);
    await act(async () => { await router.navigate('/recipes/r1/cost', { state: FROM_RECIPE }); });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(food.watchProducts).toHaveBeenCalledTimes(1);
    await act(async () => { await router.navigate(-1); });
    await screen.findByRole('heading', { level: 3, name: 'Ingredients' }, LOAD);
    await act(async () => { await router.navigate('/recipes/r1/cost', { state: FROM_RECIPE }); });
    await screen.findByRole('heading', { level: 2, name: 'New product' }, LOAD);
    expect(food.watchProducts).toHaveBeenCalledTimes(1);
  });
});

describe('⚠️ the trip from the recipe’s «Food cost» button and back', () => {
  it('Back brings the recipe back as it was left: the focus on the button, the scroll where it was, the history as it was', async () => {
    const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1') });
    const { user, router } = open([LOAF], { entries: ['/recipes/r1'] });
    await screen.findByRole('heading', { level: 3, name: 'Ingredients' }, LOAD);
    const area = screen.getByRole('main');
    Object.defineProperty(area, 'scrollTop', { value: 0, writable: true });
    area.scrollTop = 240;
    await user.click(await within(area).findByRole('button', { name: /Open$/ }, LOAD));
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    expect(where(router)).toBe('/recipes/r1/cost');
    await user.click(screen.getAllByRole('button', { name: 'Back' }).at(-1)!);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    const door = await within(area).findByRole('button', { name: /Open$/ }, LOAD);
    await waitFor(() => { expect(door).toHaveFocus(); });
    expect(area.scrollTop).toBe(240);
    expect(await entriesBehind(router)).toBe(0);
  });

  it('a kitchen owner, who has no Food cost, is sent back to the recipe', async () => {
    const { router } = open([], { session: { role: 'owner-kitchen', canManage: true, isOwner: false } });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); }, LOAD);
  });
});
