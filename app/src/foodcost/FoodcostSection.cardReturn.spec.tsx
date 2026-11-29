import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { editorSource, recipe as costRecipe } from '../testing/foodcostEditorFixtures';
import { entriesBehind, madeWith } from '../testing/recipeLinkHelpers';
import { LOAD, MANAGER, product, renderFoodcost } from '../testing/renderFoodcost';
import { recipe, sourceWith as recipesWith } from '../testing/renderRecipes';
import { carriedCard, carryCard, forgetCarriedCard } from './foodcostReturn';

// Step B2 (29 Nov 2026): «Edit in Recipes» and «Open the recipe» on a Food cost card leave for the Ricettario with THAT card as the entry behind, so
// Save and Back from the editor — and the recipe's Back — return to the card, with the scroll and the focus where they were. A card deleted
// meanwhile lands on the list with «Product deleted.».

beforeAll(async () => { await import('./FoodcostSection'); await import('../recipes/RecipesSection'); }, 60_000);
beforeEach(() => { window.localStorage.clear(); forgetCarriedCard(); });
afterEach(() => { vi.unstubAllGlobals(); window.localStorage.clear(); forgetCarriedCard(); });

const LOAF = product('hand-made-1', { name: 'Loaf', components: madeWith('r1') });
const CARD = '/food-cost/product/hand-made-1';
const PRICE = 'Selling price, including VAT (£)';
const where = (router: { state: { location: { pathname: string } } }) => router.state.location.pathname;

async function openCard() {
  const food = editorSource([LOAF], { recipes: [costRecipe('r1', { name: 'Focaccia' })] });
  const view = renderFoodcost(CARD, {
    source: food,
    session: MANAGER,
    data: { recipes: () => recipesWith([recipe('r1', { name: 'Focaccia' })]) },
  });
  await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
  return { ...view, food };
}

describe('«Edit in Recipes»', () => {
  it('opens that card’s editor inside the sheet over its recipe, with the card behind it', async () => {
    const { user, router } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Edit in Recipes' }));
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/edit');
    const dialog = await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
    expect(await within(dialog).findByRole('textbox', { name: PRICE }, LOAD)).toBeInTheDocument();
    expect(router.state.location.state).toMatchObject({ fromFoodcostCard: true });
    expect(await entriesBehind(router)).toBe(1);
  });

  it('⚠️ Save returns to THIS Food cost card, with the saved price, no entry added, and the focus on the button that was pressed', async () => {
    const { user, router, food } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Edit in Recipes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
    const price = await within(dialog).findByRole('textbox', { name: PRICE }, LOAD);
    await user.clear(price);
    await user.type(price, '5');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Save' }));

    await waitFor(() => { expect(where(router)).toBe(CARD); });
    expect(await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD)).toBeInTheDocument();
    expect(food.saved.some(write => write.kind === 'product')).toBe(true);
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit in Recipes' })).toHaveFocus(); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await entriesBehind(router)).toBe(0);
  });

  it('⚠️ Back from the editor returns to the card too, asking nothing when nothing was typed', async () => {
    const { user, router } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Edit in Recipes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
    await within(dialog).findByRole('textbox', { name: PRICE }, LOAD);
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe(CARD); });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Edit in Recipes' })).toHaveFocus(); });
    expect(await entriesBehind(router)).toBe(0);
  });

  it('⚠️ Back with something typed asks first; Cancel keeps the typing (P20)', async () => {
    const { user, router } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Edit in Recipes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
    const price = await within(dialog).findByRole('textbox', { name: PRICE }, LOAD);
    await user.clear(price);
    await user.type(price, '9');
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    const ask = await screen.findByRole('alertdialog', undefined, LOAD);
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(where(router)).toBe('/recipes/r1/cost/hand-made-1/edit');
    expect(within(dialog).getByRole('textbox', { name: PRICE })).toHaveValue('9');
  });

  it('⚠️ a card deleted from the editor lands on the list, saying «Product deleted.»', async () => {
    const { user, router, food } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Edit in Recipes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD);
    await user.click(await within(dialog).findByRole('button', { name: 'Delete product' }, LOAD));
    await user.click(within(await screen.findByRole('alertdialog', undefined, LOAD)).getByRole('button', { name: 'Delete' }));
    await waitFor(() => { expect(where(router)).toBe('/food-cost'); }, LOAD);
    expect(await screen.findByText('Product deleted.', undefined, LOAD)).toBeInTheDocument();
    expect(food.products.has('hand-made-1')).toBe(false);
  });
});

describe('«Open the recipe»', () => {
  it('opens the recipe, and the recipe’s Back returns to THIS card, the focus on the button', async () => {
    const { user, router } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Open the recipe' }));
    expect(where(router)).toBe('/recipes/r1');
    expect(router.state.location.state).toMatchObject({ fromFoodcostCard: true });
    await screen.findByRole('heading', { level: 2, name: 'Focaccia' }, LOAD);

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe(CARD); });
    expect(await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD)).toBeInTheDocument();
    await waitFor(() => { expect(screen.getByRole('button', { name: 'Open the recipe' })).toHaveFocus(); });
    expect(await entriesBehind(router)).toBe(0);
  });

  it('with the card typed as an address (nothing behind it), Back from the recipe still goes back to the card', async () => {
    const { user, router } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Open the recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'Focaccia' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe(CARD); });
  });
});

describe('what is carried across, and what is not', () => {
  it('writes the place down when a button is pressed, and forgets it once the card is drawn again', async () => {
    const { user, router } = await openCard();
    expect(carriedCard()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit in Recipes' }));
    expect(carriedCard()).toMatchObject({ id: 'hand-made-1', opener: 'edit' });
    await user.click(await within(await screen.findByRole('dialog', { name: 'Food cost of Focaccia' }, LOAD)).findByRole('button', { name: 'Back' }, LOAD));
    await waitFor(() => { expect(where(router)).toBe(CARD); });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await waitFor(() => { expect(carriedCard()).toBeNull(); });
  });

  it('the scroll the card was at comes back with it', async () => {
    const { user, router } = await openCard();
    const area = screen.getByRole('main');
    area.scrollTop = 140;
    await user.click(screen.getByRole('button', { name: 'Open the recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'Focaccia' }, LOAD);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe(CARD); });
    await screen.findByRole('heading', { level: 2, name: 'Loaf' }, LOAD);
    await waitFor(() => { expect(screen.getByRole('main').scrollTop).toBe(140); });
  });

  it('a place written for another card is not used by this one, and is forgotten', async () => {
    carryCard({ id: 'someone-else', opener: 'edit', area: 300, detail: null, list: null });
    const { food } = await openCard();
    expect(food.products.size).toBe(1);
    expect(screen.getByRole('main').scrollTop).toBe(0);
    await waitFor(() => { expect(carriedCard()).toBeNull(); });
  });

  it('⚠️ a card deleted on another phone while the person was away: back on the list, «Product deleted.», never a dead end', async () => {
    const { user, router, food } = await openCard();
    await user.click(screen.getByRole('button', { name: 'Open the recipe' }));
    await screen.findByRole('heading', { level: 2, name: 'Focaccia' }, LOAD);
    food.products.delete('hand-made-1');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => { expect(where(router)).toBe('/food-cost'); }, LOAD);
    expect(await screen.findByText('Product deleted.', undefined, LOAD)).toBeInTheDocument();
    expect(screen.queryByText('This product no longer exists.')).not.toBeInTheDocument();
  });
});
