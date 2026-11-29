import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { product } from '../testing/renderFoodcost';
import { entriesBehind, madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, recipe, renderRecipes, sourceWith } from '../testing/renderRecipes';
import { FROM_RECIPE } from './recipesNav';

// Step B1 (29 Nov 2026): the recipe's Food cost SHEET — a modal over the recipe, which stays mounted under it. What it shows at each address,
// how Back and Close step, what cannot dismiss it, and what the recipe keeps.

beforeAll(async () => { await import('./RecipesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); });

const FOCACCIA = recipe('r1', { name: 'Focaccia' });
const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1') });
const ROLL = product('hand-made-2', { name: 'Roll', components: madeWith('r1'), sellingPrice: 2.4 });

function open(path: string, products: ReturnType<typeof product>[], options: Parameters<typeof renderRecipes>[1] = {}) {
  const food = editorSource(products, { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  const view = renderRecipes(path, { source: sourceWith([FOCACCIA]), data: { foodcost: () => food }, ...options });
  return { ...view, food };
}
const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;
const sheet = () => screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
const FROM = (path: string) => ['/recipes/r1', { pathname: path, state: FROM_RECIPE }];

describe('the sheet over the recipe', () => {
  it('opens at /cost with the first card, over the recipe that stays on the page', async () => {
    const { user, router } = open('/recipes/r1', [LOAF]);
    await screen.findByRole('heading', { level: 3, name: 'Ingredients' }, LOAD);
    await user.click(await screen.findByRole('button', { name: /Open$/ }, LOAD));
    const dialog = await sheet();
    expect(where(router)).toBe('/recipes/r1/cost');
    expect(await within(dialog).findByRole('heading', { level: 2, name: 'Loaf' }, LOAD)).toBeInTheDocument();
    // The recipe is still mounted under it (hidden from assistive technology while the sheet is open, not removed).
    expect(screen.getByRole('heading', { level: 3, name: 'Ingredients', hidden: true })).toBeInTheDocument();
  });

  it('⚠️ Close is the browser’s Back: the recipe is one step away, the focus is on the card’s button, and the scroll was never touched', async () => {
    const { user, router } = open('/recipes/r1', [LOAF]);
    await screen.findByRole('heading', { level: 3, name: 'Ingredients' }, LOAD);
    const area = screen.getByRole('main');
    Object.defineProperty(area, 'scrollTop', { value: 0, writable: true });
    area.scrollTop = 240;
    const card = await screen.findByRole('button', { name: /Open$/ }, LOAD);
    await user.click(card);
    const dialog = await sheet();
    expect(area.scrollTop).toBe(240);
    await user.click(await within(dialog).findByRole('button', { name: 'Close' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => { expect(card).toHaveFocus(); });
    expect(area.scrollTop).toBe(240);
    expect(router.state.historyAction).toBe('POP');
    expect(await entriesBehind(router)).toBe(0);
  });

  it('Escape closes the preview', async () => {
    const { user, router } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    await sheet();
    await user.keyboard('{Escape}');
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
  });

  it('opened by its address, Close replaces the sheet with the recipe', async () => {
    const { user, router } = open('/recipes/r1/cost', [LOAF]);
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Close' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('the retired /cost/history goes to the sheet', async () => {
    const { router } = open('/recipes/r1/cost/history', [LOAF]);
    await sheet();
    expect(where(router)).toBe('/recipes/r1/cost');
  });

  it('⚠️ a person who may not open Food cost never gets the sheet: the address sends them to the recipe', async () => {
    const { router } = open('/recipes/r1/cost', [LOAF], { session: { role: 'owner-kitchen', canManage: true, isOwner: false } });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); }, LOAD);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('⚠️ the status message stays announced while the sheet is open', async () => {
    open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    await sheet();
    // The section's live region is marked as a top layer: a modal must not hide it from a screen reader.
    expect(screen.getAllByRole('status').length).toBeGreaterThan(0);
  });
});

describe('several cards', () => {
  it('shows the names, the recipe’s own first; switching a card REPLACES the entry', async () => {
    const { user, router } = open('/recipes/r1', [ROLL, LOAF], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    const nav = await within(dialog).findByRole('navigation', { name: 'Cards:' }, LOAD);
    expect(within(nav).getAllByRole('button').map(button => button.textContent)).toEqual(['Loaf', 'Roll']);
    const roll = within(nav).getByRole('button', { name: 'Roll' });
    await user.click(roll);
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/hand-made-2'); });
    expect(router.state.historyAction).toBe('REPLACE');
    expect(await within(dialog).findByRole('heading', { level: 2, name: 'Roll' }, LOAD)).toBeInTheDocument();
    expect(await entriesBehind(router)).toBe(1);
  });
});

describe('no card', () => {
  it('the recipe’s card says «Create card»; it opens a new card in the sheet, and Back from it is the recipe', async () => {
    const { user, router } = open('/recipes/r1', []);
    await user.click(await screen.findByRole('button', { name: 'Create card' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/new'); }, LOAD);
    const dialog = await sheet();
    expect(await within(dialog).findByRole('heading', { level: 2, name: 'New product' }, LOAD)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
    expect(await entriesBehind(router)).toBe(0);
  });

  it('the sheet by its address says «No card yet»', async () => {
    open('/recipes/r1/cost', []);
    const dialog = await sheet();
    expect(await within(dialog).findByText('No card yet', undefined, LOAD)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Create card' })).toBeInTheDocument();
  });
});

describe('the editor inside the sheet', () => {
  it('«Edit» opens it at /edit; Back returns to the preview (two taps to the recipe), and Escape cannot dismiss the form', async () => {
    const { user, router } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Edit' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/edit'); });
    await within(dialog).findByRole('button', { name: 'Save' }, LOAD);
    await user.keyboard('{Escape}');
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/edit');
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost'); });
    expect(await entriesBehind(router)).toBe(1);
  });

  it('a Save returns to the preview', async () => {
    const { user, router, food } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost/hand-made-1/edit') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Save' }, LOAD));
    const ask = await screen.findByRole('alertdialog', undefined, LOAD);
    await user.click(within(ask).getByRole('button', { name: 'Save' }));
    await waitFor(() => { expect(food.saved.some(write => write.kind === 'product' && write.id === 'hand-made-1')).toBe(true); });
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1'); });
  });

  it('the margin history opens in the sheet and Back returns to the preview', async () => {
    const { user, router } = open('/recipes/r1', [LOAF], { entries: FROM('/recipes/r1/cost') });
    const dialog = await sheet();
    await user.click(await within(dialog).findByRole('button', { name: 'Margin history' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/history'); });
    await user.click(await within(dialog).findByRole('button', { name: 'Back' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe('/recipes/r1/cost'); });
  });
});

describe('the listeners', () => {
  it('⚠️ one set for the whole visit, however many times the sheet opens', async () => {
    const { user, food } = open('/recipes/r1', [LOAF]);
    await waitFor(() => { expect(food.watchProducts).toHaveBeenCalledTimes(1); }, LOAD);
    for (let round = 0; round < 2; round += 1) {
      await user.click(await screen.findByRole('button', { name: /Open$/ }, LOAD));
      const dialog = await sheet();
      await user.click(await within(dialog).findByRole('button', { name: 'Close' }, LOAD));
      await waitFor(() => { expect(screen.queryByRole('dialog')).not.toBeInTheDocument(); });
    }
    expect(food.watchProducts).toHaveBeenCalledTimes(1);
    await act(async () => { await Promise.resolve(); });
  });
});
